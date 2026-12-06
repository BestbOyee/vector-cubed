import * as THREE from 'three';

/**
 * Boost trail: a world-space stream of additive exhaust motes behind the two
 * thrusters. It is a `THREE.Points` pool like the downwash, so the GTAO
 * G-buffer pass skips it (that pass only hides points/lines; an alpha-zero
 * mesh still writes depth/normals and painted dark bars behind the drone).
 *
 * Motes spawn at the thruster mouths while boosting and stay in world space, so
 * the drone pulls away from its own trail. Spawning overwrites the oldest slot,
 * so the buffer never grows.
 */

const MAX_MOTES = 160;
const SPAWN_RATE = 170; // motes per second, both thrusters together
const MOTE_LIFE = 0.6;

export function createBoostTrail({
  color = '#7dd3fc',
  offsets = [
    { x: -0.5, y: -0.02, z: -0.62 },
    { x: 0.5, y: -0.02, z: -0.62 },
  ],
} = {}) {
  const positions = new Float32Array(MAX_MOTES * 3);
  const sizes = new Float32Array(MAX_MOTES);
  const alphas = new Float32Array(MAX_MOTES);

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const sizeAttr = new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage);
  const alphaAttr = new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aSize', sizeAttr);
  geometry.setAttribute('aAlpha', alphaAttr);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        gl_PointSize = min( aSize * ( 320.0 / max( 1.0, -mv.z ) ), 48.0 );
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float r = length( gl_PointCoord - 0.5 ) * 2.0;
        float alpha = smoothstep( 1.0, 0.15, r ) * vAlpha;
        if ( alpha <= 0.002 ) discard;
        gl_FragColor = vec4( uColor * alpha, alpha );
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'boost-trail';
  points.frustumCulled = false;
  points.renderOrder = 3;

  const motes = Array.from({ length: MAX_MOTES }, () => ({
    active: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    age: 0,
    life: MOTE_LIFE,
    size: 0,
  }));
  let cursor = 0;
  let spawnAccumulator = 0;

  const mount = new THREE.Vector3();

  function spawn(position, quaternion, velocity) {
    const mote = motes[cursor];
    cursor = (cursor + 1) % MAX_MOTES;

    const offset = offsets[(Math.random() * offsets.length) | 0];
    mount.set(offset.x, offset.y, offset.z).applyQuaternion(quaternion).add(position);

    mote.active = true;
    mote.x = mount.x + (Math.random() - 0.5) * 0.06;
    mote.y = mount.y + (Math.random() - 0.5) * 0.06;
    mote.z = mount.z + (Math.random() - 0.5) * 0.06;
    // The airframe leaves the mote behind; a little drag-relative drift and
    // upward wander keep the two streams from reading as a solid tube.
    mote.vx = -velocity.x * 0.1 + (Math.random() - 0.5) * 0.8;
    mote.vy = -velocity.y * 0.1 + 0.15 + Math.random() * 0.35;
    mote.vz = -velocity.z * 0.1 + (Math.random() - 0.5) * 0.8;
    mote.age = 0;
    mote.life = MOTE_LIFE * (0.7 + Math.random() * 0.6);
    mote.size = 0.18 + Math.random() * 0.12;
  }

  /**
   * @param {number} delta seconds
   * @param {{x:number,y:number,z:number}} position drone position
   * @param {{x:number,y:number,z:number,w:number}} quaternion drone orientation
   * @param {{x:number,y:number,z:number}} velocity drone velocity
   * @param {boolean} boosting
   */
  function update(delta, position, quaternion, velocity, boosting) {
    if (!position || !quaternion) return;

    if (boosting) {
      spawnAccumulator += SPAWN_RATE * delta;
      let guard = 0;
      while (spawnAccumulator >= 1 && guard < 8) {
        spawnAccumulator -= 1;
        spawn(position, quaternion, velocity);
        guard++;
      }
    } else {
      spawnAccumulator = 0;
    }

    let anyActive = false;
    for (let i = 0; i < MAX_MOTES; i++) {
      const mote = motes[i];
      if (!mote.active) continue;
      mote.age += delta;
      if (mote.age >= mote.life) {
        mote.active = false;
        alphas[i] = 0;
        continue;
      }

      mote.x += mote.vx * delta;
      mote.y += mote.vy * delta;
      mote.z += mote.vz * delta;

      const life = mote.age / mote.life;
      const fadeIn = Math.min(1, mote.age / 0.06);
      const fadeOut = 1 - life;

      positions[i * 3] = mote.x;
      positions[i * 3 + 1] = mote.y;
      positions[i * 3 + 2] = mote.z;
      sizes[i] = mote.size + life * 0.4;
      alphas[i] = fadeIn * fadeOut * fadeOut * 0.42;
      anyActive = true;
    }

    if (anyActive) {
      positionAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
      alphaAttr.needsUpdate = true;
    }
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { points, update, dispose };
}
