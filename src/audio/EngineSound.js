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
    idleVolume = 0.05,
    maxVolume = 0.35,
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
    this.weaponsBus = makeBus(this._mix.weapons);
    this.atmosphereBus = makeBus(this._mix.atmosphere);
    this.avionicsBus = makeBus(this._mix.avionics);

    // Rotor hum: two detuned sawtooths, a lowpass and a blade-chop LFO.
    this.rotorGain = ctx.createGain();
    this.rotorGain.gain.value = this.idleVolume;

    this.rotorFilter = ctx.createBiquadFilter();
    this.rotorFilter.type = 'lowpass';
    this.rotorFilter.frequency.value = 400;
    this.rotorFilter.Q.value = 0.6;

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = this.idleFreq;

    this.oscB = ctx.createOscillator();
    this.oscB.type = 'sawtooth';
    this.oscB.frequency.value = this.idleFreq * 1.015;
    this.oscB.detune.value = 8 + this.rotorCount;

    this.chopLFO = ctx.createOscillator();
    this.chopLFO.type = 'sine';
    this.chopLFO.frequency.value = 18 + this.rotorCount * 2;

    this.chopDepth = ctx.createGain();
    this.chopDepth.gain.value = 0.15;
    this.chopLFO.connect(this.chopDepth);
    this.chopDepth.connect(this.rotorGain.gain);

    this.oscA.connect(this.rotorFilter);
    this.oscB.connect(this.rotorFilter);
    this.rotorFilter.connect(this.rotorGain);
    this.rotorGain.connect(this.engineBus);
    this.oscA.start();
    this.oscB.start();
    this.chopLFO.start();

    // Wind: looped noise, speed-driven gain and a rising bandpass.
    this.windNoiseBuffer = this._createNoiseBuffer(2);
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = this.windNoiseBuffer;
    this.windSource.loop = true;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.8;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.engineBus);
    this.windSource.start();

    this.ready = true;
    return true;
  }

  async resume() {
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
    const smoothing = 0.08;
    const pitchLoad = Math.max(-1, Math.min(1, Number(load) || 0));

    const targetFreqA = this.idleFreq + t * (this.maxFreq - this.idleFreq) + pitchLoad * 22;
    const targetFreqB = targetFreqA * 1.015;
    const targetVol = this.idleVolume + t * (this.maxVolume - this.idleVolume);
    const targetFilterFreq = 300 + t * 2500 + Math.max(0, pitchLoad) * 500;
    const targetChopFreq = 16 + this.rotorCount * 2 + t * 40;

    this.oscA.frequency.setTargetAtTime(targetFreqA, now, smoothing);
    this.oscB.frequency.setTargetAtTime(targetFreqB, now, smoothing);
    this.rotorFilter.frequency.setTargetAtTime(targetFilterFreq, now, smoothing);
    this.chopLFO.frequency.setTargetAtTime(targetChopFreq, now, smoothing);
    this.rotorGain.gain.setTargetAtTime(targetVol, now, smoothing);

    const speedNorm = clamp(airspeed / 40);
    this.windGain.gain.setTargetAtTime(speedNorm * 0.25, now, smoothing);
    this.windFilter.frequency.setTargetAtTime(400 + speedNorm * 3000, now, smoothing);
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

  playExplosion() {
    if (!this.ready) return;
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
    if (!this.ctx) return;
    try {
      this.oscA?.stop();
      this.oscB?.stop();
      this.chopLFO?.stop();
      this.windSource?.stop();
    } catch {
      // oscillators may already be stopped
    }
    this.ctx.close().catch(() => {});
    this.ctx = null;
    this.ready = false;
  }
}
