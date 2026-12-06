/**
 * Secondary hardpoints. Shared by `CombatManager` (the live weapon state) and
 * the garage UI (the loadout preview), so the card can never drift from what
 * the trigger actually does.
 *
 * `id`, `kind`, `ammo`, `cooldown` and the per-mode effect fields are the
 * gameplay contract. Homing variants share `kind: 'micro'` and differ only by
 * their missile count/damage/lock time; `kind` is what the fire path branches
 * on, while `id` is the unique shop/loadout key. `title`, `tag`, `description`
 * and `summary` are display copy for the garage.
 */
export const SECONDARY_MODES = [
  {
    id: 'micro',
    kind: 'micro',
    name: 'MICRO',
    title: 'Micro Missiles',
    tag: 'LOCK-ON',
    description: 'Homing pair that needs a short sticky lock before it will leave the rail.',
    summary: '2 missiles · 32 dmg each · 4 m splash',
    ammo: 3,
    cooldown: 1.3,
    lockTime: 1.2,
    missiles: 2,
    speed: 135,
    turnRate: 6.0,
    damage: 32,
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
    summary: '4 missiles · 18 dmg each · 3 m splash',
    ammo: 2,
    cooldown: 2.4,
    lockTime: 0.9,
    missiles: 4,
    speed: 145,
    turnRate: 7.5,
    damage: 18,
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
    summary: '1 missile · 95 dmg · 7 m splash',
    ammo: 2,
    cooldown: 5.0,
    lockTime: 1.6,
    missiles: 1,
    speed: 110,
    turnRate: 3.2,
    damage: 95,
    splash: 7,
    life: 5.5,
  },
  {
    id: 'emp',
    kind: 'emp',
    name: 'EMP',
    title: 'EMP Burst',
    tag: 'DISRUPT',
    description: 'Radial discharge that freezes hostile rotors and guns inside the bubble.',
    summary: '30 m blast · 3 s stun · no lock',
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
    summary: '26 m blast · 55 dmg · no lock',
    ammo: 2,
    cooldown: 3.0,
    radius: 26,
    damage: 55,
  },
];

export const SECONDARY_BY_ID = Object.fromEntries(
  SECONDARY_MODES.map((mode) => [mode.id, mode])
);

/** The equipped airframe's rack; missing/invalid loadouts fall back to all modes. */
export function secondaryModesFor(drone) {
  const ids = Array.isArray(drone?.secondary) ? drone.secondary : null;
  if (!ids?.length) return SECONDARY_MODES;
  const modes = ids.map((id) => SECONDARY_BY_ID[id]).filter(Boolean);
  return modes.length ? modes : SECONDARY_MODES;
}
