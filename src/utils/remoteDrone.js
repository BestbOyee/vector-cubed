import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { DRONES } from '../config/dronesConfig';

const PALETTE = [
  '#38bdf8', '#f97316', '#a3e635', '#f472b6',
  '#facc15', '#c084fc', '#2dd4bf', '#fb7185',
];
const FORWARD = new THREE.Vector3(0, 0, 1);

function makeLabel(callsign, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = '700 26px ui-monospace, SFMono-Regular, Menlo, monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = 'rgba(2, 6, 23, 0.72)';
  context.fillRect(8, 16, 240, 36);
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.strokeRect(8, 16, 240, 36);
  context.fillStyle = color;
  context.fillText(callsign.toUpperCase().slice(0, 16), 128, 35);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.position.set(0, 2.4, 0);
  sprite.scale.set(8, 2, 1);
  return sprite;
}

function buildProxy(pilot, index) {
  const drone = DRONES.find((item) => item.id === pilot.droneId) ?? DRONES[0];
  const color = PALETTE[index % PALETTE.length];
  const rotorCount = drone.rotorCount || 4;
  const group = new THREE.Group();
  const geometries = [];
  const materials = [];

  const bodyMat = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.45,
    roughness: 0.4,
    emissive: new THREE.Color(color).multiplyScalar(0.12),
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    metalness: 0.6,
    roughness: 0.35,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(2.2),
    toneMapped: false,
  });
  materials.push(bodyMat, darkMat, glowMat);

  const bodyGeo = new RoundedBoxGeometry(1.7, 0.3, 2.9, 2, 0.08);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;
  group.add(body);
  geometries.push(bodyGeo);

  const canopyGeo = new RoundedBoxGeometry(0.85, 0.2, 0.95, 2, 0.07);
  const canopy = new THREE.Mesh(canopyGeo, darkMat);
  canopy.position.set(0, 0.2, 0.1);
  group.add(canopy);
  geometries.push(canopyGeo);

  const armXGeo = new THREE.BoxGeometry(3.8, 0.09, 0.19);
  const armZGeo = new THREE.BoxGeometry(0.19, 0.09, 2.7);
  const armX = new THREE.Mesh(armXGeo, darkMat);
  const armZ = new THREE.Mesh(armZGeo, darkMat);
  armX.position.y = -0.02;
  armZ.position.y = -0.02;
  group.add(armX, armZ);
  geometries.push(armXGeo, armZGeo);

  const rotorGeo = new THREE.CircleGeometry(0.95, 20);
  rotorGeo.rotateX(-Math.PI / 2);
  geometries.push(rotorGeo);
  const rotorMat = new THREE.MeshBasicMaterial({
    color: '#cbd5e1',
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  materials.push(rotorMat);
  const rotors = [];
  const offsets = rotorCount >= 8
    ? [[-1.8, -1.0], [1.8, -1.0], [2.2, 0], [1.8, 1.0], [-1.8, 1.0], [-2.2, 0], [-0.8, -1.2], [0.8, -1.2]]
    : [[-1.7, -1.0], [1.7, -1.0], [1.7, 1.0], [-1.7, 1.0]];
  for (const [x, z] of offsets) {
    const rotor = new THREE.Mesh(rotorGeo, rotorMat);
    rotor.position.set(x, 0.08, z);
    group.add(rotor);
    rotors.push(rotor);
  }

  const beaconGeo = new THREE.SphereGeometry(0.13, 8, 8);
  const beacon = new THREE.Mesh(beaconGeo, glowMat);
  beacon.position.set(0, 1.8, 0);
  group.add(beacon);
  geometries.push(beaconGeo);

  const label = makeLabel(pilot.callsign || `PILOT-${pilot.id}`, color);
  group.add(label);
  materials.push(label.material);
  geometries.push(label.material.map);

  return { group, geometries, materials, rotors, color, drone };
}

/**
 * Remote pilots are deliberately LOD proxies: a silhouette, rotor discs, a
 * beacon and a procedural callsign tag. The hero airframe belongs to the local
 * player only; 15 full hero meshes would triple the draw calls for no read at
 * dogfight range.
 */
export function createRemotePilotLayer(scene, pilots) {
  const group = new THREE.Group();
  group.name = 'royale-remote-pilots';
  scene.add(group);

  const entries = pilots.map((pilot, index) => {
    const proxy = buildProxy(pilot, index);
    group.add(proxy.group);
    return {
      id: pilot.id,
      callsign: pilot.callsign,
      droneId: pilot.droneId,
      mesh: proxy.group,
      rotors: proxy.rotors,
      color: proxy.color,
      target: new THREE.Vector3(),
      targetYaw: 0,
      targetPitch: 0,
      targetRoll: 0,
      initialized: false,
      geometries: proxy.geometries,
      materials: proxy.materials,
    };
  });
  const byId = new Map(entries.map((entry) => [entry.id, entry]));

  return {
    group,
    entries,
    update(delta, states, combat) {
      const stateById = new Map((states || []).map((state) => [state.id, state]));
      for (const entry of entries) {
        const state = stateById.get(entry.id);
        if (!state || !state.alive) {
          entry.mesh.visible = false;
          combat?.updateRemotePilot(entry.id, null);
          continue;
        }

        entry.mesh.visible = true;
        if (!entry.initialized) {
          entry.mesh.position.set(state.x, state.y, state.z);
          entry.targetYaw = state.yaw;
          entry.initialized = true;
        }
        entry.target.set(state.x, state.y, state.z);
        entry.targetYaw = state.yaw;
        entry.targetPitch = state.pitch ?? 0;
        entry.targetRoll = state.roll ?? 0;

        const blend = 1 - Math.exp(-14 * delta);
        entry.mesh.position.lerp(entry.target, blend);
        entry.mesh.rotation.y += ((entry.targetYaw - entry.mesh.rotation.y + Math.PI * 3) % (Math.PI * 2) - Math.PI) * blend;
        entry.mesh.rotation.x += (entry.targetPitch * 0.45 - entry.mesh.rotation.x) * blend;
        entry.mesh.rotation.z += (entry.targetRoll * 0.55 - entry.mesh.rotation.z) * blend;

        for (let i = 0; i < entry.rotors.length; i++) {
          entry.rotors[i].rotation.y += delta * 38 * (i % 2 === 0 ? 1 : -1);
        }

        combat?.updateRemotePilot(entry.id, {
          position: entry.mesh.position,
          yaw: entry.mesh.rotation.y,
          velocity: new THREE.Vector3(state.vx || 0, state.vy || 0, state.vz || 0),
          alive: state.alive,
          health: state.health,
          maxHealth: state.maxHealth,
          pinging: state.pinging,
        });
      }
    },
    dispose() {
      scene.remove(group);
      for (const entry of entries) {
        for (const geometry of entry.geometries) geometry.dispose();
        for (const material of entry.materials) {
          material.map?.dispose?.();
          material.dispose();
        }
      }
    },
  };
}

export { FORWARD };
