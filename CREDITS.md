# Asset credits

Vector³ now ships external art and audio. Everything below is CC0 (public
domain) except the fonts, which are SIL Open Font License. Files live under
`public/` and are loaded at deploy time, never bundled into the JS chunks.

## Environment (IBL)

| File | Source | Licence |
|---|---|---|
| `public/textures/sky/kloppenheim_06_puresky_1k.hdr` | [Poly Haven](https://polyhaven.com/a/kloppenheim_06_puresky) | CC0 |
| `public/textures/sky/venice_sunset_1k.hdr` | [Poly Haven](https://polyhaven.com/a/venice_sunset) | CC0 |
| `public/textures/sky/moonless_golf_1k.hdr` | [Poly Haven](https://polyhaven.com/a/moonless_golf) | CC0 |

## PBR surface sets

| Folder | Source | Licence |
|---|---|---|
| `public/textures/pbr/Metal032` | [ambientCG Metal032](https://ambientcg.com/view?id=Metal032) | CC0 |
| `public/textures/pbr/MetalPlates006` | [ambientCG MetalPlates006](https://ambientcg.com/view?id=MetalPlates006) | CC0 |
| `public/textures/pbr/Metal009` | [ambientCG Metal009](https://ambientcg.com/view?id=Metal009) | CC0 |

Only the 1K colour, normal (GL), roughness and metalness maps are kept.

## Airframe models

Seven GLB hulls from [3dassets.dev](https://3dassets.dev) (CC0), Draco-compressed
with `@gltf-transform/cli` (165–620 KB → 20–82 KB):

| File | Source asset |
|---|---|
| `vagrant.glb` | Interstellar Fleet — utility drone |
| `tempest.glb` | Hover Transit — patrol interceptor |
| `talon.glb` | Interstellar Fleet — fighter |
| `ironclad.glb` | Interstellar Fleet — corvette core |
| `nightshade.glb` | Aircraft Fleet — surveillance drone |
| `archon.glb` | Interstellar Fleet — frigate core |
| `ascendant.glb` | Interstellar Fleet — destroyer core |

The Draco decoder in `public/draco/` is from three.js (MIT).

## VFX

| File | Source | Licence |
|---|---|---|
| `public/textures/vfx/explosion_atlas.png` | [OpenGameArt — 2D Explosion Animations #3](https://opengameart.org/content/2d-explosion-animations-3-frame-by-frame) | CC0 |
| `public/textures/vfx/energy_atlas.png` | same pack | CC0 |

Downscaled from 4096² to 1024² (8×8 flipbook) for the smoke shader.

## Audio

Recorded layers from [Freesound](https://freesound.org), all CC0:

| File | Freesound sound | Author |
|---|---|---|
| `engine.mp3` | 883850 — Fighter Cockpit Flight Loop | Qvantor |
| `afterburner.mp3` | 584181 — Thrust Loop | unfa |
| `explosion.mp3` | 490266 — Sci-Fi_Explosion_2 | Anomaex |
| `cannon.mp3` | 482122 — Clean Machine Gun Burst | qubodup |
| `laser.mp3` | 465006 — Laser/energy gun shot blasts | shaunre |
| `alarm.mp3` | 420661 — Alarm Siren, Fast Oscillations | Kinoton |
| `beep.mp3` | 882941 — Warning Beep | Qvantor |
| `casing.mp3` | 210102 — Brass bullet shell casing | GrayJoy |

These are the public preview encodes (HQ MP3), used as game SFX layers under
the procedural Web Audio graph.

## Fonts

Self-hosted through `@fontsource` (SIL OFL 1.1):

- **Orbitron** — Matt McInerney
- **Rajdhani** — Indian Type Foundry
- **Share Tech Mono** — Carrois Type Design
