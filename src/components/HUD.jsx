import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, Compass, BatteryCharging, Zap, Camera, Navigation, MapPin, Timer,
  Shield, Crosshair, Skull, Award, Radar, Swords, Wind,
  Cog, Pause, Ghost,
} from 'lucide-react';
import { BINDING_ACTIONS, DEFAULT_BINDINGS, formatBinding } from '../game/settings';
import { chapterFor } from '../game/narrative/campaignChapters';
import RadioCommsBox from './narrative/RadioCommsBox';

const RADAR_RADIUS = 70;
const RADAR_SIZE = RADAR_RADIUS * 2;
const RADAR_RANGE_FALLBACK = 130;
const COMPASS_PX_PER_DEG = 2.2;

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function formatMissionTime(seconds) {
  const hundredths = Math.max(0, Math.floor((seconds || 0) * 100));
  const minutes = Math.floor(hundredths / 6000);
  const wholeSeconds = Math.floor((hundredths % 6000) / 100);
  return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(hundredths % 100).padStart(2, '0')}`;
}

const TONE_ALT = { icon: 'text-cyan-400', value: 'text-cyan-200', bar: 'bg-cyan-400' };
const TONE_SPD = { icon: 'text-amber-400', value: 'text-amber-200', bar: 'bg-amber-400' };
const TONE_THR = { icon: 'text-emerald-400', value: 'text-emerald-200', bar: 'bg-emerald-400' };

function Metric({ icon: Icon, label, value, unit, tone, percent }) {
  return (
    <div className="rounded-md border border-slate-800/70 bg-slate-950/40 px-2 py-1.5">
      <div className="flex items-center gap-1">
        <Icon className={`h-3 w-3 ${tone.icon}`} />
        <span className="font-mono text-[8px] font-bold tracking-[0.12em] text-slate-500">{label}</span>
      </div>
      <div className="mt-0.5 flex items-baseline gap-0.5">
        <span className={`hud-num font-mono text-base font-bold leading-none ${tone.value}`}>{value}</span>
        <span className="text-[9px] text-slate-600">{unit}</span>
      </div>
      <div className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full transition-[width] duration-200 ${tone.bar}`}
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
    </div>
  );
}

function StatBlock({ icon: Icon, label, value, valueClass }) {
  return (
    <div className="flex flex-col items-center justify-center gap-0.5 px-2 py-2">
      <div className="flex items-center gap-1">
        <Icon className={`h-3 w-3 ${valueClass}`} />
        <span className="font-mono text-[8px] font-bold tracking-[0.14em] text-slate-500">{label}</span>
      </div>
      <span className={`hud-num font-mono text-sm font-bold leading-none ${valueClass}`}>{value}</span>
    </div>
  );
}

// The intercept marker is driven straight from a mutable frame object written
// by the render loop. Reading it in a rAF and writing the transform here keeps
// the pipper smooth at render rate without a React commit per frame.
function LeadPipper({ frame, mode = 'full' }) {
  const boxRef = useRef(null);
  const ringRef = useRef(null);
  const lockedRef = useRef(false);

  useEffect(() => {
    if (!frame) return undefined;
    lockedRef.current = null;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const box = boxRef.current;
      if (!box) return;
      box.style.opacity = frame.visible ? '1' : '0';
      if (!frame.visible) return;
      box.style.transform = `translate(-50%, -50%) translate(${frame.x}vw, ${frame.y}vh)`;
      if (frame.locked !== lockedRef.current) {
        lockedRef.current = frame.locked;
        box.classList.toggle('text-emerald-300', frame.locked);
        box.classList.toggle('text-amber-300', !frame.locked);
        if (ringRef.current) ringRef.current.style.transform = frame.locked ? 'scale(1.1)' : 'scale(1)';
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [frame]);

  if (mode === 'off') return null;

  return (
    <div
      ref={boxRef}
      className="pointer-events-none absolute left-0 top-0 z-20 text-amber-300 opacity-0"
      style={{ transform: 'translate(-50%, -50%) translate(50vw, 50vh)' }}
    >
      <div ref={ringRef} className="relative flex h-10 w-10 items-center justify-center transition-transform duration-100">
        {mode === 'dot' ? (
          <div className="h-2.5 w-2.5 rounded-full border border-current bg-current shadow-[0_0_8px_currentColor]" />
        ) : (
          <>
            <div className="absolute inset-0 rounded-full border-2 border-current opacity-90 shadow-[0_0_10px_currentColor]" />
            <div className="absolute inset-1.5 rounded-full border border-dashed border-current opacity-55" />
            <div className="absolute left-0 top-0 h-2 w-2 border-l border-t border-current" />
            <div className="absolute right-0 top-0 h-2 w-2 border-r border-t border-current" />
            <div className="absolute bottom-0 left-0 h-2 w-2 border-b border-l border-current" />
            <div className="absolute bottom-0 right-0 h-2 w-2 border-b border-r border-current" />
            <div className="h-1.5 w-1.5 rotate-45 border border-current bg-gray-950/40" />
          </>
        )}
      </div>
    </div>
  );
}

export default function HUD({
  settings = null,
  telemetry,
  combatState,
  selectedMap,
  cameraMode = 'CHASE',
  visionMode = 0,
  campaign = null,
  mode = 'campaign',
  scrap = 0,
  radio = null,
  battleRoyale = null,
  onPause,
}) {
  const bindings = settings?.bindings ?? DEFAULT_BINDINGS;
  const radarMode = settings?.radarMode ?? 'heading';
  const hudScale = settings?.hudScale ?? 1;
  const hudOpacity = settings?.hudOpacity ?? 1;
  const hullWarning = settings?.hullWarning ?? 'vignette';
  const keyLabel = (action, fallback) => formatBinding(bindings[action] ?? fallback);
  const keybindStrip = BINDING_ACTIONS.filter((action) =>
    ['throttleUp', 'throttleDown', 'pitchUp', 'pitchDown', 'boost', 'airbrake', 'fire', 'ability', 'reload'].includes(action.id)
  ).map((action) => [
    keyLabel(action.id, DEFAULT_BINDINGS[action.id]),
    action.label.replace('Pitch nose ', 'Pitch ').replace('Fire ', '').replace('Special ', ''),
  ]);
  const [isPhotoMode, setIsPhotoMode] = useState(false);
  const [showHitMarker, setShowHitMarker] = useState(false);
  const [showDamageFlash, setShowDamageFlash] = useState(false);
  const [damageIndicator, setDamageIndicator] = useState(null);
  const [showFullMap, setShowFullMap] = useState(false);

  // Flash triggers
  useEffect(() => {
    if (combatState?.hitMarker) {
      setShowHitMarker(true);
      const timer = setTimeout(() => setShowHitMarker(false), 120);
      return () => clearTimeout(timer);
    }
  }, [combatState?.hitMarker]);

  useEffect(() => {
    if (!combatState?.playerDamageFlash) return;
    setShowDamageFlash(true);
    // Let this timer finish even when the one-frame damage flag drops; cleaning
    // it up on flag change left the flash stuck on permanently after a hit.
    setTimeout(() => setShowDamageFlash(false), 200);
  }, [combatState?.playerDamageFlash]);

  // Directional indicator. CombatManager emits one hit per frame; the arrow
  // lingers for 900 ms and a new hit restarts the timer.
  // A damage event is a single publish at 24 Hz; the indicator outlives it for
  // 900 ms. Keep those concerns separate: one effect records the hit, the other
  // owns the expiry timer. Clearing on the next null publish (or cancelling the
  // timer in that cleanup) either pinned the label forever or made it flash for
  // one frame.
  useEffect(() => {
    if (combatState?.damageEvent) setDamageIndicator(combatState.damageEvent);
  }, [combatState?.damageEvent]);

  useEffect(() => {
    if (!damageIndicator) return;
    const timer = setTimeout(() => setDamageIndicator(null), 900);
    return () => clearTimeout(timer);
  }, [damageIndicator]);

  const getCardinal = (heading) => CARDINALS[Math.round(heading / 45) % 8];

  // angle: 0 = front, +90 = right, ±180 = rear; null = no horizontal side.
  const getDamageSideLabel = (angle) => {
    if (angle === null || angle === undefined) return 'IMPACT';
    const sides = ['FRONT', 'FRONT-RIGHT', 'RIGHT', 'REAR-RIGHT', 'REAR', 'REAR-LEFT', 'LEFT', 'FRONT-LEFT'];
    const index = Math.round((((angle % 360) + 360) % 360) / 45) % 8;
    return sides[index];
  };

  const landingPadPos = { x: 0, z: 0 };
  const arenaRadius = telemetry.arenaRadius || 390;
  // Radar range is live: dust storms and dense mist cut it to 40 m. The disc
  // rescales instead of drawing contacts outside the scope.
  const radarJammed = Boolean(telemetry.radarJammed);
  const radarRange = Math.max(
    20,
    Math.round(telemetry.radarRange ?? RADAR_RANGE_FALLBACK)
  );
  const mapScale = RADAR_RADIUS / radarRange;
  // North-up map: +Z is up/north and -X is east/right, matching the compass
  // heading (heading 90° faces -X), so the player arrow and hostile pips agree.
  const toMapPercent = (x, z) => ({
    left: `${((arenaRadius - x) / (arenaRadius * 2)) * 100}%`,
    top: `${((arenaRadius - z) / (arenaRadius * 2)) * 100}%`,
  });
  const playerMapPos = toMapPercent(telemetry.position.x, telemetry.position.z);

  const getHeadingUpCoords = (objX, objZ) => {
    const relX = objX - telemetry.position.x;
    const relZ = objZ - telemetry.position.z;
    const yaw = telemetry.rotationY || 0;
    // Craft frame: forward is local +Z, right is local -X. Screen y grows
    // downward, so something ahead of the drone must move toward the top.
    const forward = relX * Math.sin(yaw) + relZ * Math.cos(yaw);
    const right = -relX * Math.cos(yaw) + relZ * Math.sin(yaw);

    return {
      x: RADAR_RADIUS + right * mapScale,
      y: RADAR_RADIUS - forward * mapScale
    };
  };
  const getNorthUpCoords = (objX, objZ) => ({
    x: RADAR_RADIUS + (objX - telemetry.position.x) * mapScale,
    y: RADAR_RADIUS - (objZ - telemetry.position.z) * mapScale,
  });
  const getRadarCoords = radarMode === 'north' ? getNorthUpCoords : getHeadingUpCoords;
  const isOnRadar = (coord) =>
    coord.x >= 6 && coord.x <= RADAR_SIZE - 6 && coord.y >= 6 && coord.y <= RADAR_SIZE - 6;

  // Long-range contacts: hostiles beyond the radar disc still get an arrow on
  // the rim, pointing at their true bearing. Without it an enemy spawned at
  // 120–220 m is invisible until it is almost on top of the drone.
  const radarContacts = (combatState.radarEnemies || []).map((enemy) => {
    const coord = getRadarCoords(enemy.x, enemy.z);
    return { enemy, coord, visible: isOnRadar(coord) };
  });
  const offRadarContacts = radarContacts.filter(({ visible }) => !visible);
  const toRadarRim = ({ x, y }) => {
    const dx = x - RADAR_RADIUS;
    const dy = y - RADAR_RADIUS;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const rim = RADAR_RADIUS - 9;
    return {
      x: RADAR_RADIUS + (dx / distance) * rim,
      y: RADAR_RADIUS + (dy / distance) * rim,
      angle: (Math.atan2(dy, dx) * 180) / Math.PI,
    };
  };

  const heading = ((Math.round(telemetry.heading) % 360) + 360) % 360;
  const headingLabel = String(heading).padStart(3, '0');

  // Heading tape: 15° ticks labelled every 45°, recentred on the current
  // heading. +48° of travel either side covers the visible 288 px window.
  const compassTicks = [];
  const firstTick = Math.floor((heading - 48) / 15) * 15;
  for (let deg = firstTick; deg <= heading + 48; deg += 15) {
    const norm = ((deg % 360) + 360) % 360;
    const isMajor = norm % 45 === 0;
    compassTicks.push({
      key: deg,
      norm,
      isMajor,
      label: isMajor ? CARDINALS[norm / 45] : null,
      offset: (deg - heading) * COMPASS_PX_PER_DEG,
    });
  }

  const hullPercent = Math.round((combatState.health / combatState.maxHealth) * 100);
  const shieldPercent = combatState.maxShield > 0
    ? Math.round((combatState.shield / combatState.maxShield) * 100)
    : 0;
  const hullTone =
    hullPercent > 55 ? 'bg-cyan-400' : hullPercent > 25 ? 'bg-amber-400' : 'bg-red-500';
  const hullText =
    hullPercent > 55 ? 'text-cyan-300' : hullPercent > 25 ? 'text-amber-300' : 'text-red-400';
  const hostiles = combatState.radarEnemies?.length ?? 0;
  // The level-5 plate names the arena's own Dreadnought instead of a generic
  // label; endless has no campaign chapter and keeps the fallback.
  const bossLabel =
    mode === 'campaign' ? chapterFor(selectedMap.id)?.boss?.label ?? 'Dreadnought' : 'Dreadnought';
  const proximity = telemetry.proximity;
  const proximityTone = proximity?.level > 0.65 ? 'text-red-400' : 'text-amber-300';

  const brActive = Boolean(battleRoyale?.match);
  const brLive = battleRoyale?.live;
  const brEliminated =
    Boolean(battleRoyale?.localEliminated) || (brActive && brLive?.localAlive === false);
  const brOutside = Boolean(
    brActive &&
      brLive?.radius > 0 &&
      Math.hypot(telemetry.position.x - brLive.cx, telemetry.position.z - brLive.cz) > brLive.radius
  );
  const brOverCeiling = Boolean(
    brActive &&
      brLive?.ceilingActive &&
      brLive?.ceiling > 0 &&
      telemetry.position.y > brLive.ceiling
  );
  const brZonePercent = brActive && brLive?.radius
    ? Math.min(100, (brLive.radius / arenaRadius) * 100)
    : 0;
  const brZoneCenter = brActive && brLive
    ? toMapPercent(brLive.cx, brLive.cz)
    : null;
  const brClock = brLive ? formatMissionTime(brLive.nextChangeIn) : '00:00.00';
  const brNotice = battleRoyale?.notice;

  const altitude = Number(telemetry.altitude);
  const speed = Number(telemetry.speed);
  const throttle = Number(telemetry.throttle);
  const boostGauge = Number(telemetry.boostGauge ?? 1);
  const boostReady = telemetry.boostReady !== false;

  const onRadarContacts = radarContacts.filter(({ visible }) => visible).length;
  const padCoord = getRadarCoords(landingPadPos.x, landingPadPos.z);

  return (
    <div
      data-hud-root
      className="pointer-events-none fixed left-0 top-0 z-20 origin-top-left [&_button]:pointer-events-auto"
      style={{
        width: `${100 / hudScale}%`,
        height: `${100 / hudScale}%`,
        opacity: hudOpacity,
        transform: `scale(${hudScale})`,
        transformOrigin: 'top left',
        willChange: 'transform',
      }}
    >
      {/* Damage screen flash — edge vignette instead of a full red wash */}
      {showDamageFlash && (
        <div
          className="pointer-events-none fixed inset-0 z-30"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(239,68,68,0) 38%, rgba(239,68,68,0.42) 100%)',
            boxShadow: 'inset 0 0 120px rgba(239,68,68,0.35)',
          }}
        />
      )}

      {/* Damage glitch: scanlines plus offset red/cyan channel bars, 200 ms,
          driven by the same damage event as the flash. DOM only. */}
      {showDamageFlash && settings?.hitGlitch !== false && (
        <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
          <div className="damage-scanlines absolute inset-0" />
          <div className="damage-split damage-split--red absolute inset-0" />
          <div className="damage-split damage-split--cyan absolute inset-0" />
        </div>
      )}

      {/* Low-hull warning, retunable independently of the hit flash. */}
      {!isPhotoMode && !combatState.isDead && hullPercent <= 25 && hullWarning !== 'off' && (
        <div
          className={
            hullWarning === 'tint'
              ? 'pointer-events-none fixed inset-0 z-10 bg-red-500/20'
              : 'hud-critical pointer-events-none fixed inset-0 z-10'
          }
          style={
            hullWarning === 'tint'
              ? undefined
              : {
                  background:
                    'radial-gradient(ellipse at center, rgba(239,68,68,0) 48%, rgba(239,68,68,0.4) 100%)',
                }
          }
        />
      )}

      {telemetry.race && (
        <div className="pointer-events-none fixed left-1/2 top-[92px] z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-cyan-500/25 bg-slate-950/75 px-4 py-2 font-mono text-[9px] uppercase tracking-[0.16em] text-slate-300 backdrop-blur-sm">
          <span className="flex items-center gap-1.5 text-cyan-300">
            <Timer className="h-3 w-3" /> Gate
            <b className="hud-num text-sm text-cyan-200">
              {telemetry.race.next}/{telemetry.race.total}
            </b>
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span className="flex items-center gap-1.5 text-slate-200">
            Clock <b className="hud-num text-sm text-cyan-200">{formatMissionTime(telemetry.race.time)}</b>
          </span>
          {telemetry.race.lastSplit > 0 && (
            <>
              <span className="h-4 w-px bg-slate-700" />
              <span className="text-slate-400">Split {formatMissionTime(telemetry.race.lastSplit)}</span>
            </>
          )}
          {telemetry.race.ghost != null && (
            <>
              <span className="h-4 w-px bg-slate-700" />
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Ghost className="h-3 w-3" /> Ghost
                <b className="hud-num text-sm text-cyan-200">{telemetry.race.ghost} m</b>
              </span>
            </>
          )}
        </div>
      )}

      {telemetry.coop && (
        <div className="pointer-events-none fixed left-1/2 top-[92px] z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-cyan-500/25 bg-slate-950/75 px-4 py-2 font-mono text-[9px] uppercase tracking-[0.16em] text-slate-300 backdrop-blur-sm">
          <span className="flex items-center gap-1.5 text-cyan-300">
            <Timer className="h-3 w-3" /> Wave
            <b className="hud-num text-sm text-cyan-200">
              {telemetry.coop.wave}/{telemetry.coop.waves}
            </b>
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span className="flex items-center gap-1.5">
            <Radar className="h-3 w-3 text-cyan-300" /> Drones up{' '}
            <b className="hud-num text-sm text-cyan-200">{telemetry.coop.up}</b>
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span className="flex items-center gap-1.5 text-red-300">
            <Skull className="h-3 w-3" /> {telemetry.coop.down} down
          </span>
          {telemetry.coop.boss && (
            <>
              <span className="h-4 w-px bg-slate-700" />
              <span className="font-black text-red-300">Dreadnought</span>
            </>
          )}
          <span className="h-4 w-px bg-slate-700" />
          <span className="text-slate-400">Co-op survival</span>
        </div>
      )}

      {brActive && !brEliminated && !telemetry.coop && (
        <div className="pointer-events-none fixed left-1/2 top-[92px] z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-cyan-500/25 bg-slate-950/75 px-4 py-2 font-mono text-[9px] uppercase tracking-[0.16em] text-slate-300 backdrop-blur-sm">
          <span className="flex items-center gap-1.5 text-cyan-300">
            <Radar className="h-3 w-3" /> Alive
            <b className="hud-num text-sm text-cyan-200">
              {brLive?.alive ?? 0}/{brLive?.total ?? 0}
            </b>
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span className="flex items-center gap-1.5 text-red-300">
            <Skull className="h-3 w-3" /> {brLive?.kills ?? 0} kills
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span className={brOutside || brOverCeiling ? 'text-amber-300' : 'text-cyan-300'}>
            {brLive?.phase ?? 'STABLE'} · {brClock}
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span className={brOverCeiling ? 'text-amber-300' : 'text-slate-400'}>
            Ceiling {brLive?.ceiling ?? 0} m
          </span>
          <span className="h-4 w-px bg-slate-700" />
          <span
            className="text-right leading-tight"
            style={{ color: brLive?.rigColor ?? '#e2e8f0' }}
            title={`${brLive?.weaponLabel ?? 'Stock Kinetic Carbine'} · ${brLive?.moduleLabel ?? 'No modules'}`}
          >
            Rig {brLive?.rigLabel ?? 'Stock'}
            {brLive?.modules?.length > 0 && (
              <span className="block text-[7px] tracking-[0.14em] text-slate-400">
                {brLive.moduleLabel}
              </span>
            )}
          </span>
        </div>
      )}

      {brActive && brOutside && !brEliminated && (
        <div className="pointer-events-none fixed left-1/2 top-[138px] z-30 -translate-x-1/2 rounded-lg border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 text-center font-mono text-[10px] font-black uppercase tracking-[0.2em] text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.2)]">
          Ionic radiation detected · outside the ring · {brLive?.damagePerSecond ?? 4}% hull/s
        </div>
      )}

      {brActive && brOverCeiling && !brOutside && !brEliminated && (
        <div className="pointer-events-none fixed left-1/2 top-[138px] z-30 -translate-x-1/2 rounded-lg border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 text-center font-mono text-[10px] font-black uppercase tracking-[0.2em] text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.2)]">
          Above the ion ceiling · descend below {brLive?.ceiling ?? 0} m
        </div>
      )}

      {/* Heat shield: a screen-space glow that fades out as the hull reaches the
          flare window, so the plunge reads as re-entry rather than a teleport. */}
      {brActive && !brEliminated && Number(telemetry.altitude) > 120 && (
        <div
          className="pointer-events-none fixed inset-0 z-10"
          style={{
            opacity: Math.min(0.75, Math.max(0, (Number(telemetry.altitude) - 120) / 330) * 0.75),
            // Plain gradient on purpose: screen blending sat under the canvas and
            // never showed, so the re-entry glow has to paint over it.
            background:
              'radial-gradient(ellipse at 50% 50%, rgba(249,115,22,0) 32%, rgba(249,115,22,0.35) 64%, rgba(239,68,68,0.62) 100%)',
          }}
        />
      )}

      {brActive && !brEliminated && Number(telemetry.altitude) > 150 && (brLive?.elapsed ?? 0) < 20 && (
        <div className="pointer-events-none fixed left-1/2 top-[196px] z-20 -translate-x-1/2 rounded-md border border-cyan-400/30 bg-slate-950/70 px-3 py-1 text-center font-mono text-[9px] font-black uppercase tracking-[0.2em] text-cyan-200 shadow-[0_0_18px_rgba(2,6,23,0.6)]">
          Orbital insertion · {Math.round(Number(telemetry.altitude))} m · airbrake to flare
        </div>
      )}

      {brActive && brLive?.pings?.length > 0 && !brEliminated && (
        <div className="pointer-events-none fixed left-1/2 top-[170px] z-20 -translate-x-1/2 font-mono text-[8px] font-bold uppercase tracking-[0.18em] text-cyan-400/80">
          Inertial blip · {brLive.pings.slice(0, 3).join(' · ')}
        </div>
      )}

      {brActive && brNotice && !brEliminated && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-cyan-500/30 bg-slate-950/85 px-4 py-2 text-center font-mono uppercase tracking-[0.14em] text-slate-300 shadow-[0_0_24px_rgba(34,211,238,0.12)] backdrop-blur-sm">
          <div className="text-[9px] font-black text-cyan-300">
            {brNotice.cacheType === 'aegis'
              ? 'Aegis override'
              : brNotice.cacheType === 'hack'
                ? brNotice.self ? 'Relay sliced' : `${brNotice.callsign} sliced a relay`
                : brNotice.self
                  ? 'Nanite cache acquired'
                  : `${brNotice.callsign} collected a cache`}
          </div>
          <div className="mt-0.5 text-[8px] text-slate-400">
            {brNotice.cacheType === 'aegis' || brNotice.cacheType === 'hack'
              ? brNotice.detail
              : `${brNotice.label} · ${brNotice.detail}`}
          </div>
        </div>
      )}

      {brActive && !brEliminated && Number(telemetry.hackProgress) > 0 && (
        <div className="pointer-events-none fixed bottom-40 left-1/2 z-30 w-[min(260px,60vw)] -translate-x-1/2 rounded-lg border border-cyan-500/40 bg-slate-950/85 px-3 py-2 text-center font-mono uppercase tracking-[0.16em] backdrop-blur-sm">
          <div className="text-[8px] font-black text-cyan-300">
            Slicing relay · {Math.round(Number(telemetry.hackProgress) * 100)}%
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded bg-slate-800">
            <div
              className="h-full bg-cyan-400 transition-[width] duration-75"
              style={{ width: `${Math.round(Number(telemetry.hackProgress) * 100)}%` }}
            />
          </div>
        </div>
      )}

      {brActive && battleRoyale?.supplyDrop && (
        <div className="pointer-events-none fixed left-1/2 top-24 z-30 -translate-x-1/2 rounded-lg border border-amber-400/40 bg-slate-950/85 px-4 py-2 text-center font-mono uppercase tracking-[0.14em] shadow-[0_0_24px_rgba(251,191,36,0.15)] backdrop-blur-sm">
          <div className="text-[9px] font-black text-amber-300">Supply drop inbound</div>
          <div className="mt-0.5 text-[8px] text-slate-400">
            {battleRoyale.supplyDrop.label} · follow the amber column inside the ring
          </div>
        </div>
      )}

      {brActive && battleRoyale?.feed?.length > 0 && (
        <div className="pointer-events-none fixed bottom-4 left-4 z-20 w-[min(310px,42vw)] space-y-1">
          {battleRoyale.feed.map((entry) => (
            <div
              key={entry.id}
              className={`rounded border px-2.5 py-1 font-mono text-[8px] uppercase tracking-wider backdrop-blur-sm ${
                entry.selfDeath
                  ? 'border-red-500/40 bg-red-950/70 text-red-200'
                  : entry.selfKill
                    ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                    : 'border-slate-700/60 bg-slate-950/60 text-slate-400'
              }`}
            >
              <b className="text-slate-200">{entry.killer}</b>
              <span className="mx-1 text-slate-600">»</span>
              <b className="text-slate-200">{entry.victim}</b>
              <span className="ml-1.5 text-cyan-400">[{entry.weapon}]</span>
            </div>
          ))}
        </div>
      )}

      {brActive && combatState.isDead && (
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center px-4">
          <div className="hud-panel hud-cut w-[min(470px,94vw)] border-red-500/30 bg-slate-950/90 p-4 text-center backdrop-blur-md">
            <div className="relative mx-auto mb-2 flex h-10 w-10 items-center justify-center">
              <div className="absolute inset-0 rounded-full border border-red-500/30" />
              <div className="absolute inset-0 animate-ping rounded-full border border-red-500/30" />
              <Skull className="h-5 w-5 text-red-400" />
            </div>
            <div className="font-mono text-base font-black uppercase tracking-[0.22em] text-red-400">
              Airframe Destroyed
            </div>
            {brLive?.respawnIn > 0 ? (
              <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.18em] text-cyan-300">
                Second drop in {brLive.respawnIn}s · {brLive.lives > 1 ? `${brLive.lives} lives` : 'last life'}
              </div>
            ) : (
              <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.18em] text-slate-400">
                Spectating {telemetry.spectator?.callsign ?? 'surviving pilot'}
              </div>
            )}
            <div className="my-3 grid grid-cols-2 gap-3 border-y border-slate-800/80 py-2">
              <div>
                <div className="hud-label">Pilots Alive</div>
                <div className="hud-num font-mono text-xl font-black text-cyan-300">
                  {brLive?.alive ?? 0}/{brLive?.total ?? 0}
                </div>
              </div>
              <div>
                <div className="hud-label">Your Kills</div>
                <div className="hud-num font-mono text-xl font-black text-red-300">
                  {brLive?.kills ?? combatState.kills}
                </div>
              </div>
            </div>
            <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-slate-500">
              {brLive?.respawnIn > 0
                ? 're-entry is free — fly the dive, hull comes back at 70%'
                : '← / → cycle pilots · match continues until one remains'}
            </div>
          </div>
        </div>
      )}

      {/* Respawn death screen */}
      {!brActive && combatState.isDead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-red-950/70 backdrop-blur-md">
          <div className="hud-panel hud-cut w-[min(420px,90vw)] border-red-500/30 p-8 text-center">
            <div className="relative mx-auto mb-5 flex h-16 w-16 items-center justify-center">
              <div className="absolute inset-0 rounded-full border border-red-500/30" />
              <div className="absolute inset-0 animate-ping rounded-full border border-red-500/30" />
              <Skull className="h-7 w-7 text-red-400" />
            </div>
            <div className="font-mono text-xl font-black uppercase tracking-[0.22em] text-red-400">
              Drone Destroyed
            </div>
            <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
              Signal lost — rebuilding airframe
            </div>

            <div className="my-5 flex items-end justify-center gap-2 border-y border-slate-800/80 py-4">
              <span className="hud-num font-mono text-4xl font-black leading-none text-cyan-300">
                {combatState.respawnCountdown}
              </span>
              <span className="mb-0.5 font-mono text-[10px] uppercase tracking-widest text-slate-500">
                sec to respawn
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 py-2">
                <div className="hud-label">Enemies Down</div>
                <div className="hud-num mt-0.5 font-mono text-lg font-bold text-red-300">
                  {combatState.kills}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 py-2">
                <div className="hud-label">Combat Score</div>
                <div className="hud-num mt-0.5 font-mono text-lg font-bold text-amber-300">
                  {combatState.score}
                </div>
              </div>
            </div>

            <div className="mt-5 font-mono text-[9px] uppercase tracking-[0.18em] text-slate-500">
              Respawning on landing pad
            </div>
          </div>
        </div>
      )}

      {isPhotoMode && (
        <>
          <div className="hud-panel absolute left-6 top-6 z-30 flex items-center gap-2 rounded-lg px-3 py-2">
            <Camera className="h-3.5 w-3.5 text-cyan-400" />
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-300">
              Photo Mode
            </span>
            <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">
              HUD hidden
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsPhotoMode(false)}
            className="absolute right-6 top-6 z-30 flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500 px-4 py-2 text-[10px] font-black uppercase tracking-[0.16em] text-gray-950 shadow-2xl transition-all hover:bg-cyan-400"
          >
            <Camera className="h-4 w-4" /> Exit Photo Mode
          </button>
        </>
      )}

      {!isPhotoMode && (
        <>
          {/* Cockpit viewport brackets: a fixed, low-contrast frame that makes
              the HUD read as one visor rather than four separate cards. */}
          <div className="pointer-events-none fixed inset-2 z-0">
            <span className="absolute left-0 top-0 h-8 w-8 border-l-2 border-t-2 border-cyan-400/30" />
            <span className="absolute right-0 top-0 h-8 w-8 border-r-2 border-t-2 border-cyan-400/30" />
            <span className="absolute bottom-0 left-0 h-8 w-8 border-b-2 border-l-2 border-cyan-400/30" />
            <span className="absolute bottom-0 right-0 h-8 w-8 border-b-2 border-r-2 border-cyan-400/30" />
            <span className="absolute left-1/2 top-0 h-px w-28 -translate-x-1/2 bg-gradient-to-r from-transparent via-cyan-300/30 to-transparent" />
            <span className="absolute bottom-0 left-1/2 h-px w-28 -translate-x-1/2 bg-gradient-to-r from-transparent via-cyan-300/25 to-transparent" />
          </div>

          {/* Central combat crosshair: segmented outer rings around the fixed
              boresight, with the hit marker inside the reticle. */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center">
            <div
              className={`relative flex h-24 w-24 items-center justify-center transition-transform duration-150 ${
                showHitMarker ? 'scale-110' : 'scale-100'
              }`}
            >
              <div className="absolute inset-0 rounded-full border border-cyan-400/25" />
              <div className="hud-reticle-ring absolute inset-1 rounded-full border border-dashed border-cyan-400/35" />
              <div className="absolute inset-[18px] rounded-full border border-cyan-300/20" />

              {/* Four bright arc segments outside the dashed ring. */}
              <div className="absolute inset-3 rounded-full border-t-2 border-cyan-300/45" />
              <div className="absolute inset-3 rotate-90 rounded-full border-t-2 border-cyan-300/45" />
              <div className="absolute inset-3 rotate-180 rounded-full border-t-2 border-cyan-300/45" />
              <div className="absolute inset-3 -rotate-90 rounded-full border-t-2 border-cyan-300/45" />

              {/* Corner brackets */}
              <div className="absolute left-0 top-0 h-3 w-3 border-l border-t border-cyan-400/60" />
              <div className="absolute right-0 top-0 h-3 w-3 border-r border-t border-cyan-400/60" />
              <div className="absolute bottom-0 left-0 h-3 w-3 border-b border-l border-cyan-400/60" />
              <div className="absolute bottom-0 right-0 h-3 w-3 border-b border-r border-cyan-400/60" />

              {/* Axis ticks */}
              <div className="absolute left-1/2 top-0 h-2.5 w-px -translate-x-1/2 bg-cyan-300/50" />
              <div className="absolute bottom-0 left-1/2 h-2.5 w-px -translate-x-1/2 bg-cyan-300/50" />
              <div className="absolute left-0 top-1/2 h-px w-2.5 -translate-y-1/2 bg-cyan-300/50" />
              <div className="absolute right-0 top-1/2 h-px w-2.5 -translate-y-1/2 bg-cyan-300/50" />

              {/* Reticle */}
              <div className="absolute h-1.5 w-1.5 rounded-full bg-cyan-200 shadow-[0_0_10px_#22d3ee]" />
              <div className="absolute h-px w-4 -translate-y-3 bg-cyan-400/70" />
              <div className="absolute h-px w-4 translate-y-3 bg-cyan-400/70" />
              <div className="absolute h-4 w-px -translate-x-3 bg-cyan-400/70" />
              <div className="absolute h-4 w-px translate-x-3 bg-cyan-400/70" />
              <div className="absolute -bottom-4 font-mono text-[7px] font-bold tracking-[0.34em] text-cyan-300/40">
                FCS
              </div>

              {/* Hit confirmation */}
              {showHitMarker && (
                <>
                  <div className="hud-hit-ring absolute inset-6 rounded-full border-2 border-red-400" />
                  <div className="absolute font-mono text-lg font-black text-red-400">✕</div>
                </>
              )}
            </div>
          </div>

          {/* Predictive pipper: the intercept point, not the target's body.
              Amber while acquiring, green once the 6° micro-gimbal can help. */}
          <LeadPipper frame={telemetry.leadFrame} mode={settings?.leadPipper ?? 'full'} />

          {/* Ammo counter beside the reticle, with the reload bar underneath. */}
          {!combatState.isDead && (
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-y-1/2 translate-x-[70px]">
              <div className="flex items-baseline gap-1 rounded border border-slate-700/60 bg-gray-950/60 px-2 py-1 font-mono">
                <span className={`text-lg font-black leading-none ${
                  combatState.isReloading ? 'text-amber-300' : 'text-cyan-200'
                }`}>
                  {combatState.ammo ?? 24}
                </span>
                <span className="text-[10px] font-bold text-slate-500">/ {combatState.maxAmmo ?? 24}</span>
              </div>
              {combatState.isReloading ? (
                <div className="mt-1 w-20">
                  <div className={`font-mono text-[8px] font-black tracking-[0.16em] ${
                    combatState.activeReloadReady ? 'text-emerald-300 animate-pulse' : 'text-amber-300'
                  }`}>
                    {combatState.activeReloadReady ? 'R · ACTIVE +15%' : 'RELOADING'}
                  </div>
                  <div className="relative mt-0.5 h-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${Math.round((combatState.reloadProgress ?? 0) * 100)}%` }}
                    />
                    <div className="absolute inset-y-0 left-[55%] w-[17%] border-x border-emerald-300/70 bg-emerald-300/15" />
                  </div>
                </div>
              ) : (
                <div className="mt-1 flex items-center gap-2 font-mono text-[8px] tracking-[0.16em] text-slate-600">
                  <span>R · RELOAD</span>
                  {(combatState.muzzleBonus ?? 1) > 1 && (
                    <span className="text-emerald-300">{Math.round(((combatState.muzzleBonus ?? 1) - 1) * 100)}% VEL</span>
                  )}
                </div>
              )}
              <div className="mt-1 flex items-center gap-1 font-mono text-[8px] tracking-[0.16em] text-slate-500">
                <span className={combatState.secondaryReady ? 'text-emerald-300' : 'text-slate-500'}>
                  Q · {combatState.secondaryMode ?? 'MICRO'}
                </span>
                <span className="flex gap-0.5">
                  {Array.from({ length: combatState.secondaryMax ?? 3 }).map((_, i) => (
                    <span
                      key={i}
                      className={`h-1.5 w-3 rounded-sm ${
                        i < (combatState.secondaryAmmo ?? 0) ? 'bg-orange-400' : 'bg-slate-700'
                      }`}
                    />
                  ))}
                </span>
                {(combatState.secondaryCount ?? 3) > 1 && (
                  <span className="text-[7px] text-slate-600">
                    {Array.from({ length: combatState.secondaryCount ?? 3 }, (_, i) => i + 1).join('·')}
                  </span>
                )}
              </div>
              {combatState.secondaryKind === 'micro' && (combatState.lockProgress ?? 1) < 1 && (
                <div className="mt-0.5 h-0.5 w-20 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-emerald-400"
                    style={{ width: `${Math.round((combatState.lockProgress ?? 0) * 100)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Proximity chevrons: velocity-path terrain/prop warning. The beep
              waits for the audio re-add; this readout is independent of it. */}
          {proximity && (
            <div
              className="pointer-events-none absolute left-1/2 top-[calc(50%+56px)] z-30 flex -translate-x-1/2 flex-col items-center gap-0.5"
              style={{ opacity: 0.45 + proximity.level * 0.55 }}
            >
              <div className={`flex items-center gap-2 font-mono text-base font-black ${proximityTone}`}>
                <span className={proximity.side <= 0 ? 'opacity-100' : 'opacity-25'}>««</span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                <span className={proximity.side >= 0 ? 'opacity-100' : 'opacity-25'}>»»</span>
              </div>
              <div className={`bg-gray-950/65 px-2 py-0.5 font-mono text-[9px] font-black uppercase tracking-[0.22em] ${proximityTone}`}>
                {proximity.kind} · {proximity.distance} m
              </div>
            </div>
          )}

          {/* Visor mode readout */}
          {visionMode > 0 && (
            <div className="pointer-events-none absolute left-1/2 top-24 z-20 -translate-x-1/2 rounded border border-emerald-400/40 bg-emerald-950/60 px-3 py-1 font-mono text-[10px] font-black tracking-[0.2em] text-emerald-300">
              {visionMode === 1 ? 'FLIR' : 'NVG'}
            </div>
          )}

          {/* Directional damage indicator */}
          {damageIndicator && (
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-30 h-[220px] w-[220px] -translate-x-1/2 -translate-y-1/2">
              {damageIndicator.angle === null ? (
                <div className="absolute inset-6 animate-pulse rounded-full border-2 border-red-500/70" />
              ) : (
                <svg
                  viewBox="0 0 220 220"
                  className="absolute inset-0 h-full w-full drop-shadow-[0_0_6px_#ef4444]"
                  style={{ transform: `rotate(${damageIndicator.angle}deg)` }}
                >
                  <path
                    d="M 77.2 19.8 A 96 96 0 0 1 142.8 19.8"
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth="7"
                    strokeLinecap="round"
                  />
                </svg>
              )}
              <div className="absolute left-1/2 top-[calc(50%+94px)] -translate-x-1/2 whitespace-nowrap rounded border border-red-500/30 bg-gray-950/70 px-2 py-0.5 font-mono text-[10px] font-black tracking-widest text-red-400">
                {getDamageSideLabel(damageIndicator.angle)} −{damageIndicator.amount}
              </div>
            </div>
          )}

          {/* Top center: compass tape */}
          <div className="hud-panel hud-cut absolute left-1/2 top-4 z-20 w-[340px] -translate-x-1/2 px-4 pb-1.5 pt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Navigation
                  className="h-3 w-3 text-cyan-400"
                  style={{ transform: `rotate(${telemetry.heading}deg)` }}
                />
                <span className="hud-label">Heading</span>
              </div>
              <div className="hud-num flex items-baseline gap-1.5 font-mono">
                <span className="text-sm font-black text-cyan-300">{headingLabel}°</span>
                <span className="text-[10px] font-bold tracking-widest text-slate-400">
                  {getCardinal(heading)}
                </span>
              </div>
            </div>

            <div
              className="relative mt-1 h-8 overflow-hidden"
              style={{
                maskImage: 'linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)',
                WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)',
              }}
            >
              {compassTicks.map((tick) => (
                <div
                  key={tick.key}
                  className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
                  style={{ left: `calc(50% + ${tick.offset}px)` }}
                >
                  <div
                    className={
                      tick.isMajor
                        ? 'h-2.5 w-px bg-cyan-400/70'
                        : 'h-1.5 w-px bg-slate-600'
                    }
                  />
                  {tick.label && (
                    <span
                      className={`mt-1 font-mono text-[10px] font-bold leading-none ${
                        tick.norm === 0 ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    >
                      {tick.label}
                    </span>
                  )}
                </div>
              ))}

              <div className="absolute left-1/2 top-0 h-2.5 w-0 -translate-x-1/2 border-x-[4px] border-t-[5px] border-x-transparent border-t-amber-400" />
              <div className="absolute bottom-0 left-1/2 top-0 w-px -translate-x-1/2 bg-cyan-400/30" />
            </div>
          </div>

          {/* Radio comms: directly below the compass tape, above the reticle. */}
          <RadioCommsBox queue={radio} />

          {/* Left: command / loadout */}
          <div className="hud-panel hud-cut absolute left-4 top-4 z-10 w-[300px] overflow-hidden">
            <div className="flex items-center justify-between px-3.5 pt-3">
              <div className="flex items-center gap-2">
                <Swords className="h-4 w-4 text-amber-300" />
                <span className="font-mono text-[11px] font-black tracking-[0.2em] text-amber-200">
                  <span className="mr-1 text-amber-400/60">//</span>COMMAND
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span className="flex items-center gap-1 rounded border border-slate-700/60 bg-slate-800/50 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-300">
                  <MapPin className="h-2.5 w-2.5 text-cyan-400" />
                  {selectedMap.name}
                </span>
                <button
                  type="button"
                  onClick={onPause}
                  title="Pause mission"
                  aria-label="Pause mission"
                  className="flex items-center justify-center rounded border border-slate-700/60 bg-slate-800/50 p-1 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
                >
                  <Pause className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-3 divide-x divide-slate-800/70 border-y border-slate-800/70 bg-slate-950/30">
              <StatBlock icon={Skull} label="Kills" value={combatState.kills} valueClass="text-red-300" />
              <StatBlock icon={Award} label="Score" value={combatState.score} valueClass="text-amber-300" />
              <StatBlock icon={Radar} label="Hostiles" value={hostiles} valueClass="text-cyan-300" />
            </div>

            <div className="mx-3 mt-2 space-y-1 rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-1.5">
              <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-wider">
                <span className={brActive ? 'font-bold text-cyan-300' : 'text-slate-400'}>
                  {brActive ? 'Battle Royale' : mode === 'endless' ? 'Endless' : 'Campaign'}
                </span>
                <span className="flex items-center gap-1 font-bold text-amber-300">
                  <Cog className="h-2.5 w-2.5" />
                  {scrap.toLocaleString()}
                </span>
              </div>
              {campaign && (
                <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-wider">
                  <span className="font-bold text-cyan-300">
                    {campaign.endless ? 'Survival' : `Level ${campaign.level}`}
                  </span>
                  <span className="text-slate-400">
                    Wave {campaign.wave}
                    {campaign.waveCount ? `/${campaign.waveCount}` : ''}
                  </span>
                  <span className="text-slate-300">{campaign.remaining} left</span>
                  <span
                    data-mission-timer
                    className="hud-num font-bold text-cyan-200"
                    title="Mission time"
                  >
                    {formatMissionTime(telemetry.missionTime)}
                  </span>
                </div>
              )}
              {campaign?.boss && (
                <div className="space-y-0.5 border-t border-amber-500/25 pt-1">
                  <div className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-wider">
                    <span className="flex min-w-0 items-center gap-1 font-bold text-amber-300">
                      <Skull className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate" title={bossLabel}>
                        {bossLabel}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 ${
                        campaign.boss.enraged ? 'font-bold text-red-400' : 'text-slate-400'
                      }`}
                    >
                      {campaign.boss.enraged
                        ? 'Enraged'
                        : `${Math.round((campaign.boss.health / Math.max(1, campaign.boss.maxHealth)) * 100)}%`}
                    </span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-[width] duration-150 ${
                        campaign.boss.enraged ? 'bg-red-500' : 'bg-amber-400'
                      }`}
                      style={{
                        width: `${Math.max(0, Math.min(100, (campaign.boss.health / Math.max(1, campaign.boss.maxHealth)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              {campaign?.phase === 'WAVE_CLEAR' && (
                <div className="pt-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-cyan-300">
                  Wave clear — next wave inbound
                </div>
              )}
              {campaign?.phase === 'EXTRACT' && (
                <div className="pt-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-emerald-300">
                  Beacon armed — land on the pad
                </div>
              )}
              {combatState.ability?.name && (
                <div className="flex items-center justify-between gap-2 border-t border-slate-800/70 pt-1">
                  <span
                    className={`truncate font-mono text-[9px] font-bold uppercase tracking-wider ${
                      combatState.ability.active
                        ? 'text-emerald-300'
                        : combatState.ability.ready
                          ? 'text-cyan-300'
                          : 'text-slate-500'
                    }`}
                  >
                    {combatState.ability.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 font-mono text-[8px] uppercase tracking-wider text-slate-400">
                    <span className="rounded border border-slate-700 bg-slate-900 px-1 py-px font-bold text-slate-200">
                      F
                    </span>
                    {combatState.ability.active
                      ? 'active'
                      : combatState.ability.ready
                        ? 'ready'
                        : `${Math.ceil(combatState.ability.cooldownLeft)}s`}
                  </span>
                </div>
              )}
              <div className="h-0.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-[width] duration-150 ${
                    combatState.ability?.active ? 'bg-emerald-400' : 'bg-cyan-400/80'
                  }`}
                  style={{
                    width: `${Math.round((combatState.ability?.active ? 1 : (combatState.ability?.charge ?? 1)) * 100)}%`,
                  }}
                />
              </div>
            </div>

            <div className="p-3">
              <div className="grid grid-cols-[1fr_2.25rem] gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowFullMap((prev) => !prev)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                    showFullMap
                      ? 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                  {showFullMap ? 'Close Map' : 'Tactical Map'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsPhotoMode(true)}
                  title="Cinematic camera (hide HUD)"
                  aria-label="Enter cinematic camera mode"
                  className="flex items-center justify-center rounded-lg border border-slate-700/70 bg-slate-800/50 text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
                >
                  <Camera className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Full tactical arena map */}
          {showFullMap &&
            createPortal(
              <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-gray-950/70 p-4 backdrop-blur-md">
                <div className="hud-panel hud-cut pointer-events-auto relative flex w-[min(680px,94vw)] flex-col overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-800/80 bg-gradient-to-r from-cyan-950/50 to-blue-950/40 px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                      <span className="font-mono text-[11px] font-black uppercase tracking-[0.18em] text-cyan-300">
                        Arena Overview
                      </span>
                      <span className="font-mono text-[9px] uppercase tracking-widest text-slate-400">
                        {selectedMap.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFullMap(false)}
                      className="rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-red-300 transition-colors hover:bg-red-500 hover:text-white"
                    >
                      Close
                    </button>
                  </div>

                  <div className="relative p-4">
                    <div className="relative mx-auto aspect-square w-full max-w-[460px] overflow-hidden rounded-lg border border-cyan-500/20 bg-slate-950/50">
                      <div
                        className="pointer-events-none absolute inset-0"
                        style={{
                          backgroundImage:
                            'linear-gradient(to right, rgba(34,211,238,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.07) 1px, transparent 1px)',
                          backgroundSize: '12.5% 12.5%',
                        }}
                      />

                      {/* Range rings */}
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="aspect-square w-1/3 rounded-full border border-cyan-500/15" />
                        <div className="absolute aspect-square w-2/3 rounded-full border border-cyan-500/10" />
                        <div className="absolute aspect-square w-full rounded-full border border-cyan-500/5" />
                      </div>

                      {/* Ion ring */}
                      {brActive && brZoneCenter && brZonePercent > 0 && (
                        <div
                          className="pointer-events-none absolute z-[9] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cyan-400/80 shadow-[0_0_18px_rgba(34,211,238,0.35)]"
                          style={{
                            left: brZoneCenter.left,
                            top: brZoneCenter.top,
                            width: `${brZonePercent}%`,
                            height: `${brZonePercent}%`,
                          }}
                          title="Safe ion ring"
                        />
                      )}

                      {/* Corner brackets */}
                      <div className="pointer-events-none absolute left-1 top-1 h-3 w-3 border-l border-t border-cyan-400/50" />
                      <div className="pointer-events-none absolute right-1 top-1 h-3 w-3 border-r border-t border-cyan-400/50" />
                      <div className="pointer-events-none absolute bottom-1 left-1 h-3 w-3 border-b border-l border-cyan-400/50" />
                      <div className="pointer-events-none absolute bottom-1 right-1 h-3 w-3 border-b border-r border-cyan-400/50" />

                      {/* Compass */}
                      <span className="pointer-events-none absolute left-1/2 top-1 -translate-x-1/2 font-mono text-[9px] font-bold text-amber-300">N</span>
                      <span className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 font-mono text-[9px] font-bold text-cyan-500/70">S</span>
                      <span className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 font-mono text-[9px] font-bold text-cyan-500/70">E</span>
                      <span className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 font-mono text-[9px] font-bold text-cyan-500/70">W</span>

                      {/* Landing pad */}
                      {(() => {
                        const padPos = toMapPercent(landingPadPos.x, landingPadPos.z);
                        return (
                          <div
                            className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
                            style={{ left: padPos.left, top: padPos.top }}
                            title="Landing Pad"
                          >
                            <div className="h-3.5 w-3.5 rounded-full border-2 border-cyan-400 bg-cyan-500/20 shadow-[0_0_8px_rgba(34,211,238,0.6)]" />
                            <span className="absolute left-full top-1/2 ml-1 -translate-y-1/2 whitespace-nowrap font-mono text-[8px] font-bold text-cyan-300/80">PAD</span>
                          </div>
                        );
                      })()}

                      {/* Hostiles */}
                      {combatState.radarEnemies?.map((enemy, i) => {
                        const pos = toMapPercent(enemy.x, enemy.z);
                        return (
                          <div
                            key={i}
                            className={`absolute z-10 -translate-x-1/2 -translate-y-1/2 animate-pulse rounded-full border ${
                              enemy.boss
                                ? 'h-4 w-4 border-amber-200 bg-amber-400 shadow-[0_0_10px_#f59e0b]'
                                : 'h-2.5 w-2.5 border-red-300 bg-red-500 shadow-[0_0_8px_#ef4444]'
                            }`}
                            style={{ left: pos.left, top: pos.top }}
                            title={enemy.boss ? 'Dreadnought' : 'Hostile Drone'}
                          />
                        );
                      })}

                      {/* Player */}
                      <div
                        className="absolute z-20 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: playerMapPos.left, top: playerMapPos.top }}
                        title="Your drone"
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className="h-4 w-4 fill-cyan-400 drop-shadow-[0_0_6px_#38bdf8]"
                          style={{ transform: `rotate(${telemetry.heading}deg)` }}
                        >
                          <polygon points="12,2 22,22 12,17 2,22" />
                        </svg>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800/80 bg-black/40 px-4 py-2 font-mono text-[9px] uppercase tracking-wider text-slate-300">
                    <span><span className="font-bold text-cyan-400">●</span> You</span>
                    <span><span className="font-bold text-red-500">●</span> Hostile</span>
                    <span><span className="font-bold text-cyan-300">◎</span> Landing Pad</span>
                    <span className="ml-auto text-slate-500">
                      Range {Math.round(arenaRadius)} m
                    </span>
                  </div>
                </div>
              </div>,
              document.body
            )}

          {/* Right: flight systems */}
          <div className="hud-panel hud-cut absolute right-4 top-4 z-10 w-[268px] p-3.5">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
              <span className="flex items-center gap-1.5 font-mono text-[10px] font-black uppercase tracking-[0.16em] text-amber-200">
                <Crosshair className="h-3.5 w-3.5 text-amber-300" />
                <span className="text-amber-400/60">//</span>Flight Systems
              </span>
              <span className="rounded border border-slate-700/70 bg-slate-800/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-300">
                {cameraMode}
              </span>
            </div>

            {/* Hull integrity */}
            <div className="mt-2.5 rounded-lg border border-slate-800/70 bg-slate-950/50 p-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400">
                  <Shield className={`h-3 w-3 ${hullPercent > 25 ? 'text-cyan-400' : 'text-red-400'}`} />
                  Hull Integrity
                </span>
                <span className={`hud-num font-mono text-xs font-black ${hullText}`}>
                  {hullPercent}%
                </span>
              </div>
              <div className="relative mt-1.5 h-2.5 overflow-hidden rounded-sm bg-slate-800/80">
                <div
                  className={`h-full transition-[width] duration-150 ${hullTone}`}
                  style={{ width: `${hullPercent}%` }}
                />
                <div className="absolute inset-0 flex">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <div key={i} className="flex-1 border-r border-slate-950/60 last:border-r-0" />
                  ))}
                </div>
              </div>
              <div className="mt-1 flex justify-between font-mono text-[9px] text-slate-500">
                <span className="hud-num">
                  {Math.round(combatState.health)} / {Math.round(combatState.maxHealth)}
                </span>
                <span>{hullPercent <= 25 ? 'CRITICAL' : hullPercent <= 55 ? 'DAMAGED' : 'NOMINAL'}</span>
              </div>
              {combatState.maxShield > 0 && (
                <div className="mt-1.5">
                  <div className="flex items-center justify-between font-mono text-[8px] uppercase tracking-wider text-slate-500">
                    <span className="flex items-center gap-1">
                      <Shield className="h-2.5 w-2.5 text-sky-400" /> Shields
                    </span>
                    <span className="hud-num text-sky-300">{shieldPercent}%</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-sm bg-slate-800/80">
                    <div
                      className="h-full bg-sky-400 transition-[width] duration-150"
                      style={{ width: `${shieldPercent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Telemetry */}
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              <Metric
                icon={Compass}
                label="Alt"
                value={telemetry.altitude}
                unit="m"
                tone={TONE_ALT}
                percent={(altitude / 150) * 100}
              />
              <Metric
                icon={Zap}
                label="Spd"
                value={telemetry.speed}
                unit="m/s"
                tone={TONE_SPD}
                percent={(speed / 45) * 100}
              />
              <Metric
                icon={BatteryCharging}
                label="Thr"
                value={telemetry.throttle}
                unit="%"
                tone={TONE_THR}
                percent={throttle}
              />
            </div>

            {/* Afterburner: 3 s burst, 12 s recharge. Cyan when ready,
                amber while refilling, red while nearly empty. */}
            <div className="mt-2 rounded-md border border-slate-800/70 bg-slate-950/40 px-2.5 py-1.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  <Zap className="h-3 w-3 text-cyan-400" /> Afterburner
                </span>
                <span className={`font-mono text-[8px] font-bold tracking-wider ${
                  boostReady ? 'text-cyan-300' : 'text-amber-300'
                }`}>
                  {boostReady ? 'READY' : 'RECHARGE'}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-[width] duration-100 ${
                    boostReady
                      ? 'bg-cyan-400'
                      : boostGauge < 0.3
                        ? 'animate-pulse bg-red-500'
                        : 'animate-pulse bg-amber-400'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, boostGauge * 100))}%` }}
                />
              </div>
            </div>

            {/* Thermal updraft: the world column is lifting the airframe, so
                throttle is not doing the work. */}
            {telemetry.updraft > 0.05 && (
              <div className="mt-2 flex items-center justify-between rounded-md border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-cyan-300">
                  <Wind className="h-3 w-3" /> Thermal Updraft
                </span>
                <span className="font-mono text-[8px] font-bold tracking-wider text-cyan-200">
                  +{Math.round((telemetry.updraft ?? 0) * 12)} m/s
                </span>
              </div>
            )}

            {/* Flight status */}
            <div className="mt-2 flex items-center justify-between rounded-md border border-slate-800/70 bg-slate-950/40 px-2.5 py-1.5">
              <span className="flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">
                <Activity className="h-3 w-3 text-cyan-400" /> Systems
              </span>
              <span
                title="G · auto-level / acro"
                className={`rounded border px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wider ${
                  telemetry.stabilized === false
                    ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                    : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                }`}
              >
                {telemetry.stabilized === false ? 'ACRO' : 'STAB'}
              </span>
            </div>
          </div>

          {/* Bottom right: proximity radar */}
          <div className="hud-panel hud-cut absolute bottom-4 right-4 z-10 p-2.5">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 font-mono text-[9px] font-black uppercase tracking-[0.18em] text-cyan-300">
                <Radar className="h-3 w-3" /> Radar
              </span>
              <span
                className={`hud-num font-mono text-[9px] font-bold ${
                  radarJammed ? 'text-amber-300' : 'text-slate-400'
                }`}
              >
                {radarJammed ? `JAMMED · ${radarRange} m` : `${radarRange} m`}
              </span>
            </div>

            <div
              className="relative overflow-hidden rounded-full border border-cyan-500/35 bg-slate-950/80 shadow-inner"
              style={{ width: RADAR_SIZE, height: RADAR_SIZE }}
            >
              {/* Range rings + axes */}
              <div className="absolute inset-0 rounded-full border border-cyan-500/10" style={{ margin: 18 }} />
              <div className="absolute inset-0 rounded-full border border-cyan-500/10" style={{ margin: 40 }} />
              <div className="absolute left-0 right-0 top-1/2 h-px bg-slate-800/70" />
              <div className="absolute bottom-0 left-1/2 top-0 w-px bg-slate-800/70" />

              {/* Sweep */}
              <div className="radar-sweep absolute inset-0 rounded-full" />

              {/* Landing pad pip */}
              {isOnRadar(padCoord) && (
                <div
                  className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-400 bg-cyan-500/40"
                  style={{ left: padCoord.x, top: padCoord.y }}
                  title="Landing Pad"
                />
              )}

              {/* Relay masts: cyan diamonds, on the disc or pinned to the rim */}
              {(telemetry.relays ?? []).map((relay, i) => {
                const coord = getRadarCoords(relay.x, relay.z);
                const visible = isOnRadar(coord);
                const rim = toRadarRim(coord);
                return (
                  <div
                    key={`relay-${i}`}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 rotate-45 border border-cyan-300 bg-cyan-400/70 ${
                      visible ? 'h-2 w-2' : 'h-1.5 w-1.5 opacity-75'
                    }`}
                    style={{ left: visible ? coord.x : rim.x, top: visible ? coord.y : rim.y }}
                    title="Relay mast · skim for 1.5 s to slice"
                  />
                );
              })}

              {/* Hostile pips */}
              {radarContacts.map(({ enemy, coord, visible }, i) => {
                if (!visible) return null;
                return (
                  <div key={i}>
                    <div
                      className={`absolute -translate-x-1/2 -translate-y-1/2 animate-pulse rounded-full border ${
                        enemy.boss
                          ? 'h-4 w-4 border-amber-200 bg-amber-400 shadow-md shadow-amber-500'
                          : 'h-2.5 w-2.5 border-red-300 bg-red-500 shadow-md shadow-red-500'
                      }`}
                      style={{ left: coord.x, top: coord.y }}
                      title={enemy.boss ? 'Dreadnought' : enemy.pinging ? 'Inertial blip · stationary hull' : 'Hostile Drone'}
                    />
                    {enemy.pinging && (
                      <div
                        className="absolute h-7 w-7 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border border-cyan-300/80"
                        style={{ left: coord.x, top: coord.y }}
                      />
                    )}
                  </div>
                );
              })}

              {/* Long-range threat arrows on the rim */}
              {offRadarContacts.map(({ enemy, coord }, i) => {
                const rim = toRadarRim(coord);
                return (
                  <div
                    key={`far-${i}`}
                    className="absolute"
                    style={{
                      left: rim.x,
                      top: rim.y,
                      transform: `translate(-50%, -50%) rotate(${rim.angle + 90}deg)`,
                    }}
                    title={`${enemy.boss ? 'Dreadnought' : 'Hostile'} beyond radar`}
                  >
                    <svg
                      viewBox="0 0 12 12"
                      className={`h-3 w-3 drop-shadow-[0_0_4px_rgba(239,68,68,0.9)] ${
                        enemy.boss ? 'fill-amber-300' : 'fill-red-500'
                      }`}
                    >
                      <polygon points="6,0 12,11 6,8 0,11" />
                    </svg>
                  </div>
                );
              })}

              {/* Player icon: heading-up points forward, north-up rotates. */}
              <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center">
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4 fill-cyan-400 drop-shadow-[0_0_6px_#38bdf8]"
                  style={radarMode === 'north' ? { transform: `rotate(${heading}deg)` } : undefined}
                >
                  <polygon points="12,2 22,22 12,17 2,22" />
                </svg>
              </div>

              <span className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 font-mono text-[8px] font-bold tracking-widest text-slate-600">
                {radarMode === 'north' ? 'N-UP' : 'FWD'}
              </span>
            </div>

            {radarJammed && (
              <div className="mt-1.5 rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-center font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-amber-300">
                Signal jammed · aim assist offline
              </div>
            )}

            <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] uppercase tracking-wider">
              <span className={onRadarContacts > 0 ? 'text-red-400' : 'text-slate-500'}>
                {onRadarContacts} contact{onRadarContacts === 1 ? '' : 's'}
                {offRadarContacts.length > 0 && (
                  <span className="text-amber-300"> +{offRadarContacts.length} far</span>
                )}
              </span>
              <span className="flex items-center gap-1 text-slate-500">
                <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" /> Pad
              </span>
            </div>
          </div>

          {/* Bottom center: compact keybind strip */}
          <div className="hud-panel hud-cut absolute bottom-4 left-1/2 z-10 hidden -translate-x-1/2 items-center px-1.5 py-2 xl:flex">
            {keybindStrip.map(([key, label]) => (
              <div
                key={key}
                className="flex items-center gap-1 whitespace-nowrap border-l border-slate-800/80 px-2.5 first:border-l-0"
              >
                <kbd className="rounded border border-slate-700/80 bg-slate-900/80 px-1.5 py-0.5 font-mono text-[9px] font-bold text-cyan-300">
                  {key}
                </kbd>
                <span className="font-mono text-[8px] font-bold uppercase tracking-[0.12em] text-slate-500">
                  {label}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {settings?.diagnostics && telemetry.diagnostics && (
        <div className="pointer-events-none absolute bottom-20 right-4 z-30 rounded-md border border-emerald-500/25 bg-slate-950/80 px-2.5 py-2 font-mono text-[9px] uppercase tracking-wider text-emerald-300 shadow-lg backdrop-blur-sm">
          <div className="mb-1 text-[8px] font-black tracking-[0.2em] text-emerald-400">// Diagnostics</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-slate-400">
            <span>FPS <b className="text-emerald-300">{telemetry.diagnostics.fps}</b></span>
            <span>Frame <b className="text-emerald-300">{telemetry.diagnostics.frameTime} ms</b></span>
            <span>Draws <b className="text-emerald-300">{telemetry.diagnostics.drawCalls}</b></span>
            <span>Tris <b className="text-emerald-300">{telemetry.diagnostics.triangles}</b></span>
            <span className="col-span-2">Colliders <b className="text-emerald-300">{telemetry.diagnostics.colliders}</b></span>
          </div>
        </div>
      )}
    </div>
  );
}
