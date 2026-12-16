import * as THREE from 'three';
import { buildTerrain } from '../../utils/terrainBuilder.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { createInstancedProps } from '../../utils/instancedProps.js';
import { createBuildingBlocks, createBuildingColliders } from '../../utils/buildings.js';
import { createParticleField, createCloudLayer } from '../../utils/atmosphere.js';
import { createWaterWake } from '../../utils/water.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const WATER_LEVEL = 2.2;
const SPAWN_CLEAR_RADIUS = 70;

// Drowned city plan: a handful of raised islands break the water, while the
// rest of the grid stands in the flood. The spawn island is tallest so the
// pad and the first takeoff are above the waterline.
const ISLANDS = [
  { x: 0, z: 0, radius: 92, rise: 14 },
  { x: 185, z: -165, radius: 78, rise: 11 },
  { x: -235, z: -205, radius: 58, rise: 8 },
  { x: 255, z: 205, radius: 64, rise: 9 },
  { x: -270, z: 235, radius: 48, rise: 7 },
];

const LANDMARK = { x: ISLANDS[1].x, z: ISLANDS[1].z };
const TOWER_OFFSET = 34;

function islandLift(x, z) {
  let lift = 0;
  for (const island of ISLANDS) {
    const t = Math.max(0, 1 - Math.hypot(x - island.x, z - island.z) / island.radius);
    const smooth = t * t * (3 - 2 * t);
    lift += island.rise * smooth;
  }
  return lift;
}

function generateTerrain(scene) {
  const material = createTerrainMaterial('rock', {
    seed: 5150,
    repeat: 30,
    triplanar: true,
    roughnessBase: 0.72,
    metalness: 0.08,
    splatType: 'dirt',
    splatRepeat: 20,
    macroTint: '#1b3138',
    macroAmount: 0.4,
    cloudShadow: 0.2,
  });

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 180,
    seed: 7272,
    heightParams: {
      scale: 0.0042,
      octaves: 4,
      persistence: 0.48,
      lacunarity: 2.1,
      amplitude: 3.5,
      offset: -7,
    },
    material,
    carve: (x, z, baseHeight) => baseHeight + islandLift(x, z),
    slopeColors: {
      flatColor: [44, 58, 64],     // silt-covered seabed
      steepColor: [28, 38, 46],    // drowned concrete and rock
      slopeStart: 0.85,
      slopeEnd: 0.58,
      depthColor: [18, 28, 34],
      depthThreshold: -4,
      depthBlendRange: 8,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

// Muted damp-concrete facade with sparse warm and cold windows. The lit cells
// are reused as the emissive map so just the windows glow through the haze.
function createFacadeTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#26343b';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 140; i++) {
    ctx.fillStyle = `rgba(10, 18, 22, ${0.05 + Math.random() * 0.12})`;
    const w = 8 + Math.random() * 48;
    ctx.fillRect(Math.random() * size, Math.random() * size, w, 2 + Math.random() * 7);
  }

  const cols = 14;
  const rows = 28;
  const cellW = size / cols;
  const cellH = size / rows;
  const palette = ['#f4d9a0', '#a8d8e8', '#d9e8ef', '#f0b27a'];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (Math.random() > 0.22) continue;
      ctx.globalAlpha = 0.35 + Math.random() * 0.5;
      ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
      ctx.fillRect(
        col * cellW + cellW * 0.28,
        row * cellH + cellH * 0.28,
        cellW * 0.42,
        cellH * 0.34
      );
    }
  }

  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(10, 16, 20, 0.8)';
  for (let row = 0; row < rows; row++) {
    ctx.fillRect(0, row * cellH, size, cellH * 0.2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 3);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createCityLayout(getHeightAt) {
  const STEP = 58;
  const HALF = 6;
  const transforms = [];

  for (let gx = -HALF; gx <= HALF; gx++) {
    for (let gz = -HALF; gz <= HALF; gz++) {
      const x = gx * STEP + (Math.random() - 0.5) * 16;
      const z = gz * STEP + (Math.random() - 0.5) * 16;

      if (Math.hypot(x, z) < SPAWN_CLEAR_RADIUS) continue;
      // Keep towers off the mountain rim that rises over the square corners.
      if (Math.hypot(x, z) > 395) continue;
      if (Math.hypot(x - LANDMARK.x, z - LANDMARK.z) < 72) continue;
      if (Math.random() < 0.1) continue; // flooded plazas and canals

      const base = getHeightAt(x, z);
      const width = 14 + Math.random() * 13;
      const depth = 14 + Math.random() * 13;
      const downtown = Math.max(0, 1 - Math.hypot(x - LANDMARK.x, z - LANDMARK.z) / 280);
      const height = Math.max(
        18 + Math.random() * 26 + downtown * 38,
        WATER_LEVEL + 16 - base
      );

      transforms.push({ x, z, y: base, width, depth, height });
    }
  }

  return transforms;
}

function createLandmark(scene, getHeightAt, facadeMaterial, entries, colliders) {
  const base = getHeightAt(LANDMARK.x, LANDMARK.z);
  const group = new THREE.Group();
  const towerGeometry = new THREE.BoxGeometry(30, 118, 30);
  towerGeometry.translate(0, 59, 0);
  const bridgeGeometry = new THREE.BoxGeometry(TOWER_OFFSET * 2 + 30, 10, 12);
  const bridgeMaterial = new THREE.MeshStandardMaterial({
    color: '#31444f',
    roughness: 0.5,
    metalness: 0.45,
  });
  const glowMaterial = new THREE.MeshStandardMaterial({
    color: '#a5f3fc',
    emissive: '#22d3ee',
    emissiveIntensity: 1.5,
    roughness: 0.3,
    metalness: 0.2,
  });
  const glowGeometry = new THREE.BoxGeometry(0.7, 112, 0.7);

  const towerXs = [LANDMARK.x - TOWER_OFFSET, LANDMARK.x + TOWER_OFFSET];
  towerXs.forEach((x) => {
    const tower = new THREE.Mesh(towerGeometry, facadeMaterial);
    tower.position.set(x, base, LANDMARK.z);
    tower.castShadow = true;
    tower.receiveShadow = true;
    group.add(tower);

    for (const sx of [-1, 1]) {
      const strip = new THREE.Mesh(glowGeometry, glowMaterial);
      strip.position.set(x + sx * 14, base + 58, LANDMARK.z + 14.8);
      group.add(strip);
    }
  });

  const bridge = new THREE.Mesh(bridgeGeometry, bridgeMaterial);
  bridge.position.set(LANDMARK.x, base + 88, LANDMARK.z);
  bridge.castShadow = true;
  bridge.receiveShadow = true;
  group.add(bridge);

  const beaconGeometry = new THREE.SphereGeometry(1.4, 8, 8);
  const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#f87171' });
  const beacon = new THREE.Mesh(beaconGeometry, beaconMaterial);
  beacon.position.set(LANDMARK.x, base + 120, LANDMARK.z);
  group.add(beacon);

  scene.add(group);
  entries.push({
    mesh: group,
    dispose: () => {
      towerGeometry.dispose();
      bridgeGeometry.dispose();
      bridgeMaterial.dispose();
      glowGeometry.dispose();
      glowMaterial.dispose();
      beaconGeometry.dispose();
      beaconMaterial.dispose();
    },
  });

  towerXs.forEach((x) => {
    colliders.push(...createBuildingColliders([{
      x,
      y: base,
      z: LANDMARK.z,
      width: 30,
      depth: 30,
      height: 118,
    }]));
  });

  for (let dx = -TOWER_OFFSET; dx <= TOWER_OFFSET; dx += 10) {
    colliders.push({
      x: LANDMARK.x + dx,
      y: base + 88,
      z: LANDMARK.z,
      radius: 6.5,
    });
  }

}

function generateProps(scene, THREE_, getHeightAt) {
  const entries = [];
  const colliders = [];

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0);

  const facadeTexture = createFacadeTexture();
  const facadeMaterial = new THREE.MeshStandardMaterial({
    map: facadeTexture,
    emissive: '#ffffff',
    emissiveMap: facadeTexture,
    emissiveIntensity: 0.6,
    roughness: 0.62,
    metalness: 0.2,
  });
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: '#1c2a31',
    roughness: 0.7,
    metalness: 0.3,
  });
  const antennaMaterial = new THREE.MeshStandardMaterial({
    color: '#4f6470',
    roughness: 0.5,
    metalness: 0.6,
  });

  const transforms = createCityLayout(getHeightAt);

  const walls = createBuildingBlocks({
    geometry: unitBox,
    material: facadeMaterial,
    transforms,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(walls.mesh);
  const disposeWalls = walls.dispose;
  walls.dispose = () => {
    disposeWalls();
    facadeTexture.dispose();
  };
  entries.push(walls);
  colliders.push(...createBuildingColliders(transforms));

  const roofTransforms = transforms.map((t) => ({
    x: t.x,
    y: t.y + t.height - 1,
    z: t.z,
    width: t.width,
    depth: t.depth,
    height: 1,
  }));
  const roofs = createBuildingBlocks({
    geometry: unitBox,
    material: roofMaterial,
    transforms: roofTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(roofs.mesh);
  entries.push(roofs);

  const antennaTransforms = [];
  transforms.forEach((t, index) => {
    if (index % 4 !== 0 || t.height < 38) return;
    antennaTransforms.push({
      x: t.x,
      y: t.y + t.height,
      z: t.z,
      width: 0.8,
      depth: 0.8,
      height: 8 + (index % 5) * 2.5,
    });
  });
  if (antennaTransforms.length > 0) {
    const antennas = createBuildingBlocks({
      geometry: unitBox,
      material: antennaMaterial,
      transforms: antennaTransforms,
      castShadow: false,
      receiveShadow: false,
    });
    scene.add(antennas.mesh);
    entries.push(antennas);
    antennaTransforms.forEach((t) => {
      colliders.push({
        x: t.x,
        y: t.y + t.height / 2,
        z: t.z,
        radius: 0.8,
      });
    });
  }

  // Rooftop warning lights make the drowned skyline readable at night/low light.
  const beaconGeometry = new THREE.SphereGeometry(0.9, 6, 6);
  const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#f87171' });
  const beaconTransforms = transforms
    .filter((t, index) => index % 3 === 0 && t.height > 34)
    .map((t) => ({
      x: t.x,
      y: t.y + t.height + 1.2,
      z: t.z,
      rotationY: 0,
      scale: 1,
    }));
  if (beaconTransforms.length > 0) {
    const beacons = createInstancedProps({
      geometry: beaconGeometry,
      material: beaconMaterial,
      transforms: beaconTransforms,
      castShadow: false,
      receiveShadow: false,
    });
    scene.add(beacons.mesh);
    entries.push(beacons);
  } else {
    beaconGeometry.dispose();
    beaconMaterial.dispose();
  }

  createLandmark(scene, getHeightAt, facadeMaterial, entries, colliders);

  return { entries, colliders };
}

function createWaterNormalTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgb(128, 128, 255)';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 90; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const length = 12 + Math.random() * 42;
    ctx.strokeStyle = `rgba(${105 + Math.random() * 40}, ${135 + Math.random() * 35}, 255, 0.55)`;
    ctx.lineWidth = 1 + Math.random() * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * 0.5, y - 4, x + length, y + 1);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(14, 14);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

function createWater() {
  const geometry = new THREE.PlaneGeometry(ARENA_SIZE + 120, ARENA_SIZE + 120);
  geometry.rotateX(-Math.PI / 2);
  const normalMap = createWaterNormalTexture();
  const material = new THREE.MeshStandardMaterial({
    color: '#1f4f5c',
    normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    transparent: true,
    opacity: 0.8,
    roughness: 0.18,
    metalness: 0.2,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'flooded-water';
  mesh.position.y = WATER_LEVEL;
  mesh.renderOrder = 2;
  mesh.receiveShadow = true;

  return {
    mesh,
    update: (delta) => {
      normalMap.offset.x += delta * 0.012;
      normalMap.offset.y += delta * 0.007;
    },
    dispose: () => {
      geometry.dispose();
      normalMap.dispose();
      material.dispose();
    },
  };
}

function generateAtmosphere(scene) {
  const rain = createParticleField({ type: 'rain', color: '#c9dde4', count: 900, size: 7, opacity: 0.32 });
  const mist = createCloudLayer({
    count: 140,
    color: '#a9bcc4',
    opacity: 0.22,
    baseY: 70,
    spreadY: 30,
    size: 22,
  });
  const water = createWater();
  const wake = createWaterWake({ color: '#e6f8fb' });

  if (rain) scene.add(rain.points);
  if (mist) scene.add(mist.points);
  scene.add(water.mesh);
  scene.add(wake.mesh);

  return {
    update: (delta, elapsed, playerPos) => {
      rain?.update(delta, elapsed, playerPos);
      mist?.update(delta, elapsed, playerPos);
      water.update(delta);
      wake.update(delta);
    },
    // The flood is one sheet at a fixed level, so the module can gate a wake
    // on altitude alone; App only reports the contact and its strength.
    wakeAt: (x, playerY, z, strength) => {
      const altitude = playerY - WATER_LEVEL;
      if (altitude > 2.6) return;
      const altitudeFade = Math.max(0, 1 - Math.max(0, altitude) / 2.6);
      wake.wakeAt(x, WATER_LEVEL, z, strength * altitudeFade);
    },
    dispose: () => {
      if (rain) {
        scene.remove(rain.points);
        rain.dispose();
      }
      if (mist) {
        scene.remove(mist.points);
        mist.dispose();
      }
      scene.remove(water.mesh);
      scene.remove(wake.mesh);
      water.dispose();
      wake.dispose();
    },
  };
}

function generateHazards() {
  return []; // the flood is visual only; there is no drowning damage
}

function dispose(scene, built) {
  if (built?.terrain?.mesh) {
    scene.remove(built.terrain.mesh);
    built.terrain.mesh.geometry.dispose();
    built.terrain.mesh.material.dispose();
  }
  if (built?.props) {
    built.props.forEach((entry) => {
      scene.remove(entry.mesh);
      entry.dispose();
    });
  }
}

export default createMapModule({
  generateTerrain,
  generateProps,
  generateAtmosphere,
  generateHazards,
  ambienceTrackId: 'flooded-rain',
  dispose,
});
