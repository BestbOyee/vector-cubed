import * as THREE from 'three';

/**
 * Procedural nanite caches for Sky Collapse.
 *
 * Every client receives the same match id, arena radius and terrain sampler, so
 * the layout is generated locally without shipping twenty meshes over the wire.
 * The relay still adjudicates the first claim for each cache id.
 */

export const CACHE_TYPES = {
  shield: {
    name: 'Shield Recharger',
    short: 'Shield',
    detail: '+300 hull',
    color: '#22d3ee',
  },
  overclock: {
    name: 'Overclock Battery',
    short: 'Overclock',
    detail: 'Boost refilled',
    color: '#fbbf24',
  },
  ammo: {
    name: 'Nanite Ammo',
    short: 'Ammo',
    detail: 'Magazine refilled',
    color: '#c084fc',
  },
};

export function cacheLabel(type) {
  return CACHE_TYPES[type]?.name ?? 'Nanite Cache';
}

// The rarity ladder lives in `config/rigConfig.js` so the room, the airframe and
// the HUD read the same table; the loot field only needs the display half.
export { CACHE_TIERS } from '../config/rigConfig';
import { rigFor, MODULE_ORDER, moduleFor } from '../config/rigConfig';

export function cacheTier(tier) {
  const rig = rigFor(tier);
  return { tier: rig.tier, key: rig.key, label: rig.label, color: rig.color };
}

// Seeded roll so every client agrees on which float is worth diving for.
const TIER_ROLL = [0, 1, 1, 2, 2, 3, 4];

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

function makeLayout(arenaRadius, seed, count = 18) {
  const random = mulberry32(seed || 1);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const types = ['shield', 'overclock', 'ammo'];
  const layout = [];
  for (let index = 0; index < count; index += 1) {
    const angle = index * golden + (random() - 0.5) * 0.45;
    // Mix the open arena with a tighter inner ring so every drop path meets
    // at least one cache before the first collapse finishes.
    const radial = index % 4 === 0
      ? 0.16 + random() * 0.18
      : 0.3 + random() * 0.48;
    const radius = arenaRadius * radial;
    layout.push({
      id: `cache-${seed}-${index}`,
      type: types[index % types.length],
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      phase: random() * Math.PI * 2,
      tier: TIER_ROLL[index % TIER_ROLL.length],
      // Rarity and module cycle on different periods, so the field yields mixed
      // builds instead of a single best crate.
      module: MODULE_ORDER[index % MODULE_ORDER.length],
    });
  }
  return layout;
}

export function createLootField(scene, {
  arenaRadius = 390,
  getHeightAt = () => 0,
  seed = 1,
  count = 18,
} = {}) {
  const group = new THREE.Group();
  group.name = 'royale-nanite-caches';
  scene.add(group);

  const coreGeo = new THREE.IcosahedronGeometry(1.5, 0);
  const ringGeo = new THREE.TorusGeometry(3.1, 0.12, 8, 32);
  const haloGeo = new THREE.TorusGeometry(4.4, 0.055, 6, 32);
  const beamGeo = new THREE.CylinderGeometry(0.35, 1.05, 1, 8, 1, true);

  const materialsByType = {};
  for (const [type, config] of Object.entries(CACHE_TYPES)) {
    const color = new THREE.Color(config.color).multiplyScalar(1.55);
    materialsByType[type] = {
      core: new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      ring: new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      beam: new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };
  }

  function buildCache(entry) {
    const ground = Math.max(
      getHeightAt(entry.x, entry.z),
      getHeightAt(entry.x + 9, entry.z),
      getHeightAt(entry.x - 9, entry.z),
      getHeightAt(entry.x, entry.z + 9),
      getHeightAt(entry.x, entry.z - 9)
    );
    // Seeded caches float above the high ground; a wreck is announced by the
    // room with its own altitude so it lands where the hull actually died.
    const y = Number.isFinite(entry.y) ? entry.y : Math.max(48, ground + 34);
    const beamHeight = Math.max(8, y - ground);
    const materials = materialsByType[entry.type];

    const cacheGroup = new THREE.Group();
    cacheGroup.name = `nanite-cache-${entry.id}`;
    cacheGroup.position.set(entry.x, y, entry.z);

    const core = new THREE.Mesh(coreGeo, materials.core);
    cacheGroup.add(core);

    const ring = new THREE.Mesh(ringGeo, materials.ring);
    ring.rotation.x = Math.PI / 2;
    cacheGroup.add(ring);

    const halo = new THREE.Mesh(haloGeo, materials.ring);
    halo.rotation.x = Math.PI / 2;
    halo.rotation.z = entry.phase;
    cacheGroup.add(halo);

    const beam = new THREE.Mesh(beamGeo, materials.beam);
    beam.position.y = -beamHeight / 2;
    beam.scale.y = beamHeight;
    cacheGroup.add(beam);

    const scale = entry.scale ?? 1;
    if (scale !== 1) cacheGroup.scale.setScalar(scale);
    group.add(cacheGroup);
    return {
      ...entry,
      y,
      baseY: y,
      group: cacheGroup,
      core,
      ring,
      halo,
      picked: false,
    };
  }

  const caches = makeLayout(arenaRadius, seed, count).map(buildCache);

  const picked = new Set();

  return {
    caches,
    group,
    /**
     * A supply drop is a cache that did not exist at match start. The room
     * announces where it landed, every client builds the same crate locally and
     * the relay still adjudicates the first claim of its id, so a drop costs one
     * small packet instead of a second loot system.
     */
    spawnDrop({ id, type, kind, tier, module, x, y, z }) {
      // The room announces staged drops and vulture wreckage as `kind`; older
      // callers used `type`. Unknown crates return null instead of building a
      // mesh with no material set (that threw mid-flight and killed the loop).
      const cacheType = type ?? kind;
      if (!id || picked.has(id) || !CACHE_TYPES[cacheType]) return null;
      const cache = buildCache({
        id,
        type: cacheType,
        x,
        y,
        z,
        phase: Math.random() * Math.PI * 2,
        scale: 1.4,
        tier: Math.max(0, Math.min(4, Math.round(Number(tier) || 0))),
        module: moduleFor(module)?.id ?? MODULE_ORDER[0],
      });
      caches.push(cache);
      return cache;
    },
    markPicked(cacheId) {
      if (!cacheId || picked.has(cacheId)) return false;
      picked.add(cacheId);
      const cache = caches.find((entry) => entry.id === cacheId);
      if (cache) {
        cache.picked = true;
        cache.group.visible = false;
      }
      return true;
    },
    isPicked(cacheId) {
      return picked.has(cacheId);
    },
    nearest(position, radius = 7.5) {
      if (!position) return null;
      const limit = radius * radius;
      let best = null;
      let bestDistance = limit;
      for (const cache of caches) {
        if (cache.picked) continue;
        const dx = cache.x - position.x;
        const dy = cache.y - position.y;
        const dz = cache.z - position.z;
        const distance = dx * dx + dy * dy + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = cache;
        }
      }
      return best;
    },
    update(delta, elapsed) {
      for (const cache of caches) {
        if (cache.picked) continue;
        cache.core.rotation.y += delta * 1.4;
        cache.core.rotation.x += delta * 0.6;
        const pulse = 1 + Math.sin(elapsed * 2.2 + cache.phase) * 0.08;
        cache.ring.scale.setScalar(pulse);
        cache.halo.rotation.z += delta * 0.35;
        cache.group.position.y = cache.baseY + Math.sin(elapsed * 1.1 + cache.phase) * 1.1;
      }
    },
    dispose() {
      scene.remove(group);
      group.traverse((object) => {
        if (object.geometry) object.geometry.dispose();
      });
      const seen = new Set();
      for (const materials of Object.values(materialsByType)) {
        for (const material of Object.values(materials)) {
          if (seen.has(material)) continue;
          seen.add(material);
          material.dispose();
        }
      }
      caches.length = 0;
    },
  };
}
