import * as THREE from 'three';
import { createInstancedProps, createInstancedPropVariants } from './instancedProps.js';

// Shared tree proportions. The offsets are baked into the base geometries so a
// single uniform instance scale grows trunk, canopy and collider together.
const TRUNK_HEIGHT = 4;
const TRUNK_CENTER = TRUNK_HEIGHT / 2;
const CANOPY_BASE = 2.8;
const CANOPY_HEIGHT = 4.8;
const CANOPY_CENTER = CANOPY_BASE + CANOPY_HEIGHT / 2;

export function createTreeGeometries({ canopyVariants = 3 } = {}) {
  const trunk = new THREE.CylinderGeometry(0.35, 0.55, TRUNK_HEIGHT, 6);
  trunk.translate(0, TRUNK_CENTER, 0);

  const canopies = [];
  for (let i = 0; i < canopyVariants; i++) {
    const radius = 1.8 + i * 0.4;
    const canopy = new THREE.ConeGeometry(radius, CANOPY_HEIGHT, 7);
    canopy.translate(0, CANOPY_CENTER, 0);
    canopies.push(canopy);
  }

  return { trunk, canopies };
}

// Returns [{ mesh, dispose }] ready for scene.add() / map-module disposal.
export function createTreeProps({
  transforms,
  geometries,
  barkMaterial,
  canopyMaterial,
  castShadow = true,
}) {
  const trunk = createInstancedProps({
    geometry: geometries.trunk,
    material: barkMaterial,
    transforms,
    castShadow,
    receiveShadow: true,
  });

  const canopies = createInstancedPropVariants({
    geometries: geometries.canopies,
    material: canopyMaterial,
    transforms,
    castShadow,
    receiveShadow: false,
  });

  return [trunk, ...canopies];
}

// Two spheres per tree: a thin one around the trunk and a broad one around the
// canopy, so both low and high flight can hit a tree.
export function createTreeColliders(transforms) {
  const colliders = [];
  for (const t of transforms) {
    colliders.push({
      x: t.x,
      y: t.y + TRUNK_CENTER * t.scale,
      z: t.z,
      radius: 0.8 * t.scale,
    });
    colliders.push({
      x: t.x,
      y: t.y + CANOPY_CENTER * t.scale,
      z: t.z,
      radius: 2.7 * t.scale,
    });
  }
  return colliders;
}
