/**
 * Time trial: a fixed course of glowing gates around one arena.
 *
 * The course is data (`planRaceGates`) plus a thin mesh layer
 * (`createRaceCourse`). Placement is seeded from the arena id, so every pilot
 * flies the same ten gates and a best time means something. Gates face the next
 * gate in the loop, and a pass only counts when the hull crosses the gate plane
 * in that direction, inside the ring.
 */
import * as THREE from 'three';
import { hashSeed } from '../utils/hashSeed';

export const RACE_GATE_COUNT = 10;
export const RACE_GATE_RADIUS = 11;
export const RACE_REWARD = 420;

const GATE_TUBE = 0.5;
const MIN_ALTITUDE = 32;
const MAX_ALTITUDE = 96;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Ten gates on a rough circle inside the arena, each held clear of the terrain
 * and aimed at its successor. Pure: no scene, no clock, so a test can check a
 * course without a renderer.
 */
export function planRaceGates({ mapId, groundHeight, arenaRadius = 390, count = RACE_GATE_COUNT }) {
  const random = mulberry32(hashSeed(`race:${mapId}`));
  const start = random() * Math.PI * 2;
  const placed = [];
  for (let i = 0; i < count; i += 1) {
    const angle = start + (i / count) * Math.PI * 2 + (random() - 0.5) * 0.3;
    const radius = arenaRadius * (0.44 + random() * 0.26);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const ground = typeof groundHeight === 'function' ? groundHeight(x, z) : 0;
    const y = ground + MIN_ALTITUDE + random() * (MAX_ALTITUDE - MIN_ALTITUDE);
    placed.push({ x, y, z });
  }
  return placed.map((gate, index) => {
    const next = placed[(index + 1) % placed.length];
    return { ...gate, yaw: Math.atan2(next.x - gate.x, next.z - gate.z) };
  });
}

/**
 * Build the gates into the scene and test the next one every frame.
 *
 * The active gate is bright and pulses, and a light column marks it from across
 * the arena so a pilot can find gate one without a HUD bearing.
 */
export function createRaceCourse(scene, gates, { onPass = null } = {}) {
  const group = new THREE.Group();
  group.name = 'race-course';
  const geometry = new THREE.TorusGeometry(RACE_GATE_RADIUS, GATE_TUBE, 8, 44);
  const activeMaterial = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    transparent: true,
    opacity: 0.95,
    toneMapped: false,
  });
  const idleMaterial = new THREE.MeshBasicMaterial({
    color: '#0e7490',
    transparent: true,
    opacity: 0.32,
    toneMapped: false,
  });
  const beamGeometry = new THREE.CylinderGeometry(0.45, 0.45, 260, 6, 1, true);
  const beamMaterial = new THREE.MeshBasicMaterial({
    color: '#67e8f9',
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.renderOrder = 2;

  const meshes = gates.map((gate, index) => {
    const mesh = new THREE.Mesh(geometry, index === 0 ? activeMaterial : idleMaterial);
    mesh.position.set(gate.x, gate.y, gate.z);
    mesh.rotation.y = gate.yaw;
    mesh.renderOrder = 3;
    group.add(mesh);
    return mesh;
  });
  group.add(beam);
  scene.add(group);

  let next = 0;
  let previousSide = 0;
  let elapsed = 0;
  let finished = false;
  const splits = [];

  function placeBeam() {
    const gate = gates[next];
    if (!gate) {
      beam.visible = false;
      return;
    }
    beam.visible = true;
    beam.position.set(gate.x, gate.y + 130, gate.z);
  }
  placeBeam();

  function pass(index, at) {
    meshes[index].material = idleMaterial;
    splits.push(Math.round(at * 100) / 100);
    next += 1;
    if (next >= gates.length) {
      finished = true;
      beam.visible = false;
    } else {
      meshes[next].material = activeMaterial;
      placeBeam();
      // The new gate starts a fresh plane test; the old signed distance means
      // nothing for it.
      previousSide = 0;
    }
    onPass?.(index, at, finished);
  }

  return {
    group,
    get next() {
      return next;
    },
    get total() {
      return gates.length;
    },
    get finished() {
      return finished;
    },
    get splits() {
      return splits;
    },
    get gates() {
      return gates;
    },
    /** Returns true on the frame the active gate was cleared. */
    update(delta, position) {
      elapsed += delta;
      const active = meshes[Math.min(next, meshes.length - 1)];
      if (active) {
        const pulse = 1 + Math.sin(elapsed * 3.4) * 0.035;
        active.scale.setScalar(pulse);
        beamMaterial.opacity = 0.12 + 0.06 * (0.5 + 0.5 * Math.sin(elapsed * 2.1));
      }
      if (finished || !position || !gates[next]) return false;

      const gate = gates[next];
      const nx = Math.sin(gate.yaw);
      const nz = Math.cos(gate.yaw);
      const dx = position.x - gate.x;
      const dy = position.y - gate.y;
      const dz = position.z - gate.z;
      const side = dx * nx + dz * nz;
      // Perpendicular horizontal offset plus the vertical offset: the point
      // must be inside the ring where it crossed, not just near the ring.
      const lateral = dx * nz - dz * nx;
      const radial = Math.hypot(lateral, dy);
      const crossed = previousSide < 0 && side >= 0;
      previousSide = side;
      if (!crossed || radial > RACE_GATE_RADIUS) return false;
      pass(next, elapsed);
      return true;
    },
    dispose() {
      scene.remove(group);
      geometry.dispose();
      activeMaterial.dispose();
      idleMaterial.dispose();
      beamGeometry.dispose();
      beamMaterial.dispose();
    },
  };
}
