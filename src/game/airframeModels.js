import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

/**
 * Draco-compressed GLB airframes (CC0, 3dassets.dev).
 *
 * Each roster frame maps to its own hull model. The GLB replaces the
 * procedural hull/nose/canopy slabs but leaves the rotors, motors, trim and
 * thruster plumbing in place: those carry gameplay state (heat, blur, muzzle
 * glow) that a static mesh cannot.
 *
 * Hostiles use the same bank through `HOSTILE_HULLS`, so a wave of five reads
 * as five different machines instead of five copies of one box.
 *
 * A DRACOLoader is created once and pointed at the decoder copied into
 * `/draco`, so no runtime CDN fetch is required. Parsed templates are cached by
 * URL and cloned per mount: five hostiles sharing a chassis cost one download
 * and one parse, and a respawn costs nothing.
 */
const MODEL_FILES = {
  VAGRANT: '/models/airframes/vagrant.glb',
  TEMPEST: '/models/airframes/tempest.glb',
  TALON: '/models/airframes/talon.glb',
  IRONCLAD: '/models/airframes/ironclad.glb',
  NIGHTSHADE: '/models/airframes/nightshade.glb',
  ARCHON: '/models/airframes/archon.glb',
  ASCENDANT: '/models/airframes/ascendant.glb',
};

/** Hostile archetype → hull. The boss gets the largest frame in the bank. */
export const HOSTILE_HULLS = {
  brawler: 'TALON',
  sniper: 'NIGHTSHADE',
  interceptor: 'TEMPEST',
  gunship: 'IRONCLAD',
  boss: 'ASCENDANT',
};

const templates = new Map();
let draco = null;

function getDraco() {
  if (!draco) {
    draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
  }
  return draco;
}

function loadTemplate(url) {
  let pending = templates.get(url);
  if (!pending) {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDraco());
    pending = new Promise((resolve, reject) => {
      loader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
    });
    // A failed fetch must not poison the cache: the next mount retries.
    pending.catch(() => templates.delete(url));
    templates.set(url, pending);
  }
  return pending;
}

/**
 * Load `airframeId` and mount it into `group`, normalising its size to
 * `targetLength` metres along its longest horizontal axis. Returns a handle so
 * the world can cancel a load that resolves after teardown.
 *
 * `tint` multiplies the hull's baked colour, which is how hostiles stay
 * visually distinct from the player without a second model bank.
 */
export function attachAirframeModel({
  group,
  airframeId,
  targetLength = 2.4,
  targetY = 0.02,
  tint = null,
  ghost = false,
  onMounted,
}) {
  const url = MODEL_FILES[airframeId];
  if (!url) return { dispose() {} };

  let disposed = false;
  let mounted = null;
  const ownedMaterials = [];

  loadTemplate(url)
    .then((template) => {
      if (disposed) return;
      // Clone so each mount owns its transform and materials; geometry stays
      // shared with the cached template.
      const model = template.clone(true);

      // Centre on the origin, then scale by the horizontal footprint so every
      // chassis occupies roughly the same volume as the quad it replaces. The
      // centring offset is scaled too, otherwise a 7 m hull keeps a 3 m pivot
      // offset and the chase camera ends up inside it.
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const centre = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(centre);
      const footprint = Math.max(size.x, size.z);
      const scale = footprint > 1e-4 ? targetLength / footprint : 1;

      model.scale.setScalar(scale);
      model.position.set(
        -centre.x * scale,
        -centre.y * scale + targetY,
        -centre.z * scale
      );

      const tintColor = tint ? new THREE.Color(tint) : null;
      model.traverse((child) => {
        if (!child.isMesh) return;
        // A ghost is a see-through replay of the hull, so it must not write
        // shadow: a translucent caster reads as a solid drone in the grid.
        child.castShadow = !ghost;
        child.receiveShadow = !ghost;
        // Per-mount material clone: tinting one hostile must not repaint the
        // player's hull, and the visor's FLIR swap mutates materials in place.
        const source = Array.isArray(child.material) ? child.material : [child.material];
        const cloned = source.map((material) => {
          const copy = material.clone();
          if (tintColor && copy.color) copy.color.multiply(tintColor);
          if (ghost) {
            // Emissive cyan keeps the replay readable in fog and at night; the
            // disabled depth write stops it hiding the player. Opacity sits
            // high enough to read against a bright sky, which is where the
            // replay used to disappear.
            copy.transparent = true;
            copy.opacity = 0.5;
            copy.depthWrite = false;
            copy.side = THREE.DoubleSide;
            if (copy.color) copy.color.set('#67e8f9');
            if (copy.emissive) {
              copy.emissive.set('#22d3ee');
              copy.emissiveIntensity = 0.85;
            }
          }
          ownedMaterials.push(copy);
          return copy;
        });
        child.material = Array.isArray(child.material) ? cloned : cloned[0];
      });

      group.add(model);
      mounted = model;
      onMounted?.(model);
    })
    .catch(() => {
      // A missing or corrupt model leaves the procedural chassis visible.
    });

  return {
    get model() {
      return mounted;
    },
    dispose() {
      disposed = true;
      if (mounted) {
        mounted.removeFromParent();
        mounted = null;
      }
      ownedMaterials.forEach((material) => material.dispose());
      ownedMaterials.length = 0;
    },
  };
}
