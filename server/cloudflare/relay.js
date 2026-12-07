/**
 * Sky Collapse room relay — Cloudflare Worker + Durable Object.
 *
 * This is the same job the public MQTT broker does for the game, but on a
 * hostname you control: one Durable Object per room code, keeping the two roles
 * apart so the host's broadcasts go to every guest and guest packets go to the
 * host, exactly like the `.../in` and `.../out` topics.
 *
 * It is a dumb pipe on purpose. The room state, roster and match clock live in
 * the host's browser (see src/game/royaleRooms.js); the relay only moves bytes
 * and never inspects them, so the game's protocol does not change.
 *
 * Deploy:  npx wrangler deploy     (see wrangler.toml and server/README.md)
 * Protocol: wss://<host>/relay/rooms/<CODE>?role=host|guest
 * Health:   GET https://<host>/relay/health
 */

const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
const ROLE_HOST = 'host';
const ROLE_GUEST = 'guest';
const MAX_SOCKETS_PER_ROOM = 40;
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_MESSAGES_PER_SECOND = 120;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,OPTIONS',
  'access-control-allow-headers': 'content-type',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS },
  });
}

function attachmentOf(socket) {
  try {
    return socket.deserializeAttachment() ?? null;
  } catch {
    return null;
  }
}

/** Per-socket flood guard. Counters are per isolate and reset on hibernation. */
function underRateLimit(socket) {
  const now = Date.now();
  const bucket = socket.__rate;
  if (!bucket || now - bucket.start >= 1000) {
    socket.__rate = { start: now, count: 1 };
    return true;
  }
  bucket.count += 1;
  return bucket.count <= MAX_MESSAGES_PER_SECOND;
}

export class RoyaleRoom {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const role = url.searchParams.get('role');
    if (role !== ROLE_HOST && role !== ROLE_GUEST) return json({ error: 'bad_role' }, 400);
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return json({ error: 'upgrade_required' }, 426);
    }

    const sockets = this.state.getWebSockets();
    if (sockets.length >= MAX_SOCKETS_PER_ROOM) return json({ error: 'room_full' }, 503);

    // One host stream per room: the newest host wins and the previous socket is
    // dropped, so a reloaded tab or a recovered connection can take over at
    // once instead of waiting for a dead socket to time out.
    if (role === ROLE_HOST) {
      for (const socket of sockets) {
        if (attachmentOf(socket)?.role !== ROLE_HOST) continue;
        try {
          socket.close(1008, 'superseded');
        } catch {}
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ role, id: crypto.randomUUID() });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, data) {
    if (typeof data !== 'string') return; // the game speaks JSON text only
    if (data.length > MAX_MESSAGE_BYTES) {
      socket.close(1009, 'message_too_large');
      return;
    }
    if (!underRateLimit(socket)) {
      socket.close(1008, 'slow_down');
      return;
    }

    const meta = attachmentOf(socket);
    if (!meta) return;
    const target = meta.role === ROLE_HOST ? ROLE_GUEST : ROLE_HOST;
    for (const other of this.state.getWebSockets()) {
      if (other === socket) continue;
      const otherMeta = attachmentOf(other);
      if (otherMeta?.role !== target) continue;
      if (otherMeta.id === meta.id) continue;
      try {
        other.send(data);
      } catch {
        // A socket that dies mid-broadcast is cleaned up by the platform.
      }
    }
  }

  webSocketClose(socket) {
    try {
      socket.close(1000, 'closed');
    } catch {}
  }

  webSocketError(socket) {
    try {
      socket.close(1011, 'error');
    } catch {}
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (path === '/relay/health' || path === '/health') {
      return json({ ok: true, relay: 'sky-collapse', engine: 'durable-objects' });
    }

    const match = path.match(/\/relay\/rooms\/([^/]+)$/);
    if (!match) return json({ error: 'not_found' }, 404);

    let code;
    try {
      code = decodeURIComponent(match[1]).toUpperCase();
    } catch {
      return json({ error: 'bad_code' }, 400);
    }
    if (!ROOM_CODE_RE.test(code)) return json({ error: 'bad_code' }, 400);

    // One object per room: `in` and `out` traffic for a code always lands in the
    // same instance, which is what lets the two roles be paired up.
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
};
