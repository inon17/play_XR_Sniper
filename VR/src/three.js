// Loads three.js from a CDN (no build step). Falls back to a second CDN if the first one is blocked.
const SOURCES = [
  'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
  'https://unpkg.com/three@0.170.0/build/three.module.js',
];

let mod = null;
let lastErr = null;
for (const url of SOURCES) {
  try {
    mod = await import(url);
    break;
  } catch (e) {
    lastErr = e;
    console.warn('three.js could not be loaded from', url, e);
  }
}
if (!mod) throw new Error('Could not load three.js from any CDN (offline or blocked?): ' + (lastErr && lastErr.message));

export const THREE = mod;
