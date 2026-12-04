import * as THREE from 'three';

/**
 * Rotor downwash: a ground-anchored ring of dust (or snow/spray) that blooms
 * under the drone when it is low and the rotors are loaded.
 *
 * One `THREE.Points` draws every puff, and the round sprite is computed from
 * gl_PointCoord, so there is no texture and no second material. Puffs live in a
 * fixed pool: spawning overwrites the oldest slot, so a long hover can never
 * grow the buffer.
 */

const MAX_PUFFS = 84;
const MAX_ALTITUDE = 5;
const PUFF_LIFE = 1.05;

export function createRotorDownwash({
  getHeightAt = () => 0,
  color = '#c9a678',
  maxAltitude = MAX_ALTITUDE,
} = {}) {
  const positions = new Float32Array(MAX_PUFFS * 3);
  const sizes = new Float32Array(MAX_PUFFS);
  const alphas = new Float32Array(MAX_PUFFS);
  const seeds = new Float32Array(MAX_PUFFS);

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const sizeAttr = new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage);
  const alphaAttr = new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage);
  const seedAttr = new THREE.BufferAttribute(seeds, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aSize', sizeAttr);
  geometry.setAttribute('aAlpha', alphaAttr);
  geometry.setAttribute('aSeed', seedAttr);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute float aSeed;
      varying float vAlpha;
      varying float vSeed;
      void main() {
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        // World-sized puff, clamped so a puff passing the camera cannot fill
        // the screen with one point sprite.
        gl_PointSize = min( aSize * ( 320.0 / max( 1.0, -mv.z ) ), 140.0 );
        vAlpha = aAlpha;
        vSeed = aSeed;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      varying float vSeed;
      void main() {
        float r = length( gl_PointCoord - 0.5 ) * 2.0;
        // Soft disc with a denser core, and an angular wobble on the falloff so
        // a close pass reads as a torn dust clod rather than a soap bubble.
        float angle = atan( gl_PointCoord.y - 0.5, gl_PointCoord.x - 0.5 );
        float wobble = 0.84 + 0.16 * sin( vSeed * 6.283 + angle * 4.0 );
        float alpha = smoothstep( 1.0, 0.2, r * wobble ) * ( 0.55 + 0.45 * smoothstep( 0.7, 0.0, r ) ) * vAlpha;
        if ( alpha <= 0.002 ) discard;
        gl_FragColor = vec4( uColor, alpha );
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'rotor-downwash';
  points.frustumCulled = false;
  points.renderOrder = 4;

  const puffs = Array.from({ length: MAX_PUFFS }, () => ({
    active: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    age: 0,
    life: PUFF_LIFE,
    size: 0,
    strength: 0,
  }));
  let cursor = 0;
  let spawnAccumulator = 0;

  function spawn(playerPos, throttle, boosting) {
    const puff = puffs[cursor];
    cursor = (cursor + 1) % MAX_PUFFS;

    const angle = Math.random() * Math.PI * 2;
    const radius = 1.5 + Math.random() * 1.3;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const x = playerPos.x + dx * radius;
    const z = playerPos.z + dz * radius;

    const speed = (5.5 + Math.random() * 4.0) * (0.55 + throttle * 0.55 + boosting * 0.25);

    puff.active = true;
    puff.x = x;
    puff.y = getHeightAt(x, z) + 0.1;
    puff.z = z;
    puff.vx = dx * speed;
    puff.vz = dz * speed;
    puff.vy = 0.35 + Math.random() * 0.5;
    puff.age = 0;
    puff.life = PUFF_LIFE * (0.75 + Math.random() * 0.45);
    puff.size = 0.5 + Math.random() * 0.45;
    puff.seed = Math.random();
    puff.strength = 0.5 + throttle * 0.5;
  }

  /**
   * @param {number} delta seconds
   * @param {{x:number,y:number,z:number}} playerPos
   * @param {number} throttle 0..1
   * @param {boolean} boosting
   */
  function update(delta, playerPos, throttle = 0, boosting = false) {
    if (!playerPos) return;

    const groundY = getHeightAt(playerPos.x, playerPos.z);
    const altitude = playerPos.y - groundY;
    const grounded = altitude < maxAltitude && throttle > 0.12;

    if (grounded) {
      // Rate rises with collective: a hover trickles, a full-throttle skim
      // throws a visible ring.
      const rate = 26 + throttle * 70 + (boosting ? 40 : 0);
      spawnAccumulator += rate * delta;
      let guard = 0;
      while (spawnAccumulator >= 1 && guard < 6) {
        spawnAccumulator -= 1;
        spawn(playerPos, throttle, boosting);
        guard++;
      }
    } else {
      spawnAccumulator = 0;
    }

    let anyActive = false;
    for (let i = 0; i < MAX_PUFFS; i++) {
      const puff = puffs[i];
      if (!puff.active) continue;
      puff.age += delta;
      if (puff.age >= puff.life) {
        puff.active = false;
        alphas[i] = 0;
        continue;
      }

      const drag = Math.max(0, 1 - delta * 2.1);
      puff.vx *= drag;
      puff.vz *= drag;
      puff.vy = puff.vy * drag + 0.25 * delta;

      puff.x += puff.vx * delta;
      puff.y += puff.vy * delta;
      puff.z += puff.vz * delta;

      const life = puff.age / puff.life;
      const fadeIn = Math.min(1, puff.age / 0.09);
      const fadeOut = 1 - life;

      positions[i * 3] = puff.x;
      positions[i * 3 + 1] = puff.y;
      positions[i * 3 + 2] = puff.z;
      sizes[i] = (puff.size + life * 0.8) * 1.4;
      seeds[i] = puff.seed;
      // Weighted toward the ground: dust thins out as it rises, so the ring
      // stays legible instead of fogging the whole frame.
      alphas[i] = fadeIn * fadeOut * fadeOut * 0.46 * puff.strength;
      anyActive = true;
    }

    if (anyActive) {
      positionAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
      alphaAttr.needsUpdate = true;
      seedAttr.needsUpdate = true;
    }
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { points, update, dispose };
}
