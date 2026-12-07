# Vector³ companion server

Optional username/password accounts and cloud profile saves. Rooms do **not** use it: Sky Collapse is
peer-to-peer, so a plain static host is enough for multiplayer.

```bash
npm run server       # accounts + serves dist/ on 8787
npm run server:dev   # restart on file changes
```

The Vite dev server proxies `/api` here, so `npm run dev` plus this process gives you cloud saves
while you work. Without it the game still boots, saves locally and hosts rooms.

## Sky Collapse without any server

1. Publish `dist/` anywhere static (or run `npm run dev` locally).
2. One pilot opens the **Royale** tab and presses **Create room**. Their browser becomes the room
   authority and shows a five-character code.
3. Friends open the same page on their own device, type the code and press **Join**. Browsers connect
   directly over WebRTC; PeerJS's public broker is only used to exchange the connection offers.

The host's tab must stay open for the room to exist, and a closed tab ends the match. Strict school
or office firewalls can block WebRTC, in which case a join fails with a connection error rather than
a room error.

## Playing on separate devices (LAN)

The same flow works on a home network with no extra steps: expose the dev server with
`npm run dev -- --host 0.0.0.0`, open the printed `Network` URL on each device and share the code.
Nothing else needs to be running.

## Accounts

For a single-port production host, build first and bind the server to the LAN:

```bash
npm run build
HOST=0.0.0.0 npm run server
# players open http://<host-ip>:8787
```

The server serves `dist/` and the `/api` endpoints on the same origin. Endpoints are
`POST /api/register`, `POST /api/login`, `GET /api/profile`, `PUT /api/profile` and `GET /api/health`;
profile reads/writes require `Authorization: Bearer <JWT>`. Profile JSON is capped at 200 kB and JSON
bodies at 256 kB.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `JWT_SECRET` | dev fallback | **Set this outside local development** |
| `TOKEN_TTL` | `30d` | JWT lifetime |
| `GAME_DB_PATH` | `server/data/game.db` | SQLite file |

`server/data/` (database + WAL files) and `.env` are gitignored. Delete `server/data/` to reset all
local accounts. Passwords are bcrypt-hashed with 10 rounds and never stored or logged in plain text.

`better-sqlite3` and `bcrypt` are native modules. On a locked-down machine where they cannot build,
skip this server: rooms and local saves need neither.
