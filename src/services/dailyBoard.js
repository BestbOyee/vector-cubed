/**
 * Daily challenge board client.
 *
 * Every call is best-effort: a guest, an offline server or an expired token
 * must never block the run. Failures surface as `AuthError` codes the caller
 * can ignore, exactly like `services/auth`.
 */
import { AuthError, getToken } from './auth';

const API_BASE = '/api';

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
    data = null;
  }

  if (!response.ok) {
    throw new AuthError(data?.error || 'SERVER_ERROR', response.status);
  }
  return data;
}

/** Top cleared times for a day, plus the caller's own row when signed in. */
export async function fetchDailyBoard(dateKey) {
  const token = getToken();
  const data = await api(`/daily?date=${encodeURIComponent(dateKey)}`, { token });
  return {
    board: Array.isArray(data?.board) ? data.board : [],
    self: data?.self ?? null,
  };
}

/**
 * Reserve today's attempt server-side. A 409 with DAILY_USED means another
 * device already spent it, which the caller must respect.
 */
export async function startDailyAttempt(dateKey) {
  const token = getToken();
  if (!token) return { ok: false, guest: true };
  const data = await api('/daily/start', {
    method: 'POST',
    body: { date: dateKey },
    token,
  });
  return { ok: true, date: data?.date ?? dateKey };
}

/** Post the finished run. Only one submit per account per day is accepted. */
export async function submitDailyRun(dateKey, { time, kills, cleared, telemetry }) {
  const token = getToken();
  if (!token) return { ok: false, guest: true };
  const data = await api('/daily/submit', {
    method: 'POST',
    body: {
      date: dateKey,
      time: Math.max(0, Math.round(Number(time) || 0)),
      kills: Math.max(0, Math.round(Number(kills) || 0)),
      cleared: Boolean(cleared),
      telemetry: telemetry ?? null,
    },
    token,
  });
  return { ok: true, rank: data?.rank ?? null };
}
