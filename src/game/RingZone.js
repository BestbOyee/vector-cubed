import * as THREE from 'three';

const RING_HEIGHT = 360;
const RING_CENTER_Y = 150;

/**
 * Electromagnetic Ion Ring. The server owns the collapse timeline; this mesh
 * only eases toward the latest radius/centre so 15 Hz snapshots do not visibly
 * step. The cylinder is open-ended and the shader draws vertical arcs rather
 * than a solid wall, so pilots can still read terrain through it.
 */
export function createRingZone(scene, { arenaRadius = 390, radius = 0, cx = 0, cz = 0 } = {}) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 128, 1, true);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#22d3ee') },
      uDanger: { value: 0 },
      uIntensity: { value: 0.9 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uDanger;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vWorld;

      float hash(float n) { return fract(sin(n) * 43758.5453); }

      void main() {
        float angle = vUv.x * 6.2831853;
        float y = vUv.y;

        // Vertical lightning filaments: three detuned sine fields make the
        // wall crawl instead of reading as a static glass tube.
        float twist = sin(angle * 17.0 + y * 28.0 - uTime * 2.4);
        float second = sin(angle * 9.0 - y * 43.0 + uTime * 1.7);
        float filaments = smoothstep(0.78, 1.0, twist * 0.5 + 0.5 + second * 0.18);

        // A soft ground/horizon band keeps the ring legible against the sky
        // and the terrain without a hard top edge.
        float vertical = smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.92, 1.0, y));
        float horizon = 1.0 - smoothstep(0.08, 0.55, abs(y - 0.28));

        float flicker = 0.75 + 0.25 * sin(uTime * 7.0 + floor(angle * 8.0));
        float alpha = (0.09 + filaments * 0.34 + horizon * 0.12) * vertical * flicker;
        alpha *= uIntensity;

        vec3 color = mix(uColor, vec3(1.0, 0.52, 0.12), uDanger * 0.75);
        color += filaments * vec3(0.35, 0.85, 1.0) * (1.0 - uDanger) * 0.7;
        gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.72));
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'ion-ring';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  scene.add(mesh);

  // The storm is a cylinder with a lid: a faint ion sheet plus a bright rim at
  // the current ceiling, so the altitude limit is legible from inside the ring.
  const ceilingGeometry = new THREE.CircleGeometry(1, 96);
  const ceilingMaterial = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    transparent: true,
    opacity: 0.06,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const ceilingMesh = new THREE.Mesh(ceilingGeometry, ceilingMaterial);
  ceilingMesh.name = 'ion-ceiling';
  ceilingMesh.rotation.x = -Math.PI / 2;
  ceilingMesh.frustumCulled = false;
  ceilingMesh.renderOrder = 3;
  scene.add(ceilingMesh);

  const ceilingRimGeometry = new THREE.TorusGeometry(1, 0.0025, 6, 96);
  const ceilingRimMaterial = new THREE.MeshBasicMaterial({
    color: '#7dd3fc',
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const ceilingRim = new THREE.Mesh(ceilingRimGeometry, ceilingRimMaterial);
  ceilingRim.rotation.x = -Math.PI / 2;
  ceilingRim.frustumCulled = false;
  ceilingRim.renderOrder = 3;
  scene.add(ceilingRim);

  let currentRadius = radius || arenaRadius * 0.9;
  let currentX = cx;
  let currentZ = cz;
  let currentCeiling = 250;
  let elapsed = 0;
  let danger = false;

  function applyTransform() {
    mesh.scale.set(currentRadius, RING_HEIGHT, currentRadius);
    mesh.position.set(currentX, RING_CENTER_Y, currentZ);
    ceilingMesh.scale.set(currentRadius, currentRadius, 1);
    ceilingMesh.position.set(currentX, currentCeiling, currentZ);
    ceilingRim.scale.set(currentRadius, currentRadius, 1);
    ceilingRim.position.set(currentX, currentCeiling, currentZ);
  }
  applyTransform();

  return {
    mesh,
    material,
    update(delta, zone, isDanger = false) {
      elapsed += delta;
      if (zone) {
        const blend = 1 - Math.exp(-2.4 * delta);
        currentRadius += (zone.radius - currentRadius) * blend;
        currentX += ((zone.cx ?? 0) - currentX) * blend;
        currentZ += ((zone.cz ?? 0) - currentZ) * blend;
        if (Number.isFinite(zone.ceiling)) {
          currentCeiling += (zone.ceiling - currentCeiling) * blend;
        }
        ceilingMaterial.opacity = zone.ceilingActive === false ? 0.03 : 0.06 + 0.05 * (material.uniforms.uDanger.value);
        ceilingRimMaterial.opacity = zone.ceilingActive === false ? 0.22 : 0.5;
        danger = isDanger;
        material.uniforms.uDanger.value += ((danger ? 1 : 0) - material.uniforms.uDanger.value) * Math.min(1, delta * 5);
      }
      material.uniforms.uTime.value = elapsed;
      applyTransform();
    },
    contains(position) {
      return Math.hypot(position.x - currentX, position.z - currentZ) <= currentRadius;
    },
    get radius() {
      return currentRadius;
    },
    get ceiling() {
      return currentCeiling;
    },
    dispose() {
      scene.remove(mesh);
      scene.remove(ceilingMesh);
      scene.remove(ceilingRim);
      geometry.dispose();
      material.dispose();
      ceilingGeometry.dispose();
      ceilingMaterial.dispose();
      ceilingRimGeometry.dispose();
      ceilingRimMaterial.dispose();
    },
  };
}
