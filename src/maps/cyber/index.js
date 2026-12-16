import * as THREE from 'three';
import { buildTerrain } from '../../utils/terrainBuilder.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { createInstancedProps } from '../../utils/instancedProps.js';
import { createBuildingBlocks, createBuildingColliders } from '../../utils/buildings.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const GRID_STEP = 60;
const GRID_HALF = 6;
const SPAWN_CLEAR_RADIUS = 72;

const DOWNTOWN = { x: -120, z: 140 };
const LANDMARK = { x: DOWNTOWN.x, z: DOWNTOWN.z, width: 46, depth: 46, height: 170 };

function generateTerrain(scene) {
  const material = createTerrainMaterial('rock', {
    seed: 9091,
    repeat: 34,
    triplanar: true,
    roughnessBase: 0.6,
    metalness: 0.2,
  });

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 160,
    seed: 6060,
    heightParams: {
      scale: 0.0028,
      octaves: 3,
      persistence: 0.5,
      lacunarity: 2.0,
      amplitude: 3.5, // near-flat city floor, enough to break up the plane
      offset: 0,
    },
    material,
    slopeColors: {
      flatColor: [20, 24, 32],   // wet asphalt
      steepColor: [34, 32, 40],  // kerbs and ramps
      slopeStart: 0.9,
      slopeEnd: 0.7,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

// Procedural facade atlas: dark curtain wall with randomly lit cyan / violet /
// pink windows. Used as both albedo and emissive map, so the lit cells glow.
function createFacadeTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#04060b';
  ctx.fillRect(0, 0, size, size);

  const cols = 18;
  const rows = 36;
  const cellW = size / cols;
  const cellH = size / rows;
  const palette = ['#22d3ee', '#38bdf8', '#a855f7', '#f472b6', '#e879f9'];

  // Each column keeps one neon colour so lit windows form vertical runs
  // instead of a random confetti wall.
  const columnColors = [];
  for (let col = 0; col < cols; col++) {
    columnColors.push(palette[Math.floor(Math.random() * palette.length)]);
  }

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (Math.random() > 0.34) continue;
      ctx.globalAlpha = 0.3 + Math.random() * 0.55;
      ctx.fillStyle = columnColors[col];
      ctx.fillRect(
        col * cellW + cellW * 0.24,
        row * cellH + cellH * 0.24,
        cellW * 0.5,
        cellH * 0.42
      );
    }
  }

  // Bright mullions every few columns, plus dark floor bands.
  ctx.globalAlpha = 0.5;
  for (let col = 2; col < cols; col += 5) {
    ctx.fillStyle = columnColors[col];
    ctx.fillRect(col * cellW + cellW * 0.48, 0, Math.max(1, cellW * 0.06), size);
  }

  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(2, 4, 8, 0.85)';
  for (let row = 0; row < rows; row++) {
    ctx.fillRect(0, row * cellH, size, cellH * 0.18);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createCityLayout(getHeightAt) {
  const transforms = [];

  for (let gx = -GRID_HALF; gx <= GRID_HALF; gx++) {
    for (let gz = -GRID_HALF; gz <= GRID_HALF; gz++) {
      const x = gx * GRID_STEP + (Math.random() - 0.5) * 18;
      const z = gz * GRID_STEP + (Math.random() - 0.5) * 18;

      if (Math.hypot(x, z) < SPAWN_CLEAR_RADIUS) continue;
      // Keep towers off the mountain rim that rises over the square corners.
      if (Math.hypot(x, z) > 395) continue;
      if (Math.hypot(x - LANDMARK.x, z - LANDMARK.z) < 50) continue;

      const downtownDistance = Math.hypot(x - DOWNTOWN.x, z - DOWNTOWN.z);
      const downtownBoost = Math.max(0, 1 - downtownDistance / 340) * 90;
      const width = 16 + Math.random() * 14;
      const depth = 16 + Math.random() * 14;
      const height = 16 + Math.random() * 26 + downtownBoost;

      transforms.push({
        x,
        z,
        y: getHeightAt(x, z),
        width,
        depth,
        height,
      });
    }
  }

  return transforms;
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
    emissiveIntensity: 0.95,
    roughness: 0.5,
    metalness: 0.35,
  });
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: '#0a0d14',
    roughness: 0.55,
    metalness: 0.5,
  });
  const padMaterial = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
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

  // Dark roof caps hide the window atlas on the tops and give the skyline a
  // readable silhouette against the neon haze.
  const roofTransforms = transforms.map((t) => ({
    x: t.x,
    y: t.y + t.height - 1.2,
    z: t.z,
    width: t.width,
    depth: t.depth,
    height: 1.2,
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

  // Glowing parapet strips around every roof. Without these the skyline is
  // pitch black from above because only the facades carry windows.
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: '#2a0a3a',
    emissive: '#e879f9',
    emissiveIntensity: 1.25,
    roughness: 0.4,
    metalness: 0.1,
  });
  const rimTransforms = [];
  const rimHeight = 0.7;
  for (const t of transforms) {
    const rimY = t.y + t.height - 0.1;
    for (const side of [-1, 1]) {
      rimTransforms.push({
        x: t.x,
        y: rimY,
        z: t.z + side * (t.depth / 2 - 0.45),
        width: t.width,
        depth: 0.9,
        height: rimHeight,
      });
      rimTransforms.push({
        x: t.x + side * (t.width / 2 - 0.45),
        y: rimY,
        z: t.z,
        width: 0.9,
        depth: Math.max(1.8, t.depth - 1.8),
        height: rimHeight,
      });
    }
  }
  const roofRims = createBuildingBlocks({
    geometry: unitBox,
    material: rimMaterial,
    transforms: rimTransforms,
    castShadow: false,
    receiveShadow: false,
  });
  scene.add(roofRims.mesh);
  entries.push(roofRims);

  // Rooftop pads on the larger towers.
  const padGeometry = new THREE.RingGeometry(2.8, 4.2, 24);
  padGeometry.rotateX(-Math.PI / 2);
  const padTransforms = [];
  transforms.forEach((t, index) => {
    if (index % 3 !== 0) return;
    if (t.width < 19 || t.depth < 19 || t.height < 32) return;
    padTransforms.push({
      x: t.x,
      y: t.y + t.height + 0.06,
      z: t.z,
      rotationY: 0,
      scale: THREE.MathUtils.clamp(Math.min(t.width, t.depth) / 11, 0.7, 1.4),
    });
  });
  if (padTransforms.length > 0) {
    const pads = createInstancedProps({
      geometry: padGeometry,
      material: padMaterial,
      transforms: padTransforms,
      castShadow: false,
      receiveShadow: false,
    });
    scene.add(pads.mesh);
    entries.push(pads);
  } else {
    padGeometry.dispose();
    padMaterial.dispose();
  }

  // Landmark: a single mega-tower with a glowing crown and antenna.
  const landmarkBase = getHeightAt(LANDMARK.x, LANDMARK.z);
  const towerGeometry = new THREE.BoxGeometry(LANDMARK.width, LANDMARK.height, LANDMARK.depth);
  towerGeometry.translate(0, LANDMARK.height / 2, 0);
  const landmarkFacadeMaterial = new THREE.MeshStandardMaterial({
    map: facadeTexture,
    emissive: '#ffffff',
    emissiveMap: facadeTexture,
    emissiveIntensity: 1.9,
    roughness: 0.45,
    metalness: 0.4,
  });
  const tower = new THREE.Mesh(towerGeometry, landmarkFacadeMaterial);
  tower.name = 'cyber-mega-tower';
  tower.position.set(LANDMARK.x, landmarkBase, LANDMARK.z);
  tower.castShadow = true;
  tower.receiveShadow = true;
  scene.add(tower);
  entries.push({
    mesh: tower,
    dispose: () => {
      towerGeometry.dispose();
      landmarkFacadeMaterial.dispose();
    },
  });
  colliders.push(...createBuildingColliders([{
    x: LANDMARK.x,
    y: landmarkBase,
    z: LANDMARK.z,
    width: LANDMARK.width,
    depth: LANDMARK.depth,
    height: LANDMARK.height,
  }]));

  // Neon corner strips and two halo rings make the mega-tower readable from
  // the street and from altitude, where the window atlas alone would blend in.
  const cornerMaterial = new THREE.MeshStandardMaterial({
    color: '#f5d0fe',
    emissive: '#e879f9',
    emissiveIntensity: 2.2,
    roughness: 0.3,
    metalness: 0.2,
  });
  const cornerGeometry = new THREE.BoxGeometry(2.2, LANDMARK.height, 2.2);
  cornerGeometry.translate(0, LANDMARK.height / 2, 0);
  const cornerTransforms = [];
  const cornerOffset = LANDMARK.width / 2 - 0.4;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      cornerTransforms.push({
        x: LANDMARK.x + sx * cornerOffset,
        y: landmarkBase,
        z: LANDMARK.z + sz * cornerOffset,
        rotationY: 0,
        scale: 1,
      });
    }
  }
  const cornerStrips = createInstancedProps({
    geometry: cornerGeometry,
    material: cornerMaterial,
    transforms: cornerTransforms,
    castShadow: false,
    receiveShadow: false,
  });
  scene.add(cornerStrips.mesh);
  entries.push(cornerStrips);

  const crownMaterial = new THREE.MeshStandardMaterial({
    color: '#f5d0fe',
    emissive: '#e879f9',
    emissiveIntensity: 2.4,
    roughness: 0.3,
    metalness: 0.2,
  });
  const crownGeometry = new THREE.TorusGeometry(26, 3.2, 8, 40);
  crownGeometry.rotateX(-Math.PI / 2);
  const crown = new THREE.Mesh(crownGeometry, crownMaterial);
  crown.position.set(LANDMARK.x, landmarkBase + LANDMARK.height + 3, LANDMARK.z);
  scene.add(crown);
  entries.push({
    mesh: crown,
    dispose: () => {
      crownGeometry.dispose();
      crownMaterial.dispose();
    },
  });

  const haloMaterial = new THREE.MeshStandardMaterial({
    color: '#a5f3fc',
    emissive: '#22d3ee',
    emissiveIntensity: 2.0,
    roughness: 0.3,
    metalness: 0.2,
  });
  const haloGeometry = new THREE.TorusGeometry(26, 2.4, 8, 40);
  haloGeometry.rotateX(-Math.PI / 2);
  const halo = new THREE.Mesh(haloGeometry, haloMaterial);
  halo.position.set(LANDMARK.x, landmarkBase + LANDMARK.height * 0.62, LANDMARK.z);
  scene.add(halo);
  entries.push({
    mesh: halo,
    dispose: () => {
      haloGeometry.dispose();
      haloMaterial.dispose();
    },
  });

  const antennaMaterial = new THREE.MeshStandardMaterial({
    color: '#a5f3fc',
    emissive: '#22d3ee',
    emissiveIntensity: 1.8,
    roughness: 0.3,
    metalness: 0.4,
  });
  const antennaGeometry = new THREE.CylinderGeometry(0.5, 0.9, 26, 8);
  antennaGeometry.translate(0, 13, 0);
  const antenna = new THREE.Mesh(antennaGeometry, antennaMaterial);
  antenna.position.set(LANDMARK.x, landmarkBase + LANDMARK.height, LANDMARK.z);
  scene.add(antenna);
  entries.push({
    mesh: antenna,
    dispose: () => {
      antennaGeometry.dispose();
      antennaMaterial.dispose();
    },
  });
  colliders.push({
    x: LANDMARK.x,
    y: landmarkBase + LANDMARK.height + 13,
    z: LANDMARK.z,
    radius: 2.5,
  });

  const landmarkPadMaterial = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const landmarkPadGeometry = new THREE.RingGeometry(12, 15, 40);
  landmarkPadGeometry.rotateX(-Math.PI / 2);
  const landmarkPad = new THREE.Mesh(landmarkPadGeometry, landmarkPadMaterial);
  landmarkPad.position.set(LANDMARK.x, landmarkBase + LANDMARK.height + 0.08, LANDMARK.z);
  scene.add(landmarkPad);
  entries.push({
    mesh: landmarkPad,
    dispose: () => {
      landmarkPadGeometry.dispose();
      landmarkPadMaterial.dispose();
    },
  });

  return { entries, colliders };
}

function generateAtmosphere() {
  return { update: () => {}, dispose: () => {} };
}

function generateHazards() {
  return []; // no environmental hazards on cyber (yet)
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
  ambienceTrackId: 'cyber-hum',
  dispose,
});
