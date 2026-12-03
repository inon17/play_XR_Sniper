// Visual effects: bullet impacts per surface, props breaking, explosions (G.explode resolves every blast:
// effects, sound, props, enemies, the player), muzzle smoke, ejected brass, bullet holes, score popups,
// camera shake and the dust that drifts with the wind.
// Everything is drawn from the fixed pools in particles.js, so nothing is allocated and no draw calls are added mid-game.
import { THREE } from './three.js';
import { G } from './core.js';
import { Sprites, Chunks, Decals, Tracers, viewHeight } from './particles.js';
import { canvas } from './textures.js';

const R = Math.random;
const rr = (a, b) => a + (b - a) * R();
const tmp = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), colA = new THREE.Color();
const lin = (hex) => { colA.set(hex); return [colA.r, colA.g, colA.b]; };   // particle colours are linear RGB

let soft, glow, chunks, decals, tracers, popups, drift = [], shakeAmt = 0, floorCol = null;

// Per-surface look and sound. n/s/a: dust puffs (count, size in m, opacity); spray: sand grains thrown out;
// sparks; bits: flying chunks (count, colour, size; thin = splinters); hole: bullet-hole tint and size.
const SURF = {
  sand:     { dust: 0xead6b2, a: 0.72, n: 5, s: 0.9, spray: 9, sprayC: 0x9c7a4c, hole: 0x8a7050, hs: 0.14, snd: 'impact_sand' },
  rock:     { dust: 0xd6c8ae, a: 0.6, n: 4, s: 0.7, sparks: 3, bits: 3, bitC: 0x8c7d68, bs: 0.05, hole: 0xffffff, hs: 0.08, snd: 'impact_concrete' },
  concrete: { dust: 0xdcd5c9, a: 0.62, n: 5, s: 0.8, bits: 4, bitC: 0x9a9184, bs: 0.05, hole: 0xffffff, hs: 0.09, snd: 'impact_concrete' },
  plaster:  { dust: 0xf3e8d2, a: 0.66, n: 6, s: 0.9, bits: 4, bitC: 0xd5c29e, bs: 0.05, hole: 0xffffff, hs: 0.1, snd: 'impact_concrete' },
  wood:     { dust: 0xcfae84, a: 0.5, n: 3, s: 0.6, bits: 6, bitC: 0x8d6842, bs: 0.09, thin: true, hole: 0xffffff, hs: 0.08, snd: 'impact_wood' },
  metal:    { dust: 0xaaa49c, a: 0.34, n: 2, s: 0.45, sparks: 12, hole: 0xffffff, hs: 0.065, snd: 'impact_metal' },
  robot:    { dust: 0x2e2e30, a: 0.45, n: 3, s: 0.6, sparks: 16, bits: 3, bitC: 0x5d636b, bs: 0.05, snd: 'impact_robot' },
};

function unit(out) {               // uniform random direction
  const z = R() * 2 - 1, a = R() * 6.2832, s = Math.sqrt(1 - z * z);
  return out.set(Math.cos(a) * s, z, Math.sin(a) * s);
}
function cone(out, dir, spread) {  // random direction around dir
  return out.set(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1).multiplyScalar(spread).add(dir).normalize();
}
// Height of the first surface below p (ground, roof, deck); floorCol remembers which object it was.
function floorBelow(p, n) {
  const ox = p.x + (n ? n.x * 0.06 : 0), oy = p.y + 0.05, oz = p.z + (n ? n.z * 0.06 : 0);
  const h = G.world.raycast(ox, oy, oz, 0, -1, 0, 80);
  floorCol = h ? h.collider : null;
  return h ? oy - h.t : G.world.groundHeight(ox, oz);
}

// A bullet hitting something. p: point, n: unit surface normal. opts: { collider, silent, scale, decal:false }
function impact(p, n, surf = 'concrete', opts = {}) {
  const S = SURF[surf] || SURF.concrete;
  const eye = G.player ? G.player.head : G.camera.position;
  const big = (1 + Math.min(3, p.distanceTo(eye) / 110)) * (opts.scale || 1);   // far hits drawn bigger, readable in the scope
  const ox = p.x + n.x * 0.04, oy = p.y + n.y * 0.04, oz = p.z + n.z * 0.04;
  let [r, g, b] = lin(S.dust);
  for (let i = 0; i < S.n; i++) {
    cone(tmp, n, 0.6); const sp = rr(1.2, 3.6);
    soft.spawn(ox, oy, oz, tmp.x * sp, tmp.y * sp + 0.3, tmp.z * sp, rr(0.9, 1.8), S.s * 0.25 * big, S.s * rr(0.9, 1.5) * big, r, g, b, S.a, 0.25, 2.6, 0.45);
  }
  if (S.spray) {
    [r, g, b] = lin(S.sprayC);
    for (let i = 0; i < S.spray; i++) {
      cone(tmp, n, 0.8); const sp = rr(2, 6);
      soft.spawn(ox, oy, oz, tmp.x * sp, tmp.y * sp + 1.5, tmp.z * sp, rr(0.5, 0.9), 0.07 * big, 0.05 * big, r, g, b, 0.9, 9.8, 0.4, 0);
    }
  }
  for (let i = 0; i < (S.sparks || 0); i++) {
    cone(tmp, n, 0.9); const sp = rr(4, 14);
    glow.spawn(ox, oy, oz, tmp.x * sp, tmp.y * sp, tmp.z * sp, rr(0.12, 0.4), 0.05 * big, 0.02 * big, 5, 2.4, 0.7, 1, 9.8, 0.6, 0);
  }
  if (S.bits) {
    const floor = floorBelow(p, n), sq = Math.sqrt(big);
    for (let i = 0; i < S.bits; i++) {
      cone(tmp, n, 0.8); const sp = rr(1.5, 4.5), s = S.bs * rr(0.5, 1.2) * sq;
      chunks.spawn(ox, oy, oz, tmp.x * sp, tmp.y * sp + 1.5, tmp.z * sp,
        S.thin ? s * 0.5 : s, S.thin ? s * 0.25 : s * 0.8, S.thin ? s * 2.5 : s, S.bitC, rr(1.5, 3), floor);
    }
  }
  const col = opts.collider || null;
  if (S.hole && opts.decal !== false && !(col && col.kind === 'barrel')) decals.add(p, n, S.hs * rr(0.8, 1.25), S.hole, col);
  if (!opts.silent) {
    G.audio?.sfx?.(S.snd, p);
    if (surf === 'metal' && R() < 0.3) G.audio?.sfx?.('ricochet', p);
  }
}

// A prop breaking apart (a crate into planks).
function debris(p, surf = 'wood', size = 1) {
  const S = SURF[surf] || SURF.wood, floor = floorBelow(p), n = Math.round(10 + size * 6);
  for (let i = 0; i < n; i++) {
    const a = R() * 6.2832, sp = rr(1.5, 5) * size, s = rr(0.1, 0.26) * size;
    chunks.spawn(p.x + rr(-0.3, 0.3) * size, p.y + rr(-0.3, 0.3) * size, p.z + rr(-0.3, 0.3) * size, Math.cos(a) * sp, rr(1.5, 5), Math.sin(a) * sp,
      S.thin ? s * 0.5 : s, S.thin ? s * 0.12 : s * 0.7, S.thin ? s * 2.4 : s, S.bitC || 0x8d6842, rr(2.5, 4.5), floor);
  }
  const [r, g, b] = lin(S.dust);
  for (let i = 0; i < 8; i++) {
    soft.spawn(p.x + rr(-0.5, 0.5) * size, p.y + rr(-0.3, 0.4) * size, p.z + rr(-0.5, 0.5) * size, rr(-1, 1), rr(0.2, 1.2), rr(-1, 1),
      rr(1.4, 2.6), 0.6 * size, rr(1.8, 2.8) * size, r, g, b, 0.5, 0.1, 1.5, 0.5);
  }
}

// Fireball, sparks, smoke column drifting downwind, a dust ring along the ground, debris and a scorch mark.
function explosion(p, radius = 6) {
  const k = radius / 6, floor = floorBelow(p), fc = floorCol;
  glow.spawn(p.x, p.y, p.z, 0, 0, 0, 0.14, 3 * k, 8 * k, 4, 2.6, 1.2, 1);                         // flash
  for (let i = 0; i < 12; i++) {                                                               // fireball
    unit(tmp); tmp.y = Math.abs(tmp.y) * 0.8 + 0.2;
    const sp = rr(2, 7) * k;
    glow.spawn(p.x + tmp.x * 0.5, p.y + tmp.y * 0.5, p.z + tmp.z * 0.5, tmp.x * sp, tmp.y * sp, tmp.z * sp,
      rr(0.3, 0.7), 1.0 * k, rr(2.4, 3.8) * k, rr(1.5, 2.2), rr(0.36, 0.55), 0.07, 0.8, -2, 3.2);
  }
  for (let i = 0; i < 36; i++) {                                                               // burning fragments
    unit(tmp); tmp.y = Math.abs(tmp.y);
    const sp = rr(8, 26) * Math.sqrt(k);
    glow.spawn(p.x, p.y, p.z, tmp.x * sp, tmp.y * sp + 3, tmp.z * sp, rr(0.5, 1.4), 0.12, 0.05, 4, 1.3, 0.3, 1, 9.8, 0.7);
  }
  for (let i = 0; i < 18; i++) {                                                               // smoke column
    const c = rr(0.09, 0.2), up = i / 18;                                                      // later puffs start higher and rise faster
    soft.spawn(p.x + rr(-0.8, 0.8) * k, p.y + (0.3 + up * 2.2) * k, p.z + rr(-0.8, 0.8) * k, rr(-1, 1), rr(1.2, 2.2) + up * 3.5, rr(-1, 1),
      rr(3.5, 6), 1.2 * k, rr(3.2, 5) * k, c, c * 0.93, c * 0.86, rr(0.35, 0.55), -0.25, 0.7, 0.4);
  }
  if (p.y - floor < 2.5) {
    const [r, g, b] = lin(SURF.sand.dust);
    for (let i = 0; i < 18; i++) {                                                             // dust ring
      const a = (i / 18) * 6.2832 + rr(-0.15, 0.15), sp = rr(7, 12) * k;
      soft.spawn(p.x + Math.cos(a), floor + 0.5, p.z + Math.sin(a), Math.cos(a) * sp, rr(0.3, 1.2), Math.sin(a) * sp,
        rr(1.5, 2.5), 1.2 * k, rr(3.5, 5) * k, r, g, b, 0.6, 0.15, 2.2, 0.3);
    }
    decals.add(tmp.set(p.x, floor, p.z), UP, radius * 0.75, 0x6a5a4a, fc && fc.kind !== 'static' ? fc : null);
  }
  for (let i = 0; i < 16; i++) {                                                               // debris
    unit(tmp); tmp.y = Math.abs(tmp.y) + 0.4;
    const sp = rr(5, 14), s = rr(0.06, 0.24);
    chunks.spawn(p.x, p.y, p.z, tmp.x * sp, tmp.y * sp, tmp.z * sp, s, s * rr(0.3, 0.9), s * rr(0.5, 1.2), R() < 0.5 ? 0x2a2622 : 0x5b4f43, rr(3, 5), floor);
  }
}

// Every blast goes through here (barrels, grenades, drones): effects, sound, props, enemies and the player.
function explode(pos, { radius = 6, damage = 150, source = 'blast' } = {}) {
  explosion(pos, radius);
  G.audio?.sfx?.('explosion', pos);
  G.world?.blast?.(pos, radius, damage);
  G.enemies?.blast?.(pos, radius, damage, source);
  const P = G.player;
  if (P) {
    const d = P.head.distanceTo(pos), reach = radius * 1.1;
    if (P.alive && d < reach && !G.world.segmentBlocked(pos.x, pos.y, pos.z, P.head.x, P.head.y, P.head.z)) {
      P.hurt(Math.round(damage * 0.6 * (1 - d / reach)), pos);
    }
    shake(Math.max(0, 1 - d / 90));
  }
}

// Smoke and a few sparks at the muzzle (world position, unit direction).
function muzzle(p, d, size = 1) {
  for (let i = 0; i < 3; i++) {
    const sp = rr(0.6, 2.2) * size, o = 0.08 * i;
    soft.spawn(p.x + d.x * o, p.y + d.y * o, p.z + d.z * o, d.x * sp + rr(-0.2, 0.2), d.y * sp + rr(0, 0.3), d.z * sp + rr(-0.2, 0.2),
      rr(0.7, 1.4), 0.05 * size, rr(0.35, 0.6) * size, 0.42, 0.4, 0.37, 0.22, -0.15, 2.4, 0.7);
  }
  for (let i = 0; i < 4; i++) {
    cone(tmp, d, 0.25); const sp = rr(6, 14);
    glow.spawn(p.x, p.y, p.z, tmp.x * sp, tmp.y * sp, tmp.z * sp, rr(0.04, 0.09), 0.025 * size, 0.01, 6, 3, 1, 1, 0, 0);
  }
}

// Ejected brass, landing on floorY (the tower deck) and lying there a few seconds.
function casing(p, vel, floorY, big = true) {
  const s = big ? 0.012 : 0.009;
  chunks.spawn(p.x, p.y, p.z, vel.x, vel.y, vel.z, s, s, big ? 0.07 : 0.03, 0xc9a04a, 4, floorY);
}

function shake(a) {
  shakeAmt = Math.min(1.2, shakeAmt + a);
  G.xr?.rumble?.(Math.min(1, a), 120 + a * 200);
}

// ---- score popups: text sprites that pop in, rise and fade; sized to read the same at any distance ----
class Popups {
  constructor(n, parent) {
    this.list = []; this.i = 0;
    for (let i = 0; i < n; i++) {
      const c = canvas(512, 128), tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
      sp.center.set(0.5, 0); sp.renderOrder = 20; sp.visible = false; sp.frustumCulled = false;
      parent.add(sp);
      this.list.push({ g: c.getContext('2d'), tex, sp, pos: new THREE.Vector3(), age: 0, life: 0, size: 1 });
    }
  }
  // text may hold two lines ("+300\nHEADSHOT"): the first big, the second smaller underneath.
  // A line that is too wide for the 512 px canvas gets a smaller font instead of being cut off.
  show(pos, text, color = '#ffd27a', size = 1, life = 1.3) {
    const it = this.list[this.i]; this.i = (this.i + 1) % this.list.length;
    const g = it.g, [a, b] = String(text).split('\n');
    g.clearRect(0, 0, 512, 128);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(15,10,6,0.8)'; g.fillStyle = color;
    const line = (s, px, y) => {
      g.font = '800 ' + px + 'px "Segoe UI", system-ui, sans-serif';
      const w = g.measureText(s).width;
      if (w > 480) { px = Math.floor(px * 480 / w); g.font = '800 ' + px + 'px "Segoe UI", system-ui, sans-serif'; }
      g.lineWidth = Math.max(5, px * 0.16);
      g.strokeText(s, 256, y); g.fillText(s, 256, y);
    };
    if (b === undefined) line(a, 76, 66);
    else { line(a, 62, 42); line(b, 36, 100); }
    it.tex.needsUpdate = true;
    it.pos.copy(pos); it.age = 0; it.life = life; it.size = size; it.sp.visible = true;
  }
  update(rdt, eye) {
    const z = G.zoom || 1;
    for (const it of this.list) {
      if (!it.sp.visible) continue;
      it.age += rdt;
      if (it.age >= it.life) { it.sp.visible = false; continue; }
      const k = it.age / it.life;
      const h = Math.max(0.12, it.pos.distanceTo(eye) * 0.075 / z) * it.size * (k < 0.12 ? 0.6 + 3.3 * k : 1);
      it.sp.position.copy(it.pos); it.sp.position.y += h * (0.4 + k * 1.6);
      it.sp.scale.set(h * 4, h, 1);
      it.sp.material.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    }
  }
  clear() { for (const it of this.list) it.sp.visible = false; }
}

function holeTexture() {
  const c = canvas(64), g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,1)'); grd.addColorStop(0.16, 'rgba(8,6,4,1)'); grd.addColorStop(0.3, 'rgba(30,24,18,0.75)');
  grd.addColorStop(0.62, 'rgba(50,40,30,0.25)'); grd.addColorStop(1, 'rgba(50,40,30,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(12,9,6,0.55)'; g.lineWidth = 1.4;
  for (let i = 0; i < 7; i++) {          // hairline cracks
    const a = (i / 7) * 6.2832 + R() * 0.6, l = 13 + R() * 14;
    g.beginPath(); g.moveTo(32 + Math.cos(a) * 5, 32 + Math.sin(a) * 5);
    g.lineTo(32 + Math.cos(a + 0.2) * l * 0.6, 32 + Math.sin(a + 0.2) * l * 0.6); g.lineTo(32 + Math.cos(a) * l, 32 + Math.sin(a) * l); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---- drifting dust: animated entirely on the GPU (positions wrap in a box around the player) ----
const DRIFT_VS = `
attribute float rnd;
uniform float uTime;
uniform float uScale;
uniform float uSize;
uniform float uAlpha;
uniform float uNear;
uniform vec3 uWind;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec2 uBand;
varying float vA;
void main() {
  vec3 p = position * uBox + uWind * uTime * (0.7 + 0.6 * rnd);
  p += vec3(sin(uTime * 0.7 + rnd * 40.0), 0.5 * sin(uTime * 0.9 + rnd * 17.0), cos(uTime * 0.6 + rnd * 29.0)) * 0.8;
  vec3 rel = mod(p - uCenter + 0.5 * uBox, uBox) - 0.5 * uBox;
  vec3 w = uCenter + rel;
  if (uBand.y > 0.0) w.y = mix(uBand.x, uBand.y, position.y) + 0.5 * sin(uTime * 0.3 + rnd * 9.0);
  vec2 e = abs(rel.xz) / (0.5 * uBox.xz);
  float edge = 1.0 - smoothstep(0.6, 1.0, max(e.x, e.y));
  vec4 mv = modelViewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  float px = uSize * (0.5 + rnd) * uScale * projectionMatrix[1][1] / max(0.2, -mv.z);
  gl_PointSize = clamp(px, 1.0, 256.0);
  vA = uAlpha * edge * (0.4 + 0.6 * rnd) * clamp(px, 0.0, 1.0) * smoothstep(uNear * 0.3, uNear, -mv.z);
}`;
const DRIFT_FS = `
uniform vec3 uColor;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vA * (1.0 - smoothstep(0.15, 1.0, d));
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeDrift(root) {
  const mk = (n, box, band, size, alpha, near, color) => {
    const pos = new Float32Array(n * 3), rnd = new Float32Array(n);
    for (let i = 0; i < n * 3; i++) pos[i] = R();
    for (let i = 0; i < n; i++) rnd[i] = R();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('rnd', new THREE.BufferAttribute(rnd, 1));
    const u = {
      uTime: { value: 0 }, uScale: { value: 400 }, uSize: { value: size }, uAlpha: { value: alpha }, uNear: { value: near },
      uWind: { value: new THREE.Vector3() }, uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...box) },
      uBand: { value: new THREE.Vector2(...band) }, uColor: { value: new THREE.Color(color) },
    };
    const pts = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: DRIFT_VS, fragmentShader: DRIFT_FS, transparent: true, depthWrite: false }));
    pts.frustumCulled = false; pts.renderOrder = 2;
    pts.onBeforeRender = (r) => { u.uScale.value = viewHeight(r) * 0.5; };
    root.add(pts);
    return { pts, u, alpha };
  };
  drift = [
    mk(110, [420, 10, 420], [0.3, 7], 10, 0.05, 10, 0xd9bf94),   // haze banks rolling through the town
    mk(240, [34, 14, 34], [0, 0], 0.03, 0.5, 0.6, 0xf1e2c4),     // specks close to the eye
  ];
}

function clear() { soft.clear(); glow.clear(); chunks.clear(); decals.clear(); tracers.clear(); popups.clear(); shakeAmt = 0; }

export function init() {
  const root = new THREE.Group(); root.name = 'fx';
  G.scene.add(root);
  soft = new Sprites(1200, false); glow = new Sprites(700, true);
  chunks = new Chunks(220); decals = new Decals(240, holeTexture()); tracers = new Tracers(64);
  root.add(decals.mesh, chunks.mesh, soft.points, glow.points, tracers.mesh);
  popups = new Popups(16, root);
  makeDrift(root);
  G.fx = {
    root, soft, glow, chunks, decals, tracers, SURF,
    impact, debris, explosion, muzzle, casing, shake, clear,
    popup: (p, text, color, size, life) => popups.show(p, text, color, size, life),
  };
  G.explode = explode;
  return G.fx;
}

export function update(dt, rdt) {
  soft.update(dt); glow.update(dt); chunks.update(dt); decals.update(dt); tracers.update();
  const eye = G.player ? G.player.head : G.camera.position, z = G.zoom || 1;
  popups.update(rdt, eye);
  const t = G.time % 10000, w = G.wind;
  for (const d of drift) {
    d.u.uTime.value = t;
    d.u.uWind.value.set(w.x || 0, 0, w.z || 0);
    d.u.uCenter.value.copy(eye);
    d.u.uAlpha.value = d.alpha / z;
  }
  // camera shake (desktop only: shaking the view inside a headset makes people sick; VR gets controller rumble)
  if (shakeAmt > 0.002) {
    if (!G.isXR && !G.debugView) {
      const cam = G.camera, s = G.rtime, a = shakeAmt * shakeAmt * 0.035 / z;
      cam.rotation.x += (Math.sin(s * 71) + Math.sin(s * 43.7)) * 0.5 * a;
      cam.rotation.y += (Math.sin(s * 59 + 1.3) + Math.sin(s * 37.1)) * 0.5 * a;
      cam.updateMatrixWorld();
    }
    shakeAmt *= Math.exp(-rdt * 3.5);
  }
}
