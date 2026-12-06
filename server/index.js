import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultProfile } from '../src/game/profileDefaults.js';
import { attachBattleRoyaleRelay } from './battleRoyale.js';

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

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'AUTH_REQUIRED' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = {
      id: Number(payload.sub),
      username: payload.username,
    };
    if (!Number.isInteger(req.user.id)) throw new Error('Bad subject');
    return next();
  } catch {
    return res.status(401).json({ error: 'INVALID_TOKEN' });
  }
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

// Serve the production build from the same origin as the relay. LAN players
// only need one host and one port; the Vite dev server proxies `/ws` instead.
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
  console.log(`[auth+royale] listening on http://${HOST}:${PORT} · database ${dbPath}`);
});
const battleRelay = attachBattleRoyaleRelay(server);

function shutdown() {
  battleRelay.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app, db };
