/**
 * Campaign run: a level is a fixed number of waves, then an extraction.
 *
 * Lifecycle: BRIEFING → ACTIVE (wave 1..n) → WAVE_CLEAR (short breather) →
 * EXTRACT (beacon armed, land on it) → COMPLETE, or FAILED when the player
 * runs out of hulls. Wave logic lives here, never inside `CombatManager.update`
 * — the manager only knows how to spawn and count hostiles.
 */
export const LEVELS_PER_MAP = 5;

const PHASE = {
  BRIEFING: 'BRIEFING',
  ACTIVE: 'ACTIVE',
  WAVE_CLEAR: 'WAVE_CLEAR',
  EXTRACT: 'EXTRACT',
  COMPLETE: 'COMPLETE',
  FAILED: 'FAILED',
};

export { PHASE as RUN_PHASES };

export function levelPlan(level) {
  const clamped = Math.min(LEVELS_PER_MAP, Math.max(1, Math.round(level)));
  const waves = clamped >= 4 ? 3 : 2;
  // 3, 3, 4, 4, 5 hostiles per wave across the five levels.
  const size = Math.min(5, 2 + Math.ceil(clamped / 2));
  const health = Math.round(60 * (1 + (clamped - 1) * 0.22));
  const speed = Math.min(1.45, 1 + (clamped - 1) * 0.1);
  const difficulty = 1 + (clamped - 1) * 0.16;
  // The last level of every arena ends in a boss duel instead of a final
  // squad: the last wave is one Dreadnought. Its clear bounty is paid with the
  // level reward so the result card already reflects the boss kill.
  const boss = clamped === LEVELS_PER_MAP;
  const bossBonus = boss ? 300 : 0;
  // Scrap pays 1,500 for the tutorial-level clear up to 2,500 for a boss clear.
  const reward = [1500, 1800, 2000, 2200, 2200][clamped - 1] + bossBonus;
  const quota = boss ? (waves - 1) * size + 1 : waves * size;
  return {
    level: clamped,
    waves,
    size,
    health,
    speed,
    difficulty,
    boss,
    bossHealth: boss ? 900 : 0,
    bossBonus,
    quota,
    reward,
  };
}

export class CampaignRun {
  constructor(combat, { level = 1, endless = false, onEvent = null } = {}) {
    this.combat = combat;
    this.endless = endless;
    this.plan = levelPlan(level);
    this.onEvent = onEvent;
    this.phase = PHASE.BRIEFING;
    this.wave = 0;
    this.timer = 0;
    this.waveAge = 0;
    // Wall-clock run time, accumulated by `update`; the result card and the
    // profile's best-run records read it.
    this.elapsed = 0;
    this.startKills = combat.kills;
    // Boss phase flags: `bossSnapshot()` cannot tell "not spawned yet" from
    // "destroyed", so the narrative events are edge-detected here.
    this.bossAlive = false;
    this.bossEnraged = false;
  }

  start() {
    const { combat } = this;
    combat.autoRespawn = false;
    combat.setDifficulty(this.plan.difficulty);
    combat.clearEnemies();
    this.phase = PHASE.ACTIVE;
    this.wave = 1;
    this.waveAge = 0;
    this.elapsed = 0;
    this.startKills = combat.kills;
    this.bossAlive = false;
    this.bossEnraged = false;
    this._spawnWave();
  }

  /** Hostiles destroyed by this run, not the session's lifetime count. */
  get kills() {
    return Math.max(0, this.combat.kills - this.startKills);
  }

  /** DEV tools: clear the live wave and let the normal phase machine advance. */
  skipWave() {
    if (this.phase !== PHASE.ACTIVE) return false;
    this.combat.clearEnemies();
    // Bypass the 0.8 s spawn-grace window; the next update transitions to
    // WAVE_CLEAR or EXTRACT through the existing code.
    this.waveAge = 1;
    return true;
  }

  /** DEV tools: summon a Dreadnought immediately, using the real boss spawn. */
  spawnBossNow() {
    if (this.phase !== PHASE.ACTIVE) return false;
    this.combat.spawnBoss({
      health: this.plan.boss ? this.plan.bossHealth : 900,
      speed: this.plan.speed,
    });
    this.bossAlive = true;
    this.bossEnraged = false;
    this.onEvent?.({ type: 'bossSpawn', plan: this.plan });
    return true;
  }

  // Endless rolls its own curve: waves keep coming, growing every other wave,
  // while campaign difficulty is fixed for the level up front.
  _waveStats() {
    if (!this.endless) {
      return {
        size: this.plan.size,
        health: this.plan.health,
        speed: this.plan.speed,
        difficulty: this.plan.difficulty,
      };
    }
    const n = this.wave;
    return {
      size: Math.min(6, 2 + Math.ceil(n / 2)),
      health: Math.round(60 * (1 + (n - 1) * 0.12)),
      speed: Math.min(1.6, 1 + (n - 1) * 0.05),
      difficulty: 1 + (n - 1) * 0.08,
    };
  }

  _spawnWave() {
    const stats = this._waveStats();
    this.combat.setDifficulty(stats.difficulty);
    if (!this.endless && this.plan.boss && this.wave >= this.plan.waves) {
      this.combat.spawnBoss({
        health: this.plan.bossHealth,
        speed: this.plan.speed,
      });
      this.bossAlive = true;
      this.bossEnraged = false;
      this.onEvent?.({ type: 'bossSpawn', plan: this.plan });
    } else {
      this.combat.spawnWave(stats.size, {
        health: stats.health,
        speed: stats.speed,
      });
    }
    this.waveAge = 0;
  }

  update(delta, playerPos, groundHeightAt) {
    this.elapsed += delta;
    if (this.phase === PHASE.ACTIVE) {
      this.waveAge += delta;
      // Boss edges: enrage at 50 % hull, defeat when its snapshot clears.
      if (this.bossAlive) {
        const boss = this.combat.bossSnapshot();
        if (!boss) {
          this.bossAlive = false;
          this.onEvent?.({ type: 'bossDefeated', plan: this.plan });
        } else if (boss.enraged && !this.bossEnraged) {
          this.bossEnraged = true;
          this.onEvent?.({ type: 'bossEnrage', plan: this.plan });
        }
      }
      // Grace window so a spawn-in-progress frame is not read as a clear.
      if (this.waveAge > 0.8 && this.combat.liveEnemyCount() === 0) {
        if (!this.endless && this.wave >= this.plan.waves) {
          this.phase = PHASE.EXTRACT;
          // A normal final squad still gets its breather beats before the
          // beacon lines; a boss level uses the boss-defeated script instead.
          if (!this.plan.boss) {
            this.onEvent?.({
              type: 'waveClear',
              wave: this.wave,
              waveCount: this.plan.waves,
              plan: this.plan,
            });
          }
          this.onEvent?.({ type: 'extract', plan: this.plan });
        } else {
          this.phase = PHASE.WAVE_CLEAR;
          this.timer = this.endless ? 1.6 : 1.8;
          this.onEvent?.({
            type: 'waveClear',
            wave: this.wave,
            waveCount: this.endless ? 0 : this.plan.waves,
            plan: this.plan,
          });
        }
      }
      return;
    }

    if (this.phase === PHASE.WAVE_CLEAR) {
      this.timer -= delta;
      if (this.timer <= 0) {
        this.wave += 1;
        this.phase = PHASE.ACTIVE;
        this._spawnWave();
      }
      return;
    }

    if (this.phase === PHASE.EXTRACT) {
      // The pad is at the origin. Touching down inside 8 m with the skids
      // under 9 m above local ground completes the run.
      const distance = Math.hypot(playerPos.x, playerPos.z);
      const altitude = playerPos.y - groundHeightAt(playerPos.x, playerPos.z);
      if (distance < 8 && altitude < 9) this.complete();
    }
  }

  complete() {
    if (this.phase === PHASE.COMPLETE || this.phase === PHASE.FAILED) return;
    this.phase = PHASE.COMPLETE;
    this.combat.clearEnemies();
    this.onEvent?.({
      type: 'complete',
      plan: this.plan,
      elapsed: this.elapsed,
      kills: this.kills,
      wave: this.wave,
    });
  }

  fail() {
    if (this.phase === PHASE.COMPLETE || this.phase === PHASE.FAILED) return;
    this.phase = PHASE.FAILED;
    this.combat.clearEnemies();
    this.onEvent?.({
      type: 'failed',
      plan: this.plan,
      elapsed: this.elapsed,
      kills: this.kills,
      wave: this.wave,
    });
  }

  get armed() {
    return this.phase === PHASE.EXTRACT;
  }

  snapshot() {
    return {
      phase: this.phase,
      level: this.plan.level,
      endless: this.endless,
      wave: this.wave,
      waveCount: this.endless ? 0 : this.plan.waves,
      elapsed: this.elapsed,
      size: this._waveStats().size,
      remaining: this.combat.liveEnemyCount(),
      quota: this.endless ? 0 : this.plan.quota,
      reward: this.endless ? 0 : this.plan.reward,
      // Live health for the HUD bar; null before the boss wave and after it dies.
      boss: this.combat.bossSnapshot(),
      armed: this.armed,
    };
  }
}
