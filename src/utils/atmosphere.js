import * as THREE from 'three';

/**
 * Shared atmospheric VFX. Everything here is procedural (canvas sprites,
 * BufferGeometry point fields) and every system follows the player so the
 * weather never runs out at the arena edge.
 */

// Particle sizes are in screen pixels (sizeAttenuation is off): a world-space
// sprite that drifts within a metre of the camera would otherwise fill the
// screen as a giant glowing blob.
const PARTICLE_PRESETS = {
  snow: {
    color: '#eaf6ff',
    count: 1500,
    size: 3,
    opacity: 0.85,
    area: 180,
    height: 55,
    fall: 4.5,
    driftX: 1.5,
    driftZ: 0.6,
    sprite: 'soft',
    blending: THREE.NormalBlending,
    groundHug: 8,
  },
  rain: {
    color: '#b9d2e0',
    count: 1900,
    size: 9,
    opacity: 0.5,
    area: 150,
    height: 58,
    fall: 27,
    driftX: 2.2,
    driftZ: 5.5,
    sprite: 'streak',
    blending: THREE.NormalBlending,
    groundHug: 8,
  },
  embers: {
    color: '#ff9a4d',
    count: 850,
    size: 2.6,
    opacity: 0.9,
    area: 150,
    height: 48,
    rise: 2.6,
    driftX: 1.2,
    driftZ: 0.5,
    sprite: 'soft',
    blending: THREE.AdditiveBlending,
    pulse: true,
    groundHug: 8,
  },
  fireflies: {
    color: '#5eead4',
    count: 420,
    size: 4,
    opacity: 0.95,
    area: 130,
    height: 22,
    drift: 0.5,
    sprite: 'soft',
    blending: THREE.AdditiveBlending,
    pulse: true,
    groundHug: 6,
  },
  pollen: {
    color: '#ffe9a8',
    count: 500,
    size: 2.6,
    opacity: 0.6,
    area: 130,
    height: 30,
    drift: 0.45,
    driftX: 0.5,
    sprite: 'soft',
    blending: THREE.AdditiveBlending,
    pulse: true,
    groundHug: 8,
  },
  dust: {
    color: '#e6c79c',
    count: 1100,
    size: 3,
    opacity: 0.42,
    area: 175,
    height: 44,
    drift: 0.9,
    driftX: 6.0,
    driftZ: 1.8,
    sprite: 'soft',
    blending: THREE.NormalBlending,
    groundHug: 8,
  },
  motes: {
    color: '#a5b4fc',
    count: 480,
    size: 3,
    opacity: 0.55,
    area: 145,
    height: 36,
    drift: 0.4,
    sprite: 'soft',
    blending: THREE.AdditiveBlending,
    pulse: true,
    groundHug: 8,
  },
};

function createSpriteTexture(kind) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  if (kind === 'streak') {
    const gradient = ctx.createLinearGradient(0, 4, 0, size - 4);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(size * 0.44, 3, size * 0.12, size - 6);
  } else {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.6)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * A soft-sprite particle field that recentres on the player each frame.
 * Positions are stored local to the field so motion wraps inside the box
 * instead of running off toward the horizon.
 */
export function createParticleField({ type, color, count, size, opacity }) {
  const preset = PARTICLE_PRESETS[type];
  if (!preset) return null;

  const total = count ?? preset.count;
  const area = preset.area;
  const height = preset.height;
  const baseColor = new THREE.Color(color ?? preset.color);

  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const phases = new Float32Array(total);
  const variation = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    positions[i * 3] = (Math.random() - 0.5) * area;
    positions[i * 3 + 1] = Math.random() * height;
    positions[i * 3 + 2] = (Math.random() - 0.5) * area;
    phases[i] = Math.random() * Math.PI * 2;
    variation[i] = 0.7 + Math.random() * 0.3;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const spriteTexture = createSpriteTexture(preset.sprite);
  const material = new THREE.PointsMaterial({
    color: '#ffffff',
    map: spriteTexture,
    size: size ?? preset.size,
    transparent: true,
    opacity: opacity ?? preset.opacity,
    alphaTest: 0.02,
    depthWrite: false,
    sizeAttenuation: false,
    vertexColors: true,
    blending: preset.blending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 5;

  const colorAttr = geometry.attributes.color;
  const half = area / 2;

  // Initial colours so nothing renders pure white on the first frame.
  for (let i = 0; i < total; i++) {
    colors[i * 3] = baseColor.r * variation[i];
    colors[i * 3 + 1] = baseColor.g * variation[i];
    colors[i * 3 + 2] = baseColor.b * variation[i];
  }
  colorAttr.needsUpdate = true;

  function update(delta, elapsed, playerPos) {
    points.position.set(playerPos.x, playerPos.y - preset.groundHug, playerPos.z);

    const pos = geometry.attributes.position.array;

    for (let i = 0; i < total; i++) {
      const ix = i * 3;
      let x = pos[ix];
      let y = pos[ix + 1];
      let z = pos[ix + 2];
      const phase = phases[i];

      if (type === 'snow') {
        y -= preset.fall * delta;
        x += (Math.sin(elapsed * 0.8 + phase) * 0.6 + preset.driftX) * delta;
        z += (Math.cos(elapsed * 0.55 + phase * 0.7) * 0.4 + preset.driftZ) * delta;
      } else if (type === 'rain') {
        y -= preset.fall * delta;
        x += preset.driftX * delta;
        z += preset.driftZ * delta;
      } else if (type === 'embers') {
        y += (preset.rise + Math.sin(elapsed * 2.4 + phase) * 0.6) * delta;
        x += Math.sin(elapsed * 1.3 + phase * 1.7) * preset.driftX * delta;
        z += Math.cos(elapsed * 1.1 + phase) * preset.driftZ * delta;
      } else if (type === 'fireflies') {
        x += Math.cos(elapsed * 0.6 + phase) * preset.drift * delta;
        y += Math.sin(elapsed * 0.9 + phase * 1.3) * preset.drift * delta;
        z += Math.sin(elapsed * 0.5 + phase * 2.1) * preset.drift * delta;
      } else {
        // pollen / dust / motes: slow drifting haze
        x += (Math.sin(elapsed * 0.4 + phase) * preset.drift + (preset.driftX ?? 0)) * delta;
        y += Math.sin(elapsed * 0.7 + phase) * 0.35 * delta;
        z += (preset.driftZ ?? 0) * delta;
      }

      if (x > half) x -= area;
      else if (x < -half) x += area;
      if (z > half) z -= area;
      else if (z < -half) z += area;

      if (y < 0) y += height;
      else if (y > height) y -= height;

      pos[ix] = x;
      pos[ix + 1] = y;
      pos[ix + 2] = z;
    }
    geometry.attributes.position.needsUpdate = true;

    if (preset.pulse) {
      const pulseColors = geometry.attributes.color.array;
      const speed = type === 'embers' ? 3.2 : type === 'pollen' ? 1.1 : 1.8;
      for (let i = 0; i < total; i++) {
        const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(elapsed * speed + phases[i]));
        const v = variation[i] * glow;
        pulseColors[i * 3] = baseColor.r * v;
        pulseColors[i * 3 + 1] = baseColor.g * v;
        pulseColors[i * 3 + 2] = baseColor.b * v;
      }
      colorAttr.needsUpdate = true;
    }
  }

  function dispose() {
    geometry.dispose();
    spriteTexture.dispose();
    material.dispose();
  }

  return { points, update, dispose };
}

/**
 * Soft cloud puffs in a fixed world-height band. They follow the player
 * horizontally so they stay reachable for a whole 800 m arena crossing.
 */
export function createCloudLayer({ count = 320, color = '#f8fafc', opacity = 0.5, area = 700, baseY = 82, spreadY = 52, size = 14 }) {
  if (count <= 0) return null;

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const drift = new Float32Array(count);
  const baseColor = new THREE.Color(color);
  const half = area / 2;

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * area;
    positions[i * 3 + 1] = baseY + Math.random() * spreadY;
    positions[i * 3 + 2] = (Math.random() - 0.5) * area;
    drift[i] = 0.6 + Math.random() * 1.4;

    const shade = 0.72 + Math.random() * 0.28;
    colors[i * 3] = baseColor.r * shade;
    colors[i * 3 + 1] = baseColor.g * shade;
    colors[i * 3 + 2] = baseColor.b * shade;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const spriteTexture = createSpriteTexture('soft');
  const material = new THREE.PointsMaterial({
    color: '#ffffff',
    map: spriteTexture,
    size,
    transparent: true,
    opacity,
    alphaTest: 0.01,
    depthWrite: false,
    sizeAttenuation: true,
    vertexColors: true,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 4;

  function update(delta, elapsed, playerPos) {
    points.position.x = playerPos.x;
    points.position.z = playerPos.z;

    const pos = geometry.attributes.position.array;
    for (let i = 0; i < count; i++) {
      const ix = i * 3;
      let z = pos[ix + 2] + drift[i] * delta;
      if (z > half) z -= area;
      pos[ix + 2] = z;
      // Gentle vertical breathing keeps the layer from looking like a plane.
      pos[ix + 1] = baseY + spreadY * 0.5 + Math.sin(elapsed * 0.15 + i) * spreadY * 0.5;
    }
    geometry.attributes.position.needsUpdate = true;
  }

  function dispose() {
    geometry.dispose();
    spriteTexture.dispose();
    material.dispose();
  }

  return { points, update, dispose };
}

/**
 * Valley mist: a stack of soft, drifting sheets that sit at a fixed altitude,
 * so they only appear where the terrain drops below them (canyon floors,
 * river channels) and disappear as the drone climbs above the inversion.
 * The sheets follow the player horizontally and tile a procedural blotch
 * texture, so the layer never runs out at the arena edge.
 */
export function createValleyMist({
  level = -50,
  color = '#dfe8f0',
  opacity = 0.45,
  area = 1600,
  layers = 3,
  spread = 9,
  scale = 2.6,
  drift = 0.006,
} = {}) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  // Soft blobs drawn nine times (wrapped) so the texture tiles seamlessly.
  for (let i = 0; i < 110; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const radius = 24 + Math.random() * 86;
    const alpha = 0.06 + Math.random() * 0.2;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const gradient = ctx.createRadialGradient(
          x + ox * size, y + oy * size, 0,
          x + ox * size, y + oy * size, radius
        );
        gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x + ox * size, y + oy * size, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const geometry = new THREE.PlaneGeometry(area, area);
  geometry.rotateX(-Math.PI / 2);

  const group = new THREE.Group();
  group.name = 'valley-mist';

  const sheetTextures = [];
  const sheetMaterials = [];

  for (let i = 0; i < layers; i++) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(scale + i * 0.35, scale + i * 0.35);
    texture.colorSpace = THREE.SRGBColorSpace;
    sheetTextures.push(texture);

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      color,
      transparent: true,
      opacity: opacity * (1 - i * 0.32),
      depthWrite: false,
      side: THREE.FrontSide,
      fog: true,
    });
    sheetMaterials.push(material);

    const sheet = new THREE.Mesh(geometry, material);
    sheet.position.y = level + i * spread;
    sheet.renderOrder = 3;
    group.add(sheet);
  }

  function update(delta, elapsed, playerPos) {
    group.position.x = playerPos.x;
    group.position.z = playerPos.z;

    for (let i = 0; i < sheetTextures.length; i++) {
      const texture = sheetTextures[i];
      const speed = drift * delta * (1 + i * 0.5);
      texture.offset.x = (texture.offset.x + speed) % 1;
      texture.offset.y = (texture.offset.y + speed * 0.6) % 1;
    }
  }

  function dispose() {
    geometry.dispose();
    sheetTextures.forEach(texture => texture.dispose());
    sheetMaterials.forEach(material => material.dispose());
  }

  return { group, update, dispose };
}

/** Fixed-size star shell that travels with the player (orbital sky). */
export function createStarField({ count = 1800, radius = 620 } = {}) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const tints = [
    [1.0, 1.0, 1.0],
    [0.78, 0.88, 1.0],
    [1.0, 0.9, 0.78],
    [0.85, 0.95, 1.0],
  ];

  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const cosPhi = Math.random() * 2 - 1;
    const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
    const r = radius * (0.85 + Math.random() * 0.15);

    positions[i * 3] = Math.cos(theta) * sinPhi * r;
    positions[i * 3 + 1] = cosPhi * r;
    positions[i * 3 + 2] = Math.sin(theta) * sinPhi * r;

    const tint = tints[i % tints.length];
    const brightness = 0.45 + Math.random() * 0.55;
    colors[i * 3] = tint[0] * brightness;
    colors[i * 3 + 1] = tint[1] * brightness;
    colors[i * 3 + 2] = tint[2] * brightness;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 1.7,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -900;

  function update(delta, elapsed, playerPos) {
    points.position.copy(playerPos);
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { points, update, dispose };
}

/**
 * Storm flash: one light plus a screen-wide exposure kick. The flash decays
 * fast with a second bump so it reads as lightning instead of a lamp.
 */
export function createLightningFlash({ color = '#dbeafe' } = {}) {
  // Physical units: the flash sits ~130 m above the drone, so a candela
  // intensity in the thousands is only a modest illuminance at the ground.
  const light = new THREE.PointLight(color, 0, 0, 2);
  const flashState = { flash: 0 };
  let timer = 2.5 + Math.random() * 4;
  let secondary = 0;

  function update(delta, elapsed, playerPos) {
    const x = playerPos.x + (Math.random() - 0.5) * 220;
    const z = playerPos.z + (Math.random() - 0.5) * 220;
    light.position.set(x, playerPos.y + 130, z);

    timer -= delta;
    if (timer <= 0) {
      flashState.flash = 1;
      secondary = 0.35;
      timer = 3.5 + Math.random() * 6.5;
    }

    if (secondary > 0) {
      secondary = Math.max(0, secondary - delta * 6);
      flashState.flash = Math.max(flashState.flash, secondary);
    }
    if (flashState.flash > 0) {
      flashState.flash = Math.max(0, flashState.flash - delta * 2.8);
    }
    light.intensity = 30000 * flashState.flash;
  }

  function dispose() {
    light.dispose?.();
  }

  return { light, update, dispose, state: flashState };
}

/**
 * Procedural sky environment (gradient equirect -> PMREM) so metal surfaces
 * reflect the biome sky instead of rendering black. Also gives every material
 * a soft image-based fill that the hemisphere light cannot provide.
 */
export function createEnvironment(renderer, { zenithColor = '#87ceeb', horizonColor = '#ffffff', groundColor = '#444444' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  const zenith = new THREE.Color(zenithColor);
  const horizon = new THREE.Color(horizonColor);
  const ground = new THREE.Color(groundColor);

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

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromEquirectangular(texture);
  texture.dispose();
  pmrem.dispose();

  return {
    texture: target.texture,
    dispose: () => target.dispose(),
  };
}
