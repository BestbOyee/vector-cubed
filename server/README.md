# Vector³ companion server

Optional username/password accounts for Vector³. The game still boots and saves locally without it;
the server only adds cloud profile sync between devices.

```bash
npm run server       # one-shot
npm run server:dev   # restart on file changes
```

The Vite dev and preview configs proxy `/api` to `127.0.0.1:8787`, so start both:

```bash
npm run server
npm run dev
```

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
