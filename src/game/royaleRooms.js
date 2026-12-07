/**
 * Sky Collapse room engine.
 *
 * The pilot who creates a room runs this module in their browser: they own
 * membership, the match clock, the ion-ring timeline, health, cache claims and
 * eliminations. It never simulates flight and knows nothing about the broker or
 * WebSocket — a connection is anything with `send(message)` and `ready`.
 */
const MAX_PILOTS = 32;
const SNAPSHOT_MS = 1000 / 15;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ZONE_TICK_MS = 500;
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

export function makeRoomCode(taken = () => false) {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
    if (!taken(code)) return code;
  }
  throw new Error('ROOM_CODE_EXHAUSTED');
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

export function createRoyaleRooms({ now = () => Date.now() } = {}) {
  const rooms = new Map();
  const players = new Map();
  let nextPlayerId = 1;
  let nextMatchId = 1;

  const send = (connection, message) => {
    if (connection?.ready === false) return;
    connection?.send(message);
  };

  // Room-wide updates are one shared packet: the relay transport publishes that
  // object once per tick instead of once per pilot. Per-pilot answers
  // (`roomJoined`, `matchStart`, `error`) go through `send` and stay unmarked.
  const broadcast = (room, message) => {
    const packet = { ...message, scope: 'room' };
    for (const player of room.players.values()) send(player.connection, packet);
  };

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

  function roomSnapshot(room, at) {
    const zone = zoneAt(room, at);
    return {
      type: 'snapshot',
      now: at,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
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

  function finishMatch(room, at) {
    if (room.state !== 'playing') return;
    const survivors = livePlayers(room);
    // A kill is not a match end while two or more pilots are still transmitting.
    if (survivors.length > 1) return;
    room.state = 'ended';
    room.endedAt = at;
    const winner = survivors[0] ?? null;
    const standings = [...room.players.values()]
      .sort((a, b) => (Number(b.alive) - Number(a.alive)) || (b.kills - a.kills))
      .map(publicPlayer);
    broadcast(room, {
      type: 'matchEnd',
      winner: winner ? publicPlayer(winner) : null,
      standings,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
      room: publicRoom(room),
    });

    // The room outlives the match. Every pilot keeps their seat, the roster is
    // reset to a clean lobby and the host's Launch button starts the next drop
    // for the same code, so nobody has to re-join between games.
    room.state = 'lobby';
    for (const player of room.players.values()) {
      player.alive = true;
      player.health = player.maxHealth;
      player.kills = 0;
    }
    broadcast(room, { type: 'lobby', room: publicRoom(room) });
  }

  function eliminate(room, victim, attackerId = null, weapon = 'ION RING', at = now()) {
    if (!victim.alive || room.state !== 'playing') return;
    victim.alive = false;
    victim.health = 0;
    victim.eliminatedAt = at;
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
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
    });

    finishMatch(room, at);
  }

  function applyDamage(room, target, amount, attackerId, source, at = now()) {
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
    if (target.health <= 0) eliminate(room, target, attackerId, source, at);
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

  function createPlayer(connection, payload, room) {
    const callsign = uniqueCallsign(room, cleanText(payload.callsign, 16));
    const droneId = cleanText(payload.droneId, 24) || 'xray';
    const hull = Math.round(clampNumber(payload.hull, 100, 5000, DEFAULT_HULL));
    return {
      id: nextPlayerId++,
      connection,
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

  function startMatch(room, at = now()) {
    if (room.state !== 'lobby' || room.players.size < 2) return;
    room.state = 'playing';
    room.startedAt = at;
    room.matchId = nextMatchId++;
    room.finalX = (Math.random() - 0.5) * room.arenaRadius * 0.34;
    room.finalZ = (Math.random() - 0.5) * room.arenaRadius * 0.34;
    room.pickedCaches = new Set();
    room.lastZoneAt = at;
    room.lastSnapshotAt = at;
    const roster = [...room.players.values()];
    const startRadius = room.arenaRadius * 0.9;
    const spawnRadius = Math.min(220, startRadius * 0.46);
    const baseAngle = Math.random() * Math.PI * 2;

    roster.forEach((player, index) => {
      const angle = baseAngle + (index / roster.length) * Math.PI * 2;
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
      player.lastStateAt = at;
    });

    const zone = zoneAt(room, at);
    for (const player of roster) {
      send(player.connection, {
        type: 'matchStart',
        selfId: player.id,
        matchId: room.matchId,
        startedAt: room.startedAt,
        serverNow: at,
        spawn: player.spawn,
        room: publicRoom(room),
        zone,
      });
    }
  }

  function createRoom(connection, payload = {}) {
    const at = now();
    const requested = cleanText(payload.code, 8).toUpperCase();
    const code = requested && !rooms.has(requested) ? requested : makeRoomCode((candidate) => rooms.has(candidate));
    const room = {
      code,
      hostId: null,
      mapId: cleanText(payload.mapId, 24) || 'verdant',
      arenaRadius: clampNumber(payload.arenaRadius, 200, 450, 390),
      state: 'lobby',
      players: new Map(),
      createdAt: at,
      touchedAt: at,
      startedAt: 0,
      endedAt: 0,
      finalX: 0,
      finalZ: 0,
      pickedCaches: new Set(),
      lastZoneAt: 0,
      lastSnapshotAt: 0,
    };
    rooms.set(code, room);
    return joinExistingRoom(connection, payload, room);
  }

  function joinExistingRoom(connection, payload, room) {
    const at = now();
    const created = createPlayer(connection, payload, room);
    room.players.set(created.id, created);
    room.touchedAt = at;
    players.set(connection, created);
    if (!room.hostId) room.hostId = created.id;
    send(connection, {
      type: 'roomJoined',
      selfId: created.id,
      room: publicRoom(room),
    });
    broadcast(room, { type: 'lobby', room: publicRoom(room) });
    return room;
  }

  function joinRoom(connection, payload = {}) {
    const code = cleanText(payload.code, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      send(connection, { type: 'error', error: 'ROOM_NOT_FOUND' });
      return null;
    }
    if (room.state !== 'lobby') {
      send(connection, { type: 'error', error: 'MATCH_IN_PROGRESS' });
      return null;
    }
    if (room.players.size >= MAX_PILOTS) {
      send(connection, { type: 'error', error: 'ROOM_FULL' });
      return null;
    }
    return joinExistingRoom(connection, payload, room);
  }

  function leave(connection, notify = true) {
    const player = players.get(connection);
    if (!player) return;
    const room = player.room;
    room.players.delete(player.id);
    players.delete(connection);
    if (notify) send(connection, { type: 'left' });

    if (room.players.size === 0) {
      rooms.delete(room.code);
      return;
    }

    if (room.hostId === player.id) {
      room.hostId = room.players.keys().next().value;
    }

    if (room.state === 'playing') {
      if (player.alive) eliminate(room, player, null, 'DISCONNECT', now());
    } else if (room.state === 'lobby') {
      broadcast(room, { type: 'lobby', room: publicRoom(room) });
    }
  }

  function handle(connection, message) {
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'ping') {
      send(connection, { type: 'pong', t: message.t });
      return;
    }

    const player = players.get(connection);
    if (!player) {
      if (message.type === 'create') {
        if (connection.allowCreate === false) {
          send(connection, { type: 'error', error: 'JOIN_FIRST' });
          return;
        }
        createRoom(connection, message);
        return;
      }
      if (message.type === 'join') {
        joinRoom(connection, message);
        return;
      }
      send(connection, { type: 'error', error: 'JOIN_FIRST' });
      return;
    }

    const room = player.room;
    room.touchedAt = now();

    switch (message.type) {
      case 'start':
        if (player.id !== room.hostId) {
          send(connection, { type: 'error', error: 'HOST_ONLY' });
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
        player.lastStateAt = now();
        return;
      }
      case 'hit': {
        if (room.state !== 'playing' || !player.alive) return;
        const target = room.players.get(Number(message.targetId));
        if (!target || target === player || !target.alive) return;
        applyDamage(room, target, message.damage, player.id, cleanText(message.source, 16) || 'LASER');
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
        const at = now();
        if (!cacheId || !CACHE_TYPES.has(cacheType)) return;
        if (room.pickedCaches.has(cacheId)) return;
        if (at - player.lastPickupAt < 700) return;
        player.lastPickupAt = at;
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
        leave(connection);
        return;
      default:
        send(connection, { type: 'error', error: 'UNKNOWN_MESSAGE' });
    }
  }

  function applyZoneDamage(room, at) {
    const zone = zoneAt(room, at);
    for (const player of room.players.values()) {
      if (!player.alive) continue;
      const distance = Math.hypot(player.x - zone.cx, player.z - zone.cz);
      if (distance <= zone.radius) continue;
      // Zone percentages scale with the joined airframe's hull, exactly like
      // the HUD's "% hull/s" label. A 1000-hull chassis loses 40 hull/s in
      // phase 1 and 150 hull/s in the final vortex.
      const damage = player.maxHealth * (zone.damagePerSecond / 100) * (ZONE_TICK_MS / 1000);
      applyDamage(room, player, damage, null, 'zone', at);
    }
  }

  // 15 Hz is the target, but a full 32-pilot roster is ~7 kB per snapshot and
  // every guest receives that through one shared relay topic, so big rooms step
  // down instead of tripping a public broker's rate limit.
  function snapshotInterval(room) {
    const pilots = room.players.size;
    if (pilots > 16) return 100;
    if (pilots > 8) return 80;
    return SNAPSHOT_MS;
  }

  /** Drive the clock: zone damage every 500 ms, snapshots at 15 Hz. */
  function tick(at = now()) {
    for (const room of rooms.values()) {
      if (room.state !== 'playing') continue;
      if (at - room.lastZoneAt >= ZONE_TICK_MS) {
        room.lastZoneAt = at;
        applyZoneDamage(room, at);
      }
      if (at - room.lastSnapshotAt >= snapshotInterval(room)) {
        room.lastSnapshotAt = at;
        broadcast(room, roomSnapshot(room, at));
      }
    }
  }

  function dispose() {
    rooms.clear();
    players.clear();
  }

  return {
    rooms,
    createRoom,
    joinRoom,
    handle,
    leave,
    tick,
    dispose,
    publicRoom,
    get roomCount() {
      return rooms.size;
    },
  };
}
