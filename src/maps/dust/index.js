import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createInstancedProps } from '../../utils/instancedProps.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 35 };
const ARCH = { x: 170, z: -170, radius: 46 };

// A colossal half-collapsed arch is the map's fixed destination. The six
// small random pillars are grave markers around it; the arch is the silhouette
// you can navigate by in the dust.
function createDesertArch(scene, getHeightAt, disposables, colliders) {
  const baseY = getHeightAt(ARCH.x, ARCH.z);
  const group = new THREE.Group();
  group.name = 'dust-colossus-arch';
  group.position.set(ARCH.x, baseY, ARCH.z);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: '#a18663', roughness: 0.96, metalness: 0.02,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: '#7d674c', roughness: 0.9, metalness: 0.03,
  });
  const pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
  const blockGeo = new THREE.BoxGeometry(1, 1, 1);
  const materials = [stoneMat, bandMat];

  const addMesh = (geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const addPillar = (x, height, radius) => {
    const pillar = addMesh(pillarGeo, stoneMat);
    pillar.scale.set(radius, height, radius);
    pillar.position.set(x, height / 2, 0);
    for (let i = 0; i < 10; i++) {
      const t = (i + 0.5) / 10;
      colliders.push({
        x: ARCH.x + x,
        y: baseY + t * height,
        z: ARCH.z,
        radius: THREE.MathUtils.lerp(radius * 1.02, radius * 0.82, t),
      });
    }
  };

  addPillar(-10, 26, 4.2);
  addPillar(10, 19, 3.8);

  // Weathered bands around the taller pillar.
  for (let i = 0; i < 3; i++) {
    const band = addMesh(pillarGeo, bandMat);
    band.scale.set(4.6, 0.65, 4.6);
    band.position.set(-10, 7 + i * 7, 0);
  }

  // The lintel has slipped toward the shorter pillar, leaving the arch broken.
  const lintel = addMesh(blockGeo, stoneMat);
  lintel.scale.set(27, 4.2, 7.4);
  lintel.position.set(0, 24.2, 0);
  lintel.rotation.z = -0.1;

  const fallen = addMesh(blockGeo, stoneMat);
  fallen.scale.set(7.2, 3.6, 5.2);
  fallen.position.set(18, 1.8, -2);
  fallen.rotation.y = 0.42;

  for (let i = 0; i < 5; i++) {
    colliders.push({
      x: ARCH.x - 12 + i * 6,
      y: baseY + 24,
      z: ARCH.z,
      radius: 4.2,
    });
  }
  colliders.push({ x: ARCH.x + 18, y: baseY + 1.8, z: ARCH.z - 2, radius: 4.6 });

  scene.add(group);
  disposables.push({
    mesh: group,
    dispose: () => {
      const seen = new Set();
      group.traverse((object) => {
        if (object.isMesh) seen.add(object.geometry);
      });
      seen.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
    },
  });
}

function generateTerrain(scene) {
  // Wind-scoured rock on the dune faces, loose sand on the crests.
  const material = createTerrainMaterial('rock', {
    seed: 5521,
    repeat: 22,
    triplanar: true,
    roughnessBase: 1.0,
    splatType: 'sand',
    splatRepeat: 14,
    macroTint: '#a8794a',
    macroAmount: 0.5,
    strata: { tint: '#c09060', frequency: 0.32, amount: 0.18 },
    cloudShadow: 0.12,
  });

  const { mesh, getHeightAt } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 180,
    seed: 5521,
    heightParams: {
      scale: 0.0025,     // low frequency = broad sweeping dune shapes
      octaves: 5,
      persistence: 0.45,
      lacunarity: 2.4,
      amplitude: 14,
      offset: 0,
    },
    material,
    slopeColors: {
      flatColor: [214, 176, 126],  // sunlit sand
      steepColor: [150, 116, 82],  // shaded dune flank
      slopeStart: 0.9,
      slopeEnd: 0.65,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt };
}

function generateProps(scene, THREE_, getHeightAt) {
  const disposables = [];
  const colliders = [];

  // --- Squashed-sphere dune rocks, instanced and terrain-aware ---
  const duneRockGeo = new THREE.SphereGeometry(1, 10, 6);
  duneRockGeo.scale(1, 0.3, 1); // bake the flattening into the base geometry so instancing scale stays uniform
  const duneRockMat = new THREE.MeshStandardMaterial({
    color: '#a9825a',
    roughness: 1.0,
    metalness: 0.0,
  });

  const rockTransforms = scatterOnTerrain({
    count: 240,
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    getHeightAt,
    minScale: 2.5,
    maxScale: 6,
    exclusionZones: [SPAWN_EXCLUSION, ARCH],
  });

  rockTransforms.forEach(t => {
    colliders.push({ x: t.x, y: t.y, z: t.z, radius: t.scale * 1.0 });
  });

  const rocks = createInstancedProps({
    geometry: duneRockGeo,
    material: duneRockMat,
    transforms: rockTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(rocks.mesh);
  disposables.push({ ...rocks, transforms: rockTransforms });

  // --- Buried ruin landmarks: a handful of unique partially-sunken structures ---
  const ruinMat = new THREE.MeshStandardMaterial({
    color: '#8c7a5e',
    roughness: 0.9,
    metalness: 0.05,
  });

  const ruinSpots = scatterOnTerrain({
    count: 6,
    width: ARENA_SIZE * 0.8,
    depth: ARENA_SIZE * 0.8,
    getHeightAt,
    minScale: 1,
    maxScale: 1,
    exclusionZones: [SPAWN_EXCLUSION, ARCH],
  });

  const ruinGroup = new THREE.Group();
  ruinSpots.forEach((spot) => {
    const pillarHeight = 8 + Math.random() * 14;
    const buriedDepth = pillarHeight * (0.4 + Math.random() * 0.3); // sink a chunk into the dune
    const radiusTop = 1.5 + Math.random();
    const radiusBottom = 2 + Math.random();
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, pillarHeight, 8),
      ruinMat
    );
    const pillarY = spot.y + pillarHeight / 2 - buriedDepth;
    pillar.position.set(spot.x, pillarY, spot.z);
    pillar.rotation.z = (Math.random() - 0.5) * 0.3; // slight lean, looks ancient/collapsed
    pillar.rotation.y = Math.random() * Math.PI;
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    ruinGroup.add(pillar);

    const exposedHeight = pillarHeight - buriedDepth;
    colliders.push({
      x: spot.x,
      y: pillarY + buriedDepth - exposedHeight / 2 + exposedHeight / 2, // center of exposed portion
      z: spot.z,
      radius: Math.max(radiusTop, radiusBottom),
    });
  });
  scene.add(ruinGroup);

  disposables.push({
    mesh: ruinGroup,
    dispose: () => {
      ruinGroup.children.forEach(child => child.geometry.dispose());
      ruinMat.dispose();
    },
  });

  createDesertArch(scene, getHeightAt, disposables, colliders);

  return { entries: disposables, colliders };
}

function generateAtmosphere() {
  // Sandstorm wall curtain + heat-haze shimmer + whiteout events are future atmosphere work.
  // fogPulse oscillation is already handled generically in App.jsx's animate loop.
  return {
    update: () => {},
    dispose: () => {},
  };
}

function generateHazards() {
  return []; // no environmental hazards on dust (yet)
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
  ambienceTrackId: 'dust-wind',
  dispose,
});