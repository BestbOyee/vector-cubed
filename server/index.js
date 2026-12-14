import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultProfile } from '../src/game/profileDefaults.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-me-vector-cubed';
const TOKEN_TTL = process.env.TOKEN_TTL || '30d';
const BCRYPT_ROUNDS = 10;
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 72; // bcrypt truncates beyond 72 bytes
const PROFILE_MAX_BYTES = 200_000;

const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = process.env.GAME_DB_PATH || path.join(dataDir, 'game.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    profile_data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- One attempt per pilot per UTC day. started_at is written when the run is
  -- launched and submitted_at when it ends, so a client cannot retry a bad
  -- run by asking again: the primary key is the gate.
  CREATE TABLE IF NOT EXISTS daily_attempts (
    day TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    submitted_at TEXT,
    time REAL,
    kills INTEGER,
    cleared INTEGER,
    telemetry TEXT,
    PRIMARY KEY (day, user_id)
  );
`);

const insertUser = db.prepare(
  'INSERT INTO users (username, password_hash) VALUES (?, ?)'
);
const insertProfile = db.prepare(
  'INSERT INTO profiles (user_id, profile_data) VALUES (?, ?)'
);
const findUser = db.prepare(
  'SELECT id, username, password_hash FROM users WHERE username = ?'
);
const findProfile = db.prepare(
  'SELECT profile_data, updated_at FROM profiles WHERE user_id = ?'
);
const upsertProfile = db.prepare(`
  INSERT INTO profiles (user_id, profile_data, updated_at)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(user_id) DO UPDATE SET
    profile_data = excluded.profile_data,
    updated_at = datetime('now')
`);

const insertDailyAttempt = db.prepare(
  'INSERT INTO daily_attempts (day, user_id, username) VALUES (?, ?, ?)'
);
const findDailyAttempt = db.prepare(
  'SELECT day, username, started_at, submitted_at, time, kills, cleared FROM daily_attempts WHERE day = ? AND user_id = ?'
);
const submitDailyAttempt = db.prepare(`
  UPDATE daily_attempts
  SET submitted_at = datetime('now'), time = ?, kills = ?, cleared = ?, telemetry = ?
  WHERE day = ? AND user_id = ? AND submitted_at IS NULL
`);
const selectDailyBoard = db.prepare(`
  SELECT username, time, kills
  FROM daily_attempts
  WHERE day = ? AND submitted_at IS NOT NULL AND cleared = 1
  ORDER BY time ASC, submitted_at ASC
  LIMIT ?
`);
const selectDailyRank = db.prepare(`
  SELECT COUNT(*) AS faster
  FROM daily_attempts
  WHERE day = ? AND submitted_at IS NOT NULL AND cleared = 1 AND time < ?
`);

const createAccount = db.transaction((username, passwordHash) => {
  const result = insertUser.run(username, passwordHash);
  insertProfile.run(result.lastInsertRowid, JSON.stringify(defaultProfile()));
  return Number(result.lastInsertRowid);
});

function readProfile(userId) {
  const row = findProfile.get(userId);
  if (!row) {
    const starter = defaultProfile();
    upsertProfile.run(userId, JSON.stringify(starter));
    return starter;
  }
  try {
    return JSON.parse(row.profile_data);
  } catch {
    return defaultProfile();
  }
}

function issueToken(user) {
  return jwt.sign(
    { username: user.username },
    JWT_SECRET,
    { subject: String(user.id), expiresIn: TOKEN_TTL }
  );
}

function verifyToken(header) {
  const [scheme, token] = String(header || '').split(' ');
  if (scheme !== 'Bearer' || !token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const id = Number(payload.sub);
    if (!Number.isInteger(id)) return null;
    return { id, username: payload.username };
  } catch {
    return null;
  }
}

function authRequired(req, res, next) {
  req.user = verifyToken(req.headers.authorization);
  if (!req.user) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  return next();
}

// The daily board is public; the caller's own row is only attached when the
// request carries a valid token.
function authOptional(req, _res, next) {
  req.user = verifyToken(req.headers.authorization);
  return next();
}

function utcDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function isDayKey(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function validateCredentials(username, password) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username.trim())) {
    return 'INVALID_CALLSIGN';
  }
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) {
    return 'PASSWORD_TOO_SHORT';
  }
  if (password.length > PASSWORD_MAX) return 'PASSWORD_TOO_LONG';
  return null;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// The Vite dev/preview proxy makes requests same-origin, but localhost tools
// and a separately hosted client still need a narrow CORS allowance.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'vector-cubed-auth' });
});

app.post('/api/register', async (req, res) => {
  const { username, password } = req.body || {};
  const validation = validateCredentials(username, password);
  if (validation) return res.status(400).json({ error: validation });

  const callsign = username.trim();
  if (findUser.get(callsign)) {
    return res.status(409).json({ error: 'CALLSIGN_TAKEN' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const userId = createAccount(callsign, passwordHash);
    const user = { id: userId, username: callsign };
    return res.status(201).json({
      token: issueToken(user),
      user: { username: callsign },
      profile: readProfile(userId),
    });
  } catch (error) {
    // A concurrent registration can slip past the pre-check; the UNIQUE
    // constraint is the authority.
    if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: 'CALLSIGN_TAKEN' });
    }
    console.error('register failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'INVALID_CREDENTIALS' });
  }

  try {
    const row = findUser.get(username.trim());
    const valid = row ? await bcrypt.compare(password, row.password_hash) : false;
    if (!row || !valid) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    }
    const user = { id: row.id, username: row.username };
    return res.json({
      token: issueToken(user),
      user: { username: row.username },
      profile: readProfile(row.id),
    });
  } catch (error) {
    console.error('login failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

app.get('/api/profile', authRequired, (req, res) => {
  try {
    const row = findProfile.get(req.user.id);
    return res.json({
      profile: readProfile(req.user.id),
      updatedAt: row?.updated_at ?? null,
    });
  } catch (error) {
    console.error('profile read failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

app.put('/api/profile', authRequired, (req, res) => {
  const profile = req.body?.profile;
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    return res.status(400).json({ error: 'INVALID_PROFILE' });
  }

  let serialized;
  try {
    serialized = JSON.stringify(profile);
  } catch {
    return res.status(400).json({ error: 'INVALID_PROFILE' });
  }
  if (serialized.length > PROFILE_MAX_BYTES) {
    return res.status(413).json({ error: 'PROFILE_TOO_LARGE' });
  }

  try {
    upsertProfile.run(req.user.id, serialized);
    return res.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (error) {
    console.error('profile write failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

// ---- Daily challenge ------------------------------------------------------
// One attempt per account per UTC day. `start` reserves the day and `submit`
// closes it; the primary key is the gate, so no retry can buy a second run.

app.get('/api/daily', authOptional, (req, res) => {
  const day = isDayKey(req.query.date) ? req.query.date : utcDay();
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  try {
    const board = selectDailyBoard.all(day, limit);
    let self = null;
    if (req.user) {
      const row = findDailyAttempt.get(day, req.user.id);
      if (row) {
        const faster = row.submitted_at && row.cleared
          ? selectDailyRank.get(day, row.time).faster
          : null;
        self = {
          time: row.time,
          kills: row.kills,
          cleared: Boolean(row.cleared),
          submitted: Boolean(row.submitted_at),
          startedAt: row.started_at ?? null,
          rank: Number.isFinite(faster) ? faster + 1 : null,
        };
      }
    }
    return res.json({ day, board, self });
  } catch (error) {
    console.error('daily board failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

app.post('/api/daily/start', authRequired, (req, res) => {
  const day = req.body?.date;
  if (!isDayKey(day)) return res.status(400).json({ error: 'INVALID_DATE' });
  // Only today can be reserved: a client cannot pre-spend tomorrow.
  if (day !== utcDay()) return res.status(409).json({ error: 'DAILY_CLOSED' });

  try {
    insertDailyAttempt.run(day, req.user.id, req.user.username);
    return res.status(201).json({ ok: true, day });
  } catch (error) {
    if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: 'DAILY_USED' });
    }
    console.error('daily start failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

app.post('/api/daily/submit', authRequired, (req, res) => {
  const { date: day, time, kills, cleared, telemetry } = req.body || {};
  if (!isDayKey(day)) return res.status(400).json({ error: 'INVALID_DATE' });
  const seconds = Number(time);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 36000) {
    return res.status(400).json({ error: 'INVALID_TIME' });
  }
  const killCount = Math.max(0, Math.min(9999, Math.round(Number(kills) || 0)));
  let payload = null;
  if (telemetry && typeof telemetry === 'object') {
    try {
      const serialized = JSON.stringify(telemetry);
      payload = serialized.length <= 2000 ? serialized : null;
    } catch {
      payload = null;
    }
  }

  try {
    const attempt = findDailyAttempt.get(day, req.user.id);
    if (!attempt) return res.status(409).json({ error: 'DAILY_NOT_STARTED' });
    if (attempt.submitted_at) return res.status(409).json({ error: 'DAILY_SUBMITTED' });
    const result = submitDailyAttempt.run(
      Math.round(seconds),
      killCount,
      cleared ? 1 : 0,
      payload,
      day,
      req.user.id
    );
    if (!result.changes) return res.status(409).json({ error: 'DAILY_SUBMITTED' });
    const rank = cleared
      ? selectDailyRank.get(day, Math.round(seconds)).faster + 1
      : null;
    return res.json({ ok: true, rank });
  } catch (error) {
    console.error('daily submit failed', error);
    return res.status(500).json({ error: 'SERVER_ERROR' });
  }
});

// Serve the production build from the same origin so a single host can run the
// game with cloud accounts. Rooms are peer-to-peer and need no server.
const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { index: false }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'PROFILE_TOO_LARGE' });
  }
  console.error('request failed', error);
  return res.status(500).json({ error: 'SERVER_ERROR' });
});

const server = app.listen(PORT, HOST, () => {
  if (!process.env.JWT_SECRET) {
    console.warn('[auth] JWT_SECRET is not set; using the development fallback.');
  }
  console.log(`[auth] listening on http://${HOST}:${PORT} · database ${dbPath}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app, db };
