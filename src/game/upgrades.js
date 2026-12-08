/**
 * Garage progression: three upgrade modules per airframe and a set of paint
 * jobs shared by every frame.
 *
 * Everything here is data plus pure math. Costs, levels and skins live in the
 * profile; `applyUpgrades` turns a catalog airframe plus saved levels into the
 * effective airframe handed to `DronePhysics` and `CombatManager`.
 */

// Priced in Scrap, scaled so a mission's payout buys a level or two and a
// fully tuned fleet is a long-term goal rather than the first afternoon.
export const UPGRADE_COSTS = [480, 880, 1440, 2160, 3120];
export const MAX_UPGRADE_LEVEL = UPGRADE_COSTS.length;

/**
 * Module effects are relative and stack additively per level. Keep the stat
 * keys in sync with `applyUpgrades`; the garage UI reads them for previews.
 */
export const UPGRADE_MODULES = [
  {
    id: 'plating',
    name: 'Plating',
    stat: 'hull',
    perLevel: 0.1,
    label: 'Hull',
    description: '+10% hull per level',
  },
  {
    id: 'weapons',
    name: 'Weapon Core',
    stat: 'damage',
    perLevel: 0.12,
    label: 'Damage',
    description: '+12% weapon damage per level',
  },
  {
    id: 'motors',
    name: 'Motors',
    stat: 'thrust',
    perLevel: 0.06,
    label: 'Thrust',
    description: '+6% max thrust per level',
  },
];

export const UPGRADE_MODULE_BY_ID = Object.fromEntries(
  UPGRADE_MODULES.map((module) => [module.id, module])
);

export function upgradeCost(currentLevel) {
  return UPGRADE_COSTS[currentLevel] ?? 0;
}

export function cleanLevels(levels) {
  const clean = {};
  for (const module of UPGRADE_MODULES) {
    const value = Math.floor(Number(levels?.[module.id]) || 0);
    clean[module.id] = Math.min(MAX_UPGRADE_LEVEL, Math.max(0, value));
  }
  return clean;
}

export function upgradeLevel(profile, droneId, moduleId) {
  return cleanLevels(profile.upgrades?.[droneId])[moduleId] ?? 0;
}

/**
 * Effective airframe: hull, weapon damage and max thrust scaled by the saved
 * module levels. Geometry and everything else pass through untouched.
 */
export function applyUpgrades(drone, levels) {
  const clean = cleanLevels(levels);
  const plating = clean.plating * UPGRADE_MODULE_BY_ID.plating.perLevel;
  const weapons = clean.weapons * UPGRADE_MODULE_BY_ID.weapons.perLevel;
  const motors = clean.motors * UPGRADE_MODULE_BY_ID.motors.perLevel;
  return {
    ...drone,
    hull: Math.round(drone.hull * (1 + plating)),
    maxThrust: Math.round(drone.maxThrust * (1 + motors) * 100) / 100,
    weapon: { ...drone.weapon, damage: Math.round(drone.weapon.damage * (1 + weapons)) },
    upgradeLevels: clean,
  };
}

/**
 * Paint jobs are cosmetic only and owned once, then applied to whichever
 * airframe is equipped. `color: null` means the factory livery (the catalog
 * colour for that frame), so every drone still looks different out of the box.
 */
export const SKINS = [
  { id: 'factory', name: 'Factory', price: 0, color: null },
  { id: 'arctic', name: 'Arctic White', price: 1200, color: '#e2e8f0' },
  { id: 'crimson', name: 'Crimson Edge', price: 1800, color: '#dc2626' },
  { id: 'midnight', name: 'Midnight Run', price: 1600, color: '#334155' },
  { id: 'violet', name: 'Violet Haze', price: 2200, color: '#8b5cf6' },
];

export const SKIN_BY_ID = Object.fromEntries(SKINS.map((skin) => [skin.id, skin]));

export function equippedSkin(profile) {
  return SKIN_BY_ID[profile.skin] ?? SKINS[0];
}

/** The paint colour for a frame under the equipped skin. */
export function skinColor(skin, drone) {
  return skin?.color ?? drone.color;
}
