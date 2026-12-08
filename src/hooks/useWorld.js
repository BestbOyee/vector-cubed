import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { DronePhysics } from '../physics/DronePhysics';
import { CombatManager } from '../physics/CombatManager';
import { EnvironmentManager } from '../physics/EnvironmentManager';
import { AbilityManager } from '../game/AbilityManager';
import EngineSound from '../audio/EngineSound';
import { disposeRadioAudio, setRadioLevel, setRadioMuted } from '../audio/RadioAudio';
import { skinColor } from '../game/upgrades';
import { secondaryModesFor } from '../game/secondaryWeapons';
import { createRingZone } from '../game/RingZone';
import { createRelayTowers } from '../game/RelayTowers';
import { createLootField } from '../game/LootManager';
import { createRemotePilotLayer } from '../utils/remoteDrone';
import mapModules from '../maps/registry.js';
import { buildSkyDome } from '../utils/skyDome';
import {
  createParticleField,
  createCloudLayer,
  createEnvironment,
  createValleyMist,
} from '../utils/atmosphere';
import { generateCarbonWeave, generateRotorBlurTexture } from '../utils/proceduralTextures';
import { createGroundClutter } from '../utils/clutter';
import { bindingActionForCode, resolveRenderScale } from '../game/settings';
import { createAdaptiveResolution } from '../game/quality';
import { createRotorDownwash } from '../utils/downwash';
import { createBoostTrail } from '../utils/boostTrail';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CSM } from 'three/addons/csm/CSM.js';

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

export const BEACON_GLOW = 10;
export const BEACON_COLOR = new THREE.Color('#38bdf8');
// Extraction: the pad column turns green once the wave quota is cleared.
export const BEACON_ARMED_COLOR = new THREE.Color('#34d399');
export const THRUSTER_COLOR = new THREE.Color('#7dd3fc').multiplyScalar(1.6);
// Hero-drone emitters, pushed above 1.0 in linear space so bloom picks them up.
const NAV_PORT_COLOR = new THREE.Color('#ff2b2b').multiplyScalar(2.0);
const NAV_STARBOARD_COLOR = new THREE.Color('#34ff86').multiplyScalar(2.0);
export const STROBE_COLOR = new THREE.Color('#ffffff').multiplyScalar(2.6);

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
    uGrain: { value: 1 },
    uFringe: { value: 1 },
    uSpeedLines: { value: 1 },
    uVignette: { value: 1 },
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
    uniform float uGrain;
    uniform float uFringe;
    uniform float uSpeedLines;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec2 p = ( vUv - 0.5 ) * 2.0;
      float radius = length( p );

      // Flat lens: the camera image is sampled straight through, so terrain
      // edges and horizon lines stay undistorted across the whole viewport.
      vec2 visorUv = vUv;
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
      if ( uBoost > 0.01 && uSpeedLines > 0.5 ) {
        // Small peripheral offsets only: wide taps pull sky inward across the
        // whole frame and turn boost into a white veil instead of a stretch.
        vec2 smear = p * 0.008 * uBoost;
        vec3 accumulated = color;
        for ( int i = 1; i <= 4; i++ ) {
          accumulated += texture2D( tDiffuse, visorUv - smear * float( i ) ).rgb;
        }
        color = mix( color, accumulated / 5.0, smoothstep( 0.35, 1.05, radius ) * uBoost * 0.55 );
      }

      // Speed lines: thin radial streaks in the outer frame, one per angular
      // slot, travelling outward with a per-slot phase offset. Same uBoost
      // branch as the smear, so a stationary frame pays nothing.
      if ( uBoost > 0.01 && uSpeedLines > 0.5 ) {
        float angle01 = atan( p.y, p.x ) / 6.2831853 + 0.5;
        float slot = floor( angle01 * 48.0 );
        float slotLocal = fract( angle01 * 48.0 );
        float slotSeed = fract( sin( slot * 91.733 ) * 43758.5453 );
        float thin = smoothstep( 0.44, 0.5, slotLocal ) * ( 1.0 - smoothstep( 0.5, 0.56, slotLocal ) );
        float travel = fract( radius * 1.6 - uTime * ( 1.4 + slotSeed * 1.2 ) + slotSeed * 7.0 );
        float streak = smoothstep( 0.0, 0.1, travel ) * ( 1.0 - smoothstep( 0.35, 0.85, travel ) );
        float outer = smoothstep( 0.6, 1.1, radius );
        color += vec3( 0.75, 0.9, 1.0 ) * thin * streak * outer * uBoost * 0.5;
      }

      // Lens fringing toward the corners, stronger under boost.
      float fringe = uFringe * ( 0.0009 + uBoost * 0.0022 ) * smoothstep( 0.25, 1.25, radius );
      vec2 axis = normalize( p + vec2( 1e-5 ) ) * fringe;
      color.r = texture2D( tDiffuse, visorUv + axis ).r;
      color.b = texture2D( tDiffuse, visorUv - axis ).b;

      // Restrained split tone (cool shadows, warm highlights) with a little
      // contrast. Small enough that the arena colours still read as authored.
      float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
      color *= mix( vec3( 0.96, 1.0, 1.04 ), vec3( 1.04, 1.0, 0.96 ), smoothstep( 0.1, 0.8, luma ) );
      color = ( color - 0.5 ) * 1.03 + 0.5;

      // Vignette: permanent 0.12 edge falloff, ramping with boost, cool rim.
      float edge = smoothstep( 0.55, 1.3, radius ) * uVignette;
      color *= 1.0 - edge * ( 0.12 + uBoost * 0.42 );
      color += vec3( 0.10, 0.22, 0.35 ) * edge * uBoost * 0.3;

      // Animated grain weighted to the mids and shadows: it breaks up banding
      // in sky gradients and fog without speckling the emitters.
      float grain = fract( sin( dot( vUv * uResolution + uTime * 60.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
      color += grain * 0.03 * ( 1.0 - smoothstep( 0.35, 0.95, luma ) ) * uGrain;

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

export function useWorld({
  containerRef,
  selectedDrone,
  airframe,
  skin,
  selectedMap,
  settings,
  settingsRef,
  appStateRef,
  devRef,
  setVisionMode,
  onToggleCamera,
  run = null,
  battleRoyale = null,
  brClient = null,
}) {
  const worldRef = useRef(null);
  const [world, setWorld] = useState(null);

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
    // Anti-aliasing comes from the composer's multisampled HDR target, so the
    // canvas request only reserved memory. `high-performance` asks a dual-GPU
    // laptop for the discrete chip instead of quietly taking the integrated one.
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap was removed in r186: setting it logged a deprecation
    // warning and silently fell back to PCFShadowMap anyway.
    renderer.shadowMap.type = THREE.PCFShadowMap;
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
    // MSAA on the HDR target is what actually smooths edges; the low budget
    // halves it, which matters on the integrated GPUs that run it at 0.75x.
    const msaa = settings?.graphicsPreset === 'low' ? 2 : 4;
    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(
      window.innerWidth,
      window.innerHeight,
      { type: THREE.HalfFloatType, samples: msaa }
    ));
    composer.addPass(new RenderPass(scene, camera));
    // Ground-truth AO multiplies crevices, prop/tree roots and rock seams into
    // the HDR buffer before bloom, which is what stops props reading as pasted
    // onto the terrain. Radius is in world metres, so it is set for drone
    // scale rather than the addon's 0.25 default.
    let aoScale = settings?.ao === 'full' ? 1 : AO_SCALE;
    let appliedAoMode = null;
    // AO rides the same pixel ratio as the frame, so the adaptive governor's
    // savings reach the G-buffer pass too instead of leaving it at full size.
    let pixelRatio = 1;
    const aoSize = (scale = aoScale) => [
      Math.max(1, Math.round(window.innerWidth * pixelRatio * scale)),
      Math.max(1, Math.round(window.innerHeight * pixelRatio * scale)),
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

    // Fill-rate governor. It may only move *below* the preset's render scale,
    // so a laptop that keeps its frame budget never renders fewer pixels than
    // the player asked for. `setPixelRatio` on the composer is the part the
    // old render-scale setting was missing: the offscreen targets kept their
    // original size, so 0.75x saved almost nothing.
    let basePixelRatio = resolveRenderScale(settings?.renderScale ?? '1');
    const applyPixelRatio = (ratio) => {
      const next = Math.min(2, Math.max(0.5, ratio));
      pixelRatio = next;
      if (Math.abs(renderer.getPixelRatio() - next) > 0.001) {
        renderer.setPixelRatio(next);
        composer.setPixelRatio(next);
        // composer.setSize re-sizes every pass, AO included, so put the AO
        // buffers back on their own (smaller) grid afterwards.
        gtaoPass.setSize(...aoSize());
      }
    };
    const adaptiveResolution = createAdaptiveResolution({
      apply: applyPixelRatio,
      min: Math.min(0.5, basePixelRatio),
      max: basePixelRatio,
      fpsTarget: settings?.fpsTarget ?? 0,
    });
    adaptiveResolution.reset(basePixelRatio);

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
    const shadowPreset = settings?.shadows ?? 'high';
    const csm = new CSM({
      camera,
      parent: scene,
      cascades: shadowPreset === 'high' ? CSM_CASCADES : 1,
      maxFar: CSM_MAX_FAR,
      mode: 'practical',
      shadowMapSize: shadowPreset === 'low' ? 1024 : CSM_SHADOW_MAP_SIZE,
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

    // 6. Physics & Combat Manager Systems
    const physics = new DronePhysics(airframe);
    physics.gravityScale = selectedMap.gravityScale ?? 1.0;
    physics.getGroundHeight = groundGetHeightAt;
    physics.arenaRadius = activeMapModule.arenaRadius ?? 390;
    // One broadphase for the drone, camera and combat: built with the map.
    physics.setPropColliders(activeMapBuilt.colliders);

    // Procedural audio graph for this mission. Building it here (rather than in
    // GameSession) ties the AudioContext to the world: it is created only when
    // the session mounts after a deploy and is closed by this effect's cleanup.
    // `init` is async only insofar as it resolves immediately; every cue guards
    // on `ready`, so shots fired before the graph exists stay silent.
    const audio = new EngineSound({
      rotorCount: selectedDrone.rotorCount || airframe.rotorCount || 4,
    });
    let audioDisposed = false;
    const applyAudioMix = (s) => {
      if (!s) return;
      audio.setMix({
        master: s.audioMaster,
        engine: s.audioEngine,
        weapons: s.audioWeapons,
        atmosphere: s.audioAtmosphere,
        avionics: s.audioAvionics,
      });
      setRadioLevel((s.audioMaster ?? 1) * (s.audioAvionics ?? 1));
      if (!s.muteOnBlur) {
        audio.setMuted(false);
        setRadioMuted(false);
      }
    };
    const handleAudioBlur = () => {
      if (!(settingsRef.current || settings)?.muteOnBlur) return;
      audio.setMuted(true);
      setRadioMuted(true);
    };
    const handleAudioFocus = () => {
      audio.setMuted(false);
      setRadioMuted(false);
    };
    const unlockAudio = () => audio.resume();
    window.addEventListener('blur', handleAudioBlur);
    window.addEventListener('focus', handleAudioFocus);
    window.addEventListener('pointerdown', unlockAudio, true);
    window.addEventListener('keydown', unlockAudio, true);
    audio.init().then((ready) => {
      if (!ready || audioDisposed) return;
      applyAudioMix(settingsRef.current || settings);
      audio.playAmbience(activeMapModule.ambienceTrackId);
      audio.resume();
    });

    const isBattleRoyale = run?.mode === 'battleRoyale';
    const combatManager = new CombatManager(scene, {
      audio,
      networkControlled: Boolean(isBattleRoyale),
      allowPlayerRespawn: !isBattleRoyale,
      onRemoteHit: (target, amount, source) => brClient?.sendHit(target.remoteId, amount, source),
      onSelfDamage: (amount, source) => brClient?.sendSelfHit(amount, source),
      hazardZones,
      getGroundHeight: groundGetHeightAt,
      playerPosition: physics.position,
      arenaRadius: physics.arenaRadius,
      // Dust storms and dense mist drop radar to 40 m and kill aim assist.
      radarJamRange: selectedMap.radarJam ?? 0,
      // Bolts collide with the same prop spheres the drone and camera use,
      // through the same spatial hash (no second grid).
      propColliders: activeMapBuilt.colliders,
      colliderGrid: physics.colliderGrid,
      // Airframe trade-offs: hull size, gun profile and the secondary rack all
      // come from the selected catalog frame.
      hull: airframe.hull,
      shield: airframe.shield,
      shieldRegen: airframe.shieldRegen,
      weapon: airframe.weapon,
      secondaryModes: secondaryModesFor(airframe),
      devInvulnerable: Boolean(devRef?.current?.invulnerable),
    });

    // Interactive arenas: defense turrets, biome traps and thermal updrafts.
    // Built after the map so its sites sit on the real heightfield, and before
    // the CSM patch so every new material joins the shadow graph.
    const environmentManager = new EnvironmentManager({
      scene,
      mapId: selectedMap.id,
      getGroundHeight: groundGetHeightAt,
      arenaRadius: physics.arenaRadius,
      propColliders: activeMapBuilt.colliders,
    });
    combatManager.setEnvironment(environmentManager);
    // Thermal columns lift any airframe at +12 m/s without throttle; the flight
    // model samples the same zones the visual columns mark.
    physics.updraftAt = (x, y, z) => environmentManager.getUpdraftAt(x, y, z);

    // Airframe special ability (F): the manager mutates the existing physics and
    // combat hooks, so no subsystem needs its own ability branches.
    const abilityManager = new AbilityManager(
      physics,
      combatManager,
      airframe.ability,
      airframe.passive
    );

    // Battle Royale world layer: no AI squad, a visible ion ring, and a proxy
    // for every other pilot in the room. Build before `applyCsmToScene` so the
    // proxy materials opt into the same shadow graph.
    let ringZone = null;
    let remotePilotLayer = null;
    let lootField = null;
    let relayTowers = null;
    if (isBattleRoyale) {
      combatManager.clearEnemies();
      const match = battleRoyale?.match;
      const arenaRadius = physics.arenaRadius;
      const startZone = match?.zone ?? { radius: arenaRadius * 0.9, cx: 0, cz: 0 };
      ringZone = createRingZone(scene, { arenaRadius, ...startZone });
      lootField = createLootField(scene, {
        arenaRadius,
        getHeightAt: groundGetHeightAt,
        seed: match?.matchId ?? 1,
      });
      relayTowers = createRelayTowers(scene, {
        arenaRadius,
        getHeightAt: groundGetHeightAt,
        seed: match?.matchId ?? 1,
      });
      const roster = match?.room?.players ?? [];
      const selfId = battleRoyale?.selfId ?? match?.selfId;
      const remotePilots = roster.filter((pilot) => pilot.id !== selfId);
      remotePilotLayer = createRemotePilotLayer(scene, remotePilots);
      for (const entry of remotePilotLayer.entries) {
        const rosterEntry = remotePilots.find((pilot) => pilot.id === entry.id);
        combatManager.addRemotePilot({
          ...entry,
          health: rosterEntry?.health ?? rosterEntry?.maxHealth ?? 1000,
          maxHealth: rosterEntry?.maxHealth ?? 1000,
        });
      }
    }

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

    // Secondary airframe materials: matte structural carbon, a dark canopy,
    // and an emissive trim that feeds the bloom pass without a light.
    const darkMat = new THREE.MeshStandardMaterial({
      color: '#0b141f',
      metalness: 0.72,
      roughness: 0.3,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#08131f',
      metalness: 0.9,
      roughness: 0.12,
      emissive: new THREE.Color('#0e7490'),
      emissiveIntensity: 0.18,
    });
    const trimMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#22d3ee').multiplyScalar(1.7),
    });

    const hubWidth = selectedDrone.rotorCount > 6 ? 2.0 : (selectedDrone.rotorCount > 4 ? 1.6 : 1.8);

    // Layered chassis: rounded hull, tapered nose, canopy, belly plate and tail.
    // Each layer is a separate rounded box so the silhouette reads as an
    // airframe rather than a single slab, while keeping the collision hull at
    // the centre of the drone unchanged.
    const hull = new THREE.Mesh(
      new RoundedBoxGeometry(hubWidth, 0.34, 1.05, 2, 0.08),
      bodyMat
    );
    hull.position.y = 0.02;

    const nose = new THREE.Mesh(
      new RoundedBoxGeometry(hubWidth * 0.54, 0.25, 0.56, 2, 0.07),
      bodyMat
    );
    nose.position.set(0, -0.01, 0.62);

    const canopy = new THREE.Mesh(
      new RoundedBoxGeometry(hubWidth * 0.58, 0.17, 0.54, 3, 0.075),
      glassMat
    );
    canopy.position.set(0, 0.23, 0.02);

    const belly = new THREE.Mesh(
      new RoundedBoxGeometry(hubWidth * 0.7, 0.09, 0.86, 2, 0.03),
      darkMat
    );
    belly.position.set(0, -0.2, -0.02);

    const tail = new THREE.Mesh(
      new RoundedBoxGeometry(hubWidth * 0.92, 0.15, 0.34, 2, 0.05),
      bodyMat
    );
    tail.position.set(0, 0.01, -0.63);

    const intakeGeo = new RoundedBoxGeometry(0.2, 0.24, 0.62, 2, 0.05);
    const intakeL = new THREE.Mesh(intakeGeo, darkMat);
    intakeL.position.set(hubWidth / 2 + 0.07, -0.02, -0.16);
    const intakeR = new THREE.Mesh(intakeGeo, darkMat);
    intakeR.position.set(-hubWidth / 2 - 0.07, -0.02, -0.16);

    [hull, nose, canopy, belly, tail, intakeL, intakeR].forEach((part) => {
      part.castShadow = true;
      droneGroup.add(part);
    });

    // Side light bars and a nose chevron. Thin basic-material strips: they are
    // the only chassis parts that glow, so the paint and carbon stay readable.
    const sideTrimGeo = new THREE.BoxGeometry(0.018, 0.028, 0.62);
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(sideTrimGeo, trimMat);
      strip.position.set(side * (hubWidth / 2 + 0.012), 0.09, 0.02);
      droneGroup.add(strip);
    }
    const chevronGeo = new THREE.BoxGeometry(0.34, 0.016, 0.03);
    for (const side of [-1, 1]) {
      const chevron = new THREE.Mesh(chevronGeo, trimMat);
      chevron.position.set(side * 0.17, 0.12, 0.79);
      chevron.rotation.y = side * -0.35;
      droneGroup.add(chevron);
    }

    // Landing gear: two skids on four canted struts. They sit outside the
    // collision sphere, so this is silhouette-only detail.
    const railGeo = new RoundedBoxGeometry(0.07, 0.05, 1.0, 2, 0.02);
    const strutGeo = new THREE.CylinderGeometry(0.02, 0.03, 0.32, 6);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, darkMat);
      rail.position.set(side * 0.66, -0.5, -0.02);
      rail.castShadow = true;
      droneGroup.add(rail);

      for (const z of [-0.3, 0.3]) {
        const strut = new THREE.Mesh(strutGeo, darkMat);
        strut.position.set(side * 0.55, -0.34, z);
        strut.rotation.z = -side * 0.28;
        droneGroup.add(strut);
      }
    }

    // Belly beacon: a soft cyan pool under the hull, visible in chase view.
    const bellyGlow = new THREE.Mesh(
      new THREE.CircleGeometry(0.16, 18),
      new THREE.MeshBasicMaterial({
        color: trimMat.color,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    bellyGlow.rotation.x = Math.PI / 2;
    bellyGlow.position.y = -0.255;
    droneGroup.add(bellyGlow);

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
    // Crossed blades read as a spinning rotor at rest; one merged geometry
    // keeps each rotor a single draw call.
    const bladeGeo = mergeGeometries([
      new THREE.BoxGeometry(bladeLength, 0.035, 0.2),
      new THREE.BoxGeometry(0.2, 0.035, bladeLength),
    ]);
    const blurGeo = new THREE.CircleGeometry(bladeLength * 0.56, 28);
    const heatGeo = new THREE.CircleGeometry(0.2, 14);
    heatGeo.rotateX(-Math.PI / 2);

    motorOffsets.forEach((pos) => {
      const dist = Math.hypot(pos.x, pos.z);

      // One pivot per motor, so the arm can flex under load without the rotor
      // drifting off its mount.
      const nacelle = new THREE.Group();
      nacelle.userData.side = Math.sign(pos.x) || 1;
      droneGroup.add(nacelle);
      nacelles.push(nacelle);

      // Flat carbon arm with an inset light bar, rather than a round tube.
      const armGeo = new RoundedBoxGeometry(dist - 0.12, 0.11, 0.22, 2, 0.045);
      const arm = new THREE.Mesh(armGeo, bodyMat);
      arm.position.set(pos.x / 2, 0, pos.z / 2);
      arm.rotation.y = Math.atan2(-pos.z, pos.x);
      arm.castShadow = true;
      nacelle.add(arm);

      const armTrim = new THREE.Mesh(
        new THREE.BoxGeometry(dist * 0.72, 0.012, 0.035),
        trimMat
      );
      armTrim.position.y = 0.065;
      arm.add(armTrim);

      // Tapered motor can with a paint collar and a cyan trim ring under the blade.
      const motorMountGeo = new THREE.CylinderGeometry(0.23, 0.19, 0.2, 12);
      const motorMount = new THREE.Mesh(motorMountGeo, darkMat);
      motorMount.position.set(pos.x, 0.04, pos.z);
      motorMount.castShadow = true;
      nacelle.add(motorMount);

      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.255, 0.235, 0.06, 12),
        bodyMat
      );
      collar.position.set(pos.x, 0.1, pos.z);
      collar.castShadow = true;
      nacelle.add(collar);

      const trimRing = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.014, 6, 24), trimMat);
      trimRing.rotation.x = Math.PI / 2;
      trimRing.position.set(pos.x, 0.14, pos.z);
      nacelle.add(trimRing);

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
      blur.position.set(pos.x, 0.215, pos.z);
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
      heat.position.set(pos.x, 0.16, pos.z);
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
    gimbal.position.set(0, -0.2, 0.6);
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

    // Boost trail: world-space exhaust motes behind the thrusters. Points are
    // skipped by the GTAO G-buffer pass, which is why this is not a ribbon mesh
    // (an invisible mesh would still occlude the AO depth buffer).
    const boostTrail = createBoostTrail();
    scene.add(boostTrail.points);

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
      if (appStateRef?.current !== 'PLAYING') return;
      const action = bindingActionForCode(settingsRef.current?.bindings, e.code);
      keys[e.code] = true;
      if (action) keys[action] = true;
      // Holds auto-repeat would flicker these toggles on and off.
      if (action === 'camera' && !e.repeat) {
        onToggleCamera();
      }
      if (action === 'vision' && !e.repeat) {
        applyVision((activeVision + 1) % 3);
      }
      if (action === 'assist' && !e.repeat) {
        physics.autoLevel = !physics.autoLevel;
      }
      if (action === 'reload' && !e.repeat) {
        if (combatManager.isReloading) combatManager.tryActiveReload();
        else combatManager.startReload();
      }
      if (action === 'secondary' && !e.repeat) {
        if (combatManager.fireSecondary(physics.position, physics.rotation)) addShake(0.16);
      }
      if (e.code === 'Digit1') combatManager.selectSecondary(0);
      if (e.code === 'Digit2') combatManager.selectSecondary(1);
      if (e.code === 'Digit3') combatManager.selectSecondary(2);
      if (action === 'fire') {
        combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity);
        addShake(0.12);
      }
      if (action === 'ability' && !e.repeat) {
        abilityManager.trigger();
      }
    };
    const handleKeyUp = (e) => {
      keys[e.code] = false;
      const action = bindingActionForCode(settingsRef.current?.bindings, e.code);
      if (action) keys[action] = false;
    };
    const handleMouseDown = (e) => {
      if (appStateRef?.current !== 'PLAYING') return;
      if (e.button === 0) {
        combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity);
        addShake(0.12);
      } else if (e.button === 2) {
        if (combatManager.fireSecondary(physics.position, physics.rotation)) addShake(0.16);
      }
    };
    const handleContextMenu = (e) => e.preventDefault();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('contextmenu', handleContextMenu);

    // Settings are applied live through this function so changing a toggle or
    // slider never rebuilds the scene. Only the shadow preset and the MSAA
    // sample count also sit in the build dependencies: cascade count is fixed at
    // CSM construction and the composer target's samples are fixed at creation.
    const applySettings = (next) => {
      const s = next || settingsRef.current;
      const nextAoScale = s.ao === 'full' ? 1 : AO_SCALE;
      gtaoPass.enabled = s.ao !== 'off';
      aoScale = nextAoScale;
      if (gtaoPass.enabled && appliedAoMode !== s.ao) {
        gtaoPass.setSize(...aoSize(nextAoScale));
        appliedAoMode = s.ao;
      }

      // Render scale is the ceiling the governor may reach, never a floor it
      // must beat. Changing it by hand restarts adaptation from the new value.
      const requestedScale = resolveRenderScale(s.renderScale);
      const changedByHand = Math.abs(requestedScale - basePixelRatio) > 0.001;
      basePixelRatio = requestedScale;
      adaptiveResolution.setBounds({
        min: Math.min(0.5, requestedScale),
        max: requestedScale,
        fpsTarget: s.fpsTarget,
      });
      if (changedByHand) adaptiveResolution.reset(requestedScale);
      applyPixelRatio(adaptiveResolution.scale);

      bloomPass.enabled = s.bloom !== false;
      motionBlurPass.enabled = s.motionBlur !== false;
      gradePass.uniforms.uGrain.value = s.filmGrain === false ? 0 : 1;
      gradePass.uniforms.uFringe.value = s.lensFringing === false ? 0 : 1;
      gradePass.uniforms.uSpeedLines.value = s.speedLines === false ? 0 : 1;
      gradePass.uniforms.uVignette.value = s.vignette === false ? 0 : 1;

      const shadowsOn = s.shadows !== 'off';
      renderer.shadowMap.enabled = shadowsOn;
      const shadowSize = s.shadows === 'low' ? 1024 : CSM_SHADOW_MAP_SIZE;
      csm.lights.forEach((light) => {
        light.castShadow = shadowsOn;
        if (light.shadow.mapSize.x !== shadowSize) {
          light.shadow.mapSize.set(shadowSize, shadowSize);
          light.shadow.map?.dispose();
          light.shadow.map = null;
        }
      });
      for (const spot of searchlights) spot.castShadow = shadowsOn;

      if (clutter) {
        clutter.mesh.visible = s.clutter !== 'off';
        clutter.mesh.count = s.clutter === 'medium' ? 1200 : 2400;
      }

      if (particleField) {
        const total = particleField.points.geometry.attributes.position.count;
        particleField.points.geometry.setDrawRange(
          0,
          Math.max(0, Math.floor(total * (Number(s.weather) || 0)))
        );
      }

      combatManager.aimAssistRad = THREE.MathUtils.degToRad(Math.max(0, Number(s.aimAssist) || 0));
      applyAudioMix(s);
    };

    const built = {
      scene, camera, renderer, composer,
      gtaoPass, motionBlurPass, bloomPass, outputPass, gradePass, visionPass,
      aoSize, skyDome, environment, csm, baseExposure,
      applySettings, adaptiveResolution,
      activeMapModule, activeMapBuilt, hazardZones,
      groundGetHeightAt, particleField, cloudLayer, valleyMist, clutter, downwash,
      physics, combatManager, environmentManager, abilityManager, audio,
      ringZone, remotePilotLayer, lootField, relayTowers,
      droneGroup, rotors, blurMat, heatMeshes, nacelles, gimbal,
      thrusterMat, thrusters, boostTrail, strobeMat, muzzleArmMat, beaconMat,
      rotorCount, heatEnabled, heatSources, heatVectors,
      keys, cameraShake, addShake, applyVision,
    };
    worldRef.current = built;
    applySettings(settingsRef.current);
    setWorld(built);

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      composer.setSize(window.innerWidth, window.innerHeight);
      gtaoPass.setSize(...aoSize(aoScale));
      gradePass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
      visionPass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      worldRef.current = null;
      // Restore any swapped thermal materials before the scene is swept.
      for (const entry of hotSwaps) entry.object.material = entry.material;
      hotSwaps.length = 0;
      visionHotMaterial.dispose();
      audioDisposed = true;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('blur', handleAudioBlur);
      window.removeEventListener('focus', handleAudioFocus);
      window.removeEventListener('pointerdown', unlockAudio, true);
      window.removeEventListener('keydown', unlockAudio, true);
      audio.dispose();
      disposeRadioAudio();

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
      ringZone?.dispose();
      remotePilotLayer?.dispose();
      lootField?.dispose();
      relayTowers?.dispose();
      scene.remove(boostTrail.points);
      boostTrail.dispose();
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
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      setWorld(null);
    };
  }, [airframe, skin, selectedDrone, selectedMap, settings?.shadows, settings?.graphicsPreset, devRef, setVisionMode, onToggleCamera, run?.mode, brClient]);

  // Apply runtime settings after the world exists and whenever a toggle/slider
  // changes. The build effect above deliberately ignores the rest of `settings`
  // so camera and HUD sliders do not recreate the scene.
  useEffect(() => {
    if (!world) return;
    world.applySettings?.(settings);
  }, [settings, world]);

  return { world, worldRef };
}
