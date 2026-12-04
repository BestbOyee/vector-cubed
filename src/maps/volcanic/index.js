import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { createInstancedPropVariants } from '../../utils/instancedProps.js';
import { generateRockVariants } from '../../utils/rockVariants.js';
import { createCanyonCarver } from '../../utils/canyonCarver.js';
import { createNoise2D } from '../../utils/noise.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const CRAG_BASE_RADIUS = 1; // matches generateRockVariants' IcosahedronGeometry(1, detail)
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 70 };

// The lava channel sits west of spawn so the pad and takeoff area stay clear.
// The canyon carver gives it the same deterministic, meandering shape used by
// the river in verdant — shallower and wider here so lava fills the floor.
const LAVA_PARAMS = {
  seed: 1907,
  centerX: -165,
  meanderScale: 0.0026,
  meanderAmplitude: 55,
  width: 56,
  widthVariance: 14,
  depth: 6,
  wallSoftness: 12,
  floorNoiseAmplitude: 1.4,
};

const carver = createCanyonCarver(LAVA_PARAMS);

function generateTerrain(scene) {
  const material = createTerrainMaterial('obsidian', {
    seed: 5150,
    repeat: 24,
    triplanar: true,
    roughnessBase: 0.55,
    metalness: 0.2,
    splatType: 'dirt',
    splatRepeat: 16,
    macroTint: '#3a1e18',
    macroAmount: 0.45,
    cloudShadow: 0.08,
  });

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 220,
    seed: 5150,
    heightParams: {
      scale: 0.0045,
      octaves: 4,
      persistence: 0.52,
      lacunarity: 2.15,
      amplitude: 14,
      offset: 0,
    },
    material,
    carve: (x, z, baseHeight) => carver.carve(x, z, baseHeight),
    slopeColors: {
      flatColor: [50, 41, 37],    // weathered basalt
      steepColor: [20, 16, 15],   // fresh obsidian
      slopeStart: 0.85,
      slopeEnd: 0.5,
      depthColor: [78, 30, 16],   // heat-stained channel walls
      depthThreshold: -10,
      depthBlendRange: 6,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

// Procedural crust/heat map: dark basalt plates cut by thin glowing cracks,
// so the ribbon reads as cooling lava instead of a flat orange slab.
function createLavaTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  const broadNoise = createNoise2D(8081);
  const veinNoise = createNoise2D(4141);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n =
        broadNoise(x * 0.012, y * 0.012) * 0.55 +
        broadNoise(x * 0.035, y * 0.035) * 0.3 +
        veinNoise(x * 0.09, y * 0.09) * 0.15;
      const ridge = Math.pow(Math.max(0, 1 - Math.abs(veinNoise(x * 0.012 + 40, y * 0.009))), 12);
      const crust = THREE.MathUtils.clamp((n + 0.55) * 0.5, 0, 1);
      const heat = THREE.MathUtils.clamp(crust * 0.65 + ridge * 0.9, 0, 1);

      const i = (y * size + x) * 4;
      image.data[i] = 20 + heat * 235;
      image.data[i + 1] = 6 + heat * heat * 120 + ridge * 60;
      image.data[i + 2] = 4 + heat * 20;
      image.data[i + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// A narrow glowing ribbon follows the carved centerline. It is deliberately
// thinner than the carved channel so dark crust stays visible along both banks.
function createLavaRiver(getHeightAt) {
  const minZ = -ARENA_SIZE / 2 + 10;
  const maxZ = ARENA_SIZE / 2 - 10;
  const STEP = 5;

  const positions = [];
  const uvs = [];
  const indices = [];
  let row = 0;

  for (let z = minZ; z <= maxZ; z += STEP) {
    const centerX = carver.getCenterlineX(z);
    const halfWidth = Math.max(4, carver.getHalfWidth(z) * 0.55);
    const y = getHeightAt(centerX, z) + 0.5;
    const v = (z - minZ) / 60;

    positions.push(centerX - halfWidth, y, z, centerX + halfWidth, y, z);
    uvs.push(0, v, 1, v);

    if (row > 0) {
      const a = (row - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    row++;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const lavaTexture = createLavaTexture();
  const material = new THREE.MeshStandardMaterial({
    map: lavaTexture,
    emissiveMap: lavaTexture,
    color: '#ffffff',
    emissive: '#ff4a10',
    // Hot enough to cross the HDR bloom threshold so the channel glows;
    // the albedo keeps the crust readable underneath the glow.
    emissiveIntensity: 3.2,
    roughness: 0.6,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'volcanic-lava-river';
  mesh.receiveShadow = true;

  return {
    mesh,
    dispose: () => {
      geometry.dispose();
      lavaTexture.dispose();
      material.dispose();
    },
  };
}

function generateProps(scene, THREE_, getHeightAt, noise2D) {
  const entries = [];
  const colliders = [];

  const rockVariants = generateRockVariants({ count: 7, seed: 911, detail: 1, jaggedness: 0.45 });
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: '#241c19',
    roughness: 0.42,
    metalness: 0.3,
    emissive: '#3d0f06',
    emissiveIntensity: 0.1,
    flatShading: true,
  });

  const rawCrags = scatterOnTerrain({
    count: 240,
    width: ARENA_SIZE - 30,
    depth: ARENA_SIZE - 30,
    getHeightAt,
    minScale: 2.2,
    maxScale: 8.5,
    exclusionZones: [SPAWN_EXCLUSION],
    densityNoise: { noise2D, scale: 0.007, threshold: -0.35 },
  });

  // Keep the channel itself clear: no crags growing out of the lava.
  const cragTransforms = rawCrags
    .filter((t) => Math.abs(t.x - carver.getCenterlineX(t.z)) > carver.getHalfWidth(t.z) + 10)
    .map((t) => ({ ...t, y: t.y + t.scale * CRAG_BASE_RADIUS * 0.6 }));

  const crags = createInstancedPropVariants({
    geometries: rockVariants,
    material: rockMaterial,
    transforms: cragTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  crags.forEach((entry) => scene.add(entry.mesh));
  entries.push(...crags);

  cragTransforms.forEach((t) => {
    colliders.push({
      x: t.x,
      y: t.y,
      z: t.z,
      radius: t.scale * CRAG_BASE_RADIUS * 0.85,
    });
  });

  const lava = createLavaRiver(getHeightAt);
  scene.add(lava.mesh);
  entries.push(lava);

  return { entries, colliders };
}

function buildLavaHazards() {
  const zones = [];
  const minZ = -ARENA_SIZE / 2 + 12;
  const maxZ = ARENA_SIZE / 2 - 12;
  const STEP = 16;

  for (let z = minZ; z <= maxZ; z += STEP) {
    zones.push({
      x: carver.getCenterlineX(z),
      z,
      radius: Math.max(11, carver.getHalfWidth(z) * 0.85),
      type: 'lava',
    });
  }

  return zones;
}

function generateHazards() {
  return buildLavaHazards();
}

// Warm bounce light rising from the lava channel so the banks and crags pick up
// the glow instead of relying only on the ribbon's self-illumination.
function generateAtmosphere(scene, THREE_, getHeightAt = () => 0) {
  const glowLights = [-300, -100, 100, 300].map((z, index) => {
    const x = carver.getCenterlineX(z);
    const baseY = getHeightAt(x, z) + 9;
    const light = new THREE.PointLight('#ff5a1f', 1200, 0, 2);
    light.position.set(x, baseY, z);
    scene.add(light);
    return { light, baseY, phase: index * 1.7 };
  });

  // Screen-space heat sources for the grade pass: points along the lava
  // channel with a radius wide enough to cover the glowing banks. Twelve keeps
  // the uniform array fixed and covers the 800 m arena at 60 m spacing.
  const heatSources = [];
  for (let z = -330; z <= 330; z += 60) {
    const x = carver.getCenterlineX(z);
    heatSources.push({
      x,
      y: getHeightAt(x, z) + 3,
      z,
      radius: 26 + carver.getHalfWidth(z) * 0.55,
    });
  }

  return {
    heatSources,
    update: (delta, elapsed) => {
      glowLights.forEach(({ light, baseY, phase }) => {
        const flicker =
          1 +
          Math.sin(elapsed * 2.3 + phase) * 0.1 +
          Math.sin(elapsed * 5.7 + phase * 2.1) * 0.05;
        light.intensity = 1200 * flicker;
        light.position.y = baseY + Math.sin(elapsed * 1.7 + phase) * 0.6;
      });
    },
    dispose: () => {
      glowLights.forEach(({ light }) => {
        scene.remove(light);
        light.dispose?.();
      });
    },
  };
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
  ambienceTrackId: 'lava',
  dispose,
});
