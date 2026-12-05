import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { DRONES } from './config/dronesConfig';
import { MAPS } from './config/mapsConfig';
import { DronePhysics } from './physics/DronePhysics';
import { ProbeManager } from './physics/ProbeManager';
import { CombatManager } from './physics/CombatManager';
import HUD from './components/HUD';
import HomeScreen from './components/HomeScreen';
import { CampaignRun } from './game/CampaignRun';
import { AbilityManager } from './game/AbilityManager';
import {
  buyDrone,
  buySkin,
  buyUpgrade,
  clearProfile,
  equipDrone,
  equipSkin,
  loadProfile,
  recordKills,
  recordRun,
  saveProfile,
  syncAchievements,
} from './game/profile';
import { applyUpgrades, equippedSkin, skinColor } from './game/upgrades';
import mapModules from './maps/registry.js';
import { buildSkyDome } from './utils/skyDome';
import {
  createParticleField,
  createCloudLayer,
  createEnvironment,
  createValleyMist,
} from './utils/atmosphere';
import { updateTerrainShaders } from './utils/terrainMaterial';
import { generateCarbonWeave, generateRotorBlurTexture } from './utils/proceduralTextures';
import { createGroundClutter } from './utils/clutter';
import { createRotorDownwash } from './utils/downwash';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CSM } from 'three/addons/csm/CSM.js';

// Start on a fully migrated arena so the first load has terrain and prop
// collision; verdant is the park-style default.
const DEFAULT_ARENA_ID = 'verdant';

const MATERIAL_TEXTURE_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap',
  'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap',
];

// Bloom is thresholded in linear HDR (before tone mapping), so only emitters
// pushed above 1.0 bloom: bolts, thruster flames, the beacon and lava. Sunlit
// terrain and rock sit below 1.0 and keep their matte PBR response.
const BLOOM = { strength: 0.62, radius: 0.4, threshold: 1.0 };

// GTAO renders a normal/depth G-buffer plus an AO and a denoise pass, so it is
// the most expensive thing in the chain at full resolution (~3.9 ms at
// 1440x900 on an M5). Half resolution with a full-res blend keeps the contact
// shading and costs roughly a third.
const AO_SCALE = 0.5;

// Camera motion smear. A true velocity-buffer blur needs per-pixel depth and
// motion vectors; this is the cheap cinematic stand-in: the previous frame's
// view-projection tells us where the view centre has slid to (panning during
// turns), and airspeed adds an outward radial streak from the centre. No depth
// fetch, so no halos or NaN columns around thin geometry, and the cost is six
// texture taps only when something is actually moving.
const MOTION_BLUR_MAX = 0.011;
const MOTION_BLUR_PAN_GAIN = 1.0;
const MOTION_BLUR_RADIAL_GAIN = 0.02;

const MotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uPan: { value: new THREE.Vector2() },
    uRadial: { value: 0 },
    uMaxBlur: { value: MOTION_BLUR_MAX },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uPan;
    uniform float uRadial;
    uniform float uMaxBlur;
    varying vec2 vUv;

    void main() {
      vec3 color = texture2D( tDiffuse, vUv ).rgb;

      vec2 delta = uPan + ( vUv - 0.5 ) * uRadial;
      float lengthDelta = length( delta );
      if ( lengthDelta > uMaxBlur ) delta *= uMaxBlur / lengthDelta;

      if ( dot( delta, delta ) > 1e-10 ) {
        const int TAPS = 8;
        vec3 accumulated = color;
        for ( int i = 1; i <= TAPS; i++ ) {
          accumulated += texture2D( tDiffuse, vUv - delta * ( float( i ) / float( TAPS ) ) ).rgb;
        }
        color = accumulated / float( TAPS + 1 );
      }

      gl_FragColor = vec4( color, 1.0 );
    }`,
};

// Height-based fog. three's FogExp2 only knows distance, so a density thick
// enough to make a canyon floor moody also turns the sky to milk at 45 m. The
// drone's altitude scales the density instead: full below FOG_HEIGHT_BASE,
// thinning to FOG_MIN_SCALE by ~150 m, which is the "climb for visibility,
// dive into the murk" behaviour without patching three's global fog chunks
// (the sprite vertex shader has no position attribute to derive world Y from).
const FOG_HEIGHT_BASE = 6;
const FOG_HEIGHT_FALLOFF = 0.02;
const FOG_MIN_SCALE = 0.08;
// Cascaded shadow maps replace the single ±110 m sun frustum. Three cascades
// out to 500 m keep contact shadows crisp under the drone while still casting
// long, low-sun shadows across the canyon instead of cutting them off at the
// edge of a box. See `applyCsmToScene` for the material opt-in.
const CSM_CASCADES = 3;
const CSM_MAX_FAR = 500;
const CSM_SHADOW_MAP_SIZE = 2048;

const BEACON_GLOW = 10;
const BEACON_COLOR = new THREE.Color('#38bdf8');
// Extraction: the pad column turns green once the wave quota is cleared.
const BEACON_ARMED_COLOR = new THREE.Color('#34d399');
const THRUSTER_COLOR = new THREE.Color('#7dd3fc').multiplyScalar(1.6);
// Hero-drone emitters, pushed above 1.0 in linear space so bloom picks them up.
const NAV_PORT_COLOR = new THREE.Color('#ff2b2b').multiplyScalar(2.0);
const NAV_STARBOARD_COLOR = new THREE.Color('#34ff86').multiplyScalar(2.0);
const STROBE_COLOR = new THREE.Color('#ffffff').multiplyScalar(2.6);

// Final lens pass, after OutputPass so it works on the finished sRGB image:
// boost speed smear, corner fringing, a restrained split tone, vignette and
// animated grain. All of it is uniform-branched, so nothing is paid at rest.
const FinalGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBoost: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    // Volcanic heat haze: screen-space lava sources from the map module.
    // xy = uv, z = radius in uv-y units, w = intensity (0 = inactive).
    uHeat: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
    uHeatCount: { value: 0 },
    uHeatStrength: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBoost;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec4 uHeat[ 12 ];
    uniform int uHeatCount;
    uniform float uHeatStrength;
    varying vec2 vUv;

    void main() {
      vec2 p = ( vUv - 0.5 ) * 2.0;
      float radius = length( p );

      // Visor optics: a gentle barrel curve, strongest at the corners. Samples
      // are clamped, so the edge stretches slightly instead of showing black.
      vec2 visorUv = clamp( 0.5 + p * ( 1.0 + 0.045 * dot( p, p ) ) * 0.5, 0.0, 1.0 );
      vec3 color = texture2D( tDiffuse, visorUv ).rgb;

      // Volcanic heat haze: warp the image inside the projected lava channel.
      // The map module owns the world-space sources; App projects them each
      // frame, so the other arenas carry the uniform branch and nothing else.
      if ( uHeatStrength > 0.001 ) {
        float aspect = uResolution.x / uResolution.y;
        float heatMask = 0.0;
        for ( int i = 0; i < 12; i++ ) {
          if ( i >= uHeatCount ) break;
          vec4 source = uHeat[ i ];
          if ( source.w <= 0.001 ) continue;
          vec2 d = ( vUv - source.xy ) * vec2( aspect, 1.0 );
          heatMask = max(
            heatMask,
            source.w * ( 1.0 - smoothstep( 0.1, 1.0, length( d ) / max( source.z, 0.001 ) ) )
          );
        }
        if ( heatMask > 0.002 ) {
          float t = uTime * 1.7;
          vec2 warp = vec2(
            sin( vUv.y * 130.0 + t * 3.1 ) * sin( vUv.x * 47.0 - t * 2.3 ),
            sin( vUv.x * 110.0 + t * 2.7 ) * 0.6
          ) * 0.0032 * heatMask;
          color.r = texture2D( tDiffuse, visorUv + warp ).r;
          color.g = texture2D( tDiffuse, visorUv + warp * 0.5 ).g;
          color.b = texture2D( tDiffuse, visorUv - warp ).b;
        }
      }

      // Radial speed smear: the centre of frame (where the drone sits) stays
      // sharp and the periphery stretches outward while boosting.
      if ( uBoost > 0.01 ) {
        // Small peripheral offsets only: wide taps pull sky inward across the
        // whole frame and turn boost into a white veil instead of a stretch.
        vec2 smear = p * 0.008 * uBoost;
        vec3 accumulated = color;
        for ( int i = 1; i <= 4; i++ ) {
          accumulated += texture2D( tDiffuse, visorUv - smear * float( i ) ).rgb;
        }
        color = mix( color, accumulated / 5.0, smoothstep( 0.35, 1.05, radius ) * uBoost * 0.55 );
      }

      // Lens fringing toward the corners, stronger under boost.
      float fringe = ( 0.0009 + uBoost * 0.0022 ) * smoothstep( 0.25, 1.25, radius );
      vec2 axis = normalize( p + vec2( 1e-5 ) ) * fringe;
      color.r = texture2D( tDiffuse, visorUv + axis ).r;
      color.b = texture2D( tDiffuse, visorUv - axis ).b;

      // Restrained split tone (cool shadows, warm highlights) with a little
      // contrast. Small enough that the arena colours still read as authored.
      float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
      color *= mix( vec3( 0.96, 1.0, 1.04 ), vec3( 1.04, 1.0, 0.96 ), smoothstep( 0.1, 0.8, luma ) );
      color = ( color - 0.5 ) * 1.03 + 0.5;

      // Vignette: permanent 0.12 edge falloff, ramping with boost, cool rim.
      float edge = smoothstep( 0.55, 1.3, radius );
      color *= 1.0 - edge * ( 0.12 + uBoost * 0.42 );
      color += vec3( 0.10, 0.22, 0.35 ) * edge * uBoost * 0.3;

      // Animated grain weighted to the mids and shadows: it breaks up banding
      // in sky gradients and fog without speckling the emitters.
      float grain = fract( sin( dot( vUv * uResolution + uTime * 60.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
      color += grain * 0.03 * ( 1.0 - smoothstep( 0.35, 0.95, luma ) );

      gl_FragColor = vec4( clamp( color, 0.0, 1.0 ), 1.0 );
    }`,
};

// Diegetic visor modes, applied after the grade pass so they operate on the
// finished image exactly like a camera sensor. Mode 0 is a passthrough (the
// shader still runs, but the branch is one uniform compare). FLIR leans on the
// material swap in App: hot objects are rendered unlit white, so they sit at the
// top of this ramp regardless of how they are lit. NVG is a Sobel edge pass.
const VisionShader = {
  uniforms: {
    tDiffuse: { value: null },
    uMode: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uMode;
    uniform float uTime;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float luma( vec3 c ) { return dot( c, vec3( 0.299, 0.587, 0.114 ) ); }

    void main() {
      vec3 color = texture2D( tDiffuse, vUv ).rgb;

      if ( uMode > 0.5 && uMode < 1.5 ) {
        // A heat source is rendered unlit white by the material swap, so the
        // metric is whiteness, not brightness: saturated sand and a golden-hour
        // sky are bright but cold, and they stay in the dark end of the ramp.
        float mx = max( max( color.r, color.g ), color.b );
        float mn = min( min( color.r, color.g ), color.b );
        float sat = mx > 1e-4 ? ( mx - mn ) / mx : 0.0;
        float whiteness = mx * ( 1.0 - sat );
        float heat = pow( clamp( whiteness, 0.0, 1.0 ), 2.2 );

        vec3 ramp = mix( vec3( 0.01, 0.02, 0.07 ), vec3( 0.35, 0.03, 0.16 ), smoothstep( 0.03, 0.22, heat ) );
        ramp = mix( ramp, vec3( 0.98, 0.55, 0.08 ), smoothstep( 0.22, 0.55, heat ) );
        ramp = mix( ramp, vec3( 1.0, 0.98, 0.94 ), smoothstep( 0.55, 0.85, heat ) );
        // Cold detail: a trace of the lit image in blue-grey keeps ridges and
        // props legible without dragging the terrain back into the warm band.
        float detail = clamp( luma( color ), 0.0, 1.0 ) * 0.07;
        ramp += vec3( 0.35, 0.55, 0.9 ) * detail;
        float noise = fract( sin( dot( vUv * uResolution + uTime * 37.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
        ramp += noise * 0.035;
        ramp *= 0.94 + 0.06 * sin( vUv.y * uResolution.y * 1.7 );
        color = ramp;
      } else if ( uMode > 1.5 ) {
        // Green edge detection: brightness feeds a glow, a Sobel picks out
        // silhouettes, everything else falls to near-black.
        vec2 texel = 1.0 / uResolution;
        float centre = luma( color );
        float dx = luma( texture2D( tDiffuse, vUv + vec2( texel.x, 0.0 ) ).rgb )
                 - luma( texture2D( tDiffuse, vUv - vec2( texel.x, 0.0 ) ).rgb );
        float dy = luma( texture2D( tDiffuse, vUv + vec2( 0.0, texel.y ) ).rgb )
                 - luma( texture2D( tDiffuse, vUv - vec2( 0.0, texel.y ) ).rgb );
        float edge = clamp( length( vec2( dx, dy ) ) * 4.5, 0.0, 1.0 );
        float glow = smoothstep( 0.12, 0.85, centre ) * 0.4;
        color = vec3( 0.03, 1.0, 0.34 ) * ( 0.05 + glow + edge * 1.25 );
      }

      gl_FragColor = vec4( color, 1.0 );
    }`,
};

// Fog, valley mist and the sky dome are authored as display colours, but the
// HDR composer tone maps and encodes at the very end. Pre-encoding those
// atmospheric colours once keeps the haze and sky at the brightness the maps
// were tuned for instead of washing every arena out. Lighting colours (sun,
// hemisphere, environment) stay in linear light and are not passed here.
function atmosphereColor(value) {
  return new THREE.Color(value).convertSRGBToLinear();
}

// CSM swaps three's directional-light shader chunk for a cascaded version, but
// every lit material has to opt in with `setupMaterial`, which takes over
// `onBeforeCompile`. The terrain material already uses that hook for the
// splat/triplanar patch, so compose the two instead of letting CSM clobber it.
// Any MeshStandardMaterial created after this call would light three times over
// (once per cascade light), so the whole graph is patched once the world, the
// drone and the combat meshes exist.
function applyCsmToScene(csm, scene) {
  const patched = new Set();
  scene.traverse((object) => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      if (!material || patched.has(material)) return;
      const lit = material.isMeshStandardMaterial || material.isMeshLambertMaterial || material.isMeshPhongMaterial;
      if (!lit) return;
      patched.add(material);
      const ownCompile = material.onBeforeCompile;
      csm.setupMaterial(material);
      const csmCompile = material.onBeforeCompile;
      material.onBeforeCompile = function (shader, renderer) {
        csmCompile.call(this, shader, renderer);
        ownCompile.call(this, shader, renderer);
      };
    });
  });
}

function disposeMaterial(material) {
  if (!material) return;
  MATERIAL_TEXTURE_SLOTS.forEach((slot) => material[slot]?.dispose?.());
  material.dispose?.();
}

// Map modules dispose their own builds. Particles, clouds, beacons, the drone
// mesh and probes are owned directly by App.
function disposeSceneContents(scene) {
  scene.traverse((object) => {
    object.geometry?.dispose?.();
    if (Array.isArray(object.material)) {
      object.material.forEach(disposeMaterial);
    } else {
      disposeMaterial(object.material);
    }
  });
  scene.clear();
}

export default function App() {
  const containerRef = useRef(null);
  const [profile, setProfile] = useState(loadProfile);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  // 'home' pauses the sim behind the menu overlay; 'game' is live flight.
  const [screen, setScreen] = useState('home');
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const [mode, setMode] = useState('sandbox');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [campaignLevel, setCampaignLevel] = useState(1);
  const campaignLevelRef = useRef(campaignLevel);
  campaignLevelRef.current = campaignLevel;
  const [campaignState, setCampaignState] = useState(null);
  const [runResult, setRunResult] = useState(null);
  const [toast, setToast] = useState(null);

  // The equipped airframe is the single source of truth: the HUD's loadout tab
  // and the shop both write `profile.equipped`, and the world rebuilds off it.
  const selectedDrone = DRONES.find((drone) => drone.id === profile.equipped) ?? DRONES[0];
  // Garage modules scale the catalog frame into the airframe actually flown;
  // buying one changes `profile.upgrades`, which rebuilds the paused world.
  const airframe = useMemo(
    () => applyUpgrades(selectedDrone, profile.upgrades?.[selectedDrone.id]),
    [selectedDrone, profile.upgrades]
  );
  const skin = equippedSkin(profile);
  const [selectedMap, setSelectedMap] = useState(
    () => MAPS.find((map) => map.id === DEFAULT_ARENA_ID) ?? MAPS[0]
  );
  const [telemetry, setTelemetry] = useState({ altitude: '0.0', speed: '0.0', throttle: '0', heading: 0, position: { x: 0, z: 0 }, rotationY: 0, arenaRadius: 390 });
  const [flightMode, setFlightMode] = useState('STABILIZE');
  const flightModeRef = useRef('STABILIZE');
  flightModeRef.current = flightMode;

  const [combatState, setCombatState] = useState({
    health: 1000,
    maxHealth: 1000,
    kills: 0,
    score: 0,
    isDead: false,
    respawnCountdown: 0,
    hitMarker: false,
    playerDamageFlash: false,
    damageEvent: null,
    radarEnemies: []
  });

  const [visionMode, setVisionMode] = useState(0);
  const gameRef = useRef({});

  // Save the profile whenever it changes: coins, purchases and campaign clears
  // survive a reload with no backend.
  useEffect(() => {
    saveProfile(profile);
  }, [profile]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  const grant = (next) => {
    const synced = syncAchievements(next);
    profileRef.current = synced.profile;
    setProfile(synced.profile);
    if (synced.unlocked.length > 0) {
      setToast(`Award: ${synced.unlocked[0].name} +${synced.unlocked[0].reward}`);
    }
  };

  const handleDeploy = (nextMode, level = 1) => {
    setMode(nextMode);
    setCampaignLevel(level);
    setRunResult(null);
    setScreen('game');
    // The world is already built and paused behind the menu, so the run API is
    // live; wait one frame so the screen change commits first.
    requestAnimationFrame(() => {
      if (nextMode === 'campaign') gameRef.current.startCampaign?.(level, { endless: false });
      else if (nextMode === 'endless') gameRef.current.startCampaign?.(1, { endless: true });
      else gameRef.current.startSandbox?.();
    });
  };

  const handleExit = () => {
    setScreen('home');
    setCampaignState(null);
  };

  const handleBuy = (drone) => grant(buyDrone(profileRef.current, drone));
  const handleBuyUpgrade = (moduleId) =>
    grant(buyUpgrade(profileRef.current, selectedDrone, moduleId));
  const handleBuySkin = (nextSkin) => grant(buySkin(profileRef.current, nextSkin));
  const handleEquipSkin = (skinId) => setProfile(equipSkin(profileRef.current, skinId));

  // A campaign run belongs to one map and one airframe: swapping either one
  // rebuilds the world, so the run is abandoned instead of silently desyncing
  // the HUD from a dead CombatManager.
  const inLiveCampaign = () =>
    (modeRef.current === 'campaign' || modeRef.current === 'endless') && screenRef.current === 'game';
  const handleEquip = (droneId) => {
    if (inLiveCampaign()) return;
    setProfile(equipDrone(profileRef.current, droneId));
  };
  const handleSelectMap = (map) => {
    if (inLiveCampaign()) {
      setScreen('home');
      setCampaignState(null);
    }
    setSelectedMap(map);
  };
  const handleReset = () => {
    const fresh = clearProfile();
    profileRef.current = fresh;
    setProfile(fresh);
    setRunResult(null);
  };
  const [cameraMode, setCameraMode] = useState('CHASE');
  const cameraModeRef = useRef('CHASE');
  cameraModeRef.current = cameraMode;

  useEffect(() => {
    // Every rebuild starts with the visor off: the pass and any material swaps
    // are recreated below, so a stale FLIR chip would lie about the view.
    setVisionMode(0);

    // 1. Scene, Camera, Renderer Setup
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(atmosphereColor(selectedMap.fogColor), selectedMap.fogDensity);
    const sunDirection = new THREE.Vector3(...(selectedMap.sunPosition ?? [0.55, 0.75, 0.35])).normalize();
    const skyDome = buildSkyDome({
      horizonColor: atmosphereColor(selectedMap.fogColor),
      zenithColor: atmosphereColor(selectedMap.skyColor),
      sunDirection,
      sunColor: selectedMap.dirLightColor,
      sunVisibility: selectedMap.sunVisibility ?? 1,
      sunSize: selectedMap.sunSize ?? 1.5,
      starStrength: selectedMap.starStrength ?? 0,
      cloudCover: selectedMap.cloudCover ?? 0,
      cloudOpacity: selectedMap.overcastOpacity ?? 0.92,
      cloudColor: selectedMap.overcastColor ?? '#5b636f',
    });
    scene.add(skyDome.mesh);

    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const baseExposure = selectedMap.exposure ?? 1.25;
    renderer.toneMappingExposure = baseExposure;

    // Image-based fill and metal reflections from a procedural sky gradient.
    // Without it the metallic drone/buildings render as black silhouettes.
    const environment = createEnvironment(renderer, {
      zenithColor: selectedMap.hemiSkyColor ?? selectedMap.skyColor,
      horizonColor: selectedMap.fogColor,
      groundColor: selectedMap.hemiGroundColor ?? selectedMap.groundColor,
    });
    scene.environment = environment.texture;
    scene.environmentIntensity = selectedMap.environmentIntensity ?? 0.6;

    if (containerRef.current) {
      containerRef.current.appendChild(renderer.domElement);
    }

    // Post-processing chain: scene → bloom → ACES/sRGB output → speed vignette.
    // Materials skip tone mapping when they render into the composer's HDR
    // target, so OutputPass is the single place ACES runs.
    // MSAA stays on: motion blur takes its depth from the GTAO G-buffer rather
    // than from a depth attachment on the composer target (a multisampled
    // target cannot expose one, and attaching it to a composer buffer makes the
    // blur pass sample the buffer it is writing into).
    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(
      window.innerWidth,
      window.innerHeight,
      { type: THREE.HalfFloatType, samples: 4 }
    ));
    composer.addPass(new RenderPass(scene, camera));
    // Ground-truth AO multiplies crevices, prop/tree roots and rock seams into
    // the HDR buffer before bloom, which is what stops props reading as pasted
    // onto the terrain. Radius is in world metres, so it is set for drone
    // scale rather than the addon's 0.25 default.
    const aoSize = () => [
      Math.max(1, Math.round(window.innerWidth * AO_SCALE)),
      Math.max(1, Math.round(window.innerHeight * AO_SCALE)),
    ];
    const gtaoPass = new GTAOPass(scene, camera, ...aoSize(), undefined, {
      radius: 1.8,
      distanceExponent: 1.0,
      thickness: 1.0,
      scale: 1.0,
      samples: 16,
      screenSpaceRadius: false,
    });
    gtaoPass.blendIntensity = 0.9;
    composer.addPass(gtaoPass);
    const motionBlurPass = new ShaderPass(MotionBlurShader);
    composer.addPass(motionBlurPass);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      BLOOM.strength,
      BLOOM.radius,
      BLOOM.threshold
    );
    composer.addPass(bloomPass);
    const outputPass = new OutputPass();
    composer.addPass(outputPass);
    const gradePass = new ShaderPass(FinalGradeShader);
    composer.addPass(gradePass);
    // Visor modes render on the finished image, like a camera sensor.
    const visionPass = new ShaderPass(VisionShader);
    composer.addPass(visionPass);

    // Size the whole chain once before the first render: passes allocate their
    // buffers at 1x1 until the composer sizes them. AO is then pulled back to
    // its half-res buffers, which the blend material upsamples.
    composer.setSize(window.innerWidth, window.innerHeight);
    gtaoPass.setSize(...aoSize());
    gradePass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
    visionPass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);

    // 2. Lighting — per-map sun direction/intensity, sky/ground bounce and exposure.
    const hemisphereLight = new THREE.HemisphereLight(
      selectedMap.hemiSkyColor ?? selectedMap.skyColor,
      selectedMap.hemiGroundColor ?? selectedMap.groundColor,
      selectedMap.ambientLight
    );
    hemisphereLight.position.set(0, 50, 0);
    scene.add(hemisphereLight);

    // Cascaded sun shadows. CSM owns the directional lights (one per cascade)
    // and recomputes their shadow frusta from the camera every frame, so the
    // sun no longer has to be dragged along with the drone. `lightDirection`
    // points from the sun toward the scene, hence the negation.
    const csm = new CSM({
      camera,
      parent: scene,
      cascades: CSM_CASCADES,
      maxFar: CSM_MAX_FAR,
      mode: 'practical',
      shadowMapSize: CSM_SHADOW_MAP_SIZE,
      shadowBias: -0.0002,
      lightDirection: sunDirection.clone().negate(),
      lightIntensity: selectedMap.sunIntensity ?? 1.8,
      lightNear: 1,
      lightFar: 700,
    });
    // The addon builds white lights; the per-map sun colour is applied here so
    // canyon stays amber, arctic stays blue and storm stays slate.
    csm.lights.forEach((light) => {
      light.color.set(selectedMap.dirLightColor);
      light.shadow.normalBias = 0.8;
    });

    // 3. Ground
    const activeMapModule = mapModules[selectedMap.id];
    if (!activeMapModule) {
      throw new Error(`No map module registered for "${selectedMap.id}"`);
    }
    const terrainResult = activeMapModule.generateTerrain(scene, THREE);
    const groundGetHeightAt = terrainResult.getHeightAt;
    const groundNoise2D = terrainResult.noise2D || (() => 0);

        // Landing Pad Beacon — a slim light column that fades out near the pad
        // instead of a screen-filling cone.
        const padGroundY = groundGetHeightAt(0, 0);
        const padGeo = new THREE.RingGeometry(2, 3, 32);
        const padMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide });
        const landingPad = new THREE.Mesh(padGeo, padMat);
        landingPad.rotation.x = -Math.PI / 2;
        landingPad.position.y = padGroundY + 0.02;
        scene.add(landingPad);

        const BEACON_HEIGHT = 55;
        const BEACON_OPACITY = 0.28;
        const BEACON_FADE_START = 22;
        const BEACON_FADE_END = 70;
        const beaconGeo = new THREE.CylinderGeometry(0.12, 0.7, BEACON_HEIGHT, 12, 1, true);
        const beaconMat = new THREE.MeshBasicMaterial({
          // Pushed above the bloom threshold so the column glows at range.
          color: new THREE.Color('#38bdf8').multiplyScalar(BEACON_GLOW),
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        beacon.name = 'spawn-beacon';
        beacon.position.set(0, padGroundY + BEACON_HEIGHT / 2, 0);
        scene.add(beacon);


    // 4. Map Props, Atmosphere & Hazards
    const propsResult = activeMapModule.generateProps(scene, THREE, groundGetHeightAt, groundNoise2D);
    const atmosphere = activeMapModule.generateAtmosphere(scene, THREE, groundGetHeightAt);
    const hazardZones = activeMapModule.generateHazards(scene, THREE);
    const activeMapBuilt = {
      terrain: terrainResult,
      props: propsResult.entries,
      colliders: propsResult.colliders || [],
      atmosphere,
    };

    // Volcanic heat haze is drawn by the final grade pass from the module's
    // world-space lava sources. Only a map that opts in projects them.
    const heatSources = atmosphere.heatSources ?? [];
    const heatEnabled = Boolean(selectedMap.heatHaze) && heatSources.length > 0;
    gradePass.uniforms.uHeatStrength.value = heatEnabled ? 1 : 0;
    gradePass.uniforms.uHeatCount.value = Math.min(12, heatSources.length);
    const heatVectors = gradePass.uniforms.uHeat.value;

    // 5. Global weather for maps that do not own their atmosphere.
    const particleField = createParticleField({
      type: selectedMap.particleType,
      color: selectedMap.particleColor,
      count: selectedMap.particleCount,
      size: selectedMap.particleSize,
    });
    if (particleField) scene.add(particleField.points);

    const cloudCount = selectedMap.hasClouds === false ? 0 : (selectedMap.cloudCount ?? 300);
    const cloudLayer = createCloudLayer({
      count: cloudCount,
      color: selectedMap.cloudColor,
      opacity: selectedMap.cloudOpacity,
    });
    if (cloudLayer) scene.add(cloudLayer.points);

    // Low-lying mist sheets for maps with a carved floor (canyon, riverbed).
    const valleyMist = selectedMap.mist
      ? createValleyMist({
          ...selectedMap.mist,
          color: atmosphereColor(selectedMap.mist.color ?? selectedMap.fogColor),
        })
      : null;
    if (valleyMist) scene.add(valleyMist.group);

    // Decorative ground clutter: one instanced pool wrapped around the drone,
    // so skimming and landings read as dense ground detail. No colliders.
    const clutter = selectedMap.clutter
      ? createGroundClutter({ getHeightAt: groundGetHeightAt, kind: selectedMap.clutter })
      : null;
    if (clutter) scene.add(clutter.mesh);

    // Rotor downwash: a ground-anchored dust ring under a low, loaded drone.
    // The palette is per-map data (sand, snow, ash, spray); orbital opts out.
    const downwash = selectedMap.downwash
      ? createRotorDownwash({ getHeightAt: groundGetHeightAt, color: selectedMap.downwash })
      : null;
    if (downwash) scene.add(downwash.points);

    // 6. Physics, Probe & Combat Manager Systems
    const physics = new DronePhysics(airframe);
    physics.gravityScale = selectedMap.gravityScale ?? 1.0;
    physics.getGroundHeight = groundGetHeightAt;
    physics.arenaRadius = activeMapModule.arenaRadius ?? 390;
    physics.propColliders = activeMapBuilt.colliders;
    const probeManager = new ProbeManager(scene, {
      getGroundHeight: groundGetHeightAt,
    });
    const combatManager = new CombatManager(scene, {
      hazardZones,
      getGroundHeight: groundGetHeightAt,
      playerPosition: physics.position,
      arenaRadius: physics.arenaRadius,
      // Bolts collide with the same prop spheres the drone and camera use.
      propColliders: activeMapBuilt.colliders,
      // Airframe trade-offs: hull size and gun profile come from the shop.
      hull: airframe.hull,
      weapon: airframe.weapon,
    });

    // Airframe special ability (F): the manager mutates the existing physics and
    // combat hooks, so no subsystem needs its own ability branches.
    const abilityManager = new AbilityManager(physics, combatManager, airframe.ability);

    // 7. Dynamic Drone Mesh Construction
    const droneGroup = new THREE.Group();

    // Carbon-fibre chassis: a procedural 2x2 twill supplies the normal and
    // roughness (the albedo stays the chosen paint colour), and a view-angle
    // edge-wear term lightens the silhouette toward bare grey resin. That layer
    // is a compile-time define on this material only, so nothing else pays.
    const carbon = generateCarbonWeave({ repeat: 3 });
    const bodyMat = new THREE.MeshStandardMaterial({
      color: skinColor(skin, selectedDrone),
      // Resin over weave, not bare metal: too much metalness swallows both the
      // paint colour and the weave under a low sun.
      metalness: 0.35,
      roughness: 0.45,
      normalMap: carbon.normalMap,
      roughnessMap: carbon.roughnessMap,
    });
    bodyMat.normalScale.set(1.3, 1.3);
    bodyMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWearColor = { value: new THREE.Color('#aab2ba') };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWearView;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWearView = -mvPosition.xyz;');
      shader.fragmentShader = `#define DRONE_EDGE_WEAR\n${shader.fragmentShader}`
        .replace('#include <common>', '#include <common>\nvarying vec3 vWearView;\nuniform vec3 uWearColor;')
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          #ifdef DRONE_EDGE_WEAR
            float wearF = pow(1.0 - clamp(dot(normal, normalize(vWearView)), 0.0, 1.0), 3.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, uWearColor, wearF * 0.5);
            roughnessFactor = mix(roughnessFactor, 0.22, wearF * 0.7);
          #endif`
        );
    };

    const hubWidth = selectedDrone.rotorCount > 6 ? 2.0 : (selectedDrone.rotorCount > 4 ? 1.6 : 1.8);
    const hub = new THREE.Mesh(new THREE.BoxGeometry(hubWidth, 0.35, 1.0), bodyMat);
    hub.castShadow = true;
    droneGroup.add(hub);

    const bladeMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.5, roughness: 0.4 });
    // Shared blur material: one opacity change fades every disc on the frame.
    const blurMat = new THREE.MeshBasicMaterial({
      map: generateRotorBlurTexture(),
      color: '#c7d2dc',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const rotors = [];
    const heatMeshes = [];
    const nacelles = [];
    // Muzzle flash on the front arms: two additive discs share one material and
    // are driven by CombatManager's 0..1 glow. Black at rest, so additive
    // leaves them invisible without touching `.visible` per frame.
    const muzzleArmMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const muzzleArmGeo = new THREE.CircleGeometry(0.15, 12);
    muzzleArmGeo.rotateX(-Math.PI / 2);
    const rotorCount = selectedDrone.rotorCount || 4;
    const motorOffsets = [];

    if (rotorCount === 4) {
      motorOffsets.push({ x: -1.6, z: -1.0 }, { x: 1.6, z: -1.0 }, { x: 1.6, z: 1.0 }, { x: -1.6, z: 1.0 });
    } else if (rotorCount === 6) {
      motorOffsets.push({ x: -1.7, z: -1.0 }, { x: 1.7, z: -1.0 }, { x: 2.1, z: 0.0 }, { x: 1.7, z: 1.0 }, { x: -1.7, z: 1.0 }, { x: -2.1, z: 0.0 });
    } else if (rotorCount === 8) {
      motorOffsets.push({ x: -1.8, z: -1.0 }, { x: -0.8, z: -1.2 }, { x: 0.8, z: -1.2 }, { x: 1.8, z: -1.0 }, { x: 2.2, z: 0.0 }, { x: 1.8, z: 1.0 }, { x: -1.8, z: 1.0 }, { x: -2.2, z: 0.0 });
    }

    const bladeLength = rotorCount > 6 ? 1.2 : 1.6;
    const bladeGeo = new THREE.BoxGeometry(bladeLength, 0.04, 0.22);
    const blurGeo = new THREE.CircleGeometry(bladeLength * 0.56, 28);
    const heatGeo = new THREE.CircleGeometry(0.2, 14);
    heatGeo.rotateX(-Math.PI / 2);

    motorOffsets.forEach((pos) => {
      const dist = Math.hypot(pos.x, pos.z);
      const angle = Math.atan2(pos.x, pos.z);

      // One pivot per motor, so the arm can flex under load without the rotor
      // drifting off its mount.
      const nacelle = new THREE.Group();
      nacelle.userData.side = Math.sign(pos.x) || 1;
      droneGroup.add(nacelle);
      nacelles.push(nacelle);

      const armGeo = new THREE.CylinderGeometry(0.06, 0.06, dist, 8);
      const arm = new THREE.Mesh(armGeo, bodyMat);
      arm.position.set(pos.x / 2, 0, pos.z / 2);
      arm.rotation.x = Math.PI / 2;
      arm.rotation.z = -angle;
      arm.castShadow = true;
      nacelle.add(arm);

      const motorMountGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.15, 12);
      const motorMount = new THREE.Mesh(motorMountGeo, bodyMat);
      motorMount.position.set(pos.x, 0.05, pos.z);
      motorMount.castShadow = true;
      nacelle.add(motorMount);

      const rotor = new THREE.Mesh(bladeGeo, bladeMat);
      rotor.position.set(pos.x, 0.18, pos.z);
      rotor.castShadow = true;
      nacelle.add(rotor);
      rotors.push(rotor);

      // Motion blur disc: the texture already carries the radial streaks and
      // the bright tip ring, so this is one transparent quad per rotor.
      const blur = new THREE.Mesh(blurGeo, blurMat);
      blur.name = 'rotor-blur';
      blur.rotation.x = -Math.PI / 2;
      blur.position.set(pos.x, 0.205, pos.z);
      nacelle.add(blur);

      // Motor heat: an additive disc under the blade. Its colour is driven per
      // motor each frame and only blooms once the heat term clears 1.0.
      const heat = new THREE.Mesh(
        heatGeo,
        new THREE.MeshBasicMaterial({
          color: '#000000',
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      heat.name = 'motor-heat';
      heat.position.set(pos.x, 0.145, pos.z);
      nacelle.add(heat);
      heatMeshes.push(heat);

      // Forward nacelles only: the muzzle flash lights the two front arms.
      if (pos.z > 0.5) {
        const flash = new THREE.Mesh(muzzleArmGeo, muzzleArmMat);
        flash.name = 'muzzle-arm-flash';
        flash.position.set(pos.x, 0.13, pos.z + 0.2);
        nacelle.add(flash);
      }
    });

    // Nav lights: emissive tips only (port +X red, starboard -X green) plus a
    // white tail strobe. No per-LED lights — that budget stays with combat VFX.
    const ledGeo = new THREE.SphereGeometry(0.07, 8, 6);
    const portLed = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: NAV_PORT_COLOR }));
    portLed.position.set(hubWidth / 2 + 0.06, 0.1, 0.05);
    const starboardLed = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: NAV_STARBOARD_COLOR }));
    starboardLed.position.set(-hubWidth / 2 - 0.06, 0.1, 0.05);
    const strobeMat = new THREE.MeshBasicMaterial({ color: STROBE_COLOR.clone() });
    const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), strobeMat);
    strobe.position.set(0, 0.16, -0.54);
    droneGroup.add(portLed, starboardLed, strobe);

    // Nose sensor gimbal: the pod tracks the velocity vector; only this child
    // rotates, so the yaw-only chase look-at is untouched.
    const gimbal = new THREE.Group();
    gimbal.name = 'sensor-gimbal';
    gimbal.position.set(0, 0.02, 0.52);
    const pod = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 14, 10),
      new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.7, roughness: 0.35 })
    );
    pod.scale.set(1, 0.72, 1.15);
    pod.castShadow = true;
    gimbal.add(pod);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.07, 14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#7dd3fc').multiplyScalar(1.4) })
    );
    lens.position.z = 0.15;
    gimbal.add(lens);
    droneGroup.add(gimbal);

    // Rear engine glow. Additive and brighter than 1.0 in linear space, so the
    // bloom threshold picks it up and Shift boost visibly heats the exhaust.
    const thrusterMat = new THREE.MeshBasicMaterial({
      color: THRUSTER_COLOR.clone(),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const thrusterGeo = new THREE.CylinderGeometry(0.055, 0.13, 0.36, 10);
    thrusterGeo.rotateX(Math.PI / 2);
    const thrusters = [-0.5, 0.5].map((x) => {
      const flame = new THREE.Mesh(thrusterGeo, thrusterMat);
      flame.position.set(x, -0.02, -0.62);
      droneGroup.add(flame);
      return flame;
    });

    // Twin searchlights for night arenas. They are children of the airframe, so
    // the beams follow the drone with no per-frame code; each target is in the
    // same local space, aimed forward and slightly down at the terrain ahead.
    // Two 512 px spot shadow maps is the whole extra light budget — the sun
    // still comes from CSM and no other light casts.
    const searchlights = [];
    if (selectedMap.searchlights) {
      for (const side of [-1, 1]) {
        const target = new THREE.Object3D();
        // Aimed ~40° down so the pools land on the ground ahead at any altitude
        // instead of shooting off over the treetops.
        target.position.set(side * 4.2, -12, 15);
        droneGroup.add(target);

        const spot = new THREE.SpotLight('#dff2ff', 280, 120, 0.32, 0.55, 1.3);
        spot.position.set(side * 0.9, -0.1, 0.5);
        spot.target = target;
        spot.castShadow = true;
        spot.shadow.mapSize.set(512, 512);
        spot.shadow.camera.near = 0.5;
        spot.shadow.camera.far = 85;
        spot.shadow.bias = -0.0006;
        spot.shadow.normalBias = 0.3;
        droneGroup.add(spot);
        searchlights.push(spot);
      }
    }

    scene.add(droneGroup);

    // Everything lit exists now (map, props, enemy drones, probes, player
    // drone), so opt the whole graph into CSM in one pass before the first
    // frame compiles any material.
    applyCsmToScene(csm, scene);

    // 8. Input Listeners
    const keys = {};
    // Rotational camera shake, fed by firing and damage. It is applied after
    // the yaw-only look-at as a small offset, never by changing the target.
    const cameraShake = { energy: 0 };
    const addShake = (amount) => {
      cameraShake.energy = Math.min(0.9, cameraShake.energy + amount);
    };
    // Visor modes (V): off → FLIR → NVG. FLIR swaps every emissive or tagged
    // hot mesh to unlit white first, so heat is isolated by object rather than
    // guessed from the colour of lit terrain; the pass ramps that to white-hot.
    const visionHotMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    const hotSwaps = [];
    let activeVision = 0;
    const applyVision = (mode) => {
      if (mode === activeVision) return;
      for (const entry of hotSwaps) entry.object.material = entry.material;
      hotSwaps.length = 0;
      activeVision = mode;
      visionPass.uniforms.uMode.value = mode;
      setVisionMode(mode);
      if (mode === 0) return;
      scene.traverse((object) => {
        if (!object.isMesh || !object.material) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        // `emissiveIntensity` defaults to 1 on every standard material even with
        // a black emissive, so checking it alone whitened the terrain.
        const isHotMaterial = (m) => Boolean(
          m && m.emissive && m.emissive.getHex() !== 0x000000 && (m.emissiveIntensity ?? 1) >= 0.25
        );
        const hot = object.userData.thermal || materials.some(isHotMaterial);
        if (!hot) return;
        hotSwaps.push({ object, material: object.material });
        object.material = visionHotMaterial;
      });
    };

    const handleKeyDown = (e) => {
      keys[e.code] = true;
      if (e.code === 'KeyC') {
        setCameraMode((prev) => (prev === 'CHASE' ? 'FPV' : 'CHASE'));
      }
      if (e.code === 'KeyV') {
        applyVision((activeVision + 1) % 3);
      }
      if (e.code === 'Space') {
        combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity);
        addShake(0.12);
      }
      if (e.code === 'KeyE') {
        probeManager.ejectProbe(physics.position, physics.velocity, physics.rotation, 18);
      }
      if (e.code === 'KeyF') {
        abilityManager.trigger();
      }
    };
    const handleKeyUp = (e) => { keys[e.code] = false; };
    const handleMouseDown = (e) => {
      if (e.button === 0) {
        combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity);
        addShake(0.12);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousedown', handleMouseDown);

        // 9. Animation & Physics Loop
        let animationFrameId;
        const clock = new THREE.Clock();

        // Campaign state lives for the lifetime of this world: the run is
        // created when a level is launched from the home screen. Kills and
        // deaths are edge-detected here so a level never re-awards coins.
        let campaignRun = null;
        let campaignHud = null;
        let lastKills = 0;
        let playerDeaths = 0;
        let wasDead = false;

        const endRun = (status, plan) => {
          const next = recordRun(profileRef.current, {
            mapId: selectedMap.id,
            level: plan.level,
            cleared: status === 'COMPLETE',
            reward: status === 'COMPLETE' ? plan.reward : 0,
          });
          grant(next);
          setRunResult({
            status,
            level: plan.level,
            reward: status === 'COMPLETE' ? plan.reward : 0,
          });
          setCampaignState(null);
          setScreen('home');
          campaignRun = null;
        };

        gameRef.current = {
          startCampaign(level, options = {}) {
            campaignRun = new CampaignRun(combatManager, {
              level,
              endless: Boolean(options.endless),
              onEvent: (event) => {
                if (event.type === 'complete') endRun('COMPLETE', event.plan);
                else if (event.type === 'failed') endRun('FAILED', event.plan);
              },
            });
            playerDeaths = 0;
            wasDead = false;
            lastKills = combatManager.kills;
            campaignHud = null;
            campaignRun.start();
            const snapshot = campaignRun.snapshot();
            campaignHud = snapshot;
            setCampaignState(snapshot);
          },
          startSandbox() {
            campaignRun = null;
            campaignHud = null;
            playerDeaths = 0;
            wasDead = false;
            lastKills = combatManager.kills;
            setCampaignState(null);
            combatManager.autoRespawn = true;
            combatManager.setDifficulty(1);
            combatManager.clearEnemies();
            combatManager.spawnWave(3);
          },
        };

        // Previous-frame camera matrices for motion blur; disabled on the first
        // frame because there is nothing to reproject against yet.
        const previousViewProjection = new THREE.Matrix4();
        const blurProbe = new THREE.Vector3();
        const blurClip = new THREE.Vector4();
        let motionBlurReady = false;

        // Camera spring-damper + FOV-on-speed state
        const cameraVelocity = new THREE.Vector3();
        const BASE_FOV = 60;
        const MAX_FOV = 92;
        const FOV_SPEED_FACTOR = 0.6;
        const CAMERA_SPRING_STIFFNESS = 60;
        const CAMERA_SPRING_DAMPING = 12;
        const CAMERA_PROP_CLEARANCE = 0.6;
        let currentFov = BASE_FOV;
        // CSM cascade slices are derived from the projection matrix, so they
        // have to be rebuilt when FOV-on-speed changes it. The 1.5° step keeps
        // that off the every-frame path during a long acceleration.
        let csmFov = BASE_FOV;

    // Hero-drone animation state: per-motor heat, arm flex, gimbal aim, strobe.
    const motorHeat = new Float32Array(rotorCount);
    const heatColor = new THREE.Color();
    let rotorFlex = 0;
    let previousYaw = physics.rotation.y;
    let gimbalYaw = 0;
    let gimbalPitch = 0;
    const localVelocity = new THREE.Vector3();
    const droneQuatInverse = new THREE.Quaternion();

    // Water wakes are spawned on a fixed cadence, not per frame: one pooled
    // ring every 100 ms is enough to read as a continuous wake.
    let wakeTimer = 0;
    const heatView = new THREE.Vector3();
    const heatNdc = new THREE.Vector3();
    const leadView = new THREE.Vector3();
    const leadNdc = new THREE.Vector3();

    const animate = () => {
      animationFrameId = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.1);

      // The menu is a live backdrop: the scene keeps rendering but physics,
      // combat and the run clock are frozen underneath it.
      if (screenRef.current !== 'game') {
        skyDome.update(clock.getElapsedTime());
        composer.render(delta);
        return;
      }

      let collisionImpact = 0;
      let collisionImpactNormal = null;
      if (!combatManager.isPlayerDead) {
        const physicsFrame = physics.update(delta, keys);
        collisionImpact = physicsFrame.collisionImpact;
        collisionImpactNormal = physicsFrame.collisionImpactNormal;
      }
      const collisionHit = combatManager.applyCollisionImpact(
        collisionImpact,
        physics.position,
        collisionImpactNormal,
        physics.rotation.y
      );
      probeManager.update(delta);
      abilityManager.update(delta);
      const combatEvents = combatManager.update(delta, physics);

      // Kills pay out on the frame they happen; campaign pays more per hull the
      // deeper the level, sandbox keeps a token rate.
      if (combatManager.kills > lastKills) {
        const gained = combatManager.kills - lastKills;
        lastKills = combatManager.kills;
        grant(
          recordKills(
            profileRef.current,
            gained,
            modeRef.current === 'campaign'
              ? 20 + campaignLevelRef.current * 10
              : modeRef.current === 'endless'
                ? 20
                : 10
          )
        );
      }

      // Three hulls per campaign run, then the run is over.
      if (combatManager.isPlayerDead && !wasDead) {
        wasDead = true;
        if (campaignRun) {
          playerDeaths += 1;
          if (playerDeaths >= 3) campaignRun.fail();
        }
      } else if (!combatManager.isPlayerDead) {
        wasDead = false;
      }

      if (campaignRun) {
        campaignRun.update(delta, physics.position, groundGetHeightAt);
        if (campaignRun) {
          const snapshot = campaignRun.snapshot();
          if (
            !campaignHud ||
            campaignHud.phase !== snapshot.phase ||
            campaignHud.wave !== snapshot.wave ||
            campaignHud.remaining !== snapshot.remaining ||
            campaignHud.boss?.health !== snapshot.boss?.health ||
            campaignHud.boss?.enraged !== snapshot.boss?.enraged
          ) {
            campaignHud = snapshot;
            setCampaignState(snapshot);
          }
        }
      }

      if (collisionHit) addShake(0.7);
      if (combatEvents.playerHitRegistered) addShake(0.45);

      droneGroup.visible = !combatManager.isPlayerDead;
      droneGroup.position.copy(physics.position);
      droneGroup.rotation.copy(physics.rotation);

      const spinSpeed = physics.throttle === 0 ? 0 : 20 + physics.throttle * 60;
      rotors.forEach((rotor, i) => {
        rotor.rotation.y += spinSpeed * delta * (i % 2 === 0 ? 1 : -1);
      });

      // Rotor blur fades in above ~40% throttle; one shared material, so the
      // whole quad pays a single opacity write per frame.
      blurMat.opacity = THREE.MathUtils.smoothstep(physics.throttle, 0.35, 0.65) * 0.34;

      // Motor heat: climbs with throttle (faster on boost), cools slowly. The
      // colour goes above 1.0 linear only when hot, so bloom marks the motors.
      const heatTarget = Math.min(1, physics.throttle * (physics.isBoosting ? 1.5 : 1));
      heatMeshes.forEach((heat, i) => {
        const target = heatTarget * (i % 2 === 0 ? 1 : 0.96);
        const rate = target > motorHeat[i] ? 1.7 : 0.35;
        motorHeat[i] += (target - motorHeat[i]) * Math.min(1, rate * delta);
        // Idle/hover warmth stays below the visible threshold: additive red on
        // a teal mount otherwise reads as a purple ring, not heat.
        const glow = Math.pow(Math.max(0, motorHeat[i] - 0.35) / 0.65, 2.0);
        heatColor.setRGB(3.0 * glow, 1.7 * glow * glow, 0.4 * glow * glow);
        heat.material.color.copy(heatColor);
      });

      // Arms sweep back under yaw load; the sign flips per side so both sides
      // sweep rearward instead of one going forward.
      const yawRate = (physics.rotation.y - previousYaw) / Math.max(delta, 1e-4);
      previousYaw = physics.rotation.y;
      const flexTarget = THREE.MathUtils.clamp(yawRate * physics.velocity.length() * 0.006, -0.09, 0.09);
      rotorFlex += (flexTarget - rotorFlex) * Math.min(1, delta * 6);
      nacelles.forEach((nacelle) => {
        nacelle.rotation.y = rotorFlex * nacelle.userData.side;
      });

      // Nose gimbal tracks the velocity vector in drone space. Only the pod
      // turns; the chase look-at stays yaw-only.
      droneQuatInverse.copy(droneGroup.quaternion).invert();
      localVelocity.copy(physics.velocity).applyQuaternion(droneQuatInverse);
      const planarSpeed = Math.hypot(localVelocity.x, localVelocity.z);
      const tracking = planarSpeed > 1.5;
      const wantYaw = tracking
        ? THREE.MathUtils.clamp(Math.atan2(localVelocity.x, Math.max(0.001, localVelocity.z)) * 0.7, -0.6, 0.6)
        : 0;
      const wantPitch = tracking
        ? THREE.MathUtils.clamp(Math.atan2(localVelocity.y, planarSpeed), -0.5, 0.5) * 0.7
        : 0;
      gimbalYaw += (wantYaw - gimbalYaw) * Math.min(1, delta * 5);
      gimbalPitch += (wantPitch - gimbalPitch) * Math.min(1, delta * 5);
      gimbal.rotation.set(-gimbalPitch, gimbalYaw, 0);

      // Throttle + boost drive both the exhaust colour and its length.
      const boosting = physics.isBoosting ? 1 : 0;
      // Kept deliberately dim: additive flames plus bloom turn anything above
      // ~2x into a white disc that swallows the drone silhouette.
      thrusterMat.color.copy(THRUSTER_COLOR).multiplyScalar(0.3 + physics.throttle * 0.5 + boosting * 0.6);
      const flameScale = 0.6 + physics.throttle * 0.9 + boosting * 0.8;
      thrusters.forEach((flame) => {
        flame.scale.z = flameScale;
        flame.position.z = -0.62 - (0.36 * (flameScale - 1)) / 2;
      });

      const elapsed = clock.getElapsedTime();

      // Muzzle flash bleeds onto the front arms for 60 ms per shot; the flash
      // ball and its pooled light live in CombatManager.
      muzzleArmMat.color.setRGB(
        2.2 * combatManager.muzzleGlow,
        1.7 * combatManager.muzzleGlow,
        1.15 * combatManager.muzzleGlow
      );

      // Tail strobe: a double flash every 2.2 s. The off value is dim rather
      // than black so the lens still reads as a fixture.
      const strobePhase = elapsed % 2.2;
      const strobeOn = strobePhase < 0.055 || (strobePhase > 0.16 && strobePhase < 0.215);
      strobeMat.color.copy(STROBE_COLOR).multiplyScalar(strobeOn ? 1 : 0.06);

      skyDome.update(elapsed);
      activeMapBuilt.atmosphere.update(delta, elapsed, physics.position);
      // Modules that own lightning expose a 0..1 flash value; apply the same
      // brief exposure kick the global weather used to provide.
      if (typeof activeMapBuilt.atmosphere.flash === 'number') {
        renderer.toneMappingExposure = baseExposure + activeMapBuilt.atmosphere.flash * 0.65;
      }
      cloudLayer?.update(delta, elapsed, physics.position);
      particleField?.update(delta, elapsed, physics.position);
      valleyMist?.update(delta, elapsed, physics.position);
      clutter?.update(physics.position);
      downwash?.update(delta, physics.position, physics.throttle, physics.isBoosting);

      wakeTimer += delta;
      if (wakeTimer >= 0.1) {
        wakeTimer = 0;
        if (activeMapBuilt.atmosphere.wakeAt) {
          const speed = physics.velocity.length();
          const strength = Math.min(1, speed / 20) * (0.4 + physics.throttle * 0.6);
          if (strength > 0.1) {
            activeMapBuilt.atmosphere.wakeAt(
              physics.position.x,
              physics.position.y,
              physics.position.z,
              strength
            );
          }
        }
      }

      updateTerrainShaders(elapsed);

      // Fog density: altitude falloff (so climbing clears the air and diving
      // into a canyon floor thickens it) combined with the dust storm's pulse.
      if (scene.fog) {
        const fogAltitude = Math.max(0, physics.position.y - FOG_HEIGHT_BASE);
        const altitudeScale = Math.max(FOG_MIN_SCALE, Math.exp(-fogAltitude * FOG_HEIGHT_FALLOFF));
        const fogPulse = selectedMap.fogPulse ? 1 + Math.sin(elapsed * 0.3) * 0.4 : 1;
        scene.fog.density = selectedMap.fogDensity * fogPulse * altitudeScale;
      }

                        // Camera Positioning (Chase vs FPV)
                        const lookAtPoint = physics.position.clone().add(new THREE.Vector3(0, 0.8, 0));

                        if (cameraModeRef.current === 'CHASE') {
                          const targetCameraOffset = new THREE.Vector3(0, 4.5, -9).applyEuler(new THREE.Euler(0, physics.rotation.y, 0));
                          const targetCameraPos = physics.position.clone().add(targetCameraOffset);

                          const springForce = targetCameraPos.clone().sub(camera.position).multiplyScalar(CAMERA_SPRING_STIFFNESS);
                          const dampingForce = cameraVelocity.clone().multiplyScalar(-CAMERA_SPRING_DAMPING);
                          const cameraAccel = springForce.add(dampingForce);

                          cameraVelocity.addScaledVector(cameraAccel, delta);
                          camera.position.addScaledVector(cameraVelocity, delta);

                          // --- Camera terrain collision ---
                          // Sample the line from the look-at point out toward the camera.
                          // If any sample dips below terrain + clearance, pull the camera
                          // in to the last safe distance so it never clips through cliffs.
                          const desiredOffset = camera.position.clone().sub(lookAtPoint);
                          const desiredDist = desiredOffset.length();
                          const MIN_CAMERA_DIST = 2.0;
                          const MIN_CLEARANCE = 1.5;
                          const SAMPLE_COUNT = 10;

                          if (desiredDist > 0.01) {
                            const dir = desiredOffset.clone().divideScalar(desiredDist);
                            let maxAllowedDist = desiredDist;

                            for (let s = 1; s <= SAMPLE_COUNT; s++) {
                              const t = s / SAMPLE_COUNT;
                              const d = desiredDist * t;
                              const sample = lookAtPoint.clone().addScaledVector(dir, d);
                              const groundAtSample = groundGetHeightAt(sample.x, sample.z);
                              if (sample.y < groundAtSample + MIN_CLEARANCE) {
                                maxAllowedDist = desiredDist * ((s - 1) / SAMPLE_COUNT);
                                break;
                              }
                            }

                            maxAllowedDist = Math.max(MIN_CAMERA_DIST, maxAllowedDist);

                            // --- Camera prop collision ---
                            // Props are collision spheres. Solve the ray from the
                            // look-at point against each sphere and stop the camera
                            // at the first surface it would enter. This may pull the
                            // camera inside MIN_CAMERA_DIST when a rock is right
                            // behind the drone, which beats clipping through it.
                            for (let i = 0; i < physics.propColliders.length; i++) {
                              const c = physics.propColliders[i];
                              const ox = lookAtPoint.x - c.x;
                              const oy = lookAtPoint.y - c.y;
                              const oz = lookAtPoint.z - c.z;
                              const radius = c.radius + CAMERA_PROP_CLEARANCE;

                              const b = ox * dir.x + oy * dir.y + oz * dir.z;
                              const cTerm = ox * ox + oy * oy + oz * oz - radius * radius;
                              const discriminant = b * b - cTerm;
                              if (discriminant <= 0) continue;

                              const entry = -b - Math.sqrt(discriminant);
                              if (entry > 0 && entry < maxAllowedDist) {
                                maxAllowedDist = entry;
                              }
                            }

                            if (maxAllowedDist < 0.5) maxAllowedDist = 0.5;

                            if (maxAllowedDist < desiredDist) {
                              camera.position.copy(lookAtPoint).addScaledVector(dir, maxAllowedDist);

                              // Kill any spring velocity pushing further into the wall
                              // so the damper doesn't keep fighting the collision.
                              const intoWall = cameraVelocity.dot(dir);
                              if (intoWall > 0) {
                                cameraVelocity.addScaledVector(dir, -intoWall);
                              }
                            }
                          }

                          // Hard floor clamp at the camera's final XZ (handles mesa tops,
                          // gentle slopes, and the case where the camera is directly
                          // above terrain rather than behind a wall).
                          const camGroundY = groundGetHeightAt(camera.position.x, camera.position.z);
                          if (camera.position.y < camGroundY + MIN_CLEARANCE) {
                            camera.position.y = camGroundY + MIN_CLEARANCE;
                            if (cameraVelocity.y < 0) cameraVelocity.y = 0;
                          }

                          camera.lookAt(lookAtPoint);
                        } else {
                          const fpvOffset = new THREE.Vector3(0, 0.4, 0.4).applyEuler(physics.rotation);
                          camera.position.copy(physics.position).add(fpvOffset);
                          camera.lookAt(physics.position.clone().add(new THREE.Vector3(0, 0.4, 10).applyEuler(physics.rotation)));
                          cameraVelocity.set(0, 0, 0);
                        }

                        // Camera shake: a short random rotation offset on top
                        // of the look-at, decaying exponentially between hits.
                        if (cameraShake.energy > 0.002) {
                          const amplitude = cameraShake.energy * 0.012;
                          camera.rotation.x += (Math.random() - 0.5) * amplitude;
                          camera.rotation.y += (Math.random() - 0.5) * amplitude;
                          camera.rotation.z += (Math.random() - 0.5) * amplitude * 1.4;
                          cameraShake.energy *= Math.exp(-delta * 9);
                        } else {
                          cameraShake.energy = 0;
                        }

                        // FOV-on-speed
                        const droneSpeedForFov = physics.velocity.length();
                        const targetFov = THREE.MathUtils.clamp(BASE_FOV + droneSpeedForFov * FOV_SPEED_FACTOR, BASE_FOV, MAX_FOV);
                        currentFov = THREE.MathUtils.lerp(currentFov, targetFov, delta * 3);
                        if (Math.abs(camera.fov - currentFov) > 0.05) {
                          camera.fov = currentFov;
                          camera.updateProjectionMatrix();
                          if (Math.abs(camera.fov - csmFov) > 1.5) {
                            csmFov = camera.fov;
                            csm.updateFrustums();
                          }
                        }

                        // Cascades follow the camera, so the shadow maps cover
                        // the visible slice of the arena at every distance.
                        camera.updateMatrixWorld();
                        csm.update();

                        // The dome is camera-centred so its gradient, horizon band
                        // and sun disc stay fixed to the view at any altitude.
                        skyDome.mesh.position.copy(camera.position);

                        // Fade the beacon by horizontal distance to the pad so it
                        // is invisible at takeoff and a clear marker from the air.
                        const beaconDistance = Math.hypot(camera.position.x, camera.position.z);
                        const beaconFade = THREE.MathUtils.clamp(
                          (beaconDistance - BEACON_FADE_START) / (BEACON_FADE_END - BEACON_FADE_START),
                          0,
                          1
                        );
                        beaconMat.opacity = THREE.MathUtils.lerp(
                          beaconMat.opacity,
                          beaconFade * BEACON_OPACITY,
                          delta * 5
                        );
                        // Extraction phase: the beacon runs green to match the
                        // HUD prompt, then drops back to the cyan spawn column.
                        beaconMat.color
                          .copy(campaignRun?.armed ? BEACON_ARMED_COLOR : BEACON_COLOR)
                          .multiplyScalar(BEACON_GLOW);
      // Boost grade: the lens pass ramps with actual velocity so the smear and
      // vignette read as speed rather than a binary toggle.
      const boostSpeed = THREE.MathUtils.clamp(physics.velocity.length() / 32, 0, 1);
      const gradeTarget = physics.isBoosting ? 0.35 + boostSpeed * 0.65 : 0;
      gradePass.uniforms.uBoost.value = THREE.MathUtils.lerp(
        gradePass.uniforms.uBoost.value,
        gradeTarget,
        Math.min(1, delta * 5)
      );
      gradePass.uniforms.uTime.value = elapsed;
      visionPass.uniforms.uTime.value = elapsed;

      // Motion blur uniforms come from the camera as it is this frame; the
      // previous view-projection is refreshed after the render below.
      // Where the view centre sits now, compared with where the previous
      // frame's camera would have put it: that screen-space slide is the pan
      // smear, and it is largest in hard yaw/pitch changes.
      camera.updateMatrixWorld();
      const pan = motionBlurPass.uniforms.uPan.value;
      const radial = motionBlurPass.uniforms.uRadial;
      if (motionBlurReady) {
        blurProbe
          .set(0, 0, -1)
          .applyQuaternion(camera.quaternion)
          .multiplyScalar(200)
          .add(camera.position);
        blurClip.set(blurProbe.x, blurProbe.y, blurProbe.z, 1).applyMatrix4(previousViewProjection);
        // Centres differ by -0.5 * NDC; sampling trails behind that shift.
        pan.set(
          -0.5 * (blurClip.x / blurClip.w) * MOTION_BLUR_PAN_GAIN,
          -0.5 * (blurClip.y / blurClip.w) * MOTION_BLUR_PAN_GAIN
        );
        radial.value = Math.min(
          physics.velocity.length() * delta * MOTION_BLUR_RADIAL_GAIN,
          MOTION_BLUR_MAX
        );
      } else {
        pan.set(0, 0);
        radial.value = 0;
      }

      let headingDeg = Math.round((-physics.rotation.y * (180 / Math.PI)) % 360);
      if (headingDeg < 0) headingDeg += 360;

      // In-world lead pipper: project the intercept point so the HUD marker sits
      // on the spot the bolt would actually cross, not on the target.
      let leadPipper = null;
      if (!combatManager.isPlayerDead) {
        const solution = combatManager.getLeadSolution(physics.position, physics.rotation, delta);
        if (solution) {
          camera.updateMatrixWorld();
          leadView.copy(solution.point).applyMatrix4(camera.matrixWorldInverse);
          if (leadView.z < -2) {
            leadNdc.copy(solution.point).project(camera);
            if (Math.abs(leadNdc.x) < 1.02 && Math.abs(leadNdc.y) < 1.02) {
              leadPipper = {
                x: (leadNdc.x + 1) * 50,
                y: (1 - leadNdc.y) * 50,
                time: solution.time,
              };
            }
          }
        }
      }

      setTelemetry({
        lead: leadPipper,
        altitude: physics.position.y.toFixed(1),
        speed: physics.velocity.length().toFixed(1),
        throttle: Math.round(physics.throttle * 100),
        heading: headingDeg,
        position: { x: physics.position.x, z: physics.position.z },
        rotationY: physics.rotation.y,
        arenaRadius: physics.arenaRadius,
      });

      setCombatState({
        health: combatManager.playerHealth,
        maxHealth: combatManager.playerMaxHealth,
        kills: combatManager.kills,
        score: combatManager.score,
        isDead: combatManager.isPlayerDead,
        respawnCountdown: combatEvents.respawnCountdown,
        hitMarker: combatEvents.hitRegistered,
        playerDamageFlash: combatEvents.playerHitRegistered || combatEvents.hazardHit || collisionHit,
        damageEvent: combatEvents.damageEvent,
        radarEnemies: combatManager.getRadarEnemies(),
        ability: abilityManager.snapshot()
      });

      // Project the lava channel for the heat-haze mask. The camera is final by
      // now; `project` needs its matrices current this frame.
      if (heatEnabled) {
        camera.updateMatrixWorld();
        const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
        for (let i = 0; i < heatSources.length; i++) {
          const source = heatSources[i];
          heatView.set(source.x, source.y, source.z).applyMatrix4(camera.matrixWorldInverse);
          const target = heatVectors[i];
          if (heatView.z > -2) {
            target.w = 0;
            continue;
          }
          const distance = -heatView.z;
          heatNdc.set(source.x, source.y, source.z).project(camera);
          const fade = Math.min(1, Math.max(0, 1.4 - distance / 420));
          target.set(
            (heatNdc.x + 1) * 0.5,
            (heatNdc.y + 1) * 0.5,
            Math.max(0.02, (source.radius / (distance * tanHalfFov)) * 0.5),
            fade
          );
        }
      }

      composer.render(delta);

      // Store the camera matrices this frame so the next frame can reproject.
      camera.updateMatrixWorld();
      previousViewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      motionBlurReady = true;
    };

    animate();

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      composer.setSize(window.innerWidth, window.innerHeight);
      gtaoPass.setSize(...aoSize());
      gradePass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
      visionPass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      // Restore any swapped thermal materials before the scene is swept.
      for (const entry of hotSwaps) entry.object.material = entry.material;
      hotSwaps.length = 0;
      visionHotMaterial.dispose();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('resize', handleResize);
      cancelAnimationFrame(animationFrameId);

      // Dispose everything still attached to the graph (particles, clouds,
      // beacons, drone, probes), then anything the systems own.
      particleField?.dispose();
      cloudLayer?.dispose();
      if (valleyMist) {
        scene.remove(valleyMist.group);
        valleyMist.dispose();
      }
      if (clutter) {
        scene.remove(clutter.mesh);
        clutter.dispose();
      }
      if (downwash) {
        scene.remove(downwash.points);
        downwash.dispose();
      }
      environment.dispose();
      // Spot shadow maps are not owned by the scene sweep or by the lights.
      for (const spot of searchlights) spot.shadow?.map?.dispose();
      // Module-owned VFX (water, stars, weather) release their own textures and
      // meshes before the general scene sweep runs.
      activeMapBuilt.atmosphere.dispose?.();
      // CSM owns its cascade lights and the material shader hooks; tear it down
      // while the materials still exist so the defines are cleared cleanly.
      csm.remove();
      csm.dispose();
      disposeSceneContents(scene);
      combatManager.dispose();
      activeMapModule.dispose(scene, activeMapBuilt);

      skyDome.dispose();

      // Post-processing owns render targets and full-screen materials of its
      // own; release them before the renderer goes away.
      gtaoPass.dispose();
      motionBlurPass.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      gradePass.dispose();
      visionPass.dispose();
      composer.dispose();

      // Free the WebGL context. StrictMode double-mounts effects in dev and
      // every map/drone switch rebuilds the scene, so without this the browser
      // runs out of contexts after a handful of switches.
      gameRef.current = {};
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [airframe, skin, selectedMap]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-gray-950 font-sans select-none">
      <div ref={containerRef} className="absolute inset-0" />
      <HUD
        telemetry={telemetry}
        combatState={combatState}
        selectedDrone={airframe}
        drones={DRONES.filter((drone) => profile.owned.includes(drone.id)).map((drone) =>
          applyUpgrades(drone, profile.upgrades?.[drone.id])
        )}
        onSelectDrone={(drone) => handleEquip(drone.id)}
        selectedMap={selectedMap}
        onSelectMap={handleSelectMap}
        cameraMode={cameraMode}
        visionMode={visionMode}
        campaign={campaignState}
        mode={mode}
        coins={profile.coins}
        onExit={handleExit}
      />

      {screen === 'home' && (
        <HomeScreen
          profile={profile}
          drones={DRONES}
          maps={MAPS}
          selectedMap={selectedMap}
          onSelectMap={handleSelectMap}
          onDeploy={handleDeploy}
          onBuy={handleBuy}
          onEquip={handleEquip}
          onUpgrade={handleBuyUpgrade}
          onBuySkin={handleBuySkin}
          onEquipSkin={handleEquipSkin}
          onClose={() => setScreen('game')}
          onReset={handleReset}
          result={runResult}
          onDismissResult={() => setRunResult(null)}
          defaultMode={mode}
        />
      )}

      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-24 z-[60] -translate-x-1/2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-200">
          {toast}
        </div>
      )}
    </div>
  );
}