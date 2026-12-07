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
// A room of two to four pilots is the normal classroom match, and there a first
// kill would end the game and park everyone else on the spectator camera. Those
// rooms get a second drop instead: one extra life, a short wait, and re-entry
// inside the current ring at reduced hull. The collapse still guarantees an end,
// so the extra life buys a fight, not a stalemate.
const RESPAWN_MAX_PILOTS = 4;
const RESPAWN_DELAY_MS = 8000;
const RESPAWN_HULL_FACTOR = 0.7;
const RESPAWN_LIVES = 2;
// Supply drops are the reason to move somewhere specific: the shrinking ring
// says "leave", a drop says "go there". Positions are drawn inside the live
// ring at the moment of the drop, so the crate is always reachable.
const SUPPLY_DROP_FRACTIONS = [0.25, 0.55, 0.8];
const SUPPLY_DROP_TYPES = ['shield', 'overclock', 'ammo'];

// Phase windows in seconds for a full 32-pilot room. Radius is a fraction of the
// arena's play radius; the ring centre eases toward `finalX/finalZ` over the same
// timeline. The collapse lands on 240 m / 120 m / 35 m for a 390 m arena at 4:30.
const ZONE_PHASES = [
  { key: 'STABLE', start: 0, end: 20, from: 1, to: 1, dps: 4 },
  { key: 'COLLAPSE I', start: 20, end: 120, from: 1, to: 0.6154, dps: 4 },
  { key: 'COLLAPSE II', start: 120, end: 210, from: 0.6154, to: 0.3077, dps: 9 },
  { key: 'FINAL VORTEX', start: 210, end: 270, from: 0.3077, to: 0.0897, dps: 15 },
];

// The 4:30 timeline is paced for a full map. A classroom room of three pilots
// would spend its first minute in empty sky, so the same shape is compressed
// for small lobbies: a 1v1 resolves in about two minutes and the last ring still
// arrives before anyone loses interest. Radius fractions are untouched, only the
// clock changes, so the zone geometry is identical at every size.
const ZONE_LENGTH_BY_PILOTS = [
  { max: 4, factor: 0.5 },
  { max: 8, factor: 0.7 },
  { max: 16, factor: 0.85 },
  { max: Infinity, factor: 1 },
];

function zonePhasesFor(pilotCount) {
  const factor = ZONE_LENGTH_BY_PILOTS.find((entry) => pilotCount <= entry.max)?.factor ?? 1;
  if (factor === 1) return ZONE_PHASES;
  return ZONE_PHASES.map((phase) => ({
    ...phase,
    start: Math.round(phase.start * factor),
    end: Math.round(phase.end * factor),
  }));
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
  const phases = room.zonePhases ?? ZONE_PHASES;
  const elapsed = Math.max(0, (now - room.startedAt) / 1000);
  let phase = phases[phases.length - 1];
  for (const candidate of phases) {
    if (elapsed < candidate.end) {
      phase = candidate;
      break;
    }
  }
  const span = Math.max(0.001, phase.end - phase.start);
  const progress = Math.min(1, Math.max(0, (elapsed - phase.start) / span));
  const radiusFactor = phase.from + (phase.to - phase.from) * progress;
  const centerProgress = Math.min(1, Math.max(0, elapsed / phases[phases.length - 1].end));
  const finalRadius = room.arenaRadius * phases[phases.length - 1].to;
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
      wins: player.wins,
      lives: player.lives,
      respawnIn: player.alive || !player.respawnAt
        ? 0
        : Math.max(0, Math.ceil((player.respawnAt - Date.now()) / 1000)),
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

  /** Pilots whose second drop is still in the air — they are still in the match. */
  function awaitingRespawn(room) {
    let count = 0;
    for (const player of room.players.values()) {
      if (!player.alive && player.respawnAt && !player.gone) count += 1;
    }
    return count;
  }

  function finishMatch(room, at) {
    if (room.state !== 'playing') return;
    const survivors = livePlayers(room);
    // A kill is not a match end while two or more pilots are still transmitting,
    // and a pilot waiting on their second drop has not left the match yet: with
    // one survivor and one pending re-entry the round must keep going.
    if (survivors.length + awaitingRespawn(room) > 1) return;
    if (survivors.length === 0 && awaitingRespawn(room) > 0) return;
    room.state = 'ended';
    room.endedAt = at;
    const winner = survivors[0] ?? null;
    if (winner) winner.wins += 1;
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
      player.lives = 1;
      player.respawnAt = 0;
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

    const secondChance = room.respawns && victim.lives > 1 && !victim.gone;
    if (secondChance) {
      victim.lives -= 1;
      victim.respawnAt = at + RESPAWN_DELAY_MS;
    }

    broadcast(room, {
      type: 'eliminated',
      victimId: victim.id,
      victimCallsign: victim.callsign,
      killerId: killer && killer !== victim ? killer.id : null,
      killerCallsign: killer && killer !== victim ? killer.callsign : null,
      weapon,
      remaining: livePlayers(room).length,
      respawnIn: secondChance ? RESPAWN_DELAY_MS / 1000 : 0,
      livesLeft: victim.lives,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
    });

    finishMatch(room, at);
  }

  /** Second drop: back into the air inside the live ring, at reduced hull. */
  function respawnPlayer(room, player, at) {
    const zone = zoneAt(room, at);
    const angle = Math.random() * Math.PI * 2;
    const distance = Math.random() * zone.radius * 0.5;
    const x = zone.cx + Math.cos(angle) * distance;
    const z = zone.cz + Math.sin(angle) * distance;
    player.alive = true;
    player.health = Math.max(1, Math.round(player.maxHealth * RESPAWN_HULL_FACTOR));
    player.respawnAt = 0;
    player.x = x;
    player.y = DROP_ALTITUDE;
    player.z = z;
    player.yaw = Math.atan2(-x, -z);
    player.pitch = -0.5;
    player.roll = 0;
    player.vx = 0;
    player.vy = -24;
    player.vz = 0;
    player.spawn = { x, y: player.y, z, yaw: player.yaw };
    player.lastStateAt = at;

    broadcast(room, {
      type: 'respawn',
      playerId: player.id,
      callsign: player.callsign,
      x,
      y: player.y,
      z,
      yaw: player.yaw,
      health: player.health,
      maxHealth: player.maxHealth,
      lives: player.lives,
      remaining: livePlayers(room).length,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
    });

    // Everyone else may already be permanently out, in which case this pilot has
    // just won by being the last one still coming back.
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
      wins: 0,
      lives: 1,
      respawnAt: 0,
      gone: false,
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
    room.respawns = roster.length <= RESPAWN_MAX_PILOTS;
    room.zonePhases = zonePhasesFor(roster.length);
    const dropCount = roster.length <= 4 ? 2 : SUPPLY_DROP_FRACTIONS.length;
    const matchLength = room.zonePhases[room.zonePhases.length - 1].end;
    room.drops = SUPPLY_DROP_FRACTIONS.slice(0, dropCount).map((fraction, index) => ({
      id: `drop-${room.matchId}-${index}`,
      at: Math.round(matchLength * fraction),
      kind: SUPPLY_DROP_TYPES[index % SUPPLY_DROP_TYPES.length],
      announced: false,
      x: 0,
      z: 0,
    }));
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
      player.lives = room.respawns ? RESPAWN_LIVES : 1;
      player.respawnAt = 0;
      player.gone = false;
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
      respawns: false,
      zonePhases: ZONE_PHASES,
      drops: [],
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
      // A pilot who left the room keeps no life to come back to. If they were
      // already waiting on a second drop, their seat is now permanently empty,
      // so the round has to be resolved here — nothing else will.
      player.gone = true;
      const at = now();
      if (player.alive) {
        eliminate(room, player, null, 'DISCONNECT', at);
      } else {
        player.respawnAt = 0;
        finishMatch(room, at);
      }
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
      if (room.state !== 'playing') continue;
      for (const player of room.players.values()) {
        if (player.alive || !player.respawnAt || player.gone) continue;
        if (at >= player.respawnAt) respawnPlayer(room, player, at);
      }
      if (room.state !== 'playing') continue;
      const elapsed = (at - room.startedAt) / 1000;
      for (const drop of room.drops) {
        if (drop.announced || elapsed < drop.at) continue;
        const zone = zoneAt(room, at);
        const angle = Math.random() * Math.PI * 2;
        // sqrt keeps the point uniformly spread over the disc instead of
        // clustering on the centre.
        const distance = Math.sqrt(Math.random()) * zone.radius * 0.7;
        drop.announced = true;
        drop.x = zone.cx + Math.cos(angle) * distance;
        drop.z = zone.cz + Math.sin(angle) * distance;
        broadcast(room, {
          type: 'supplyDrop',
          id: drop.id,
          kind: drop.kind,
          x: drop.x,
          z: drop.z,
          remaining: livePlayers(room).length,
          elapsed,
        });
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
