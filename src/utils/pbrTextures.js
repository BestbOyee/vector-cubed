import * as THREE from 'three';

/**
 * Photographic PBR surface sets (ambientCG, CC0) for the flight hardware.
 *
 * The terrain already generates its own albedo/normal/roughness in
 * `proceduralTextures.js`; these 1K JPEG sets exist so the *hulls* get real
 * rivets, panel seams and brushed metal instead of a uniform tint. Every set is
 * a colour map plus normal, roughness and metalness, so `MeshStandardMaterial`
 * resolves them without any shader patching.
 *
 * Textures are shared by every hull in a world, so one handle is created in
 * `useWorld` and handed to `CombatManager`; the owner disposes it once.
 */
const SETS = {
  // Brushed, lightly scratched steel — the player's painted carbon chassis.
  steel: 'Metal032',
  // Bolted panel plating — structural carbon and the hostile hulls.
  panel: 'MetalPlates006',
  // Darker, coarser gunmetal for the boss armour and weapon pods.
  gunmetal: 'Metal009',
};

export const PBR_SET_NAMES = Object.keys(SETS);

export function createPbrMaterialSet(name, { repeat = 2, anisotropy = 4 } = {}) {
  const folder = SETS[name] ?? SETS.steel;
  const base = `/textures/pbr/${folder}/${folder}_1K-JPG`;
  const loader = new THREE.TextureLoader();

  const load = (suffix, colorSpace = THREE.NoColorSpace) => {
    const texture = loader.load(`${base}_${suffix}.jpg`);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat, repeat);
    texture.anisotropy = anisotropy;
    texture.colorSpace = colorSpace;
    return texture;
  };

  const maps = {
    map: load('Color', THREE.SRGBColorSpace),
    normalMap: load('NormalGL'),
    roughnessMap: load('Roughness'),
    metalnessMap: load('Metalness'),
  };
  maps.normalMap.colorSpace = THREE.NoColorSpace;

  return {
    maps,
    dispose() {
      for (const texture of Object.values(maps)) texture.dispose();
    },
  };
}

/**
 * Apply a set to a standard material. `normalScale` is kept modest because the
 * 1K map is tiled across a 1–3 m hull: at full strength the seams read as
 * corrugation rather than rivets.
 */
export function applyPbrMaps(material, set, { normalScale = 0.6, metalness = 1, roughness = 1 } = {}) {
  if (!set) return material;
  material.map = set.maps.map;
  material.normalMap = set.maps.normalMap;
  material.roughnessMap = set.maps.roughnessMap;
  material.metalnessMap = set.maps.metalnessMap;
  material.normalScale.set(normalScale, normalScale);
  // Scalar factors multiply the maps, so they act as surface-wide trims.
  material.metalness *= metalness;
  material.roughness *= roughness;
  material.needsUpdate = true;
  return material;
}
