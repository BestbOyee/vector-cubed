import * as THREE from 'three';

/**
 * Procedural river ribbon. Built for the canyon chasm: the surface follows the
 * carved centerline, drops with the terrain, and is tinted by vertex colour
 * from deep centre to shallow teal banks. Two scrolling ripple normal maps
 * (blended in the shader) give the shimmer, and two soft foam strips mark the
 * shorelines.
 *
 * Everything is generated here — canvas normal/foam textures included — and
 * released by dispose(). The map module owns the returned group.
 */

function seededRandom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tileable ripple field: integer-frequency sine waves summed, then converted
// to a tangent-space normal map with central differences.
function buildRippleNormalCanvas(size = 256, seed = 7) {
  const rand = seededRandom(seed);
  const waves = [];
  for (let i = 0; i < 7; i++) {
    waves.push({
      fx: (Math.floor(rand() * 4) + 1) * (rand() > 0.5 ? 1 : -1),
      fy: (Math.floor(rand() * 5) + 1) * (rand() > 0.5 ? 1 : -1),
      phase: rand() * Math.PI * 2,
      amplitude: 0.35 + rand() * 0.65,
    });
  }

  const heightAt = (x, y) => {
    const u = ((x % size) + size) % size / size;
    const v = ((y % size) + size) % size / size;
    let h = 0;
    for (const wave of waves) {
      h += wave.amplitude * Math.sin(Math.PI * 2 * (wave.fx * u + wave.fy * v) + wave.phase);
    }
    return h;
  };

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  const strength = 1.1;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) * strength;
      const dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) * strength;
      const length = Math.sqrt(dx * dx + dy * dy + 1);
      const index = (y * size + x) * 4;
      image.data[index] = (-dx / length * 0.5 + 0.5) * 255;
      image.data[index + 1] = (-dy / length * 0.5 + 0.5) * 255;
      image.data[index + 2] = (1 / length * 0.5 + 0.5) * 255;
      image.data[index + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  return canvas;
}

function createRippleTexture(seed, repeatX, repeatY) {
  const texture = new THREE.CanvasTexture(buildRippleNormalCanvas(256, seed));
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

// Soft white foam blobs, faded at the strip edges so the band has no hard border.
function createFoamTexture(size = 128, seed = 19) {
  const rand = seededRandom(seed);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 3 + rand() * 13;
    const ry = 1.5 + rand() * 5;
    ctx.fillStyle = `rgba(255,255,255,${0.25 + rand() * 0.6})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'destination-in';
  const fade = ctx.createLinearGradient(0, 0, size, 0);
  fade.addColorStop(0, 'rgba(255,255,255,0)');
  fade.addColorStop(0.35, 'rgba(255,255,255,0.9)');
  fade.addColorStop(0.65, 'rgba(255,255,255,0.9)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createRiver({
  getHeightAt,
  getCenterlineX,
  getHalfWidth,
  minZ = -380,
  maxZ = 380,
  step = 6,
  depth = 1.4,
  widthFactor = 0.45,
  minHalfWidth = 6,
  columns = 9,
  shallowColor = '#1f7f9c',
  deepColor = '#051a26',
  foamColor = '#eafcfd',
  foamWidth = 3.4,
  seed = 31,
} = {}) {
  const rows = Math.floor((maxZ - minZ) / step) + 1;
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const foamPositions = [];
  const foamUvs = [];
  const foamIndices = [];

  const deep = new THREE.Color(deepColor);
  const shallow = new THREE.Color(shallowColor);

  for (let row = 0; row < rows; row++) {
    const z = minZ + row * step;
    const centerX = getCenterlineX(z);
    const half = Math.max(minHalfWidth, getHalfWidth(z) * widthFactor);
    const y = getHeightAt(centerX, z) + depth;
    // Slow downstream variation keeps the tint from banding along the river.
    const shade = 0.9 + 0.1 * Math.sin(z * 0.05);

    for (let col = 0; col < columns; col++) {
      const t = col / (columns - 1);
      const x = centerX + (t * 2 - 1) * half;
      const edge = Math.abs(t * 2 - 1);
      const mix = THREE.MathUtils.smoothstep(edge, 0.3, 0.98);

      positions.push(x, y, z);
      uvs.push(t, (z - minZ) / 24);

      const color = deep.clone().lerp(shallow, mix);
      colors.push(color.r * shade, color.g * shade, color.b * shade);
    }

    if (row > 0) {
      const prev = (row - 1) * columns;
      const current = row * columns;
      for (let col = 0; col < columns - 1; col++) {
        const a = prev + col;
        const b = prev + col + 1;
        const c = current + col;
        const d = current + col + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    // Foam band hugging each bank, centred on the waterline.
    for (const side of [-1, 1]) {
      const bank = centerX + side * half;
      const inner = bank - side * foamWidth * 0.55;
      const outer = bank + side * foamWidth * 0.45;
      foamPositions.push(inner, y + 0.06, z, outer, y + 0.06, z);
      foamUvs.push(0, (z - minZ) / 14, 1, (z - minZ) / 14);
    }

    if (row > 0) {
      const prev = (row - 1) * 4;
      const current = row * 4;
      for (let bank = 0; bank < 2; bank++) {
        const a = prev + bank * 2;
        const b = a + 1;
        const c = current + bank * 2;
        const d = c + 1;
        foamIndices.push(a, c, b, b, c, d);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const rippleA = createRippleTexture(seed, 2, 22);
  const rippleB = createRippleTexture(seed + 5, 3, 16);
  const flowOffset = { value: new THREE.Vector2() };

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    normalMap: rippleA,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughness: 0.14,
    metalness: 0.08,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Second ripple layer, sampled at a different scale and scrolled at its own
  // speed. Blending it into the tangent-space normal is the only custom code.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFlowMap = { value: rippleB };
    shader.uniforms.uFlowOffset = flowOffset;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uFlowMap;
uniform vec2 uFlowOffset;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 waterNormal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  vec3 flowNormal = texture2D( uFlowMap, vNormalMapUv * 1.73 + uFlowOffset + vec2( 0.21, 0.37 ) ).xyz * 2.0 - 1.0;
  vec3 mapN = normalize( vec3( waterNormal.xy + flowNormal.xy * 0.75, waterNormal.z ) );
  mapN.xy *= normalScale;
  normal = normalize( tbn * mapN );
#endif`
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'canyon-river';
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;

  const foamGeometry = new THREE.BufferGeometry();
  foamGeometry.setAttribute('position', new THREE.Float32BufferAttribute(foamPositions, 3));
  foamGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(foamUvs, 2));
  foamGeometry.setIndex(foamIndices);

  const foamTexture = createFoamTexture();
  foamTexture.repeat.set(1, 1);
  const foamMaterial = new THREE.MeshBasicMaterial({
    map: foamTexture,
    color: foamColor,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const foam = new THREE.Mesh(foamGeometry, foamMaterial);
  foam.name = 'canyon-river-foam';
  foam.renderOrder = 3;

  const group = new THREE.Group();
  group.add(mesh, foam);

  function update(delta) {
    rippleA.offset.y += delta * 0.16;
    rippleA.offset.x += delta * 0.012;
    flowOffset.value.y -= delta * 0.11;
    flowOffset.value.x += delta * 0.009;
    foamTexture.offset.y -= delta * 0.22;
  }

  function dispose() {
    geometry.dispose();
    foamGeometry.dispose();
    rippleA.dispose();
    rippleB.dispose();
    foamTexture.dispose();
    material.dispose();
    foamMaterial.dispose();
  }

  return { group, update, dispose };
}

/**
 * Pooled foam wakes for water surfaces. One batched quad mesh holds every
 * wake: each spawn writes its origin, birth time and strength into a slot, and
 * the vertex shader expands it into a ring from that timestamp, so there is no
 * per-frame upload after the spawn itself.
 *
 * Map-owned rivers expose this through their atmosphere's `wakeAt` hook; App
 * never reaches into a water mesh.
 */
export function createWaterWake({ color = '#e6f8fb', slots = 14, life = 1.15 } = {}) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i < slots; i++) {
    const base = i * 4;
    // Unit quad in the XZ plane; the vertex shader scales it per wake.
    positions.push(-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1);
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const origins = new Float32Array(slots * 4 * 3);
  const births = new Float32Array(slots * 4).fill(-100);
  const seeds = new Float32Array(slots * 4);
  const strengths = new Float32Array(slots * 4);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const originAttr = new THREE.BufferAttribute(origins, 3).setUsage(THREE.DynamicDrawUsage);
  const birthAttr = new THREE.BufferAttribute(births, 1).setUsage(THREE.DynamicDrawUsage);
  const seedAttr = new THREE.BufferAttribute(seeds, 1).setUsage(THREE.DynamicDrawUsage);
  const strengthAttr = new THREE.BufferAttribute(strengths, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aOrigin', originAttr);
  geometry.setAttribute('aBirth', birthAttr);
  geometry.setAttribute('aSeed', seedAttr);
  geometry.setAttribute('aStrength', strengthAttr);
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uLife: { value: life },
      uColor: { value: new THREE.Color(color) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uLife;
      attribute vec3 aOrigin;
      attribute float aBirth;
      attribute float aSeed;
      attribute float aStrength;
      varying vec2 vUv;
      varying float vAge;
      varying float vSeed;
      varying float vStrength;
      void main() {
        float age = clamp( ( uTime - aBirth ) / uLife, 0.0, 1.0 );
        float radius = ( 0.6 + sqrt( age ) * 4.4 ) * ( 0.75 + 0.25 * aStrength );
        vec3 world = aOrigin + vec3( position.x * radius, 0.06, position.z * radius );
        vUv = uv;
        vAge = age;
        vSeed = aSeed;
        vStrength = aStrength;
        gl_Position = projectionMatrix * viewMatrix * vec4( world, 1.0 );
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vAge;
      varying float vSeed;
      varying float vStrength;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        if ( r > 1.0 ) discard;
        // Foam band with a fainter splash core, modulated so the ring reads as
        // turbulent water rather than a clean circle.
        float band = smoothstep( 0.52, 0.86, r ) * smoothstep( 1.0, 0.88, r );
        float core = ( 1.0 - smoothstep( 0.0, 0.5, r ) ) * 0.45;
        float ripple = 0.72 + 0.28 * sin( r * 24.0 - vAge * 10.0 + vSeed * 6.283 );
        float fade = ( 1.0 - vAge ) * ( 1.0 - vAge );
        float alpha = ( band + core ) * ripple * fade * 0.62 * vStrength;
        if ( alpha <= 0.002 ) discard;
        gl_FragColor = vec4( uColor, alpha );
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'water-wake';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  let cursor = 0;
  let clock = 0;

  // wakeAt(x, y, z, strength): y is the water surface at that point.
  function wakeAt(x, y, z, strength = 1) {
    const s = Math.max(0, Math.min(1, strength));
    if (s < 0.05 || y === undefined || y === null) return;

    const slot = cursor;
    cursor = (cursor + 1) % slots;
    const seed = Math.random();

    for (let v = 0; v < 4; v++) {
      const i = slot * 4 + v;
      origins[i * 3] = x;
      origins[i * 3 + 1] = y;
      origins[i * 3 + 2] = z;
      births[i] = clock;
      seeds[i] = seed;
      strengths[i] = s;
    }
    originAttr.needsUpdate = true;
    birthAttr.needsUpdate = true;
    seedAttr.needsUpdate = true;
    strengthAttr.needsUpdate = true;
  }

  function update(delta) {
    clock += delta;
    material.uniforms.uTime.value = clock;
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, wakeAt, update, dispose };
}
