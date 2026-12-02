# AGENTS.md — Rules & Working Backlog for AI Assistants

This file governs development on the Drone Combat Simulator. Read it **and**
`docs/architecture.md` before writing code. `docs/architecture.md` is the as-built source of truth;
this file is how to work on it and what to do next.

---

## 1. Golden rules

1. **NO EXTERNAL ASSETS.** No `.gltf`, `.obj`, `.fbx`, `.png`, `.jpg`, `.mp3`, `.wav`, icon fonts or
   fetched textures/fonts in `src/`. Geometry is Three.js primitives and procedural deformation;
   textures come from `src/utils/proceduralTextures.js`; audio, when re-enabled, from
   `src/audio/EngineSound.js` via the Web Audio API (currently unwired).
2. **READ BEFORE PATCHING.** Never produce a diff for a file whose current contents you have not
   seen in this session. If it is missing from context, open it (or ask for it) first. Do not guess
   line numbers, constants or function signatures.
3. **CAMERA LOOK-AT STAYS YAW-ONLY.** Chase camera target is `physics.position + (0, 0.8, 0)`;
   heading comes from `rotation.y` only. Full pitch/roll look-at was tried before and made flight
   feel inverted. Do not reintroduce it.
4. **LIFT AND CRUISE STAY DECOUPLED.** `liftForce` is world `+Y`, driven by throttle only.
   Horizontal motion comes from `horizontalThrustForce` (`cruiseThrustFactor`), with its `Y`
   component zeroed. Tilting must never cause uncontrolled climb or fall.
5. **NO DEFENSIVE BLOAT.** Write direct, complete code. No speculative try/catch, no fallback chains
   for conditions that cannot occur, no abstractions for a single caller. Guard only real failure
   points (WebGL init, audio context, missing map module).
6. **NO THIRD-PARTY PHYSICS OR STATE LIBRARIES.** The flight model and the React state shape are
   intentionally hand-written. Check `package.json` before reaching for any dependency; the current
   runtime deps are only React, Three, lucide-react and Tailwind.
7. **NO SILENT SCOPE CREEP.** Do what was asked plus the verification it needs. If a task implies a
   refactor or a new dependency, flag it first; it does not come free with the fix.

---

## 2. Contracts you must preserve

### 2.1 Map module (`src/maps/types.js`)

Every `src/maps/<id>/index.js` exports `createMapModule({...})` with:

```js
generateTerrain(scene)                 // -> { mesh, getHeightAt(x,z), noise2D }
generateProps(scene, THREE, getHeightAt, noise2D)
                                       // -> { entries: [{ mesh, dispose() }], colliders: [{x,y,z,radius}] }
generateAtmosphere(scene, THREE, getHeightAt)
                                       // -> { update(delta, elapsed, playerPos), dispose() }
generateHazards(scene, THREE)          // -> [{ x, z, radius }]
dispose(scene, built)                  // removes meshes, disposes geometry/material/textures
ambienceTrackId                        // string | null
arenaRadius                            // number, default 390
```

Non-negotiable details:

- `colliders` are **world-space sphere centres** used by `DronePhysics` every frame. A prop without a
  collider is a bug, not a style choice.
- Everything added to `scene` must be removable through `dispose(scene, built)`. Texture maps count.
- `getHeightAt` is the analytic heightfield sampler. Never place props at `y = 0`; never hardcode
  ground level.
- Props are instanced (`createInstancedProps` / `createInstancedPropVariants`) for anything repeated
  more than a handful of times. Do not add 40 `Mesh`es in a loop.
- Register the module in `src/maps/registry.js`; every arena comes from the registry now, with no
  legacy branch in `App.jsx`. Half-migrated maps are how this project got into its current state.
- `arenaRadius` belongs to the module. Use 390 unless the playable surface is smaller (orbital is
  360); never reintroduce a global `migrated ? 390 : 190` switch.

### 2.2 World scale

- Map modules: `ARENA_SIZE = 800`, play radius from `module.arenaRadius` (390 default, 360 orbital),
  camera far 1000.
- Anything that maps world space to HUD space must take the active map's extent, not a hardcoded
  half-extent.
- Orbital uses a 390 m octagonal deck with a 360 m play radius; its `gravityScale` is the documented
  0.35 low-gravity value, not true zero-G.

### 2.3 Terrain and ground

- Bolts, probes, enemies, spawn rings and camera collision all need terrain awareness. Any new
  system that "hits the ground" asks `getHeightAt`, not `y = 0`.
- `createTerrainMaterial(detailType, opts)` is the only ground material. In the shader the **detail**
  set is what cliffs keep and the **splat** set is what flats blend to, so choose `detailType` = the
  cliff surface and `splatType` = the flat surface. Per-map fields: `splatType`/`splatRepeat`,
  `macroTint`/`macroAmount`, `strata: { tint, frequency, amount }`, `cloudShadow`. Cyber and orbital
  keep `cloudShadow: 0`; anything with painted/synthetic ground should not get strata.
- Any mesh using that material must also get vertex colours (`slopeColors` in `buildTerrain`), because
  the material sets `vertexColors: true` — a missing colour attribute renders black.
- Cloud shadows need a clock: `updateTerrainShaders(elapsed)` runs once per frame in `App.jsx`. Do not
  add a second time uniform or an `onBeforeRender` hook; the module registry handles disposal.
- Collision responses use the sphere normal, cancel inward velocity, then apply friction. Follow the
  existing pattern in `DronePhysics.update`.

### 2.4 Tuning constants

- Physics constants live in `DronePhysics` (`cruiseThrustFactor`, `boostMultiplier`, control rates,
  friction, `arenaRadius`) and chassis numbers in `src/config/dronesConfig.js`. Collision damage
  thresholds/rates live in `CombatManager` (`collisionMinSpeed`, `collisionDamagePerMps`). Damage
  events must keep the HUD contract: `{ kind, amount, angle }`, angle in degrees relative to the
  drone's heading (0 front, +90 right), `null` when there is no horizontal side.
- Remember: **top speed ≈ √(maxThrust × cruiseFactor / dragCoeff)**; mass changes acceleration, not
  top speed. Changing `mass` to "make a drone faster" is wrong.
- Change one constant at a time, state the before/after in the commit, and update the derived table
  in `docs/architecture.md` §4.1 if the result changes materially.

### 2.5 Audio

Audio is **disabled** as of 2026-11-30: no `AudioContext` is created, the HUD has no audio controls,
and `CombatManager` receives no sound engine. `src/audio/EngineSound.js` is retained for a later
re-add — do not wire it back without an explicit request.

When it returns: one `AudioContext` on first gesture, all one-shots through `masterGain`, methods
safe to call before `init()` (they early-return on `!this.ready`), no per-frame node allocation, and
`ambienceTrackId` must actually be consumed by every migrated module.

### 2.6 Lighting & VFX

- Per-map lighting is data, not code: `sunIntensity`, `sunPosition`, `dirLightColor`,
  `hemiSkyColor`, `hemiGroundColor`, `ambientLight`, `exposure`, `environmentIntensity`,
  `cloud*` and `particle*` live in `mapsConfig.js`. Add a field there before special-casing in
  `App.jsx`.
- Sun and shadow frustum follow the drone (`±110 m`, 2048²). Do not move them back to a fixed world
  position: the default 10 m ortho box only shadows the spawn point on an 800 m arena.
- Weather, clouds, stars and lightning go through `utils/atmosphere.js`. Effects must follow the
  player (wrapping local box for particles, X/Z follow for clouds, camera follow for stars) and use
  screen-space particle sizes. Do not add square `PointsMaterial`s pinned at the origin — that was
  the old defect.
- A module may own its atmosphere instead: jungle/storm/flooded/orbital create their own fields and
  `update(delta, elapsed, playerPos)` receives the drone position. Flooded also owns its water plane,
  orbital its stars/planet and canyon its river (`utils/water.js`); App calls the module atmosphere's
  `dispose()` on teardown, so dispose every texture, geometry and material there.
- Water is procedural and lives in `utils/water.js`: geometry follows the map's own height/centerline
  functions, never a flat plane at `y = 0`; the second ripple normal map is a shader uniform, so it
  must be disposed explicitly (it is not a material slot). Animated map water belongs to the module
  atmosphere, not to `generateProps`.
- Sky/environment images are procedural canvas gradients fed through `PMREMGenerator`. No image
  files, and any new atmosphere system must dispose its geometry, material and sprite textures.
- `skyDome.js` is a shader dome: gradient, horizon band, sun halo and sun disc, all aligned to
  `sunPosition`. It renders first (`renderOrder -1000`, no depth write) and is recentred on the full
  camera position every frame so terrain occludes the sun. Sun look is data-driven via
  `sunVisibility` (and optional `sunSize`); never hardcode a second sun mesh or a sky texture.
- Valley mist is `createValleyMist` in `utils/atmosphere.js`, opted into per map with a `mist` block
  in `mapsConfig.js` (`level`, `opacity`, `color`, `layers`, `spread`, `drift`). It is a stack of
  fixed-altitude sheets that follow the player; it only reads as fog where terrain drops below the
  level, so pick `level` from the map's actual carved floor, not from `y = 0`.
- Lightning is module-owned. A module atmosphere may expose a numeric `flash` (0–1); App applies a
  brief exposure kick and otherwise leaves exposure at the map's base value. Do not reintroduce the
  old global lightning system in `App.jsx`.

### 2.7 HUD & styling

- The HUD is one tactical console: centred compass tape, command/loadout panel (left),
  flight-systems panel with hull and telemetry (right), radar (bottom right) and a keybind strip
  (bottom centre, `xl` and up). Keep new readouts inside that layout; do not add another floating
  panel without removing one.
- Shared HUD classes (`.hud-panel`, `.hud-label`, `.hud-num`, `.hud-scroll`, `.radar-sweep`) live in
  `src/index.css` under `@layer components`. **Keep them in a layer.** Unlayered CSS outranks every
  Tailwind utility, so an unlayered `.hud-panel { position: relative }` breaks `absolute` on any
  panel that combines them.
- The compass is a live tape: 15° ticks, 45° labels, `2.2 px/deg`, recentred on `telemetry.heading`.
  Do not go back to a static label strip, and keep N at the top of the north-up tactical map while
  the radar stays heading-up.
- Every number on the HUD must come from live state. There is no run/level system yet, so do not
  reintroduce a `LEVEL 1`-style badge; show the selected arena, camera mode or hull status instead.
- Damage UI keeps the `{ kind, amount, angle }` contract from §2.4: 220 px arc rotated by `angle`,
  `IMPACT` ring when `angle` is `null`, 900 ms linger. The hull bar is a percentage of
  `playerMaxHealth` (1000), not a fixed 100-point pool.

---

## 3. How to work in this repo

1. **Orient.** Read `docs/architecture.md` §3–§5 (status, numbers, known defects). Run `git log
   --oneline -5` to see what landed last.
2. **Build the baseline.** `npm run build`. It currently passes; a new warning is yours to explain.
3. **Reproduce before fixing.** Run `npm run dev`, open `http://127.0.0.1:5173/`, and look at the
   actual scene. HUD text, hull numbers and collision bugs are visible in one screenshot; do not
   reason about them from code alone.
4. **Keep the loop cheap.** For anything visual, verify with a screenshot or by flying the map. For
   pure math (`noise`, `terrainBuilder`, `canyonCarver`), a scratch `node` check is enough. Do not
   add a test suite unless the task asks for it or physics math is being reworked.
5. **Check your own change.** `npm run build` must pass. Map changes must be loaded and switched
   away from at least once (dispose path). Combat changes must be observed over a full
   respawn/death cycle. Say explicitly what you did not look at.
6. **Record reality.** If you change a constant, a status, or a known defect, update
   `docs/architecture.md` in the same change. Stale docs are treated as bugs here.

### Verification checklist (map change)

- [ ] 800² heightfield or defined deck visible, no flat plane at spawn
- [ ] props sit on terrain (not floating, not buried)
- [ ] collider array populated; flying into the landmark stops the drone
- [ ] spawn (0, 0) is clear of props
- [ ] switching to another map and back does not error or leak contexts
- [ ] `npm run build` passes

---

## 4. Current plan (ordered)

The full reasoning, sizes and exit criteria are in `docs/architecture.md` §6. This is the executable
order. Do **not** start a later phase because it looks more fun; the world is the bottleneck.

### Phase 0 — Correctness pass — ✅ completed 2026-11-30
- [x] Hull HUD shows 0–100 %, danger threshold relative to max health
- [x] Default arena is a migrated map, not a flat legacy plane
- [x] Verdant `particleType: 'snow'` fixed
- [x] Probes and bolts collide with terrain height, not `y = 0`
- [x] Renderer/audio/legacy-prop disposal on teardown, StrictMode-safe
- [x] `types.js` contract comment matches `{entries, colliders}`

Verified by `npm run build` plus a headless run: default load was a migrated map at the time, hull
reads `100%`, and eight map swaps + a drone swap left one canvas with zero console exceptions.

### Phase 1 — Migrate the remaining arenas — ✅ completed 2026-12-01
- [x] Shared flora generator: `utils/flora.js`
- [x] Shared VFX: `utils/atmosphere.js` — player-following particle/cloud/star/lightning systems
      and the procedural PMREM sky environment (lighting/VFX pass, 2026-11-30)
- [x] Shared prop generator: `utils/buildings.js` — non-uniform instanced blocks + multi-sphere
      building colliders (used by cyber, flooded and orbital)
- [x] `arenaRadius` supplied by the map module (390 default, orbital 360)
- [x] `verdant` — 800² rolling grass, 480 instanced trees, carved river + water, three landmark
      clearings (henge, obelisk, great oak), 970 colliders, default arena
- [x] `volcanic` — 800² obsidian heightfield, ~220 crag colliders, textured lava river,
      49 hazard zones, lava damage relative to terrain height
- [x] `jungle` — 800² moss heightfield, 700 instanced teal/violet glow trees with canopy-density
      clustering, elder-tree and crystal-spire landmarks, 1,408 colliders, module-owned fireflies
- [x] `cyber` — 800² city floor, ~160 instanced blocks with a procedural neon window atlas,
      roof caps/parapets, ~25 rooftop pads, ~440 multi-sphere building colliders, 170 m mega-tower
- [x] `flooded` — 800² drowned basin with five islands, 920 m module-owned water at y=2.2,
      ~110 instanced half-submerged blocks, twin-tower skybridge, 372–382 colliders, module
      rain/mist
- [x] `storm` — 800² wet-gorge heightfield with rim crags, four buttes and a 62 m monolith;
      505 colliders; rain, low cloud deck and lightning owned by the module, exposed to App as a
      `flash` value for the exposure kick
- [x] `orbital` — 390 m octagonal deck (360 m play radius), 20 truss towers, six solar arrays,
      eight habitat modules, 92 m control tower, 30 crates, 180 colliders, module-owned stars and
      planet; 0.35 low gravity documented
- [x] Delete every legacy `generateX()` branch from `App.jsx`; registry is the only path

### Phase 2 — Combat at arena scale
- [x] Terrain-height enemy spawn ring 120–220 m from player, clamped to `arenaRadius − 40`,
      re-rung on respawn
- [ ] Explicit AI FSM (`PATROL/SEARCH/CHASE/ATTACK/EVADE`) with LOS + prop avoidance
- [ ] Projectile sweep against terrain, props and enemies; pooled bolts; impact FX
- [x] Collision damage from impact speed (surface-normal impacts > 8 m/s)
- [x] Damage direction for bolts, collisions and hazards (`{ kind, amount, angle }` relative to
      heading; HUD arc + side label, `null` angle for floor slams/hazards)
- [ ] Re-tune engagement radii, bolt speeds, enemy count for 800 m
- [x] HUD tactical map uses real world coordinates (active arena radius, heading, hostiles, pad)
- [x] HUD console pass: live compass tape, centred radar pips, hull points/status, drone top-speed
      and agility readouts, live camera chip, responsive tactical map, photo-mode and respawn cards
      (2026-12-01)
- [ ] HUD lead indicator; long-range threat arrows

### Phase 3 — Game loop
- [ ] `WaveManager` with quota and escalation
- [ ] Extraction at the (0,0) beacon after clearing the quota
- [ ] Run states `BRIEFING → ACTIVE → WAVE_CLEAR → EXTRACT → COMPLETE/FAILED` in HUD
- [ ] Best-run persistence

### Phase 4 — Flight feel & juice
- [ ] Auto-level and altitude hold wired to the existing `flightMode` state (`G`, `H`)
- [x] World-look pass (2026-12-01): shader sky with sun disc/halo, terrain slope splatting, macro
      noise, strata bands, drifting cloud shadows and valley mist on canyon/verdant
- [x] Canyon river: carved-floor ribbon, depth tint, dual scrolling ripples and foam banks
- [x] Camera collision against props (done 2026-11-30)
- [ ] Rotor/arm tilt, boost trail, speed lines, prop wash, hit shake
- [ ] Re-enable audio (explicit request only): rebuild the `EngineSound` wiring, acceleration-driven
      pitch, `playAmbience` + `ambienceTrackId`, rotor rebuild on drone change
- [ ] Proximity warning chevrons + beep

### Phase 5 — Performance & structure
- [ ] Instance culling/LOD and a collider spatial hash before dense maps land
- [ ] Code-split `three` and lazy-load HUD; DPR and shadow caps; pause on tab hidden
- [ ] Split `App.jsx` into `useWorld` / `useFlightLoop`; HUD updates ≤ 10 Hz

### Deferred / do not start
- Multiplayer, backend, accounts, leaderboards beyond `localStorage`
- TypeScript migration, state-management library, CSS framework change
- Any asset pipeline

---

## 5. Session prompt template

When starting a new AI session on this project:

> "Browser-based 3D Drone Combat Simulator: React 18, Three.js 0.186, Vite 5, Tailwind 4, plain JS.
> Read `docs/architecture.md` and `docs/AGENTS.md` first — they describe the code as-built, including
> known defects, and hold the ordered plan. Constraints: zero external assets; decoupled lift/cruise
> flight physics; yaw-only chase camera look-at; map modules follow the `createMapModule` contract
> with `{entries, colliders}`; all 10 arenas come from `registry.js`. Do not produce patches for files you
> have not read. Verify with `npm run build` and by actually loading the map. Continue from the
> earliest unchecked item in the current phase; if a task implies a refactor or dependency, ask
> first."
