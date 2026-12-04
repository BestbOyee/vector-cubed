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

/**
 * Wind deflection for instanced foliage. Patches a canopy material's vertex
 * shader so the upper vertices sway with a slow two-axis wave and get pushed
 * away from a nearby fast-moving drone. The push is computed in world space and
 * projected back onto the instance's own axes, so a gust blows the same way for
 * every tree instead of following each instance's random Y rotation.
 *
 * Returns the shared uniform objects; update them once per frame with
 * `updateFloraWind`. Opt-in per map, disposed with the material.
 */
export function applyFloraWind(material, { height = 8.0, strength = 0.55, radius = 24 } = {}) {
  const uniforms = {
    uWindTime: { value: 0 },
    uWindDrone: { value: new THREE.Vector3() },
    uWindDroneVel: { value: new THREE.Vector3() },
    uWindStrength: { value: strength },
    uWindHeight: { value: height },
    uWindRadius: { value: radius },
  };

  const previousCompile = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWindTime;
uniform vec3 uWindDrone;
uniform vec3 uWindDroneVel;
uniform float uWindStrength;
uniform float uWindHeight;
uniform float uWindRadius;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  vec3 instOrigin = instanceMatrix[3].xyz;
  vec3 axisX = normalize( instanceMatrix[0].xyz );
  vec3 axisZ = normalize( instanceMatrix[2].xyz );
  float h = clamp( transformed.y / uWindHeight, 0.0, 1.0 );
  float phase = instOrigin.x * 0.13 + instOrigin.z * 0.11;
  vec2 sway = vec2(
    sin( uWindTime * 1.25 + phase ),
    cos( uWindTime * 1.05 + phase * 1.4 )
  ) * 0.16 * h * uWindStrength;

  vec2 away = instOrigin.xz - uWindDrone.xz;
  float dist = length( away );
  float near = 1.0 - smoothstep( uWindRadius * 0.3, uWindRadius, dist );
  float gust = near * clamp( length( uWindDroneVel ) / 16.0, 0.0, 1.0 );
  vec2 push = sway + normalize( away + vec2( 1e-4 ) ) * gust * 1.3 * h;

  transformed.x += dot( push, axisX.xz );
  transformed.z += dot( push, axisZ.xz );
}`
      );
    if (previousCompile) previousCompile.call(this, shader, renderer);
  };

  return uniforms;
}

export function updateFloraWind(uniforms, elapsed, dronePos, droneVelocity) {
  uniforms.uWindTime.value = elapsed;
  if (dronePos) uniforms.uWindDrone.value.copy(dronePos);
  if (droneVelocity) uniforms.uWindDroneVel.value.copy(droneVelocity);
}
