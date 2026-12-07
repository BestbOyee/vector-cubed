/**
 * Battle Royale rig ladder: one table shared by the loot field, the room, the
 * airframe and the HUD.
 *
 * Each rarity step swaps the primary gun for a named weapon and bolts on a
 * passive module. Weapons are absolute profiles, not multipliers, so the label
 * on the HUD always matches how the aircraft actually shoots; the airframe's own
 * weapon is the Stock baseline.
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
  {
    tier: 0,
    key: 'STOCK',
    label: 'Stock',
    color: '#e2e8f0',
    weapon: 'stock',
    module: 'none',
    moduleLabel: 'No rig module',
    hull: 0,
    lives: 0,
  },
  {
    tier: 1,
    key: 'REFINED',
    label: 'Refined',
    color: '#10b981',
    weapon: 'bolters',
    module: 'weave',
    moduleLabel: 'Composite Weave · +200 hull',
    hull: 200,
    lives: 0,
  },
  {
    tier: 2,
    key: 'MILITARY',
    label: 'Military',
    color: '#06b6d4',
    weapon: 'gatling',
    module: 'capacitor',
    moduleLabel: 'Capacitor Overclock · boost recharge −25 %',
    hull: 200,
    lives: 0,
  },
  {
    tier: 3,
    key: 'APEX',
    label: 'Apex',
    color: '#8b5cf6',
    weapon: 'rail',
    module: 'phase',
    moduleLabel: 'Phase Inverter · shield caches heal +450',
    hull: 200,
    lives: 0,
    cacheHeal: 450,
  },
  {
    tier: 4,
    key: 'ORBITAL',
    label: 'Orbital',
    color: '#f59e0b',
    weapon: 'ionArray',
    module: 'aegis',
    moduleLabel: 'Aegis Rebirth · one extra life',
    hull: 200,
    lives: 1,
    cacheHeal: 450,
  },
];

// Display table kept in the same shape the loot field and HUD already consume.
export const CACHE_TIERS = RIG_TIERS.map(({ tier, key, label, color }) => ({ tier, key, label, color }));

export function rigFor(tier) {
  const rank = Math.max(0, Math.min(RIG_TIERS.length - 1, Math.round(Number(tier) || 0)));
  return RIG_TIERS[rank];
}

export function weaponFor(tier) {
  return WEAPONS[rigFor(tier).weapon] ?? WEAPONS.stock;
}
