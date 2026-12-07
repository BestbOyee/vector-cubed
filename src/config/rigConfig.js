/**
 * Battle Royale rig table, shared by the loot field, the room, the airframe and
 * the HUD.
 *
 * Two independent axes makes mixed builds possible:
 *  - the crate's rarity upgrades the primary gun along `RIG_TIERS` (absolute
 *    weapon profiles, not multipliers, so the HUD label matches how it shoots);
 *  - every crate also carries one `MODULE`, and a pilot can hold two at once.
 *    Survivability lives entirely in the modules, so two pilots on the same
 *    weapon rank can fly completely different airframes.
 */
export const WEAPONS = {
  stock: {
    label: 'Stock Kinetic Carbine',
    damage: 20,
    cooldown: 0.16,
    speed: 165,
    magSize: 24,
    reloadTime: 2.0,
  },
  bolters: {
    label: 'Twin Heavy Bolters',
    damage: 26,
    cooldown: 0.2,
    speed: 190,
    magSize: 30,
    reloadTime: 2.1,
  },
  gatling: {
    label: 'Shard Gatling',
    damage: 16,
    cooldown: 0.095,
    speed: 205,
    magSize: 42,
    reloadTime: 2.2,
  },
  rail: {
    label: 'High-Impulse Gauss Rail',
    damage: 52,
    cooldown: 0.44,
    speed: 265,
    magSize: 14,
    reloadTime: 2.4,
  },
  ionArray: {
    label: 'Experimental Heavy Ion Array',
    damage: 34,
    cooldown: 0.17,
    speed: 235,
    magSize: 34,
    reloadTime: 2.1,
  },
};

export const RIG_TIERS = [
  { tier: 0, key: 'STOCK', label: 'Stock', color: '#e2e8f0', weapon: 'stock' },
  { tier: 1, key: 'REFINED', label: 'Refined', color: '#10b981', weapon: 'bolters' },
  { tier: 2, key: 'MILITARY', label: 'Military', color: '#06b6d4', weapon: 'gatling' },
  { tier: 3, key: 'APEX', label: 'Apex', color: '#8b5cf6', weapon: 'rail' },
  { tier: 4, key: 'ORBITAL', label: 'Orbital', color: '#f59e0b', weapon: 'ionArray' },
];

export const MODULES = {
  weave: {
    id: 'weave',
    label: 'Composite Weave',
    short: 'Weave',
    detail: '+200 hull',
    color: '#10b981',
  },
  capacitor: {
    id: 'capacitor',
    label: 'Capacitor Overclock',
    short: 'Capacitor',
    detail: 'Boost recharge −25 %',
    color: '#06b6d4',
  },
  phase: {
    id: 'phase',
    label: 'Phase Inverter',
    short: 'Phase',
    detail: 'Shield caches heal 450',
    color: '#8b5cf6',
  },
  aegis: {
    id: 'aegis',
    label: 'Aegis Rebirth',
    short: 'Aegis',
    detail: 'One extra life',
    color: '#f59e0b',
  },
};

export const MODULE_ORDER = ['weave', 'capacitor', 'phase', 'aegis'];

/** A pilot flies one gun plus at most this many modules. */
export const MODULE_SLOTS = 2;

/** Hull patch paid when a crate is a duplicate or a slot is already full. */
export const DUPLICATE_MODULE_HULL = 150;

export const SHIELD_HEAL = 300;
export const PHASE_SHIELD_HEAL = 450;
export const WEAVE_HULL = 200;

// Display table kept in the same shape the loot field and HUD already consume.
export const CACHE_TIERS = RIG_TIERS.map(({ tier, key, label, color }) => ({ tier, key, label, color }));

export function rigFor(tier) {
  const rank = Math.max(0, Math.min(RIG_TIERS.length - 1, Math.round(Number(tier) || 0)));
  return RIG_TIERS[rank];
}

export function weaponFor(tier) {
  return WEAPONS[rigFor(tier).weapon] ?? WEAPONS.stock;
}

export function moduleFor(id) {
  return MODULES[String(id ?? '').toLowerCase()] ?? null;
}

export function normalizeModules(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const list = [];
  for (const id of ids) {
    const module = moduleFor(id);
    if (!module || seen.has(module.id) || list.length >= MODULE_SLOTS) continue;
    seen.add(module.id);
    list.push(module.id);
  }
  return list;
}

export function modulesLabel(ids, separator = ' + ') {
  return normalizeModules(ids).map((id) => MODULES[id].short).join(separator) || 'No modules';
}
