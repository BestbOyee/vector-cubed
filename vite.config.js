import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// The optional commander server is a sibling Node process. Proxying keeps the
// client on one origin in dev and preview, so the JWT never needs a CORS
// workaround for normal play.
const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:8787',
    changeOrigin: false,
  },
  // Same-origin WebSocket for the battle-royale relay. Vite proxies the
  // upgrade, so a phone on the LAN only needs the dev server's address.
  '/ws': {
    target: 'ws://127.0.0.1:8787',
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
