/**
 * Minimal MQTT 3.1.1 client over WebSocket.
 *
 * Sky Collapse rooms ride on a public MQTT broker over `wss://` on the normal
 * HTTPS port. That is the one connection a school Chromebook can always make:
 * it is ordinary TLS on 443, so network filters, proxies and NAT see the same
 * traffic as a web page. WebRTC cannot promise that — it needs direct peer
 * routes (blocked between school clients) or a TURN relay with credentials, and
 * the free public TURN pool was shut down in October 2026.
 *
 * Only what a room needs is implemented: CONNECT (clean session, optional last
 * will), SUBSCRIBE and PUBLISH at QoS 0, PINGREQ keep-alive, and reconnect with
 * the same client id. Packets arriving from the broker are dispatched as
 * `(topic, payloadText)`; anything else (CONNACK/SUBACK/PINGRESP) is handled
 * internally. Everything is sized for JSON game messages, so payloads are small
 * and no fragmentation or QoS 1/2 state machines are needed.
 */
const TE = new TextEncoder();
const TD = new TextDecoder();

const PACKET_CONNECT = 1;
const PACKET_CONNACK = 2;
const PACKET_PUBLISH = 3;
const PACKET_PUBACK = 4;
const PACKET_SUBSCRIBE = 8;
const PACKET_SUBACK = 9;
const PACKET_PINGREQ = 12;
const PACKET_PINGRESP = 13;
const PACKET_DISCONNECT = 14;

const RECONNECT_DELAYS = [800, 1800, 3500, 6000];

function encodeLength(value) {
  const bytes = [];
  let length = value;
  do {
    let digit = length % 128;
    length = Math.floor(length / 128);
    if (length > 0) digit |= 0x80;
    bytes.push(digit);
  } while (length > 0);
  return bytes;
}

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  return TE.encode(String(value ?? ''));
}

function asString(text) {
  const bytes = TE.encode(String(text ?? ''));
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function buildPacket(type, flags, parts) {
  const chunks = parts.map(asBytes);
  const bodyLength = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const header = [(type << 4) | flags, ...encodeLength(bodyLength)];
  const packet = new Uint8Array(header.length + bodyLength);
  packet.set(header, 0);
  let offset = header.length;
  for (const chunk of chunks) {
    packet.set(chunk, offset);
    offset += chunk.length;
  }
  return packet;
}

export class MqttRelay {
  constructor({ url, clientId, keepAlive = 45, username, password }) {
    this.url = url;
    this.clientId = clientId;
    this.keepAlive = keepAlive;
    this.username = username;
    this.password = password;
    this.onMessage = null;
    this.onStatus = null;
    this.socket = null;
    this.buffer = new Uint8Array(0);
    this.topics = new Map();
    this.packetId = 1;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.attempt = 0;
    this.wanted = false;
    this.ready = false;
    // Subprotocol actually negotiated. Safari fails the whole socket when the
    // broker answers a requested subprotocol with a different one, where Chrome
    // shrugs and carries on, so the first connect may fall back to none.
    this.subprotocol = 'mqtt';
    this.lastError = '';
  }

  /** Resolve once CONNACK succeeds; rejects when the broker cannot be reached. */
  connect(timeoutMs = 8000) {
    this.wanted = true;
    return new Promise((resolve, reject) => {
      let settled = false;
      const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      const timer = setTimeout(() => {
        this._destroySocket();
        finish(reject, new Error('CONNECT_TIMEOUT'));
      }, timeoutMs);
      const attempt = (subprotocol) => {
        this._open(subprotocol).then(
          () => {
            this.subprotocol = subprotocol;
            finish(resolve);
          },
          (error) => {
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            // A fast rejection is a refused handshake, not a blocked network: try
            // once without asking for a subprotocol before giving up.
            if (!settled && subprotocol && now - started < 2500) {
              this._destroySocket();
              attempt(null);
              return;
            }
            finish(reject, error);
          }
        );
      };
      attempt(this.subprotocol);
    });
  }

  _open(subprotocol = 'mqtt') {
    return new Promise((resolve, reject) => {
      let socket;
      try {
        socket = subprotocol ? new WebSocket(this.url, subprotocol) : new WebSocket(this.url);
      } catch (error) {
        this.lastError = error?.message ?? 'constructor threw';
        reject(new Error(`CONNECT_FAILED ${this.lastError}`));
        return;
      }
      socket.binaryType = 'arraybuffer';
      this.socket = socket;
      this.buffer = new Uint8Array(0);
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        fn(value);
      };

      socket.onopen = () => {
        // Safari can still report OPEN while the underlying stream is not ready
        // to write, and throwing inside `onopen` kills the socket without a
        // CONNACK. Defer the CONNECT packet a tick and retry it on failure; every
        // broker fails identically when this path throws.
        const packet = this._connectPacket();
        const flush = (retries) => {
          if (this.socket !== socket) return;
          try {
            socket.send(packet);
          } catch (error) {
            this.lastError = error?.message ?? 'send failed';
            if (retries > 0) setTimeout(() => flush(retries - 1), 60);
          }
        };
        setTimeout(() => flush(3), 0);
      };
      socket.onmessage = (event) => {
        const data = event.data;
        if (typeof data === 'string') return;
        this._append(new Uint8Array(data));
        this._parse((type, body) => {
          if (type === PACKET_CONNACK) {
            const code = body[1] ?? 0xff;
            if (code !== 0) {
              finish(reject, new Error('CONNECT_FAILED'));
              this._destroySocket();
              return;
            }
            this.ready = true;
            this.attempt = 0;
            this._startPing();
            this.onStatus?.('online');
            finish(resolve);
            return;
          }
          this._handlePacket(type, body);
        });
      };
      socket.onerror = () => {
        this.lastError = this.lastError || 'socket error';
        finish(reject, new Error(`CONNECT_FAILED ${this.lastError}`));
      };
      socket.onclose = (event) => {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
        this.ready = false;
        this.lastError = `closed ${event?.code ?? 0}${event?.reason ? ` ${event.reason}` : ''}`;
        finish(reject, new Error(`CONNECT_FAILED ${this.lastError}`));
        if (!this.wanted) return;
        this._scheduleReconnect();
      };
    });
  }

  _connectPacket() {
    let flags = 0x02; // clean session
    if (this.username != null) flags |= 0x80;
    if (this.password != null) flags |= 0x40;
    const payload = [
      asString('MQTT'),
      new Uint8Array([4]),
      new Uint8Array([flags]),
      new Uint8Array([(this.keepAlive >> 8) & 0xff, this.keepAlive & 0xff]),
      asString(this.clientId),
    ];
    if (this.username != null) payload.push(asString(this.username));
    if (this.password != null) payload.push(asString(this.password));
    return buildPacket(PACKET_CONNECT, 0, payload);
  }

  _startPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      this._send(new Uint8Array([(PACKET_PINGREQ << 4) | 0, 0]));
    }, Math.max(5, this.keepAlive / 2) * 1000);
  }

  _send(packet) {
    if (!this.socket || this.socket.readyState !== 1) return false;
    try {
      this.socket.send(packet);
      return true;
    } catch (error) {
      this.lastError = error?.message ?? 'send failed';
      return false;
    }
  }

  _append(chunk) {
    const next = new Uint8Array(this.buffer.length + chunk.length);
    next.set(this.buffer, 0);
    next.set(chunk, this.buffer.length);
    this.buffer = next;
  }

  _parse(onPacket) {
    for (;;) {
      if (this.buffer.length < 2) return;
      let multiplier = 1;
      let length = 0;
      let index = 1;
      let digit = 0;
      do {
        if (index >= this.buffer.length) return;
        digit = this.buffer[index++];
        length += (digit & 0x7f) * multiplier;
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128) {
          this.close();
          return;
        }
      } while (digit & 0x80);

      if (this.buffer.length < index + length) return;
      const type = this.buffer[0] >> 4;
      const flags = this.buffer[0] & 0x0f;
      const body = this.buffer.subarray(index, index + length);
      this.buffer = this.buffer.slice(index + length);
      if (type === PACKET_PUBLISH) this._deliverPublish(flags, body);
      else onPacket(type, body);
    }
  }

  _deliverPublish(flags, body) {
    const qos = (flags >> 1) & 0x03;
    const topicLength = (body[0] << 8) | body[1];
    const topic = TD.decode(body.subarray(2, 2 + topicLength));
    let offset = 2 + topicLength;
    if (qos > 0) {
      // QoS 0 subscriptions only receive QoS 0 deliveries; skip defensively.
      offset += 2;
    }
    const payload = TD.decode(body.subarray(offset));
    if (topic) this.onMessage?.(topic, payload);
  }

  _handlePacket(type) {
    if (type === PACKET_PUBACK || type === PACKET_SUBACK || type === PACKET_PINGRESP) return;
    if (type === PACKET_DISCONNECT) this._destroySocket();
  }

  subscribe(topic) {
    this.topics.set(topic, true);
    if (!this.ready) return;
    const id = this.packetId > 0xffff ? 1 : this.packetId++;
    this._send(
      buildPacket(PACKET_SUBSCRIBE, 0x02, [
        new Uint8Array([(id >> 8) & 0xff, id & 0xff]),
        asString(topic),
        new Uint8Array([0x00]),
      ])
    );
  }

  /**
   * Keep the session across a broker blip. MQTT forbids the same client id on
   * two live connections, so a retry only starts after the old socket is gone.
   */
  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    const delay = RECONNECT_DELAYS[Math.min(this.attempt, RECONNECT_DELAYS.length - 1)];
    this.attempt += 1;
    if (this.attempt > RECONNECT_DELAYS.length) {
      this.wanted = false;
      this.onStatus?.('lost');
      return;
    }
    this.onStatus?.('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.wanted) return;
      this._open(this.subprotocol).then(
        () => {
          for (const topic of this.topics.keys()) this.subscribe(topic);
        },
        () => {
          if (this.wanted) this._scheduleReconnect();
        }
      );
    }, delay);
  }

  publish(topic, payload) {
    if (!this.ready) return false;
    return this._send(buildPacket(PACKET_PUBLISH, 0, [asString(topic), asBytes(payload)]));
  }

  _destroySocket() {
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.ready = false;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      /* already gone */
    }
  }

  close() {
    this.wanted = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this._destroySocket();
  }
}
