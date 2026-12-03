import * as THREE from 'three';
import { generateSurfaceTextures } from './proceduralTextures.js';

/**
 * Terrain shading: a MeshStandardMaterial patched with a fragment-shader
 * layer that keeps the ground from reading as one texture tiled 20+ times:
 *
 *  - Dual-texture slope splatting. Cliff faces (normal.y low) keep the detail
 *    set; flats blend toward a second procedural set (sand on rock, gravel on
 *    grass, loose ice on snow) so the two surfaces read differently.
 *  - Macro-noise modulation: very low-frequency blotches that darken large
 *    patches and break the tiling across the 800 m arena.
 *  - Sedimentary strata: horizontal colour bands driven by world Y, offset by
 *    noise so the layers wobble instead of ringing the whole map.
 *  - Drifting cloud shadows: a scrolling noise field multiplied into albedo,
 *    so large soft shadows sweep across the terrain.
 *  - Triplanar detail projection (heightfields only): the detail set is
 *    projected along all three world axes and blended by the world normal,
 *    so vertical cliff faces stop showing the stretched planar XZ smear.
 *    Flat ground still resolves to the same XZ projection, and the splat set
 *    stays planar because it only ever shows on flats.
 *
 * The shader time uniform is advanced by `updateTerrainShaders(elapsed)`;
 * every material created here registers itself and unregisters on dispose().
 */

const activeShaderUniforms = new Set();

/** Advances the shared time uniform so cloud shadows drift on every terrain. */
export function updateTerrainShaders(elapsed) {
  for (const uniforms of activeShaderUniforms) {
    uniforms.uTime.value = elapsed;
  }
}

const TERRAIN_NOISE_GLSL = /* glsl */ `
float terrainHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float terrainNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), u.x),
    mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`;

const SPLAT_OFFSET = 'vec2(0.37, 0.11)';

function disposeTextureSet(set) {
  if (!set) return;
  set.map.dispose();
  set.normalMap.dispose();
  set.roughnessMap.dispose();
}

export function createTerrainMaterial(detailType = 'rock', {
  seed = 1,
  repeat = 24,
  roughnessBase = 1.0,
  metalness = 0.0,
  splatType = null,
  splatRepeat = null,
  splatStrength = 1.0,
  macroTint = null,
  macroAmount = 0.0,
  strata = null,
  cloudShadow = 0.0,
  triplanar = false,
  triplanarSpan = 800,
  vertexColors = true,
} = {}) {
  const detail = generateSurfaceTextures(detailType, { seed, repeat });
  const splat = splatType
    ? generateSurfaceTextures(splatType, { seed: seed + 137, repeat: splatRepeat ?? repeat * 0.6 })
    : null;

  const material = new THREE.MeshStandardMaterial({
    map: detail.map,
    normalMap: detail.normalMap,
    roughnessMap: detail.roughnessMap,
    roughness: roughnessBase,
    metalness,
    // Heightfields pass their slope colours in `vertexColors`; prop geometry
    // built from icosahedra has no colour attribute, so it must turn this off
    // or the shader multiplies the albedo by a default (0, 0, 0) attribute and
    // the rock renders as a black silhouette.
    vertexColors,
  });

  // Optional layers are compiled out when a material does not use them: prop
  // rocks, cyber's city floor and any map without strata would otherwise run
  // three noise fields and three extra texture fetches per fragment for
  // results multiplied by zero. The defines keep the shaded result identical.
  const hasSplat = !!splat;
  const hasMacro = !!macroTint && macroAmount > 0;
  const hasStrata = !!strata && (strata.amount ?? 0.3) > 0;
  const hasCloudShadow = cloudShadow > 0;

  material.defines = {};
  if (hasSplat) material.defines.TERRAIN_SPLAT = '';
  if (hasMacro) material.defines.TERRAIN_MACRO = '';
  if (hasStrata) material.defines.TERRAIN_STRATA = '';
  if (hasCloudShadow) material.defines.TERRAIN_CLOUD = '';
  if (triplanar) material.defines.TERRAIN_TRIPLANAR = '';

  const uniforms = {
    uTime: { value: 0 },
    uSplatMap: { value: splat ? splat.map : detail.map },
    uSplatNormal: { value: splat ? splat.normalMap : detail.normalMap },
    uSplatRoughness: { value: splat ? splat.roughnessMap : detail.roughnessMap },
    uSplatScale: { value: (splatRepeat ?? repeat * 0.6) / repeat },
    uSplatStrength: { value: splat ? splatStrength : 0 },
    uMacroTint: { value: new THREE.Color(macroTint ?? '#ffffff') },
    uMacroAmount: { value: macroTint ? macroAmount : 0 },
    uMacroScale: { value: 0.007 },
    uStrataTint: { value: new THREE.Color(strata?.tint ?? '#ffffff') },
    uStrataAmount: { value: strata ? (strata.amount ?? 0.3) : 0 },
    uStrataFrequency: { value: strata?.frequency ?? 0.5 },
    uCloudShadow: { value: cloudShadow },
    uCloudScale: { value: 0.0045 },
    uCloudDrift: { value: new THREE.Vector2(0.035, 0.012) },
    // World metres per texture tile: matches the planar `repeat` over the
    // heightfield's own extent, so triplanar tiles are the same size.
    uTriScale: { value: repeat / triplanarSpan },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTerrainWorldPosition;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
#ifdef USE_INSTANCING
  vTerrainWorldNormal = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal );
#else
  vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
#endif`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
#ifdef USE_INSTANCING
  vTerrainWorldPosition = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
#else
  vTerrainWorldPosition = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
#endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTerrainWorldPosition;
varying vec3 vTerrainWorldNormal;

uniform float uTime;
uniform sampler2D uSplatMap;
uniform sampler2D uSplatNormal;
uniform sampler2D uSplatRoughness;
uniform float uSplatScale;
uniform float uSplatStrength;
uniform vec3 uMacroTint;
uniform float uMacroAmount;
uniform float uMacroScale;
uniform vec3 uStrataTint;
uniform float uStrataAmount;
uniform float uStrataFrequency;
uniform float uCloudShadow;
uniform float uCloudScale;
uniform vec2 uCloudDrift;

#ifdef TERRAIN_TRIPLANAR
uniform float uTriScale;

// Per-axis projection weights from the world normal. Flat ground resolves to
// (0, 1, 0), so its Y-plane sample is the old planar XZ lookup.
vec3 terrainTriWeights( vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  return w / max( dot( w, vec3( 1.0 ) ), 1e-4 );
}
#endif

${TERRAIN_NOISE_GLSL}`
      )
      // Slope alpha lives in main() so both the albedo and roughness passes
      // can use it. 1 = flat ground, 0 = cliff face.
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
#ifdef TERRAIN_SPLAT
  // 1 = flat ground, 0 = cliff face.
  float terrainFlat = clamp( ( vTerrainWorldNormal.y - 0.55 ) / 0.30, 0.0, 1.0 ) * uSplatStrength;
  #ifdef USE_MAP
    vec2 terrainSplatUv = vMapUv * uSplatScale + ${SPLAT_OFFSET};
  #endif
#endif`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec3 terrainAlbedo;
#ifdef TERRAIN_TRIPLANAR
  vec3 terrainTriW = terrainTriWeights( vTerrainWorldNormal );
  vec3 terrainTriP = vTerrainWorldPosition * uTriScale;
  terrainAlbedo =
    texture2D( map, terrainTriP.zy ).rgb * terrainTriW.x +
    texture2D( map, terrainTriP.xz ).rgb * terrainTriW.y +
    texture2D( map, terrainTriP.xy ).rgb * terrainTriW.z;
#else
  terrainAlbedo = texture2D( map, vMapUv ).rgb;
#endif
#ifdef TERRAIN_SPLAT
  terrainAlbedo = mix(
    terrainAlbedo,
    texture2D( uSplatMap, terrainSplatUv ).rgb,
    terrainFlat
  );
#endif

#ifdef TERRAIN_MACRO
  // Large-scale blotches: damp ground, mineral streaks, wind-blown dust.
  float terrainMacro = smoothstep( 0.32, 0.72, terrainNoise( vTerrainWorldPosition.xz * uMacroScale ) );
  terrainAlbedo = mix( terrainAlbedo, terrainAlbedo * uMacroTint, terrainMacro * uMacroAmount );
#endif

#ifdef TERRAIN_STRATA
  // Sedimentary bands, strongest on walls, softened on flats.
  float terrainStrataWave = sin(
    vTerrainWorldPosition.y * uStrataFrequency +
    terrainNoise( vTerrainWorldPosition.xz * 0.012 ) * 7.0
  );
  float terrainStrata = ( 0.5 + 0.5 * terrainStrataWave ) * uStrataAmount;
  #ifdef TERRAIN_SPLAT
    terrainStrata *= 1.0 - terrainFlat * 0.55;
  #endif
  terrainAlbedo = mix( terrainAlbedo, terrainAlbedo * uStrataTint, terrainStrata );
#endif

#ifdef TERRAIN_CLOUD
  // Drifting cloud shadows.
  float terrainCloud = smoothstep(
    0.38,
    0.86,
    terrainNoise( vTerrainWorldPosition.xz * uCloudScale + uTime * uCloudDrift )
  );
  terrainAlbedo *= 1.0 - uCloudShadow * terrainCloud;
#endif

  diffuseColor.rgb *= terrainAlbedo;
#else
  #include <map_fragment>
#endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
  #ifdef TERRAIN_TRIPLANAR
    vec3 terrainTriWr = terrainTriWeights( vTerrainWorldNormal );
    vec3 terrainTriPr = vTerrainWorldPosition * uTriScale;
    texelRoughness.g =
      texture2D( roughnessMap, terrainTriPr.zy ).g * terrainTriWr.x +
      texture2D( roughnessMap, terrainTriPr.xz ).g * terrainTriWr.y +
      texture2D( roughnessMap, terrainTriPr.xy ).g * terrainTriWr.z;
  #endif
  #if defined( TERRAIN_SPLAT ) && defined( USE_MAP )
    texelRoughness.g = mix(
      texelRoughness.g,
      texture2D( uSplatRoughness, terrainSplatUv ).g,
      terrainFlat
    );
  #endif
  roughnessFactor *= texelRoughness.g;
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 terrainMapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #if defined( TERRAIN_SPLAT ) && defined( USE_MAP )
    vec3 terrainSplatN = texture2D( uSplatNormal, terrainSplatUv ).xyz * 2.0 - 1.0;
    terrainMapN = normalize( mix( terrainMapN, terrainSplatN, terrainFlat ) );
  #endif
  terrainMapN.xy *= normalScale;
  normal = normalize( tbn * terrainMapN );
#ifdef TERRAIN_TRIPLANAR
  // Cliff faces: project the normal map per world axis and blend with the same
  // weights, then fade back to the planar normal on flats (where the splat set
  // owns the surface). Whiteout keeps each plane's tangent Z bound to its own
  // axis normal so the blended result stays unit and seam-free.
  vec3 terrainTriWn = terrainTriWeights( vTerrainWorldNormal );
  vec3 terrainTriPn = vTerrainWorldPosition * uTriScale;
  vec3 terrainTriBase = normalize( vTerrainWorldNormal );
  vec3 terrainTriNX = texture2D( normalMap, terrainTriPn.zy ).xyz * 2.0 - 1.0;
  vec3 terrainTriNY = texture2D( normalMap, terrainTriPn.xz ).xyz * 2.0 - 1.0;
  vec3 terrainTriNZ = texture2D( normalMap, terrainTriPn.xy ).xyz * 2.0 - 1.0;
  terrainTriNX.xy *= normalScale;
  terrainTriNY.xy *= normalScale;
  terrainTriNZ.xy *= normalScale;
  terrainTriNX = vec3( terrainTriNX.xy + terrainTriBase.zy, abs( terrainTriNX.z ) * terrainTriBase.x );
  terrainTriNY = vec3( terrainTriNY.xy + terrainTriBase.xz, abs( terrainTriNY.z ) * terrainTriBase.y );
  terrainTriNZ = vec3( terrainTriNZ.xy + terrainTriBase.xy, abs( terrainTriNZ.z ) * terrainTriBase.z );
  vec3 terrainTriWorldN = normalize(
    terrainTriNX.zyx * terrainTriWn.x +
    terrainTriNY.xzy * terrainTriWn.y +
    terrainTriNZ.xyz * terrainTriWn.z
  );
  float terrainTriCliff = 1.0 - smoothstep( 0.55, 0.85, terrainTriBase.y );
  normal = normalize( mix(
    normal,
    ( viewMatrix * vec4( terrainTriWorldN, 0.0 ) ).xyz,
    terrainTriCliff
  ) );
#endif
#elif defined( USE_NORMALMAP_OBJECTSPACE )
  normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  normal = normalize( normalMatrix * normal );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`
      );
  };

  // Textures are generated per material, so disposing the material also frees
  // both texture sets and drops the shader from the per-frame time update.
  activeShaderUniforms.add(uniforms);
  material.addEventListener('dispose', () => {
    activeShaderUniforms.delete(uniforms);
    disposeTextureSet(detail);
    disposeTextureSet(splat);
  });

  return material;
}

/**
 * Computes per-vertex terrain colors by blending:
 *   steepColor <-> flatColor   based on slope (surface normal steepness)
 *   then optionally overriding toward depthColor for low-elevation areas
 *   (e.g. a canyon floor), based on absolute world Y height.
 * Call AFTER geometry.computeVertexNormals() and after any height carving.
 */
export function applySlopeVertexColors(geometry, {
  flatColor = [60, 110, 50],
  steepColor = [110, 96, 80],
  slopeStart = 0.85,
  slopeEnd = 0.6,
  depthColor = null,
  depthThreshold = -40,
  depthBlendRange = 15,
} = {}) {
  const normalAttr = geometry.attributes.normal;
  const posAttr = geometry.attributes.position;
  const count = normalAttr.count;
  const colors = new Float32Array(count * 3);

  const fc = flatColor.map(c => c / 255);
  const sc = steepColor.map(c => c / 255);
  const dc = depthColor ? depthColor.map(c => c / 255) : null;

  for (let i = 0; i < count; i++) {
    const ny = normalAttr.getY(i);
    const slopeT = THREE.MathUtils.clamp((ny - slopeEnd) / (slopeStart - slopeEnd), 0, 1);

    let r = sc[0] + (fc[0] - sc[0]) * slopeT;
    let g = sc[1] + (fc[1] - sc[1]) * slopeT;
    let b = sc[2] + (fc[2] - sc[2]) * slopeT;

    if (dc) {
      const y = posAttr.getY(i);
      const depthT = THREE.MathUtils.clamp((depthThreshold - y) / depthBlendRange, 0, 1);
      r = r + (dc[0] - r) * depthT;
      g = g + (dc[1] - g) * depthT;
      b = b + (dc[2] - b) * depthT;
    }

    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
