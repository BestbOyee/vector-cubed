# Vector³ — Architecture & Build Plan

**Status checked:** 2026-12-06 on the current working tree (`npm run build` passes).
This document describes the code **as it exists**, not as it was originally intended. Where the
previous draft of this document and the code disagreed, the code wins and the difference is called
out in §5. Keep it that way: re-verify before trusting any number here.

---

## 1. What this is

Vector³ is a browser-based 3D drone combat sim: one player quad/hex/octo rotor craft, a procedural
heightfield arena, AI drone squadrons and traveling laser bolts. Terrain, props and most VFX are
still generated in code, but the presentation layer now ships external CC0 assets (see
`CREDITS.md`): HDR panoramas for image-based lighting, ambientCG PBR sets on the hulls, Draco GLB
airframes, an explosion flipbook and recorded Freesound layers under the procedural Web Audio
graph. React owns the HUD; Three.js owns everything visible; a hand-written flight model owns
everything that moves.

Stack: **React 18.3 · Three.js 0.186 · Vite 5.4 · Tailwind CSS 4** (via `@tailwindcss/vite`) ·
lucide-react icons · `postprocessing` (pmndrs) for the effect chain · `howler` for recorded SFX ·
`@fontsource` Orbitron/Rajdhani/Share Tech Mono. Plain JavaScript, JSX, no TypeScript, no test
runner, no linter config.
Production build now ships two JS chunks: a ~774 kB entry (223 kB gzip) plus an
~792 kB `GameSession` chunk (217 kB gzip) that carries three.js, the flight loop and all ten map
modules and only loads on deploy, because the world is reached through `GameSession` and nothing else.
Plus an ~83 kB stylesheet (13.5 kB gzip; the exact size moves with what Tailwind scans).

---

## 2. Repository layout (actual)

```text
/
├── docs/
│   ├── architecture.md          # this file — as-built description + build plan
│   └── AGENTS.md                # rules, contracts, ordered backlog
├── public/
│   ├── textures/sky/            # 1K HDR panoramas (Poly Haven, CC0) for IBL
│   ├── textures/pbr/            # ambientCG 1K colour/normal/roughness/metalness sets
│   ├── textures/vfx/            # 8x8 explosion flipbook atlas (OpenGameArt, CC0)
│   ├── models/airframes/        # 7 Draco-compressed GLB hulls (3dassets, CC0)
│   ├── audio/                   # recorded SFX layers (Freesound, CC0)
│   └── draco/                   # vendored Draco decoder (three.js, MIT)
├── server/
│   ├── README.md                # companion API setup and the serverless room flow
│   ├── index.js                 # optional Express 5 + SQLite auth/profile API + static dist
│   └── data/                    # game.db + WAL files (gitignored)
├── src/
│   ├── App.jsx                  # lifecycle switch: GameSession only while playing/paused
│   ├── hooks/
│   │   ├── useWorld.js          # 1292 lines: scene/renderer/post chain, map + player build, input, dispose
│   │   ├── useFlightLoop.js     # animation frame, campaign/Battle Royale lifecycle, camera, HUD push
│   │   ├── useBattleRoyale.js   # room-code lobby state, room events, live roster/ring/feed
│   │   ├── useGameShell.js      # state machine, profile, economy, DEV access, run/deploy/pause handlers
│   │   └── useMenuMusic.js      # arms/stops the hangar score on gesture, follows master × music, muteOnBlur
│   ├── main.jsx
│   ├── index.css
│   ├── audio/
│   │   ├── EngineSound.js       # Web Audio: rotor/wind, weapons, 10 ambience beds, thunder, warnings, mixer
│   │   ├── SfxSamples.js        # Howler recorded layers: engine/afterburner loops, layered gunshot, explosions
│   │   ├── SpatialAudio.js      # PositionalAudio: enemy engines + missiles, Doppler, terrain occlusion
│   │   ├── MenuMusic.js         # hangar score: procedural 4-chord ambient loop, reverb + delay
│   │   └── RadioAudio.js        # comms squelch: 880/1760 Hz open chirp + high-passed close pop
│   ├── postfx/
│   │   └── effects.js           # postprocessing Effect subclasses: motion blur, exposure, grade, visor
│   ├── components/
│   │   ├── GameSession.jsx      # owns world + flight loop + HUD; keyed remount per run
│   │   ├── narrative/
│   │   │   ├── CharacterEmblem.jsx # 32 px procedural faction SVGs (anvil/eye/falcon/laurel/hex)
│   │   │   ├── RadioCommsBox.jsx   # in-flight strip: emblem, oscilloscope, typewriter, priority, timer
│   │   │   ├── MissionBriefing.jsx # pre-mission dossier portal: objective, hazards, handler, target
│   │   │   └── IntelDossierTab.jsx # INTEL archive: op debriefs, personnel dossiers, intercepts
│   │   ├── PauseMenu.jsx        # in-flight Resume / Restart / Abandon; only place Resume exists
│   │   ├── HUD.jsx              # crosshair, compass tape, radio comms, hull, telemetry, radar, map overlay, campaign + boss strip
│   │   ├── HomeScreen.jsx       # full-width launch + briefing, shop, garage/secondaries, intel, awards, settings
│   │   ├── AuthModal.jsx        # callsign/password modal + guest upload-vs-fresh choice + local DEV bypass
│   │   ├── DevPanel.jsx         # DEV-only tools: invulnerability, time scale, wave/boss, Scrap top-up
│   │   ├── BattleRoyaleLobby.jsx # room create/join, five-character code, roster, host launch
│   │   ├── BattleRoyaleResultScreen.jsx # placement, kills, payout, winner and return-to-command
│   │   └── LevelResultScreen.jsx # debrief: outcome, time, kills, payout, next/retry/command
│   ├── network/
│   │   ├── BattleRoyaleClient.js # session state, 20 Hz transforms, room events
│   │   ├── RelayRoyale.js       # host/guest room transport over a public MQTT broker
│   │   ├── MqttRelay.js         # 200-line MQTT 3.1.1-over-WebSocket client (QoS 0, reconnect)
│   │   ├── WorkerRelay.js       # optional same-origin relay over wss /relay (server/cloudflare)
│   │   └── relayCheck.js        # per-broker reachability probe behind the lobby's Relay check
│   ├── services/
│   │   └── auth.js              # JWT session, cloud profile pull/push, debounced sync
│   ├── game/
│   │   ├── airframes.js         # 7-chassis roster: Scrap cost, campaign unlock op, stats, ability
│   │   ├── airframeModels.js    # Draco GLB loader: normalises and mounts the hull on the drone group
│   │   ├── profile.js           # local save: scrap, owned/equipped, campaign, records, stats, achievements, upgrades, skins
│   │   ├── profileDefaults.js   # shared starter profile for browser and server
│   │   ├── devMode.js           # local-only DEV/DEV marker + all-content test profile
│   │   ├── settings.js          # persisted settings, presets, key binding model
│   │   ├── quality.js           # device-detected preset + adaptive resolution governor
│   │   ├── upgrades.js          # garage module data/costs, applyUpgrades, paint jobs
│   │   ├── secondaryWeapons.js  # MICRO/EMP/FLAK gameplay stats + garage display copy
│   │   ├── AbilityManager.js    # per-airframe special ability on F
│   │   ├── CampaignRun.js       # wave quota, difficulty curve, boss finale, extraction, win/fail
│   │   ├── campaignTimeline.js  # story-ordered route + chain unlock from previous operation
│   │   ├── RingZone.js          # server-timed ion-ring cylinder shader and radius smoothing
│   │   ├── LootManager.js       # seeded nanite-cache layout, beacons, pickup detection/disposal
│   │   ├── coopHostiles.js      # co-op drone mirror: meshes from snapshots, tracers, shot test
│   │   └── narrative/
│   │       ├── characters.js    # Tethered Sky cast: callsign tags, theme colours, emblem keys
│   │       ├── campaignChapters.js # 10 mission dossiers + named level-5 Dreadnoughts
│   │       ├── dialogueScripts.js # per-arena story triggers, wave-clear beats, contextual barks
│   │       ├── lore.js          # bios + intercepted logs; unlock predicates over campaign progress
│   │       ├── NarrativeDirector.js # event → script mapping, bark cooldowns and variant cycling
│   │       └── TransmissionQueue.js # priority-FIFO radio queue, duration + typewriter timing
│   ├── config/
│   │   ├── dronesConfig.js      # engine adapter: roster → thrust/drag/hull/shield/weapon/bars
│   │   └── mapsConfig.js        # 10 arena definitions: lighting, fog, particleType, gravityScale…
│   ├── maps/
│   │   ├── types.js             # createMapModule() factory + contract comments
│   │   ├── registry.js          # all 10 arena modules
│   │   ├── verdant/index.js     # 800² grass, river, 480 trees, henge/obelisk/oak, 970 colliders
│   │   ├── canyon/index.js      # 800² carved chasm, 1,034 prop colliders, 4 buttes, river
│   │   ├── arctic/index.js      # 800² icy heightfield, 260 spires + 180 boulders
│   │   ├── dust/index.js        # 800² dunes, 240 dune rocks + 6 buried ruins
│   │   ├── volcanic/index.js    # 800² obsidian, crags, textured lava river + 49 hazard zones
│   │   ├── jungle/index.js      # 800² moss, 700 glow trees, elder tree + crystal spire, 1408 colliders
│   │   ├── cyber/index.js       # 800² city, ~160 instanced blocks + 170 m mega-tower, ~440 colliders
│   │   ├── storm/index.js       # raised plateau, harvester masts + turbines + radar + bunkers, module weather
│   │   ├── flooded/index.js     # 800² drowned city, 920 m water, twin-tower bridge, module weather
│   │   └── orbital/index.js     # 390 m octagon deck, station blocks + planet, 360 m arena
│   ├── physics/
│   │   ├── DronePhysics.js      # flight model, terrain/wall/arena/prop collision, updrafts
│   │   ├── CombatManager.js     # enemy + boss AI, projectiles, damage, hazards, respawn, explosions
│   │   ├── EnvironmentManager.js# turrets, biome traps, updraft zones, bounty
│   └── utils/
│       ├── noise.js             # seeded 2D simplex + fbm + sampleHeight
│       ├── terrainBuilder.js    # buildTerrain (heightfield grid + mountain rim) + scatterOnTerrain
│       ├── terrainMaterial.js   # 397 lines: PBR material + slope splat/macro/strata/cloud-shadow/triplanar shader
│       ├── proceduralTextures.js# canvas albedo/normal/roughness generators
│       ├── rockVariants.js      # noise-displaced icosahedron geometry variants
│       ├── canyonCarver.js      # deterministic meandering chasm height modifier
│       ├── instancedProps.js    # InstancedMesh wrapper w/ computed bounds + variants + unused culling
│       ├── clutter.js           # 163 lines: player-wrapped instanced ground detail (tufts/pebbles/drifts/shards)
│       ├── flora.js             # shared instanced tree geometries, props and colliders
│       ├── buildings.js         # instanced box blocks + multi-sphere building colliders
│       ├── atmosphere.js        # player-following particles/clouds/stars/mist/lightning + PMREM env
│       ├── hdriEnvironment.js   # RGBELoader -> PMREM scene.environment, per-map preset + fallback
│       ├── pbrTextures.js       # ambientCG hull sets + applyPbrMaps()
│       ├── remoteDrone.js       # low-LOD opponent proxies, rotor discs, procedural callsign tags
│       ├── spectatorCamera.js   # post-elimination orbit: proxy-hull focus, terrain pull-in, floor clamp
│       ├── water.js             # 293 lines: river ribbon, dual-scroll ripples, depth tint, foam banks
│       └── skyDome.js           # shader sky dome: gradient, horizon band, sun disc + halo
```

---

## 3. As-built status

| Subsystem | State | Reality |
|---|---|---|
| Flight model | ✅ Working | Lift/cruise decoupled, 3 s boost burst + 12 s recharge, airbrake, slope-aware collision, prop spheres, arena wall |
| Chase/FPV camera | ✅ Working | Spring-damper, FOV-on-speed, terrain + prop pull-in |
| Combat | ✅ Working | Waves of hostiles, weapon-hit energy bursts, 200 m sight, archetype fire ranges 106–180 m, traveling bolts, sticky aim assist, magazines + reloads, per-airframe two-slot secondary racks (five modes), active reload, weak-point damage, respawn, explosions |
| Airframe art | ✅ | The player roster, all four hostile archetypes and the boss mount Draco GLB hulls from one cached template bank (`game/airframeModels.js`); each mount clones its materials so hostile tints and the visor's FLIR swap stay independent. Rotors, arms, weapon pods, heat and muzzle glow stay procedural because they animate. Hit sparks come from a 64-frame energy atlas on a billboard pool |
| AI | ✅ FSM | Explicit `PATROL → SEARCH → CHASE → ATTACK → EVADE` with four archetypes, anvil/hammer roles, predictive bursts, vulnerability aggression, cover masking, 22 m flocking separation, attack jinking, reactive evasion and interceptor boom-and-zoom; the boss keeps its own orbit/strafe/volley routine |
| Map modules | ✅ 10 of 10 | all arenas are registered modules: eight 800² heightfields plus a flooded heightfield and a 390 m station deck |
| Prop collision | ✅ | Every solid prop in all 10 modules has a world-space collider; no legacy generation branch remains |
| Terrain materials | ✅ | Every heightfield uses the slope-splat shader (two procedural textures, macro noise, optional strata, drifting cloud shadows) and projects detail triplanar so cliffs do not smear; orbital uses a generated deck atlas |
| Atmosphere | ✅ Improved | Soft player-following particle fields, clouds, valley mist and lightning; per-map tints/counts; jungle/storm/flooded/orbital own their atmosphere |
| Lighting | ✅ | Per-map sun angle/colour/intensity, hemisphere bounce, exposure, three cascaded shadow maps out to 500 m, a visible procedural sun disc and a real 1K HDR panorama (`utils/hdriEnvironment.js`) feeding `scene.environment` through PMREM; the shader sky dome stays the visible backdrop |
| Ground detail | ✅ | One instanced pool of tufts/pebbles/drifts/shards wrapped around the drone (72 m, 2 400 instances), snapped to `getHeightAt`, edge-faded, no colliders |
| Post-processing | ✅ | pmndrs `postprocessing`: RenderPass → one merged HDR EffectPass (motion smear, mipmap bloom, exposure, ACES tone mapping) → one merged display pass (chromatic aberration, boost smear/speed lines/split-tone/grain/vignette, visor). 4× MSAA half-float target; the renderer's own tone mapping is off so ACES runs once. Ambient occlusion was dropped with the GTAO pass (the library's SSAO blanked the frame) |
| Audio | ✅ | Procedural Web Audio (rotor, wind, lasers/hits/explosions/impacts, thunder, warnings, 10 ambience beds, 5-bus mixer) plus Howler recorded layers (engine/afterburner loops, three-layer gunshot, explosion, alarm/beep) and a three.js positional layer for hostile engines and missile fly-bys with PannerNode Doppler and terrain occlusion low-pass. Shield collapse rings at 6.2 kHz over a 1.5 s bass duck. Contexts live only inside a mission and are closed on teardown |
| HUD | ✅ | Compass tape, hull percentage, telemetry, afterburner gauge, reticle ammo/active-reload bar, secondary selector with charge pips and lock bar, captionless colour pipper, radar with long-range threat arrows and the world-projected tactical map work |
| Flight assists | ✅ | STAB/ACRO on `G` (auto-level default, ACRO holds attitude). Altitude hold was removed 2026-12-06: it fought the stick and duplicated a throttle skill |
| Game loop | ✅ | Five-level campaign per arena (2–3 waves of 3–5, extraction at the (0,0) beacon, Dreadnought finale), endless survival, three-hull runs |
| Campaign route | ✅ | Home renders the ten operations in chapter order (not `MAPS` order) across three acts. Each arena after Verdant requires the previous operation at 5/5; DEV and a save that already has progress on that arena bypass the gate. Locked nodes are disabled and the shell rejects locked selections |
| Duo Survival (co-op) | ✅ Room mode | Same room code and relay as Sky Collapse, created in `coop` mode: up to four pilots, five hostile waves of 4/5/6/7/8 drones with a dreadnought finale, no storm, no bot pilots, no second drop. The room engine simulates every drone, so both guns take hull from one machine; clients mirror positions, draw tracers from `hostileFire` packets and claim hits with `enemyHit`. Wave strip in the HUD, wave/drone/clear payout on the shared debrief |
| Sky Collapse (Battle Royale) | ✅ Browser-hosted rooms | Up to 32 pilots join by five-character room code, drop in under the ion lid, one or two lives (rooms of four or fewer grant a second drop), a 3D ion storm that shrinks and whose ceiling descends to 40 m, lobby-paced timeline, 18 seeded nanite caches plus timed supply drops (shield/overclock/ammo), kill siphon, camper pings, toggleable AI fill to eight combatants, an Aegis hunter-killer override for stalled matches, a five-tier weapon ladder plus two collectable module slots (mixed builds), PvP laser/secondary damage, kill feed, spectator orbit with pilot cycling and itemised salvage payout. The host's browser owns room/clock/ring/health/cache claims and relays over a public MQTT broker on `wss` 443 (or an optional same-origin Cloudflare Worker, `server/cloudflare/`), so school Chromebooks join; clients own flight and projectile detection. The room survives the match, and the host can relaunch it |
| Narrative | ✅ Complete | Cast, chapter dossiers, dialogue scripts, the priority-FIFO `TransmissionQueue` and a per-mission `NarrativeDirector`; the radio strip and synthesized squelch are live, mission triggers (launch, wave clear, boss spawn/enrage/defeat, extraction) and reactive barks fire, and the level-5 plate names the arena's Dreadnought. Campaign launches open a pre-mission dossier with DEPLOY/ABORT, and the INTEL tab shows operation debriefs, personnel files and intercepts unlocked by persisted arena clears |
| Dev tooling | ✅ | `DEV` / `DEV` local account plus, in a dev session, a stats-gl overlay (FPS, CPU/GPU frame time, draw calls) driven from the render loop and a tweakpane flight tuner bound to the live `DronePhysics` with JSON export. Both mount with the session and are torn down with it |
| Lifecycle | ✅ Phase 0 | Scene graph, map modules, renderer and WebGL context all disposed on rebuild |
| Accounts & sync | ✅ Optional | Username/password JWT auth on a companion Express/SQLite server; local-first profile, guest backup, 5 s debounced cloud saves plus run-end/beforeunload flushes; a local-only `DEV` / `DEV` test account bypasses the server entirely |
| Daily challenge | ✅ | One attempt per UTC day on a date-hashed arena and level (`game/dailyChallenge.js`, FNV-1a over `YYYY-MM-DD`), so every client agrees with no lookup table. The local gate (`drone-combat-daily-v1`) works for guests and offline; a signed-in pilot also reserves and posts through `/api/daily/start` and `/api/daily/submit`, one row per account per day. A daily bypasses the arena unlock but never writes campaign progress |
| Ghost runs | ✅ | A campaign clear that beats the stored time saves its path (`game/ghost.js`): timed int16 samples at 8 Hz in base64, ~6 kB per minute, kept in `drone-combat-ghosts-v1` rather than the synced profile. The next run mounts a translucent cyan copy of the same GLB (`airframeModels.attachAirframeModel({ ghost: true })`) and replays it on the mission clock, deriving pitch and bank from the path. A time trial keeps its own slot (`race:<map>:0`) and replays on the course clock, so a course is raced against the best lap on that arena. The replay hull is 50 % opaque with a cyan emissive so it reads against a bright sky, and a soft ring sprite above it (`createGhostMarker` in `useWorld`) marks it from a distance; the time-trial HUD strip adds a `GHOST n m` chip with the live distance to the replay |
| Time trial | ✅ | Ten seeded gates per arena (`game/raceCourse.js`), placed on a ring 44–70 % of the arena radius, 32–96 m over the terrain, each aimed at its successor. A pass needs a forward plane crossing inside the 11 m ring, so a backwards or off-centre crossing does not count. No hostiles; the mission clock stops on the last gate. Best time per arena lives in `records.race` |
| Mission perks | ✅ | `game/perks.js`: six data-driven perks (hull, damage, fire rate, thrust, magazine, payout). The briefing offers three, seeded per arena and level so the offer is stable, and the pick is applied to the airframe for that run only; the payout perk scales the mission reward at the debrief |
| Debrief telemetry | ✅ | `CombatManager.runTelemetry` counts shots, hits, critical hits, damage dealt/taken, best hit and collisions per run; the debrief prints accuracy, damage out/in, best hit, collisions and DPS beside the clock and payout |
| Home menu | ✅ | Full-viewport shell (no `max-w-5xl` cap) with responsive 4/6/8 padding, seven tabs, story-ordered campaign timeline, Royale lobby and a garage that previews the equipped airframe's own secondary hardpoint; a local DEV tools panel covers invulnerability, time scale, wave/boss control and Scrap top-up |
| Settings | ✅ | Persisted controls, device-detected Auto quality plus Low/Medium/High/Ultra presets and post toggles, adaptive render resolution, camera/FOV, HUD scale/opacity, aim assist/radar/pipper, live 5-bus audio mixer with focus mute, profile export/import and diagnostics; gamepad and HUD color themes are deferred |

**Playable today:** all ten arenas — verdant is the default. Every map fights a squad of 4 hostiles
that spawn on a ring around the player and hunt by sight from 200 m out. All ten heightfields are procedurally textured and every map has a sky with
a sun in it (dimmed per biome); canyon and verdant also get a low-lying mist layer.

---

## 4. Subsystems in detail

### 4.1 Flight model — `src/physics/DronePhysics.js`

Frame update, in order: inputs → boost gauge → throttle ramp → control inertia
(STAB/ACRO) → forces → integrate → terrain collision → arena wall → prop spheres → attitude lerp.

- **Lift** is world `+Y` only: `throttle * maxThrust * 1.5 * cos²(pitch)`. The squared tilt term
  models the rotor disc losing vertical authority as the airframe noses over. Gravity is
  `9.81 * mass * gravityScale`, multiplied by **1.6 below 20 % throttle** so idling drones sink
  instead of floating.
- **Cruise thrust** = `maxThrust * cruiseThrustFactor (3.0) * (0.35 + 0.65 × throttle)` aimed by
  yaw **and pitch** (roll is ignored), with its Y component kept. Full-throttle level speed is
  unchanged, but a nose-down attitude plus throttle now produces a real dive rather than only
  visual tilt: on the X-Ray at 43° nose-down, terminal descent is −13.2 m/s at full throttle versus
  −12.9 m/s at 20 % throttle. Boost multiplies the factor by `2.2`; airbrake multiplies drag by `5`
  **and** applies `velocity *= 0.15^delta`.
- **Boost gauge:** Shift is a 3.0 s burst. `boostGauge` drains linearly 1 → 0 over those 3 s and
  `boostReady` turns false the moment the burst ends (release or cap); a 12.0 s cooldown then
  refills the gauge linearly 0 → 1. Holding Shift during the cooldown cannot restart the burst.
  `useFlightLoop` publishes `boostGauge` and `boostReady`; the HUD draws a cyan bar when ready and
  a pulsing amber/red bar while recharging.
- **Drag** is quadratic force: `-dragCoeff * |v| * v`.
- **Control inertia** is per-axis exponential lerp: pitch 3.5, roll 4.5, yaw 2.5; attitude follows
  pitch×5.0 / roll×6.0 / yaw integrated. Max pitch and roll are `0.5 * agility` rad.
- **Collision:**
  - Terrain: finite-difference normal over ±0.5 m. `n.y ≥ 0.5` = floor (snap, cancel inward
    velocity, ×0.92 friction); `n.y < 0.5` = wall (push out along horizontal normal, cancel inward
    velocity).
  - Arena: radial wall at the module's `arenaRadius` (390 m default; orbital 360 m).
  - Props: sphere-vs-sphere against `propColliders`, drone radius 1.0 m. O(n) per frame, no
    broadphase (≈1 000 checks/frame on canyon).
  - Impact damage: `update` reports the strongest surface-normal impact speed for the frame and the
    surface normal at that hit. `CombatManager` ignores impacts ≤ 8 m/s and applies
    `round((speed − 8) × 6)` hull damage, so high-speed rams hurt while soft landings and tangential
    slides do not.
- **Tuning is non-obvious:** top speed is set by `maxThrust / dragCoeff`; mass only changes
  acceleration. Derived reference values for the current chassis:

| Airframe | Mass | Thrust | Drag | Cruise force | Accel | Terminal | Boost terminal | Hover throttle |
|---|---|---|---|---|---|---|---|---|
| Vagrant | 1.2 | 25.99 | 0.15 | 77.97 N | 65.0 m/s² | 22.8 m/s | 33.8 m/s | 0.30 |
| Tempest | 1.7 | 39.46 | 0.17 | 118.4 N | 69.6 m/s² | 26.4 m/s | 39.2 m/s | 0.28 |
| Kestrel Talon | 0.7 | 17.85 | 0.055 | 53.6 N | 76.5 m/s² | 31.2 m/s | 46.3 m/s | 0.26 |
| Ironclad | 3.4 | 40.56 | 0.50 | 121.7 N | 35.8 m/s² | 15.6 m/s | 23.1 m/s | 0.55 |
| Nightshade | 1.1 | 23.29 | 0.11 | 69.9 N | 63.5 m/s² | 25.2 m/s | 37.4 m/s | 0.31 |
| Archon | 1.0 | 19.40 | 0.14 | 58.2 N | 58.2 m/s² | 20.4 m/s | 30.3 m/s | 0.34 |
| Ascendant | 1.5 | 33.18 | 0.12 | 99.5 N | 66.4 m/s² | 28.8 m/s | 42.7 m/s | 0.30 |

  Thrust is derived by the adapter: `drag × (cruiseSpeed × 0.6)² / 3`, so the tabulated terminal
  equals the roster's cruise speed scaled to the engine's 0.6 m/s per design m/s. Vagrant is the
  anchor and flies like the retired X-Ray (22.4 → 22.8 m/s terminal).

  Boost feels like a surge because force ×2.2, but only ~1.48× top speed. Keep that in mind before
  "fixing" top speed by raising the boost multiplier.

Controls: `W/S` throttle, `↑/↓` pitch, `←/→` roll, `A/D` yaw, `Shift` boost, `X`/`Ctrl` airbrake,
`Space`/LMB fire, `Q`/RMB secondary, `1`/`2`/`3` select secondary, `R` reload/active reload, `C` camera, `V` visor, `F` ability, `G` assist mode.
Pitching down and adding throttle now redirects the nose thruster into a dive. The old
`E` probe was removed on 2026-12-06: it had no impact event, HUD feedback or cooldown, so the key
only dropped a bouncing sphere. `H` altitude hold was removed in the same pass.

- **Flight assists** are state on `DronePhysics`, rebuilt with the world, and toggled from
  `useWorld`'s key handler (`e.repeat` is ignored so held keys do not flicker). `autoLevel` defaults
  to true (the original feel: pitch/roll inputs decay back to level on release); `G` switches to
  ACRO, where `currentPitch`/`currentRoll` hold their last value until the opposite input arrives.
  `useFlightLoop` publishes `stabilized` and the HUD's Systems row shows the STAB/ACRO chip.
- **Prop broadphase:** `utils/colliderGrid.js` buckets every world-space collider sphere into the
  XZ cells its footprint overlaps (16 m cells) and is built once per world from
  `physics.setPropColliders`. `DronePhysics`, the chase-camera ray and all four `CombatManager`
  collider loops (bolt sweep, LOS, AI steering, enemy push-out) query it with a reused index array;
  the exact sphere/segment tests are unchanged. It is XZ-only, which is safe because every consumer
  needs a radial 3D hit and that implies overlapping XZ extents. 1,408 jungle colliders build in
  ~0.5 ms and leave ~1.6 candidates per query instead of 1,408.

### 4.2 Camera — `src/hooks/useFlightLoop.js` animate loop

- Chase: offset `(0, 4.5, -9)` yaw-only, second-order spring (`stiffness 60`, `damping 12`).
- FOV: 60 → 92 at `0.6 × speed`, lerped at `3 × delta`.
- Collision: terrain is checked with 10 samples along the look-at → camera ray (clearance 1.5 m,
  minimum distance 2 m, then a hard floor clamp). Props query the collider grid, then each candidate
  sphere is solved analytically; the camera stops at the nearest entry point (0.6 m padding, floor
  0.5 m). A rock directly behind the drone can therefore pull the camera closer than 2 m rather than
  letting it clip through.
- Look-at is intentionally yaw-only (`position + 0.8 Y`). Do not reintroduce full-attitude look-at.
- Bank (2026-12-06): after `lookAt`, the camera rolls up to **4°** with the airframe
  (`physics.rotation.z × 0.16`, clamped, smoothed at 4/s). It changes only the up vector — the
  look-at target and heading stay yaw-only — and FPV has no bank. The cap was chosen so the horizon
  stays readable; human feel was not judged in the headless pass.
- Spectator (Battle Royale, after elimination): `utils/spectatorCamera.js` orbits the watched
  pilot's proxy hull at a 26 m radius and 11 m height, `0.16 rad/s`. The focus is the proxy's render
  position, not the room packet, so the shot moves at render rate instead of stepping at 15 Hz and
  never frames a point the visible hull has not reached. Six sightline samples pull the orbit in to
  6 m when terrain crosses it, then a 2 m floor clamp; the death-speed FOV is dropped back to base so
  a fast death does not leave the spectator stuck at the wide lens.
- Shake: firing adds `0.12` to an energy value, a bolt hit `0.45`, a collision `0.7` (capped at 0.9).
  It decays at `e^(-9δ)` and is applied **after** `lookAt` as a random rotation offset of
  `±0.012 rad × energy` (roll weighted 1.4×). The look-at target is never moved, so this does not
  reintroduce the inverted-feel bug.

### 4.3 Combat & AI — `src/physics/CombatManager.js`

- Player: hull **and** shields from the equipped airframe (Vagrant: 1000 hull / 150 shields);
  20 damage per enemy bolt, collision damage from surface-normal impacts
  > 8 m/s (`round((speed − 8) × 6)`), 3 s respawn at origin. The HUD renders this as a percentage
  of the max (0–100 %).
- Enemies: 4 per wave, 60 HP base scaled by archetype (0.7–1.45×), 20 damage per player bolt,
  6 s respawn. Initial placement and every respawn use a 120–220 m ring around the player at
  `getGroundHeight(x,z) + 15`, biased inward near the arena edge and clamped inside
  `arenaRadius − 40`. The patrol center is the spawn point, so there are no hardcoded arena positions.
- Player bolt speed comes from the equipped airframe (120–230 m/s; the starter Vagrant is 140 and
  the Archon rail 230),
  with cooldown and damage from the same weapon, 2.2 s life; enemy bolt 95 m/s, with
  archetype-specific fire cooldown, burst count and spread. `playerLaserSpeed` is
  `playerWeapon.speed × muzzleVelocityBonus` so the pipper and the bolt agree.
- Magazines: every airframe weapon declares `magSize` and `reloadTime` in `dronesConfig.js`. Firing
  consumes one round; an empty magazine blocks the trigger and starts an automatic reload, and `R`
  starts one manually whenever the magazine is not full. `CombatManager` exposes `ammo`, `magSize`,
  `isReloading` and the 0–1 reload progress; the HUD puts the counter beside the reticle with a
  `RELOADING` bar underneath. Respawning refills the magazine.
- Secondary hardpoints: `SECONDARY_MODES` in `src/game/secondaryWeapons.js` (shared with the
  garage) holds five modes — `MICRO` (3 charges, 1.2 s lock, twin 135 m/s missiles, 36 damage,
  4 m splash), `SWARM` (3 charges, 0.85 s lock, four 22-damage darts), `TORPEDO` (3 charges, 1.4 s
  lock, one 210-damage heavy missile, 6.5 m splash), `EMP` (2 charges, 30 m / 3 s stun) and `FLAK`
  (2 charges, 26 m / 55 damage). Each airframe declares one rack id in `dronesConfig.secondary`;
  useWorld resolves it with `secondaryModesFor()` and passes only that mode to `CombatManager`, so
  `1` selects the frame's rack and unlisted modes are inert. Homing variants carry `kind: 'micro'` and the
  fire path branches on `kind`, not id. `Q`/RMB fires the selected mode and a brief cooldown blocks
  repeat fire. Missiles reuse eight pooled cone meshes (one shared material, built before
  `applyCsmToScene`), `_sweepProjectile`, the smoke/explosion pools and impact decals; EMP and flak
  are direct radial queries, so there is no second collision path or new light. The HUD shows mode,
  charge pips, a `1` key hint for the single-slot rack, the current mode's lock bar and the
  active-reload window. Respawn and `resetForRun` refill every charge; `selectSecondary` clears the
  lock so a short-lock mode cannot inherit a long-lock charge.
- Active reload: pressing `R` inside the 55–72 % reload bar halves the remaining timer and sets
  `muzzleVelocityBonus` to 1.15 for the next magazine. `startReload()` resets the bonus, and both
  the pipper solver and the fired bolt read it.
- Weak points: `_classifyEnemyHit` projects the hit point onto the hostile's local forward/right
  axes. Rear core (`< −1 m`) deals 2.5× and spawns a secondary explosion, front optics (`> +1 m`)
  deals 1.15× and disables lead for 8 s, lateral rotor (`|side| > 1.15 m`) deals 1.1× and degrades
  agility for 8 s; everything else is hull. Bosses are hull-only.
- Aiming: acquisition is a **24°** cone and **115 m**, but the target is **sticky**. Once locked, a
  hostile is retained through a wider **36°** cone and up to **135 m**, and is only dropped when
  line of sight has been broken for more than **0.6 s** (checked at 10 Hz). This prevents the
  reticle from flipping between clustered hostiles while a closer one drifts into the cone.
  `getLeadSolution` solves the quadratic intercept with the current gun speed (including the active
  reload bonus) against the target's
  velocity, which is an **EMA** of frame displacement (`α ≈ 0.15` at 60 fps, framerate-corrected)
  rather than a raw single-frame delta; it also subtracts the bolt's 30 % player-velocity carry.
  `locked` is true only when the resulting lead point is inside **6°**, and only then does
  `firePlayerLaser` bend the bolt toward it. Outside 6° the shot is nose-fixed — there is no body
  snap or 24° auto-aim.
- Engagement: hostility is an explicit state machine in `_updateEnemyAI` —
  `PATROL → SEARCH → CHASE → ATTACK → EVADE`. Four archetypes populate it: slow armoured
  `gunship`, fast `interceptor`, long-range `sniper` and close `brawler`; waves alternate
  `anvil` (front) and `hammer` (rear flank) roles. `PATROL` orbits the spawn point at
  `getHeightAt + 15` (10 m/s). A sight test at ~5.5 Hz (≤64 terrain samples plus collider-sphere
  segment tests, capped at 200 m) promotes it to `CHASE`, which closes at 11 m/s (13 m/s above
  28 m) and holds the player's altitude band; hammers swing toward the player's six and
  interceptors climb high before diving in. At its archetype fire range it enters `ATTACK`,
  holding the role band, sliding sideways and firing a lead-solved burst once the nose is within
  `0.93` of the intercept point; a damaged optic aims at the current position instead. It falls
  back to `CHASE` past 1.25× fire range (hysteresis, so an orbit cannot flip states every frame).
  The `ATTACK` strafe reverses every 2.2–4.2 s, its altitude bobs, and an interceptor's
  boom-and-zoom oscillation swings it roughly 40 m through the fight. Reloading, an empty gun or a
  player hull under 25 % tightens cooldowns and spread. Losing sight sends it to `SEARCH`: fly to
  the last seen point, sweep the nose for 6 s, then `PATROL` from there. At ≤ 35 % health, once
  every 7 s, it breaks into `EVADE` for 2.2 s; under 25 % it runs to a real cover point at ground
  height +6 for 4 s, hugging the deck to break the player's lock. Reactive evasion also fires when
  the player is locked and pulls the trigger: the target jinks for 1.2 s if its 7 s evade cooldown
  is ready. Every state moves through `_moveEnemy`, which steers away from colliders ahead, adds
  22 m flocking separation from every other live hostile (hard push apart under 7 m), pushes the
  hull out of any penetrated sphere, clamps to `arenaRadius − 20` and never lets it drop below
  `getHeightAt + 5`; climb is rate-limited to 8 m/s and the airframe pitches/banks with the
  manoeuvre (pitch ± 0.35 rad, roll ± 0.5). The Dreadnought keeps its own `_updateBoss`
  orbit/strafe/volley routine and is not on this FSM.
- No pre-fire telegraph: hostiles fire their lead-solved burst without a nose charge, connector
  beam, tracer or HUD chevron. `getIncomingWarning` and the red pulse were removed 2026-12-06;
  do not add a warning cue back.
- Bolts are one mesh and one `ShaderMaterial` each (two materials total, one per team). The
  geometry merges three stages tagged by `aStage`: a thin white-hot core cylinder (radius 0.045
  player / 0.05 enemy, `mix(colour, white, 0.3) × uIntensity`), a wider open plasma shell at 4×
  that radius (`alpha = (0.35 + rim × 0.5) × tip taper` on a fresnel term) and 18 spark ribbons
  that are billboarded in the vertex shader — a baked quad turns edge-on from the chase camera —
  and peel backwards on `fract(uTime × 1.4 + seed)`, fading with their own phase. Blending is premultiplied
  (`One / OneMinusSrcAlpha`) so the core stays solid against the bright golden-hour sky — additive
  blending washed every bolt to white there — while the shell and sparks stay translucent. `uTime`
  advances once per `update` and is shared by both materials; geometry and materials are shared by
  every projectile and disposed with the manager.
- Bolt lighting is a fixed pool of three `PointLight`s built with the manager and left in the scene
  at intensity 0: a light added after the first frame recompiles every lit material, so the pool
  never grows or empties. Each frame the muzzle flash (while its 60 ms runs) takes slot 0, then the
  nearest bolts within 70 m fill the rest, nearest-first without sorting or allocating. Intensity
  fades over a bolt's last 0.25 s so a despawn does not pop. Bolt lights reach 18 m, the muzzle
  light only 10 m (it should light the drone, not the sand), both with decay 2.
- The muzzle flash is one pooled `IcosahedronGeometry` ball (0.14 m radius, cool white above 1.0
  linear) scaled 0.7 → 1.7 and faded across the 60 ms; it is spawned only when `firePlayerLaser`
  passes its cooldown check. `muzzleGlow` (1 → 0 over the flash) also drives one shared additive
  material on two discs on the front nacelles in `useWorld.js`, so the front arms flash without a second
  flash mesh or a per-arm material.
- Projectiles sweep the segment travelled each frame: terrain is sampled every 0.8 m and the first
  crossing bisected, prop colliders are sphere tests, enemies use a 4.5 m sphere and the player
  2.0 m. The earliest contact wins, so a ridge or a rock now blocks a bolt that an endpoint test
  would have stepped over at 165 m/s. Bolt meshes are pooled per team on top of the shared geometry
  and material; a hit only hides the mesh. Terrain hits drop a pooled scorch — a 3×3 world-space
  patch 1.5–2.6 m across, lifted as a whole above the highest ground under it (snapping each vertex
  folded the patch into hard black bars), aged in the shader from a spawn timestamp over 3 s and
  alpha-blended from hot orange to near-black. All 24 slots are one draw call and the buffers upload
  only on a hit, never per frame.   Prop, enemy and player hits get a 0.22 s flare from the same pool
  instead, since a scorch on an invisible collision sphere would float.
- Target hits spawn a pooled hex shield flash: eight billboarded quads in one batched mesh, additive,
  a hex cell grid plus an expanding ring, 0.35 s. Player-hull hits are cyan and enemy hits red. The
  player's damage event now carries optional `point`/`normal` alongside `{ kind, amount, angle }`, so
  VFX can anchor to the real surface without changing the HUD contract or its timings.
- Enemy deaths are a **spiral, not a pop**: the AI/stabiliser is killed, the hull stays visible and
  inherits 45 % of its velocity plus a downward shove, then tumbles at 4.5–11 rad/s with a
  flickering orange sprite and 10 Hz smoke trail. The wreck is excluded from targeting, radar and
  lead solutions, cannot block bolts, and detonates on terrain/prop contact or after **6 s** (bosses
  double the burst). The impact reuses the six pooled shards (18 meshes sharing one
  geometry/material, spin/gravity/terrain stop/shrink after 4 s) and soft smoke puffs, then a
  a hostile respawns **6 s after detonation** when auto-respawn is enabled. A boss wreck never respawns.
- Hazards: `{x,z,radius}` zones damage 10 HP per 0.5 s within 6 m of the local terrain height.
  Volcanic registers 49 zones along its lava channel; every other module returns `[]`.
- Collision damage is applied from the peak surface-normal impact speed per frame; the post-hit
  HUD flash includes collision damage as well as bolts and hazards.
- Every damage source records a HUD event `{ kind, amount, angle }`. `angle` is the hit direction
  relative to the drone's heading: 0° front, +90° right, ±180° rear, negative to the left. It is
  `null` when the hit has no horizontal side (floor slam or hazard underfoot). Collisions derive it
  from the negated impact normal, bolts from the shooter's position, hazards pass `null`. `update`
  drains all hits for the frame and returns only the largest, so a ram is not masked by a
  simultaneous bolt tick.

### 4.4 Maps — `src/config/mapsConfig.js` + `src/maps/`

10 maps are listed in the HUD. All ten are migrated:

| Map | Terrain | Props | Colliders | Material |
|---|---|---|---|---|
| verdant | 800², 200 seg, amplitude 8, carved river | 480 instanced trees + river + henge (7 stones) + obelisk + great oak | 970 | procedural `grass` PBR + slope colors; water ribbon |
| canyon | 800², 240 seg, carved chasm (−75 m, centerline x≈180) | 650 scattered rocks + 320 rim rocks + 4 buttes (16-sphere column colliders) | 1,034 | procedural `rock` PBR + slope/depth vertex colors |
| arctic | 800², 180 seg, amplitude 9 | 260 spires + 180 boulders + 3-dome research station + 30 m relay mast | 451 | flat `#e8f4fb`, roughness 0.55 |
| dust | 800², 180 seg, amplitude 14 | 240 dune rocks + 6 buried ruins + 27 m broken arch | 272 | flat `#c9a06a`, roughness 1.0 |
| volcanic | 800², 220 seg, amplitude 14, carved lava channel (−6 m, centerline x≈−165) | ~220 instanced obsidian crags + textured lava ribbon | ~220 | procedural `obsidian` PBR + slope/depth colors; lava crust/heat texture |
| jungle | 800², 200 seg, amplitude 11 | 700 instanced glow trees (teal + violet) + elder tree + 6-shard crystal spire | 1408 | procedural `grass` PBR + slope colors; emissive canopies; module fireflies |
| cyber | 800², 160 seg, amplitude 3.5 | ~160 instanced blocks + roof caps/neon rims + ~25 rooftop pads + 170 m mega-tower | ~440 | procedural `rock` PBR + slope colors; procedural neon facade atlas (albedo + emissive) |
| storm | 800², 220 seg, raised ridge +43 m over a SW basin, **no carved gorge** | 3 harvester masts + 6 turbines + radar dish + 5 bunkers + 190 crags + 85 slabs | 392 | procedural `rock` PBR + slope colors; module rain/clouds/lightning |
| flooded | 800², 180 seg, drowned basin with five raised islands | ~110 instanced city blocks + antennas/warning lights + twin-tower bridge | ~372–382 | procedural wet rock + slope/depth colors; facade atlas; module water/rain/mist |
| orbital | 390 m octagonal deck (360 m arena), height 0 | 20 truss towers + 6 solar arrays + 8 habitat modules + 92 m control tower + 30 crates | ~180 | generated deck atlas; module stars/planet |

`MAPS[0]` is Verdant Park and it is also the default (`DEFAULT_ARENA_ID = 'verdant'`), so the
first load is a real heightfield with trees. Orbit's `gravityScale` is `0.35` (documented
low-gravity, not true zero-G).

Map module contract (`src/maps/types.js`): `generateTerrain` → `{mesh, getHeightAt, noise2D}`,
`generateProps` → `{entries, colliders}`, `generateAtmosphere` → `{update(delta, elapsed, playerPos), dispose}`,
`generateHazards` → `[{x,z,radius}]`, `dispose(scene, built)`, optional `arenaRadius` (default 390).
The contract comment matches the code and documents the optional third `getHeightAt` argument to
`generateAtmosphere`.

### 4.5 Terrain toolkit — `src/utils/`

`buildTerrain` builds a single indexed heightfield grid from seeded fbm, applies an optional `carve`
callback, computes normals, then optional per-vertex slope/depth colors. The dense play square
(±400 m) is surrounded by 36 finer ground rows per side (`outerExtent = 950`, quadratic spacing
10–35 m near the play edge and 45–55 m at the far hills) that carry the same noise/carve heights,
so there is no visible seam at the old 800 m edge. Outside `rimStart` (radius edge + 24 m) a
ridged-noise mountain rim (`rimWidth = 360`, `rimHeight = 200`, growing 40 % further out) rises
above the play radius, so the arena reads as a valley ringed by peaks and the straight cut of the
square never sits on the horizon. The rim starts on a circle (constant distance from the wall in
every direction) so turning never swings into a corner gap where fog would swallow the peaks; a
square-edge fade was tried and removed for that reason. The lift covers the far square corners
outside the circular wall, so `scatterOnTerrain` keeps props inside `maxRadius` (default half the
scatter square minus 10 m, 390 m for the 800 m arena) and the cyber and flooded city grids skip
towers past 395 m from the origin; nothing is planted under the rim. Only the mesh is raised:
`getHeightAt` stays the gameplay ground inside the invisible wall, so collisions, spawns and
camera feel are unchanged.
`getHeightAt` re-samples the same noise analytically (so it matches far better than raycasting the
mesh).
`scatterOnTerrain` does rejection sampling with exclusion zones, optional density noise, and height
limits. Available surface ramps: rock, sand, snow, ice, dirt, grass, obsidian.
`createTerrainMaterial` generates 512² canvas albedo/normal/roughness for the detail surface, an
optional second set for the splat surface, and enables `vertexColors`. It patches the standard
fragment shader (`onBeforeCompile`) with four layers, all driven by world position:

- **Slope splatting:** world normal Y blends the detail set (used on cliff faces) into the splat set
  (used on flats) for albedo, roughness and the tangent-space normal map. Which set is "detail" vs
  "splat" is per map: canyon/dust/storm/flooded use `rock` detail + `sand`/`dirt` splat, verdant and
  jungle use `dirt` detail + `grass` splat, arctic uses `ice` + `snow`, volcanic uses `obsidian` +
  `dirt`.
- **Macro noise:** one low-frequency value-noise blotch (`uMacroScale` 0.007) multiplies the albedo
  toward `macroTint`, breaking the 20–30× texture tiling across the 800 m arena.
- **Strata:** `sin(worldY × uStrataFrequency + noise)` multiplies toward `strata.tint`, strongest on
  walls and softened on flats. Enabled for canyon (0.5), dust (0.32), arctic (0.6) and storm (0.45).
- **Cloud shadows:** a scrolling value-noise field (`uCloudScale` 0.0045, drift ~7 m/s) darkens the
  albedo up to `cloudShadow` (0 for cyber/orbital and props that reuse the material at small scales).
- **Triplanar detail projection:** the nine heightfields pass `triplanar: true`, and the detail set is
  sampled on all three world planes with `pow(|n|, 4)` weights so vertical cliff faces show rock
  grain instead of the planar XZ map stretched down the wall. Albedo, roughness and the normal map are
  all projected (the normal uses a whiteout blend, then fades back to the planar tangent-space normal
  by `1 - smoothstep(0.55, 0.85, n.y)`). Flat ground resolves to the Y plane, which is the same
  lookup as before: `uTriScale = repeat / triplanarSpan (800)` reproduces the planar tile size. The
  splat set stays planar because it only ever shows on flats, and props (buttes, boulders, the
  monolith) leave the option off so they keep their UV mapping.

The shader's clock is a module-level uniform registry: `updateTerrainShaders(elapsed)` in the flight
loop advances every live material, and each material removes itself and disposes both texture sets
on `dispose`. Instanced materials get the instance matrix folded into the world position.

`water.js` builds the canyon river: a ribbon that samples `getCenterlineX`/`getHalfWidth` from the
canyon carver and `getHeightAt` for its surface, so it drops and bends with the floor. Nine columns
across give a vertex-colour depth tint (dark teal centre → lighter banks), two tileable ripple normal
maps are generated from summed integer-frequency sine waves and blended in the shader at different
scales/scrolling speeds, and a pair of foam strips with a procedurally drawn, edge-faded white texture
marks the shorelines. Water and foam are transparent, write no depth, and render at order 2/3.

`instancedProps` computes an InstancedMesh's world bounds from local geometry + instance matrices
(the geometry sphere must stay local), supports variant round-robin, and exposes an unused
`updateInstancedCulling`.

### 4.6 Audio — procedural Web Audio — `src/audio/`

The mission graph is built by `useWorld` with the world and owned by the live `GameSession`.
`EngineSound` creates one `AudioContext`, a master gain and four buses (engine, weapons, atmosphere,
avionics); the settings mixer drives all five levels live. The menu has its own, much smaller graph
(see **Menu score** below); nothing else is constructed outside a session. On world teardown
`audio.dispose()` stops the oscillators and ambience timer and closes the context, and
`disposeRadioAudio()` closes the comms context, so leaving a mission leaves only the parked,
suspended menu context.

- **Rotor/wind (reworked 2026-12-07, second pass):** the blade tone is a sine pair detuned by a few
  cents (70→230 Hz) over a sine body octave and a quiet triangle second harmonic, through a
  throttle-driven lowpass (420→1.9 kHz) and a sub-2 Hz tremolo that lets the two rotors beat. A faint
  high-passed sine adds motor whine, and two low-passed noise layers add air wash (throttle/airspeed)
  and wind (airspeed). Two more fixes target the "one static tone" feel: two incommensurate LFOs
  (0.11 Hz / 0.23 Hz, 5–14 cents) drift blade pitch so a held throttle still breathes, and a 4.6–9 Hz
  flutter (4–12 % depth) replaces lift with motion. A half-rate band-limited saw growl opens above
  32 % throttle, and the rotor drifts slowly across the stereo field. A second, slower gust LFO
  (0.043 Hz) keeps the wind from pulsing on one period, and airspeed now adds blade pitch as well as
  volume. The old saw pair plus 16–56 Hz gain chop swung the level negative at idle and was the
  constant buzz; a −5 dB high shelf at 2.6 kHz warms the engine bus. `useFlightLoop` passes throttle,
  airspeed and a smoothed acceleration load, so the note rises under acceleration and settles when
  the airframe unloads.
- **Menu score:** `src/audio/MenuMusic.js` is a singleton loop mounted by `useMenuMusic` while
  `App` is on MENU/HANGAR. It plays Am9–Fmaj7–Cmaj7–G6 (two bars each at 82 BPM) with a sine/triangle
  pad, sub bass, an eighth-note pluck arpeggio through a dotted echo, a soft pulse and an occasional
  shaker, all through a generated convolution reverb and limiter. No samples. It obeys
  `audioMaster × audioMusic`, mutes on blur with the rest of the game, fades out on deploy and
  suspends its context after the tail; the engine graph remains the only mission audio.
- **Weapons:** player and enemy laser chirps, a hull-hit tone (45 ms retrigger guard), explosion
  noise + sub-bass, and a surface-impact thump. `CombatManager` receives an optional `audio` sink and
  still runs headlessly without one.
- **Ambience:** `playAmbience(activeMapModule.ambienceTrackId)` implements all ten beds as filtered
  looping noise with a gust LFO plus optional drones/accents; every arena's track id is consumed.
- **Atmosphere/avionics:** a rising storm-lightning `flash` edge plays thunder (1.2 s cooldown), and
  the proximity chevrons trigger a warning chirp on the avionics bus (450 ms). The radio squelch in
  `RadioAudio.js` follows master × avionics via `setRadioLevel` and is disposed with the session.
- **Lifecycle/autoplay:** the context is created only after a deploy, all cues early-return before
  `init()`, and `resume()` plus one-shot pointer/key unlock listeners cover autoplay suspension.
  `muteOnBlur` mutes both the engine and radio on window blur and restores them on focus.

Verified 2026-12-07 with audio muted: a browser-side analyser rendered the new rotor at idle /
cruise / full (RMS ≈ 0.013 / 0.12 / 0.21, peak 0.44, no clipping), measured the blade layer at a
296 Hz centroid with 0.4 % of its energy above 2.5 kHz, and the live mission ran with zero console
errors. In the second pass the same harness held throttle at 0.7 / 24 m/s and measured 26 % RMS
variation at the rotor tone with growl at 0.028, flutter at 0.072 and 9.5 cents of drift; the menu
loop ran with 5 onsets over 6 s, RMS 0.022 mean (std 0.012), peak 0.11 on a 0.28 bus, and deploying
suspended it. Not judged by ear; the timbre still needs a human listen.

Verified 2026-12-06 with test audio muted: a stub-context Node harness covered the five bus levels,
rotor/acceleration pitch, every one-shot and all ten ambience tracks. In headless Chrome, the menu
had zero contexts/canvases; seeding master/engine/weapons/atmosphere/avionics at
0.5/0.4/0.3/0.2/0.1 produced exactly those live bus gains (radio master 0.008 = 0.5 × 0.1 × 0.16);
holding `W` raised the rotor from ~70 Hz to ~232 Hz; firing added a weapon oscillator; Abandon
closed all three contexts (including the dev-StrictMode throwaway) and removed the canvas. No console
errors. Audio was browser-muted for the test, so loudness/mix balance has not been judged by ear.

### 4.7 HUD — `src/components/HUD.jsx`

A single tactical console, styled by the shared `.hud-panel` / `.hud-cut` / `.hud-label` / `.hud-num`
classes in `src/index.css`. The 2026-12-06 visor pass adds 14 px angular cuts on the main panels,
gold `// COMMAND` / `// FLIGHT SYSTEMS` headers against cyan data, a faint scanline/edge wash, fixed
cockpit corner brackets, and a segmented reticle with a slow outer ring and an `FCS` label. The
death and tactical-map cards use the same clipped frame. Layout at 1440×900: a centred heading tape, a 300 px command/loadout panel top
left, a 268 px flight-systems panel top right, a 160 px radar bottom right and a keybind strip bottom
centre (keybinds appear at `xl` and above; below that the flight HUD is intentionally the only
chrome). The centred crosshair, 220 px damage arc and full-screen overlays are viewport-fixed.

- **Compass tape:** ticks every 15°, cardinal labels every 45°, recentred on the live heading at
  `2.2 px/deg`. N is amber and the centre caret is fixed. This replaced a static eight-label strip
  whose hardcoded 320 px translate did not correspond to the rendered tick spacing.
- **Radio comms:** `RadioCommsBox` sits 540 px wide at top 92 px, just under the 340 px compass
  panel (which ends at ~84 px), with pointer events off and no reticle overlap. It renders the
  speaker's procedural emblem and palette, an 8-bar CSS oscilloscope, a scanline sweep and a
  remaining-time bar, and writes the 28 ms/char typewriter straight to the DOM from its own rAF.
  The `TransmissionQueue` is created per `GameSession` and advanced by `useFlightLoop` (`delta`,
  paused with the simulation). A `NarrativeDirector` per campaign mission maps `MISSION_START`,
  wave clears, boss spawn/enrage/defeat and extraction to the scripts, and throttles the reactive
  hull-low (18 s), collision (5 s), ability and hull-lost barks. The level-5 plate reads the arena's
  named Dreadnought from `campaignChapters.js`.
- **Pre-mission dossier & INTEL (2026-12-06):** campaign launches (a level tile or the primary
  `LAUNCH`) open `MissionBriefing` instead of deploying immediately. It is portaled to
  `document.body` so the home screen's scroll/blur container cannot clip it, renders the chapter's
  operation, threat, objective, hazards, handler transcript and level-5 Dreadnought, and exposes
  explicit `DEPLOY` / `ABORT` (Escape or a backdrop click also aborts). It does not own a
  run: Deploy calls the existing `handleDeploy`, so the world is still built by `GameSession` only.
  The INTEL tab (`IntelDossierTab`) lists all ten operations with cleared/boss-down state, the five
  personnel dossiers, and ten intercepts. There is no second save: `lore.js` derives unlocks from
  `profile.campaign` (any clear opens the op debrief and intercept; 5/5 marks the Dreadnought down;
  ECHO-9/Kestrel/Halcyon unlock at Dust/Canyon/Jungle respectively).
- **Command panel:** kills/score/live-hostile count plus campaign/wave quota, objectives and a
  level-5 boss bar labelled with the arena's Dreadnought callsign. It is
  tactical-only in flight; Drones/Arenas selection lives on `HomeScreen`. The header chip shows the
  selected arena's real name, and tactical map / cinematic-camera buttons sit at the bottom. The
  reticle carries the magazine + active-reload bar, the selected secondary's charge pips and its
  1.2 s lock bar.
- **Flight systems:** hull percentage plus raw points (`1000 / 1000`), a 10-segment bar that shifts
  cyan → amber → red at 55 %/25 %, and NOMINAL/DAMAGED/CRITICAL status. Altitude, speed and throttle
  are three compact cells with 150 m / 45 m/s / 100 % reference bars, and the camera chip shows the
  live `CHASE`/`FPV` mode instead of a static `[C] FPV`.
- **Radar:** heading-up, `70 px` radius, `0.55 px/m` → **127 m** range; forward is screen-up and the
  pilot's right (`-X` local) is screen-right. The container is now exactly 140 px, so the 70 px
  centre matches the player icon (the old 144 px box put the pips 2 px off-centre). Pips are clipped
  6 px inside the rim. Contacts beyond the disc keep their true bearing as a red triangle pinned to
  the rim (amber and larger for the Dreadnought), and the footer splits `N contacts +M far`; without
  that, hostiles spawning 120–220 m out were invisible until they crossed 127 m. The panel adds a
  rotating sweep, range rings and the pad pip.
- **Proximity chevrons (2026-12-06):** when the current velocity path hits terrain or a prop
  within 2.4 s, the centre warning shows chevrons (the side away from the threat dimmed), a
  `TERRAIN`/`OBSTACLE` label and the contact distance. Terrain is a march of the 3D path against
  `getGroundHeight`; props use the collider grid plus an exact segment/sphere test. The beep waits
  for audio; the visual is independent of it.
- **Low-hull warning:** a pulsing red edge vignette below 25 % hull, `prefers-reduced-motion` aware.
- **Damage feedback:** 200 ms edge-vignette flash instead of a full red wash; the directional arc
  still lingers 900 ms with a `RIGHT −9` label, and non-directional hits show a pulsing ring
  labelled `IMPACT`.
- **Overlays:** cinematic photo mode hides the HUD and keeps only an exit pill and a mode badge;
  the death screen is a centred card with respawn countdown and the run's kills/score.

The tactical map plots world X/Z onto a square using the active map's `arenaRadius` (390 m default,
360 m orbital), +Z up/north and −X east/right (the same compass the heading readout uses), with the
player's heading arrow, every hostile's real position and the pad at the origin. It is responsive
(`min(680px, 94vw)` card, 460 px square plot) and rendered through a portal to `document.body`: the
left panel's `backdrop-filter` creates a containing block that breaks `position: fixed` for nested
children.

### 4.8 Lighting & atmosphere

Lighting is configured per map in `mapsConfig.js` and applied in one place in `useWorld.js`:

- `sunIntensity`, `sunPosition`, `dirLightColor` — directional sun. `sunPosition` is only a
  direction; `CSM.lightDirection` is its negation, because the addon expects the light's travel
  direction. Canyon Desert is the golden-hour preset: `sunPosition` at ≈11° elevation, sun 2.4 in a
  redder `#ffa96b`, `ambientLight 0.5`, `environmentIntensity 0.35`, `exposure 1.12` and
  `sunSize 1.9`. The low sun plus CSM is what produces the long rock shadows; do not raise the
  ambient fill back to 0.75 without re-checking them, it washes the shadows out.
- **Cascaded shadow maps** (`three/addons/csm/CSM.js`) replace the single ±110 m frustum: three
  `practical` cascades out to `maxFar 500 m`, 2048² each, near 1 / far 700, `shadowBias -0.0002`,
  `normalBias 0.8`. Breaks land at ≈84 m / 181 m / 500 m, so the ortho boxes are ≈±92 m, ±198 m and
  ±545 m. CSM owns three directional lights (one per cascade) and moves their shadow frusta with the
  camera every frame, so the sun is no longer dragged along with the drone and low sun angles cast
  long shadows instead of being clipped at the edge of a box. The addon builds white lights, so
  `dirLightColor` is applied to each cascade light after construction.
- CSM needs an explicit opt-in per material: `csm.setupMaterial` adds `USE_CSM`/`CSM_CASCADES`
  defines and takes over `onBeforeCompile`. `applyCsmToScene` walks the finished scene once (after
  the map, props, enemies and player drone exist) and composes CSM's hook with a material's
  own hook, which is what lets the terrain keep its splat/triplanar patch. **Any lit material created
  after that pass lights three times over** because it sees all three cascade lights and never the
  `USE_CSM` branch; new systems must be added before the pass or registered with it.
- Per frame: `csm.update()` after the camera settles, and `csm.updateFrustums()` when FOV-on-speed
  moves the projection by more than 1.5°, since the cascade slices come from the projection matrix.
  Teardown calls `csm.remove()` and `csm.dispose()` before the scene sweep.
- Prop rocks pass `vertexColors: false`: their icosahedron geometry has no colour attribute, and
  `createTerrainMaterial` defaulting to `vertexColors: true` multiplied their albedo by a default
  black attribute. Heightfields keep the default because `buildTerrain` writes `slopeColors`.
- Cascade texels are ≈9 cm / 19 cm / 53 cm (box width ÷ 2048), against ≈11 cm for the old single
  ±110 m map: near-field shadows are crisper, mid-distance ones are slightly softer, and the far
  cascade is coarse by design.
- **Shadow QA (2026-12-02, 10 arenas, pinned drone, full composer chain, DPR 1):** 1440×900 frame
  cost 7.4–10.6 ms (mean ≈8.9); 3840×2160 frame cost 47.1–56.2 ms. No acne on verdant grass,
  jungle moss or arctic snow, and no visible cascade seams. On/off shadow deltas could not be
  measured reliably on this machine: freezing shadow-map updates (same shaders, same lighting) and
  disabling `castShadow` both measured *slower* than shadow rendering, in alternating warm runs and
  at both resolutions, which is GPU-clock scaling rather than a real cost inversion — so no shadow
  delta is claimed. The shadow workload itself is 3 × 2048² depth maps rebuilt per frame.
- `hemiSkyColor` / `hemiGroundColor` / `ambientLight` — hemisphere bounce, replacing a hardcoded
  white-over-grey on every map.
- `exposure` — ACES tone-mapping exposure per biome (arctic 0.95 … cyber/orbital 1.3).
- `environmentIntensity` — image-based lighting from a procedural sky gradient. `createEnvironment`
  builds a 128×64 equirect canvas (zenith → horizon → ground), runs it through `PMREMGenerator` and
  assigns `scene.environment`; this is what stops metal drones/buildings rendering as black
  silhouettes. PMREM targets are disposed on map teardown.

The sky dome (radius 600, `fog:false`, `depthWrite:false`, render order −1000) is a `ShaderMaterial`
rendered first and recentred on the full camera position each frame, so terrain and props occlude it
normally. Its fragment shader draws the horizon→zenith gradient, a warm horizon band that brightens
in the sun's azimuth, a wide halo plus tight glow, and a sun disc at `sunPosition` (`0.55°` angular
radius × `sunSize`, `5×` brightness). `sunVisibility` scales the whole sun (cyan city 0.18, storm
0.12, volcanic 0.35, arctic 0.7, flooded 0.55, dust 0.85, jungle 0.55, others 1). Because the chase
camera always looks ~22° down, the disc itself is mostly seen in FPV or when looking up; what players
see in normal flight is the horizon glow and halo.

`cloudCover` (default 0) draws a pre-storm overcast ceiling in the dome: the view ray is projected
onto a plane overhead (`dir.xz / (dir.y * 0.9 + 0.28)`) and four octaves of value noise are
thresholded, so `cloudCover` reads as the fraction of sky buried and the masses stretch toward the
horizon instead of sliding like a sphere-mapped texture. The deck is blended over the gradient
*before* the stars, so it hides both the sun disc and the star field for free; a weak sun-facing term
adds a silver lining. `uTime` drifts the deck (`skyDome.update(elapsed)` in the frame loop) — the
only per-frame uniform the dome takes. Storm Front runs `cloudCover 0.92`, `overcastColor '#6b727e'`,
`sunVisibility 0.04` and a lightened scud layer under it (560 sprites at `#8a93a3`); the old
near-black sprites read as holes punched through the ceiling.

`starStrength` (default 0) adds a procedural star field to the same shader: the ray direction is
quantised into a 260-unit jittered cell grid and a hash gates ~0.18 % of cells, so the field is
stable as the camera turns, needs no texture and uploads no per-frame uniform. Density and brightness
are tuned to ~1,000 stars with a slight blue-white colour variation and a fade toward the horizon
haze. Only the night map (jungle) sets it, alongside `searchlights: true`.

Fog density is scaled every frame by the drone's altitude: full strength below `FOG_HEIGHT_BASE`
(6 m), then `exp(-0.02 × (y − 6))`, floored at `FOG_MIN_SCALE` (0.08, reached around 150 m), and
multiplied by the dust storm's pulse where `fogPulse` is set. Climbing therefore clears the air while
diving into a canyon floor thickens it. This scales three's existing `FogExp2.density` instead of
patching `ShaderChunk.fog_*`: the sprite vertex shader has no `position` attribute from which to
write a world-Y varying, so a global chunk patch would break sprite materials. Per-map `fogColor`
and `fogDensity` remain the grounded values.

`createValleyMist` (in `atmosphere.js`) stacks 2–3 soft, tiling, drifting sheets at a fixed altitude
and follows the player on X/Z. The sheets only appear where terrain drops below them, so canyon's
chasm fills with haze at `mist.level: -58` while the mesa stays clear; verdant's river gets two thin
sheets at `-1.8`. Sheets are `FrontSide`, `depthWrite:false`, render order 3, and dispose with the
map.

Weather VFX helpers live in `utils/atmosphere.js`. `useWorld` uses them for maps that do not own
their weather; jungle, storm, flooded and orbital build their own atmosphere:

- **Particles** (`pollen`, `snow`, `rain`, `embers`, `dust`, `motes`, `fireflies`): canvas sprite
  textures, `sizeAttenuation:false` (screen-space pixel sizes, so a flake passing near the camera
  cannot balloon to a full-screen blob), per-vertex tint/pulse, and a local box that recentres on the
  player each frame and wraps at its edges. Per-map colour/count/size overrides live in
  `mapsConfig.js`. Jungle does not use the global fireflies: its module owns two tinted firefly
  fields, updated with the `playerPos` argument now passed to `generateAtmosphere.update`.
- **Clouds**: soft puffs in a world-height band (default 82–134 m, module-overridable) that follow
  the player on X/Z; `cloudCount: 0` disables the global layer (volcanic, orbital, jungle, storm,
  flooded).
- **Stars**: additive point shell that follows the camera; created by the orbital module.
- **Lightning**: `createLightningFlash` is a `PointLight` in physical candela (~30 000 at flash
  peak) with a double-pulse decay. It is owned by the storm module, not the world builder. The module exposes an
  optional numeric `flash` (0–1) on its atmosphere; `useFlightLoop` turns that into a tone-mapping exposure kick
  of up to 0.65 and otherwise leaves exposure at the map's base value.
- Canyon owns its river (`utils/water.js`) in the module atmosphere: it is built from the same carve
  as the terrain and updated with `delta`, so it is not placed as a static prop.
- Volcanic owns its lava bounce: four flickering orange `PointLight`s along the channel, created in
  that module's `generateAtmosphere` (which receives `getHeightAt` as a third argument). Jungle owns
  its teal/violet firefly fields in the same module atmosphere. Storm owns 2,200 rain sprites, a low
  560-puff cloud deck and the lightning light. Flooded owns a 920 m water plane at y=2.2 (animated
  normal map), 900 rain sprites and a mist deck. Orbital owns its star shell and a procedural planet
  backdrop.

### 4.9 Frame order — `src/hooks/useFlightLoop.js`

`physics.update` (skipped while dead) → `combatManager.update` → sync drone
mesh + rotor spin → map atmosphere (weather, water, stars, lightning `flash` → exposure) → global
clouds → particles → valley mist → ground clutter → downwash/boost trail → `updateTerrainShaders` →
altitude/pulse fog →
camera → CSM cascade update → sky-dome follow → camera shake decay/offset → boost grade uniforms →
telemetry/combat `setState` at 60 Hz → `composer.render(delta)` (RenderPass → GTAO → motion smear →
bloom → OutputPass → final grade).

React state is pushed every frame (two `setState` calls), which forces a HUD re-render at frame
rate. Fine today; watch it when adding HUD complexity.

### 4.10 Ground clutter — `src/utils/clutter.js`

A single `InstancedMesh` pool that makes the ground read as packed detail when landing or skimming,
without scattering anything across the 800 m arena:

- **Kinds:** `tuft` (conifer-ish spike, verdant/jungle), `pebble` (icosahedron shard,
  canyon/dust/storm/flooded), `drift` (squashed sphere, arctic) and `shard` (tetrahedron, volcanic).
  A map opts in with one string, `clutter: 'pebble'`, in `mapsConfig.js`; palettes and geometry live
  in `clutter.js`. Cyber and orbital have no clutter.
- **Wrapping:** 2 400 instances in a 72 m square around the drone. Each instance's base offset is
  wrapped into that square with modulo maths, so the pool follows the player forever without drifting
  or duplicating. Instances are clumped five-at-a-time around shared centres, because evenly spaced
  dots read as noise rather than ground cover.
- **Snapping:** positions are sampled with the map's analytic `getHeightAt` (never `y = 0`) and sunk
  5 cm. Re-snapping only happens once the drone has moved 3 m, because a full pass costs ~0.5 ms for
  1 400 instances (2 400 measured at ~0.8 ms); a per-frame pass would waste that for no visual gain.
- **Edge fade:** instances shrink toward the pool boundary (`smoothstep` from 78 % to 100 % of the
  half-size), so the detail fades out instead of ending in a visible square.
- **Cost:** one draw call, no shadows cast, `frustumCulled: false` because it tracks the camera.
  Purely decorative — **no colliders and no gameplay effect** — and disposed with the scene.

### 4.11 Post-processing — `src/hooks/useWorld.js`

`renderer.render` is replaced by `composer.render(delta)`. The chain is
`RenderPass → GTAOPass → ShaderPass(MotionBlurShader) → UnrealBloomPass → OutputPass →
ShaderPass(FinalGradeShader)`, all from `three/addons/postprocessing/` (no new dependency).

- **Target:** the composer is constructed with an explicit `WebGLRenderTarget` at
  `HalfFloatType` with `samples: 4`. Half float lets bloom threshold on linear values above 1.0;
  the samples keep MSAA, which the `antialias: true` canvas flag cannot provide once the scene
  renders into a render target.
- **Motion smear:** `MotionBlurShader` runs on the HDR image before bloom. It is a camera smear,
  not a velocity-buffer blur: the view centre's position under the previous frame's
  view-projection gives a screen-space pan vector (large in hard yaw/pitch), and airspeed adds a
  small outward radial term, both clamped to 1.1 % of the screen and averaged over 8 taps. It is
  off on the first frame, near zero at rest, and peaks in turns and boost. A depth-reprojection
  version was tried and rejected: it needed a depth attachment on a composer buffer, which either
  breaks MSAA or forms a feedback loop with the pass writing into the buffer it samples, and the
  half-res G-buffer depth produced column artifacts around thin geometry.
- **Bloom:** strength 0.62, radius 0.4, threshold 1.0. It is deliberately high so only emitters
  pushed above 1.0 in linear space glow. Terrain, rock and snow sit under it: with bloom toggled
  off, 99.99 % of a pinned canyon terrain region changed by ≤ 2/255 (mean 0.03).
- **HDR emitters:** bolt cores ×1.8 (player) / ×2.4 (enemy) before bloom; red carries ~⅓ the
  luminance of cyan, so it gets the higher multiplier. The rest of the bolt (plasma shell and
  sparks) sits under the threshold and reads as colour rather than glow. Also the landing beacon
  ×10 on top of its 0.28 additive opacity, thruster flames ×1.6 with a 0.3–1.4 throttle/boost
  ramp, and volcanic lava `emissiveIntensity` 3.2. These are the only things that should ever cross
  the threshold.
- **OutputPass:** the sole tone mapper. three skips material tone mapping when rendering into a
  render target (`WebGLPrograms` checks `currentRenderTarget === null`), so OutputPass applies the
  renderer's ACESFilmic tone mapping plus sRGB conversion once, and picks up the lightning exposure
  kick because it reads `renderer.toneMappingExposure` each frame.
- **GTAO:** ground-truth ambient occlusion multiplies contact darkening into the HDR buffer before
  bloom, so rock seams, prop bases and the drone's arm/hub joints stop reading as pasted on.
  `radius: 1.8` is in world metres (the addon defaults to 0.25), `samples: 16`, `blendIntensity 0.9`.
  It runs at `AO_SCALE = 0.5` resolution with a full-res blend: full-res cost was ~3.9 ms/frame at
  1440×900 on an M5, half-res is ~2.0 ms. The composer resizes every pass to the canvas, so
  `gtaoPass.setSize(...aoSize())` is re-applied after `composer.setSize`.
- **Final grade:** a single `ShaderPass` after OutputPass, so it works on the finished sRGB image.
  It contains the boost ramps for the whole lens look: a radial speed smear that keeps the centre of
  frame (the drone) sharp, corner chromatic fringing, a restrained split tone (cool shadows, warm
  highlights) with +3 % contrast, the 0.12 vignette that ramps to 0.54 under boost with a cool rim,
  and animated grain (0.03, weighted to mids/shadows) that breaks up banding in sky gradients and
  fog. The smear loop is behind a `uBoost > 0.01` uniform branch, so a stationary frame does not pay
  for it. The same branch draws the speed lines: 48 angular slots, each a thin white-blue streak
  whose radial phase travels outward, masked to the outer frame and scaled by `uBoost`. `uResolution`
  is refreshed on resize.
- **Atmospheric colours:** `scene.fog`, valley mist and the sky dome's horizon/zenith colours are
  authored as display colours but the HDR chain tone maps at the end, which lifted the haze and
  washed maps out. `atmosphereColor()` pre-encodes those three once; lighting colours (sun,
  hemisphere, environment) stay in linear light.
- **Thrusters:** two small additive flame cylinders on the drone's rear that scale and brighten with
  throttle and boost — the visual counterpart to the vignette. They are kept dim on purpose:
  additive blending plus bloom turns anything above ~2× into a white disc that swallows the drone.
- **Boost trail:** `createBoostTrail` in `utils/boostTrail.js` is a 160-slot world-space `Points`
  pool (additive soft sprites, 0.18–0.30 m growing to ~0.7 m, alpha 0.42 peak) spawned at the two
  thruster mouths at 170 motes/s only while boosting; the motes stay in world space, so the drone
  pulls away from its own exhaust. It must stay a Points pool: the GTAO G-buffer pass only skips
  points/lines, and a transparent mesh writes AO depth/normals even at zero alpha, which painted
  two dark bars behind the drone in the first ribbon implementation.
- **Lifecycle:** `composer.setSize` runs beside `renderer.setSize` on resize; teardown disposes the
  bloom, output and vignette passes and the composer targets before the renderer and context go.
  Eight arena switches left one canvas and zero console errors.

Measured cost at 1440×900 on an Apple M5 (ANGLE Metal), pinned canyon camera, chain from RenderPass
to grade: **2.0 ms for GTAO** (5.85 ms with AO vs 3.85 ms without) on top of the **0.3–0.45 ms** for
bloom + output + grade (cyber 2.16 ms vs 1.71 ms direct before AO). A full frame is ~5.9 ms
uncapped, i.e. ~170 fps, inside a 60 fps budget with room for the map rebuilds.

### 4.12 Surface reactions — `src/utils/downwash.js`, `water.js`, `flora.js`, grade pass

Everything in this section is opt-in per map and owned by whoever builds it: `useWorld` owns the
downwash pool (next to clutter), map modules own wakes and foliage (they know where their water and trees
are), and the heat haze rides on the existing final grade pass.

- **Rotor downwash (`createRotorDownwash`):** one 84-slot `THREE.Points` pool, no texture — the
  round, torn sprite is computed from `gl_PointCoord` with a per-puff angular wobble. Puffs spawn on
  a 1.5–2.8 m ring under the drone at `getHeightAt` level and are pushed outward, so they read as a
  ring of blown ground rather than a fog ball. Gated at **< 5 m above terrain** and `throttle > 0.12`;
  rate scales 26 → ~136 puffs/s with collective and boost. Inactive puffs cost three attribute reads
  and are discarded in the fragment. Colour comes from `downwash` in `mapsConfig.js` (null opts the
  map out — orbital).
- **Water wakes (`createWaterWake`):** 14 pooled quads in one mesh, additive-free foam. Each spawn
  writes origin/birth/seed/strength into a slot; the vertex shader expands the quad from its birth
  time into a 0.6 → 5 m ring over 1.15 s, and the fragment draws a foam band with a splash core.
  A spawn uploads four small attribute ranges; steady state uploads nothing. Canyon's river and the
  flooded sheet each own one and expose it through the atmosphere's optional
  `wakeAt(x, y, z, strength)` hook, gating on **their own** surface height and channel width.
  `useFlightLoop` calls the hook every 100 ms with `clamp(speed / 20) × (0.4 + throttle × 0.6)` and never touches
  water geometry.
- **Flora wind (`applyFloraWind` / `updateFloraWind`):** a vertex patch on canopy materials only
  (jungle teal/violet/elder, verdant oak + forest). Upper vertices sway on two slow out-of-phase
  waves; a drone-proximity term pushes leaves away from the hull, scaled by drone speed. The push
  is computed in world space and projected back onto the instance's own X/Z axes, so a gust blows
  the same direction for every randomly-rotated tree instead of following each instance's frame.
  Velocity is derived inside the module from the `playerPos` delta already passed to `update` (clamped
  at 40 m/s) so the atmosphere contract did not have to grow a fourth argument. Opt-in per map;
  materials (and their uniform objects) are disposed with the props.
- **Volcanic heat haze:** the volcanic module returns `heatSources` — twelve world-space points along
  the lava channel with a radius — and sets `heatHaze: true` in `mapsConfig.js`. `useFlightLoop` projects each
  point with the frame-final camera into `uHeat[i] = (uv.x, uv.y, radiusUv, intensity)` (inactive
  when behind the camera), and `FinalGradeShader` warps RGB by a rising sine field inside that mask
  (+0.32 % of the screen, three taps). `uHeatStrength` is 0 on the other nine arenas, so the whole
  block is a uniform branch plus nothing.

### 4.13 Diegetic visor and lead pipper — grade pass, `VisionShader`, `HUD.jsx`

- **Visor optics:** `FinalGradeShader` samples the camera image straight through its base UV — the
  4.5 % corner barrel was removed 2026-12-06, so the viewport stays flat and horizon lines stay
  straight. Corner fringing, the radial boost smear, split tone, grain and vignette remain; the
  HUD still renders outside the composer.
- **Vision modes (`V`):** a `VisionShader` pass after the grade renders the sensor view. FLIR keys
  on **whiteness** (`max(rgb) × (1 − saturation)`), not luminance: hot meshes are unlit white, while
  bright but saturated sand, rock and golden-hour sky stay in the dark end of the ramp. A trace of
  the lit image (7 %) is added back in blue-grey so ridges stay legible. NVG is a green Sobel edge
  pass with a brightness glow; mode 0 is a passthrough.
  To isolate heat by **object**, entering a mode swaps every mesh whose material has a *non-black*
  emissive at `emissiveIntensity ≥ 0.25`, or whose `userData.thermal` is set, to one shared
  unlit-white `MeshBasicMaterial`, restoring the originals on exit. The non-black check matters:
  every standard material defaults to `emissiveIntensity 1` with a black emissive, so testing the
  intensity alone turned the whole terrain white and washed the sensor out. Enemy drones are tagged
  whole (not just their red eye) and every pooled bolt is tagged, so they stay white-hot at any sun
  angle.
- **Damage glitch:** a DOM overlay on the existing 200 ms damage flash — repeating scanlines plus
  red and cyan channel bars with a two-step jitter. No new shader; the flash state already existed.
- **Lead pipper:** `CombatManager.getLeadSolution(playerPos, playerRot, playerVel)` solves for the
  sticky target selected by `_updateTargetLock` (24° / 115 m acquisition, 36° / 135 m retention),
  uses the EMA-smoothed velocity measured once per update, solves the quadratic intercept for the
  current gun speed and subtracts the bolt's 30 % player carry; it returns
  `{ point, time, enemy, distance, angle, locked }`. `useFlightLoop` projects the point with the
  frame-final camera **every rendered frame** into a mutable `leadFrame` object; the HUD's
  `LeadPipper` reads it from its own rAF loop and writes the transform directly, so the marker
  sweeps smoothly instead of stepping at the 24 Hz telemetry rate. It is amber while acquiring and
  emerald once the lead point is inside 6°, so it agrees with the assisted shot; the marker is
  colour-only (no `LEAD`/`LOCK` caption). A red
  directional chevron (`telemetry.incoming`) points at the nearest hostile currently priming an
  attack.

Verified on 2026-12-03: downwash ring visible on canyon sand under a pinned 1.6 m hover (83 live
puffs, alpha peaking ~0.35); canyon and flooded wakes both spawn through the flight-loop hook (44 vertices
fresh within 1.2 s of contact); all three jungle canopies report the wind patch installed with no
shader errors; volcanic heat-haze on/off screenshots show the lava edges warping versus crisp, with
6 of 12 sources in frame; ten arenas load with zero console errors.

### 4.14 Game shell, economy and campaign — `src/game/`, `HomeScreen.jsx`

- **Profile** (`src/game/profile.js`) is the local persistence layer: one JSON blob under
  `drone-combat-profile-v1` (plus a `drone-combat-guest-v1` backup) holding Scrap, owned/equipped airframes, campaign progress per map,
  lifetime stats, achievement timestamps, per-airframe upgrade levels, owned/equipped paint and
  best-run records (`records.campaign[mapId][level]` and `records.endless[mapId]`, each `{ time, kills }`).
  Every helper is pure (returns a new profile) so React state stays the source of truth and an
  effect writes the save; a corrupt or missing blob falls back to the starter profile instead of
  throwing, older saves gain empty upgrades plus the factory livery, and pre-roster saves migrate
  their `coins` wallet to `scrap` and remap the retired catalog ids onto the closest chassis.
  Achievements are
  re-evaluated by `syncAchievements`, which pays each reward once and reports what unlocked for the
  toast.
- **Airframe catalog** (`src/game/airframes.js` + `dronesConfig.js`): the roster is the design
  sheet (hull, shields, shield regen, cruise/boost speed, agility, weapon cadence, ability, Scrap
  cost, required operation); the config module converts it into the engine's `mass`, `maxThrust`,
  `dragCoeff`, `agility`, `hull`, `shield`/`shieldRegen` and `weapon { damage, cooldown, speed }`.
  Seven chassis: Vagrant (free), Tempest 3,500 (clear OP 01), Kestrel Talon 6,500 (OP 02), Ironclad
  9,200 (OP 04), Nightshade 13,500 (OP 05), Archon 18,000 (OP 07), Ascendant 32,000 (OP 10). The
  operation gate is checked by `buyDrone`/`equipDrone`, not just the shop button.
- **Campaign** (`src/game/CampaignRun.js`): five levels per arena, two waves (three from level 4) of
  3–5 hostiles. Health scales ×1.22 per level, chase speed ×1.1 (capped 1.45), enemy damage and fire
  rate scale with `difficulty` (1.16 per level). Clear the quota → the (0,0) beacon arms and turns
  green → touch down inside 8 m under 9 m AGL → COMPLETE. Three hulls lost → FAILED. Wave logic stays
  here; `CombatManager` only gained `spawnWave`, `spawnBoss`, `clearEnemies`, `liveEnemyCount`,
  `difficulty`, `autoRespawn` and `bossSnapshot` — it never decides when a wave starts. It does
  emit the narrative edges (`waveClear`, `bossSpawn`, `bossEnrage`, `bossDefeated`, `extract`): a
  normal final squad emits its clear beats immediately before `extract`, while a boss level uses
  `bossDefeated` instead. `AbilityManager.activations` is the monotonic counter the loop watches
  for ability barks. The same class runs **Endless**
  survival with `endless: true`: waves never stop, size grows every other wave (cap 6), health +12 %
  and difficulty +0.08 per wave (speed cap 1.6), there is no extraction, and only the three-hull rule
  ends the run. Endless pays 20 Scrap per kill; campaign pays 20 + 10×level.
- **Fresh mission:** a launch creates a new run id, remounts `GameSession` and rebuilds the world;
  `startCampaign` then calls `AbilityManager.reset()` and `CombatManager.resetForRun(physics)`
  before constructing `CampaignRun`. This restores hull, gun magazine, secondary
  charges/selection, laser/secondary cooldowns, active-reload bonus, score/kills, pending damage,
  hazard timer, boost gauge/cooldown, ability effects/cooldown and the drone's pose at the pad;
  enemies and in-flight missiles are cleared. Because the reset precedes the run constructor,
  `startKills` begins at zero and a new level on the same map cannot inherit the previous level's
  health or stats. New worlds also reset the HUD telemetry before the first publish, including the
  `00:00.00` mission clock, hull, ammo, boost and position.
- **Run records**: `CampaignRun` accumulates `elapsed` in `update` and reports the run's own
  `kills` (`combat.kills − startKills`) with its COMPLETE/FAILED event. `recordRun` writes a
  campaign record only for a completed extraction (fastest time wins) and an endless record for any
  finished run (longest time, kills break ties); `bestRun` reads them back and `useFlightLoop`
  compares before/after to flag a new best. Home shows the best time on each level button and the
  endless best under the mode cards; the debrief screen shows time, kills, payout and a NEW BEST
  chip.
- **Boss finale**: level 5 of every arena replaces its last wave with a single Dreadnought. It is a
  pooled hostile built (parked) when the world is constructed, so its materials are CSM-patched
  with everything else; `spawnBoss` revives it alone, because the normal `spawnWave` path skips
  boss entries. Its base kit is 900 hull, a 2.4× mesh, a 9 m hit sphere, three-bolt volleys at
  1.4× damage and a 44–52 m strafe orbit with a vertical bob; below 50 % hull it enrages (25 %
  faster orbit, four-bolt volleys, shorter cooldown). The HUD draws a Dreadnought bar from
  `bossSnapshot()` (amber → red when enraged) and a larger amber radar pip. The level reward adds
  a 300-Scrap boss bounty, so a level-5 clear pays 2,500.
- **Screens**: `useGameShell` is the top-level state machine (`MENU`, `HANGAR`, `PLAYING`,
  `PAUSED`, `GAME_OVER`) and validates every transition against `APP_TRANSITIONS`. `App` renders
  `GameSession` only for `PLAYING`/`PAUSED`; MENU, HANGAR and GAME_OVER have no canvas, HUD, input
  listeners, physics tick, render loop or audio context. The home screen is a base route with no
  Return/Resume action. Esc opens the in-flight pause menu, where Resume freezes/unfreezes the run
  (loop skips simulation, rendering and input; clock frozen). A level clear/fail records the result,
  parks the run and sets `GAME_OVER`, which unmounts/disposes the world; next-level, retry and
  command build a fresh run/world or return to MENU. `GameSession` is keyed by `run.id`, so restart,
  retry and level switch are deterministic remounts rather than reused managers.
- **Interactive environment** (`src/physics/EnvironmentManager.js`): one manager per world owns four
  air-defense turrets on high, prop-free ground (140 hull, 175 m engagement range, two-shot flak
  bursts, 90-Scrap bounty on destruction) plus one biome trap family per arena — volcanic magma vents
  erupt into a 3.4 s geyser (12 m radius, kills chasing drones), cyber/storm transformers sustain a
  9 s / 22 m EMP arc field (stuns hostiles and transiently jams the player's radar), and arctic ice
  spires topple in 1.15 s and crush everything underneath. Player bolts and missiles resolve against
  turrets/traps through the same swept projectile test as enemies, with missile splash carrying to
  nearby side targets. Thermal columns in the volcanic channel and canyon chasms converge vertical
  airspeed toward +12 m/s without throttle (`DronePhysics.updraftAt`). `selectedMap.radarJam` (dust,
  storm, canyon) cuts `CombatManager.radarRange` to 40 m and forces `locked: false`, so the HUD radar
  rescales and aim assist drops; the HUD marks `JAMMED` and shows a thermal-updraft chip when lifted.
- **Economy (Scrap)**: kills pay 20 + 10×level in campaign (endless pays 20), paid on the frame the
  kill counter advances; level clears pay 1,500 / 1,800 / 2,000 / 2,200 plus a 300 boss bounty on
  level 5 (1,500–2,500), and achievements pay once at ×4 the pre-roster values. The first level of
  OP 01 is the tutorial clear at 1,500. `HUD` shows the mode, Scrap balance, live
  level/wave/remaining strip, `00:00.00` mission clock and a pause button;
  the loadout tab lists only owned airframes.
- **Garage** (`src/game/upgrades.js`, home tab `GARAGE`): four modules per owned airframe — Plating
  (+10 % hull/level), Weapon Core (+12 % damage/level), Motors (+6 % max thrust/level) and Ordnance
  Bay (+12 % secondary damage and −4 % secondary cooldown per level, floored at 0.6×) — five
  levels each on a flat Scrap ladder 480/880/1,440/2,160/3,120. Levels are stored per drone id; every
  module is relative, so no catalog numbers are duplicated. `applyUpgrades(drone, levels)` produces
  the effective airframe that `useWorld` hands to `DronePhysics` and `CombatManager`, which is why the
  next run's world rebuild uses it. Paint jobs are cosmetic, owned once for the whole
  fleet, price 1,200–2,200, and only replace the chassis albedo (`color: null` keeps each frame's
  factory colour). Upgrading or repainting at home changes the next launch; no world exists to
  rebuild while the menu is open. The section below the paint shop previews the equipped airframe's
  own hardpoint, resolved with `secondaryModesFor(tuned)`: Vagrant Micro, Tempest Flak, Talon Swarm,
  Ironclad Torpedo, Nightshade EMP, Archon Torpedo and Ascendant Swarm. Each
  card shows ammo, cooldown, lock/radius and a stat line from `secondarySummary(mode)`; the heading
  names the frame and the swap keys. Those numbers live in `src/game/secondaryWeapons.js`, which
  `CombatManager` also imports, so the card and the trigger cannot drift. The stat line is built
  from the live mode, so an Ordnance Bay level shows up in the card instead of a stale catalog
  figure.
- **Abilities** (`src/game/AbilityManager.js`, key `F`): one effect per airframe, described entirely
  by the `ability` block in `airframes.js` — id, cooldown, duration and parameters. The manager only
  drives hooks on the physics/combat classes: `combat.playerFireRateScale` + instant reload
  (Overcharge), `combat.deflectEnemyFire` + `stunEnemies` (Radial Pulse), a clamped 65 m blink
  (Warp Dash), `combat.playerDamageScale` (Riot Aegis), `combat.playerCloaked` with an optional
  break-on-fire flag (Thermal Cloak), `combat.enemyTimeScale` (Chronos), and
  `combat.startSingularity` (a timed vortex that pulls hostiles, then detonates through
  `damageEnemy`). Legacy generic ids (`boost`/`dash`/`shield`/`cloak`/`repair`/`emp`) still work for
  saved builds. The Tempest passive refunds 30 % of the boost recharge on a kill. The HUD draws a
  chip with the ability name, `F` hint, active/ready/cooldown state and a charge bar.
  Shields are a real damage layer: `damagePlayer` absorbs into `playerShield` first, the hull takes
  the remainder, and regen resumes after 6 s without contact at roughly 2.5 % of the pool per second;
  the HUD draws a cyan shield bar under the hull. Battle Royale hull stays room-owned and bypasses this layer.

Verified 2026-12-04 (boss): launching Verdant level 5 showed the `5 Boss` level button; after two
cleared waves the Dreadnought appeared as one hostile with a 900/900 bar, 2.4 mesh scale and 9 m hit
radius. It closed from spawn to its 52 m orbit and fired volleys; a controlled stationary duel saw
20/20 bolts hit for 46 each (1,000 → 80 hull). Ten player shots removed exactly 200 health through
the normal bolt sweep. At 40 % the snapshot flipped `enraged`, the HUD label changed and its bar
turned red. Killing it awarded 1,500 score, moved the run to EXTRACT, and landing completed the
level for `+1000` coins with `campaign.verdant = 5`, zero console errors. The lower-resolution
screenshots confirmed the enlarged orange/dark silhouette, the amber 100 % bar, the red 30 % bar
and the larger amber radar pip.

Verified 2026-12-04 (garage): Plating bought to level 2 took the starter from 1,000 to 1,200 hull
(UI preview 1000 → 1100 → 1200) and coins 3,000 → 2,880 → 2,660; the rebuilt sandbox HUD read
`1200 / 1200`. Arctic White cost 300, auto-applied, and the flight screenshot showed the white
chassis instead of cyan; the `Custom Paint` award paid 150. Reloading restored level 2, the skin
and 2,510 coins with no console errors. Motors level 1 raised the starter's max thrust 25 → 26.5
and the HUD loadout card 22 → 23 m/s. Module math checked directly: plating 2 / weapons 3 /
motors 1 on the starter gives 1,200 hull, 27 damage and 26.5 thrust.

Verified 2026-12-04 (abilities): `F` on the starter set `abilityThrustMult 1.5` for 4 s and the HUD
chip reported ACTIVE with the cooldown ticking; shield set `playerDamageScale 0.2`; EMP froze three
hostiles for ~2.6 s; cloak went true → false the frame a shot was fired; dash produced a 24 m/s
impulse from rest; repair took hull 400 → 700 (30 % of 1000). Shop purchase of Titan Hexacopter moved
coins 5000 → 3800 and equipped it;
first real kill paid 10 + 50 (First Blood) = 60; campaign level 1 ran ACTIVE → wave 2 → EXTRACT →
COMPLETE on landing, paying 150 + the Extracted award and writing `campaign.verdant = 1`; forced fail
returned to the menu with run stats recorded; the post-lifecycle home screen has no live canvas;
ten arenas load through the new shell with zero console errors.

Verified 2026-12-05 (best-run records): a seeded profile showed `1:32` / `2:14` under Verdant
campaign levels 1–2 and `BEST SURVIVAL 3:41 · 24 KILLS` in endless mode, with level 3 still
`LAUNCH`; rendered result banners showed `Verdant Park · level 2 · 2:14 · 9 kills · +250 coins`
and `Verdant Park · 4:01 · 26 hostiles` with NEW BEST. Pure checks covered slower clears keeping the
old best, failed campaign attempts never recording, endless ranking by time with kills as tie-break,
older saves gaining empty `records`, and the run clock/per-run kills (`3.75 s`, 3 of 6 lifetime
kills). Build passed; no console errors.

Verified 2026-12-05 (flight assists): headless physics runs showed auto-level returning pitch to
≈0 after release while ACRO held >95 % of the input attitude and STAB recovered it; altitude hold
settled within 1 m at 30 m for all five airframes from a +6 m/s climb (≤0.6 m bob), recovered a
−8 m/s drop from 39 m to 30 m, and dropped the hold on `W`. In Chrome, altitude held 70.5 → 70.5 m
over 2.5 s with the ALT chip lit, a 0.9 s `W` press raised it to 75 m and dimmed the chip, and `G`
flipped STAB (cyan) ↔ ACRO (amber) with zero console errors.

Verified 2026-12-05 (long-range threat arrows): on a Verdant sandbox deploy the radar showed 1 pip
plus 2 rim arrows and `1 contact +2 far`; 2.5 s later it was 2 pips + 1 arrow, and by 6 s all three
hostiles were inside 127 m with the arrows gone and `3 contacts`. The arrows sat on the rim at the
contacts' true bearings and cleared with no console errors. Screenshots covered the spawn and
closed-in states.

### 4.15 Accounts & cloud sync — `server/`, `src/services/auth.js`

Accounts are an **optional companion**, not a dependency: with no server the game boots and saves
exactly like a guest. When the server is running, a pilot can register or sign in with a callsign
(3–16 letters, numbers or `_`) and a password (6–72 characters). No email, verification code or
third-party identity exists.

- **Server** (`server/index.js`): Express 5, `better-sqlite3`, `bcrypt` (10 rounds) and JWT (30-day
  default). `users.id/username/password_hash/created_at` with a `COLLATE NOCASE UNIQUE` callsign,
  and `profiles.user_id/profile_data/updated_at` storing the exact profile JSON. Registration creates
  the shared starter from `src/game/profileDefaults.js` in the same transaction as the user. Endpoints
  are `POST /api/register`, `POST /api/login`, `GET /api/profile`, `PUT /api/profile` and
  `GET /api/health`; profile reads/writes require `Authorization: Bearer <JWT>`. Profile JSON is
  capped at 200 kB, JSON bodies at 256 kB, and CORS is limited to localhost origins.
- **Configuration**: `PORT` (8787), `HOST` (127.0.0.1), `JWT_SECRET`,
  `TOKEN_TTL` (30d) and `GAME_DB_PATH` (`server/data/game.db`). Without `JWT_SECRET` the server warns
  and uses a development fallback; a deployed instance must set it. `server/data/` and `.env` are
  gitignored, and `npm run server` / `npm run server:dev` (watch mode) run the standalone entry
  point, which also serves `dist/` on 8787. Vite only proxies `/api` here; rooms are peer-to-peer
  and never touch this server (see 4.18).
- **Local-first client** (`src/services/auth.js`): the profile still saves to
  `drone-combat-profile-v1` first. Signed-in changes schedule a cloud PUT with a 5 s debounce;
  `flushProfileSync` forces a save at run end and on `beforeunload`. Session keys are separate
  (`drone-combat-token-v1`, `drone-combat-pilot-v1`). On boot with a token the cloud profile replaces
  the local copy; a 401 clears the session and leaves the local save playable. Expired/offline pulls
  mark sync `error` without blocking the menu.
- **Guest transition**: registering with Scrap, unlocks or records on the device calls
  `saveGuestProfile` first and shows the upload-vs-start-fresh choice. Upload keeps the local profile
  and flushes it; fresh adopts the starter. Logout removes the token and restores the pre-account
  guest backup. Logging into an existing account on a new device adopts that cloud save over the
  blank/starter local one, exactly as specified in the account blueprint.
- **DEV account (local only)**: signing in with callsign `DEV` and password `DEV` never reaches
  the server. `useGameShell` catches the pair before `loginRequest` (and also on the CREATE path),
  saves the current guest profile, writes `drone-combat-dev-v1`, switches `authUser` to a local
  `{ username: 'DEV', dev: true }` object, and adopts `createDevProfile()`: 999,999,999 Scrap, all
  seven airframes, every module at level 5, all five paints, all ten arenas at 5/5, 999 kills / 50
  missions / 50 clears and all 14 awards. `AuthModal` exempts the three-character password from the
  normal 6-character rule. The flag survives reload; the Profile-save effect skips
  `scheduleProfileSync` while dev mode is active, and cloud pulls are skipped too. Logout removes the
  marker and restores the guest backup; Reset rebuilds the dev profile instead of clearing it. This
  is a front-end test bypass, not an auth feature — gate it behind a build flag before a public
  deploy. The DEV header/banner and pause menu open `DevPanel`, which writes invulnerability, time
  scale and the free camera through `devRef` (read every frame, no world rebuild), delegates
  wave/boss/beacon actions to `CampaignRun.skipWave()`/`spawnBossNow()` and a pad teleport via
  `gameRef`, jumps straight to a campaign level, and tops up Scrap through a normal profile grant.
  The panel is available at home and while paused; it never resumes a paused run by itself.
- **UI**: `HomeScreen` has a prominent guest card (`PLAYING AS GUEST`, browser-only save warning,
  `CREATE ACCOUNT / SIGN IN`) plus a header guest pill, or the callsign + sync status + logout when
  signed in. A dev session replaces the sync chip with an amber `DEV MODE` button and shows a banner
  naming the unlocked content plus a `DEV TOOLS` shortcut. `AuthModal` is the cyan tactical dialog with `SIGN IN`, `CREATE`, inline error copy
  (`CALLSIGN ALREADY REGISTERED`, `INVALID CALLSIGN OR PASSWORD`, `AUTH SERVER OFFLINE — RUN 'npm run server'`)
  and the guest-progress choice. `vite.config.js` proxies `/api` to `127.0.0.1:8787` in both dev and
  preview so normal play stays same-origin.

### 4.16 Player settings — `src/game/settings.js`

Settings live in their own localStorage slot (`drone-combat-settings-v1`), separate from the career
save so wiping a career does not reset controls. `normalizeSettings` clamps ranges and fills missing
keys/presets, and `useGameShell` saves on every change. The SETTINGS tab is a sub-navigated screen:
Controls, Graphics, Camera, Audio, HUD & Access and Data.

- **Controls**: flight-assist default (STAB/ACRO), invert pitch, pitch/roll/yaw sensitivity, and
  click-to-rebind keyboard actions. `BINDING_ACTIONS`/`DEFAULT_BINDINGS` are logical actions;
  `useWorld` maps `KeyboardEvent.code` to an action, `DronePhysics` reads only action flags, and the
  rebind capture uses capture-phase `stopImmediatePropagation` so binding Space/Shift cannot fire a
  weapon or boost. Backspace clears, Escape cancels, and duplicate keys are removed from the other
  action. Mouse 1/2 remain primary/secondary; gamepad input is not wired.
- **Graphics**: Auto/Low/Medium/High/Ultra presets, 0.75x/1x/1.25x/Native render scale, shadow
  preset, GTAO off/half/full, bloom, motion smear, grain, fringing, speed lines, vignette, clutter
  density, weather draw count and an FPS render cap. `useWorld.applySettings` mutates the live
  renderer/passes so sliders do not rebuild the scene; only the shadow preset and the MSAA sample
  count rebuild, because CSM cascade count is fixed at construction. The FPS cap skips renders, not
  physics, and the diagnostics FPS reflects rendered frames.
- **Auto quality** (`src/game/quality.js`, 2026-12-07): the default budget is detected from the
  machine — `WEBGL_debug_renderer_info` (software/Mali/Adreno/UHD → low, RTX/Radeon RX/Apple M →
  high), core count, `deviceMemory` and a ChromeOS floor. A save from before this existed is
  re-matched once on load unless the player picked `ultra`, `custom`, or a preset by hand, which sets
  `autoQuality: false` and is then never overridden. Choosing **Auto** re-arms it. Runtime adaptation
  is resolution only: `createAdaptiveResolution` samples the render interval (unrelated hitches over
  800 ms are ignored, the first 1.5 s is warm-up so shader compilation cannot pin a fast laptop), and
  steps the pixel ratio down 0.08 after 800 ms of late frames and up 0.05 after 900 ms of headroom,
  between 0.5 and the preset's own render scale. A machine that holds its frame budget therefore
  never renders below the requested resolution. The governor calls `composer.setPixelRatio` as well
  as `renderer.setPixelRatio` — the old render-scale setting changed only the canvas, so the offscreen
  HDR targets stayed full size and 0.75x saved almost nothing. GTAO buffers ride the same ratio, and
  the canvas no longer requests its own MSAA (the composer target supplies it: 2 samples on low,
  4 otherwise); the renderer also asks for `powerPreference: 'high-performance'` so a dual-GPU laptop
  uses the discrete chip.
- **Camera**: base FOV, speed-FOV toggle, bank clamp, shake scale and chase distance/height. The
  flight loop reads these through `settingsRef` each frame, so they apply live and never restart a
  run.
- **HUD & Access**: HUD scale/opacity, aim-assist cone, radar heading/north-up, lead-pipper style,
  low-hull warning mode, hit-glitch toggle and the diagnostics overlay. HUD color themes are not
  exposed yet because the cyan palette is still hardcoded across the component.
- **Audio**: five live buses (master, engine, weapons, atmosphere, avionics) plus `muteOnBlur`.
  Changes reach the running `EngineSound` instance through `useWorld.applySettings`; master ×
  avionics also scales the radio squelch. The screen states that every voice is synthesized in the
  browser and applies live during a mission.
- **Data**: export the profile as clipboard JSON (download fallback), import a JSON file through
  `normalizeProfile`, and wipe a career only after typing `RESET`. Settings survive a career wipe.

Verified 2026-12-07 (auto quality): under headless SwiftShader the load detected `low`
(render 0.75, shadows off, AO off, bloom off) with `autoQuality: true`, and the canvas ratio walked
0.75 → 0.67 → 0.59 → 0.51 → 0.5 while the mission ran, then held the floor. The same mission on the
forced High preset measured 1.2–1.9 fps against 5.4–7.9 fps on Auto, i.e. 2.8–6.6× depending on how
far the governor had settled; those absolute numbers are a software rasteriser, not a Chromebook.
Settings checks: the Auto chip showed the detected budget, Low/High cleared `autoQuality`, Auto
re-armed it, an explicit High survived a reload untouched, and the console stayed clean. A governor
harness also covered: 60 fps-style frames never move the scale, constant 33 ms frames step it to the
floor, headroom restores it to the ceiling, and a deliberate 30 fps cap is not treated as slow.

Verified 2026-12-06 (settings): the low preset persisted render scale 0.75, shadows off and bloom off;
changing bloom marked the preset Custom; FOV 80 and HUD scale 1.2 persisted. Rebuilding throttle-up
from `W` to `I` made the old key inert and the new key raise the HUD throttle; north-up radar showed
`N-UP`, the diagnostics overlay rendered, and the scaled HUD menu remained hit-testable. Export
responded, the wipe button stayed disabled until `RESET`, and the console stayed clean.

Verified 2026-12-06 (accounts): a seeded 3,000-coin guest registered, chose upload, and the server
returned 3,000 coins plus the starter airframe; buying the 500-coin Vector Nano Racer unlocked a
50-coin achievement (2,550 net), and the debounced cloud save matched the local profile. Logout
restored the 3,000-coin guest backup; a wrong password rendered `INVALID CALLSIGN OR PASSWORD`; the
correct login adopted the 2,550-coin cloud save and a reload pulled it again. API checks covered
case-insensitive duplicate rejection, bcrypt hashes, 401s, profile round-trips, invalid/oversize
profiles and starter creation. No console errors.

### 4.17 Dev account, DEV tools, full-width home and per-airframe secondaries

**DEV access.** `src/game/devMode.js` owns `isDevCredentials`, the `drone-combat-dev-v1` session
marker and `createDevProfile(base)`. The shell checks credentials before any network call, so DEV
works with the companion server stopped. `createDevProfile` preserves the current equipped frame and
best-run records, then fills the rest of the test save. `handleReset` rebuilds it; `handleAuthLogout`
clears the marker, clears any token defensively, and adopts `loadGuestProfile() ?? defaultProfile()`.
The profile saver is `if (authUser && !devMode) scheduleProfileSync(profile)`, so DEV never produces a
cloud request. The session is intentionally local to one browser; there is no server row, JWT or
cross-device sync.

**Release gate (2026-12-14).** `DEV_TOOLS_ENABLED` in `src/game/devMode.js` is the single switch for
the DEV account: `isDevCredentials`, `isDevSession` and the `App.jsx` panel branch all read it, and
`AuthModal` uses the same helper for its password-length exemption. It was briefly build-dependent
(`import.meta.env.DEV || VITE_DEV_TOOLS === 'true'`), which kept `DEV / DEV` out of production
bundles. It is now `true` in every build again, so the owner can open DEV on the deployed site. To
close it again, set the constant to `false`: Rollup then folds the branch away and drops `DevPanel`
from the bundle.

**Full-width home.** The menu root is a full-viewport scroll container; the content wrapper is
`mx-auto flex min-h-full w-full flex-col px-4 py-4 sm:px-6 lg:px-8 lg:py-6` with no `max-w-5xl`.
At 1440×900 the content measured the full 1440 px and the old cap was absent. The deploy grid keeps
its 2-column layout, the map buttons and airframe card stretch into the extra width, and the garage
uses a full-width row for secondaries. Responsive padding is the only gutter, so 1920 screens get
more usable space instead of a centred island.

**Per-airframe secondaries.** `dronesConfig.secondary` gives every frame one rack id and the
garage resolves it with `secondaryModesFor()` instead of listing the whole catalog. The seven racks:
Vagrant Micro, Tempest Flak, Talon Swarm, Ironclad Torpedo, Nightshade EMP, Archon Torpedo and
Ascendant Swarm. The section is `lg:col-span-2`, renders one card, and the heading shows
`Q to fire · 1 to swap` for that frame, and the card reads the tuned frame, so the Ordnance Bay
scales show in its ammo/cooldown/damage line. Swarm (four 22-damage darts, 0.85 s lock) and Torpedo
(one 210-damage heavy missile, 1.4 s lock) share `kind: 'micro'` with Micro, so the existing missile
pool and fire path handle all three. Torpedo is the Dreadnought answer: three 210 hits clear the
900-hull boss with the primary weapon helping, and the old 95-damage figure left it too slow. `HUD` receives the resolved count/index and shows a dynamic key
hint (`1`) plus the current mode's lock bar.

**DEV tools.** `DevPanel` is reachable from the home header/banner and the pause menu. It toggles
invulnerability (all four player damage paths are guarded), sets simulation speed to 0.5×/1×/2×,
skips the current wave, summons a Dreadnought, and tops the wallet back up. Invulnerability, time
scale and the free camera go through `devRef`, which `useFlightLoop` reads every frame; wave, boss
and beacon actions go through `gameRef` into `CampaignRun.skipWave()`/`spawnBossNow()` and a pad
teleport, so no parallel campaign state exists. The **Mission** section adds `1`–`5` level buttons
(they call `handleDeploy('campaign', level)`, so the new run id remounts the session and no wave,
timer or manager survives), **Go to beacon** (drops the airframe on the origin pad at ground + 3 m,
refused with `BEACON IS NOT ARMED YET` until `CampaignRun.armed`) and **Free camera** (a slow
detached orbit around the live airframe, framed by `placeSpectatorCamera` so it still clears
terrain). The panel is menu/pause-only; it does not mount or resume a world.

Verified 2026-12-06 in muted headless Chrome at 1440×900 with the server stopped: DEV / DEV produced
`999,999,999` Scrap, all owned airframes, 5 skins, 10 arenas at 5/5, all modules at 5 and 14 awards;
INTEL showed 10/10 operations and 5/5 dossiers. Each garage rack matched its expected mode and hid
the modes it does not carry. Firing drew the ammo pips down. The DEV
panel's 2× setting advanced the mission timer 1.96 s → 3.95 s over equal real-time windows, skip wave
moved the level-5 HUD from `WAVE 1/3` to `WAVE 2/3`, spawn boss produced the `AEGIS-01 "IRON
WARDEN"` bar, and invulnerability blocked collision and hazard damage in a direct manager check
(1000 → 1000, then 1000 → 748 with it off). Top-up restored a zeroed wallet to 999,999,999. Reload
restored DEV; logout cleared the marker and returned to the 0-coin guest save. No console errors.

### 4.18 Sky Collapse & campaign timeline

**Room authority.** `src/game/royaleRooms.js` holds the whole room engine — membership, five-character
codes (32 pilots max), the match clock, spawn ring, ion-ring phase/radius, zone damage, health,
eliminations and cache claims — over an abstract connection (`send(message)`, `ready`). It never
simulates flight. The pilot who presses **Create room** runs that engine in their browser
(`src/network/RelayRoyale.js`), and the host's own player loops through the same engine so there is
one code path. Every other pilot reaches them through a public MQTT broker over `wss` on port 443:
guests publish to `vc3royale/v2/<CODE>/in`, the host answers on `.../out`, and `src/network/MqttRelay.js`
is a dependency-free MQTT 3.1.1 client (CONNECT/SUBSCRIBE/PUBLISH QoS 0, PINGREQ, reconnect with the
same client id). Brokers, in this order: Shiftr's public instance on 443 (`public`/`public`),
`iot.coreflux.cloud` on 443, the Mosquitto test server 8081, HiveMQ 8884, `broker.connectmq.com`
8084; `VITE_ROYALE_BROKER` prepends one of your own.

They are dialled **serially and deterministically**, 3 s per attempt. The order is a correctness
requirement, not a preference: two pilots only meet if they land on the same broker, and the room
code is the only thing they share, so both must derive the same choice — the first reachable entry.
A parallel race (tried, then reverted) connects the host to whichever broker answers fastest on that
machine and the guest to whichever answers fastest on theirs; both report a healthy link and the
join times out with `ROOM_NOT_FOUND`. Serial with a short budget costs one timeout per blocked
relay: a network that allows only the third opens a room in 6–7 s instead of 21.

Because a managed Chromebook has no devtools, `src/network/relayCheck.js` answers "can this device
reach a relay at all?" from the lobby: it opens each broker, subscribes a private `vc3probe/…` topic,
publishes one message and reports the round trip, or the failure detail: the WebSocket close code or
`send failed`, plus whether a plain HTTPS request to the same host answered at all. That is what tells
a filtered network (nothing answers) apart from a browser, extension or firewall refusing the
WebSocket upgrade (HTTPS answers, socket closes) — the distinction that matters when one device in a
house fails 0/5 while another passes. A MacBook reporting 0/5 was traced this way on 2026-12-07:
all five brokers answered from the same machine over `wss`, so the block was local to that browser.
`MqttRelay` therefore negotiates the `mqtt` subprotocol but retries once without it on a fast
rejection, defers the CONNECT packet a tick instead of sending inside `onopen`, and retries a failed
write — Safari closes the socket when a write races the open, which fails every broker identically. A school Chromebook reported 1 of 3 reachable (only
`test.mosquitto.org:8081`, with Shiftr and HiveMQ blocked), which is why the list now carries two
independent relays on port 443. Probed on 2026-12-07 with two clients and 98 messages at 12.5 Hz:
coreflux 98/98 at ~245 ms, Mosquitto 98/98, connectmq 88/98; EMQX 8084 dropped half, `tyckr.io`
answered on no WebSocket port, `mqtt.eclipseprojects.io:443` is dead and bevywise has no `wss`
listener. No account exists on this path.

**Same-origin relay.** `server/cloudflare/` is a Cloudflare Worker plus one Durable Object per room
code that plays the broker's part on a hostname you control — the only free option against a filter
that blocks *foreign* domains by category, because the game's own hostname is already allowed.
`src/network/WorkerRelay.js` maps the same `.../in` / `.../out` topics onto one WebSocket at
`wss://<site>/relay/rooms/<CODE>?role=host|guest` (`subscribe` takes the code and role from the topic,
`publish` ignores it), so `RelayRoyale` cannot tell which transport it got. The Durable Object is a
dumb pipe: guest packets go to the host socket, host packets go to every guest, nothing is parsed.
It hibernates when idle (free-plan duration), caps rooms at 40 sockets, 32 kB per message and 120
messages/s per socket, and the newest host connection supersedes an older one so a reloaded tab
recovers immediately. Build with `VITE_ROYALE_RELAY=worker` to try it first and fall back to the
public brokers after a 2.5 s health check; `VITE_ROYALE_WORKER_URL` points at a Worker on another
hostname, and dev/preview proxy `/relay` to `127.0.0.1:8788` for `wrangler dev`.

This replaced WebRTC on 2026-12-07. A data-channel room needs direct peer routes, which school
networks block between student devices, or TURN, whose free public credentials were shut down in
October 2026 — so managed Chromebooks could create a room but never finish a join. One TLS WebSocket
on 443 looks like an ordinary HTTPS request to a filter, proxy or NAT and passes where ICE cannot.
The cost is latency: about 114 ms per relayed hop against a direct data channel.

Nothing has to be installed, started or deployed: static `dist/` hosting is enough, and the room
lives as long as the host's tab. Clients send `state` at 20 Hz; the host broadcasts a 15 Hz snapshot
with every pilot's health/kills plus the zone (10–12.5 Hz once a room passes 8 pilots, since
every guest receives that one shared packet). Transforms ride distance bands: full rate within 260 m
of the nearest living opponent, every second snapshot at 260–520 m, every fourth beyond 520 m, and
never for a dead pilot; transforms are rounded to 0.1 m and 0.001 rad, and a pilot that closes into a
closer band or respawns goes out on the next snapshot. The client carry-forward merge
(`mergeSnapshot` in `BattleRoyaleClient`) keeps the last transform for omitted entries, so the packet
stays one shared room broadcast. Room-wide updates carry `scope: 'room'`, so the host
publishes each one once per tick instead of once per guest. Liveness is a 4 s guest ping and a 16 s
silence timeout on both sides: a closed tab is removed from the roster and eliminated mid-match.
The host sends `start`; every client receives the same `matchStart` roster and spawn packet. Guest
connections are marked `allowCreate: false`, so only the host's own button opens a room.

**Rematch.** Ending a match does not disband the room: the engine broadcasts `matchEnd`, then resets
the roster to a clean lobby (alive, full hull, zero kills) and keeps every pilot seated. The debrief's
**Back to the room** button returns the pilot to the lobby still linked, so the host's Launch button
starts the next drop for the same code and every client is pulled in by its new `matchStart` — no
re-join, no new code.

**Duo Survival (co-op room mode).** A room is created as `duel` (the default) or `coop`. The order
flow, relay, code and roster are identical; the room fields change: `aiFill` is forced off, bots and
supply drops are skipped, respawns are off, one pilot may launch, the cap is four, and the zone is a
single open phase (`dps: 0`) so `applyZoneDamage` returns at once — the ring is scenery, not a clock.

The hostiles are simulated **in the room engine**, not on a client, for the same reason bot fire is:
one hull per drone. `spawnCoopWave` rings `3 + wave` drones (five waves, hull `70 + 20` per wave)
around the arena centre; wave five is the finale — a 900-hull dreadnought (`kind: 'boss'`, drawn on
the ASCENDANT hull at 7.4 m, 12 damage a shot) with three escorts; `updateCoop` runs a 10 Hz nearest-pilot steer with a hold range, one shot roll
per drone per `COOP_FIRE_MS` (6 hull base), and applies the damage through the ordinary
`applyDamage` path, so the victim client gets the same `damage` packet a duel hit sends. Each shot
also broadcasts `hostileFire` (muzzle position, aim point, target) and clients draw the tracer from
it — the room, not the shooter's client, decides what was hit.

The reverse direction is a claim, not a decision: the local client ray-tests its own shot at the rail
(`src/game/coopHostiles.js`, 4.5 m hit radius, 520 m range) and sends `enemyHit { id, damage }`; the
room clamps the damage, takes it off the hostile hull, credits the kill and broadcasts `hostileDown`.
A snapshot carries `mode`, `wave`, `waves`, `hostilesDown` and a rounded hostile list, so the client
layer only mirrors meshes, hull pips and hit flashes. Killing the last drone of wave 5 ends the run
with `outcome: 'CLEAR'`; losing every pilot ends it with `'WIPED'`; both go out as one `matchEnd`
(`coop: true`) and reset the room to its lobby. The debrief pays per wave (120), per drone (25) and a
600 clear bonus.

Zone phases: stable for 20 s, collapse I to 240 m at 120 s, collapse II to 120 m at 210 s and the
final 35 m vortex at 270 s (values are fractions of a 390 m arena, so smaller arenas scale down). The
centre eases toward a seeded final point. Zone damage is 4 %, 9 % and 15 % of the joined airframe's
hull per second, applied server-side every 500 ms. Pilots enter at `insertionAltitude(zone)` — 450 m
capped 20 m under the live lid — with a −24 m/s dive, so the insertion is a controllable plunge
(pitch down to arrive first, flare with the airbrake to trade altitude for range) rather than a
passive drop, and the HUD prints an "Orbital insertion · N m · airbrake to flare" line while the hull
is still above 150 m; there is no slow carrier countdown, the lobby itself is the hold.

**The ceiling.** The storm is a cylinder with a lid. Each phase also carries `ceil` in metres — 250 /
170 / 110 / 40 — and `zoneAt` exposes it with `ceilingActive`, which stays false for the first 14 s.
Every drop also stamps `ceilingGraceUntil` (20 s), cleared the moment the pilot is under the lid,
because a small lobby's compressed timeline brings the lid down mid-dive: spawning above the lid
meant a gliding insertion was burned at 1.6× from 14 s while still inside the safe radius, and the
no-storm bonus was spent before the first turn. `applyZoneDamage` treats `y > ceil` as outside the
ring and burns it at 1.6× the phase rate, so hovering above the fight stops working the moment the
lid starts coming down. `RingZone` draws the lid: an additive ion sheet plus a bright rim that ease toward the live
radius, centre and ceiling, and the HUD shows `Ceiling N m` with an "above the ion ceiling" warning.

**Kill siphon and camper pings.** A confirmed kill restores 35 % hull, refills the magazine, adds one
secondary round and resets boost (`CombatManager.applyKillSiphon`), so the winner of a duel is not
caught mid-reload by the next arrival. Hulls that have not displaced 4 m in six seconds are flagged
`pinging` in the snapshot; the HUD prints them as an *inertial blip*, which punishes camping by making
it visible instead of by a hidden damage rule.

**AI fill.** `syncBots` keeps a room at eight combatants unless the host turns fill off: the host's
lobby has a toggle, the setting rides in `room.aiFill`, and bots are ordinary room players created
with no connection. `updateBots` flies them inside the same authority tick — nearest-target solve,
orbit at their preferred range, pull back inside 78 % of the ring, hold altitude under the ceiling and
roll one shot per ~1.5 s at 35–80 damage with the same manoeuvre penalty the campaign AI uses. The
solve adds a 90 m penalty to bot targets, so the fill hunts the humans (the mode's point) and only
turns on each other when no human is within that margin — scoring bots *lower* instead let the whole
fill duel itself and left the player untouched, so no AI shot ever reduced the hull. Pressure is
clearance-based and skill-capped: `AI_DIFFICULTIES` (Rookie, Pilot, Ace) is a lobby control next to
AI fill, sent as a room `settings` option and echoed in `publicRoom`, because the room resolves the
fire and a client-side handicap would not touch it. Each preset sets how many AI guns may work one
human at a time (one, two or three — the rest keep closing and pick up the next open slot when a
shooter dies or falls behind), plus an accuracy delta, a damage multiplier and the shot cadence, so
seven bots cannot turn one pilot into a firing squad. `aiGunsPerPilot` then scales that cap by the
lobby, because the fill tops the room up to `AI_FILL_TARGET` combatants: a solo pilot is the only
human for seven bots to chase while a six-pilot lobby shares two, so past 2.5 bots per human the fill
gives up one gun per pilot (Pilot 2 → 1, Ace 3 → 2, Rookie stays at 1) and the same preset reads the
same whether the host flies alone or with friends. The lobby header prints the effective count
("1 gun per pilot") from the fill the room *will* create, since the roster is still human-only before
the launch. A hunter-killer adds exactly one gun on top of that cap rather than ignoring it: with both
Aegis hulls firing through the cap, a Rookie pilot that had survived a minute of quiet went from 71 %
to 0 in five seconds, so the gentlest preset played as the hardest one in the game. `settings.aiDifficulty`
keeps the host's last choice in `drone-combat-settings-v1` and rides in the `create` payload, so Create
room opens on the skill used last. A jink removes up to 80 % of a bot's accuracy, which is what makes a
crossing run pay off: in a solo room (one human, seven bots, so the softened cap) a parked hull dies in
about 95 s on Rookie, 53 s on Pilot and 36 s on Ace, and a 20 m/s orbit in about 136 / 71 / 43 s. Played
in the real client at 60 fps — two humans plus six bots, circling at ~20 m/s under the lid — a Pilot
pilot died at 102 s and an Ace pilot at 51 s, while a Rookie pilot was still flying at 120 s with 35 %
hull (39 % total loss, of which only 290 hull was AI cannon fire).
They
appear through the normal proxy layer, damage the normal health pool, feed the normal kill feed and
count in the normal standings, so nothing downstream needed a bot branch. Three personalities
(scrapper, predator, ace) differ in speed, preferred range and accuracy; a solo human can launch and
get a full match, and the fill shrinks by one for each human who joins.

**Rig: gun ladder plus modules.** `config/rigConfig.js` is the one table and there are two independent
axes, so mixed builds exist. Rarity (Stock, Refined, Military, Apex, Orbital) only names the gun:
`Stock Kinetic Carbine` → `Twin Heavy Bolters` → `Shard Gatling` → `High-Impulse Gauss Rail` →
`Experimental Heavy Ion Array`, absolute profiles merged over the airframe's own weapon rather than
multipliers, so the HUD label always matches how the aircraft shoots. Every crate separately carries
one of four modules and a pilot holds `MODULE_SLOTS = 2`, so two pilots on the same gun rank can fly
different airframes: Weave (+200 hull), Capacitor (boost recharge −25 %), Phase (shield caches heal 450)
and Aegis (one extra life). Hull and lives are recomputed from `baseMaxHealth` plus the module list, not
stacked per crate, so a respawn or a reset restores exactly what the modules describe. Duplicates and a
full airframe pay `DUPLICATE_MODULE_HULL = 150` instead, so a late dive is never wasted.

Authority splits the same way it always has: the room pays hull, lives, the stronger repair and the
module list in the `pickup` broadcast, while `CombatManager.applyRigTier` swaps the gun and
`applyModules` mirrors the boost discount and heal size on the airframe (remembering the airframe's own
recharge on `baseBoostRecharge`). Both are applied optimistically on contact and reconciled from the
room's broadcast, which also carries the authoritative hull — snapshots sync `playerMaxHealth` so a
rigged pilot cannot die client-side before their hull is gone. Modules reset with the match, and a
sliced relay mast installs a Phase Inverter when the pilot has a free slot.

**Relay masts.** `RelayTowers.js` seeds three procedural masts per match (mast, arm, dish, pulsing
beacon, vertical guidance beam) and `useFlightLoop` starts a counter when the local hull is inside
17 m. Holding contact for 1.5 s slices the relay: the client marks the mast dark, applies the Apex rig
locally and sends `hack`. The room owns the one-shot claim (`hackedTowers`), pushes the gun rank to Apex
and installs a Phase Inverter if the airframe has a free module slot, then broadcasts `hack`, which the
HUD prints as "Relay sliced". Unsliced masts are cyan diamonds on the
radar (pinned to the rim when they are out of range), so they are findable without a compass. Like caches this is a casual trust model:
the client detects the skim, the authority decides whether the mast still had a relay to steal.

**Aegis override.** `room.lastDamageAt` feeds a director in the tick: 25 s into the match, if three or
more hulls are alive and either nobody has taken damage for 20 s **or** every survivor is parked beyond
72 % of the ring radius, `spawnHunters` drops two hunter-killers on the storm fringe (ace profile
+8 m/s and +14 % accuracy, 1100 hull) and broadcasts `aegis` with the reason — `TARGET STAGNATION
DETECTED` or `RIM CAMP DETECTED`. The HUD prints it as "Aegis override" and the feed logs it. 45 s
cooldown, and hunters are ordinary room players so they can be shot down like anyone else.

**Debrief salvage.** `matchEnd` standings carry `clean` (never took zone or ceiling damage).
`useGameShell` pays placement + 25 per kill + a 200 no-storm bonus and passes the itemised breakdown to
the result screen, which prints Placement / Kill / No-storm / Total salvage instead of one payout. A
win with a clean sheet also unlocks the `STRATOSPHERIC GHOST` title, stored on the profile
(`titles`/`title`, normalised so duplicates and junk are dropped) and announced on the debrief.

**Nanite caches.** `LootManager.js` seeds 18 cache positions from the match id, samples the local
terrain (plus four neighbours) and floats a colored core, two rotating rings and a vertical beam
34 m above the high point. The layout is bit-identical on every client without shipping positions
over the wire. The room authority accepts the first `pickup` for each cache id (700 ms per-pilot
cooldown)
and broadcasts the claim; `applyNaniteCache` applies shield `+300`, an immediate full boost or a
full magazine plus two secondary rounds. A cache is hidden locally on claim and removed for every
other pilot by the broadcast. This is a casual trust model: the client detects contact, the room
authority owns the one-shot claim and shield result.

**Second drops.** A first kill used to end a two-pilot room and park the loser on the spectator
camera. When a match starts with four or fewer pilots, every pilot gets `RESPAWN_LIVES` (two). An
elimination spends one, announces `respawnIn: 8`, and skips `finishMatch` — a pending second drop
still counts as being in the match. Eight seconds later the room revives the pilot at 70 % hull in
`insertionAltitude(zone)` — under the current lid and inside the live ring
(`Math.sqrt(random) * radius * 0.7` keeps the entry point evenly spread) — and broadcasts `respawn`; the flight loop clears `isPlayerDead` via `CombatManager.revivePlayer` and snaps
the physics body to the announced point so the next state packet does not drag everyone's copy of that
pilot across the map. Leaving the room sets `gone`, so a forfeit is never re-dropped. A 20-pilot room
keeps the single life.

**Zone pacing.** `ZONE_PHASES` is the 32-pilot timeline; `zonePhasesFor(pilotCount)` scales every
window by 0.5 (≤4 pilots), 0.7 (≤8), 0.85 (≤16) or 1.0, leaving the radius fractions untouched. A duel
therefore resolves in 2:15 with the final vortex at 35 m, while a full room still takes 4:30.

**Supply drops.** At 25 %, 55 % and 80 % of the match (two drops for rooms of four or fewer) the room
announces `supplyDrop` with a position drawn inside the live ring. Every client builds that crate
locally with `LootManager.spawnDrop` — same geometry pool as a seeded cache, scaled 1.4× — and the
claim is the existing `pickup` message, so a drop costs one small packet rather than a second loot
system. The HUD shows an amber banner until it is claimed or 8 s pass; the feed logs the deployment.

**Vulture wreckage.** Every elimination also broadcasts a `supplyDrop` with `wreck: true` at the
death point, clamped below the current ceiling. It is the same crate path — a client-side
`spawnDrop`, an existing `pickup` claim — so the winner can scoop the loser's scrap by flying through
the plume rather than stopping to hover over the ground. Wrecks are logged in the feed as `SIPHON` and
never raise the supply banner.

**Client.** `BattleRoyaleClient` keeps one relay session across the home→session transition;
`useBattleRoyale` subscribes for lobby/room/zone/feed/result state. `useWorld` builds `RingZone` and
one low-LOD proxy per opponent before `applyCsmToScene`; `CombatManager` accepts those proxies as
remote targets, so the existing sticky lock, lead solver, bolts, missiles, flak and radar work
unchanged. Remote hits call `onRemoteHit` → `hit`; the authority validates and caps the damage
and broadcasts it. Hit validation is shallow on purpose because the host is a peer, not a server:
the target must be inside `HIT_RANGE` (700 m, longer than the 660 m reach of a full-life torpedo)
of the attacker's last state packet, and each pilot's outgoing hit damage is metered by a token
bucket (`HIT_BUDGET_BURST` 900, `HIT_BUDGET_PER_SECOND` 320). A full Ion Array (200 dps), an
OVERCHARGE window and a complete secondary rack all fit inside the bucket; a 20-packet burst of
120 damage is cut to 7 × 120 and refills 320 damage per second. The coop `enemyHit` path shares the
same range and budget. Local collision and map hazards call `onSelfDamage`; incoming network damage calls
`applyNetworkDamage` and disables the normal 3 s respawn. `useFlightLoop` streams the local transform, updates the ring/proxies/cache
pulses from snapshots, mirrors kills, and switches the chase camera to a slow orbit around the nearest
surviving pilot after elimination. The orbit reads its focus from that pilot's proxy mesh rather than
the raw room packet — the proxy has already eased the 15 Hz snapshots to render rate, so the shot no
longer steps a few metres every packet and no longer frames a point ahead of the hull on screen — and
it pulls in along the sightline when terrain crosses it, with a floor clamp, exactly like the chase
camera. ArrowLeft/ArrowRight cycle the target while the compact death panel names the pilot being
watched. `matchEnd` waits until at most one pilot is alive, then banks the
placement payout and mounts `BattleRoyaleResultScreen`.

**Campaign timeline.** `campaignTimeline.js` maps the chapter order from
`game/narrative/campaignChapters.js` onto the map catalog; `MAPS` array order is not story order.
The Launch tab renders act dividers and operation nodes with threat, arena, 0–5 pips and lock copy.
An arena is unlocked when it is first in the route, DEV is active, the save already has progress on
it, or the previous chapter is at 5/5. Both the disabled node and `handleSelectMap` enforce the rule.

Earlier passes (WebSocket relay, since removed): two muted headless Chrome instances created/joined
room `AW2EW` with `ALIVE 2/2` and exchanged laser hits; a three-pilot room spawned at Y=320, announced
a cache claim in both browsers, waited for the second elimination before `matchEnd`, and cycled the
spectator camera between survivors. Timeline checks with `campaign.verdant = 5` enabled Canyon and
left Dust locked; adding `canyon = 5` unlocked Dust.

Peer-to-peer pass (2026-12-06): `dist/` was served by `python3 -m http.server` with no relay, no Vite
and nothing on 8787. Two clean Chrome profiles opened the page, one pressed **Create room** and hosted
`L5N5D` (later `FPZJ7`, `DQYHA`, `ZTWJJ`, `CYDDJ`), the other typed the code and pressed **Join**;
both reported `2/32 LINKED` and no console errors. Pressing **Launch** delivered the same
`matchStart` roster to both, and both HUDs reached `ALIVE 2/2` once their worlds finished mounting
(software WebGL takes several seconds). Instrumented runs confirmed the chain
`[host self out] snapshot → [client snapshot] 2 → hook state 2/2 → HUD 2/2`. Production build passes
with the peer transport.

Not yet implemented from the field design: reconnect/room rejoin after a refresh, weapon-pod
railgun/flak loot, salvage orbs, and 32-pilot load validation. Distance-banded snapshots shipped
2026-12-15 as a shared packet whose transforms drop cadence with distance to the nearest opponent
(a 4-pilot harness measured 1,296–1,439 bytes against 1,709 for the old full-transform form, with
the client merge keeping every living proxy finite); the banding is per pilot, not per receiver, so
the relay still publishes one packet per tick.

### 4.19 App lifecycle & deterministic teardown

`useGameShell` owns the top-level lifecycle and refuses illegal transitions:

| From | Allowed next states |
| --- | --- |
| `MENU` | `HANGAR`, `PLAYING` |
| `HANGAR` | `MENU`, `PLAYING` |
| `PLAYING` | `PAUSED`, `GAME_OVER`, `MENU` |
| `PAUSED` | `PLAYING`, `MENU`, `GAME_OVER` |
| `GAME_OVER` | `MENU`, `HANGAR`, `PLAYING` |

- **World ownership:** `App` renders `GameSession` only for `PLAYING`/`PAUSED`, keyed by `run.id`.
  `GameSession` owns `useWorld`, `useFlightLoop`, the HUD and the pause menu. MENU/HANGAR/GAME_OVER
  therefore unmount the canvas and every effect: render loop, input listeners, physics, audio and
  module atmospheres are gone. There is no menu backdrop render.
- **Launch / level switch:** `handleDeploy` increments a run sequence, stores
  `{id, mode, level, brMatchId}`, resets all HUD telemetry, then transitions to PLAYING. The new key
  mounts a fresh world; the flight loop starts Wave 1 / endless wave 1 with a new `00:00.00` timer.
  Restart, retry, next level and map launch all use this path. Battle Royale enters through the same
  path when the relay's `matchStart` arrives; its map comes from the room, not the campaign gate, and
  its run has no restart action. Selecting a map or airframe while at home only changes the next
  run's configuration.
- **Pause:** Esc or the HUD pause button enters PAUSED. The world stays mounted but the loop returns
  before physics/rendering, and `useWorld` drops new key/mouse input. Resume continues the same run;
  Restart and Abandon leave PAUSED through teardown. Resume exists only inside this menu.
- **Debrief:** `endRun` records the payout/record, clears the campaign run and transitions to
  `GAME_OVER`, unmounting the world before `LevelResultScreen` appears. Its actions are next level,
  retry and command; none resumes the finished simulation.
- **Sandbox removal:** the old free-flight mode, its home card and `startSandbox` API were removed.
  Home now offers Campaign and Endless; the primary action reads `LAUNCH`.
- **Home navigation:** the header has no Return/Resume button. The tabs are Launch, Royale, Shop,
  Garage, Intel, Awards and Settings, with guest account onboarding directly below the header.
  Campaign launches open the pre-mission dossier first; Endless and the Royale room launch start
  immediately. The Launch tab's arena picker is a story-ordered timeline, not a free catalog.
- **Achievements:** 14 one-time awards, adding Exterminator (100 kills), Veteran (25 missions),
  Squadron Builder (4 airframes), Overclocked (module level 5), Arena Tour (clear 3 arenas), Boss
  Breaker (clear level 5) and Marathon (5-minute Endless run).
- **Favicon:** `public/vector3.svg` is the cyan Vector³ cube with an amber V, linked by `index.html`.

Verified 2026-12-06 (lifecycle): in headless Chrome the home screen had zero canvases, zero HUD
roots, zero animation-frame calls and no audio context; it had no Return, Resume or Sandbox action,
and the guest card opened the account modal. Launching mounted exactly one canvas/HUD with a
`00:00.12` clock. Esc paused with Resume, the clock froze at `00:00.22`, Resume advanced it, and
Restart disconnected the old canvas, mounted one new canvas and reset the clock to `00:00.13`.
Abandon returned to a canvas-free home. Seeding level 2 and launching it created one new world, read
`Level 2`, and reset the clock to `00:00.20`. No runtime exceptions or console errors. The pure
achievement predicate test unlocked all seven new awards exactly once; build passes.

Verified again 2026-12-06 (narrative Phase 4): the menu still had zero canvases and no
Return/Resume text; the tabs read Launch/Royale/Shop/Garage/Intel/Awards/Settings. The Launch button
opened the dossier for OP: WAKE-UP CALL with objective, hazards, Anvil transcript and `AEGIS-01`
Dreadnought target, still with zero canvases; Abort returned to the menu. Deploy mounted the
canvas and removed the home screen. Seeding `campaign {verdant:1, canyon:5, dust:1, jungle:2}` and
reloading showed `4/10` ops, ECHO-9/Kestrel/Halcyon dossiers, `COLOSSUS — DREADNOUGHT DOWN`, the
four cleared intercepts and locked hints for the rest; the Canyon Desert level-5 dossier showed
OP: REDLINE GORGE and `AEGIS-02 "COLOSSUS"`. Screenshots reviewed at 1280×900.

---

### 4.20 Airframe roster, Scrap economy and shields (2026-12-07)

**Roster.** `src/game/airframes.js` is the single design sheet; `dronesConfig.js` is now only an
engine adapter. Seven chassis, each bought once with Scrap and gated on clearing an operation:

| Airframe | Class | Cost | Unlock | Ability (F) | Secondary |
|---|---|---|---|---|---|
| STRAY-01 "Vagrant" | Multi-role scrapper | 0 | Starter | Overcharge Capacitor (instant reload, +35 % fire rate, 5 s / 22 s) | Micro |
| TRNT-06 "Tempest" | Close-quarters brawler | 3,500 | Clear OP 01 | Static Radial Pulse (deflects bolts, 25 m stun / 18 s) | Flak |
| NX-22 "Kestrel Talon" | Speed interceptor | 6,500 | Clear OP 02 | Kinetic Warp Dash (65 m blink / 14 s) | Swarm |
| HVK-08 "Ironclad" | Heavy gunship | 9,200 | Clear OP 04 | Hard-Light Riot Aegis (80 % damage cut, 6 s / 28 s) | Torpedo |
| SPCTR-04 "Nightshade" | Stealth E-war | 13,500 | Clear OP 05 | Thermal Cloak Ghost (5.5 s, does not break on fire / 24 s) | EMP |
| ZEPH-99 "Archon" | Siege sniper | 18,000 | Clear OP 07 | Chronos Time-Dilation (hostiles at 40 % for 3.5 s / 30 s) | Torpedo |
| AEGIS-X "Ascendant" | Orbital apex | 32,000 | Clear OP 10 | Singularity Well (30 m vortex, 400 damage / 35 s) | Swarm |

`airframeUnlocked` compares the chapter for the frame's `requiredOp` against `profile.campaign`;
`buyDrone` and `equipDrone` enforce it, and the shop renders `CLEAR OP: … TO UNLOCK` plus a disabled
button. Older catalog saves are remapped by `LEGACY_AIRFRAME_IDS` on load.

**Economy.** The wallet key is `profile.scrap`; `normalizeProfile` migrates `coins` and the UI shows
`Cog`/Scrap everywhere. Level clears pay 1,500 / 1,800 / 2,000 / 2,200 with a 300 boss bounty on
level 5 (1,500–2,500 total; OP 01 level 1 is the tutorial at 1,500). Kills pay 20 + 10×level,
achievements pay ×4 their old values, garage modules cost 480/880/1,440/2,160/3,120, paints cost
1,200–2,200. Balance anchoring for weapons and flight lives in `dronesConfig.js`: bolts carry 30 % of
the sheet's per-shot damage, speed is 0.6× the sheet's m/s, and the derived thrust reproduces each
sheet cruise speed. The Vagrant therefore matches the retired starter's 125 DPS / 22.8 m/s.

**Shields.** Hull and shields are separate pools. `CombatManager.damagePlayer()` absorbs into the
shield first and puts the remainder on the hull; all bolt, hazard and collision paths use it, and
`shieldRegen` ticks toward max after 6 s without contact. Respawning/reset restores both pools.
The HUD draws a cyan `SHIELDS` bar under `HULL INTEGRITY` when the frame has one. Battle Royale
rooms still own hull and call `applyNetworkDamage`, so shields are campaign-only there.

**Shield balance (2026-12-08).** The first pass was too strong: a Vagrant carried 800 shields that
refilled at 120/s, so 4 s of quiet restored a nearly full second health bar and the run effectively
never left full HP. Shields are now a fast-breaking buffer of 120–300 points (about a sixth of each
frame's hull, with the shield-leaning Archon the outlier at 200 over a 750 hull) that trickles back at 2.5 %
of the pool per second once 6 s pass without contact — roughly 25–35 s for a full recharge — while
hull damage taken after the shield breaks stays permanent. `SHIELD_REGEN_DELAY` moved 4 → 6 s and
`REFERENCE_SURVIVABILITY` 3600 → 2500 (the new Ironclad ceiling) so the garage armour bars keep
their range.

**Passives.** Only the Tempest's boost refund is simulated (`physics.refundBoost`, driven by the
kill counter in `AbilityManager.update`) and only that one is rendered in the shop. The other
passive lines in `airframes.js` are design copy for mechanics the engine does not have yet (radar
detection radius, camera shake, shield-piercing, altitude drag).

Verified 2026-12-07 with `vite build`, a 40-plus-check Node harness (roster/derived flight, economy band,
migration, unlock gates, purchase/equip refusal, all seven ability triggers and cleanup, warp
distance, Tempest refund) and muted headless Chrome: the shop rendered 7 cards with 3,500–32,000
costs and the Tempest lock line at a fresh save; a seeded all-cleared save launched Verdant level 5
in the Ascendant and the HUD read `1500 / 1500`, `SHIELDS 100%` and `SINGULARITY WELL READY`; `F`
flipped the chip to ACTIVE with zero console errors. Not hand-flown: shield absorption over a real
enemy burst, regen timing, each ability in a live fight and the per-frame flight feel.

## 5. Known defects & fidelity gaps

### 5.1 Fixed in the 2026-11-30/12-01 passes (Phase 0 + map migrations)

- Hull HUD renders `ceil(health / maxHealth * 100)%` and colours red at ≤ 40 % of max, not at 40 HP.
- Default arena is a migrated map (canyon in the Phase 0 pass; now verdant after its migration).
- Verdant no longer emits snow.
- Projectiles query terrain height; bolts stop at hill surfaces instead of `y = 0.1`.
- Every scene rebuild disposes the scene graph, map module, renderer and WebGL context.
- `types.js` contract and factory defaults match `{entries, colliders}`.
- Chase camera ray-tests prop colliders as well as terrain and pulls in front of rocks instead of
  clipping through them (confirmed live: loop runs against 1,034 canyon colliders).
- Audio removed from the runtime entirely (no `AudioContext`, no UI, no engine calls);
  `EngineSound.js` retained for the re-add.
- Instanced props now compute a bounding sphere from local geometry + instance matrices; the old
  world-space geometry bounds were transformed twice, which culled single-instance meshes (the
  henge and the great oak were invisible).
- Spawn beacon is a slim 55 m beam (0.7 m base, 0.28 opacity) that fades out linearly between 22 m
  and 70 m from the pad, so it no longer washes out the camera at takeoff.
- Tactical map now projects real world coordinates at the active arena scale, with a heading arrow,
  live hostile pips and the landing pad. The fake biome rectangles are gone, and the overlay is
  portalled out of the left panel so it centers over the viewport.
- Volcanic migrated: 800² obsidian heightfield, ~220 instanced crag colliders, a textured lava
  ribbon and 49 hazard zones following its carved channel. The ash sky sets `hasClouds: false`,
  and the legacy obsidian/lava generators were removed from `App.jsx`.
- Jungle migrated: 800² moss heightfield, 700 instanced teal/violet emissive trees clustered by
  canopy-density noise, an elder-tree clearing and a 6-shard crystal spire (1,408 colliders). Two
  tinted firefly fields are owned by the module atmosphere, and `generateGlowingJungle` is gone from
  `App.jsx`.
- Cyber migrated: 800² city floor, ~160 instanced blocks with a procedural neon window atlas
  (albedo + emissive), shared roof caps, glowing parapets, ~25 rooftop pads, and a 170 m mega-tower
  with corner strips, halo and antenna (~440 multi-sphere colliders, verified by pushing the drone
  out of a building sphere). The legacy `generateCyberBuildings` function is gone.
- Storm rebuilt (2026-12-06): the old Canyon-derived wet gorge, four buttes and 62 m monolith are
  gone. The arena is now a raised storm plateau with a +43 m ridge over a south-west basin, a masked
  spawn pad at y=0, three lightning-harvester masts, six turbines, a radar dish, five bunkers, 190
  crags and 85 sheared slabs (392 colliders). Rain, the low cloud deck and lightning still live in
  the module atmosphere; the module exposes a 0–1 `flash` value that `useFlightLoop` turns into the
  exposure kick (verified peak exposure 1.77, back to 1.30). The legacy `generateCanyonWalls`
  function and the global lightning system are gone.
- Flooded migrated: 800² drowned-basin heightfield with five raised islands and a 920 m water plane
  at y=2.2. ~110 instanced city blocks (372–382 colliders, layout varies per load), warning lights,
  antennas and a twin-tower skybridge landmark. Rain, mist and the animated water belong to the
  module; the legacy `generateFloodedBuildings` function and hardcoded 400 m water plane are gone.
- Orbital migrated: a 390 m octagonal deck (360 m play radius) with a generated panel/hazard atlas,
  20 perimeter truss towers, six solar arrays, eight habitat modules, a 92 m control tower and 30
  cargo crates (180 colliders). Stars and a procedural planet are module-owned; `gravityScale` stays
  at the documented 0.35 low-gravity value. The legacy `generateStationModules` function, flat ground
  plane and global star field are gone.
- All ten arenas now come from `registry.js`; `useWorld.js` has no biome-specific generation, no flat
  400² plane, no `propType`/`hasWater`/`skyboxStars` branches, and no `pbrTextures` fallback.
- Enemy placement no longer hardcodes positions near origin: initial spawns and respawns use a
  120–220 m ring around the player at terrain +15, biased inward near the edge and clamped inside
  `arenaRadius − 40`.
- Collision damage now runs through the combat health pool: `DronePhysics` reports the strongest
  surface-normal impact speed each frame, and `CombatManager` charges
  `round((speed − 8) × 6)` above an 8 m/s threshold. A live 9.48 m/s landing impact dealt 9 damage;
  sub-threshold impacts left health unchanged.
- Damage direction is now reported for bolts, collisions and hazards: `DronePhysics` also returns
  the normal of the peak impact, `CombatManager` converts every hit into a heading-relative
  `{ kind, amount, angle }`, and the HUD draws a red arc on the hit side with a text label. Floor
  slams and hazards have no horizontal side; they show a pulsing ring instead.
- Fixed a mirrored hit-side bug: with the nose on local `+Z`, the pilot's right is local `-X`, not
  `+X`. Damage arcs, labels, the heading-up radar and the tactical map now all agree with the chase
  camera (before this, a hit on the screen-left showed its arc on the right, and radar contacts
  ahead appeared below the player).
- Projectile meshes no longer dispose the shared bolt geometry on every impact; the two bolt
  geometries/materials are shared and released once in `CombatManager.dispose()`.
- Hazard damage is relative to the local ground height (within 6 m of the channel floor) rather than
  absolute `y < 4`, so lava threatens low flight on a heightfield without damaging high passes.
- HUD damage flash now clears after 200 ms: the timer is no longer cancelled when the one-frame
  damage flag drops, which previously left the red overlay stuck on after any hit.
- Lighting/VFX pass (all 10 maps): per-map sun angle/intensity/colour, hemisphere sky/ground bounce,
  ACES exposure and a procedural PMREM sky environment. The sun's shadow frustum became a 2048²
  ±110 m box recentred on the drone every frame (since replaced by cascaded shadow maps, 2026-12-02);
  before this, three.js's default 10 m shadow camera meant only the spawn point cast visible shadows
  on an 800 m map.
- Weather particles now use soft canvas sprites with screen-space sizes and follow the player in a
  wrapping local box. Previously they were square `PointsMaterial`s pinned to the origin, and nearby
  flakes/rain specks ballooned into full-screen blobs.
- Clouds are soft puffs in a fixed altitude band that follow the player horizontally; star fields
  follow the camera; storm lightning adds a physical point-light flash plus a brief exposure kick
  (verified: flash peak exposure 1.77, back to 1.30 afterwards).
- Volcanic's atmosphere owns four flickering lava-glow point lights; its module contract now receives
  `getHeightAt` for ground-anchored effects.
- Arctic ground roughness raised 0.25 → 0.55 to remove a large sun specular hotspot; orbital deck and
  station modules de-metalled enough to pick up diffuse light instead of rendering black.
- World-look pass (2026-12-01): the sky dome is now a shader with a sun disc/halo aligned to
  `sunPosition`, a horizon band that brightens under the sun, and a below-horizon ground haze; it is
  camera-centred on all three axes (previously X/Z only, y=0). Terrain gained slope splatting, macro
  noise, optional strata bands and drifting cloud shadows, and arctic/dust moved off flat-colour
  heightfields onto procedurally textured PBR ground with slope vertex colours. Canyon and verdant
  gained stacked valley-mist sheets. Verified: `npm run build` passes; headless Chrome shows no
  console errors on verdant, canyon, dust, arctic, flooded and volcanic; a temporary `sun-test.html`
  render confirmed the disc/halo, and a temporary spawn over the chasm confirmed strata and mist.
- Canyon river (2026-12-01): a carved-floor river ribbon with vertex depth tint, two scrolling
  ripple normal maps, animated foam banks and a per-frame update in the module atmosphere. Module
  atmospheres are now actually disposed on teardown — `useWorld` calls `activeMapBuilt.atmosphere.dispose()`
  before the scene sweep, which previously left module-owned textures (the river's second normal map,
  flooded's water normal, etc.) to be collected only when the WebGL context was lost.
- Ground clutter (2026-12-02): a player-wrapped instanced pool (2 400 instances, 72 m square) of
  tufts, pebbles, snow drifts and obsidian shards, clustered and edge-faded, snapped to
  `getHeightAt` every 3 m of travel at ~0.8 ms. Eight heightfield maps opt in with `clutter: '<kind>'`;
  cyber and orbital stay clear. Verified at 6 m over canyon (dense gravel to mid-ground with a soft
  fade) and verdant (clumped grass tufts); no colliders were added, so flight physics is untouched.
- Motion smear (2026-12-02): `MotionBlurShader` inserted between GTAO and bloom — 8-tap camera
  pan (from the previous frame's view-projection) plus an airspeed radial term, clamped to 1.1 % of
  screen. Verified sharp at rest and streaking during a hard turn; no depth buffer required, so the
  4× MSAA composer target is unchanged.
- Height fog + camera shake (2026-12-02): fog density now scales with the drone's altitude (full
  below 6 m, floored at 8 % around 150 m) so verdant at 47 m reads as forest instead of milk while
  low flight keeps its haze; the dust storm pulse multiplies on top. Firing/damage/collision feed a
  decaying rotational shake applied after the yaw-only look-at. Verified with screenshots at 22 m
  and 47 m on verdant and a clean firing pass; the shake itself is a feel effect and was not judged
  in stills.
- AO + lens pass (2026-12-02): `GTAOPass` at half resolution (radius 1.8 m, 16 samples, blend 0.9)
  grounds rock contacts, prop bases and drone joints; the final `ShaderPass` adds boost radial smear,
  corner fringing, a restrained split tone, grain and the existing vignette. Verified: AO on/off
  changes 1.2 % of pixels by more than 6/255 with no haloing on the orbital deck, jungle canopy or
  canyon rocks; all 10 arenas load with zero console errors; AO costs ~2.0 ms/frame at 1440×900
  (down from ~3.9 ms at full resolution) and the complete chain ~5.9 ms.
- Post-processing pass (2026-12-02): `EffectComposer` + `RenderPass` + `UnrealBloomPass` +
  `OutputPass` + a boost speed vignette replace the direct render, on a half-float 4× MSAA target
  so bloom thresholds on linear HDR without losing antialiasing. Verified with pinned-camera
  captures: bloom changes ≤ 2/255 across 99.99 % of the terrain region, the beacon column and
  neon facades glow, the canyon river and mist stay untouched, the vignette uniform reads 0.50
  under boost and 0 after release, eight arena switches leave one canvas with no errors, and the
  chain costs 0.3–0.45 ms/frame at 1440×900 on an Apple M5.
- Terrain shader pruning (2026-12-02): the slope-splat, macro-noise, strata and cloud-shadow layers
  are now `#define`-gated and compile out when a material does not use them, which removed the
  three noise fields and three extra texture fetches that prop rocks and cyber's city floor were
  paying for zero effect. At 4K with post off, cyber's full patch went from 3.51 ms to 3.21 ms —
  identical to its shader-off baseline — while canyon keeps the complete look at 3.88 ms. Valley
  mist costs ≈ 0.8 ms/frame at 4K (0.2 ms at 1080p) and the canyon river ≈ 0.5 ms at 4K
  (0.12 ms at 1080p); both were left alone because the saving is inside measurement noise at
  play resolution and either change would trade away visible atmosphere.
- HUD UI pass (2026-12-01): the compass is a real tick tape instead of a static label strip, the
  radar's 70 px pip space is centred in its 140 px container (was 2 px off), the camera chip shows
  the live `CHASE`/`FPV` mode, the arena name replaces the fake `LEVEL 1` badge, the hull readout
  shows points and a status band, and the panels were restyled around shared HUD classes with a
  responsive tactical map, photo-mode badge and respawn card. Custom HUD CSS was also moved into
  `@layer components`: unlayered rules outrank Tailwind utilities, which had knocked the right-side
  panels out of their absolute positions in the first build of this pass.

- Triplanar terrain (2026-12-02): the nine heightfields now project their detail albedo, roughness
  and normal map along all three world axes, blended by the world normal (`TERRAIN_TRIPLANAR`).
  Canyon's 75 m walls were the test case: a fog-off A/B at one pinned pose with the define toggled on
  the live material turned vertical texture smearing into isotropic rock grain, while flats resolved
  to the old XZ lookup. The splat set and every prop material stay planar. Measured on the terrain
  pass with `EXT_disjoint_timer_query_webgl2` at 1920×1080: 3.08 ms with the layer off vs 3.00 ms on
  (means of three alternating samples, run-to-run noise ±0.4–0.8 ms), so the cost is not measurable
  at play resolution.

- Cascaded shadow maps (2026-12-02): `CSM` replaces the single ±110 m sun frustum with three 2048²
  cascades to 500 m (breaks ≈84/181/500 m). Every lit material is opted in by `applyCsmToScene`, which
  composes CSM's `onBeforeCompile` with the terrain patch instead of clobbering it, and the per-map sun
  colour is applied to the three cascade lights. Verified: at the same pinned canyon pose the sunlit
  brightness is unchanged (median luminance 72.9 vs 73.8 before CSM) while shadowed minimums drop
  (P05 1.3 vs 4.6), 39.8 % of pixels differ with shadow casting toggled at runtime, and no shadow
  acne appeared on the arctic snow. A temporary low-sun canyon setting (`sunPosition` elevation ≈10°)
  produced long boulder shadows across the mesa, then was reverted. Shadow casting costs 1.0–1.5 ms in
  that pinned view (2.4–3.3 ms total vs 1.0–1.7 ms with shadows disabled), which overlaps the pre-CSM
  2.5–3.5 ms range, so no regression was measurable at 1080p. All 10 arenas load with zero console
  errors and one canvas.

- Black prop rocks (2026-12-02): `createTerrainMaterial` always set `vertexColors: true`, but the
  icosahedron prop geometry has no `color` attribute, so the shader multiplied the albedo by a default
  black and every canyon/storm rock, butte and the monolith rendered as a silhouette (their cast
  shadows were invisible against themselves). `createTerrainMaterial` now takes a `vertexColors`
  option, and canyon's two prop materials plus storm's three pass `false`; heightfields keep the
  slope colours. Verified in the pinned canyon pose: the scattered rocks now show lit rock texture and
  cast shadows on the mesa, the far 150 m view reads as a boulder field, storm's crags are grey rock
  instead of black cut-outs, and the terrain's slope/depth colours are unchanged. All 10 arenas load
  with zero console errors.

- Golden-hour Canyon preset (2026-12-02): the canyon sun now sits ≈11° above the horizon at the same
  azimuth, dimmer and redder (`#ffa96b`, 2.4), with the fill pulled back (`ambientLight 0.75 → 0.5`,
  `environmentIntensity 0.5 → 0.35`, `exposure 1.15 → 1.12`), a larger sun disc and warmer
  sky/fog/cloud/mist tints. First pass kept the old 0.75 fill and the long shadows were barely
  readable against the bright sand; the contrast pass made them obvious. Verified from the mesa at
  25 m and 60 m and from the spawn: rocks now cast long, soft, attached shadows across the sand with
  no acne or peter-panning at the grazing angle, the chasm stays readable rather than black, and all
  10 arenas load with zero console errors.

- Bolt lights and muzzle flash (2026-12-03, Phase 6 B): three pooled `PointLight`s are assigned to
  the muzzle flash and the nearest bolts in flight, and every shot spawns a 0.14 m cool-white flash
  ball at the nose plus a glow on both front arms. First pass failed visibly: a warm white (2.4, 2.1,
  1.7) triple blown through ACES read as a plain white disc, and the muzzle light at 9 intensity with
  an 18 m range painted a green pool across the orange canyon sand (cyan light over orange terrain).
  The shipped values are cool white (1.9, 2.2, 2.5), intensity 6, range 10, and the growth capped at
  0.7 → 1.7. Verified by holding the flash on Canyon and Verdant (ball at the nose, both front mounts
  lit, bolts' cyan/red pools visible on the sand at 0.9 m altitude) and by a CDP screencast of a live
  shot: the flash is present at +20 ms and gone by +70 ms. 7 arenas load with zero console errors.

- Two-stage bolts (2026-12-03, Phase 6 B): each bolt is now a merged core / plasma shell / spark
  geometry drawn by one premultiplied shader material per team, still one draw call per projectile.
  First passes failed visibly: additive blending against the golden-hour sky washed the white core
  across the whole tube (bolt read as a white blob with no colour), and an 0.08 m core with a 2.6×
  shell left no coloured band at chase distance. The shipped split is 0.045 m core against a 4× shell,
  with the core at 1.8/2.4× and a premultiplied shell at `(0.35 + rim × 0.5) × tip`. Verified frozen at 5–20 m
  against bright sky: white core stripe, cyan/red shell band, trailing spark streaks; live player fire
  on Canyon and Verdant; 18 sparks all animate; 7 arenas load with zero console errors.

- Swept projectiles and impact decals (2026-12-03, Phase 2 item 3 + Phase 6 B): bolts resolve
  against the segment crossed this frame (terrain at 0.8 m steps then bisected, prop spheres, enemy
  4.5 m, player 2.0 m), earliest contact first, and bolt meshes are pooled per team. Terrain impacts
  leave a pooled 3×3 scorch patch (24 slots, 1.5–2.6 m, 3 s, hot orange → char); prop, shield and
  hull hits leave a 0.22 s flare. Verified: a vertical sweep stopped at ground + 0.1 m with an up
  normal; a horizontal sweep into rising terrain hit at the crossing an endpoint test would miss; a
  prop sweep hit at radius + 0.05 m; an enemy sweep hit on the approach side; 30 rapid shots reused
  one pooled bolt mesh with one bolt left in the scene. Decals checked on Canyon at 0.2 / 1.7 / 4 s
  (ember, charred patch, gone), zero console errors; nine height samples per impact are inside the
  frame budget. First delivery snapped every patch vertex to the ground, which folded the patch into
  vertical walls that read as hard black bars; the shipped version lifts the whole flat patch clear
  of the highest sampled ground instead.

- Diegetic visor (2026-12-03, Phase 6 D): lens projection in the grade pass (barrel removed
  2026-12-06), FLIR and green NVG
  sensor modes on `V` (FLIR material-swaps emissive/thermal meshes to unlit white), a DOM damage
  glitch on the existing 200 ms flash, and an in-world lead pipper that solves the same 24°/115 m
  assist cone with measured enemy velocity. First FLIR pass mapped luminance, so lit sand sat in the
  amber band; retuned to a whiteness metric with a tighter ramp, and the material test now requires
  a non-black emissive (testing `emissiveIntensity` alone whitened the terrain, since it defaults to
  1). Verified: `V` cycles 0 → 1 → 2 → 0 with zero console errors, the white swap is fully restored
  on exit (0 white meshes when off), canyon sand reads (4, 8, 21) while the enemy and beacon sit at
  white-hot, the pipper appears for a pinned enemy 30 m ahead, and the glitch overlay appears within
  one frame of a real enemy hit. Also dropped the player shield dome from 4.2 to 3.2 m so a close
  chase camera is no longer white-washed by its own hit ripple.

- Surface reactions (2026-12-03, Phase 6 C): rotor downwash (84-slot point pool, < 5 m and
  throttle-gated), pooled foam wakes behind an optional atmosphere `wakeAt` hook on canyon and
  flooded, canopy wind deflection on jungle/verdant with a drone gust, and a masked screen-space
  heat haze over the volcanic lava channel. First passes failed visibly: the downwash colour was the
  same value as the sand (invisible) and the puffs read as soap bubbles up close (fixed with lighter
  per-map colours, smaller puffs and an angular wobble on the sprite falloff). Verified with pinned
  hovers and on/off captures as described in §4.12; ten arenas load with zero console errors.

- Shield ripples and multi-part enemy death (2026-12-03, Phase 6 B): any target hit spawns a pooled
  hex shield flash (eight billboarded quads, one draw call, 0.35 s, cyan on the player hull / red on
  an enemy), and kills break into six pooled hull shards (spin, gravity, terrain stop, 4 s) plus four
  soft smoke puffs. The kill burst's points got a soft sprite because they read as orange squares at
  chase distance. Verified on Canyon: ripples on both an enemy hit and a player hit 2 m from the
  hull, shards burst and all six rest by 2.6 s, pool hidden after 4 s, no console errors. Also fixed
  a segment/sphere bug found in this QA: a sphere behind the bolt clamped a negative entry time to 0
  and swallowed shots at the segment start; a 12 m shot at a 20 HP enemy now records the kill.

- Hero drone (2026-12-03, Phase 6 A): procedural carbon weave plus a define-gated fresnel edge-wear
  term on the chassis, throttle-faded rotor blur discs with baked tip rings, per-motor heat glow that
  only blooms once actually hot, nav/strobe LEDs with no lights, nacelle pivots for arm flex and a
  velocity-tracking nose gimbal. Verified on Canyon and Verdant at rest, hover and boost: no purple
  motor rings, no blur at idle, amber motor glow at high throttle, red/green tips and the dim strobe
  reading correctly; the 4-, 6- and 8-rotor builds each produce the right number of blur discs and
  heat discs plus one gimbal and two LEDs; flex reached its ±0.09 clamp in a hard turn and the gimbal
  pitched −0.28 while descending; all 10 arenas load with zero console errors.

- Hostile AI FSM (2026-12-05, Phase 2 item 2): replaced the single distance branch with
  `PATROL → SEARCH → CHASE → ATTACK → EVADE`, a throttled terrain + collider sight test, obstacle
  steering with a hard prop push-out, terrain-following patrol altitude, arena clamping and a
  clamped pitch/bank. Verified with a Node harness driving the real manager: out-of-range hostiles
  stayed on `PATROL` at terrain +15; clear LOS entered `CHASE` and closed to `ATTACK` (≈38 m band);
  an 80 m ridge or a prop sphere blocked detection; lost contact entered `SEARCH` and timed out to
  `PATROL` after 6 s; low health entered `EVADE`, opened 21 m in 1.5 s and returned to `CHASE` with
  the 7 s cooldown; a prop on the flight path never came closer than 12.3 m to the hull (8 m
  collider + 3 m hull) and the drone still passed it; terrain clearance never dropped below +5 m
  over a 20 s steep chase; pitch/roll stayed clamped (0.35 / 0.43 rad) while both were used;
  `ATTACK` fired enemy bolts; and a killed hostile respawned into `PATROL` with cleared attitude.
  In Chrome, a Verdant sandbox deploy showed `2 contacts +1 far` with two hostiles visible near
  the drone and the lead pipper live; build passed, zero page errors.

- Flight-feel juice (2026-12-06, Phase 4): arm/rotor load tilt from local acceleration and stick
  input, a pooled boost trail, and boost-gated speed lines in the final grade. Prop wash (downwash)
  and camera hit shake were already shipped, so this pass added only the missing three. Tilt is
  ±0.16 rad (9°) with a 7/s response; trail is a 160-mote additive `Points` pool at 170/s, life
  0.6 s; speed lines are 48 angular slots in the existing `uBoost` branch. Verified in headless
  Chrome on Verdant with in-page synthetic key events (CDP input flips the headless page to
  `hidden` and freezes rAF, which is a harness quirk, not app behaviour): idle 0 motes, boost at
  27 m/s 93–94 live motes (peak alpha 0.34), 0 motes within 0.9 s of release, 0 console errors.
  The first ribbon-mesh trail was rejected: GTAO's G-buffer pass included it even at alpha 0 and
  painted two near-black bars behind the drone (AO off removed them; `colorWrite=false` and a forced
  magenta fragment shader did not), so the effect moved to a Points pool, which that pass skips.
  Build passes at 1,224.73 kB / 332.81 kB gzip. Not checked in FPV or on a night map.

- Arena-scale tuning (2026-12-05, Phase 2 item 5): sight 140 → 200 m, fire 85 → 110 m, attack exit
  100 → 135 m, player bolt 135 → 165 m/s, enemy bolt 70 → 95 m/s, sandbox squad 3 → 4. The sight
  test is capped at 64 samples, so the longer reach does not raise its per-tick cost. Verified with
  a Node harness driving the real manager (26 checks): 190 m enters `CHASE`, 215 m stays `PATROL`,
  105 m enters `ATTACK`, 120/125 m hold and 160 m falls back to `CHASE`; player bolts measure 165
  and enemy bolts 95 m/s; `getLeadSolution` solves the same 165 m/s (a 100 m crossing agrees to
  0.1 m/s); a kill respawns at 131–214 m on `PATROL`/`CHASE` with 60 HP. Two 3-minute auto-aim
  sessions logged 57–60 kills with contact in ~1–3 s; a passive player was under attack in 93 % of
  frames, drew the full squad and 95 m/s bolts, and died 4 times. A fifth hostile only raised the
  attacked share 17 % → 22 % for another AI instance, so the squad stays at four: with the 24° snap
  a 60 HP hostile usually dies before it fires, and the pressure figure is the passive one. Build
  passes (1,221.12 kB / 331.79 kB gzip). No browser session was run for this pass; the harness
  exercises the manager's update path only.

- Combat-feel top 3 (2026-12-06): predictive lead pipper + **6° micro-gimbal**, enemy death
  spirals and red attack telegraphs, with no audio. Verified in headless Chrome on Verdant through
  a temporary world hook: a stationary target 42 m ahead solved at 1°, `locked: true`, assisted
  fire `true`; a 9.7° off-axis target stayed inside the 24° acquisition cone but `locked: false`
  and fired unassisted. A hostile put a beam on the player for 1.2 s (0 enemy bolts), then fired at
  the 1.4 s sample and hit by 1.6 s (1,000 → 980 hull); the HUD showed the red chevron during the
  paint and cleared it after. Three player bolts killed a 60 HP hostile: kills/score incremented,
  the hull stayed visible with fire, spin and falling smoke, the wreck became untargetable, then
  detonated on terrain and respawned at 60 HP 6 s later. Screenshots confirmed amber `LEAD` →
  emerald `LOCK`, the red telegraph and the chevron (the beam was replaced by a nose charge on
  2026-12-06). Zero console errors. Build passed at 1,237.93 kB / 336.62 kB gzip.

- Combat/HUD overhaul (2026-12-06): removed the barrel-distortion UV, the `H` altitude hold and the
  red aim beam; added the 3 s / 12 s afterburner, per-airframe magazines with auto/manual reload,
  sticky 36° target retention, EMA velocity smoothing, render-rate pipper, AI flocking separation,
  attack jinking and reactive evasion. Verified in headless Chrome on Verdant by stepping physics
  and combat at a fixed 1/60 s (the software-rendered page runs at ~2 fps, so wall-clock waits do
  not measure sim time): gauge 1 → 0.667 at 1 s → 0 at 3 s, boost disabled through the 12 s
  recharge and back to READY at 1.0; 24-round magazine hit 19 after five shots, auto-reloaded at 0,
  blocked the trigger mid-reload (progress 0.50 at 1 s), refilled at 2 s, and `startReload` refilled
  a partial magazine; a stationary 40 m target acquired at 0°, `locked: true`, and stayed locked
  while a closer hostile moved into the cone, then released past 36°; two hostiles 4 m apart
  separated to 13 m; the command panel showed no Drones/Arenas tabs, the reticle showed `24 / 24`,
  and the afterburner bar read READY. Screenshots confirmed the flat horizon, the nose charge, the
  compact HUD and the normalized Speed/Armor/Firepower/Agility bars (75/56/50/60 % on the X-Ray).
  23/23 checks passed with zero console errors.

- Canyon butte collision (2026-12-06): the four tall buttes on the canyon floor had one collision
  sphere at mid-height, so their base and crown were fly-through. `createButtes` now derives each
  variant's real bounding box, rotates the horizontal extents with the mesh and stacks 16
  overlapping spheres along the full visible height with an icosahedral taper. Collider count rose
  from 974 to 1,034. Verified in headless Chrome on Canyon: four 16-sphere columns, no uncovered
  vertical sample, and a drone placed 0.6 m inside each column was pushed clear (0.0 m remaining
  penetration) at 12 %, 50 % and 85 % of the column height. Zero console errors.

- Tactical AI + weapons depth (2026-12-06): four archetypes (gunship/interceptor/sniper/brawler),
  anvil/hammer roles, lead-solved bursts, vulnerability aggression, low-health cover masking and
  interceptor boom-and-zoom; removed the red pre-fire nose charge and incoming HUD chevron. The
  single missile rack became three swappable secondaries (`MICRO` lock-gated twin missiles, `EMP`
  30 m stun, `FLAK` 26 m radial damage), plus active reload (55–72 % window, half time, +15 %
  muzzle velocity) and local-space weak points (2.5× core, optics lead break, rotor agility cut).
  Verified in headless Chrome with fixed-step checks: 4 archetypes and 2/2 anvil/hammer roles,
  predictive burst direction, 4-bolt burst, vulnerability burst +1, cover evade, 63.5 m interceptor
  altitude swing, all secondary modes/refills, lock gate, EMP stun, flak damage, active-reload
  timing and 1.15× bolt speed, and weak-point damage/effects. Build passes at 1,259.02 kB /
  343.99 kB gzip. HUD text was checked; no screenshot review was done for this pass.

- Ordnance, run reset and arena identity (2026-12-06): added the lock-gated missile rack, reset all
  player/run stats at each level start, removed the pipper caption, replaced Storm Front's
  Canyon-derived gorge/buttes/monolith with a raised plateau weather array, and gave Arctic a
  research station and Dust a broken arch. Headless Chrome fixed-step checks: no-lock launch `false`,
  a 60 HP target killed by one missile in 43 frames, ammo 4 → 3, immediate second launch blocked,
  both frozen hostiles killed by the 9 m splash, respawn refilled 4 and the HUD showed `Q · MSL`
  with no `LEAD`/`LOCK` text. A dirty state (12 hull, 1 round, 0 missiles, 7 kills, 500 score,
  empty boost, 9 s ability cooldown) was reset by `startCampaign(2)` to 1,000 hull / 24 rounds /
  4 missiles / 0 kills / 0 score / full boost / ready ability with three fresh hostiles; sandbox
  did the same. Storm sampled −8.85…+43.42 m with the spawn pad at 0 m, 392 colliders and no
  monolith; Arctic's station has 15 parts and 451 colliders; Dust's arch has 7 parts and 272.
  Pitch/throttle stepping: 43° nose-down reached −13.23 m/s at full throttle versus −12.87 at 20 %,
  shallow 20° dive −1.39 m/s, level full throttle +7.38 m/s; yaw-right moved along +X. Zero console
  errors. Screenshots reviewed for all three arenas.

- Polish + smoothness pass (2026-12-06): removed the `E` probe key and deleted `ProbeManager.js`
  (the probes had no impact callback, HUD readout or cooldown). Rebuilt the player airframe as a
  layered rounded hull with a glass canopy, intake pods, landing skids, cyan trim and crossed rotor
  blades; verified in chase on Verdant and in the neon cyber map. Restyled the HUD with angular
  clipped panels, gold section headers, scanlines, cockpit corner brackets and a segmented reticle.
  Combat telemetry now publishes at 24 Hz with hit/damage flags latched between publishes (dev
  React StrictMode rendered 96 times in 2 s = 48 renders/s, i.e. 24 publishes/s), and the menu
  backdrop renders at 30 fps instead of 60. Forced death → `DRONE DESTROYED` + 3 s countdown →
  respawn restored 1,000 hull and cleared the death UI; the damage event drew `REAR −450`. The
  directional label no longer sticks: its 900 ms timer had been cancelled by the null-event cleanup.
  Chase/FPV/FLIR/death/cyber screenshots all rendered with zero console errors. Build passes at
  1,232.10 kB / 335.19 kB gzip.

- Phase 4 safe items (2026-12-06): chase-camera bank and proximity chevrons. Bank is
  `physics.rotation.z × 0.16` clamped to 4°, smoothed at 4/s and applied after the yaw-only look-at;
  proximity marches the velocity path for terrain and queries the collider grid for props within a
  2.4 s horizon, then reports side/kind/distance to the HUD. In headless Chrome on Verdant: camera
  roll measured from the camera's up vector was 0 at rest, +0.02 rad in a right-hand turn with the
  same sign as the airframe roll (clamped ≤ 0.071), and recovered below 0.012 rad after release; a
  12 m dive showed `TERRAIN · 9 M`, and a verified clear 20 m approach to a tree showed
  `OBSTACLE · 37 M`; both cleared when the manoeuvre stopped. 13/13 checks, zero console errors.
  Audio and true velocity-buffer blur stay deferred by the agreed scope, so Phase 4's ambience exit
  criterion remains unmet. Build passes at 1,228.26 kB / 334.12 kB gzip.

- Phase 3 close-out (2026-12-06): the state machine was exercised with a 42-check Node harness
  driving the real `CampaignRun` over a stub combat manager — level plans (L1 quota 6; L5 three
  waves of 5, boss-only final wave, quota 11, reward 1,000, hull 113/speed 1.4/difficulty 1.64),
  the 0.8 s spawn grace, WAVE_CLEAR stays 1.8 s (1.6 endless), final clear → EXTRACT, pad landing
  (8 m / 9 m AGL) → COMPLETE once, fail idempotence, endless growth 3/3/4/4/5/5/6 with no
  extraction, and per-run kills/time. In headless Chrome a clean profile played a campaign level
  end to end: HUD `CAMPAIGN · LEVEL 1 · WAVE 1/2 · 3 LEFT`, wave clear showed the new cyan line,
  wave 2 spawned, the final clear showed `BEACON ARMED`, landing produced `LEVEL CLEAR · 0:06 ·
  +150 coins`, `campaign.verdant = 1`, a 0:06 best-run record and 300 coins, zero console errors.
  A second run lost all three hulls through the normal death counter and returned `RUN FAILED` with
  no campaign progress, no record and no coins. Harness 42/42, win path 16/16, loss path 8/8;
  build passes at 1,224.91 kB / 332.84 kB gzip.

- Collider spatial hash (2026-12-06, Phase 5): added `utils/colliderGrid.js` (16 m XZ cells,
  multi-cell insertion, per-query stamp dedupe) and wired it into `DronePhysics`, the chase-camera
  ray and `CombatManager`'s bolt sweep, LOS, AI steering and enemy push-out. A synthetic 1,408-sphere
  field measured 1.60 → 0.11 µs per point query (14.1×) and 1.76 → 0.11 µs per 2.75 m segment
  sweep (15.4×), leaving ~1.6 candidates/query; the build costs 0.52 ms once per map. 20,000 point
  and 20,000 segment queries were checked against brute force and missed no true 3D contact, and a
  multi-cell landmark sphere is returned exactly once. In headless Chrome on jungle: 1,408
  colliders and a grid of the same count shared by physics and combat, a hull teleported inside a
  ≥4 m sphere was pushed outside it, flight and firing still worked, a switch to Cyber rebuilt the
  grid with one canvas and zero console errors (15/15 checks). Build passes at 1,226.46 kB /
  333.40 kB gzip.

### 5.2 Remaining defects

| # | Area | Defect | Location |
|---|---|---|---|
| 1 | Bundle | Split now, but each half still trips Vite's 500 kB warning: the 774 kB entry is react-dom plus the lucide icon set, and `GameSession` is 792 kB of three.js + ten maps. Worth a three.js vendor chunk and per-icon imports before more map content. | build output |

Ordered by "how badly they break the current experience", not file order.

---

## 6. Build plan

Rationale: the world is the bottleneck. All ten arenas are now real, collidable spaces, so combat
can be tuned for that scale next, then the game loop, then feel, then performance hardening.

Sizes are relative effort, not calendar estimates: **S** = one focused session, **M** = several,
**L** = a multi-session chunk.

### Phase 0 — Correctness pass — ✅ completed 2026-11-30

No new features. Make what exists honest and leak-free. Results are recorded in §5.1; the list
below is the acceptance record.

1. Hull display: keep the 1000-point pool, render `ceil(health / maxHealth * 100)%`, and switch
   the danger color at `health <= maxHealth * 0.4`. (`HUD.jsx:307`)
2. Default arena: initialise `selectedMap` to canyon (or reorder `MAPS`) until verdant is migrated;
   never ship a flat map as the first impression. (`useGameShell.js`)
3. Verdant `particleType: 'snow'` → `null` (or fireflies once migrated). (`mapsConfig.js:15`)
4. Terrain-aware destruction: pass `getGroundHeight` into the projectile systems and replace
   `y <= radius` / `y <= 0.1` with terrain height queries. (`CombatManager.js:248`)
5. Disposal: on effect cleanup call `renderer.dispose()`, `renderer.forceContextLoss()`, dispose
   audio once, and remove/dispose legacy-branch meshes; guard the whole init against React 18
   StrictMode's double mount. (`useWorld.js` cleanup)
6. Fix the `types.js` contract comment to `{entries, colliders}`.

**Exit criteria:** `npm run build` clean; hull reads 0–100 %; switching all 10 maps three times
does not exhaust WebGL contexts; bolts land on hills.

### Phase 1 — Finish the world: migrate the remaining arenas (L) — ✅ completed 2026-12-01

Each arena is its own `src/maps/<id>/index.js`, registered in `registry.js`; `useWorld.js` has no
per-biome branch left:

1. **verdant** — ✅ migrated 2026-11-30: 800² rolling grass, `createTerrainMaterial('grass')`,
   480 instanced trees with trunk+canopy colliders, a carved meandering river with a water ribbon,
   and three landmark clearings (stone henge, obelisk, great oak), 970 colliders total.
2. **volcanic** — ✅ migrated 2026-11-30: 800² obsidian heightfield, a carved lava channel with a
   314-vertex procedural crust/heat ribbon, ~220 instanced crags with colliders, and 49 hazard zones.
   The legacy `generateObsidianRocks`/`generateLavaRivers` functions are gone.
3. **jungle** — ✅ migrated 2026-11-30: 800² moss heightfield, 700 instanced teal/violet emissive
   trees clustered by canopy-density noise, an elder-tree clearing and a 6-shard glowing crystal spire,
   1,408 colliders. Two module-owned firefly fields replace the global particle system, and the legacy
   `generateGlowingJungle` function is gone.
4. **cyber** — ✅ migrated 2026-11-30: 800² city floor, ~160 instanced blocks with a procedural
   neon window atlas, roof caps/parapets, ~25 rooftop pads, multi-sphere building colliders, and a
   170 m mega-tower landmark. Legacy `generateCyberBuildings` removed.
5. **flooded** — ✅ migrated 2026-12-01: 800² drowned-basin heightfield, five islands, a 920 m
   module-owned water plane at y=2.2, ~110 instanced half-submerged blocks, a twin-tower skybridge,
   and module rain/mist (372–382 colliders). Legacy generator and water plane removed.
6. **storm** — ✅ rebuilt 2026-12-06: raised storm plateau with a weather-research array (3 harvesters,
   6 turbines, radar, 5 bunkers, 190 crags, 85 slabs; 392 colliders), module-owned
   rain/clouds/lightning with an optional `flash` value consumed by `useFlightLoop`. The Canyon carver,
   rim crags, buttes, monolith, `generateCanyonWalls` and the global lightning system are removed.
7. **orbital** — ✅ migrated 2026-12-01: 390 m octagonal station deck with a 360 m play radius,
   20 perimeter towers, six solar arrays, eight habitat modules, a 92 m control tower, 30 crates
   (180 colliders), plus module-owned stars and a procedural planet. 0.35 low gravity is the
   documented design value, not true zero-G.

Shared work created along the way, so maps stop duplicating code:

- `src/utils/flora.js` — ✅ instanced tree/canopy generator with collider output.
- `src/utils/buildings.js` — ✅ instanced block generator with non-uniform footprints and
  multi-sphere colliders.
- `src/utils/atmosphere.js` — ✅ soft particle/cloud/star/lightning systems that follow the player,
  plus the procedural PMREM sky environment used by every map (lighting/VFX pass 2026-11-30).
- `arenaRadius` is a property of the map module (default 390; orbital 360) — ✅ done.
- Each legacy `generateX()` and the `propType`/`hasWater`/`skyboxStars` branches are gone from
  `useWorld.js`; `registry.js` is the only path — ✅ done.

**Definition of done per map:** 800² heightfield or defined deck; `getHeightAt` used for props and
spawn; every solid prop has a collider; at least one landmark readable from the air; atmosphere
owned by the module; dispose verified by switching away; no `y = 0` assumptions; 60 fps in the
chase camera.

**Exit criteria:** ✅ all 10 maps load from `registry.js`, `useWorld.js` has no per-biome generation
code, no flat 400² ground remains, and the HUD arena list has no "flat test plane" entry.

### Phase 2 — Combat that respects the world and the scale (M/L) — ✅ completed 2026-12-05

1. **Enemy placement:** ✅ spawn on a ring 120–220 m from the player at terrain height + 15 m; clamp
   inside `arenaRadius − 40`; re-ring on every respawn. No hardcoded origins.
2. **Real AI FSM:** ✅ 2026-12-05 — `PATROL → SEARCH → CHASE → ATTACK → EVADE` with explicit
   distance/LOS/health/cooldown transitions. Throttled terrain + prop sight tests, collider
   steering with a hard push-out, terrain-following patrol altitude and a clamped pitch/bank.
   Detection and fire ranges were left at their pre-FSM values; item 5 tunes them for 800 m.
3. **Projectile resolution:** swept sphere or segment test against terrain, props and enemies;
   impact sparks/decals; pool bolt meshes instead of dispose-per-hit.
4. **Damage model:** ✅ collision damage from impact speed with one health pool; ✅ heading-relative
   damage direction (`{ kind, amount, angle }`) with HUD arc and side label.
5. **Arena-scale tuning:** ✅ 2026-12-05 — sight 140 → 200 m, fire 85 → 110 m, attack exit
   100 → 135 m, player bolt 135 → 165 m/s, enemy bolt 70 → 95 m/s, sandbox squad 3 → 4. See §5.1
   for the measurements.
6. **HUD:** ✅ lead indicator for traveling bolts (2026-12-03), ✅ long-range threat arrows beyond
   radar range (2026-12-05, rim-pinned by bearing with a `+N far` footer count); radar stays at
   127 m and the arrows cover the spawn ring out to 220 m.

**Exit criteria:** a 10-minute session has continuous engagements; no bolt passes through a hill; no
enemy is ever inside terrain or a prop; the tactical map matches world coordinates.

### Phase 3 — Game loop & progression (M) — ✅ completed 2026-12-06

1. ✅ `WaveManager`: the run shell is `CampaignRun`, not a separate file. It owns wave quota,
   spawn cadence, escalating drone count/health/aggression and the short inter-wave breather; the
   combat manager only spawns and counts.
2. ✅ Win condition: clear the wave quota to arm the landing-pad beacon at (0,0); landing inside
   8 m under 9 m AGL ends the run. Lose condition: three hulls destroyed, then the run is over.
3. ✅ Run state in `CampaignRun`, owned by the `useFlightLoop` run instance:
   `BRIEFING → ACTIVE → WAVE_CLEAR → EXTRACT → COMPLETE/FAILED`. HUD surface: the mode/wave strip,
   a cyan `WAVE CLEAR — NEXT WAVE INBOUND` line (2026-12-06), an emerald `BEACON ARMED` line and the
   Dreadnought bar; BRIEFING lives on the deploy screen and COMPLETE/FAILED on the debrief screen.
4. ✅ **Best-run records:** 2026-12-05 — campaign clear time per map/level and endless survival
   time per map (kills stored alongside) in `profile.records`, shown on the deploy screen and in the
   run-result debrief.

**Exit criteria:** ✅ verified 2026-12-06. A run starts, wins and loses through the real UI; every
phase is visible in the HUD; `CombatManager.update` contains no wave cadence or win-condition logic
(`spawnWave`/`spawnBoss`/`clearEnemies` are only called from `CampaignRun`).

### Phase 4 — Flight feel & visual juice (M) — ✅ completed 2026-12-06 except velocity blur

Existing Milestone 1 leftovers, now with a real world to fly through:

- **Auto-level / ACRO:** ✅ 2026-12-05 — `G` toggles the default auto-level (STAB) against an
  attitude-holding ACRO mode, and the HUD Systems row shows the STAB/ACRO chip. Altitude hold (`H`)
  shipped alongside it but was removed 2026-12-06: the trim fought direct throttle input and added
  no tactical value. Previously listed as flight-feel work.
- Camera: ✅ boost FOV kick and hit shake (prop collision landed 2026-11-30); ✅ bank roll
  (2026-12-06, ≤4° after the yaw-only look-at, FPV unaffected).
- Drone visuals: ✅ 2026-12-06 — arms/rotors tilt with acceleration and stick input (nacelle
  pitch/roll), world-space boost trail and speed lines; prop-wash dust/snow and camera hit shake were
  already in from Phase 6 C and the 2026-12-02 shake pass.
- Audio: ✅ 2026-12-06 — `EngineSound` is wired through `useWorld`/`useFlightLoop`/`CombatManager`,
  the rotor note follows acceleration load, `playAmbience` consumes every map's `ambienceTrackId`,
  and the rotor voice is rebuilt per airframe because the graph lives in the keyed world. The
  settings mixer and focus mute are live.
- Proximity warning: ✅ chevrons (2026-12-06) for terrain/props within 2.4 s, side-aware and with
  distance; ✅ warning chirp on the avionics bus.
- True velocity-buffer blur remains deferred: it needs a depth/velocity pipeline that the current
  MSAA composer does not provide, and a depth-reprojection attempt was already rejected (§4.11).

**Exit criteria:** assists are visible and toggleable ✅; camera never clips through props ✅;
ambience differs per map in the implementation and bus graph ✅. Mix balance/loudness was not judged
by ear because automated audio testing is browser-muted; true velocity-buffer blur remains excluded.

Phase 6 holds the larger presentation work from the 2026-12-02 review (hero drone model, combat
VFX, surface reactions, visor HUD, lighting moods). It is deliberately not folded in here: it is
bigger than "juice" and several items depend on Phase 2's projectile resolution and on CSM.

### Menu usability & DEV access — ✅ completed 2026-12-06

- Local `DEV` / `DEV` account: all-content profile (999,999,999 Scrap, seven airframes, modules at 5,
  five paints, all ten arenas at 5/5, all 14 awards), session flag survives reload, logout restores
  the guest save, Reset rebuilds the dev save, no token or cloud sync.
- Home shell fills the laptop viewport: removed `max-w-5xl`, added 4/6/8 responsive padding, verified
  at 1440×900 (content 1440 px).
- Per-airframe secondary loadouts: each chassis carries a distinct two-slot rack in
  `dronesConfig.secondary`; added Swarm and Torpedo homing variants behind a shared `kind` path, and
  the garage/HUD only show the equipped frame's modes.
- DEV tools panel: invulnerability, 0.5×/1×/2× simulation speed, wave skip, boss summon and coin
  top-up, opened from home and pause; all actions delegate into the existing shell, combat and
  campaign paths.

### Next steps after the menu pass

1. ~~**Secondary tuning and upgrades (M).**~~ Shipped 2026-12-14: Torpedo is now 3 charges at
   210 damage / 4.2 s cooldown / 1.4 s lock, Swarm 3 charges of four 22-damage darts, Micro 36
   damage at 1.2 s; the Ordnance Bay module adds +12 % secondary damage and −4 % cooldown per
   level through `drone.ordnance` and `secondaryModesFor(drone)`. The fire path did not change.
2. ~~**DEV level jump and teleport (S).**~~ Shipped 2026-12-14: level buttons 1–5, Go to beacon and
   a Free camera toggle in `DevPanel`'s Mission section. Verified in a live level-5 run: the jump
   started at `LEVEL 5 · WAVE 1/3`, spawn boss wrote `DREADNOUGHT INBOUND`, the beacon drop answered
   `BEACON IS NOT ARMED YET` before extraction, and the free camera framed the drone from outside.
3. ~~**Gate DEV in production (S).**~~ Shipped 2026-12-14: `DEV_TOOLS_ENABLED` is the single gate.
   ~~**Race ghost visibility (S).**~~ Shipped 2026-12-14: brighter replay hull, a ring marker above
   it and a `GHOST n m` HUD chip.
4. ~~**Responsive audit (S).**~~ Shipped 2026-12-14: measured 1920×1080, 1280×800 and 1024×768 home,
   garage and settings tabs; no horizontal overflow anywhere. The one fix was the settings bindings,
   which now split into two columns at `2xl` so a row no longer spans the full 1920 px.
5. ~~**Begin Phase 5 (M).**~~ Shipped 2026-12-14: `three` and `postprocessing` get their own chunks
   and the HUD is lazy. `LootManager`'s copy helpers moved to the three-free `game/lootLabels.js`,
   which was the last static import of the renderer on the home screen. Home now loads one 485 kB
   script (154 kB gzip) instead of 868 kB; a session adds `GameSession` 547 kB, `three` 825 kB,
   `postfx` 69 kB and `HUD` 60 kB.

### Phase 5 — Performance, lifecycle, maintainability (M)

- ✅ **Collider spatial hash** (2026-12-06): `src/utils/colliderGrid.js` — one 16 m XZ grid per map,
  built by `physics.setPropColliders` and shared with combat and the camera. Measured 14–15× faster
  synthetic broadphase queries and verified on jungle's 1,408 colliders; see §5.1 and §4.1.
- **Instance culling/LOD — investigated 2026-12-06, not shipped.** Splitting props into 200 m
  tiles (or 400 m) so three can frustum-cull them cut Verdant's submitted triangles by 8–21 % but
  raised draw calls 1.4–2.6×, because CSM and GTAO re-submit every chunk; at map edges the triangle
  savings vanished. The merged meshes stay until a shadow-proxy or per-instance LOD path exists.
  Measurements: 674,626–680,514 tris / 498–682 calls merged vs 530,634–589,798 tris / 916–1,294
  calls (200 m) and 627,906–669,722 tris / 684–828 calls (400 m); the menu state was excluded.
- Split the bundle: `three` in its own chunk, lazy-load the HUD; cap device pixel ratio; scale
  shadow map by device; pause the loop on `visibilitychange`.
- ✅ Split `App.jsx` (2026-12-04): `useWorld` owns build/dispose, `useFlightLoop` owns the frame
  loop and run lifecycle, `useGameShell` owns profile/menu/economy; `App.jsx` is 98 lines of
  composition. No behaviour change.
- Move per-frame telemetry out of React state or throttle it to ~10 Hz.
- Optional, only when physics/terrain math starts changing: add Vitest for pure modules
  (`noise`, `terrainBuilder`, `canyonCarver`, `DronePhysics` stepping) — no browser needed.

**Exit criteria:** stable 60 fps at 1080p on integrated graphics; map switching leaks nothing;
`App.jsx` under ~300 lines (✅ 91); HUD updates ≤ 10 Hz.

### Phase 6 — Presentation backlog (A–E shipped)

Came out of a presentation review on 2026-12-02. A (hero drone), all of B (bolts, pooled bolt
lights, muzzle flash, impact decals, shield ripple, multi-part death), C (downwash, wakes, foliage
wind, heat haze), D (visor optics, FLIR/NVG, damage glitch, lead pipper) and E's golden-hour preset
landed on 2026-12-03. Every item obeys rule 1 (procedural only), rule 3 (yaw-only
chase look-at), the `#define`-gated shader rule, per-map `mapsConfig.js` data, and disposal with the
map or drone. Sizes: **S** one sitting, **M** several, **L** multi-session.

**A. The drone as the hero asset (M) — shipped 2026-12-03.** It is on screen 100 % of the time, so
this had the best return per hour of the whole backlog.

- Chassis: `generateCarbonWeave` returns a 256² 2×2 twill normal/roughness pair at repeat 3; the
  albedo stays the drone's paint colour, so every tint reuses it. `metalness 0.35 / roughness 0.45` —
  more metalness swallowed both the paint and the weave under a low sun. The edge wear is a fresnel on
  the view-space normal mixed 0.5 toward `#aab2ba` with roughness pulled to 0.22, behind the
  `DRONE_EDGE_WEAR` define on that material only. At the 9 m chase distance the 3.75 cm twill is
  sub-pixel, so it reads as sheen breakup rather than a visible weave; it is there up close.
- Rotor blur: one `generateRotorBlurTexture` (radial alpha, 26 arc streaks and a tip ring) shared by   a single `MeshBasicMaterial`, one `CircleGeometry(bladeLength * 0.56)` per rotor just above the blade.
  Opacity is `smoothstep(throttle, 0.35, 0.65) * 0.34`. The tip ring is baked into the texture instead
  of being a second additive ring, so each rotor stays one draw call. Blades are two crossed boxes
  merged into one geometry (2026-12-06), so the silhouette reads as a rotor at rest without adding a
  second mesh.
- Airframe shell (2026-12-06): layered `RoundedBoxGeometry` hull, tapered nose, belly, tail and side
  intake pods; a dark glass canopy; canted landing skids on four struts; cyan side bars and nose
  chevrons using a basic-material colour above 1.0 for bloom; a tapered motor can with a paint collar
  and cyan trim ring; and the sensor gimbal moved under the nose. All procedural, all parented to the
  existing nacelle pivots/drone group, so rotor spin, arm load tilt and the yaw-only chase look-at are
  unchanged.
- Motor heat: per-motor array in `useFlightLoop`, rise 1.7/s, cool 0.35/s, target `throttle × 1.5` on boost. The
  visible glow is `pow(max(0, heat − 0.35) / 0.65, 2)` — hover warmth sits around 0.46, and letting
  that show made additive red over the teal mounts read as a purple ring. Colour
  `(3.0, 1.7, 0.4) × glow`, so only genuinely hot motors clear the 1.0 bloom threshold (§4.11).
- LEDs: emissive spheres only — port (+X local) red, starboard (−X local) green, white tail strobe on
  a 2.2 s double flash (off value 0.06, not black). No per-LED lights.
- Articulated: every motor hangs off a nacelle pivot (sharing the drone quaternion), so arm motion
  cannot slide the rotor off its mount. Yaw flex is `clamp(yawRate × speed × 0.006, ±0.09)` with the
  sign flipped per side. Load tilt is measured from the frame's velocity delta in drone space:
  forward acceleration pitches the pair (clamped ±0.16 rad, plus a small `currentPitch` lead) and
  lateral acceleration rolls it (clamped ±0.16, plus a `currentRoll` lead), each smoothed at 7/s.
  The nose pod gimbal tracks local velocity (yaw clamp ±0.6, pitch ±0.35); only the pod rotates, so
  the chase look-at stays yaw-only.

**B. Combat VFX (M/L).** Depends on Phase 2 item 3 (swept projectile resolution with impact
point/normal) for the impact-side items only.

- Two-stage bolts (shipped 2026-12-03): a white-hot core, a wider translucent plasma shell and 18
  billboarded sparks peeling backwards, all in one merged geometry behind one premultiplied
  `ShaderMaterial` per team — still one draw call per bolt. Premultiplied alpha was required:
  additive blending against the golden-hour sky turned every bolt into a white blob. The core is
  thin (0.045 m radius vs the 0.18 m shell) so the colour survives at chase distance; sparks animate
  off a single `uTime`; both tips taper so the bolt is a capsule, not a bar. Verified frozen at
  5–30 m and in live fire on Canyon and Verdant; seven arenas load with zero console errors.
- Bolt dynamic lighting (shipped 2026-12-03): three short-range `PointLight`s created with the
  manager and left in the scene at intensity 0, assigned each frame to the muzzle flash and the
  nearest bolts in flight — never one light per bolt. Intensity fades over a bolt's last 0.25 s.
- Muzzle flash (shipped 2026-12-03): a pooled cool-white ball at the nose, scaled 0.7 → 1.7 and
  faded over 60 ms, plus a 10 m point light and a glow on both front-arm nacelles. Fired only from
  the shot that passes the cooldown check.
- Impact scorch decals (shipped 2026-12-03): 24 pooled 3×3 world-space patches, 1.5–2.6 m across,
  laid in the terrain's tangent plane and lifted above the highest ground under them, cooling from
  hot orange to char over 3 s in the shader (no per-frame upload). Terrain hits only — prop, shield
  and player hits use a 0.22 s flare from the same pool, because decals on invisible collision
  spheres would float. Instanced props would need per-instance UV work for little gain.
- Shield hex ripple (shipped 2026-12-03): a batched, billboarded hex-grid flash at the hit point,
  expanding over 0.35 s, cyan on the player hull and red on enemies. The damage event grew optional
  `point`/`normal` fields; `{kind, amount, angle}` and the 200 ms/900 ms HUD timings are unchanged.
- Multi-part enemy death (shipped 2026-12-03): six pooled hull shards with spin, gravity and a
  terrain stop, plus short soft smoke puffs — replacing the instant hide. The kill burst also moved
  from square points to a soft sprite.

**C. Surface reactions (M) — shipped 2026-12-03.** Details in §4.12.

- Rotor downwash (`src/utils/downwash.js`): an 84-slot point pool spawning on a ring under the
  drone, grounded with `getHeightAt`, gated below 5 m and by throttle, coloured per map with the
  `downwash` field (orbital opts out). Built in `useWorld` next to clutter and driven by
  `useFlightLoop`.
- Water wakes (`createWaterWake` in `water.js`): 14 pooled expanding foam rings per water body,
  exposed as an optional `wakeAt(x, y, z, strength)` on the module atmosphere. Canyon gates on its
  channel width and river surface, flooded on `WATER_LEVEL`; `useFlightLoop` calls it at 10 Hz and never touches
  water meshes.
- Flora wind (`applyFloraWind` in `flora.js`): canopy-only vertex sway plus a drone gust, world-space
  push projected back onto each instance's axes, opt-in on jungle and verdant, disposed with props.
- Volcanic heat haze: the module returns twelve `heatSources`; `useFlightLoop` projects them per frame into the
  final grade pass, which warps RGB inside the mask (`uHeatStrength` 0 elsewhere).

**D. Diegetic visor HUD (M) — shipped 2026-12-03.** Details in §4.13.

- Visor projection: flat lens with edge fringing in the grade pass (the 4.5 % corner barrel was
  removed 2026-12-06). The DOM HUD stays outside the composer.
- Damage glitch: DOM scanlines and offset red/cyan bars on the existing 200 ms damage event, no new
  shader.
- Vision modes on `V`: FLIR and green NVG in a dedicated pass after the grade. FLIR isolates heat
  with a material swap (emissive / tagged meshes become unlit white) rather than a colour grade, so
  enemies and bolts read hot regardless of lighting.
- In-world lead pipper: `getLeadSolution` uses the same 24° / 115 m cone as the gun, the measured
  target velocity and the bolt's player carry, so the marker agrees with the 6° micro-gimbal.

**E. Time of day & lighting moods (M).**

- Golden hour: per-map `sunPosition` at 10–15° elevation. The shadow side is unblocked — CSM landed
  2026-12-02 and a ≈10° test sun cast long boulder shadows — so this is now sun angle + exposure and
  colour tuning per map.
- Night combat (shipped 2026-12-04 on Bioluminescent Jungle): `starStrength` on the sky dome, the
  map's own sun repurposed as a small pale moon (0.5 intensity, `sunSize 0.85`), biome fill cut to
  `ambientLight 0.22` / `environmentIntensity 0.3` with exposure 1.5 to keep silhouettes readable,
  and twin `SpotLight`s as drone children aimed ~40° down through local targets at ±4.2 x / −12 y /
  +15 z. Budget answer: both cast shadows, but at 512² and only on this map — CSM keeps the only sun
  cascades and no third caster is added. 280 cd, 0.32 rad, decay 1.3 puts two distinct pools on the
  ground at 8–35 m; at 620 cd they merged into one blown-out blob.
- Pre-storm overcast (shipped 2026-12-04 on Storm Front): `cloudCover` / `overcastColor` /
  `overcastOpacity` on the dome, `sunVisibility` pulled to 0.04 so the disc is gone before the rain,
  and the map's own scud layer retuned to `#8a93a3` at 0.5 opacity so it reads under the ceiling
  rather than punching dark holes in it. Sun intensity stays at 0.9 for terrain shading (the dome's
  `sunVisibility` does not touch CSM); ambient 1.0, environment 0.85 and exposure 1.52 keep the rock
  readable. Verified: deck drifts between frames, stars/sun hidden behind it, 10 arenas clean.

Order inside this phase, if it is ever opened: A → B → D → C → E. D and A are cheap and always
visible; C needs new hooks; E needs CSM and a light-budget answer.

### Explicit non-goals

- No external models, textures, audio, or fonts (see AGENTS.md rule 1).
- No third-party physics engine; the hand-written model is a feature.
- No state-management library, TypeScript migration, or hosted backend. The optional `server/`
  companion remains disposable; the room relay is in-memory and local/LAN first.
- No gamepad adapter or HUD color-theme tokenization until those systems are opened deliberately;
  the settings UI already persists their values where applicable. Audio is now opened and must stay
  procedural (no samples).
- No matchmaking, persistent lobbies, ranked/anti-cheat service, or hosted multiplayer. Sky
  Collapse is a room-code relay for casual LAN/internet play; the single-player loop remains the
  primary run type.

---

## 7. Risks / things that will bite

- **Scale drift:** play radius is module-owned (390 m default, 360 m orbital), not uniform. Anything
  measured in "map fraction" (HUD map, radar, spawn rings) must use the active module's value.
- **Collider growth:** sphere list is O(n) with up to 1,408 entries today; a denser city map will
  cross 2,000. Add the spatial hash before that, not after the frame rate drops.
- **StrictMode:** dev mounts effects twice; without the Phase 0 cleanup guard you get two renderers,
  two audio contexts and doubled AI.
- **Bundle halves:** the world loads on deploy now (774 kB entry, 792 kB `GameSession` chunk), but both
  are over the 500 kB mark. Add a three.js vendor chunk and per-icon lucide imports before more map
  content, and never import a map module or the flight loop from the home screen again — that would
  pull three.js back into the entry chunk.
- **CSM material opt-in:** a lit material created after `applyCsmToScene` renders with three cascade
  lights and no cascade split — it looks up to 3× too bright, not just shadowless. Add new lit
  materials before that pass, or register them with `csm.setupMaterial` (with the hook composed, not
  replaced).
- **Dynamic light budget:** each extra light adds cost to every lit material. Pool 2–3 point lights
  for bolts/muzzle flashes and one searchlight pair; never one light per projectile or per LED.
- **Decals and debris:** both need pools with a hard cap, terrain-aware placement and disposal with
  the map. Terrain decals must be offset along the hit normal or they z-fight at 800 m.
- **Docs drift is the default outcome.** The previous draft described green player lasers, 100 HP,
  zero-G orbit and flat test planes as shipped. Update §3–§5 whenever behavior changes; treat a
  stale number as a bug.
