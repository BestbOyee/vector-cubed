/**
 * Ghost storage: one best path per arena and level, kept beside the profile in
 * its own localStorage slot.
 *
 * Ghosts are deliberately local-only. They are the largest thing a run writes,
 * and a cloud profile has a hard size limit shared with the actual save, so a
 * few hundred KB of flight paths would be the wrong thing to sync. Clearing a
 * ghost costs the pilot a race partner, never progress.
 */
const STORAGE_KEY = 'drone-combat-ghosts-v1';
// Four arenas x five levels plus a couple of Endless paths; the oldest entry is
// dropped once the shelf is full.
const MAX_TRACKS = 24;

/** `campaign:verdant:3` — one slot per raceable run. */
export function ghostTrackKey({ mode = 'campaign', mapId, level }) {
  return `${mode}:${mapId}:${level ?? 1}`;
}

function readStore() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store) {
  const keys = Object.keys(store);
  if (keys.length > MAX_TRACKS) {
    keys
      .sort((a, b) => (store[a]?.savedAt ?? 0) - (store[b]?.savedAt ?? 0))
      .slice(0, keys.length - MAX_TRACKS)
      .forEach((key) => delete store[key]);
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Quota or private mode: the run still plays, the ghost just is not kept.
  }
}

export function loadGhostTrack(key) {
  const entry = readStore()[key];
  return entry?.track ?? null;
}

/** Save (or replace) the path for a slot. Returns false when storage refuses. */
export function saveGhostTrack(key, track) {
  if (!key || !track?.data) return false;
  const store = readStore();
  store[key] = { savedAt: Date.now(), track };
  writeStore(store);
  // Confirm the write landed: a full quota rejects the set and would otherwise
  // report a save that the next run cannot find.
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    return Boolean(JSON.parse(raw)?.[key]?.track?.data);
  } catch {
    return false;
  }
}

export function hasGhostTrack(key) {
  return Boolean(loadGhostTrack(key));
}

export function clearGhostStore() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
