/**
 * MenuMusic
 * ------------------------------------------------------------
 * The hangar score: a slow, procedural ambient loop for the home screen.
 * Zero assets — every sound is synthesized on demand.
 *
 * It is deliberately separate from `EngineSound`. That graph belongs to a live
 * mission and closes its AudioContext on teardown; this one is a singleton that
 * lives as long as the tab, fading out when a mission starts and resuming when
 * the player returns home.
 *
 * Structure: a 4-chord progression in A minor (Am9 – Fmaj7 – Cmaj7 – G6), two
 * bars each at 82 BPM, with a sine pad, sub bass, echoing plucks, a soft pulse
 * and a little shaker. A generated convolution reverb and a feedback delay give
 * it depth without any external impulse files.
 */

const BPM = 82;
const EIGHTH = 30 / BPM; // seconds per eighth note
const STEPS_PER_CHORD = 16; // two 4/4 bars of eighths
const LOOP_STEPS = STEPS_PER_CHORD * 4;
const LOOKAHEAD = 0.24;
const TICK_MS = 40;

const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// Bass roots sit in the 90–130 Hz range so they survive laptop speakers.
const PROGRESSION = [
  {
    // Am9
    bass: 45,
    pad: [57, 64, 67, 71],
    lead: [
      [2, 76, 3],
      [6, 72, 2],
      [10, 79, 4],
      [14, 76, 2],
    ],
  },
  {
    // Fmaj7
    bass: 41,
    pad: [53, 60, 64, 69],
    lead: [
      [1, 72, 2],
      [5, 69, 2],
      [9, 76, 3],
      [13, 72, 2],
    ],
  },
  {
    // Cmaj7 (over G)
    bass: 48,
    pad: [55, 60, 64, 67],
    lead: [
      [3, 76, 2],
      [7, 79, 2],
      [11, 84, 4],
    ],
  },
  {
    // G6/9
    bass: 43,
    pad: [50, 59, 62, 64],
    lead: [
      [2, 74, 2],
      [6, 71, 2],
      [10, 79, 3],
      [14, 74, 2],
    ],
  },
];

const ARP_STEPS = [0, 3, 5, 8, 11, 13];

const clampLevel = (value, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
};

class MenuMusic {
  constructor() {
    this.ctx = null;
    this.bus = null;
    this.ready = false;
    this.running = false;
    this.muted = false;
    this.level = { master: 0.8, music: 0.7 };
    this._step = 0;
    this._nextTime = 0;
    this._timer = null;
    this._suspendTimer = null;
  }

  _ensureContext() {
    if (this.ready) return true;
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      this.ctx = new AudioCtx();
    } catch {
      return false;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // A gentle limiter keeps a pad swell from clipping the master.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -14;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 4;
    this.limiter.attack.value = 0.01;
    this.limiter.release.value = 0.28;
    this.limiter.connect(ctx.destination);

    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(this.limiter);

    // Convolution reverb from a synthesized impulse: stereo, warm, and short
    // enough that the loop never turns to mush.
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._createImpulse(2.4, 2.4);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.36;
    this.reverbSend.connect(this.reverb);
    this.reverb.connect(this.bus);

    // Dotted-eighth echo for the plucks.
    this.delay = ctx.createDelay(1.2);
    this.delay.delayTime.value = 0.55;
    this.delayFilter = ctx.createBiquadFilter();
    this.delayFilter.type = 'lowpass';
    this.delayFilter.frequency.value = 2200;
    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = 0.3;
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 0.32;
    this.delay.connect(this.delayFilter);
    this.delayFilter.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delay);
    this.delayFilter.connect(this.bus);
    this.delaySend.connect(this.delay);

    this._noise = this._createNoise(0.4);
    this._applyLevel();
    this.ready = true;
    return true;
  }

  _createImpulse(durationSec, decay) {
    const ctx = this.ctx;
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i += 1) {
        const envelope = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * envelope;
      }
    }
    return buffer;
  }

  _createNoise(durationSec) {
    const ctx = this.ctx;
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  _applyLevel() {
    if (!this.bus) return;
    const target = this.muted ? 0 : this.level.master * this.level.music * 0.5;
    this.bus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  setMix(partial = {}) {
    this.level = {
      master: clampLevel(partial.master, this.level.master),
      music: clampLevel(partial.music, this.level.music),
    };
    this._applyLevel();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._applyLevel();
  }

  /** Start (or continue) the loop. Must be called from a user gesture. */
  async start() {
    if (this.running) return true;
    if (!this._ensureContext()) return false;
    if (this._suspendTimer) {
      window.clearTimeout(this._suspendTimer);
      this._suspendTimer = null;
    }
    try {
      await this.ctx.resume();
    } catch {
      return false;
    }
    // Autoplay policy: without activation the context is still suspended, so
    // report failure and let the caller retry on the next gesture.
    if (this.ctx.state !== 'running') return false;

    this.running = true;
    this._step = 0;
    this._nextTime = this.ctx.currentTime + 0.14;
    this._applyLevel();
    this._tick();
    this._timer = window.setInterval(() => this._tick(), TICK_MS);
    return true;
  }

  stop() {
    if (!this.ready) return;
    this.running = false;
    if (this._timer) {
      window.clearInterval(this._timer);
      this._timer = null;
    }
    if (this.bus) {
      this.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.18);
    }
    // Let the tail ring out, then park the context so an idle menu costs nothing.
    if (this._suspendTimer) window.clearTimeout(this._suspendTimer);
    this._suspendTimer = window.setTimeout(() => {
      this._suspendTimer = null;
      if (!this.running && this.ctx?.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    }, 900);
  }

  dispose() {
    this.stop();
    if (!this.ctx) return;
    const ctx = this.ctx;
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1000);
    this.ctx = null;
    this.ready = false;
    this.bus = null;
  }

  _tick() {
    if (!this.running || !this.ctx) return;
    while (this._nextTime < this.ctx.currentTime + LOOKAHEAD) {
      this._scheduleStep(this._step, this._nextTime);
      this._step = (this._step + 1) % LOOP_STEPS;
      this._nextTime += EIGHTH;
    }
  }

  _scheduleStep(step, time) {
    const chord = PROGRESSION[Math.floor(step / STEPS_PER_CHORD) % PROGRESSION.length];
    const inChord = step % STEPS_PER_CHORD;
    const bar = Math.floor(inChord / 8);
    const beat = inChord % 8;

    if (inChord === 0) {
      this._pad(chord.pad, time, EIGHTH * STEPS_PER_CHORD);
      this._bass(chord.bass, time, EIGHTH * 7.4);
      this._kick(time, 0.17);
    }
    if (inChord === 8) {
      this._bass(chord.bass, time, EIGHTH * 7.4, 0.7);
      this._kick(time, 0.12);
    }
    if (inChord === 4 || inChord === 12) {
      this._bass(chord.bass + 7, time, EIGHTH * 3);
    }

    for (const [leadStep, midi, length] of chord.lead) {
      if (leadStep === inChord) this._pluck(midiToFreq(midi), time, 0.055, EIGHTH * length);
    }

    if (ARP_STEPS.includes(inChord)) {
      const index = ARP_STEPS.indexOf(inChord);
      const note = chord.pad[(index + bar) % chord.pad.length] + 12;
      this._pluck(midiToFreq(note), time + EIGHTH * 0.5, 0.022, EIGHTH * 1.6, 0.55);
    }

    // Shaker only in the back half of each chord, and only every other chord:
    // enough pulse to feel alive, never a drum loop.
    const chordIndex = Math.floor(step / STEPS_PER_CHORD) % PROGRESSION.length;
    if (beat === 6 && chordIndex % 2 === 1) this._shaker(time + EIGHTH * 0.5);
  }

  _pad(notes, time, length) {
    const ctx = this.ctx;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1250;
    filter.Q.value = 0.4;

    const gain = ctx.createGain();
    const peak = 0.038;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 1.4);
    gain.gain.setValueAtTime(peak, time + Math.max(1.5, length - 1.8));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length + 1.6);

    filter.connect(gain);
    gain.connect(this.bus);
    gain.connect(this.reverbSend);

    for (const midi of notes) {
      const freq = midiToFreq(midi);
      for (const [type, detune, level] of [
        ['sine', 0, 1],
        ['triangle', 6, 0.34],
      ]) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        osc.detune.value = detune;
        const mix = ctx.createGain();
        mix.gain.value = level;
        osc.connect(mix);
        mix.connect(filter);
        osc.start(time);
        osc.stop(time + length + 1.8);
      }
    }
  }

  _bass(midi, time, length, level = 1) {
    const ctx = this.ctx;
    const freq = midiToFreq(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.16 * level, time + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    gain.connect(this.bus);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const shape = ctx.createBiquadFilter();
    shape.type = 'lowpass';
    shape.frequency.value = 220;
    osc.connect(shape);
    shape.connect(gain);
    osc.start(time);
    osc.stop(time + length + 0.1);
  }

  _pluck(freq, time, level, length, echo = 0.35) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 3200;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.bus);
    gain.connect(this.reverbSend);

    const send = ctx.createGain();
    send.gain.value = echo;
    gain.connect(send);
    send.connect(this.delaySend);

    osc.start(time);
    osc.stop(time + length + 0.05);
  }

  _kick(time, level = 0.15) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, time);
    osc.frequency.exponentialRampToValueAtTime(38, time + 0.24);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.32);

    osc.connect(gain);
    gain.connect(this.bus);
    osc.start(time);
    osc.stop(time + 0.34);
  }

  _shaker(time) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this._noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6200;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.016, time + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.bus);
    source.start(time);
    source.stop(time + 0.12);
  }
}

let shared = null;

export function getMenuMusic() {
  if (!shared) shared = new MenuMusic();
  return shared;
}
