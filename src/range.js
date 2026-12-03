// Training range runtime: steel plates swing on their chains, the moving target runs its track, pop-ups rise and
// drop, bullets score on all of them, and Enter starts a scored 2-minute challenge. Spots and meshes come from
// rangebuild.js; this file only moves them and decides what each hit is worth.
import { THREE } from './three.js';
import { G } from './core.js';
import { input } from './input.js';
import { t } from './i18n.js';
import { buildRange, MARKS, HEAD, TORSO } from './rangebuild.js';

const sfx = (n, p, o) => G.audio?.sfx?.(n, p, o);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const GOLD = '#ffc94a';
const CHALLENGE = 120;                                   // seconds of scored shooting
const FREE_TEXT = () => t(G.isXR ? 'rng.free.vr' : 'rng.free');
const PACE = { free: { gap: [2, 5], max: 1, up: 3 }, run: { gap: [0.9, 2.2], max: 2, up: 2.6 } };   // pop-ups
const D2R = Math.PI / 180, STAND = 5 * D2R;            // a silhouette only takes hits while (nearly) upright
const R = { active: false, mode: 'free', b: null, clock: 0, left: 0, sec: 0, nextPop: 2, lastPop: null, obj: '', armorHint: -99 };

// ---- shared temporaries (no allocations per frame or per ray) ----
const Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), M = new THREE.Matrix4(), V = new THREE.Vector3(), S = new THREE.Vector3();
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const REC = { t: 0, nx: 0, ny: 0, nz: 0, surf: 'metal', silent: true, kind: '', target: null, u: 0, v: 0, part: '', front: true };
const BP = [0, 0, 0], BU = [0, 0, 0];
let hAxis = -1, hSign = 1, hU = 0, hV = 0, hFront = true, hPart = '';

// ---- poses: physics state -> instance matrices and the frames the ray tests use ----
// Plate: hinge point, turned to face the tower, swung by phi about the crossbar, twisted by psi about the chains.
function posePlate(p) {
  const B = R.b;
  p.q.setFromAxisAngle(AY, p.f.yaw).multiply(Q.setFromAxisAngle(AX, p.phi)).multiply(Q2.setFromAxisAngle(AY, p.psi));
  p.ax.set(1, 0, 0).applyQuaternion(p.q); p.ay.set(0, 1, 0).applyQuaternion(p.q); p.az.set(0, 0, 1).applyQuaternion(p.q);
  p.c.copy(p.hinge).addScaledVector(p.ay, -p.L);
  B.plateMesh.setMatrixAt(p.i, M.compose(p.c, p.q, S.set(p.r, p.r, p.thk)));
  for (let k = 0; k < 2; k++) {
    V.copy(p.hinge).addScaledVector(p.ax, (k ? 0.5 : -0.5) * p.r);
    B.chainMesh.setMatrixAt(p.i * 2 + k, M.compose(V, p.q, S.set(p.cw, p.chain, p.cw)));
  }
  for (let k = 0; k < p.marks.length; k++) {
    const m = p.marks[k];
    V.copy(p.c).addScaledVector(p.ax, m.u).addScaledVector(p.ay, m.v).addScaledVector(p.az, p.thk / 2 + 0.0015);
    B.markMesh.setMatrixAt(p.i * MARKS + k, M.compose(V, p.q, S.set(m.r, m.r, 1)));
  }
  B.plateMesh.instanceMatrix.needsUpdate = B.chainMesh.instanceMatrix.needsUpdate = B.markMesh.instanceMatrix.needsUpdate = true;
}
// Silhouette: base on the ground (the mover slides u metres along its track), falls backwards by ang.
function poseSil(s) {
  const f = s.f;
  s.base.set(f.x + f.c * s.u, f.y, f.z - f.s * s.u);
  s.q.setFromAxisAngle(AY, f.yaw).multiply(Q.setFromAxisAngle(AX, -s.ang));
  s.ax.set(f.c, 0, -f.s); s.ay.set(0, 1, 0).applyQuaternion(s.q); s.az.set(0, 0, 1).applyQuaternion(s.q);
  R.b.silMesh.setMatrixAt(s.i, M.compose(s.base, s.q, S.setScalar(s.scale)));
  R.b.silMesh.instanceMatrix.needsUpdate = true;
}

// ---- ray tests: each returns the distance along the ray, or -1 ----
// Oriented box (posts, signs, berm, lifters): cheap sphere reject, then the slab test in the box's own frame.
function rayBox(o, ox, oy, oz, dx, dy, dz, maxT) {
  const lx = o.x - ox, ly = o.y - oy, lz = o.z - oz, tca = lx * dx + ly * dy + lz * dz;
  if (tca + o.rad < 0 || tca - o.rad > maxT || lx * lx + ly * ly + lz * lz - tca * tca > o.rad * o.rad) return -1;
  BP[0] = -(lx * o.c - lz * o.s); BP[1] = -ly; BP[2] = -(lx * o.s + lz * o.c);
  BU[0] = dx * o.c - dz * o.s; BU[1] = dy; BU[2] = dx * o.s + dz * o.c;
  let t0 = 0, t1 = maxT;
  hAxis = -1;
  for (let i = 0; i < 3; i++) {
    const h = o.h[i], p = BP[i], u = BU[i];
    if (Math.abs(u) < 1e-9) { if (p < -h || p > h) return -1; continue; }
    let a = (-h - p) / u, b = (h - p) / u;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > t0) { t0 = a; hAxis = i; hSign = u > 0 ? -1 : 1; }
    if (b < t1) t1 = b;
    if (t0 > t1) return -1;
  }
  return hAxis < 0 ? -1 : t0;                          // a ray starting inside the box is ignored
}
// Steel disc: plane of the face the bullet comes in on, then inside the radius.
function rayPlate(p, ox, oy, oz, dx, dy, dz, maxT) {
  const c = p.c, lx = c.x - ox, ly = c.y - oy, lz = c.z - oz, tca = lx * dx + ly * dy + lz * dz, rad = p.r + p.thk;
  if (tca + rad < 0 || tca - rad > maxT || lx * lx + ly * ly + lz * lz - tca * tca > rad * rad) return -1;
  const n = p.az, den = dx * n.x + dy * n.y + dz * n.z;
  if (Math.abs(den) < 1e-6) return -1;
  const t = (lx * n.x + ly * n.y + lz * n.z + (den < 0 ? p.thk / 2 : -p.thk / 2)) / den;
  if (t < 0 || t > maxT) return -1;
  const qx = dx * t - lx, qy = dy * t - ly, qz = dz * t - lz;
  const u = qx * p.ax.x + qy * p.ax.y + qz * p.ax.z, v = qx * p.ay.x + qy * p.ay.y + qz * p.ay.z;
  if (u * u + v * v > p.r * p.r) return -1;
  hU = u; hV = v; hFront = den < 0;
  return t;
}
function inTorso(x, y) {
  let inside = false;
  for (let i = 0, j = TORSO.length - 1; i < TORSO.length; j = i++) {
    const a = TORSO[i], b = TORSO[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
// Flat silhouette: its plane, then the head circle or the torso outline (in full-size metres).
function raySil(s, ox, oy, oz, dx, dy, dz, maxT) {
  if (s.ang > STAND) return -1;
  const k = s.scale, rad = 0.85 * k;
  const cx = s.base.x + s.ay.x * 0.9 * k - ox, cy = s.base.y + s.ay.y * 0.9 * k - oy, cz = s.base.z + s.ay.z * 0.9 * k - oz;
  const tca = cx * dx + cy * dy + cz * dz;
  if (tca + rad < 0 || tca - rad > maxT || cx * cx + cy * cy + cz * cz - tca * tca > rad * rad) return -1;
  const n = s.az, den = dx * n.x + dy * n.y + dz * n.z;
  if (Math.abs(den) < 1e-6) return -1;
  const bx = s.base.x - ox, by = s.base.y - oy, bz = s.base.z - oz, t = (bx * n.x + by * n.y + bz * n.z) / den;
  if (t < 0 || t > maxT) return -1;
  const qx = dx * t - bx, qy = dy * t - by, qz = dz * t - bz;
  const u = (qx * s.ax.x + qy * s.ax.y + qz * s.ax.z) / k, v = (qx * s.ay.x + qy * s.ay.y + qz * s.ay.z) / k;
  if (u * u + (v - HEAD.y) * (v - HEAD.y) <= HEAD.r * HEAD.r) hPart = 'head';
  else if (inTorso(u, v)) hPart = 'body';
  else return -1;
  hFront = den < 0;
  return t;
}

// ---- hits ----
function addMark(p, u, v) {
  const k = p.markN++ % MARKS;
  p.marks[k] = { u, v, r: Math.max(0.008, Math.min(0.025 + 0.045 * p.diam, p.r - Math.hypot(u, v))) };
  posePlate(p);
}
function hitPlate(p, rec, b, point) {
  const dmg = b.data?.dmg ?? b.dmg ?? 60, armor = p.kind === 'armor';
  const kick = Math.min(3, (0.75 * (dmg / 120)) / p.diam) * (armor ? 0.4 : 1) * (rec.front ? 1 : -1);
  p.wphi = clamp(p.wphi + kick, -4, 4);                 // pushed back on its chains...
  p.wpsi = clamp(p.wpsi + kick * (rec.u / p.r) * 1.2, -4, 4);   // ...and twisted when hit off-centre
  p.moving = true;
  addMark(p, rec.u, rec.v);
  // The ring travels at the speed of sound: from 450 m it arrives well over a second after the hit.
  sfx('ding', point, { f: armor ? 300 : 1400 / (1 + p.diam * 2.4) });
  if (b.owner !== 'player') return null;
  if (armor && dmg < 100) {
    if (R.clock - R.armorHint > 10) { R.armorHint = R.clock; G.hud?.hint?.(t('rng.armorhint'), 5); }
    return { armor: true, part: 'body', points: 0, label: t('lbl.armor'), sound: 'armor' };
  }
  if (G.time - p.scored < 2) return { part: 'body', points: 0, sound: '' };   // no farming one plate
  p.scored = G.time;
  if (armor) return { part: 'body', points: 300, label: t('lbl.pierced'), sound: 'headshot', color: GOLD };
  const pts = Math.round(10 + 0.25 * p.d);
  if (rec.u * rec.u + rec.v * rec.v < 0.1225 * p.r * p.r) return { part: 'body', bull: true, points: pts * 2, label: t('lbl.bullseye'), sound: 'headshot' };
  return { part: 'body', points: pts, sound: '' };
}
function knock(s) { s.state = 'fall'; s.timer = 0; s.from = s.ang; }
function hitSil(s, rec, b, point) {
  knock(s);
  sfx('ding', point, { f: s.kind === 'mover' ? 520 : 700 });
  if (b.owner !== 'player') return null;
  const head = rec.part === 'head';
  if (s.kind === 'mover') {
    return head ? { part: 'head', kill: true, points: 250, label: t('lbl.headshot') } : { part: 'body', kill: true, points: 100, label: t('lbl.mover'), sound: '' };
  }
  const quick = R.clock - s.upAt <= 1;                   // within a second of standing up
  const pts = Math.round(50 + 0.4 * s.f.d) * (head ? 1.5 : 1) * (quick ? 1.5 : 1);
  const label = t(quick && head ? 'lbl.quickhead' : quick ? 'lbl.quick' : head ? 'lbl.headshot' : 'lbl.targetdown');
  return { part: head ? 'head' : 'body', kill: true, points: Math.round(pts), label, sound: head ? undefined : '' };
}

const hitable = {
  team: 'range',
  ray(ox, oy, oz, dx, dy, dz, maxT) {
    const B = R.b;
    let best = maxT, tg = null, kind = '', axis = 0, sign = 1, u = 0, v = 0, front = true, part = '';
    for (const o of B.obbs) {
      const t = rayBox(o, ox, oy, oz, dx, dy, dz, best);
      if (t >= 0 && t < best) { best = t; tg = o; kind = 'static'; axis = hAxis; sign = hSign; }
    }
    for (const p of B.plates) {
      const t = rayPlate(p, ox, oy, oz, dx, dy, dz, best);
      if (t >= 0 && t < best) { best = t; tg = p; kind = 'plate'; u = hU; v = hV; front = hFront; }
    }
    for (const s of B.sils) {
      const t = raySil(s, ox, oy, oz, dx, dy, dz, best);
      if (t >= 0 && t < best) { best = t; tg = s; kind = 'sil'; front = hFront; part = hPart; }
    }
    if (!tg) return null;
    const r = REC;
    r.t = best; r.kind = kind; r.target = tg; r.u = u; r.v = v; r.front = front; r.part = part;
    if (kind === 'static') {
      r.surf = tg.surf; r.silent = false;
      if (axis === 1) { r.nx = 0; r.ny = sign; r.nz = 0; }
      else if (axis === 0) { r.nx = tg.c * sign; r.ny = 0; r.nz = -tg.s * sign; }
      else { r.nx = tg.s * sign; r.ny = 0; r.nz = tg.c * sign; }
    } else {
      const n = tg.az, k = front ? 1 : -1;               // steel: sparks, but the ring is our own sound
      r.surf = 'metal'; r.silent = true; r.nx = n.x * k; r.ny = n.y * k; r.nz = n.z * k;
    }
    return r;
  },
  hit(rec, b, point) {
    if (rec.kind === 'plate') return hitPlate(rec.target, rec, b, point);
    if (rec.kind === 'sil') return hitSil(rec.target, rec, b, point);
    return null;                                         // posts, signs, berm, lifters: the bullet just stops
  },
};

// ---- motion ----
function swing(p, dt) {
  const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n, w2 = 9.81 / p.L;
  for (let i = 0; i < n; i++) {                          // damped pendulum + torsion spring, small substeps
    p.wphi += (-w2 * Math.sin(p.phi) - 2 * p.wphi) * h; p.phi += p.wphi * h;
    p.wpsi += (-9 * p.psi - 2.4 * p.wpsi) * h; p.psi += p.wpsi * h;
  }
  if (Math.abs(p.phi) < 0.002 && Math.abs(p.psi) < 0.002 && Math.abs(p.wphi) < 0.01 && Math.abs(p.wpsi) < 0.01) {
    p.phi = p.psi = p.wphi = p.wpsi = 0;
    p.moving = false;
    G.requestShadowUpdate?.();                           // static shadow maps catch up once it hangs still
  }
}
// Fall (ease-in), lie down, rise (ease-out), stand. Returns true when the pose changed.
function stepSil(s, dt) {
  s.timer += dt;
  if (s.state === 'fall') {
    const k = Math.min(1, s.timer / s.tFall);
    s.ang = s.from + (s.down - s.from) * k * k;
    if (k >= 1) { s.state = 'down'; s.timer = 0; sfx('thud', s.base); }
    return true;
  }
  if (s.state === 'rise') {
    const k = Math.min(1, s.timer / s.tRise);
    s.ang = s.down * (1 - k) * (1 - k);
    if (k >= 1) { s.state = 'up'; s.timer = 0; s.upAt = R.clock; }
    return true;
  }
  if (s.state === 'down' && s.kind === 'mover' && s.timer >= 1.6) { s.state = 'rise'; s.timer = 0; }
  else if (s.state === 'up' && s.kind === 'popup' && s.timer >= s.upFor) knock(s);
  return false;
}
function popups(dt) {
  const pace = R.mode === 'run' ? PACE.run : PACE.free, pops = R.b.pops;
  if ((R.nextPop -= dt) > 0 || !pops.length) return;
  R.nextPop = pace.gap[0] + Math.random() * (pace.gap[1] - pace.gap[0]);
  let up = 0, pick = null, n = 0;
  for (const s of pops) if (s.state !== 'down') up++;
  if (up >= pace.max) return;
  for (const s of pops) {                                // a random lowered one, not the same twice in a row
    if (s.state === 'down' && s.timer > 0.5 && (s !== R.lastPop || pops.length === 1) && Math.random() * ++n < 1) pick = s;
  }
  if (!pick) return;
  pick.state = 'rise'; pick.timer = 0; pick.upFor = pace.up; R.lastPop = pick;
}
function dropPops() { for (const s of R.b.pops) if (s.state === 'up' || s.state === 'rise') knock(s); }
function clearMarks() {
  const B = R.b;
  for (const p of B.plates) {
    p.marks.length = 0; p.markN = 0;
    for (let k = 0; k < MARKS; k++) B.markMesh.setMatrixAt(p.i * MARKS + k, ZERO);
  }
  B.markMesh.instanceMatrix.needsUpdate = true;
}
function animate(dt) {
  const B = R.b;
  for (const p of B.plates) if (p.moving) { swing(p, dt); posePlate(p); }
  if (B.mover) B.mover.u = B.mover.A * Math.sin(0.3 * R.clock);   // about 3 m/s at the middle of the track
  for (const s of B.sils) if (stepSil(s, dt) || s === B.mover) poseSil(s);
}

// ---- the 2-minute challenge ----
const objective = (s) => { if (s !== R.obj) { R.obj = s; G.hud?.objective?.(s); } };
const mmss = (n) => ((n / 60) | 0) + ':' + String(n % 60).padStart(2, '0');
export function startChallenge() {
  if (!R.active || R.mode !== 'free') return;
  R.mode = 'count'; R.left = 3; R.sec = 0;
  objective(t('obj.getready'));
}
function go() {
  R.mode = 'run'; R.left = CHALLENGE; R.sec = 0;
  G.score?.reset?.('range');
  for (const p of R.b.plates) p.scored = -99;
  clearMarks(); dropPops(); R.nextPop = 1;
  G.hud?.message?.(t('rng.go'), t('rng.go.sub'), 1.2);
  G.xr?.toast?.(t('rng.go'), t('rng.go.sub'), 1.2);
  sfx('wave');
}
function end() {
  R.mode = 'free'; R.sec = 0;
  dropPops(); R.nextPop = 3;
  objective(FREE_TEXT());
  sfx('clear');
  const res = G.score?.finish?.('range');
  if (!res) return;
  const st = res.stats, f = (n) => n.toLocaleString('en-US');
  const sub = t('rng.result', { score: f(res.score), acc: Math.round(res.accuracy * 100), best: f(res.best) });
  G.hud?.message?.(t(res.newBest ? 'res.newbest' : 'rng.timeup'), sub, 7);
  G.xr?.toast?.(t(res.newBest ? 'res.newbest' : 'rng.timeup'), sub, 7);
  G.hud?.feed?.(t('rng.hits', { h: st.hits, s: st.shots }), 'dim');
  G.hud?.feed?.(t('rng.bulls', { b: st.bull, h: st.heads }), 'dim');
  if (st.longest > 0) G.hud?.feed?.(t('rng.longest', { d: Math.round(st.longest) }), 'gold');
}
function session(dt) {
  if (R.mode === 'free') {
    if (input.hit('Enter') || input.hit('NumpadEnter')) startChallenge();
  } else {
    R.left -= dt;
    const n = Math.max(0, Math.ceil(R.left));
    if (R.mode === 'count') {
      if (n !== R.sec && n > 0) { R.sec = n; G.hud?.message?.(String(n), t('rng.starts'), 0.95); G.xr?.toast?.(String(n), t('rng.starts'), 0.95); sfx('beep'); }
      if (R.left <= 0) go();
    } else {
      if (n !== R.sec) { R.sec = n; if (n > 0 && n <= 10) sfx('beep'); objective(t('rng.challenge', { t: mmss(n) })); }
      if (R.left <= 0) end();
    }
  }
  popups(dt);
}

// ---- lifecycle ----
// The range is only there in Range Training: other modes switch it off (removes it from view and from the bullets).
export function setActive(on) {
  R.active = on;
  R.b.root.visible = on;
  const i = G.hitables.indexOf(hitable);
  if (on && i < 0) G.hitables.push(hitable);
  else if (!on && i >= 0) G.hitables.splice(i, 1);
  R.mode = 'free'; R.sec = 0;
  objective(on ? FREE_TEXT() : '');
  if (on) {
    G.hud?.message?.(t('mode.range'), t('rng.intro'), 6);
    G.xr?.toast?.(t('mode.range'), t('rng.intro'), 5);
    G.hud?.hint?.(t('rng.hint'), 12);
  }
  G.requestShadowUpdate?.();
}

export function init() {
  G.hitables = G.hitables || [];
  const B = (R.b = buildRange());
  G.scene.add(B.root);
  const v3 = () => new THREE.Vector3();
  for (const p of B.plates) {
    Object.assign(p, { phi: 0, psi: 0, wphi: 0, wpsi: 0, moving: false, scored: -99, marks: [], markN: 0,
      cw: 0.012 + 0.00002 * p.d, q: new THREE.Quaternion(), c: v3(), ax: v3(), ay: v3(), az: v3() });
    posePlate(p);
  }
  for (const s of B.sils) {
    const pop = s.kind === 'popup', down = (pop ? 84 : 82) * D2R;
    Object.assign(s, { state: pop ? 'down' : 'up', ang: pop ? down : 0, down, from: 0, timer: 1, upAt: -99, upFor: 3, u: 0,
      tFall: pop ? 0.25 : 0.22, tRise: pop ? 0.4 : 0.6, base: v3(), q: new THREE.Quaternion(), ax: v3(), ay: v3(), az: v3() });
    poseSil(s);
  }
  G.range = { setActive, startChallenge, get active() { return R.active; }, get mode() { return R.mode; }, get left() { return R.left; }, R };
  setActive(true);                                       // the menu (later) picks the mode; for now the range is on
}

export function update(dt) {
  if (!R.active || G.state !== 'playing') return;
  R.clock += dt;
  session(dt);
  animate(dt);
}
