import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createInstancedPropVariants } from '../../utils/instancedProps.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { generateRockVariants } from '../../utils/rockVariants.js';
import { createCanyonCarver } from '../../utils/canyonCarver.js';
import { createParticleField, createCloudLayer, createLightningFlash } from '../../utils/atmosphere.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const ROCK_BASE_RADIUS = 1;
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 50 };

// A deep gorge west of spawn gives the arena its canyon walls without adding
// box "walls" on a flat plane: the heightfield itself is the terrain.
const STORM_CARVE_PARAMS = {
  seed: 3311,
  centerX: -170,
  meanderScale: 0.0018,
  meanderAmplitude: 70,
  width: 90,
  widthVariance: 24,
  depth: 45,
  wallSoftness: 18,
  floorNoiseAmplitude: 3,
};

const carver = createCanyonCarver(STORM_CARVE_PARAMS);

const BUTTE_SPOTS = [-280, -90, 90, 280];
const MONOLITH = { x: 210, z: -140 };

function generateTerrain(scene) {
  const material = createTerrainMaterial('rock', {
    seed: 7171,
    repeat: 30,
    triplanar: true,
    roughnessBase: 0.7,
    metalness: 0.05,
    splatType: 'dirt',
    splatRepeat: 20,
    macroTint: '#2a3138',
    macroAmount: 0.4,
    strata: { tint: '#4a525c', frequency: 0.45, amount: 0.16 },
    cloudShadow: 0.35,
  });

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 220,
    seed: 8181,
    heightParams: {
      scale: 0.0045,
      octaves: 4,
      persistence: 0.5,
      lacunarity: 2.15,
      amplitude: 9,
      offset: 0,
    },
    material,
    carve: (x, z, baseHeight) => carver.carve(x, z, baseHeight),
    slopeColors: {
      flatColor: [58, 64, 68],     // wet slate mesa top
      steepColor: [36, 40, 46],    // storm-dark cliff rock
      slopeStart: 0.85,
      slopeEnd: 0.55,
      depthColor: [26, 30, 36],    // black gorge floor
      depthThreshold: -18,
      depthBlendRange: 14,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

function scatterRimRocks(getHeightAt, countPerSide = 130) {
  const transforms = [];
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < countPerSide; i++) {
      const z = (Math.random() - 0.5) * ARENA_SIZE;
      const cx = carver.getCenterlineX(z);
      const halfWidth = carver.getHalfWidth(z);
      const rimOffset = Math.random() * 22 - 4;
      const x = cx + side * (halfWidth + rimOffset);
      const y = getHeightAt(x, z);
      const scale = 2 + Math.random() * 5;

      transforms.push({
        x,
        y: y + scale * ROCK_BASE_RADIUS * 0.6,
        z,
        rotationY: Math.random() * Math.PI * 2,
        scale,
      });
    }
  }
  return transforms;
}

function createButtes(scene, getHeightAt) {
  const butteVariants = generateRockVariants({ count: 3, seed: 9143, detail: 2, jaggedness: 0.55 });
  const butteMaterial = createTerrainMaterial('rock', { seed: 612, repeat: 3, roughnessBase: 0.8, vertexColors: false });

  const group = new THREE.Group();
  const colliders = [];

  BUTTE_SPOTS.forEach((z, index) => {
    const cx = carver.getCenterlineX(z);
    const halfWidth = carver.getHalfWidth(z);
    const x = cx + (Math.random() - 0.5) * halfWidth * 0.5;
    const floorY = getHeightAt(x, z);
    const height = 30 + Math.random() * 22;
    const radiusX = 7 + Math.random() * 4;
    const radiusZ = 7 + Math.random() * 4;

    const butte = new THREE.Mesh(butteVariants[index % butteVariants.length], butteMaterial);
    butte.scale.set(radiusX, height, radiusZ);
    const centerY = floorY + height * 0.5;
    butte.position.set(x, centerY, z);
    butte.rotation.y = Math.random() * Math.PI * 2;
    butte.castShadow = true;
    butte.receiveShadow = true;
    group.add(butte);

    colliders.push({
      x,
      y: centerY,
      z,
      radius: ((radiusX + radiusZ) / 2) * 0.85,
    });
  });

  scene.add(group);

  return {
    mesh: group,
    colliders,
    dispose: () => {
      butteVariants.forEach((geometry) => geometry.dispose());
      butteMaterial.dispose();
    },
  };
}

function createMonolith(scene, getHeightAt) {
  const variants = generateRockVariants({ count: 1, seed: 2451, detail: 2, jaggedness: 0.65 });
  const material = createTerrainMaterial('rock', { seed: 418, repeat: 3, roughnessBase: 0.75, vertexColors: false });
  const baseY = getHeightAt(MONOLITH.x, MONOLITH.z);
  const height = 62;

  const monolith = new THREE.Mesh(variants[0], material);
  monolith.scale.set(16, height, 14);
  monolith.position.set(MONOLITH.x, baseY + height * 0.5, MONOLITH.z);
  monolith.rotation.y = 0.7;
  monolith.castShadow = true;
  monolith.receiveShadow = true;
  monolith.name = 'storm-monolith';
  scene.add(monolith);

  return {
    mesh: monolith,
    collider: {
      x: MONOLITH.x,
      y: baseY + height * 0.5,
      z: MONOLITH.z,
      radius: 13,
    },
    dispose: () => {
      variants.forEach((geometry) => geometry.dispose());
      material.dispose();
    },
  };
}

function generateProps(scene, THREE_, getHeightAt, noise2D) {
  const entries = [];
  const colliders = [];

  const rockVariants = generateRockVariants({ count: 7, seed: 481, detail: 1, jaggedness: 0.55 });
  const rockMaterial = createTerrainMaterial('rock', { seed: 909, repeat: 2, roughnessBase: 0.8, vertexColors: false });

  const generalTransforms = scatterOnTerrain({
    count: 240,
    width: ARENA_SIZE - 30,
    depth: ARENA_SIZE - 30,
    getHeightAt,
    minScale: 2,
    maxScale: 7,
    exclusionZones: [SPAWN_EXCLUSION, { x: MONOLITH.x, z: MONOLITH.z, radius: 40 }],
    densityNoise: { noise2D, scale: 0.012, threshold: -0.2 },
  }).map((t) => ({ ...t, y: t.y + t.scale * ROCK_BASE_RADIUS * 0.6 }));

  const rimTransforms = scatterRimRocks(getHeightAt);
  const allTransforms = [...generalTransforms, ...rimTransforms];

  const crags = createInstancedPropVariants({
    geometries: rockVariants,
    material: rockMaterial,
    transforms: allTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  crags.forEach((entry) => scene.add(entry.mesh));
  entries.push(...crags);

  allTransforms.forEach((t) => {
    colliders.push({
      x: t.x,
      y: t.y,
      z: t.z,
      radius: t.scale * ROCK_BASE_RADIUS * 0.85,
    });
  });

  const buttes = createButtes(scene, getHeightAt);
  entries.push(buttes);
  colliders.push(...buttes.colliders);

  const monolith = createMonolith(scene, getHeightAt);
  entries.push(monolith);
  colliders.push(monolith.collider);

  return { entries, colliders };
}

// Storm weather belongs to the map: heavy rain, a low cloud deck and lightning
// with an exposure flash. App reads the optional `flash` value from the module.
function generateAtmosphere(scene) {
  const rain = createParticleField({ type: 'rain', color: '#c3d8e4', count: 2200, size: 9 });
  // The dome now draws the overcast ceiling, so this layer is the scud beneath
  // it: lighter and softer than the old near-black storm blobs, which read as
  // holes punched through the deck.
  const clouds = createCloudLayer({
    count: 560,
    color: '#8a93a3',
    opacity: 0.5,
    baseY: 48,
    spreadY: 42,
    size: 22,
  });
  const lightning = createLightningFlash({ color: '#dbeafe' });

  if (rain) scene.add(rain.points);
  if (clouds) scene.add(clouds.points);
  scene.add(lightning.light);

  return {
    get flash() {
      return lightning.state.flash;
    },
    update: (delta, elapsed, playerPos) => {
      rain?.update(delta, elapsed, playerPos);
      clouds?.update(delta, elapsed, playerPos);
      lightning.update(delta, elapsed, playerPos);
    },
    dispose: () => {
      if (rain) {
        scene.remove(rain.points);
        rain.dispose();
      }
      if (clouds) {
        scene.remove(clouds.points);
        clouds.dispose();
      }
      scene.remove(lightning.light);
      lightning.dispose();
    },
  };
}

function generateHazards() {
  return []; // no environmental hazards on storm (yet)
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
  ambienceTrackId: 'storm-wind',
  dispose,
});
