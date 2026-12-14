import React, { useEffect, useState } from 'react';
import gsap from 'gsap';
import {
  ChevronRight,
  Clock,
  Cog,
  Crosshair,
  Flame,
  Ghost,
  Heart,
  Home,
  RotateCcw,
  Skull,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { LEVELS_PER_MAP } from '../game/CampaignRun';
import { perkById } from '../game/perks';

function formatRunTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function ResultStat({ icon: Icon, label, value, tone }) {
  return (
    <div className="rounded-lg border border-slate-800/70 bg-slate-950/50 px-3 py-2.5">
      <div className="flex items-center gap-1.5">
        <Icon className={`h-3 w-3 ${tone}`} />
        <span className="font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-slate-500">
          {label}
        </span>
      </div>
      <div className={`hud-num mt-1 font-mono text-lg font-black leading-none ${tone}`}>
        {value}
      </div>
    </div>
  );
}

/**
 * End-of-run screen. A finished (or failed) mission leaves the flight sim and
 * lands here instead of dropping back onto the deploy overlay, so the result
 * is the focus and the next action is one click away.
 */
export default function LevelResultScreen({ result, mapName, onNext, onRetry, onCommand }) {
  const canNext = Boolean(result?.nextLevel);
  // Scrap counts up instead of appearing at full value: the reward is the
  // payoff of the run, so it gets a beat of its own.
  const [scrapShown, setScrapShown] = useState(0);

  useEffect(() => {
    const reward = Number(result?.reward) || 0;
    if (reward <= 0) {
      setScrapShown(0);
      return undefined;
    }
    const counter = { value: 0 };
    const tween = gsap.to(counter, {
      value: reward,
      duration: 1.1,
      ease: 'power2.out',
      onUpdate: () => setScrapShown(Math.round(counter.value)),
    });
    return () => tween.kill();
  }, [result?.reward]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        event.preventDefault();
        if (canNext) onNext();
        else onCommand();
      } else if (event.code === 'Escape') {
        onCommand();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canNext, onNext, onCommand]);

  if (!result) return null;

  const cleared = result.status === 'COMPLETE';
  const finalLevel = result.level >= LEVELS_PER_MAP;
  const daily = result.daily ?? null;
  const race = Boolean(result.race);
  const telemetry = result.telemetry ?? null;
  const accuracy = telemetry ? Math.round((Number(telemetry.accuracy) || 0) * 100) : 0;
  const title = race
    ? 'Course Complete'
    : result.endless
      ? 'Survival Over'
      : cleared
        ? finalLevel
          ? 'Arena Secured'
          : 'Level Complete'
        : 'Mission Failed';
  const subtitle = race
    ? `Time trial · ${mapName}`
    : daily
    ? `Daily challenge · ${mapName} L${result.level}`
    : result.endless
      ? `Survival · ${mapName}`
      : `Level ${result.level} of ${LEVELS_PER_MAP} · ${mapName}`;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/95 px-4 py-8 backdrop-blur-md">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className={`absolute inset-0 opacity-40 ${
            cleared
              ? 'bg-[radial-gradient(ellipse_at_center,_rgba(16,185,129,0.18),_transparent_65%)]'
              : 'bg-[radial-gradient(ellipse_at_center,_rgba(239,68,68,0.18),_transparent_65%)]'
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
            cleared
              ? 'border-emerald-500/30 bg-emerald-500/10'
              : 'border-red-500/30 bg-red-500/10'
          }`}
        >
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.28em] text-slate-400">
            <span className="mr-1 text-cyan-400/70">//</span>Vector³
          </span>
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400">
            {race ? 'Time trial' : result.endless ? 'Debrief' : `Mission L${result.level}`}
          </span>
        </div>

        <div className="px-6 pb-6 pt-7 text-center">
          <div className="relative mx-auto mb-4 flex h-16 w-16 items-center justify-center">
            <span
              className={`absolute inset-0 rounded-full border ${
                cleared ? 'border-emerald-400/40' : 'border-red-400/40'
              }`}
            />
            <span
              className={`absolute inset-2 rounded-full ${
                cleared ? 'bg-emerald-500/10' : 'bg-red-500/10'
              }`}
            />
            {cleared ? (
              <Trophy className="h-7 w-7 text-emerald-300" />
            ) : (
              <Skull className="h-7 w-7 text-red-400" />
            )}
          </div>

          <div
            className={`font-mono text-2xl font-black uppercase tracking-[0.2em] ${
              cleared ? 'text-emerald-300' : 'text-red-400'
            }`}
          >
            {title}
          </div>
          <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
            {subtitle}
          </div>

          {result.isRecord && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider text-amber-300">
              <Trophy className="h-3 w-3" /> New best
            </div>
          )}

          <div className="mt-5 grid grid-cols-3 gap-2">
            <ResultStat
              icon={Clock}
              label="Time"
              value={formatRunTime(result.time)}
              tone="text-cyan-300"
            />
            {race ? (
              <ResultStat
                icon={Target}
                label="Gates"
                value={`${result.gates ?? 0}/${result.gateTotal ?? 0}`}
                tone="text-red-300"
              />
            ) : (
              <ResultStat
                icon={Crosshair}
                label="Kills"
                value={result.kills}
                tone="text-red-300"
              />
            )}
            <ResultStat
              icon={Cog}
              label="Payout"
              value={cleared ? `+${result.reward}` : '+0'}
              tone={cleared ? 'text-amber-300' : 'text-slate-500'}
            />
          </div>

          {telemetry && (
            <div className="mt-2 grid grid-cols-3 gap-2">
              <ResultStat
                icon={Target}
                label="Accuracy"
                value={`${accuracy}%`}
                tone="text-emerald-300"
              />
              <ResultStat
                icon={Flame}
                label="Damage out"
                value={telemetry.damageDealt.toLocaleString()}
                tone="text-amber-300"
              />
              <ResultStat
                icon={Heart}
                label="Damage in"
                value={telemetry.damageTaken.toLocaleString()}
                tone="text-rose-300"
              />
            </div>
          )}

          {telemetry && (
            <div className="mt-1.5 font-mono text-[9px] uppercase tracking-wider text-slate-500">
              {telemetry.hits}/{telemetry.shots} shots landed · best hit {telemetry.biggestHit} ·{' '}
              {telemetry.collisions} collisions · {telemetry.dps} dps
            </div>
          )}

          {daily && (
            <div className="mt-3 rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 font-mono text-[9px] uppercase tracking-wider text-cyan-200">
              Daily {daily.dateKey} · {daily.mapName} L{daily.level}
              {result.dailyRank ? ` · rank #${result.dailyRank}` : ''}
              {result.dailySync === 'posted'
                ? ' · posted'
                : result.dailySync === 'local'
                  ? ' · local only'
                  : result.dailySync === 'DAILY_SUBMITTED'
                    ? ' · already posted'
                    : ''}
            </div>
          )}

          {result.ghostSaved && (
            <div className="mt-2 flex items-center justify-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-cyan-300">
              <Ghost className="h-3 w-3" /> Ghost saved · race it on the next run
            </div>
          )}

          {result.perk && (
            <div className="mt-2 font-mono text-[9px] uppercase tracking-wider text-cyan-300">
              Perk · {perkById(result.perk)?.name ?? result.perk}
            </div>
          )}

          {result.endless && result.wave > 0 && (
            <div className="mt-2 font-mono text-[9px] uppercase tracking-wider text-slate-500">
              Reached wave {result.wave}
            </div>
          )}

          {result.best && (
            <div className="mt-3 font-mono text-[9px] uppercase tracking-wider text-slate-500">
              Best {formatRunTime(result.best.time)} ·{' '}
              {race ? `${result.best.gates ?? result.gateTotal ?? 0} gates` : `${result.best.kills} kills`}
            </div>
          )}

          {cleared && !race && !result.endless && !finalLevel && (
            <div className="mt-3 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2 font-mono text-[9px] uppercase tracking-wider text-cyan-300">
              Level {result.nextLevel} unlocked · {scrapShown.toLocaleString()} Scrap banked
            </div>
          )}

          <div className="mt-6 flex flex-col gap-2">
            {canNext ? (
              <button
                type="button"
                onClick={onNext}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-3 font-mono text-xs font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400"
              >
                Next level <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onCommand}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-3 font-mono text-xs font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400"
              >
                <Home className="h-4 w-4" /> Return to command
              </button>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onRetry}
                disabled={Boolean(daily)}
                title={daily ? 'The daily challenge allows one attempt per day' : undefined}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-200 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600 disabled:hover:bg-transparent"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {daily
                  ? 'One attempt only'
                  : race
                    ? 'Run the course again'
                    : result.endless
                      ? 'Retry survival'
                      : 'Retry level'}
              </button>
              <button
                type="button"
                onClick={onCommand}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 px-3 py-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" /> Command
              </button>
            </div>
          </div>

          <div className="mt-3 font-mono text-[8px] uppercase tracking-[0.18em] text-slate-600">
            Enter · {canNext ? 'next level' : 'command'} &nbsp; Esc · command
          </div>
        </div>
      </div>
    </div>
  );
}
