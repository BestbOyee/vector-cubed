/**
 * Username/password accounts and local-first cloud sync.
 *
 * The JWT lives in localStorage; the profile keeps its own local storage slot
 * in `profile.js`. Every network call here is cancellable-by-absence: if the
 * token disappears (logout, expiry) callers become guests again without
 * throwing into the render tree.
 *
 * Sync cadence is intentionally coarse. `scheduleProfileSync` debounces every
 * profile change, while `flushProfileSync` is called at run end, and a
 * `keepalive` PUT fires on beforeunload.
 */

const API_BASE = '/api';
const TOKEN_KEY = 'drone-combat-token-v1';
const PILOT_KEY = 'drone-combat-pilot-v1';
const SYNC_DEBOUNCE_MS = 5000;

export class AuthError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

let syncTimer = null;
let latestProfile = null;
let syncing = false;
let queuedSync = false;
let beforeUnloadInstalled = false;

const authListeners = new Set();
const syncListeners = new Set();

let syncState = {
  status: 'idle', // idle | pending | syncing | synced | error
  error: null,
  lastSyncedAt: null,
};

function storageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode/quota: the in-memory session still works for this tab.
  }
}

function storageRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function getToken() {
  if (typeof window === 'undefined') return null;
  return storageGet(TOKEN_KEY);
}

export function getStoredUser() {
  if (!getToken()) return null;
  const raw = storageGet(PILOT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed?.username ? { username: parsed.username } : null;
  } catch {
    return null;
  }
}

export function isLoggedIn() {
  return Boolean(getToken() && getStoredUser());
}

function emitAuth(user) {
  for (const listener of authListeners) listener(user);
}

function emitSync(next) {
  syncState = { ...syncState, ...next };
  for (const listener of syncListeners) listener(syncState);
}

export function subscribeAuth(listener) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function subscribeSync(listener) {
  syncListeners.add(listener);
  listener(syncState);
  return () => syncListeners.delete(listener);
}

export function getSyncState() {
  return syncState;
}

export function commitSession({ token, user }) {
  if (!token || !user?.username) throw new AuthError('INVALID_SESSION');
  storageSet(TOKEN_KEY, token);
  storageSet(PILOT_KEY, JSON.stringify({ username: user.username }));
  emitAuth({ username: user.username });
  emitSync({ status: 'idle', error: null });
}

export function logout() {
  storageRemove(TOKEN_KEY);
  storageRemove(PILOT_KEY);
  syncTimer = null;
  latestProfile = null;
  syncing = false;
  queuedSync = false;
  emitAuth(null);
  emitSync({ status: 'idle', error: null });
}

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AuthError('SERVER_OFFLINE', 0);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // An empty/non-JSON body is treated as a server error below.
  }

  if (!response.ok) {
    throw new AuthError(data?.error || 'SERVER_ERROR', response.status);
  }
  return data;
}

/** Create an account. The session is not persisted until `commitSession`. */
export async function register(username, password) {
  return api('/register', {
    method: 'POST',
    body: { username, password },
  });
}

/** Validate credentials. The session is not persisted until `commitSession`. */
export async function login(username, password) {
  return api('/login', {
    method: 'POST',
    body: { username, password },
  });
}

export async function pullProfile() {
  const token = getToken();
  if (!token) throw new AuthError('AUTH_REQUIRED', 401);
  const data = await api('/profile', { token });
  if (!data?.profile) throw new AuthError('INVALID_PROFILE', 500);
  return data.profile;
}

async function pushProfile(profile) {
  const token = getToken();
  if (!token || !profile) return false;
  if (syncing) {
    queuedSync = true;
    latestProfile = profile;
    return false;
  }

  syncing = true;
  emitSync({ status: 'syncing', error: null });
  try {
    await api('/profile', { method: 'PUT', token, body: { profile } });
    if (!queuedSync) {
      emitSync({
        status: 'synced',
        error: null,
        lastSyncedAt: Date.now(),
      });
    }
    return true;
  } catch (error) {
    if (error?.status === 401) {
      // The token expired or the server was reset. Drop to guest mode instead
      // of retrying a doomed request forever.
      storageRemove(TOKEN_KEY);
      storageRemove(PILOT_KEY);
      emitAuth(null);
      emitSync({ status: 'idle', error: null });
    } else {
      emitSync({
        status: 'error',
        error: error?.code || 'SYNC_FAILED',
      });
    }
    return false;
  } finally {
    syncing = false;
    if (queuedSync) {
      const next = latestProfile;
      queuedSync = false;
      if (next) pushProfile(next);
    }
  }
}

/**
 * Remember the latest profile and push it after a quiet period. No-op for
 * guests, so the offline/local path never touches the network.
 */
export function scheduleProfileSync(profile) {
  if (!profile) return;
  latestProfile = profile;
  if (!isLoggedIn()) {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = null;
    return;
  }
  if (syncTimer) clearTimeout(syncTimer);
  emitSync({ status: 'pending', error: null });
  syncTimer = setTimeout(() => {
    syncTimer = null;
    pushProfile(latestProfile);
  }, SYNC_DEBOUNCE_MS);
}

/** Force a save now; used at run end and by the account UI. */
export function flushProfileSync(profile = latestProfile) {
  if (profile) latestProfile = profile;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (!isLoggedIn() || !latestProfile) return Promise.resolve(false);
  return pushProfile(latestProfile);
}

/**
 * Best-effort final save on tab close. `keepalive` lets the request outlive
 * the document; if the browser refuses it, the normal debounce has the data.
 */
export function installBeforeUnloadSync() {
  if (typeof window === 'undefined' || beforeUnloadInstalled) return;
  beforeUnloadInstalled = true;
  window.addEventListener('beforeunload', () => {
    const token = getToken();
    if (!token || !latestProfile) return;
    try {
      fetch(`${API_BASE}/profile`, {
        method: 'PUT',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ profile: latestProfile }),
      }).catch(() => {});
    } catch {
      // ignore: the debounced save is already queued
    }
  });
}
