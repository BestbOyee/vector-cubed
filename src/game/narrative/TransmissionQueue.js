/**
 * Priority-FIFO radio transmission manager.
 *
 * Pure timers and data: it never touches React, Three.js or the DOM, so the
 * flight loop can advance it inside the simulation tick without blocking
 * physics. Presentation (typing, oscilloscope, slide-in) reads `snapshot()`
 * each frame; `onChange` only fires when the active message starts, ends or is
 * preempted.
 *
 * Ordering: the pending list is sorted highest priority first and keeps
 * insertion order inside one priority, so a conversation authored at a single
 * priority plays in the order it was written. A newly enqueued message that
 * outranks the one currently on screen interrupts it; the interrupted line is
 * dropped rather than replayed, which is what lets `CRITICAL` boss traffic cut
 * through ambient banter.
 */

export const PRIORITY = {
  AMBIENT: 0,
  TACTICAL: 1,
  ALPHA: 2,
  CRITICAL: 3,
};

export const PRIORITY_NAMES = ['AMBIENT', 'TACTICAL', 'ALPHA', 'CRITICAL'];

/** Typewriter cadence, in seconds per character (28 ms). */
export const TYPE_INTERVAL = 0.028;

/** On-screen lifetime: typing time plus a reading tail, never under 3.5 s. */
export function transmissionDuration(text) {
  const length = typeof text === 'string' ? text.length : 0;
  return Math.max(3.5, length * 0.045 + 1.2);
}

function resolvePriority(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(PRIORITY.CRITICAL, Math.max(PRIORITY.AMBIENT, Math.round(value)));
  }
  return PRIORITY[value] ?? PRIORITY.TACTICAL;
}

export class TransmissionQueue {
  constructor() {
    /** Queued messages, highest priority first. */
    this.pending = [];
    this.active = null;
    /** Seconds the active message has been on screen. */
    this.elapsed = 0;
    this.sequence = 0;
    this.listeners = new Set();
  }

  /** Subscribe to start/end/preempt changes; returns an unsubscribe function. */
  onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Queue one transmission (`{ speaker, text, priority }`) or an array of
   * them. Returns how many were accepted; blank or malformed entries are
   * skipped so a missing dialogue key cannot queue an empty box.
   */
  enqueue(input) {
    const list = Array.isArray(input) ? input : [input];
    let accepted = 0;
    for (const item of list) {
      const message = this._normalize(item);
      if (!message) continue;
      this.pending.push(message);
      accepted += 1;
    }
    if (accepted === 0) return 0;

    this.pending.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    // Preempt the line on screen only when the new traffic outranks it.
    if (this.active && this.pending[0].priority > this.active.priority) {
      this.active = null;
      this.elapsed = 0;
    }
    this._advance();
    this._emit();
    return accepted;
  }

  /** Advance the clock. `delta` is in seconds and may be large (tab catch-up). */
  update(delta) {
    const step = Number.isFinite(delta) && delta > 0 ? delta : 0;
    if (!this.active) {
      if (this._advance()) this._emit();
      return;
    }
    this.elapsed += step;
    if (this.elapsed < this.active.duration) return;
    this.active = null;
    this.elapsed = 0;
    this._advance();
    this._emit();
  }

  /** Drop the active message and everything queued behind it. */
  clear() {
    const had = Boolean(this.active) || this.pending.length > 0;
    this.pending = [];
    this.active = null;
    this.elapsed = 0;
    if (had) this._emit();
  }

  get isActive() {
    return Boolean(this.active);
  }

  get queuedCount() {
    return this.pending.length;
  }

  /**
   * Read-only view for the renderer: the active message, how far through it
   * is, and how many characters the typewriter has revealed.
   */
  snapshot() {
    const message = this.active;
    const elapsed = message ? this.elapsed : 0;
    const progress = message ? Math.min(1, elapsed / message.duration) : 0;
    const typed = message
      ? Math.min(message.text.length, Math.floor(elapsed / TYPE_INTERVAL))
      : 0;
    return {
      message,
      elapsed,
      progress,
      typed,
      visibleText: message ? message.text.slice(0, typed) : '',
      priorityLabel: message ? message.priorityLabel : null,
      queued: this.pending.length,
    };
  }

  _normalize(item) {
    if (!item || typeof item.speaker !== 'string' || typeof item.text !== 'string') return null;
    const text = item.text.trim();
    if (!text) return null;
    const priority = resolvePriority(item.priority);
    this.sequence += 1;
    return {
      id: `tx-${this.sequence}`,
      seq: this.sequence,
      speaker: item.speaker,
      text,
      priority,
      priorityLabel: PRIORITY_NAMES[priority],
      duration: transmissionDuration(text),
    };
  }

  /** Promote the head of the queue; true when a message took the screen. */
  _advance() {
    if (this.active || this.pending.length === 0) return false;
    this.active = this.pending.shift();
    this.elapsed = 0;
    return true;
  }

  _emit() {
    if (this.listeners.size === 0) return;
    const view = this.snapshot();
    for (const listener of this.listeners) listener(view);
  }
}
