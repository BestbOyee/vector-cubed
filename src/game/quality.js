/**
 * Device-aware graphics quality.
 *
 * Two separate jobs live here:
 *
 * 1. `detectQualityPreset()` picks a starting preset from the machine itself
 *    (GPU string, core count, memory, ChromeOS). A school Chromebook lands on
 *    `low`, a discrete gaming laptop lands on `high`, so the default no longer
 *    assumes a fast GPU.
 * 2. `createAdaptiveResolution()` is a runtime governor for fill rate. It
 *    watches the render interval and only trims the render scale below the
 *    preset's own value when frames are actually late, then climbs back once
 *    the GPU has headroom. A fast laptop therefore never renders below its
 *    chosen resolution, and a weak one becomes playable instead of dropping
 *    every frame.
 *
 * Nothing here touches geometry, lighting or post-processing: quality *look*
 * is still the preset's job. This only decides how many pixels it is drawn at.
 */

const SOFTWARE_GPU = /swiftshader|llvmpipe|software|basic render|microsoft basic/i;
const STRONG_GPU = /(rtx|gtx|geforce|quadro|radeon rx|radeon pro|apple m\d|arc a\d|iris xe max)/i;
// Mobile-class GPUs (Chromebooks, tablets) are the frame-rate bottleneck here no
// matter how many cores or gigabytes sit next to them.
const MOBILE_GPU = /(mali|adreno|powervr|videocore|tegra|gma)/i;
// Intel's low-end integrated parts. Iris and up is a different class.
const WEAK_INTEGRATED = /(hd|uhd) graphics/i;
const IRIS_GPU = /iris/i;

/** Read the unmasked GPU string once; browsers that hide it return ''. */
function readGpuName() {
  if (typeof document === 'undefined') return '';
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info
      ? `${gl.getParameter(info.UNMASKED_VENDOR_WEBGL)} ${gl.getParameter(info.UNMASKED_RENDERER_WEBGL)}`
      : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext?.();
    return String(name || '');
  } catch {
    return '';
  }
}

/**
 * `low` | `medium` | `high`. Deliberately conservative about `high`: an
 * unknown GPU only earns it with plenty of cores and memory, so a slow machine
 * never starts on a budget it cannot hold.
 */
export function detectQualityPreset() {
  if (typeof navigator === 'undefined') return 'medium';
  const gpu = readGpuName();
  const cores = Number(navigator.hardwareConcurrency) || 4;
  // deviceMemory is Chromium-only (GB, capped at 8).
  const memory = Number(navigator.deviceMemory) || 0;
  const chromeOs = /cros/i.test(navigator.userAgent || '');

  if (gpu) {
    if (SOFTWARE_GPU.test(gpu)) return 'low';
    if (STRONG_GPU.test(gpu)) return 'high';
    // GPU class wins over the CPU: a Mali or UHD flanked by eight cores is
    // still a low-budget renderer, which is exactly the school-Chromebook case.
    if (MOBILE_GPU.test(gpu) || WEAK_INTEGRATED.test(gpu)) return 'low';
    if (IRIS_GPU.test(gpu)) return cores >= 8 && memory >= 8 ? 'medium' : 'low';
  }
  // ChromeOS devices are fanless budget hardware even when the GPU string is
  // hidden, so this is the safest floor.
  if (chromeOs) return 'low';
  if (cores <= 4 || (memory && memory <= 4)) return 'low';
  if (cores >= 8 && (!memory || memory >= 8)) return 'high';
  return 'medium';
}

/** Frame budget the governor aims at, derived from the player's FPS cap. */
export function targetFrameMs(fpsTarget) {
  const cap = Number(fpsTarget) || 0;
  return cap > 0 ? 1000 / cap : 1000 / 60;
}

const FLOOR = 0.5;
const SLOW_FACTOR = 1.35;
const FAST_FACTOR = 0.95;
// Drop fast, climb slowly: a dip should be fixed immediately, but returning to
// full resolution must not oscillate around the threshold.
const SLOW_WINDOW_MS = 800;
const FAST_WINDOW_MS = 900;
const STEP_DOWN = 0.08;
const STEP_UP = 0.05;
const WARMUP_MS = 1500;

/**
 * Resolution governor. `apply(scale)` receives the new pixel ratio; the caller
 * owns the renderer/composer so this stays free of three.js.
 */
export function createAdaptiveResolution({ apply, min = FLOOR, max = 1, fpsTarget = 0 }) {
  let scale = max;
  let lower = min;
  let upper = max;
  let budget = targetFrameMs(fpsTarget);
  let slowFor = 0;
  let fastFor = 0;
  let startedAt = 0;
  let samples = 0;

  const step = (next) => {
    scale = Math.min(upper, Math.max(lower, next));
    slowFor = 0;
    fastFor = 0;
    apply(scale);
  };

  return {
    get scale() {
      return scale;
    },
    /** Re-clamp after a settings change (render scale, FPS cap, preset). */
    setBounds({ min: nextMin, max: nextMax, fpsTarget: nextTarget } = {}) {
      if (Number.isFinite(nextMin)) lower = Math.max(FLOOR, nextMin);
      if (Number.isFinite(nextMax)) upper = Math.max(lower, nextMax);
      if (nextTarget !== undefined) budget = targetFrameMs(nextTarget);
      if (scale > upper) step(upper);
      else if (scale < lower) step(lower);
      return scale;
    },
    /** Start again from the requested render scale (user changed it). */
    reset(next = upper) {
      startedAt = 0;
      samples = 0;
      step(next);
    },
    /** Feed one rendered frame's wall-clock interval. */
    sample(frameMs) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!startedAt) startedAt = now;
      samples += 1;
      // Shader compilation and the first world frames are always slow; letting
      // them count would pin a capable laptop to a low resolution for the run.
      // Time is the real guard; the frame count only skips a handful of
      // first-frame stutters. At 3 fps a 30-frame counter would delay
      // adaptation by ten seconds, which is most of a firefight.
      if (samples < 8 || now - startedAt < WARMUP_MS) return;
      // A hidden tab, a resize or a shader compile can produce a multi-second
      // frame; only those are ignored. Everything slower than the budget counts,
      // so a machine that renders at 4 fps still gets adaptation.
      if (!Number.isFinite(frameMs) || frameMs <= 1 || frameMs > 800) {
        slowFor = 0;
        fastFor = 0;
        return;
      }
      if (frameMs > budget * SLOW_FACTOR) {
        slowFor += frameMs;
        fastFor = 0;
      } else if (frameMs < budget * FAST_FACTOR) {
        fastFor += frameMs;
        slowFor = 0;
      } else {
        slowFor = 0;
        fastFor = 0;
      }
      if (slowFor >= SLOW_WINDOW_MS && scale > lower) {
        step(Number((scale - STEP_DOWN).toFixed(2)));
      } else if (fastFor >= FAST_WINDOW_MS && scale < upper) {
        // Proportional climb: far from the ceiling it recovers in a few steps,
        // near it the steps shrink so the scale cannot pump around the target.
        const up = Math.max(STEP_UP, (upper - scale) * 0.3);
        step(Number((scale + up).toFixed(2)));
      }
    },
  };
}
