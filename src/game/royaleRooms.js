/**
 * Sky Collapse room engine.
 *
 * The pilot who creates a room runs this module in their browser: they own
 * membership, the match clock, the ion-ring timeline, health, cache claims and
 * eliminations. It never simulates flight and knows nothing about the broker or
 * WebSocket — a connection is anything with `send(message)` and `ready`.
 *
 * A room is one of two modes. `duel` is Sky Collapse, the last-pilot-standing
 * match this engine was written for. `coop` is Duo Survival: the same arena and
 * roster, but no storm, no bots and no respawns — the room sends hostile wave
 * drones against every pilot instead. Those hostiles are simulated here, so a
 * shot from any client is resolved against one authoritative hull rather than
 * two clients each deciding what died.
 */
import {
  rigFor,
  moduleFor,
  normalizeModules,
  MODULE_SLOTS,
  WEAVE_HULL,
  DUPLICATE_MODULE_HULL,
  SHIELD_HEAL,
  PHASE_SHIELD_HEAL,
} from '../config/rigConfig';

const MAX_PILOTS = 32;
const SNAPSHOT_MS = 1000 / 15;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ZONE_TICK_MS = 500;
const DEFAULT_HULL = 1000;
const MAX_HIT_DAMAGE = 120;
// Hit validation. A client resolves its own projectile sweep and reports the
// hit, so the room cannot redraw the shot, but it can reject an impossible one.
// The target must be inside the longest legal weapon reach of the attacker's
// last state packet, and each pilot's outgoing hits are metered by a token
// bucket. The bucket allows a full Ion Array (200 dps) with an overcharge
// window and a full secondary rack; a packet flood drains it at once.
const HIT_RANGE = 700;
const HIT_BUDGET_BURST = 900;
const HIT_BUDGET_PER_SECOND = 320;
// Snapshot transform bands. Every pilot's metadata (health, alive, kills) rides
// every snapshot, but transforms go out only on the band that the nearest
// living opponent puts a pilot in: full rate in a dogfight, half rate for a
// pilot 260-520 m from anyone, a quarter rate beyond 520 m. A pilot that was
// far and closes in jumps straight back to full rate. Omitted transforms are
// carried forward by the client from the last snapshot it received, so a
// 32-pilot room spends its bytes on the fights and not on distant dots.
const SNAPSHOT_NEAR_RANGE = 260;
const SNAPSHOT_MID_RANGE = 520;
const SNAPSHOT_MID_EVERY = 2;
const SNAPSHOT_FAR_EVERY = 4;
// One decimal is 10 cm: finer than the client's 14 Hz position blend can show.
function roundTransform(value, scale = 10) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * scale) / scale : 0;
}

/** Distance to the nearest other living pilot; 0 when there is none. */
function nearestOpponentDistance(room, player) {
  let squared = Infinity;
  for (const other of room.players.values()) {
    if (other === player || !other.alive) continue;
    const dx = other.x - player.x;
    const dy = other.y - player.y;
    const dz = other.z - player.z;
    const distance = dx * dx + dy * dy + dz * dz;
    if (distance < squared) squared = distance;
  }
  return Number.isFinite(squared) ? Math.sqrt(squared) : 0;
}
// Orbital insertion: a long plunge with a visible flare window, not a spawn.
// The dive has to start *under* the ion lid, because spawning above the storm
// ceiling put every pilot outside the safe volume from the first frame.
const DROP_ALTITUDE = 450;
const DROP_LID_MARGIN = 20;
const DROP_MIN_ALTITUDE = 30;
// The ceiling cannot bite during the dive, or the drop itself would be lethal.
const CEILING_GRACE_SECONDS = 14;
// A small lobby's compressed timeline drops the lid mid-dive, so each drop
// carries its own short window too. It ends as soon as the pilot is under the
// lid, which keeps a late second drop from hovering above a low ceiling.
const INSERTION_GRACE_MS = 20000;
const CAMP_PING_MS = 6000;
const CAMP_PING_MOVE = 4;
// AI fill: a solo or two-pilot room launches as a real eight-pilot match. The
// bots are ordinary room players — the host simulates their flight and their
// shots inside the same authority loop, so proxies, radar, damage and the kill
// feed need no special case.
export const AI_FILL_TARGET = 8;
// AI difficulty: the host picks a skill preset in the lobby and the room applies
// it to the bots it simulates, because AI fire is resolved here and never on the
// client. `slots` caps how many AI guns may work one human at a time — one pilot
// should never eat every gun in the lobby — and a hunter-killer (the Aegis
// override) adds one gun on top of it, so a stalled match still escalates
// without turning into the two strongest hulls in the room firing at once.
// Accuracy is a delta on the profile, damage and cadence are multipliers.
export const AI_DIFFICULTIES = {
  rookie: { label: 'Rookie', slots: 1, accuracy: -0.07, damage: 0.65, cadence: 1.4, speed: -6 },
  pilot: { label: 'Pilot', slots: 2, accuracy: 0, damage: 1, cadence: 1, speed: 0 },
  ace: { label: 'Ace', slots: 3, accuracy: 0.06, damage: 1.15, cadence: 0.9, speed: 6 },
};
export const DEFAULT_AI_DIFFICULTY = 'pilot';
// A preset is a per-gun setting, but how many guns a pilot actually faces depends
// on the lobby: the fill tops the room up to eight, so a solo pilot is the only
// human for seven bots to chase while a six-pilot lobby shares two between them.
// Past this many bots per human the fill is the whole match rather than a
// garnish, so it gives up one gun per pilot and the same preset reads the same at
// every lobby size. (Hunters ignore the cap, so a stalled solo match can still
// escalate.)
const AI_SWARM_RATIO = 2.5;

function cleanAiDifficulty(value) {
  return typeof value === 'string' && AI_DIFFICULTIES[value] ? value : DEFAULT_AI_DIFFICULTY;
}

/** How many AI guns may work one pilot, given the lobby it is fighting in. */
export function aiGunsPerPilot(aiDifficulty, humans, bots) {
  const base = AI_DIFFICULTIES[aiDifficulty] ?? AI_DIFFICULTIES[DEFAULT_AI_DIFFICULTY];
  const ratio = bots / Math.max(1, humans);
  return ratio > AI_SWARM_RATIO ? Math.max(1, base.slots - 1) : base.slots;
}
const BOT_CALLSIGNS = ['VULTURE', 'KESTREL', 'WARDEN', 'NOMAD', 'CINDER', 'TALON', 'RAZOR', 'HALCYON'];
const BOT_PROFILES = {
  scrapper: { speed: 34, preferred: 95, accuracy: 0.2, altitude: 120 },
  predator: { speed: 42, preferred: 52, accuracy: 0.3, altitude: 95 },
  ace: { speed: 48, preferred: 44, accuracy: 0.42, altitude: 70 },
};
const BOT_PROFILE_ORDER = ['scrapper', 'predator', 'ace'];
const BOT_DRONES = ['VAGRANT', 'TALON', 'IRONCLAD'];
// Rig ladder: a cache above the pilot's current tier upgrades the airframe. The
// hull, the extra life and the cache heal are paid here because the room owns
// health; the gun and the module are applied locally by
// `CombatManager.applyRigTier` from the same `config/rigConfig` table.
// Aegis pressure: a match that stops producing damage gets two hunter-killers
// dropped on the storm fringe rather than letting everyone hover.
const AEGIS_STALL_MS = 20000;
const AEGIS_MIN_ELAPSED = 25;
const AEGIS_COOLDOWN_MS = 45000;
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
// Staged drops carry the modules a pilot cannot reliably find in the field.
const SUPPLY_DROP_MODULES = ['aegis', 'phase'];

// ------------------------------------------------------------ co-op survival
// Duo Survival: five waves of drones, no storm, no bots, no second drop. The
// hostiles live here for the same reason bot fire does — one hull per drone, so
// two pilots shooting the same machine cannot both claim the kill. Positions are
// re-sent in every snapshot and clients only mirror them.
export const COOP_WAVES = 5;
const COOP_MAX_PILOTS = 4;
const COOP_WAVE_BASE = 3;
const COOP_HOSTILE_HULL = 70;
const COOP_HOSTILE_RANGE = 150;
const COOP_HOSTILE_DAMAGE = 6;
const COOP_FIRE_MS = 2400;
const COOP_KINDS = ['interceptor', 'brawler', 'sniper', 'gunship'];
// Steering runs at 10 Hz: the room tick is 20 Hz and the extra solve buys
// nothing a client can see through a 15 Hz snapshot.
const COOP_STEP_MS = 100;
const COOP_MIN_RANGE = 26;
// The last wave is the finale: one dreadnought with a three-drone escort, so a
// run ends on a target worth focusing instead of another swarm.
const COOP_BOSS_HULL = 900;
const COOP_BOSS_DAMAGE = 12;
const COOP_BOSS_FIRE_MS = 1500;
const COOP_BOSS_SPEED = 9;
const COOP_BOSS_ESCORTS = 3;
// The ring stays open here: a collapsing storm would fight the wave clock, so
// the boundary is visible and harmless for the whole run.
const COOP_ZONE_PHASES = [{ key: 'OPEN SKY', start: 0, end: 3600, from: 1, to: 1, dps: 0, ceil: 260 }];

// Phase windows in seconds for a full 32-pilot room. Radius is a fraction of the
// arena's play radius; the ring centre eases toward `finalX/finalZ` over the same
// timeline. The collapse lands on 240 m / 120 m / 35 m for a 390 m arena at 4:30.
// `ceil` is the ion ceiling in metres: the storm that closes in also comes
// down, so hovering above the fight stops being a strategy and dogfights are
// pushed into the canyons and under the canopy.
const ZONE_PHASES = [
  { key: 'STABLE', start: 0, end: 20, from: 1, to: 1, dps: 4, ceil: 250 },
  { key: 'COLLAPSE I', start: 20, end: 120, from: 1, to: 0.6154, dps: 4, ceil: 170 },
  { key: 'COLLAPSE II', start: 120, end: 210, from: 0.6154, to: 0.3077, dps: 9, ceil: 110 },
  { key: 'FINAL VORTEX', start: 210, end: 270, from: 0.3077, to: 0.0897, dps: 15, ceil: 40 },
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

/**
 * True when `target` is inside the longest weapon reach of the attacker's last
 * state packet. The attacker's own last reported position is the reference, so
 * a stale target position cannot reject a real hit; a pilot that has not sent
 * state yet has no reference and stays unchecked.
 */
function hitInReach(attacker, target) {
  if (!attacker.lastStateAt) return true;
  return (
    Math.hypot(target.x - attacker.x, target.y - attacker.y, target.z - attacker.z) <=
    HIT_RANGE
  );
}

/** Meter one pilot's outgoing hit damage; false when the bucket is empty. */
function spendHitBudget(player, damage, at) {
  const elapsed = Math.max(0, at - (player.hitBudgetAt ?? at));
  const available = Math.min(
    HIT_BUDGET_BURST,
    (player.hitBudget ?? HIT_BUDGET_BURST) + (elapsed / 1000) * HIT_BUDGET_PER_SECOND
  );
  player.hitBudgetAt = at;
  if (available < damage) {
    player.hitBudget = available;
    return false;
  }
  player.hitBudget = available - damage;
  return true;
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

/**
 * Entry altitude for a drop: low enough to start inside the storm cylinder,
 * high enough to keep the flare-window plunge. A late second drop comes in
 * under the lowered lid instead of above it.
 */
function insertionAltitude(zone) {
  const ceiling = Number.isFinite(zone?.ceiling) ? zone.ceiling : DROP_ALTITUDE;
  return Math.max(DROP_MIN_ALTITUDE, Math.min(DROP_ALTITUDE, ceiling - DROP_LID_MARGIN));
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
    ceiling: phase.ceil,
    ceilingActive: elapsed >= CEILING_GRACE_SECONDS,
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
      isBot: Boolean(player.isBot),
      rigTier: player.rigTier ?? 0,
      modules: normalizeModules(player.modules),
      // No-storm bonus: a pilot who never touched the wall or the lid.
      clean: !player.stormHit,
      // An inactive hull broadcasts its own position: camping is punished by
      // being visible, not by an invisible damage rule.
      pinging: Boolean(
        player.room.state === 'playing' &&
        player.alive &&
        Date.now() - player.movedAt > CAMP_PING_MS
      ),
      isHost: player.id === player.room.hostId,
    };
  }

  function maxPilotsFor(room) {
    return room.mode === 'coop' ? COOP_MAX_PILOTS : MAX_PILOTS;
  }

  function publicRoom(room) {
    return {
      code: room.code,
      hostId: room.hostId,
      mapId: room.mapId,
      arenaRadius: room.arenaRadius,
      mode: room.mode ?? 'duel',
      waves: room.mode === 'coop' ? COOP_WAVES : 0,
      wave: room.wave ?? 0,
      maxPilots: maxPilotsFor(room),
      state: room.state,
      aiFill: room.aiFill !== false,
      aiDifficulty: room.aiDifficulty ?? DEFAULT_AI_DIFFICULTY,
      botCount: room.bots?.length ?? 0,
      players: [...room.players.values()].map(publicPlayer),
    };
  }

  /** One pilot's snapshot entry, with transforms omitted when its band is not due. */
  function snapshotPlayer(room, player, step) {
    const entry = publicPlayer(player);
    if (!player.alive) return entry;
    const nearest = nearestOpponentDistance(room, player);
    const band = nearest <= SNAPSHOT_NEAR_RANGE
      ? 1
      : nearest <= SNAPSHOT_MID_RANGE
        ? SNAPSHOT_MID_EVERY
        : SNAPSHOT_FAR_EVERY;
    // A pilot that moved into a closer band, or has never sent a transform,
    // goes out now rather than waiting for its next scheduled slot.
    const closer = band < (player.snapshotBand ?? Infinity);
    if (player.snapshotSent && !closer && step % band !== 0) return entry;
    player.snapshotBand = band;
    player.snapshotSent = true;
    return {
      ...entry,
      x: roundTransform(player.x),
      y: roundTransform(player.y),
      z: roundTransform(player.z),
      yaw: roundTransform(player.yaw, 1000),
      pitch: roundTransform(player.pitch, 1000),
      roll: roundTransform(player.roll, 1000),
      vx: roundTransform(player.vx),
      vy: roundTransform(player.vy),
      vz: roundTransform(player.vz),
    };
  }

  function roomSnapshot(room, at) {
    const zone = zoneAt(room, at);
    room.snapshotStep = (room.snapshotStep ?? 0) + 1;
    const step = room.snapshotStep;
    return {
      type: 'snapshot',
      now: at,
      mode: room.mode ?? 'duel',
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
      zone,
      ...(room.mode === 'coop'
        ? {
            wave: room.wave ?? 0,
            waves: COOP_WAVES,
            hostilesDown: room.hostilesDown ?? 0,
            hostiles: [...room.hostiles.values()].map(publicHostile),
          }
        : {}),
      players: [...room.players.values()].map((player) => snapshotPlayer(room, player, step)),
    };
  }

  function livePlayers(room) {
    return [...room.players.values()].filter((player) => player.alive);
  }

  // ------------------------------------------------------- co-op survival

  /** Wire form of one hostile drone: rounded so a snapshot stays small. */
  function publicHostile(hostile) {
    return {
      id: hostile.id,
      kind: hostile.kind,
      x: Math.round(hostile.x * 10) / 10,
      y: Math.round(hostile.y * 10) / 10,
      z: Math.round(hostile.z * 10) / 10,
      yaw: Math.round(hostile.yaw * 100) / 100,
      hp: Math.max(0, Math.round(hostile.hp)),
      maxHp: hostile.maxHp,
    };
  }

  /** One wave of drones, ringed around the arena centre so they arrive together. */
  function spawnCoopWave(room, at) {
    const bossWave = room.wave >= COOP_WAVES;
    const count = bossWave ? COOP_BOSS_ESCORTS : COOP_WAVE_BASE + room.wave;
    const hull = COOP_HOSTILE_HULL + (room.wave - 1) * 20;
    const radius = Math.min(room.arenaRadius * 0.62, 70 + room.wave * 16);
    const base = Math.random() * Math.PI * 2;
    room.hostiles ??= new Map();
    for (let i = 0; i < count; i++) {
      const angle = base + (i / count) * Math.PI * 2;
      const distance = radius * (0.7 + Math.random() * 0.5);
      const x = Math.cos(angle) * distance;
      const z = Math.sin(angle) * distance;
      const id = ++room.hostileSeq;
      room.hostiles.set(id, {
        id,
        kind: COOP_KINDS[(i + room.wave) % COOP_KINDS.length],
        x,
        y: 36 + Math.random() * 34,
        z,
        yaw: Math.atan2(-x, -z),
        hp: hull,
        maxHp: hull,
        speed: 15 + room.wave * 1.6,
        damage: COOP_HOSTILE_DAMAGE,
        fireMs: COOP_FIRE_MS,
        nextFireAt: at + 1200 + Math.random() * 1800,
      });
    }
    if (bossWave) {
      // The dreadnought holds the arena centre and takes its time: a slow hull
      // that hits twice as hard, so the escorts are the pressure and it is the
      // clock.
      const id = ++room.hostileSeq;
      room.hostiles.set(id, {
        id,
        kind: 'boss',
        x: 0,
        y: 58,
        z: -room.arenaRadius * 0.3,
        yaw: 0,
        hp: COOP_BOSS_HULL,
        maxHp: COOP_BOSS_HULL,
        speed: COOP_BOSS_SPEED,
        damage: COOP_BOSS_DAMAGE,
        fireMs: COOP_BOSS_FIRE_MS,
        nextFireAt: at + 2200,
      });
    }
    broadcast(room, {
      type: 'hostileWave',
      wave: room.wave,
      waves: COOP_WAVES,
      count: room.hostiles.size,
      boss: bossWave,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
    });
  }

  /**
   * Steer every drone toward the nearest pilot and let it fire in range. One
   * nearest-target solve and one shot roll per drone per step, the same budget
   * the bot pilots run on.
   */
  function updateCoop(room, at) {
    if (room.mode !== 'coop' || room.state !== 'playing') return;
    if (!room.hostiles) return;
    // The steering step is deliberately slower than the tick: only stamp the
    // clock once a step actually runs, or the gap resets to 50 ms every tick
    // and no step ever passes the threshold.
    const since = room.lastCoopAt || room.startedAt;
    if (at - since < COOP_STEP_MS) return;
    room.lastCoopAt = at;
    const dt = Math.min(0.5, (at - since) / 1000);
    const pilots = livePlayers(room);
    if (pilots.length === 0) return;

    for (const hostile of room.hostiles.values()) {
      let target = null;
      let best = Infinity;
      for (const pilot of pilots) {
        const distance = Math.hypot(pilot.x - hostile.x, pilot.z - hostile.z);
        if (distance < best) {
          best = distance;
          target = pilot;
        }
      }
      if (!target) continue;

      const dx = target.x - hostile.x;
      const dz = target.z - hostile.z;
      const distance = Math.max(1, Math.hypot(dx, dz));
      // Close in from range, then hold an orbit instead of ramming the hull.
      const approach = distance > COOP_MIN_RANGE + 12 ? 1 : distance < COOP_MIN_RANGE ? -0.6 : 0;
      const step = hostile.speed * dt;
      hostile.x += (dx / distance) * step * approach;
      hostile.z += (dz / distance) * step * approach;
      // Match the pilot's altitude, so a drone that cannot climb is still a
      // threat to a pilot hugging the canopy.
      const aimY = Math.max(14, target.y + 6);
      hostile.y += Math.max(-step, Math.min(step, (aimY - hostile.y) * 1.5 * dt));
      hostile.yaw = Math.atan2(dx, dz);

      if (distance > COOP_HOSTILE_RANGE || at < hostile.nextFireAt) continue;
      hostile.nextFireAt = at + (hostile.fireMs ?? COOP_FIRE_MS) * (0.75 + Math.random() * 0.5);
      const damage = Math.max(
        1,
        Math.round((hostile.damage ?? COOP_HOSTILE_DAMAGE) * (0.7 + Math.random() * 0.6))
      );
      broadcast(room, {
        type: 'hostileFire',
        id: hostile.id,
        x: hostile.x,
        y: hostile.y,
        z: hostile.z,
        targetId: target.id,
        targetX: target.x,
        targetY: target.y,
        targetZ: target.z,
        damage,
      });
      applyDamage(room, target, damage, null, 'HOSTILE', at);
      if (room.state !== 'playing') return;
    }

    if (room.hostiles.size > 0) return;
    if (room.wave >= COOP_WAVES) {
      endCoop(room, at, 'CLEAR');
      return;
    }
    room.wave += 1;
    spawnCoopWave(room, at);
  }

  /** Every seat goes back to the lobby after a co-op run, win or wipe. */
  function resetRoster(room) {
    room.state = 'lobby';
    for (const player of room.players.values()) {
      player.alive = true;
      player.maxHealth = player.baseMaxHealth;
      player.rigTier = 0;
      player.modules = [];
      player.cacheHeal = SHIELD_HEAL;
      player.stormHit = false;
      player.health = player.maxHealth;
      player.kills = 0;
      player.lives = 1;
      player.respawnAt = 0;
    }
    broadcast(room, { type: 'lobby', room: publicRoom(room) });
  }

  /** Co-op end: `CLEAR` when the last wave dies, `WIPED` when no pilot is left. */
  function endCoop(room, at, outcome) {
    if (room.state !== 'playing' || room.mode !== 'coop') return;
    room.state = 'ended';
    room.endedAt = at;
    const standings = [...room.players.values()]
      .sort((a, b) => b.kills - a.kills)
      .map(publicPlayer);
    broadcast(room, {
      type: 'matchEnd',
      coop: true,
      outcome,
      wave: room.wave,
      waves: COOP_WAVES,
      hostilesDown: room.hostilesDown ?? 0,
      standings,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
      room: publicRoom(room),
    });
    room.hostiles?.clear();
    room.wave = 0;
    room.hostilesDown = 0;
    resetRoster(room);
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
    resetRoster(room);
  }

  function eliminate(room, victim, attackerId = null, weapon = 'ION RING', at = now()) {
    if (!victim.alive || room.state !== 'playing') return;
    victim.alive = false;
    victim.health = 0;
    victim.eliminatedAt = at;
    const killer = attackerId ? room.players.get(attackerId) : null;
    if (killer && killer !== victim && killer.alive) killer.kills += 1;

    // Vulture wreckage: the hull's remaining scrap hangs in the air where it
    // died for a moment, so the pilot who wins the duel can scoop it by flying
    // through instead of stopping to loot.
    if (room.mode !== 'coop') {
      room.wreckSeq = (room.wreckSeq ?? 0) + 1;
      broadcast(room, {
        type: 'supplyDrop',
        id: `wreck-${room.matchId}-${room.wreckSeq}`,
        kind: 'ammo',
        wreck: true,
        x: victim.x,
        // The scrap hangs just below the current lid, never inside the storm.
        y: Math.max(15, Math.min(victim.y, zoneAt(room, at).ceiling)),
        z: victim.z,
        elapsed: Math.max(0, (at - room.startedAt) / 1000),
      });
    }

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

    // Duo Survival ends only when nobody is still flying; one pilot up keeps the
    // run alive, and there is no second drop to wait for.
    if (room.mode === 'coop') {
      if (livePlayers(room).length === 0) endCoop(room, at, 'WIPED');
      return;
    }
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
    player.ceilingGraceUntil = at + INSERTION_GRACE_MS;
    player.x = x;
    player.y = insertionAltitude(zone);
    player.z = z;
    player.yaw = Math.atan2(-x, -z);
    player.pitch = -0.5;
    player.roll = 0;
    player.vx = 0;
    player.vy = -24;
    player.vz = 0;
    player.spawn = { x, y: player.y, z, yaw: player.yaw };
    player.lastStateAt = at;
    // A second drop is a new position: send its transform on the next snapshot.
    player.snapshotSent = false;
    player.snapshotBand = 0;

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
    room.lastDamageAt = at;
    if (source === 'zone' || source === 'ceiling') target.stormHit = true;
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
      isBot: false,
      botProfile: null,
      botCooldown: 0,
      hunter: false,
      baseMaxHealth: hull,
      rigTier: 0,
      modules: [],
      cacheHeal: SHIELD_HEAL,
      stormHit: false,
      ceilingGraceUntil: 0,
      movedAt: Date.now(),
      lastX: 0,
      lastZ: 0,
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
      lastHackAt: 0,
      spawn: null,
    };
  }

  /**
   * Keep the room at `AI_FILL_TARGET` combatants. Bots are ordinary players: the
   * host drives their flight and their shots in this same tick, so the relay
   * packet, the radar, the kill feed and the standings need no bot branch.
   */
  function syncBots(room) {
    const humans = [...room.players.values()].filter((player) => !player.isBot).length;
    const wanted = room.aiFill === false || humans >= AI_FILL_TARGET
      ? 0
      : AI_FILL_TARGET - humans;

    while (room.bots.length > wanted) {
      const bot = room.bots.pop();
      room.players.delete(bot.id);
    }
    while (room.bots.length < wanted) {
      const index = room.bots.length;
      const bot = createPlayer(null, {
        callsign: BOT_CALLSIGNS[index % BOT_CALLSIGNS.length],
        droneId: BOT_DRONES[index % BOT_DRONES.length],
        hull: 900 + index * 40,
      }, room);
      bot.isBot = true;
      bot.botProfile = BOT_PROFILE_ORDER[index % BOT_PROFILE_ORDER.length];
      bot.botCooldown = 0.9 + Math.random() * 1.4;
      room.players.set(bot.id, bot);
      room.bots.push(bot);
    }
  }

  function startMatch(room, at = now()) {
    if (room.state !== 'lobby') return;
    const coop = room.mode === 'coop';
    // A co-op run needs one pilot; a duel lobby needs a partner or AI fill.
    const minimum = coop ? 1 : room.aiFill === false ? 2 : 1;
    if (room.players.size < minimum) return;
    if (!coop) syncBots(room);
    if (room.players.size < (coop ? 1 : 2)) return;
    room.state = 'playing';
    room.startedAt = at;
    room.matchId = nextMatchId++;
    room.snapshotStep = 0;
    room.finalX = coop ? 0 : (Math.random() - 0.5) * room.arenaRadius * 0.34;
    room.finalZ = coop ? 0 : (Math.random() - 0.5) * room.arenaRadius * 0.34;
    room.pickedCaches = new Set();
    room.lastZoneAt = at;
    room.lastSnapshotAt = at;
    room.lastBotAt = at;
    room.lastCoopAt = at;
    room.wave = coop ? 1 : 0;
    room.hostileSeq = 0;
    room.hostilesDown = 0;
    room.hostiles = new Map();
    const roster = [...room.players.values()];
    // Second drops are about keeping *people* flying; filling a room with bots
    // should not silently take the extra life away from a small human lobby.
    room.respawns = coop ? false : roster.filter((player) => !player.isBot).length <= RESPAWN_MAX_PILOTS;
    room.zonePhases = coop ? COOP_ZONE_PHASES : zonePhasesFor(roster.length);
    const dropCount = roster.length <= 4 ? 2 : SUPPLY_DROP_FRACTIONS.length;
    const matchLength = room.zonePhases[room.zonePhases.length - 1].end;
    room.drops = coop ? [] : SUPPLY_DROP_FRACTIONS.slice(0, dropCount).map((fraction, index) => ({
      id: `drop-${room.matchId}-${index}`,
      at: Math.round(matchLength * fraction),
      kind: SUPPLY_DROP_TYPES[index % SUPPLY_DROP_TYPES.length],
      // Staged drops are worth the trip: Military or better, escalating.
      tier: Math.min(4, 2 + index),
      module: SUPPLY_DROP_MODULES[index % SUPPLY_DROP_MODULES.length],
      announced: false,
      x: 0,
      z: 0,
    }));
    const startRadius = room.arenaRadius * 0.9;
    const spawnRadius = Math.min(220, startRadius * 0.46);
    const baseAngle = Math.random() * Math.PI * 2;
    const zone = zoneAt(room, at);
    const dropAltitude = insertionAltitude(zone);

    roster.forEach((player, index) => {
      const angle = baseAngle + (index / roster.length) * Math.PI * 2;
      const x = Math.cos(angle) * spawnRadius;
      const z = Math.sin(angle) * spawnRadius;
      const yaw = Math.atan2(-x, -z);
      player.x = x;
      player.y = dropAltitude;
      player.z = z;
      player.yaw = yaw;
      player.pitch = -0.5;
      player.roll = 0;
      player.vx = 0;
      player.vy = -24;
      player.vz = 0;
      player.maxHealth = player.baseMaxHealth;
      player.rigTier = 0;
      player.modules = [];
      player.cacheHeal = SHIELD_HEAL;
      player.stormHit = false;
      player.ceilingGraceUntil = at + INSERTION_GRACE_MS;
      player.health = player.maxHealth;
      player.alive = true;
      player.kills = 0;
      player.lives = room.respawns ? RESPAWN_LIVES : 1;
      player.respawnAt = 0;
      player.gone = false;
      player.spawn = { x, y: player.y, z, yaw };
      player.lastStateAt = at;
      player.snapshotSent = false;
      player.snapshotBand = 0;
    });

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
    if (coop) spawnCoopWave(room, at);
  }

  function createRoom(connection, payload = {}) {
    const at = now();
    const requested = cleanText(payload.code, 8).toUpperCase();
    const code = requested && !rooms.has(requested) ? requested : makeRoomCode((candidate) => rooms.has(candidate));
    const mode = payload.mode === 'coop' ? 'coop' : 'duel';
    const room = {
      code,
      hostId: null,
      // `duel` is Sky Collapse; `coop` is Duo Survival, where the room owns the
      // hostile waves and AI fill has no meaning.
      mode,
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
      hackedTowers: new Set(),
      wreckSeq: 0,
      lastDamageAt: 0,
      lastAegisAt: 0,
      aiFill: mode === 'coop' ? false : payload.aiFill !== false,
      aiDifficulty: cleanAiDifficulty(payload.aiDifficulty),
      bots: [],
      lastBotAt: 0,
      lastZoneAt: 0,
      lastSnapshotAt: 0,
      snapshotStep: 0,
      respawns: false,
      zonePhases: mode === 'coop' ? COOP_ZONE_PHASES : ZONE_PHASES,
      drops: [],
      wave: 0,
      hostiles: new Map(),
      hostileSeq: 0,
      hostilesDown: 0,
      lastCoopAt: 0,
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
    if (room.players.size >= maxPilotsFor(room)) {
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
      // Host duty must land on a person, never on a bot.
      const nextHuman = [...room.players.values()].find((entry) => !entry.isBot);
      room.hostId = nextHuman?.id ?? room.players.keys().next().value;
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
        if (room.mode === 'coop') {
          if (livePlayers(room).length === 0) endCoop(room, at, 'WIPED');
        } else {
          finishMatch(room, at);
        }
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
      case 'settings': {
        if (player.id !== room.hostId) {
          send(connection, { type: 'error', error: 'HOST_ONLY' });
          return;
        }
        // AI fill is a duel setting; Duo Survival fills its arena with hostiles.
        if (room.mode !== 'coop' && typeof message.aiFill === 'boolean') room.aiFill = message.aiFill;
        if (typeof message.aiDifficulty === 'string') {
          room.aiDifficulty = cleanAiDifficulty(message.aiDifficulty);
        }
        // Toggling in the lobby should show the effect immediately: the fill is
        // added or cleared now, so the roster the host is looking at is the
        // roster that launches.
        if (room.state === 'lobby') syncBots(room);
        broadcast(room, { type: 'lobby', room: publicRoom(room) });
        return;
      }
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
        // A hull that has not displaced 4 m in six seconds is broadcasting its
        // position to every radar in the room.
        if (Math.hypot(player.x - player.lastX, player.z - player.lastZ) > CAMP_PING_MOVE) {
          player.movedAt = player.lastStateAt;
        }
        player.lastX = player.x;
        player.lastZ = player.z;
        return;
      }
      case 'hit': {
        if (room.state !== 'playing' || !player.alive) return;
        const target = room.players.get(Number(message.targetId));
        if (!target || target === player || !target.alive) return;
        const damage = clampNumber(message.damage, 1, MAX_HIT_DAMAGE, 1);
        if (!hitInReach(player, target)) return;
        if (!spendHitBudget(player, damage, now())) return;
        applyDamage(room, target, damage, player.id, cleanText(message.source, 16) || 'LASER');
        return;
      }
      case 'selfHit': {
        if (room.state !== 'playing' || !player.alive) return;
        applyDamage(room, player, message.damage, null, cleanText(message.source, 16) || 'IMPACT');
        return;
      }
      case 'enemyHit': {
        // A client reports what it hit; the room owns the hostile's hull, so two
        // pilots shooting the same drone cannot both claim the kill.
        if (room.mode !== 'coop' || room.state !== 'playing' || !player.alive) return;
        const hostile = room.hostiles?.get(Number(message.id));
        if (!hostile) return;
        if (!hitInReach(player, hostile)) return;
        const damage = clampNumber(message.damage, 1, MAX_HIT_DAMAGE, 1);
        if (!spendHitBudget(player, damage, now())) return;
        hostile.hp = Math.max(0, hostile.hp - damage);
        if (hostile.hp > 0) return;
        room.hostiles.delete(hostile.id);
        room.hostilesDown = (room.hostilesDown ?? 0) + 1;
        player.kills += 1;
        broadcast(room, {
          type: 'hostileDown',
          id: hostile.id,
          byId: player.id,
          byCallsign: player.callsign,
          wave: room.wave,
          remaining: room.hostiles.size,
        });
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
        // Two independent payouts. Rarity only touches the gun, so the crate's
        // module is what makes two pilots on the same weapon rank fly differently.
        // The client knows which crate it flew through; the room clamps the tier,
        // validates the module id and pays the authoritative parts — hull, the
        // extra life, the stronger repair.
        const tier = Math.round(clampNumber(message.tier, 0, 4, 0));
        if (tier > player.rigTier) player.rigTier = tier;

        const wanted = moduleFor(message.module)?.id ?? null;
        let granted = null;
        if (wanted) {
          if (!player.modules.includes(wanted) && player.modules.length < MODULE_SLOTS) {
            player.modules.push(wanted);
            granted = wanted;
            if (wanted === 'weave') {
              // Recomputed from the base rather than stacked, so a respawn or a
              // reset restores exactly the airframe the modules describe.
              player.maxHealth = player.baseMaxHealth + WEAVE_HULL;
              player.health = Math.min(player.maxHealth, player.health + WEAVE_HULL);
            } else if (wanted === 'aegis') {
              player.lives += 1;
            } else if (wanted === 'phase') {
              player.cacheHeal = PHASE_SHIELD_HEAL;
            }
          } else {
            // Duplicate or no free slot: the crate still pays a hull patch so a
            // late crate is never a wasted dive.
            const before = player.health;
            player.health = Math.min(player.maxHealth, player.health + DUPLICATE_MODULE_HULL);
            granted = player.health > before ? `patch:${wanted}` : null;
          }
        }

        if (cacheType === 'shield') {
          // Phase Inverter turns the same float into a bigger repair.
          player.health = Math.min(player.maxHealth, player.health + (player.cacheHeal ?? SHIELD_HEAL));
        }

        broadcast(room, {
          type: 'pickup',
          cacheId,
          cacheType,
          tier,
          module: granted,
          modules: player.modules,
          rigTier: player.rigTier,
          playerId: player.id,
          callsign: player.callsign,
          health: player.health,
          maxHealth: player.maxHealth,
        });
        return;
      }
      case 'hack': {
        // Relay slicing: a pilot who skimmed a mast for the hold time claims it
        // and takes an Apex rig. The room knows nothing about mast geometry, so
        // the same casual trust model applies as caches: the client detects the
        // skim, the authority owns the one-shot claim and the payout.
        if (room.state !== 'playing' || !player.alive) return;
        const towerId = cleanId(message.towerId);
        if (!towerId || room.hackedTowers.has(towerId)) return;
        const at = now();
        if (at - player.lastHackAt < 800) return;
        player.lastHackAt = at;
        room.hackedTowers.add(towerId);
        if (player.rigTier < 3) player.rigTier = 3;
        // A sliced mast installs the Phase Inverter it was carrying, if the
        // airframe has a free slot for it.
        let granted = null;
        if (!player.modules.includes('phase') && player.modules.length < MODULE_SLOTS) {
          player.modules.push('phase');
          player.cacheHeal = PHASE_SHIELD_HEAL;
          granted = 'phase';
        }
        broadcast(room, {
          type: 'hack',
          towerId,
          module: granted,
          modules: player.modules,
          playerId: player.id,
          callsign: player.callsign,
          rigTier: player.rigTier,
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
    // Duo Survival has an open ring: the storm is decoration, never a clock.
    if (room.mode === 'coop') return;
    const zone = zoneAt(room, at);
    for (const player of room.players.values()) {
      if (!player.alive) continue;
      const distance = Math.hypot(player.x - zone.cx, player.z - zone.cz);
      // The storm is a cylinder with a lid. Above the ceiling is outside it, so
      // sky-camping burns exactly like camping the old edge of the ring.
      const overCeiling = zone.ceilingActive && player.y > zone.ceiling;
      // Once the pilot is under the lid the insertion is over; the grace only
      // ever covers the descent itself.
      if (zone.ceilingActive && !overCeiling) player.ceilingGraceUntil = 0;
      const insertionGrace = overCeiling && at < (player.ceilingGraceUntil ?? 0);
      if (distance <= zone.radius && (!overCeiling || insertionGrace)) continue;
      // Zone percentages scale with the joined airframe's hull, exactly like
      // the HUD's "% hull/s" label. A 1000-hull chassis loses 40 hull/s in
      // phase 1 and 150 hull/s in the final vortex.
      const damage = player.maxHealth * (zone.damagePerSecond / 100) * (ZONE_TICK_MS / 1000);
      applyDamage(room, player, overCeiling ? damage * 1.6 : damage, null, overCeiling ? 'ceiling' : 'zone', at);
    }
  }

  // ---------------------------------------------------------------- bot pilots
  // Deliberately cheap: one nearest-target solve, a straight-line steer and one
  // shot roll per cooldown. Six bots cost a few hypot() calls per tick, which is
  // what makes AI fill safe on a Chromebook.
  function updateBots(room, at) {
    const delta = Math.min(0.5, Math.max(0, (at - room.lastBotAt) / 1000));
    room.lastBotAt = at;
    if (!room.bots.length || delta <= 0) return;
    const zone = zoneAt(room, at);
    const tuning = AI_DIFFICULTIES[room.aiDifficulty] ?? AI_DIFFICULTIES[DEFAULT_AI_DIFFICULTY];
    // The preset is per gun; the lobby decides how many guns a pilot faces. A
    // fill that outnumbers the humans is the whole match, so it holds one gun
    // back instead of turning a solo drop into a firing squad.
    let humans = 0;
    let liveBots = 0;
    for (const player of room.players.values()) {
      if (player.isBot) {
        if (player.alive && !player.gone) liveBots += 1;
      } else {
        humans += 1;
      }
    }
    const slots = aiGunsPerPilot(room.aiDifficulty, humans, liveBots);

    // Firing clearances for this tick, keyed by human id. Recomputed from live
    // positions, so the slot follows the closest bot as the fight moves.
    const firingSlots = new Map();
    for (const human of room.players.values()) {
      if (human.isBot || !human.alive) continue;
      const guns = room.bots
        .filter((bot) => bot.alive && !bot.gone)
        .map((bot) => ({ bot, distance: Math.hypot(bot.x - human.x, bot.z - human.z) }))
        .filter((entry) => entry.distance <= 170)
        .sort((a, b) => a.distance - b.distance);
      // Hunters escalate by exactly one gun: Aegis drops two hulls, but both
      // firing through the cap killed a Rookie pilot in five seconds once the
      // fill went quiet, so Rookie played as the hardest preset in the game.
      const allowed = new Set();
      let shooters = 0;
      let hunterShooters = 0;
      for (const { bot } of guns) {
        if (bot.hunter) {
          if (hunterShooters >= 1) continue;
          hunterShooters += 1;
          allowed.add(bot.id);
          continue;
        }
        if (shooters >= slots) continue;
        shooters += 1;
        allowed.add(bot.id);
      }
      firingSlots.set(human.id, allowed);
    }

    for (const bot of room.bots) {
      if (!bot.alive || bot.gone) continue;
      const profile = BOT_PROFILES[bot.botProfile] ?? BOT_PROFILES.predator;
      // Hunter-killers are the same pilot with sharper eyes and a longer stride.
      const speed = profile.speed + (bot.hunter ? 8 : 0) + tuning.speed;
      const accuracy = profile.accuracy + (bot.hunter ? 0.14 : 0) + tuning.accuracy;
      let target = null;
      let bestScore = Infinity;
      for (const other of room.players.values()) {
        if (other === bot || !other.alive) continue;
        const distance = Math.hypot(other.x - bot.x, other.z - bot.z);
        // Humans are the point of the mode; other bots are only a fallback. The
        // bias has to push bots *up* the score, not down: discounting them made
        // the fill duel itself and leave the player untouched for the whole
        // match, so incoming fire never happened. A bot still wins when no human
        // is within 90 m of its own distance (finishing a match after the last
        // pilot dies).
        const score = distance + (other.isBot ? 90 : 0);
        if (score < bestScore) {
          bestScore = score;
          target = other;
        }
      }

      let dirX = 0;
      let dirZ = 0;
      if (target) {
        const dx = target.x - bot.x;
        const dz = target.z - bot.z;
        const distance = Math.hypot(dx, dz) || 1;
        if (distance > profile.preferred) {
          dirX = dx / distance;
          dirZ = dz / distance;
        } else {
          // Inside its preferred range a bot orbits instead of ramming, which
          // reads as a dogfight rather than a collision course.
          dirX = -dz / distance;
          dirZ = dx / distance;
        }
      }

      const outward = Math.hypot(bot.x - zone.cx, bot.z - zone.cz);
      if (outward > zone.radius * 0.78) {
        dirX += ((zone.cx - bot.x) / (outward || 1)) * 1.8;
        dirZ += ((zone.cz - bot.z) / (outward || 1)) * 1.8;
      }

      const length = Math.hypot(dirX, dirZ) || 1;
      bot.x = clampNumber(bot.x + (dirX / length) * speed * delta, -1000, 1000, bot.x);
      bot.z = clampNumber(bot.z + (dirZ / length) * speed * delta, -1000, 1000, bot.z);
      const wantedAltitude = Math.max(25, Math.min(profile.altitude, zone.ceiling - 15));
      bot.y += (wantedAltitude - bot.y) * Math.min(1, delta * 1.2);
      bot.vx = (dirX / length) * speed;
      bot.vy = 0;
      bot.vz = (dirZ / length) * speed;
      bot.yaw = target
        ? Math.atan2(-(target.x - bot.x), -(target.z - bot.z))
        : Math.atan2(-dirX, -dirZ);
      bot.lastStateAt = at;
      bot.movedAt = at;

      bot.botCooldown -= delta;
      if (!target || bot.botCooldown > 0) continue;
      const distance = Math.hypot(target.x - bot.x, target.z - bot.z);
      if (distance > 170) continue;
      // Hold fire until a slot opens, without spending the cooldown: the bot is
      // already lined up and fires as soon as the director clears it.
      if (!target.isBot && !firingSlots.get(target.id)?.has(bot.id)) continue;
      bot.botCooldown = (1.05 + Math.random() * 0.95) * tuning.cadence;
      // Same fairness rule as the campaign AI: a manoeuvring pilot is harder to
      // hit, so a jink is the counterplay and a bot never lands every shot.
      const lateral = Math.hypot(target.vx ?? 0, target.vz ?? 0);
      const evasive = Math.min(1, lateral / 55);
      // Jinking is the counterplay, so it has to be worth more than a trim: a
      // pilot crossing at 55 m/s is five times harder to hit than a hovering one.
      const chance = accuracy * (1 - distance / 220) * (1 - evasive * 0.8);
      if (Math.random() > chance) continue;
      applyDamage(room, target, (35 + Math.random() * 45) * tuning.damage, bot.id, 'AI CANNON', at);
    }
  }

  /**
   * Aegis override: two automated interceptors enter from the storm fringe and
   * hunt. They are ordinary room players, so they show up on radar, take damage
   * and die like anyone else — the director only decides when to drop them.
   */
  function spawnHunters(room, at, reason = 'TARGET STAGNATION DETECTED') {
    const zone = zoneAt(room, at);
    for (let i = 0; i < 2; i++) {
      const angle = Math.random() * Math.PI * 2;
      const bot = createPlayer(null, {
        callsign: 'HUNTER',
        droneId: BOT_DRONES[i % BOT_DRONES.length],
        hull: 1100,
      }, room);
      bot.isBot = true;
      bot.hunter = true;
      bot.botProfile = 'ace';
      bot.botCooldown = 0.4 + i * 0.3;
      bot.x = zone.cx + Math.cos(angle) * zone.radius * 0.95;
      bot.z = zone.cz + Math.sin(angle) * zone.radius * 0.95;
      bot.y = Math.max(25, Math.min(140, zone.ceiling - 15));
      bot.alive = true;
      bot.health = bot.maxHealth;
      bot.lives = 1;
      bot.respawnAt = 0;
      bot.spawn = { x: bot.x, y: bot.y, z: bot.z, yaw: 0 };
      room.players.set(bot.id, bot);
      room.bots.push(bot);
    }
    room.lastAegisAt = at;
    broadcast(room, {
      type: 'aegis',
      message: reason,
      remaining: livePlayers(room).length,
      elapsed: Math.max(0, (at - room.startedAt) / 1000),
    });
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
      updateBots(room, at);
      if (room.state !== 'playing') continue;
      if (room.mode === 'coop') {
        updateCoop(room, at);
        if (room.state !== 'playing') continue;
      }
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
          tier: drop.tier,
          module: drop.module,
          x: drop.x,
          z: drop.z,
          remaining: livePlayers(room).length,
          elapsed,
        });
      }
      // Aegis override. Two ways to stall a match: nobody has traded damage for
      // 20 s, or every survivor is hugging the rim of the ring where nobody has
      // line of sight on anybody. Both get two hunters from the storm fringe.
      const zoneNow = zoneAt(room, at);
      const aliveNow = livePlayers(room);
      const anyoneHurt = at - (room.lastDamageAt || room.startedAt) <= AEGIS_STALL_MS;
      const recentlyDeployed = at - (room.lastAegisAt || 0) <= AEGIS_COOLDOWN_MS;
      const rimCamping = aliveNow.length >= 3 && aliveNow.every(
        (player) => Math.hypot(player.x - zoneNow.cx, player.z - zoneNow.cz) > zoneNow.radius * 0.72
      );
      if (
        room.mode !== 'coop' &&
        elapsed > AEGIS_MIN_ELAPSED &&
        aliveNow.length >= 3 &&
        (!anyoneHurt || rimCamping) &&
        !recentlyDeployed
      ) {
        spawnHunters(room, at, rimCamping ? 'RIM CAMP DETECTED' : 'TARGET STAGNATION DETECTED');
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
