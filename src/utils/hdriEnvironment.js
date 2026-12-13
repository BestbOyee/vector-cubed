import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { createEnvironment } from './atmosphere';

/**
 * Image-based lighting from a real 1K HDR panorama (Poly Haven, CC0).
 *
 * The procedural equirect in `atmosphere.js` only carries a colour gradient,
 * so metal had nothing bright to reflect. A photographed sky gives the hull
 * real specular glints, a horizon line and sun bounce.
 *
 * The panorama feeds `scene.environment` only — the shader sky dome stays the
 * visible backdrop, because each arena's sky is part of its identity.
 *
 * The load is asynchronous; `onReady` fires with the PMREM texture. If the
 * fetch or decode fails the procedural gradient is used instead, so a blocked
 * asset never leaves the scene unlit.
 */
export const HDRI_PRESETS = {
  day: '/textures/sky/kloppenheim_06_puresky_1k.hdr',
  sunset: '/textures/sky/venice_sunset_1k.hdr',
  night: '/textures/sky/moonless_golf_1k.hdr',
};

export function createHdriEnvironment(renderer, presetName, { colors, onReady } = {}) {
  const preset = HDRI_PRESETS[presetName] ? presetName : 'day';
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  let target = null;
  let disposed = false;
  let ready = false;

  const apply = (envTarget) => {
    if (disposed) {
      envTarget.dispose();
      return;
    }
    target = envTarget;
    ready = true;
    onReady?.(envTarget.texture);
  };

  const fallback = () => {
    if (disposed) return;
    apply(pmrem.fromEquirectangular(proceduralEquirect(colors)));
    pmrem.dispose();
  };

  new RGBELoader().load(
    HDRI_PRESETS[preset],
    (texture) => {
      if (disposed) {
        texture.dispose();
        pmrem.dispose();
        return;
      }
      texture.mapping = THREE.EquirectangularReflectionMapping;
      const envTarget = pmrem.fromEquirectangular(texture);
      texture.dispose();
      pmrem.dispose();
      apply(envTarget);
    },
    undefined,
    fallback
  );

  return {
    get texture() {
      return target?.texture ?? null;
    },
    get ready() {
      return ready;
    },
    dispose() {
      disposed = true;
      target?.dispose();
      target = null;
    },
  };
}

function proceduralEquirect({ zenithColor, horizonColor, groundColor } = {}) {
  // Built without a renderer: PMREM consumes a texture, so a tiny canvas is
  // enough and the fallback path cannot recurse into createEnvironment.
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const zenith = new THREE.Color(zenithColor ?? '#87ceeb');
  const horizon = new THREE.Color(horizonColor ?? '#ffffff');
  const ground = new THREE.Color(groundColor ?? '#444444');
  const gradient = ctx.createLinearGradient(0, 0, 0, 64);
  gradient.addColorStop(0, `#${zenith.getHexString()}`);
  gradient.addColorStop(0.48, `#${horizon.getHexString()}`);
  gradient.addColorStop(0.52, `#${horizon.clone().lerp(ground, 0.55).getHexString()}`);
  gradient.addColorStop(1, `#${ground.clone().multiplyScalar(0.55).getHexString()}`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Kept exported for the set of maps that still want the cheap procedural fill.
export { createEnvironment };
