# Vector³

A browser-based 3D drone combat sim. You fly a quad/hex/octo rotor craft over procedural
heightfield arenas, fight AI squadrons and a Dreadnought boss, and can drop into a 32-pilot battle
royale. React owns the HUD, Three.js owns everything visible, and a hand-written flight model owns
everything that moves.

No game engine, no physics library: the flight model, terrain, collision and most VFX are code.

```bash
npm install
npm run dev        # http://localhost:5173
```

Requires Node 18+ (developed on Node 24). The game runs entirely in the browser; the companion
server is optional and only adds accounts and cloud saves.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the built `dist/` locally |
| `npm run server` | Optional accounts/saves API, also serves `dist/` on `:8787` |
| `npm run server:dev` | Same, restarting on file changes |

## Controls

Defaults, all rebindable in **Settings → Controls**.

| Action | Key |
|---|---|
| Throttle up / down | `W` / `S` |
| Pitch up / down | `↑` / `↓` |
| Roll left / right | `←` / `→` |
| Yaw left / right | `A` / `D` |
| Boost (3 s burst, 12 s recharge) | `Shift` |
| Airbrake | `X` |
| Fire primary | `Space` or left mouse |
| Fire secondary | `Q` or right mouse |
| Ability | `F` |
| Reload / active reload | `R` |
| Cycle camera (chase / FPV / photo) | `C` |
| Vision mode (visual / thermal / …) | `V` |
| Stability assist (STAB / ACRO) | `G` |
| Pause | `Esc` |

## Modes

- **Campaign** — five levels per arena: two or three waves, then an extraction at the centre
  beacon, with a Dreadnought finale on level 5. Arenas unlock in chapter order. The briefing offers
  three mission perks (hull, gun damage, fire rate, thrust, magazine or payout); the pick lasts for
  that run only.
- **Survival** — endless waves on any unlocked arena, scored on kills and time.
- **Sky Collapse (battle royale)** — up to 32 pilots in a room code, dropping under a shrinking ion
  lid with caches, supply drops, a weapon ladder and an Aegis hunter-killer for stalled matches.
  Rooms are hosted by a player's browser and relayed over a public MQTT broker, so a static host is
  enough; see [`server/README.md`](server/README.md).
- **Duo survival** — a room mode next to Sky Collapse: up to four pilots share one arena and five
  hostile waves, and the last wave is a dreadnought with a three-drone escort. The room engine simulates the drones and owns every hull, so both guns damage the
  same machine; clients only mirror positions and draw the tracers. No storm, no bot pilots, no
  second drop. Paid per wave, per drone and for a full clear.
- **Time trial** — ten seeded gates around any unlocked arena, no hostiles, ranked by course time.
  A finished course that beats your best saves its path, so the next attempt races your own ghost.
  The active gate is bright and carries a light column, and the clock stops on the last ring.
- **Daily challenge** — one attempt per UTC day on a fixed arena and level. The plan is hashed from
  the date, so every client agrees without a server. The local attempt gate works for guests and
  offline; a signed-in pilot also posts to the day's board. A daily never writes campaign progress.

### Ghost runs and debrief telemetry

A campaign clear that beats your best time saves its flight path. The next run on that arena and
level shows it as a translucent cyan hull that banks into its own turns, so a level is a race
against your last one. A time trial keeps its own ghost per arena, replayed on the course clock. Ghosts live in `localStorage` (`drone-combat-ghosts-v1`), never in the
profile: about 6 kB per minute of flight.

The debrief now prints combat telemetry as well as the clock: accuracy, damage dealt, damage taken,
best single hit, collisions and damage per second. `CombatManager` keeps those counters per run and
resets them with the mission.

## Airframes

Seven chassis, each with its own mass/thrust/drag profile, two secondary slots and an ability.

| Airframe | Role |
|---|---|
| STRAY-01 "Vagrant" | Starter utility quad — overcharge capacitor (instant reload, +35% fire rate) |
| TRNT-06 "Tempest" | Flak platform — static radial pulse deflects fire and shocks drones inside 25 m |
| NX-22 "Kestrel Talon" | Light interceptor — kinetic warp dash blinks 65 m along the nose |
| HVK-08 "Ironclad" | Armoured gunship — hard-light aegis absorbs 80% of damage for 6 s |
| SPCTR-04 "Nightshade" | Stealth frame — thermal cloak breaks every lock for 5.5 s |
| ZEPH-99 "Archon" | Rail platform — rounds pierce shields for 50% direct hull damage; Chronos slows hostile rotors and guns |
| AEGIS-X "Ascendant" | Endgame frame — singularity well drags drones in, then detonates for 400 |

## Arenas

Verdant Park · Neon Cyber City · Canyon Desert · Arctic Tundra · Volcanic Wasteland · Orbital
Station · Flooded Megacity · Storm Front · Desert Dust Storm · Bioluminescent Jungle.

Each is a registered map module: its own heightfield, props, colliders, lighting preset, HDR
environment, atmosphere and ambience beds.

## Tech

- **React 18** + **Vite 5** + **Tailwind CSS 4**, plain JSX (no TypeScript)
- **Three.js 0.186** — custom flight model, cascaded shadow maps, procedural terrain shaders
- **postprocessing** (pmndrs) — merged HDR pass (motion blur, bloom, exposure, ACES) and a display
  pass (chromatic aberration, grade, visor)
- **Howler** + Web Audio — recorded layers under a procedural rotor/weapons/ambience graph, plus a
  positional layer with Doppler and terrain occlusion
- **Draco GLB airframes**, ambientCG PBR sets, Poly Haven HDRIs, an OpenGameArt explosion flipbook
- **gsap** for HUD/reward animation, **stats-gl** and **tweakpane** for dev-only profiling and tuning

## Project layout

```
src/
  components/     HUD, menus, lobby, result screens
  hooks/          useWorld (scene + renderer), useFlightLoop (sim + render loop), useGameShell
  physics/        DronePhysics, CombatManager, EnvironmentManager
  game/           airframes, campaign, profile, settings, narrative, airframe GLB loader
  maps/           one module per arena (terrain, props, colliders, atmosphere)
  audio/          EngineSound, SfxSamples, SpatialAudio, menu music, radio
  postfx/         custom postprocessing effects
  dev/            dev-only perf overlay and flight tuner
  utils/          terrain material, PBR sets, HDRI environment, collider grid
public/           HDRIs, PBR maps, GLB hulls, SFX, Draco decoder
server/           optional Express + SQLite accounts/saves API
docs/             architecture and agent notes
```

## Assets

All art and audio is CC0 except the fonts (SIL OFL). Every file, source and licence is listed in
[`CREDITS.md`](CREDITS.md).

## Development notes

- Log in with **`DEV` / `DEV`** for an unlocked local account: infinite Scrap, every airframe, map
  and operation, plus the DEV panel (invulnerability, time scale, wave/boss control).
- In a DEV session the mission also gets a **stats-gl** overlay (FPS, CPU/GPU frame time, draw
  calls) and a **tweakpane** flight tuner bound to the live physics model, with JSON export.
- The renderer adapts its resolution to hold the frame budget; the post chain runs on a 4× MSAA
  half-float target.
- `docs/architecture.md` is the source of truth for how the systems fit together;
  `docs/AGENTS.md` holds the conventions to follow when changing them.
