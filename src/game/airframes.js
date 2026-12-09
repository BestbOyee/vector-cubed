/**
 * The airframe roster and the Scrap economy schema.
 *
 * One entry per flyable chassis. A frame is bought once with Scrap and then
 * gated by the campaign: `requiredOp` is the operation that must be fully
 * cleared (all five levels of that arena) before its purchase unlocks.
 * `unlockedByDefault` is only true for the starter.
 *
 * The numbers here are the design sheet. `src/config/dronesConfig.js` converts
 * them into the engine's flight/weapon units (thrust, drag, bolt cooldown), so
 * balance passes happen here and the engine adapter stays mechanical.
 *
 * Abilities are consumed by `game/AbilityManager`: `duration`/`cooldown` are in
 * seconds, `id` is the switch key. Passive lines are flavour for the roster;
 * only the ones marked `wired` are simulated by the engine.
 *
 * Shields are a temporary buffer, not a second hull: about a third of the
 * frame's hull (250–650) and 5 % of that pool per second, starting 6 s after the
 * last hit. A few enemy bursts break one, and the hull damage taken after it
 * breaks is permanent, so a shield only blunts an opening exchange.
 */
import { CHAPTERS } from './narrative/campaignChapters';
import { LEVELS_PER_MAP } from './CampaignRun';

/**
 * Payout band for one cleared campaign level. The first level of Op 01 is the
 * tutorial, so its 1,500 clear is also the tutorial payout.
 */
export const SCRAP_EARN = {
  missionMin: 1500,
  missionMax: 2500,
  tutorial: 1500,
};

export const AIRFRAMES = {
  VAGRANT: {
    id: 'VAGRANT',
    name: 'STRAY-01 "Vagrant"',
    class: 'Multi-Role Scrapper',
    cost: 0,
    requiredOp: null,
    unlockedByDefault: true,
    description:
      'A patched-together neural pioneer. Nothing about it is exceptional, which is exactly why it comes back from everything.',
    color: '#06b6d4',
    rotorCount: 4,
    stats: {
      hull: 1000,
      shields: 300,
      shieldRegen: 15,
      cruiseSpeed: 38,
      boostSpeed: 72,
      agility: 95,
    },
    primary: { name: 'Twin Pulse Autocannons', damage: 42, rpm: 600, magSize: 36, reloadTime: 1.8 },
    secondary: { id: 'micro', name: 'Swarm Seeker Pods', maxAmmo: 4, damage: 110, lockTime: 1.0 },
    ability: {
      id: 'OVERCHARGE',
      name: 'Overcharge Capacitor',
      description: 'Instant reload and +35% fire rate for 5 s.',
      duration: 5.0,
      cooldown: 22.0,
      fireRateMult: 1.35,
      instantReload: true,
    },
  },
  TEMPEST: {
    id: 'TEMPEST',
    name: 'TRNT-06 "Tempest"',
    class: 'Close-Quarters Brawler',
    cost: 3500,
    requiredOp: 'OP_01',
    unlockedByDefault: false,
    description:
      'A point-blank flak platform. It wants to be inside your turning circle and it does not care what that costs it in armour.',
    color: '#f97316',
    rotorCount: 6,
    stats: {
      hull: 1300,
      shields: 400,
      shieldRegen: 20,
      cruiseSpeed: 44,
      boostSpeed: 86,
      agility: 115,
    },
    primary: { name: 'Scatter-Flak Shotgun', damage: 168, rpm: 180, magSize: 10, reloadTime: 1.9 },
    secondary: { id: 'flak', name: 'Seismic Proximity Mines', maxAmmo: 6, damage: 220, armDelay: 0.5 },
    ability: {
      id: 'RADIAL_PULSE',
      name: 'Static Radial Pulse',
      description: 'Deflects incoming fire and shocks drones inside 25 m.',
      duration: 0.2,
      cooldown: 18.0,
      radius: 25,
      stun: 1.5,
    },
    passive: {
      id: 'BOOST_REFUND',
      name: 'Momentum Bounty',
      description: 'Destroying an enemy refunds 30% of boost energy.',
      fraction: 0.3,
      wired: true,
    },
  },
  TALON: {
    id: 'TALON',
    name: 'NX-22 "Kestrel Talon"',
    class: 'High-G Interceptor',
    cost: 6500,
    requiredOp: 'OP_02',
    unlockedByDefault: false,
    description:
      'A stolen Kestrel sprint frame. Paper armour, obscene thrust, and a shard gun that never seems to stop asking for more ammo.',
    color: '#ec4899',
    rotorCount: 4,
    stats: {
      hull: 650,
      shields: 250,
      shieldRegen: 15,
      cruiseSpeed: 52,
      boostSpeed: 105,
      agility: 145,
    },
    primary: { name: 'High-Velocity Shard Gun', damage: 28, rpm: 900, magSize: 45, reloadTime: 1.4 },
    secondary: { id: 'swarm', name: 'Micro-Dart Salvo', maxAmmo: 12, damage: 65, burstSize: 4 },
    ability: {
      id: 'WARP_DASH',
      name: 'Kinetic Warp Dash',
      description: 'Blinks 65 m forward along the nose.',
      duration: 0.05,
      cooldown: 14.0,
      distance: 65,
    },
    passive: {
      name: 'Clean Air',
      description: 'Holding speed above 70 m/s improves weapon cooling and shield regen.',
      wired: false,
    },
  },
  IRONCLAD: {
    id: 'IRONCLAD',
    name: 'HVK-08 "Ironclad"',
    class: 'Heavy Gunship / Tank',
    cost: 9200,
    requiredOp: 'OP_04',
    unlockedByDefault: false,
    description:
      'An industrial lifter with a rotary flak drum bolted to the chin. Slow to arrive, slower to leave, very hard to remove.',
    color: '#3b82f6',
    rotorCount: 8,
    stats: {
      hull: 2200,
      shields: 650,
      shieldRegen: 25,
      cruiseSpeed: 26,
      boostSpeed: 48,
      agility: 55,
    },
    primary: { name: 'Rotary Gatling Flak', damage: 18, rpm: 1200, magSize: 120, reloadTime: 3.2 },
    secondary: { id: 'torpedo', name: 'Bunker-Buster Torpedo', maxAmmo: 2, damage: 450, blastRadius: 18 },
    ability: {
      id: 'RIOT_AEGIS',
      name: 'Hard-Light Riot Aegis',
      description: 'A hard-light plate absorbs 80% of incoming damage for 6 s.',
      duration: 6.0,
      cooldown: 28.0,
      damageScale: 0.2,
    },
    passive: {
      name: 'Dead Weight',
      description: 'Heavy armour eliminates weapon impact camera shake.',
      wired: false,
    },
  },
  NIGHTSHADE: {
    id: 'NIGHTSHADE',
    name: 'SPCTR-04 "Nightshade"',
    class: 'Stealth Recon / E-War',
    cost: 13500,
    requiredOp: 'OP_05',
    unlockedByDefault: false,
    description:
      'A suppressed needle carbine on a composite frame that is almost invisible to thermal. Built to take the first shot, not the second.',
    color: '#7c3aed',
    rotorCount: 4,
    stats: {
      hull: 800,
      shields: 300,
      shieldRegen: 15,
      cruiseSpeed: 42,
      boostSpeed: 82,
      agility: 110,
    },
    primary: { name: 'Suppressed Needle Carbine', damage: 55, rpm: 450, magSize: 24, reloadTime: 1.5 },
    secondary: { id: 'emp', name: 'EMP Disruptor Darts', maxAmmo: 3, damage: 0, stunDuration: 2.5 },
    ability: {
      id: 'THERMAL_CLOAK',
      name: 'Thermal Cloak Ghost',
      description: 'Breaks every lock and hides the frame for 5.5 s. Firing does not break it.',
      duration: 5.5,
      cooldown: 24.0,
      cloak: true,
      breaksOnFire: false,
    },
    passive: {
      name: 'Cold Trail',
      description: 'Enemy AI detection radius drops from 110 m to 45 m.',
      wired: false,
    },
  },
  ARCHON: {
    id: 'ARCHON',
    name: 'ZEPH-99 "Archon"',
    class: 'Kinetic Siege Sniper',
    cost: 18000,
    requiredOp: 'OP_07',
    unlockedByDefault: false,
    description:
      'A rail platform built around one very long barrel. If the first round lands, there usually is not a second.',
    color: '#22d3ee',
    rotorCount: 6,
    stats: {
      hull: 750,
      shields: 400,
      shieldRegen: 20,
      cruiseSpeed: 34,
      boostSpeed: 64,
      agility: 70,
    },
    primary: { name: 'High-Impulse Gauss Rail', damage: 320, rpm: 65, magSize: 5, reloadTime: 2.8 },
    secondary: { id: 'torpedo', name: 'Laser-Guided Javelin', maxAmmo: 2, damage: 380, guidance: 'BEAM_RIDE' },
    ability: {
      id: 'CHRONOS_DILATION',
      name: 'Chronos Time-Dilation',
      description: 'Hostile rotors and guns run at 40% speed for 3.5 s.',
      duration: 3.5,
      cooldown: 30.0,
      enemyTimeScale: 0.4,
    },
    passive: {
      name: 'Shield Breaker',
      description: 'Rail rounds pierce shields, dealing 50% damage directly to hulls.',
      wired: false,
    },
  },
  ASCENDANT: {
    id: 'ASCENDANT',
    name: 'AEGIS-X "Ascendant"',
    class: 'Orbital Apex Prototype',
    cost: 32000,
    requiredOp: 'OP_10',
    unlockedByDefault: false,
    description:
      'The frame the whole war was fought over. Twin ion beams, eight-target annihilation pods, and a gravity well where the enemy used to be.',
    color: '#eab308',
    rotorCount: 8,
    stats: {
      hull: 1500,
      shields: 500,
      shieldRegen: 25,
      cruiseSpeed: 48,
      boostSpeed: 98,
      agility: 130,
    },
    primary: {
      name: 'Twin Heavy Ion Beams',
      damage: 14,
      rpm: 1200,
      magSize: 240,
      reloadTime: 2.4,
      maxContinuousFire: 4.0,
    },
    secondary: { id: 'swarm', name: 'Omni-Target Annihilator', maxAmmo: 8, damage: 160, multiLockCount: 8 },
    ability: {
      id: 'SINGULARITY',
      name: 'Singularity Well',
      description: 'A vortex drags drones inside 30 m together, then detonates for 400 damage.',
      duration: 2.5,
      cooldown: 35.0,
      radius: 30,
      damage: 400,
    },
    passive: {
      name: 'Gravimetric Lift',
      description: 'Gravimetric propulsion eliminates atmospheric altitude drag.',
      wired: false,
    },
  },
};

export const AIRFRAME_ORDER = Object.values(AIRFRAMES)
  .sort((a, b) => a.cost - b.cost)
  .map((frame) => frame.id);

export const STARTER_AIRFRAME_ID = 'VAGRANT';

export const AIRFRAME_BY_ID = Object.fromEntries(
  Object.values(AIRFRAMES).map((frame) => [frame.id, frame])
);

export function airframeById(id) {
  return AIRFRAME_BY_ID[id] ?? AIRFRAMES[STARTER_AIRFRAME_ID];
}

/**
 * Old saves bought generic catalog frames by id. Map each one onto the closest
 * chassis in the new roster so a returning pilot keeps their hangar.
 */
export const LEGACY_AIRFRAME_IDS = {
  'quad-standard': 'VAGRANT',
  'nano-speed': 'TALON',
  'hex-heavy': 'IRONCLAD',
  stealth: 'NIGHTSHADE',
  'octo-heavy': 'IRONCLAD',
  'emp-disruptor': 'ARCHON',
};

/** The campaign chapter that must be cleared, or null for the starter. */
export function airframeUnlockChapter(frame) {
  if (!frame?.requiredOp) return null;
  const order = Number(String(frame.requiredOp).replace(/[^0-9]/g, ''));
  if (!Number.isFinite(order)) return null;
  return CHAPTERS.find((chapter) => chapter.order === order) ?? null;
}

/** Human requirement line for the shop, e.g. `OP: SUNKEN GRID`. */
export function airframeUnlockLabel(frame) {
  if (frame?.unlockedByDefault || !frame?.requiredOp) return 'STARTER';
  const chapter = airframeUnlockChapter(frame);
  return chapter ? chapter.label : String(frame.requiredOp);
}

/** True once every level of the required operation has been cleared. */
export function airframeUnlocked(profile, frame) {
  if (!frame) return false;
  if (frame.unlockedByDefault) return true;
  const chapter = airframeUnlockChapter(frame);
  if (!chapter) return true;
  return (profile?.campaign?.[chapter.id] ?? 0) >= LEVELS_PER_MAP;
}
