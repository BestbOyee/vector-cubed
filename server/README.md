# Vector³ companion server

Optional username/password accounts plus the **Sky Collapse** room relay. The game still boots and
saves locally without it; the server adds cloud profile sync and multiplayer rooms.

`npm run dev` and `npm run preview` do not need this process at all. The Vite adapter in
`vite.config.js` imports the relay and attaches it to the same HTTP server at `/ws`, so rooms work on
the page's own origin: one command, one terminal, no second port. The relay needs nothing but `ws`,
so that also works on locked-down machines where `better-sqlite3`/`bcrypt` cannot build — only the
account endpoints below require them.

Run this process when you want accounts, or a standalone host:

```bash
npm run server       # accounts + rooms, serves dist/ on 8787
npm run server:dev   # restart on file changes
npm run relay        # rooms only, no database
```

A standalone server keeps `/api` reachable in dev through the Vite proxy. It does not serve `/ws` to
the dev server any more; the in-process relay does.

## Playing on separate devices (LAN)

1. Expose Vite on the network; the relay comes up with it:

   ```bash
   npm run dev -- --host 0.0.0.0
   ```

2. On the host machine's browser, open the `Network` URL Vite prints (for example
   `http://192.168.1.20:5173`). Create a room in the **Royale** tab.
3. On each other device connected to the same network, open that same Vite URL, enter the five-
   character room code, and press **Join**. The host launches when everyone is in the lobby.

For a single-port production host, build first and bind the companion server to the LAN:

```bash
npm run build
HOST=0.0.0.0 npm run server
# players open http://<host-ip>:8787
```

The production server serves `dist/` and the WebSocket relay at `/ws` on the same origin. The
WebSocket has no authentication; anyone with the room code can join a lobby. Room state lives in
memory, so restarting the relay closes active rooms.

On a machine where `better-sqlite3` or `bcrypt` cannot be built (school Chromebooks, lab images),
skip this file and use `npm run relay` for a rooms-only host, or simply play through `npm run dev`,
which already serves rooms in-process. Accounts are the only feature that needs the native modules;
the game keeps saving to the browser as a guest either way.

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

## API

| Method | Path | Auth | Body |
| --- | --- | --- | --- |
| `GET` | `/api/health` | — | — |
| `POST` | `/api/register` | — | `{ username, password }` |
| `POST` | `/api/login` | — | `{ username, password }` |
| `GET` | `/api/profile` | Bearer | — |
| `PUT` | `/api/profile` | Bearer | `{ profile }` |

Callsigns are 3–16 letters, numbers or `_`, unique case-insensitively. Passwords are 6–72
characters. Registration creates the same starter profile as a guest (`src/game/profileDefaults.js`)
and returns `{ token, user, profile }`. Login returns the same shape with the saved profile.

```bash
curl -X POST http://127.0.0.1:8787/api/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"STRAY_01","password":"hunter2test"}'

curl http://127.0.0.1:8787/api/profile \
  -H "Authorization: Bearer $TOKEN"
```

Profile JSON is limited to 200 kB and request bodies to 256 kB. CORS is limited to localhost origins;
normal development goes through the Vite proxy. JWT claims carry the numeric user id in `sub` and the
callsign in `username`.

## Sky Collapse relay

`server/battleRoyale.js` attaches a `ws` server at `/ws`. It owns room membership, the match clock,
the ion-ring timeline, per-pilot health and eliminations; it does **not** run flight physics. Each
browser flies its own drone, sends transforms at 20 Hz, and receives a 15 Hz room snapshot.

| Client → relay | Purpose |
| --- | --- |
| `create` / `join` | Create a room or join a lobby by code |
| `start` | Host launches a lobby with 2–32 pilots |
| `state` | Position, attitude and velocity at 20 Hz |
| `hit` | A locally resolved projectile hit; target and damage are relayed |
| `selfHit` | Collision or map-hazard damage resolved locally |
| `pickup` | Claim a seeded nanite cache (`shield`, `overclock` or `ammo`); first claim wins |
| `leave` | Leave the room / eliminate the pilot mid-match |

| Relay → clients | Purpose |
| --- | --- |
| `roomJoined` / `lobby` | Room code and roster updates |
| `matchStart` | 320 m spawn point, map, roster, ring seed and server clock |
| `snapshot` | All pilot transforms, health, kills and current ring at 15 Hz |
| `damage` / `pickup` | Hull changes and accepted cache claims |
| `eliminated` | Kill feed events |
| `matchEnd` | Winner, standings and final elapsed time |

The relay caps one hit at 120 damage and validates room/roster/alive state, but hit claims are
client-detected. This is a casual room-code mode, not a competitive anti-cheat service. The ring
damage is server-owned and scales with each pilot's joined hull (4 %/s in phase 1 up to 15 %/s in the
final vortex). The ring collapses from the arena edge to 240 m at 2:00, 120 m at 3:30 and a 35 m final
vortex at 4:30 (for a 390 m arena). Nanite-cache positions are generated client-side from the match id;
the relay only adjudicates the first claim per cache id and applies the shield restoration. Match end
waits until at most one pilot remains.
