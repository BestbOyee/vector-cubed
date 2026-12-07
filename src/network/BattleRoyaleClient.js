import { RelayRoyale } from './RelayRoyale';

const STATE_INTERVAL_MS = 50;

/**
 * Browser side of the room session. It owns the peer link, keeps the latest
 * snapshot, and throttles transform packets to 20 Hz. React never sees
 * per-frame traffic: the flight loop reads snapshots directly and the lobby
 * subscribes only to room-level events.
 */
export class BattleRoyaleClient {
  constructor() {
    this.session = null;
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
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _emit(message) {
    for (const listener of this.listeners) listener(message);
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
      this._resetRoom();
    }
    this._emit(message);
  }

  _resetRoom() {
    this.room = null;
    this.selfId = null;
    this.match = null;
    this.snapshot = null;
    this.zone = null;
  }

  _startSession() {
    const session = new RelayRoyale({
      onMessage: (message) => {
        this.lastMessageAt = Date.now();
        this._handle(message);
      },
      onLost: () => {
        if (this.session !== session) return;
        this.session = null;
        this._resetRoom();
        this._emit({ type: 'disconnected' });
      },
    });
    this.session = session;
    return session;
  }

  async createRoom(options) {
    this.disconnect();
    const session = this._startSession();
    try {
      await session.host(options);
    } catch (error) {
      session.close();
      if (this.session === session) this.session = null;
      throw error;
    }
  }

  async joinRoom(options) {
    this.disconnect();
    const session = this._startSession();
    try {
      await session.join(options);
    } catch (error) {
      session.close();
      if (this.session === session) this.session = null;
      throw error;
    }
  }

  startMatch() {
    this.send({ type: 'start' });
  }

  send(message) {
    this.session?.send(message);
  }

  leave() {
    this.session?.send({ type: 'leave' });
    this.session?.close();
    this.session = null;
    this._resetRoom();
  }

  disconnect() {
    this.session?.close();
    this.session = null;
    this._resetRoom();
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

  sendPickup(cacheId, cacheType, tier = 0, module = null) {
    this.send({ type: 'pickup', cacheId, cacheType, tier, module });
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
