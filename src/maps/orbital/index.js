import * as THREE from 'three';
import { createInstancedProps } from '../../utils/instancedProps.js';
import { createBuildingBlocks, createBuildingColliders } from '../../utils/buildings.js';
import { createStarField } from '../../utils/atmosphere.js';
import { createMapModule } from '../types.js';

const DECK_RADIUS = 390;
const SPAWN_CLEAR_RADIUS = 62;
const CONTROL = { x: 150, z: -130 };

function createDeckTexture() {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#1b2733';
  ctx.fillRect(0, 0, size, size);

  // Panel grid with a few misses so the deck does not read as a perfect checker.
  ctx.strokeStyle = '#2c3d4d';
  ctx.lineWidth = 2;
  for (let p = 0; p <= size; p += 64) {
    ctx.globalAlpha = 0.7 + Math.random() * 0.25;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Radial service lanes from the central pad.
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = '#3b5263';
  ctx.lineWidth = 8;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2);
    ctx.lineTo(size / 2 + Math.cos(angle) * size * 0.5, size / 2 + Math.sin(angle) * size * 0.5);
    ctx.stroke();
  }

  // Landing target: rings plus cardinal tick marks.
  const center = size / 2;
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#67e8f9';
  ctx.lineWidth = 5;
  [70, 125, 190, 275].forEach((radius) => {
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.lineWidth = 9;
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(center, center, 232, angle, angle + Math.PI * 0.24);
    ctx.stroke();
  }

  // Hazard chevrons around the pad edge.
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 12;
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const r0 = 300;
    const r1 = 322;
    ctx.beginPath();
    ctx.moveTo(center + Math.cos(angle) * r0, center + Math.sin(angle) * r0);
    ctx.lineTo(center + Math.cos(angle + 0.1) * r1, center + Math.sin(angle + 0.1) * r1);
    ctx.stroke();
  }

  // Perimeter warning band.
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 0, size, 12);
  ctx.fillRect(0, size - 12, size, 12);
  ctx.fillRect(0, 0, 12, size);
  ctx.fillRect(size - 12, 0, 12, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function generateTerrain(scene) {
  const geometry = new THREE.CircleGeometry(DECK_RADIUS, 8);
  geometry.rotateX(-Math.PI / 2);

  const deckTexture = createDeckTexture();
  const material = new THREE.MeshStandardMaterial({
    map: deckTexture,
    roughness: 0.5,
    metalness: 0.6,
    emissive: '#0e2a36',
    emissiveIntensity: 0.35,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'orbital-deck';
  mesh.receiveShadow = true;
  scene.add(mesh);

  return {
    mesh,
    getHeightAt: () => 0,
    noise2D: () => 0,
  };
}

function createSolarTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#07111f';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 3;
  for (let p = 0; p <= size; p += 32) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createSolarArrays(scene, entries, colliders) {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0);

  const metalMaterial = new THREE.MeshStandardMaterial({
    color: '#5a7088',
    roughness: 0.5,
    metalness: 0.45,
  });
  const solarTexture = createSolarTexture();
  const panelMaterial = new THREE.MeshStandardMaterial({
    map: solarTexture,
    emissive: '#2563eb',
    emissiveMap: solarTexture,
    emissiveIntensity: 0.8,
    roughness: 0.35,
    metalness: 0.65,
  });
  const panelGeometry = new THREE.BoxGeometry(72, 1.2, 32);

  const pylonTransforms = [];
  const panels = new THREE.Group();
  const angles = [0.2, 1.25, 2.3, 3.4, 4.5, 5.55];

  angles.forEach((angle) => {
    const radius = 302;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    pylonTransforms.push({ x, z, y: 0, width: 5, depth: 5, height: 38 });

    const panel = new THREE.Mesh(panelGeometry, panelMaterial);
    panel.position.set(x, 40, z);
    panel.rotation.order = 'YXZ';
    panel.rotation.y = -angle;
    panel.rotation.x = -0.32;
    panel.castShadow = true;
    panel.receiveShadow = true;
    panels.add(panel);

    const direction = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    [-24, 0, 24].forEach((offset) => {
      colliders.push({
        x: x + direction.x * offset,
        y: 40,
        z: z + direction.z * offset,
        radius: 13,
      });
    });
    colliders.push({ x, y: 19, z, radius: 4 });
  });

  const pylons = createBuildingBlocks({
    geometry: unitBox,
    material: metalMaterial,
    transforms: pylonTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(pylons.mesh);
  entries.push(pylons);

  scene.add(panels);
  entries.push({
    mesh: panels,
    dispose: () => {
      panelGeometry.dispose();
      panelMaterial.dispose();
      solarTexture.dispose();
    },
  });
}

function createHabitatModules(scene, entries, colliders) {
  const metalMaterial = new THREE.MeshStandardMaterial({
    color: '#7c92a8',
    roughness: 0.5,
    metalness: 0.35,
  });
  const darkMaterial = new THREE.MeshStandardMaterial({
    color: '#2a3a4a',
    roughness: 0.55,
    metalness: 0.4,
  });
  const glowMaterial = new THREE.MeshStandardMaterial({
    color: '#67e8f9',
    emissive: '#22d3ee',
    emissiveIntensity: 0.9,
    roughness: 0.3,
    metalness: 0.2,
  });

  const bodyGeometry = new THREE.CylinderGeometry(11, 11, 30, 12);
  bodyGeometry.rotateZ(Math.PI / 2);
  const ringGeometry = new THREE.TorusGeometry(11.4, 0.9, 6, 20);
  ringGeometry.rotateY(Math.PI / 2);
  const stripGeometry = new THREE.BoxGeometry(24, 0.7, 1.4);
  const pylonGeometry = new THREE.BoxGeometry(3.5, 22, 3.5);
  const group = new THREE.Group();

  const moduleCount = 8;
  for (let i = 0; i < moduleCount; i++) {
    const angle = (i / moduleCount) * Math.PI * 2 + 0.35;
    const radius = 212;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    const module = new THREE.Group();
    const body = new THREE.Mesh(bodyGeometry, metalMaterial);
    body.castShadow = true;
    body.receiveShadow = true;
    module.add(body);

    for (const offset of [-11, 11]) {
      const ring = new THREE.Mesh(ringGeometry, glowMaterial);
      ring.position.x = offset;
      module.add(ring);
    }

    const strip = new THREE.Mesh(stripGeometry, darkMaterial);
    strip.position.set(0, 10.2, 0);
    module.add(strip);

    module.position.set(x, 22, z);
    module.rotation.y = -angle;
    group.add(module);

    const direction = new THREE.Vector3(Math.cos(-angle), 0, -Math.sin(-angle));
    for (const offset of [-8, 8]) {
      colliders.push({
        x: x + direction.x * offset,
        y: 22,
        z: z + direction.z * offset,
        radius: 9.5,
      });
    }

    // Support pylon down to the deck.
    const pylon = new THREE.Mesh(pylonGeometry, darkMaterial);
    pylon.position.set(x, 11, z);
    pylon.castShadow = true;
    group.add(pylon);
    colliders.push({ x, y: 11, z, radius: 3 });
  }

  scene.add(group);
  entries.push({
    mesh: group,
    dispose: () => {
      bodyGeometry.dispose();
      ringGeometry.dispose();
      stripGeometry.dispose();
      pylonGeometry.dispose();
      metalMaterial.dispose();
      darkMaterial.dispose();
      glowMaterial.dispose();
    },
  });
}

function createControlTower(scene, entries, colliders) {
  const baseMaterial = new THREE.MeshStandardMaterial({
    color: '#6d8398',
    roughness: 0.5,
    metalness: 0.4,
  });
  const darkMaterial = new THREE.MeshStandardMaterial({
    color: '#253545',
    roughness: 0.55,
    metalness: 0.4,
  });
  const glowMaterial = new THREE.MeshStandardMaterial({
    color: '#67e8f9',
    emissive: '#22d3ee',
    emissiveIntensity: 1.1,
    roughness: 0.3,
    metalness: 0.2,
  });

  const group = new THREE.Group();
  const bodyGeometry = new THREE.CylinderGeometry(8, 11, 92, 8);
  bodyGeometry.translate(0, 46, 0);
  const body = new THREE.Mesh(bodyGeometry, baseMaterial);
  body.position.set(CONTROL.x, 0, CONTROL.z);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const ringGeometry = new THREE.TorusGeometry(13, 1.3, 6, 28);
  ringGeometry.rotateX(-Math.PI / 2);
  for (const y of [28, 58, 88]) {
    const ring = new THREE.Mesh(ringGeometry, glowMaterial);
    ring.position.set(CONTROL.x, y, CONTROL.z);
    group.add(ring);
  }

  const crownGeometry = new THREE.CylinderGeometry(6, 8, 5, 8);
  crownGeometry.translate(0, 2.5, 0);
  const crown = new THREE.Mesh(crownGeometry, darkMaterial);
  crown.position.set(CONTROL.x, 92, CONTROL.z);
  group.add(crown);

  const antennaGeometry = new THREE.CylinderGeometry(0.5, 0.9, 24, 6);
  antennaGeometry.translate(0, 12, 0);
  const antenna = new THREE.Mesh(antennaGeometry, glowMaterial);
  antenna.position.set(CONTROL.x, 97, CONTROL.z);
  group.add(antenna);

  scene.add(group);
  entries.push({
    mesh: group,
    dispose: () => {
      bodyGeometry.dispose();
      ringGeometry.dispose();
      crownGeometry.dispose();
      antennaGeometry.dispose();
      baseMaterial.dispose();
      darkMaterial.dispose();
      glowMaterial.dispose();
    },
  });

  colliders.push(...createBuildingColliders([{
    x: CONTROL.x,
    y: 0,
    z: CONTROL.z,
    width: 20,
    depth: 20,
    height: 92,
  }]));
  colliders.push({ x: CONTROL.x, y: 109, z: CONTROL.z, radius: 1.6 });
}

function generateProps(scene, THREE_) {
  const entries = [];
  const colliders = [];

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0);

  const hullMaterial = new THREE.MeshStandardMaterial({
    color: '#4a6076',
    roughness: 0.55,
    metalness: 0.45,
  });
  const darkMaterial = new THREE.MeshStandardMaterial({
    color: '#26394a',
    roughness: 0.55,
    metalness: 0.4,
  });

  // Perimeter truss towers define the deck edge without building a solid wall.
  const towerTransforms = [];
  const beaconTransforms = [];
  const TOWER_COUNT = 20;
  for (let i = 0; i < TOWER_COUNT; i++) {
    const angle = (i / TOWER_COUNT) * Math.PI * 2;
    const radius = 348;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = 18 + (i % 5) * 5;
    towerTransforms.push({ x, z, y: 0, width: 8, depth: 8, height });
    beaconTransforms.push({ x, y: height + 1.2, z, rotationY: 0, scale: 1 });
  }
  const towers = createBuildingBlocks({
    geometry: unitBox,
    material: hullMaterial,
    transforms: towerTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(towers.mesh);
  entries.push(towers);
  colliders.push(...createBuildingColliders(towerTransforms));

  const beaconGeometry = new THREE.SphereGeometry(0.9, 6, 6);
  const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#f87171' });
  const beacons = createInstancedProps({
    geometry: beaconGeometry,
    material: beaconMaterial,
    transforms: beaconTransforms,
    castShadow: false,
    receiveShadow: false,
  });
  scene.add(beacons.mesh);
  entries.push(beacons);

  createSolarArrays(scene, entries, colliders);
  createHabitatModules(scene, entries, colliders);
  createControlTower(scene, entries, colliders);

  // Cargo crates scattered around the working deck.
  const crates = [];
  let attempts = 0;
  while (crates.length < 30 && attempts < 900) {
    attempts++;
    const x = (Math.random() - 0.5) * 620;
    const z = (Math.random() - 0.5) * 620;
    if (Math.hypot(x, z) < SPAWN_CLEAR_RADIUS) continue;
    if (Math.hypot(x - CONTROL.x, z - CONTROL.z) < 48) continue;
    crates.push({
      x,
      z,
      y: 0,
      width: 5 + Math.random() * 8,
      depth: 5 + Math.random() * 8,
      height: 3 + Math.random() * 5,
      rotationY: Math.random() * Math.PI,
    });
  }
  const crateBlocks = createBuildingBlocks({
    geometry: unitBox,
    material: darkMaterial,
    transforms: crates,
    castShadow: true,
    receiveShadow: true,
  });
  scene.add(crateBlocks.mesh);
  entries.push(crateBlocks);
  colliders.push(...createBuildingColliders(crates));

  // Glowing lip around the octagonal deck.
  const rimGeometry = new THREE.TorusGeometry(DECK_RADIUS - 2, 1.1, 6, 96);
  rimGeometry.rotateX(-Math.PI / 2);
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: '#a5f3fc',
    emissive: '#22d3ee',
    emissiveIntensity: 1.6,
    roughness: 0.35,
    metalness: 0.2,
  });
  const rim = new THREE.Mesh(rimGeometry, rimMaterial);
  rim.position.y = 0.05;
  scene.add(rim);
  entries.push({
    mesh: rim,
    dispose: () => {
      rimGeometry.dispose();
      rimMaterial.dispose();
    },
  });

  return { entries, colliders };
}

function createPlanetTexture() {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const ocean = ctx.createLinearGradient(0, 0, 0, height);
  ocean.addColorStop(0, '#0b2a4a');
  ocean.addColorStop(0.45, '#155e8a');
  ocean.addColorStop(0.7, '#1d7a96');
  ocean.addColorStop(1, '#0b2a4a');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, width, height);

  // Continents as soft overlapping blobs, kept away from the poles.
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * width;
    const y = height * 0.2 + Math.random() * height * 0.6;
    const r = 30 + Math.random() * 100;
    ctx.fillStyle = Math.random() > 0.4 ? '#3f6b3a' : '#7a6a45';
    ctx.globalAlpha = 0.55 + Math.random() * 0.3;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.35 + Math.random() * 0.4), Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cloud streaks.
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(240, 248, 255, 0.5)';
  for (let i = 0; i < 80; i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const length = 40 + Math.random() * 150;
    ctx.lineWidth = 2 + Math.random() * 5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * 0.5, y - 8, x + length, y + 2);
    ctx.stroke();
  }

  // Polar caps.
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = '#e8f4ff';
  ctx.beginPath();
  ctx.ellipse(width / 2, 0, width * 0.42, 42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(width / 2, height, width * 0.42, 42, 0, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createPlanet() {
  const texture = createPlanetTexture();
  const geometry = new THREE.SphereGeometry(115, 32, 24);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    fog: false,
  });
  const planet = new THREE.Mesh(geometry, material);
  planet.position.set(-180, 220, -520);
  planet.rotation.z = 0.18;
  planet.name = 'orbital-planet';

  const glowGeometry = new THREE.SphereGeometry(123, 24, 18);
  const glowMaterial = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.12,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const glow = new THREE.Mesh(glowGeometry, glowMaterial);
  planet.add(glow);

  return {
    mesh: planet,
    update: (delta) => {
      planet.rotation.y += delta * 0.006;
    },
    dispose: () => {
      geometry.dispose();
      texture.dispose();
      material.dispose();
      glowGeometry.dispose();
      glowMaterial.dispose();
    },
  };
}

function generateAtmosphere(scene) {
  const stars = createStarField();
  const planet = createPlanet();

  scene.add(stars.points);
  scene.add(planet.mesh);

  return {
    update: (delta, elapsed, playerPos) => {
      stars.update(delta, elapsed, playerPos);
      planet.update(delta);
    },
    dispose: () => {
      scene.remove(stars.points);
      stars.dispose();
      scene.remove(planet.mesh);
      planet.dispose();
    },
  };
}

function generateHazards() {
  return []; // no environmental hazards on the station deck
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
  ambienceTrackId: 'orbital-hum',
  arenaRadius: 360,
  dispose,
});
