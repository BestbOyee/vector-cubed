/**
 * Persistent player profile: coins, shop ownership, campaign progress and
 * lifetime stats. Stored as one JSON blob in localStorage — there is no
 * backend and no state-management library, so this module is the only place
 * that reads or writes the save.
 *
 * All helpers are pure: they return a new profile and the caller persists it.
 */
import { MAX_UPGRADE_LEVEL, SKINS, upgradeCost } from './upgrades';
import { defaultProfile } from './profileDefaults';

export { defaultProfile };

const STORAGE_KEY = 'drone-combat-profile-v1';
// Logging out restores the guest progress that was on this device before the
// account took over the main slot. Both keys are still owned by this module.
const GUEST_STORAGE_KEY = 'drone-combat-guest-v1';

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
  {
    id: 'tuned',
    name: 'Tuned',
    description: 'Install any garage module to level 3',
    check: (profile) =>
      Object.values(profile.upgrades || {}).some((levels) =>
        Object.values(levels || {}).some((level) => level >= 3)
      ),
    reward: 200,
  },
  {
    id: 'painted',
    name: 'Custom Paint',
    description: 'Buy a paint job for your airframe',
    check: (profile) => (profile.skins || []).length > 1,
    reward: 150,
  },
  {
    id: 'exterminator',
    name: 'Exterminator',
    description: 'Destroy 100 hostile drones',
    check: (profile) => profile.stats.kills >= 100,
    reward: 800,
  },
  {
    id: 'veteran',
    name: 'Veteran',
    description: 'Fly 25 missions',
    check: (profile) => profile.stats.runs >= 25,
    reward: 400,
  },
  {
    id: 'squadron',
    name: 'Squadron Builder',
    description: 'Own four different airframes',
    check: (profile) => profile.owned.length >= 4,
    reward: 600,
  },
  {
    id: 'overclocked',
    name: 'Overclocked',
    description: 'Take any garage module to level 5',
    check: (profile) =>
      Object.values(profile.upgrades || {}).some((levels) =>
        Object.values(levels || {}).some((level) => level >= 5)
      ),
    reward: 450,
  },
  {
    id: 'arena-tour',
    name: 'Arena Tour',
    description: 'Clear a campaign level on three different arenas',
    check: (profile) =>
      Object.values(profile.campaign || {}).filter((level) => level >= 1).length >= 3,
    reward: 500,
  },
  {
    id: 'boss-breaker',
    name: 'Boss Breaker',
    description: 'Clear level 5 of any arena',
    check: (profile) =>
      Object.values(profile.campaign || {}).some((level) => level >= 5),
    reward: 1000,
  },
  {
    id: 'marathon',
    name: 'Marathon',
    description: 'Survive five minutes in one Endless run',
    check: (profile) =>
      Object.values(profile.records?.endless || {}).some((best) => (best?.time ?? 0) >= 300),
    reward: 600,
  },
];

/**
 * Merge any saved/cloud object into the current starter shape. A corrupt or
 * partial blob still produces a playable profile, and the same function is
 * used for localStorage reads, cloud pulls and guest-backup restores.
 */
export function normalizeProfile(saved) {
  const base = defaultProfile();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;

  const merged = {
    ...base,
    ...saved,
    stats: { ...base.stats, ...(saved.stats || {}) },
    campaign: { ...(saved.campaign || {}) },
    records: {
      campaign: { ...(saved.records?.campaign || {}) },
      endless: { ...(saved.records?.endless || {}) },
    },
    achievements: { ...(saved.achievements || {}) },
    upgrades: { ...(saved.upgrades || {}) },
    titles: Array.isArray(saved.titles) ? [...new Set(saved.titles.filter((entry) => typeof entry === 'string'))] : [],
    title: typeof saved.title === 'string' ? saved.title : '',
    skins: Array.isArray(saved.skins) ? [...saved.skins] : [...base.skins],
  };
  if (!Array.isArray(merged.owned) || merged.owned.length === 0) merged.owned = base.owned;
  if (!merged.owned.includes('quad-standard')) merged.owned.unshift('quad-standard');
  if (!merged.owned.includes(merged.equipped)) merged.equipped = merged.owned[0];
  // Saves from before paint jobs, or with a skin that no longer exists, fall
  // back to the factory livery instead of rendering with no colour.
  const knownSkins = new Set(SKINS.map((skin) => skin.id));
  merged.skins = merged.skins.filter((id, index, list) => knownSkins.has(id) && list.indexOf(id) === index);
  if (!merged.skins.includes('factory')) merged.skins.unshift('factory');
  if (!merged.skins.includes(merged.skin)) merged.skin = 'factory';
  return merged;
}

export function loadProfile() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProfile();
    return normalizeProfile(JSON.parse(raw));
  } catch {
    return defaultProfile();
  }
}

export function loadGuestProfile() {
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    return raw ? normalizeProfile(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveGuestProfile(profile) {
  try {
    window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Private mode: the account save still works, only the guest backup is lost.
  }
}

export function clearGuestProfile() {
  try {
    window.localStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore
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

/**
 * Buy one level of a garage module for an owned airframe. Returns the same
 * profile when the frame is not owned, the module is maxed or coins are short.
 */
export function buyUpgrade(profile, drone, moduleId) {
  if (!profile.owned.includes(drone.id)) return profile;
  const levels = profile.upgrades?.[drone.id] || {};
  const level = Math.min(MAX_UPGRADE_LEVEL, Math.max(0, Math.floor(Number(levels[moduleId]) || 0)));
  if (level >= MAX_UPGRADE_LEVEL) return profile;
  const cost = upgradeCost(level);
  if (profile.coins < cost) return profile;
  return {
    ...profile,
    coins: profile.coins - cost,
    upgrades: {
      ...profile.upgrades,
      [drone.id]: { ...levels, [moduleId]: level + 1 },
    },
  };
}

/** Paints are owned once and auto-equipped on purchase. */
export function buySkin(profile, skin) {
  if (profile.skins.includes(skin.id) || profile.coins < skin.price) return profile;
  return {
    ...profile,
    coins: profile.coins - skin.price,
    skins: [...profile.skins, skin.id],
    skin: skin.id,
  };
}

export function equipSkin(profile, skinId) {
  if (!profile.skins.includes(skinId)) return profile;
  return { ...profile, skin: skinId };
}

export function recordKills(profile, count, coinsEach) {
  if (count <= 0) return profile;
  return {
    ...profile,
    coins: profile.coins + count * coinsEach,
    stats: { ...profile.stats, kills: profile.stats.kills + count },
  };
}

/** The stored best for a map/level, or null when none has been set. */
export function bestRun(profile, mode, mapId, level) {
  if (mode === 'campaign') return profile.records?.campaign?.[mapId]?.[level] ?? null;
  if (mode === 'endless') return profile.records?.endless?.[mapId] ?? null;
  return null;
}

export function recordRun(
  profile,
  { mode = 'campaign', mapId, level, cleared, reward, time = 0, kills = 0 }
) {
  const campaign = { ...profile.campaign };
  if (cleared) {
    const best = Math.max(campaign[mapId] ?? 0, level);
    campaign[mapId] = Math.min(5, best);
  }

  let records = profile.records;
  if (mode === 'campaign') {
    // Only a completed extraction sets a campaign record; a failed attempt
    // still counts toward lifetime runs but is not a "best".
    if (cleared && time > 0) {
      const mapRecords = records.campaign[mapId] || {};
      const previous = mapRecords[level];
      if (!previous || time < previous.time) {
        records = {
          ...records,
          campaign: { ...records.campaign, [mapId]: { ...mapRecords, [level]: { time, kills } } },
        };
      }
    }
  } else if (mode === 'endless' && time > 0) {
    // Survival is ranked by time, with kills as the tie-breaker.
    const previous = records.endless[mapId];
    if (!previous || time > previous.time || (time === previous.time && kills > previous.kills)) {
      records = { ...records, endless: { ...records.endless, [mapId]: { time, kills } } };
    }
  }

  return {
    ...profile,
    coins: profile.coins + (cleared ? reward : 0),
    campaign,
    records,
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
