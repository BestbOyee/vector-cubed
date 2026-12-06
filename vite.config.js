import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// Cloud saves live in the optional account server. Proxying keeps the client on
// one origin in dev and preview, so the JWT never needs a CORS workaround.
const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:8787',
    changeOrigin: false,
  },
};

/**
 * Sky Collapse rooms are served by the Vite process itself: the relay attaches
 * a WebSocket server at `/ws` to the dev/preview HTTP server. Nothing extra is
 * spawned and nothing listens on a second port, so creating a room works in one
 * terminal, on locked-down machines, and in hosted previews that only run Vite.
 * The relay only needs `ws`; accounts stay in the optional `server/index.js`.
 */
function inProcessRelay() {
  let relay = null;

  const attach = (server) => {
    const httpServer = server.httpServer;
    if (relay || !httpServer) return;
    import('./server/battleRoyale.js')
      .then(({ attachBattleRoyaleRelay }) => {
        relay = attachBattleRoyaleRelay(httpServer);
        console.log('[royale] in-process room relay on /ws');
        httpServer.once('close', () => {
          relay?.close();
          relay = null;
        });
      })
      .catch((error) => {
        console.error('[royale] room relay failed to start:', error);
      });
  };

  return {
    name: 'sky-collapse-relay',
    apply: 'serve',
    configureServer: attach,
    configurePreviewServer: attach,
  };
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    inProcessRelay(),
  ],
  server: {
    proxy: API_PROXY,
  },
  preview: {
    proxy: API_PROXY,
  },
});
