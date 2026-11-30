import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { DRONES } from './config/dronesConfig';
import { MAPS } from './config/mapsConfig';
import { DronePhysics } from './physics/DronePhysics';
import { ProbeManager } from './physics/ProbeManager';
import { CombatManager } from './physics/CombatManager';
import { generatePBRTexture } from './utils/pbrTextures';
import HUD from './components/HUD';
import mapModules from './maps/registry.js';
import { buildSkyDome } from './utils/skyDome';
import {
  createParticleField,
  createCloudLayer,
  createStarField,
  createEnvironment,
} from './utils/atmosphere';

// Start on a fully migrated arena so the first load has terrain and prop
// collision; verdant is the park-style default.
const DEFAULT_ARENA_ID = 'verdant';

const MATERIAL_TEXTURE_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap',
  'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap',
];

function disposeMaterial(material) {
  if (!material) return;
  MATERIAL_TEXTURE_SLOTS.forEach((slot) => material[slot]?.dispose?.());
  material.dispose?.();
}

// Map modules dispose their own builds, but legacy-branch props, particles,
// clouds, water, beacons, the drone mesh and probes are owned directly by App.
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

// ============================================================
// BIOME SCENERY GENERATORS
// Each function populates `scene` with props specific to a map theme.
// ============================================================

function generateStationModules(scene) {
  const metalMat = new THREE.MeshStandardMaterial({ color: '#40536b', roughness: 0.45, metalness: 0.55 });
  const glowMat = new THREE.MeshStandardMaterial({ color: '#22d3ee', emissive: '#0891b2', emissiveIntensity: 0.8 });

  for (let i = 0; i < 18; i++) {
    const x = (Math.random() - 0.5) * 280;
    const z = (Math.random() - 0.5) * 280;
    if (Math.abs(x) < 20 && Math.abs(z) < 20) continue;

    const y = 10 + Math.random() * 60;
    const moduleGroup = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 10, 8), metalMat);
    body.rotation.z = Math.PI / 2;
    moduleGroup.add(body);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.5, 0.3, 8, 16), glowMat);
    ring.rotation.y = Math.PI / 2;
    moduleGroup.add(ring);

    moduleGroup.position.set(x, y, z);
    moduleGroup.rotation.y = Math.random() * Math.PI;
    scene.add(moduleGroup);
  }
}

function generateFloodedBuildings(scene) {
  const buildingMat = new THREE.MeshStandardMaterial({ color: '#2d3f4a', roughness: 0.6, metalness: 0.2 });

  for (let i = 0; i < 35; i++) {
    const x = (Math.random() - 0.5) * 300;
    const z = (Math.random() - 0.5) * 300;
    if (Math.abs(x) < 25 && Math.abs(z) < 25) continue;

    const height = 8 + Math.random() * 22;
    const bld = new THREE.Mesh(new THREE.BoxGeometry(9, height, 9), buildingMat);
    bld.position.set(x, height / 2 - 2, z);
    bld.castShadow = true;
    scene.add(bld);
  }
}

export default function App() {
  const containerRef = useRef(null);
  const [selectedDrone, setSelectedDrone] = useState(DRONES[0]);
  const [selectedMap, setSelectedMap] = useState(
    () => MAPS.find((map) => map.id === DEFAULT_ARENA_ID) ?? MAPS[0]
  );
  const [telemetry, setTelemetry] = useState({ altitude: '0.0', speed: '0.0', throttle: '0', heading: 0, position: { x: 0, z: 0 }, rotationY: 0, arenaRadius: 390 });
  const [flightMode, setFlightMode] = useState('STABILIZE');
  const flightModeRef = useRef('STABILIZE');
  flightModeRef.current = flightMode;

  const [combatState, setCombatState] = useState({
    health: 100,
    maxHealth: 100,
    kills: 0,
    score: 0,
    isDead: false,
    respawnCountdown: 0,
    hitMarker: false,
    playerDamageFlash: false,
    radarEnemies: []
  });

  const [cameraMode, setCameraMode] = useState('CHASE');
  const cameraModeRef = useRef('CHASE');
  cameraModeRef.current = cameraMode;

  useEffect(() => {
    // 1. Scene, Camera, Renderer Setup
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(selectedMap.fogColor, selectedMap.fogDensity);
    const skyDome = buildSkyDome({
      horizonColor: selectedMap.fogColor,
      zenithColor: selectedMap.skyColor,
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

    // 2. Lighting — per-map sun direction/intensity, sky/ground bounce and exposure.
    const hemisphereLight = new THREE.HemisphereLight(
      selectedMap.hemiSkyColor ?? selectedMap.skyColor,
      selectedMap.hemiGroundColor ?? selectedMap.groundColor,
      selectedMap.ambientLight
    );
    hemisphereLight.position.set(0, 50, 0);
    scene.add(hemisphereLight);

    const sunDirection = new THREE.Vector3(...(selectedMap.sunPosition ?? [0.55, 0.75, 0.35])).normalize();
    const SUN_DISTANCE = 240;
    const dirLight = new THREE.DirectionalLight(selectedMap.dirLightColor, selectedMap.sunIntensity ?? 1.8);
    dirLight.position.copy(sunDirection).multiplyScalar(SUN_DISTANCE);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    // A fixed world-space shadow camera would only cover a few metres of an
    // 800 m arena, so the ortho frustum is sized for the drone and recentred
    // on it every frame (see the animate loop).
    dirLight.shadow.camera.left = -110;
    dirLight.shadow.camera.right = 110;
    dirLight.shadow.camera.top = 110;
    dirLight.shadow.camera.bottom = -110;
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 520;
    dirLight.shadow.bias = -0.0002;
    dirLight.shadow.normalBias = 0.8;
    scene.add(dirLight);
    scene.add(dirLight.target);

        // 3. Ground
        const activeMapModule = mapModules[selectedMap.id] || null; // MOVED UP from section 4
        let groundGetHeightAt = () => 0;
        let groundNoise2D = () => 0;
        let terrainResult = null;

        if (activeMapModule) {
          terrainResult = activeMapModule.generateTerrain(scene, THREE);
          groundGetHeightAt = terrainResult.getHeightAt;
          groundNoise2D = terrainResult.noise2D || groundNoise2D;
        } else {
          // Legacy flat ground path (unmigrated maps only)
          const groundGeo = new THREE.PlaneGeometry(400, 400, 128, 128);
          const { albedoMap, normalMap } = generatePBRTexture(selectedMap.id);

          const groundMat = new THREE.MeshStandardMaterial({
            color: selectedMap.groundColor,
            map: albedoMap,
            normalMap: normalMap,
            normalScale: new THREE.Vector2(0.8, 0.8),
            roughness: selectedMap.groundRoughness,
            metalness: selectedMap.groundMetalness
          });

          const ground = new THREE.Mesh(groundGeo, groundMat);
          ground.rotation.x = -Math.PI / 2;
          ground.receiveShadow = true;
          scene.add(ground);
        }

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
          color: '#38bdf8',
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


    // 4. Biome-Specific Scenery Generation
    const hazardZones = [];
    let activeMapBuilt = null;          // holds terrain/props/atmosphere for any migrated map

    if (activeMapModule) {
      // Terrain already built in section 3 above — just add props/atmosphere/hazards
      const propsResult = activeMapModule.generateProps(scene, THREE, groundGetHeightAt, groundNoise2D);
      const atmosphere = activeMapModule.generateAtmosphere(scene, THREE, groundGetHeightAt);
      const moduleHazards = activeMapModule.generateHazards(scene, THREE);
      moduleHazards.forEach(z => hazardZones.push(z));

      activeMapBuilt = {
        terrain: terrainResult,
        props: propsResult.entries,
        colliders: propsResult.colliders || [],
        atmosphere,
      };
    } else if (selectedMap.propType === 'stationModules') {
      generateStationModules(scene);
    } else if (selectedMap.propType === 'floodedBuildings') {
      generateFloodedBuildings(scene);
    }

    if (selectedMap.hasWater) {
      const waterGeo = new THREE.PlaneGeometry(400, 400);
      const waterMat = new THREE.MeshStandardMaterial({
        color: '#0e3a4a',
        transparent: true,
        opacity: 0.75,
        roughness: 0.1,
        metalness: 0.4
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.rotation.x = -Math.PI / 2;
      water.position.y = 0.05;
      scene.add(water);
    }

    // 5. Atmospheric VFX — soft procedural sprites that follow the player.
    const starField = selectedMap.skyboxStars ? createStarField() : null;
    if (starField) scene.add(starField.points);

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

    // 6. Physics, Probe & Combat Manager Systems
    const physics = new DronePhysics(selectedDrone);
    physics.gravityScale = selectedMap.gravityScale ?? 1.0;
    physics.getGroundHeight = groundGetHeightAt;
    physics.arenaRadius = activeMapModule ? 390 : 190;
    physics.propColliders = activeMapBuilt?.colliders || [];
    const probeManager = new ProbeManager(scene, {
      getGroundHeight: groundGetHeightAt,
    });
    const combatManager = new CombatManager(scene, {
      hazardZones,
      getGroundHeight: groundGetHeightAt,
    });

    // 7. Dynamic Drone Mesh Construction
    const droneGroup = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: selectedDrone.color, metalness: 0.85, roughness: 0.2 });

    const hubWidth = selectedDrone.rotorCount > 6 ? 2.0 : (selectedDrone.rotorCount > 4 ? 1.6 : 1.8);
    const hub = new THREE.Mesh(new THREE.BoxGeometry(hubWidth, 0.35, 1.0), bodyMat);
    hub.castShadow = true;
    droneGroup.add(hub);

    const bladeMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.5 });
    const rotors = [];
    const rotorCount = selectedDrone.rotorCount || 4;
    const motorOffsets = [];

    if (rotorCount === 4) {
      motorOffsets.push({ x: -1.6, z: -1.0 }, { x: 1.6, z: -1.0 }, { x: 1.6, z: 1.0 }, { x: -1.6, z: 1.0 });
    } else if (rotorCount === 6) {
      motorOffsets.push({ x: -1.7, z: -1.0 }, { x: 1.7, z: -1.0 }, { x: 2.1, z: 0.0 }, { x: 1.7, z: 1.0 }, { x: -1.7, z: 1.0 }, { x: -2.1, z: 0.0 });
    } else if (rotorCount === 8) {
      motorOffsets.push({ x: -1.8, z: -1.0 }, { x: -0.8, z: -1.2 }, { x: 0.8, z: -1.2 }, { x: 1.8, z: -1.0 }, { x: 2.2, z: 0.0 }, { x: 1.8, z: 1.0 }, { x: -1.8, z: 1.0 }, { x: -2.2, z: 0.0 });
    }

    motorOffsets.forEach((pos) => {
      const dist = Math.hypot(pos.x, pos.z);
      const angle = Math.atan2(pos.x, pos.z);

      const armGeo = new THREE.CylinderGeometry(0.06, 0.06, dist, 8);
      const arm = new THREE.Mesh(armGeo, bodyMat);
      arm.position.set(pos.x / 2, 0, pos.z / 2);
      arm.rotation.x = Math.PI / 2;
      arm.rotation.z = -angle;
      droneGroup.add(arm);

      const motorMountGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.15, 12);
      const motorMount = new THREE.Mesh(motorMountGeo, bodyMat);
      motorMount.position.set(pos.x, 0.05, pos.z);
      droneGroup.add(motorMount);

      const rotor = new THREE.Mesh(new THREE.BoxGeometry(rotorCount > 6 ? 1.2 : 1.6, 0.04, 0.22), bladeMat);
      rotor.position.set(pos.x, 0.18, pos.z);
      droneGroup.add(rotor);
      rotors.push(rotor);
    });

    scene.add(droneGroup);

    // 8. Input Listeners
    const keys = {};
    const handleKeyDown = (e) => {
      keys[e.code] = true;
      if (e.code === 'KeyC') {
        setCameraMode((prev) => (prev === 'CHASE' ? 'FPV' : 'CHASE'));
      }
      if (e.code === 'Space') {
        combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity);
      }
      if (e.code === 'KeyE') {
        probeManager.ejectProbe(physics.position, physics.velocity, physics.rotation, 18);
      }
    };
    const handleKeyUp = (e) => { keys[e.code] = false; };
    const handleMouseDown = (e) => {
      if (e.button === 0) {
        combatManager.firePlayerLaser(physics.position, physics.rotation, physics.velocity);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousedown', handleMouseDown);

        // 9. Animation & Physics Loop
        let animationFrameId;
        const clock = new THREE.Clock();

        // Camera spring-damper + FOV-on-speed state
        const cameraVelocity = new THREE.Vector3();
        const BASE_FOV = 60;
        const MAX_FOV = 92;
        const FOV_SPEED_FACTOR = 0.6;
        const CAMERA_SPRING_STIFFNESS = 60;
        const CAMERA_SPRING_DAMPING = 12;
        const CAMERA_PROP_CLEARANCE = 0.6;
        let currentFov = BASE_FOV;

    const animate = () => {
      animationFrameId = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.1);

      if (!combatManager.isPlayerDead) {
        physics.update(delta, keys);
      }
      probeManager.update(delta);
      const combatEvents = combatManager.update(delta, physics);

      droneGroup.visible = !combatManager.isPlayerDead;
      droneGroup.position.copy(physics.position);
      droneGroup.rotation.copy(physics.rotation);

      const spinSpeed = physics.throttle === 0 ? 0 : 20 + physics.throttle * 60;
      rotors.forEach((rotor, i) => {
        rotor.rotation.y += spinSpeed * delta * (i % 2 === 0 ? 1 : -1);
      });

      const elapsed = clock.getElapsedTime();

      if (activeMapBuilt) {
        activeMapBuilt.atmosphere.update(delta, elapsed, physics.position);
        // Modules that own lightning expose a 0..1 flash value; apply the same
        // brief exposure kick the global weather used to provide.
        if (typeof activeMapBuilt.atmosphere.flash === 'number') {
          renderer.toneMappingExposure = baseExposure + activeMapBuilt.atmosphere.flash * 0.65;
        }
      }
      cloudLayer?.update(delta, elapsed, physics.position);
      particleField?.update(delta, elapsed, physics.position);
      starField?.update(delta, elapsed, camera.position);

      // Pulsing fog density (Desert Dust Storm)
      if (selectedMap.fogPulse && scene.fog) {
        scene.fog.density = selectedMap.fogDensity + Math.sin(elapsed * 0.3) * (selectedMap.fogDensity * 0.4);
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

                        // FOV-on-speed
                        const droneSpeedForFov = physics.velocity.length();
                        const targetFov = THREE.MathUtils.clamp(BASE_FOV + droneSpeedForFov * FOV_SPEED_FACTOR, BASE_FOV, MAX_FOV);
                        currentFov = THREE.MathUtils.lerp(currentFov, targetFov, delta * 3);
                        if (Math.abs(camera.fov - currentFov) > 0.05) {
                          camera.fov = currentFov;
                          camera.updateProjectionMatrix();
                        }

                        // Sun and shadow frustum travel with the drone so the whole
                        // play area gets crisp shadows instead of a 10 m patch at spawn.
                        dirLight.position.copy(physics.position).addScaledVector(sunDirection, SUN_DISTANCE);
                        dirLight.target.position.copy(physics.position);
                        dirLight.target.updateMatrixWorld();

                        // Sky dome follows the camera horizontally so the gradient
                        // horizon never slips out of reach at the arena edge.
                        skyDome.mesh.position.set(camera.position.x, 0, camera.position.z);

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
      let headingDeg = Math.round((-physics.rotation.y * (180 / Math.PI)) % 360);
      if (headingDeg < 0) headingDeg += 360;

      setTelemetry({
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
        playerDamageFlash: combatEvents.playerHitRegistered || combatEvents.hazardHit,
        radarEnemies: combatManager.getRadarEnemies()
      });

      renderer.render(scene, camera);
    };

    animate();

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('resize', handleResize);
      cancelAnimationFrame(animationFrameId);

      // Dispose everything still attached to the graph (legacy props, particles,
      // clouds, water, beacons, drone, probes), then anything the systems own.
      particleField?.dispose();
      cloudLayer?.dispose();
      starField?.dispose();
      environment.dispose();
      disposeSceneContents(scene);
      combatManager.dispose();

      if (activeMapBuilt && activeMapModule) {
        activeMapModule.dispose(scene, activeMapBuilt);
      }

      skyDome.dispose();

      // Free the WebGL context. StrictMode double-mounts effects in dev and
      // every map/drone switch rebuilds the scene, so without this the browser
      // runs out of contexts after a handful of switches.
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [selectedDrone, selectedMap]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-gray-950 font-sans select-none">
      <div ref={containerRef} className="absolute inset-0" />
      <HUD
        telemetry={telemetry}
        combatState={combatState}
        selectedDrone={selectedDrone}
        onSelectDrone={setSelectedDrone}
        selectedMap={selectedMap}
        onSelectMap={setSelectedMap}
        flightMode={flightMode}
        setFlightMode={setFlightMode}
      />
    </div>
  );
}