/**
 * Local-only developer account.
 *
 * `DEV / DEV` is intercepted in the shell before any network request: it never
 * creates a server session and never syncs, so it works with the companion
 * server stopped. The session marker survives a reload; logging out restores
 * the guest save that was active when the dev account was opened.
 *
 * Everything is unlocked and the wallet is effectively infinite so a tester can
 * jump straight to any airframe, module, paint, operation, Dreadnought or INTEL
 * entry without grinding.
 */
import { DRONES } from '../config/dronesConfig';
import { MAPS } from '../config/mapsConfig';
import { ACHIEVEMENTS, normalizeProfile } from './profile';
import { MAX_UPGRADE_LEVEL, SKINS, UPGRADE_MODULES } from './upgrades';

const DEV_SESSION_KEY = 'drone-combat-dev-v1';
export const DEV_SCRAP = 999_999_999;

/**
 * Dev tools exist only in a development build (`npm run dev`) or in a build
 * that asks for them with `VITE_DEV_TOOLS=true`. A production bundle ignores
 * the DEV account, so the known `DEV / DEV` password cannot unlock it. Every
 * entry point — the credential check, a stored dev session and the panel —
 * reads this one flag.
 */
export const DEV_TOOLS_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === 'true';

export function isDevCredentials(username, password) {
  if (!DEV_TOOLS_ENABLED) return false;
  return String(username ?? '').trim().toUpperCase() === 'DEV' && password === 'DEV';
}

export function isDevSession() {
  // A marker written by a dev build must not open the tools in a release
  // build; the flag, not the marker, decides.
  if (!DEV_TOOLS_ENABLED) return false;
  try {
    return window.localStorage.getItem(DEV_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function setDevSession(active) {
  try {
    if (active) window.localStorage.setItem(DEV_SESSION_KEY, '1');
    else window.localStorage.removeItem(DEV_SESSION_KEY);
  } catch {
    // Private mode: the in-memory dev session still works for this tab.
  }
}

/** Build the all-content test profile, preserving the current equipped frame. */
export function createDevProfile(baseProfile) {
  const upgrades = {};
  for (const drone of DRONES) {
    upgrades[drone.id] = Object.fromEntries(
      UPGRADE_MODULES.map((module) => [module.id, MAX_UPGRADE_LEVEL])
    );
  }

  const achievements = {};
  for (const achievement of ACHIEVEMENTS) achievements[achievement.id] = Date.now();

  return normalizeProfile({
    ...(baseProfile || {}),
    scrap: DEV_SCRAP,
    owned: DRONES.map((drone) => drone.id),
    equipped: DRONES.some((drone) => drone.id === baseProfile?.equipped)
      ? baseProfile.equipped
      : DRONES[0].id,
    campaign: Object.fromEntries(MAPS.map((map) => [map.id, 5])),
    stats: { kills: 999, runs: 50, cleared: 50 },
    achievements,
    upgrades,
    skins: SKINS.map((skin) => skin.id),
    skin: baseProfile?.skin ?? 'factory',
  });
}
