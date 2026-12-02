// Procedural sound: every effect is synthesised at runtime with Web Audio, so there are no sound files to download.
// sfx(name, pos) plays a recipe; with a position it is panned in 3D, filtered by distance (air absorbs highs)
// and delayed by the speed of sound, so a far steel plate "dings" back a moment after the shot.
import { THREE } from './three.js';
import { G } from './core.js';

let ctx = null, master = null, sfxBus = null, ambBus = null, muffle = null, noise = null, wind = null;
let recent = 0, recentT = 0;
const tmp = new THREE.Vector3(), fwd = new THREE.Vector3(), up = new THREE.Vector3();
const SOUND_SPEED = 343;

function create() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC({ latencyHint: 'interactive' });
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.25;
  master = ctx.createGain(); master.gain.value = G.settings.volume;
  muffle = filt('lowpass', 20000, 0.5);
  sfxBus = ctx.createGain(); ambBus = ctx.createGain();
  sfxBus.connect(muffle); ambBus.connect(muffle); muffle.connect(comp); comp.connect(master); master.connect(ctx.destination);
  const n = ctx.sampleRate * 2, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  noise = buf;
  startWind();
}

// ---- building blocks ----
function filt(type, f, q = 0.7) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
function env(g, t, a, peak, d) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}
// Filtered noise burst: attack a, exponential decay d.
function burst(t, out, type, f, q, peak, a, d, rate = 1) {
  const s = ctx.createBufferSource(); s.buffer = noise; s.playbackRate.value = rate;
  const b = filt(type, f, q), g = ctx.createGain();
  env(g, t, a, peak, d);
  s.connect(b); b.connect(g); g.connect(out);
  s.start(t, Math.random() * 1.5); s.stop(t + a + d + 0.05);
}
// Oscillator with a pitch sweep f0 -> f1.
function tone(t, out, type, f0, f1, a, d, peak) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + a + d);
  env(g, t, a, peak, d);
  o.connect(g); g.connect(out);
  o.start(t); o.stop(t + a + d + 0.05);
}
const click = (t, o, f = 3200, p = 0.35) => burst(t, o, 'bandpass', f, 2.5, p, 0.001, 0.035);
// Metal ring: a few inharmonic partials (what makes steel plates and bells sound metallic).
function ring(t, o, f, peak, d) {
  // partials above ~18 kHz are inaudible and past what some sound cards can play: skip them
  [1, 2.76, 5.4, 8.93].forEach((m, i) => { if (f * m < 18000) tone(t, o, 'sine', f * m, f * m * 0.998, 0.002, d / (1 + i * 0.7), peak / (1 + i * 1.2)); });
}

// ---- recipes: (t, out, opts) ----
const R = {
  sniper(t, o) {
    burst(t, o, 'highpass', 1500, 0.7, 1.0, 0.001, 0.08);
    burst(t, o, 'lowpass', 1200, 0.8, 1.0, 0.003, 0.3);
    tone(t, o, 'sine', 110, 36, 0.002, 0.3, 0.9);
    burst(t + 0.2, o, 'lowpass', 650, 0.6, 0.2, 0.05, 1.1);   // echo off the town
    burst(t + 0.55, o, 'lowpass', 420, 0.6, 0.09, 0.1, 1.4);
  },
  marksman(t, o) {
    burst(t, o, 'highpass', 1800, 0.7, 0.85, 0.001, 0.06);
    burst(t, o, 'lowpass', 1500, 0.8, 0.8, 0.003, 0.2);
    tone(t, o, 'sine', 130, 45, 0.002, 0.2, 0.7);
    burst(t + 0.2, o, 'lowpass', 700, 0.6, 0.12, 0.05, 0.8);
  },
  smg(t, o) {
    burst(t, o, 'highpass', 2200, 0.7, 0.55, 0.001, 0.04);
    burst(t, o, 'bandpass', 900, 0.9, 0.6, 0.002, 0.09);
    tone(t, o, 'square', 160, 70, 0.001, 0.06, 0.12);
    burst(t + 0.15, o, 'lowpass', 800, 0.6, 0.05, 0.03, 0.35);
  },
  enemyShot(t, o) {                    // a droid rifle, heard from afar
    burst(t, o, 'bandpass', 1300, 0.9, 0.6, 0.001, 0.07);
    tone(t, o, 'square', 420, 150, 0.001, 0.08, 0.12);
    burst(t + 0.05, o, 'lowpass', 700, 0.6, 0.25, 0.02, 0.4);
  },
  boltUp(t, o) { click(t, o, 2600, 0.3); },
  boltBack(t, o) { burst(t, o, 'bandpass', 2200, 1.2, 0.35, 0.005, 0.09, 0.8); click(t + 0.08, o, 4200, 0.4); },
  boltFwd(t, o) { burst(t, o, 'bandpass', 2600, 1.2, 0.3, 0.005, 0.07, 0.9); click(t + 0.06, o, 3600, 0.5); },
  boltDown(t, o) { click(t, o, 2100, 0.45); },
  magOut(t, o) { click(t, o, 1900, 0.4); burst(t + 0.03, o, 'bandpass', 1500, 1.5, 0.2, 0.02, 0.15); },
  magIn(t, o) { burst(t, o, 'bandpass', 1300, 1.5, 0.2, 0.02, 0.1); click(t + 0.1, o, 2400, 0.6); click(t + 0.14, o, 3800, 0.35); },
  charge(t, o) { burst(t, o, 'bandpass', 2400, 1.2, 0.3, 0.005, 0.08); click(t + 0.12, o, 3300, 0.5); },
  dry(t, o) { click(t, o, 4500, 0.35); },
  switch(t, o) { burst(t, o, 'bandpass', 900, 0.8, 0.25, 0.01, 0.16); click(t + 0.14, o, 2600, 0.3); },
  zoom(t, o) { click(t, o, 5200, 0.12); },
  casing(t, o) { ring(t, o, 2300 + Math.random() * 500, 0.06, 0.18); },
  hit(t, o) { tone(t, o, 'triangle', 2100, 1900, 0.001, 0.05, 0.35); click(t, o, 6000, 0.25); },
  headshot(t, o) {
    tone(t, o, 'triangle', 2100, 1900, 0.001, 0.05, 0.3);
    tone(t + 0.02, o, 'sine', 1320, 1320, 0.002, 0.55, 0.32); tone(t + 0.02, o, 'sine', 1980, 1980, 0.002, 0.4, 0.18);
  },
  kill(t, o) { tone(t, o, 'sine', 520, 260, 0.002, 0.18, 0.4); click(t, o, 3000, 0.2); },
  armor(t, o) { ring(t, o, 1400, 0.25, 0.25); },
  ding(t, o, opts) { ring(t, o, opts?.f || 620, 0.55, 1.3); burst(t, o, 'highpass', 3000, 0.7, 0.3, 0.001, 0.03); },
  crate(t, o) { burst(t, o, 'bandpass', 700, 1.1, 0.8, 0.002, 0.22); for (let i = 0; i < 4; i++) click(t + i * 0.03 + Math.random() * 0.02, o, 900 + Math.random() * 900, 0.4); },
  thud(t, o) { tone(t, o, 'sine', 95, 45, 0.002, 0.16, 0.5); burst(t, o, 'lowpass', 500, 0.7, 0.3, 0.002, 0.1); },
  hurt(t, o) { tone(t, o, 'sine', 150, 55, 0.002, 0.22, 0.6); burst(t, o, 'lowpass', 900, 0.7, 0.4, 0.002, 0.12); duck(0.5); },
  explosion(t, o) {
    burst(t, o, 'lowpass', 2500, 0.6, 1.0, 0.002, 0.25);
    burst(t, o, 'lowpass', 380, 0.7, 1.0, 0.01, 1.8);
    tone(t, o, 'sine', 62, 26, 0.004, 1.2, 1.0);
    for (let i = 0; i < 9; i++) click(t + 0.1 + Math.random() * 0.9, o, 700 + Math.random() * 2000, 0.25 * Math.random());
    burst(t + 0.35, o, 'lowpass', 300, 0.6, 0.25, 0.1, 1.8);
  },
  ricochet(t, o) { const f = 2300 + Math.random() * 900; tone(t, o, 'sine', f, f * 0.42, 0.003, 0.4, 0.22); tone(t, o, 'sine', f * 1.02, f * 0.4, 0.003, 0.35, 0.1); },
  impact_sand(t, o) { burst(t, o, 'lowpass', 1100, 0.7, 0.4, 0.001, 0.1); },
  impact_metal(t, o) { click(t, o, 3400, 0.5); ring(t, o, 1700 + Math.random() * 600, 0.12, 0.3); },
  impact_wood(t, o) { burst(t, o, 'bandpass', 800, 1.4, 0.6, 0.001, 0.08); },
  impact_concrete(t, o) { burst(t, o, 'bandpass', 1600, 0.9, 0.55, 0.001, 0.07); },
  impact_robot(t, o) { click(t, o, 2800, 0.6); ring(t, o, 900, 0.15, 0.2); burst(t, o, 'highpass', 4000, 0.7, 0.2, 0.002, 0.12); },
  whiz(t, o) { burst(t, o, 'bandpass', 3000, 3, 0.5, 0.03, 0.12, 1.3); tone(t, o, 'sine', 1400, 600, 0.02, 0.12, 0.08); },
  beep(t, o) { tone(t, o, 'square', 1500, 1500, 0.002, 0.06, 0.12); },
  throw(t, o) { burst(t, o, 'bandpass', 900, 1.5, 0.3, 0.05, 0.25, 0.7); },
  emp(t, o) { tone(t, o, 'sawtooth', 1400, 50, 0.004, 0.7, 0.35); for (let i = 0; i < 8; i++) click(t + Math.random() * 0.6, o, 5000, 0.3); },
  focusOn(t, o) { tone(t, o, 'sine', 320, 70, 0.02, 0.6, 0.5); burst(t, o, 'lowpass', 600, 0.7, 0.3, 0.05, 0.5, 0.6); },
  focusOff(t, o) { tone(t, o, 'sine', 70, 300, 0.02, 0.4, 0.4); },
  heartbeat(t, o) { tone(t, o, 'sine', 60, 42, 0.005, 0.12, 0.6); tone(t + 0.22, o, 'sine', 55, 40, 0.005, 0.14, 0.45); },
  ui(t, o) { tone(t, o, 'triangle', 1100, 1300, 0.002, 0.05, 0.18); },
  uiBack(t, o) { tone(t, o, 'triangle', 900, 700, 0.002, 0.06, 0.16); },
  wave(t, o) { for (let i = 0; i < 3; i++) { tone(t + i * 0.42, o, 'square', 440, 440, 0.01, 0.3, 0.09); tone(t + i * 0.42 + 0.18, o, 'square', 330, 330, 0.01, 0.2, 0.08); } },
  clear(t, o) { [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.09, o, 'triangle', f, f, 0.005, 0.35, 0.22)); },
  droid(t, o) { tone(t, o, 'square', 600 + Math.random() * 300, 1500, 0.005, 0.09, 0.07); tone(t + 0.1, o, 'square', 1500, 800, 0.005, 0.08, 0.06); },
  gameover(t, o) { [392, 330, 262].forEach((f, i) => tone(t + i * 0.28, o, 'triangle', f, f * 0.98, 0.01, 0.5, 0.25)); },
};
// How far each positional sound carries (reference distance for the inverse distance model). Default 8 m.
const REACH = { ding: 60, explosion: 70, enemyShot: 45, ricochet: 6, whiz: 2, crate: 14, thud: 10, emp: 30, beep: 4, droid: 10 };
const LOW_PRIORITY = /^impact_|casing|ricochet|thud/;

function sfx(name, pos, opts) {
  if (!ctx || ctx.state !== 'running') return;
  const rec = R[name];
  if (!rec) return;
  const now = ctx.currentTime;
  if (now - recentT > 0.25) { recent = 0; recentT = now; }
  if (LOW_PRIORITY.test(name) && recent > 14) return;   // keep a burst of impacts from flooding the mixer
  recent++;
  let out = sfxBus, t = now + 0.005;
  if (pos) {
    const d = tmp.copy(pos).distanceTo(G.camera.getWorldPosition(fwd));
    if (d > 1.5) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower'; p.distanceModel = 'inverse';
      p.refDistance = REACH[name] || 8; p.rolloffFactor = 1; p.maxDistance = 4000;
      if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
      const air = filt('lowpass', Math.max(700, Math.min(20000, 22000 * Math.exp(-d / 180))), 0.5);
      air.connect(p); p.connect(sfxBus);
      out = air;
      t += Math.min(1.4, d / SOUND_SPEED);
    }
  }
  rec(t, out, opts);
}

// ---- wind ambience: looping noise through slowly moving filters, louder in strong wind ----
function startWind() {
  const mk = (f, q) => {
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.playbackRate.value = 0.5;
    const b = filt('bandpass', f, q), g = ctx.createGain(); g.gain.value = 0;
    s.connect(b); b.connect(g); g.connect(ambBus); s.start();
    return { b, g };
  };
  wind = { low: mk(380, 0.6), high: mk(1500, 4) };
}

function update() {
  if (!ctx) return;
  const t = ctx.currentTime, m = G.camera.matrixWorld.elements, L = ctx.listener;
  G.camera.getWorldPosition(tmp);
  fwd.set(-m[8], -m[9], -m[10]).normalize(); up.set(m[4], m[5], m[6]).normalize();
  if (L.positionX) {
    L.positionX.setTargetAtTime(tmp.x, t, 0.02); L.positionY.setTargetAtTime(tmp.y, t, 0.02); L.positionZ.setTargetAtTime(tmp.z, t, 0.02);
    L.forwardX.setTargetAtTime(fwd.x, t, 0.02); L.forwardY.setTargetAtTime(fwd.y, t, 0.02); L.forwardZ.setTargetAtTime(fwd.z, t, 0.02);
    L.upX.setTargetAtTime(up.x, t, 0.02); L.upY.setTargetAtTime(up.y, t, 0.02); L.upZ.setTargetAtTime(up.z, t, 0.02);
  } else { L.setPosition(tmp.x, tmp.y, tmp.z); L.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z); }
  if (wind) {
    const s = G.rtime, gust = 0.5 + 0.5 * Math.sin(s * 0.31) * Math.sin(s * 0.17 + 1.3);
    const k = 0.35 + Math.min(1.5, (G.wind?.speed || 3) / 6);
    wind.low.g.gain.setTargetAtTime((0.03 + 0.06 * gust) * k, t, 0.4);
    wind.low.b.frequency.setTargetAtTime(260 + 420 * gust, t, 0.5);
    wind.high.g.gain.setTargetAtTime(0.006 * gust * gust * k, t, 0.6);
    wind.high.b.frequency.setTargetAtTime(1200 + 900 * gust, t, 0.6);
  }
}

// Brief muffled hearing (being hit), and the long muffle of Focus Mode.
let slow = false;
function duck(sec) {
  if (!ctx) return;
  const t = ctx.currentTime, f = muffle.frequency;
  f.cancelScheduledValues(t); f.setValueAtTime(700, t); f.setTargetAtTime(slow ? 1100 : 20000, t + 0.05, sec / 3);
}
function setSlowmo(on) {
  slow = on;
  if (!ctx) return;
  const t = ctx.currentTime;
  muffle.frequency.cancelScheduledValues(t);
  muffle.frequency.setTargetAtTime(on ? 1100 : 20000, t, on ? 0.12 : 0.3);
}
function setVolume(v) { if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05); }

// Browsers only allow sound after a user gesture (click, key, entering VR).
function unlock() {
  if (!ctx) create();
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

export function init() {
  const tryUnlock = () => { unlock(); if (ctx && ctx.state === 'running') { removeEventListener('pointerdown', tryUnlock); removeEventListener('keydown', tryUnlock); } };
  addEventListener('pointerdown', tryUnlock);
  addEventListener('keydown', tryUnlock);
  G.audio = { sfx, unlock, update, duck, setSlowmo, setVolume, get ready() { return !!ctx && ctx.state === 'running'; }, recipes: Object.keys(R) };
  return G.audio;
}
export { update };
