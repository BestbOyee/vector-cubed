import * as THREE from 'three';

/**
 * 3D positional audio for hostiles and missiles.
 *
 * `THREE.PositionalAudio` wraps a Web Audio PannerNode, so panning and the
 * Doppler shift come from the audio graph itself: the panner's `dopplerFactor`
 * pitches a source up as it closes on the listener and drops it as it passes.
 * No manual f = f0·(v+vr)/(v+vs) bookkeeping is needed — the browser solves it
 * from the moving source positions three writes each frame.
 *
 * Occlusion is a terrain test: the line from the listener to a source is
 * sampled against the map's heightfield, and a blocked line closes the source's
 * low-pass filter down to a muffled band. That is what makes a canyon wall or a
 * building between you and a hostile audible as a change in timbre rather than
 * a change in volume.
 *
 * The listener shares the mission's AudioContext (three's AudioContext
 * singleton is pointed at it), so teardown closes one context per world.
 */
const SAMPLE_FILES = {
  engine: '/audio/engine.mp3',
  thrust: '/audio/afterburner.mp3',
};

const OCCLUSION_INTERVAL = 0.2;
const CLEAR_CUTOFF = 5200;
const MUFFLED_CUTOFF = 620;

export function createSpatialAudio(camera, { getGroundHeight = () => 0 } = {}) {
  if (typeof window === 'undefined') return null;

  const listener = new THREE.AudioListener();
  camera.add(listener);
  const ctx = listener.context;
  const buffers = {};
  const sources = new Set();
  const tmp = new THREE.Vector3();
  let disposed = false;
  let occlusionTimer = 0;

  const load = async (key, url) => {
    try {
      const response = await fetch(url);
      const data = await response.arrayBuffer();
      buffers[key] = await ctx.decodeAudioData(data);
    } catch {
      // A missing sample leaves the spatial layer silent; the procedural graph
      // still carries the mission.
    }
  };
  for (const [key, url] of Object.entries(SAMPLE_FILES)) load(key, url);

  const isOccluded = (from, to) => {
    const steps = 6;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      const z = from.z + (to.z - from.z) * t;
      if (getGroundHeight(x, z) > y + 0.4) return true;
    }
    return false;
  };

  return {
    get ready() {
      return Boolean(buffers.engine);
    },
    /**
     * Attach a looping positional source to an object. Returns a handle for
     * `detach`, or null while the sample is still decoding.
     */
    attach(object3d, { buffer = 'engine', volume = 0.22, refDistance = 12, rolloff = 1.1, rate = 1 } = {}) {
      if (disposed || !buffers[buffer]) return null;
      const audio = new THREE.PositionalAudio(listener);
      audio.setBuffer(buffers[buffer]);
      audio.setLoop(true);
      audio.setVolume(volume);
      audio.setRefDistance(refDistance);
      audio.setRolloffFactor(rolloff);
      audio.setPlaybackRate(rate);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = CLEAR_CUTOFF;
      audio.setFilter(filter);
      if (audio.panner) {
        audio.panner.dopplerFactor = 1.4;
        audio.panner.speedOfSound = 343;
      }
      object3d.add(audio);
      audio.play();
      const entry = { audio, object3d, filter, occluded: false };
      sources.add(entry);
      return entry;
    },
    detach(entry) {
      if (!entry) return;
      sources.delete(entry);
      try {
        entry.audio.stop();
      } catch {
        // already stopped
      }
      entry.audio.removeFromParent();
      entry.filter.disconnect();
    },
    /** Occlusion refresh at 5 Hz; the panner itself updates every frame. */
    update(playerPos, delta) {
      if (disposed) return;
      occlusionTimer -= delta;
      if (occlusionTimer > 0) return;
      occlusionTimer = OCCLUSION_INTERVAL;
      for (const entry of sources) {
        entry.object3d.getWorldPosition(tmp);
        const occluded = isOccluded(playerPos, tmp);
        if (occluded === entry.occluded) continue;
        entry.occluded = occluded;
        entry.filter.frequency.setTargetAtTime(
          occluded ? MUFFLED_CUTOFF : CLEAR_CUTOFF,
          ctx.currentTime,
          0.12
        );
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of sources) {
        try {
          entry.audio.stop();
        } catch {
          // already stopped
        }
        entry.audio.removeFromParent();
        entry.filter.disconnect();
      }
      sources.clear();
      camera.remove(listener);
    },
  };
}
