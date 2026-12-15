import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Cog, Gauge, MapPin, Shield, Skull, Timer, Wrench, X, Zap } from 'lucide-react';

const TIME_SCALES = [0.5, 1, 2];
const LEVELS = [1, 2, 3, 4, 5];

/**
 * Local-only DEV tools. It is rendered at App level so the same panel can open
 * from the home menu and from the pause overlay; it never mounts a world.
 */
export default function DevPanel({
  open,
  onClose,
  invulnerable,
  timeScale,
  onToggleInvulnerable,
  onTimeScale,
  onTopUpScrap,
  onSkipWave,
  onSpawnBoss,
  onTeleport,
  onLevelJump,
  freeCamera = false,
  onToggleFreeCamera,
  canControlMission = false,
  scrap = 0,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.code !== 'Escape') return;
      // Close the panel without also resuming the paused mission through the
      // shell's global Escape handler.
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md">
      <div className="hud-panel hud-cut w-[min(520px,94vw)] overflow-hidden border-amber-400/40">
        <div className="flex items-center justify-between border-b border-amber-400/20 bg-amber-400/5 px-5 py-3">
          <div>
            <div className="flex items-center gap-2 font-mono text-[10px] font-black uppercase tracking-[0.24em] text-amber-300">
              <Wrench className="h-4 w-4" /> Dev tools
            </div>
            <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.16em] text-slate-500">
              Local session · no cloud save
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dev tools"
            className="rounded border border-slate-700 bg-slate-900/70 p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <section>
            <div className="hud-label flex items-center gap-1.5">
              <Shield className="h-3 w-3" /> Survivability
            </div>
            <button
              type="button"
              onClick={onToggleInvulnerable}
              className={`mt-2 flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
                invulnerable
                  ? 'border-emerald-400/50 bg-emerald-400/10'
                  : 'border-slate-700 bg-slate-950/60 hover:border-slate-600'
              }`}
            >
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-200">
                Invulnerability
              </span>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[9px] font-black uppercase tracking-wider ${
                  invulnerable ? 'bg-emerald-400 text-gray-950' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {invulnerable ? 'On' : 'Off'}
              </span>
            </button>
            <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
              Blocks bolts, collisions, hazards and zone damage; the next update applies it.
            </p>
          </section>

          <section>
            <div className="hud-label flex items-center gap-1.5">
              <Timer className="h-3 w-3" /> Simulation speed
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              {TIME_SCALES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => onTimeScale(value)}
                  className={`rounded-lg border py-2 font-mono text-[10px] font-black uppercase tracking-wider transition-colors ${
                    timeScale === value
                      ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
                      : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  {value}×
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
              Scales physics, combat, timers and comms together; rendering stays full rate.
            </p>
          </section>

          <section>
            <div className="hud-label flex items-center gap-1.5">
              <Gauge className="h-3 w-3" /> Test actions
            </div>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
              <button
                type="button"
                onClick={onTopUpScrap}
                className="flex flex-col items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-400/5 px-2 py-3 font-mono text-[9px] font-bold uppercase tracking-wider text-amber-200 transition-colors hover:border-amber-300/60 hover:bg-amber-400/10"
              >
                <Cog className="h-4 w-4" /> Top up Scrap
              </button>
              <button
                type="button"
                onClick={onSkipWave}
                disabled={!canControlMission}
                className="flex flex-col items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-3 font-mono text-[9px] font-bold uppercase tracking-wider text-slate-300 transition-colors hover:border-cyan-400/40 hover:bg-cyan-400/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Zap className="h-4 w-4" /> Skip wave
              </button>
              <button
                type="button"
                onClick={onSpawnBoss}
                disabled={!canControlMission}
                className="flex flex-col items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-3 font-mono text-[9px] font-bold uppercase tracking-wider text-slate-300 transition-colors hover:border-red-400/40 hover:bg-red-400/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Skull className="h-4 w-4" /> Spawn boss
              </button>
            </div>
            <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
              {canControlMission
                ? 'Skip wave clears the current squad; spawn boss summons a Dreadnought.'
                : 'Start or resume a mission to use the mission controls.'}
            </p>
          </section>

          <section>
            <div className="hud-label flex items-center gap-1.5">
              <MapPin className="h-3 w-3" /> Mission
            </div>
            <div className="mt-2 grid grid-cols-5 gap-1.5">
              {LEVELS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => onLevelJump?.(value)}
                  className="rounded-lg border border-slate-700 bg-slate-950/60 py-2 font-mono text-[10px] font-black uppercase tracking-wider text-slate-300 transition-colors hover:border-cyan-400/50 hover:bg-cyan-400/10 hover:text-cyan-200"
                >
                  {value}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
              Starts the campaign at that level of the selected arena.
            </p>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={onTeleport}
                disabled={!canControlMission}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-2.5 font-mono text-[9px] font-bold uppercase tracking-wider text-slate-300 transition-colors hover:border-cyan-400/40 hover:bg-cyan-400/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <MapPin className="h-4 w-4" /> Go to beacon
              </button>
              <button
                type="button"
                onClick={onToggleFreeCamera}
                disabled={!canControlMission}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                  freeCamera
                    ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
                    : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-cyan-400/40 hover:bg-cyan-400/5'
                }`}
              >
                <Camera className="h-4 w-4" /> Free camera
              </button>
            </div>
            <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
              {canControlMission
                ? 'Go to beacon drops you on the pad once it is armed; free camera orbits your airframe.'
                : 'Start a mission to use beacon drop and free camera.'}
            </p>
          </section>

          <div className="flex items-center justify-between border-t border-slate-800 pt-3 font-mono text-[8px] uppercase tracking-[0.14em] text-slate-600">
            <span>Wallet · {scrap.toLocaleString()}</span>
            <span>DEV / DEV</span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
