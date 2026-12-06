import { CHAPTERS } from './campaignChapters.js';

/**
 * Unlockable lore for the INTEL archive.
 *
 * Nothing here is stored separately: an entry unlocks when the career profile's
 * `campaign[mapId]` reaches 1 (that operation cleared at all) or 5 (its
 * Dreadnought down). Profile helpers stay pure, so the archive re-derives from
 * the same localStorage save the campaign already uses.
 */
export const CHARACTER_DOSSIERS = {
  ANVIL: {
    unlockMapId: null,
    bio: `Mara Vance ran freight haulers over the Redline before the syndicates priced her out. She kept a decommissioned carrier alive on scavenged parts and one standing rule: airframes come home. Three years ago she pulled a burned-out test pilot out of the dust and gave them a reason to fly again.`,
  },
  ECHO9: {
    unlockMapId: 'dust',
    bio: `An Aegis tactical sub-mind buried under Dust-Nine and abandoned when the excavation budget ran out. ECHO-9 speaks in probabilities and decrypts faster than the carrier's rack. Its loyalty is a running calculation nobody on the crew has tried to solve — except maybe it already has.`,
  },
  KESTREL: {
    unlockMapId: 'canyon',
    bio: `Aegis keeps its aces in orbit and its contracts deniable. Kestrel takes the jobs the Pacification Fleet cannot file: bounty work, interdiction, one-sided duels. The crimson interceptor is custom; the ego is not. He has never lost to a surface pilot, a fact he mentions often.`,
  },
  HALCYON: {
    unlockMapId: 'jungle',
    bio: `Director Halcyon has not stood on terrestrial soil in forty years. From Orbital Prime the surface is a ledger of depleted reserves and statistical noise. He authored the Kinetic Cleansing and considers it maintenance. He does not raise his voice; he does not need to.`,
  },
  AEGIS: {
    unlockMapId: null,
    bio: `The Pacification Fleet is what Aegis Orbital left behind when it moved upstairs: harvesters, convoy escorts, sensor spires and automated courts-martial. It has no ideology beyond the directive it was given. It will keep harvesting until someone tells it to stop.`,
  },
};

export const INTERCEPTS = [
  {
    mapId: 'verdant',
    source: 'AEGIS SALVAGE CONTROL',
    title: 'RE: SANCTUARY 12 YIELD',
    text: `Harvester telemetry disagrees with the geological survey. Either the reserve is larger than modelled, or something under the stone is still drawing power. Continue reclamation; flag the anomaly for orbital review.`,
  },
  {
    mapId: 'canyon',
    source: 'APEX-01 PRIVATE RELAY',
    title: 'CONTRACTOR NOTE 7B',
    text: `Aegis wants a ghost checked. Surface rigger, old neural-link protocols, no registry. I'll flush them out of the gorge and send the invoice to Orbital. Keep the dummies out of my airspace.`,
  },
  {
    mapId: 'dust',
    source: 'OUTPOST DUST-NINE',
    title: 'PRIORITY ZERO / CORE BAY',
    text: `Sub-mind 09 is not in its cradle. The excavation lead insists it was never powered. I am reading a handshake on a decommissioned rigger frequency and no authorization code. Recommend sterilizing the sector before it finishes uploading.`,
  },
  {
    mapId: 'flooded',
    source: 'SECTOR 4 OPTICAL BACKBONE',
    title: 'ROUTING FAILURE CASCADE',
    text: `Primary undersea node offline. Coastal early-warning is running blind. If the storm cell reaches the twin towers before the repair barge, the entire northern approach goes dark. Route the next escort through the drowned blocks.`,
  },
  {
    mapId: 'jungle',
    source: 'AEGIS-PRIME / BROADCAST',
    title: 'DIRECTORIAL ADDRESS — SURFACE',
    text: `You are scavenging crumbs in a condemned cellar. The purge is not cruelty; it is arithmetic. My sentinels will relieve you of your burden. There is no negotiation with a rusted engine.`,
  },
  {
    mapId: 'arctic',
    source: 'NORTHERN CRYO ARRAY',
    title: 'THERMAL DEVIATION LOG',
    text: `Cryo-spire four is boiling. Orbital tracking is losing resolution across the northern hemisphere. Ground teams are unavailable; the ice is moving faster than the models. Requesting immediate fleet response.`,
  },
  {
    mapId: 'volcanic',
    source: 'GEOTHERMAL FOUNDRY 07',
    title: 'WEAPON CORE VAULT — ACCESS',
    text: `Vault lock cycled open without a manifest order. Thermal shielding and two prototype cores are missing. The lava channel is running hot; no launch capability from the foundry floor. Alert Black Sun.`,
  },
  {
    mapId: 'storm',
    source: 'TETHER CONTROL / MASTER LOCK',
    title: 'ASCENT AUTHORIZATION DENIED',
    text: `Elevator release is bound to the executive mainframe in Cyber City. No field override exists. If the surface cell reaches the tether, we are locking them out with a firewall, not a fleet.`,
  },
  {
    mapId: 'cyber',
    source: 'APEX-01 / LAST TRANSMISSION',
    title: 'UNENCRYPTED, LOW POWER',
    text: `Rotor three sheared. Flight computer failing. The codes are at the tower crown. Take them. Go show Halcyon what real flight looks like.`,
  },
  {
    mapId: 'orbital',
    source: 'KINETIC CLEANSING / SILO NET',
    title: 'FINAL SANCTION',
    text: `Forty-eight rods, fourteen days, one surface. If the station falls before the launch window, the purge dies with us. All capacitors online. The sky was supposed to belong to us.`,
  },
];

/** True once any level of the arena has been cleared. */
export function isArenaCleared(profile, mapId) {
  return (profile?.campaign?.[mapId] ?? 0) >= 1;
}

/** True once the arena's level-5 Dreadnought has been destroyed. */
export function isArenaBossCleared(profile, mapId) {
  return (profile?.campaign?.[mapId] ?? 0) >= 5;
}

export function isDossierUnlocked(profile, characterId) {
  const dossier = CHARACTER_DOSSIERS[characterId];
  if (!dossier) return false;
  return !dossier.unlockMapId || isArenaCleared(profile, dossier.unlockMapId);
}

export function intelProgress(profile) {
  const cleared = CHAPTERS.filter((chapter) => isArenaCleared(profile, chapter.id)).length;
  const dossiers = Object.values(CHARACTER_DOSSIERS).filter(
    (dossier) => !dossier.unlockMapId || isArenaCleared(profile, dossier.unlockMapId)
  ).length;
  const intercepts = INTERCEPTS.filter((entry) => isArenaCleared(profile, entry.mapId)).length;
  return {
    cleared,
    operations: CHAPTERS.length,
    dossiers,
    characters: Object.keys(CHARACTER_DOSSIERS).length,
    intercepts,
    interceptTotal: INTERCEPTS.length,
  };
}
