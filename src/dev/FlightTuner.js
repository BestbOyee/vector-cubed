import { Pane } from 'tweakpane';

/**
 * Dev-only live tuning panel (tweakpane).
 *
 * Bindings point at the live `DronePhysics` instance, so a slider changes the
 * flight model on the next frame instead of requiring a reload. "Export JSON"
 * dumps the current values so a good feel can be pasted back into
 * `config/dronesConfig.js`.
 */
export function createFlightTuner({ physics, camera }) {
  if (!physics) return null;

  const pane = new Pane({ title: 'Flight tuning' });
  // Below the flight-systems HUD panel so neither covers the other.
  pane.element.style.position = 'fixed';
  pane.element.style.top = '340px';
  pane.element.style.right = '8px';
  pane.element.style.zIndex = '70';
  pane.element.style.width = '260px';

  const flight = pane.addFolder({ title: 'Airframe' });
  flight.addBinding(physics, 'cruiseThrustFactor', { min: 1, max: 6, step: 0.1, label: 'cruise' });
  flight.addBinding(physics, 'agility', { min: 0.3, max: 3, step: 0.05 });
  flight.addBinding(physics, 'gravityScale', { min: 0, max: 2, step: 0.05, label: 'gravity' });
  flight.addBinding(physics, 'groundFriction', { min: 0.5, max: 1, step: 0.01, label: 'friction' });

  const boost = pane.addFolder({ title: 'Boost' });
  boost.addBinding(physics, 'boostMultiplier', { min: 1, max: 4, step: 0.05, label: 'multiplier' });
  boost.addBinding(physics, 'boostDuration', { min: 0.5, max: 8, step: 0.1, label: 'duration' });
  boost.addBinding(physics, 'boostRecharge', { min: 2, max: 30, step: 0.5, label: 'recharge' });

  const rates = pane.addFolder({ title: 'Control rates' });
  rates.addBinding(physics.controlRates, 'pitchInput', { min: 1, max: 8, step: 0.1, label: 'pitch in' });
  rates.addBinding(physics.controlRates, 'rollInput', { min: 1, max: 8, step: 0.1, label: 'roll in' });
  rates.addBinding(physics.controlRates, 'yawInput', { min: 0.5, max: 6, step: 0.1, label: 'yaw in' });
  rates.addBinding(physics.controlRates, 'pitchRotation', { min: 1, max: 10, step: 0.1, label: 'pitch rot' });
  rates.addBinding(physics.controlRates, 'rollRotation', { min: 1, max: 12, step: 0.1, label: 'roll rot' });

  if (camera) {
    const cam = pane.addFolder({ title: 'Camera', expanded: false });
    cam.addBinding(camera, 'fov', { min: 50, max: 100, step: 1, label: 'fov' }).on('change', () => {
      camera.updateProjectionMatrix();
    });
  }

  pane.addButton({ title: 'Export JSON' }).on('click', () => {
    const data = JSON.stringify(pane.exportPreset(), null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'flight-tuning.json';
    link.click();
    URL.revokeObjectURL(url);
  });

  return pane;
}
