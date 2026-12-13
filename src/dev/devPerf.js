import Stats from 'stats-gl';

/**
 * Dev-only performance overlay (stats-gl).
 *
 * The flight loop owns the render call, so the overlay is a module singleton:
 * `GameSession` creates it once the world exists (DEV account only) and the
 * loop brackets `composer.render` with `perfBegin`/`perfEnd`. Without that
 * bracket stats-gl can report FPS and CPU time but not GPU time.
 */
let stats = null;

export function createDevPerf(renderer) {
  disposeDevPerf();
  if (!renderer) return null;
  stats = new Stats({ trackGPU: true, trackCPT: true });
  stats.init(renderer);
  // Bottom-left: the command panel owns the top-left corner.
  stats.dom.style.position = 'fixed';
  // stats-gl writes `top: 0` in its own cssText, so clear it before anchoring
  // to the bottom edge.
  stats.dom.style.top = 'auto';
  stats.dom.style.bottom = '56px';
  stats.dom.style.left = '8px';
  stats.dom.style.zIndex = '70';
  document.body.appendChild(stats.dom);
  return stats;
}

export function disposeDevPerf() {
  if (!stats) return;
  stats.dom.remove();
  stats.dispose?.();
  stats = null;
}

export function perfBegin() {
  stats?.begin();
}

export function perfEnd() {
  stats?.end();
}

export function perfUpdate() {
  stats?.update();
}
