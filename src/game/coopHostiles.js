import * as THREE from 'three';
import { attachAirframeModel, HOSTILE_HULLS } from './airframeModels';

/**
 * Mirror of the co-op arena's hostile drones.
 *
 * Duo Survival hostiles are simulated by the room engine, not by this client:
 * every snapshot carries their position, heading and hull, and this layer only
 * draws them. The local player's shots are ray-tested here so the burst shows a
 * hit on the frame it leaves the rail, but the hit is sent to the room and the
 * hull it takes away is the room's — two pilots cannot both kill one drone.
 *
 * Enemy fire is the same split: the room decides what was hit, this layer draws
 * the tracer that came back in the `hostileFire` packet.
 */
const HIT_RADIUS = 4.5;
const HIT_RANGE = 520;
const TINT = '#ff7a59';
const TRACER_LIFE = 0.16;
const FLASH_LIFE = 0.22;

const tracerGeometry = new THREE.BoxGeometry(0.07, 0.07, 1);
const burstGeometry = new THREE.SphereGeometry(1, 10, 8);

/** Distance along `dir` where the ray enters a sphere, or null. */
function raySphere(origin, dir, centre, radius) {
  const ox = origin.x - centre.x;
  const oy = origin.y - centre.y;
  const oz = origin.z - centre.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const near = -b - root;
  if (near > 0) return near;
  const far = -b + root;
  return far > 0 ? far : null;
}

export function createCoopHostiles(scene, { camera = null } = {}) {
  const group = new THREE.Group();
  group.name = 'coop-hostiles';
  scene.add(group);

  const entries = new Map();
  const effects = [];
  let disposed = false;
  const tmpOrigin = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();

  const addEffect = (mesh, life) => {
    scene.add(mesh);
    effects.push({ mesh, life, age: 0, fade: mesh.material.opacity > 0 });
  };

  /** Expanding additive shell: a hit spark, or the drone breaking up. */
  const spawnBurst = (position, size, color) => {
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(burstGeometry, material);
    mesh.position.copy(position);
    mesh.scale.setScalar(size);
    addEffect(mesh, 0.34);
    return mesh;
  };

  const spawnTracer = (message) => {
    if (disposed) return;
    tmpOrigin.set(message.x, message.y, message.z);
    const target = new THREE.Vector3(message.targetX ?? 0, message.targetY ?? 0, message.targetZ ?? 0);
    const length = tmpOrigin.distanceTo(target);
    if (!Number.isFinite(length) || length < 1) return;
    const material = new THREE.MeshBasicMaterial({
      color: '#ffd08a',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(tracerGeometry, material);
    mesh.position.copy(tmpOrigin).add(target).multiplyScalar(0.5);
    mesh.scale.set(1, 1, length);
    mesh.lookAt(target);
    addEffect(mesh, TRACER_LIFE);
  };

  const flash = (entry) => {
    entry.flash = FLASH_LIFE;
    spawnBurst(entry.position, 1.5, '#ffb27a');
  };

  const createEntry = (hostile) => {
    // The final wave's dreadnought is the same bank's largest hull, drawn at
    // three times the drone size so it reads as a different class of target.
    const boss = hostile.kind === 'boss';
    const root = new THREE.Group();
    root.position.set(hostile.x, hostile.y, hostile.z);
    root.rotation.y = hostile.yaw ?? 0;
    group.add(root);
    const model = attachAirframeModel({
      group: root,
      airframeId: HOSTILE_HULLS[hostile.kind] ?? HOSTILE_HULLS.brawler,
      targetLength: boss ? 7.4 : 2.8,
      targetY: 0,
      tint: TINT,
    });

    // Hull pip: a small bar over the drone that always faces the eye. Without
    // it a drone that is nearly dead looks identical to a fresh one.
    const barGroup = new THREE.Group();
    const barBack = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 0.2),
      new THREE.MeshBasicMaterial({ color: '#0f172a', transparent: true, opacity: 0.75, depthWrite: false })
    );
    const barFill = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 0.2),
      new THREE.MeshBasicMaterial({ color: '#f87171', depthWrite: false })
    );
    barFill.position.z = 0.01;
    barGroup.add(barBack, barFill);
    barGroup.position.y = boss ? 5.2 : 2.4;
    if (boss) barGroup.scale.setScalar(1.9);
    group.add(barGroup);

    return {
      id: hostile.id,
      root,
      model,
      barGroup,
      barFill,
      barY: boss ? 5.2 : 2.4,
      radius: boss ? 9 : HIT_RADIUS,
      position: new THREE.Vector3(hostile.x, hostile.y, hostile.z),
      target: new THREE.Vector3(hostile.x, hostile.y, hostile.z),
      yaw: hostile.yaw ?? 0,
      flash: 0,
    };
  };

  const destroyEntry = (entry, { burst = true } = {}) => {
    if (burst) spawnBurst(entry.position, 2.6, '#ff9a5c');
    entry.model.dispose();
    entry.root.removeFromParent();
    entry.barGroup.removeFromParent();
    entry.barFill.geometry.dispose();
    entry.barFill.material.dispose();
    entry.barGroup.children[0]?.geometry?.dispose();
    entry.barGroup.children[0]?.material?.dispose();
    entries.delete(entry.id);
  };

  return {
    /** Replace the visible set with the room's authoritative list. */
    applySnapshot(hostiles = []) {
      if (disposed) return;
      const seen = new Set();
      for (const hostile of hostiles) {
        if (!hostile || !Number.isFinite(hostile.x)) continue;
        seen.add(hostile.id);
        let entry = entries.get(hostile.id);
        if (!entry) {
          entry = createEntry(hostile);
          entries.set(hostile.id, entry);
        }
        entry.target.set(hostile.x, hostile.y, hostile.z);
        entry.yaw = hostile.yaw ?? entry.yaw;
        const hull = hostile.maxHp > 0 ? Math.max(0, Math.min(1, hostile.hp / hostile.maxHp)) : 1;
        entry.barFill.scale.x = Math.max(0.02, hull);
        // Keep the fill anchored on the left edge while it shrinks.
        entry.barFill.position.x = -1.2 * (1 - entry.barFill.scale.x);
        entry.barFill.material.color.set(hull > 0.5 ? '#f87171' : '#fbbf24');
      }
      for (const entry of [...entries.values()]) {
        if (!seen.has(entry.id)) destroyEntry(entry);
      }
    },

    /** Enemy shot reported by the room: draw the tracer it took. */
    spawnTracer,

    /**
     * Local shot test. Returns the id of the drone the ray reaches, or null.
     * The caller sends the hit to the room, which owns the hull.
     */
    tryPlayerShot(origin, rotation, damage = 0) {
      if (disposed || entries.size === 0) return null;
      tmpDir.set(0, 0, 1).applyEuler(rotation).normalize();
      let best = null;
      let bestT = HIT_RANGE;
      for (const entry of entries.values()) {
        const t = raySphere(origin, tmpDir, entry.position, entry.radius ?? HIT_RADIUS);
        if (t !== null && t < bestT) {
          bestT = t;
          best = entry;
        }
      }
      if (!best) return null;
      flash(best);
      return { id: best.id, damage };
    },

    /** How many drones are on screen — the HUD strip reads this. */
    get count() {
      return entries.size;
    },

    update(delta) {
      if (disposed) return;
      const step = Math.min(1, delta * 12);
      for (const entry of entries.values()) {
        entry.position.lerp(entry.target, step);
        entry.root.position.copy(entry.position);
        // Face the travel direction, banking slightly with the turn.
        const turn = entry.root.rotation.y - entry.yaw;
        entry.root.rotation.y = entry.yaw;
        entry.root.rotation.z = Math.max(-0.4, Math.min(0.4, turn * 1.6));
        entry.barGroup.position.copy(entry.position);
        entry.barGroup.position.y += entry.barY ?? 2.4;
        if (camera) entry.barGroup.quaternion.copy(camera.quaternion);
        if (entry.flash > 0) {
          entry.flash = Math.max(0, entry.flash - delta);
          entry.root.scale.setScalar(1 + entry.flash * 0.35);
        } else if (entry.root.scale.x !== 1) {
          entry.root.scale.setScalar(1);
        }
      }

      for (let i = effects.length - 1; i >= 0; i--) {
        const effect = effects[i];
        effect.age += delta;
        const t = Math.min(1, effect.age / effect.life);
        effect.mesh.material.opacity = Math.max(0, 1 - t) * 0.9;
        if (effect.fade) effect.mesh.scale.multiplyScalar(1 + delta * 2.4);
        if (t >= 1) {
          effect.mesh.removeFromParent();
          effect.mesh.material.dispose();
          effects.splice(i, 1);
        }
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...entries.values()]) destroyEntry(entry, { burst: false });
      for (const effect of effects) {
        effect.mesh.removeFromParent();
        effect.mesh.material.dispose();
      }
      effects.length = 0;
      group.removeFromParent();
    },
  };
}
