import React from 'react';
import { Home, Play, RotateCcw, Wrench } from 'lucide-react';
import { LEVELS_PER_MAP } from '../game/CampaignRun';

/**
 * In-flight pause menu. This is the only place a Resume action exists: the
 * home screen is a base route, not an overlay on a paused simulation.
 */
export default function PauseMenu({
  mapName,
  mode,
  level,
  devMode = false,
  isBattleRoyale = false,
  onOpenDevTools,
  onResume,
  onRestart,
  onAbandon,
}) {
  const mission = isBattleRoyale
    ? 'Sky Collapse · Battle Royale'
    : mode === 'endless'
      ? 'Endless survival'
      : `Campaign · Level ${level}/${LEVELS_PER_MAP}`;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/70 px-4 backdrop-blur-sm">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-cyan-500/30 bg-slate-950/95 shadow-[0_0_60px_rgba(34,211,238,0.12)]">
        <div className="border-b border-slate-800 px-6 py-5 text-center">
          <div className="font-mono text-[9px] font-bold uppercase tracking-[0.34em] text-cyan-400">
            Mission suspended
          </div>
          <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-100">Paused</h2>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">
            {mapName} · {mission}
          </p>
        </div>

        <div className="space-y-2 p-4">
          <button
            type="button"
            onClick={onResume}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 py-3 font-mono text-xs font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400"
          >
            <Play className="h-4 w-4" /> Resume
          </button>
          {!isBattleRoyale && (
            <button
              type="button"
              onClick={onRestart}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 py-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-300 transition-colors hover:border-cyan-500/40 hover:bg-slate-900"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Restart mission
            </button>
          )}
          {devMode && (
            <button
              type="button"
              onClick={onOpenDevTools}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 py-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-200 transition-colors hover:border-amber-300/60 hover:bg-amber-400/10"
            >
              <Wrench className="h-3.5 w-3.5" /> Dev tools
            </button>
          )}
          <button
            type="button"
            onClick={onAbandon}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 py-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500 transition-colors hover:border-red-500/30 hover:text-red-300"
          >
            <Home className="h-3.5 w-3.5" /> {isBattleRoyale ? 'Leave match' : 'Abandon to home'}
          </button>
        </div>

        <div className="border-t border-slate-800 px-6 py-3 text-center font-mono text-[9px] uppercase tracking-wider text-slate-600">
          Esc to resume · run clock frozen
        </div>
      </div>
    </div>
  );
}
