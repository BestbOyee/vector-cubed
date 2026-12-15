import * as THREE from 'three';
import { createNoise2D, sampleHeight } from './noise.js';
import { applySlopeVertexColors } from './terrainMaterial.js';

// Axis coordinates for the heightfield: a dense uniform grid over the play
// square (±half) plus coarser rows that extend out into the horizon. The same
// noise/carve height is used everywhere, so there is no seam where the play
// square ends.
function buildAxis(half, segments, outer, rimSteps) {
  const coords = [];
  const step = (half * 2) / segments;
  for (let i = 0; i <= segments; i++) coords.push(-half + i * step);
  if (outer > 0) {
    const head = [];
    for (let k = rimSteps; k >= 1; k--) {
      const t = k / rimSteps;
      head.push(-half - outer * t * t);
    }
    coords.unshift(...head);
    for (let k = 1; k <= rimSteps; k++) {
      const t = k / rimSteps;
      coords.push(half + outer * t * t);
    }
  }
  return coords;
}

export function buildTerrain({
  width = 800,
  depth = 800,
  segments = 200,
  seed = 1337,
  heightParams = {},
  material,
  slopeColors = null,
  carve = null, // optional (x, z, baseHeight) => finalHeight, for canyons/trenches/valleys
  outerExtent = 950, // metres of outer ground built past the play square
  rimStart = null, // radius where the outer rim starts to rise (default: edge + 24 m)
  rimWidth = 360, // metres for the rim to reach full height
  rimHeight = 200, // tallest noise peak of the enclosing rim, in metres
} = {}) {
  const noise2D = createNoise2D(seed);
  const halfW = width / 2;
  const halfD = depth / 2;
  const half = Math.max(halfW, halfD);
  const rimFrom = rimStart ?? half + 24;

  // The rim turns the map edge into a ring of mountains. It starts just
  // outside the play square, so the arena reads as a valley and the straight
  // cut of the old square heightfield is never on the horizon. The square
  // fade keeps the play square itself untouched: scattered props sit at
  // getHeightAt and must never be buried by the lift. Only the mesh gets the
  // lift, and getHeightAt stays the gameplay ground inside the wall.
  function rimLift(x, z) {
    if (outerExtent <= 0) return 0;
    const edge = Math.max(Math.abs(x), Math.abs(z));
    if (edge <= half) return 0;
    const r = Math.hypot(x, z);
    if (r <= rimFrom) return 0;
    const u = Math.min(1, (r - rimFrom) / rimWidth);
    const rise = u * u * (3 - 2 * u);
    const fade = Math.min(1, (edge - half) / 70);
    const squareFade = fade * fade * (3 - 2 * fade);
    const larger = noise2D(x * 0.0032 + 31, z * 0.0032 + 17);
    const mid = noise2D(x * 0.0075 - 11, z * 0.0075 + 43);
    const ridgeN = noise2D(x * 0.011 + 5, z * 0.011 - 7);
    const ridge = 1 - Math.abs(ridgeN);
    const shape = 0.24 + 0.76 * (0.5 + 0.5 * larger);
    const detail = 0.68 + 0.32 * ridge;
    // Keep ridges growing farther out so high flight still meets a skyline.
    const beyond = 1 + 0.4 * Math.min(1, Math.max(0, (r - rimFrom - rimWidth) / 550));
    return squareFade * rise * beyond * (rimHeight * shape * (detail + 0.18 * mid));
  }

  // The rim is sampled by 36 rows per side out to outerExtent: 10–35 m near the
  // play edge and 45–55 m out at the far hills, so the crests stay crisp and do
  // not alias when the camera swings around.
  const xs = buildAxis(halfW, segments, outerExtent, 36);
  const zs = buildAxis(halfD, segments, outerExtent, 36);
  const nx = xs.length;
  const nz = zs.length;
  const positions = new Float32Array(nx * nz * 3);
  const uvs = new Float32Array(nx * nz * 2);
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  const uSpan = xs[nx - 1] - xs[0];
  const vSpan = zs[nz - 1] - zs[0];

  let p = 0;
  let uv = 0;
  for (let iz = 0; iz < nz; iz++) {
    const z = zs[iz];
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix];
      let y = sampleHeight(noise2D, x, z, heightParams);
      if (carve) y = carve(x, z, y);
      y += rimLift(x, z);
      positions[p++] = x;
      positions[p++] = y;
      positions[p++] = z;
      uvs[uv++] = (x - xs[0]) / uSpan;
      uvs[uv++] = 1 - (z - zs[0]) / vSpan;
    }
  }

  let q = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      // Counter-clockwise viewed from above (+Y) so the winding matches the
      // old rotated PlaneGeometry.
      indices[q++] = a;
      indices[q++] = c;
      indices[q++] = b;
      indices[q++] = b;
      indices[q++] = c;
      indices[q++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  if (slopeColors) {
    applySlopeVertexColors(geometry, slopeColors);
  }

  const mesh = new THREE.Mesh(
    geometry,
    material || new THREE.MeshStandardMaterial({ color: 0x556644, roughness: 1 })
  );
  mesh.receiveShadow = true;

  function getHeightAt(x, z) {
    let y = sampleHeight(noise2D, x, z, heightParams);
    if (carve) y = carve(x, z, y);
    return y;
  }

  return { mesh, getHeightAt, noise2D };
}

export function scatterOnTerrain({
  count = 200,
  width = 800,
  depth = 800,
  getHeightAt,
  minY = -Infinity,
  maxY = Infinity,
  minScale = 0.8,
  maxScale = 1.3,
  exclusionZones = [],
  densityNoise = null, // optional: { noise2D, scale, threshold }
} = {}) {
  const transforms = [];
  let attempts = 0;
  const maxAttempts = count * 40;

  while (transforms.length < count && attempts < maxAttempts) {
    attempts++;
    const x = (Math.random() - 0.5) * width;
    const z = (Math.random() - 0.5) * depth;

    if (densityNoise) {
      const d = densityNoise.noise2D(x * densityNoise.scale, z * densityNoise.scale);
      if (d < densityNoise.threshold) continue;
    }

    const y = getHeightAt(x, z);
    if (y < minY || y > maxY) continue;

    const blocked = exclusionZones.some(zone => {
      const dx = x - zone.x;
      const dz = z - zone.z;
      return Math.sqrt(dx * dx + dz * dz) < zone.radius;
    });
    if (blocked) continue;

    transforms.push({
      x, y, z,
      rotationY: Math.random() * Math.PI * 2,
      scale: minScale + Math.random() * (maxScale - minScale),
    });
  }

  return transforms;
}