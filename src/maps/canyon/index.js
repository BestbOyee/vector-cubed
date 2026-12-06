import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createInstancedPropVariants } from '../../utils/instancedProps.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { generateRockVariants } from '../../utils/rockVariants.js';
import { createCanyonCarver } from '../../utils/canyonCarver.js';
import { createRiver, createWaterWake } from '../../utils/water.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const ROCK_BASE_RADIUS = 1; // matches generateRockVariants' IcosahedronGeometry(1, detail)

const CANYON_CARVE_PARAMS = {
  seed: 777,
  centerX: 180,        // chasm centered east of spawn (0,0) so takeoff area stays flat
  meanderScale: 0.0015,
  meanderAmplitude: 80,
  width: 100,
  widthVariance: 30,
  depth: 75,            // how deep the drop is
  wallSoftness: 20,
  floorNoiseAmplitude: 4,
};

function generateTerrain(scene) {
  // Cliffs keep the striated rock detail; the mesa tops splat toward sand.
  const material = createTerrainMaterial('rock', {
    seed: 4242,
    repeat: 28,
    triplanar: true,
    roughnessBase: 1.0,
    splatType: 'sand',
    splatRepeat: 18,
    macroTint: '#8a5136',
    macroAmount: 0.45,
    strata: { tint: '#c07a52', frequency: 0.5, amount: 0.32 },
    cloudShadow: 0.18,
  });
  const carver = createCanyonCarver(CANYON_CARVE_PARAMS);

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 240,
    seed: 4242,
    heightParams: {
      scale: 0.004,
      octaves: 3,
      persistence: 0.5,
      lacunarity: 2.2,
      amplitude: 6,
      offset: 0,
    },
    material,
    carve: (x, z, baseHeight) => carver.carve(x, z, baseHeight),
    slopeColors: {
      flatColor: [150, 120, 80],   // sandy mesa top
      steepColor: [94, 70, 50],    // canyon wall rock
      slopeStart: 0.85,
      slopeEnd: 0.55,
      depthColor: [120, 60, 42],   // reddish canyon floor
      depthThreshold: -35,
      depthBlendRange: 20,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

function scatterRimRocks(carver, getHeightAt, countPerSide = 160) {
  const transforms = [];
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < countPerSide; i++) {
      const z = (Math.random() - 0.5) * ARENA_SIZE;
      const cx = carver.getCenterlineX(z);
      const halfWidth = carver.getHalfWidth(z);
      const rimOffset = Math.random() * 25 - 5; // hugs the cliff edge, some spill over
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

// A butte is a vertically stretched rock 25–45 m tall. One sphere at its mid
// height left the base and crown passable, so each hull is covered by a column
// of overlapping spheres sampled along the variant's real bounding box.
const BUTTE_COLLIDER_LAYERS = 16;

function createButtes(scene, carver, getHeightAt) {
  const butteVariants = generateRockVariants({ count: 3, seed: 555, detail: 2, jaggedness: 0.5 });
  const butteMaterial = createTerrainMaterial('rock', { seed: 321, repeat: 3, roughnessBase: 0.95, vertexColors: false });

  const variantBounds = butteVariants.map((geometry) => {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    return {
      minY: box.min.y,
      maxY: box.max.y,
      extentX: Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
      extentZ: Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
    };
  });

  const butteSpots = [
    { z: -260 }, { z: -90 }, { z: 110 }, { z: 270 },
  ];

  const group = new THREE.Group();
  const colliders = [];

  butteSpots.forEach((spot, idx) => {
    const cx = carver.getCenterlineX(spot.z);
    const halfWidth = carver.getHalfWidth(spot.z);
    const x = cx + (Math.random() - 0.5) * halfWidth * 0.5; // stay clear of the walls
    const z = spot.z;
    const floorY = getHeightAt(x, z);

    const variantIndex = idx % butteVariants.length;
    const geo = butteVariants[variantIndex];
    const bounds = variantBounds[variantIndex];
    const butte = new THREE.Mesh(geo, butteMaterial);
    const height = 25 + Math.random() * 20;
    const radiusX = 6 + Math.random() * 3;
    const radiusZ = 6 + Math.random() * 3;
    butte.scale.set(radiusX, height, radiusZ);
    const centerY = floorY + height * 0.5;
    butte.position.set(x, centerY, z);
    const spin = Math.random() * Math.PI * 2;
    butte.rotation.y = spin;
    butte.castShadow = true;
    butte.receiveShadow = true;
    group.add(butte);

    // Rotate the horizontal extents with the mesh so the collider column does
    // not hang off the silhouette on a diagonally turned rock.
    const cos = Math.abs(Math.cos(spin));
    const sin = Math.abs(Math.sin(spin));
    const halfX = bounds.extentX * radiusX;
    const halfZ = bounds.extentZ * radiusZ;
    const worldHalfX = Math.hypot(halfX * cos, halfZ * sin);
    const worldHalfZ = Math.hypot(halfX * sin, halfZ * cos);
    // Slightly inside the jagged surface; a sphere column cannot follow every
    // noise spike without leaving invisible walls.
    const baseRadius = ((worldHalfX + worldHalfZ) * 0.5) * 0.9;
    const minY = centerY + bounds.minY * height;
    const maxY = centerY + bounds.maxY * height;
    const span = Math.max(1, maxY - minY);
    const halfSpan = span * 0.5;
    const midY = (minY + maxY) * 0.5;

    for (let layer = 0; layer < BUTTE_COLLIDER_LAYERS; layer++) {
      const t = (layer + 0.5) / BUTTE_COLLIDER_LAYERS;
      const y = minY + span * t;
      const normalised = (y - midY) / halfSpan;
      // Icosahedral cross-section: fat through the middle, tapering at the
      // crown and base. The floor keeps the tips from collapsing to nothing.
      const taper = Math.sqrt(Math.max(0.18, 1 - normalised * normalised));
      colliders.push({ x, y, z, radius: baseRadius * taper });
    }
  });

  scene.add(group);

  return {
    mesh: group,
    colliders,
    dispose: () => {
      butteVariants.forEach(g => g.dispose());
      butteMaterial.dispose();
    },
  };
}

function generateProps(scene, THREE_, getHeightAt, noise2D) {
  const carver = createCanyonCarver(CANYON_CARVE_PARAMS); // deterministic, re-derives identical shape

  const rockVariants = generateRockVariants({ count: 6, seed: 77, detail: 1, jaggedness: 0.4 });
  const rockMaterial = createTerrainMaterial('rock', { seed: 909, repeat: 2, roughnessBase: 1.0, vertexColors: false });

  const densityNoise = { noise2D, scale: 0.015, threshold: -0.1 };

  const generalRaw = scatterOnTerrain({
    count: 650,
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    getHeightAt,
    minScale: 2,
    maxScale: 8,
    exclusionZones: [{ x: 0, z: 0, radius: 40 }],
    densityNoise,
  });
  const generalTransforms = generalRaw.map(t => ({
    ...t,
    y: t.y + t.scale * ROCK_BASE_RADIUS * 0.6, // embed base into terrain, not centered through it
  }));

  const rimTransforms = scatterRimRocks(carver, getHeightAt, 160);

  const allTransforms = [...generalTransforms, ...rimTransforms];

  const rockColliders = allTransforms.map(t => ({
    x: t.x,
    y: t.y,
    z: t.z,
    radius: t.scale * ROCK_BASE_RADIUS * 0.9,
  }));

  const entries = createInstancedPropVariants({
    geometries: rockVariants,
    material: rockMaterial,
    transforms: allTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  entries.forEach(entry => scene.add(entry.mesh));

  const butteEntry = createButtes(scene, carver, getHeightAt);

  return {
    entries: [...entries, butteEntry],
    colliders: [...rockColliders, ...butteEntry.colliders],
  };
}

function generateAtmosphere(scene, THREE_, getHeightAt) {
  // The river lives in the chasm floor and follows the same carve as the
  // terrain, so it drops with the meander instead of sitting on a flat plane.
  const carver = createCanyonCarver(CANYON_CARVE_PARAMS);
  const river = createRiver({
    getHeightAt,
    getCenterlineX: carver.getCenterlineX,
    getHalfWidth: carver.getHalfWidth,
    minZ: -ARENA_SIZE / 2 + 20,
    maxZ: ARENA_SIZE / 2 - 20,
    widthFactor: 0.42,
    depth: 1.4,
  });
  scene.add(river.group);

  // Foam wakes belong to the river: only the module knows the channel's
  // surface height and width at a given z, so it accepts or rejects each
  // contact itself instead of App testing against water internals.
  const wake = createWaterWake({ color: '#e8f8fb' });
  scene.add(wake.mesh);
  const RIVER_DEPTH = 1.4;
  const RIVER_WIDTH_FACTOR = 0.42;

  return {
    update: (delta) => {
      river.update(delta);
      wake.update(delta);
    },
    wakeAt: (x, playerY, z, strength) => {
      const centerX = carver.getCenterlineX(z);
      const halfWidth = Math.max(6, carver.getHalfWidth(z) * RIVER_WIDTH_FACTOR);
      if (Math.abs(x - centerX) > halfWidth) return;

      const surfaceY = getHeightAt(centerX, z) + RIVER_DEPTH;
      if (playerY > surfaceY + 2.6) return;

      const altitudeFade = Math.max(0, 1 - (playerY - surfaceY) / 2.6);
      wake.wakeAt(x, surfaceY, z, strength * altitudeFade);
    },
    dispose: () => {
      scene.remove(river.group);
      scene.remove(wake.mesh);
      river.dispose();
      wake.dispose();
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
    built.props.forEach(entry => {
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
  ambienceTrackId: 'wind',
  dispose,
});