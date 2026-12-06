const STATE_INTERVAL_MS = 50;
const DEFAULT_WS_PORT = 8787;

function socketUrl() {
  const override = import.meta.env.VITE_ROYALE_WS_URL;
  if (override) return override;
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${window.location.host}/ws`;
}

/**
 * Browser side of the room relay. It owns one WebSocket, keeps the latest
 * server snapshot, and throttles transform packets to 20 Hz. React never sees
 * per-frame traffic: the flight loop reads snapshots directly and the lobby
 * subscribes only to room-level events.
 */
export class BattleRoyaleClient {
  constructor() {
    this.socket = null;
    this.connectPromise = null;
    this.listeners = new Set();
    this.room = null;
    this.selfId = null;
    this.match = null;
    this.snapshot = null;
    this.zone = null;
    this.lastStateSent = 0;
    this.lastMessageAt = 0;
    this.serverOffset = 0;
    this.connectedAt = 0;
    this.closing = false;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _emit(message) {
    for (const listener of this.listeners) listener(message);
  }

  connect() {
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;

    this.closing = false;
    this.connectPromise = new Promise((resolve, reject) => {
      const socket = new WebSocket(socketUrl());
      this.socket = socket;
      let settled = false;
      let opened = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        this.connectPromise = null;
        reject(new Error('CONNECT_TIMEOUT'));
      }, 6000);

      socket.onopen = () => {
        if (settled) return;
        settled = true;
        opened = true;
        clearTimeout(timeout);
        this.connectedAt = Date.now();
        resolve();
      };

      socket.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        this.lastMessageAt = Date.now();
        this._handle(message);
      };

      socket.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.connectPromise = null;
        reject(new Error('CONNECT_FAILED'));
      };

      socket.onclose = () => {
        clearTimeout(timeout);
        // A retry can already own a newer socket; this one is done either way.
        const current = this.socket === socket;
        if (current) {
          this.socket = null;
          this.connectPromise = null;
        }
        if (!opened) {
          // The relay was never reached (no process listening, blocked port or
          // a dead proxy). Report it as an offline relay, not as a dropped
          // session, and let the lobby offer a retry.
          if (!settled) {
            settled = true;
            reject(new Error('CONNECT_FAILED'));
          }
          return;
        }
        // A deliberate leave() closes the socket too; that is not a lost link.
        if (!current || this.closing) return;
        this._emit({ type: 'disconnected' });
      };
    });

    return this.connectPromise;
  }

  _handle(message) {
    if (message.type === 'roomJoined') {
      this.selfId = message.selfId;
      this.room = message.room;
    } else if (message.type === 'lobby') {
      this.room = message.room;
    } else if (message.type === 'matchStart') {
      this.selfId = message.selfId;
      this.room = message.room;
      this.match = message;
      this.zone = message.zone;
      this.serverOffset = Number(message.serverNow) - Date.now();
    } else if (message.type === 'snapshot') {
      this.snapshot = message;
      this.zone = message.zone;
      this.serverOffset = Number(message.now) - Date.now();
    } else if (message.type === 'matchEnd') {
      this.room = message.room;
    } else if (message.type === 'left') {
      this.room = null;
      this.match = null;
      this.snapshot = null;
    }
    this._emit(message);
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  async createRoom({ callsign, droneId, hull, mapId, arenaRadius }) {
    await this.connect();
    this.send({ type: 'create', callsign, droneId, hull, mapId, arenaRadius });
  }

  async joinRoom({ callsign, droneId, hull, code }) {
    await this.connect();
    this.send({ type: 'join', callsign, droneId, hull, code });
  }

  startMatch() {
    this.send({ type: 'start' });
  }

  leave() {
    this.send({ type: 'leave' });
    this.room = null;
    this.match = null;
    this.snapshot = null;
    this.zone = null;
  }

  disconnect() {
    this.closing = true;
    this.leave();
    this.socket?.close();
    this.socket = null;
    this.connectPromise = null;
  }

  sendState(state, now = performance.now()) {
    if (now - this.lastStateSent < STATE_INTERVAL_MS) return;
    this.lastStateSent = now;
    this.send({
      type: 'state',
      x: state.x,
      y: state.y,
      z: state.z,
      yaw: state.yaw,
      pitch: state.pitch,
      roll: state.roll,
      vx: state.vx,
      vy: state.vy,
      vz: state.vz,
    });
  }

  sendHit(targetId, damage, source = 'LASER') {
    this.send({ type: 'hit', targetId, damage, source });
  }

  sendSelfHit(damage, source = 'IMPACT') {
    this.send({ type: 'selfHit', damage, source });
  }

  sendPickup(cacheId, cacheType) {
    this.send({ type: 'pickup', cacheId, cacheType });
  }

  get self() {
    return this.snapshot?.players.find((player) => player.id === this.selfId) ?? null;
  }

  get remotePlayers() {
    return (this.snapshot?.players ?? []).filter((player) => player.id !== this.selfId);
  }

  get aliveCount() {
    return this.snapshot?.players?.filter((player) => player.alive).length ?? this.room?.players?.filter((player) => player.alive).length ?? 0;
  }

  get elapsed() {
    return this.snapshot?.elapsed ?? this.match?.elapsed ?? 0;
  }

  get currentZone() {
    return this.zone;
  }
}

export { DEFAULT_WS_PORT };
