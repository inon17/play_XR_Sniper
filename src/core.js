// Shared game context. Systems register themselves on G so modules can call each other without import cycles.
const SETTINGS_KEY = 'dunewatch.settings.v1';

const DEFAULTS = {
  quality: 'auto',      // auto | low | medium | high
  sens: 1.0,            // mouse sensitivity multiplier
  volume: 0.8,
  scopeToggle: false,   // false = hold right mouse button, true = click to toggle
  invertY: false,
  leftHanded: false,    // VR: rifle in the left hand
  fov: 70,
  showFps: false,
  snapTurn: true,       // VR: snap turn (true) or smooth turn (false)
  moveSpeed: 1.5,       // VR: stick walking speed (m/s)
  vignette: 0.7,        // VR: comfort vignette strength while walking (0 = off)
  snapAngle: 30,        // VR: degrees per snap turn
  turnSpeed: 90,        // VR: smooth turn speed (degrees / s)
  moveDir: 'head',      // VR: stick walking follows the head ('head') or where the walking hand's controller points ('hand')
  height: 0,            // VR: extra eye height (m): + when playing seated, - for tall players
  haptics: 1,           // VR: controller vibration strength (0 = off)
  lang: 'auto',         // auto (browser language) | en | he
};

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* private mode: ignore */ }
}

const params = new URLSearchParams(location.search);

export const G = {
  params,
  debug: params.has('debug'),
  vrsim: params.has('vrsim'),       // desktop test of the VR scope path (render-to-texture lens)
  settings: loadSettings(),
  state: 'boot',                     // boot | menu | playing | paused | over
  mode: null,                        // range | arcade | hardcore
  time: 0,                           // scaled game time (slow-mo aware)
  rtime: 0,                          // real time
  dt: 0,
  rdt: 0,
  timeScale: 1,
  isXR: false,
  wind: { x: 0, z: 0, speed: 0, base: 0, dir: 0 },
  LAYER_VIEW: 3,                     // first-person weapon layer (hidden from the scope camera)
};

window.__G = G;
