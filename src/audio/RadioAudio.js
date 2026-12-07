/**
 * Synthesized radio squelch for the in-flight comms strip.
 *
 * Zero assets: the open cue is a 40 ms dual-sine chirp (880 Hz + 1760 Hz, both
 * swept up an octave), the close cue is a short high-passed noise pop. The
 * AudioContext is built lazily on the first transmission, which always happens
 * after the player has clicked into a mission, so no context exists behind the
 * main menu. This module only owns comms cues; the engine/weapon graph lives
 * in EngineSound. `setRadioLevel` lets the settings mixer (master × avionics)
 * follow the player's sliders without rebuilding the context.
 */

const MASTER_LEVEL = 0.16;

let context = null;
let master = null;
let noiseBuffer = null;
let noiseSampleRate = 0;
let userLevel = 1;
let muted = false;

function getContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  if (!context) {
    try {
      context = new AudioCtor();
      master = context.createGain();
      master.gain.value = MASTER_LEVEL * userLevel * (muted ? 0 : 1);
      master.connect(context.destination);
    } catch {
      // Autoplay policy or a denied audio device: comms stay silent.
      context = null;
      master = null;
      return null;
    }
  }
  if (context.state === 'suspended') {
    context.resume().catch(() => {});
  }
  return context;
}

/** One decaying white-noise buffer per context, reused by every close cue. */
function noiseFor(ctx) {
  if (noiseBuffer && noiseSampleRate === ctx.sampleRate) return noiseBuffer;
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.06));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  }
  noiseBuffer = buffer;
  noiseSampleRate = ctx.sampleRate;
  return buffer;
}

export function setRadioLevel(level) {
  userLevel = Math.max(0, Math.min(1, Number(level) || 0));
  if (master) master.gain.value = MASTER_LEVEL * userLevel * (muted ? 0 : 1);
}

export function setRadioMuted(next) {
  muted = Boolean(next);
  if (master) master.gain.value = MASTER_LEVEL * userLevel * (muted ? 0 : 1);
}

/** Close the comms context when a mission unmounts. The next transmission
 *  rebuilds it lazily, so the menu never inherits a live context. */
export function disposeRadioAudio() {
  if (context) context.close().catch(() => {});
  context = null;
  master = null;
  noiseBuffer = null;
  noiseSampleRate = 0;
  muted = false;
}

export function playCommsOpen() {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.0001, now);
  envelope.gain.exponentialRampToValueAtTime(0.2, now + 0.005);
  envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
  envelope.connect(master);

  for (const [frequency, level] of [
    [880, 0.55],
    [1760, 0.28],
  ]) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, now);
    osc.frequency.exponentialRampToValueAtTime(frequency * 2, now + 0.04);
    const mix = ctx.createGain();
    mix.gain.value = level;
    osc.connect(mix);
    mix.connect(envelope);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  window.setTimeout(() => envelope.disconnect(), 120);
}

export function playCommsClose() {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const source = ctx.createBufferSource();
  source.buffer = noiseFor(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 2600;

  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.0001, now);
  envelope.gain.exponentialRampToValueAtTime(0.075, now + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

  source.connect(filter);
  filter.connect(envelope);
  envelope.connect(master);
  source.start(now);
  source.stop(now + 0.06);

  window.setTimeout(() => envelope.disconnect(), 140);
}
