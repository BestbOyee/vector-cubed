/**
 * Persistent player profile: Scrap wallet, shop ownership, campaign progress
 * and lifetime stats. Stored as one JSON blob in localStorage — there is no
 * backend and no state-management library, so this module is the only place
 * that reads or writes the save.
 *
 * All helpers are pure: they return a new profile and the caller persists it.
 * The wallet key is `scrap`; pre-roster saves stored `coins`, which
 * `normalizeProfile` migrates so nobody loses their balance.
 */
import { MAX_UPGRADE_LEVEL, SKINS, upgradeCost } from './upgrades';
import { defaultProfile } from './profileDefaults';
import {
  AIRFRAME_ORDER,
  LEGACY_AIRFRAME_IDS,
  STARTER_AIRFRAME_ID,
  airframeById,
  airframeUnlocked,
} from './airframes';

export { defaultProfile };

const STORAGE_KEY = 'drone-combat-profile-v1';
// Logging out restores the guest progress that was on this device before the
// account took over the main slot. Both keys are still owned by this module.
const GUEST_STORAGE_KEY = 'drone-combat-guest-v1';

// Reward values are Scrap, sized against the 1,200–2,500 mission payouts.
export const ACHIEVEMENTS = [
  {
    id: 'first-blood',
    name: 'First Blood',
    description: 'Destroy your first hostile drone',
    check: (profile) => profile.stats.kills >= 1,
    reward: 200,
  },
  {
    id: 'ace',
    name: 'Ace',
    description: 'Destroy 25 hostile drones',
    check: (profile) => profile.stats.kills >= 25,
    reward: 1000,
  },
  {
    id: 'extracted',
    name: 'Extracted',
    description: 'Clear and extract from your first level',
    check: (profile) => profile.stats.cleared >= 1,
    reward: 600,
  },
  {
    id: 'campaigner',
    name: 'Campaigner',
    description: 'Clear 5 levels in total',
    check: (profile) => profile.stats.cleared >= 5,
    reward: 2000,
  },
  {
    id: 'collector',
    name: 'Collector',
    description: 'Own three different airframes',
    check: (profile) => profile.owned.length >= 3,
    reward: 1200,
  },
  {
    id: 'tuned',
    name: 'Tuned',
    description: 'Install any garage module to level 3',
    check: (profile) =>
      Object.values(profile.upgrades || {}).some((levels) =>
        Object.values(levels || {}).some((level) => level >= 3)
      ),
    reward: 800,
  },
  {
    id: 'painted',
    name: 'Custom Paint',
    description: 'Buy a paint job for your airframe',
    check: (profile) => (profile.skins || []).length > 1,
    reward: 600,
  },
  {
    id: 'exterminator',
    name: 'Exterminator',
    description: 'Destroy 100 hostile drones',
    check: (profile) => profile.stats.kills >= 100,
    reward: 3200,
  },
  {
    id: 'veteran',
    name: 'Veteran',
    description: 'Fly 25 missions',
    check: (profile) => profile.stats.runs >= 25,
    reward: 1600,
  },
  {
    id: 'squadron',
    name: 'Squadron Builder',
    description: 'Own four different airframes',
    check: (profile) => profile.owned.length >= 4,
    reward: 2400,
  },
  {
    id: 'overclocked',
    name: 'Overclocked',
    description: 'Take any garage module to level 5',
    check: (profile) =>
      Object.values(profile.upgrades || {}).some((levels) =>
        Object.values(levels || {}).some((level) => level >= 5)
      ),
    reward: 1800,
  },
  {
    id: 'arena-tour',
    name: 'Arena Tour',
    description: 'Clear a campaign level on three different arenas',
    check: (profile) =>
      Object.values(profile.campaign || {}).filter((level) => level >= 1).length >= 3,
    reward: 2000,
  },
  {
    id: 'boss-breaker',
    name: 'Boss Breaker',
    description: 'Clear level 5 of any arena',
    check: (profile) =>
      Object.values(profile.campaign || {}).some((level) => level >= 5),
    reward: 4000,
  },
  {
    id: 'marathon',
    name: 'Marathon',
    description: 'Survive five minutes in one Endless run',
    check: (profile) =>
      Object.values(profile.records?.endless || {}).some((best) => (best?.time ?? 0) >= 300),
    reward: 2400,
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
      race: { ...(saved.records?.race || {}) },
    },
    achievements: { ...(saved.achievements || {}) },
    upgrades: { ...(saved.upgrades || {}) },
    titles: Array.isArray(saved.titles) ? [...new Set(saved.titles.filter((entry) => typeof entry === 'string'))] : [],
    title: typeof saved.title === 'string' ? saved.title : '',
    skins: Array.isArray(saved.skins) ? [...saved.skins] : [...base.skins],
  };
  if (!Array.isArray(merged.owned) || merged.owned.length === 0) merged.owned = base.owned;
  // Wallet migration: `scrap` replaced `coins` when the roster landed.
  const wallet = saved.scrap ?? saved.coins;
  merged.scrap = Math.max(0, Math.round(Number(wallet) || 0));
  // Legacy catalog ids map onto the closest chassis; unknown ids are dropped.
  const knownFrames = new Set(AIRFRAME_ORDER);
  merged.owned = [
    ...new Set(
      (Array.isArray(saved.owned) ? saved.owned : [])
        .map((id) => LEGACY_AIRFRAME_IDS[id] ?? id)
        .filter((id) => knownFrames.has(id))
    ),
  ];
  if (!merged.owned.includes(STARTER_AIRFRAME_ID)) merged.owned.unshift(STARTER_AIRFRAME_ID);
  // A frame that is no longer owned, or whose operation is no longer cleared,
  // falls back to the starter instead of flying something locked.
  if (
    !merged.owned.includes(merged.equipped) ||
    !airframeUnlocked(merged, airframeById(merged.equipped))
  ) {
    merged.equipped = STARTER_AIRFRAME_ID;
  }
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

export function addScrap(profile, amount) {
  if (!amount) return profile;
  return { ...profile, scrap: Math.max(0, profile.scrap + amount) };
}

/**
 * Buy an airframe. The campaign gate is checked here as well as in the shop,
 * so no UI path can buy a frame whose operation has not been cleared.
 */
export function buyDrone(profile, drone) {
  if (profile.owned.includes(drone.id)) return profile;
  if (!airframeUnlocked(profile, airframeById(drone.id))) return profile;
  if (profile.scrap < drone.cost) return profile;
  return {
    ...profile,
    scrap: profile.scrap - drone.cost,
    owned: [...profile.owned, drone.id],
    equipped: drone.id,
  };
}

export function equipDrone(profile, droneId) {
  if (!profile.owned.includes(droneId)) return profile;
  if (!airframeUnlocked(profile, airframeById(droneId))) return profile;
  return { ...profile, equipped: droneId };
}

/**
 * Buy one level of a garage module for an owned airframe. Returns the same
 * profile when the frame is not owned, the module is maxed or Scrap is short.
 */
export function buyUpgrade(profile, drone, moduleId) {
  if (!profile.owned.includes(drone.id)) return profile;
  const levels = profile.upgrades?.[drone.id] || {};
  const level = Math.min(MAX_UPGRADE_LEVEL, Math.max(0, Math.floor(Number(levels[moduleId]) || 0)));
  if (level >= MAX_UPGRADE_LEVEL) return profile;
  const cost = upgradeCost(level);
  if (profile.scrap < cost) return profile;
  return {
    ...profile,
    scrap: profile.scrap - cost,
    upgrades: {
      ...profile.upgrades,
      [drone.id]: { ...levels, [moduleId]: level + 1 },
    },
  };
}

/** Paints are owned once and auto-equipped on purchase. */
export function buySkin(profile, skin) {
  if (profile.skins.includes(skin.id) || profile.scrap < skin.price) return profile;
  return {
    ...profile,
    scrap: profile.scrap - skin.price,
    skins: [...profile.skins, skin.id],
    skin: skin.id,
  };
}

export function equipSkin(profile, skinId) {
  if (!profile.skins.includes(skinId)) return profile;
  return { ...profile, skin: skinId };
}

export function recordKills(profile, count, scrapEach) {
  if (count <= 0) return profile;
  return {
    ...profile,
    scrap: profile.scrap + count * scrapEach,
    stats: { ...profile.stats, kills: profile.stats.kills + count },
  };
}

/** The stored best for a map/level, or null when none has been set. */
export function bestRun(profile, mode, mapId, level) {
  if (mode === 'campaign') return profile.records?.campaign?.[mapId]?.[level] ?? null;
  if (mode === 'endless') return profile.records?.endless?.[mapId] ?? null;
  if (mode === 'race') return profile.records?.race?.[mapId] ?? null;
  return null;
}

export function recordRun(
  profile,
  { mode = 'campaign', mapId, level, cleared, reward, time = 0, kills = 0, gates = 0 }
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
  } else if (mode === 'race' && time > 0) {
    // A time trial is ranked by the course clock, lowest first.
    const previous = records.race[mapId];
    if (!previous || time < previous.time) {
      records = { ...records, race: { ...records.race, [mapId]: { time, gates } } };
    }
  }

  return {
    ...profile,
    scrap: profile.scrap + (cleared ? reward : 0),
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
 * Daily challenge finish: the run pays Scrap and counts toward lifetime stats,
 * but it must not touch campaign progress or record books. A daily can be on
 * an arena the pilot has not unlocked, so writing `campaign[mapId]` there would
 * hand out levels the story has not reached.
 */
export function recordDailyFinish(profile, { cleared = false, reward = 0 } = {}) {
  return {
    ...profile,
    scrap: profile.scrap + (cleared ? Math.max(0, Math.round(Number(reward) || 0)) : 0),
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
      scrap: next.scrap + achievement.reward,
      achievements: { ...next.achievements, [achievement.id]: Date.now() },
    };
    unlocked.push(achievement);
  }
  return { profile: next, unlocked };
}
