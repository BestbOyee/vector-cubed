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
