import { chapterFor } from './campaignChapters.js';
import { barksFor, missionBeats, waveClearBeats } from './dialogueScripts.js';

/**
 * Bridges campaign events to the radio queue for one mission.
 *
 * Mission triggers are one-shot script beats; contextual barks repeat and are
 * throttled here (never in the flight loop) by a per-key cooldown and by
 * cycling through the authored variants, so a pilot who sits at 25 % hull does
 * not hear the same line forever. A director is built per run with the active
 * arena id; arenas outside the campaign produce no traffic.
 */
export class NarrativeDirector {
  constructor(queue, mapId) {
    this.queue = queue;
    this.mapId = mapId;
    this.chapter = chapterFor(mapId);
    this.cooldowns = new Map();
    this.cursors = new Map();
  }

  get active() {
    return Boolean(this.chapter);
  }

  /** Queue the authored lines for one story trigger. */
  play(trigger) {
    if (!this.active) return 0;
    return this.queue.enqueue(missionBeats(this.mapId, trigger));
  }

  /** Queue the breather conversation for the wave that just ended. */
  playWaveClear(waveIndex) {
    if (!this.active) return 0;
    return this.queue.enqueue(waveClearBeats(this.mapId, waveIndex));
  }

  /**
   * Queue one contextual bark. `cooldown` (seconds) is armed only when a line
   * is actually enqueued; `variant` selects ability-specific lines.
   */
  bark(trigger, { variant = null, cooldown = 0 } = {}) {
    if (!this.active) return false;
    const lines = barksFor(trigger, variant);
    if (lines.length === 0) return false;
    const key = `${trigger}:${variant ?? '-'}`;
    if (cooldown > 0) {
      if ((this.cooldowns.get(key) ?? 0) > 0) return false;
      this.cooldowns.set(key, cooldown);
    }
    const cursor = this.cursors.get(key) ?? 0;
    this.cursors.set(key, (cursor + 1) % lines.length);
    return this.queue.enqueue(lines[cursor]) > 0;
  }

  /** Tick bark cooldowns; called from the flight loop with the sim delta. */
  update(delta) {
    if (this.cooldowns.size === 0) return;
    for (const [key, remaining] of this.cooldowns) {
      const next = remaining - delta;
      if (next <= 0) this.cooldowns.delete(key);
      else this.cooldowns.set(key, next);
    }
  }
}
