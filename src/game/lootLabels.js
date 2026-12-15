/**
 * Cache copy and rarity labels for Sky Collapse.
 *
 * This module is deliberately free of three.js: the battle-royale hook reads it
 * from the home screen, and importing `LootManager` there would pull the whole
 * renderer into the entry chunk. `LootManager` re-exports the same helpers for
 * the world-side callers.
 */
import { rigFor } from '../config/rigConfig';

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

export function cacheTier(tier) {
  const rig = rigFor(tier);
  return { tier: rig.tier, key: rig.key, label: rig.label, color: rig.color };
}
