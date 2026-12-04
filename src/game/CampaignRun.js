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
  const reward = 150 + (clamped - 1) * 100;
  return { level: clamped, waves, size, health, speed, difficulty, quota: waves * size, reward };
}

export class CampaignRun {
  constructor(combat, { level = 1, onEvent = null } = {}) {
    this.combat = combat;
    this.plan = levelPlan(level);
    this.onEvent = onEvent;
    this.phase = PHASE.BRIEFING;
    this.wave = 0;
    this.timer = 0;
    this.waveAge = 0;
  }

  start() {
    const { combat, plan } = this;
    combat.autoRespawn = false;
    combat.setDifficulty(plan.difficulty);
    combat.clearEnemies();
    this.phase = PHASE.ACTIVE;
    this.wave = 1;
    this.waveAge = 0;
    this._spawnWave();
  }

  _spawnWave() {
    this.combat.spawnWave(this.plan.size, {
      health: this.plan.health,
      speed: this.plan.speed,
    });
    this.waveAge = 0;
  }

  update(delta, playerPos, groundHeightAt) {
    if (this.phase === PHASE.ACTIVE) {
      this.waveAge += delta;
      // Grace window so a spawn-in-progress frame is not read as a clear.
      if (this.waveAge > 0.8 && this.combat.liveEnemyCount() === 0) {
        if (this.wave >= this.plan.waves) {
          this.phase = PHASE.EXTRACT;
          this.onEvent?.({ type: 'extract', plan: this.plan });
        } else {
          this.phase = PHASE.WAVE_CLEAR;
          this.timer = 1.8;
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
    this.onEvent?.({ type: 'complete', plan: this.plan });
  }

  fail() {
    if (this.phase === PHASE.COMPLETE || this.phase === PHASE.FAILED) return;
    this.phase = PHASE.FAILED;
    this.combat.clearEnemies();
    this.onEvent?.({ type: 'failed', plan: this.plan });
  }

  get armed() {
    return this.phase === PHASE.EXTRACT;
  }

  snapshot() {
    return {
      phase: this.phase,
      level: this.plan.level,
      wave: this.wave,
      waveCount: this.plan.waves,
      size: this.plan.size,
      remaining: this.combat.liveEnemyCount(),
      quota: this.plan.quota,
      reward: this.plan.reward,
      armed: this.armed,
    };
  }
}
