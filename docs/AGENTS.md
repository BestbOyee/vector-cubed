# AGENTS.md — Rules & Working Backlog for AI Assistants

This file governs development on Vector³. Read it **and**
`docs/architecture.md` before writing code. `docs/architecture.md` is the as-built source of truth;
this file is how to work on it and what to do next.

---

## 1. Golden rules

1. **EXTERNAL ASSETS LIVE IN `public/` AND ARE CREDITED.** The presentation layer uses CC0
   assets: HDR panoramas (`public/textures/sky`), ambientCG PBR sets (`public/textures/pbr`),
   Draco GLB airframes (   `public/models/airframes`, used by the player roster, every hostile archetype and the boss), an OpenGameArt flipbook
   (`public/textures/vfx`) and Freesound layers (`public/audio`), plus self-hosted
   `@fontsource` faces. Every file is listed with its source and licence in `CREDITS.md`; add a
   row there before shipping a new asset. Nothing is fetched from a CDN at runtime (the Draco
   decoder is vendored in `public/draco`). Terrain, props and most VFX are still procedural:
   `src/utils/proceduralTextures.js`, `src/utils/terrainMaterial.js` and the map modules remain the
   source of ground and prop surfaces.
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
   runtime deps are React, Three, lucide-react, Tailwind, `postprocessing`, `howler` and the
   `@fontsource` faces. Rendering effects belong in `src/postfx/effects.js`, audio samples in
   `src/audio/SfxSamples.js`; do not add a second post-processing or audio engine.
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
  legacy branch in `useWorld.js`. Half-migrated maps are how this project got into its current state.
- `arenaRadius` belongs to the module. Use 390 unless the playable surface is smaller (orbital is
  360); never reintroduce a global `migrated ? 390 : 190` switch.
- Every arena needs a signature silhouette, not another palette swap. Storm Front is a raised
  harvester plateau (ridge +43 m, three masts, six turbines, radar dish, bunkers, no `createCanyonCarver`
  and no buttes); Arctic has the three-dome research station + relay mast; Dust has the 27 m broken
  arch. When adding a map, build a landmark and terrain shape that cannot be mistaken for an
  existing arena, and give every solid part a collider.

### 2.2 World scale

- Map modules: `ARENA_SIZE = 800`, play radius from `module.arenaRadius` (390 default, 360 orbital),
  camera far 1000. `buildTerrain` extends every heightfield past the play square with 36 finer
  outer rows per side and a ridged-noise mountain rim (`outerExtent`, `rimStart`, `rimWidth`,
  `rimHeight`), so the map edge is a skyline, not a straight cut. Keep the rim mesh fine enough
  (10–55 m rows) or crests alias and appear to warp as the camera turns. Keep the rim start on a
  circle: a square-edge fade leaves the corners farther out, and fog hides the peaks there, so the
  mountains seem to vanish when the pilot turns toward a diagonal. The rim is visual only:
  `getHeightAt` remains the gameplay ground, because the invisible wall at `arenaRadius` stops
  flight before it.
- Anything that maps world space to HUD space must take the active map's extent, not a hardcoded
  half-extent.
- Orbital uses a 390 m octagonal deck with a 360 m play radius; its `gravityScale` is the documented
  0.35 low-gravity value, not true zero-G.

### 2.3 Terrain and ground

- Bolts, enemies, spawn rings and camera collision all need terrain awareness. Any new system that
  "hits the ground" asks `getHeightAt`, not `y = 0`. The probe system was removed on 2026-12-06, so
  `E` is intentionally unbound.
- `createTerrainMaterial(detailType, opts)` is the only ground material. In the shader the **detail**
  set is what cliffs keep and the **splat** set is what flats blend to, so choose `detailType` = the
  cliff surface and `splatType` = the flat surface. Per-map fields: `splatType`/`splatRepeat`,
  `macroTint`/`macroAmount`, `strata: { tint, frequency, amount }`, `cloudShadow`. Cyber and orbital
  keep `cloudShadow: 0`; anything with painted/synthetic ground should not get strata.
- Heightfields must get vertex colours (`slopeColors` in `buildTerrain`), because the material
  defaults to `vertexColors: true` — a missing colour attribute renders black. The inverse is the prop
  rule: rock/crag/butte geometry has no colour attribute, so every prop call site passes
  `vertexColors: false`. Do not bake white colour attributes into rock geometry; that mismatch is what
  rendered canyon/storm props as black silhouettes until 2026-12-02.
- Cloud shadows need a clock: `updateTerrainShaders(elapsed)` runs once per frame in `useFlightLoop.js`. Do not
  add a second time uniform or an `onBeforeRender` hook; the module registry handles disposal.
- Optional shader layers are compile-time `#define`s (`TERRAIN_SPLAT`, `TERRAIN_MACRO`,
  `TERRAIN_STRATA`, `TERRAIN_CLOUD`, `TERRAIN_TRIPLANAR`) set from the options. Keep new per-fragment
  work behind a define: prop rocks reuse this material with every option off, and paying for three
  noise fields multiplied by zero is how the cyber floor wasted ~0.3 ms at 4K.
- Heightfields opt into triplanar detail projection with `triplanar: true`; it projects albedo,
  roughness and the normal map on the X/Y/Z world planes and blends by the world normal. Keep it off
  for props (buttes, boulders, the monolith) — they want their UV mapping, and three extra texture
  fetches would buy nothing on a rock. The world tile size is `repeat / triplanarSpan`, with
  `triplanarSpan` defaulting to the 800 m heightfield: a smaller arena must pass its own span or the
  triplanar tiles will not line up with the planar mapping the splat set still uses.
- Collision responses use the sphere normal, cancel inward velocity, then apply friction. Follow the
  existing pattern in `DronePhysics.update`.
- Ground clutter (`utils/clutter.js`) is decorative: one `InstancedMesh`, no colliders, no gameplay
  effect. Maps opt in with `clutter: 'tuft' | 'pebble' | 'drift' | 'shard'` in `mapsConfig.js`;
  palettes live in the util. Keep it one draw call, keep the wrap square (72 m) and the 3 m re-snap
  threshold — a per-frame re-snap costs ~0.8 ms for 2 400 instances — and keep the edge fade, or the
  pool ends in a visible square from the air.

### 2.4 Tuning constants

- Physics constants live in `DronePhysics` (`cruiseThrustFactor`, `boostMultiplier`, 3 s
  `boostDuration`, 12 s `boostRecharge`, control rates, friction, `arenaRadius`) and chassis numbers
  in `src/config/dronesConfig.js`. Collision damage thresholds/rates live in `CombatManager`
  (`collisionMinSpeed`, `collisionDamagePerMps`). Damage events must keep the HUD contract:
  `{ kind, amount, angle }`, angle in degrees relative to the drone's heading (0 front, +90 right),
  `null` when there is no horizontal side.
- Remember: **top speed ≈ √(maxThrust × cruiseFactor / dragCoeff)**; mass changes acceleration, not
  top speed. Changing `mass` to "make a drone faster" is wrong.
- Cruise thrust follows yaw **and pitch** (roll ignored) and scales with throttle as
  `0.35 + 0.65 × throttle`; vertical lift is `throttle × maxThrust × 1.5 × cos²(pitch)`. That is
  deliberate: nose-down + throttle must dive, not just look down. Do not reintroduce `cruiseVector.y = 0`
  or a pitch-independent lift term without re-running the dive measurements (−13.2 m/s at 43° /
  full throttle on the X-Ray, −1.4 m/s at 20°).
- Change one constant at a time, state the before/after in the commit, and update the derived table
  in `docs/architecture.md` §4.1 if the result changes materially.
- Flight assist state is `DronePhysics`, not React state: `autoLevel` defaults true (`G` toggles
  ACRO, which holds pitch/roll on release) and is rebuilt with the world. Add assist readouts through
  telemetry, and keep `e.repeat` blocked on their keys. Altitude hold (`H`) was removed 2026-12-06;
  do not reintroduce its capture/trim state or an ALT chip.
- Presentation thresholds stay with their systems: camera bank (4° max, gain 0.16) and proximity
  horizon (2.4 s, 2.4 m hull margin) are constants at the top of `useFlightLoop.js`, next to the
  effects they drive.
- The hostile AI FSM lives in `CombatManager` (`_updateEnemyAI`, `_moveEnemy`, `_hasLineOfSight`), with
  its constants and `ENEMY_ARCHETYPES` at the top of that file. Detection (200 m), fire range
  (archetype 106–180 m) and the attack exit (1.25× fire range) were tuned for the 800 m fields;
  the campaign wave size stays in `CampaignRun`. Four archetypes share the FSM: slow armoured
  `gunship`, fast `interceptor`, long-range `sniper` and close `brawler`. Wave roles alternate
  `anvil` (front band) / `hammer` (rear flank), with `flankSide`; hammers swing around the player's
  six and interceptors trade altitude for speed in a boom-and-zoom pass. Fire is predictive: every
  burst re-solves the player's future position, holds until the nose is within 0.93 of the
  intercept, and uses archetype-specific burst counts/spreads. Damage, reloading or a player hull
  under 25 % tightens cooldowns and spread; a damaged hull breaks to cover below 35 % (`EVADE`,
  ground-hugging cover point), while optics/rotor hits degrade lead and agility. Squads steer off
  one another inside `AI_SEPARATION_RADIUS` (22 m) with a hard push under 7 m. `playerLaserSpeed`
  is derived from `playerWeapon.speed` times `muzzleVelocityBonus` so the pipper cannot drift from
  the gun. The Dreadnought keeps its own `_updateBoss` routine and is not on the FSM. Keep this
  behavior in `_moveEnemy` / `_updateEnemyAI`, not in the render loop.
- Aiming contract: 24°/115 m acquisition and a sticky **36°/135 m** retention cone with a 0.6 s LOS
  grace. `enemy.velocity` is an EMA of frame displacement (α ≈ 0.15 at 60 fps), measured once per
  update; `getLeadSolution(playerPos, playerRot, playerVel)` subtracts the bolt's 30 % player carry,
  and `locked` is only true inside 6°. Never reintroduce a body snap or a wider firing cone.
- Magazines are per-airframe data (`magSize`, `reloadTime`) and live in `CombatManager`:
  `firePlayerLaser` consumes a round, an empty magazine blocks the trigger and starts a reload, and
  `startReload()` backs `R`. Expose `ammo`/`maxAmmo`/`isReloading`/`reloadProgress` through combat
  telemetry; do not put ammo in `dronesConfig` UI state.
- Secondary hardpoints (`Q`, right-click, or `1` to select) are airframe data:
  `dronesConfig.secondary` lists the frame's rack id, and `secondaryModesFor(drone)` resolves it from
  `src/game/secondaryWeapons.js` (the garage reads the same helper). Five modes ship: `MICRO`
  (3 charges, 1.2 s lock, twin 135 m/s missiles, 36 damage, 4 m splash), `SWARM` (3 charges, 0.85 s
  lock, four 22-damage darts), `TORPEDO` (3 charges, 1.4 s lock, one 210-damage heavy missile, 6.5 m
  splash), `EMP` (2 charges, 30 m / 3 s stun) and `FLAK` (2 charges, 26 m / 55 damage). Homing
  variants share `kind: 'micro'`; `fireSecondary` branches on `kind`, never on id. Torpedo is tuned
  as the Dreadnought answer (three 210 hits clear its 900 hull), so keep its damage above Swarm's
  four-dart volley when retuning. The Ordnance Bay module reaches the rack only through
  `applyUpgrades` → `drone.ordnance` → `secondaryModesFor(drone)`, which copies the modes; never
  mutate `SECONDARY_MODES` or store tuned numbers in `dronesConfig`. Stat copy comes from
  `secondarySummary(mode)`, not a hand-written string. Missiles reuse
  eight pooled cone meshes, `_sweepProjectile`, the smoke/explosion pools and impact decals — no
  second collision path or new light; EMP/flak are radial queries. Refill all charges on respawn and
  `resetForRun`; `selectSecondary` rejects indices the rack does not carry and clears `lockTime`.
  Publish `secondaryMode`/`secondaryKind`/`secondaryIndex`/`secondaryCount`/`secondaryAmmo`/
  `secondaryMax`/`secondaryReady` plus `lockProgress`, `activeReloadReady` and `muzzleBonus`. The HUD
  shows the selected mode, charge pips, its resolved key hint (`1`) and the lock bar for homing modes.
- Active reload: `R` during a reload calls `tryActiveReload()`; the 55–72 % window halves the
  remaining timer and sets `muzzleVelocityBonus = 1.15` for the next magazine. `startReload()`
  clears the bonus so it cannot stack, and `firePlayerLaser`/`getLeadSolution` both multiply the
  base bolt speed by it. The HUD reload bar marks the window and prints `R · ACTIVE +15%`.
- Weak points are classified from the projectile hit point in enemy-local yaw space, not separate
  colliders: rear core `< −1 m` takes **2.5×** and a secondary explosion, front optics `> +1 m`
  takes **1.15×** and disables lead for 8 s, lateral rotor `|side| > 1.15 m` takes **1.1×** and
  degrades agility for 8 s; everything else is hull. Bosses stay hull-only. Keep this in
  `_classifyEnemyHit` / the projectile-hit path.
- There is **no pre-fire telegraph**: no nose charge, connector beam, tracer or incoming HUD
  chevron. Hostiles fire straight from their predictive burst; do not reintroduce a warning mesh
  or `getIncomingWarning`. Death spirals keep the hull alive until terrain/prop impact or the 6 s
  fallback, then detonate; dying hulls must stay out of targeting, radar and bolt collision.
  Do not restore the old instant kill pop.
- Prop colliders are broadphased by `src/utils/colliderGrid.js`. Build it once per world with
  `physics.setPropColliders(colliders)` and hand `physics.colliderGrid` to `CombatManager`; query
  with a reused array (`queryNear` / `querySegment`). Do not reintroduce full
  `for (…propColliders…)` loops: jungle has 1,408 spheres and the drone, camera, every bolt, LOS and
  AI steering all ran that loop every frame. The grid is XZ-only by design; keep the exact 3D
  sphere/segment tests downstream, and rebuild the grid (never mutate colliders in place) when a map
  or prop layout changes.

### 2.5 Audio

Audio is wired as of 2026-12-06. `useWorld` constructs one `EngineSound` per live world and passes
it to `CombatManager`; `useFlightLoop` drives the rotor each frame and fires thunder/proximity, and
the world teardown disposes it. Never construct the audio graph in `HomeScreen`, the shell or a
module top level: the menu and debrief must not hold an `AudioContext`.

Recorded layers are owned by `src/audio/SfxSamples.js` (Howler). Howler always creates its own
context, so `dispose` unloads every Howl, clears `Howler.ctx` / `Howler.masterGain` / `Howler.state`
and closes that context a second later; the next mission builds a fresh one. The delay matters: a
click that quits while paused also resumes the context through Howler's document unlock handler, and
closing in the same tick rejects that pending resume with `InvalidStateError: AudioContext is
closed` (Howler does not catch it). `dispose` also sets `Howler._audioUnlocked = true` so the stale
unlock handler cannot build nodes on the closed graph, and `createSampleBank` sets it back to
`false` so the next mission can still unlock. Do not try to inject the mission context into Howler —
`setupAudioContext` overwrites it. Positional audio (`src/audio/SpatialAudio.js`) uses
`THREE.AudioListener` on the camera with `THREE.AudioContext.setContext(audio.ctx)`, so hostile
engines and missiles get PannerNode Doppler and a terrain-occlusion low-pass. `CombatManager`
attaches/detaches those sources; `useFlightLoop` calls `spatialRef.current.update(position, delta)`
at 5 Hz occlusion cadence.

`EngineSound` owns master + engine/weapons/atmosphere/avionics buses. Settings reach it through
`useWorld.applySettings`; the radio squelch follows master × avionics via `setRadioLevel`. All cue
methods must stay safe before `init()` (early-return on `!this.ready`) and all new voices must route
through a bus, not straight to `destination`. Ambience is keyed by `ambienceTrackId` and must cover
every arena; no per-frame node allocation.

Lifecycle: `audio.dispose()` and `disposeRadioAudio()` run on world teardown (the radio context is
session-scoped, not a module singleton). The dev StrictMode double-mount is expected to create and
immediately close one throwaway context; production has one engine context plus the lazily created
comms context. `muteOnBlur` mutes both graphs until focus returns.

### 2.6 Lighting & VFX

- Per-map lighting is data, not code: `sunIntensity`, `sunPosition`, `dirLightColor`,
  `hemiSkyColor`, `hemiGroundColor`, `ambientLight`, `exposure`, `environmentIntensity`,
  `cloud*` and `particle*` live in `mapsConfig.js`. Add a field there before special-casing in
  `useWorld.js`.
- Shadows are cascaded (`three/addons/csm/CSM.js`): three 2048² cascades to 500 m, driven by the
  camera. Do not reintroduce a hand-placed `DirectionalLight` shadow camera or drag the sun with the
  drone. `applyCsmToScene` must run after everything lit exists — a lit material created afterwards
  sees all three cascade lights and renders up to 3× too bright. Its `setupMaterial` takes over
  `onBeforeCompile`, so compose it with a material's own hook (the terrain patch depends on that).
  `csm.update()` runs each frame after the camera settles and `csm.updateFrustums()` runs when FOV
  moves >1.5°; teardown calls `csm.remove()` + `csm.dispose()` before the scene sweep.
- Weather, clouds, stars and lightning go through `utils/atmosphere.js`. Effects must follow the
  player (wrapping local box for particles, X/Z follow for clouds, camera follow for stars) and use
  screen-space particle sizes. Do not add square `PointsMaterial`s pinned at the origin — that was
  the old defect.
- A module may own its atmosphere instead: jungle/storm/flooded/orbital create their own fields and
  `update(delta, elapsed, playerPos)` receives the drone position. Flooded also owns its water plane,
  orbital its stars/planet and canyon its river (`utils/water.js`); `useWorld` calls the module atmosphere's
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
- Fog is three's distance fog with an altitude factor applied in `useFlightLoop.js`
  (`FOG_HEIGHT_BASE 6`, `FOG_HEIGHT_FALLOFF 0.02`, `FOG_MIN_SCALE 0.08`, multiplied by the dust
  pulse). Per-map `fogColor`/`fogDensity` are the grounded values — do not tune maps around the
  altitude factor. Do not patch `ShaderChunk.fog_*` to get per-fragment height fog: the sprite
  vertex shader has no `position`/`transformed` attribute, so a global patch breaks sprites.
- Valley mist is `createValleyMist` in `utils/atmosphere.js`, opted into per map with a `mist` block
  in `mapsConfig.js` (`level`, `opacity`, `color`, `layers`, `spread`, `drift`). It is a stack of
  fixed-altitude sheets that follow the player; it only reads as fog where terrain drops below the
  level, so pick `level` from the map's actual carved floor, not from `y = 0`.
- Lightning is module-owned. A module atmosphere may expose a numeric `flash` (0–1); `useFlightLoop` applies a
  brief exposure kick and otherwise leaves exposure at the map's base value. Do not reintroduce the
  old global lightning system from the flight loop.
- Post-processing lives in `useWorld.js` and uses pmndrs `postprocessing`: `RenderPass` → one
  merged HDR `EffectPass` (motion blur, bloom, exposure, ACES `ToneMappingEffect`) → one merged
  display `EffectPass` (chromatic aberration, grade, visor). Custom effects are in
  `src/postfx/effects.js`; they are `mainImage` snippets, not standalone passes. Rendered with
  `composer.render(delta)` from `useFlightLoop.js`.
- `renderer.toneMapping` stays `NoToneMapping`: ACES runs once, in `ToneMappingEffect`. Exposure is
  applied by `ExposureEffect`, which reads `renderer.toneMappingExposure` each frame so the
  lightning kick still works.
- The composer has no pixel-ratio setter. `composer.setSize` also resizes the renderer, so the
  render scale is applied by sizing the whole surface to CSS × scale and letting CSS stretch it
  back (`sizeSurface` in `useWorld.js`). Never call `composer.setSize` from inside the render loop:
  the governor's scale changes are debounced to at most one per second, because a resize between
  frames left the composer sampling a target it no longer owned (black frame).
- The grade effect owns every boost/lens effect (radial smear, fringing, split tone, grain,
  vignette). Keep new full-screen effects there instead of adding passes; keep heavy loops behind
  the `uBoost > 0.01` uniform branch so a stationary frame stays cheap.
- Presentation VFX from the Phase 6 backlog share a light and pool budget: 2–3 pooled point lights for
  bolts and muzzle flashes, at most one searchlight pair, never a light per projectile or per LED;
  decals and hull fragments are pooled, capped and disposed with the map. VFX may add optional fields
  to the damage event but must keep `{ kind, amount, angle }` and the existing 200 ms / 900 ms HUD
  timings intact.
- A bolt is one mesh and one material: extra stages go into the merged `aStage` geometry, never a
  second mesh or material. Keep its blending premultiplied — additive bolts turn into white blobs
  against the golden-hour sky — and keep the core radius at ~0.045 m so the plasma colour survives at
  chase distance.
- Projectiles are swept from last frame's position to this frame's (terrain sampled + bisected, prop
  collider spheres, enemy 4.5 m, player 2.0 m) and resolve against the earliest contact. Do not go
  back to an endpoint distance test: at 165 m/s a bolt crosses ~2.75 m per frame and steps over ridges
  and rocks. In the sphere test, a negative entry time is only a hit if the segment starts inside
  the sphere — clamping every negative root to zero lets colliders behind the bolt swallow shots.
- Impacts are pooled into one 24-slot decal mesh: a 3×3 patch lifted flat above the highest ground
  under it (never snap vertices individually — the fold reads as black bars), aged from a spawn
  timestamp so nothing uploads per frame, and alpha-blended from hot orange to char. Terrain gets the
  patch, every other surface gets a 0.22 s flare from the same pool. Keep both as ordinary alpha
  blending; the premultiplied bolt setup is not the right tool for a darkening decal.
- The visor is presentation only, never gameplay: `V` cycles the sensor pass, FLIR's material swap
  restores every material on exit and must survive map switches, and the lead pipper solves the same
  assist cone as `firePlayerLaser` (24°, 115 m) from measured enemy motion. The DOM HUD stays
  outside the composer, so visor distortion never moves the HUD; masking that mismatch is accepted.
- Interactive hazards are one layer, `EnvironmentManager`, built by `useWorld` after the map and
  before the CSM patch: high-ground defense turrets, one biome trap family per arena (volcanic
  geysers, cyber/storm EMP arc fields, arctic collapsing spires) and thermal updraft columns. It owns
  its placements and meshes; `CombatManager` only routes player bolt/missile hits through
  `damageTarget`, calls `environment.update` once per frame, and pays turret bounties through
  `awardBounty` / `consumeBountyScrap` so the flight loop grants Scrap once. Never place a turret or
  trap inside a prop sphere, and never let an environment effect kill an enemy without going through
  `damageEnemy` (kill credit and the death spiral must stay identical to a bolt kill).
- Radar jamming is data, not a shader trick: `selectedMap.radarJam` becomes
  `CombatManager.radarJamRange`, `getRadarEnemies` filters to that radius and `getLeadSolution`
  forces `locked: false` while jammed. The HUD rescales its disc from `telemetry.radarRange`; never
  draw contacts outside the jammed scope. `tempJamTimer` is the transient version used by EMP arc
  fields. Updrafts are sampled by `DronePhysics.updraftAt` and capped at +12 m/s; do not implement
  them as an extra throttle term.
- Surface reactions stay opt-in per map and owned by the module that knows the surface: water bodies
  expose `wakeAt(x, y, z, strength)` on their atmosphere (`useFlightLoop` calls it at 10 Hz, the module decides
  whether the point is over water), foliage wind is a canopy-only `onBeforeCompile` patch disposed
  with the props, downwash is one point pool built by `useWorld` and gated below 5 m by
  `useFlightLoop`, and heat haze is a grade-pass warp fed by the module's `heatSources`. Never reach
  into water/foliage internals from a hook, and
  never add a per-frame attribute upload when a spawn-time one will do.
- The boost trail (`utils/boostTrail.js`) is a world-space `Points` pool spawned at the thruster
  mouths while boosting, not a ribbon. GTAO's G-buffer pass skips only points/lines; a transparent
  mesh still writes AO depth/normals even at alpha 0, which painted dark bars behind the drone. Keep
  additive trail/exhaust effects on Points (or Lines) for the same reason.
- Bolt lighting is a fixed pool of three `PointLight`s created with `CombatManager` and left in the
  scene at intensity 0; each frame they are assigned to the muzzle flash and the nearest bolts.
- Profile persistence belongs to `src/game/profile.js` (`drone-combat-profile-v1`, plus the
  `drone-combat-guest-v1` backup). Its helpers are pure and return a new profile; React state is the
  source of truth and one effect saves it. Never mutate the profile object in place, and never read
  the save directly from a component. Best runs live in `profile.records` (campaign per map/level,
  endless per map, each `{ time, kills }`); only `recordRun` writes them and only `bestRun` reads them
  for UI. The auth service owns only the session keys (`drone-combat-token-v1`,
  `drone-combat-pilot-v1`); never put a token in the profile blob.
- Cloud saves are optional and local-first. `src/services/auth.js` is the only network client: keep
  the 5 s debounce (or call `flushProfileSync`) and never sync per frame or per hit. A logged-in boot
  pulls the cloud save and replaces the local copy; logout restores the guest backup; registering
  with local progress must ask upload-vs-fresh before changing it. The server is
  `server/index.js` (`npm run server`); its DB and `.env` are gitignored, passwords are bcrypt
  hashes, and a deployed server must set `JWT_SECRET`. Endpoints are `/api/register`, `/api/login`,
  `GET/PUT /api/profile`; keep Vite's `/api` proxy in sync with the server port.
- `DEV` / `DEV` is a local test bypass, not an account. `useGameShell` catches it before
  `loginRequest`, writes the `drone-combat-dev-v1` marker, never calls `commitSession`, and never
  schedules a cloud PUT; logout removes the marker and restores the guest backup saved when DEV was
  opened. `createDevProfile` in `src/game/devMode.js` is the only place that seeds test content
  (999,999,999 Scrap, seven airframes, all modules at 5, five paints, all ten arenas at 5/5 and every
  award). Never create a server user/token for it. The credential, a stored dev session and   the `DevPanel` all read one flag, `DEV_TOOLS_ENABLED` in `src/game/devMode.js`. The flag is `true`
  in every build, so `DEV / DEV` also works on the deployed site. Set it to `false` to close the
  account everywhere: the credential check then rejects it and Rollup drops `DevPanel` from the
  bundle.
-   `DevPanel` (`src/components/DevPanel.jsx`) is the DEV-only test console, opened from the home
  header/banner or the pause menu. It writes invulnerability, time scale and the free camera through
  `devRef` (read each frame, never a world rebuild), and calls `gameRef.devSkipWave()` /
  `devSpawnBoss()` / `devTeleportBeacon()`, which delegate to `CampaignRun.skipWave()` /
  `spawnBossNow()` and the origin pad. Level jump reuses `handleDeploy('campaign', level)`. Scrap
  top-up is a profile grant.
  Keep these behind `devMode`; do not add gameplay branches outside the existing damage, campaign
  and time-step paths.
- Secondary hardpoints have one definition in `src/game/secondaryWeapons.js`; `CombatManager` and
  the garage both import it. Airframes pick their rack through `dronesConfig.secondary`, and the
  garage must render only that frame's pair. Add gameplay numbers and display copy there, never
  duplicate MICRO / SWARM / TORPEDO / EMP / FLAK stats in JSX.
- The home shell uses the full viewport: no `max-w-5xl` content cap. Keep tabs readable at
  1440–1920 with responsive horizontal padding, and let the garage's secondary row span both
  columns.
- Player settings belong to `src/game/settings.js` (`drone-combat-settings-v1`), never to the career
  profile. Keybindings are logical actions, not raw key codes: `useWorld` translates `e.code`, and
  `DronePhysics` reads action flags. `useWorld.applySettings` owns live renderer/post toggles; camera
  values reach the flight loop through `settingsRef` so editing a slider never rebuilds the scene.
  Only the shadow preset is a build dependency. A new graphics toggle must update both the shader/
  pass and `applySettings`; a new flying action needs a `BINDING_ACTIONS` row and a key handler.
  Gamepad and HUD color themes are not wired yet; audio is wired and must be treated as live.
- The top-level lifecycle lives in `useGameShell` (`MENU`, `HANGAR`, `PLAYING`, `PAUSED`,
  `GAME_OVER`) and every transition is checked against `APP_TRANSITIONS`. The Three.js world lives
  only inside `GameSession`, mounted for `PLAYING`/`PAUSED` and keyed by `run.id`. Entering
  MENU/HANGAR/GAME_OVER unmounts it, so there is no canvas, render loop, input listener, physics
  tick or audio context behind the menu. Never reintroduce a live menu backdrop or a home-screen
  Return/Resume action; Resume belongs only to the in-flight pause menu.
- A level start is a fresh mission. `handleDeploy` creates a new run id, remounting `GameSession` and
  rebuilding the world; `useFlightLoop` then calls `startCampaign`, which resets
  `AbilityManager` and `CombatManager.resetForRun(physics)` **before** constructing the
  `CampaignRun`; reset hull, magazine, secondary rack, cooldowns, score/kills, pending damage, hazard
  timer, boost gauge/cooldown, ability hooks/cooldown, pose, enemy pool and the environment layer
  (`EnvironmentManager.reset()` revives turrets and spent traps). The reset-before-constructor order
  is what makes `startKills` zero, so a new level on the same map never inherits the last one.
  Every launch/restart/retry/next-level goes through that path — never reuse a finished world.
- Campaign wave logic lives in `CampaignRun`, never in `CombatManager.update`. The manager only owns
  `spawnWave`, `spawnBoss`, `clearEnemies`, `liveEnemyCount`, `difficulty` and `autoRespawn`; adding
  spawn cadence or win conditions there is how the old endless loop grew back. The level-5 boss is
  still a wave decision made by `CampaignRun`; `spawnBoss` may only revive the single parked boss
  (`isBoss`) and park the normal hostiles, and `spawnWave` must always skip boss entries. Boss
  materials are created with the world (parked, hidden) so CSM patches them — never create a boss
  mesh mid-run.
- Narrative triggers are campaign events, not loop heuristics: `CampaignRun` emits `waveClear`,
  `bossSpawn`, `bossEnrage` (50 % hull, once), `bossDefeated` and the existing `extract`; a normal
  final squad emits its last clear beats immediately before `extract`, a boss level does not.
  `NarrativeDirector` maps those to the scripts and owns bark cooldowns/cycling — do not put bark
  throttling in `useFlightLoop` or detect boss phases from HUD snapshots. The level-5 plate must
  name the arena's Dreadnought from `campaignChapters.js`, not say "Dreadnought".
- A live campaign belongs to one map and one airframe. Map and airframe changes are menu-only; the
  equip action is ignored mid-run. A new selection always gets a newly generated world.
- Pausing is not teardown. Esc transitions `PLAYING ↔ PAUSED`; the world stays mounted but the
  flight loop skips simulation, rendering and input, and the run clock freezes. Restart and abandon
  both leave PAUSED through a full teardown (`handleRestartRun` / `handleAbandon`).
- A finished mission is not a menu return. `useFlightLoop.endRun` records the result, parks the run
  (`campaignRun = null`, no respawn) and sets `GAME_OVER`; that unmounts `GameSession` and disposes
  the world. `LevelResultScreen` owns next-level / retry / command, and all three paths build a new
  run/world or return to MENU. Never resume a world from the debrief.
- Economy numbers live in code, not the profile, and the wallet is **Scrap** (`profile.scrap`):
  kills pay 20 + 10×level in a campaign (endless pays 20), clears pay 1,500 / 1,800 / 2,000 / 2,200
  plus the 300 level-5 boss bounty, achievements pay once from `ACHIEVEMENTS`, garage upgrades use
  the flat `UPGRADE_COSTS` ladder (480–3,120) and airframe prices/unlock ops live in
  `src/game/airframes.js`. `normalizeProfile` migrates the retired `coins` key; never write it
  again.
- Garage modules are relative multipliers in `src/game/upgrades.js`; the catalog stays the base
  airframe and `applyUpgrades` is the only place levels become hull/damage/thrust/secondary scales
  (the Ordnance Bay writes `drone.ordnance`, never `drone.secondary`). Never bake
  upgraded numbers back into `dronesConfig.js` or branch on module ids outside the UI. Buying an
  upgrade or paint is a profile mutation through the pure helpers; the next run's world rebuild
  uses the effective airframe and skin. Paint is cosmetic only: never let a skin touch stats or
  colliders.
- Airframe abilities are config plus a hook: `AbilityManager` may only touch `physics.abilityThrustMult`,
  a one-shot velocity impulse or clamped blink, `combat.playerDamageScale`,
  `combat.playerFireRateScale`, `combat.playerCloaked`/`playerShotCount`, `combat.enemyTimeScale`,
  a hull restore, `combat.stunEnemies`, `combat.deflectEnemyFire` and `combat.startSingularity`.
  Shields are a real layer through `CombatManager.damagePlayer` (never subtract hull directly in a
  new damage path). Do not branch physics or combat on ability ids, and always
  restore a timed effect when it expires, when the cloak breaks, and on world teardown (a new manager
  is built per world, so the hooks start neutral). Key is `F`; cooldown/duration live in
  `dronesConfig.js`. `activations` is a monotonic successful-trigger counter for narrative
  confirmations — do not enqueue comms from the input handler; watch the counter in the loop.
- The night map's twin `SpotLight`s are children of the drone group and cast shadows, so they add two
  512 px depth maps on top of CSM's three cascades — that is the entire extra light budget. Do not add
  a third shadow-casting light, and do not give searchlights their own per-frame aim code: the local
  targets at ±4.2 x / −12 y / +15 z are what follow the airframe for free. Dispose their shadow maps
  on teardown; the scene sweep does not own them.
  Never add or remove a light at runtime (it recompiles every lit material) and never attach one to a
  bolt. Keep the muzzle light's range short (10 m) so a shot lights the drone, not the terrain.
- The player drone's detail set is deliberately cheap: one shared blur material for every rotor, one
  additive disc per motor whose colour is written per frame (and stays invisible below 0.35 heat),
  emissive LED spheres with no lights, and a `DRONE_EDGE_WEAR`-gated chassis shader. Do not add a
  second blur material, a light per LED, or a per-motor texture set — and do not lower the motor-heat
  visibility threshold: additive red over the teal mounts reads as a purple ring.
- Bloom is thresholded at **1.0 in linear HDR**,
  so anything meant to glow must be pushed above 1.0 in linear space (bolt, thruster, beacon and
  lava colours already are). Do not lower the threshold to make something glow: sunlit terrain and
  snow will bloom and the arenas read washed out. `OutputPass` is the only tone mapper — three skips
  per-material tone mapping when rendering into a target, and adding another tone-mapping pass will
  double-apply it. The composer target is `HalfFloatType` with `samples: 4`; keep the MSAA, wire
  `composer.setSize` into the resize listener, and dispose the passes with the composer on teardown.
- Fog, valley mist and the sky dome's horizon/zenith colours go through `atmosphereColor()`, which
  pre-encodes these display-authored colours once for the HDR chain. Lighting colours (sun,
  hemisphere, environment) must stay linear and must not be passed through it.

### 2.7 HUD & styling

- The HUD is one tactical console: centred compass tape, command panel (left),
  flight-systems panel with hull and telemetry (right), radar (bottom right) and a keybind strip
  (bottom centre, `xl` and up). Keep new readouts inside that layout; do not add another floating
  panel without removing one.
- In flight the command panel is **tactical only** — kills, score, hostiles, campaign/wave quota and
  objectives. Drone and arena selection belongs on `HomeScreen` (deploy/garage) and must not return
  as in-flight tabs. The afterburner gauge sits under the flight meters; the magazine counter and
  reload bar sit beside the reticle.
- The lead pipper is render-rate: `useFlightLoop` writes a mutable `leadFrame` every frame and the
  HUD's `LeadPipper` reads it in its own rAF loop. Do not move that marker back onto the 24 Hz
  telemetry object or it will visibly step. The marker is colour-only — amber acquiring, emerald
  locked — with no `LEAD`/`LOCK` caption. The secondary selector sits under the magazine row as
  charge pips and a lock bar; the reload bar's highlighted segment is the active-reload window.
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
- Narrative comms live in `NarrativeDirector` + `TransmissionQueue`: the queue is created per
  `GameSession`, cleared and advanced by the flight loop, and read by `RadioCommsBox` at 92 px
  (below the compass, above the reticle, `pointer-events-none`). Keep the strip out of the reticle
  band and keep mission beats in `src/game/narrative/dialogueScripts.js`; bark cooldowns and variant
  cycling belong to the director.
- The pre-mission dossier is menu-only and must not own deployment. `MissionBriefing` renders through
  a `document.body` portal (the home container's scroll/backdrop-filter would clip a plain fixed
  child), calls `onDeploy` → the existing `handleDeploy`, and never mounts a world. Keep both campaign
  launch paths — level tiles and the primary button — going through the dossier; Abort/Escape only
  close it. Endless still deploys directly.
- INTEL unlocks are derived, never stored separately: `lore.js` reads `profile.campaign` (≥ 1 opens
  the operation debrief and intercept, 5 marks its Dreadnought down; ECHO-9, Kestrel and Halcyon
  unlock at Dust, Canyon and Jungle). Do not add a lore localStorage key, and do not render a locked
  character's name or emblem in the archive.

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
6. **Account changes need both sides.** `npm run server` starts the companion API on
   `127.0.0.1:8787`; `npm run dev` proxies `/api` to it. Verify register/login/profile with `curl`
   and the guest-upload, logout and reload paths in the browser. Also sign in as `DEV` / `DEV` with
   the server stopped: it must enter dev mode, survive a reload, and logout back to the prior guest
   save with no network error. The SQLite file is disposable; delete `server/data/` to reset local
   accounts.
7. **Record reality.** If you change a constant, a status, or a known defect, update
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
- [x] Projectiles collide with terrain height, not `y = 0` (probe system removed 2026-12-06)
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
- [x] `storm` — 800² raised storm plateau (ridge +43 m over a south-west basin) with three
      harvester masts, six turbines, a radar dish, five bunkers, 190 crags and 85 slabs; 392
      colliders; rain, low cloud deck and lightning owned by the module, exposed to `useFlightLoop`
      as a `flash` value for the exposure kick. Rebuilt 2026-12-06: no canyon carver, buttes or monolith.
- [x] `orbital` — 390 m octagonal deck (360 m play radius), 20 truss towers, six solar arrays,
      eight habitat modules, 92 m control tower, 30 crates, 180 colliders, module-owned stars and
      planet; 0.35 low gravity documented
- [x] Delete every legacy `generateX()` branch from `App.jsx`; registry is the only path
- [x] Arena identity pass (2026-12-06): Storm replaced with the weather-array plateau, Arctic gained
      the three-dome research station + relay mast, Dust gained the broken arch

### Phase 2 — Combat at arena scale — ✅ completed 2026-12-05
- [x] Terrain-height enemy spawn ring 120–220 m from player, clamped to `arenaRadius − 40`,
      re-rung on respawn
- [x] Explicit AI FSM (`PATROL/SEARCH/CHASE/ATTACK/EVADE`) with LOS + prop avoidance
      (2026-12-05): ~5.5 Hz terrain/collider sight test, obstacle steering with a hard prop push-out,
      terrain-following patrol altitude and clamped pitch/bank; ranges were left at their pre-FSM
      values here and tuned in the arena-scale item below
- [x] Projectile sweep against terrain, props and enemies; pooled bolts; impact FX (2026-12-03:
      per-frame segment sweep with terrain bisection, prop/enemy/player spheres, pooled bolt meshes,
      pooled scorch decals on terrain and 0.22 s flares on the other hits)
- [x] Collision damage from impact speed (surface-normal impacts > 8 m/s)
- [x] Damage direction for bolts, collisions and hazards (`{ kind, amount, angle }` relative to
      heading; HUD arc + side label, `null` angle for floor slams/hazards)
- [x] Re-tune engagement radii, bolt speeds, enemy count for 800 m (2026-12-05): sight 200 m, fire
      110 m, attack exit 135 m, player bolt 165 m/s, enemy bolt 95 m/s, sandbox squad of 4; verified
      with a 26-check Node harness (state thresholds, bolt speeds, pipper/bolt agreement, kill →
      respawn, 3-minute sessions) and the build
- [x] HUD tactical map uses real world coordinates (active arena radius, heading, hostiles, pad)
- [x] HUD console pass: live compass tape, centred radar pips, hull points/status, drone top-speed
      and agility readouts, live camera chip, responsive tactical map, photo-mode and respawn cards
      (2026-12-01)
- [x] HUD lead indicator (2026-12-03) and long-range threat arrows (2026-12-05): contacts beyond
      the 127 m radar disc are pinned to the rim at their true bearing, with a `+N far` footer count
- [x] Tactical AI pass (2026-12-06): four archetypes (gunship/interceptor/sniper/brawler),
      anvil/hammer squad roles, predictive bursts, vulnerability aggression, low-health terrain
      masking, reactive jinking and interceptor boom-and-zoom; the red pre-fire cue and HUD
      chevron were removed. Verified with a fixed-step squad simulation (roles, lead direction,
      4-bolt burst, cover, altitude swing) and a clean build.
- [x] Secondary hardpoints (2026-12-06): swappable `MICRO` / `EMP` / `FLAK` on `Q`, right-click or
      `1`/`2`/`3`, with pooled micro-missiles and radial EMP/flak; active reload (55–72 % window,
      half time, +15 % muzzle velocity) and weak points (2.5× rear core, optics lead break, rotor
      agility cut). Verified in headless Chrome: lock gate, twin launch, EMP stun, flak splash,
      active-reload timing/bonus, weak-point damage and the HUD/input path.

### Phase 3 — Game loop — ✅ completed 2026-12-06
- [x] `WaveManager` with quota and escalation (`src/game/CampaignRun.js`, 2026-12-04): five levels
      per arena, 2–3 waves of 3–5 hostiles, health/speed/damage scaling per level
- [x] Extraction at the (0,0) beacon after clearing the quota (beacon turns green and arms)
- [x] Run states `ACTIVE → WAVE_CLEAR → EXTRACT → COMPLETE/FAILED` in HUD (BRIEFING lives on the
      home screen; 2026-12-06 added the cyan WAVE CLEAR line and re-verified win/loss in Chrome);
      three hulls per run
- [x] Endless survival (2026-12-04): `CampaignRun` with `endless: true`, growing waves, no
      extraction, three-hull limit, 20 Scrap per kill
- [x] Garage upgrades and cosmetics (2026-12-04): per-airframe Plating/Weapon Core/Motors (5 levels,
      flat cost ladder), five shared paint jobs, two awards; effective airframe rebuilt on purchase
- [x] Boss finale (2026-12-04): level 5 of every arena ends in a single Dreadnought — 900 hull,
      orbit/strafe AI, three-bolt volleys, 50 % enrage, dedicated HUD bar and radar pip, +450 bounty
- [x] Best-run records (2026-12-05): campaign clear time per map/level and endless survival time
      per map (kills alongside), persisted in `profile.records` and shown on deploy + debrief
- [x] Fresh-mission reset (2026-12-06): every campaign level, endless run, restart and retry builds a
      new keyed GameSession, restores hull/ammo/missiles/boost/ability/score/kills and starts its
      own timer; cruise hangar/menu has no live world at all

### Phase 4 — Flight feel & juice — ✅ complete 2026-12-06 except velocity blur
- [x] Auto-level/ACRO on `G` (2026-12-05): STAB is the default feel, ACRO holds attitude; HUD chip.
      Altitude hold on `H` shipped with it and was removed 2026-12-06 (it fought the throttle); the
      ALT chip, keybind and telemetry field are gone.
- [x] Pitch-to-dive (2026-12-06): cruise thrust follows yaw + pitch and scales with throttle, lift
      falls with `cos²(pitch)`; 43° nose-down + full throttle descends at −13.2 m/s on the X-Ray.
- [x] World-look pass (2026-12-01): shader sky with sun disc/halo, terrain slope splatting, macro
      noise, strata bands, drifting cloud shadows and valley mist on canyon/verdant
- [x] Canyon river: carved-floor ribbon, depth tint, dual scrolling ripples and foam banks
- [x] Camera collision against props (done 2026-11-30)
- [x] Post-processing pass (2026-12-02): HDR bloom on bolts/thrusters/beacon/lava, ACES OutputPass,
      boost speed vignette, 4× MSAA half-float composer target
- [x] Audio restored (2026-12-06): `EngineSound` graph per world with five buses, acceleration-
      reactive rotor, wind, weapon/hit/explosion/impact cues, thunder, proximity chirp, all ten map
      ambience beds, live settings mixer and focus mute; contexts close with the session
- [x] Rotor/arm tilt, boost trail, speed lines, prop wash, hit shake (2026-12-06): nacelle
      pitch/roll load tilt from local acceleration + stick input; 160-mote additive boost trail;
      48-slot speed lines in the `uBoost` grade branch. Prop wash (`utils/downwash.js`) and camera
      hit shake had already shipped, so this pass added the missing three. Verified in headless
      Chrome on Verdant at idle, boost and release with zero console errors.
- [x] Height-fog altitude falloff + firing/damage camera shake (2026-12-02)
- [x] Camera motion smear (2026-12-02): 8-tap pan + airspeed radial in `MotionBlurShader`
- [ ] True velocity-buffer motion blur (needs a depth/velocity pipeline and a depth target that
      does not fight the composer's buffers or MSAA)
- [x] Cascaded shadow maps (`three/addons/csm/CSM.js`) — replaces the single ±110 m shadow frustum
      (2026-12-02): 3×2048² to 500 m, verified with a temporary ≈10° sun angle for long shadows
- [x] Camera-centred micro-clutter clipmap (2026-12-02): `utils/clutter.js`, 8 maps opted in
- [x] Triplanar terrain projection for zero cliff stretching (2026-12-02): `TERRAIN_TRIPLANAR`
      albedo/roughness/normal projection on all nine heightfields; props stay planar
- [x] Camera bank roll (2026-12-06): up to 4° applied after the yaw-only look-at from the airframe
      roll (gain 0.16, 4/s smoothing); target and heading unchanged, FPV has no bank. Human feel was
      not judged; the cap keeps the horizon readable
- [x] Proximity warning chevrons (2026-12-06): velocity-path terrain march + grid prop test within
      2.4 s, side-aware chevrons with `TERRAIN`/`OBSTACLE` and distance; the avionics warning chirp
      ships with the audio graph (450 ms cadence).

### Menu usability & DEV access — ✅ completed 2026-12-06
- [x] Local `DEV` / `DEV` sign-in: 999,999,999 Scrap; all seven airframes, modules at 5, five paints,
      every operation at 5/5 and all 14 awards; session survives reload; logout restores the guest
      save; Reset rebuilds the dev profile; no JWT or cloud sync is created
- [x] Home shell uses the full laptop viewport (removed `max-w-5xl`); 4/6/8 responsive padding
- [x] Per-airframe secondary loadouts (2026-12-06): each airframe lists two ids in
      `dronesConfig.secondary`; added Swarm and Torpedo homing variants, `kind`-based fire branching
      and a two-mode HUD/garage. Garage verified across all six frames; in-flight `Q`/`1`/`2` and
      ammo drawdown verified on FLAK/EMP and Torpedo racks.
- [x] DEV tools panel (2026-12-06): invulnerability, 0.5×/1×/2× simulation speed, skip wave, spawn
      boss and coin top-up, opened from the home header/banner and pause menu. Verified 2× timer,
      wave 1/3 → 2/3, AEGIS-01 summon, damage guards and top-up with no console errors.

### Sky Collapse & campaign timeline — ✅ completed 2026-12-06
- [x] Room-code Battle Royale, serverless: `src/game/royaleRooms.js` is the room engine (five-character
      codes, 2–32 pilots, clock/ring/health/eliminations/cache claims) and the pilot who creates a
      room runs it in their browser. 20 Hz client transforms, 15 Hz host snapshots. No relay process,
      port or deployment: a static `dist/` is enough. The host's tab must stay open; guests are marked
      `allowCreate: false`
- [x] School-Chromebook rooms (2026-12-07): WebRTC could not connect between managed school devices
      (peer routes blocked, free public TURN credentials shut down in October 2026), so the transport
      is now a public MQTT broker over `wss` on port 443 — `src/network/MqttRelay.js` (a dependency-free
      MQTT 3.1.1 client) plus `src/network/RelayRoyale.js`, replacing `PeerRoyale.js` and the `peerjs`
      dependency. Brokers: Shiftr public instance on 443 (`public`/`public`), then HiveMQ 8884 and the
      Mosquitto test server 8081; `VITE_ROYALE_BROKER` prepends a private one. Room-wide packets carry
      `scope: 'room'` and are published once per tick; snapshots step to 10–12.5 Hz above 8 pilots.
      Measured: 100 % delivery at 15 Hz / 1.7 kB, ~114 ms per relayed hop
- [x] Rematch (2026-12-07): `matchEnd` is followed by a roster reset to `lobby` with every pilot still
      seated, and the debrief's **Back to the room** button returns to the lobby still linked. The host's
      Launch starts the next drop on the same code; guests are pulled in by the new `matchStart`
- [x] Sky Collapse run: 320 m carrier insertion, one life, 4:30 three-phase ion ring (240/120/35 m
      for a 390 m arena; 4/9/15 % hull/s zone damage), 18 procedural nanite caches (shield, overclock,
      ammo), remote low-LOD pilot proxies, radar/target lock/PvP lasers and secondaries, kill feed,
      spectator orbit with Left/Right pilot cycling, winner payout and dedicated result screen. Room
      instructions are in `server/README.md`; `server/index.js` now serves accounts only.
- [x] Sky Collapse, mode pass (2026-12-07): the ion ring is a 3D cylinder whose ceiling descends to
      40 m, insertion is a controllable 450 m dive (heat-shield glow, airbrake flare prompt), and the
      rig is a five-gun ladder plus two collectable module slots (Weave/Capacitor/Phase/Aegis) so
      mixed builds exist. Relay masts are sliced by skimming for 1.5 s and install a Phase Inverter;
      a two-trigger Aegis director (damage stagnation or every survivor beyond 72 % radius) drops two
      hunter-killers. Salvage is itemised, a clean win awards the STRATOSPHERIC GHOST title, unsliced
      masts are radar pips, camping hulls pulse on radar, and AI fill to eight is a lobby toggle.
- [x] Playtest fixes (2026-12-07): staged supply drops and vulture wreckage are announced as `kind`,
      which `spawnDrop` read as `type` — the crate built with no material set and threw mid-flight, so
      every drop crashed the frame; it now accepts either and rejects unknown crates. Lobby rows are
      `Ready`/hull instead of `Eliminated` before launch (nobody is alive in the lobby state). The
      relay probe reports the real failure (close code or `send failed`, plus whether plain HTTPS to
      the host answered) instead of a generic `blocked`, and `MqttRelay` retries without the `mqtt`
      subprotocol on a fast rejection, defers CONNECT out of `onopen`, and retries a failed write —
      Safari closes the socket when a write races the open and every broker fails identically.
- [x] Insertion under the lid and a steady spectator (2026-12-07): drops now enter at
      `insertionAltitude(zone)` — 450 m capped 20 m below the live ceiling — and each drop stamps a
      20 s `ceilingGraceUntil` that clears as soon as the pilot is under the lid. Entering at 450 m
      through a 250 m lid charged a gliding insertion 1.6× ceiling damage from the 14 s arm (32
      hull per tick while still well inside the safe radius) and set `stormHit`, spending the 200
      clean-run bonus before the first input; a second drop late in a match had no grace at all.
      The spectator orbit now focuses the survivor's proxy hull (eased to render rate) instead of
      the raw 15 Hz packet, pulls in when terrain crosses the sightline, clamps above the ground,
      drops the death-speed FOV, and ArrowLeft from no target picks the last survivor rather than
      the second-to-last.
- [x] AI fill engages the player (2026-12-07): the bot target solve scored other bots as
      `distance - 70` — the opposite of its own "humans first" comment — so the fill dueled itself and
      a parked pilot took no AI fire at all (0 hits in a 60 s room sim with four bots inside 170 m).
      Bots now carry `distance + 90`, so a human is the default target and a bot only wins when no
      living human is within 90 m of its own distance; the fallback still lets the fill finish a
      match after the last pilot is out.
- [x] AI skill exposed (2026-12-07): `AI_DIFFICULTIES` (Rookie / Pilot / Ace) is a host-only lobby
      row under AI fill, sent as a room `settings` option and echoed back in `publicRoom`, so the
      authoritative room applies the preset instead of the client. A preset drives the firing
      clearance (1 / 2 / 3 guns allowed on one human), an accuracy delta, a damage multiplier and the
      shot cadence; Pilot is the default and Ace is roughly the old all-guns pressure. Death time for
      one 1000-hull pilot, three room sims per cell: Rookie 117 s parked / 131 s at 35 m/s / 145 s at
      50 m/s, Pilot 47 / 77 / 108, Ace 24 / 32 / 59.
- [x] AI pressure tuned (2026-12-07): once the fill actually hunted, all seven AI pilots fired on the
      human at the same time and a parked hull died in 18 s. Only the two closest bots to a human now
      hold a firing clearance (hunters exempt, so the Aegis override still escalates) and the rest keep
      closing until a slot frees, and a jink now removes up to 80 % of a bot's accuracy instead of
      65 %. Three room sims per case: parked dies in ~48 s (22 dps, was ~18 s / 57 dps), a 120 m orbit
      at 35 m/s in ~63 s (16 dps, was 29 s / 36 dps), the same orbit at 50 m/s in ~128 s (8 dps).
- [x] AI skill scaled by lobby and remembered (2026-12-08): the fill tops a room up to eight, so a
      solo pilot was the only human for seven bots to chase while a six-pilot lobby shared two — the
      same preset was a firing squad in one room and a garnish in the other. `aiGunsPerPilot` drops
      one gun per pilot past 2.5 bots per human (Pilot 2 → 1, Ace 3 → 2, Rookie stays at 1), the
      lobby caption prints that effective count from the fill the room *will* create instead of the
      human-only roster (it promised "2 guns per pilot" and the match handed out one), and the host's
      choice is kept in `settings.aiDifficulty` and sent with the `create` payload, so Create room
      opens on the skill used last.
- [x] Aegis escalation bounded (2026-12-08): both hunter-killers fired through the clearance, so a
      Rookie pilot who had survived a minute of quiet went 71 % → 0 in five seconds and the gentlest
      preset played as the hardest (88–89 s to death versus Pilot's 76–84 s in live runs). Hunters
      now add exactly one gun on top of the preset's cap instead of ignoring it.
- [x] Hit validation (2026-12-15): a room `hit` or coop `enemyHit` is rejected when the target is
      more than `HIT_RANGE` (700 m) from the attacker's last state packet, and each pilot's outgoing
      damage is metered by a token bucket (`HIT_BUDGET_BURST` 900, `HIT_BUDGET_PER_SECOND` 320), so a
      packet flood cannot out-damage the strongest rack. Keep the bucket above a full Ion Array
      (200 dps) with OVERCHARGE and a secondary rack, or real bursts get clipped. Node harness:
      12/12 (close hit lands, 849 m hit dropped, 20 × 120 flood cut to 7 hits, 1 s refill pays 2 more,
      3 micro volleys + 5 s of Ion Array land in full, coop far hit dropped).
- [x] Distance-banded snapshots (2026-12-15): every snapshot keeps the full roster metadata, but a
      pilot's transform goes out at full rate within 260 m of its nearest living opponent, every 2nd
      snapshot at 260–520 m and every 4th beyond 520 m (dead pilots send none); a pilot closing in or
      respawning is sent on the next snapshot. Transforms are rounded to 0.1 m / 0.001 rad, and
      `mergeSnapshot` in `BattleRoyaleClient` carries the last transform forward for omitted entries.
      The band is per pilot, not per receiver, so the relay still publishes one shared packet per tick.
      Node harness: 26/26 (near/mid/far cadence, closing-in jump, merged transforms stay finite, dead
      pilot carries no transform, 4-pilot packet 1,296–1,439 bytes vs 1,709 unbanded).
- [x] Story-ordered campaign timeline on Launch: chapter order (Verdant → Canyon → Dust → Flooded →
      Jungle → Arctic → Volcanic → Storm → Cyber → Orbital), act dividers, threat/progress pips. Each
      later arena requires the previous operation at 5/5; DEV and existing own progress bypass the gate.
      Both the disabled timeline node and `handleSelectMap` enforce it.

Verified 2026-12-06: two muted headless Chrome clients created/joined a room, both mounted the world,
showed `ALIVE 2/2`, relayed transforms and exchanged laser hits (1000 → 960, `IMPACT −20`). A third
relay pilot joined a three-pilot match; a server-approved shield cache showed "CHARLIE COLLECTED A
CACHE · SHIELD RECHARGER · +300 HULL" in both browsers, and duplicate cache claims were rejected. A
kill left the two survivors alive (`matchEnd` correctly waited), then the second elimination crowned
the last pilot. On the dead browser, the compact spectator overlay read `SPECTATING BRAVO` and
ArrowRight changed it to `SPECTATING CHARLIE`; the kill feed showed `CHARLIE»ALPHA[LASER]`. The
layout test generated 18 unique caches covering all three types, hid a claimed cache and disposed
cleanly. Timeline checks unlocked Canyon after `campaign.verdant = 5` and Dust after adding
`campaign.canyon = 5`; no console errors. Serverless pass 2026-12-06: `dist/` served by
`python3 -m http.server` (no relay, nothing on 8787), two clean Chrome profiles created/joined
`L5N5D` and reported `2/32 LINKED`, **Launch** delivered `matchStart` to both, and both HUDs reached
`ALIVE 2/2`; instrumented logs showed snapshot → hook 2/2 → HUD 2/2 on both sides. Build passes.
Not covered: 32-pilot load/spatial snapshot budget, WAN/NAT traversal, reconnect-after-refresh,
weapon-specific railgun pods or salvage orbs.

Relay/rematch pass 2026-12-07: a two-peer harness over the live Shiftr broker passed 15/15 checks —
join, agreed `matchStart`, host saw a guest transform, `matchEnd`, room back to `lobby` with both
pilots seated, and a second `matchStart` with a new id and no re-join. In headless Chrome (static
`dist/` on 8123, Node guest through the broker) the same page created `GFBM3`, showed `2/32 LINKED`,
launched, reached `ALIVE 2/2`, showed the debrief after the guest self-destructed, **Back to the room**
returned to the lobby with the code and both pilots, and Launch pulled the guest into match 2. Broker
rate probe: Shiftr 60/60 at 15 Hz, HiveMQ 125/125, Mosquitto 125/125, EMQX only 70/125 (dropped from
the list). `mqtt.eclipseprojects.io` (the only documented 443 sandbox) is unreachable. Build passes
at 1,491 kB (414 kB gzip). Not covered: a real school-network Chromebook, TLS-inspecting filters,
32-pilot relay load.

Insertion/spectator pass 2026-12-07: a bundled room-engine harness (host + AI fill to eight, injected
clock) reproduced the bug first — a 12 m/s insertion took 32 ceiling damage per 500 ms tick from the
moment `ceilingActive` armed while still 270 m up, hull 1000 → 872, `stormHit` true — then passed with
the fix: the same dive from the new 230 m entry took zero ceiling or wall damage at 60/24/12/8 m/s and
kept a 1000-hull clean sheet; a pilot hovering above the lid still took its first ceiling hit at the
20 s grace boundary, so the immunity is not permanent; a forced elimination at t≈30 s produced a
second drop at 150 m under the 170 m collapse-I lid. The orbit helper passed a Node check: open-air
shots sit 26 m out and 11 m up with the look-at on the hull, a 40 m ridge across the sightline pulled
the camera in to the 6 m minimum, and 400 randomised focus/terrain pairs never dropped below 2 m of
clearance, never left the 6–26 m radius band and produced no NaNs. Not covered: the spectator camera
was not watched in a live match, so its smoothness is unverified by eye.

AI-fire pass 2026-12-07: the room harness now lands 30 AI hits and kills a parked pilot in 60 s (13
hits still fall between bots when they are the closer target), where the pre-fix run landed 0 hits on
the pilot and 27 between bots. In headless Chrome (solo host + AI fill, a Node spectator keeping the
guest bridge alive) the damage packets arrived as `source: "AI CANNON"`, 38–77 per hit, and the HUD
tracked the room's health down 100 → 91 → 73 → 50 → 27 %. The pressure tune was measured with a
room harness that flies the pilot on a 120 m orbit with real state packets, so the bots' evasive term
sees lateral speed: 18–19 hits per hull in every case, but 57 → 22 dps parked, 36 → 16 dps at 35 m/s
and 8 dps at 50 m/s. The skill control itself was driven in headless Chrome against a live room: the
lobby opened on Pilot, clicking Ace and then Rookie flipped the active chip through the room
broadcast, and the page logged no console errors; the same presets were applied through the host
`settings` message to produce the death-time table. PvP was re-checked in the same harness: a
Node guest's five 120-damage `hit` packets took the host 1000 → 400 (HUD 100 → 40 %), and a
host+guest Chrome pair both lost hull and respawned at 70 %. Not covered: a browser-to-browser laser
shot (hit registration on the shooter's side) was not replayed.

AI-skill pass 2026-12-08: a solo room harness (one human, seven bots, so the softened cap) gives
95 s parked / 136 s on a 20 m/s orbit on Rookie, 53 / 71 on Pilot and 36 / 43 on Ace. The same
presets were then played in the real client at 60 fps — headless Chrome on the Metal backend, since
swiftshader managed 6 fps — with two humans plus six bots, a scripted pilot circling at ~20 m/s under
the live lid, and the room's `damage` packets read through a Node guest for attribution: Pilot died
at 102 s and Ace at 51 s (second drop at 84 s), while Rookie was still flying at the 120 s cap with
35 % hull, only 290 hull of it lost to AI cannon. Attribution mattered twice: the first runs died at
88–89 s on every preset because the pilot held 130 m while the lid dropped to 110 m (1584 hull of
`ceiling` burn against 181 of AI fire), and a Rookie run that lost 71 % → 0 in five seconds turned out
to be the two Aegis hunters firing through the cap. The lobby now reads `1 gun per pilot` for a solo
fill and the room applies exactly that; clicking Ace stored `aiDifficulty: "ace"` in
`drone-combat-settings-v1`, the value survived a reload, and the next room opened on Ace. Build
passes at 1,556 kB (434 kB gzip). Not covered: humans who shoot back, a full 8-human lobby (no bots,
so nothing to scale), and any feel judgement from an actual human pilot.

Bug sweep 2026-12-08: every home tab (Launch, Royale, Shop, Garage, Intel, Awards, Settings), every
settings section, a campaign briefing → deploy → 12 s of real flight → pause → resume, and a royale
room → launch → fly → pause → leave were driven in muted headless Chrome while console errors,
exceptions and any `NaN` / `undefined` / `Infinity` / `[object Object]` text were collected: the only
console noise was two three.js deprecation warnings. Fixed: `renderer.shadowMap.type` was set to
`PCFSoftShadowMap`, removed in r186 — the setting was being ignored and silently downgraded to
`PCFShadowMap`; and the flight loop now uses `THREE.Timer` (`clock.update()` once per frame, then
`getDelta()` / `getElapsed()`) instead of the deprecated `THREE.Clock`. Re-ran the same sweep plus a
30 s royale flight: zero warnings, zero errors, and flight behaves identically (speed 17.4 → 20.8 m/s,
altitude 228 → 134 m, 60 fps). Also closed the only entry in the known-defect table: `GameSession` is
`React.lazy` now, so three.js and the maps load on deploy instead of on the home screen — build went
from one 1,556 kB chunk to a 774 kB entry + 792 kB session chunk; campaign and royale both launched
through the new Suspense boundary with no errors. A second sweep on the same day covered the rest of
the home shell with muted headless Chrome and real DOM clicks/form input: shop buy, equip, locked and
unaffordable states; every Plating level to MAX, paint purchase/apply, persistence across reload and
per-airframe module isolation after an equip swap; registration through both the guest-upload and
start-fresh branches, duplicate-callsign and wrong-password errors, logout restoring the guest save,
session pull after reload, and an import reaching the cloud copy; and the DEV panel's invulnerability
toggle, 1x/2x speed, Scrap top-up, skip-wave and spawn-boss toasts, Escape keeping the pause menu,
and DEV logout. 47 checks passed with zero exceptions and zero console errors; no defects were found,
so nothing needed fixing. Not covered: result screens, the download fallback when the clipboard is
denied, and the offline auth-server error path.

### Next steps (start here)
1. **Sky Collapse polish (M).** Host-side projectile validation and distance-banded snapshots
   shipped 2026-12-15 (`royaleRooms.js` + `mergeSnapshot` in `BattleRoyaleClient.js`). Still open:
   reconnect/room rejoin before calling the mode competitive; then load-test a full 32-pilot room.
2. **Secondary tuning and upgrades (M).** The rack is real, but all five modes share the same
   trigger path and there are no per-secondary upgrades. Tune Swarm/Torpedo against the Dreadnought,
   then add a secondary module ladder or alternate fire mode without growing `CombatManager` into a
   weapon framework.
3. ~~**DEV level jump and teleport (S).**~~ Shipped 2026-12-14: level buttons 1–5, Go to beacon and a
   Free camera toggle in the Mission section of `DevPanel`.
4. ~~**Gate the credential (S).**~~ Shipped 2026-12-14, then reversed on request: `DEV_TOOLS_ENABLED`
   in `src/game/devMode.js` is `true` in every build, so `DEV / DEV` also works on the deployed site.
   Set it to `false` to close the account everywhere.
5. ~~**Responsive pass (S).**~~ Shipped 2026-12-14: 1920×1080, 1280×800 and 1024×768 home, garage and
   settings tabs had no horizontal overflow; settings bindings now use two columns at `2xl`.
6. ~~**Continue Phase 5 (M).**~~ Shipped 2026-12-14: `three`/`postprocessing` chunks plus a lazy HUD;
   home loads one 485 kB script (154 kB gzip). **Rule:** a module on the home graph must not import
   three statically. `useBattleRoyale` read loot copy from `LootManager`, which pulled the renderer
   into the entry chunk; the copy now lives in three-free `src/game/lootLabels.js`.

### Phase 5 — Performance & structure
- [x] Collider spatial hash (2026-12-06): `utils/colliderGrid.js`, built once per map and shared by
      the drone, camera, bolt sweep, LOS and AI steering. 14–15× faster synthetic queries; jungle
      (1,408 colliders) verified in Chrome, including a prop push-out and a map switch
- [ ] Instance culling/LOD before dense maps land — investigated 2026-12-06: 200 m chunks cut
      triangles 8–21 % but raised draw calls 1.4–2.6× through CSM/GTAO, so merged meshes stay until
      a shadow-proxy/per-instance LOD path exists (see architecture §5.1)
- [ ] Code-split `three` and lazy-load HUD; pause on tab hidden (DPR is now handled by the
      adaptive governor below)
- [x] Device-aware quality (2026-12-07): `src/game/quality.js` adds `detectQualityPreset()` (GPU
      string, cores, `deviceMemory`, ChromeOS floor) and `createAdaptiveResolution()`. Auto is now
      the default preset: an existing save is re-matched to the device once unless the player chose
      Ultra/custom/a preset by hand. Runtime adaptation only lowers the pixel ratio, between 0.5 and
      the preset's render scale, stepping down 0.08 after 800 ms of late frames and up 0.05 after
      900 ms of headroom (1.5 s warm-up, >800 ms frames ignored as hitches). Fixed the real cost bug:
      `composer.setPixelRatio` was never called, so the offscreen HDR targets ignored `renderScale`;
      GTAO now rides the same ratio, the canvas stopped requesting its own MSAA (2 samples on low,
      4 otherwise), and the renderer asks for `high-performance` on dual-GPU laptops. Measured in
      headless SwiftShader: Auto 5.4–7.9 fps vs forced High 1.2–1.9 fps (2.8–6.6×), canvas ratio
      walking 0.75 → 0.5; real Chromebooks still unmeasured
- [x] Split `App.jsx` into `useWorld` / `useFlightLoop` / `useGameShell` (2026-12-04); `App.jsx`
      is now composition only at 98 lines
- [x] HUD updates bounded (2026-12-06): telemetry/combat at 24 Hz with hit/damage events latched
      between publishes; the menu has no render loop at all (2026-12-06 lifecycle pass), so there
      is no backdrop to throttle

### Phase 6 — Presentation backlog (A–E shipped)

Details, sizing and dependencies are in `docs/architecture.md` §6. Order inside the phase: A → B → D
→ C → E. Phase 2's swept projectile resolution landed with the B impact work, so the hit
point/normal is available. A (hero drone), all of B (two-stage bolts, pooled bolt lights, muzzle
flash, impact decals, shield ripple, multi-part death), C (downwash, water wakes, foliage wind, heat
haze), D (visor optics, FLIR/NVG, damage glitch, lead pipper) shipped 2026-12-03, and E
(golden hour, jungle night, storm overcast) shipped 2026-12-04.

- **A. Hero drone** — [x] carbon-fibre chassis + edge wear (define-gated fresnel); [x] rotor blur
      discs (one shared material, tip ring baked in); [x] per-motor heat glow (visible only above 0.35
      heat, blooms above 1.0 linear); [x] nav/strobe LEDs (emissive only, no lights); [x] arm flex on
      nacelle pivots + velocity-tracking nose gimbal; [x] layered rounded chassis, glass canopy,
      intake pods, landing skids, cyan trim, crossed blades and motor rings (2026-12-06)
- **B. Combat VFX** — [x] two-stage bolts in one material (core + plasma shell + 18 billboarded
      sparks, one premultiplied shader per team, one draw call per bolt); [x] three pooled bolt
      lights assigned nearest-first; [x] 60 ms muzzle flash (nose ball + front-arm glow, same
      event as the bolt);       [x] pooled impact scorch decals + 0.22 s flares (2026-12-03, with the
      swept projectile resolution); [x] hex shield ripple on target hits (batched, 0.35 s, damage
      event carries optional point/normal); [x] multi-part enemy death (6 pooled shards with spin,
      gravity and a terrain stop + soft smoke puffs); [x] 6 s death spirals with fire/smoke and
      impact detonation (2026-12-06)
- **C. Surface reactions** — [x] rotor downwash (pooled points, < 5 m + throttle gated, per-map
      palette); [x] water `wakeAt` hook on canyon river + flooded sheet (pooled foam rings);
      [x] flora wind deflection on jungle/verdant canopies (drone gust); [x] volcanic heat haze
      (projected lava sources, masked in the final grade pass)
- **D. Visor HUD** — [x] flat lens + edge fringing in the grade pass (the 4.5 % corner barrel was
      removed 2026-12-06); [x] damage glitch (DOM scanlines + channel split on the 200 ms damage
      event); [x] FLIR/night vision on `V` (dedicated pass after the grade, FLIR swaps
      emissive/thermal meshes to unlit white); [x] in-world lead pipper (24°/115 m acquisition,
      6° micro-gimbal, EMA velocity, sticky 36° retention, render-rate pipper);
      [x] no pre-fire telegraph (2026-12-06): the nose charge, connector beam and incoming HUD
      chevron were all removed so hostile bursts arrive without a warning cue
- **E. Lighting moods** — [x] golden hour for Canyon Desert (2026-12-02): ≈11° sun, contrast pass,
      long CSM shadows; [x] night + drone searchlights for Bioluminescent Jungle (2026-12-04):
      procedural star field, pale moon at 0.5, fill cut to 0.22, twin 512 px spot shadow maps on the
      airframe (the only shadow casters besides CSM); [x] pre-storm overcast on Storm Front
      (2026-12-04): `cloudCover` deck on the sky dome, `sunVisibility 0.04`, scud layer lightened so
      it no longer reads as holes in the ceiling

### Deferred / do not start
- Matchmaking, persistent/ranked rooms, hosted leaderboards and anti-cheat services. Sky Collapse is
  peer-to-peer: the host's browser is the authority and the host tab must stay open; it is not a
  competitive backend.
- Gamepad/flight-stick support and HUD color-theme tokenization
- TypeScript migration, state-management library, CSS framework change
- Any asset pipeline

---

## 5. Session prompt template

When starting a new AI session on this project:

> "Vector³, a browser-based 3D drone combat simulator: React 18, Three.js 0.186, Vite 5, Tailwind 4, plain JS.
> Read `docs/architecture.md` and `docs/AGENTS.md` first — they describe the code as-built, including
> known defects, and hold the ordered plan. Constraints: zero external assets; decoupled lift/cruise
> flight physics; yaw-only chase camera look-at; map modules follow the `createMapModule` contract
> with `{entries, colliders}`; all 10 arenas come from `registry.js`. Do not produce patches for files you
> have not read. Verify with `npm run build` and by actually loading the map. Continue from the
> earliest unchecked item in the current phase; if a task implies a refactor or dependency, ask
> first."
