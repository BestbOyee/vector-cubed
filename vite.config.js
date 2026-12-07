import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// Cloud saves live in the optional account server. Proxying keeps the client on
// one origin in dev and preview, so the JWT never needs a CORS workaround.
const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:8787',
    changeOrigin: false,
  },
  // The optional same-origin room relay (server/cloudflare). Proxying keeps the
  // client on one origin so `wss://<this host>/relay` behaves exactly as it will
  // once the Worker is deployed next to the site.
  '/relay': {
    target: 'http://127.0.0.1:8788',
    changeOrigin: false,
    ws: true,
  },
};

export default defineConfig({
  plugins: [
    tailwindcss(),
  ],
  server: {
    proxy: API_PROXY,
  },
  preview: {
    proxy: API_PROXY,
  },
});
