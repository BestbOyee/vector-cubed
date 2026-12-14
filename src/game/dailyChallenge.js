/**
 * Daily challenge: one date-stamped attempt, the same arena and level for
 * every pilot, and one score row per account per day.
 *
 * The date is UTC so a "day" is one board worldwide. The plan is derived from
 * that date with FNV-1a, so every client computes the same arena and level with
 * no server round trip and no stored table to migrate.
 *
 * Attempts are gated locally first (guests included) and confirmed by the
 * companion server when the pilot is signed in. A local gate keeps the rule
 * working with the server offline; the server gate is the one that cannot be
 * reset by clearing storage.
 */
import { MAPS } from '../config/mapsConfig';
import { hashSeed } from '../utils/hashSeed';
import { LEVELS_PER_MAP } from './CampaignRun';

export const DAILY_STORAGE_KEY = 'drone-combat-daily-v1';
const KEEP_DAYS = 21;

/** The UTC day key, e.g. `2026-12-14`. */
export function dailyDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function isDailyDateKey(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// The date hash is shared with perks and the time trial, so it lives in one
// place and every seeded pick matches across modules.
export { hashSeed };

/**
 * The one arena and level for a date. Both are picked from the whole roster,
 * so a daily can land on an arena the pilot has not unlocked yet: that is the
 * point of a challenge, and the run bypasses the campaign gate.
 */
export function dailyPlan(dateKey = dailyDateKey()) {
  const key = isDailyDateKey(dateKey) ? dateKey : dailyDateKey();
  const seed = hashSeed(`vector3:${key}`);
  const map = MAPS[seed % MAPS.length] ?? MAPS[0];
  const level = 1 + ((seed >>> 9) % LEVELS_PER_MAP);
  return { dateKey: key, seed, mapId: map.id, mapName: map.name, level };
}

function readStore() {
  try {
    const raw = window.localStorage.getItem(DAILY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store) {
  // Keep the recent fortnight only: this is a scoreboard cache, not a save.
  const keys = Object.keys(store).sort().slice(-KEEP_DAYS);
  const trimmed = Object.fromEntries(keys.map((key) => [key, store[key]]));
  try {
    window.localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Private mode/quota: the attempt still counts for this tab.
  }
}

export function loadDailyState() {
  return readStore();
}

/** The saved attempt for a date, or null when the day is still open. */
export function dailyEntry(dateKey) {
  return readStore()[dateKey] ?? null;
}

export function dailyAttemptUsed(dateKey) {
  return Boolean(readStore()[dateKey]);
}

/** Spend the attempt. Returns false when the day was already used. */
export function markDailyAttempt(dateKey, plan = null) {
  const store = readStore();
  if (store[dateKey]) return false;
  store[dateKey] = {
    attemptedAt: Date.now(),
    mapId: plan?.mapId ?? null,
    level: plan?.level ?? null,
    result: null,
  };
  writeStore(store);
  return true;
}

/** Attach the finished run to the spent attempt; keeps the fastest clear. */
export function recordDailyResult(dateKey, result) {
  const store = readStore();
  const entry = store[dateKey] ?? { attemptedAt: Date.now(), mapId: null, level: null };
  const previous = entry.result;
  const better =
    !previous ||
    (result.cleared && (!previous.cleared || result.time < previous.time)) ||
    (!result.cleared && !previous.cleared && result.time > previous.time);
  if (better) {
    entry.result = {
      cleared: Boolean(result.cleared),
      time: Math.max(0, Math.round(Number(result.time) || 0)),
      kills: Math.max(0, Math.round(Number(result.kills) || 0)),
    };
  }
  store[dateKey] = entry;
  writeStore(store);
  return store[dateKey].result;
}

/** Forget the day (DEV only: the panel uses it to retest the flow). */
export function clearDailyAttempt(dateKey) {
  const store = readStore();
  delete store[dateKey];
  writeStore(store);
}

/** `MM:SS` for the daily card and the debrief line. */
export function formatDailyTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
