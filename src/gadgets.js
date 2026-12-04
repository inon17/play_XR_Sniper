// Gadgets and Focus Mode (Arcade and Hardcore only; the range has neither).
//   Frag grenade: blast radius 7 m, 200 damage. Explodes 0.5 s after it first lands (or after 3 s in the air).
//   EMP: stuns every robot within 15 m of where it lands (5 s) and strips armour for 8 s.
//   Decoy: a beeping beacon that sticks where it lands; robots shoot at it instead of the player for 10 s.
//   Focus: slow motion (time ×0.3) for 6 s, then recharges over 45 s.
// Desktop: hold G / E / V to aim (an arc shows where it lands), release to throw. F = Focus.
// VR: other-hand X picks the gadget, other-hand trigger held = aim from that hand, release = throw; other-hand Y = Focus.
// API: G.gadgets = { reset(mode), refill(), counts, sel, aiming, throwNow(type, origin, dir), list }
//      G.focus   = { meter, active, key, start(), stop() }  (null outside Arcade / Hardcore)
import { THREE } from './three.js';
import { G } from './core.js';
import { input } from './input.js';
import { t } from './i18n.js';

const SPEED = 32, GRAVITY = 9.81;
const TYPES = ['frag', 'emp', 'decoy'];
const KEY = { frag: 'KeyG', emp: 'KeyE', decoy: 'KeyV' };
const MAX = { frag: 3, emp: 1, decoy: 2 };
const MAX_HARD = { frag: 2, emp: 1, decoy: 1 };
const RADIUS = { frag: 7, emp: 15, decoy: 2 };
const COLOR = { frag: 0x5b6b3a, emp: 0x3aa0ff, decoy: 0xffb030 };
const RING = { frag: 0xff7a3a, emp: 0x5ab8ff, decoy: 0xffc94a };
const FOCUS_TIME = 6, FOCUS_SCALE = 0.3, FOCUS_RECHARGE = 45;
const ARC_PTS = 64, ARC_STEP = 0.05;
const BTN_TRIGGER = 0, BTN_A = 4, BTN_B = 5;   // other hand: trigger = throw, X = pick gadget, Y = Focus

const S = {
  enabled: false, max: MAX, counts: { frag: 0, emp: 0, decoy: 0 }, sel: 'frag',
  aiming: null,          // { type, src: 'key' | 'vr' }
  list: [],              // flying / resting gadgets
};
const F = { meter: 1, active: false, left: 0, key: 'F', start: focusStart, stop: focusStop };

const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vD = new THREE.Vector3(), vO = new THREE.Vector3(), vN = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let root, arc, arcPos, ring, pool = [], decoyBeat = 0;

// ---------------------------------------------------------------- setup

function makeArc() {
  const g = new THREE.BufferGeometry();
  arcPos = new Float32Array(ARC_PTS * 3);
  g.setAttribute('position', new THREE.BufferAttribute(arcPos, 3));
  const m = new THREE.LineDashedMaterial({ color: 0xffe2a0, dashSize: 0.6, gapSize: 0.35, transparent: true, opacity: 0.85, depthTest: false });
  const line = new THREE.Line(g, m);
  line.frustumCulled = false; line.renderOrder = 10; line.visible = false;
  return line;
}

function makeRing() {
  const g = new THREE.RingGeometry(0.92, 1, 48);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthTest: false, side: THREE.DoubleSide });
  const r = new THREE.Mesh(g, m);
  r.renderOrder = 10; r.visible = false; r.frustumCulled = false;
  return r;
}

function getBody(type) {
  let b = pool.find((x) => !x.used);
  if (!b) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.3 }));
    mesh.castShadow = false;
    root.add(mesh);
    b = { mesh, pos: new THREE.Vector3(), vel: new THREE.Vector3(), used: false };
    pool.push(b);
  }
  b.used = true; b.type = type; b.age = 0; b.landed = -1; b.rest = false; b.life = 0; b.fuse = 3;
  b.mesh.material.color.setHex(COLOR[type]);
  b.mesh.material.emissive.setHex(type === 'frag' ? 0x000000 : COLOR[type]);
  b.mesh.material.emissiveIntensity = 0.6;
  b.mesh.visible = true;
  return b;
}

function freeBody(b) { b.used = false; b.mesh.visible = false; }

// ---------------------------------------------------------------- flight

// Move p / v by dt with gravity; returns the world hit (shared object) if the move ran into something.
function step(p, v, dt) {
  v.y -= GRAVITY * dt;
  const dx = v.x * dt, dy = v.y * dt, dz = v.z * dt, len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return null;
  const h = G.world.raycast(p.x, p.y, p.z, dx / len, dy / len, dz / len, len);
  if (h) { p.copy(h.point).addScaledVector(h.normal, 0.06); return h; }
  p.x += dx; p.y += dy; p.z += dz;
  return null;
}

// Where the throw starts and which way it goes (desktop: from the eyes; VR: from the other hand).
function throwFrom(src, o, d) {
  const X = G.xr?.X;
  if (src === 'vr' && X && X.off && X.off.ctrl) {
    const c = X.off.ctrl;
    c.updateMatrixWorld(true);
    o.setFromMatrixPosition(c.matrixWorld);
    d.set(0, 0, -1).transformDirection(c.matrixWorld);
  } else {
    const P = G.player;
    d.copy(P.forward).addScaledVector(UP, 0.12).normalize();
    o.copy(P.head).addScaledVector(P.forward, 0.45).addScaledVector(UP, -0.12);
  }
  return d;
}

function drawArc(type, src) {
  throwFrom(src, vO, vD);
  const p = vA.copy(vO), v = vB.copy(vD).multiplyScalar(SPEED);
  let n = 0, hit = null;
  arcPos[0] = p.x; arcPos[1] = p.y; arcPos[2] = p.z; n = 1;
  for (let i = 1; i < 400 && n < ARC_PTS; i++) {
    hit = step(p, v, ARC_STEP);
    if (i % 2 === 0 || hit) { arcPos[n * 3] = p.x; arcPos[n * 3 + 1] = p.y; arcPos[n * 3 + 2] = p.z; n++; }
    if (hit) break;
  }
  arc.geometry.setDrawRange(0, n);
  arc.geometry.attributes.position.needsUpdate = true;
  arc.geometry.computeBoundingSphere();
  arc.computeLineDistances();
  arc.visible = true;
  if (hit) {
    ring.visible = true;
    ring.position.copy(hit.point).addScaledVector(hit.normal, 0.08);
    ring.quaternion.setFromUnitVectors(UP, hit.normal);
    const r = RADIUS[type];
    ring.scale.set(r, 1, r);
    ring.material.color.setHex(RING[type]);
  } else ring.visible = false;
}

function hideArc() { arc.visible = false; ring.visible = false; }

function throwNow(type, origin, dir) {
  const b = getBody(type);
  b.pos.copy(origin);
  b.vel.copy(dir).normalize().multiplyScalar(SPEED);
  b.mesh.position.copy(b.pos);
  S.list.push(b);
  G.audio?.sfx?.('throw');
  if (G.isXR) G.xr?.rumble?.(0.35, 40);
  return b;
}

function release(type, src) {
  hideArc();
  if (S.counts[type] <= 0) return;
  S.counts[type]--;
  throwFrom(src, vO, vD);
  throwNow(type, vO, vD);
  // the last one of this kind is gone: the VR selection moves on to a kind that is left
  if (!S.counts[type]) { const n = TYPES.find((k) => S.counts[k] > 0); if (n) S.sel = n; }
}

function go(b) {
  const p = b.pos;
  if (b.type === 'frag') {
    G.explode?.(p.clone(), { radius: RADIUS.frag, damage: 200, source: 'frag' });
    freeBody(b);
  } else if (b.type === 'emp') {
    const n = G.enemies?.emp?.(p, RADIUS.emp) || 0;
    G.audio?.sfx?.('emp', p);
    empFlash(p);
    G.hud?.feed?.(t('gad.empHit', { n }), 'emp');
    if (n) G.score?.add?.(25 * n, p.clone(), t('gad.emp') + ' ×' + n, { chain: false });
    freeBody(b);
  } else {
    G.enemies?.decoy?.(p, 10);
    G.hud?.feed?.(t('gad.decoyOn'), 'decoy');
    b.life = 10; b.rest = true; decoyBeat = 0;
  }
}

function empFlash(p) {
  const glow = G.fx?.glow;
  if (!glow) return;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2, sp = 14 + Math.random() * 6;
    glow.spawn(p.x, p.y + 0.4, p.z, Math.cos(a) * sp, 0.6 + Math.random(), Math.sin(a) * sp, 0.45 + Math.random() * 0.2, 0.18, 0.05, 1.2, 3, 7, 1, 0, 0);
  }
}

function flight(b, dt) {
  b.age += dt;
  if (b.rest) {
    if (b.type === 'decoy') {
      b.life -= dt;
      decoyBeat -= dt;
      const on = (b.life % 0.5) < 0.12;
      b.mesh.material.emissiveIntensity = on ? 3 : 0.4;
      if (decoyBeat <= 0) { decoyBeat = 1; G.audio?.sfx?.('beep', b.pos); }
      if (b.life <= 0) { freeBody(b); return false; }
    }
    return true;
  }
  const h = step(b.pos, b.vel, dt);
  if (h) {
    // bounce: reflect, lose most of the speed
    vN.copy(h.normal);
    b.vel.addScaledVector(vN, -2 * b.vel.dot(vN)).multiplyScalar(0.3);
    if (b.landed < 0) {
      b.landed = b.age;
      G.audio?.sfx?.('thud', b.pos);
      if (b.type === 'emp') { go(b); return false; }
      if (b.type === 'decoy') { b.vel.set(0, 0, 0); b.mesh.position.copy(b.pos); go(b); return true; }   // spiked: stays where it lands
      if (b.type === 'frag') b.fuse = Math.min(b.fuse, b.age + 0.5);
    }
    if (b.vel.length() < 1.5) { b.vel.set(0, 0, 0); b.rest = true; }
  }
  b.mesh.position.copy(b.pos);
  if (b.type === 'frag' && b.age >= b.fuse) { go(b); return false; }
  if (b.age > 12 || b.pos.y < -50) { freeBody(b); return false; }
  return true;
}

// ---------------------------------------------------------------- Focus

function focusStart() {
  if (F.active || F.meter < 1 || G.state !== 'playing') return false;
  F.active = true; F.left = FOCUS_TIME; F.meter = 1;
  G.timeScale = FOCUS_SCALE;
  G.audio?.setSlowmo?.(true);
  G.audio?.sfx?.('focusOn');
  return true;
}

function focusStop() {
  if (!F.active) return;
  F.active = false;
  G.timeScale = 1;
  G.audio?.setSlowmo?.(false);
  G.audio?.sfx?.('focusOff');
}

function focusUpdate(rdt) {
  if (F.active) {
    F.left -= rdt;
    F.meter = Math.max(0, F.left / FOCUS_TIME);
    if (F.left <= 0) { F.meter = 0; focusStop(); }
  } else if (F.meter < 1) F.meter = Math.min(1, F.meter + rdt / FOCUS_RECHARGE);
}

// ---------------------------------------------------------------- per frame

function controls() {
  const P = G.player, alive = G.state === 'playing' && P.alive;
  if (!alive) { if (S.aiming) { S.aiming = null; hideArc(); } return; }
  if (!G.isXR) {
    if (input.hit('KeyF')) { if (F.active) focusStop(); else focusStart(); }
    if (!S.aiming) {
      for (const type of TYPES) {
        if (!input.hit(KEY[type])) continue;
        if (S.counts[type] > 0) { S.aiming = { type, src: 'key' }; S.sel = type; }
        else { G.hud?.feed?.(t('gad.none', { g: t('gad.' + type) })); G.audio?.sfx?.('uiBack'); }
        break;
      }
    }
    const a = S.aiming;
    if (a && a.src === 'key') {
      if (!input.held(KEY[a.type])) { S.aiming = null; release(a.type, 'key'); }
      else drawArc(a.type, 'key');
    }
    return;
  }
  // VR: other hand
  const off = G.xr?.X?.off;
  if (!off) return;
  if (off.edge[BTN_B]) { if (F.active) focusStop(); else focusStart(); }
  if (off.edge[BTN_A] && !S.aiming) {
    const i = TYPES.indexOf(S.sel);
    for (let k = 1; k <= 3; k++) { const n = TYPES[(i + k) % 3]; if (S.counts[n] > 0 || k === 3) { S.sel = n; break; } }
    G.audio?.sfx?.('ui');
    G.xr?.toast?.(t('gad.' + S.sel) + ' ×' + S.counts[S.sel], '', 1.2);
  }
  // the other hand is busy while it holds the rifle's handguard (xr.js two-handed hold)
  if (!S.aiming && off.edge[BTN_TRIGGER] && off.ok[BTN_TRIGGER] && !G.xr.X.hold) {
    if (S.counts[S.sel] > 0) S.aiming = { type: S.sel, src: 'vr' };
    else { G.xr?.toast?.(t('gad.none', { g: t('gad.' + S.sel) }), '', 1.5); G.audio?.sfx?.('uiBack'); }
  }
  const a = S.aiming;
  if (a && a.src === 'vr') {
    if (!off.on[BTN_TRIGGER]) { release(a.type, 'vr'); S.aiming = null; }
    else drawArc(a.type, 'vr');
  }
}

export function update(dt, rdt) {
  if (!S.enabled) return;
  if (G.state === 'playing') {
    controls();
    focusUpdate(rdt);
  } else if (S.aiming && G.state !== 'paused') { S.aiming = null; hideArc(); }
  if (dt > 0) {
    let w = 0;
    for (const b of S.list) if (flight(b, dt)) S.list[w++] = b;
    S.list.length = w;
  }
}

function clearAll() {
  for (const b of S.list) freeBody(b);
  S.list.length = 0;
  S.aiming = null;
  if (arc) hideArc();
}

function reset(mode) {
  clearAll();
  S.enabled = mode === 'arcade' || mode === 'hardcore';
  S.max = mode === 'hardcore' ? MAX_HARD : MAX;
  for (const k of TYPES) S.counts[k] = S.enabled ? S.max[k] : 0;
  S.sel = 'frag';
  F.active = false; F.meter = 1; F.left = 0;
  G.focus = S.enabled ? F : null;
}

function refill() { if (S.enabled) for (const k of TYPES) S.counts[k] = Math.max(S.counts[k], S.max[k]); }

// Short text for the HUDs: "G 3 · E 1 · V 2" (desktop keys) or names in VR.
function label(vr) {
  if (!S.enabled) return '';
  return TYPES.map((k) => (vr ? t('gad.' + k) : '[' + KEY[k].slice(3) + ']') + ' ' + S.counts[k]).join('  ');
}

export function init() {
  root = new THREE.Group(); root.name = 'gadgets';
  arc = makeArc(); ring = makeRing();
  root.add(arc, ring);
  G.scene.add(root);
  G.gadgets = {
    reset, refill, update, label, throwNow, clear: clearAll, TYPES, MAX, RADIUS,
    get counts() { return S.counts; }, get sel() { return S.sel; }, get aiming() { return S.aiming; },
    get enabled() { return S.enabled; }, get list() { return S.list; },
  };
  // the menu screen and toMenu() leave the world: drop anything still flying
  G.focus = null;
  return G.gadgets;
}
