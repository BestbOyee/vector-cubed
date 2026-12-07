import { MqttRelay } from './MqttRelay';
import { WorkerRelay } from './WorkerRelay';
import { createRoyaleRooms, makeRoomCode } from '../game/royaleRooms';

/**
 * Public brokers, most-preferred first. Shiftr's public instance listens on
 * **443**, the port school networks always allow, and its shared credentials
 * are literally `public` / `public`, so there is nothing to sign up for. The
 * other two are anonymous fallbacks on the brokers' documented WSS ports.
 * `VITE_ROYALE_BROKER` prepends a broker of your own (any MQTT 3.1.1 WSS URL)
 * for a network that blocks all three.
 */
export const RELAY_BROKERS = [
  // Ordered by how far the port/hostname travels through a locked-down network:
  // 443 first, then the classic test servers, then the WebSocket-only ports.
  { url: 'wss://public.cloud.shiftr.io:443/mqtt', username: 'public', password: 'public' },
  { url: 'wss://iot.coreflux.cloud:443/mqtt' },
  { url: 'wss://test.mosquitto.org:8081/' },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
  { url: 'wss://broker.connectmq.com:8084/mqtt' },
];

function brokerList() {
  const custom = import.meta.env?.VITE_ROYALE_BROKER;
  return custom ? [{ url: custom }, ...RELAY_BROKERS] : RELAY_BROKERS;
}

/**
 * Transports to try, in order. `VITE_ROYALE_RELAY=worker` puts the same-origin
 * Cloudflare relay (server/cloudflare) first and keeps the public brokers as a
 * fallback, so a site that has not deployed the Worker still works. The default
 * is broker-only and needs no infrastructure at all.
 */
function transportFactories() {
  const sameOrigin = import.meta.env?.VITE_ROYALE_RELAY === 'worker';
  const factories = [];
  if (sameOrigin) {
    factories.push(
      () => new WorkerRelay({ url: import.meta.env?.VITE_ROYALE_WORKER_URL })
    );
  }
  for (const broker of brokerList()) {
    factories.push(() => new MqttRelay({ ...broker, clientId: `vc3-${randomId()}` }));
  }
  return factories;
}

const TOPIC_ROOT = 'vc3royale/v2';
const TICK_MS = 50;
const CONNECT_TIMEOUT_MS = 3000;
const JOIN_TIMEOUT_MS = 12000;
const JOIN_RETRY_MS = 2500;
const PING_MS = 4000;
const PING_TIMEOUT_MS = 16000;

function randomId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/**
 * Serverless Sky Collapse rooms over a public MQTT broker.
 *
 * The pilot who presses Create room is the authority: their browser runs the
 * shared room engine. Every other pilot reaches them by publishing to a topic
 * derived from the five-character code, and the host answers on a second topic.
 * One ordinary `wss://` connection on port 443 carries all of it, so the site
 * works from any static host, needs no relay process and no account, and — the
 * reason this replaces WebRTC — survives school Chromebooks, which block the
 * direct peer routes (and TURN) that a data-channel connection needs.
 *
 * Topics:
 *   vc3royale/v2/<CODE>/in    guests publish here (`{ f: clientId, m: packet }`)
 *   vc3royale/v2/<CODE>/out   the host broadcasts and answers here
 */
export class RelayRoyale {
  constructor({ onMessage, onLost }) {
    this.onMessage = onMessage;
    this.onLost = onLost;
    this.relay = null;
    this.rooms = null;
    this.local = null;
    this.code = null;
    this.inTopic = null;
    this.outTopic = null;
    this.clientId = null;
    this.bridges = new Map();
    this.timer = null;
    this.pingTimer = null;
    this.lastBroadcast = null;
    this.lastBroadcastAt = 0;
    this.lastHostAt = 0;
    this.settleJoin = null;
    this.closing = false;
    this.lost = false;
    this.hosting = false;
  }

  async host(payload) {
    this.closing = false;
    this.hosting = true;
    await this._connect();

    const code = makeRoomCode();
    this.code = code;
    this.inTopic = `${TOPIC_ROOT}/${code}/in`;
    this.outTopic = `${TOPIC_ROOT}/${code}/out`;
    this.relay.subscribe(this.inTopic);

    // The host plays through the same engine as everyone else: its local
    // connection loops authority messages straight back to the client.
    this.rooms = createRoyaleRooms();
    this.local = { ready: true, send: (message) => this.onMessage(message) };
    this.room = this.rooms.createRoom(this.local, { ...payload, code });
    this.timer = setInterval(() => this._tick(Date.now()), TICK_MS);
    return code;
  }

  async join(payload) {
    this.closing = false;
    this.hosting = false;
    await this._connect();

    const code = String(payload.code || '').trim().toUpperCase();
    this.code = code;
    this.inTopic = `${TOPIC_ROOT}/${code}/in`;
    this.outTopic = `${TOPIC_ROOT}/${code}/out`;
    this.clientId = randomId();
    this.relay.subscribe(this.outTopic);

    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearInterval(retry);
        this.settleJoin = null;
        fn(value);
      };
      this.settleJoin = {
        resolve: () => finish(resolve),
        reject: (code_) => finish(reject, new Error(code_)),
      };
      const announce = () => this.send({ type: 'join', code, ...payload });
      const timeout = setTimeout(
        () => finish(reject, new Error('ROOM_NOT_FOUND')),
        JOIN_TIMEOUT_MS
      );
      // QoS 0 can drop a packet, and the room may be created while the broker
      // is still settling the subscription, so the join is repeated.
      const retry = setInterval(announce, JOIN_RETRY_MS);
      announce();
    });

    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping', t: Date.now() });
      if (Date.now() - this.lastHostAt > PING_TIMEOUT_MS) this._lost();
    }, PING_MS);
  }

  send(message) {
    // The host's own client is a local loopback connection through the engine,
    // never a broker publish.
    if (this.rooms) {
      this.rooms.handle(this.local, message);
      return;
    }
    if (!this.relay || !this.inTopic) return;
    this.relay.publish(this.inTopic, JSON.stringify({ f: this.clientId, m: message }));
  }

  close() {
    this.closing = true;
    clearInterval(this.timer);
    clearInterval(this.pingTimer);
    this.timer = null;
    this.pingTimer = null;
    this.bridges.clear();
    this.settleJoin = null;
    this.rooms?.dispose();
    this.rooms = null;
    this.local = null;
    this.relay?.close();
    this.relay = null;
  }

  /**
   * Try the relays one at a time, in order, and keep the first that answers.
   *
   * The order has to stay deterministic. Two pilots only meet if they end up on
   * the same broker, and the only thing they share is the room code, so both
   * must reach the same decision from the same list: first reachable entry. A
   * parallel race would let a host land on one broker and a guest on another —
   * each would connect fine and never see the other's packets.
   *
   * The cost of serial is a timeout per blocked broker, so the per-broker budget
   * is short (3 s): a room still opens on the first working relay of a school
   * network in a few seconds, and a relay that is merely slow is likely slow for
   * both pilots, who therefore skip it together.
   */
  async _connect() {
    let failure = 'CONNECT_FAILED';
    for (const createRelay of transportFactories()) {
      const relay = createRelay();
      relay.onMessage = (topic, payload) => this._receive(topic, payload);
      relay.onStatus = (status) => {
        if (status === 'lost') this._lost();
      };
      try {
        await relay.connect(CONNECT_TIMEOUT_MS);
        this.relay = relay;
        return;
      } catch (error) {
        failure = error?.message === 'CONNECT_TIMEOUT' ? 'CONNECT_TIMEOUT' : 'CONNECT_FAILED';
        relay.close();
      }
    }
    throw new Error(failure);
  }

  _receive(topic, payload) {
    let envelope;
    try {
      envelope = JSON.parse(payload);
    } catch {
      return;
    }
    if (!envelope || typeof envelope !== 'object') return;
    if (this.hosting) this._hostReceive(topic, envelope);
    else this._guestReceive(topic, envelope);
  }

  _hostReceive(topic, envelope) {
    if (!this.rooms || topic !== this.inTopic) return;
    const message = envelope.m;
    if (!message || typeof message.type !== 'string') return;
    const clientId = String(envelope.f || '');
    if (!clientId) return;

    const entry = this.bridges.get(clientId);
    if (entry) {
      entry.lastSeen = Date.now();
      if (message.type !== 'join') {
        this.rooms.handle(entry.bridge, message);
        return;
      }
      // The seat already exists: the guest is retrying because the first answer
      // was lost, so repeat it rather than seating a duplicate pilot.
      if (entry.playerId != null && this.room) {
        this.relay.publish(
          this.outTopic,
          JSON.stringify({
            type: 'roomJoined',
            to: clientId,
            selfId: entry.playerId,
            room: this.rooms.publicRoom(this.room),
          })
        );
      }
      return;
    }
    if (message.type !== 'join') return;

    const bridge = {
      ready: true,
      // Only the host's own button may open a room; guests join by code.
      allowCreate: false,
      send: (outgoing) => this._hostSend(clientId, outgoing),
    };
    this.bridges.set(clientId, { bridge, lastSeen: Date.now() });
    this.rooms.handle(bridge, message);
  }

  _hostSend(clientId, message) {
    if (!message || !this.relay) return;
    const entry = this.bridges.get(clientId);
    if (entry && message.type === 'roomJoined') entry.playerId = message.selfId;
    // Room-wide state (`scope: 'room'`, set by the engine's broadcast) is the
    // same packet for every pilot, so it is published once per engine tick
    // instead of once per guest. Everything else is an answer to one pilot.
    if (message.scope === 'room') {
      const at = Date.now();
      if (this.lastBroadcast === message && at - this.lastBroadcastAt < 2000) return;
      this.lastBroadcast = message;
      this.lastBroadcastAt = at;
      this.relay.publish(this.outTopic, JSON.stringify(message));
      return;
    }
    this.relay.publish(this.outTopic, JSON.stringify({ ...message, to: clientId }));
  }

  _guestReceive(topic, envelope) {
    if (topic !== this.outTopic) return;
    const message = envelope;
    if (!message || typeof message.type !== 'string') return;
    this.lastHostAt = Date.now();
    if (message.to && message.to !== this.clientId) return;
    if (message.type === 'error' && this.settleJoin) {
      this.settleJoin.reject(message.error || 'CONNECT_FAILED');
      return;
    }
    if (message.type === 'roomJoined' && this.settleJoin) {
      this.settleJoin.resolve();
    }
    this.onMessage(message);
  }

  _tick(at) {
    if (!this.rooms) return;
    this.rooms.tick(at);
    for (const [clientId, entry] of this.bridges) {
      if (at - entry.lastSeen < PING_TIMEOUT_MS) continue;
      this.bridges.delete(clientId);
      this.rooms.leave(entry.bridge, false);
    }
  }

  _lost() {
    if (this.closing || this.lost) return;
    this.lost = true;
    this.onLost?.();
  }
}
