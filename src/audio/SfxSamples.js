import { Howl, Howler } from 'howler';

/**
 * Recorded combat audio (Freesound, CC0) layered under the procedural graph.
 *
 * Web Audio oscillators can carry a rotor tone and a warning chirp, but a
 * rotary cannon chug and a hull-sized explosion need real recordings. These
 * Howl instances play alongside the synthesized voices rather than replacing
 * them, so a failed or blocked sample never silences a cue.
 *
 * The bank borrows the mission's `AudioContext` (Howler.ctx) so teardown still
 * closes exactly one context per world. Volumes are recomputed per call from
 * the same master × bus mix the settings screen drives.
 */
const FILES = {
  engine: '/audio/engine.mp3',
  afterburner: '/audio/afterburner.mp3',
  laser: '/audio/laser.mp3',
  cannon: '/audio/cannon.mp3',
  explosion: '/audio/explosion.mp3',
  alarm: '/audio/alarm.mp3',
  beep: '/audio/beep.mp3',
  casing: '/audio/casing.mp3',
};

const LOOPS = new Set(['engine', 'afterburner']);

// Bus routing mirrors EngineSound so the mixer sliders move recorded and
// synthesized voices together.
const BUS = {
  engine: 'engine',
  afterburner: 'engine',
  laser: 'weapons',
  cannon: 'weapons',
  explosion: 'weapons',
  casing: 'weapons',
  alarm: 'avionics',
  beep: 'avionics',
};

// Recorded layers sit under the synthesized graph, so their trims are low by
// design: the engine loop and the three-sample gunshot stack quickly if each
// voice is mixed at its own natural level.
const TRIM = {
  engine: 0.2,
  afterburner: 0.16,
  laser: 0.26,
  cannon: 0.18,
  explosion: 0.42,
  casing: 0.07,
  alarm: 0.2,
  beep: 0.24,
};

const clamp01 = (value) => Math.min(1, Math.max(0, Number(value) || 0));

// Global headroom for the recorded bank. The procedural graph was mixed for a
// quiet bed; adding full-level samples on top read as overwhelming.
const SAMPLE_GAIN = 0.62;

export function createSampleBank() {
  if (typeof window === 'undefined') return null;
  // Howler always owns its context (setupAudioContext assigns it), so this bank
  // runs one extra context for the recorded layers. `dispose` closes it and
  // clears the globals, so the next mission builds a fresh one instead of
  // connecting new-source nodes into a closed graph.

  // A single Howler context is shared by every mission, so re-arm the unlock
  // path that `dispose` disarms.
  Howler._audioUnlocked = false;

  let mix = { master: 0.8, engine: 0.8, weapons: 0.8, atmosphere: 0.7, avionics: 0.7 };
  let muted = false;
  let disposed = false;
  let loopsStarted = false;

  const sounds = {};
  for (const [name, src] of Object.entries(FILES)) {
    sounds[name] = new Howl({
      src: [src],
      loop: LOOPS.has(name),
      preload: true,
      volume: 0,
      // Preload decodes one buffer each; eight short files stay well inside the
      // deploy screen's budget.
      pool: LOOPS.has(name) ? 1 : 4,
    });
  }

  const level = (name) =>
    muted ? 0 : clamp01(mix.master) * clamp01(mix[BUS[name]] ?? 1) * TRIM[name] * SAMPLE_GAIN;

  const applyMix = () => {
    if (disposed) return;
    for (const name of Object.keys(sounds)) sounds[name].volume(level(name));
  };

  return {
    setMix(next) {
      mix = { ...mix, ...next };
      applyMix();
    },
    setMuted(value) {
      muted = Boolean(value);
      applyMix();
    },
    /** Pause menu: Howler owns its own context, so suspend it separately. */
    setPaused(paused) {
      if (disposed) return;
      const ctx = Howler.ctx;
      if (!ctx) return;
      if (paused) {
        if (ctx.state === 'running') ctx.suspend().catch(() => {});
      } else if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    },
    /**
     * Layered gunshot: mechanical action, propellant snap, body thump. Three
     * recordings at different pitches read as one heavy cannon instead of a
     * single sample played faster.
     */
    playGunshot() {
      this.oneShot('casing', 1.0 + Math.random() * 0.08);
      this.oneShot('laser', 1.32 + Math.random() * 0.1);
      this.oneShot('cannon', 0.86 + Math.random() * 0.1);
    },
    oneShot(name, rate = 1) {
      if (disposed) return;
      const sound = sounds[name];
      if (!sound) return;
      sound.volume(level(name));
      const id = sound.play();
      if (typeof id === 'number') sound.rate(rate, id);
    },
    /** Per-frame propulsion: the loop only runs once the rotors are turning. */
    update(throttle = 0, airspeed = 0) {
      if (disposed) return;
      const t = clamp01(throttle);
      if (!loopsStarted) {
        if (t < 0.02) return;
        loopsStarted = true;
        sounds.engine.play();
        sounds.afterburner.play();
      }
      const speed = clamp01(airspeed / 60);
      sounds.engine.rate(0.8 + t * 0.5 + speed * 0.18);
      sounds.engine.volume(level('engine') * (0.25 + t * 0.55));
      // Afterburner opens only in the top fifth of the throttle range.
      const boost = t > 0.8 ? (t - 0.8) * 5 : 0;
      sounds.afterburner.volume(level('afterburner') * boost);
      sounds.afterburner.rate(0.95 + boost * 0.15);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const sound of Object.values(sounds)) {
        try {
          sound.unload();
        } catch {
          // already unloaded
        }
      }
      const ctx = Howler.ctx;
      Howler.ctx = null;
      Howler.masterGain = null;
      Howler.state = 'suspended';
      // Howler keeps a document click/keydown unlock handler bound until the
      // context reports unlocked. With the bank gone that handler must not
      // resume or build nodes on the closed context.
      Howler._audioUnlocked = true;
      if (!ctx) return;
      // Quitting while paused runs in one event: the click resumes the context,
      // then this teardown closes it. Closing in the same tick rejects that
      // pending resume with `InvalidStateError: AudioContext is closed`, which
      // Howler does not catch. Close a beat later so the resume can settle.
      window.setTimeout(() => {
        if (ctx.state === 'closed') return;
        try {
          ctx.close().catch(() => {});
        } catch {
          // already closed
        }
      }, 1000);
    },
  };
}
