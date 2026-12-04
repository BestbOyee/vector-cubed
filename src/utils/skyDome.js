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
uniform float uStarStrength;
uniform float uCloudCover;
uniform float uCloudOpacity;
uniform vec3 uCloudColor;
uniform float uTime;

varying vec3 vSkyDirection;

float hash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float valueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = hash21( i );
  float b = hash21( i + vec2( 1.0, 0.0 ) );
  float c = hash21( i + vec2( 0.0, 1.0 ) );
  float d = hash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}

float cloudFbm( vec2 p ) {
  float value = 0.0;
  float amplitude = 0.5;
  for ( int i = 0; i < 4; i++ ) {
    value += amplitude * valueNoise( p );
    p *= 2.07;
    amplitude *= 0.5;
  }
  return value;
}

float hash13( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.yzx + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}

// Sparse procedural stars: one candidate per jittered cell of the ray
// direction, gated by a hash so only ~0.1 % of cells light up. No texture, no
// per-frame uniform writes, and the field is stable as the camera turns.
float starField( vec3 dir ) {
  float up = smoothstep( 0.02, 0.30, dir.y );
  if ( up <= 0.0 ) return 0.0;

  vec3 p = dir * 260.0;
  vec3 cell = floor( p );
  if ( hash13( cell ) < 0.9982 ) return 0.0;

  vec3 jitter = vec3( hash13( cell + 11.3 ), hash13( cell + 27.1 ), hash13( cell + 43.7 ) );
  vec3 centre = cell + 0.5 + ( jitter - 0.5 ) * 0.8;
  float d = length( p - centre );
  float core = smoothstep( 0.55, 0.05, d );
  float glow = smoothstep( 1.4, 0.0, d ) * 0.18;
  float mag = 0.4 + 0.6 * hash13( cell + 5.9 );

  return ( core + glow ) * mag * up;
}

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

  // Overcast deck: the ray direction is projected onto a plane overhead so the
  // fbm masses stretch toward the horizon and converge at the zenith instead of
  // sliding around like a sphere-mapped texture. Cover is a threshold on the
  // noise, so uCloudCover reads as "fraction of sky buried" and the sun disc
  // and halo disappear underneath it rather than needing separate masking.
  float cover = 0.0;
  if ( uCloudCover > 0.001 ) {
    vec2 cloudUv = dir.xz / max( dir.y * 0.9 + 0.28, 0.06 ) * 0.55;
    cloudUv += vec2( uTime * 0.0045, uTime * 0.0018 );
    float n = cloudFbm( cloudUv * 1.4 );
    float threshold = mix( 0.86, 0.24, uCloudCover );
    cover = smoothstep( threshold, threshold + 0.2, n );

    // Lit from the sun's azimuth: a weak silver lining, not a second sky.
    float sunFace = pow( max( dot( dir, sunDir ), 0.0 ), 1.5 );
    vec3 deck = mix( uCloudColor * 1.4, uCloudColor * 2.1 + uSunColor * 0.1, sunFace * 0.7 + 0.15 * height );
    sky = mix( sky, deck, cover * uCloudOpacity );
  }

  // Stars ride the same dome, tinted slightly blue and brighter toward zenith
  // where there is less horizon haze to drown them. Cloud buries them.
  float stars = starField( dir );
  vec3 starColor = mix( vec3( 0.72, 0.82, 1.0 ), vec3( 1.0, 0.98, 0.94 ), hash13( floor( dir * 260.0 ) + 71.0 ) );
  sky += starColor * stars * 2.0 * uStarStrength * ( 1.0 - cover * uCloudOpacity );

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
  starStrength = 0,
  cloudCover = 0,
  cloudOpacity = 0.92,
  cloudColor = '#5b636f',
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
      uStarStrength: { value: starStrength },
      uCloudCover: { value: cloudCover },
      uCloudOpacity: { value: cloudOpacity },
      uCloudColor: { value: new THREE.Color(cloudColor) },
      uTime: { value: 0 },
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

  function update(elapsed) {
    material.uniforms.uTime.value = elapsed;
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, update, dispose };
}
