import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  dailyDateKey,
  dailyEntry,
  dailyPlan,
  markDailyAttempt,
  recordDailyResult,
} from '../game/dailyChallenge';
import { fetchDailyBoard, startDailyAttempt, submitDailyRun } from '../services/dailyBoard';
import { isLoggedIn } from '../services/auth';

/**
 * Daily challenge state: today's plan, the local attempt gate and the server
 * board.
 *
 * The local gate is authoritative for the run (it works with the server
 * offline and for guests); the server row is authoritative for the board and
 * for a second device, where the local slot has no entry yet. Both are checked
 * before a launch, in that order.
 */
export function useDailyChallenge({ authUser = null, devMode = false } = {}) {
  const [dateKey, setDateKey] = useState(() => dailyDateKey());
  const [entry, setEntry] = useState(() => dailyEntry(dailyDateKey()));
  const [board, setBoard] = useState([]);
  const [selfRow, setSelfRow] = useState(null);
  const [boardStatus, setBoardStatus] = useState('idle');
  const [submitStatus, setSubmitStatus] = useState('idle');

  const plan = useMemo(() => dailyPlan(dateKey), [dateKey]);
  const used = Boolean(entry) || Boolean(selfRow);
  const best = entry?.result ?? null;

  const refresh = useCallback(async () => {
    const key = dailyDateKey();
    setDateKey(key);
    setEntry(dailyEntry(key));
    // DEV is a local-only account, so it never calls the board.
    if (!isLoggedIn() || devMode) {
      setBoard([]);
      setSelfRow(null);
      setBoardStatus('local');
      return;
    }
    setBoardStatus('loading');
    try {
      const data = await fetchDailyBoard(key);
      setBoard(data.board);
      setSelfRow(data.self);
      setBoardStatus('ready');
      // A row on the server means the day is spent here too: mirror it into
      // the local gate so a second device or a cleared profile still obeys.
      if (data.self && !dailyEntry(key)) {
        markDailyAttempt(key, dailyPlan(key));
        setEntry(dailyEntry(key));
      }
    } catch {
      setBoard([]);
      setBoardStatus('offline');
    }
  }, [devMode]);

  useEffect(() => {
    refresh();
  }, [refresh, authUser]);

  // A tab left open across UTC midnight must pick up the new day's arena
  // without a reload.
  useEffect(() => {
    const timer = setInterval(() => {
      if (dailyDateKey() !== dateKey) refresh();
    }, 60_000);
    return () => clearInterval(timer);
  }, [dateKey, refresh]);

  /**
   * Reserve today's attempt. Returns `{ ok: false, error }` when the day is
   * already spent, so the caller can toast and stay on the menu.
   */
  const start = useCallback(async () => {
    const key = dailyDateKey();
    if (dailyEntry(key)) return { ok: false, error: 'DAILY_USED' };
    if (isLoggedIn() && !devMode) {
      try {
        await startDailyAttempt(key);
      } catch (error) {
        if (error?.code === 'DAILY_USED') {
          if (!dailyEntry(key)) {
            markDailyAttempt(key, dailyPlan(key));
            setEntry(dailyEntry(key));
          }
          return { ok: false, error: 'DAILY_USED' };
        }
        // Offline or expired token: the local gate still runs the attempt.
      }
    }
    markDailyAttempt(key, dailyPlan(key));
    setEntry(dailyEntry(key));
    setDateKey(key);
    return { ok: true };
  }, [devMode]);

  /** Record the finished run locally, then post it when signed in. */
  const submit = useCallback(
    async ({ dateKey: resultDay, time, kills, cleared, telemetry } = {}) => {
      const key = resultDay || dailyDateKey();
      const saved = recordDailyResult(key, { time, kills, cleared });
      if (key === dailyDateKey()) setEntry(dailyEntry(key));
      if (!isLoggedIn() || devMode) {
        setSubmitStatus('local');
        return { status: 'local', rank: null, best: saved };
      }
      try {
        const data = await submitDailyRun(key, { time, kills, cleared, telemetry });
        setSubmitStatus('posted');
        refresh();
        return { status: 'posted', rank: data?.rank ?? null, best: saved };
      } catch (error) {
        setSubmitStatus(error?.code || 'error');
        return { status: error?.code || 'error', rank: null, best: saved };
      }
    },
    [devMode, refresh]
  );

  return {
    dateKey,
    plan,
    entry,
    best,
    used,
    board,
    selfRow,
    boardStatus,
    submitStatus,
    refresh,
    start,
    submit,
  };
}
