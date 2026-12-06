/**
 * Broadphase for the world-space prop collider spheres.
 *
 * Colliders are inserted into every XZ cell their sphere footprint overlaps,
 * so a query only has to visit the cells under its own footprint. The hash is
 * built once per world (map rebuild), never per frame.
 *
 * Queries fill a caller-owned array with collider indices and dedupe with a
 * stamp per collider, because a sphere that spans several cells is stored in
 * all of them. Keep one array per system and reuse it: the hot paths
 * (drone collision, camera ray, bolt sweep, AI steering) must not allocate.
 *
 * The grid is deliberately XZ-only. Every collision test that consumes these
 * spheres is radial in 3D, and a sphere whose 3D test can pass always has
 * overlapping XZ extents with the query, so the broadphase cannot miss.
 */

const DEFAULT_CELL_SIZE = 16;

export function createColliderGrid(colliders, { cellSize = DEFAULT_CELL_SIZE } = {}) {
  const cells = new Map();
  const stamp = new Int32Array(colliders.length);
  let queryId = 0;

  const cellKey = (ix, iz) => `${ix},${iz}`;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const radius = c.radius ?? 0;
    const minIx = Math.floor((c.x - radius) / cellSize);
    const maxIx = Math.floor((c.x + radius) / cellSize);
    const minIz = Math.floor((c.z - radius) / cellSize);
    const maxIz = Math.floor((c.z + radius) / cellSize);
    for (let ix = minIx; ix <= maxIx; ix++) {
      for (let iz = minIz; iz <= maxIz; iz++) {
        const key = cellKey(ix, iz);
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(i);
      }
    }
  }

  function beginQuery() {
    // The stamp is an int32; resetting it once every ~2 billion queries is a
    // non-event, but it keeps long sessions from wrapping into false hits.
    if (queryId >= 2147483647) {
      stamp.fill(0);
      queryId = 0;
    }
    queryId += 1;
    return queryId;
  }

  function queryBox(minX, maxX, minZ, maxZ, out) {
    out.length = 0;
    const id = beginQuery();
    const minIx = Math.floor(minX / cellSize);
    const maxIx = Math.floor(maxX / cellSize);
    const minIz = Math.floor(minZ / cellSize);
    const maxIz = Math.floor(maxZ / cellSize);

    for (let ix = minIx; ix <= maxIx; ix++) {
      for (let iz = minIz; iz <= maxIz; iz++) {
        const bucket = cells.get(cellKey(ix, iz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const index = bucket[k];
          if (stamp[index] === id) continue;
          stamp[index] = id;
          out.push(index);
        }
      }
    }
    return out.length;
  }

  /** Indices of every collider whose XZ footprint can reach a circle. */
  function queryNear(x, z, radius, out) {
    return queryBox(x - radius, x + radius, z - radius, z + radius, out);
  }

  /** Indices of every collider that can reach an XZ segment, expanded by `radius`. */
  function querySegment(ax, az, bx, bz, radius, out) {
    return queryBox(
      Math.min(ax, bx) - radius,
      Math.max(ax, bx) + radius,
      Math.min(az, bz) - radius,
      Math.max(az, bz) + radius,
      out
    );
  }

  return {
    cellSize,
    colliderCount: colliders.length,
    queryNear,
    querySegment,
  };
}
