# Vector³ companion server

Optional username/password accounts and cloud profile saves. Rooms do **not** use it: Sky Collapse
relays through a public MQTT broker, so a plain static host is enough for multiplayer.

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
3. Friends open the same page on their own device, type the code and press **Join**. Traffic is relayed
   over one secure WebSocket on port 443, so a network that allows ordinary HTTPS — including school
   Chromebooks — can join.

The host's tab must stay open for the room to exist, and a closed tab ends the match. A room survives
the end of a match: everyone stays linked and the host can press Launch again for another drop.

### Relays

Five anonymous brokers, tried **in order**, first one that answers carries the room:

| Order | Endpoint | Port | Notes |
| --- | --- | --- | --- |
| 1 | `public.cloud.shiftr.io/mqtt` | 443 | `public` / `public`, nothing to sign up for |
| 2 | `iot.coreflux.cloud/mqtt` | 443 | second account-free relay on the HTTPS port |
| 3 | `test.mosquitto.org` | 8081 | Eclipse's classic test server |
| 4 | `broker.hivemq.com/mqtt` | 8884 | HiveMQ sandbox |
| 5 | `broker.connectmq.com/mqtt` | 8084 | last resort, ~10 % packet loss at 12.5 Hz |

**The order is deliberately deterministic, not a race.** Two pilots only meet if they end up on the
same broker, and the only thing they share is the room code — so both walk the same list and stop at
the same first reachable entry. A parallel race would connect the host to one broker and a guest to
another, and the join would time out with both sides looking healthy. Each attempt gets a 3 s budget,
so a network that allows only the third relay opens a room in roughly 6–7 s rather than 21.

They are public test brokers: topics are readable by anyone who knows the room code and there is no
uptime guarantee. To use your own broker, set `VITE_ROYALE_BROKER=wss://host:port/mqtt` at build
time (it is tried before all five).

No account is involved anywhere in this path. The account-free ceiling is what public infrastructure
offers: EMQX on 8084 and `mqtt.eclipseprojects.io:443` are unreliable or dead, `mqtt.tyckr.io` did not
answer on any WebSocket port, and bevywise has no `wss` listener at all. Services that would widen
the odds further — Ably, PubNub, a Cloudflare Worker — need an account.

### Testing it on the Chromebook

1. Open the site, choose the **Royale** tab.
2. In the **Relay check** row press **Test connection**. Each relay is listed with a verdict:
   `reachable · 97 ms` means DNS, TLS, the WebSocket upgrade and MQTT all work from that device;
   `blocked` or `no answer` means this network drops that endpoint.
   - Anything above zero reachable: rooms work here. Press **Create room** on one device and
     **Join** the five-character code on another.
   - `0/5` reachable: the network blocks every relay. Nothing that can be installed client-side fixes
     it; the options are a different network, or asking IT to allow one hostname and pointing
     `VITE_ROYALE_BROKER`/`VITE_ROYALE_WORKER_URL` at a relay there.
3. Once in a room, the header should read `1/32 linked` on the host and `2/32` after a second pilot
   joins. Launch needs two pilots; the match then shows `ALIVE 2/2`.
4. After the match, the debrief's **Back to the room** returns everyone to the lobby with the same
   code, and the host can launch again.

WebRTC was the previous transport and no longer is: school networks block the direct peer routes a
data channel needs, and the free public TURN credentials that could have relayed it were shut down in
October 2026, so a managed Chromebook could create a room but never complete a join.

### Your own relay on the site's domain (`server/cloudflare/`)

If a district blocks *foreign* hostnames by category, no third-party broker will pass — but the
hostname the game is served from already does. `server/cloudflare/` is a ~150-line Cloudflare Worker
plus one Durable Object per room code that does the same job as the public broker on your own domain.
It is a dumb pipe: room state and the match clock still live in the host's browser, so the game's
protocol is unchanged.

```bash
cd server/cloudflare
npx wrangler deploy          # first run asks you to log in to Cloudflare
npx wrangler dev             # local relay on http://127.0.0.1:8788
```

Then put the site on a Cloudflare zone (a Pages custom domain works) and route only `/relay/*` to the
Worker — uncomment the `routes` line in `wrangler.toml`:

```toml
routes = [{ pattern = "play.example.com/relay/*", zone_name = "example.com" }]
```

Build the client with the relay enabled, and it is tried before the public brokers:

```bash
VITE_ROYALE_RELAY=worker npm run build
```

`npm run dev` and `npm run preview` already proxy `/relay` to `127.0.0.1:8788`, so the same-origin path
works locally without a custom domain. If the Worker is missing or unreachable the client falls back
to the public brokers on its own (about two seconds), and `VITE_ROYALE_WORKER_URL=wss://host/relay`
points it at a Worker on another hostname.

Cost and limits on the free plan: 100,000 requests/day, WebSocket messages routed through a Worker are
not counted as requests, and Durable Objects must use the SQLite storage backend (`new_sqlite_classes`
in `wrangler.toml` already does). One Durable Object per five-character code, hibernating when a room
is idle.

Things it does not hide:

- **Room codes are the only secret.** The relay pairs a host with its guests; anyone who guesses or is
told a code can join, and the newest host connection takes the room over (that is what makes a
reloaded tab work).
- **A short code space is guessable** (about 33 million combinations); five characters is a classroom
  convenience, not authentication.
- **Cross-site requests are allowed** (the health check sends `access-control-allow-origin: *`), so
  another site could talk to your Worker if it knew a live room code.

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
