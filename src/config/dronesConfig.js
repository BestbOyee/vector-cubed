/**
 * Engine adapter for the airframe roster in `game/airframes.js`.
 *
 * The roster is the design sheet: hull, shields, cruise/boost speed, agility
 * and weapon cadence. This module turns one entry into the flat object that
 * `DronePhysics`, `CombatManager` and the shop UI consume.
 *
 * Unit anchors (both chosen so the starter flies exactly like the retired
 * generic quadcopter, which every map and enemy is tuned against):
 * - speed: 1 design m/s = 0.6 engine m/s (38 -> 22.8 m/s terminal cruise)
 * - damage: engine bolts carry 30 % of the sheet's per-shot damage, keeping
 *   time-to-kill in the band the enemy hulls were balanced for.
 * - agility: 1 design point = 0.0158 engine units (95 -> 1.5)
 *
 * Thrust is derived from the cruise target: terminal speed is
 * `sqrt(maxThrust * 3 / dragCoeff)`, so `maxThrust = drag * cruise^2 / 3`.
 * Mass mostly sets inertia; heavy frames get a low thrust-to-mass ratio on
 * purpose.
 */
import { AIRFRAMES, AIRFRAME_ORDER, STARTER_AIRFRAME_ID, airframeById } from '../game/airframes';

const SPEED_SCALE = 0.6;
const DAMAGE_SCALE = 0.3;
const AGILITY_SCALE = 0.0158;

// Drag + mass per chassis (engine tuning, not design-sheet values).
const FLIGHT = {
  VAGRANT: { mass: 1.2, dragCoeff: 0.15 },
  TEMPEST: { mass: 1.7, dragCoeff: 0.17 },
  TALON: { mass: 0.7, dragCoeff: 0.055 },
  IRONCLAD: { mass: 3.4, dragCoeff: 0.5 },
  NIGHTSHADE: { mass: 1.1, dragCoeff: 0.11 },
  ARCHON: { mass: 1.0, dragCoeff: 0.14 },
  ASCENDANT: { mass: 1.5, dragCoeff: 0.12 },
};

// Bolt muzzle speeds. Rail and beams travel faster than the frame; the flak
// shotgun is deliberately slower so close range is where it shines.
const MUZZLE_SPEED = {
  VAGRANT: 140,
  TEMPEST: 120,
  TALON: 160,
  IRONCLAD: 125,
  NIGHTSHADE: 155,
  ARCHON: 230,
  ASCENDANT: 200,
};

const CHAPTER_TIER = (order) => {
  if (!order) return 'STARTER';
  if (order <= 3) return 'ACT I';
  if (order <= 6) return 'ACT II';
  return 'ACT III';
};

function opOrder(op) {
  const order = Number(String(op ?? '').replace(/[^0-9]/g, ''));
  return Number.isFinite(order) && order > 0 ? order : 0;
}

function toEngineAirframe(frame) {
  const flight = FLIGHT[frame.id];
  const cruise = frame.stats.cruiseSpeed * SPEED_SCALE;
  const maxThrust =
    Math.round(((flight.dragCoeff * cruise * cruise) / 3) * 100) / 100;

  return {
    id: frame.id,
    name: frame.name,
    class: frame.class,
    tier: CHAPTER_TIER(opOrder(frame.requiredOp)),
    role: frame.class,
    description: frame.description,
    color: frame.color,
    rotorCount: frame.rotorCount,

    // Economy + unlock gate, read by the shop and `profile.buyDrone`.
    cost: frame.cost,
    requiredOp: frame.requiredOp,
    unlockedByDefault: frame.unlockedByDefault,

    // Flight model.
    mass: flight.mass,
    maxThrust,
    dragCoeff: flight.dragCoeff,
    agility: Math.round(frame.stats.agility * AGILITY_SCALE * 1000) / 1000,

    // Survivability. Shields regenerate out of combat; hull does not.
    hull: frame.stats.hull,
    shield: frame.stats.shields,
    shieldRegen: frame.stats.shieldRegen,

    weapon: {
      name: frame.primary.name,
      damage: Math.max(1, Math.round(frame.primary.damage * DAMAGE_SCALE)),
      cooldown: Math.round((60 / frame.primary.rpm) * 1000) / 1000,
      speed: MUZZLE_SPEED[frame.id],
      magSize: frame.primary.magSize,
      reloadTime: frame.primary.reloadTime,
    },
    secondary: [frame.secondary.id],
    ability: { ...frame.ability },
    passive: frame.passive ?? null,
  };
}

export const DRONES = AIRFRAME_ORDER.map((id) => toEngineAirframe(AIRFRAMES[id]));

export const DRONE_BY_ID = Object.fromEntries(DRONES.map((drone) => [drone.id, drone]));

export const STARTING_DRONE_ID = STARTER_AIRFRAME_ID;

export { airframeById };

function statPercent(value, reference) {
  return Math.round(Math.min(1, Math.max(0, value / reference)) * 100);
}

// Every stat bar is normalized against one shared reference so the loadout
// cards, deploy summary and garage preview draw comparable bars.
const REFERENCE_TOP_SPEED = 32;
// Ironclad is the ceiling: 2,200 hull + 650 shields.
const REFERENCE_SURVIVABILITY = 2850;
const REFERENCE_DAMAGE = 50;
const REFERENCE_AGILITY = 2.5;

export function getAirframeBars(drone) {
  const topSpeed = Math.sqrt((drone.maxThrust * 3.0) / drone.dragCoeff);
  return {
    speed: statPercent(topSpeed, REFERENCE_TOP_SPEED),
    armor: statPercent(drone.hull + (drone.shield ?? 0), REFERENCE_SURVIVABILITY),
    firepower: statPercent(drone.weapon.damage, REFERENCE_DAMAGE),
    agility: statPercent(drone.agility, REFERENCE_AGILITY),
  };
}
