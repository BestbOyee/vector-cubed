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
 * A DRACOLoader is created per call and pointed at the decoder copied into
 * `/draco`, so no runtime CDN fetch is required. Models are ~20–80 KB after
 * Draco (from 165–620 KB), which is why they can be loaded at deploy.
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

/**
 * Load `airframeId` and mount it into `group`, normalising its size to
 * `targetLength` metres along its longest horizontal axis. Returns a handle so
 * the world can cancel a load that resolves after teardown.
 */
export function attachAirframeModel({ group, airframeId, targetLength = 2.4, targetY = 0.02, onMounted }) {
  const url = MODEL_FILES[airframeId];
  if (!url) return { dispose() {} };

  let disposed = false;
  let mounted = null;

  const draco = new DRACOLoader();
  draco.setDecoderPath('/draco/');
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(draco);

  gltfLoader.load(
    url,
    (gltf) => {
      if (disposed) return;
      const model = gltf.scene;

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
      model.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = true;
        child.receiveShadow = true;
        // Hulls keep their own baked materials; the scene environment map and
        // CSM patch are picked up automatically once they join the graph.
      });

      group.add(model);
      mounted = model;
      onMounted?.(model);

      // Free the decoder as soon as the geometry is uploaded.
      draco.dispose();
    },
    undefined,
    () => {
      // A missing or corrupt model leaves the procedural chassis visible.
      draco.dispose();
    }
  );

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
      draco.dispose();
    },
  };
}
