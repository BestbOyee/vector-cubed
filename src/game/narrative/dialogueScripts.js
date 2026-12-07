/**
 * In-flight script for "The Tethered Sky".
 *
 * Every mission is keyed by arena id and has one entry per story trigger. The
 * `WAVE_CLEAR` entry is a list of conversations, one per authored breather
 * (first wave, final wave); middle waves reuse the last one. Lines inside a
 * conversation share a priority so the queue's priority-FIFO keeps them in
 * the order they are written.
 *
 * Contextual barks are separate: they are not part of the campaign script and
 * repeat throughout a fight, throttled by the caller (Phase 3).
 */
import { PRIORITY } from './TransmissionQueue.js';

const line = (speaker, text, priority = PRIORITY.TACTICAL) => ({ speaker, text, priority });

export const TRIGGERS = {
  MISSION_START: 'MISSION_START',
  WAVE_CLEAR: 'WAVE_CLEAR',
  BOSS_SPAWN: 'BOSS_SPAWN',
  BOSS_ENRAGE: 'BOSS_ENRAGE',
  BOSS_DEFEATED: 'BOSS_DEFEATED',
  EXTRACT: 'EXTRACT',
  COMPLETE: 'COMPLETE',
};

export const BARK_TRIGGERS = {
  HULL_LOW: 'HULL_LOW',
  COLLISION: 'COLLISION',
  HULL_LOST: 'HULL_LOST',
  ABILITY: 'ABILITY',
  FAILED: 'FAILED',
};

export const MISSION_SCRIPTS = {
  verdant: {
    MISSION_START: [
      line(
        'ANVIL',
        `Liftoff confirmed. Keep your throttle smooth through the tree canopy, Stray. Watch for patrol blips on your radar.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ANVIL',
          `Scrappers down. You haven't lost your touch. Radar's picking up secondary signatures crossing the river—brace up.`
        ),
      ],
      [
        line(
          'ANVIL',
          `That's clean shooting. Wait... ground seismic sensors just spiked. Something big just powered on near the stone monolith.`
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[ALERT] SANCTUARY CODE VOID. DEPLOYING HEAVY HARVESTER: IRON WARDEN. AUTHORIZING LETHAL RECLAMATION.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ANVIL',
        `Aegis heavy scrapper! Stray, it's packing triple-bolt cannons and front-plated armor! Stay out of its forward arc!`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ANVIL',
        `Its shield capacitor overloaded! It's venting heat into its thrusters—it's speeding up! Keep strafing!`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ANVIL',
        `Warden is down! Core detonated clean! Grab the telemetry drive and let's get out before reinforcements drop.`
      ),
    ],
    EXTRACT: [
      line(
        'ANVIL',
        `Recovery beacon is lit green at the pad. Bring her down under nine meters, Stray. Drinks are on me.`
      ),
    ],
    COMPLETE: [
      line(
        'ANVIL',
        `I ran the telemetry drive we pulled from the Warden. Stray... this wasn't harvesting soil. It was mapping global seismic faults. Aegis is calibrating orbital targeting grids. We need more data.`,
        PRIORITY.ALPHA
      ),
    ],
  },

  canyon: {
    MISSION_START: [
      line(
        'ANVIL',
        `Signal is shielded by the rock. Stay below canyon rim level, Stray. Use the gorge turns to break line of sight.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ANVIL',
          `First squadron scrapped. Watch the cliff shadows—drones love hiding in the indentations.`
        ),
      ],
      [
        line(
          'KESTREL',
          `Well, well. And here I thought the surface was only crawling with automated rust. Look at you, dancing in the dust.`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `Stray, that's Kestrel! Aegis Syndicate mercenary ace. What is an orbital contractor doing slumming in the dirt?!`,
          PRIORITY.ALPHA
        ),
        line(
          'KESTREL',
          `Checking up on my investments, mechanic. Enjoy the canyon while you can, Stray. It makes a picturesque tomb.`,
          PRIORITY.ALPHA
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[WARNING] SECTOR 02 TRANSIT BREACH. ESCORT DREADNOUGHT COLOSSUS ENGAGING.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ANVIL',
        `Here comes their convoy escort! It's massive, Stray! Use the buttes as cover—don't trade fire in the open!`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ANVIL',
        `It's opening its auxiliary missile ports! Break line of sight behind the north butte now!`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ANVIL',
        `Colossus shattered! Burning wreckage all across the canyon floor! Downloading the manifest now...`
      ),
    ],
    EXTRACT: [
      line(
        'KESTREL',
        `Cute trick, Stray. You're faster than the target dummies they give me in orbit. We'll speak again soon.`,
        PRIORITY.ALPHA
      ),
      line(
        'ANVIL',
        `Ignore that parasite. Beacon is green at the canyon floor. Land before their orbital batteries wake up.`,
        PRIORITY.ALPHA
      ),
    ],
  },

  dust: {
    MISSION_START: [
      line(
        'ANVIL',
        `Visibility is terrible out here. The dust will pulse through your sensor feeds. Trust your radar compass.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `...query: identity? ...signal detected ...carrier frequency matches decommissioned human rigger protocols...`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `Did you hear that? That's the AI core! It's awake! Stray, they're drilling right above it—hurry!`,
          PRIORITY.ALPHA
        ),
      ],
      [
        line(
          'ECHO9',
          `Hostile autonomous units destroyed. Calculating tactical probability... Unit STRAY: your flight path exhibits 94.2% non-standard combat variance. Conclusion: pilot is organic. Commencing handshake.`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `It's uploading into your secondary avionics bus! Core transfer complete! Now get ready, the excavation boss just detected the transfer!`,
          PRIORITY.ALPHA
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[PRIORITY ZERO] SUB-MIND COMPROMISED. DEPLOY EXCAVATOR-CLASS DUNE REAPER. STERILIZE SECTOR.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Tactical analysis complete. Target: Excavator Dreadnought Dune Reaper. Vulnerability: cooling manifolds exposed during lateral strafing runs. Lead solutions calculated.`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ECHO9',
        `Warning: Target entering thermal overload state. Volley frequency doubled. Recommend immediate high-G evasion.`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ECHO9',
        `Target structural cohesion: zero. Threat neutralized. Gratitude subroutine executed.`,
        PRIORITY.ALPHA
      ),
      line(
        'ANVIL',
        `Haha! I love this machine already! That's how we do it on the ground!`,
        PRIORITY.ALPHA
      ),
    ],
    EXTRACT: [
      line(
        'ECHO9',
        `Extraction coordinates transmitted to HUD. Pad beacon armed at origin. Pilot Stray, I have decrypted Aegis Orbital's master agenda. We must speak.`,
        PRIORITY.ALPHA
      ),
    ],
    COMPLETE: [
      line(
        'ECHO9',
        `Decryption complete. Aegis Orbital Project Name: KINETIC CLEANSING. In fourteen days, forty-eight tungsten orbital rods will impact Earth's tectonic plates, vaporizing the surface to allow uncontested robotic strip-mining. There is only one operational surface launch tether capable of taking an armed assault frame to orbit. It is located at Storm Front. To reach it, we must dismantle the regional automated defense network.`,
        PRIORITY.CRITICAL
      ),
      line('ANVIL', `Then we stop running. Stray, load up the carrier. We're going to war.`, PRIORITY.CRITICAL),
    ],
  },

  flooded: {
    MISSION_START: [
      line(
        'ANVIL',
        `Watch your altitude over the water, Stray. Skimming the waves kicks up foam, but if you hit the drink, your battery packs will short out instantly.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `Perimeter submersibles deploying aerial counter-measures. Five contacts emerging between the collapsed towers.`
        ),
      ],
      [
        line(
          'ANVIL',
          `Data link severed! Their coastal radar is blinking blind! Beautiful flying between those buildings, Stray!`
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[EMERGENCY DIRECTIVE] AQUATIC BASTION LEVIATHAN ELEVATING TO FLIGHT ALTITUDE. PURGING ENCROACHERS.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Dreadnought Leviathan detected surfacing. Warning: high-output dual-battery flak configuration. Utilize skyscraper masonry for ballistic masking.`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ECHO9',
        `Leviathan power core surging. Rotary broadside cycle initiated. Do not maintain level flight.`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ANVIL',
        `She's sinking back into the bay! Core collapsed into the sea! That's node one destroyed!`
      ),
    ],
    EXTRACT: [
      line(
        'ECHO9',
        `Pad coordinates active at origin. Extraction window open. Atmospheric rain intensifying.`
      ),
    ],
  },

  jungle: {
    MISSION_START: [
      line(
        'ANVIL',
        `Searchlights are auto-tracking your nose pod. Toggle your Visor with 'V' if you lose targets in the dark.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `Hostile heat signatures dissipated. Warning: atmospheric thermal blooms detected. Stealth interceptors inbound.`
        ),
      ],
      [
        line(
          'HALCYON',
          `Unit STRAY. I have reviewed your telemetry log from Sector 4. A quaint demonstration of obsolete biological dexterity. You are scavenging crumbs in a condemned cellar.`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `That's Halcyon! Supreme Commander of Aegis Orbital! He's tapping into our carrier channel!`,
          PRIORITY.ALPHA
        ),
        line(
          'HALCYON',
          `Cease this pointless resistance. The kinetic purge is mathematical necessity. The surface is rusted marrow; we are the scalpel. My automated sentinels will relieve you of your burden.`,
          PRIORITY.ALPHA
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'ECHO9',
        `Sensors detecting high-energy distortion above the crystal clearing. Stealth Dreadnought: Specter Eye decloaking.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ANVIL',
        `Look at the canopy glow reflecting off its armor! It's got optical camouflage—use your lead reticle to track its true vector!`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line('HALCYON', `Overdrive capacitors authorized. Extinguish them.`, PRIORITY.ALPHA),
    ],
    BOSS_DEFEATED: [
      line(
        'ECHO9',
        `Specter Eye structural containment breached. Target detonated. Sensor spire offline.`
      ),
    ],
    EXTRACT: [
      line(
        'ANVIL',
        `Halcyon's looking right at us now. Let's show him what happens when the 'rusted marrow' bites back. Return to base, Stray.`
      ),
    ],
  },

  arctic: {
    MISSION_START: [
      line(
        'ANVIL',
        `Keep those motors hot, Stray! The cold air is dense—your lift will feel heavy on the throttle.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `Coolant intake patrol destroyed. Coolant temperature in central manifold rising past nominal thresholds.`
        ),
      ],
      [line('ANVIL', `Primary cryo-pumps are boiling over! Northern tracking grid is failing!`)],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[CRITICAL TEMPERATURE ALARM] ACTIVATING RAPID-COOLING HEAVY ENFORCER: CRYOTHERM.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Cryotherm Dreadnought in transit. Equipped with liquid nitrogen dispersal jets and high-velocity kinetic spikes. Maintain engagement range beyond sixty meters.`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ECHO9',
        `Cryotherm coolant injectors blown. Its core is venting sub-zero gas! Target flight speed increased by 30%!`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ANVIL',
        `Direct hit to the frost manifold! It's cracking apart like an ice cube! Down it goes!`
      ),
    ],
    EXTRACT: [
      line(
        'ECHO9',
        `Cryogenic array neutralized. Northern sky corridor is officially blind. Beacon is active at 0, 0.`
      ),
    ],
  },

  volcanic: {
    MISSION_START: [
      line(
        'ANVIL',
        `Look at that heat shimmer! The lava channel is carved right through the middle. Stay high when crossing the fissure!`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `Foundry security forces eliminated. Vault automated locks cycling open.`
        ),
      ],
      [
        line(
          'KESTREL',
          `Still alive, Stray? You've made quite a mess of the Director's ledger. But stealing military alloy? That's my bonus you're tampering with.`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `Kestrel's on your six! He brought heavy foundry enforcers with him!`,
          PRIORITY.ALPHA
        ),
        line('KESTREL', `Let's see how your little toy handles heat stroke!`, PRIORITY.ALPHA),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[THERMAL BREACH] ENGAGING AUTOMATED FOUNDRY GUARDIAN: VULCAN HEAVY.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Vulcan Heavy operational. Thermal shielding active. Its primary cannon draws power directly from the geothermal bed below. Extreme firepower output detected.`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ANVIL',
        `It's opening its magma siphon! Look at the nose cannon glow—break hard left or right when it fires!`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ANVIL',
        `Boom! Right into the lava channel! That slag is never flying again! Weapon prototype secured!`
      ),
    ],
    EXTRACT: [
      line(
        'KESTREL',
        `Tch. Persistent rat. Keep the plating, Stray. You'll need it when we dance in Cyber City. I want you in peak condition when I clip your wings.`,
        PRIORITY.ALPHA
      ),
      line(
        'ECHO9',
        `Rival signature retreating at Mach 1.8. Extraction beacon online at the landing pad. Alloy secured.`,
        PRIORITY.ALPHA
      ),
    ],
    COMPLETE: [
      line(
        'ANVIL',
        `We did it. Northern radar is down, southern communications are severed, and we've got enough orbital alloy to plate your airframe for vacuum transit. The launch tether is located at the Storm Front gorge. There's only one problem: Aegis has locked the tether behind a military firewall. The only flight unlock codes are stored at Aegis surface headquarters in Cyber City.`,
        PRIORITY.ALPHA
      ),
      line(
        'ECHO9',
        `Operation: Storming Heaven is ready for execution. Two targets remain: Cyber City to take the keys, then Storm Front to ride the elevator.`,
        PRIORITY.ALPHA
      ),
    ],
  },

  storm: {
    MISSION_START: [
      line(
        'ANVIL',
        `Winds are gusting over forty knots! The lightning flashes will kick your camera exposure—keep your orientation on the monolith!`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `Monolith exterior guard neutralized. Warning: lightning strike frequency increasing. Maintain distance from conductive cliff rims.`
        ),
      ],
      [
        line(
          'ANVIL',
          `Mobile carrier is approaching the gorge rim! We're hooking into the telemetry lines now! We're clearing the tether base!`
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[TETHER DEFENSE ACTIVE] DEPLOYING WEATHER-HARNESS DREADNOUGHT: TEMPEST.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Tempest Dreadnought detected. Its hull conducts ambient electrical charge from the storm clouds to power continuous volley discharges.`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'ECHO9',
        `Tempest overcharging! High-voltage pulse cycle initiated! Do not linger behind its thrusters!`
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'ANVIL',
        `Direct hit! It's spiraling into the gorge floor! Monolith perimeter secured!`
      ),
    ],
    EXTRACT: [
      line(
        'ANVIL',
        `Carrier is anchored! But the elevator's master lock won't release—it's tied to the executive mainframe at Cyber City. Stray, extract now! We have to go get those codes!`
      ),
    ],
  },

  cyber: {
    MISSION_START: [
      line(
        'ANVIL',
        `Look at those towers... Humanity built all this, and then abandoned it to machines. The Mega-Tower is in the center, Stray. Stay fast between the buildings!`
      ),
    ],
    WAVE_CLEAR: [
      [
        line('ECHO9', `Downtown patrol liquidated. Central tower security systems coming online.`),
      ],
      [
        line(
          'KESTREL',
          `End of the line, ground-crawler. No canyon walls to save you now. Just steel, glass, and eighty stories of empty air.`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `Stray, his drone is tuned for maximum agility! Don't let him get on your six!`,
          PRIORITY.ALPHA
        ),
        line(
          'KESTREL',
          `Let's see if that neural link of yours can keep up with pure adrenaline! DANCE, STRAY!`,
          PRIORITY.ALPHA
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[EXECUTIVE THREAT DETECTED] ACTIVATING APEX DEFENDER DREADNOUGHT: BLACK SUN.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Warning: Dual tactical threat. Dreadnought Black Sun providing area-denial flak while Kestrel executes high-speed intercept passes. Recommend eliminating Black Sun's shields first!`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'KESTREL',
        `Not bad! NOT BAD AT ALL! But I don't lose to ghosts from the surface!`,
        PRIORITY.ALPHA
      ),
      line(
        'ANVIL',
        `Black Sun is venting plasma! Focus fire on the Dreadnought core!`,
        PRIORITY.ALPHA
      ),
    ],
    BOSS_DEFEATED: [
      line(
        'KESTREL',
        `Rotor three sheared... flight computer failing... Heh. You really are... something else, Stray. Go on. The codes are at the tower crown... take 'em. Go show Halcyon what real flight looks like...`,
        PRIORITY.ALPHA
      ),
      line(
        'ANVIL',
        `Kestrel's craft is down! He's out of the fight! Stray, dock with the Mega-Tower crown—upload the codes!`,
        PRIORITY.ALPHA
      ),
    ],
    EXTRACT: [
      line(
        'ECHO9',
        `Ascent cipher extracted. Orbital clearance granted. Pilot Stray, the sky elevator is open. Prepare for atmospheric breakout.`
      ),
    ],
  },

  orbital: {
    MISSION_START: [
      line(
        'ANVIL',
        `Vacuum seal holding. Low gravity confirmed. Throttle response is hyper-sensitive. Good hunting, Stray.`
      ),
    ],
    WAVE_CLEAR: [
      [
        line(
          'ECHO9',
          `First orbital garrison destroyed. Kinetic purge countdown: four minutes remaining.`
        ),
      ],
      [
        line(
          'HALCYON',
          `Insolent vermin. You ride a rusted tether to heaven and believe yourself a god? You are nothing more than a combustion engine refusing to go cold.`,
          PRIORITY.ALPHA
        ),
        line(
          'ANVIL',
          `We're cold enough to put an end to your purge, Halcyon! Shut it down!`,
          PRIORITY.ALPHA
        ),
        line(
          'HALCYON',
          `The cleansing cannot be halted. If the world will not accept our management, it will accept our silence.`,
          PRIORITY.ALPHA
        ),
      ],
    ],
    BOSS_SPAWN: [
      line(
        'AEGIS',
        `[FINAL SANCTION ACTIVE] SUPREME FLAGSHIP ASCENDANT PRIME DEPLOYED. ALL CAPACITORS ONLINE.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ECHO9',
        `Target: Ascendant Prime. It is the flagship of the entire Hegemony fleet. Equipped with quadruple alternating plasma volleys, omni-directional shield matrices, and low-G inertia stabilizers. Stray... this is the decisive engagement.`,
        PRIORITY.CRITICAL
      ),
    ],
    BOSS_ENRAGE: [
      line(
        'HALCYON',
        `Silo hatches opening! Firing sequence locked! I WILL TEAR THE CRUST FROM THE MANTLE BEFORE I SURRENDER THIS STATION TO YOU!`,
        PRIORITY.CRITICAL
      ),
      line(
        'ANVIL',
        `STRAY! THE SILOS ARE WARMING UP! HIT THE VENT CORE ON THE REAR DECK! POUR EVERYTHING YOU'VE GOT INTO HIM!`,
        PRIORITY.CRITICAL
      ),
      line('ECHO9', `Max thrust recommended! Lead pipper locked! ALL OR NOTHING, PILOT!`, PRIORITY.CRITICAL),
    ],
    BOSS_DEFEATED: [
      line('HALCYON', `The sky... was supposed to belong... to us...`, PRIORITY.CRITICAL),
      line(
        'ECHO9',
        `Kinetic launch aborted. Silo hatches closed and permanently sealed. Hegemony command network: TERMINATED.`,
        PRIORITY.CRITICAL
      ),
      line(
        'ANVIL',
        `YOU DID IT! STRAY, YOU ACTUALLY DID IT! Look down at the world... the sky is clear! The purge is dead!`,
        PRIORITY.CRITICAL
      ),
    ],
    EXTRACT: [
      line(
        'ECHO9',
        `Landing beacon armed at coordinates 0, 0. Pilot Stray... it has been an honor flying in your avionics bus. Let us return home.`
      ),
    ],
    COMPLETE: [
      line(
        'ANVIL',
        `The carrier's telemetry is lit up across every frequency. Ground settlements in the canyons, survivors in the flooded towers, free riggers across the frontiers... they all saw the flashes in orbit. Aegis's pacification fleet is shutting down without its master brain. For the first time in eighty years, the sky isn't a cage. It's an open horizon. What do you say, Stray? Fancy taking her out for another flight?`,
        PRIORITY.ALPHA
      ),
    ],
  },
};

/** Authored lines for a story trigger on an arena, or `[]` when it has none. */
export function missionBeats(mapId, trigger) {
  return MISSION_SCRIPTS[mapId]?.[trigger] ?? [];
}

/**
 * Lines for a cleared wave. The authored list is [first wave, final wave];
 * a middle wave reuses the final entry so a three-wave level never runs dry.
 */
export function waveClearBeats(mapId, waveIndex) {
  const waves = MISSION_SCRIPTS[mapId]?.WAVE_CLEAR ?? [];
  if (waves.length === 0) return [];
  const index = Math.min(waves.length - 1, Math.max(0, waveIndex - 1));
  return waves[index];
}

/**
 * Contextual barks. `variant` selects the ability line ("dash", "shield",
 * "emp", "cloak"); everything else is a flat list for the caller to pick from.
 */
export const BARKS = {
  HULL_LOW: [
    line('ANVIL', `Stray, that carbon weave comes out of MY budget! Pull up!`, PRIORITY.ALPHA),
    line('ANVIL', `You're bleeding hydraulic fluid! Disengage and breathe!`, PRIORITY.ALPHA),
    line('ANVIL', `Rotor mounts are bending! One more hit and you're scrap!`, PRIORITY.ALPHA),
  ],
  COLLISION: [
    line('ANVIL', `The ground isn't made of rubber, pilot! Watch your clearance!`),
    line('ANVIL', `Telemetry just screamed! You kissed that rock face!`),
    line('ECHO9', `Hull impact: structural integrity diminished. Adjust altitude clearance.`),
  ],
  HULL_LOST: [
    line('ANVIL', `SIGNAL LOST! Stray, ejecting backup frame! Get back in there!`, PRIORITY.CRITICAL),
    line(
      'ECHO9',
      `Airframe destroyed. Emergency telemetry rerouting to standby chassis.`,
      PRIORITY.CRITICAL
    ),
  ],
  // Only used while Kestrel is on the field.
  HULL_LOST_RIVAL: [
    line('KESTREL', `And that's why they pay me the orbital rates, rookie.`, PRIORITY.ALPHA),
  ],
  ABILITY: {
    dash: [line('ANVIL', `Burn those coils! Leave 'em in the wake!`)],
    shield: [line('ECHO9', `Deflection barrier polarized. Directing frontal absorption.`)],
    emp: [line('ECHO9', `Electromagnetic radial discharge successful. AI hostiles immobilized.`)],
    cloak: [line('ANVIL', `Radar ghost mode active. Break their lock and flank!`)],
  },
  FAILED: [
    line(
      'ANVIL',
      `We lost all standby frames! Carrier is executing emergency jump! Regroup at the hangar!`,
      PRIORITY.CRITICAL
    ),
  ],
};

/** Bark list for a trigger, optionally narrowed to an ability variant. */
export function barksFor(trigger, variant = null) {
  const entry = BARKS[trigger];
  if (!entry) return [];
  if (variant && !Array.isArray(entry)) return entry[variant] ?? [];
  return Array.isArray(entry) ? entry : [];
}
