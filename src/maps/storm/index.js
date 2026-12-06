import * as THREE from 'three';
import { buildTerrain, scatterOnTerrain } from '../../utils/terrainBuilder.js';
import { createInstancedPropVariants } from '../../utils/instancedProps.js';
import { createTerrainMaterial } from '../../utils/terrainMaterial.js';
import { generateRockVariants } from '../../utils/rockVariants.js';
import { createParticleField, createCloudLayer, createLightningFlash } from '../../utils/atmosphere.js';
import { createMapModule } from '../types.js';

const ARENA_SIZE = 800;
const SPAWN_EXCLUSION = { x: 0, z: 0, radius: 55 };

// Storm Front is a raised, wind-scoured plateau with a weather-research array,
// not another canyon: no carver, no gorge, no buttes. The ridge across the
// north half gives one long exposed face; the basin south-west is the low
// ground where the rain pools.
const HARVESTERS = [
  { x: -150, z: -110, height: 88 },
  { x: 170, z: -35, height: 72 },
  { x: -40, z: 225, height: 78 },
];

const TURBINES = [
  { x: -270, z: 60, height: 52, blades: 3 },
  { x: 45, z: 130, height: 47, blades: 3 },
  { x: 270, z: 35, height: 57, blades: 2 }, // storm-snapped blade
  { x: -110, z: -230, height: 50, blades: 3 },
  { x: 140, z: -250, height: 54, blades: 3 },
  { x: 310, z: -140, height: 45, blades: 3 },
];

const RADAR = { x: 235, z: 170 };
const BUNKERS = [
  { x: -245, z: -10, rotation: 0.2 },
  { x: -40, z: -150, rotation: 1.2 },
  { x: 100, z: 55, rotation: -0.4 },
  { x: 235, z: 25, rotation: 0.7 },
  { x: -150, z: 190, rotation: 2.0 },
];

// 0 inside the spawn pad, 1 past 105 m. The plateau relief is multiplied by
// this mask so the drone always starts on the (0, 0) pad rather than inside a
// 40 m ridge.
function spawnMask(x, z) {
  const distance = Math.hypot(x, z);
  return Math.min(1, Math.max(0, (distance - 55) / 50));
}

function stormRelief(x, z) {
  const ridge = 44 * Math.exp(-((z + 30) ** 2) / (2 * 100 ** 2));
  const saddle =
    -15 *
    Math.exp(-((x - 140) ** 2) / (2 * 60 ** 2)) *
    Math.exp(-((z + 30) ** 2) / (2 * 90 ** 2));
  const basin = -11 * Math.exp(-(((x + 210) ** 2) + ((z - 190) ** 2)) / (2 * 120 ** 2));
  return ridge + saddle + basin;
}

function shapedHeight(x, z, baseHeight) {
  const mask = spawnMask(x, z);
  return (baseHeight + stormRelief(x, z)) * mask;
}

function generateTerrain(scene) {
  const material = createTerrainMaterial('rock', {
    seed: 7171,
    repeat: 30,
    triplanar: true,
    roughnessBase: 0.74,
    metalness: 0.05,
    splatType: 'dirt',
    splatRepeat: 20,
    macroTint: '#33403c',
    macroAmount: 0.42,
    strata: { tint: '#55636a', frequency: 0.5, amount: 0.14 },
    cloudShadow: 0.45,
  });

  const { mesh, getHeightAt, noise2D } = buildTerrain({
    width: ARENA_SIZE,
    depth: ARENA_SIZE,
    segments: 220,
    seed: 8181,
    heightParams: {
      scale: 0.0042,
      octaves: 4,
      persistence: 0.5,
      lacunarity: 2.15,
      amplitude: 10,
      offset: 0,
    },
    material,
    carve: shapedHeight,
    slopeColors: {
      flatColor: [62, 78, 70],      // rain-soaked moss and plateau turf
      steepColor: [42, 48, 54],     // exposed storm-dark rock
      slopeStart: 0.86,
      slopeEnd: 0.58,
    },
  });

  scene.add(mesh);
  return { mesh, getHeightAt, noise2D };
}

// One group owns every built structure so it can be disposed with the map.
// All materials are created here, before applyCsmToScene, so CSM patches them.
function createWeatherArray(scene, getHeightAt) {
  const group = new THREE.Group();
  group.name = 'storm-weather-array';

  const materials = {
    steel: new THREE.MeshStandardMaterial({
      color: '#46515d', metalness: 0.72, roughness: 0.34,
    }),
    light: new THREE.MeshStandardMaterial({
      color: '#8a97a4', metalness: 0.55, roughness: 0.4,
    }),
    concrete: new THREE.MeshStandardMaterial({
      color: '#5b6265', roughness: 0.92, metalness: 0.04,
    }),
    glow: new THREE.MeshStandardMaterial({
      color: '#9fe8ff', emissive: '#38bdf8', emissiveIntensity: 2.4, roughness: 0.3,
    }),
    warning: new THREE.MeshStandardMaterial({
      color: '#ffd08a', emissive: '#f59e0b', emissiveIntensity: 1.6, roughness: 0.4,
    }),
    dish: new THREE.MeshStandardMaterial({
      color: '#aab6c2', metalness: 0.6, roughness: 0.35, side: THREE.DoubleSide,
    }),
  };

  const geometries = {
    mast: new THREE.CylinderGeometry(0.55, 1.6, 1, 8),
    arm: new THREE.BoxGeometry(11, 0.4, 0.4),
    ring: new THREE.TorusGeometry(2.6, 0.14, 6, 20),
    orb: new THREE.SphereGeometry(1.15, 14, 10),
    pad: new THREE.CylinderGeometry(7.5, 8.5, 3, 12),
    tower: new THREE.CylinderGeometry(0.7, 1.7, 1, 8),
    nacelle: new THREE.BoxGeometry(3, 2.2, 4.4),
    hub: new THREE.SphereGeometry(1.1, 10, 8),
    blade: new THREE.BoxGeometry(0.7, 19, 1.1),
    turbinePad: new THREE.CylinderGeometry(4.5, 5, 1.5, 10),
    pedestal: new THREE.CylinderGeometry(2.2, 3.2, 1, 10),
    dish: new THREE.CylinderGeometry(14, 3, 4.5, 20, 1, true),
    feed: new THREE.CylinderGeometry(0.18, 0.18, 8, 6),
    bunker: new THREE.BoxGeometry(16, 5.6, 10),
    door: new THREE.BoxGeometry(4.4, 3.4, 0.4),
    antenna: new THREE.CylinderGeometry(0.12, 0.12, 7, 5),
  };

  const colliders = [];
  const exclusionZones = [];

  const add = (geometry, material, parent = group) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // --- Lightning harvesters: three exposed masts with glowing rings ---------
  for (const spot of HARVESTERS) {
    const baseY = getHeightAt(spot.x, spot.z);

    const pad = add(geometries.pad, materials.concrete);
    pad.position.set(spot.x, baseY + 1.4, spot.z);

    const mast = add(geometries.mast, materials.steel);
    mast.scale.y = spot.height;
    mast.position.set(spot.x, baseY + spot.height / 2, spot.z);

    for (let level = 0; level < 3; level++) {
      const arm = add(geometries.arm, materials.light);
      arm.position.set(spot.x, baseY + spot.height * (0.62 + level * 0.15), spot.z);
      arm.rotation.y = level * (Math.PI / 3);
    }

    for (let i = 0; i < 3; i++) {
      const ring = add(geometries.ring, materials.glow);
      ring.position.set(spot.x, baseY + spot.height - 2 - i * 2.4, spot.z);
      ring.rotation.x = Math.PI / 2;
    }

    const orb = add(geometries.orb, materials.glow);
    orb.position.set(spot.x, baseY + spot.height + 1.2, spot.z);

    colliders.push({ x: spot.x, y: baseY + 1.4, z: spot.z, radius: 8 });
    for (let i = 0; i < 10; i++) {
      const t = (i + 0.5) / 10;
      colliders.push({
        x: spot.x,
        y: baseY + t * spot.height,
        z: spot.z,
        radius: THREE.MathUtils.lerp(2.1, 1.0, t),
      });
    }
    exclusionZones.push({ x: spot.x, z: spot.z, radius: 22 });
  }

  // --- Wind turbines: static rotors, one with a missing blade ---------------
  for (const spot of TURBINES) {
    const baseY = getHeightAt(spot.x, spot.z);
    const turbine = new THREE.Group();
    turbine.position.set(spot.x, baseY, spot.z);
    turbine.rotation.y = (spot.x + spot.z) * 0.013;
    group.add(turbine);

    const pad = add(geometries.turbinePad, materials.concrete, turbine);
    pad.position.y = 0.7;

    const tower = add(geometries.tower, materials.light, turbine);
    tower.scale.y = spot.height;
    tower.position.y = spot.height / 2;

    const nacelle = add(geometries.nacelle, materials.steel, turbine);
    nacelle.position.set(0, spot.height, 0.6);

    const hub = add(geometries.hub, materials.warning, turbine);
    hub.position.set(0, spot.height, 2.8);

    // Blades pivot from the hub, not from their centre, so each one is a
    // single spoke rather than a double-ended bar.
    for (let i = 0; i < spot.blades; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(0, spot.height, 2.8);
      pivot.rotation.z = i * ((Math.PI * 2) / spot.blades) + 0.35;
      const blade = add(geometries.blade, materials.light, pivot);
      blade.position.y = 9.5;
      turbine.add(pivot);
    }

    colliders.push({ x: spot.x, y: baseY + 0.7, z: spot.z, radius: 5 });
    for (let i = 0; i < 9; i++) {
      const t = (i + 0.5) / 9;
      colliders.push({
        x: spot.x,
        y: baseY + t * spot.height,
        z: spot.z,
        radius: THREE.MathUtils.lerp(1.9, 1.1, t),
      });
    }
    colliders.push({ x: spot.x, y: baseY + spot.height, z: spot.z, radius: 2.7 });
    exclusionZones.push({ x: spot.x, z: spot.z, radius: 12 });
  }

  // --- Radar dish: the array's receiving station ---------------------------
  {
    const baseY = getHeightAt(RADAR.x, RADAR.z);
    const pedestal = add(geometries.pedestal, materials.concrete);
    pedestal.scale.y = 10;
    pedestal.position.set(RADAR.x, baseY + 5, RADAR.z);

    const dish = add(geometries.dish, materials.dish);
    dish.position.set(RADAR.x, baseY + 17, RADAR.z);
    dish.rotation.x = Math.PI * 0.32;
    dish.rotation.z = 0.2;

    const feed = add(geometries.feed, materials.warning);
    feed.position.set(RADAR.x, baseY + 21, RADAR.z + 1);
    feed.rotation.x = Math.PI * 0.32;

    colliders.push({ x: RADAR.x, y: baseY + 3, z: RADAR.z, radius: 4 });
    colliders.push({ x: RADAR.x, y: baseY + 8, z: RADAR.z, radius: 3.4 });
    colliders.push({ x: RADAR.x, y: baseY + 17, z: RADAR.z, radius: 6.5 });
    exclusionZones.push({ x: RADAR.x, z: RADAR.z, radius: 28 });
  }

  // --- Storm bunkers: low concrete cover with a blast door -----------------
  for (const spot of BUNKERS) {
    const baseY = getHeightAt(spot.x, spot.z);
    const bunker = new THREE.Group();
    bunker.position.set(spot.x, baseY, spot.z);
    bunker.rotation.y = spot.rotation;
    group.add(bunker);

    const shell = add(geometries.bunker, materials.concrete, bunker);
    shell.position.y = 2.8;

    const door = add(geometries.door, materials.steel, bunker);
    door.position.set(0, 1.5, 5.05);

    const antenna = add(geometries.antenna, materials.warning, bunker);
    antenna.position.set(6, 8.2, 0);

    for (let i = -1; i <= 1; i++) {
      colliders.push({
        x: spot.x + Math.cos(spot.rotation) * i * 5,
        y: baseY + 2.8,
        z: spot.z - Math.sin(spot.rotation) * i * 5,
        radius: 4.6,
      });
    }
    exclusionZones.push({ x: spot.x, z: spot.z, radius: 17 });
  }

  scene.add(group);

  const dispose = () => {
    const seen = new Set();
    group.traverse((object) => {
      if (object.isMesh) seen.add(object.geometry);
    });
    seen.forEach((geometry) => geometry.dispose());
    Object.values(materials).forEach((material) => material.dispose());
  };

  return { entries: [{ mesh: group, dispose }], colliders, exclusionZones };
}

function generateProps(scene, THREE_, getHeightAt, noise2D) {
  const entries = [];
  const colliders = [];

  const array = createWeatherArray(scene, getHeightAt);
  entries.push(...array.entries);
  colliders.push(...array.colliders);

  const exclusionZones = [SPAWN_EXCLUSION, ...array.exclusionZones];

  // Rounded crags: fewer than Canyon's rim field, scattered across the plateau.
  const rockVariants = generateRockVariants({ count: 7, seed: 481, detail: 1, jaggedness: 0.55 });
  const rockMaterial = createTerrainMaterial('rock', {
    seed: 909, repeat: 2, roughnessBase: 0.82, vertexColors: false,
  });

  const rockTransforms = scatterOnTerrain({
    count: 190,
    width: ARENA_SIZE - 30,
    depth: ARENA_SIZE - 30,
    getHeightAt,
    minScale: 2,
    maxScale: 8,
    exclusionZones,
    densityNoise: { noise2D, scale: 0.012, threshold: -0.3 },
  }).map((t) => ({ ...t, y: t.y + t.scale * 0.6 }));

  const crags = createInstancedPropVariants({
    geometries: rockVariants,
    material: rockMaterial,
    transforms: rockTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  crags.forEach((entry) => scene.add(entry.mesh));
  entries.push(...crags);

  rockTransforms.forEach((t) => {
    colliders.push({ x: t.x, y: t.y, z: t.z, radius: t.scale * 0.85 });
  });

  // Shattered slabs: squashed rock variants that read as wind-sheared strata
  // around the array, not another field of boulders.
  const slabVariants = generateRockVariants({ count: 3, seed: 3321, detail: 1, jaggedness: 0.35 });
  slabVariants.forEach((geometry) => geometry.scale(2.1, 0.32, 1.35));
  const slabMaterial = createTerrainMaterial('rock', {
    seed: 614, repeat: 3, roughnessBase: 0.86, vertexColors: false,
  });

  const slabTransforms = scatterOnTerrain({
    count: 85,
    width: ARENA_SIZE - 60,
    depth: ARENA_SIZE - 60,
    getHeightAt,
    minScale: 2,
    maxScale: 5,
    exclusionZones,
  }).map((t) => ({ ...t, y: t.y + t.scale * 0.1 }));

  const slabs = createInstancedPropVariants({
    geometries: slabVariants,
    material: slabMaterial,
    transforms: slabTransforms,
    castShadow: true,
    receiveShadow: true,
  });
  slabs.forEach((entry) => scene.add(entry.mesh));
  entries.push(...slabs);

  slabTransforms.forEach((t) => {
    colliders.push({ x: t.x, y: t.y, z: t.z, radius: t.scale * 1.8 });
  });

  return { entries, colliders };
}

// Storm weather belongs to the map: heavy rain, a low cloud deck and lightning
// with an exposure flash. App reads the optional `flash` value from the module.
function generateAtmosphere(scene) {
  const rain = createParticleField({ type: 'rain', color: '#c3d8e4', count: 2200, size: 9 });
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
