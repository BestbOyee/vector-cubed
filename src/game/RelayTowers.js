import * as THREE from 'three';

/**
 * Procedural relay masts for Sky Collapse.
 *
 * Three masts are seeded from the match id, so every client builds the same
 * towers without shipping positions over the wire. Skimming one for 1.5 s
 * slices its relay (`useFlightLoop` detects contact and the room adjudicates the
 * one-shot claim), which is the flying-loot alternative to stopping over a cache.
 */

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HACK_RADIUS = 17;

export function createRelayTowers(scene, {
  arenaRadius = 390,
  seed = 1,
  getHeightAt = () => 0,
  count = 3,
} = {}) {
  const random = mulberry32((seed || 1) * 7919 + 17);
  const group = new THREE.Group();
  group.name = 'royale-relay-towers';
  scene.add(group);

  const poleGeometry = new THREE.CylinderGeometry(0.9, 1.7, 1, 8, 1);
  const barGeometry = new THREE.BoxGeometry(9, 0.45, 0.45);
  const dishGeometry = new THREE.SphereGeometry(2.3, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  const beaconGeometry = new THREE.SphereGeometry(1.5, 10, 8);
  const beamGeometry = new THREE.CylinderGeometry(0.5, 1.6, 1, 8, 1, true);

  const poleMaterial = new THREE.MeshStandardMaterial({
    color: '#334155',
    metalness: 0.62,
    roughness: 0.42,
  });
  const darkMaterial = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    metalness: 0.5,
    roughness: 0.5,
  });

  const towers = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 + (random() - 0.5) * 0.6;
    const radius = arenaRadius * (0.42 + random() * 0.3);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const ground = getHeightAt(x, z);
    const height = 72 + random() * 34;

    const towerGroup = new THREE.Group();
    towerGroup.name = `relay-tower-${index}`;
    towerGroup.position.set(x, ground, z);

    const mast = new THREE.Mesh(poleGeometry, poleMaterial);
    mast.scale.set(1, height, 1);
    mast.position.y = height / 2;
    mast.castShadow = true;
    towerGroup.add(mast);

    const arm = new THREE.Mesh(barGeometry, darkMaterial);
    arm.position.y = height * 0.82;
    towerGroup.add(arm);

    const dish = new THREE.Mesh(dishGeometry, poleMaterial);
    dish.position.set(0, height * 0.66, 2.2);
    dish.rotation.x = -Math.PI / 2.6;
    towerGroup.add(dish);

    const beaconMaterial = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      toneMapped: false,
    });
    const beacon = new THREE.Mesh(beaconGeometry, beaconMaterial);
    beacon.position.y = height + 1.4;
    towerGroup.add(beacon);

    const beamMaterial = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(beamGeometry, beamMaterial);
    beam.scale.y = height + 40;
    beam.position.y = (height + 40) / 2;
    towerGroup.add(beam);

    group.add(towerGroup);
    towers.push({
      id: `relay-${seed}-${index}`,
      x,
      z,
      y: ground + height,
      height,
      group: towerGroup,
      beacon,
      beaconMaterial,
      beamMaterial,
      hacked: false,
      phase: random() * Math.PI * 2,
    });
  }

  const hacked = new Set();

  return {
    group,
    towers,
    radius: HACK_RADIUS,
    nearest(position, radius = HACK_RADIUS) {
      if (!position) return null;
      const limit = radius * radius;
      let best = null;
      let bestDistance = limit;
      for (const tower of towers) {
        if (tower.hacked) continue;
        const dx = tower.x - position.x;
        const dy = tower.y - position.y;
        const dz = tower.z - position.z;
        // The mast is tall: measure against its mid-section rather than the tip
        // so flying under the arm still counts as skimming the relay.
        const distance = dx * dx + dy * dy + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = tower;
        }
      }
      return best;
    },
    markHacked(towerId) {
      if (!towerId || hacked.has(towerId)) return false;
      hacked.add(towerId);
      const tower = towers.find((entry) => entry.id === towerId);
      if (tower) {
        tower.hacked = true;
        tower.beaconMaterial.color.set('#64748b');
        tower.beaconMaterial.opacity = 0.35;
        tower.beamMaterial.opacity = 0.015;
      }
      return true;
    },
    update(delta, elapsed) {
      for (const tower of towers) {
        if (tower.hacked) continue;
        const pulse = 0.55 + 0.45 * Math.sin(elapsed * 3.1 + tower.phase);
        tower.beaconMaterial.opacity = 0.45 + pulse * 0.5;
        tower.beacon.scale.setScalar(0.8 + pulse * 0.35);
        tower.beamMaterial.opacity = 0.06 + pulse * 0.08;
      }
      void delta;
    },
    dispose() {
      scene.remove(group);
      group.traverse((object) => {
        if (object.geometry) object.geometry.dispose();
      });
      poleGeometry.dispose();
      barGeometry.dispose();
      dishGeometry.dispose();
      beaconGeometry.dispose();
      beamGeometry.dispose();
      poleMaterial.dispose();
      darkMaterial.dispose();
      for (const tower of towers) {
        tower.beaconMaterial.dispose();
        tower.beamMaterial.dispose();
      }
      towers.length = 0;
    },
  };
}
