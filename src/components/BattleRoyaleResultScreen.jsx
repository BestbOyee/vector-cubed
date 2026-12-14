import React, { useEffect } from 'react';
import { Cog, Radio, RotateCcw, Skull, Trophy, Users } from 'lucide-react';

function formatRunTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function Stat({ icon: Icon, label, value, tone }) {
  return (
    <div className="rounded-lg border border-slate-800/70 bg-slate-950/50 px-3 py-2.5">
      <div className="flex items-center gap-1.5">
        <Icon className={`h-3 w-3 ${tone}`} />
        <span className="font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-slate-500">
          {label}
        </span>
      </div>
      <div className={`hud-num mt-1 font-mono text-lg font-black leading-none ${tone}`}>{value}</div>
    </div>
  );
}

export default function BattleRoyaleResultScreen({ result, mapName, onCommand }) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Escape') {
        event.preventDefault();
        onCommand();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCommand]);

  if (!result) return null;
  const won = Boolean(result.won);
  const placement = Math.max(1, result.placement || result.total || 1);
  // Duo Survival shares this screen: same room, same payout table, but the run
  // is scored on waves and drones instead of placement.
  const coop = Boolean(result.coop);
  const waves = result.waves ?? 0;
  const wave = result.wave ?? 0;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/95 px-4 py-8 backdrop-blur-md">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className={`absolute inset-0 opacity-40 ${
            won
              ? 'bg-[radial-gradient(ellipse_at_center,_rgba(16,185,129,0.2),_transparent_65%)]'
              : 'bg-[radial-gradient(ellipse_at_center,_rgba(239,68,68,0.17),_transparent_65%)]'
          }`}
        />
        <div
          className="absolute inset-0 opacity-[0.18]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(34,211,238,0.25) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.25) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
          }}
        />
      </div>

      <div className="hud-panel hud-cut relative w-[min(560px,94vw)] overflow-hidden">
        <div
          className={`flex items-center justify-between border-b px-5 py-2.5 ${
            won ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-red-500/30 bg-red-500/10'
          }`}
        >
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.28em] text-slate-400">
            <span className="mr-1 text-cyan-400/70">//</span>{coop ? 'Duo Survival' : 'Sky Collapse'}
          </span>
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400">
            Room {result.roomCode || '—'}
          </span>
        </div>

        <div className="px-6 pb-6 pt-7 text-center">
          <div className="relative mx-auto mb-4 flex h-16 w-16 items-center justify-center">
            <span className={`absolute inset-0 rounded-full border ${won ? 'border-emerald-400/40' : 'border-red-400/40'}`} />
            <span className={`absolute inset-2 rounded-full ${won ? 'bg-emerald-500/10' : 'bg-red-500/10'}`} />
            {won ? <Trophy className="h-7 w-7 text-emerald-300" /> : <Skull className="h-7 w-7 text-red-400" />}
          </div>

          <div className={`font-mono text-2xl font-black uppercase tracking-[0.2em] ${won ? 'text-emerald-300' : 'text-red-400'}`}>
            {coop ? (won ? 'Waves Cleared' : 'Team Wiped') : won ? 'Apex Predator' : 'Airframe Lost'}
          </div>
          <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
            {coop
              ? `${mapName} · Wave ${wave}/${waves || '—'} · ${result.hostilesDown ?? 0} drones down`
              : `${mapName} · Placed #${placement} of ${result.total || '—'}`}
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2">
            {coop ? (
              <Stat icon={Users} label="Waves" value={`${wave}/${waves || '—'}`} tone={won ? 'text-emerald-300' : 'text-cyan-300'} />
            ) : (
              <Stat icon={Users} label="Placement" value={`#${placement}`} tone={won ? 'text-emerald-300' : 'text-cyan-300'} />
            )}
            <Stat
              icon={Radio}
              label={coop ? 'Drone kills' : 'Kills'}
              value={result.kills ?? 0}
              tone="text-red-300"
            />
            <Stat icon={Cog} label="Payout" value={`+${result.reward ?? 0}`} tone="text-amber-300" />
          </div>

          <div className="mt-3 space-y-1 rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2 font-mono text-[9px] uppercase tracking-wider">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">{coop ? 'Wave bonus' : 'Placement bonus'}</span>
              <span className="hud-num text-amber-200">
                +{coop ? result.waveBonus ?? 0 : result.placementBonus ?? result.reward ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">
                {coop ? 'Drone kills' : 'Kill bonus'} ({result.kills ?? 0} × 25)
              </span>
              <span className="hud-num text-amber-200">+{result.killBonus ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">{coop ? 'Clear bonus' : 'No-storm bonus'}</span>
              <span className={`hud-num ${coop ? (result.clearBonus ? 'text-emerald-300' : 'text-slate-600') : result.stormBonus ? 'text-emerald-300' : 'text-slate-600'}`}>
                +{coop ? result.clearBonus ?? 0 : result.stormBonus ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-800/80 pt-1">
              <span className="text-slate-400">Total salvage</span>
              <span className="hud-num text-sm font-black text-amber-300">{result.reward ?? 0}</span>
            </div>
          </div>

          {result.weapon && (
            <div className="mt-3 space-y-1 rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2 font-mono text-[9px] uppercase tracking-wider">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Final rig</span>
                <span className="min-w-0 truncate text-right font-bold text-cyan-200">{result.weapon}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Modules</span>
                <span className="min-w-0 truncate text-right font-bold text-slate-200">{result.moduleLabel}</span>
              </div>
            </div>
          )}

          <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2 font-mono text-[9px] uppercase tracking-wider">
            <span className="text-slate-500">Match time</span>
            <span className="hud-num font-bold text-cyan-200">{formatRunTime(result.time)}</span>
            <span className="text-slate-500">{coop ? 'Wing' : 'Winner'}</span>
            <span className={`min-w-0 truncate font-bold ${won ? 'text-emerald-300' : 'text-slate-200'}`}>
              {coop ? (result.callsigns ?? []).join(' · ') : result.winnerCallsign}
            </span>
          </div>

          {result.titleUnlocked && (
            <div className="mt-3 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 font-mono text-[8px] font-bold uppercase tracking-[0.18em] text-amber-200">
              Title unlocked · {result.titleUnlocked}
            </div>
          )}

          <button
            type="button"
            onClick={onCommand}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-3 font-mono text-xs font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400"
          >
            <RotateCcw className="h-4 w-4" /> Back to the room
          </button>
          <div className="mt-3 font-mono text-[8px] uppercase tracking-[0.18em] text-slate-600">
            Enter or Esc · room {result.roomCode || '—'} stays open · host launches the next drop
          </div>
        </div>
      </div>
    </div>
  );
}
