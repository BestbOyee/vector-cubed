/**
 * EngineSound
 * ------------------------------------------------------------
 * Procedural Web Audio for the whole mission. Zero assets:
 * - Rotor hum + wind, pitched by throttle, airspeed and acceleration load
 * - Weapon one-shots: player/enemy lasers, hull hits, explosions
 * - Per-map ambience beds (ten arena tracks)
 * - Thunder, surface impacts and the avionics proximity warning
 *
 * The instance belongs to one live `GameSession`: `useWorld` builds it,
 * `useFlightLoop` drives `update`, `CombatManager` fires the weapon cues, and
 * the world teardown calls `dispose` (which closes the AudioContext). Nothing
 * is constructed while the menu is mounted.
 *
 * Mixer: every voice routes through one of four buses into the master gain, so
 * `setMix` can follow the settings screen without rebuilding the graph.
 */

import { createSampleBank } from './SfxSamples';

const DEFAULT_MIX = {
  master: 0.8,
  engine: 0.8,
  weapons: 0.8,
  atmosphere: 0.7,
  avionics: 0.7,
};

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, Number(value) || 0));

// Each bed is a filtered noise loop with an optional slow gust LFO, drone
// oscillators and sparse accents. Frequencies/levels are deliberately gentle:
// the bed sits behind the rotor and weapon buses.
const AMBIENCE_TRACKS = {
  'verdant-birds': {
    noise: { type: 'bandpass', frequency: 1500, q: 0.6 },
    level: 0.035,
    lfo: { rate: 0.11, depth: 0.5 },
    accents: { min: 1.1, max: 3.2, type: 'chirp', frequency: 2350, gain: 0.035 },
  },
  wind: {
    noise: { type: 'lowpass', frequency: 380, q: 0.7 },
    level: 0.11,
    lfo: { rate: 0.08, depth: 0.55 },
  },
  'dust-wind': {
    noise: { type: 'bandpass', frequency: 620, q: 0.5 },
    level: 0.085,
    lfo: { rate: 0.06, depth: 0.65 },
  },
  'flooded-rain': {
    noise: { type: 'highpass', frequency: 1500, q: 0.6 },
    level: 0.055,
    lfo: { rate: 0.4, depth: 0.35 },
    drone: [{ type: 'sine', frequency: 58, gain: 0.018 }],
  },
  'jungle-insects': {
    noise: { type: 'bandpass', frequency: 3600, q: 1.2 },
    level: 0.028,
    lfo: { rate: 0.3, depth: 0.5 },
    accents: { min: 0.35, max: 0.9, type: 'chirp', frequency: 3900, gain: 0.028 },
  },
  'arctic-wind': {
    noise: { type: 'highpass', frequency: 700, q: 0.8 },
    level: 0.075,
    lfo: { rate: 0.12, depth: 0.6 },
  },
  'storm-wind': {
    noise: { type: 'lowpass', frequency: 520, q: 0.7 },
    level: 0.12,
    lfo: { rate: 0.07, depth: 0.6 },
    drone: [{ type: 'sine', frequency: 43, gain: 0.025 }],
  },
  'volcanic-lava': {
    noise: { type: 'lowpass', frequency: 170, q: 0.8 },
    level: 0.1,
    lfo: { rate: 0.22, depth: 0.5 },
    drone: [{ type: 'sine', frequency: 49, gain: 0.03 }],
    accents: { min: 1.8, max: 4.2, type: 'thump', frequency: 120, gain: 0.05 },
  },
  'cyber-hum': {
    noise: { type: 'bandpass', frequency: 900, q: 0.9 },
    level: 0.022,
    lfo: { rate: 0.5, depth: 0.25 },
    drone: [
      { type: 'sawtooth', frequency: 110, gain: 0.012 },
      { type: 'sine', frequency: 165, gain: 0.008 },
    ],
  },
  'orbital-hum': {
    noise: { type: 'lowpass', frequency: 240, q: 0.7 },
    level: 0.02,
    lfo: { rate: 0.05, depth: 0.4 },
    drone: [
      { type: 'sine', frequency: 64, gain: 0.018 },
      { type: 'sine', frequency: 96, gain: 0.009 },
    ],
  },
};

const FALLBACK_TRACK = AMBIENCE_TRACKS.wind;

export default class EngineSound {
  constructor({
    rotorCount = 4,
    idleFreq = 70,
    maxFreq = 230,
    idleVolume = 0.035,
    maxVolume = 0.26,
  } = {}) {
    this.rotorCount = rotorCount;
    this.idleFreq = idleFreq;
    this.maxFreq = maxFreq;
    this.idleVolume = idleVolume;
    this.maxVolume = maxVolume;

    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this._mix = { ...DEFAULT_MIX };
    this._ambience = null;
    this._ambienceTimer = null;
    // Recorded layers (Howler) that sit under the synthesized graph.
    this.samples = null;
    // Paused by the pause menu: suspends the whole graph, including the
    // positional layer that shares this context.
    this.paused = false;
  }

  /** Build the graph. Returns false if Web Audio is unavailable/denied. */
  async init() {
    if (this.ready) return true;
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      this.ctx = new AudioCtx();
    } catch {
      this.ctx = null;
      return false;
    }
    const ctx = this.ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this._mix.master;
    this.masterGain.connect(ctx.destination);

    const makeBus = (level) => {
      const gain = ctx.createGain();
      gain.gain.value = level;
      gain.connect(this.masterGain);
      return gain;
    };
    this.engineBus = makeBus(this._mix.engine);
    // Warm the engine bus: a gentle high shelf shaves the air/wind hiss that
    // made long sessions fatiguing, without touching the blade tone.
    this.engineShape = ctx.createBiquadFilter();
    this.engineShape.type = 'highshelf';
    this.engineShape.frequency.value = 2600;
    this.engineShape.gain.value = -5;
    this.engineBus.disconnect();
    this.engineBus.connect(this.engineShape);
    this.engineShape.connect(this.masterGain);
    this.weaponsBus = makeBus(this._mix.weapons);
    this.atmosphereBus = makeBus(this._mix.atmosphere);
    this.avionicsBus = makeBus(this._mix.avionics);

    // Rotor: a soft blade-pass core, a body octave down and a quiet second
    // harmonic. Sines/triangles replace the old saw pair, and the fast gain
    // chop is gone — that swing was the buzz. Two rotors detuned by a few
    // cents beat slowly against each other instead, so the note breathes like
    // machinery rather than sitting on one static tone.
    this.rotorGain = ctx.createGain();
    this.rotorGain.gain.value = this.idleVolume;

    this.rotorFilter = ctx.createBiquadFilter();
    this.rotorFilter.type = 'lowpass';
    this.rotorFilter.frequency.value = 460;
    this.rotorFilter.Q.value = 0.7;

    // Tremolo stage: base gain 1, nudged by a sub-2 Hz LFO.
    this.rotorTone = ctx.createGain();
    this.rotorTone.gain.value = 1;

    this.beatLFO = ctx.createOscillator();
    this.beatLFO.type = 'sine';
    this.beatLFO.frequency.value = 0.8;
    this.beatDepth = ctx.createGain();
    this.beatDepth.gain.value = 0.05;
    this.beatLFO.connect(this.beatDepth);
    this.beatDepth.connect(this.rotorTone.gain);
    this.beatLFO.start();

    // Blade flutter: a slow 5–9 Hz lift instead of the old 40 Hz chop. It reads
    // as rotating machinery under load, not as a buzz.
    this.chopLFO = ctx.createOscillator();
    this.chopLFO.type = 'sine';
    this.chopLFO.frequency.value = 5.4;
    this.chopDepth = ctx.createGain();
    this.chopDepth.gain.value = 0.04;
    this.chopLFO.connect(this.chopDepth);
    this.chopDepth.connect(this.rotorTone.gain);
    this.chopLFO.start();

    const bladeGain = (value) => {
      const gain = ctx.createGain();
      gain.gain.value = value;
      gain.connect(this.rotorFilter);
      return gain;
    };

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sine';
    this.oscA.frequency.value = this.idleFreq;
    this.oscA.connect(bladeGain(0.62));

    this.oscB = ctx.createOscillator();
    this.oscB.type = 'triangle';
    this.oscB.frequency.value = this.idleFreq * 1.006;
    this.oscB.detune.value = 6 + this.rotorCount;
    this.oscB.connect(bladeGain(0.4));

    this.bodyOsc = ctx.createOscillator();
    this.bodyOsc.type = 'sine';
    this.bodyOsc.frequency.value = this.idleFreq * 0.5;
    this.bodyOsc.connect(bladeGain(0.34));

    this.harmonicOsc = ctx.createOscillator();
    this.harmonicOsc.type = 'triangle';
    this.harmonicOsc.frequency.value = this.idleFreq * 2.005;
    this.harmonicOsc.connect(bladeGain(0.1));

    this.rotorFilter.connect(this.rotorTone);
    this.rotorTone.connect(this.rotorGain);

    // Wider-than-mono placement, drifting slowly. A rotor that sits dead-centre
    // at a fixed level is half of why a held throttle sounds synthetic.
    this.rotorPan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (this.rotorPan) {
      this.rotorPan.pan.value = 0;
      this.rotorGain.connect(this.rotorPan);
      this.rotorPan.connect(this.engineBus);
      this.panLFO = ctx.createOscillator();
      this.panLFO.type = 'sine';
      this.panLFO.frequency.value = 0.067;
      this.panDepth = ctx.createGain();
      this.panDepth.gain.value = 0.22;
      this.panLFO.connect(this.panDepth);
      this.panDepth.connect(this.rotorPan.pan);
      this.panLFO.start();
    } else {
      this.rotorGain.connect(this.engineBus);
    }

    this._rotorOscillators = [this.oscA, this.oscB, this.bodyOsc, this.harmonicOsc];
    for (const osc of this._rotorOscillators) osc.start();

    // Slow pitch drift, two incommensurate rates: a few cents of wander at
    // 0.11 Hz and 0.23 Hz. The blade note breathes even at a fixed throttle
    // instead of sitting on one dead frequency — the core drone complaint.
    this.driftLFO = ctx.createOscillator();
    this.driftLFO.type = 'sine';
    this.driftLFO.frequency.value = 0.11;
    this.driftDepth = ctx.createGain();
    this.driftDepth.gain.value = 9;
    this.driftLFO.connect(this.driftDepth);
    for (const osc of this._rotorOscillators) this.driftDepth.connect(osc.detune);
    this.driftLFO.start();

    this.wobbleLFO = ctx.createOscillator();
    this.wobbleLFO.type = 'sine';
    this.wobbleLFO.frequency.value = 0.23;
    this.wobbleDepth = ctx.createGain();
    this.wobbleDepth.gain.value = 5;
    this.wobbleLFO.connect(this.wobbleDepth);
    this.wobbleDepth.connect(this.oscB.detune);
    this.wobbleDepth.connect(this.bodyOsc.detune);
    this.wobbleLFO.start();

    // Load growl: a band-limited half-rate saw that only opens up when the
    // airframe is actually working. It adds harmonics under acceleration and
    // cleans up at cruise, so power has a texture change, not just a volume one.
    this.growlOsc = ctx.createOscillator();
    this.growlOsc.type = 'sawtooth';
    this.growlOsc.frequency.value = this.idleFreq * 0.5;
    this.growlFilter = ctx.createBiquadFilter();
    this.growlFilter.type = 'lowpass';
    this.growlFilter.frequency.value = 260;
    this.growlFilter.Q.value = 1.4;
    this.growlGain = ctx.createGain();
    this.growlGain.gain.value = 0;
    this.growlOsc.connect(this.growlFilter);
    this.growlFilter.connect(this.growlGain);
    this.growlGain.connect(this.rotorGain);
    this.growlOsc.start();

    // Motor whine: a faint high sine that rises with throttle, high-passed so
    // it reads as electrical detail instead of a whistle.
    this.whineOsc = ctx.createOscillator();
    this.whineOsc.type = 'sine';
    this.whineOsc.frequency.value = this.idleFreq * 4.02;
    this.whineHighpass = ctx.createBiquadFilter();
    this.whineHighpass.type = 'highpass';
    this.whineHighpass.frequency.value = 300;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0.004;
    this.whineOsc.connect(this.whineHighpass);
    this.whineHighpass.connect(this.whineGain);
    this.whineGain.connect(this.rotorGain);
    this.whineOsc.start();

    // Air wash: band-passed noise around the blade rate, driven by airspeed.
    this.airSource = ctx.createBufferSource();
    this.airSource.buffer = this._createNoiseBuffer(2.4);
    this.airSource.loop = true;
    this.airFilter = ctx.createBiquadFilter();
    this.airFilter.type = 'lowpass';
    this.airFilter.frequency.value = 420;
    this.airFilter.Q.value = 0.6;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0.004;
    this.airSource.connect(this.airFilter);
    this.airFilter.connect(this.airGain);
    this.airGain.connect(this.rotorGain);
    this.airSource.start();

    // Wind: looped noise, speed-driven gain and a rising bandpass.
    this.windNoiseBuffer = this._createNoiseBuffer(2);
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = this.windNoiseBuffer;
    this.windSource.loop = true;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.7;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;

    // Gust stage: a slow, shallow tremolo so the wind breathes instead of
    // sitting on one static hiss. Base gain 1 keeps it from inverting.
    this.windTone = ctx.createGain();
    this.windTone.gain.value = 1;
    this.windLFO = ctx.createOscillator();
    this.windLFO.type = 'sine';
    this.windLFO.frequency.value = 0.09;
    this.windDepth = ctx.createGain();
    this.windDepth.gain.value = 0.12;
    this.windLFO.connect(this.windDepth);
    this.windDepth.connect(this.windTone.gain);
    this.windLFO.start();

    // A second gust LFO at a different rate: two incommensurate periods make
    // the wind wander instead of pulsing on one metronome.
    this.windLFO2 = ctx.createOscillator();
    this.windLFO2.type = 'sine';
    this.windLFO2.frequency.value = 0.043;
    this.windDepth2 = ctx.createGain();
    this.windDepth2.gain.value = 0.09;
    this.windLFO2.connect(this.windDepth2);
    this.windDepth2.connect(this.windTone.gain);
    this.windLFO2.start();

    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windTone);
    this.windTone.connect(this.windGain);
    this.windGain.connect(this.engineBus);
    this.windSource.start();

    this.ready = true;
    // Recorded combat layers share this context, so teardown still closes one.
    this.samples = createSampleBank();
    this.samples?.setMix(this._mix);
    this.samples?.setMuted(this.muted);
    // A deploy can be paused before the graph finishes starting.
    if (this.paused) {
      this.samples?.setPaused(true);
      this.ctx.suspend().catch(() => {});
    }
    return true;
  }

  /** Pause menu: silence everything immediately, including Howler and panners. */
  pause() {
    this.paused = true;
    this.samples?.setPaused(true);
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  /** Resume from the pause menu (not the autoplay unlock path). */
  unpause() {
    this.paused = false;
    this.samples?.setPaused(false);
    return this.resume();
  }

  async resume() {
    // Autoplay unlock listeners fire on every key/pointer event, including the
    // ones used inside the pause menu; they must not restart a paused mission.
    if (this.paused) return;
    this.samples?.setPaused(false);
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Autoplay policy: the first pointer/key gesture will try again.
      }
    }
  }

  /**
   * Per-frame rotor update. `load` is a smoothed -1..1 acceleration term so
   * the note rises under acceleration and falls when the airframe unloads.
   */
  update(throttle = 0, airspeed = 0, load = 0) {
    if (!this.ready) return;

    const t = clamp(throttle);
    const now = this.ctx.currentTime;
    const smoothing = 0.07;
    const pitchLoad = Math.max(-1, Math.min(1, Number(load) || 0));
    const speedNorm = clamp(airspeed / 40);

    // Airspeed adds a little blade pitch on top of throttle: diving without
    // touching power still changes the note, so the engine is tied to what the
    // airframe is doing rather than to one key.
    const targetFreq =
      this.idleFreq +
      t * (this.maxFreq - this.idleFreq) +
      pitchLoad * 18 +
      speedNorm * 14;
    const targetVol = this.idleVolume + t * (this.maxVolume - this.idleVolume);

    this.oscA.frequency.setTargetAtTime(targetFreq, now, smoothing);
    this.oscB.frequency.setTargetAtTime(targetFreq * 1.006, now, smoothing);
    this.bodyOsc.frequency.setTargetAtTime(targetFreq * 0.5, now, smoothing);
    this.harmonicOsc.frequency.setTargetAtTime(targetFreq * 2.005, now, smoothing);
    this.whineOsc.frequency.setTargetAtTime(targetFreq * 4.02, now, smoothing);

    // The filter stays closed enough to keep the blade tone warm at full
    // throttle; the old 2.8 kHz ceiling let the saw harmonics bite.
    this.rotorFilter.frequency.setTargetAtTime(
      420 + t * 1500 + Math.max(0, pitchLoad) * 320,
      now,
      smoothing
    );
    this.beatLFO.frequency.setTargetAtTime(0.7 + t * 1.5, now, smoothing);
    this.rotorGain.gain.setTargetAtTime(targetVol, now, smoothing);

    this.growlOsc.frequency.setTargetAtTime(targetFreq * 0.5, now, smoothing);
    this.growlFilter.frequency.setTargetAtTime(230 + t * 210, now, smoothing);
    const growl = Math.max(0, (t - 0.32) / 0.68);
    this.growlGain.gain.setTargetAtTime(growl * growl * 0.09, now, smoothing);

    // Flutter quickens and deepens with power; drift opens up in the same way.
    this.chopLFO.frequency.setTargetAtTime(4.6 + t * 4.4 + speedNorm * 0.9, now, smoothing);
    this.chopDepth.gain.setTargetAtTime(0.024 + t * 0.05 + speedNorm * 0.022, now, smoothing);
    this.driftDepth.gain.setTargetAtTime(6 + t * 5, now, smoothing);
    this.windLFO2.frequency.setTargetAtTime(0.04 + speedNorm * 0.05, now, smoothing);

    // Low-passed wash instead of a bright band: white noise through a 2–3 kHz
    // band is the hiss that fatigues long sessions. Air sits under the rotor;
    // wind opens up with speed but never above ~1.9 kHz.
    this.airFilter.frequency.setTargetAtTime(280 + speedNorm * 1200 + t * 260, now, smoothing);
    this.airGain.gain.setTargetAtTime(0.004 + t * 0.045 + speedNorm * 0.04, now, smoothing);
    this.whineGain.gain.setTargetAtTime(0.003 + t * 0.018, now, smoothing);

    this.windGain.gain.setTargetAtTime(speedNorm * 0.14, now, smoothing);
    this.windFilter.frequency.setTargetAtTime(380 + speedNorm * 1500, now, smoothing);
    this.windLFO.frequency.setTargetAtTime(0.07 + speedNorm * 0.12, now, smoothing);

    this.samples?.update(t, airspeed);
  }

  setMix(partial = {}) {
    const next = { ...this._mix };
    for (const key of Object.keys(DEFAULT_MIX)) {
      if (partial[key] === undefined) continue;
      next[key] = clamp(partial[key]);
    }
    this._mix = next;
    if (!this.ready) return;

    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : next.master, now, 0.05);
    this.samples?.setMix(next);
    this.engineBus.gain.setTargetAtTime(next.engine, now, 0.05);
    this.weaponsBus.gain.setTargetAtTime(next.weapons, now, 0.05);
    this.atmosphereBus.gain.setTargetAtTime(next.atmosphere, now, 0.05);
    this.avionicsBus.gain.setTargetAtTime(next.avionics, now, 0.05);
  }

  setMasterVolume(value) {
    this.setMix({ master: value });
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.samples?.setMuted(this.muted);
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this._mix.master,
        this.ctx.currentTime,
        0.05
      );
    }
  }

  toggleMuted() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // ------------------------------------------------------------
  // One-shots
  // ------------------------------------------------------------
  playLaserFire(isEnemy = false) {
    if (!this.ready) return;
    // Recorded layer under the chirp: the player's gun is a three-layer
    // mechanical/propellant/thump stack, a hostile's shot is the energy-gun
    // sample pitched down.
    if (isEnemy) this.samples?.oneShot('laser', 0.72);
    else this.samples?.playGunshot();
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isEnemy ? 'sawtooth' : 'sine';
    const startFreq = isEnemy ? 600 : 950;
    const endFreq = isEnemy ? 120 : 180;
    const duration = isEnemy ? 0.14 : 0.11;

    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    gain.gain.setValueAtTime(isEnemy ? 0.16 : 0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.weaponsBus);
    osc.start(now);
    osc.stop(now + duration + 0.02);
    osc.addEventListener('ended', () => gain.disconnect(), { once: true });
  }

  playHitSound() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1400, now);
    osc.frequency.exponentialRampToValueAtTime(300, now + 0.08);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.weaponsBus);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /**
   * Shield collapse: a 6.2 kHz tinnitus tone over a ducked engine bus. The
   * duck is what sells the hit — the low end drops out for 1.5 s while the
   * ringing sits on top, then the mix recovers.
   */
  playShieldBreak() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(6200, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
    osc.connect(gain);
    gain.connect(this.avionicsBus);
    osc.start(now);
    osc.stop(now + 1.7);

    if (this.engineBus) {
      const duck = this.engineBus.gain;
      duck.cancelScheduledValues(now);
      duck.setTargetAtTime(this._mix.engine * 0.2, now, 0.04);
      duck.setTargetAtTime(this._mix.engine, now + 1.5, 0.3);
    }
  }

  playExplosion() {
    if (!this.ready) return;
    this.samples?.oneShot('explosion', 0.88 + Math.random() * 0.22);
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this._createNoiseBuffer(0.8);
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.setValueAtTime(1200, now);
    noiseFilter.frequency.exponentialRampToValueAtTime(100, now + 0.7);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.6, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);

    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.weaponsBus);

    const boomOsc = ctx.createOscillator();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(160, now);
    boomOsc.frequency.exponentialRampToValueAtTime(25, now + 0.7);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.8, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    boomOsc.connect(boomGain);
    boomGain.connect(this.weaponsBus);

    noiseSrc.start(now);
    noiseSrc.stop(now + 0.8);
    boomOsc.start(now);
    boomOsc.stop(now + 0.85);
  }

  playThunder() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this._createNoiseBuffer(1.2);
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.setValueAtTime(400, now);
    noiseFilter.frequency.exponentialRampToValueAtTime(60, now + 1.1);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.45, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);

    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.atmosphereBus);

    const rumbleOsc = ctx.createOscillator();
    rumbleOsc.type = 'sine';
    rumbleOsc.frequency.setValueAtTime(55, now);
    rumbleOsc.frequency.exponentialRampToValueAtTime(18, now + 1.0);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.55, now);
    rumbleGain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    rumbleOsc.connect(rumbleGain);
    rumbleGain.connect(this.atmosphereBus);

    noiseSrc.start(now);
    noiseSrc.stop(now + 1.2);
    rumbleOsc.start(now);
    rumbleOsc.stop(now + 1.15);
  }

  playImpact(strength = 1) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const intensity = clamp(strength / 15, 0.05, 1);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this._createNoiseBuffer(0.3);
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.value = 800 + intensity * 1500;
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0, now);
    noiseGain.gain.linearRampToValueAtTime(0.45 * intensity, now + 0.005);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.weaponsBus);

    const thumpOsc = ctx.createOscillator();
    thumpOsc.type = 'sine';
    thumpOsc.frequency.setValueAtTime(120 + intensity * 60, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(35, now + 0.2);
    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.5 * intensity, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.weaponsBus);

    noiseSrc.start(now);
    noiseSrc.stop(now + 0.3);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.32);
  }

  /** Proximity-warning chirp. `level` is the 0..1 urgency from the loop. */
  playWarning(level = 1) {
    if (!this.ready) return;
    // Military caution tone over the procedural chirp.
    this.samples?.oneShot(level > 0.8 ? 'alarm' : 'beep', 0.98 + Math.random() * 0.06);
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const urgency = clamp(level, 0.2, 1);

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(760 + urgency * 420, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11 * urgency, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(gain);
    gain.connect(this.avionicsBus);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  // ------------------------------------------------------------
  // Per-map ambience
  // ------------------------------------------------------------
  playAmbience(trackId) {
    if (!this.ready || !trackId) return;
    this._stopAmbience();
    const config = AMBIENCE_TRACKS[trackId] ?? FALLBACK_TRACK;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const nodes = [];

    const noise = ctx.createBufferSource();
    noise.buffer = this._createNoiseBuffer(2);
    noise.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = config.noise.type;
    filter.frequency.value = config.noise.frequency;
    filter.Q.value = config.noise.q;
    const gain = ctx.createGain();
    gain.gain.value = config.level;

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.atmosphereBus);
    noise.start(now);
    nodes.push(noise, filter, gain);

    let lfo = null;
    if (config.lfo) {
      lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = config.lfo.rate;
      const depth = ctx.createGain();
      depth.gain.value = config.level * config.lfo.depth;
      lfo.connect(depth);
      depth.connect(gain.gain);
      lfo.start(now);
      nodes.push(lfo, depth);
    }

    for (const drone of config.drone ?? []) {
      const osc = ctx.createOscillator();
      osc.type = drone.type;
      osc.frequency.value = drone.frequency;
      const droneGain = ctx.createGain();
      droneGain.gain.value = drone.gain;
      osc.connect(droneGain);
      droneGain.connect(this.atmosphereBus);
      osc.start(now);
      nodes.push(osc, droneGain);
    }

    this._ambience = { nodes, trackId };
    if (config.accents) this._scheduleAmbienceAccent(config.accents);
  }

  _scheduleAmbienceAccent(accents) {
    const delay = (accents.min + Math.random() * (accents.max - accents.min)) * 1000;
    this._ambienceTimer = window.setTimeout(() => {
      this._ambienceTimer = null;
      if (!this.ready || !this._ambience) return;
      this._playAmbienceAccent(accents);
      this._scheduleAmbienceAccent(accents);
    }, delay);
  }

  _playAmbienceAccent(accents) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const duration = accents.type === 'thump' ? 0.22 : 0.09;

    osc.type = accents.type === 'thump' ? 'sine' : 'triangle';
    if (accents.type === 'thump') {
      osc.frequency.setValueAtTime(accents.frequency, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + duration);
    } else {
      const base = accents.frequency * (0.9 + Math.random() * 0.3);
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.35, now + duration * 0.7);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(accents.gain, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.atmosphereBus);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  _stopAmbience() {
    if (this._ambienceTimer !== null) {
      window.clearTimeout(this._ambienceTimer);
      this._ambienceTimer = null;
    }
    const ambience = this._ambience;
    this._ambience = null;
    if (!ambience) return;
    for (const node of ambience.nodes) {
      try {
        if (node.stop) node.stop();
      } catch {
        // already stopped
      }
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
  }

  _createNoiseBuffer(durationSec) {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  dispose() {
    this._stopAmbience();
    this.samples?.dispose();
    this.samples = null;
    if (!this.ctx) return;
    try {
      for (const osc of this._rotorOscillators ?? []) osc.stop();
      this.whineOsc?.stop();
      this.beatLFO?.stop();
      this.chopLFO?.stop();
      this.driftLFO?.stop();
      this.wobbleLFO?.stop();
      this.growlOsc?.stop();
      this.panLFO?.stop();
      this.airSource?.stop();
      this.windLFO?.stop();
      this.windLFO2?.stop();
      this.windSource?.stop();
    } catch {
      // oscillators may already be stopped
    }
    this.ctx.close().catch(() => {});
    this.ctx = null;
    this.ready = false;
  }
}
