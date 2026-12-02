import * as THREE from 'three';

/**
 * Player-centred ground clutter.
 *
 * A fixed instance pool (tufts, pebbles, snow drifts, obsidian shards) that is
 * wrapped into a square around the drone and snapped to `getHeightAt`, so the
 * ground looks densely packed when skimming or landing without paying for
 * debris across the whole 800 m arena. Instances only re-snap after the drone
 * has drifted a couple of metres, and the whole group is one draw call.
 *
 * Purely decorative: no colliders, no gameplay effect, no external assets.
 */

const WRAP_SIZE = 72;
// A re-snap costs ~0.5 ms for 1 400 instances, so it is only paid every few
// metres of travel rather than every frame.
const RESNAP_DISTANCE = 3;
const GROUND_SINK = 0.05;

// Per-biome look. Palettes are kept here rather than in every map entry so a
// map only has to name its clutter kind.
const KINDS = {
  tuft: {
    geometry: () => new THREE.ConeGeometry(0.24, 0.95, 4, 1, true),
    scale: [0.6, 1.3],
    palette: ['#2f5a25', '#7d9f4e'],
  },
  pebble: {
    geometry: () => new THREE.IcosahedronGeometry(0.16, 0),
    scale: [0.6, 1.9],
    palette: ['#6b4a30', '#9a7450'],
  },
  drift: {
    geometry: () => new THREE.SphereGeometry(0.34, 6, 4),
    scale: [0.8, 1.8],
    palette: ['#dbe9f2', '#f4fbff'],
  },
  shard: {
    geometry: () => new THREE.TetrahedronGeometry(0.2),
    scale: [0.6, 2.0],
    palette: ['#1d1517', '#3a2a2c'],
  },
};

function seededRandom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {object} options
 * @param {(x:number,z:number)=>number} options.getHeightAt analytic terrain sampler
 * @param {'tuft'|'pebble'|'drift'|'shard'} options.kind
 * @param {number} [options.count]
 * @param {number} [options.seed]
 */
export function createGroundClutter({
  getHeightAt,
  kind = 'tuft',
  count = 2400,
  seed = 17,
}) {
  const config = KINDS[kind] ?? KINDS.tuft;
  const half = WRAP_SIZE / 2;
  const rand = seededRandom(seed);
  const palette = config.palette.map((hex) => new THREE.Color(hex));

  const geometry = config.geometry();
  const material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.95,
    metalness: 0,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'ground-clutter';
  mesh.frustumCulled = false; // it follows the player every frame
  mesh.castShadow = false;
  mesh.receiveShadow = true;

  const offsets = new Array(count);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // Clump instances around shared centres: evenly scattered dots read as noise
  // on a hillside, five-blade patches read as ground cover.
  const CLUMP = 5;
  const clumpCenters = Array.from({ length: Math.ceil(count / CLUMP) }, () => ({
    x: (rand() - 0.5) * WRAP_SIZE,
    z: (rand() - 0.5) * WRAP_SIZE,
  }));

  for (let i = 0; i < count; i++) {
    const center = clumpCenters[Math.floor(i / CLUMP)];
    offsets[i] = {
      x: center.x + (rand() - 0.5) * 2.2,
      z: center.z + (rand() - 0.5) * 2.2,
      yaw: rand() * Math.PI * 2,
      sx: config.scale[0] + rand() * (config.scale[1] - config.scale[0]),
      sy: config.scale[0] + rand() * (config.scale[1] - config.scale[0]),
      sz: config.scale[0] + rand() * (config.scale[1] - config.scale[0]),
      tint: rand(),
    };
    const base = palette[0].clone().lerp(palette[1], offsets[i].tint);
    mesh.setColorAt(i, tint.copy(base));
  }
  mesh.instanceColor.needsUpdate = true;

  let lastX = Infinity;
  let lastZ = Infinity;

  function update(playerPos) {
    if (
      Math.abs(playerPos.x - lastX) < RESNAP_DISTANCE &&
      Math.abs(playerPos.z - lastZ) < RESNAP_DISTANCE
    ) {
      return;
    }
    lastX = playerPos.x;
    lastZ = playerPos.z;

    for (let i = 0; i < count; i++) {
      const offset = offsets[i];
      // Wrap each instance into the square around the player; the jump is a
      // multiple of the wrap size, so it always lands on different ground.
      const relX = (((offset.x - playerPos.x + half) % WRAP_SIZE) + WRAP_SIZE) % WRAP_SIZE - half;
      const relZ = (((offset.z - playerPos.z + half) % WRAP_SIZE) + WRAP_SIZE) % WRAP_SIZE - half;
      const x = playerPos.x + relX;
      const z = playerPos.z + relZ;

      // Fade instances out toward the wrap edge, otherwise the pool ends in a
      // hard square of detail that is very visible from the air.
      const edge = Math.max(Math.abs(relX), Math.abs(relZ)) / half;
      const fade = 1 - THREE.MathUtils.smoothstep(edge, 0.78, 1.0);

      dummy.position.set(x, getHeightAt(x, z) - GROUND_SINK, z);
      dummy.rotation.set(0, offset.yaw, 0);
      dummy.scale.set(
        offset.sx * fade + 0.0001,
        offset.sy * fade + 0.0001,
        offset.sz * fade + 0.0001
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, update, dispose };
}
