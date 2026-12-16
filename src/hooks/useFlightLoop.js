import { useEffect } from 'react';
import * as THREE from 'three';
import { CampaignRun, LEVELS_PER_MAP } from '../game/CampaignRun';
import { NarrativeDirector } from '../game/narrative/NarrativeDirector';
import { BARK_TRIGGERS, TRIGGERS } from '../game/narrative/dialogueScripts';
import { addScrap, bestRun, recordDailyFinish, recordKills, recordRun } from '../game/profile';
import { RACE_REWARD, createRaceCourse, planRaceGates } from '../game/raceCourse';
import { perkPayoutScale } from '../game/perks';
import { createGhostRecorder, decodeGhostTrack, sampleGhostTrack } from '../game/ghost';
import { ghostTrackKey, loadGhostTrack, saveGhostTrack } from '../game/ghostStore';
import { flushProfileSync } from '../services/auth';
import { updateTerrainShaders } from '../utils/terrainMaterial';
import { placeSpectatorCamera } from '../utils/spectatorCamera';
import { perfBegin, perfEnd, perfUpdate } from '../dev/devPerf';
import {
  BEACON_ARMED_COLOR,
  BEACON_COLOR,
  BEACON_GLOW,
  STROBE_COLOR,
  THRUSTER_COLOR,
} from './useWorld';

const MOTION_BLUR_MAX = 0.011;
const MOTION_BLUR_PAN_GAIN = 1.0;
const MOTION_BLUR_RADIAL_GAIN = 0.02;

const FOG_HEIGHT_BASE = 6;
const FOG_HEIGHT_FALLOFF = 0.02;
const FOG_MIN_SCALE = 0.08;

const BEACON_OPACITY = 0.28;
const BEACON_FADE_START = 22;
const BEACON_FADE_END = 70;

// Chase camera bank: a cosmetic roll on top of the yaw-only look-at, not a
// change to the look-at target. The gain turns the airframe's 0..~0.5 rad
// quaternion bank into the player-tuned degree clamp.
const CAMERA_BANK_GAIN = 0.16;
const CAMERA_BANK_RESPONSE = 4;

// Proximity warning: march the current velocity vector and report an imminent
// terrain or prop contact. The beep stays off until audio is re-enabled, but
// the HUD chevrons are independent of it.
const PROXIMITY_MIN_SPEED = 6;

// Ghost replay: the look-ahead used to aim the hull down its own path. Bank is
// derived from the yaw change over this window, so the ghost leans into turns
// without storing attitude in the track.
const GHOST_LOOKAHEAD = 0.2;
const GHOST_BANK_GAIN = 2.2;
const GHOST_BANK_LIMIT = 0.8;

function updateGhostPilot(group, track, t) {
  const pose = sampleGhostTrack(track, t);
  if (!pose) {
    group.visible = false;
    return;
  }
  const ahead = sampleGhostTrack(track, t + GHOST_LOOKAHEAD) ?? pose;
  const dx = ahead.x - pose.x;
  const dz = ahead.z - pose.z;
  const horizontal = Math.hypot(dx, dz);
  const climb = ahead.y - pose.y;
  const pitch = Math.atan2(climb, Math.max(0.08, horizontal));
  let turn = ahead.yaw - pose.yaw;
  if (turn > Math.PI) turn -= Math.PI * 2;
  if (turn < -Math.PI) turn += Math.PI * 2;
  const bank = Math.max(-GHOST_BANK_LIMIT, Math.min(GHOST_BANK_LIMIT, -turn * GHOST_BANK_GAIN));
  group.visible = !pose.finished;
  group.position.set(pose.x, pose.y, pose.z);
  group.rotation.set(pitch, pose.yaw, bank, 'YXZ');
}
const PROXIMITY_HORIZON = 2.4; // seconds to impact
const PROXIMITY_HULL = 2.4; // metres
const PROXIMITY_STEP = 2.5;

function evaluateProximity(position, velocity, getGroundHeight, grid, colliders, near, dir) {
  const speed = velocity.length();
  if (speed < PROXIMITY_MIN_SPEED || !grid) return null;

  dir.copy(velocity).divideScalar(speed);
  const reach = Math.min(80, Math.max(14, speed * 1.6));
  let bestDist = Infinity;
  let kind = null;
  let side = 0;

  // Terrain: sample the path, not the ground under the drone, so skimming a
  // flat field does not warn while a dive into a ridge does.
  const steps = Math.max(2, Math.ceil(reach / PROXIMITY_STEP));
  for (let i = 1; i <= steps; i++) {
    const d = (i / steps) * reach;
    const x = position.x + dir.x * d;
    const y = position.y + dir.y * d;
    const z = position.z + dir.z * d;
    if (y <= getGroundHeight(x, z) + 1.2) {
      bestDist = d;
      kind = 'TERRAIN';
      break;
    }
  }

  // Props: the broadphase narrows the path to a handful of spheres; the exact
  // segment test gives the contact distance and which side of the nose it is on.
  const ex = position.x + dir.x * reach;
  const ez = position.z + dir.z * reach;
  const nearCount = grid.querySegment(position.x, position.z, ex, ez, PROXIMITY_HULL, near);
  const rx = dir.z;
  const rz = -dir.x;
  for (let k = 0; k < nearCount; k++) {
    const c = colliders[near[k]];
    const cx = c.x - position.x;
    const cy = c.y - position.y;
    const cz = c.z - position.z;
    const along = cx * dir.x + cy * dir.y + cz * dir.z;
    if (along < 0 || along > reach) continue;
    const px = cx - dir.x * along;
    const py = cy - dir.y * along;
    const pz = cz - dir.z * along;
    const radius = c.radius + PROXIMITY_HULL;
    if (px * px + py * py + pz * pz > radius * radius) continue;
    const entry = Math.max(0, along - Math.sqrt(Math.max(0, radius * radius - (px * px + py * py + pz * pz))));
    if (entry < bestDist) {
      bestDist = entry;
      kind = 'OBSTACLE';
      side = Math.sign(cx * rx + cz * rz);
    }
  }

  if (!kind) return null;
  const tti = bestDist / speed;
  if (tti > PROXIMITY_HORIZON) return null;
  return {
    kind,
    side,
    level: Math.min(1, 1 - tti / PROXIMITY_HORIZON),
    distance: Math.max(0, Math.round(bestDist)),
  };
}

export function useFlightLoop({
  world,
  worldRef,
  appStateRef,
  run,
  modeRef,
  profileRef,
  campaignLevelRef,
  cameraModeRef,
  gameRef,
  selectedMap,
  grant,
  setCampaignState,
  setRunResult,
  setAppState,
  setTelemetry,
  setCombatState,
  settingsRef,
  devRef = null,
  radio = null,
  battleRoyale = null,
  brClient = null,
}) {
  useEffect(() => {
    if (!world) return undefined;

    const {
      scene, camera, renderer, composer, motionBlurPass, gradePass, visionPass,
      chromaticEffect,
      skyDome, csm, baseExposure, activeMapBuilt, groundGetHeightAt,
      particleField, cloudLayer, valleyMist, clutter, downwash,
      physics, combatManager, abilityManager, audio, spatialRef,
      ringZone, remotePilotLayer, relayTowers,
      droneGroup, ghostGroup, rotors, blurMat, heatMeshes, nacelles, gimbal,
      thrusterMat, thrusters, boostTrail, strobeMat, muzzleArmMat, beaconMat,
      heatEnabled, heatSources, heatVectors,
      keys, cameraShake, addShake, rotorCount,
    } = world;

        // 9. Animation & Physics Loop
        let animationFrameId;
        // Timer instead of Clock: Clock is deprecated in r186. `update()` runs
        // once per frame, so the delta and the elapsed time in a frame agree.
        const clock = new THREE.Timer();

        // Campaign state lives for the lifetime of this world: the run is
        // created when a level is launched from the home screen. Kills and
        // deaths are edge-detected here so a level never re-awards Scrap.
        let campaignRun = null;
        let campaignHud = null;
        // Narrative runs with the mission: one director per campaign level, and
        // the ability counter it watches to confirm an F activation.
        let narrative = null;
        let abilityActivations = 0;
        let lastKills = 0;
        let playerDeaths = 0;
        let wasDead = false;

        // Daily challenge: one attempt, no campaign progress, and a board row
        // instead of a personal record. The run is still a campaign mission.
        const dailyRun = run?.daily ?? null;
        // Ghost replay belongs to the campaign's own records and to the time
        // trial, where the course is fixed and a best path is worth racing. A
        // daily is a different arena each day, and an Endless path has no finish
        // line, so neither keeps one.
        const ghostSlot = dailyRun
          ? null
          : run?.mode === 'campaign'
            ? ghostTrackKey({ mode: 'campaign', mapId: selectedMap.id, level: run?.level ?? 1 })
            : run?.mode === 'race'
              ? ghostTrackKey({ mode: 'race', mapId: selectedMap.id, level: 0 })
              : null;
        let ghostTrack = null;
        let ghostRecorder = null;

        // Time trial: a fixed gate course around the arena, no hostiles. The
        // clock runs from launch and stops on the last gate.
        const isRace = run?.mode === 'race';
        const runPerk = run?.perk ?? '';
        let raceCourse = null;
        let raceElapsed = 0;
        let raceFinished = false;

        // Battle Royale state. The relay owns the clock and zone; the loop only
        // mirrors the latest snapshot into the mesh layer and HUD telemetry.
        const isBattleRoyale = run?.mode === 'battleRoyale';
        const brMatch = isBattleRoyale ? battleRoyale?.match ?? null : null;
        const brSelfId = isBattleRoyale ? battleRoyale?.selfId ?? brMatch?.selfId ?? null : null;
        let brZone = brMatch?.zone ?? null;
        let brElapsed = 0;
        let brLocalEliminated = false;
        // Duo Survival readouts: the room's wave clock and how many drones are
        // still up. Zero waves means a duel room, and the HUD strip stays off.
        const coopField = isBattleRoyale ? world.coopHostiles ?? null : null;
        let coopWave = 0;
        let coopWaves = 0;
        let coopUp = 0;
        let coopDown = 0;
        let coopBoss = false;
        let spectatorId = null;
        let lastCachePickupAt = 0;
        // Relay slicing: the mast the local hull is skimming and how long it has
        // held contact. 1.5 s finishes the download.
        let hackTowerId = null;
        let hackStartedAt = 0;
        let hackProgress = 0;
        const lootField = isBattleRoyale ? world.lootField : null;
        const unsubscribeBattleRoyale = isBattleRoyale && brClient
          ? brClient.subscribe((message) => {
              if (message.type === 'snapshot') {
                brZone = message.zone;
                brElapsed = message.elapsed;
                if (message.mode === 'coop') {
                  coopField?.applySnapshot(message.hostiles ?? []);
                  coopWave = message.wave ?? 0;
                  coopWaves = message.waves ?? 0;
                  coopUp = message.hostiles?.length ?? 0;
                  coopDown = message.hostilesDown ?? 0;
                  coopBoss = (message.hostiles ?? []).some((hostile) => hostile.kind === 'boss');
                }
                const self = message.players.find((player) => player.id === brSelfId);
                if (self) {
                  combatManager.kills = self.kills;
                  combatManager.score = self.kills * 250;
                  // The room owns maxHealth (rig tiers add hull), so the local
                  // pool has to follow it or a rig pilot would die client-side
                  // before their hull was actually gone.
                  if (self.maxHealth > 0) combatManager.playerMaxHealth = self.maxHealth;
                  if (!self.alive) {
                    brLocalEliminated = true;
                    combatManager.forcePlayerEliminated();
                  } else if (!combatManager.isPlayerDead) {
                    combatManager.playerHealth = self.health;
                  }
                }
              } else if (message.type === 'hostileFire') {
                coopField?.spawnTracer(message);
              } else if (message.type === 'hostileWave') {
                coopWave = message.wave ?? coopWave;
                coopWaves = message.waves ?? coopWaves;
              } else if (message.type === 'hostileDown') {
                coopDown += 1;
              } else if (message.type === 'damage') {
                if (message.targetId === brSelfId) {
                  combatManager.applyNetworkDamage(message.amount, message.source);
                } else if (message.health <= 0) {
                  combatManager.markRemoteEliminated(message.targetId);
                } else {
                  combatManager.applyRemoteHealth(message.targetId, message.health, message.maxHealth);
                }
              } else if (message.type === 'eliminated') {
                if (message.victimId === brSelfId) {
                  brLocalEliminated = true;
                  combatManager.forcePlayerEliminated();
                } else {
                  combatManager.markRemoteEliminated(message.victimId);
                }
                // Kill siphon: hull, magazine, secondary rack and boost are
                // topped up so the winner can fight whoever arrives next.
                if (message.killerId === brSelfId) {
                  combatManager.applyKillSiphon(physics);
                }
              } else if (message.type === 'pickup') {
                lootField?.markPicked(message.cacheId);
                if (message.playerId === brSelfId) {
                  if (Number.isFinite(message.rigTier)) combatManager.applyRigTier(message.rigTier);
                  // Modules are the authoritative survivability half: the room
                  // pays the hull, the extra life and the stronger repair, the
                  // airframe only mirrors the boost discount and heal size.
                  if (Array.isArray(message.modules)) combatManager.applyModules(message.modules, physics);
                  if (message.maxHealth > 0) combatManager.playerMaxHealth = message.maxHealth;
                }
              } else if (message.type === 'supplyDrop') {
                // The room picked the spot inside the live ring; every client
                // builds the same crate from that one packet.
                lootField?.spawnDrop(message);
              } else if (message.type === 'respawn') {
                // Second drop in a small room: the host places the airframe, the
                // local loop has to put the physics body back where the next
                // snapshot will claim it is, or the first state packet would
                // drag everyone's copy of this pilot across the map.
                if (message.playerId === brSelfId) {
                  brLocalEliminated = false;
                  spectatorId = null;
                  combatManager.revivePlayer(message);
                  physics.position.set(message.x, message.y, message.z);
                  physics.velocity.set(0, -24, 0);
                  physics.rotation.set(-0.5, message.yaw ?? 0, 0);
                  physics.throttle = 0;
                }
              }
            })
          : null;

        // Post-death camera control. The same arrow keys stay inert while the
        // local airframe is alive, so normal flight input is untouched.
        const handleSpectatorKey = (event) => {
          if (!isBattleRoyale || !combatManager.isPlayerDead) return;
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          const alive = (brClient?.remotePlayers ?? []).filter((pilot) => pilot.alive);
          if (alive.length === 0) return;
          const current = alive.findIndex((pilot) => pilot.id === spectatorId);
          const step = event.key === 'ArrowRight' ? 1 : -1;
          // With no current target yet, left starts at the last pilot instead
          // of wrapping to the second-to-last one.
          const next = current < 0
            ? (step > 0 ? 0 : alive.length - 1)
            : (current + step + alive.length) % alive.length;
          spectatorId = alive[next].id;
          event.preventDefault();
        };
        window.addEventListener('keydown', handleSpectatorKey);

        const endRun = (status, { plan, elapsed, kills, wave }) => {
          const mode = modeRef.current;
          const cleared = status === 'COMPLETE';
          const previousBest = bestRun(profileRef.current, mode, selectedMap.id, plan.level);
          // A daily run is scored against the day's board, not against campaign
          // progress: it must not unlock levels or overwrite a best time.
          const raceRun = mode === 'race';
          // Read before the record is written: `recordRun` takes the gate count,
          // and a `const` declared further down would be in its temporal dead
          // zone here, which threw on every mission end.
          const raceGates = raceCourse?.splits.length ?? 0;
          const reward = cleared
            ? Math.round(plan.reward * perkPayoutScale(runPerk))
            : 0;
          let next = dailyRun
            ? recordDailyFinish(profileRef.current, { cleared, reward })
            : recordRun(profileRef.current, {
                mode,
                mapId: selectedMap.id,
                level: plan.level,
                // A time trial is not a campaign clear: it must not unlock the
                // next level, so it is recorded as a finish and paid separately.
                cleared: cleared && !raceRun,
                reward: cleared && !raceRun ? reward : 0,
                time: elapsed,
                kills,
                gates: raceGates,
              });
          if (raceRun && cleared) next = addScrap(next, reward);
          grant(next);
          // A finished mission is a discrete save point: push immediately instead
          // of waiting for the debounced profile effect.
          flushProfileSync(profileRef.current);
          const best = dailyRun ? null : bestRun(next, mode, selectedMap.id, plan.level);
          const isRecord = !dailyRun && best !== previousBest;
          // Only a beaten record is worth replaying: a slower path would be a
          // ghost nobody wants to race.
          const ghostSaved = Boolean(
            cleared && ghostSlot && ghostRecorder && isRecord && saveGhostTrack(ghostSlot, ghostRecorder.build())
          );
          const stats = combatManager.runTelemetry;
          const accuracy = stats.shots > 0 ? stats.hits / stats.shots : 0;
          setRunResult({
            status,
            mode,
            mapId: selectedMap.id,
            level: plan.level,
            reward: cleared ? plan.reward : 0,
            time: elapsed,
            kills,
            wave,
            endless: mode === 'endless',
            best,
            isRecord,
            daily: dailyRun,
            perk: runPerk || null,
            race: raceRun,
            gates: raceGates,
            gateTotal: raceCourse?.total ?? 0,
            splits: raceCourse?.splits ?? [],
            ghostSaved,
            ghostDuration: ghostTrack?.duration ?? 0,
            // Combat telemetry for the debrief panel. Rounded once here so the
            // result screen renders plain numbers.
            telemetry: {
              shots: stats.shots,
              hits: stats.hits,
              accuracy: Math.round(accuracy * 1000) / 1000,
              damageDealt: Math.round(stats.damageDealt),
              damageTaken: Math.round(stats.damageTaken),
              biggestHit: Math.round(stats.biggestHit),
              collisions: stats.collisions,
              criticalHits: stats.criticalHits,
              dps: elapsed > 0 ? Math.round(stats.damageDealt / elapsed) : 0,
            },
            // Campaign clears unlock the next level; the result screen uses this
            // as its primary action instead of sending the player back to deploy.
            nextLevel:
              cleared && !dailyRun && mode === 'campaign' && plan.level < LEVELS_PER_MAP
                ? plan.level + 1
                : null,
          });
          // The mission is over. GAME_OVER unmounts this entire session, which
          // disposes the world and guarantees the debrief cannot resume it.
          setCampaignState(null);
          setAppState('GAME_OVER');
          campaignRun = null;
          combatManager.autoRespawn = false;
        };

        gameRef.current = {
          startCampaign(level, options = {}) {
            // A new level on the same map must not inherit the previous
            // level's hull, ammo, cooldowns, radio log or tally.
            abilityManager.reset();
            combatManager.resetForRun(physics);
            radio?.clear();
            // Ghost replay: load the best path for this arena and level and
            // start recording this attempt. The group stays hidden until a
            // track exists, so a first clear has no invisible hitbox.
            ghostRecorder = null;
            ghostTrack = null;
            if (ghostGroup) ghostGroup.visible = false;
            if (!options.endless && ghostSlot) {
              ghostTrack = decodeGhostTrack(loadGhostTrack(ghostSlot));
              ghostRecorder = createGhostRecorder();
              if (ghostTrack && ghostGroup) {
                ghostGroup.visible = true;
                updateGhostPilot(ghostGroup, ghostTrack, 0);
              }
            }
            narrative =
              !options.endless && radio ? new NarrativeDirector(radio, selectedMap.id) : null;
            physics.autoLevel = settingsRef.current?.flightAssistDefault !== 'ACRO';
            campaignRun = new CampaignRun(combatManager, {
              level,
              endless: Boolean(options.endless),
              onEvent: (event) => {
                if (event.type === 'complete') endRun('COMPLETE', event);
                else if (event.type === 'failed') endRun('FAILED', event);
                else if (event.type === 'extract') narrative?.play(TRIGGERS.EXTRACT);
                else if (event.type === 'waveClear') narrative?.playWaveClear(event.wave);
                else if (event.type === 'bossSpawn') narrative?.play(TRIGGERS.BOSS_SPAWN);
                else if (event.type === 'bossEnrage') narrative?.play(TRIGGERS.BOSS_ENRAGE);
                else if (event.type === 'bossDefeated') narrative?.play(TRIGGERS.BOSS_DEFEATED);
              },
            });
            playerDeaths = 0;
            wasDead = false;
            lastKills = combatManager.kills;
            campaignHud = null;
            campaignRun.start();
            narrative?.play(TRIGGERS.MISSION_START);
            abilityActivations = abilityManager.activations;
            const snapshot = campaignRun.snapshot();
            campaignHud = snapshot;
            setCampaignState(snapshot);
          },
          devSkipWave() {
            return campaignRun ? campaignRun.skipWave() : false;
          },
          devSpawnBoss() {
            return campaignRun ? campaignRun.spawnBossNow() : false;
          },
          // Drop the airframe on the extraction pad at the origin. Only after
          // the beacon is armed, so the teleport always lands in the phase the
          // pad can actually complete.
          devTeleportBeacon() {
            if (!campaignRun?.armed) return false;
            const padY = groundGetHeightAt ? groundGetHeightAt(0, 0) + 3 : 3;
            physics.position.set(0, padY, 0);
            physics.velocity.set(0, 0, 0);
            physics.rotation.set(0, physics.rotation.y, 0);
            return true;
          },
        };

        // The run spec is created before GameSession mounts; starting here means
        // the fresh world exists before Wave 1, the timer and telemetry do.
        if (run?.mode === 'campaign') {
          gameRef.current.startCampaign(run.level, { endless: false });
        } else if (run?.mode === 'endless') {
          gameRef.current.startCampaign(1, { endless: true });
        } else if (isBattleRoyale) {
          combatManager.resetForRun(physics);
          combatManager.autoRespawn = false;
          combatManager.allowPlayerRespawn = false;
          combatManager.devInvulnerable = Boolean(devRef?.current?.invulnerable);
          const spawn = brMatch?.spawn ?? { x: 0, y: 450, z: 0, yaw: 0 };
          physics.position.set(spawn.x, spawn.y, spawn.z);
          physics.velocity.set(0, -24, 0);
          physics.rotation.set(-0.5, spawn.yaw ?? 0, 0);
          physics.throttle = 0;
          combatManager._playerPosition = physics.position;
          combatManager.playerHealth = combatManager.playerMaxHealth;
          combatManager.kills = 0;
          combatManager.score = 0;
          combatManager.applyRigTier(0);
          combatManager.applyModules([], physics);
          lastKills = 0;
          brElapsed = Math.max(0, (Date.now() - (brMatch?.startedAt ?? Date.now())) / 1000);
          setCampaignState(null);
        } else if (isRace) {
          // Time trial: no waves and no hostiles, just the gate course. The
          // spawn sits 70 m behind gate one, facing it, so the first pass is a
          // straight run rather than a search.
          combatManager.resetForRun(physics);
          combatManager.autoRespawn = false;
          combatManager.clearEnemies();
          const gates = planRaceGates({
            mapId: selectedMap.id,
            groundHeight: groundGetHeightAt,
            arenaRadius: physics.arenaRadius,
          });
          raceCourse = createRaceCourse(scene, gates);
          // Race ghost: the best course path for this arena, replayed on the
          // course clock. A first run records one for the next attempt.
          ghostRecorder = null;
          ghostTrack = null;
          if (ghostGroup) ghostGroup.visible = false;
          if (ghostSlot) {
            ghostTrack = decodeGhostTrack(loadGhostTrack(ghostSlot));
            ghostRecorder = createGhostRecorder();
            if (ghostTrack && ghostGroup) {
              ghostGroup.visible = true;
              updateGhostPilot(ghostGroup, ghostTrack, 0);
            }
          }
          const first = gates[0];
          const spawnX = first.x - Math.sin(first.yaw) * 70;
          const spawnZ = first.z - Math.cos(first.yaw) * 70;
          physics.position.set(
            spawnX,
            Math.max(first.y + 4, groundGetHeightAt(spawnX, spawnZ) + 12),
            spawnZ
          );
          physics.velocity.set(0, 0, 0);
          physics.rotation.set(0, first.yaw, 0);
          physics.throttle = 0;
          raceElapsed = 0;
          raceFinished = false;
          setCampaignState(null);
        }

        // Previous-frame camera matrices for motion blur; disabled on the first
        // frame because there is nothing to reproject against yet.
        const previousViewProjection = new THREE.Matrix4();
        const blurProbe = new THREE.Vector3();
        const blurClip = new THREE.Vector4();
        let motionBlurReady = false;

        // Camera spring-damper + FOV-on-speed state
        const cameraVelocity = new THREE.Vector3();
        // Spectator orbit focus, reused every frame (see the post-death camera).
        const spectatorFocus = new THREE.Vector3();
        const cameraNear = [];
        const FOV_SPEED_FACTOR = 0.6;
        const FOV_SPEED_RANGE = 32;
        const CAMERA_SPRING_STIFFNESS = 60;
        const CAMERA_SPRING_DAMPING = 12;
        const CAMERA_PROP_CLEARANCE = 0.6;
        let currentFov = settingsRef.current?.fov ?? 60;
        let currentBank = 0;
        // CSM cascade slices are derived from the projection matrix, so they
        // have to be rebuilt when FOV-on-speed changes it. The 1.5° step keeps
        // that off the every-frame path during a long acceleration.
        let csmFov = currentFov;

    // Hero-drone animation state: per-motor heat, arm flex, gimbal aim, strobe.
    const motorHeat = new Float32Array(rotorCount);
    const heatColor = new THREE.Color();
    let rotorFlex = 0;
    let armPitch = 0;
    let armRoll = 0;
    let previousYaw = physics.rotation.y;
    // The HUD does not need 60 Hz React commits: 24 Hz keeps numbers and the
    // radar readable while cutting the reconciliation work by ~60 %. Hit and
    // damage flags are latched below so a 1-frame event cannot fall between
    // publishes.
    const HUD_PUBLISH_INTERVAL = 1 / 24;
    let hudPublishIn = HUD_PUBLISH_INTERVAL;
    let smoothedRenderFps = 60;
    let renderBudget = 0;
    let lastRenderAt = 0;
    let hudHitMarker = false;
    let hudPlayerHit = false;
    let hudDamageEvent = null;
    let gimbalYaw = 0;
    let gimbalPitch = 0;
    const localVelocity = new THREE.Vector3();
    const localAccel = new THREE.Vector3();
    const previousVelocity = physics.velocity.clone();
    const droneQuatInverse = new THREE.Quaternion();

    // Water wakes are spawned on a fixed cadence, not per frame: one pooled
    // ring every 100 ms is enough to read as a continuous wake.
    let wakeTimer = 0;
    const heatView = new THREE.Vector3();
    const heatNdc = new THREE.Vector3();
    const leadView = new THREE.Vector3();
    const leadNdc = new THREE.Vector3();
    // Render-rate pipper: the projected intercept is written into this stable
    // object every frame and the HUD reads it with its own rAF loop. Telemetry
    // still publishes at 24 Hz, so the marker never waits for a React commit.
    const leadFrame = { visible: false, x: 50, y: 50, locked: false };
    const proximityNear = [];
    const proximityDir = new THREE.Vector3();
    // Audio smoothing state: acceleration load, lightning edge and the
    // proximity-warning cadence all live outside React.
    let engineLoad = 0;
    let lastAirspeed = 0;
    let lastFlash = 0;
    let thunderCooldown = 0;
    let proximityBeepTimer = 0;
    const animate = () => {
      // A world rebuild tears the scene down before the next effect starts;
      // stop the old loop instead of stepping a disposed graph.
      if (worldRef.current !== world) return;
      animationFrameId = requestAnimationFrame(animate);
      // Paused keeps the session mounted but freezes simulation and rendering;
      // the pause overlay is the only thing that can resume it.
      if (appStateRef.current !== 'PLAYING') return;
      const timeScale = devRef?.current?.timeScale ?? 1;
      clock.update();
      const delta = Math.min(clock.getDelta(), 0.1) * timeScale;
      // DEV tools: the flag is pushed every frame so toggling it while paused
      // takes effect on the first resumed frame without rebuilding the world.
      combatManager.devInvulnerable = Boolean(devRef?.current?.invulnerable);
      const prefs = settingsRef.current || {};

      let collisionImpact = 0;
      let collisionImpactNormal = null;
      if (!combatManager.isPlayerDead) {
        physics.invertPitch = Boolean(prefs.invertPitch);
        physics.controlSensitivity.pitch = prefs.pitchSensitivity ?? 1;
        physics.controlSensitivity.roll = prefs.rollSensitivity ?? 1;
        physics.controlSensitivity.yaw = prefs.yawSensitivity ?? 1;
        const physicsFrame = physics.update(delta, keys);
        collisionImpact = physicsFrame.collisionImpact;
        collisionImpactNormal = physicsFrame.collisionImpactNormal;
      }

      if (isBattleRoyale) {
        coopField?.update(delta);
        remotePilotLayer?.update(delta, brClient?.remotePlayers, combatManager);
        lootField?.update(delta, brElapsed);
        const outside = brZone
          ? Math.hypot(physics.position.x - brZone.cx, physics.position.z - brZone.cz) > brZone.radius
          : false;
        ringZone?.update(delta, brZone, outside);
        relayTowers?.update(delta, brElapsed);
        if (!combatManager.isPlayerDead && !brLocalEliminated && appStateRef.current === 'PLAYING') {
          const now = performance.now();
          // Relay slicing: hold contact with a mast to steal its relay.
          const tower = relayTowers?.nearest(physics.position, relayTowers.radius);
          if (tower) {
            if (hackTowerId !== tower.id) {
              hackTowerId = tower.id;
              hackStartedAt = now;
            }
            hackProgress = Math.min(1, (now - hackStartedAt) / 1500);
            if (hackProgress >= 1) {
              relayTowers.markHacked(tower.id);
              combatManager.applyRigTier(3);
              // The mast carries a Phase Inverter. Normalising through the same
              // slot rule the room uses keeps the local readout honest even when
              // both module slots are already full.
              combatManager.applyModules([...(combatManager.modules ?? []), 'phase'], physics);
              brClient?.send({ type: 'hack', towerId: tower.id });
              hackTowerId = null;
              hackStartedAt = 0;
              hackProgress = 0;
            }
          } else {
            hackTowerId = null;
            hackProgress = 0;
          }
          if (now - lastCachePickupAt > 750) {
            const cache = lootField?.nearest(physics.position, 8.5);
            if (cache && !lootField.isPicked(cache.id)) {
              lastCachePickupAt = now;
              lootField.markPicked(cache.id);
              combatManager.applyNaniteCache(cache.type, physics);
              // The crate's rarity upgrades the gun for the same frame; the
              // module it carries is paid by the room's pickup broadcast, along
              // with the authoritative hull and module list.
              combatManager.applyRigTier(cache.tier ?? 0);
              brClient?.sendPickup(cache.id, cache.type, cache.tier ?? 0, cache.module ?? null);
            }
          }
        }
        if (!combatManager.isPlayerDead && !brLocalEliminated && appStateRef.current === 'PLAYING') {
          brClient?.sendState({
            x: physics.position.x,
            y: physics.position.y,
            z: physics.position.z,
            yaw: physics.rotation.y,
            pitch: physics.rotation.x,
            roll: physics.rotation.z,
            vx: physics.velocity.x,
            vy: physics.velocity.y,
            vz: physics.velocity.z,
          });
        }
      }

      // Rotor note follows throttle, airspeed and acceleration load. The load
      // term is smoothed so a single collision frame does not chirp the note.
      const airspeed = physics.velocity.length();
      const rawLoad = (airspeed - lastAirspeed) / Math.max(delta, 1 / 240) / 18;
      engineLoad += (Math.max(-1, Math.min(1, rawLoad)) - engineLoad) * Math.min(1, delta * 6);
      lastAirspeed = airspeed;
      audio?.update(
        combatManager.isPlayerDead ? 0 : physics.throttle,
        combatManager.isPlayerDead ? 0 : airspeed,
        combatManager.isPlayerDead ? 0 : engineLoad
      );
      // Positional layer: panners follow their hulls every frame (Doppler),
      // occlusion re-tests the terrain at 5 Hz.
      spatialRef?.current?.update(physics.position, delta);
      thunderCooldown = Math.max(0, thunderCooldown - delta);
      proximityBeepTimer = Math.max(0, proximityBeepTimer - delta);
      const collisionHit = combatManager.applyCollisionImpact(
        collisionImpact,
        physics.position,
        collisionImpactNormal,
        physics.rotation.y
      );
      abilityManager.update(delta);
      if (narrative && abilityManager.activations !== abilityActivations) {
        abilityActivations = abilityManager.activations;
        narrative.bark(BARK_TRIGGERS.ABILITY, { variant: abilityManager.ability?.id });
      }
      const combatEvents = combatManager.update(delta, physics);

      // Kills pay out on the frame they happen; campaign pays more per hull the
      // deeper the level, endless stays flat. Defense-turret bounties arrive
      // through the same grant so the balance updates in one commit.
      const bountyScrap = combatManager.consumeBountyScrap();
      if (combatManager.kills > lastKills || bountyScrap > 0) {
        const gained = combatManager.kills - lastKills;
        lastKills = combatManager.kills;
        let nextProfile = profileRef.current;
        if (gained > 0) {
          nextProfile = recordKills(
            nextProfile,
            gained,
            modeRef.current === 'campaign' ? 20 + campaignLevelRef.current * 10 : 20
          );
        }
        if (bountyScrap > 0) {
          nextProfile = { ...nextProfile, scrap: nextProfile.scrap + bountyScrap };
        }
        grant(nextProfile);
      }

      // Three hulls per campaign run, then the run is over.
      if (combatManager.isPlayerDead && !wasDead) {
        wasDead = true;
        narrative?.bark(BARK_TRIGGERS.HULL_LOST);
        if (campaignRun) {
          playerDeaths += 1;
          if (playerDeaths >= 3) campaignRun.fail();
        }
      } else if (!combatManager.isPlayerDead) {
        wasDead = false;
      }

      if (isRace && !raceFinished) {
        raceElapsed += delta;
        // The ghost runs on the course clock, not the mission clock: a time
        // trial has no CampaignRun to sample.
        if (ghostRecorder) ghostRecorder.capture(raceElapsed, physics.position, physics.rotation.y);
        if (ghostTrack && ghostGroup) updateGhostPilot(ghostGroup, ghostTrack, raceElapsed);
        raceCourse.update(delta, physics.position);
        if (raceCourse.finished) {
          // Freeze the clock on the last gate and hand the course to the
          // debrief; the world unmounts behind the result screen.
          raceFinished = true;
          endRun('COMPLETE', {
            plan: { level: 1, reward: RACE_REWARD, waves: 0, quota: 0 },
            elapsed: raceElapsed,
            kills: combatManager.kills,
            wave: raceCourse.total,
          });
        }
      }

      if (campaignRun) {
        campaignRun.update(delta, physics.position, groundGetHeightAt);
        // Ghost path: sampled on the mission clock, which stops with the game
        // on pause, so a paused run never records a straight line through the
        // terrain it was hovering over.
        // `campaignRun.update` can end the run and null the handle, so re-check
        // it before sampling the ghost clock.
        if (campaignRun && ghostRecorder && !combatManager.isPlayerDead) {
          ghostRecorder.capture(campaignRun.elapsed, physics.position, physics.rotation.y);
        }
        if (campaignRun && ghostTrack && ghostGroup) {
          updateGhostPilot(ghostGroup, ghostTrack, campaignRun.elapsed);
        }
        if (campaignRun) {
          const snapshot = campaignRun.snapshot();
          if (
            !campaignHud ||
            campaignHud.phase !== snapshot.phase ||
            campaignHud.wave !== snapshot.wave ||
            campaignHud.remaining !== snapshot.remaining ||
            campaignHud.boss?.health !== snapshot.boss?.health ||
            campaignHud.boss?.enraged !== snapshot.boss?.enraged
          ) {
            campaignHud = snapshot;
            setCampaignState(snapshot);
          }
        }
      }

      // Reactive barks. The director owns the cooldowns; the loop only reports
      // what happened this frame so the same bark cannot churn the queue.
      if (narrative) {
        if (collisionHit) narrative.bark(BARK_TRIGGERS.COLLISION, { cooldown: 5 });
        if (
          !combatManager.isPlayerDead &&
          combatManager.playerHealth <= combatManager.playerMaxHealth * 0.25
        ) {
          narrative.bark(BARK_TRIGGERS.HULL_LOW, { cooldown: 18 });
        }
      }
      narrative?.update(delta);

      // Comms share the simulation clock: the queue freezes with the pause
      // overlay and never runs behind the main menu (the session is unmounted).
      radio?.update(delta);

      if (collisionHit) addShake(0.7);
      if (combatEvents.playerHitRegistered) addShake(0.45);

      if (combatEvents.hitRegistered) hudHitMarker = true;
      if (combatEvents.playerHitRegistered || combatEvents.hazardHit || collisionHit) {
        hudPlayerHit = true;
      }
      if (combatEvents.damageEvent) hudDamageEvent = combatEvents.damageEvent;

      droneGroup.visible = !combatManager.isPlayerDead;
      droneGroup.position.copy(physics.position);
      droneGroup.rotation.copy(physics.rotation);

      const spinSpeed = physics.throttle === 0 ? 0 : 20 + physics.throttle * 60;
      rotors.forEach((rotor, i) => {
        rotor.rotation.y += spinSpeed * delta * (i % 2 === 0 ? 1 : -1);
      });

      // Rotor blur fades in above ~40% throttle; one shared material, so the
      // whole quad pays a single opacity write per frame.
      blurMat.opacity = THREE.MathUtils.smoothstep(physics.throttle, 0.35, 0.65) * 0.34;

      // Motor heat: climbs with throttle (faster on boost), cools slowly. The
      // colour goes above 1.0 linear only when hot, so bloom marks the motors.
      const heatTarget = Math.min(1, physics.throttle * (physics.isBoosting ? 1.5 : 1));
      heatMeshes.forEach((heat, i) => {
        const target = heatTarget * (i % 2 === 0 ? 1 : 0.96);
        const rate = target > motorHeat[i] ? 1.7 : 0.35;
        motorHeat[i] += (target - motorHeat[i]) * Math.min(1, rate * delta);
        // Idle/hover warmth stays below the visible threshold: additive red on
        // a teal mount otherwise reads as a purple ring, not heat.
        const glow = Math.pow(Math.max(0, motorHeat[i] - 0.35) / 0.65, 2.0);
        heatColor.setRGB(3.0 * glow, 1.7 * glow * glow, 0.4 * glow * glow);
        heat.material.color.copy(heatColor);
      });

      // Arms sweep back under yaw load; the sign flips per side so both sides
      // sweep rearward instead of one going forward.
      const yawRate = (physics.rotation.y - previousYaw) / Math.max(delta, 1e-4);
      previousYaw = physics.rotation.y;
      const flexTarget = THREE.MathUtils.clamp(yawRate * physics.velocity.length() * 0.006, -0.09, 0.09);
      rotorFlex += (flexTarget - rotorFlex) * Math.min(1, delta * 6);

      // Arm tilt: forward load pitches the front arms down, lateral load rolls
      // the pair into the corner, and stick input adds a small lead. Measured
      // in the drone frame so a yawed airframe still tilts along its own axes.
      droneQuatInverse.copy(droneGroup.quaternion).invert();
      localAccel
        .copy(physics.velocity)
        .sub(previousVelocity)
        .divideScalar(Math.max(delta, 1e-4))
        .applyQuaternion(droneQuatInverse);
      previousVelocity.copy(physics.velocity);
      const armPitchTarget = THREE.MathUtils.clamp(
        localAccel.z * 0.012 + physics.currentPitch * 0.03,
        -0.16,
        0.16
      );
      const armRollTarget = THREE.MathUtils.clamp(
        localAccel.x * 0.012 - physics.currentRoll * 0.035,
        -0.16,
        0.16
      );
      armPitch += (armPitchTarget - armPitch) * Math.min(1, delta * 7);
      armRoll += (armRollTarget - armRoll) * Math.min(1, delta * 7);
      nacelles.forEach((nacelle) => {
        nacelle.rotation.set(armPitch, rotorFlex * nacelle.userData.side, -armRoll);
      });

      // Nose gimbal tracks the velocity vector in drone space. Only the pod
      // turns; the chase look-at stays yaw-only.
      localVelocity.copy(physics.velocity).applyQuaternion(droneQuatInverse);
      const planarSpeed = Math.hypot(localVelocity.x, localVelocity.z);
      const tracking = planarSpeed > 1.5;
      const wantYaw = tracking
        ? THREE.MathUtils.clamp(Math.atan2(localVelocity.x, Math.max(0.001, localVelocity.z)) * 0.7, -0.6, 0.6)
        : 0;
      const wantPitch = tracking
        ? THREE.MathUtils.clamp(Math.atan2(localVelocity.y, planarSpeed), -0.5, 0.5) * 0.7
        : 0;
      gimbalYaw += (wantYaw - gimbalYaw) * Math.min(1, delta * 5);
      gimbalPitch += (wantPitch - gimbalPitch) * Math.min(1, delta * 5);
      gimbal.rotation.set(-gimbalPitch, gimbalYaw, 0);

      // Throttle + boost drive both the exhaust colour and its length.
      const boosting = physics.isBoosting ? 1 : 0;
      // Kept deliberately dim: additive flames plus bloom turn anything above
      // ~2x into a white disc that swallows the drone silhouette.
      thrusterMat.color.copy(THRUSTER_COLOR).multiplyScalar(0.3 + physics.throttle * 0.5 + boosting * 0.6);
      const flameScale = 0.6 + physics.throttle * 0.9 + boosting * 0.8;
      thrusters.forEach((flame) => {
        flame.scale.z = flameScale;
        flame.position.z = -0.62 - (0.36 * (flameScale - 1)) / 2;
      });

      const elapsed = clock.getElapsed();

      // Muzzle flash bleeds onto the front arms for 60 ms per shot; the flash
      // ball and its pooled light live in CombatManager.
      muzzleArmMat.color.setRGB(
        2.2 * combatManager.muzzleGlow,
        1.7 * combatManager.muzzleGlow,
        1.15 * combatManager.muzzleGlow
      );

      // Tail strobe: a double flash every 2.2 s. The off value is dim rather
      // than black so the lens still reads as a fixture.
      const strobePhase = elapsed % 2.2;
      const strobeOn = strobePhase < 0.055 || (strobePhase > 0.16 && strobePhase < 0.215);
      strobeMat.color.copy(STROBE_COLOR).multiplyScalar(strobeOn ? 1 : 0.06);

      skyDome.update(elapsed);
      activeMapBuilt.atmosphere.update(delta, elapsed, physics.position);
      // Modules that own lightning expose a 0..1 flash value; apply the same
      // brief exposure kick the global weather used to provide.
      if (typeof activeMapBuilt.atmosphere.flash === 'number') {
        const flash = activeMapBuilt.atmosphere.flash;
        renderer.toneMappingExposure = baseExposure + flash * 0.65;
        // Rising edge only: a decaying flash must not retrigger the rumble.
        if (flash > 0.5 && flash > lastFlash + 0.12 && thunderCooldown <= 0) {
          audio?.playThunder();
          thunderCooldown = 1.2;
        }
        lastFlash = flash;
      }
      cloudLayer?.update(delta, elapsed, physics.position);
      particleField?.update(delta, elapsed, physics.position);
      valleyMist?.update(delta, elapsed, physics.position);
      clutter?.update(physics.position);
      downwash?.update(delta, physics.position, physics.throttle, physics.isBoosting);
      boostTrail.update(delta, physics.position, droneGroup.quaternion, physics.velocity, physics.isBoosting);

      wakeTimer += delta;
      if (wakeTimer >= 0.1) {
        wakeTimer = 0;
        if (activeMapBuilt.atmosphere.wakeAt) {
          const speed = physics.velocity.length();
          const strength = Math.min(1, speed / 20) * (0.4 + physics.throttle * 0.6);
          if (strength > 0.1) {
            activeMapBuilt.atmosphere.wakeAt(
              physics.position.x,
              physics.position.y,
              physics.position.z,
              strength
            );
          }
        }
      }

      updateTerrainShaders(elapsed);

      // Fog density: altitude falloff (so climbing clears the air and diving
      // into a canyon floor thickens it) combined with the dust storm's pulse.
      if (scene.fog) {
        const fogAltitude = Math.max(0, physics.position.y - FOG_HEIGHT_BASE);
        const altitudeScale = Math.max(FOG_MIN_SCALE, Math.exp(-fogAltitude * FOG_HEIGHT_FALLOFF));
        const fogPulse = selectedMap.fogPulse ? 1 + Math.sin(elapsed * 0.3) * 0.4 : 1;
        scene.fog.density = selectedMap.fogDensity * fogPulse * altitudeScale;
      }

                        // Camera Positioning (Chase vs FPV)
                        const lookAtPoint = physics.position.clone().add(new THREE.Vector3(0, 0.8, 0));

                        if (cameraModeRef.current === 'CHASE') {
                          const chaseHeight = prefs.chaseHeight ?? 4.5;
                          const chaseDistance = prefs.chaseDistance ?? 9;
                          const targetCameraOffset = new THREE.Vector3(0, chaseHeight, -chaseDistance).applyEuler(new THREE.Euler(0, physics.rotation.y, 0));
                          const targetCameraPos = physics.position.clone().add(targetCameraOffset);

                          const springForce = targetCameraPos.clone().sub(camera.position).multiplyScalar(CAMERA_SPRING_STIFFNESS);
                          const dampingForce = cameraVelocity.clone().multiplyScalar(-CAMERA_SPRING_DAMPING);
                          const cameraAccel = springForce.add(dampingForce);

                          cameraVelocity.addScaledVector(cameraAccel, delta);
                          camera.position.addScaledVector(cameraVelocity, delta);

                          // --- Camera terrain collision ---
                          // Sample the line from the look-at point out toward the camera.
                          // If any sample dips below terrain + clearance, pull the camera
                          // in to the last safe distance so it never clips through cliffs.
                          const desiredOffset = camera.position.clone().sub(lookAtPoint);
                          const desiredDist = desiredOffset.length();
                          const MIN_CAMERA_DIST = 2.0;
                          const MIN_CLEARANCE = 1.5;
                          const SAMPLE_COUNT = 10;

                          if (desiredDist > 0.01) {
                            const dir = desiredOffset.clone().divideScalar(desiredDist);
                            let maxAllowedDist = desiredDist;

                            for (let s = 1; s <= SAMPLE_COUNT; s++) {
                              const t = s / SAMPLE_COUNT;
                              const d = desiredDist * t;
                              const sample = lookAtPoint.clone().addScaledVector(dir, d);
                              const groundAtSample = groundGetHeightAt(sample.x, sample.z);
                              if (sample.y < groundAtSample + MIN_CLEARANCE) {
                                maxAllowedDist = desiredDist * ((s - 1) / SAMPLE_COUNT);
                                break;
                              }
                            }

                            maxAllowedDist = Math.max(MIN_CAMERA_DIST, maxAllowedDist);

                            // --- Camera prop collision ---
                            // Props are collision spheres. Solve the ray from the
                            // look-at point against each sphere and stop the camera
                            // at the first surface it would enter. This may pull the
                            // camera inside MIN_CAMERA_DIST when a rock is right
                            // behind the drone, which beats clipping through it.
                            const nearCount = physics.colliderGrid.querySegment(
                              lookAtPoint.x,
                              lookAtPoint.z,
                              camera.position.x,
                              camera.position.z,
                              CAMERA_PROP_CLEARANCE,
                              cameraNear
                            );
                            for (let k = 0; k < nearCount; k++) {
                              const c = physics.propColliders[cameraNear[k]];
                              const ox = lookAtPoint.x - c.x;
                              const oy = lookAtPoint.y - c.y;
                              const oz = lookAtPoint.z - c.z;
                              const radius = c.radius + CAMERA_PROP_CLEARANCE;

                              const b = ox * dir.x + oy * dir.y + oz * dir.z;
                              const cTerm = ox * ox + oy * oy + oz * oz - radius * radius;
                              const discriminant = b * b - cTerm;
                              if (discriminant <= 0) continue;

                              const entry = -b - Math.sqrt(discriminant);
                              if (entry > 0 && entry < maxAllowedDist) {
                                maxAllowedDist = entry;
                              }
                            }

                            if (maxAllowedDist < 0.5) maxAllowedDist = 0.5;

                            if (maxAllowedDist < desiredDist) {
                              camera.position.copy(lookAtPoint).addScaledVector(dir, maxAllowedDist);

                              // Kill any spring velocity pushing further into the wall
                              // so the damper doesn't keep fighting the collision.
                              const intoWall = cameraVelocity.dot(dir);
                              if (intoWall > 0) {
                                cameraVelocity.addScaledVector(dir, -intoWall);
                              }
                            }
                          }

                          // Hard floor clamp at the camera's final XZ (handles mesa tops,
                          // gentle slopes, and the case where the camera is directly
                          // above terrain rather than behind a wall).
                          const camGroundY = groundGetHeightAt(camera.position.x, camera.position.z);
                          if (camera.position.y < camGroundY + MIN_CLEARANCE) {
                            camera.position.y = camGroundY + MIN_CLEARANCE;
                            if (cameraVelocity.y < 0) cameraVelocity.y = 0;
                          }

                          camera.lookAt(lookAtPoint);
                          // Cosmetic bank after the look-at: the target and its
                          // yaw-only heading are untouched, only the camera up
                          // vector rolls with the airframe.
                          const bankMax = THREE.MathUtils.degToRad(prefs.cameraBank ?? 4);
                          const bankTarget = THREE.MathUtils.clamp(
                            physics.rotation.z * CAMERA_BANK_GAIN,
                            -bankMax,
                            bankMax
                          );
                          currentBank = THREE.MathUtils.lerp(currentBank, bankTarget, Math.min(1, delta * CAMERA_BANK_RESPONSE));
                          camera.rotation.z += currentBank;
                        } else {
                          const fpvOffset = new THREE.Vector3(0, 0.4, 0.4).applyEuler(physics.rotation);
                          camera.position.copy(physics.position).add(fpvOffset);
                          camera.lookAt(physics.position.clone().add(new THREE.Vector3(0, 0.4, 10).applyEuler(physics.rotation)));
                          cameraVelocity.set(0, 0, 0);
                          currentBank = 0;
                        }

                        // Battle Royale spectator: once the local hull is gone,
                        // orbit a surviving pilot instead of freezing on the
                        // wreck. Snapshots arrive at 15 Hz, so the focus comes
                        // from the proxy mesh — it has already eased those
                        // packets to render rate, and the camera then sits on
                        // the same hull the player is watching instead of
                        // stepping a few metres ahead of it every packet.
                        // DEV free camera: a slow orbit around the live
                        // airframe, read from `devRef` each frame. It borrows
                        // the spectator framing so the lens still clears
                        // terrain, and it never touches flight controls.
                        if (devRef?.current?.freeCamera) {
                          placeSpectatorCamera(camera, physics.position, elapsed * 0.28, groundGetHeightAt);
                          cameraVelocity.set(0, 0, 0);
                          currentBank = 0;
                        }

                        if (isBattleRoyale && combatManager.isPlayerDead) {
                          const alive = (brClient?.remotePlayers ?? []).filter((pilot) => pilot.alive);
                          let survivor = alive.find((pilot) => pilot.id === spectatorId);
                          if (!survivor && alive.length > 0) {
                            survivor = alive.reduce((closest, pilot) => {
                              if (!closest) return pilot;
                              const distance = Math.hypot(
                                pilot.x - physics.position.x,
                                pilot.z - physics.position.z
                              );
                              const closestDistance = Math.hypot(
                                closest.x - physics.position.x,
                                closest.z - physics.position.z
                              );
                              return distance < closestDistance ? pilot : closest;
                            }, null);
                            spectatorId = survivor?.id ?? null;
                          }
                          if (survivor) {
                            const proxy = remotePilotLayer?.entries?.find((entry) => entry.id === survivor.id);
                            if (proxy?.mesh?.visible) spectatorFocus.copy(proxy.mesh.position);
                            else spectatorFocus.set(survivor.x, survivor.y, survivor.z);
                          } else {
                            spectatorFocus.copy(physics.position);
                          }
                          placeSpectatorCamera(camera, spectatorFocus, elapsed * 0.16, groundGetHeightAt);
                          cameraVelocity.set(0, 0, 0);
                          currentBank = 0;
                        }

                        // Camera shake: a short random rotation offset on top
                        // of the look-at, decaying exponentially between hits.
                        if (cameraShake.energy > 0.002) {
                          const amplitude = cameraShake.energy * 0.012 * (prefs.cameraShake ?? 1);
                          camera.rotation.x += (Math.random() - 0.5) * amplitude;
                          camera.rotation.y += (Math.random() - 0.5) * amplitude;
                          camera.rotation.z += (Math.random() - 0.5) * amplitude * 1.4;
                          cameraShake.energy *= Math.exp(-delta * 9);
                        } else {
                          cameraShake.energy = 0;
                        }

                        // FOV-on-speed. A destroyed hull keeps its last
                        // velocity while the spectator camera flies, which
                        // would park the lens at the death-speed zoom.
                        const droneSpeedForFov = combatManager.isPlayerDead ? 0 : physics.velocity.length();
                        const baseFov = prefs.fov ?? 60;
                        const targetFov = prefs.speedFov === false
                          ? baseFov
                          : THREE.MathUtils.clamp(
                              baseFov + droneSpeedForFov * FOV_SPEED_FACTOR,
                              baseFov,
                              baseFov + FOV_SPEED_RANGE
                            );
                        currentFov = THREE.MathUtils.lerp(currentFov, targetFov, delta * 3);
                        if (Math.abs(camera.fov - currentFov) > 0.05) {
                          camera.fov = currentFov;
                          camera.updateProjectionMatrix();
                          if (Math.abs(camera.fov - csmFov) > 1.5) {
                            csmFov = camera.fov;
                            csm.updateFrustums();
                          }
                        }

                        // Cascades follow the camera, so the shadow maps cover
                        // the visible slice of the arena at every distance.
                        camera.updateMatrixWorld();
                        csm.update();

                        // The dome is camera-centred so its gradient, horizon band
                        // and sun disc stay fixed to the view at any altitude.
                        skyDome.mesh.position.copy(camera.position);

                        // Fade the beacon by horizontal distance to the pad so it
                        // is invisible at takeoff and a clear marker from the air.
                        const beaconDistance = Math.hypot(camera.position.x, camera.position.z);
                        const beaconFade = THREE.MathUtils.clamp(
                          (beaconDistance - BEACON_FADE_START) / (BEACON_FADE_END - BEACON_FADE_START),
                          0,
                          1
                        );
                        beaconMat.opacity = THREE.MathUtils.lerp(
                          beaconMat.opacity,
                          beaconFade * BEACON_OPACITY,
                          delta * 5
                        );
                        // Extraction phase: the beacon runs green to match the
                        // HUD prompt, then drops back to the cyan spawn column.
                        beaconMat.color
                          .copy(campaignRun?.armed ? BEACON_ARMED_COLOR : BEACON_COLOR)
                          .multiplyScalar(BEACON_GLOW);
      // Boost grade: the lens pass ramps with actual velocity so the smear and
      // vignette read as speed rather than a binary toggle.
      const boostSpeed = THREE.MathUtils.clamp(physics.velocity.length() / 32, 0, 1);
      const gradeTarget = physics.isBoosting ? 0.35 + boostSpeed * 0.65 : 0;
      gradePass.uniforms.uBoost.value = THREE.MathUtils.lerp(
        gradePass.uniforms.uBoost.value,
        gradeTarget,
        Math.min(1, delta * 5)
      );
      gradePass.uniforms.uTime.value = elapsed;
      // Chromatic aberration rises with boost: a subtle lens split on hard
      // acceleration, none at cruise.
      const boostLevel = gradePass.uniforms.uBoost.value;
      chromaticEffect.offset.set(boostLevel * 0.0018, boostLevel * 0.0011);
      visionPass.uniforms.uTime.value = elapsed;

      // Motion blur uniforms come from the camera as it is this frame; the
      // previous view-projection is refreshed after the render below.
      // Where the view centre sits now, compared with where the previous
      // frame's camera would have put it: that screen-space slide is the pan
      // smear, and it is largest in hard yaw/pitch changes.
      camera.updateMatrixWorld();
      const pan = motionBlurPass.uniforms.uPan.value;
      const radial = motionBlurPass.uniforms.uRadial;
      if (motionBlurReady) {
        blurProbe
          .set(0, 0, -1)
          .applyQuaternion(camera.quaternion)
          .multiplyScalar(200)
          .add(camera.position);
        blurClip.set(blurProbe.x, blurProbe.y, blurProbe.z, 1).applyMatrix4(previousViewProjection);
        // Centres differ by -0.5 * NDC; sampling trails behind that shift.
        pan.set(
          -0.5 * (blurClip.x / blurClip.w) * MOTION_BLUR_PAN_GAIN,
          -0.5 * (blurClip.y / blurClip.w) * MOTION_BLUR_PAN_GAIN
        );
        radial.value = Math.min(
          physics.velocity.length() * delta * MOTION_BLUR_RADIAL_GAIN,
          MOTION_BLUR_MAX
        );
      } else {
        pan.set(0, 0);
        radial.value = 0;
      }

      // Project the lead point every rendered frame. Sampling the same
      // solution the trigger uses keeps the marker honest; only the DOM write
      // is immediate, React still publishes telemetry at 24 Hz.
      let leadVisible = false;
      if (!combatManager.isPlayerDead && !combatManager.playerCloaked) {
        const solution = combatManager.getLeadSolution(physics.position, physics.rotation, physics.velocity);
        if (solution) {
          camera.updateMatrixWorld();
          leadView.copy(solution.point).applyMatrix4(camera.matrixWorldInverse);
          if (leadView.z < -2) {
            leadNdc.copy(solution.point).project(camera);
            if (Math.abs(leadNdc.x) < 1.02 && Math.abs(leadNdc.y) < 1.02) {
              leadFrame.x = (leadNdc.x + 1) * 50;
              leadFrame.y = (1 - leadNdc.y) * 50;
              leadFrame.locked = solution.locked;
              leadVisible = true;
            }
          }
        }
      }
      leadFrame.visible = leadVisible;

      hudPublishIn += delta;
      if (hudPublishIn >= HUD_PUBLISH_INTERVAL) {
        hudPublishIn %= HUD_PUBLISH_INTERVAL;

        let headingDeg = Math.round((-physics.rotation.y * (180 / Math.PI)) % 360);
        if (headingDeg < 0) headingDeg += 360;

        const proximity = evaluateProximity(
          physics.position,
          physics.velocity,
          groundGetHeightAt,
          physics.colliderGrid,
          physics.propColliders,
          proximityNear,
          proximityDir
        );
        if (proximity && proximity.level > 0.55 && proximityBeepTimer <= 0) {
          audio?.playWarning(proximity.level);
          proximityBeepTimer = 0.45;
        }

        setTelemetry({
          leadFrame,
          proximity,
          altitude: physics.position.y.toFixed(1),
          speed: physics.velocity.length().toFixed(1),
          throttle: Math.round(physics.throttle * 100),
          heading: headingDeg,
          position: { x: physics.position.x, z: physics.position.z },
          rotationY: physics.rotation.y,
          arenaRadius: physics.arenaRadius,
          stabilized: physics.autoLevel,
          boostGauge: physics.boostGauge,
          boostReady: physics.boostReady,
          missionTime: isBattleRoyale ? brElapsed : (isRace ? raceElapsed : (campaignRun?.elapsed ?? 0)),
          race: isRace && raceCourse
            ? {
                next: Math.min(raceCourse.next, raceCourse.total),
                total: raceCourse.total,
                time: raceElapsed,
                finished: raceFinished,
                lastSplit: raceCourse.splits[raceCourse.splits.length - 1] ?? 0,
                // Distance to the replay hull, so the HUD can point the player
                // at a ghost that is out of view. Null when no track is loaded.
                ghost:
                  ghostTrack && ghostGroup?.visible
                    ? Math.round(physics.position.distanceTo(ghostGroup.position))
                    : null,
              }
            : null,
          coop: isBattleRoyale && coopWaves > 0
            ? { wave: coopWave, waves: coopWaves, up: coopUp, down: coopDown, boss: coopBoss }
            : null,
          spectator:
            isBattleRoyale && combatManager.isPlayerDead && spectatorId
              ? (() => {
                  const pilot = brClient?.remotePlayers?.find((entry) => entry.id === spectatorId);
                  return pilot ? { id: pilot.id, callsign: pilot.callsign } : null;
                })()
              : null,
          radarRange: combatManager.radarRange,
          radarJammed: combatManager.radarJammed,
          hackProgress: isBattleRoyale ? hackProgress : 0,
          relays: isBattleRoyale && relayTowers
            ? relayTowers.towers
                .filter((tower) => !tower.hacked)
                .map((tower) => ({ x: tower.x, z: tower.z }))
            : null,
          updraft: physics.updraftStrength,
          diagnostics: {
            fps: Math.round(smoothedRenderFps),
            frameTime: (1000 / Math.max(1, smoothedRenderFps)).toFixed(1),
            drawCalls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            colliders: physics.propColliders.length,
          },
        });

        setCombatState({
          health: combatManager.playerHealth,
          maxHealth: combatManager.playerMaxHealth,
          shield: combatManager.playerShield,
          maxShield: combatManager.playerMaxShield,
          kills: combatManager.kills,
          score: combatManager.score,
          isDead: combatManager.isPlayerDead,
          respawnCountdown: combatEvents.respawnCountdown,
          hitMarker: hudHitMarker,
          playerDamageFlash: hudPlayerHit,
          damageEvent: hudDamageEvent,
          radarEnemies: combatManager.getRadarEnemies(),
          ammo: combatManager.ammo,
          maxAmmo: combatManager.magSize,
          isReloading: combatManager.isReloading,
          reloadProgress: combatManager.reloadDuration > 0
            ? 1 - combatManager.reloadTimer / combatManager.reloadDuration
            : 0,
          secondaryMode: combatManager.secondaryMode.name,
          secondaryId: combatManager.secondaryMode.id,
          secondaryKind: combatManager.secondaryMode.kind,
          secondaryIndex: combatManager.secondaryIndex,
          secondaryCount: combatManager.secondaryModes.length,
          secondaryAmmo: combatManager.secondaryAmmo[combatManager.secondaryIndex],
          secondaryMax: combatManager.secondaryMode.ammo,
          secondaryReady: combatManager.secondaryReady,
          lockProgress: combatManager.secondaryMode.kind === 'micro'
            ? Math.min(1, combatManager.lockTime / Math.max(0.01, combatManager.secondaryMode.lockTime))
            : 0,
          activeReloadReady: combatManager.activeReloadReady,
          muzzleBonus: combatManager.muzzleVelocityBonus,
          ability: abilityManager.snapshot()
        });

        hudHitMarker = false;
        hudPlayerHit = false;
        hudDamageEvent = null;
      }

      // Project the lava channel for the heat-haze mask. The camera is final by
      // now; `project` needs its matrices current this frame.
      if (heatEnabled) {
        camera.updateMatrixWorld();
        const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
        for (let i = 0; i < heatSources.length; i++) {
          const source = heatSources[i];
          heatView.set(source.x, source.y, source.z).applyMatrix4(camera.matrixWorldInverse);
          const target = heatVectors[i];
          if (heatView.z > -2) {
            target.w = 0;
            continue;
          }
          const distance = -heatView.z;
          heatNdc.set(source.x, source.y, source.z).project(camera);
          const fade = Math.min(1, Math.max(0, 1.4 - distance / 420));
          target.set(
            (heatNdc.x + 1) * 0.5,
            (heatNdc.y + 1) * 0.5,
            Math.max(0.02, (source.radius / (distance * tanHalfFov)) * 0.5),
            fade
          );
        }
      }

      // Framerate cap only throttles rendering; physics still advances at the
      // display rate so input and collision stay responsive. The accumulator
      // becomes the post-processing delta so motion blur stays time-correct.
      renderBudget += delta;
      const fpsTarget = Number(prefs.fpsTarget) || 0;
      if (!fpsTarget || renderBudget >= 1 / fpsTarget - 0.004) {
        const now = performance.now();
        const renderMs = lastRenderAt ? now - lastRenderAt : 0;
        if (lastRenderAt) {
          smoothedRenderFps = smoothedRenderFps * 0.9 + (1000 / Math.max(1, now - lastRenderAt)) * 0.1;
        }
        lastRenderAt = now;
        // stats-gl needs the render bracketed to attribute GPU time.
        perfBegin();
        composer.render(Math.min(renderBudget, 0.1));
        perfEnd();
        perfUpdate();
        renderBudget = 0;
        // The adaptive governor trims resolution only when renders are late, so
        // a machine holding its frame budget keeps the preset's full quality.
        if (renderMs > 0) world.adaptiveResolution?.sample(renderMs);
      }

      // Store the camera matrices this frame so the next frame can reproject.
      camera.updateMatrixWorld();
      previousViewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      motionBlurReady = true;
    };

    animate();

    return () => {
      cancelAnimationFrame(animationFrameId);
      unsubscribeBattleRoyale?.();
      window.removeEventListener('keydown', handleSpectatorKey);
      raceCourse?.dispose();
      raceCourse = null;
      gameRef.current = {};
    };
  }, [
    world,
    worldRef,
    appStateRef,
    run,
    modeRef,
    profileRef,
    campaignLevelRef,
    cameraModeRef,
    gameRef,
    selectedMap,
    grant,
    setCampaignState,
    setRunResult,
    setAppState,
    setTelemetry,
    setCombatState,
    settingsRef,
    devRef,
    radio,
    brClient,
  ]);
}
