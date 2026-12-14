/**
 * Ghost path codec: a best run recorded as a timed list of positions and yaw,
 * then replayed as a translucent hull.
 *
 * The recording must survive a storage write, so it is packed into a base64
 * string of little-endian int16s instead of JSON floats: 10 bytes per sample,
 * about 6 KB for a minute of flight.
 *
 * Every sample carries its own timestamp. A fixed rate would be smaller, but
 * real frame times never divide evenly into it, and a ghost that runs even 5 %
 * slower than the run it copied is not a race. Position resolution is 5 cm
 * over a ±1638 m range (every arena fits), time resolution 20 ms, and yaw is
 * stored as a fraction of a full turn.
 *
 * Pitch and roll are not stored: the replay derives attitude from the path, so
 * a ghost banks into its own turns.
 */
export const GHOST_RATE = 8;
const POSITION_STEP = 0.05;
const TIME_STEP = 0.02;
const YAW_LIMIT = 32000;
const STRIDE = 5;

function quantise(value) {
  const units = Math.round(value / POSITION_STEP);
  return Math.max(-32767, Math.min(32767, units));
}

function quantiseYaw(yaw) {
  const wrapped = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  return Math.round((wrapped / Math.PI) * YAW_LIMIT);
}

function bytesToBase64(bytes) {
  if (typeof btoa !== 'function') return '';
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(text) {
  if (typeof atob !== 'function' || typeof text !== 'string') return null;
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Collects samples during a run. `capture` is called every frame with the
 * mission clock and writes one sample per 1/rate second.
 */
export function createGhostRecorder(rate = GHOST_RATE) {
  const frames = [];
  let nextAt = 0;
  let duration = 0;

  return {
    capture(t, position, yaw) {
      if (!Number.isFinite(t) || !position || t < nextAt) return false;
      nextAt = t + 1 / rate;
      frames.push(
        Math.round(t / TIME_STEP),
        quantise(position.x),
        quantise(position.y),
        quantise(position.z),
        quantiseYaw(yaw)
      );
      duration = t;
      return true;
    },
    get sampleCount() {
      return frames.length / STRIDE;
    },
    /** The packed track, or null for a run too short to race. */
    build() {
      if (frames.length < STRIDE * 2 || duration < 2) return null;
      const packed = new Int16Array(frames);
      const data = bytesToBase64(new Uint8Array(packed.buffer));
      if (!data) return null;
      return {
        version: 1,
        rate,
        duration: Math.round(duration * 100) / 100,
        samples: frames.length / STRIDE,
        data,
      };
    },
  };
}

/** Unpack a stored track into int16 frames for the sampler. */
export function decodeGhostTrack(track) {
  if (!track || typeof track.data !== 'string' || !track.data) return null;
  const bytes = base64ToBytes(track.data);
  if (!bytes || bytes.byteLength < STRIDE * 2 * 2) return null;
  const frames = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  return {
    frames,
    rate: Math.max(1, Math.min(30, Number(track.rate) || GHOST_RATE)),
    duration: Math.max(0, Number(track.duration) || 0),
    samples: Math.floor(frames.length / STRIDE),
    timeAt: (index) => frames[index * STRIDE] * TIME_STEP,
  };
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Shortest-arc yaw interpolation, so a ghost never spins the long way. */
function lerpAngle(a, b, t) {
  let delta = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

/**
 * The ghost pose at run time `t`. Timestamps are searched, not assumed, so a
 * frame-rate dip during the original run replays at the right speed.
 * `finished` lets the caller hide a ghost that has already landed while the
 * player is still flying.
 */
export function sampleGhostTrack(track, t) {
  if (!track || track.samples < 2 || !Number.isFinite(t)) return null;
  const timeAt = track.timeAt;
  const last = track.samples - 1;
  const at = (index, slot) => track.frames[index * STRIDE + slot] * POSITION_STEP;
  const yawAt = (index) => (track.frames[index * STRIDE + 4] / YAW_LIMIT) * Math.PI;

  if (t <= timeAt(0)) {
    return { x: at(0, 1), y: at(0, 2), z: at(0, 3), yaw: yawAt(0), finished: false };
  }
  if (t >= timeAt(last)) {
    return { x: at(last, 1), y: at(last, 2), z: at(last, 3), yaw: yawAt(last), finished: true };
  }

  // Binary search for the sample pair that brackets `t`.
  let lo = 0;
  let hi = last;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (timeAt(mid) <= t) lo = mid;
    else hi = mid;
  }
  const span = timeAt(hi) - timeAt(lo);
  const f = span > 0 ? Math.min(1, Math.max(0, (t - timeAt(lo)) / span)) : 0;
  return {
    x: lerp(at(lo, 1), at(hi, 1), f),
    y: lerp(at(lo, 2), at(hi, 2), f),
    z: lerp(at(lo, 3), at(hi, 3), f),
    yaw: lerpAngle(yawAt(lo), yawAt(hi), f),
    finished: false,
  };
}
