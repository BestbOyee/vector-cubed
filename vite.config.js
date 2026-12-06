import { spawn } from 'node:child_process';
import net from 'node:net';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// The optional commander server is a sibling Node process. Proxying keeps the
// client on one origin in dev and preview, so the JWT never needs a CORS
// workaround for normal play.
const RELAY_PORT = 8787;
const API_PROXY = {
  '/api': {
    target: `http://127.0.0.1:${RELAY_PORT}`,
    changeOrigin: false,
  },
  // Same-origin WebSocket for the battle-royale relay. Vite proxies the
  // upgrade, so a phone on the LAN only needs the dev server's address.
  '/ws': {
    target: `ws://127.0.0.1:${RELAY_PORT}`,
    ws: true,
  },
};

function relayListening(port = RELAY_PORT) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (listening) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(600, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * Sky Collapse needs a relay for rooms, and one terminal is enough: the dev and
 * preview servers start it and stop it with themselves. If the account server
 * cannot load its native database (school Chromebooks and other locked-down
 * machines), the rooms-only entry point takes over so multiplayer still works.
 */
function companionRelay() {
  let child = null;
  let stopping = false;
  let fallingBack = false;

  const stop = () => {
    stopping = true;
    child?.kill('SIGTERM');
    child = null;
  };

  const launch = (entry, { onFail } = {}) => {
    const proc = spawn(process.execPath, [entry], { stdio: 'inherit' });
    child = proc;
    proc.once('exit', (code) => {
      if (child === proc) child = null;
      if (stopping) return;
      onFail?.(code);
    });
    return proc;
  };

  const start = async () => {
    if (child || (await relayListening())) return;
    launch('server/index.js', {
      onFail: async () => {
        if (stopping || fallingBack) return;
        fallingBack = true;
        // A restart can hand the port to the previous process for a moment.
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (await relayListening()) return;
        console.warn('[relay] account server unavailable; starting rooms-only relay.');
        launch('server/relay.js');
      },
    });
  };

  const attach = (server) => {
    start();
    server.httpServer?.once('close', stop);
  };

  process.once('exit', stop);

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
    companionRelay(),
  ],
  server: {
    proxy: API_PROXY,
  },
  preview: {
    proxy: API_PROXY,
  },
});
