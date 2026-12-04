/**
 * Map Module Contract
 * --------------------
 * Every file at src/maps/<id>/index.js must export a default object
 * matching this shape. App.jsx only ever talks to this interface —
 * it never knows the specifics of any individual biome.
 *
 * generateTerrain(scene, THREE)
 *    -> { mesh, getHeightAt(x, z), noise2D }
 *       Builds and adds the ground mesh to the scene.
 *       getHeightAt is used for prop placement, spawning and ground
 *       collision (player, projectiles, probes).
 *
 * generateProps(scene, THREE, getHeightAt, noise2D)
 *    -> { entries: Array<{ mesh, dispose() }>, colliders: Array<{ x, y, z, radius }> }
 *       Builds trees/buildings/rocks/etc, placed using getHeightAt
 *       so they sit correctly on non-flat terrain. Every solid prop must
 *       add a world-space collision sphere to `colliders`.
 *
 * generateAtmosphere(scene, THREE, getHeightAt)
 *    -> { update(delta, elapsed, playerPos), dispose(), flash? }
 *       Particles, fog pulse, lightning, sky dome, clouds — anything
 *       that needs a per-frame update. getHeightAt is the terrain sampler,
 *       for effects that must sit at ground level (lava glow, ground mist);
 *       playerPos lets player-following effects (fireflies) stay centred.
 *       Optional `flash` (0..1) lets App drive a tone-mapping exposure kick
 *       for module-owned lightning.
 *       Optional `wakeAt(x, y, z, strength)` spawns a foam wake at a water
 *       contact. App calls it at ~10 Hz with the player position; the module
 *       must reject points that are not over its own water and gate on the
 *       altitude above its surface. Optional `heatSources` is an array of
 *       `{ x, y, z, radius }` world-space emitters that App projects into the
 *       final grade pass for screen-space heat haze (opt in with `heatHaze`
 *       in mapsConfig).
 *
 * generateHazards(scene, THREE)
 *    -> hazardZones: Array<{ x, z, radius, type }>
 *       Consumed by CombatManager for environmental damage.
 *
 * ambienceTrackId: string | null
 *    Passed to EngineSound.playAmbience(trackId).
 *
 * downwash: string | null (mapsConfig field)
 *    Dust colour for the App-owned rotor-downwash ring; null opts the map out.
 *
 * arenaRadius: number (optional, default 390)
 *    Radius of the play area used by DronePhysics and the HUD map/radar.
 *    Set it smaller when the module's deck is smaller than the 800 m arena.
 *
 * dispose(scene, built)
 *    Tears down everything this module added (called on map switch).
 */

// Factory that fills in safe no-op defaults for any field a map
// hasn't implemented yet, so partial modules don't crash the loader
// during the Phase 2 migration.
export function createMapModule(overrides = {}) {
    return {
      generateTerrain: () => ({ mesh: null, getHeightAt: () => 0, noise2D: () => 0 }),
      generateProps: () => ({ entries: [], colliders: [] }),
      generateAtmosphere: () => ({ update: () => {}, dispose: () => {} }),
      generateHazards: () => [],
      ambienceTrackId: null,
      arenaRadius: 390,
      dispose: () => {},
      ...overrides,
    };
  }