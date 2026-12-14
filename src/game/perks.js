/**
 * Campaign perks: one bonus picked before a mission, applied to the airframe
 * for that run only.
 *
 * A perk is data, not code: it says which fields to scale and by how much, so
 * the briefing can preview the change with the same numbers the airframe uses.
 * The offer is fixed per arena and level (a hash of the two), so the briefing
 * never re-rolls a set the pilot has already seen.
 */
import { hashSeed } from '../utils/hashSeed';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const PERKS = [
  {
    id: 'plating',
    name: 'Bolt-On Plating',
    detail: '+18% hull',
    hull: 0.18,
  },
  {
    id: 'hotcap',
    name: 'Hot Cap',
    detail: '+12% fire rate',
    cooldown: -0.12,
  },
  {
    id: 'heavy',
    name: 'Heavy Rounds',
    detail: '+15% weapon damage',
    damage: 0.15,
  },
  {
    id: 'surge',
    name: 'Surge Motors',
    detail: '+18% thrust',
    thrust: 0.18,
  },
  {
    id: 'deepmag',
    name: 'Deep Magazine',
    detail: '+8 rounds per magazine',
    magSize: 8,
  },
  {
    id: 'scavenger',
    name: 'Scavenger Rig',
    detail: '+20% mission payout',
    payout: 0.2,
  },
];

export const PERK_BY_ID = Object.fromEntries(PERKS.map((perk) => [perk.id, perk]));
export const PERKS_PER_MISSION = 3;

export function perkById(id) {
  return PERK_BY_ID[String(id ?? '')] ?? null;
}

/**
 * The three perks offered for one mission. Stable per arena and level, and
 * never repeats a perk inside the offer.
 */
export function offerPerks(mapId, level, count = PERKS_PER_MISSION) {
  const seed = hashSeed(`perk:${mapId}:${level}`);
  const pool = [...PERKS];
  const offered = [];
  for (let slot = 0; slot < Math.min(count, pool.length); slot += 1) {
    // Rotate by the seed, then step by a coprime stride: same offer every time
    // for this mission, different missions get different triples.
    const index = (seed + slot * 5 + slot * slot) % pool.length;
    offered.push(pool.splice(index, 1)[0]);
  }
  return offered;
}

/** Apply one perk to a catalog-or-upgraded airframe. Returns it unchanged for none. */
export function applyPerk(drone, perkId) {
  const perk = perkById(perkId);
  if (!perk || !drone) return drone;
  const weapon = { ...drone.weapon };
  if (perk.damage) weapon.damage = Math.round(weapon.damage * (1 + perk.damage));
  if (perk.cooldown) {
    // Cooldown is seconds between shots: a negative delta is a faster gun.
    weapon.cooldown = Math.round(weapon.cooldown * (1 + perk.cooldown) * 1000) / 1000;
  }
  if (perk.magSize) weapon.magSize = Math.round(weapon.magSize + perk.magSize);
  return {
    ...drone,
    weapon,
    hull: perk.hull ? Math.round(drone.hull * (1 + perk.hull)) : drone.hull,
    maxThrust: perk.thrust
      ? Math.round(drone.maxThrust * (1 + perk.thrust) * 100) / 100
      : drone.maxThrust,
  };
}

/** Payout multiplier for a mission perk, e.g. 1.2 for Scavenger Rig. */
export function perkPayoutScale(perkId) {
  const perk = perkById(perkId);
  return clamp(1 + (perk?.payout ?? 0), 0.5, 2);
}
