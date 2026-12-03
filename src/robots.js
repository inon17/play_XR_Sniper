// Enemy robots: models, animation, hit detection, damage, and the combat AI.
//
// Drawing: every robot is built from 12 boxes. All boxes of all robots are ONE instanced mesh (plus one for the
// glowing visors and one for the aiming lasers), so 16 robots cost 3 draw calls.
// Hits: one entry in G.hitables tests every robot: a bounding sphere first, then three boxes in the robot's own
// frame (head, torso, legs). Head = the gun's head multiplier, legs = its limb multiplier.
// AI (timers use the scaled dt, so Focus slow-motion slows the robots too):
//   move -> cover (crouched, hidden) -> peek (stand up / step aside) -> aim (laser, 1 s warning) -> fire (burst)
//   -> back to cover; after a few cycles the robot moves to a cover slot closer to the tower.
//   Amber visor = has not noticed the player yet, red = alerted. A gunshot, a bullet landing within 6 m, an
//   ally dying within 25 m or an explosion within 40 m alerts a robot (after a short reaction delay).
//   scout: sprints to the perimeter wire and breaches it (damages the player). marksman: sits on a perch, a lens
//   glint warns 1.8 s before its single heavy shot. commander: gold, escapes after 60 s if not killed.
// API: G.enemies = { spawn, clear, count, list, heard, blast, impact, emp, decoy, update }
import { THREE } from './three.js';
import { G } from './core.js';
import { t } from './i18n.js';

const MAX = 16, NP = 12;
const BULLET = { speed: 320, drag: 0.0003 };
const BREACH_Z = -33;

// hp, speed (m/s), burst (shots), dmg per shot, rof (s between shots), points, scale, armor (torso multiplier)
export const TYPES = {
  trooper:   { hp: 110, speed: 3.0, burst: 3, dmg: 8,  rof: 0.13, points: 100, scale: 1.0,  armor: 0, cycles: 2, body: 0x737a80, trim: 0x2e3338, warn: 1.0 },
  scout:     { hp: 80,  speed: 6.5, burst: 0, dmg: 18, rof: 0,    points: 120, scale: 0.9,  armor: 0, cycles: 0, body: 0xb0a27f, trim: 0x4a3f2c, warn: 0 },
  heavy:     { hp: 300, speed: 1.8, burst: 4, dmg: 14, rof: 0.18, points: 250, scale: 1.25, armor: 0.5, cycles: 3, body: 0x55606a, trim: 0x23282d, warn: 1.0 },
  marksman:  { hp: 90,  speed: 0,   burst: 1, dmg: 30, rof: 0,    points: 200, scale: 1.0,  armor: 0, cycles: 99, body: 0x6f7a5c, trim: 0x2c3324, warn: 1.8 },
  commander: { hp: 180, speed: 2.6, burst: 3, dmg: 8,  rof: 0.13, points: 500, scale: 1.1,  armor: 0, cycles: 2, body: 0xc9a243, trim: 0x5a4314, warn: 1.0 },
};

const robots = [];
const hide = new THREE.Matrix4().makeScale(0, 0, 0);
const M = new THREE.Matrix4(), B = new THREE.Matrix4(), U = new THREE.Matrix4(), L = new THREE.Matrix4(), T = new THREE.Matrix4();
const V = new THREE.Vector3(), V2 = new THREE.Vector3(), MZ = new THREE.Vector3(), AIM = new THREE.Vector3(), Q = new THREE.Quaternion();
const UPV = new THREE.Vector3(0, 1, 0), COL = new THREE.Color();
let parts, visors, lasers, pathBudget = 0;
let decoyPos = null, decoyT = 0;
const REC = { t: 0, r: null, part: 'body', surf: 'robot' };

const rr = (a, b) => a + Math.random() * (b - a);
const hard = () => G.mode === 'hardcore';

// ---------------------------------------------------------------- spawning

function newRobot(i) {
  return { i, used: false, type: '', T: null, x: 0, y: 0, z: 0, yaw: 0, hp: 0, state: 'off', alerted: false, alertIn: -1,
    path: null, pi: 0, slot: null, hx: 0, hz: 0, px: 0, pz: 0, stand: false, perch: false, ph: 0, amp: 0, crouch: 0,
    crouchTo: 0, lean: 0, hip: 0.98, aimT: 0, burst: 0, fireT: 0, coverT: 0, cycles: 0, losT: 0, los: false, noLos: 0,
    stunT: 0, armorOffT: 0, suppressT: 0, deadT: 0, fall: 0, headOff: false, lifeT: 0, autoAlert: 10, flinch: 0,
    laser: false, wantPath: null, escaping: false, s: 1 };
}

function spawn(type = 'trooper', x = 0, z = -440, opts = {}) {
  const def = TYPES[type];
  if (!def) return null;
  const r = robots.find((o) => !o.used);
  if (!r) return null;
  Object.assign(r, newRobot(r.i), { used: true, type, T: def, hp: def.hp, s: def.scale, x, z, state: 'think' });
  r.y = G.world.groundHeight(x, z);
  r.yaw = Math.atan2(-x, 0 - z);
  r.autoAlert = rr(7, 14);
  if (type === 'scout') r.alerted = true;
  if (type === 'marksman') {
    const p = opts.perch || pickPerch();
    if (p) { r.x = p[0]; r.y = p[1]; r.z = p[2]; r.perch = true; }
    r.hx = r.px = r.x; r.hz = r.pz = r.z; r.stand = true;
    r.yaw = Math.atan2(-r.x, -0.85 - r.z);
    r.state = 'cover'; r.coverT = rr(2, 4); r.autoAlert = rr(5, 9);
  }
  if (opts.alerted) r.alerted = true;
  paintVisor(r);
  return r;
}

function pickPerch() {
  const all = G.world.perches.filter((p) => !robots.some((o) => o.used && o.perch && Math.abs(o.x - p[0]) < 1 && Math.abs(o.z - p[2]) < 1));
  return all.length ? all[Math.floor(Math.random() * all.length)] : null;
}

function release(r) {
  if (r.slot && r.slot.taken === r) r.slot.taken = null;
  r.used = false; r.state = 'off'; r.slot = null; r.path = null; r.laser = false;
  for (let k = 0; k < NP; k++) parts.setMatrixAt(r.i * NP + k, hide);
  visors.setMatrixAt(r.i, hide);
  lasers.setMatrixAt(r.i, hide);
}

function clear() { for (const r of robots) if (r.used) release(r); decoyT = 0; flush(); }
const count = () => robots.reduce((n, r) => n + (r.used && r.state !== 'dead' ? 1 : 0), 0);

// ---------------------------------------------------------------- alerts

function alert(r, delay = 0) {
  if (!r.used || r.state === 'dead' || r.alerted) return;
  if (r.alertIn < 0 || delay < r.alertIn) r.alertIn = delay;
}

function heard(origin) {
  for (const r of robots) {
    if (!r.used || r.alerted || r.state === 'dead') continue;
    const d = Math.hypot(r.x - origin.x, r.z - origin.z);
    if (d < 260) alert(r, d / 343 + rr(0.4, 0.9));
  }
}

// A player bullet landed at p: robots within 6 m notice and duck for a moment.
function impact(p) {
  for (const r of robots) {
    if (!r.used || r.state === 'dead') continue;
    const d = Math.hypot(r.x - p.x, r.y + 1 - p.y, r.z - p.z);
    if (d < 6) { alert(r, 0.25); suppress(r); }
  }
}

function suppress(r) {
  r.suppressT = 1.5;
  if (r.state === 'aim' || r.state === 'fire' || r.state === 'peek') { r.laser = false; r.state = 'return'; }
}

function paintVisor(r) {
  const c = r.stunT > 0 ? (Math.random() < 0.5 ? COL.setRGB(0.3, 0.6, 2.2) : COL.setRGB(0.05, 0.05, 0.1))
    : r.alerted ? COL.setRGB(2.4, 0.18, 0.08) : COL.setRGB(2.2, 1.1, 0.15);
  visors.setColorAt(r.i, c);
  visors.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------- damage

function center(r, out) { return out.set(r.x, r.y + (r.hip + 0.35) * r.s, r.z); }

function damage(r, amount, part, how) {
  r.hp -= amount;
  r.flinch = 0.2;
  alert(r, 0.15);
  if (r.hp > 0) return false;
  die(r, part === 'head', how);
  return true;
}

function die(r, head, how) {
  const T0 = r.T;
  r.state = 'dead'; r.deadT = 0; r.laser = false; r.headOff = head; r.fall = 0;
  if (r.slot && r.slot.taken === r) r.slot.taken = null;
  center(r, V);
  G.fx?.impact?.(V, UPV, 'robot', { decal: false, silent: true, scale: 1.3 });
  G.audio?.sfx?.('droid', V);
  if (head) {
    V2.set(r.x, r.y + (r.hip + 0.85) * r.s, r.z);
    G.fx?.chunks?.spawn(V2.x, V2.y, V2.z, rr(-2, 2), rr(4, 7), rr(-2, 2), 0.26 * r.s, 0.24 * r.s, 0.26 * r.s, T0.trim, 4, r.y);
  }
  // allies nearby notice
  for (const o of robots) {
    if (o === r || !o.used || o.state === 'dead') continue;
    if (Math.hypot(o.x - r.x, o.z - r.z) < 25) alert(o, rr(0.3, 0.7));
  }
  G.game?.onKill?.(r, { head, how });
}

// Explosion: falls off with distance, blocked by walls; heavy armour halves it.
function blast(pos, radius, dmg, source) {
  for (const r of robots) {
    if (!r.used || r.state === 'dead') continue;
    center(r, V);
    const d = V.distanceTo(pos);
    if (d < 40) alert(r, d / 343 + 0.2);
    if (d >= radius) continue;
    if (G.world.segmentBlocked(pos.x, pos.y + 0.2, pos.z, V.x, V.y, V.z, (c) => c.kind === 'static')) continue;
    let k = dmg * (1 - d / radius);
    if (r.T.armor && r.armorOffT <= 0) k *= r.T.armor;
    if (damage(r, k, 'body', 'blast')) {
      const pts = r.T.points;
      G.score?.add?.(pts, V.clone(), t('lbl.blastkill'), { kill: true, dist: G.player ? V.distanceTo(G.player.head) : 0 });
    } else suppress(r);
  }
}

function emp(pos, radius = 15) {
  let n = 0;
  for (const r of robots) {
    if (!r.used || r.state === 'dead') continue;
    center(r, V);
    if (V.distanceTo(pos) > radius) continue;
    r.stunT = 5; r.armorOffT = 8; r.laser = false; n++;
    if (r.state === 'aim' || r.state === 'fire') r.state = 'return';
    alert(r, 0);
    G.fx?.impact?.(V, UPV, 'robot', { decal: false, silent: true });
  }
  return n;
}

function decoy(pos, sec = 10) { decoyPos = pos ? pos.clone() : null; decoyT = pos ? sec : 0; }

// ---------------------------------------------------------------- hit test (one hitable for all robots)

// Ray vs axis-aligned box given centre and half sizes; returns entry t or -1.
function slab(ox, oy, oz, dx, dy, dz, cx, cy, cz, hx, hy, hz) {
  let tn = -Infinity, tf = Infinity;
  const o = [ox - cx, oy - cy, oz - cz], d = [dx, dy, dz], h = [hx, hy, hz];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) { if (Math.abs(o[a]) > h[a]) return -1; continue; }
    let t1 = (-h[a] - o[a]) / d[a], t2 = (h[a] - o[a]) / d[a];
    if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
    if (t1 > tn) tn = t1;
    if (t2 < tf) tf = t2;
    if (tn > tf) return -1;
  }
  if (tf < 0) return -1;
  return tn > 0 ? tn : 0;
}

function rayRobot(r, ox, oy, oz, dx, dy, dz, maxT) {
  const s = r.s, cyw = r.y + 1.0 * s, R = 1.3 * s;
  const ex = r.x - ox, ey = cyw - oy, ez = r.z - oz, tca = ex * dx + ey * dy + ez * dz;
  const d2 = ex * ex + ey * ey + ez * ez - tca * tca;
  if (d2 > R * R || tca + R < 0 || tca - R > maxT) return null;
  // into the robot frame (feet at the origin, facing +Z, unscaled)
  const c = Math.cos(-r.yaw), sn = Math.sin(-r.yaw);
  const px = (ox - r.x) / s, py = (oy - r.y) / s, pz = (oz - r.z) / s;
  const lx = px * c + pz * sn, lz = -px * sn + pz * c, ldx = dx * c + dz * sn, ldz = -dx * sn + dz * c;
  let best = Infinity, part = null;
  const hip = r.hip;
  // legs
  let tt = slab(lx, py, lz, ldx, dy, ldz, 0, hip / 2, 0, 0.21, hip / 2, 0.13);
  if (tt >= 0 && tt < best) { best = tt; part = 'limb'; }
  // upper body: rotate into the lean frame around the hip
  const cl = Math.cos(-r.lean), sl = Math.sin(-r.lean);
  const uy = py - hip, uy2 = uy * cl - lz * sl, uz2 = uy * sl + lz * cl, udy = dy * cl - ldz * sl, udz = dy * sl + ldz * cl;
  tt = slab(lx, uy2, uz2, ldx, udy, udz, 0, 0.4, 0, 0.28, 0.31, 0.19);
  if (tt >= 0 && tt < best) { best = tt; part = 'body'; }
  tt = slab(lx, uy2, uz2, ldx, udy, udz, 0, 0, 0, 0.2, 0.12, 0.14);
  if (tt >= 0 && tt < best) { best = tt; part = 'body'; }
  if (!r.headOff) {
    tt = slab(lx, uy2, uz2, ldx, udy, udz, 0, 0.85, 0.01, 0.155, 0.145, 0.155);
    if (tt >= 0 && tt <= best + 0.02) { best = tt; part = 'head'; }
  }
  if (!part) return null;
  const tw = best * s;
  return tw <= maxT ? { t: tw, part } : null;
}

const hitable = {
  team: 'enemy',
  ray(ox, oy, oz, dx, dy, dz, maxT) {
    let best = maxT, br = null, bp = null;
    for (const r of robots) {
      if (!r.used || r.state === 'dead') continue;
      const h = rayRobot(r, ox, oy, oz, dx, dy, dz, best);
      if (h && h.t < best) { best = h.t; br = r; bp = h.part; }
    }
    if (!br) return null;
    REC.t = best; REC.r = br; REC.part = bp;
    return REC;
  },
  hit(rec, b, point) {
    const r = rec.r, d = b.data || {}, part = rec.part, T0 = r.T;
    let mult = part === 'head' ? (d.head || 2) : part === 'limb' ? (d.limb || 0.6) : 1, armor = false;
    if (part === 'body' && T0.armor && r.armorOffT <= 0) { mult *= b.weapon === 'sniper' ? 0.85 : T0.armor; armor = true; }
    const dist = b.dist || 0;
    const kill = damage(r, b.dmg * mult, part, 'bullet');
    if (!kill) { if (r.state !== 'fire') suppress(r); return { part, kill: false, points: 10, armor, label: '' }; }
    const head = part === 'head';
    G.game?.onKillShot?.(r, { head, dist, weapon: b.weapon });
    return { part, kill: true, armor, points: T0.points + (head ? 50 : 0), label: head ? t('lbl.headshot') : t('lbl.kill.' + r.type) };
  },
};

// ---------------------------------------------------------------- AI

function target(out) {
  if (decoyT > 0 && decoyPos) return out.copy(decoyPos);
  return out.copy(G.player.head).setY(G.player.head.y - 0.25);
}

function muzzle(r, out) {
  const s = r.s, c = Math.cos(r.yaw), sn = Math.sin(r.yaw);
  const lx = 0.06, lz = r.type === 'marksman' ? 0.95 : 0.75, ly = r.hip + 0.42;
  return out.set(r.x + (lx * c + lz * sn) * s, r.y + ly * s, r.z + (-lx * sn + lz * c) * s);
}

function canSee(r) {
  muzzle(r, MZ); target(AIM);
  return !G.world.segmentBlocked(MZ.x, MZ.y, MZ.z, AIM.x, AIM.y, AIM.z);
}

function shoot(r) {
  const P = G.player, B0 = G.ballistics;
  muzzle(r, MZ); target(AIM);
  const dist = MZ.distanceTo(AIM);
  const R = (0.25 + dist * 0.0025) / (hard() ? 1.3 : 1);
  // random point in a ball of radius R around the aim point
  let ax, ay, az;
  do { ax = rr(-1, 1); ay = rr(-1, 1); az = rr(-1, 1); } while (ax * ax + ay * ay + az * az > 1);
  AIM.x += ax * R; AIM.y += ay * R; AIM.z += az * R;
  // compensate the wind drift (aim upwind by what the air pushes the bullet during the flight)
  const k = BULLET.drag, v0 = BULLET.speed, tf = (Math.exp(k * dist) - 1) / (k * v0), lag = tf - dist / v0, w = G.wind || {};
  AIM.x -= (w.x || 0) * B0.WIND_GAIN * lag; AIM.z -= (w.z || 0) * B0.WIND_GAIN * lag;
  V.subVectors(AIM, MZ).normalize();
  // gravity: tilt the shot up so the bullet arrives at the aim point
  const a = B0.zeroAngle(v0, k, dist);
  V2.copy(UPV).addScaledVector(V, -V.y).normalize();
  V.multiplyScalar(Math.cos(a)).addScaledVector(V2, Math.sin(a)).normalize();
  B0.fire(MZ, V, { speed: v0, drag: k, dmg: r.T.dmg * (hard() ? 1.5 : 1), owner: 'enemy', tracer: true, data: r });
  G.audio?.sfx?.('enemyShot', MZ);
  G.fx?.muzzle?.(MZ, V, 0.9);
  if (P && !decoyT) G.game?.onEnemyShot?.(r);
}

// Choose a free cover slot closer to the tower and ask for a path to it.
function advance(r) {
  const nav = G.nav, cur = Math.hypot(r.x, r.z + 0.85);
  if (!nav) return hold(r);
  let best = null, bs = Infinity;
  const want = Math.max(r.type === 'heavy' ? 70 : 90, cur - rr(30, 70));
  for (const s of nav.slots) {
    if (s.taken || s.dist > cur - 12 || s.dist < 65 || Math.abs(s.x - r.x) > 80) continue;
    const sc = Math.abs(s.dist - want) + Math.abs(s.x - r.x) * 0.3 + Math.random() * 12;
    if (sc < bs) { bs = sc; best = s; }
  }
  if (!best) return hold(r);
  if (r.slot && r.slot.taken === r) r.slot.taken = null;
  best.taken = r; r.slot = best;
  r.wantPath = [best.x, best.z];
  r.state = 'wait';
}

function hold(r) {
  if (r.slot && r.slot.taken === r) r.slot.taken = null;
  r.slot = null;
  r.hx = r.px = r.x; r.hz = r.pz = r.z; r.stand = true;
  r.state = 'cover'; r.coverT = rr(0.5, 2);
}

function arrive(r) {
  r.path = null;
  if (r.type === 'scout') return breach(r);
  if (r.escaping) { G.game?.onEscape?.(r); G.hud?.feed?.(t('feed.escaped'), 'dim'); release(r); return; }
  if (r.slot) {
    const s = r.slot;
    r.hx = s.x; r.hz = s.z; r.px = s.px; r.pz = s.pz; r.stand = s.stand;
  } else { r.hx = r.px = r.x; r.hz = r.pz = r.z; r.stand = true; }
  r.state = 'cover'; r.coverT = rr(0.6, 1.8); r.cycles = 0;
}

function breach(r) {
  V.set(r.x, r.y + 0.8, r.z);
  G.fx?.explosion?.(V, 3);
  G.audio?.sfx?.('explosion', V);
  G.player?.hurt?.(TYPES.scout.dmg, V);
  G.hud?.feed?.(t('feed.breach'), 'kill');
  G.game?.onBreach?.(r);
  release(r);
}

function escape(r) {
  let best = null, bd = Infinity;
  for (const s of G.world.spawns) { const d = Math.hypot(s[0] - r.x, s[1] - r.z); if (d < bd) { bd = d; best = s; } }
  if (!best) return;
  r.escaping = true; r.laser = false;
  if (r.slot && r.slot.taken === r) r.slot.taken = null;
  r.slot = null; r.wantPath = [best[0], best[1]]; r.state = 'wait';
  G.hud?.feed?.(t('feed.escaping'), 'gold');
}

function walk(r, dt, speed) {
  const p = r.path;
  if (!p) return true;
  let left = speed * dt;
  while (left > 0 && r.pi < p.length) {
    const tx = p[r.pi], tz = p[r.pi + 1], dx = tx - r.x, dz = tz - r.z, d = Math.hypot(dx, dz);
    if (d < 1e-3) { r.pi += 2; continue; }
    const m = Math.min(d, left);
    r.x += dx / d * m; r.z += dz / d * m; left -= m;
    r.ph += m * 3.1;
    turn(r, Math.atan2(dx, dz), dt, 7);
    if (m >= d) r.pi += 2;
  }
  r.amp = Math.min(1, r.amp + dt * 4);
  if (!r.perch) r.y = G.world.groundHeight(r.x, r.z);
  return r.pi >= p.length;
}

function stepTo(r, x, z, dt, speed) {
  const dx = x - r.x, dz = z - r.z, d = Math.hypot(dx, dz);
  if (d < 0.05) { r.x = x; r.z = z; return true; }
  const m = Math.min(d, speed * dt);
  r.x += dx / d * m; r.z += dz / d * m; r.ph += m * 3.1;
  r.amp = Math.min(1, r.amp + dt * 4);
  if (!r.perch) r.y = G.world.groundHeight(r.x, r.z);
  return m >= d;
}

function turn(r, want, dt, rate) {
  let d = want - r.yaw;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const m = rate * dt;
  r.yaw += d > m ? m : d < -m ? -m : d;
}

function faceTarget(r, dt) { target(AIM); turn(r, Math.atan2(AIM.x - r.x, AIM.z - r.z), dt, 5); }

function think(r, dt) {
  const T0 = r.T;
  r.lifeT += dt;
  if (r.alertIn >= 0) { r.alertIn -= dt; if (r.alertIn <= 0) { r.alertIn = -1; if (!r.alerted) { r.alerted = true; paintVisor(r); } } }
  if (!r.alerted && (r.lifeT > r.autoAlert || Math.hypot(r.x, r.z) < 140)) alert(r, 0);
  if (r.suppressT > 0) r.suppressT -= dt;
  if (r.armorOffT > 0) r.armorOffT -= dt;
  if (r.flinch > 0) r.flinch -= dt;
  if (r.stunT > 0) {
    r.stunT -= dt; r.amp = Math.max(0, r.amp - dt * 4);
    if (Math.random() < 0.25) paintVisor(r);
    if (r.stunT <= 0) paintVisor(r);
    return;
  }
  if (r.type === 'commander' && !r.escaping && r.lifeT > 60) escape(r);
  if (r.state !== 'move' && r.state !== 'peek' && r.state !== 'return') r.amp = Math.max(0, r.amp - dt * 4);

  switch (r.state) {
    case 'think':
      if (r.type === 'scout') {
        r.wantPath = [Math.max(-24, Math.min(24, r.x * 0.12)) + rr(-6, 6), BREACH_Z]; r.state = 'wait';
      } else advance(r);
      break;
    case 'wait': break;                                    // waiting for a path (one path per frame)
    case 'move': {
      r.crouchTo = 0;
      const sp = T0.speed * (r.alerted || r.escaping ? 1 : 0.6);
      if (walk(r, dt, sp)) arrive(r);
      break;
    }
    case 'cover':
      r.crouchTo = 1;
      if (Math.hypot(r.x - r.hx, r.z - r.hz) > 0.05) stepTo(r, r.hx, r.hz, dt, 2.5);
      if (r.alerted) faceTarget(r, dt);
      if (!r.alerted || r.suppressT > 0 || r.escaping) break;
      r.coverT -= dt;
      if (r.coverT > 0) break;
      if (r.cycles >= T0.cycles && T0.speed > 0) { r.cycles = 0; advance(r); break; }
      r.state = 'peek';
      break;
    case 'peek':
      r.crouchTo = r.stand ? 0 : 0.15;
      faceTarget(r, dt);
      if (stepTo(r, r.px, r.pz, dt, 2.5) && r.crouch < 0.25) { r.state = 'aim'; r.aimT = 0; r.noLos = 0; r.losT = 0; }
      break;
    case 'aim':
      faceTarget(r, dt);
      r.losT -= dt;
      if (r.losT <= 0) { r.losT = rr(0.2, 0.3); r.los = canSee(r); }
      if (!r.los) {
        r.laser = false; r.aimT = 0; r.noLos += dt;
        if (r.noLos > 1.2) { r.state = 'return'; r.cycles++; }
        break;
      }
      r.laser = true;
      r.aimT += dt;
      if (r.type === 'marksman' && Math.random() < dt * 9) {
        V.set(r.x, r.y + (r.hip + 0.87) * r.s, r.z);
        G.fx?.glow?.spawn(V.x, V.y, V.z, 0, 0, 0, 0.18, 0.9, 0.3, 5, 5, 6, 1);
      }
      if (r.aimT >= T0.warn) { r.state = 'fire'; r.burst = T0.burst; r.fireT = 0; }
      break;
    case 'fire':
      faceTarget(r, dt);
      r.fireT -= dt;
      if (r.fireT <= 0 && r.burst > 0) { shoot(r); r.burst--; r.fireT = T0.rof; }
      if (r.burst <= 0) { r.laser = false; r.cycles++; r.state = 'return'; }
      break;
    case 'return':
      r.laser = false;
      if (stepTo(r, r.hx, r.hz, dt, 2.5)) { r.state = 'cover'; r.coverT = r.type === 'marksman' ? rr(3, 5) : rr(1.8, 3.8); }
      break;
  }
}

// ---------------------------------------------------------------- pose / draw

const PART = [
  // [size x, y, z]  (index: 0 pelvis 1 torso 2 head 3 armL 4 armR 5 gun 6 thighL 7 thighR 8 shinL 9 shinR 10 extra 11 extra2)
  [0.38, 0.2, 0.24], [0.52, 0.56, 0.32], [0.28, 0.26, 0.28], [0.11, 0.5, 0.11], [0.11, 0.5, 0.11], [0.07, 0.1, 0.62],
  [0.15, 0.46, 0.15], [0.15, 0.46, 0.15], [0.13, 0.46, 0.13], [0.13, 0.46, 0.13], [0, 0, 0], [0, 0, 0],
];

function setPart(r, k, base, x, y, z, rx, sx, sy, sz, color) {
  L.makeRotationX(rx).setPosition(x, y, z);
  T.makeScale(sx, sy, sz);
  M.multiplyMatrices(base, L).multiply(T);
  parts.setMatrixAt(r.i * NP + k, M);
  if (color !== undefined) parts.setColorAt(r.i * NP + k, COL.setHex(color));
}

// pivot (x,y,z) rotated by rx; the box hangs down from the pivot by half its length
function limb(r, k, base, x, y, z, rx, size, color) {
  L.makeRotationX(rx).setPosition(x, y, z);
  T.makeTranslation(0, -size[1] / 2, 0).multiply(M.makeScale(size[0], size[1], size[2]));
  M.multiplyMatrices(base, L).multiply(T);
  parts.setMatrixAt(r.i * NP + k, M);
  parts.setColorAt(r.i * NP + k, COL.setHex(color));
}

function pose(r) {
  const T0 = r.T, s = r.s, c = r.crouch, w = r.amp, ph = r.ph;
  // legs: walk cycle blended with the crouch
  const legs = [];
  for (const side of [0, Math.PI]) {
    const p = ph + side;
    let a1 = -Math.sin(p) * 0.5 * w, a2 = (0.1 + Math.max(0, Math.sin(p + 1.4)) * 0.9) * w;
    a1 = a1 + (-1.35 - a1) * c; a2 = a2 + (2.5 - a2) * c;
    legs.push([a1, a2]);
  }
  const hipOf = (l) => 0.46 * Math.cos(l[0]) + 0.46 * Math.cos(l[0] + l[1]) + 0.06;
  r.hip = Math.max(hipOf(legs[0]), hipOf(legs[1]));
  r.lean = 0.08 * w + 0.45 * c + (r.flinch > 0 ? -0.25 * r.flinch / 0.2 : 0);

  // base: position, heading, death fall (backwards around the feet), scale
  B.makeRotationY(r.yaw).setPosition(r.x, r.y, r.z);
  if (r.state === 'dead') {
    const sink = Math.max(0, r.deadT - 3.5) * 0.6;
    B.elements[13] -= sink;
    B.multiply(L.makeRotationX(-r.fall));
  }
  B.multiply(T.makeScale(s, s, s));
  const hip = r.hip, body = T0.body, trim = T0.trim;
  setPart(r, 0, B, 0, hip, 0, 0, ...PART[0], trim);
  for (let k = 0; k < 2; k++) {
    const x = k ? 0.11 : -0.11, [a1, a2] = legs[k];
    limb(r, 6 + k, B, x, hip, 0, a1, PART[6], body);
    const kx = x, ky = hip - 0.46 * Math.cos(a1), kz = -0.46 * Math.sin(a1);
    limb(r, 8 + k, B, kx, ky, kz, a1 + a2, PART[8], trim);
  }
  // upper body frame: hip height, lean forward
  U.makeRotationX(r.lean).setPosition(0, hip, 0);
  U.premultiply(B);
  setPart(r, 1, U, 0, 0.4, 0, 0, ...PART[1], body);
  if (r.headOff) parts.setMatrixAt(r.i * NP + 2, hide);
  else setPart(r, 2, U, 0, 0.85, 0, 0, ...PART[2], trim);
  const gunL = r.type === 'marksman' ? 0.95 : 0.62;
  limb(r, 3, U, -0.33, 0.62, 0, -1.15, PART[3], body);
  limb(r, 4, U, 0.33, 0.62, 0, -1.0, PART[4], body);
  setPart(r, 5, U, 0.06, 0.42, 0.18 + gunL / 2, 0, 0.07, 0.1, gunL, 0x1b1d20);
  // type details
  if (r.type === 'heavy') {
    setPart(r, 10, U, -0.36, 0.7, 0, 0, 0.26, 0.14, 0.4, trim);
    setPart(r, 11, U, 0.36, 0.7, 0, 0, 0.26, 0.14, 0.4, trim);
  } else if (r.type === 'commander') {
    setPart(r, 10, U, 0.1, 1.15, -0.05, 0, 0.025, 0.42, 0.025, 0x222222);
    setPart(r, 11, U, 0, 0.45, -0.24, 0, 0.42, 0.42, 0.16, trim);
  } else if (r.type === 'marksman') {
    setPart(r, 10, U, 0.06, 0.52, 0.55, 0, 0.06, 0.08, 0.26, 0x101010);   // scope
    parts.setMatrixAt(r.i * NP + 11, hide);
  } else {
    setPart(r, 10, U, 0, 0.45, -0.22, 0, 0.36, 0.4, 0.14, trim);          // backpack
    parts.setMatrixAt(r.i * NP + 11, hide);
  }
  // visor
  if (r.headOff || r.state === 'dead') visors.setMatrixAt(r.i, hide);
  else {
    L.makeTranslation(0, 0.87, 0.145); T.makeScale(0.22, 0.06, 0.02);
    M.multiplyMatrices(U, L).multiply(T);
    visors.setMatrixAt(r.i, M);
  }
  // laser: from the muzzle toward the target, stopping 3 m short of it
  if (r.laser) {
    muzzle(r, MZ); target(AIM);
    const d = MZ.distanceTo(AIM) - 3;
    const flick = 0.75 + 0.25 * Math.sin(G.time * 40 + r.i);
    L.lookAt(MZ, AIM, UPV);
    Q.setFromRotationMatrix(L);
    M.compose(MZ, Q, V.set(0.035 * flick, 0.035 * flick, Math.max(0.1, d)));
    lasers.setMatrixAt(r.i, M);
  } else lasers.setMatrixAt(r.i, hide);
}

function flush() {
  parts.instanceMatrix.needsUpdate = true;
  if (parts.instanceColor) parts.instanceColor.needsUpdate = true;
  visors.instanceMatrix.needsUpdate = true;
  lasers.instanceMatrix.needsUpdate = true;
}

// ---------------------------------------------------------------- per frame

let any = false;
export function update(dt) {
  if (decoyT > 0) decoyT -= dt;
  let used = false;
  pathBudget = 1;
  for (const r of robots) {
    if (!r.used) continue;
    used = true;
    if (r.state === 'dead') {
      r.deadT += dt;
      r.fall = Math.min(Math.PI / 2, r.fall + dt * (1 + r.deadT * 6));
      r.amp = 0;
      if (r.deadT > 5) { release(r); continue; }
    } else {
      if (r.wantPath && pathBudget > 0) {
        pathBudget--;
        const [gx, gz] = r.wantPath;
        r.wantPath = null;
        const p = G.nav?.path(r.x, r.z, gx, gz);
        if (p) { r.path = p; r.pi = 0; r.state = 'move'; }
        else if (r.type === 'scout') { r.path = [gx, gz]; r.pi = 0; r.state = 'move'; }
        else hold(r);
      }
      if (G.state === 'playing') think(r, dt);
      r.crouch += (r.crouchTo - r.crouch) * Math.min(1, dt * 6);
    }
    pose(r);
  }
  if (used || any) flush();
  any = used;
}

export function init() {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  parts = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX * NP);
  visors = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), MAX);
  lasers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5),
    new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false, fog: false }), MAX);
  for (let i = 0; i < MAX * NP; i++) { parts.setMatrixAt(i, hide); parts.setColorAt(i, COL.setRGB(1, 1, 1)); }
  for (let i = 0; i < MAX; i++) { visors.setMatrixAt(i, hide); visors.setColorAt(i, COL.setRGB(2, 1, 0.2)); lasers.setMatrixAt(i, hide); }
  for (const m of [parts, visors, lasers]) { m.frustumCulled = false; G.scene.add(m); }
  parts.castShadow = true; parts.receiveShadow = true;
  parts.name = 'robots'; visors.name = 'robot-visors'; lasers.name = 'robot-lasers';
  for (let i = 0; i < MAX; i++) robots.push(newRobot(i));
  G.hitables = G.hitables || [];
  G.hitables.push(hitable);
  G.enemies = { spawn, clear, count, list: robots, heard, blast, impact, emp, decoy, update, TYPES, MAX };
  return G.enemies;
}
