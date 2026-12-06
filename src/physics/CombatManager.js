import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createColliderGrid } from '../utils/colliderGrid';

// A bolt is one mesh with one material, so its three visual stages (core,
// envelope, sparks) are merged into a single geometry and told apart by the
// aStage attribute. Sparks animate from the same uTime uniform, so a bolt still
// costs one draw call and no per-bolt material state.
const BOLT_LENGTH = 1.8;
const BOLT_SPARKS = 18;

// Dynamic light budget (AGENTS §2.6): three short-range point lights shared by
// every bolt in flight plus the muzzle flash. They live in the scene from the
// first frame — a light appearing later would recompile every lit material —
// and idle at intensity 0 instead of being removed.
const BOLT_LIGHT_COUNT = 3;
const BOLT_LIGHT_DISTANCE = 18;
const BOLT_LIGHT_RANGE_SQ = 70 * 70;
const PLAYER_LIGHT_INTENSITY = 20;
const ENEMY_LIGHT_INTENSITY = 14;
const MUZZLE_FLASH_TIME = 0.06;
const MUZZLE_LIGHT_INTENSITY = 6;
// The flash lights the drone, not the canyon floor: keep its range short.
const MUZZLE_LIGHT_DISTANCE = 10;

// Projectile sweep: a bolt is a segment from last frame's position, not a
// point, so a fast bolt cannot tunnel through a ridge or a rock between frames.
const TERRAIN_SWEEP_STEP = 0.8;
const TERRAIN_SURFACE_OFFSET = 0.1;
const BOLT_RADIUS = 0.05;
const ENEMY_HIT_RADIUS = 4.5;
const PLAYER_HIT_RADIUS = 2.0;

// Boss duel: one oversized hostile per arena, used by the final campaign level.
// The mesh is built in `initEnemies` (before CSM patches the graph) and parked
// until `spawnBoss` revives it, so a boss spawn never compiles new materials.
const BOSS_MESH_SCALE = 2.4;
const BOSS_HIT_RADIUS = 9.0;
const BOSS_HEALTH = 900;
const BOSS_DAMAGE_SCALE = 1.4;
const BOSS_ENRAGE_AT = 0.5;

// Hostile AI: an explicit PATROL → SEARCH → CHASE → ATTACK → EVADE machine.
// Reach is arena-scaled for the 800 m fields: 200 m of sight is a quarter of
// the playable width and beyond the 127 m radar disc, so a hostile starts its
// run while still a threat arrow and is not on the scope yet. Fire range sits
// just under the player's 115 m assist cone, so anything that can shoot at you
// can also be locked.
const AI_DETECT_RANGE = 200;
const AI_FIRE_RANGE = 110;
// A hostile that has closed to fire range keeps attacking until the player is
// clearly out of it; without the gap a 30 m orbit would flip states every frame.
const AI_ATTACK_EXIT_RANGE = 135;
// Sandbox keeps a full squad airborne with the usual 6 s respawn: four
// hostiles is what a 10-minute session needs to keep contact across the arena.
const SANDBOX_HOSTILES = 4;
const AI_LOS_INTERVAL = 0.18;
const AI_LOS_STEP = 3;
const AI_LOS_MARGIN = 0.5;
const AI_SEARCH_TIME = 6;
const AI_EVADE_TIME = 2.2;
// Below ~35 % (one hit from death on the 60 HP sandbox hull) a hostile breaks
// off once, then re-engages after the cooldown.
const AI_EVADE_HEALTH = 0.35;
const AI_EVADE_COOLDOWN = 7;
const AI_PATROL_SPEED = 10;
const AI_SEARCH_SPEED = 10;
const AI_STRAFE_SPEED = 10;
const AI_EVADE_SPEED = 16;
const AI_PATROL_ALTITUDE = 15;
const AI_GROUND_CLEARANCE = 5;
const AI_CLIMB_RATE = 8;
const AI_TURN_RATE = 2.4;
// Pitch and bank stay clamped: a hostile leans into a turn and pitches with
// its climb, but never stands on its tail chasing a target overhead.
const AI_PITCH_LIMIT = 0.35;
const AI_ROLL_LIMIT = 0.5;
const AI_BANK_GAIN = 0.9;
const AI_PITCH_GAIN = 0.05;
const AI_HULL_RADIUS = 3.0;
const AI_AVOID_RADIUS = 16;
const AI_AVOID_VERTICAL = 8;
// Flocking separation: hostiles steer off one another inside 22 m and get a
// hard push apart under 7 m, so a squad cannot collapse into one overlapping
// blob while everyone chases the same player.
const AI_SEPARATION_RADIUS = 22;
const AI_SEPARATION_MIN = 7;
const AI_JINK_MIN = 2.2;
const AI_JINK_MAX = 4.2;
const AI_ATTACK_BOB = 2.5;

// Combat feel: the lead pipper is shown in a 24° acquisition cone, but the
// micro-gimbal only bends a shot once the *lead point* is within 6° of the
// nose. That keeps aiming a skill instead of a 24° auto-snap.
const ASSIST_RANGE = 115;
const LEAD_CONE_RAD = THREE.MathUtils.degToRad(24);
const AIM_ASSIST_RAD = THREE.MathUtils.degToRad(6);
// Sticky lock hysteresis: once acquired, a target is kept through a 36° cone
// and up to 135 m, and only dropped after line of sight has been broken for
// more than 0.6 s. Acquisition is still the original 24° / 115 m.
const LEAD_RETAIN_CONE_RAD = THREE.MathUtils.degToRad(36);
const LEAD_RETAIN_RANGE = 135;
const TARGET_LOS_INTERVAL = 0.1;
const TARGET_LOS_GRACE = 0.6;
// Every hostile primes the player for 1.2 s before a burst. The cue is a
// pulsing glow at the hostile's nose, not a line to the player: no connector
// mesh is drawn between the two drones. The timer still drives the HUD
// incoming chevron.
const AIM_TELEGRAPH_TIME = 1.2;
const AIM_CHARGE_SIZE = 2.4;
const AIM_CHARGE_OPACITY = 0.8;
// Death spiral: the stabiliser is killed, gravity takes over and the hull
// burns until it hits terrain/props or the timeout. The explosion happens on
// impact, not at the moment health reaches zero.
const DEATH_FALL_GRAVITY = 13.5;
const DEATH_MAX_TIME = 6.0;
const DEATH_SMOKE_INTERVAL = 0.1;
const DEATH_MIN_SPIN = 4.5;
const DEATH_MAX_SPIN = 11.0;

// Secondary ordnance: four homing missiles per life, fired only with a sticky
// lock. They reuse the bolt sweep (terrain, props, enemies) and the pooled
// smoke/explosion effects, so there is no second collision path or new light.
const MISSILE_COUNT = 4;
const MISSILE_SPEED = 90;
const MISSILE_TURN_RATE = 2.6; // rad/s
const MISSILE_LIFE = 7.0;
const MISSILE_COOLDOWN = 1.6;
const MISSILE_DAMAGE = 70;
const MISSILE_SPLASH_RADIUS = 9;
const MISSILE_SMOKE_INTERVAL = 0.08;

// Impact reactions are pooled: one world-space quad per slot, aged in the
// shader from a spawn timestamp, so a hit only writes a few vertices and the
// per-frame cost is one uniform update.
const IMPACT_DECAL_COUNT = 24;
const SCORCH_LIFE = 3.0;
const IMPACT_FLARE_LIFE = 0.22;
// Each decal is a 3x3 patch, laid flat in the terrain's tangent plane and then
// lifted as a whole above the highest ground under it so a 2 m scorch on a
// slope cannot bury its edges in the sand.
const DECAL_GRID = 3;
const DECAL_VERTS = DECAL_GRID * DECAL_GRID;
const DECAL_LIFT = 0.08;

// Shield hit flashes: eight billboarded hex-grid quads from one batched mesh.
// A hit writes four vertices; age and expansion are driven by uTime.
const SHIELD_RIPPLE_COUNT = 8;
const SHIELD_RIPPLE_LIFE = 0.35;
const ENEMY_SHIELD_SIZE = 5.2;
// The player dome sits ~2 m from the hull, so a chase camera can end up
// inside it. 3.2 keeps it off the lens; at 4.2 one hit white-washed the frame
// and buried the damage glitch.
const PLAYER_SHIELD_SIZE = 3.2;

// Enemy deaths break into pooled shards and a short smoke batch. Both are
// capped and reused, so a long session cannot grow the scene.
const FRAGMENT_COUNT = 18;
const FRAGMENT_PER_DEATH = 6;
const FRAGMENT_LIFE = 4.0;
const SMOKE_PUFF_COUNT = 12;
const SMOKE_PUFF_LIFE = 1.4;

// Shortest signed angle from `current` to `target`, so a hostile banks into
// the turn it is actually making instead of spinning the long way round.
function shortestAngle(target, current) {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

// Every stage must expose the same attribute set for mergeGeometries to work.
function withStage(geometry, stage) {
  const count = geometry.attributes.position.count;
  geometry.deleteAttribute('uv');
  geometry.setAttribute('aStage', new THREE.BufferAttribute(new Float32Array(count).fill(stage), 1));
  geometry.setAttribute('aSparkDir', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aSparkSeed', new THREE.BufferAttribute(new Float32Array(count), 1));
  geometry.setAttribute('aSparkCorner', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  return geometry;
}

// Sparks are billboarded in the vertex shader: each is one quad whose corners
// are placed on screen around the spark origin, so it never turns edge-on. The
// per-spark length is derived from its seed to keep the attribute count down.
function createSparkGeometry(coreRadius) {
  const positions = [];
  const normals = [];
  const dirs = [];
  const seeds = [];
  const corners = [];
  const indices = [];

  for (let i = 0; i < BOLT_SPARKS; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radial = 0.5 + Math.random() * 0.9;
    const dir = new THREE.Vector3(
      Math.cos(angle) * radial,
      Math.sin(angle) * radial,
      -1.1 - Math.random() * 0.5
    ).normalize();
    const cx = Math.cos(angle) * coreRadius * 4.5;
    const cy = Math.sin(angle) * coreRadius * 4.5;
    const startZ = -BOLT_LENGTH * (0.55 + Math.random() * 0.15);
    const seed = Math.random();
    const base = positions.length / 3;

    for (const [cxCorner, cyCorner] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
      positions.push(cx, cy, startZ);
      normals.push(0, 0, 1);
      dirs.push(dir.x, dir.y, dir.z);
      seeds.push(seed);
      corners.push(cxCorner, cyCorner);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aStage', new THREE.Float32BufferAttribute(new Array(positions.length / 3).fill(2), 1));
  geometry.setAttribute('aSparkDir', new THREE.Float32BufferAttribute(dirs, 3));
  geometry.setAttribute('aSparkSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geometry.setAttribute('aSparkCorner', new THREE.Float32BufferAttribute(corners, 2));
  geometry.setIndex(indices);
  return geometry;
}

function createBoltGeometry(coreRadius) {
  const core = new THREE.CylinderGeometry(coreRadius, coreRadius, BOLT_LENGTH, 8, 1);
  core.rotateX(Math.PI / 2);

  const envelope = new THREE.CylinderGeometry(
    coreRadius * 4.0,
    coreRadius * 4.0,
    BOLT_LENGTH * 1.05,
    12,
    1,
    true
  );
  envelope.rotateX(Math.PI / 2);

  const sparks = createSparkGeometry(coreRadius);
  const merged = mergeGeometries([
    withStage(core, 0),
    withStage(envelope, 1),
    withStage(sparks, 2),
  ]);

  core.dispose();
  envelope.dispose();
  sparks.dispose();

  // The shader pushes sparks up to ~2.5 m behind the geometry, so the default
  // bounding sphere from the baked positions would cull them too early.
  merged.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -0.8), 3.2);
  return merged;
}

// Premultiplied alpha: the core is opaque so a bright sky cannot wash its
// colour out, while the wider envelope and the sparks blend as translucent
// plasma. Brightness is HDR so the whole bolt still reaches the bloom pass.
function createBoltMaterial(color, intensity) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: intensity },
      uTime: { value: 0 },
    },
    vertexShader: `
      attribute float aStage;
      attribute vec3 aSparkDir;
      attribute float aSparkSeed;
      attribute vec2 aSparkCorner;
      uniform float uTime;
      varying float vStage;
      varying float vSparkFade;
      varying float vAxisT;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vStage = aStage;
        vAxisT = position.z / 1.8;
        float sparkFade = 1.0;
        vec4 mvPosition;

        if (aStage > 1.5) {
          float phase = fract(uTime * 1.4 + aSparkSeed);
          float streakLen = 0.18 + fract(aSparkSeed * 7.31) * 0.24;
          float streakHalfWidth = 0.014 + fract(aSparkSeed * 3.7) * 0.012;
          vec3 origin = position + aSparkDir * (phase * 2.2);
          mvPosition = modelViewMatrix * vec4(origin, 1.0);

          // Screen-space axes: streaks run along the bolt's projected axis.
          vec2 axisRaw = (modelViewMatrix * vec4(0.0, 0.0, -1.0, 0.0)).xy;
          float axisLen = length(axisRaw);
          vec2 axis = axisLen > 0.001 ? axisRaw / axisLen : vec2(0.0, 1.0);
          vec2 perp = vec2(-axis.y, axis.x);
          mvPosition.xy += perp * (aSparkCorner.x * streakHalfWidth) + axis * (aSparkCorner.y * streakLen);

          sparkFade = smoothstep(0.0, 0.12, phase) * (1.0 - phase);
        } else {
          mvPosition = modelViewMatrix * vec4(position, 1.0);
        }

        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        vSparkFade = sparkFade;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying float vStage;
      varying float vSparkFade;
      varying float vAxisT;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        vec3 color;
        float alpha;

        // Taper both tips so the bolt reads as plasma, not a neon bar.
        float tip = 1.0 - smoothstep(0.34, 0.48, abs(vAxisT));

        if (vStage < 0.5) {
          color = mix(uColor, vec3(1.0), 0.3) * uIntensity;
          alpha = tip;
        } else if (vStage < 1.5) {
          float rim = pow(1.0 - facing, 1.8);
          color = uColor * uIntensity * 0.5;
          alpha = (0.35 + rim * 0.5) * tip;
        } else {
          color = uColor * uIntensity;
          alpha = vSparkFade * 0.9;
        }

        gl_FragColor = vec4(color * alpha, alpha);
      }
    `,
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

// One glowing ball reused for every shot: it is scaled up and faded over 60 ms,
// never spawned per projectile. The colour is above 1.0 linear so it blooms.
function createMuzzleFlash() {
  const mesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.14, 1),
    new THREE.MeshBasicMaterial({
      // Cool white: a warm triple turns the flash into a plain white disc under
      // ACES, while blue-leaning values keep a trace of plasma colour.
      color: new THREE.Color(1.9, 2.2, 2.5),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  mesh.name = 'muzzle-flash';
  mesh.visible = false;
  mesh.frustumCulled = false;
  return mesh;
}

// Hex-grid shield flash at a hit point. The quad is billboarded in the vertex
// shader from a world-space centre, so no per-frame matrix work and one draw
// call for every live ripple.
function createShieldRipples(count) {
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const birth = new Float32Array(count * 4);
  const life = new Float32Array(count * 4);
  const sizes = new Float32Array(count * 4);
  const seeds = new Float32Array(count * 4);
  const colors = new Float32Array(count * 4 * 3);
  const indices = [];

  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < count; i++) {
    const base = i * 4;
    corners.forEach(([cu, cv], v) => {
      uvs[(base + v) * 2] = cu;
      uvs[(base + v) * 2 + 1] = cv;
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geometry = new THREE.BufferGeometry();
  const dynamic = (array, size) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', dynamic(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aBirth', dynamic(birth, 1));
  geometry.setAttribute('aLife', dynamic(life, 1));
  geometry.setAttribute('aSize', dynamic(sizes, 1));
  geometry.setAttribute('aSeed', dynamic(seeds, 1));
  geometry.setAttribute('aColor', dynamic(colors, 3));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      uniform float uTime;
      attribute float aBirth;
      attribute float aLife;
      attribute float aSize;
      attribute float aSeed;
      attribute vec3 aColor;
      varying vec2 vUv;
      varying float vAge;
      varying float vAlive;
      varying float vSeed;
      varying vec3 vColor;

      void main() {
        vUv = uv;
        vAge = aLife > 0.0 ? clamp((uTime - aBirth) / aLife, 0.0, 1.0) : 1.0;
        vAlive = aLife > 0.0 ? 1.0 : 0.0;
        vSeed = aSeed;
        vColor = aColor;

        // Billboard: centre stays world-anchored, the quad grows in view space.
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        mvPosition.xy += uv * aSize;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vAge;
      varying float vAlive;
      varying float vSeed;
      varying vec3 vColor;

      float hexDist(vec2 p) {
        p = abs(p);
        return max(p.x, p.x * 0.5 + p.y * 0.8660254);
      }

      void main() {
        if (vAlive < 0.5) discard;

        vec2 p = vUv;
        float r = length(p);

        // Hex cells over the shield face.
        vec2 uv = p * 4.0 + vSeed * 7.0;
        vec2 cellSize = vec2(1.0, 1.7320508);
        vec2 halfCell = cellSize * 0.5;
        vec2 a = mod(uv, cellSize) - halfCell;
        vec2 b = mod(uv - halfCell, cellSize) - halfCell;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        float edge = smoothstep(0.38, 0.5, hexDist(gv));

        // Ring expands across the face while the hit core fades.
        float ring = exp(-pow((r - vAge * 0.95) / 0.10, 2.0));
        float core = exp(-pow(r / 0.18, 2.0)) * (1.0 - vAge);
        float fade = 1.0 - smoothstep(0.75, 1.0, r);
        float alpha = ((1.0 - edge) * (0.18 + ring * 0.9) + core * 0.8) * fade * (1.0 - vAge);
        vec3 color = vColor * (0.5 + ring * 1.8 + core * 2.2);

        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'shield-ripples';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;

  return { mesh, geometry, material, positions, birth, life, sizes, seeds, colors };
}

// Smoke puffs for an enemy death: one batched mesh of billboarded quads that
// rise and fade. Dark alpha, not additive, so they read against bright sky.
function createSmokePuffs(count) {
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const birth = new Float32Array(count * 4);
  const life = new Float32Array(count * 4);
  const sizes = new Float32Array(count * 4);
  const seeds = new Float32Array(count * 4);
  const indices = [];

  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < count; i++) {
    const base = i * 4;
    corners.forEach(([cu, cv], v) => {
      uvs[(base + v) * 2] = cu;
      uvs[(base + v) * 2 + 1] = cv;
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geometry = new THREE.BufferGeometry();
  const dynamic = (array, size) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', dynamic(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aBirth', dynamic(birth, 1));
  geometry.setAttribute('aLife', dynamic(life, 1));
  geometry.setAttribute('aSize', dynamic(sizes, 1));
  geometry.setAttribute('aSeed', dynamic(seeds, 1));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      uniform float uTime;
      attribute float aBirth;
      attribute float aLife;
      attribute float aSize;
      attribute float aSeed;
      varying vec2 vUv;
      varying float vAge;
      varying float vAlive;
      varying float vSeed;

      void main() {
        vUv = uv;
        vAge = aLife > 0.0 ? clamp((uTime - aBirth) / aLife, 0.0, 1.0) : 1.0;
        vAlive = aLife > 0.0 ? 1.0 : 0.0;
        vSeed = aSeed;

        vec3 centre = position;
        centre.y += vAge * 2.8;
        vec4 mvPosition = modelViewMatrix * vec4(centre, 1.0);
        mvPosition.xy += uv * aSize * mix(0.55, 1.9, vAge);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vAge;
      varying float vAlive;
      varying float vSeed;

      void main() {
        if (vAlive < 0.5) discard;
        float r = length(vUv);
        float n = 0.72 + 0.28 * sin(vSeed * 31.0 + vUv.x * 5.0 + vUv.y * 7.0);
        float alpha = pow(max(0.0, 1.0 - r), 1.6) * n * (1.0 - vAge) * 0.85;
        vec3 color = mix(vec3(0.11, 0.09, 0.08), vec3(0.025, 0.024, 0.022), vAge);
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'death-smoke';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  return { mesh, geometry, material, positions, birth, life, sizes, seeds };
}

// Soft round sprite for the existing kill burst. The plain square points read
// as orange blocks at chase distance.
function createSoftSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.4, 'rgba(255,255,255,0.65)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const FORWARD_AXIS = new THREE.Vector3(0, 0, 1);

// A scorch decal is a charred, ragged quad that darkens the surface under it
// and carries a brief ember flash; flares reuse the same pool for hits on
// things that cannot take a decal (props, shields, the player hull). One
// geometry holds every slot, so all live impacts cost a single draw call and
// the shader ages them without touching a buffer per frame.
function createImpactDecals(count) {
  const positions = new Float32Array(count * DECAL_VERTS * 3);
  const uvs = new Float32Array(count * DECAL_VERTS * 2);
  const birth = new Float32Array(count * DECAL_VERTS);
  const life = new Float32Array(count * DECAL_VERTS);
  const flare = new Float32Array(count * DECAL_VERTS);
  const seeds = new Float32Array(count * DECAL_VERTS);
  const colors = new Float32Array(count * DECAL_VERTS * 3);
  const indices = [];

  for (let i = 0; i < count; i++) {
    const base = i * DECAL_VERTS;
    for (let iv = 0; iv < DECAL_GRID; iv++) {
      for (let iu = 0; iu < DECAL_GRID; iu++) {
        const at = (base + iv * DECAL_GRID + iu) * 2;
        uvs[at] = iu / (DECAL_GRID - 1);
        uvs[at + 1] = iv / (DECAL_GRID - 1);
      }
    }
    for (let iv = 0; iv < DECAL_GRID - 1; iv++) {
      for (let iu = 0; iu < DECAL_GRID - 1; iu++) {
        const a = base + iv * DECAL_GRID + iu;
        indices.push(a, a + 1, a + DECAL_GRID + 1, a, a + DECAL_GRID + 1, a + DECAL_GRID);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  const dynamic = (array, size) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', dynamic(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aBirth', dynamic(birth, 1));
  geometry.setAttribute('aLife', dynamic(life, 1));
  geometry.setAttribute('aFlare', dynamic(flare, 1));
  geometry.setAttribute('aSeed', dynamic(seeds, 1));
  geometry.setAttribute('aColor', dynamic(colors, 3));
  geometry.setIndex(indices);
  // The slots live all over the arena, so the baked bounds would cull them.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      uniform float uTime;
      attribute float aBirth;
      attribute float aLife;
      attribute float aFlare;
      attribute float aSeed;
      attribute vec3 aColor;
      varying vec2 vUv;
      varying float vAge;
      varying float vAlive;
      varying float vFlare;
      varying float vSeed;
      varying vec3 vColor;

      void main() {
        vUv = uv;
        vAge = aLife > 0.0 ? clamp((uTime - aBirth) / aLife, 0.0, 1.0) : 1.0;
        vAlive = aLife > 0.0 ? 1.0 : 0.0;
        vFlare = aFlare;
        vSeed = aSeed;
        vColor = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vAge;
      varying float vAlive;
      varying float vFlare;
      varying float vSeed;
      varying vec3 vColor;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }

      float valueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        if (vAlive < 0.5) discard;

        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float grain = 0.62 + 0.38 * valueNoise(vUv * 7.0 + vSeed * 23.0);
        float ragged = 0.72 + 0.28 * valueNoise(vUv * 3.0 + vSeed * 7.0);
        float mask = 1.0 - smoothstep(0.35 * ragged, 1.0, r);

        // The scorch is opaque enough to hide the sand underneath and cools
        // from hot impact orange to near-black over its life. Flares are a
        // short, bright impact flash instead.
        float charFade = smoothstep(0.0, 0.05, vAge) * (1.0 - smoothstep(0.6, 1.0, vAge));
        float alpha = mask * grain * (vFlare > 0.5 ? 1.0 - vAge : charFade);
        vec3 color = vFlare > 0.5
          ? mix(vColor * 1.8, vec3(0.25, 0.08, 0.02), vAge)
          : mix(vec3(0.30, 0.11, 0.035), vec3(0.02, 0.017, 0.014), smoothstep(0.0, 0.22, vAge));

        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'impact-decals';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  return { mesh, geometry, material, positions, birth, life, flare, seeds, colors };
}

export class CombatManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.hazardZones = options.hazardZones || [];
    this.getGroundHeight = options.getGroundHeight || (() => 0);
    // Same collision spheres the drone and camera use: a bolt now stops on
    // rocks, trees and buildings instead of flying through them. The shared
    // grid is built once with the world; passing it in avoids a second copy.
    this.propColliders = options.propColliders || [];
    this.colliderGrid = options.colliderGrid || createColliderGrid(this.propColliders);
    this._nearColliders = [];
    this.arenaRadius = options.arenaRadius ?? 390;
    this.initialPlayerPosition = options.playerPosition
      ? options.playerPosition.clone()
      : new THREE.Vector3(0, 0, 0);
    this.hazardDamageTimer = 0;

    // Hull and gun come from the equipped airframe; 1000 / 20 dmg / 0.16 s is
    // the starter baseline every other drone trades against.
    this.playerMaxHealth = options.hull ?? 1000;
    this.playerHealth = this.playerMaxHealth;
    this.playerWeapon = {
      damage: 20,
      cooldown: 0.16,
      speed: 165,
      magSize: 24,
      reloadTime: 2.0,
      ...(options.weapon || {}),
    };
    // Magazine state: firing consumes one round; an empty magazine blocks the
    // trigger and starts a reload, and KeyR starts one manually when not full.
    this.magSize = this.playerWeapon.magSize;
    this.reloadDuration = this.playerWeapon.reloadTime;
    this.ammo = this.magSize;
    this.reloadTimer = 0;
    this.isReloading = false;
    // Enemy scaling for campaign waves: health, damage and fire rate all
    // multiply by this. 1 is the sandbox behaviour.
    this.difficulty = 1;
    // Sandbox hostiles respawn forever; a campaign wave is finite and the run
    // manager decides when the next group arrives.
    this.autoRespawn = true;
    // Ability hooks: a shield scales all incoming damage down, a cloak hides
    // the player from enemy targeting, and every shot bumps a counter so a
    // cloak can break the frame the player fires.
    this.playerDamageScale = 1;
    this.playerCloaked = false;
    this.playerShotCount = 0;
    this.collisionMinSpeed = 8;
    this.collisionDamagePerMps = 6;
    // Damage recorded during a frame; drained by update() into one HUD event.
    this.pendingDamage = [];
    this.kills = 0;
    this.score = 0;
    this.isPlayerDead = false;
    this.respawnTimer = 0;

    this.projectiles = [];
    // The lead pipper solves for `playerLaserSpeed`; derive it from the gun so
    // a weapon swap can never make the marker disagree with the bolt.
    this.playerLaserSpeed = this.playerWeapon.speed;
    // Enemy bolts cover the new 110 m fire range in ~1.2 s instead of 1.6 s,
    // which keeps the 30 m attack band dodgeable rather than trivial.
    this.enemyLaserSpeed = 95;
    this.laserCooldown = 0;

    this.boltTime = 0;
    this.playerBoltGeo = createBoltGeometry(0.045);
    // Bolt colours are pushed above 1.0 in linear space so the HDR bloom pass
    // picks them up; terrain stays under its threshold and renders matte.
    this.playerBoltMat = createBoltMaterial('#38bdf8', 1.8);

    this.enemyBoltGeo = createBoltGeometry(0.05);
    // Red carries little luminance, so it needs a higher multiplier than cyan
    // to cross the same bloom threshold.
    this.enemyBoltMat = createBoltMaterial('#ef4444', 2.4);

    // Missiles: one shared cone geometry/material and a fixed four-mesh pool.
    // Created before `applyCsmToScene`, so the standard material is patched
    // like the rest of the lit scene.
    this.missileGeometry = new THREE.ConeGeometry(0.15, 1.15, 6);
    this.missileGeometry.rotateX(Math.PI / 2);
    this.missileMaterial = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.55,
      roughness: 0.35,
      emissive: '#f97316',
      emissiveIntensity: 1.2,
    });
    this.missilePool = [];
    this.missiles = [];
    this.missileAmmo = MISSILE_COUNT;
    this.missileMax = MISSILE_COUNT;
    this.missileCooldown = 0;
    for (let i = 0; i < MISSILE_COUNT; i++) {
      const mesh = new THREE.Mesh(this.missileGeometry, this.missileMaterial);
      mesh.visible = false;
      this.scene.add(mesh);
      this.missilePool.push(mesh);
    }

    // Bolt meshes are pooled too: the geometry and material are shared, so a
    // shot only borrows a mesh and a hit hides it again. No scene-graph churn
    // and no allocation on the firing path.
    this.playerBoltPool = [];
    this.enemyBoltPool = [];
    this._sweepTo = new THREE.Vector3();
    this._decalTangent = new THREE.Vector3();
    this._decalBitangent = new THREE.Vector3();

    this.playerLightColor = new THREE.Color('#38bdf8');
    this.enemyLightColor = new THREE.Color('#f87171');
    this.boltLights = [];
    for (let i = 0; i < BOLT_LIGHT_COUNT; i++) {
      const light = new THREE.PointLight(0xffffff, 0, BOLT_LIGHT_DISTANCE, 2);
      light.name = 'bolt-light';
      this.scene.add(light);
      this.boltLights.push(light);
    }
    this._claimedBolts = [];

    // Muzzle flash: one pooled ball plus a 0..1 glow the player drone reads to
    // light its front arms. Fired only after the cooldown check passes.
    this.muzzleMesh = createMuzzleFlash();
    this.scene.add(this.muzzleMesh);
    this.muzzlePosition = new THREE.Vector3();
    this.muzzleTimer = 0;
    this.muzzleGlow = 0;

    const decals = createImpactDecals(IMPACT_DECAL_COUNT);
    this.decalMesh = decals.mesh;
    this.decalGeometry = decals.geometry;
    this.decalMaterial = decals.material;
    this.decalPositions = decals.positions;
    this.decalBirth = decals.birth;
    this.decalLife = decals.life;
    this.decalFlare = decals.flare;
    this.decalSeeds = decals.seeds;
    this.decalColors = decals.colors;
    this.decalCursor = 0;
    this.scene.add(this.decalMesh);

    const ripples = createShieldRipples(SHIELD_RIPPLE_COUNT);
    this.shieldMesh = ripples.mesh;
    this.shieldGeometry = ripples.geometry;
    this.shieldMaterial = ripples.material;
    this.shieldPositions = ripples.positions;
    this.shieldBirth = ripples.birth;
    this.shieldLife = ripples.life;
    this.shieldSizes = ripples.sizes;
    this.shieldSeeds = ripples.seeds;
    this.shieldColors = ripples.colors;
    this.shieldCursor = 0;
    this.playerShieldColor = new THREE.Color('#7dd3fc');
    this.scene.add(this.shieldMesh);

    const smoke = createSmokePuffs(SMOKE_PUFF_COUNT);
    this.smokeMesh = smoke.mesh;
    this.smokeGeometry = smoke.geometry;
    this.smokeMaterial = smoke.material;
    this.smokePositions = smoke.positions;
    this.smokeBirth = smoke.birth;
    this.smokeLife = smoke.life;
    this.smokeSizes = smoke.sizes;
    this.smokeSeeds = smoke.seeds;
    this.smokeCursor = 0;
    this.scene.add(this.smokeMesh);
    this.explosionSprite = createSoftSprite();

    // Hull shards are one shared geometry/material and a capped mesh pool; a
    // death only re-arms six of them and hides them again after a few seconds.
    this.fragmentGeometry = new THREE.TetrahedronGeometry(0.48, 0);
    this.fragmentGeometry.scale(1, 0.6, 1.25);
    this.fragmentMaterial = new THREE.MeshStandardMaterial({
      color: '#3b4657',
      metalness: 0.55,
      roughness: 0.45,
      emissive: '#7f1d1d',
      emissiveIntensity: 0.3,
    });
    this.fragments = [];
    this.fragmentCursor = 0;
    for (let i = 0; i < FRAGMENT_COUNT; i++) {
      const mesh = new THREE.Mesh(this.fragmentGeometry, this.fragmentMaterial);
      mesh.castShadow = true;
      mesh.visible = false;
      this.scene.add(mesh);
      this.fragments.push({
        mesh,
        active: false,
        rest: false,
        age: 0,
        life: FRAGMENT_LIFE,
        baseScale: 1,
        velocity: new THREE.Vector3(),
        spin: new THREE.Vector3(),
      });
    }

    // Aim telegraph: a red charge glow at the hostile's nose, not a beam. One
    // shared SpriteMaterial is fine because every telegraph pulses together.
    this.aimChargeMat = new THREE.SpriteMaterial({
      map: this.explosionSprite,
      color: new THREE.Color('#ef4444').multiplyScalar(2.2),
      transparent: true,
      opacity: AIM_CHARGE_OPACITY,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Sticky acquisition state. The same target survives a cluster of closer
    // hostiles until it leaves the retention cone or LOS is lost too long.
    this.lockedEnemy = null;

    this.explosions = [];
    this.enemies = [];
    this.initEnemies();
  }

  // Spawn on a 120–220 m ring around the player, at local terrain height + 15,
  // and keep every point inside the playable arena (radius − 40). Near the
  // arena edge the ring is biased inward so it still fits.
  _ringSpawnPositions(playerPos, count) {
    const maxRadius = Math.max(60, this.arenaRadius - 40);
    const playerRadius = Math.hypot(playerPos.x, playerPos.z);
    const inwardAngle = Math.atan2(-playerPos.z, -playerPos.x);
    const nearEdge = playerRadius > maxRadius - 220;
    const baseAngle = Math.random() * Math.PI * 2;
    const positions = [];

    for (let i = 0; i < count; i++) {
      let chosen = null;

      for (let attempt = 0; attempt < 40; attempt++) {
        const angle = nearEdge
          ? inwardAngle + (Math.random() - 0.5) * Math.PI
          : baseAngle + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
        const distance = 120 + Math.random() * 100;
        const x = playerPos.x + Math.cos(angle) * distance;
        const z = playerPos.z + Math.sin(angle) * distance;

        if (Math.hypot(x, z) <= maxRadius) {
          chosen = { x, z };
          break;
        }
      }

      if (!chosen) {
        const x = playerPos.x + Math.cos(inwardAngle) * 120;
        const z = playerPos.z + Math.sin(inwardAngle) * 120;
        const radial = Math.hypot(x, z);
        const scale = radial > maxRadius ? maxRadius / radial : 1;
        chosen = { x: x * scale, z: z * scale };
      }

      positions.push(new THREE.Vector3(
        chosen.x,
        this.getGroundHeight(chosen.x, chosen.z) + 15,
        chosen.z
      ));
    }

    return positions;
  }

  _createEnemy(index, pos, isBoss = false) {
    const droneGroup = this._createEnemyDroneMesh(isBoss);
    if (isBoss) droneGroup.scale.setScalar(BOSS_MESH_SCALE);
    droneGroup.position.copy(pos);
    this.scene.add(droneGroup);

    const aimCharge = new THREE.Sprite(this.aimChargeMat);
    aimCharge.visible = false;
    aimCharge.scale.setScalar(AIM_CHARGE_SIZE);
    aimCharge.renderOrder = 5;
    this.scene.add(aimCharge);

    // Death fire is parented to the hull so it follows the tumble for free.
    // One material per hostile keeps the flicker independent; five drones is a
    // trivial material count and the texture is shared.
    const deathFire = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.explosionSprite,
        color: new THREE.Color('#fb923c').multiplyScalar(1.6),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        // The sprite sits inside the hull; without this the chassis hides the
        // flame from most chase angles.
        depthTest: false,
      })
    );
    deathFire.position.set(0, 0.42, 0);
    deathFire.scale.setScalar(4.0);
    deathFire.renderOrder = 5;
    deathFire.visible = false;
    droneGroup.add(deathFire);

    return {
      id: index,
      mesh: droneGroup,
      position: pos.clone(),
      velocity: new THREE.Vector3(),
      rotation: new THREE.Euler(0, 0, 0),
      patrolCenter: pos.clone(),
      patrolAngle: Math.random() * Math.PI * 2,
      patrolRadius: 35 + Math.random() * 20,
      isBoss,
      hitRadius: isBoss ? BOSS_HIT_RADIUS : ENEMY_HIT_RADIUS,
      health: isBoss ? BOSS_HEALTH : 60,
      maxHealth: isBoss ? BOSS_HEALTH : 60,
      // Measured each frame from actual displacement; the lead solver uses it
      // directly instead of inventing a dt at the moment of firing.
      _prevPos: pos.clone(),
      // Aim telegraph and death-spiral state. Both are reset on revive.
      aimCharge,
      deathFire,
      telegraphTimer: 0,
      dying: false,
      deathTimer: 0,
      deathSmokeTimer: 0,
      deathVelocity: new THREE.Vector3(),
      deathSpin: new THREE.Vector3(),
      bossOrbitDir: Math.random() < 0.5 ? -1 : 1,
      bossBob: Math.random() * Math.PI * 2,
      bossEnraged: false,
      // 1 = baseline; campaign waves can push individual hostiles faster.
      speedScale: 1,
      // Set by an EMP: frozen and unable to fire until it ticks down.
      stunTimer: 0,
      // AI state machine: PATROL → SEARCH → CHASE → ATTACK → EVADE.
      aiState: 'PATROL',
      aiStateTime: 0,
      aiLosTimer: 0,
      aiHasLos: false,
      aiLastSeen: pos.clone(),
      aiEvadeCooldown: 0,
      aiEvadeLimit: AI_EVADE_TIME,
      aiSearchAngle: Math.random() * Math.PI * 2,
      aiStrafeDir: Math.random() < 0.5 ? -1 : 1,
      aiJinkTimer: 1 + Math.random() * 2,
      aiPitch: 0,
      aiRoll: 0,
      // Sticky player lock: measured LOS for the retained target only.
      _targetLosTimer: 0,
      _targetHasLos: true,
      _targetLosLost: 0,
      // Velocity is exponentially smoothed from displacement (see update).
      _rawVelocity: new THREE.Vector3(),
      _velocityInit: false,
      isDead: false,
      respawnTimer: 0,
      fireCooldown: 1.5 + Math.random() * 1.5,
      rotors: droneGroup.userData.rotors || []
    };
  }

  initEnemies() {
    const starts = this._ringSpawnPositions(this.initialPlayerPosition, SANDBOX_HOSTILES + 1);
    starts.forEach((pos, index) => {
      const isBoss = index === SANDBOX_HOSTILES;
      const enemy = this._createEnemy(index + 1, pos, isBoss);
      if (isBoss) {
        // Parked from the first frame: the mesh exists so CSM has patched its
        // materials, but a sandbox wave never sees it on radar.
        enemy.isDead = true;
        enemy.respawnTimer = Infinity;
        enemy.mesh.visible = false;
      }
      this.enemies.push(enemy);
    });
  }

  setDifficulty(multiplier) {
    this.difficulty = Math.max(0.5, multiplier);
  }

  liveEnemyCount() {
    return this.enemies.reduce((count, enemy) => count + (enemy.isDead ? 0 : 1), 0);
  }

  clearEnemies() {
    for (const enemy of this.enemies) {
      if (enemy.dying) this._detonateEnemy(enemy);
      enemy.isDead = true;
      enemy.dying = false;
      enemy.deathFire.visible = false;
      this._cancelTelegraph(enemy);
      enemy.respawnTimer = Infinity;
      enemy.mesh.visible = false;
    }
  }

  /**
   * Fresh sortie on an already-built map: full hull, loaded gun and missile
   * rack, no active lock, and a clean score/kill tally. Called before the
   * CampaignRun is constructed so that run's kill baseline starts at zero.
   */
  resetForRun(playerPhysics) {
    this.isPlayerDead = false;
    this.respawnTimer = 0;
    this.playerHealth = this.playerMaxHealth;
    this.playerDamageScale = 1;
    this.playerCloaked = false;
    this.playerShotCount = 0;
    this.pendingDamage = [];
    this.hazardDamageTimer = 0;

    this.ammo = this.magSize;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.laserCooldown = 0;
    this.missileAmmo = this.missileMax;
    this.missileCooldown = 0;
    this._clearMissiles();
    this.lockedEnemy = null;

    this.kills = 0;
    this.score = 0;

    if (playerPhysics) {
      playerPhysics.position.set(0, 2, 0);
      playerPhysics.velocity.set(0, 0, 0);
      playerPhysics.rotation.set(0, 0, 0);
      playerPhysics.throttle = 0;
      playerPhysics.boostGauge = 1;
      playerPhysics.boostCooldown = 0;
      playerPhysics.boostReady = true;
      playerPhysics.isBoosting = false;
      playerPhysics.isBraking = false;
      // Spawn the new wave around the reset position, not wherever the
      // previous sortie ended.
      this._playerPosition = playerPhysics.position;
    }

    this.clearEnemies();
  }

  /** EMP Blast: freeze every live hostile inside `radius` for `duration`. */
  stunEnemies(duration, radius) {
    const origin = this._playerPosition ?? this.initialPlayerPosition;
    let affected = 0;
    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      if (enemy.position.distanceTo(origin) > radius) continue;
      enemy.stunTimer = Math.max(enemy.stunTimer, duration);
      affected += 1;
    }
    return affected;
  }

  /**
   * Campaign wave: revive the first `count` hostiles at ring positions around
   * the player and park the rest. Meshes are only built when a wave is bigger
   * than the pool, so a level never churns the scene graph.
   */
  spawnWave(count, { health = 60, speed = 1 } = {}) {
    const origin = this._playerPosition ?? this.initialPlayerPosition;
    const spawns = this._ringSpawnPositions(origin, count);

    // The boss entry lives in the same pool but is never part of a wave, so
    // hostiles are collected by role rather than by array index.
    const hostiles = this.enemies.filter((enemy) => !enemy.isBoss);
    while (hostiles.length < count) {
      const pos = spawns[hostiles.length] ?? spawns[0] ?? origin;
      const created = this._createEnemy(this.enemies.length + 1, pos);
      this.enemies.push(created);
      hostiles.push(created);
    }

    for (const enemy of this.enemies) {
      if (!enemy.isBoss) continue;
      if (enemy.dying) this._detonateEnemy(enemy);
      enemy.isDead = true;
      enemy.dying = false;
      enemy.deathFire.visible = false;
      this._cancelTelegraph(enemy);
      enemy.respawnTimer = Infinity;
      enemy.mesh.visible = false;
    }

    hostiles.forEach((enemy, index) => {
      if (index >= count) {
        if (enemy.dying) this._detonateEnemy(enemy);
        enemy.isDead = true;
        enemy.dying = false;
        enemy.deathFire.visible = false;
        this._cancelTelegraph(enemy);
        enemy.respawnTimer = Infinity;
        enemy.mesh.visible = false;
        return;
      }
      const pos = spawns[index] ?? spawns[0] ?? origin;
      if (enemy.dying) this._detonateEnemy(enemy);
      enemy.isDead = false;
      enemy.health = health;
      enemy.maxHealth = health;
      enemy.position.copy(pos);
      enemy.velocity.set(0, 0, 0);
      enemy.patrolCenter.copy(pos);
      enemy.patrolAngle = Math.random() * Math.PI * 2;
      enemy.patrolRadius = 35 + Math.random() * 20;
      enemy.speedScale = speed;
      enemy.stunTimer = 0;
      enemy.fireCooldown = 1.2 + Math.random() * 1.5;
      this._resetEnemyAI(enemy, pos);
      enemy.mesh.position.copy(pos);
      enemy.mesh.visible = true;
    });
  }

  _createEnemyDroneMesh(isBoss = false) {
    const group = new THREE.Group();
    const darkMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#2a1d3d' : '#1e293b',
      metalness: 0.85,
      roughness: 0.25,
    });
    const redMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#f59e0b' : '#ef4444',
      emissive: isBoss ? '#b45309' : '#b91c1c',
      emissiveIntensity: isBoss ? 1.1 : 0.7,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 1.0), darkMat);
    body.castShadow = true;
    group.add(body);

    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.15, 0.3), redMat);
    eye.position.set(0, 0.05, 0.45);
    group.add(eye);

    const rotors = [];
    const bladeMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.6 });
    const armPositions = [
      { x: -1.5, z: -0.9 },
      { x: 1.5, z: -0.9 },
      { x: 1.5, z: 0.9 },
      { x: -1.5, z: 0.9 }
    ];

    armPositions.forEach((pos) => {
      const dist = Math.hypot(pos.x, pos.z);
      const angle = Math.atan2(pos.x, pos.z);

      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, dist, 8), darkMat);
      arm.position.set(pos.x / 2, 0, pos.z / 2);
      arm.rotation.x = Math.PI / 2;
      arm.rotation.z = -angle;
      group.add(arm);

      const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 10), redMat);
      mount.position.set(pos.x, 0.05, pos.z);
      group.add(mount);

      const rotor = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.03, 0.2), bladeMat);
      rotor.position.set(pos.x, 0.16, pos.z);
      group.add(rotor);
      rotors.push(rotor);
    });

    if (isBoss) {
      // Armour pods and a dorsal spine: at 2.4x scale this is what makes the
      // boss silhouette read as a different machine, not just a big quad.
      const armourMat = new THREE.MeshStandardMaterial({
        color: '#3f2d55',
        metalness: 0.9,
        roughness: 0.3,
      });
      for (const side of [-1, 1]) {
        const pod = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 1.5), armourMat);
        pod.position.set(side * 1.0, 0.16, -0.1);
        pod.castShadow = true;
        group.add(pod);
      }
      const spine = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 1.6), redMat);
      spine.position.set(0, 0.26, -0.1);
      group.add(spine);
    }

    group.userData.rotors = rotors;
    // Aircraft order (yaw, then pitch, then bank) so the AI's attitude reads
    // correctly instead of pitching in the world frame.
    group.rotation.order = 'YXZ';
    // Thermal tag for the visor's FLIR material swap: the whole hostile drone
    // reads hot, not just its red eye.
    group.traverse((child) => { child.userData.thermal = true; });
    return group;
  }

  /**
   * Boss wave: revive the parked boss at a ring position and park every normal
   * hostile. A boss level is a duel — escorts would only dilute the health bar
   * and the fight's read, so none are spawned here.
   */
  spawnBoss({ health = BOSS_HEALTH, speed = 1, damageScale = BOSS_DAMAGE_SCALE } = {}) {
    const origin = this._playerPosition ?? this.initialPlayerPosition;
    const spawn = this._ringSpawnPositions(origin, 1)[0] ?? origin.clone();

    let boss = this.enemies.find((enemy) => enemy.isBoss);
    if (!boss) {
      boss = this._createEnemy(this.enemies.length + 1, spawn, true);
      this.enemies.push(boss);
    }

    for (const enemy of this.enemies) {
      if (enemy === boss) continue;
      if (enemy.dying) this._detonateEnemy(enemy);
      this._cancelTelegraph(enemy);
      enemy.isDead = true;
      enemy.dying = false;
      enemy.deathFire.visible = false;
      enemy.respawnTimer = Infinity;
      enemy.mesh.visible = false;
    }

    boss.isDead = false;
    boss.dying = false;
    boss.deathTimer = 0;
    boss.deathSmokeTimer = 0;
    boss.deathFire.visible = false;
    this._cancelTelegraph(boss);
    boss.health = health;
    boss.maxHealth = health;
    boss.hitRadius = BOSS_HIT_RADIUS;
    boss.damageScale = damageScale;
    boss.speedScale = speed;
    boss.stunTimer = 0;
    boss.bossEnraged = false;
    boss.bossOrbitDir = Math.random() < 0.5 ? -1 : 1;
    boss.bossBob = Math.random() * Math.PI * 2;
    boss.fireCooldown = 2.2;
    boss.respawnTimer = Infinity;
    boss.position.copy(spawn);
    boss.patrolCenter.copy(spawn);
    boss._prevPos.copy(spawn);
    boss.velocity.set(0, 0, 0);
    boss.mesh.position.copy(spawn);
    boss.mesh.rotation.set(0, 0, 0);
    boss.mesh.scale.setScalar(BOSS_MESH_SCALE);
    boss.mesh.visible = true;
  }

  /** Health-bar data for the HUD; null once the boss is down. */
  bossSnapshot() {
    const boss = this.enemies.find((enemy) => enemy.isBoss && !enemy.isDead);
    if (!boss) return null;
    return {
      health: Math.max(0, Math.round(boss.health)),
      maxHealth: Math.round(boss.maxHealth),
      enraged: boss.bossEnraged,
    };
  }

  _acquireBoltMesh(isEnemy) {
    const pool = isEnemy ? this.enemyBoltPool : this.playerBoltPool;
    const mesh = pool.pop();
    if (mesh) {
      mesh.visible = true;
      return mesh;
    }
    const created = new THREE.Mesh(
      isEnemy ? this.enemyBoltGeo : this.playerBoltGeo,
      isEnemy ? this.enemyBoltMat : this.playerBoltMat
    );
    // FLIR treats bolts as heat sources and swaps them to unlit white.
    created.userData.thermal = true;
    this.scene.add(created);
    return created;
  }

  _releaseBoltMesh(projectile) {
    projectile.mesh.visible = false;
    (projectile.isEnemy ? this.enemyBoltPool : this.playerBoltPool).push(projectile.mesh);
  }

  // ------------------------------------------------------------
  // Fire Player Laser — nose-fixed, with a 6° micro-gimbal
  // ------------------------------------------------------------
  firePlayerLaser(playerPos, playerRot, playerVel) {
    if (this.isPlayerDead || this.laserCooldown > 0 || this.isReloading) return false;
    if (this.ammo <= 0) {
      this.startReload();
      return false;
    }

    const forwardDir = new THREE.Vector3(0, 0, 1).applyEuler(playerRot).normalize();
    const spawnPos = playerPos.clone().add(forwardDir.clone().multiplyScalar(1.2));

    // Micro-gimbal: only bend the bolt toward the *intercept point* once the
    // lead pipper is inside 6° of the nose. Outside that, the shot is straight
    // out of the nose, so centring the target is still the player's job.
    const solution = this.getLeadSolution(playerPos, playerRot, playerVel);
    let fireDir = forwardDir.clone();
    if (solution?.locked) {
      fireDir = solution.point.clone().sub(spawnPos).normalize();
    }
    this.lastShotAssisted = Boolean(solution?.locked);
    // Reactive evasion: a hostile that is locked and sees the shot leave the
    // rail breaks into a jink if its own evade cooldown is ready. Bosses stay
    // on their orbit routine.
    if (solution?.locked && solution.enemy) this._triggerEvasion(solution.enemy);

    const boltVel = fireDir.multiplyScalar(this.playerWeapon.speed).add(playerVel.clone().multiplyScalar(0.3));

    const mesh = this._acquireBoltMesh(false);
    mesh.position.copy(spawnPos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), boltVel.clone().normalize());

    this.projectiles.push({
      mesh,
      position: spawnPos,
      velocity: boltVel,
      isEnemy: false,
      damage: this.playerWeapon.damage,
      life: 2.2
    });

    this._spawnMuzzleFlash(spawnPos, boltVel);
    this.laserCooldown = this.playerWeapon.cooldown;
    this.playerShotCount += 1;
    this.ammo = Math.max(0, this.ammo - 1);
    if (this.ammo === 0) this.startReload();
    return true;
  }

  /** Manual or automatic magazine reload; ignored when already full/busy. */
  startReload() {
    if (this.isReloading || this.isPlayerDead || this.ammo >= this.magSize) return false;
    this.isReloading = true;
    this.reloadTimer = this.reloadDuration;
    return true;
  }

  _triggerEvasion(enemy) {
    if (enemy.isDead || enemy.isBoss || enemy.aiEvadeCooldown > 0) return;
    enemy.aiEvadeCooldown = AI_EVADE_COOLDOWN;
    enemy.aiEvadeLimit = 1.2;
    enemy.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
    this._setAIState(enemy, 'EVADE');
  }

  // Secondary weapon: a homing missile that only leaves the rail with a
  // sticky lock. It steers at a limited turn rate and uses the same segment
  // sweep as the guns, so terrain and props stop it. Ammo is per-life; a
  // respawn refills the rack.
  fireMissile(playerPos, playerRot) {
    if (this.isPlayerDead || this.missileCooldown > 0 || this.missileAmmo <= 0) return false;
    const target = this.lockedEnemy;
    if (!target || target.isDead) return false;

    const forward = FORWARD_AXIS.clone().applyEuler(playerRot).normalize();
    const right = new THREE.Vector3(1, 0, 0).applyEuler(playerRot);
    const side = this.missileAmmo % 2 === 0 ? 1 : -1;
    const spawnPos = playerPos.clone()
      .addScaledVector(forward, 1.5)
      .addScaledVector(right, side * 0.85);
    spawnPos.y -= 0.1;

    const mesh = this.missilePool.pop();
    mesh.visible = true;
    mesh.position.copy(spawnPos);
    mesh.quaternion.setFromUnitVectors(FORWARD_AXIS, forward);

    this.missiles.push({
      mesh,
      position: spawnPos.clone(),
      previous: spawnPos.clone(),
      direction: forward.clone(),
      desired: new THREE.Vector3(),
      target,
      life: MISSILE_LIFE,
      smokeTimer: 0,
    });

    this.missileAmmo -= 1;
    this.missileCooldown = MISSILE_COOLDOWN;
    this._triggerEvasion(target);
    return true;
  }

  _releaseMissile(missile) {
    missile.mesh.visible = false;
    this.missilePool.push(missile.mesh);
  }

  _clearMissiles() {
    for (const missile of this.missiles) this._releaseMissile(missile);
    this.missiles.length = 0;
  }

  _detonateMissile(missile, hit) {
    const point = hit ? hit.point : missile.position.clone();
    this.spawnExplosion(point);
    this._spawnDeathSmoke(point, 2);
    if (hit) this._spawnImpact(hit, false);

    let damaged = false;
    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      const reach = MISSILE_SPLASH_RADIUS + (enemy.hitRadius ?? ENEMY_HIT_RADIUS) * 0.5;
      if (enemy.position.distanceTo(point) > reach) continue;

      enemy.health -= MISSILE_DAMAGE;
      damaged = true;
      this._spawnShieldRipple(point, this.enemyLightColor, ENEMY_SHIELD_SIZE);
      if (enemy.health <= 0) {
        this.kills += 1;
        this.score += enemy.isBoss ? 1500 : 250;
        this._beginEnemyDeath(enemy);
      }
    }

    this._releaseMissile(missile);
    return damaged;
  }

  // Sticky target selection with hysteresis. Acquisition is the original
  // 24° / 115 m cone; an existing lock is retained through 36° / 135 m and a
  // 0.6 s LOS grace, so clustered hostiles cannot make the pipper flicker.
  _updateTargetLock(playerPos, playerRot, delta) {
    const forwardDir = new THREE.Vector3(0, 0, 1).applyEuler(playerRot).normalize();
    let target = this.lockedEnemy;

    if (target) {
      const toTarget = new THREE.Vector3().subVectors(target.position, playerPos);
      const dist = toTarget.length();
      const angle = dist > 1e-4 ? forwardDir.angleTo(toTarget.divideScalar(dist)) : Math.PI;
      const invalid = target.isDead
        || target.health <= 0
        || dist > LEAD_RETAIN_RANGE
        || dist < 6
        || angle > LEAD_RETAIN_CONE_RAD;

      if (invalid) {
        target = null;
      } else {
        target._targetLosTimer -= delta;
        if (target._targetLosTimer <= 0) {
          target._targetLosTimer = TARGET_LOS_INTERVAL;
          target._targetHasLos = this._hasLineOfSight(playerPos, target.position);
        }
        if (target._targetHasLos) {
          target._targetLosLost = 0;
        } else {
          target._targetLosLost += delta;
          if (target._targetLosLost > TARGET_LOS_GRACE) target = null;
        }
      }
    }

    if (!target) {
      let best = null;
      let bestAngle = LEAD_CONE_RAD;
      for (const enemy of this.enemies) {
        if (enemy.isDead) continue;
        const toEnemy = new THREE.Vector3().subVectors(enemy.position, playerPos);
        const dist = toEnemy.length();
        if (dist > ASSIST_RANGE || dist < 6) continue;
        const angle = forwardDir.angleTo(toEnemy.normalize());
        if (angle < bestAngle) {
          bestAngle = angle;
          best = enemy;
        }
      }
      if (best) {
        best._targetLosTimer = 0;
        best._targetHasLos = true;
        best._targetLosLost = 0;
        target = best;
      }
    }

    this.lockedEnemy = target;
  }

  /**
   * Predictive lead solution for the HUD pipper and the 6° micro-gimbal.
   * Acquisition and retention live in `_updateTargetLock`; this only solves
   * the intercept for the current sticky target. `locked` turns true when the
   * lead point is within 6° of the nose. Enemy velocity is smoothed once per
   * update (see the AI pass).
   */
  getLeadSolution(playerPos, playerRot, playerVel = null) {
    const best = this.lockedEnemy;
    if (!best || best.isDead) return null;

    const forwardDir = new THREE.Vector3(0, 0, 1).applyEuler(playerRot).normalize();
    // Bolts inherit 30 % of the player's velocity, so the intercept must solve
    // against the target's velocity *relative to that carry*.
    const inherit = playerVel ? playerVel.clone().multiplyScalar(0.3) : new THREE.Vector3();

    const rel = best.position.clone().sub(playerPos);
    const relVel = best.velocity.clone().sub(inherit);
    const speed = this.playerLaserSpeed;
    const a = relVel.lengthSq() - speed * speed;
    const b = 2 * rel.dot(relVel);
    const c = rel.lengthSq();
    let time = -1;

    if (Math.abs(a) < 1e-4) {
      if (Math.abs(b) > 1e-6) time = -c / b;
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const root = Math.sqrt(disc);
        const t1 = (-b - root) / (2 * a);
        const t2 = (-b + root) / (2 * a);
        const positive = [t1, t2].filter((t) => t > 0.02).sort((x, y) => x - y);
        time = positive.length ? positive[0] : -1;
      }
    }
    if (!(time > 0) || !Number.isFinite(time)) return null;

    const point = playerPos.clone().add(rel).addScaledVector(best.velocity, time);
    const leadAngle = forwardDir.angleTo(point.clone().sub(playerPos).normalize());
    return {
      point,
      time,
      enemy: best,
      distance: rel.length(),
      angle: leadAngle,
      locked: leadAngle <= AIM_ASSIST_RAD,
    };
  }

  _spawnMuzzleFlash(spawnPos, boltVel) {
    this.muzzlePosition.copy(spawnPos).addScaledVector(boltVel, 0.0022);
    this.muzzleMesh.position.copy(this.muzzlePosition);
    this.muzzleMesh.visible = true;
    this.muzzleTimer = MUZZLE_FLASH_TIME;
    this.muzzleGlow = 1;
  }

  // Assign the fixed light pool to the muzzle flash (first slot while active)
  // and the nearest bolts in flight. No per-projectile lights: every extra
  // light re-keys every lit material.
  _updateBoltLights(playerPos) {
    this._claimedBolts.length = 0;
    const boltSlots = BOLT_LIGHT_COUNT - (this.muzzleGlow > 0 ? 1 : 0);

    // Nearest-first selection without sorting or allocating: projectiles in
    // flight are few, so a repeated linear scan is cheaper than a sort.
    for (let slot = 0; slot < boltSlots; slot++) {
      let nearest = null;
      let nearestDistSq = BOLT_LIGHT_RANGE_SQ;
      for (const p of this.projectiles) {
        if (this._claimedBolts.includes(p)) continue;
        const distSq = p.position.distanceToSquared(playerPos);
        if (distSq < nearestDistSq) {
          nearestDistSq = distSq;
          nearest = p;
        }
      }
      if (nearest) this._claimedBolts.push(nearest);
    }

    let slot = 0;
    if (this.muzzleGlow > 0) {
      const light = this.boltLights[slot++];
      light.position.copy(this.muzzlePosition);
      light.color.copy(this.playerLightColor);
      light.distance = MUZZLE_LIGHT_DISTANCE;
      light.intensity = MUZZLE_LIGHT_INTENSITY * this.muzzleGlow;
    }

    for (let i = 0; i < this._claimedBolts.length; i++) {
      const p = this._claimedBolts[i];
      const light = this.boltLights[slot++];
      // Sit the light just behind the bolt centre so it reads as coming from
      // the plasma itself rather than floating ahead of it.
      light.position.copy(p.position).addScaledVector(p.velocity, -0.004);
      light.color.copy(p.isEnemy ? this.enemyLightColor : this.playerLightColor);
      light.distance = BOLT_LIGHT_DISTANCE;
      // Fade the last quarter-second so a despawn does not pop the pool.
      light.intensity = (p.isEnemy ? ENEMY_LIGHT_INTENSITY : PLAYER_LIGHT_INTENSITY)
        * Math.min(1, p.life / 0.25);
    }

    for (; slot < this.boltLights.length; slot++) {
      this.boltLights[slot].intensity = 0;
    }
  }

  // Ray/sphere entry time along the frame segment, or -1 for a miss.
  _segmentSphereT(from, dx, dy, dz, segSq, center, radius) {
    const ox = from.x - center.x;
    const oy = from.y - center.y;
    const oz = from.z - center.z;
    const b = ox * dx + oy * dy + oz * dz;
    const c = ox * ox + oy * oy + oz * oz - radius * radius;
    const disc = b * b - segSq * c;
    if (disc <= 0) return -1;

    const entry = (-b - Math.sqrt(disc)) / segSq;
    if (entry >= 0) return entry;
    // A negative entry is only a hit if the segment starts inside the sphere.
    // Clamping every negative root to 0 would let colliders behind the bolt
    // swallow shots at the start of the segment.
    return c <= 0 ? 0 : -1;
  }

  // Sweep one frame of travel against terrain, prop spheres, enemies and the
  // player, returning the earliest contact: a hill therefore always blocks a
  // bolt that would otherwise reach a target behind it.
  _sweepProjectile(p, from, to, playerPos) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const segSq = dx * dx + dy * dy + dz * dz;
    if (segSq < 1e-8) return null;

    let bestT = 1;
    let bestKind = null;
    let bestTarget = null;

    // Terrain: march even steps, then bisect the first crossing. A pure
    // endpoint height test steps over ridges at 165 m/s.
    const segLen = Math.sqrt(segSq);
    const steps = Math.min(48, Math.max(1, Math.ceil(segLen / TERRAIN_SWEEP_STEP)));
    let prevT = 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = from.x + dx * t;
      const y = from.y + dy * t;
      const z = from.z + dz * t;

      if (y - this.getGroundHeight(x, z) - TERRAIN_SURFACE_OFFSET <= 0) {
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) * 0.5;
          const mx = from.x + dx * mid;
          const my = from.y + dy * mid;
          const mz = from.z + dz * mid;
          if (my - this.getGroundHeight(mx, mz) - TERRAIN_SURFACE_OFFSET <= 0) hi = mid;
          else lo = mid;
        }
        bestT = hi;
        bestKind = 'terrain';
        break;
      }
      prevT = t;
    }

    // Props: only the cells under this frame's swept segment are tested, so a
    // bolt costs a handful of exact segment/sphere tests instead of one per
    // collider in the arena.
    const near = this._nearColliders;
    const nearCount = this.colliderGrid.querySegment(from.x, from.z, to.x, to.z, BOLT_RADIUS, near);
    for (let k = 0; k < nearCount; k++) {
      const c = this.propColliders[near[k]];
      const t = this._segmentSphereT(from, dx, dy, dz, segSq, c, c.radius + BOLT_RADIUS);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestKind = 'prop';
        bestTarget = c;
      }
    }

    if (p.isEnemy) {
      if (!this.isPlayerDead) {
        const t = this._segmentSphereT(from, dx, dy, dz, segSq, playerPos, PLAYER_HIT_RADIUS);
        if (t >= 0 && t < bestT) {
          bestT = t;
          bestKind = 'player';
          bestTarget = null;
        }
      }
    } else {
      for (const enemy of this.enemies) {
        if (enemy.isDead) continue;
        const t = this._segmentSphereT(from, dx, dy, dz, segSq, enemy.position, enemy.hitRadius ?? ENEMY_HIT_RADIUS);
        if (t >= 0 && t < bestT) {
          bestT = t;
          bestKind = 'enemy';
          bestTarget = enemy;
        }
      }
    }

    if (!bestKind) return null;

    const point = new THREE.Vector3(
      from.x + dx * bestT,
      from.y + dy * bestT,
      from.z + dz * bestT
    );
    const normal = new THREE.Vector3();

    if (bestKind === 'terrain') {
      // Height-field normal from the local gradient: the decal lies in it.
      const e = 0.6;
      const hL = this.getGroundHeight(point.x - e, point.z);
      const hR = this.getGroundHeight(point.x + e, point.z);
      const hD = this.getGroundHeight(point.x, point.z - e);
      const hU = this.getGroundHeight(point.x, point.z + e);
      normal.set(hL - hR, 2 * e, hD - hU);
    } else if (bestKind === 'prop') {
      normal.set(point.x - bestTarget.x, point.y - bestTarget.y, point.z - bestTarget.z);
    } else {
      const center = bestKind === 'player' ? playerPos : bestTarget.position;
      normal.subVectors(point, center);
    }

    if (normal.lengthSq() < 1e-6) normal.set(-dx, -dy, -dz);
    normal.normalize();

    return { point, normal, kind: bestKind, target: bestTarget };
  }

  // Terrain takes a scorch; prop, shield and hull hits get a short flare.
  _spawnImpact(hit, isEnemy) {
    const color = isEnemy ? this.enemyLightColor : this.playerLightColor;
    this._spawnImpactDecal(hit.point, hit.normal, hit.kind !== 'terrain', color);
  }

  _spawnImpactDecal(point, normal, isFlare, color) {
    const slot = this.decalCursor;
    this.decalCursor = (slot + 1) % IMPACT_DECAL_COUNT;

    const size = isFlare ? 0.7 : 1.5 + Math.random() * 1.1;
    this._decalTangent.crossVectors(UP_AXIS, normal);
    // A vertical surface can align with the up axis; fall back to world X.
    if (this._decalTangent.lengthSq() < 1e-6) this._decalTangent.set(1, 0, 0);
    else this._decalTangent.normalize();
    this._decalBitangent.crossVectors(normal, this._decalTangent).normalize();

    // Lift the quad off the surface so it never z-fights the terrain.
    const lift = 0.045;
    const cx = point.x + normal.x * lift;
    const cy = point.y + normal.y * lift;
    const cz = point.z + normal.z * lift;

    const base = slot * DECAL_VERTS;
    const seed = Math.random();
    const life = isFlare ? IMPACT_FLARE_LIFE : SCORCH_LIFE;
    // Ground-facing scorches may be lifted clear of the terrain; flares and
    // wall hits keep the flat tangent plane (the height sampler would smear
    // them vertically).
    const conform = !isFlare && normal.y > 0.6;

    for (let iv = 0; iv < DECAL_GRID; iv++) {
      for (let iu = 0; iu < DECAL_GRID; iu++) {
        const cu = iu / (DECAL_GRID - 1) - 0.5;
        const cv = iv / (DECAL_GRID - 1) - 0.5;
        const ox = this._decalTangent.x * cu + this._decalBitangent.x * cv;
        const oy = this._decalTangent.y * cu + this._decalBitangent.y * cv;
        const oz = this._decalTangent.z * cu + this._decalBitangent.z * cv;
        const vi = base + iv * DECAL_GRID + iu;
        const pi = vi * 3;

        this.decalPositions[pi] = cx + ox * size;
        this.decalPositions[pi + 1] = cy + oy * size;
        this.decalPositions[pi + 2] = cz + oz * size;

        this.decalBirth[vi] = this.boltTime;
        this.decalLife[vi] = life;
        this.decalFlare[vi] = isFlare ? 1 : 0;
        this.decalSeeds[vi] = seed;
        this.decalColors[pi] = color.r;
        this.decalColors[pi + 1] = color.g;
        this.decalColors[pi + 2] = color.b;
      }
    }

    // Lift the whole patch clear of the highest ground under it. Snapping each
    // vertex independently folds the patch into little vertical walls where
    // the terrain rises, and those walls read as hard black bars.
    if (conform) {
      let lift = 0;
      for (let v = 0; v < DECAL_VERTS; v++) {
        const pi = (base + v) * 3;
        const need = this.getGroundHeight(this.decalPositions[pi], this.decalPositions[pi + 2])
          + DECAL_LIFT - this.decalPositions[pi + 1];
        if (need > lift) lift = need;
      }
      if (lift > 0) {
        for (let v = 0; v < DECAL_VERTS; v++) {
          const pi = (base + v) * 3;
          this.decalPositions[pi] += normal.x * lift;
          this.decalPositions[pi + 1] += normal.y * lift;
          this.decalPositions[pi + 2] += normal.z * lift;
        }
      }
    }

    const attributes = this.decalGeometry.attributes;
    attributes.position.needsUpdate = true;
    attributes.aBirth.needsUpdate = true;
    attributes.aLife.needsUpdate = true;
    attributes.aFlare.needsUpdate = true;
    attributes.aSeed.needsUpdate = true;
    attributes.aColor.needsUpdate = true;
  }

  // Enemy death: break the hull into spinning shards that fall, stop on the
  // terrain and shrink away, plus a few smoke puffs. Called from the kill
  // branch, so a respawn never inherits debris.
  _spawnHullFragments(pos) {
    for (let i = 0; i < FRAGMENT_PER_DEATH; i++) {
      const f = this.fragments[this.fragmentCursor];
      this.fragmentCursor = (this.fragmentCursor + 1) % FRAGMENT_COUNT;

      const angle = Math.random() * Math.PI * 2;
      const speed = 3.5 + Math.random() * 6.5;
      f.active = true;
      f.rest = false;
      f.age = 0;
      f.life = FRAGMENT_LIFE;
      f.baseScale = 0.55 + Math.random() * 0.8;
      f.mesh.visible = true;
      f.mesh.scale.setScalar(f.baseScale);
      f.mesh.position.set(
        pos.x + (Math.random() - 0.5) * 1.6,
        pos.y + (Math.random() - 0.5) * 0.5,
        pos.z + (Math.random() - 0.5) * 1.6
      );
      f.mesh.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      f.velocity.set(Math.cos(angle) * speed, 2.5 + Math.random() * 4.5, Math.sin(angle) * speed);
      f.spin.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
    }

    this._spawnDeathSmoke(pos);
  }

  _spawnDeathSmoke(pos, count = 4) {
    for (let i = 0; i < count; i++) {
      const slot = this.smokeCursor;
      this.smokeCursor = (slot + 1) % SMOKE_PUFF_COUNT;
      const base = slot * 4;
      const seed = Math.random();
      const size = 1.4 + Math.random() * 1.0;
      const cx = pos.x + (Math.random() - 0.5) * 1.8;
      const cy = pos.y + (Math.random() - 0.5) * 1.2;
      const cz = pos.z + (Math.random() - 0.5) * 1.8;

      for (let v = 0; v < 4; v++) {
        const vi = base + v;
        const pi = vi * 3;
        this.smokePositions[pi] = cx;
        this.smokePositions[pi + 1] = cy;
        this.smokePositions[pi + 2] = cz;
        this.smokeBirth[vi] = this.boltTime;
        this.smokeLife[vi] = SMOKE_PUFF_LIFE;
        this.smokeSizes[vi] = size;
        this.smokeSeeds[vi] = seed;
      }
    }

    const attributes = this.smokeGeometry.attributes;
    attributes.position.needsUpdate = true;
    attributes.aBirth.needsUpdate = true;
    attributes.aLife.needsUpdate = true;
    attributes.aSize.needsUpdate = true;
    attributes.aSeed.needsUpdate = true;
  }

  _updateFragments(delta) {
    for (const f of this.fragments) {
      if (!f.active) continue;
      f.age += delta;

      if (!f.rest) {
        f.velocity.y -= 9.81 * delta;
        f.mesh.position.addScaledVector(f.velocity, delta);
        f.mesh.rotation.x += f.spin.x * delta;
        f.mesh.rotation.y += f.spin.y * delta;
        f.mesh.rotation.z += f.spin.z * delta;

        const ground = this.getGroundHeight(f.mesh.position.x, f.mesh.position.z) + 0.14;
        if (f.mesh.position.y <= ground) {
          f.mesh.position.y = ground;
          f.rest = true;
        }
      }

      const remaining = f.life - f.age;
      if (remaining < 0.6) {
        f.mesh.scale.setScalar(f.baseScale * Math.max(0.001, remaining / 0.6));
      }
      if (remaining <= 0) {
        f.active = false;
        f.mesh.visible = false;
      }
    }
  }

  // One batched hex shield flash at a hit point: cyan on the player hull, red
  // on an enemy. Kept separate from the scorch pool because it is additive and
  // billboarded rather than surface-aligned.
  _spawnShieldRipple(point, color, size) {
    const slot = this.shieldCursor;
    this.shieldCursor = (slot + 1) % SHIELD_RIPPLE_COUNT;
    const base = slot * 4;
    const seed = Math.random();

    for (let v = 0; v < 4; v++) {
      const vi = base + v;
      const pi = vi * 3;
      this.shieldPositions[pi] = point.x;
      this.shieldPositions[pi + 1] = point.y;
      this.shieldPositions[pi + 2] = point.z;
      this.shieldBirth[vi] = this.boltTime;
      this.shieldLife[vi] = SHIELD_RIPPLE_LIFE;
      this.shieldSizes[vi] = size;
      this.shieldSeeds[vi] = seed;
      this.shieldColors[pi] = color.r;
      this.shieldColors[pi + 1] = color.g;
      this.shieldColors[pi + 2] = color.b;
    }

    const attributes = this.shieldGeometry.attributes;
    attributes.position.needsUpdate = true;
    attributes.aBirth.needsUpdate = true;
    attributes.aLife.needsUpdate = true;
    attributes.aSize.needsUpdate = true;
    attributes.aSeed.needsUpdate = true;
    attributes.aColor.needsUpdate = true;
  }

  // ------------------------------------------------------------
  // Fire Enemy Laser — now with real spread/inaccuracy
  // ------------------------------------------------------------
  _fireEnemyLaser(enemyPos, targetPos, { spread = 0.06, damageScale = 1 } = {}) {
    const dir = new THREE.Vector3().subVectors(targetPos, enemyPos).normalize();
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();

    const spawnPos = enemyPos.clone().add(dir.clone().multiplyScalar(1.4));
    const boltVel = dir.multiplyScalar(this.enemyLaserSpeed);

    const mesh = this._acquireBoltMesh(true);
    mesh.position.copy(spawnPos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), boltVel.clone().normalize());

    this.projectiles.push({
      mesh,
      position: spawnPos,
      velocity: boltVel,
      isEnemy: true,
      damage: Math.round(20 * this.difficulty * damageScale),
      life: 2.5,
      source: enemyPos.clone()
    });

  }

  // Hit direction is expressed relative to the drone's heading so the HUD can
  // place an indicator without knowing the world-to-screen mapping:
  // 0° = front, +90° = right, ±180° = rear, -90° = left. `null` means the hit
  // had no meaningful horizontal direction (floor slam or hazard underfoot).
  _damageAngle(worldDir, playerYaw) {
    if (!worldDir) return null;
    const length = Math.hypot(worldDir.x, worldDir.z);
    if (length < 0.05) return null;

    const nx = worldDir.x / length;
    const nz = worldDir.z / length;
    // Object forward is local +Z. With +Y up that makes the pilot's right local
    // -X (and the chase camera's screen-right, which also looks along +Z).
    const forwardX = Math.sin(playerYaw);
    const forwardZ = Math.cos(playerYaw);
    const rightX = -Math.cos(playerYaw);
    const rightZ = Math.sin(playerYaw);

    const forward = nx * forwardX + nz * forwardZ;
    const right = nx * rightX + nz * rightZ;
    return THREE.MathUtils.radToDeg(Math.atan2(right, forward));
  }

  // `point`/`normal` are optional and additive: the HUD contract stays
  // { kind, amount, angle }, while VFX can anchor to the actual hit surface.
  _recordDamage(kind, amount, worldDir, playerYaw, point = null, normal = null) {
    this.pendingDamage.push({
      kind,
      amount,
      angle: this._damageAngle(worldDir, playerYaw),
      point: point ? point.clone() : null,
      normal: normal ? normal.clone() : null,
    });
  }

  applyCollisionImpact(impactSpeed, playerPos, impactNormal = null, playerYaw = 0) {
    if (this.isPlayerDead || impactSpeed <= this.collisionMinSpeed) return false;

    const damage = Math.round((impactSpeed - this.collisionMinSpeed) * this.collisionDamagePerMps);
    if (damage <= 0) return false;

    // The surface normal points into the drone; damage came from the surface.
    const hitDir = impactNormal ? impactNormal.clone().multiplyScalar(-1) : null;
    this._recordDamage('collision', damage, hitDir, playerYaw);

    this.playerHealth = Math.max(0, this.playerHealth - Math.max(1, Math.round(damage * this.playerDamageScale)));
    if (this.playerHealth <= 0) {
      this.isPlayerDead = true;
      this.respawnTimer = 3.0;
      this.spawnExplosion(playerPos);
    }
    return true;
  }

  spawnExplosion(pos) {
    const count = 35;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = [];

    for (let i = 0; i < count; i++) {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y;
      positions[i * 3 + 2] = pos.z;

      velocities.push(new THREE.Vector3(
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 22 + 4,
        (Math.random() - 0.5) * 22
      ));
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#fb923c',
      size: 1.4,
      map: this.explosionSprite,
      alphaTest: 0.02,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending
    });

    const points = new THREE.Points(geo, mat);
    this.scene.add(points);

    this.explosions.push({ points, velocities, life: 0.9, maxLife: 0.9 });
  }

  update(delta, playerPhysics) {
    // Waves spawn relative to where the player is now, not the spawn ring.
    this._playerPosition = playerPhysics.position;
    if (this.laserCooldown > 0) this.laserCooldown -= delta;
    if (this.missileCooldown > 0) this.missileCooldown -= delta;

    if (this.isReloading) {
      this.reloadTimer = Math.max(0, this.reloadTimer - delta);
      if (this.reloadTimer <= 0) {
        this.isReloading = false;
        this.ammo = this.magSize;
      }
    }

    // One sticky-lock decision per update; the pipper and the trigger both
    // read `lockedEnemy`, so they cannot disagree about the target.
    if (this.isPlayerDead || this.playerCloaked) {
      this.lockedEnemy = null;
    } else {
      this._updateTargetLock(playerPhysics.position, playerPhysics.rotation, delta);
    }

    this.boltTime += delta;
    this.playerBoltMat.uniforms.uTime.value = this.boltTime;
    this.enemyBoltMat.uniforms.uTime.value = this.boltTime;
    this.decalMaterial.uniforms.uTime.value = this.boltTime;
    this.shieldMaterial.uniforms.uTime.value = this.boltTime;
    this.smokeMaterial.uniforms.uTime.value = this.boltTime;

    // Muzzle flash: 60 ms, expanding and fading, read by App to pulse the arms.
    if (this.muzzleTimer > 0) {
      this.muzzleTimer = Math.max(0, this.muzzleTimer - delta);
      const t = this.muzzleTimer / MUZZLE_FLASH_TIME;
      this.muzzleGlow = t;
      this.muzzleMesh.material.opacity = t;
      this.muzzleMesh.scale.setScalar(0.7 + (1 - t) * 1.0);
      this.muzzleMesh.visible = t > 0;
    }

    let hitRegistered = false;
    let playerHitRegistered = false;
    let hazardHit = false;

    // 1. Projectiles: sweep the segment travelled this frame, so a bolt hits
    // the surface it actually crossed rather than whatever is at its endpoint.
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= delta;

      this._sweepTo.copy(p.position).addScaledVector(p.velocity, delta);
      const hit = this._sweepProjectile(p, p.position, this._sweepTo, playerPhysics.position);

      let destroyed = false;

      if (hit) {
        p.position.copy(hit.point);
        destroyed = true;

        if (hit.kind === 'enemy') {
          const enemy = hit.target;
          enemy.health -= p.damage;
          hitRegistered = true;
          this._spawnShieldRipple(hit.point, this.enemyLightColor, ENEMY_SHIELD_SIZE);

          if (enemy.health <= 0) {
            this.kills += 1;
            this.score += enemy.isBoss ? 1500 : 250;
            // Do not delete the hull: kill its stabiliser, light it, and let
            // gravity finish the kill on the terrain. The explosion is fired
            // by `_detonateEnemy` on impact (or after the fall timeout).
            this._beginEnemyDeath(enemy);
          }
        } else if (hit.kind === 'player') {
          this.playerHealth = Math.max(0, this.playerHealth - Math.max(1, Math.round(p.damage * this.playerDamageScale)));
          playerHitRegistered = true;

          const hitDir = p.source
            ? new THREE.Vector3().subVectors(p.source, playerPhysics.position)
            : hit.normal.clone().negate();
          this._recordDamage('laser', p.damage, hitDir, playerPhysics.rotation.y, hit.point, hit.normal);
          this._spawnShieldRipple(hit.point, this.playerShieldColor, PLAYER_SHIELD_SIZE);

          if (this.playerHealth <= 0) {
            this.isPlayerDead = true;
            this.respawnTimer = 3.0;
            this.spawnExplosion(playerPhysics.position);
          }
        }

        this._spawnImpact(hit, p.isEnemy);
      } else {
        p.position.copy(this._sweepTo);
        if (p.life <= 0) destroyed = true;
      }

      p.mesh.position.copy(p.position);

      if (destroyed) {
        this._releaseBoltMesh(p);
        // Bolt geometry and materials are shared by every projectile, so a hit
        // only returns the mesh to the pool; dispose() frees the resources.
        this.projectiles.splice(i, 1);
      }
    }

    this._updateBoltLights(playerPhysics.position);

    // Missiles: steer toward the live target, sweep one frame of travel, then
    // detonate with splash on enemy/terrain/prop contact. The pooled smoke and
    // explosion effects keep a launch allocation-free apart from the object.
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const missile = this.missiles[i];
      missile.life -= delta;

      const target = missile.target && !missile.target.isDead ? missile.target : null;
      if (target) {
        missile.desired.subVectors(target.position, missile.position);
        const distance = missile.desired.length();
        if (distance > 1e-4) {
          missile.desired.divideScalar(distance);
          const angle = missile.direction.angleTo(missile.desired);
          if (angle > 1e-5) {
            const turn = Math.min(1, (MISSILE_TURN_RATE * delta) / angle);
            missile.direction.lerp(missile.desired, turn).normalize();
          }
        }
      }

      missile.previous.copy(missile.position);
      missile.position.addScaledVector(missile.direction, MISSILE_SPEED * delta);
      missile.mesh.position.copy(missile.position);
      missile.mesh.quaternion.setFromUnitVectors(FORWARD_AXIS, missile.direction);

      missile.smokeTimer -= delta;
      if (missile.smokeTimer <= 0) {
        missile.smokeTimer = MISSILE_SMOKE_INTERVAL;
        this._spawnDeathSmoke(missile.position, 1);
      }

      const hit = this._sweepProjectile(
        { isEnemy: false },
        missile.previous,
        missile.position,
        playerPhysics.position
      );
      const outside = Math.hypot(missile.position.x, missile.position.z) > this.arenaRadius + 30;

      if (hit) {
        if (this._detonateMissile(missile, hit)) hitRegistered = true;
        this.missiles.splice(i, 1);
      } else if (missile.life <= 0) {
        if (this._detonateMissile(missile, null)) hitRegistered = true;
        this.missiles.splice(i, 1);
      } else if (outside) {
        this._releaseMissile(missile);
        this.missiles.splice(i, 1);
      }
    }

    // 2. Environmental Hazard Damage (e.g. lava zones)
    if (this.hazardZones.length > 0 && !this.isPlayerDead) {
      const groundY = this.getGroundHeight(playerPhysics.position.x, playerPhysics.position.z);
      const playerLowAltitude = playerPhysics.position.y < groundY + 6;
      let inHazard = false;

      if (playerLowAltitude) {
        for (const zone of this.hazardZones) {
          const dx = playerPhysics.position.x - zone.x;
          const dz = playerPhysics.position.z - zone.z;
          if (dx * dx + dz * dz < zone.radius * zone.radius) {
            inHazard = true;
            break;
          }
        }
      }

      if (inHazard) {
        this.hazardDamageTimer -= delta;
        if (this.hazardDamageTimer <= 0) {
          this.playerHealth = Math.max(0, this.playerHealth - Math.max(1, Math.round(10 * this.playerDamageScale)));
          hazardHit = true;
          // Hazards damage from below the drone: no horizontal direction.
          this._recordDamage('hazard', 10, null, playerPhysics.rotation.y);
          this.hazardDamageTimer = 0.5;

          if (this.playerHealth <= 0 && !this.isPlayerDead) {
            this.isPlayerDead = true;
            this.respawnTimer = 3.0;
            this.spawnExplosion(playerPhysics.position);
          }
        }
      } else {
        this.hazardDamageTimer = 0;
      }
    }

    // 3. Enemy AI
    for (const enemy of this.enemies) {
      if (enemy.isDead) {
        if (enemy.dying) {
          this._updateDyingEnemy(enemy, delta);
          continue;
        }

        enemy.respawnTimer -= delta;
        if (enemy.respawnTimer <= 0) {
          const spawn = this._ringSpawnPositions(playerPhysics.position, 1)[0];
          enemy.isDead = false;
          enemy.health = enemy.maxHealth;
          enemy.position.copy(spawn);
          enemy.patrolCenter.copy(spawn);
          enemy.patrolAngle = Math.random() * Math.PI * 2;
          enemy.fireCooldown = 1.5 + Math.random() * 1.5;
          this._resetEnemyAI(enemy, spawn);
          enemy.mesh.position.copy(enemy.position);
          enemy.mesh.visible = true;
        }
        continue;
      }

      enemy.rotors.forEach((r, idx) => {
        r.rotation.y += 35 * delta * (idx % 2 === 0 ? 1 : -1);
      });

      // EMP: frozen in place, guns offline, rotors keep idling so the stun
      // reads as a disabled machine rather than a paused object.
      if (enemy.stunTimer > 0) {
        enemy.stunTimer -= delta;
        this._cancelTelegraph(enemy);
        enemy.mesh.position.copy(enemy.position);
        continue;
      }

      // Bosses orbit instead of body-checking the player, and fire in volleys.
      if (enemy.isBoss) {
        this._updateBoss(enemy, playerPhysics, delta);
        enemy.mesh.position.copy(enemy.position);
        continue;
      }

      this._updateEnemyAI(enemy, playerPhysics, delta);
      enemy.mesh.position.copy(enemy.position);
    }

    // Measured velocity for the predictive pipper and death momentum. Running
    // it once after all AI moves avoids every solver inventing its own dt, and
    // an EMA (α ≈ 0.15 at 60 fps) stops single-frame jitter from shaking the
    // reticle in a dogfight.
    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      if (!enemy._prevPos) enemy._prevPos = enemy.position.clone();
      const raw = enemy._rawVelocity || (enemy._rawVelocity = new THREE.Vector3());
      raw.copy(enemy.position).sub(enemy._prevPos).divideScalar(Math.max(delta, 1e-4));
      if (!enemy._velocityInit) {
        enemy.velocity.copy(raw);
        enemy._velocityInit = true;
      } else {
        const alpha = 1 - Math.pow(1 - 0.15, delta * 60);
        enemy.velocity.lerp(raw, alpha);
      }
      enemy._prevPos.copy(enemy.position);
    }

    // 4. Explosions
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i];
      exp.life -= delta;
      const positions = exp.points.geometry.attributes.position.array;

      for (let j = 0; j < exp.velocities.length; j++) {
        positions[j * 3] += exp.velocities[j].x * delta;
        positions[j * 3 + 1] += exp.velocities[j].y * delta;
        positions[j * 3 + 2] += exp.velocities[j].z * delta;
        exp.velocities[j].y -= 9.81 * delta * 0.5;
      }

      exp.points.geometry.attributes.position.needsUpdate = true;
      exp.points.material.opacity = Math.max(0, exp.life / exp.maxLife);

      if (exp.life <= 0) {
        this.scene.remove(exp.points);
        exp.points.geometry.dispose();
        exp.points.material.dispose();
        this.explosions.splice(i, 1);
      }
    }

    this._updateFragments(delta);

    // 5. Player Respawn
    if (this.isPlayerDead) {
      this.respawnTimer -= delta;
      if (this.respawnTimer <= 0) {
        this.isPlayerDead = false;
        this.playerHealth = this.playerMaxHealth;
        this.ammo = this.magSize;
        this.isReloading = false;
        this.reloadTimer = 0;
        this.missileAmmo = this.missileMax;
        this.missileCooldown = 0;
        this._clearMissiles();
        this.lockedEnemy = null;
        playerPhysics.position.set(0, 2, 0);
        playerPhysics.velocity.set(0, 0, 0);
        playerPhysics.rotation.set(0, 0, 0);
        playerPhysics.throttle = 0;
      }
    }

    // One HUD event per frame: the largest hit wins, so a big collision is not
    // hidden by a simultaneous bolt or hazard tick.
    let damageEvent = null;
    if (this.pendingDamage.length > 0) {
      damageEvent = this.pendingDamage.reduce((best, hit) => (hit.amount > best.amount ? hit : best));
      this.pendingDamage = [];
    }

    return {
      hitRegistered,
      playerHitRegistered,
      hazardHit,
      damageEvent,
      isDead: this.isPlayerDead,
      respawnCountdown: Math.ceil(this.respawnTimer)
    };
  }

  // ------------------------------------------------------------
  // Aim telegraph: a red beam from the hostile's nose to the player for 1.2 s
  // before the burst. It is hidden on any state change, stun or death.
  // ------------------------------------------------------------
  _hideAimCharge(enemy) {
    if (enemy.aimCharge) enemy.aimCharge.visible = false;
  }

  _cancelTelegraph(enemy) {
    enemy.telegraphTimer = 0;
    this._hideAimCharge(enemy);
  }

  _showAimCharge(enemy) {
    const forward = new THREE.Vector3(0, 0, 1).applyEuler(enemy.mesh.rotation).normalize();
    const charge = enemy.aimCharge;
    charge.position.copy(enemy.position).addScaledVector(forward, enemy.isBoss ? 5.2 : 2.2);
    const pulse = 0.82 + 0.28 * Math.sin(this.boltTime * 22);
    charge.scale.setScalar((enemy.isBoss ? 6.4 : AIM_CHARGE_SIZE) * pulse);
    charge.visible = true;
  }

  /** HUD-facing incoming-lock direction; null when no hostile is telegraphing. */
  getIncomingWarning(playerPos, playerYaw) {
    let nearest = null;
    let nearestDist = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.isDead || enemy.telegraphTimer <= 0) continue;
      const dist = enemy.position.distanceTo(playerPos);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = enemy;
      }
    }
    if (!nearest) return null;
    const dir = nearest.position.clone().sub(playerPos);
    return {
      angle: this._damageAngle(dir, playerYaw),
      distance: Math.round(nearestDist),
    };
  }

  // ------------------------------------------------------------
  // Death spiral: keep the hull and tumble it, then detonate on contact.
  // ------------------------------------------------------------
  _beginEnemyDeath(enemy) {
    if (enemy.dying) return;
    this._cancelTelegraph(enemy);

    if (this.lockedEnemy === enemy) this.lockedEnemy = null;
    enemy.isDead = true;
    enemy.dying = true;
    enemy.respawnTimer = Infinity;
    enemy.deathTimer = 0;
    enemy.deathSmokeTimer = 0;
    enemy.deathVelocity.copy(enemy.velocity).multiplyScalar(0.45);
    enemy.deathVelocity.x += (Math.random() - 0.5) * 7;
    enemy.deathVelocity.z += (Math.random() - 0.5) * 7;
    enemy.deathVelocity.y = Math.min(enemy.deathVelocity.y, 0) - (2 + Math.random() * 4);

    // One dominant axis, two supporting, so it corkscrews instead of looking
    // like it is tumbling on a gimbal.
    const spinDir = () => (Math.random() < 0.5 ? -1 : 1);
    enemy.deathSpin.set(
      spinDir() * (DEATH_MIN_SPIN + Math.random() * (DEATH_MAX_SPIN - DEATH_MIN_SPIN)),
      spinDir() * (2 + Math.random() * 5),
      spinDir() * (1.5 + Math.random() * 4)
    );

    enemy.mesh.visible = true;
    enemy.deathFire.visible = true;
    this._spawnDeathSmoke(enemy.position);
  }

  _detonateEnemy(enemy) {
    enemy.dying = false;
    enemy.mesh.visible = false;
    enemy.deathFire.visible = false;
    const pos = enemy.position.clone();

    this.spawnExplosion(pos);
    this._spawnHullFragments(pos);
    this._spawnDeathSmoke(pos);
    if (enemy.isBoss) {
      this.spawnExplosion(pos.clone().add(new THREE.Vector3(0, 3, 0)));
      this._spawnHullFragments(pos.clone().add(new THREE.Vector3(0, 2, 0)));
    }

    enemy.respawnTimer = enemy.isBoss || !this.autoRespawn ? Infinity : 6.0;
  }

  _updateDyingEnemy(enemy, delta) {
    enemy.deathTimer += delta;
    enemy.deathVelocity.y -= DEATH_FALL_GRAVITY * delta;
    enemy.position.addScaledVector(enemy.deathVelocity, delta);
    enemy.mesh.position.copy(enemy.position);
    enemy.mesh.rotation.x += enemy.deathSpin.x * delta;
    enemy.mesh.rotation.y += enemy.deathSpin.y * delta;
    enemy.mesh.rotation.z += enemy.deathSpin.z * delta;

    // Flicker the fire without allocating a material or texture.
    const flicker = 0.55 + 0.35 * Math.sin(this.boltTime * 31 + enemy.id * 2.7);
    enemy.deathFire.material.opacity = Math.max(0.2, flicker);
    enemy.deathFire.scale.setScalar((enemy.isBoss ? 6.2 : 4.0) * (0.85 + flicker * 0.2));

    enemy.deathSmokeTimer += delta;
    if (enemy.deathSmokeTimer >= DEATH_SMOKE_INTERVAL) {
      enemy.deathSmokeTimer = 0;
      this._spawnDeathSmoke(enemy.position, 2);
    }

    const hull = enemy.isBoss ? BOSS_HIT_RADIUS * 0.7 : ENEMY_HIT_RADIUS * 0.62;
    let impacted =
      enemy.position.y <= this.getGroundHeight(enemy.position.x, enemy.position.z) + hull * 0.45;

    if (!impacted) {
      const near = this._nearColliders;
      const nearCount = this.colliderGrid.queryNear(
        enemy.position.x,
        enemy.position.z,
        hull,
        near
      );
      for (let i = 0; i < nearCount; i++) {
        const c = this.propColliders[near[i]];
        const dx = enemy.position.x - c.x;
        const dy = enemy.position.y - c.y;
        const dz = enemy.position.z - c.z;
        const reach = c.radius + hull * 0.6;
        if (dx * dx + dy * dy + dz * dz <= reach * reach) {
          impacted = true;
          break;
        }
      }
    }

    if (
      impacted ||
      enemy.deathTimer > DEATH_MAX_TIME ||
      Math.hypot(enemy.position.x, enemy.position.z) > this.arenaRadius + 20
    ) {
      this._detonateEnemy(enemy);
    }
  }

  _resetEnemyAI(enemy, pos) {
    enemy.dying = false;
    enemy.deathTimer = 0;
    enemy.deathSmokeTimer = 0;
    enemy.deathFire.visible = false;
    enemy.velocity.set(0, 0, 0);
    enemy._velocityInit = false;
    if (!enemy._prevPos) enemy._prevPos = pos.clone();
    else enemy._prevPos.copy(pos);
    this._cancelTelegraph(enemy);
    if (this.lockedEnemy === enemy) this.lockedEnemy = null;
    enemy.aiState = 'PATROL';
    enemy.aiStateTime = 0;
    enemy.aiLosTimer = 0;
    enemy.aiHasLos = false;
    enemy.aiLastSeen.copy(pos);
    enemy.aiEvadeCooldown = 0;
    enemy.aiEvadeLimit = AI_EVADE_TIME;
    enemy.aiSearchAngle = Math.random() * Math.PI * 2;
    enemy.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
    enemy.aiJinkTimer = 1 + Math.random() * 2;
    enemy.aiPitch = 0;
    enemy.aiRoll = 0;
    enemy._targetHasLos = true;
    enemy._targetLosTimer = 0;
    enemy._targetLosLost = 0;
    enemy.rotation.y = 0;
    enemy.mesh.rotation.set(0, 0, 0);
  }

  _setAIState(enemy, state) {
    if (state !== 'ATTACK') this._cancelTelegraph(enemy);
    enemy.aiState = state;
    enemy.aiStateTime = 0;
  }

  // Terrain + prop sight test from a hostile to the player. The heightfield is
  // sampled analytically (the same raycast the bolt sweep uses) and collider
  // spheres are tested against the whole segment, so a ridge or a tower
  // between the two breaks contact.
  _hasLineOfSight(from, to) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    const steps = Math.min(64, Math.max(2, Math.ceil(length / AI_LOS_STEP)));

    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (from.y + dy * t <= this.getGroundHeight(from.x + dx * t, from.z + dz * t) + AI_LOS_MARGIN) {
        return false;
      }
    }

    const segSq = dx * dx + dy * dy + dz * dz;
    const near = this._nearColliders;
    const nearCount = this.colliderGrid.querySegment(from.x, from.z, to.x, to.z, 0, near);
    for (let k = 0; k < nearCount; k++) {
      const c = this.propColliders[near[k]];
      if (this._segmentSphereT(from, dx, dy, dz, segSq, c, c.radius) >= 0) return false;
    }

    return true;
  }

  // Move a hostile along `dir` at `speed`, bending around nearby colliders,
  // following `desiredY` at a limited climb rate, and resolving any prop or
  // terrain penetration before the frame ends. Returns the climb rate (m/s)
  // used so the attitude can pitch with it.
  _moveEnemy(enemy, dir, speed, delta, desiredY) {
    const px = enemy.position.x;
    const py = enemy.position.y;
    const pz = enemy.position.z;

    // Avoidance pass: push away from obstacles that sit ahead of this step.
    // The hard push-out below is the safety net; this is what makes the drone
    // curve around a boulder instead of grinding along it.
    let ax = 0;
    let az = 0;
    const avoidRange = AI_HULL_RADIUS + AI_AVOID_RADIUS;
    const near = this._nearColliders;
    const nearCount = this.colliderGrid.queryNear(px, pz, avoidRange, near);
    for (let k = 0; k < nearCount; k++) {
      const c = this.propColliders[near[k]];
      const dy = py - c.y;
      if (Math.abs(dy) > c.radius + AI_HULL_RADIUS + AI_AVOID_VERTICAL) continue;
      const dx = px - c.x;
      const dz = pz - c.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > avoidRange * avoidRange || distSq < 1e-6) continue;
      // Ignore anything behind the intended step.
      if ((c.x - px) * dir.x + (c.z - pz) * dir.z < 0) continue;
      const dist = Math.sqrt(distSq);
      const weight = (1 - dist / avoidRange) * 1.6;
      ax += (dx / dist) * weight;
      az += (dz / dist) * weight;
    }

    // Flocking separation: steer off every other live hull inside the
    // separation radius, weighted harder as the gap closes. This is what keeps
    // a four-ship squad from collapsing onto one point over the player.
    for (const other of this.enemies) {
      if (other === enemy || other.isDead) continue;
      const dx = px - other.position.x;
      const dz = pz - other.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 1e-6 || distSq > AI_SEPARATION_RADIUS * AI_SEPARATION_RADIUS) continue;
      const dist = Math.sqrt(distSq);
      const weight = (1 - dist / AI_SEPARATION_RADIUS) * 2.4;
      ax += (dx / dist) * weight;
      az += (dz / dist) * weight;
    }

    const steer = new THREE.Vector3(dir.x + ax, 0, dir.z + az);
    if (steer.lengthSq() < 1e-6) steer.copy(dir);
    steer.normalize();

    enemy.position.x += steer.x * speed * delta;
    enemy.position.z += steer.z * speed * delta;

    const climb = THREE.MathUtils.clamp(
      desiredY - py,
      -AI_CLIMB_RATE * delta,
      AI_CLIMB_RATE * delta
    );
    enemy.position.y += climb;

    // Prop resolution: a sphere the hull ends up inside pushes it out along the
    // contact normal, mirroring the drone's own collision response. The moved
    // position is re-queried, so the push-out step still sees its own cell.
    const resolveNear = this.colliderGrid.queryNear(
      enemy.position.x,
      enemy.position.z,
      AI_HULL_RADIUS,
      near
    );
    for (let k = 0; k < resolveNear; k++) {
      const c = this.propColliders[near[k]];
      const dx = enemy.position.x - c.x;
      const dy = enemy.position.y - c.y;
      const dz = enemy.position.z - c.z;
      const reach = c.radius + AI_HULL_RADIUS;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq >= reach * reach) continue;

      const dist = Math.sqrt(distSq);
      if (dist < 1e-4) {
        enemy.position.x += reach;
      } else {
        const push = (reach - dist) / dist;
        enemy.position.x += dx * push;
        enemy.position.y += dy * push;
        enemy.position.z += dz * push;
      }
    }

    // Hard anti-clip pass: if two hulls still overlap, split the penetration
    // horizontally. The other hostile does the same on its own move, so a pair
    // separates in one update instead of grinding together.
    for (const other of this.enemies) {
      if (other === enemy || other.isDead) continue;
      const dx = enemy.position.x - other.position.x;
      const dz = enemy.position.z - other.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < AI_SEPARATION_MIN && dist > 1e-4) {
        const push = (AI_SEPARATION_MIN - dist) * 0.5;
        enemy.position.x += (dx / dist) * push;
        enemy.position.z += (dz / dist) * push;
      }
    }

    // Stay inside the arena wall and above the local terrain.
    const maxRadius = Math.max(60, this.arenaRadius - 20);
    const radial = Math.hypot(enemy.position.x, enemy.position.z);
    if (radial > maxRadius) {
      const scale = maxRadius / radial;
      enemy.position.x *= scale;
      enemy.position.z *= scale;
    }

    const minY = this.getGroundHeight(enemy.position.x, enemy.position.z) + AI_GROUND_CLEARANCE;
    if (enemy.position.y < minY) enemy.position.y = minY;

    return climb / Math.max(delta, 1e-6);
  }

  // Yaw toward a heading and lean the airframe: pitch follows the commanded
  // climb, roll follows the turn. Both are clamped, so a hostile banks into an
  // orbit instead of sliding flat or standing on its tail.
  _faceEnemy(enemy, targetYaw, delta, climbRate) {
    const turn = shortestAngle(targetYaw, enemy.rotation.y);
    enemy.rotation.y += turn * Math.min(1, delta * AI_TURN_RATE);

    const targetPitch = THREE.MathUtils.clamp(-climbRate * AI_PITCH_GAIN, -AI_PITCH_LIMIT, AI_PITCH_LIMIT);
    const targetRoll = THREE.MathUtils.clamp(-turn * AI_BANK_GAIN, -AI_ROLL_LIMIT, AI_ROLL_LIMIT);
    enemy.aiPitch = THREE.MathUtils.lerp(enemy.aiPitch, targetPitch, delta * 4);
    enemy.aiRoll = THREE.MathUtils.lerp(enemy.aiRoll, targetRoll, delta * 4);
    enemy.mesh.rotation.set(enemy.aiPitch, enemy.rotation.y, enemy.aiRoll);
  }

  // Hostile state machine. Every transition is explicit: sight and distance
  // gate engagement, health and a cooldown gate EVADE, and losing contact puts
  // the drone on the player's last known position before it gives up.
  _updateEnemyAI(enemy, playerPhysics, delta) {
    const player = playerPhysics.position;
    const targetable = !this.isPlayerDead && !this.playerCloaked;
    const dist = enemy.position.distanceTo(player);

    enemy.aiStateTime += delta;
    enemy.aiEvadeCooldown = Math.max(0, enemy.aiEvadeCooldown - delta);

    // Sight is sampled at ~5 Hz: the march itself is cheap, but it does not
    // change meaningfully between frames and this keeps the collider sweep off
    // the per-frame path for every hostile.
    enemy.aiLosTimer -= delta;
    if (enemy.aiLosTimer <= 0) {
      enemy.aiLosTimer = AI_LOS_INTERVAL;
      enemy.aiHasLos = targetable
        && dist <= AI_DETECT_RANGE
        && this._hasLineOfSight(enemy.position, player);
      if (enemy.aiHasLos) enemy.aiLastSeen.copy(player);
    }

    const seesTarget = targetable && dist <= AI_DETECT_RANGE && enemy.aiHasLos;

    if ((enemy.aiState === 'CHASE' || enemy.aiState === 'ATTACK')
      && enemy.health <= enemy.maxHealth * AI_EVADE_HEALTH
      && enemy.aiEvadeCooldown <= 0) {
      enemy.aiEvadeLimit = AI_EVADE_TIME;
      this._setAIState(enemy, 'EVADE');
      enemy.aiEvadeCooldown = AI_EVADE_COOLDOWN;
    }

    switch (enemy.aiState) {
      case 'PATROL': {
        if (seesTarget) {
          this._setAIState(enemy, 'CHASE');
          break;
        }

        enemy.patrolAngle += delta * 0.45;
        const targetX = enemy.patrolCenter.x + Math.cos(enemy.patrolAngle) * enemy.patrolRadius;
        const targetZ = enemy.patrolCenter.z + Math.sin(enemy.patrolAngle) * enemy.patrolRadius;
        const dir = new THREE.Vector3(targetX - enemy.position.x, 0, targetZ - enemy.position.z);
        if (dir.lengthSq() < 1e-6) dir.set(Math.cos(enemy.patrolAngle), 0, Math.sin(enemy.patrolAngle));
        dir.normalize();

        const groundY = this.getGroundHeight(enemy.position.x, enemy.position.z) + AI_PATROL_ALTITUDE;
        const climb = this._moveEnemy(enemy, dir, AI_PATROL_SPEED, delta, groundY);
        this._faceEnemy(enemy, Math.atan2(dir.x, dir.z), delta, climb);
        break;
      }

      case 'SEARCH': {
        if (seesTarget) {
          this._setAIState(enemy, dist <= AI_FIRE_RANGE ? 'ATTACK' : 'CHASE');
          break;
        }

        if (enemy.aiStateTime > AI_SEARCH_TIME) {
          // Give up where it is, not where it spawned: re-centring the patrol
          // here keeps the next sweep near the fight.
          enemy.patrolCenter.set(enemy.position.x, 0, enemy.position.z);
          this._setAIState(enemy, 'PATROL');
          break;
        }

        const toLast = new THREE.Vector3().subVectors(enemy.aiLastSeen, enemy.position);
        toLast.y = 0;
        const lastDist = toLast.length();
        let dir;

        if (lastDist > 3) {
          dir = toLast.divideScalar(lastDist);
        } else {
          // Arrived: sweep the nose around the last known point.
          enemy.aiSearchAngle += delta * 1.1;
          dir = new THREE.Vector3(Math.cos(enemy.aiSearchAngle), 0, Math.sin(enemy.aiSearchAngle));
        }

        const desiredY = Math.max(
          enemy.aiLastSeen.y,
          this.getGroundHeight(enemy.position.x, enemy.position.z) + AI_GROUND_CLEARANCE + 2
        );
        const climb = this._moveEnemy(enemy, dir, AI_SEARCH_SPEED, delta, desiredY);
        const yaw = lastDist > 3 ? Math.atan2(dir.x, dir.z) : enemy.rotation.y + delta * 0.8;
        this._faceEnemy(enemy, yaw, delta, climb);
        break;
      }

      case 'CHASE': {
        if (!seesTarget) {
          this._setAIState(enemy, 'SEARCH');
          break;
        }
        if (dist <= AI_FIRE_RANGE) {
          this._setAIState(enemy, 'ATTACK');
          break;
        }

        const playerIsHigh = player.y > 28;
        const dir = new THREE.Vector3(player.x - enemy.position.x, 0, player.z - enemy.position.z).normalize();
        const desiredY = playerIsHigh ? player.y - 3 : player.y + 1.5;
        const climb = this._moveEnemy(
          enemy,
          dir,
          (playerIsHigh ? 13 : 11) * (enemy.speedScale ?? 1),
          delta,
          desiredY
        );
        this._faceEnemy(enemy, Math.atan2(dir.x, dir.z), delta, climb);
        break;
      }

      case 'ATTACK': {
        if (!seesTarget) {
          this._setAIState(enemy, 'SEARCH');
          break;
        }
        if (dist > AI_ATTACK_EXIT_RANGE) {
          this._setAIState(enemy, 'CHASE');
          break;
        }

        const toPlayer = new THREE.Vector3().subVectors(player, enemy.position);
        const dir = toPlayer.clone().normalize();
        const playerIsHigh = player.y > 28;
        const desiredDistance = playerIsHigh ? 26 : 30;

        // Hold the firing band and slide sideways around the player, so an
        // attack pass is a moving target rather than a hovering one. The
        // strafe reverses on a timer and the altitude bobs, which turns a
        // static firing line into a jinking gun run.
        enemy.aiJinkTimer -= delta;
        if (enemy.aiJinkTimer <= 0) {
          enemy.aiStrafeDir *= -1;
          enemy.aiJinkTimer = AI_JINK_MIN + Math.random() * (AI_JINK_MAX - AI_JINK_MIN);
        }

        const radial = dist > desiredDistance + 8 ? 1 : (dist < desiredDistance - 8 ? -0.6 : 0);
        const strafe = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(enemy.aiStrafeDir * 0.9);
        const move = new THREE.Vector3(dir.x * radial + strafe.x, 0, dir.z * radial + strafe.z);
        if (move.lengthSq() < 1e-6) move.copy(strafe);
        move.normalize();

        const bob = Math.sin(this.boltTime * 1.9 + enemy.id * 1.7) * AI_ATTACK_BOB;
        const desiredY = (playerIsHigh ? player.y - 3 : player.y + 1.5) + bob;
        const climb = this._moveEnemy(
          enemy,
          move,
          AI_STRAFE_SPEED * (enemy.speedScale ?? 1),
          delta,
          desiredY
        );
        this._faceEnemy(enemy, Math.atan2(dir.x, dir.z), delta, climb);

        enemy.fireCooldown -= delta;
        const forward = new THREE.Vector3(0, 0, 1).applyEuler(enemy.mesh.rotation);
        const facing = forward.dot(dir) > 0.93;

        if (enemy.telegraphTimer > 0) {
          // Already priming: keep the charge on the hostile's nose, then fire
          // when the 1.2 s warning expires.
          enemy.telegraphTimer -= delta;
          this._showAimCharge(enemy);
          if (enemy.telegraphTimer <= 0) {
            this._hideAimCharge(enemy);
            this._fireEnemyLaser(enemy.position, player);
            // Difficulty also tightens the trigger: 2.2 s baseline, floored at 1.1 s.
            enemy.fireCooldown = Math.max(1.1, (2.2 + Math.random() * 1.4) / this.difficulty);
          }
        } else if (enemy.fireCooldown <= 0 && facing) {
          enemy.telegraphTimer = AIM_TELEGRAPH_TIME;
          this._showAimCharge(enemy);
        }
        break;
      }

      case 'EVADE': {
        if (enemy.aiStateTime > (enemy.aiEvadeLimit ?? AI_EVADE_TIME)) {
          this._setAIState(enemy, 'CHASE');
          break;
        }

        const away = new THREE.Vector3(enemy.position.x - player.x, 0, enemy.position.z - player.z);
        if (away.lengthSq() < 1e-6) away.set(1, 0, 0);
        away.normalize();
        // Jink across the escape line so the break is not a straight run.
        const dir = away.add(new THREE.Vector3(-away.z, 0, away.x).multiplyScalar(enemy.aiStrafeDir * 0.55)).normalize();
        const climb = this._moveEnemy(
          enemy,
          dir,
          AI_EVADE_SPEED * (enemy.speedScale ?? 1),
          delta,
          enemy.position.y
        );
        this._faceEnemy(enemy, Math.atan2(dir.x, dir.z), delta, climb);
        break;
      }

      default:
        this._setAIState(enemy, 'PATROL');
    }
  }

  // Boss AI: hold a 50 m orbit, strafe sideways, keep ~10 m above the player
  // and volley when the nose is on target. Below half health it enrages: the
  // orbit tightens, the volley gains a bolt and the trigger gets faster.
  _updateBoss(enemy, playerPhysics, delta) {
    const player = playerPhysics.position;
    const speed = (enemy.speedScale ?? 1) * (enemy.bossEnraged ? 1.25 : 1);

    if (!enemy.bossEnraged && enemy.health <= enemy.maxHealth * BOSS_ENRAGE_AT) {
      enemy.bossEnraged = true;
    }

    const toPlayer = new THREE.Vector3().subVectors(player, enemy.position);
    const dist = toPlayer.length();
    const dir = dist > 1e-4 ? toPlayer.clone().divideScalar(dist) : new THREE.Vector3(0, 0, 1);

    if (this.isPlayerDead || this.playerCloaked || dist > 240) {
      this._cancelTelegraph(enemy);
      // No target: drift back toward the patrol circle slowly.
      enemy.patrolAngle += delta * 0.35;
      const targetX = enemy.patrolCenter.x + Math.cos(enemy.patrolAngle) * enemy.patrolRadius;
      const targetZ = enemy.patrolCenter.z + Math.sin(enemy.patrolAngle) * enemy.patrolRadius;
      const moveDir = new THREE.Vector3(targetX - enemy.position.x, 0, targetZ - enemy.position.z).normalize();
      enemy.position.addScaledVector(moveDir, 6 * delta);
      enemy.rotation.y = Math.atan2(moveDir.x, moveDir.z);
      enemy.mesh.rotation.y = enemy.rotation.y;
      return;
    }

    enemy.rotation.y = THREE.MathUtils.lerp(
      enemy.rotation.y,
      Math.atan2(dir.x, dir.z),
      delta * 2.4
    );
    enemy.mesh.rotation.y = enemy.rotation.y;

    const desired = enemy.bossEnraged ? 44 : 52;
    if (dist > desired + 10) {
      enemy.position.addScaledVector(dir, 12 * speed * delta);
    } else if (dist < desired - 10) {
      enemy.position.addScaledVector(dir, -9 * speed * delta);
    }

    // Strafe around the player rather than chasing straight through them.
    enemy.position.x += -dir.z * enemy.bossOrbitDir * 8 * speed * delta;
    enemy.position.z += dir.x * enemy.bossOrbitDir * 8 * speed * delta;

    // Hold an altitude band above the player with a slow bob so the silhouette
    // is not a static target; the lerp keeps the move readable, not twitchy.
    enemy.bossBob += delta * (enemy.bossEnraged ? 2.1 : 1.5);
    const targetY = player.y + (enemy.bossEnraged ? 8 : 10) + Math.sin(enemy.bossBob) * 2.5;
    enemy.position.y = THREE.MathUtils.lerp(enemy.position.y, targetY, delta * 1.2);

    // Keep the duel inside the arena and clear of the terrain.
    const radial = Math.hypot(enemy.position.x, enemy.position.z);
    const maxRadius = Math.max(60, this.arenaRadius - 60);
    if (radial > maxRadius) {
      const scale = maxRadius / radial;
      enemy.position.x *= scale;
      enemy.position.z *= scale;
    }
    const minY = this.getGroundHeight(enemy.position.x, enemy.position.z) + 10;
    if (enemy.position.y < minY) enemy.position.y = minY;

    enemy.fireCooldown -= delta;
    const forward = new THREE.Vector3(0, 0, 1).applyEuler(enemy.mesh.rotation);
    const facing = forward.dot(dir) > 0.95 && dist < 150;

    if (enemy.telegraphTimer > 0) {
      enemy.telegraphTimer -= delta;
      this._showAimCharge(enemy);
      if (enemy.telegraphTimer <= 0) {
        this._hideAimCharge(enemy);
        const volley = enemy.bossEnraged ? 4 : 3;
        for (let i = 0; i < volley; i++) {
          this._fireEnemyLaser(enemy.position, player, {
            spread: 0.04,
            damageScale: enemy.damageScale ?? BOSS_DAMAGE_SCALE,
          });
        }
        const base = enemy.bossEnraged ? 2.0 : 2.8;
        enemy.fireCooldown = Math.max(1.1, (base + Math.random() * 0.9) / this.difficulty);
      }
    } else if (enemy.fireCooldown <= 0 && facing) {
      enemy.telegraphTimer = AIM_TELEGRAPH_TIME;
      this._showAimCharge(enemy);
    }
  }

  getRadarEnemies() {
    return this.enemies
      .filter((e) => !e.isDead)
      .map((e) => ({ x: e.position.x, z: e.position.z, y: e.position.y, boss: Boolean(e.isBoss) }));
  }

  dispose() {
    this.projectiles.forEach((p) => this.scene.remove(p.mesh));
    this.playerBoltPool.forEach((mesh) => this.scene.remove(mesh));
    this.enemyBoltPool.forEach((mesh) => this.scene.remove(mesh));
    this.missiles.forEach((m) => this.scene.remove(m.mesh));
    this.missilePool.forEach((mesh) => this.scene.remove(mesh));
    this.missileGeometry.dispose();
    this.missileMaterial.dispose();
    this.missiles = [];
    this.missilePool = [];
    this.enemies.forEach((e) => {
      this._cancelTelegraph(e);
      this.scene.remove(e.mesh);
      this.scene.remove(e.aimCharge);
      e.deathFire.material.dispose();
    });
    this.aimChargeMat.dispose();
    this.explosions.forEach((e) => this.scene.remove(e.points));
    this.boltLights.forEach((light) => this.scene.remove(light));
    this.scene.remove(this.muzzleMesh);
    this.muzzleMesh.geometry.dispose();
    this.muzzleMesh.material.dispose();
    this.scene.remove(this.decalMesh);
    this.decalGeometry.dispose();
    this.decalMaterial.dispose();
    this.scene.remove(this.shieldMesh);
    this.shieldGeometry.dispose();
    this.shieldMaterial.dispose();
    this.scene.remove(this.smokeMesh);
    this.smokeGeometry.dispose();
    this.smokeMaterial.dispose();
    this.explosionSprite.dispose();
    this.fragments.forEach((f) => this.scene.remove(f.mesh));
    this.fragmentGeometry.dispose();
    this.fragmentMaterial.dispose();
    this.fragments = [];
    this.projectiles = [];
    this.playerBoltPool = [];
    this.enemyBoltPool = [];
    this.enemies = [];
    this.explosions = [];
    this.boltLights = [];

    this.playerBoltGeo.dispose();
    this.enemyBoltGeo.dispose();
    this.playerBoltMat.dispose();
    this.enemyBoltMat.dispose();
  }
}