import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Crosshair, Play, X } from 'lucide-react';
import { chapterFor } from '../../game/narrative/campaignChapters';
import { characterFor } from '../../game/narrative/characters';
import { LEVELS_PER_MAP } from '../../game/CampaignRun';
import CharacterEmblem from './CharacterEmblem';

const THREAT_TONE = {
  LOW: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300',
  GUARDED: 'border-cyan-400/40 bg-cyan-400/10 text-cyan-300',
  ELEVATED: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
  HIGH: 'border-orange-400/40 bg-orange-400/10 text-orange-300',
  SEVERE: 'border-red-400/40 bg-red-400/10 text-red-300',
  EXTREME: 'border-rose-400/40 bg-rose-400/10 text-rose-300',
  TERMINAL: 'border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-300',
};

/**
 * Pre-mission tactical dossier. Opens from the deploy tab (level picker and the
 * primary launch button) and only resolves data from the narrative modules —
 * it never starts a run itself, and the deploy handler still owns the world
 * teardown/build. Escape and a backdrop click abort.
 */
export default function MissionBriefing({ map, level, perks = [], perk = '', onSelectPerk, onDeploy, onAbort }) {
  const chapter = chapterFor(map.id);
  const speaker = chapter ? characterFor(chapter.briefing.speaker) : null;
  const threatTone = chapter ? THREAT_TONE[chapter.threat] ?? THREAT_TONE.GUARDED : '';

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.code !== 'Escape') return;
      event.preventDefault();
      onAbort();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onAbort]);

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onAbort();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pre-mission tactical briefing"
        className="hud-panel hud-cut hud-scroll max-h-[90vh] w-full max-w-2xl overflow-y-auto"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-800/80 bg-gradient-to-r from-cyan-950/40 to-slate-950/20 px-4 py-3">
          <div className="min-w-0">
            <div className="font-mono text-[9px] font-bold uppercase tracking-[0.26em] text-cyan-400">
              // Pre-Mission Dossier
            </div>
            <h2 className="mt-1 truncate text-lg font-black tracking-tight text-slate-100">
              {chapter?.label ?? map.name}
            </h2>
            <div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-slate-400">
              {map.name} · Level {level} / {LEVELS_PER_MAP}
            </div>
          </div>
          {chapter && (
            <span
              className={`shrink-0 rounded-md border px-2 py-1 font-mono text-[9px] font-black uppercase tracking-[0.16em] ${threatTone}`}
            >
              Threat {chapter.threat}
            </span>
          )}
        </header>

        <div className="space-y-3 p-4">
          {chapter ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <section className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                  <div className="flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-cyan-300">
                    <Crosshair className="h-3 w-3" /> Objective
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                    {chapter.objective}
                  </p>
                </section>
                <section className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                  <div className="flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-amber-300">
                    <AlertTriangle className="h-3 w-3" /> Environment
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                    {chapter.hazards}
                  </p>
                </section>
              </div>

              {speaker && (
                <section
                  className="rounded-lg border bg-slate-950/40 p-3"
                  style={{ borderColor: `${speaker.accent}66` }}
                >
                  <div className="flex items-center gap-2.5">
                    <CharacterEmblem id={speaker.id} size={28} />
                    <div className="min-w-0">
                      <div
                        className="truncate font-mono text-[9px] font-bold uppercase tracking-[0.16em]"
                        style={{ color: speaker.color }}
                      >
                        {speaker.tag}
                      </div>
                      <div className="truncate font-mono text-[9px] uppercase tracking-[0.12em] text-slate-500">
                        {speaker.name} · {speaker.role}
                      </div>
                    </div>
                    <span className="ml-auto shrink-0 rounded border border-slate-700 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-slate-400">
                      Mission Brief
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
                    {chapter.briefing.text}
                  </p>
                </section>
              )}

              <section className="flex items-center gap-3 rounded-lg border border-amber-500/25 bg-amber-500/[0.04] p-3">
                <CharacterEmblem id="AEGIS" size={30} />
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[8px] font-bold uppercase tracking-[0.18em] text-amber-400/80">
                    Dreadnought Target · Level {LEVELS_PER_MAP}
                  </div>
                  <div className="truncate font-mono text-[12px] font-bold text-amber-200">
                    {chapter.boss.label}
                  </div>
                  <div className="truncate font-mono text-[9px] uppercase tracking-[0.12em] text-slate-500">
                    {chapter.boss.role}
                  </div>
                </div>
                <span className="shrink-0 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-amber-300">
                  Aegis Fleet
                </span>
              </section>
            </>
          ) : (
            <p className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-[11px] leading-relaxed text-slate-400">
              No tactical dossier is filed for this sector. Deploy when ready.
            </p>
          )}

          {perks.length > 0 && (
            <section className="rounded-lg border border-cyan-500/25 bg-cyan-500/[0.05] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-cyan-300">
                  Mission perk · pick one
                </span>
                <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-slate-500">
                  This run only
                </span>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {perks.map((option) => {
                  const active = (perk || perks[0]?.id) === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => onSelectPerk?.(option.id)}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-cyan-400/70 bg-cyan-500/15'
                          : 'border-slate-700 bg-slate-950/60 hover:border-slate-600'
                      }`}
                    >
                      <div
                        className={`font-mono text-[10px] font-black uppercase tracking-wider ${
                          active ? 'text-cyan-200' : 'text-slate-300'
                        }`}
                      >
                        {option.name}
                      </div>
                      <div className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-500">
                        {option.detail}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-slate-800/80 bg-black/30 px-4 py-3">
          <button
            type="button"
            onClick={onAbort}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/60 px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-slate-300 transition-colors hover:border-red-500/40 hover:text-red-300"
          >
            <X className="h-3.5 w-3.5" /> Abort
          </button>
          <button
            type="button"
            onClick={onDeploy}
            className="flex items-center gap-2 rounded-lg bg-cyan-500 px-5 py-2.5 font-mono text-[10px] font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400"
          >
            <Play className="h-3.5 w-3.5" /> Deploy
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
