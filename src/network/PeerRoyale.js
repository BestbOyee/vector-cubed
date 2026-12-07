import Peer from 'peerjs';
import { createRoyaleRooms, makeRoomCode } from '../game/royaleRooms';

const PEER_PREFIX = 'vc3-royale-';
const TICK_MS = 50;
const OPEN_TIMEOUT_MS = 12000;
const JOIN_TIMEOUT_MS = 12000;

function peerOptions() {
  return {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    },
  };
}

/**
 * Serverless Sky Collapse rooms.
 *
 * The pilot who presses Create room is the authority: their browser runs the
 * shared room engine and every other pilot reaches them over a WebRTC data
 * channel. PeerJS's public broker is used only to swap connection offers, so
 * the site works from any static host with no relay process and no account.
 */
export class PeerRoyale {
  constructor({ onMessage, onLost }) {
    this.onMessage = onMessage;
    this.onLost = onLost;
    this.peer = null;
    this.rooms = null;
    this.local = null;
    this.guest = null;
    this.timer = null;
    this.connections = new Set();
    this.closing = false;
  }

  async host(payload) {
    this.closing = false;
    this.rooms = createRoyaleRooms();

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeRoomCode();
      try {
        await this._openPeer(`${PEER_PREFIX}${code}`);
      } catch (error) {
        if (error.code === 'CODE_TAKEN') continue;
        this._teardown();
        throw error;
      }

      // The host plays through the same engine as everyone else: its local
      // connection loops authority messages straight back to the client.
      this.local = { ready: true, send: (message) => this.onMessage(message) };
      this.rooms.createRoom(this.local, { ...payload, code });
      this.peer.on('connection', (connection) => this._accept(connection));
      this.timer = setInterval(() => this.rooms?.tick(Date.now()), TICK_MS);
      return code;
    }

    this._teardown();
    throw new Error('ROOM_CODE_EXHAUSTED');
  }

  async join(payload) {
    this.closing = false;
    await this._openPeer(null);
    const code = String(payload.code || '').trim().toUpperCase();
    const connection = this.peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
    this.guest = connection;

    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.peer?.off('error', onPeerError);
        fn(value);
      };
      const onPeerError = (error) => {
        if (error?.type === 'peer-unavailable') finish(reject, new Error('ROOM_NOT_FOUND'));
        else finish(reject, new Error('CONNECT_FAILED'));
      };
      const timer = setTimeout(() => finish(reject, new Error('CONNECT_TIMEOUT')), JOIN_TIMEOUT_MS);

      this.peer.on('error', onPeerError);
      connection.on('open', () => finish(resolve));
      connection.on('error', () => finish(reject, new Error('CONNECT_FAILED')));
    });

    connection.on('data', (data) => this.onMessage(data));
    connection.on('close', () => {
      if (!this.closing) this.onLost?.();
    });
    connection.send({ type: 'join', code, ...payload });
  }

  send(message) {
    if (this.rooms) {
      this.rooms.handle(this.local, message);
      return;
    }
    if (this.guest?.open) this.guest.send(message);
  }

  close() {
    this.closing = true;
    clearInterval(this.timer);
    this.timer = null;
    for (const entry of this.connections) entry.connection.close();
    this.connections.clear();
    this.guest?.close();
    this.guest = null;
    this._teardown();
  }

  _teardown() {
    clearInterval(this.timer);
    this.timer = null;
    this.rooms?.dispose();
    this.rooms = null;
    this.local = null;
    this.connections.clear();
    this.peer?.destroy();
    this.peer = null;
  }

  _openPeer(id) {
    return new Promise((resolve, reject) => {
      const peer = id ? new Peer(id, peerOptions()) : new Peer(peerOptions());
      this.peer = peer;
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      const timer = setTimeout(() => finish(reject, new Error('CONNECT_TIMEOUT')), OPEN_TIMEOUT_MS);

      peer.on('open', () => finish(resolve));
      peer.on('error', (error) => {
        if (error?.type === 'unavailable-id') {
          peer.destroy();
          if (this.peer === peer) this.peer = null;
          const taken = new Error('CODE_TAKEN');
          taken.code = 'CODE_TAKEN';
          finish(reject, taken);
          return;
        }
        finish(reject, new Error(error?.type === 'network' || error?.type === 'server-error' ? 'CONNECT_FAILED' : 'CONNECT_FAILED'));
      });
    });
  }

  _accept(connection) {
    const entry = { connection };
    const bridge = {
      ready: false,
      // Only the host's own button may open a room; guests join by code.
      allowCreate: false,
      send: (message) => {
        if (connection.open) connection.send(message);
      },
    };
    this.connections.add(entry);

    const drop = () => {
      if (!this.connections.delete(entry)) return;
      this.rooms?.leave(bridge, false);
    };

    connection.on('open', () => {
      bridge.ready = true;
    });
    connection.on('data', (data) => {
      if (!this.rooms) {
        drop();
        return;
      }
      this.rooms.handle(bridge, data);
    });
    connection.on('close', drop);
    connection.on('error', drop);
  }
}
