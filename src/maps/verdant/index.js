import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import {
  createTreeGeometries,
  createTreeProps,
  createTreeColliders,
  applyFloraWind,
  updateFloraWind,
} from '../../utils/flora.js';
import { createInstancedProps } from '../../utils/instancedProps.js';
import { createCanyonCarver } from '../../utils/canyonCarver.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
let windUniforms = [];
let lastPlayerPos = null;
const windVelocity = new THREE.Vector3();

const TREE_COUNT = 480;
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 45 };

// Shallow meandering channel. The canyon carver is deterministic and generic
// enough to reuse for a riverbed by dropping the depth and widening the blend.
const RIVER_PARAMS = {
  seed: 616,
  centerX: -60,
  meanderScale: 0.0022,
  meanderAmplitude: 110,
  width: 55,
  widthVariance: 18,
  depth: 3.2,
  wallSoftness: 16,
  floorNoiseAmplitude: 1.2,
};

// Landmark positions double as tree-exclusion clearings so each one is readable
// from the air instead of being swallowed by the forest.
const LANDMARKS = {
  henge: { x: -150, z: 170, radius: 48 },
  obelisk: { x: 190, z: -150, radius: 44 },
  oak: { x: 70, z: 260, radius: 60 },
};

function generateTerrain(scene) {
  // Grass on the flats (splat layer), exposed dirt on the banks.
  const material = createTerrainMaterial('dirt', {
    seed: 3141,
    repeat: 26,
    triplanar: true,
    roughnessBase: 0.9,
    splatType: 'grass',
    splatRepeat: 22,
    macroTint: '#3f6b34',
    macroAmount: 0.4,
    cloudShadow: 0.2,
  });
  const carver = createCanyonCarver(RIVER_PARAMS);

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 200,
    seed: 2024,
    heightParams: {
      scale: 0.005,
      octaves: 4,
      persistence: 0.5,
      lacunarity: 2.1,
      amplitude: 8,
      offset: 0,
    },
    material,
    carve: (x, z, baseHeight) => carver.carve(x, z, baseHeight),
    slopeColors: {
      flatColor: [92, 138, 66],   // lush grass
      steepColor: [104, 84, 58],  // exposed dirt on riverbanks/embankments
      slopeStart: 0.82,
      slopeEnd: 0.55,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

// A ribbon of water that follows the carved centerline instead of a flat plane,
// since the riverbed undulates with the underlying terrain.
function createRiver(getHeightAt) {
  const carver = createCanyonCarver(RIVER_PARAMS);
  const minZ = -ARENA_SIZE / 2 + 10;
  const maxZ = ARENA_SIZE / 2 - 10;
  const STEP = 6;

  const positions = [];
  const indices = [];
  let row = 0;

  for (let z = minZ; z <= maxZ; z += STEP) {
    const centerX = carver.getCenterlineX(z);
    const halfWidth = Math.max(5, carver.getHalfWidth(z) * 0.55);
    const y = getHeightAt(centerX, z) + 0.35;

    positions.push(centerX - halfWidth, y, z, centerX + halfWidth, y, z);

    if (row > 0) {
      const a = (row - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    row++;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: '#2f6f86',
    roughness: 0.15,
    metalness: 0.25,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'verdant-river';
  mesh.receiveShadow = true;

  return {
    mesh,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

function createLandmarks(scene, getHeightAt, entries, colliders, barkMaterial, canopyMaterial) {
  const stoneMaterial = new THREE.MeshStandardMaterial({
    color: '#8b867a',
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });

  // 1. Stone henge: seven standing stones in a ring on an open clearing.
  const stoneGeometry = new THREE.BoxGeometry(2.4, 6.5, 1.5);
  stoneGeometry.translate(0, 3.25, 0);

  const stoneTransforms = [];
  const STONE_COUNT = 7;
  for (let i = 0; i < STONE_COUNT; i++) {
    const angle = (i / STONE_COUNT) * Math.PI * 2;
    const x = LANDMARKS.henge.x + Math.cos(angle) * 14;
    const z = LANDMARKS.henge.z + Math.sin(angle) * 14;
    stoneTransforms.push({
      x,
      y: getHeightAt(x, z),
      z,
      rotationY: angle + 0.35,
      scale: 0.85 + (i % 3) * 0.12,
    });
  }

  const henge = createInstancedProps({
    geometry: stoneGeometry,
    material: stoneMaterial,
    transforms: stoneTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  henge.mesh.name = 'verdant-henge';
  scene.add(henge.mesh);
  entries.push(henge);

  stoneTransforms.forEach((t) => {
    colliders.push({
      x: t.x,
      y: t.y + 3.25 * t.scale,
      z: t.z,
      radius: 1.9 * t.scale,
    });
  });

  // 2. Obelisk: a tall, four-sided spire at the east clearing.
  const obeliskGeometry = new THREE.CylinderGeometry(1.1, 2.2, 15, 4);
  obeliskGeometry.translate(0, 7.5, 0);

  const obelisk = new THREE.Mesh(obeliskGeometry, stoneMaterial);
  const obeliskY = getHeightAt(LANDMARKS.obelisk.x, LANDMARKS.obelisk.z);
  obelisk.name = 'verdant-obelisk';
  obelisk.position.set(LANDMARKS.obelisk.x, obeliskY, LANDMARKS.obelisk.z);
  obelisk.rotation.y = 0.35;
  obelisk.castShadow = true;
  scene.add(obelisk);
  entries.push({ mesh: obelisk, dispose: () => obeliskGeometry.dispose() });
  colliders.push({
    x: LANDMARKS.obelisk.x,
    y: obeliskY + 7.5,
    z: LANDMARKS.obelisk.z,
    radius: 2.4,
  });

  // 3. Great oak: a single oversized tree in its own clearing.
  const oakTransform = [{
    x: LANDMARKS.oak.x,
    y: getHeightAt(LANDMARKS.oak.x, LANDMARKS.oak.z),
    z: LANDMARKS.oak.z,
    rotationY: 0.7,
    scale: 3.4,
  }];
  const oakGeometries = createTreeGeometries({ canopyVariants: 3 });
  const oakProps = createTreeProps({
    transforms: oakTransform,
    geometries: oakGeometries,
    barkMaterial,
    canopyMaterial,
    castShadow: true,
  });
  oakProps[0].mesh.name = 'verdant-great-oak';
  oakProps.forEach((entry) => scene.add(entry.mesh));
  entries.push(...oakProps);
  colliders.push(...createTreeColliders(oakTransform));
}

function generateProps(scene, THREE_, getHeightAt, noise2D) {
  const entries = [];
  const colliders = [];

  const riverCarver = createCanyonCarver(RIVER_PARAMS);
  const exclusions = [SPAWN_EXCLUSION, LANDMARKS.henge, LANDMARKS.obelisk, LANDMARKS.oak];

  const rawTransforms = scatterOnTerrain({
    count: Math.ceil(TREE_COUNT * 1.4),
    width: ARENA_SIZE - 40,
    depth: ARENA_SIZE - 40,
    getHeightAt,
    minScale: 0.75,
    maxScale: 1.6,
    exclusionZones: exclusions,
    densityNoise: { noise2D, scale: 0.006, threshold: -0.2 },
  });

  // Keep the channel clear: no trunks standing in the river.
  const transforms = rawTransforms
    .filter((t) => (
      Math.abs(t.x - riverCarver.getCenterlineX(t.z)) > riverCarver.getHalfWidth(t.z) + 8
    ))
    .slice(0, TREE_COUNT);

  const geometries = createTreeGeometries({ canopyVariants: 3 });
  const barkMaterial = new THREE.MeshStandardMaterial({
    color: '#5b4632',
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
  });
  const canopyMaterial = new THREE.MeshStandardMaterial({
    color: '#2f6b33',
    roughness: 0.85,
    metalness: 0.0,
    flatShading: true,
  });
  // Wind is opt-in per map: only these canopies pay the vertex work.
  windUniforms = [applyFloraWind(canopyMaterial, { strength: 0.5, radius: 22 })];
  lastPlayerPos = null;

  const treeProps = createTreeProps({
    transforms,
    geometries,
    barkMaterial,
    canopyMaterial,
    castShadow: true,
  });
  treeProps.forEach((entry) => scene.add(entry.mesh));
  entries.push(...treeProps);
  colliders.push(...createTreeColliders(transforms));

  const river = createRiver(getHeightAt);
  scene.add(river.mesh);
  entries.push(river);

  createLandmarks(scene, getHeightAt, entries, colliders, barkMaterial, canopyMaterial);

  return { entries, colliders };
}

function generateAtmosphere() {
  return {
    update: (delta, elapsed, playerPos) => {
      if (!playerPos) return;
      if (!lastPlayerPos) lastPlayerPos = playerPos.clone();
      windVelocity.copy(playerPos).sub(lastPlayerPos).divideScalar(Math.max(delta, 1e-3));
      if (windVelocity.length() > 40) windVelocity.setLength(40);
      lastPlayerPos.copy(playerPos);
      windUniforms.forEach((uniforms) => updateFloraWind(uniforms, elapsed, playerPos, windVelocity));
    },
    dispose: () => {
      windUniforms = [];
      lastPlayerPos = null;
    },
  };
}

function generateHazards() {
  return [];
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
  ambienceTrackId: 'verdant-birds',
  dispose,
});
