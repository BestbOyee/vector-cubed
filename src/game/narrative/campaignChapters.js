/**
 * Mission dossiers for "The Tethered Sky".
 *
 * One chapter per arena, in campaign order. A chapter is the data the home
 * screen renders as a pre-mission dossier (operation, threat, hazards,
 * objective, handler brief) and the data the HUD uses to name the level-5
 * Dreadnought. It never touches Three.js or React.
 *
 * `id` is the arena id from `src/config/mapsConfig.js`, so lookups can start
 * from either side. `rival` marks the missions where Kestrel's interceptor is
 * part of the fight rather than a scripted radio contact.
 */
export const ACT_LABELS = {
  1: 'ACT I — FRONTIER SALVAGE',
  2: 'ACT II — BREAKING THE BLOCKADE',
  3: 'ACT III — STORMING HEAVEN',
};

export const CHAPTERS = [
  {
    id: 'verdant',
    order: 1,
    act: 1,
    operation: 'WAKE-UP CALL',
    label: 'OP: WAKE-UP CALL',
    threat: 'LOW',
    hazards: 'Dense canopy pins you low; open sky gives Aegis scouts a clean firing line.',
    objective: 'Clear the automated scout patrols reactivating the salvage yard.',
    briefing: {
      speaker: 'ANVIL',
      text: `Neural link is stable, Stray. It's been three years since you touched a rigger rig, but your reflexes look intact. We need scrap to keep the carrier mobile. Verdant Park used to be a civilian sanctuary—now it's just an automated Aegis salvage yard. Get down there, clear out the automated scout patrols, and let's see if this frame can still fly.`,
    },
    boss: {
      callsign: 'AEGIS-01',
      name: 'IRON WARDEN',
      label: 'AEGIS-01 "IRON WARDEN"',
      role: 'Heavy Harvester',
    },
    rival: null,
  },
  {
    id: 'canyon',
    order: 2,
    act: 1,
    operation: 'REDLINE GORGE',
    label: 'OP: REDLINE GORGE',
    threat: 'GUARDED',
    hazards: 'Zero-dodge chasm walls. Orbital radar is shielded below the rim; crossing the rim is fatal.',
    objective: 'Fly the gorge floor and break the Aegis escort convoy.',
    briefing: {
      speaker: 'ANVIL',
      text: `The telemetry drive pointed to an Aegis supply depot tucked deep in the Redline Gorge. The canyon walls will shield your signal from orbital radar, but you'll have zero room to dodge. If you fly above the mesa rim, you're dead. Stay low, hug the river, and hit their escort convoy.`,
    },
    boss: {
      callsign: 'AEGIS-02',
      name: 'COLOSSUS',
      label: 'AEGIS-02 "COLOSSUS"',
      role: 'Escort Dreadnought',
    },
    rival: { id: 'KESTREL', phase: 'MID_CAMPAIGN' },
  },
  {
    id: 'dust',
    order: 3,
    act: 1,
    operation: 'BURIED SIGNAL',
    label: 'OP: BURIED SIGNAL',
    threat: 'GUARDED',
    hazards: 'Blinding sandstorm degrades sensor feeds. Fly the radar compass, not your eyes.',
    objective: 'Locate the buried tactical AI core and secure it before Aegis excavates it.',
    briefing: {
      speaker: 'ANVIL',
      text: `The manifest from the Colossus confirmed it: an intact pre-collapse tactical AI core was buried under the dunes at Outpost Dust-Nine. Aegis has an excavation fleet tearing up the sand trying to find it. If they link that sub-mind to their orbital grid, our carrier won't survive a week. Find the signal origin, secure the core, and get out.`,
    },
    boss: {
      callsign: 'AEGIS-03',
      name: 'DUNE REAPER',
      label: 'AEGIS-03 "DUNE REAPER"',
      role: 'Excavator Dreadnought',
    },
    rival: null,
  },
  {
    id: 'flooded',
    order: 4,
    act: 2,
    operation: 'SUNKEN GRID',
    label: 'OP: SUNKEN GRID',
    threat: 'ELEVATED',
    hazards: 'Skim altitude over deep water — battery packs short on contact. Severe urban multipath radar interference.',
    objective: 'Tap the underwater routing node beneath the twin-tower skybridge.',
    briefing: {
      speaker: 'ECHO9',
      text: `The Aegis defensive perimeter relies on an undersea optical backbone routing through the flooded ruins of Sector 4. By severing the primary routing node located beneath the twin-tower skybridge, we will blind their regional orbital early-warning relays. Expect severe urban multi-path radar interference.`,
    },
    boss: {
      callsign: 'AEGIS-04',
      name: 'LEVIATHAN',
      label: 'AEGIS-04 "LEVIATHAN"',
      role: 'Aquatic Bastion',
    },
    rival: null,
  },
  {
    id: 'jungle',
    order: 5,
    act: 2,
    operation: 'NIGHTFALL PROTOCOL',
    label: 'OP: NIGHTFALL PROTOCOL',
    threat: 'HIGH',
    hazards: 'Zero ambient light. Dense canopy — one clipped branch at speed shears a rotor.',
    objective: 'Destroy the high-frequency sensor spire hidden in the glowing grove.',
    briefing: {
      speaker: 'ANVIL',
      text: `Sector 5 is pitch black. A bioluminescent fungal canopy has overgrown the old military relay base. Aegis maintains an active high-frequency sensor spire in the center of the grove. You'll need to rely on your searchlights and FLIR thermal mode. The trees are dense—one clipped branch at high speed will rip your rotor off.`,
    },
    boss: {
      callsign: 'AEGIS-05',
      name: 'SPECTER EYE',
      label: 'AEGIS-05 "SPECTER EYE"',
      role: 'Stealth Dreadnought',
    },
    rival: null,
  },
  {
    id: 'arctic',
    order: 6,
    act: 2,
    operation: 'WHITEOUT',
    label: 'OP: WHITEOUT',
    threat: 'SEVERE',
    hazards: '−35 °C ambient. Rotor icing cuts motor response by 8 %; dense cold air makes lift heavy.',
    objective: 'Sabotage the cryo-spires feeding the northern orbital tracking grid.',
    briefing: {
      speaker: 'ECHO9',
      text: `Sector 6 houses the cryogenic coolant plants that regulate Aegis's northern orbital tracking grid. If we disable the cryo-spires, their orbital radar will suffer thermal blinding across the entire northern hemisphere. Ambient temperatures are -35 degrees Celsius. Rotor icing will decrease motor responsiveness by 8 percent.`,
    },
    boss: {
      callsign: 'AEGIS-06',
      name: 'CRYOTHERM',
      label: 'AEGIS-06 "CRYOTHERM"',
      role: 'Rapid-Cooling Heavy Enforcer',
    },
    rival: null,
  },
  {
    id: 'volcanic',
    order: 7,
    act: 2,
    operation: 'MAGMA FORGE',
    label: 'OP: MAGMA FORGE',
    threat: 'SEVERE',
    hazards: 'Toxic superheated air over the lava channel. Contact disintegrates the frame in two seconds.',
    objective: 'Steal experimental weapon cores and thermal plating from the automated foundry.',
    briefing: {
      speaker: 'ANVIL',
      text: `We have a window, but we need high-grade orbital alloy plating to survive the space elevator ascent. The Automated Aegis Geothermal Foundry in the Volcanic Caldera is producing experimental heavy weapon cores and thermal plating. The air over that lava channel is toxic and hot enough to cook your telemetry circuits. Don't touch the lava, Stray—you'll disintegrate in two seconds.`,
    },
    boss: {
      callsign: 'AEGIS-07',
      name: 'VULCAN HEAVY',
      label: 'AEGIS-07 "VULCAN HEAVY"',
      role: 'Foundry Guardian',
    },
    rival: { id: 'KESTREL', phase: 'MID_CAMPAIGN' },
  },
  {
    id: 'storm',
    order: 8,
    act: 3,
    operation: 'TEMPEST CORRIDOR',
    label: 'OP: TEMPEST CORRIDOR',
    threat: 'EXTREME',
    hazards: 'Winds over 40 knots. Lightning exposure kicks the camera; conductive cliff rims are lethal.',
    objective: 'Clear the airspace around the orbital tether base so the carrier can dock.',
    briefing: {
      speaker: 'ANVIL',
      text: `This is it: the base of the orbital tether. A 62-meter monolith anchored right into the gorge bedrock, surrounded by lightning storms. Aegis has fortified the entire perimeter with flak drones and automated tempest interceptors. Clear the airspace around the base so we can dock the mobile carrier and hook into the ascent conduits!`,
    },
    boss: {
      callsign: 'AEGIS-08',
      name: 'TEMPEST',
      label: 'AEGIS-08 "TEMPEST"',
      role: 'Weather-Harness Dreadnought',
    },
    rival: null,
  },
  {
    id: 'cyber',
    order: 9,
    act: 3,
    operation: 'NEON GUILLOTINE',
    label: 'OP: NEON GUILLOTINE',
    threat: 'EXTREME',
    hazards: 'Saturated airspace, anti-air barriers and a 170 m tower canyon. Kestrel holds local air superiority.',
    objective: 'Dogfight to the Mega-Tower crown and extract the orbital ascent cipher.',
    briefing: {
      speaker: 'ECHO9',
      text: `The executive ascent cipher is held in the central data server atop the 170-meter Aegis Corporate Mega-Tower. Airspace is saturated with defense drones and automated anti-air barriers. Furthermore, telemetry indicates Kestrel has deployed to the sector with a custom-modified high-agility interceptor. He will not allow us to reach the tower without a fight.`,
    },
    boss: {
      callsign: 'AEGIS-09',
      name: 'BLACK SUN',
      label: 'AEGIS-09 "BLACK SUN"',
      role: 'Apex Defender Dreadnought',
    },
    rival: { id: 'KESTREL', phase: 'FINALE' },
  },
  {
    id: 'orbital',
    order: 10,
    act: 3,
    operation: "KESSLER'S CROWN",
    label: "OP: KESSLER'S CROWN",
    threat: 'TERMINAL',
    hazards: '0.35 G low gravity — inertia carries you twice as far. A vacuum breach is fatal.',
    objective: 'Destroy the command fortress and abort the kinetic purge.',
    briefing: {
      speaker: 'ANVIL',
      text: `You're in orbit, Stray. Look out the cockpit—that's Earth down there. The kinetic rod launch silos are arrayed across the station perimeter. Director Halcyon is aboard his command fortress in the center of the deck. This is low gravity: your momentum will carry you twice as far, so watch your inertia. Destroy the control station, stop the purge, and let's bring humanity back to the sky.`,
    },
    boss: {
      callsign: 'AEGIS-10',
      name: 'ASCENDANT PRIME',
      label: 'AEGIS-10 "ASCENDANT PRIME"',
      role: 'Supreme Flagship',
    },
    rival: null,
  },
];

const BY_MAP = new Map(CHAPTERS.map((chapter) => [chapter.id, chapter]));

/** Dossier for an arena id, or `null` for an arena outside the campaign. */
export function chapterFor(mapId) {
  return BY_MAP.get(mapId) ?? null;
}

/** The chapter after `mapId`, or `null` at the end of the campaign. */
export function nextChapter(mapId) {
  const chapter = chapterFor(mapId);
  if (!chapter) return null;
  return CHAPTERS.find((other) => other.order === chapter.order + 1) ?? null;
}
