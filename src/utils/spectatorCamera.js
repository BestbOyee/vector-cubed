/**
 * Battle Royale spectator framing.
 *
 * `focus` is the watched pilot's proxy hull — its render position, already
 * eased from the room's 15 Hz snapshots — not the raw packet, so the shot
 * moves at render rate with the airframe on screen instead of stepping a few
 * metres ahead of it on every snapshot. The orbit is pulled in when terrain
 * crosses the sightline and the final position is lifted clear of the ground,
 * the same rule the chase camera uses.
 */
const ORBIT_RADIUS = 26;
const ORBIT_HEIGHT = 11;
const LOOK_HEIGHT = 0.8;
const MIN_ORBIT_RADIUS = 6;
const GROUND_CLEARANCE = 2;
const SIGHT_SAMPLES = 6;

export function placeSpectatorCamera(camera, focus, orbitAngle, groundGetHeightAt) {
  const dirX = Math.cos(orbitAngle);
  const dirZ = Math.sin(orbitAngle);

  let radius = ORBIT_RADIUS;
  for (let sample = 1; sample <= SIGHT_SAMPLES; sample++) {
    const t = sample / SIGHT_SAMPLES;
    const groundY = groundGetHeightAt(
      focus.x + dirX * ORBIT_RADIUS * t,
      focus.z + dirZ * ORBIT_RADIUS * t
    );
    if (focus.y + ORBIT_HEIGHT * t < groundY + GROUND_CLEARANCE) {
      radius = Math.max(MIN_ORBIT_RADIUS, ORBIT_RADIUS * ((sample - 1) / SIGHT_SAMPLES));
      break;
    }
  }

  camera.position.set(
    focus.x + dirX * radius,
    focus.y + ORBIT_HEIGHT,
    focus.z + dirZ * radius
  );
  // Defensive floor clamp: the sightline samples should already have pulled the
  // orbit clear, but a spike under the final XZ must never put the lens in rock.
  const groundY = groundGetHeightAt(camera.position.x, camera.position.z);
  if (camera.position.y < groundY + GROUND_CLEARANCE) {
    camera.position.y = groundY + GROUND_CLEARANCE;
  }
  camera.lookAt(focus.x, focus.y + LOOK_HEIGHT, focus.z);
}
