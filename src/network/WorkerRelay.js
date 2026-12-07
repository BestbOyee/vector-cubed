/**
 * Same-origin room relay: the browser end of server/cloudflare/relay.js.
 *
 * It is a drop-in for MqttRelay — same `connect` / `subscribe` / `publish` /
 * `close` shape, same `(topic, payload)` callback — so RelayRoyale's host and
 * guest code does not care which transport it got. The topic only names the
 * room and the role; one WebSocket carries the traffic.
 *
 * Why it exists: a strict school filter usually decides by hostname. A relay on
 * the hostname the game already loads from never has to be allowed separately,
 * and it is the only free option that keeps working when *foreign* domains are
 * blocked but ordinary HTTPS is not.
 */

const TOPIC_RE = /vc3royale\/v\d+\/([A-Z0-9]+)\/(in|out)$/;
const DEFAULT_PATH = '/relay';
const HEALTH_TIMEOUT_MS = 2500;
const RECONNECT_DELAYS = [400, 900, 1600, 2600, 4000, 6000];
const MAX_QUEUED = 60;

function pageUrl() {
  return typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/';
}

function resolveBase(url) {
  const base = new URL(url || import.meta.env?.VITE_ROYALE_WORKER_URL || DEFAULT_PATH, pageUrl());
  return base;
}

function httpUrl(base, path) {
  const url = new URL(base.href);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  url.search = '';
  return url;
}

export class WorkerRelay {
  constructor({ url, onMessage, onStatus } = {}) {
    this.base = resolveBase(url);
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.socket = null;
    this.code = null;
    this.role = null;
    this.topic = null;
    this.queue = [];
    this.attempt = 0;
    this.closed = false;
    this.lost = false;
    this.reconnectTimer = null;
  }

  /**
   * Resolve the relay and prove it is there before the room UI moves on. The
   * budget is clamped: a same-origin health check answers instantly, and when
   * the Worker is not deployed the caller should fall through to the public
   * brokers in a couple of seconds, not spend the whole connect timeout.
   */
  async connect(timeoutMs = HEALTH_TIMEOUT_MS) {
    const budget = Math.min(timeoutMs, HEALTH_TIMEOUT_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    try {
      const response = await fetch(httpUrl(this.base, '/health'), {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('CONNECT_FAILED');
      const body = await response.json().catch(() => ({}));
      if (!body?.ok) throw new Error('CONNECT_FAILED');
    } catch (error) {
      throw new Error(error?.name === 'AbortError' ? 'CONNECT_TIMEOUT' : 'CONNECT_FAILED');
    } finally {
      clearTimeout(timer);
    }
  }

  /** The topic carries the room code and the role: `.../<CODE>/in|out`. */
  subscribe(topic) {
    const match = TOPIC_RE.exec(String(topic || ''));
    this.topic = topic;
    if (!match) return;
    this.code = match[1];
    this.role = match[2] === 'in' ? 'host' : 'guest';
    this._open();
  }

  publish(topic, payload) {
    if (typeof payload !== 'string') return;
    if (this.socket && this.socket.readyState === 1) {
      this.socket.send(payload);
      return;
    }
    // Before the socket opens (the host subscribes, then creates the room) or
    // during a reconnect, hold the newest packets rather than dropping them.
    this.queue.push(payload);
    if (this.queue.length > MAX_QUEUED) this.queue.shift();
  }

  close() {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.queue.length = 0;
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close();
    } catch {}
  }

  _open() {
    if (this.closed || !this.code || !this.role) return;
    const url = new URL(this.base.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/rooms/${this.code}`;
    url.search = `?role=${this.role}`;

    let socket;
    try {
      socket = new WebSocket(url.href);
    } catch {
      this._scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (this.closed || this.socket !== socket) return;
      this.attempt = 0;
      const pending = this.queue.splice(0, this.queue.length);
      for (const payload of pending) {
        try {
          socket.send(payload);
        } catch {
          this.queue.push(payload);
        }
      }
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      if (typeof event.data !== 'string') return;
      this.onMessage?.(this.topic, event.data);
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this._scheduleReconnect();
    };

    socket.onerror = () => {
      // onclose always follows; reconnection is handled there.
    };
  }

  _scheduleReconnect() {
    if (this.closed) return;
    const delay = RECONNECT_DELAYS[this.attempt];
    if (delay === undefined) {
      this._lost();
      return;
    }
    this.attempt += 1;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._open();
    }, delay);
  }

  _lost() {
    if (this.closed || this.lost) return;
    this.lost = true;
    this.onStatus?.('lost');
  }
}
