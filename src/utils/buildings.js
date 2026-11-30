import * as THREE from 'three';

/**
 * Instanced box buildings with non-uniform footprints.
 *
 * transforms: Array<{
 *   x, y, z,          // y is the base (terrain) height
 *   width, depth,      // footprint
 *   height,
 *   rotationY?
 * }>
 *
 * The geometry must be a unit box translated so its origin sits at the base
 * (0, 0.5, 0) -> (0, 0, 0); instance scale then controls footprint and height.
 */
export function createBuildingBlocks({
  geometry,
  material,
  transforms,
  castShadow = true,
  receiveShadow = false,
}) {
  const count = transforms.length;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const t = transforms[i];
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.rotationY || 0, 0);
    dummy.scale.set(t.width, t.height, t.depth);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.frustumCulled = true;

  function dispose() {
    mesh.geometry.dispose();
    if (Array.isArray(mesh.material)) {
      mesh.material.forEach((m) => m.dispose());
    } else {
      mesh.material.dispose();
    }
  }

  return { mesh, dispose };
}

/**
 * Approximates each box with a vertical stack of collision spheres. The
 * physics and camera systems only understand spheres, and a single sphere
 * around a tower would block far too much airspace. Spheres are spaced so
 * the stack overlaps vertically with no gaps.
 */
export function createBuildingColliders(transforms) {
  const colliders = [];

  for (const t of transforms) {
    const radius = Math.max(2.5, Math.max(t.width, t.depth) * 0.6);
    const count = Math.max(1, Math.ceil(t.height / (radius * 1.4)));
    for (let i = 0; i < count; i++) {
      colliders.push({
        x: t.x,
        y: t.y + (t.height * (i + 0.5)) / count,
        z: t.z,
        radius,
      });
    }
  }

  return colliders;
}
