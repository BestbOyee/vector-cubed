/**
 * Persistent player profile: coins, shop ownership, campaign progress and
 * lifetime stats. Stored as one JSON blob in localStorage — there is no
 * backend and no state-management library, so this module is the only place
 * that reads or writes the save.
 *
 * All helpers are pure: they return a new profile and the caller persists it.
 */
const STORAGE_KEY = 'drone-combat-profile-v1';

export const ACHIEVEMENTS = [
  {
    id: 'first-blood',
    name: 'First Blood',
    description: 'Destroy your first hostile drone',
    check: (profile) => profile.stats.kills >= 1,
    reward: 50,
  },
  {
    id: 'ace',
    name: 'Ace',
    description: 'Destroy 25 hostile drones',
    check: (profile) => profile.stats.kills >= 25,
    reward: 250,
  },
  {
    id: 'extracted',
    name: 'Extracted',
    description: 'Clear and extract from your first level',
    check: (profile) => profile.stats.cleared >= 1,
    reward: 150,
  },
  {
    id: 'campaigner',
    name: 'Campaigner',
    description: 'Clear 5 levels in total',
    check: (profile) => profile.stats.cleared >= 5,
    reward: 500,
  },
  {
    id: 'collector',
    name: 'Collector',
    description: 'Own three different airframes',
    check: (profile) => profile.owned.length >= 3,
    reward: 300,
  },
];

export function defaultProfile() {
  return {
    coins: 0,
    owned: ['quad-standard'],
    equipped: 'quad-standard',
    // mapId -> highest cleared level (0 means none)
    campaign: {},
    stats: { kills: 0, runs: 0, cleared: 0 },
    achievements: {},
  };
}

export function loadProfile() {
  const base = defaultProfile();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw);
    const merged = {
      ...base,
      ...saved,
      stats: { ...base.stats, ...(saved.stats || {}) },
      campaign: { ...(saved.campaign || {}) },
      achievements: { ...(saved.achievements || {}) },
    };
    if (!Array.isArray(merged.owned) || merged.owned.length === 0) merged.owned = base.owned;
    if (!merged.owned.includes('quad-standard')) merged.owned.unshift('quad-standard');
    if (!merged.owned.includes(merged.equipped)) merged.equipped = merged.owned[0];
    return merged;
  } catch {
    return base;
  }
}

export function saveProfile(profile) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Private mode or a full quota: the run still works, it just will not persist.
  }
}

export function clearProfile() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return defaultProfile();
}

export function addCoins(profile, amount) {
  if (!amount) return profile;
  return { ...profile, coins: Math.max(0, profile.coins + amount) };
}

export function buyDrone(profile, drone) {
  if (profile.owned.includes(drone.id) || profile.coins < drone.price) return profile;
  return {
    ...profile,
    coins: profile.coins - drone.price,
    owned: [...profile.owned, drone.id],
    equipped: drone.id,
  };
}

export function equipDrone(profile, droneId) {
  if (!profile.owned.includes(droneId)) return profile;
  return { ...profile, equipped: droneId };
}

export function recordKills(profile, count, coinsEach) {
  if (count <= 0) return profile;
  return {
    ...profile,
    coins: profile.coins + count * coinsEach,
    stats: { ...profile.stats, kills: profile.stats.kills + count },
  };
}

export function recordRun(profile, { mapId, level, cleared, reward }) {
  const campaign = { ...profile.campaign };
  if (cleared) {
    const best = Math.max(campaign[mapId] ?? 0, level);
    campaign[mapId] = Math.min(5, best);
  }
  return {
    ...profile,
    coins: profile.coins + (cleared ? reward : 0),
    campaign,
    stats: {
      ...profile.stats,
      runs: profile.stats.runs + 1,
      cleared: profile.stats.cleared + (cleared ? 1 : 0),
    },
  };
}

/**
 * Unlock any achievement whose condition now holds. Rewards are paid once and
 * recorded in the profile so re-evaluating is safe.
 */
export function syncAchievements(profile) {
  let next = profile;
  const unlocked = [];
  for (const achievement of ACHIEVEMENTS) {
    if (next.achievements[achievement.id]) continue;
    if (!achievement.check(next)) continue;
    next = {
      ...next,
      coins: next.coins + achievement.reward,
      achievements: { ...next.achievements, [achievement.id]: Date.now() },
    };
    unlocked.push(achievement);
  }
  return { profile: next, unlocked };
}
