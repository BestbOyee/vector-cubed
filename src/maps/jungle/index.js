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
import { createParticleField } from '../../utils/atmosphere.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const TREE_COUNT = 700;
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 55 };

// Two landmarks in their own clearings, readable from the air above the canopy.
const ELDER_TREE = { x: 150, z: -170, radius: 62, scale: 5.5 };
const CRYSTAL_SPIRE = { x: -210, z: 120, radius: 46 };

// Canopy wind patches live on the module: props create the materials, the
// atmosphere updates them, and dispose drops the references with the map.
let windUniforms = [];
let lastPlayerPos = null;
const windVelocity = new THREE.Vector3();

function generateTerrain(scene) {
  const material = createTerrainMaterial('dirt', {
    seed: 7331,
    repeat: 30,
    triplanar: true,
    roughnessBase: 0.95,
    splatType: 'grass',
    splatRepeat: 24,
    macroTint: '#0b3b2a',
    macroAmount: 0.45,
    cloudShadow: 0.12,
  });

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 200,
    seed: 4242,
    heightParams: {
      scale: 0.0042,
      octaves: 4,
      persistence: 0.52,
      lacunarity: 2.2,
      amplitude: 11,
      offset: 0,
    },
    material,
    slopeColors: {
      flatColor: [42, 86, 56],    // dark moss floor
      steepColor: [64, 56, 41],   // wet exposed soil
      slopeStart: 0.82,
      slopeEnd: 0.55,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

function generateProps(scene, THREE_, getHeightAt, noise2D) {
  const entries = [];
  const colliders = [];

  const geometries = createTreeGeometries({ canopyVariants: 3 });
  const barkMaterial = new THREE.MeshStandardMaterial({
    color: '#241c15',
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
  });
  const tealCanopyMaterial = new THREE.MeshStandardMaterial({
    color: '#0b4f45',
    emissive: '#5eead4',
    emissiveIntensity: 0.32,
    roughness: 0.65,
    metalness: 0.0,
    flatShading: true,
  });
  const violetCanopyMaterial = new THREE.MeshStandardMaterial({
    color: '#3b1d5c',
    emissive: '#c084fc',
    emissiveIntensity: 0.26,
    roughness: 0.7,
    metalness: 0.0,
    flatShading: true,
  });

  // Canopy density noise clusters the forest into stands with open glades,
  // rather than an even carpet of trees across the whole heightfield.
  const rawTransforms = scatterOnTerrain({
    count: Math.ceil(TREE_COUNT * 1.5),
    width: ARENA_SIZE - 30,
    depth: ARENA_SIZE - 30,
    getHeightAt,
    minScale: 0.8,
    maxScale: 1.9,
    exclusionZones: [SPAWN_EXCLUSION, ELDER_TREE, CRYSTAL_SPIRE],
    densityNoise: { noise2D, scale: 0.005, threshold: -0.35 },
  });

  const tealTransforms = [];
  const violetTransforms = [];
  rawTransforms.slice(0, TREE_COUNT).forEach((transform, index) => {
    if (index % 5 === 0) violetTransforms.push(transform);
    else tealTransforms.push(transform);
  });

  const tealTrees = createTreeProps({
    transforms: tealTransforms,
    geometries,
    barkMaterial,
    canopyMaterial: tealCanopyMaterial,
    castShadow: true,
  });
  const violetTrees = createTreeProps({
    transforms: violetTransforms,
    geometries,
    barkMaterial,
    canopyMaterial: violetCanopyMaterial,
    castShadow: true,
  });

  [...tealTrees, ...violetTrees].forEach((entry) => scene.add(entry.mesh));
  entries.push(...tealTrees, ...violetTrees);
  colliders.push(
    ...createTreeColliders(tealTransforms),
    ...createTreeColliders(violetTransforms)
  );

  // Landmark: the elder tree, glowing brighter than the surrounding canopy.
  const elderCanopyMaterial = new THREE.MeshStandardMaterial({
    color: '#0f5c50',
    emissive: '#a7f3d0',
    emissiveIntensity: 0.5,
    roughness: 0.55,
    metalness: 0.0,
    flatShading: true,
  });
  const elderBarkMaterial = new THREE.MeshStandardMaterial({
    color: '#1d1712',
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
  });
  const elderTransform = [{
    x: ELDER_TREE.x,
    y: getHeightAt(ELDER_TREE.x, ELDER_TREE.z),
    z: ELDER_TREE.z,
    rotationY: 0.6,
    scale: ELDER_TREE.scale,
  }];
  // Canopies bend in the wind and duck away from a low, fast drone. Only the
  // canopies are patched; trunks stay rigid so the tree still reads as solid.
  windUniforms = [
    applyFloraWind(tealCanopyMaterial, { strength: 0.55, radius: 26 }),
    applyFloraWind(violetCanopyMaterial, { strength: 0.55, radius: 26 }),
    applyFloraWind(elderCanopyMaterial, { strength: 0.7, radius: 34 }),
  ];
  lastPlayerPos = null;

  const elderTree = createTreeProps({
    transforms: elderTransform,
    geometries: createTreeGeometries({ canopyVariants: 1 }),
    barkMaterial: elderBarkMaterial,
    canopyMaterial: elderCanopyMaterial,
    castShadow: true,
  });
  elderTree[0].mesh.name = 'jungle-elder-tree';
  elderTree.forEach((entry) => scene.add(entry.mesh));
  entries.push(...elderTree);
  colliders.push(...createTreeColliders(elderTransform));

  // Landmark: a cluster of glowing crystal shards on the west side.
  const shardGeometry = new THREE.ConeGeometry(2.6, 22, 4);
  shardGeometry.translate(0, 11, 0);
  const shardMaterial = new THREE.MeshStandardMaterial({
    color: '#4c1d95',
    emissive: '#a78bfa',
    emissiveIntensity: 0.55,
    roughness: 0.35,
    metalness: 0.1,
    flatShading: true,
  });

  const shardTransforms = [];
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const orbit = i === 0 ? 0 : 7.5;
    const x = CRYSTAL_SPIRE.x + Math.cos(angle) * orbit;
    const z = CRYSTAL_SPIRE.z + Math.sin(angle) * orbit;
    const scale = i === 0 ? 1.45 : 0.65 + (i % 3) * 0.15;
    shardTransforms.push({
      x,
      y: getHeightAt(x, z) - 0.5,
      z,
      rotationY: angle + 0.4,
      scale,
    });
  }

  const crystalSpire = createInstancedProps({
    geometry: shardGeometry,
    material: shardMaterial,
    transforms: shardTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  crystalSpire.mesh.name = 'jungle-crystal-spire';
  scene.add(crystalSpire.mesh);
  entries.push(crystalSpire);
  shardTransforms.forEach((t) => {
    colliders.push({
      x: t.x,
      y: t.y + 11 * t.scale,
      z: t.z,
      radius: 2.2 * t.scale,
    });
  });

  return { entries, colliders };
}

// Fireflies belong to the map: two tinted fields drifting around the player.
function generateAtmosphere(scene) {
  const fields = [
    createParticleField({ type: 'fireflies', color: '#5eead4', count: 380, size: 4 }),
    createParticleField({ type: 'fireflies', color: '#c084fc', count: 200, size: 3.6 }),
  ].filter(Boolean);

  fields.forEach((field) => scene.add(field.points));

  return {
    update: (delta, elapsed, playerPos) => {
      fields.forEach((field) => field.update(delta, elapsed, playerPos));

      // Velocity is derived here rather than added to the module contract; the
      // clamp keeps a respawn teleport from reading as a supersonic gust.
      if (playerPos) {
        if (!lastPlayerPos) lastPlayerPos = playerPos.clone();
        windVelocity.copy(playerPos).sub(lastPlayerPos).divideScalar(Math.max(delta, 1e-3));
        if (windVelocity.length() > 40) windVelocity.setLength(40);
        lastPlayerPos.copy(playerPos);
        windUniforms.forEach((uniforms) => updateFloraWind(uniforms, elapsed, playerPos, windVelocity));
      }
    },
    dispose: () => {
      fields.forEach((field) => {
        scene.remove(field.points);
        field.dispose();
      });
      windUniforms = [];
      lastPlayerPos = null;
    },
  };
}

function generateHazards() {
  return []; // no environmental hazards on jungle (yet)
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
  ambienceTrackId: 'jungle-insects',
  dispose,
});
