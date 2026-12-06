/**
 * Airframes available in the shop.
 *
 * Two groups of fields live here:
 * - flight model (`mass`, `maxThrust`, `dragCoeff`, `agility`, `rotorCount`),
 *   consumed by `DronePhysics` and the procedural mesh builder;
 * - game layer (`price`, `hull`, `weapon`, `bars`), consumed by the shop UI,
 *   `CombatManager` and the home screen.
 *
 * `hull` is absolute health, `weapon` is the player bolt: damage per hit,
 * cooldown in seconds and bolt speed in m/s. The starter is the baseline the
 * others trade against — light frames fire faster, heavy frames hit harder.
 */
export const DRONES = [
  {
    id: 'quad-standard',
    name: 'X-Ray Quadcopter',
    tier: 'STARTER',
    role: 'Balanced',
    description: 'Standard agile quadrotor. Balanced speed and stability, twin light guns.',
    price: 0,
    mass: 1.2,
    maxThrust: 25.0,
    dragCoeff: 0.15,
    agility: 1.5,
    color: '#06b6d4',
    rotorCount: 4,
    hull: 1000,
    weapon: { name: 'Twin LMG', damage: 20, cooldown: 0.16, speed: 135, magSize: 24, reloadTime: 2.0 },
    // Secondary hardpoint ids from `game/secondaryWeapons.js`; each airframe
    // gets a different pair, and CombatManager only exposes these modes.
    secondary: ['micro', 'flak'],
    ability: { id: 'boost', name: 'Speed Boost', description: '+50% thrust for 4 s', cooldown: 12, duration: 4, thrust: 1.5 },
  },
  {
    id: 'nano-speed',
    name: 'Vector Nano Racer',
    tier: 'STARTER',
    role: 'Interceptor',
    description: 'Ultra-light frame with rapid energy blasters. Fast, fragile, hard to hit.',
    price: 500,
    mass: 0.4,
    maxThrust: 12.0,
    dragCoeff: 0.08,
    agility: 2.5,
    color: '#ec4899',
    rotorCount: 4,
    hull: 700,
    weapon: { name: 'Rapid Blasters', damage: 12, cooldown: 0.085, speed: 150, magSize: 30, reloadTime: 1.7 },
    secondary: ['swarm', 'flak'],
    ability: { id: 'dash', name: 'Evasive Roll', description: 'Burst dash in the current direction', cooldown: 7, duration: 0.35, impulse: 24 },
  },
  {
    id: 'hex-heavy',
    name: 'Titan Hexacopter',
    tier: 'MID',
    role: 'Gunship',
    description: 'Heavier multi-rotor built for payload. Slow, but the autocannon bites.',
    price: 1200,
    mass: 2.8,
    maxThrust: 52.0,
    dragCoeff: 0.25,
    agility: 1.0,
    color: '#3b82f6',
    rotorCount: 6,
    hull: 1400,
    weapon: { name: 'Heavy Autocannon', damage: 34, cooldown: 0.28, speed: 120, magSize: 16, reloadTime: 2.4 },
    secondary: ['torpedo', 'flak'],
    ability: { id: 'shield', name: 'Energy Shield', description: '80% damage reduction for 4 s', cooldown: 16, duration: 4, scale: 0.2 },
  },
  {
    id: 'stealth',
    name: 'Nightjar Stealth',
    tier: 'MID',
    role: 'Strike',
    description: 'Dark composite airframe with plasma bursts. Hit hard, leave before they turn.',
    price: 2400,
    mass: 1.0,
    maxThrust: 31.0,
    dragCoeff: 0.11,
    agility: 1.9,
    color: '#7c3aed',
    rotorCount: 4,
    hull: 900,
    weapon: { name: 'Plasma Burst', damage: 26, cooldown: 0.2, speed: 145, magSize: 18, reloadTime: 2.1 },
    secondary: ['micro', 'emp'],
    ability: { id: 'cloak', name: 'Cloaking Field', description: 'Invisible to hostiles for 4 s, breaks on firing', cooldown: 18, duration: 4 },
  },
  {
    id: 'octo-heavy',
    name: 'Goliath Octocopter',
    tier: 'HEAVY',
    role: 'Brawler',
    description: 'Massive industrial lifter with redundant propulsion and dual heavy guns.',
    price: 3200,
    mass: 4.5,
    maxThrust: 85.0,
    dragCoeff: 0.35,
    agility: 0.7,
    color: '#eab308',
    rotorCount: 8,
    hull: 1800,
    weapon: { name: 'Dual Heavy Guns', damage: 40, cooldown: 0.32, speed: 125, magSize: 12, reloadTime: 2.8 },
    secondary: ['flak', 'emp'],
    ability: { id: 'repair', name: 'Emergency Repair', description: 'Restore 30% hull', cooldown: 30, duration: 0, heal: 0.3 },
  },
  {
    id: 'emp-disruptor',
    name: 'Disruptor EMP',
    tier: 'HEAVY',
    role: 'Support',
    description: 'Shielded command frame with a shock ray: low damage, relentless rate of fire.',
    price: 4500,
    mass: 2.2,
    maxThrust: 44.0,
    dragCoeff: 0.22,
    agility: 1.1,
    color: '#22d3ee',
    rotorCount: 6,
    hull: 1200,
    weapon: { name: 'Shock Ray', damage: 14, cooldown: 0.075, speed: 160, magSize: 32, reloadTime: 2.2 },
    secondary: ['swarm', 'emp'],
    ability: { id: 'emp', name: 'EMP Blast', description: 'Stun hostiles within 55 m for 3 s', cooldown: 20, duration: 3, radius: 55 },
  },
];

export const DRONE_BY_ID = Object.fromEntries(DRONES.map((drone) => [drone.id, drone]));

export const STARTING_DRONE_ID = 'quad-standard';

// Every stat bar is normalized against one shared reference so the loadout
// cards, deploy summary and garage preview draw comparable bars. Without this
// the shop mixed raw point values with reference values and only the first bar
// filled. `applyUpgrades` output can be passed in unchanged.
const REFERENCE_TOP_SPEED = 30;
const REFERENCE_HULL = 1800;
const REFERENCE_DAMAGE = 40;
const REFERENCE_AGILITY = 2.5;

const statPercent = (value, reference) =>
  Math.round(Math.min(1, Math.max(0, value / reference)) * 100);

export function getAirframeBars(drone) {
  const topSpeed = Math.sqrt((drone.maxThrust * 3.0) / drone.dragCoeff);
  return {
    speed: statPercent(topSpeed, REFERENCE_TOP_SPEED),
    armor: statPercent(drone.hull, REFERENCE_HULL),
    firepower: statPercent(drone.weapon.damage, REFERENCE_DAMAGE),
    agility: statPercent(drone.agility, REFERENCE_AGILITY),
  };
}
