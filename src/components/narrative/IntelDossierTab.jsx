import React from 'react';
import { Lock, Radio } from 'lucide-react';
import { ACT_LABELS, CHAPTERS, chapterFor } from '../../game/narrative/campaignChapters';
import { CHARACTERS } from '../../game/narrative/characters';
import {
  CHARACTER_DOSSIERS,
  INTERCEPTS,
  intelProgress,
  isArenaBossCleared,
  isArenaCleared,
  isDossierUnlocked,
} from '../../game/narrative/lore';
import CharacterEmblem from './CharacterEmblem';

function SectionHeading({ title, count, total }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="hud-label">{title}</h3>
      <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
        {count} / {total} recovered
      </span>
    </div>
  );
}

/**
 * INTEL tab: campaign debriefs, personnel dossiers and intercepted traffic.
 * Every unlock is derived from `profile.campaign`, which is already persisted
 * in localStorage, so there is no second save to migrate or keep in sync.
 */
export default function IntelDossierTab({ profile, maps }) {
  const progress = intelProgress(profile);
  const mapNameById = new Map(maps.map((map) => [map.id, map.name]));

  return (
    <div className="mt-5 space-y-6">
      <section className="flex flex-col gap-4 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.05] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-md">
          <div className="font-mono text-[9px] font-black uppercase tracking-[0.26em] text-cyan-400">
            // Field Intelligence
          </div>
          <h2 className="mt-1 text-lg font-black tracking-tight text-slate-100">Intel Archive</h2>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            Debriefs, personnel files and intercepted transmissions recovered by the carrier.
            Clearing an operation decrypts its debrief and its signal traffic.
          </p>
        </div>
        <div className="grid shrink-0 grid-cols-3 gap-2 text-center">
          {[
            ['Ops', progress.cleared, progress.operations],
            ['Files', progress.dossiers, progress.characters],
            ['Signals', progress.intercepts, progress.interceptTotal],
          ].map(([label, value, total]) => (
            <div key={label} className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="hud-num text-base font-black text-cyan-300">
                {value}
                <span className="text-[10px] text-slate-600">/{total}</span>
              </div>
              <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-slate-500">
                {label}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <SectionHeading
          title="Campaign Operations"
          count={progress.cleared}
          total={progress.operations}
        />
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          {CHAPTERS.map((chapter) => {
            const cleared = isArenaCleared(profile, chapter.id);
            const bossDown = isArenaBossCleared(profile, chapter.id);
            const status = bossDown ? 'DREADNOUGHT DOWN' : cleared ? 'CLEARED' : 'NO DEBRIEF';
            return (
              <article
                key={chapter.id}
                className={`rounded-lg border p-3 ${
                  cleared
                    ? 'border-cyan-500/25 bg-cyan-500/[0.04]'
                    : 'border-slate-800 bg-slate-950/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div
                      className={`font-mono text-[8px] uppercase tracking-[0.16em] ${
                        cleared ? 'text-cyan-400' : 'text-slate-600'
                      }`}
                    >
                      {String(chapter.order).padStart(2, '0')} ·{' '}
                      {mapNameById.get(chapter.id) ?? chapter.id}
                    </div>
                    <div
                      className={`truncate text-[12px] font-bold ${
                        cleared ? 'text-slate-100' : 'text-slate-500'
                      }`}
                    >
                      {chapter.label}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[7px] font-black uppercase tracking-[0.12em] ${
                      bossDown
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        : cleared
                          ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                          : 'border-slate-800 bg-slate-900/60 text-slate-600'
                    }`}
                  >
                    {status}
                  </span>
                </div>
                <div className="mt-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-slate-500">
                  {ACT_LABELS[chapter.act]} · {chapter.threat}
                </div>
                <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.1em]">
                  {cleared ? (
                    <span className="text-amber-200/80">{chapter.boss.label}</span>
                  ) : (
                    <span className="text-slate-600">Level 5 target profile sealed</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section>
        <SectionHeading
          title="Personnel Dossiers"
          count={progress.dossiers}
          total={progress.characters}
        />
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          {Object.values(CHARACTERS).map((character) => {
            const dossier = CHARACTER_DOSSIERS[character.id];
            const unlocked = isDossierUnlocked(profile, character.id);
            const unlockChapter = dossier?.unlockMapId
              ? chapterFor(dossier.unlockMapId)
              : null;
            return (
              <article
                key={character.id}
                className={`rounded-lg border p-3 ${
                  unlocked
                    ? 'bg-slate-950/40'
                    : 'border-slate-800 bg-slate-950/30 opacity-70'
                }`}
                style={unlocked ? { borderColor: `${character.accent}66` } : undefined}
              >
                <div className="flex items-center gap-2.5">
                  {unlocked ? (
                    <CharacterEmblem id={character.id} size={30} />
                  ) : (
                    <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded border border-slate-800 bg-slate-900/60">
                      <Lock className="h-3.5 w-3.5 text-slate-600" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div
                      className={`truncate text-[12px] font-bold ${
                        unlocked ? 'text-slate-100' : 'text-slate-500'
                      }`}
                    >
                      {unlocked ? character.name : 'Dossier Sealed'}
                    </div>
                    <div className="truncate font-mono text-[8px] uppercase tracking-[0.12em] text-slate-500">
                      {unlocked ? `${character.role} · ${character.faction}` : character.tag}
                    </div>
                  </div>
                </div>
                {unlocked ? (
                  <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
                    {dossier?.bio}
                  </p>
                ) : (
                  <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
                    Clear {unlockChapter?.label ?? 'this operation'} to decrypt this personnel file.
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section>
        <SectionHeading
          title="Intercepted Transmissions"
          count={progress.intercepts}
          total={progress.interceptTotal}
        />
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          {INTERCEPTS.map((entry) => {
            const unlocked = isArenaCleared(profile, entry.mapId);
            const chapter = chapterFor(entry.mapId);
            return (
              <article
                key={entry.mapId}
                className={`rounded-lg border-l-2 border-y border-r border-y-slate-800 border-r-slate-800 bg-slate-950/40 p-3 ${
                  unlocked ? 'border-l-cyan-500/70' : 'border-l-slate-800 opacity-70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.14em] text-cyan-400/80">
                    <Radio className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">
                      {unlocked ? entry.source : mapNameById.get(entry.mapId) ?? entry.mapId}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[8px] uppercase tracking-[0.12em] text-slate-600">
                    {chapter?.order ? String(chapter.order).padStart(2, '0') : '--'}
                  </span>
                </div>
                {unlocked ? (
                  <>
                    <div className="mt-1 font-mono text-[9px] font-bold uppercase tracking-[0.1em] text-slate-200">
                      {entry.title}
                    </div>
                    <p className="mt-1 text-[10px] leading-relaxed text-slate-400">{entry.text}</p>
                  </>
                ) : (
                  <>
                    <div className="mt-1 font-mono text-[9px] font-bold uppercase tracking-[0.1em] text-slate-600">
                      Signal Encrypted
                    </div>
                    <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                      Clear {chapter?.label ?? 'this operation'} to decrypt the intercept.
                    </p>
                  </>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
