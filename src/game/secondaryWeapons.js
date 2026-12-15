/**
 * Secondary hardpoints. Shared by `CombatManager` (the live weapon state) and
 * the garage UI (the loadout preview), so the card can never drift from what
 * the trigger actually does.
 *
 * `id`, `kind`, `ammo`, `cooldown` and the per-mode effect fields are the
 * gameplay contract. Homing variants share `kind: 'micro'` and differ only by
 * their missile count/damage/lock time; `kind` is what the fire path branches
 * on, while `id` is the unique shop/loadout key. `title`, `tag` and
 * `description` are display copy; the stat line comes from `secondarySummary`
 * so it always shows the tuned numbers.
 */
export const SECONDARY_MODES = [
  {
    id: 'micro',
    kind: 'micro',
    name: 'MICRO',
    title: 'Micro Missiles',
    tag: 'LOCK-ON',
    description: 'Homing pair that needs a short sticky lock before it will leave the rail.',
    ammo: 3,
    cooldown: 1.2,
    lockTime: 1.1,
    missiles: 2,
    speed: 135,
    turnRate: 6.0,
    damage: 36,
    splash: 4,
    life: 4.5,
  },
  {
    id: 'swarm',
    kind: 'micro',
    name: 'SWARM',
    title: 'Swarm Pod',
    tag: 'MULTI-LOCK',
    description: 'Four light darts that saturate point defence; each hits softer than a Micro.',
    ammo: 3,
    cooldown: 2.2,
    lockTime: 0.85,
    missiles: 4,
    speed: 145,
    turnRate: 7.5,
    damage: 22,
    splash: 3,
    life: 4.2,
  },
  {
    id: 'torpedo',
    kind: 'micro',
    name: 'TORPEDO',
    title: 'Siege Torpedo',
    tag: 'HEAVY LOCK',
    description: 'One slow, heavy warhead built to crack a Dreadnought’s plating.',
    ammo: 3,
    cooldown: 4.2,
    lockTime: 1.4,
    missiles: 1,
    speed: 120,
    turnRate: 3.2,
    damage: 210,
    splash: 6.5,
    life: 5.5,
  },
  {
    id: 'emp',
    kind: 'emp',
    name: 'EMP',
    title: 'EMP Burst',
    tag: 'DISRUPT',
    description: 'Radial discharge that freezes hostile rotors and guns inside the bubble.',
    ammo: 2,
    cooldown: 4.5,
    radius: 30,
    stun: 3.0,
  },
  {
    id: 'flak',
    kind: 'flak',
    name: 'FLAK',
    title: 'Flak Scatter',
    tag: 'RADIAL',
    description: 'Instant close-range burst for when a hostile has already closed the gap.',
    ammo: 2,
    cooldown: 3.0,
    radius: 26,
    damage: 55,
  },
];

export const SECONDARY_BY_ID = Object.fromEntries(
  SECONDARY_MODES.map((mode) => [mode.id, mode])
);

/**
 * One-line stat copy built from the live numbers, so a tuned rack can never
 * show the catalog figure. The garage card and the loadout preview both read it.
 */
export function secondarySummary(mode) {
  if (!mode) return '';
  if (mode.kind === 'emp') return `${mode.radius} m blast · ${mode.stun} s stun · no lock`;
  if (mode.kind === 'flak') return `${mode.radius} m blast · ${mode.damage} dmg · no lock`;
  const splash = Math.round((mode.splash ?? 0) * 10) / 10;
  return `${mode.missiles} missile${mode.missiles > 1 ? 's' : ''} · ${mode.damage} dmg each · ${splash} m splash`;
}

/**
 * The equipped airframe's rack; missing/invalid loadouts fall back to all modes.
 * `applyUpgrades` puts the Ordnance Bay scales on `drone.ordnance`, so a tuned
 * frame resolves to its own damage and cooldown figures. The catalog objects
 * are never mutated — each call copies the modes it changes.
 */
export function secondaryModesFor(drone) {
  const ids = Array.isArray(drone?.secondary) ? drone.secondary : null;
  let modes = SECONDARY_MODES;
  if (ids?.length) {
    const resolved = ids.map((id) => SECONDARY_BY_ID[id]).filter(Boolean);
    if (resolved.length) modes = resolved;
  }
  const damageScale = drone?.ordnance?.damageScale ?? 1;
  const cooldownScale = drone?.ordnance?.cooldownScale ?? 1;
  if (damageScale === 1 && cooldownScale === 1) return modes;
  return modes.map((mode) => ({
    ...mode,
    damage: mode.damage == null ? mode.damage : Math.round(mode.damage * damageScale),
    cooldown: Math.round(mode.cooldown * cooldownScale * 100) / 100,
  }));
}
