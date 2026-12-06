import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createInstancedProps } from '../../utils/instancedProps.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 35 };
const STATION = { x: -200, z: 170, radius: 46 };

// A frozen research outpost gives the tundra a destination and a silhouette
// that is not another ice spire: three dome habitats, a link corridor and a
// tall relay mast. Built once with the map so CSM patches its materials.
function createResearchStation(scene, getHeightAt, disposables, colliders) {
  const baseY = getHeightAt(STATION.x, STATION.z);
  const group = new THREE.Group();
  group.name = 'arctic-research-station';
  group.position.set(STATION.x, baseY, STATION.z);

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#dceaf2', roughness: 0.42, metalness: 0.22,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#4f6f82', roughness: 0.55, metalness: 0.35,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: '#ffe0a3', emissive: '#f59e0b', emissiveIntensity: 2.1, roughness: 0.4,
  });
  const domeGeo = new THREE.SphereGeometry(1, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2);
  const baseGeo = new THREE.CylinderGeometry(1, 1, 1, 18);
  const tubeGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
  const mastGeo = new THREE.CylinderGeometry(0.4, 0.8, 1, 8);
  const armGeo = new THREE.BoxGeometry(5, 0.25, 0.25);
  const beaconGeo = new THREE.SphereGeometry(0.7, 10, 8);
  const panelGeo = new THREE.BoxGeometry(7, 0.2, 3.4);
  const materials = [hullMat, trimMat, glowMat];

  const domes = [
    { x: 0, z: 0, r: 11, h: 4 },
    { x: 16, z: 5, r: 7, h: 3 },
    { x: -13, z: 8, r: 6.5, h: 3 },
  ];

  for (const dome of domes) {
    const base = new THREE.Mesh(baseGeo, trimMat);
    base.scale.set(dome.r * 1.04, dome.h, dome.r * 1.04);
    base.position.set(dome.x, dome.h / 2, dome.z);
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const shell = new THREE.Mesh(domeGeo, hullMat);
    shell.scale.set(dome.r, dome.r * 0.72, dome.r);
    shell.position.set(dome.x, dome.h, dome.z);
    shell.castShadow = true;
    shell.receiveShadow = true;
    group.add(shell);

    colliders.push({
      x: STATION.x + dome.x,
      y: baseY + dome.h + dome.r * 0.24,
      z: STATION.z + dome.z,
      radius: dome.r * 0.92,
    });
  }

  // Short link corridors between the habitats.
  for (const [from, to] of [[domes[0], domes[1]], [domes[0], domes[2]]]) {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    const tube = new THREE.Mesh(tubeGeo, trimMat);
    tube.scale.set(1.8, length, 1.8);
    tube.position.set((from.x + to.x) / 2, 2.4, (from.z + to.z) / 2);
    tube.rotation.z = Math.PI / 2;
    tube.rotation.y = -Math.atan2(dz, dx);
    tube.castShadow = true;
    tube.receiveShadow = true;
    group.add(tube);
  }

  // Relay mast with an amber aircraft-warning beacon.
  const mast = new THREE.Mesh(mastGeo, trimMat);
  mast.scale.y = 30;
  mast.position.set(-4, 15, -7);
  mast.castShadow = true;
  group.add(mast);

  for (let i = 0; i < 3; i++) {
    const arm = new THREE.Mesh(armGeo, hullMat);
    arm.position.set(-4, 20 + i * 4, -7);
    arm.rotation.y = i * 0.7;
    arm.castShadow = true;
    group.add(arm);
  }

  const beacon = new THREE.Mesh(beaconGeo, glowMat);
  beacon.position.set(-4, 30.7, -7);
  group.add(beacon);

  for (let i = 0; i < 6; i++) {
    colliders.push({
      x: STATION.x - 4,
      y: baseY + 2 + i * 5.2,
      z: STATION.z - 7,
      radius: THREE.MathUtils.lerp(1.4, 0.7, i / 5),
    });
  }

  // Two tilted solar panels on the open snow beside the domes.
  for (let i = 0; i < 2; i++) {
    const panel = new THREE.Mesh(panelGeo, trimMat);
    panel.position.set(3 + i * 7, 1.6, 18);
    panel.rotation.x = -0.42;
    panel.rotation.y = 0.15 * i;
    panel.castShadow = true;
    panel.receiveShadow = true;
    group.add(panel);
    colliders.push({
      x: STATION.x + 3 + i * 7,
      y: baseY + 1.6,
      z: STATION.z + 18,
      radius: 3.6,
    });
  }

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
  // Rougher than ice so the low sun does not paint a huge specular hotspot
  // across the snowfield. Crevasse walls show fractured ice, drifts show snow.
  const material = createTerrainMaterial('ice', {
    seed: 9981,
    repeat: 24,
    triplanar: true,
    roughnessBase: 0.55,
    metalness: 0.05,
    splatType: 'snow',
    splatRepeat: 15,
    macroTint: '#b8d2e2',
    macroAmount: 0.35,
    strata: { tint: '#bddfef', frequency: 0.6, amount: 0.15 },
    cloudShadow: 0.1,
  });

  const { mesh, getHeightAt } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 180,
    seed: 9981,
    heightParams: {
      scale: 0.006,
      octaves: 4,
      persistence: 0.55,
      lacunarity: 2.1,
      amplitude: 9,    // icy ridges + crevasses, a bit sharper than canyon's rolling floor
      offset: 0,
    },
    material,
    slopeColors: {
      flatColor: [226, 240, 248],  // packed snow
      steepColor: [164, 200, 220], // blue ice in the crevasses
      slopeStart: 0.88,
      slopeEnd: 0.62,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt };
}

function generateProps(scene, THREE_, getHeightAt) {
  const disposables = [];
  const colliders = [];

  // --- Tall ice spires ---
  const spireGeo = new THREE.ConeGeometry(1.3, 1, 7); // unit height, scaled per-instance via Y
  const spireMat = new THREE.MeshStandardMaterial({
    color: '#d9f0ff',
    roughness: 0.15,
    metalness: 0.1,
    emissive: '#8ecbe8',
    emissiveIntensity: 0.15,
  });

  const spireTransforms = scatterOnTerrain({
    count: 260,
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    getHeightAt,
    minScale: 6,
    maxScale: 20, // acts as height since geometry is unit-height
    exclusionZones: [SPAWN_EXCLUSION, STATION],
  }).map(t => ({
    ...t,
    y: t.y + t.scale / 2, // lift so base sits on terrain, not centered through it
  }));

  spireTransforms.forEach(t => {
    colliders.push({ x: t.x, y: t.y, z: t.z, radius: t.scale * 1.1 });
  });

  const spires = createInstancedProps({
    geometry: spireGeo,
    material: spireMat,
    transforms: spireTransforms,
    castShadow: true,
    receiveShadow: false,
  });
  scene.add(spires.mesh);
  disposables.push({ ...spires, transforms: spireTransforms });

  // --- Ground-level ice boulders for close-range detail ---
  const boulderGeo = new THREE.IcosahedronGeometry(1, 0);
  const boulderMat = new THREE.MeshStandardMaterial({
    color: '#bcdff0',
    roughness: 0.3,
    metalness: 0.15,
  });

  const boulderTransforms = scatterOnTerrain({
    count: 180,
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    getHeightAt,
    minScale: 1.5,
    maxScale: 4,
    exclusionZones: [SPAWN_EXCLUSION, STATION],
  });

  boulderTransforms.forEach(t => {
    colliders.push({ x: t.x, y: t.y, z: t.z, radius: t.scale * 1.0 });
  });

  const boulders = createInstancedProps({
    geometry: boulderGeo,
    material: boulderMat,
    transforms: boulderTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(boulders.mesh);
  disposables.push({ ...boulders, transforms: boulderTransforms });

  createResearchStation(scene, getHeightAt, disposables, colliders);

  return { entries: disposables, colliders };
}
function generateAtmosphere() {
  // Aurora shader + ground-hugging blowing-snow layer are future atmosphere work.
  // Legacy particleType: 'snow' system in App.jsx already covers falling
  // snow for this map in the meantime.
  return {
    update: () => {},
    dispose: () => {},
  };
}

function generateHazards() {
  return []; // no environmental hazards on arctic (yet)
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
  ambienceTrackId: 'arctic-wind',
  dispose,
});