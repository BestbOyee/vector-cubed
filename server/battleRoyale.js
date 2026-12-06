import { WebSocketServer } from 'ws';

/**
 * Lightweight Battle Royale room relay.
 *
 * The server never simulates flight. It owns the parts that must agree between
 * devices — room membership, the match clock, the ion-ring timeline, health and
 * eliminations — while each browser flies its own drone and streams transforms.
 */
const MAX_PILOTS = 32;
const SNAPSHOT_MS = 1000 / 15;
const ZONE_TICK_MS = 500;
const ROOM_IDLE_MS = 10 * 60 * 1000;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_HULL = 1000;
const MAX_HIT_DAMAGE = 120;
const DROP_ALTITUDE = 320;
const CACHE_TYPES = new Set(['shield', 'overclock', 'ammo']);

// Phase windows in seconds. Radius is a fraction of the arena's play radius;
// the ring centre eases toward `finalX/finalZ` over the same timeline. The
// collapse lands on 240 m / 120 m / 35 m for a 390 m arena at 4:30.
const ZONE_PHASES = [
  { key: 'STABLE', start: 0, end: 20, from: 1, to: 1, dps: 4 },
  { key: 'COLLAPSE I', start: 20, end: 120, from: 1, to: 0.6154, dps: 4 },
  { key: 'COLLAPSE II', start: 120, end: 210, from: 0.6154, to: 0.3077, dps: 9 },
  { key: 'FINAL VORTEX', start: 210, end: 270, from: 0.3077, to: 0.0897, dps: 15 },
];

const rooms = new Map();
const socketPlayers = new Map();
let nextPlayerId = 1;
let nextMatchId = 1;

function send(socket, message) {
  if (socket.readyState === 1) socket.send(JSON.stringify(message));
}

function broadcast(room, message, except = null) {
  const encoded = JSON.stringify(message);
  for (const player of room.players.values()) {
    if (player.socket === except) continue;
    if (player.socket.readyState === 1) player.socket.send(encoded);
  }
}

function cleanText(value, max = 16) {
  if (typeof value !== 'string') return '';
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, max);
}

function cleanId(value) {
  return typeof value === 'string' ? value.slice(0, 24) : '';
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function makeRoomCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  throw new Error('ROOM_CODE_EXHAUSTED');
}

function uniqueCallsign(room, callsign) {
  const base = callsign || 'PILOT';
  const taken = new Set([...room.players.values()].map((player) => player.callsign.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let suffix = 2; suffix < 99; suffix++) {
    const next = `${base.slice(0, 13)}-${suffix}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
  return `${base.slice(0, 12)}-${Math.floor(Math.random() * 90 + 10)}`;
}

function publicPlayer(player) {
  return {
    id: player.id,
    callsign: player.callsign,
    droneId: player.droneId,
    alive: player.alive,
    health: Math.max(0, Math.round(player.health)),
    maxHealth: player.maxHealth,
    kills: player.kills,
    isHost: player.id === player.room.hostId,
  };
}

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    mapId: room.mapId,
    arenaRadius: room.arenaRadius,
    maxPilots: MAX_PILOTS,
    state: room.state,
    players: [...room.players.values()].map(publicPlayer),
  };
}

function zoneAt(room, now = Date.now()) {
  const elapsed = Math.max(0, (now - room.startedAt) / 1000);
  let phase = ZONE_PHASES[ZONE_PHASES.length - 1];
  for (const candidate of ZONE_PHASES) {
    if (elapsed < candidate.end) {
      phase = candidate;
      break;
    }
  }
  const span = Math.max(0.001, phase.end - phase.start);
  const progress = Math.min(1, Math.max(0, (elapsed - phase.start) / span));
  const radiusFactor = phase.from + (phase.to - phase.from) * progress;
  const centerProgress = Math.min(1, Math.max(0, elapsed / ZONE_PHASES[ZONE_PHASES.length - 1].end));
  const finalRadius = room.arenaRadius * ZONE_PHASES[ZONE_PHASES.length - 1].to;
  return {
    radius: Math.max(finalRadius, room.arenaRadius * radiusFactor),
    cx: room.finalX * centerProgress,
    cz: room.finalZ * centerProgress,
    phase: phase.key,
    damagePerSecond: phase.dps,
    closing: phase.from !== phase.to,
    nextChangeIn: Math.max(0, Math.ceil(phase.end - elapsed)),
    finalRadius,
  };
}

function roomSnapshot(room, now) {
  const zone = zoneAt(room, now);
  return {
    type: 'snapshot',
    now,
    elapsed: Math.max(0, (now - room.startedAt) / 1000),
    zone,
    players: [...room.players.values()].map((player) => ({
      ...publicPlayer(player),
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      pitch: player.pitch,
      roll: player.roll,
      vx: player.vx,
      vy: player.vy,
      vz: player.vz,
    })),
  };
}

function livePlayers(room) {
  return [...room.players.values()].filter((player) => player.alive);
}

function finishMatch(room, now) {
  if (room.state !== 'playing') return;
  const survivors = livePlayers(room);
  // A kill is not a match end while two or more pilots are still transmitting.
  // This is the rule that makes 3–32 pilot rooms last until the actual final
  // elimination instead of declaring the first survivor the winner.
  if (survivors.length > 1) return;
  room.state = 'ended';
  room.endedAt = now;
  const winner = survivors[0] ?? null;
  const standings = [...room.players.values()]
    .sort((a, b) => (Number(b.alive) - Number(a.alive)) || (b.kills - a.kills))
    .map(publicPlayer);
  broadcast(room, {
    type: 'matchEnd',
    winner: winner ? publicPlayer(winner) : null,
    standings,
    elapsed: Math.max(0, (now - room.startedAt) / 1000),
    room: publicRoom(room),
  });
}

function eliminate(room, victim, attackerId = null, weapon = 'ION RING', now = Date.now()) {
  if (!victim.alive || room.state !== 'playing') return;
  victim.alive = false;
  victim.health = 0;
  victim.eliminatedAt = now;
  const killer = attackerId ? room.players.get(attackerId) : null;
  if (killer && killer !== victim && killer.alive) killer.kills += 1;

  broadcast(room, {
    type: 'eliminated',
    victimId: victim.id,
    victimCallsign: victim.callsign,
    killerId: killer && killer !== victim ? killer.id : null,
    killerCallsign: killer && killer !== victim ? killer.callsign : null,
    weapon,
    remaining: livePlayers(room).length,
    elapsed: Math.max(0, (now - room.startedAt) / 1000),
  });
  finishMatch(room, now);
}

function applyDamage(room, target, amount, attackerId, source, now = Date.now()) {
  if (!target.alive || room.state !== 'playing') return;
  const damage = clampNumber(amount, 1, source === 'zone' ? 500 : MAX_HIT_DAMAGE, 1);
  target.health = Math.max(0, target.health - damage);
  broadcast(room, {
    type: 'damage',
    targetId: target.id,
    amount: Math.round(damage),
    health: target.health,
    maxHealth: target.maxHealth,
    source,
    attackerId,
  });
  if (target.health <= 0) eliminate(room, target, attackerId, source, now);
}

function leaveRoom(player, notify = true) {
  const room = player.room;
  if (!room) return;
  room.players.delete(player.id);
  socketPlayers.delete(player.socket);
  if (notify) send(player.socket, { type: 'left' });

  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === player.id) {
    room.hostId = room.players.keys().next().value;
  }

  if (room.state === 'playing') {
    if (player.alive) eliminate(room, player, null, 'DISCONNECT', Date.now());
  } else if (room.state === 'lobby') {
    broadcast(room, { type: 'lobby', room: publicRoom(room) });
  }
}

function createPlayer(socket, payload, room) {
  const callsign = uniqueCallsign(room, cleanText(payload.callsign, 16));
  const droneId = cleanText(payload.droneId, 24) || 'xray';
  const hull = Math.round(clampNumber(payload.hull, 100, 5000, DEFAULT_HULL));
  return {
    id: nextPlayerId++,
    socket,
    room,
    callsign,
    droneId,
    maxHealth: hull,
    health: hull,
    alive: false,
    kills: 0,
    x: 0,
    y: DROP_ALTITUDE,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    lastStateAt: 0,
    lastPickupAt: 0,
    spawn: null,
  };
}

function startMatch(room, now = Date.now()) {
  if (room.state !== 'lobby' || room.players.size < 2) return;
  room.state = 'playing';
  room.startedAt = now;
  room.matchId = nextMatchId++;
  room.finalX = (Math.random() - 0.5) * room.arenaRadius * 0.34;
  room.finalZ = (Math.random() - 0.5) * room.arenaRadius * 0.34;
  room.pickedCaches = new Set();
  const players = [...room.players.values()];
  const startRadius = room.arenaRadius * 0.9;
  const spawnRadius = Math.min(220, startRadius * 0.46);
  const baseAngle = Math.random() * Math.PI * 2;

  players.forEach((player, index) => {
    const angle = baseAngle + (index / players.length) * Math.PI * 2;
    const x = Math.cos(angle) * spawnRadius;
    const z = Math.sin(angle) * spawnRadius;
    const yaw = Math.atan2(-x, -z);
    player.x = x;
    player.y = DROP_ALTITUDE;
    player.z = z;
    player.yaw = yaw;
    player.pitch = -0.5;
    player.roll = 0;
    player.vx = 0;
    player.vy = -24;
    player.vz = 0;
    player.health = player.maxHealth;
    player.alive = true;
    player.kills = 0;
    player.spawn = { x, y: player.y, z, yaw };
    player.lastStateAt = now;
  });

  const zone = zoneAt(room, now);
  for (const player of players) {
    send(player.socket, {
      type: 'matchStart',
      selfId: player.id,
      matchId: room.matchId,
      startedAt: room.startedAt,
      serverNow: now,
      spawn: player.spawn,
      room: publicRoom(room),
      zone,
    });
  }
}

function handleMessage(socket, raw) {
  let message;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    send(socket, { type: 'error', error: 'INVALID_MESSAGE' });
    return;
  }
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'ping') {
    send(socket, { type: 'pong', t: message.t });
    return;
  }

  const player = socketPlayers.get(socket);
  if (!player) {
    if (message.type !== 'create' && message.type !== 'join') {
      send(socket, { type: 'error', error: 'JOIN_FIRST' });
      return;
    }

    const now = Date.now();
    let room = null;
    if (message.type === 'create') {
      const code = makeRoomCode();
      room = {
        code,
        hostId: null,
        mapId: cleanText(message.mapId, 24) || 'verdant',
        arenaRadius: clampNumber(message.arenaRadius, 200, 450, 390),
        state: 'lobby',
        players: new Map(),
        createdAt: now,
        touchedAt: now,
        startedAt: 0,
        endedAt: 0,
        finalX: 0,
        finalZ: 0,
        pickedCaches: new Set(),
      };
      rooms.set(code, room);
    } else {
      const code = cleanText(message.code, 8).toUpperCase();
      room = rooms.get(code);
      if (!room) {
        send(socket, { type: 'error', error: 'ROOM_NOT_FOUND' });
        return;
      }
      if (room.state !== 'lobby') {
        send(socket, { type: 'error', error: 'MATCH_IN_PROGRESS' });
        return;
      }
      if (room.players.size >= MAX_PILOTS) {
        send(socket, { type: 'error', error: 'ROOM_FULL' });
        return;
      }
    }

    const created = createPlayer(socket, message, room);
    room.players.set(created.id, created);
    room.touchedAt = now;
    if (!room.hostId) room.hostId = created.id;
    socketPlayers.set(socket, created);
    send(socket, {
      type: 'roomJoined',
      selfId: created.id,
      room: publicRoom(room),
    });
    broadcast(room, { type: 'lobby', room: publicRoom(room) });
    return;
  }

  const room = player.room;
  room.touchedAt = Date.now();

  switch (message.type) {
    case 'start':
      if (player.id !== room.hostId) {
        send(socket, { type: 'error', error: 'HOST_ONLY' });
        return;
      }
      startMatch(room);
      return;
    case 'state': {
      if (room.state !== 'playing' || !player.alive) return;
      player.x = clampNumber(message.x, -1000, 1000, player.x);
      player.y = clampNumber(message.y, 0, 500, player.y);
      player.z = clampNumber(message.z, -1000, 1000, player.z);
      player.yaw = clampNumber(message.yaw, -Math.PI * 4, Math.PI * 4, player.yaw);
      player.pitch = clampNumber(message.pitch, -Math.PI * 2, Math.PI * 2, player.pitch);
      player.roll = clampNumber(message.roll, -Math.PI * 2, Math.PI * 2, player.roll);
      player.vx = clampNumber(message.vx, -100, 100, 0);
      player.vy = clampNumber(message.vy, -100, 100, 0);
      player.vz = clampNumber(message.vz, -100, 100, 0);
      player.lastStateAt = Date.now();
      return;
    }
    case 'hit': {
      if (room.state !== 'playing' || !player.alive) return;
      const target = room.players.get(Number(message.targetId));
      if (!target || target === player || !target.alive) return;
      applyDamage(
        room,
        target,
        message.damage,
        player.id,
        cleanText(message.source, 16) || 'LASER'
      );
      return;
    }
    case 'selfHit': {
      if (room.state !== 'playing' || !player.alive) return;
      applyDamage(room, player, message.damage, null, cleanText(message.source, 16) || 'IMPACT');
      return;
    }
    case 'pickup': {
      if (room.state !== 'playing' || !player.alive) return;
      const cacheId = cleanId(message.cacheId);
      const cacheType = cleanText(message.cacheType, 12).toLowerCase();
      const now = Date.now();
      if (!cacheId || !CACHE_TYPES.has(cacheType)) return;
      if (room.pickedCaches.has(cacheId)) return;
      if (now - player.lastPickupAt < 700) return;
      player.lastPickupAt = now;
      room.pickedCaches.add(cacheId);
      if (cacheType === 'shield') {
        player.health = Math.min(player.maxHealth, player.health + 300);
      }
      broadcast(room, {
        type: 'pickup',
        cacheId,
        cacheType,
        playerId: player.id,
        callsign: player.callsign,
        health: player.health,
        maxHealth: player.maxHealth,
      });
      return;
    }
    case 'leave':
      leaveRoom(player);
      return;
    default:
      send(socket, { type: 'error', error: 'UNKNOWN_MESSAGE' });
  }
}

function zoneTick() {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.state !== 'playing') continue;
    const zone = zoneAt(room, now);
    for (const player of room.players.values()) {
      if (!player.alive) continue;
      const distance = Math.hypot(player.x - zone.cx, player.z - zone.cz);
      if (distance <= zone.radius) continue;
      // Zone percentages scale with the joined airframe's hull, exactly like
      // the HUD's "% hull/s" label. A 1000-hull chassis loses 40 hull/s in
      // phase 1 and 150 hull/s in the final vortex.
      const damage = player.maxHealth * (zone.damagePerSecond / 100) * (ZONE_TICK_MS / 1000);
      applyDamage(room, player, damage, null, 'zone', now);
    }
  }
}

function snapshotTick() {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.state !== 'playing') continue;
    broadcast(room, roomSnapshot(room, now));
  }
}

export function attachBattleRoyaleRelay(server) {
  // The relay can share a server with something else that upgrades — Vite's HMR
  // socket, for one. `ws` with `{ server, path }` answers every other upgrade
  // with a 400, so claim `/ws` ourselves and leave the rest alone.
  const wss = new WebSocketServer({ noServer: true });
  const onUpgrade = (request, socket, head) => {
    let pathname;
    try {
      pathname = new URL(request.url, 'http://localhost').pathname;
    } catch {
      return;
    }
    if (pathname !== '/ws') return;
    wss.handleUpgrade(request, socket, head, (client) => {
      wss.emit('connection', client, request);
    });
  };
  server.on('upgrade', onUpgrade);
  const snapshotTimer = setInterval(snapshotTick, SNAPSHOT_MS);
  const zoneTimer = setInterval(zoneTick, ZONE_TICK_MS);
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.players.size === 0 && now - room.touchedAt > ROOM_IDLE_MS) rooms.delete(room.code);
    }
  }, 60_000);

  wss.on('connection', (socket) => {
    socket.on('message', (raw) => handleMessage(socket, raw));
    socket.on('close', () => {
      const player = socketPlayers.get(socket);
      if (player) leaveRoom(player, false);
    });
    socket.on('error', () => {
      const player = socketPlayers.get(socket);
      if (player) leaveRoom(player, false);
    });
  });

  const close = () => {
    clearInterval(snapshotTimer);
    clearInterval(zoneTimer);
    clearInterval(cleanupTimer);
    server.off('upgrade', onUpgrade);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  };

  return { wss, close };
}
