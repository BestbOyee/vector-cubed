import { detectQualityPreset } from './quality';
import { AI_DIFFICULTIES, DEFAULT_AI_DIFFICULTY } from './royaleRooms';

/**
 * Player settings are pure data, persisted separately from the career profile.
 *
 * The settings object is intentionally flat: the settings screen edits single
 * primitives, `useWorld` applies render toggles at runtime, and the flight loop
 * reads camera/input values through a ref so a slider change never rebuilds the
 * scene. Graphics presets are just named bundles over the same keys.
 */

export const SETTINGS_KEY = 'drone-combat-settings-v1';

export const BINDING_ACTIONS = [
  { id: 'throttleUp', label: 'Throttle up', group: 'Flight' },
  { id: 'throttleDown', label: 'Throttle down', group: 'Flight' },
  { id: 'pitchUp', label: 'Pitch nose up', group: 'Flight' },
  { id: 'pitchDown', label: 'Pitch nose down', group: 'Flight' },
  { id: 'rollLeft', label: 'Roll left', group: 'Flight' },
  { id: 'rollRight', label: 'Roll right', group: 'Flight' },
  { id: 'yawLeft', label: 'Yaw left', group: 'Flight' },
  { id: 'yawRight', label: 'Yaw right', group: 'Flight' },
  { id: 'boost', label: 'Boost', group: 'Combat' },
  { id: 'airbrake', label: 'Airbrake', group: 'Combat' },
  { id: 'fire', label: 'Fire primary', group: 'Combat' },
  { id: 'secondary', label: 'Fire secondary', group: 'Combat' },
  { id: 'ability', label: 'Special ability', group: 'Combat' },
  { id: 'reload', label: 'Reload / active reload', group: 'Combat' },
  { id: 'camera', label: 'Toggle camera', group: 'Systems' },
  { id: 'vision', label: 'Cycle visor', group: 'Systems' },
  { id: 'assist', label: 'Toggle flight assist', group: 'Systems' },
];

export const DEFAULT_BINDINGS = {
  throttleUp: 'KeyW',
  throttleDown: 'KeyS',
  pitchUp: 'ArrowUp',
  pitchDown: 'ArrowDown',
  rollLeft: 'ArrowLeft',
  rollRight: 'ArrowRight',
  yawLeft: 'KeyA',
  yawRight: 'KeyD',
  boost: 'ShiftLeft',
  airbrake: 'KeyX',
  fire: 'Space',
  secondary: 'KeyQ',
  ability: 'KeyF',
  reload: 'KeyR',
  camera: 'KeyC',
  vision: 'KeyV',
  assist: 'KeyG',
};

const KEY_LABELS = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  ShiftLeft: 'SHIFT',
  ShiftRight: 'SHIFT',
  ControlLeft: 'CTRL',
  ControlRight: 'CTRL',
  AltLeft: 'ALT',
  AltRight: 'ALT',
  Space: 'SPACE',
  Escape: 'ESC',
  Backspace: 'BACKSPACE',
  Delete: 'DELETE',
  Tab: 'TAB',
  Enter: 'ENTER',
  CapsLock: 'CAPS',
};

export const DEFAULT_SETTINGS = {
  graphicsPreset: 'high',
  // Auto quality picks the preset from the device on load and lets the render
  // scale breathe at runtime. Choosing a preset by hand clears it.
  autoQuality: true,
  renderScale: '1',
  shadows: 'high',
  ao: 'half',
  bloom: true,
  motionBlur: true,
  filmGrain: true,
  lensFringing: true,
  speedLines: true,
  vignette: true,
  clutter: 'dense',
  weather: 1,
  fpsTarget: 0,

  fov: 60,
  speedFov: true,
  cameraBank: 4,
  cameraShake: 1,
  chaseDistance: 9,
  chaseHeight: 4.5,

  invertPitch: false,
  flightAssistDefault: 'STAB',
  pitchSensitivity: 1,
  rollSensitivity: 1,
  yawSensitivity: 1,

  // Host-side lobby preference, kept with the rest of the player's settings so
  // a host does not have to re-pick the AI skill every room. The room still
  // owns the value while a match is live.
  aiDifficulty: DEFAULT_AI_DIFFICULTY,

  hudScale: 1,
  hudOpacity: 1,
  aimAssist: 6,
  radarMode: 'heading',
  leadPipper: 'full',
  hullWarning: 'vignette',
  hitGlitch: true,
  diagnostics: false,

  // Procedural audio mixer. Each bus is live in EngineSound; master also
  // scales the radio squelch (master × avionics).
  audioMaster: 0.8,
  audioMusic: 0.7,
  audioEngine: 0.8,
  audioWeapons: 0.8,
  audioAtmosphere: 0.7,
  audioAvionics: 0.7,
  muteOnBlur: true,

  bindings: { ...DEFAULT_BINDINGS },
};

const PRESET_VALUES = {
  low: {
    renderScale: '0.75',
    shadows: 'off',
    ao: 'off',
    bloom: false,
    motionBlur: false,
    filmGrain: false,
    lensFringing: false,
    speedLines: false,
    vignette: true,
    clutter: 'off',
    weather: 0.25,
    fpsTarget: 60,
  },
  medium: {
    renderScale: '1',
    shadows: 'low',
    ao: 'half',
    bloom: true,
    motionBlur: false,
    filmGrain: false,
    lensFringing: false,
    speedLines: true,
    vignette: true,
    clutter: 'medium',
    weather: 0.25,
    fpsTarget: 60,
  },
  high: {
    renderScale: '1',
    shadows: 'high',
    ao: 'half',
    bloom: true,
    motionBlur: true,
    filmGrain: true,
    lensFringing: true,
    speedLines: true,
    vignette: true,
    clutter: 'dense',
    weather: 1,
    fpsTarget: 0,
  },
  ultra: {
    renderScale: '1.25',
    shadows: 'high',
    ao: 'full',
    bloom: true,
    motionBlur: true,
    filmGrain: true,
    lensFringing: true,
    speedLines: true,
    vignette: true,
    clutter: 'dense',
    weather: 1,
    fpsTarget: 0,
  },
};

const KNOWN_PRESETS = new Set(['low', 'medium', 'high', 'ultra', 'custom']);

export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const settings = { ...DEFAULT_SETTINGS, ...source };
  settings.bindings = { ...DEFAULT_BINDINGS, ...(source.bindings || {}) };
  settings.autoQuality = source.autoQuality !== false;
  if (!KNOWN_PRESETS.has(settings.graphicsPreset)) {
    settings.graphicsPreset = DEFAULT_SETTINGS.graphicsPreset;
  }
  if (!Object.prototype.hasOwnProperty.call(AI_DIFFICULTIES, settings.aiDifficulty)) {
    settings.aiDifficulty = DEFAULT_AI_DIFFICULTY;
  }
  settings.fov = Math.min(100, Math.max(60, Number(settings.fov) || DEFAULT_SETTINGS.fov));
  settings.cameraBank = Math.min(10, Math.max(0, Number(settings.cameraBank) || 0));
  settings.cameraShake = Math.min(1, Math.max(0, Number(settings.cameraShake)));
  settings.hudScale = Math.min(1.2, Math.max(0.8, Number(settings.hudScale) || 1));
  settings.hudOpacity = Math.min(1, Math.max(0.45, Number(settings.hudOpacity) || 1));
  settings.pitchSensitivity = Math.min(2.5, Math.max(1, Number(settings.pitchSensitivity) || 1));
  settings.rollSensitivity = Math.min(2.5, Math.max(1, Number(settings.rollSensitivity) || 1));
  settings.yawSensitivity = Math.min(2.5, Math.max(1, Number(settings.yawSensitivity) || 1));
  return settings;
}

export function loadSettings() {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return applyGraphicsPreset(normalizeSettings(null), 'auto');
    const stored = normalizeSettings(JSON.parse(raw));
    // Auto quality is the default, so a save made before this existed (or on a
    // different machine) is re-matched to the device once. A manual preset,
    // custom profile or Ultra choice is left exactly as it was.
    if (stored.autoQuality && stored.graphicsPreset !== 'custom' && stored.graphicsPreset !== 'ultra') {
      const detected = detectQualityPreset();
      if (detected !== stored.graphicsPreset) {
        return withGraphicsPreset(stored, detected, { auto: true });
      }
    }
    return stored;
  } catch {
    return applyGraphicsPreset(normalizeSettings(null), 'auto');
  }
}

export function saveSettings(settings) {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private mode/quota: the in-memory settings still apply for this tab.
  }
}

export function withGraphicsPreset(settings, preset, { auto = false } = {}) {
  const values = PRESET_VALUES[preset];
  if (!values) return settings;
  return normalizeSettings({
    ...settings,
    ...values,
    graphicsPreset: preset,
    autoQuality: auto,
  });
}

export function applyGraphicsPreset(settings, preset) {
  // 'auto' is a button, not a bucket: it resolves to the device's own preset
  // and re-arms detection for the next load.
  if (preset === 'auto') return withGraphicsPreset(settings, detectQualityPreset(), { auto: true });
  return withGraphicsPreset(settings, preset);
}

export function formatBinding(code) {
  if (typeof code !== 'string' || !code) return 'UNBOUND';
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NUM ${code.slice(6)}`;
  return code.toUpperCase();
}

/** Map a physical KeyboardEvent.code to the player's logical action. */
export function bindingActionForCode(bindings, code) {
  for (const [action, bound] of Object.entries(bindings || {})) {
    if (!bound) continue;
    if (bound === code) return action;
    // A left-shift bind still works with the right shift key.
    if (bound === 'ShiftLeft' && code === 'ShiftRight') return action;
    if (bound === 'ControlLeft' && code === 'ControlRight') return action;
  }
  return null;
}

/** Bind an action and clear any other action that used the same key. */
export function assignBinding(bindings, action, code) {
  const next = { ...DEFAULT_BINDINGS, ...(bindings || {}) };
  if (code) {
    for (const [other, bound] of Object.entries(next)) {
      if (other !== action && bound === code) next[other] = '';
    }
  }
  next[action] = code || '';
  return next;
}

export function restoreDefaultBindings(settings) {
  return normalizeSettings({ ...settings, bindings: { ...DEFAULT_BINDINGS } });
}

/** Resolve the user's render scale to a three.js pixel ratio. */
export function resolveRenderScale(renderScale) {
  if (renderScale === 'native') {
    return typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  }
  return Math.min(2, Math.max(0.5, Number(renderScale) || 1));
}
