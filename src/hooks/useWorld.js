import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { DronePhysics } from '../physics/DronePhysics';
import { CombatManager } from '../physics/CombatManager';
import { EnvironmentManager } from '../physics/EnvironmentManager';
import { AbilityManager } from '../game/AbilityManager';
import EngineSound from '../audio/EngineSound';
import { disposeRadioAudio, setRadioLevel, setRadioMuted } from '../audio/RadioAudio';
import { createSpatialAudio } from '../audio/SpatialAudio';
import { skinColor } from '../game/upgrades';
import { secondaryModesFor } from '../game/secondaryWeapons';
import { createRingZone } from '../game/RingZone';
import { createRelayTowers } from '../game/RelayTowers';
import { createLootField } from '../game/LootManager';
import { createCoopHostiles } from '../game/coopHostiles';
import { createRemotePilotLayer } from '../utils/remoteDrone';
import mapModules from '../maps/registry.js';
import { buildSkyDome } from '../utils/skyDome';
import {
  createParticleField,
  createCloudLayer,
  createValleyMist,
} from '../utils/atmosphere';
import { createHdriEnvironment } from '../utils/hdriEnvironment';
import { generateRotorBlurTexture } from '../utils/proceduralTextures';
import { applyPbrMaps, createPbrMaterialSet } from '../utils/pbrTextures';
import { attachAirframeModel } from '../game/airframeModels';
import { createGroundClutter } from '../utils/clutter';
import { bindingActionForCode, resolveRenderScale } from '../game/settings';
import { createAdaptiveResolution } from '../game/quality';
import { createRotorDownwash } from '../utils/downwash';
import { createBoostTrail } from '../utils/boostTrail';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BloomEffect,
  ChromaticAberrationEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import {
  ExposureEffect,
  GradeEffect,
  MotionBlurEffect,
  VisionEffect,
} from '../postfx/effects';
import { CSM } from 'three/addons/csm/CSM.js';

const MATERIAL_TEXTURE_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap',
  'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap',
];

// Bloom is thresholded in linear HDR (before tone mapping), so only emitters
// pushed above 1.0 bloom: bolts, thruster flames, the beacon and lava. Sunlit
// terrain and rock sit below 1.0 and keep their matte PBR response.
const BLOOM = { strength: 0.62, radius: 0.4, threshold: 1.0 };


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

// Ghost marker: the replay hull is translucent, so a soft cyan ring above it
// carries the eye to the ghost from a distance. A sprite always faces the
// camera, which keeps the ring readable from any angle.
function createGhostMarker() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const centre = size / 2;
  const ring = ctx.createRadialGradient(centre, centre, size * 0.2, centre, centre, centre);
  ring.addColorStop(0, 'rgba(103,232,249,0)');
  ring.addColorStop(0.7, 'rgba(103,232,249,0)');
  ring.addColorStop(0.84, 'rgba(103,232,249,0.5)');
  ring.addColorStop(1, 'rgba(103,232,249,0)');
  ctx.fillStyle = ring;
  ctx.beginPath();
  ctx.arc(centre, centre, centre, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(207,250,254,0.95)';
  ctx.beginPath();
  ctx.arc(centre, centre, size * 0.09, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(1.3);
  sprite.position.y = 1.5;
  sprite.renderOrder = 3;
  return sprite;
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
    // ACES is applied by ToneMappingEffect inside the composer; the renderer's
    // own tone mapping stays off so the HDR buffer reaches that effect intact.
    const baseExposure = selectedMap.exposure ?? 1.25;
    renderer.toneMappingExposure = baseExposure;

    // Image-based fill and metal reflections from a photographed HDR sky.
    // The panorama resolves asynchronously; until it lands the scene keeps the
    // procedural gradient, and a failed fetch keeps it permanently.
    const environment = createHdriEnvironment(renderer, selectedMap.hdri ?? 'day', {
      colors: {
        zenithColor: selectedMap.hemiSkyColor ?? selectedMap.skyColor,
        horizonColor: selectedMap.fogColor,
        groundColor: selectedMap.hemiGroundColor ?? selectedMap.groundColor,
      },
      onReady: (texture) => {
        scene.environment = texture;
        scene.environmentIntensity = selectedMap.environmentIntensity ?? 0.6;
      },
    });
    scene.environmentIntensity = selectedMap.environmentIntensity ?? 0.6;

    if (containerRef.current) {
      containerRef.current.appendChild(renderer.domElement);
    }

    // Post-processing: pmndrs `postprocessing`, whose EffectPass inlines every
    // effect into one uber-shader. The chain is
    //   render → [motion blur, bloom, exposure, ACES] → [aberration, grade, visor]
    // ACES lives in ToneMappingEffect, so the renderer's own tone mapping is
    // off: the effect is the single place the HDR image is mapped down.
    // MSAA on the HDR target is what smooths edges; the low budget halves it,
    // which matters on the integrated GPUs that run it at 0.75x.
    renderer.toneMapping = THREE.NoToneMapping;
    const msaa = settings?.graphicsPreset === 'low' ? 2 : 4;
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: msaa,
    });
    composer.addPass(new RenderPass(scene, camera));

    // HDR effects, merged into one pass.
    const motionBlurEffect = new MotionBlurEffect();
    const bloomEffect = new BloomEffect({
      intensity: BLOOM.strength,
      luminanceThreshold: BLOOM.threshold,
      luminanceSmoothing: 0.2,
      mipmapBlur: true,
      radius: BLOOM.radius,
    });
    const exposureEffect = new ExposureEffect();
    const toneMappingEffect = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    composer.addPass(new EffectPass(camera, motionBlurEffect, bloomEffect, exposureEffect, toneMappingEffect));

    // Display-referred effects, merged into a second pass: these sample the
    // tone-mapped image, matching the old order (grade after OutputPass).
    const chromaticEffect = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0, 0),
      radialModulation: true,
      modulationOffset: 0.35,
    });
    const gradeEffect = new GradeEffect();
    const visionEffect = new VisionEffect();
    composer.addPass(new EffectPass(camera, chromaticEffect, gradeEffect, visionEffect));

    const gradeUniforms = gradeEffect.uniforms;
    const visionUniforms = visionEffect.uniforms;
    const motionBlurUniforms = motionBlurEffect.uniforms;

    // The chain is sized once, after the governor is created, below.

    // Fill-rate governor. It may only move *below* the preset's render scale,
    // so a laptop that keeps its frame budget never renders fewer pixels than
    // the player asked for. `setPixelRatio` on the composer resizes the
    // offscreen targets too, which is the part the old render-scale setting was
    // missing.
    let basePixelRatio = resolveRenderScale(settings?.renderScale ?? '1');
    // postprocessing's composer has no pixel-ratio setter, and its `setSize`
    // also resizes the renderer's canvas style. The render scale is therefore
    // applied by sizing the whole surface to CSS × scale and letting CSS stretch
    // it back to the viewport: that keeps the composer's targets, the renderer
    // viewport and the canvas at one size, which a mismatched pixel ratio did
    // not (it produced an empty frame).
    let activePixelScale = resolveRenderScale(settings?.renderScale ?? '1');
    let lastScaleChangeAt = 0;
    const sizeSurface = () => {
      const width = Math.max(1, Math.round(window.innerWidth * activePixelScale));
      const height = Math.max(1, Math.round(window.innerHeight * activePixelScale));
      renderer.setPixelRatio(1);
      composer.setSize(width, height);
      const dom = renderer.domElement;
      dom.style.width = '100%';
      dom.style.height = '100%';
    };
    const applyPixelRatio = (ratio) => {
      const next = Math.min(1.25, Math.max(0.5, ratio));
      // resize the whole surface, not just a buffer: a half-applied resize
      // leaves the composer sampling a target it no longer owns (black frame).
      // Rate-limit it so the governor cannot thrash the canvas between frames.
      if (Math.abs(next - activePixelScale) < 0.08) return;
      const now = performance.now();
      if (now - lastScaleChangeAt < 1000) return;
      lastScaleChangeAt = now;
      activePixelScale = next;
      sizeSurface();
    };
    const adaptiveResolution = createAdaptiveResolution({
      apply: applyPixelRatio,
      min: Math.min(0.5, basePixelRatio),
      max: basePixelRatio,
      fpsTarget: settings?.fpsTarget ?? 0,
    });
    adaptiveResolution.reset(basePixelRatio);
    sizeSurface();

    // Photographic hull materials: created before CombatManager so hostile
    // meshes can share the gunmetal set from their first build.
    const hullPbr = createPbrMaterialSet('steel', { repeat: 2, anisotropy: 8 });
    const panelPbr = createPbrMaterialSet('panel', { repeat: 3, anisotropy: 8 });
    const enemyPbr = createPbrMaterialSet('gunmetal', { repeat: 2, anisotropy: 4 });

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
    gradeUniforms.get('uHeatStrength').value = heatEnabled ? 1 : 0;
    gradeUniforms.get('uHeatCount').value = Math.min(12, heatSources.length);
    const heatVectors = gradeUniforms.get('uHeat').value;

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
    // Positional layer (enemy engines, missile fly-bys). Created with the audio
    // context, so it is a ref rather than a build-time value.
    const spatialRef = { current: null };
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
      // Share the mission context with three's positional graph, then give the
      // hostiles and missiles their Doppler sources.
      THREE.AudioContext.setContext(audio.ctx);
      spatialRef.current = createSpatialAudio(camera, { getGroundHeight: groundGetHeightAt });
      combatManager.setSpatialAudio(spatialRef.current);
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
      // Shared photographic surface set for every hostile hull in this world.
      hullMaps: enemyPbr,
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

    // Painted chassis over a photographed steel set: albedo still carries the
    // chosen paint (the map is greyscale and multiplies into it), while the
    // normal/roughness/metalness maps supply rivets, seams and brushed wear.
    // A view-angle edge-wear term then lightens the silhouette toward bare
    // resin; that layer is a compile-time define on this material only.
    const bodyMat = new THREE.MeshStandardMaterial({
      color: skinColor(skin, selectedDrone),
      // Resin over metal, not bare chrome: too much metalness swallows both the
      // paint colour and the surface detail under a low sun.
      metalness: 0.35,
      roughness: 0.45,
    });
    applyPbrMaps(bodyMat, hullPbr, { normalScale: 1.1 });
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
    applyPbrMaps(darkMat, panelPbr, { normalScale: 0.7 });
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

    const proceduralHull = [hull, nose, canopy, belly, tail, intakeL, intakeR];
    proceduralHull.forEach((part) => {
      part.castShadow = true;
      droneGroup.add(part);
    });

    // Detailed GLB airframe. It lands asynchronously from `/models/airframes`
    // and takes over the silhouette; the procedural slabs stay as the fallback
    // for the one frame before the model decodes, or if the asset is missing.
    const airframeModel = attachAirframeModel({
      group: droneGroup,
      airframeId: String(airframe?.id ?? selectedDrone?.id ?? '').toUpperCase(),
      targetLength: hubWidth * 1.55,
      onMounted: () => {
        for (const part of proceduralHull) part.visible = false;
      },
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

    // Ghost pilot: a translucent copy of the same hull that replays the best
    // run's path. It stays hidden until the flight loop loads a track for this
    // arena and level, so an empty group costs nothing.
    const ghostGroup = new THREE.Group();
    ghostGroup.visible = false;
    ghostGroup.renderOrder = 2;
    scene.add(ghostGroup);
    const ghostModel = attachAirframeModel({
      group: ghostGroup,
      airframeId: String(airframe?.id ?? selectedDrone?.id ?? '').toUpperCase(),
      targetLength: hubWidth * 1.55,
      ghost: true,
    });
    const ghostMarker = createGhostMarker();
    ghostGroup.add(ghostMarker);

    // Duo Survival: the room engine owns the hostile drones, so this world only
    // mirrors the hulls it reports. A duel room never builds the layer.
    const coopHostiles = run?.coop ? createCoopHostiles(scene, { camera }) : null;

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
      visionUniforms.get('uMode').value = mode;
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

    // One primary-fire path for every input: the co-op shot test runs only when
    // the weapon actually fired, so holding the trigger through a cooldown does
    // not register hits the gun never earned.
    const firePrimary = () => {
      if (!combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity)) return;
      const hit = coopHostiles?.tryPlayerShot(
        physics.position,
        physics.rotation,
        combatManager.playerWeapon.damage
      );
      if (hit) brClient?.send({ type: 'enemyHit', id: hit.id, damage: Math.round(hit.damage) });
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
        firePrimary();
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
        firePrimary();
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

      bloomEffect.intensity = s.bloom === false ? 0 : BLOOM.strength;
      motionBlurEffect.blendMode.opacity.value = s.motionBlur === false ? 0 : 1;
      // Fringing is the dedicated chromatic-aberration effect; the grade pass's
      // own fringe stays off so the two cannot stack into a doubled edge.
      chromaticEffect.blendMode.opacity.value = s.lensFringing === false ? 0 : 1;
      gradeUniforms.get('uFringe').value = 0;
      gradeUniforms.get('uGrain').value = s.filmGrain === false ? 0 : 1;
      gradeUniforms.get('uSpeedLines').value = s.speedLines === false ? 0 : 1;
      gradeUniforms.get('uVignette').value = s.vignette === false ? 0 : 1;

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
      bloomEffect, motionBlurEffect, chromaticEffect,
      gradeEffect, visionEffect,
      gradePass: { uniforms: Object.fromEntries(gradeUniforms) },
      visionPass: { uniforms: Object.fromEntries(visionUniforms) },
      motionBlurPass: { uniforms: Object.fromEntries(motionBlurUniforms) },
      skyDome, environment, csm, baseExposure,
      applySettings, adaptiveResolution,
      activeMapModule, activeMapBuilt, hazardZones,
      groundGetHeightAt, particleField, cloudLayer, valleyMist, clutter, downwash,
      physics, combatManager, environmentManager, abilityManager, audio, spatialRef,
      ringZone, remotePilotLayer, lootField, relayTowers, coopHostiles,
      droneGroup, rotors, blurMat, heatMeshes, nacelles, gimbal,
      ghostGroup, ghostModel,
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
      sizeSurface();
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
      spatialRef.current?.dispose();
      spatialRef.current = null;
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
      coopHostiles?.dispose();
      ghostModel.dispose();
      ghostMarker.material.map?.dispose();
      ghostMarker.material.dispose();
      scene.remove(ghostGroup);
      remotePilotLayer?.dispose();
      lootField?.dispose();
      relayTowers?.dispose();
      scene.remove(boostTrail.points);
      boostTrail.dispose();
      airframeModel.dispose();
      environment.dispose();
      hullPbr.dispose();
      panelPbr.dispose();
      enemyPbr.dispose();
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
      motionBlurEffect.dispose();
      bloomEffect.dispose();
      exposureEffect.dispose();
      toneMappingEffect.dispose();
      chromaticEffect.dispose();
      gradeEffect.dispose();
      visionEffect.dispose();
      composer.dispose();

      // Free the WebGL context. StrictMode double-mounts effects in dev and
      // every map/drone switch rebuilds the scene, so without this the browser
      // runs out of contexts after a handful of switches.
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      setWorld(null);
    };
  }, [airframe, skin, selectedDrone, selectedMap, settings?.shadows, settings?.graphicsPreset, devRef, setVisionMode, onToggleCamera, run?.mode, run?.coop, brClient]);

  // Apply runtime settings after the world exists and whenever a toggle/slider
  // changes. The build effect above deliberately ignores the rest of `settings`
  // so camera and HUD sliders do not recreate the scene.
  useEffect(() => {
    if (!world) return;
    world.applySettings?.(settings);
  }, [settings, world]);

  return { world, worldRef };
}
