import * as THREE from 'three';

/**
 * Procedural sky dome: horizon-to-zenith gradient, a warm horizon band that
 * brightens under the sun, an atmospheric halo and a visible sun disc.
 *
 * The dome is a camera-centred inverted sphere rendered before everything else
 * with depth writes off, so world geometry occludes the sun for free. All of
 * the lighting lives in the fragment shader — no sky texture, no billboard.
 */
const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vSkyDirection;

void main() {
  // The dome is recentred on the camera every frame, so the local position is
  // the view ray for this fragment.
  vSkyDirection = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uGroundColor;
uniform vec3 uSunColor;
uniform vec3 uSunDirection;
uniform float uExponent;
uniform float uSunVisibility;
uniform float uSunSize;

varying vec3 vSkyDirection;

void main() {
  vec3 dir = normalize(vSkyDirection);
  float height = clamp(dir.y, -1.0, 1.0);

  vec3 sky = mix(uHorizonColor, uZenithColor, pow(max(height, 0.0), uExponent));

  // Below the horizon, ease into a dim ground haze so the dome never shows a
  // hard seam where the terrain ends.
  sky = mix(sky, uGroundColor, clamp(-height * 4.0, 0.0, 1.0));

  vec3 sunDir = normalize(uSunDirection);
  vec3 flatDir = normalize(vec3(dir.x, 0.0, dir.z) + vec3(1e-5));
  vec3 flatSun = normalize(vec3(sunDir.x, 0.0, sunDir.z) + vec3(1e-5));

  // Horizon haze band, strongest in the sun's azimuth.
  float horizonBand = pow(1.0 - abs(height), 4.0);
  float sunSide = pow(max(dot(flatDir, flatSun), 0.0), 2.0);
  sky += uSunColor * horizonBand * (0.35 + 0.65 * sunSide) * 0.35 * uSunVisibility;

  // Wide scattering halo, tight inner glow, then the disc itself.
  float sunDot = dot(dir, sunDir);
  float wideHalo = pow(max(sunDot, 0.0), 8.0);
  float tightHalo = pow(max(sunDot, 0.0), 160.0);
  sky += uSunColor * (wideHalo * 0.16 + tightHalo * 0.7) * uSunVisibility;

  float discRadius = radians(0.55 * uSunSize);
  float disc = smoothstep(cos(discRadius), cos(discRadius * 0.82), sunDot);
  sky += uSunColor * disc * 5.0 * uSunVisibility;

  gl_FragColor = vec4(sky, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function buildSkyDome({
  radius = 600,
  horizonColor = '#cfe8f7',
  zenithColor = '#1a4d8f',
  groundColor = null,
  exponent = 0.6,
  sunDirection = null,
  sunColor = '#fff6e5',
  sunVisibility = 1,
  sunSize = 1.5,
} = {}) {
  const geometry = new THREE.SphereGeometry(radius, 48, 24);

  const horizon = new THREE.Color(horizonColor);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHorizonColor: { value: horizon },
      uZenithColor: { value: new THREE.Color(zenithColor) },
      uGroundColor: { value: new THREE.Color(groundColor ?? horizon.clone().multiplyScalar(0.72)) },
      uSunColor: { value: new THREE.Color(sunColor) },
      uSunDirection: { value: (sunDirection ? sunDirection.clone() : new THREE.Vector3(0.4, 0.75, 0.3)).normalize() },
      uExponent: { value: exponent },
      uSunVisibility: { value: sunVisibility },
      uSunSize: { value: sunSize },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, dispose };
}
