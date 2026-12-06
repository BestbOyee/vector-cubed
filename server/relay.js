import http from 'node:http';
import { attachBattleRoyaleRelay } from './battleRoyale.js';

/**
 * Rooms-only relay.
 *
 * `server/index.js` adds accounts and needs better-sqlite3/bcrypt, which cannot
 * always be built on locked-down machines (school Chromebooks, lab images).
 * This entry point serves rooms with nothing but `ws`, so a standalone host
 * still gets multiplayer where only cloud profile sync is unavailable. Dev and
 * preview do not need it: they attach the same relay inside Vite.
 */
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

const server = http.createServer((req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'vector-cubed-relay', accounts: false }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'NOT_FOUND' }));
});

const battleRelay = attachBattleRoyaleRelay(server);

server.listen(PORT, HOST, () => {
  console.log(`[royale] rooms-only relay on http://${HOST}:${PORT} (accounts disabled)`);
});

function shutdown() {
  battleRelay.close();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
