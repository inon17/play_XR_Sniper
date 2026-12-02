// Bullet flight. Every shot is a real projectile: gravity, air drag and wind, integrated in small sub-steps
// on the game clock (so bullets visibly slow down in Focus Mode). Once per frame the straight segment a
// bullet travelled is tested against the world and against everything registered in G.hitables.
//
// G.hitables: { team, ray(ox,oy,oz, dx,dy,dz, maxT) -> rec | null, hit(rec, bullet, point, dir) -> outcome }
//   rec needs { t } and may carry surf ('robot' default, 'none' = no impact effect), nx/ny/nz, silent,
//   plus anything the target wants back in hit() (zone, part, ...).
// G.wind: { x, z } = air velocity in m/s (the direction the air moves to), speed, base, dir (radians).
import { THREE } from './three.js';
import { G } from './core.js';
import { viewHeight } from './particles.js';

const GRAV = 9.81;
const WIND_GAIN = 2.5;           // wind pushes harder than in real life, so reading it matters at 200-400 m
const STEP = 1 / 240;            // integration sub-step (s)
const MAX_AGE = 3, MAX_DIST = 1600;
const TRACER_FROM = 7;           // metres before a tracer starts drawing (keeps it off the shooter's face)
const CONVERGE = 30;             // metres over which a tracer slides from the muzzle onto the true path
const HEAD_R = 0.2, CHEST_R = 0.28, WHIZ_R = 3;

const bullets = [];
const P0 = new THREE.Vector3(), P1 = new THREE.Vector3(), DIR = new THREE.Vector3(), N = new THREE.Vector3();
const tail = new THREE.Vector3(), head = new THREE.Vector3(), cam = new THREE.Vector3();
const HEADP = new THREE.Vector3(), CHEST = new THREE.Vector3(), CLOSE = new THREE.Vector3(), SEGEND = new THREE.Vector3();
let windBase = 0, windDir = 0, windT = 0;

function makeBullet() {
  return { alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, ox: 0, oy: 0, oz: 0,
    age: 0, dist: 0, k: 0, dmg: 0, speed0: 0, owner: 'player', weapon: null, tracer: -1, tc: null, whizzed: false,
    onHit: null, onEnd: null, data: null };
}
for (let i = 0; i < 64; i++) { const b = makeBullet(); b.idx = i; b.vis = false; bullets.push(b); }

// A glowing bullet head with a minimum on-screen size. Seen from behind, a streak is foreshortened to nothing,
// so this dot is what the shooter actually follows to read the drop (as with a real tracer round).
const GLOW_VS = `
attribute vec4 gcolor;
uniform float uScale;
uniform float uMin;
varying vec4 vColor;
void main() {
  vColor = gcolor;
  if (gcolor.a <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(uMin, 0.16 * uScale * projectionMatrix[1][1] / max(0.05, -mv.z));
}`;
// Normal blending, not additive: an additive glow vanishes against the bright desert and white plaster.
// A bright core inside a soft dark halo stays readable on any background (like outlined text).
const GLOW_FS = `
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = 1.0 - smoothstep(0.32, 0.55, d);
  float halo = 1.0 - smoothstep(0.7, 1.0, d);
  vec3 hot = vColor.rgb + vec3(0.3, 0.14, 0.03) * (1.0 - smoothstep(0.0, 0.3, d));
  vec3 col = mix(vColor.rgb * 0.1, hot, core);
  float a = vColor.a * max(core, halo * 0.5);
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
let glow = null, glowPos = null, glowCol = null, glowDirty = false;
function makeGlow() {
  const n = bullets.length;
  glowPos = new Float32Array(n * 3); glowCol = new Float32Array(n * 4);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(glowPos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('gcolor', new THREE.BufferAttribute(glowCol, 4).setUsage(THREE.DynamicDrawUsage));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 400 }, uMin: { value: 4 } }, vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
    transparent: true, depthWrite: false,
  });
  glow = new THREE.Points(g, mat);
  glow.name = 'bulletGlow'; glow.frustumCulled = false; glow.renderOrder = 6; glow.visible = false;
  glow.onBeforeRender = (r) => { const h = viewHeight(r); mat.uniforms.uScale.value = h * 0.5; mat.uniforms.uMin.value = Math.max(4, h * 0.0115); };
  G.scene.add(glow);
}
function hideGlow(b) { if (glowCol) { glowCol[b.idx * 4 + 3] = 0; glowDirty = true; } }

// Streak colours are additive HDR; head colours stay near 1.0 because ACES tone mapping washes brighter colours to white.
const TRACER_PLAYER = { s: [3.6, 1.6, 0.45, 0.85], h: [1.0, 0.27, 0.03] };     // burning-compound orange
const TRACER_ENEMY = { s: [5, 0.75, 0.4, 0.95], h: [1.1, 0.06, 0.05] };         // droid red

// fire(origin, dir, opts): opts { speed, drag, dmg, owner ('player'|'enemy'), weapon, tracer (bool), tracerColor [r,g,b,a],
//   visualFrom (Vector3: where the tracer appears to start, e.g. the muzzle), onHit(result), onEnd(result), data }
//   tracerColor = { s: [r,g,b,a] streak, h: [r,g,b] head }
// result = { bullet, kind: 'target' | 'world' | 'player' | 'miss', point, dist, surf, outcome, collider, rec }
function fire(origin, dir, o = {}) {
  let b = bullets.find((x) => !x.alive);
  if (!b) { b = bullets.reduce((a, x) => (x.age > a.age ? x : a)); end(b, 'miss', null); }
  const v = o.speed || 800;
  b.alive = true; b.age = 0; b.dist = 0; b.whizzed = false;
  b.x = b.sx = origin.x; b.y = b.sy = origin.y; b.z = b.sz = origin.z;
  b.vx = dir.x * v; b.vy = dir.y * v; b.vz = dir.z * v; b.speed0 = v;
  b.k = o.drag ?? 0.0008; b.dmg = o.dmg || 50; b.owner = o.owner || 'player'; b.weapon = o.weapon || null;
  b.onHit = o.onHit || null; b.onEnd = o.onEnd || null; b.data = o.data || null;
  const vf = o.visualFrom;
  b.ox = vf ? vf.x - origin.x : 0; b.oy = vf ? vf.y - origin.y : 0; b.oz = vf ? vf.z - origin.z : 0;
  b.vis = o.tracer !== false;
  b.tracer = b.vis ? (G.fx?.tracers?.alloc() ?? -1) : -1;
  b.tc = o.tracerColor || (b.owner === 'enemy' ? TRACER_ENEMY : TRACER_PLAYER);
  return b;
}

function end(b, kind, res) {
  if (!b.alive) return;
  b.alive = false;
  if (b.tracer >= 0) { G.fx?.tracers?.release(b.tracer); b.tracer = -1; }
  if (b.vis) hideGlow(b);
  const r = res || { point: new THREE.Vector3(b.x, b.y, b.z), dist: b.dist };
  r.bullet = b; r.kind = kind;
  if (kind !== 'miss') b.onHit?.(r);
  b.onEnd?.(r);
}

function integrate(b, dt) {
  const n = Math.max(1, Math.ceil(dt / STEP)), h = dt / n, w = G.wind;
  const wx = (w.x || 0) * WIND_GAIN, wz = (w.z || 0) * WIND_GAIN;
  for (let i = 0; i < n; i++) {
    const rx = b.vx - wx, ry = b.vy, rz = b.vz - wz, kd = b.k * Math.sqrt(rx * rx + ry * ry + rz * rz);
    b.vx -= kd * rx * h; b.vy -= (GRAV + kd * ry) * h; b.vz -= kd * rz * h;
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
  }
}

// Closest point of segment a->b to q (written to out); returns the distance.
function segPoint(a, b, q, out) {
  const ex = b.x - a.x, ey = b.y - a.y, ez = b.z - a.z, L2 = ex * ex + ey * ey + ez * ez || 1;
  const t = Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey + (q.z - a.z) * ez) / L2));
  out.set(a.x + ex * t, a.y + ey * t, a.z + ez * t);
  return out.distanceTo(q);
}

// Enemy bullets vs the player: two spheres (head, chest). Returns the distance along the segment, or -1.
// A bullet that passes within 3 m of the head plays a supersonic crack/whiz once.
function playerCheck(b, maxT) {
  const P = G.player;
  if (!P || !P.alive) return -1;
  HEADP.copy(P.head); CHEST.copy(P.head); CHEST.y -= 0.45;
  SEGEND.copy(P0).addScaledVector(DIR, maxT);
  let t = -1;
  const dh = segPoint(P0, SEGEND, HEADP, CLOSE);
  if (dh < HEAD_R) t = CLOSE.distanceTo(P0);
  else if (!b.whizzed && dh < WHIZ_R) { b.whizzed = true; G.audio?.sfx('whiz', CLOSE); }
  if (segPoint(P0, SEGEND, CHEST, CLOSE) < CHEST_R) { const tc = CLOSE.distanceTo(P0); if (t < 0 || tc < t) t = tc; }
  return t;
}

function step(b, dt) {
  P0.set(b.x, b.y, b.z);
  integrate(b, dt);
  b.age += dt;
  P1.set(b.x, b.y, b.z);
  DIR.subVectors(P1, P0);
  const L = DIR.length();
  if (L < 1e-6) return;
  DIR.multiplyScalar(1 / L);

  // nearest thing along this frame's segment: world, then targets / enemies, then (enemy bullets) the player
  let best = L, kind = null, rec = null, obj = null, wh = null;
  const W = G.world.raycast(P0.x, P0.y, P0.z, DIR.x, DIR.y, DIR.z, L);
  if (W) { best = W.t; kind = 'world'; wh = { surf: W.surf, collider: W.collider, nx: W.normal.x, ny: W.normal.y, nz: W.normal.z }; }
  for (const hb of G.hitables) {
    if (hb.team === b.owner) continue;          // no friendly fire
    const r = hb.ray(P0.x, P0.y, P0.z, DIR.x, DIR.y, DIR.z, best);
    if (r && r.t < best) { best = r.t; kind = 'target'; rec = r; obj = hb; }
  }
  if (b.owner === 'enemy') { const tp = playerCheck(b, best); if (tp >= 0) { best = tp; kind = 'player'; } }

  if (!kind) {
    b.dist += L;
    drawTracer(b);
    if (b.age > MAX_AGE || b.dist > MAX_DIST || b.y < -50) end(b, 'miss', null);
    return;
  }
  const point = new THREE.Vector3().copy(P0).addScaledVector(DIR, best);
  b.x = point.x; b.y = point.y; b.z = point.z;
  b.dist += best;
  drawTracer(b);
  if (kind === 'target') {
    const outcome = obj.hit(rec, b, point, DIR);
    const surf = rec.surf || 'robot';
    if (surf !== 'none') G.fx?.impact(point, N.set(rec.nx ?? -DIR.x, rec.ny ?? -DIR.y, rec.nz ?? -DIR.z), surf, { decal: false, silent: !!rec.silent });
    end(b, 'target', { point, dist: b.dist, surf, outcome, rec });
  } else if (kind === 'player') {
    G.player.hurt?.(b.dmg, new THREE.Vector3(b.sx, b.sy, b.sz));
    end(b, 'player', { point, dist: b.dist });
  } else {
    G.fx?.impact(point, N.set(wh.nx, wh.ny, wh.nz), wh.surf, { collider: wh.collider });
    if (wh.collider && wh.collider.kind !== 'static' && b.owner === 'player') G.world.damageProp(wh.collider, b.dmg, 'bullet');
    end(b, 'world', { point, dist: b.dist, surf: wh.surf, collider: wh.collider });
  }
}

function drawTracer(b) {
  if (!b.vis || b.dist < TRACER_FROM) return;      // a fresh tracer slot has zero colour, so it stays invisible
  const c = b.tc.s, hc = b.tc.h, sp = Math.hypot(b.vx, b.vy, b.vz) || 1, len = Math.min(b.dist - TRACER_FROM + 0.5, sp * 0.028);
  const f = Math.max(0, 1 - b.dist / CONVERGE);
  head.set(b.x + b.ox * f, b.y + b.oy * f, b.z + b.oz * f);
  if (glowPos) {
    const i3 = b.idx * 3, i4 = b.idx * 4;
    glowPos[i3] = head.x; glowPos[i3 + 1] = head.y; glowPos[i3 + 2] = head.z;
    glowCol[i4] = hc[0]; glowCol[i4 + 1] = hc[1]; glowCol[i4 + 2] = hc[2]; glowCol[i4 + 3] = 1;
    glowDirty = true;
  }
  if (b.tracer < 0) return;
  tail.set(head.x - b.vx / sp * len, head.y - b.vy / sp * len, head.z - b.vz / sp * len);
  G.camera.getWorldPosition(cam);
  G.fx.tracers.draw(b.tracer, tail, head, c[0], c[1], c[2], c[3], cam);
}

// ---- zeroing and bullet-drop marks (2D, no wind, same integrator) ----
function sim2D(v0, k, ang, range) {
  let x = 0, y = 0, vx = v0 * Math.cos(ang), vy = v0 * Math.sin(ang), t = 0;
  while (t < 6) {
    const v = Math.hypot(vx, vy);
    vx -= k * v * vx * STEP; vy -= (GRAV + k * v * vy) * STEP;
    const px = x, py = y;
    x += vx * STEP; y += vy * STEP; t += STEP;
    if (x >= range) { const f = (range - px) / (x - px); return { y: py + (y - py) * f, t: t - STEP * (1 - f), v: Math.hypot(vx, vy) }; }
  }
  return { y: -1e9, t, v: 0 };
}
const zeroCache = new Map();
// Launch angle (rad above the line of sight) that puts the bullet back on the line of sight at `range` metres.
function zeroAngle(v0, k, range) {
  const key = v0 + '|' + k + '|' + range;
  if (zeroCache.has(key)) return zeroCache.get(key);
  let lo = 0, hi = 0.12;
  for (let i = 0; i < 36; i++) { const m = (lo + hi) / 2; if (sim2D(v0, k, m, range).y > 0) hi = m; else lo = m; }
  const a = (lo + hi) / 2;
  zeroCache.set(key, a);
  return a;
}
// How far below the cross (radians) a bullet lands at `range` for a rifle zeroed at `zero` metres = the BDC hold.
function holdAngle(v0, k, zero, range) { return zeroAngle(v0, k, range) - zeroAngle(v0, k, zero); }
// Flight time / remaining speed to `range` (used for the range card and tests).
function flight(v0, k, range) { return sim2D(v0, k, zeroAngle(v0, k, range), range); }

// ---- wind: a base strength and direction per mission plus slow gusts and swings ----
function setWind(speed, dirRad) { windBase = speed; windDir = dirRad; updateWind(0); }
function updateWind(dt) {
  windT += dt;
  const t = windT, w = G.wind;
  const gust = 1 + 0.3 * Math.sin(t * 0.31 + 1.7) + 0.2 * Math.sin(t * 0.87 + 0.3) + 0.08 * Math.sin(t * 2.3);
  const dir = windDir + 0.2 * Math.sin(t * 0.13 + 0.5) + 0.07 * Math.sin(t * 0.71);
  w.base = windBase; w.speed = Math.max(0, windBase * gust); w.dir = dir;
  w.x = Math.cos(dir) * w.speed; w.z = Math.sin(dir) * w.speed;
}

function clear() { for (const b of bullets) if (b.alive) { b.onEnd = null; b.onHit = null; end(b, 'miss', null); } }

export function init() {
  G.hitables = G.hitables || [];
  G.wind = G.wind || {};
  G.ballistics = { fire, bullets, zeroAngle, holdAngle, flight, setWind, clear, WIND_GAIN, GRAV };
  makeGlow();
  setWind(3, -0.3);
  return G.ballistics;
}

export function update(dt) {
  updateWind(dt);
  if (dt <= 0) { for (const b of bullets) if (b.alive) drawTracer(b); }   // paused: keep tracers facing the camera
  else for (const b of bullets) if (b.alive) step(b, dt);
  if (glowDirty) {
    glowDirty = false;
    glow.geometry.attributes.position.needsUpdate = true;
    glow.geometry.attributes.gcolor.needsUpdate = true;
    glow.visible = bullets.some((b) => b.alive && b.vis);
  }
}
