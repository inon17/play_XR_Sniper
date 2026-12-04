// Weapons: the three guns, ammo, firing through the ballistics system, bolt / reload / switch timing,
// recoil, aim sway, hold breath and scope zoom. Model posing and animation live in viewmodel.js.
// Desktop input is read here; in VR, xr.js fills the same control block (G.weaponCtl) before this runs.
import { THREE } from './three.js';
import { G } from './core.js';
import { input } from './input.js';
import { buildGun, GUN_IDS } from './gunmodels.js';
import { poseViewModel } from './viewmodel.js';

export const DEFS = {
  sniper: {
    name: 'LR-9 LONGSHOT', mode: 'BOLT', kind: 'bolt', speed: 800, drag: 0.0008, dmg: 120, head: 3, limb: 0.6,
    mag: 5, reserve: 30, cycle: 0.95, reload: 2.7, zooms: [2, 6, 12], zoom0: 1, zero: 100, recoil: 1,
    spreadHip: 0.012, spreadAds: 0.0001, adsTime: 0.22, sfx: 'sniper', flash: 1.2, scope: true,
  },
  marksman: {
    name: 'WARDEN DMR', mode: 'SEMI', kind: 'semi', speed: 760, drag: 0.0009, dmg: 60, head: 2.5, limb: 0.6,
    mag: 10, reserve: 40, cycle: 0.2, reload: 2.25, zooms: [2, 6], zoom0: 1, zero: 100, recoil: 0.5,
    spreadHip: 0.009, spreadAds: 0.0003, adsTime: 0.18, sfx: 'marksman', flash: 1, scope: true,
  },
  smg: {
    name: 'HORNET SMG', mode: 'AUTO', kind: 'auto', speed: 380, drag: 0.002, dmg: 22, head: 2, limb: 0.7,
    mag: 30, reserve: 150, cycle: 60 / 850, reload: 1.8, zooms: [1.5], zoom0: 0, zero: 50, recoil: 0.16,
    spreadHip: 0.02, spreadAds: 0.0045, bloom: 0.0022, bloomMax: 0.018, adsTime: 0.13, sfx: 'smg', flash: 0.75, scope: false,
  },
};

// One control block for both desktop and VR. *Pressed fields are true for one frame.
const ctl = { firePressed: false, fireHeld: false, adsHeld: false, adsToggle: false, wheel: 0, zoomCycle: false,
  reload: false, pick: -1, last: false, next: false, breath: false };

const W = {
  ids: GUN_IDS, guns: {}, cur: null, last: null, pending: null,
  state: 'ready', t: 0, dur: 0, wasEmpty: false,
  ads: 0, toggled: false, sticky: false, zoom: 1, zoomSm: 1, scoped: false, spread: 0, bloom: 0,
  breath: { meter: 1, holding: false, gasp: 0, beat: 0 },
  sway: { amp: 0, t: Math.random() * 100 },
  kick: { p: 0, pv: 0, y: 0, yv: 0, z: 0, zv: 0, r: 0, rv: 0 },
  flashT: 0, lastShot: -9, infinite: false, ctl,
};

const tO = new THREE.Vector3(), tD = new THREE.Vector3(), tU = new THREE.Vector3(), tM = new THREE.Vector3();
const tA = new THREE.Vector3(), tB = new THREE.Vector3(), tQ = new THREE.Quaternion();
const sfx = (n, p, o) => G.audio?.sfx?.(n, p, o);

function setLayer(o, layer) { o.traverse((c) => c.layers.set(layer)); }

// Critically damped spring, solved exactly, so the kick feels the same at 60, 90 or 144 fps.
// o[x] is the offset, o[v] its speed, w the stiffness (higher = snappier). Peak = speed / (w * e) at t = 1 / w.
function spring(o, x, v, w, dt) {
  const e = Math.exp(-w * dt), c = o[v] + w * o[x];
  o[x] = (o[x] + c * dt) * e;
  o[v] = (o[v] - c * w * dt) * e;
}

function reset(mode = G.mode) {
  W.infinite = mode === 'range';
  const hard = mode === 'hardcore';
  for (const id of GUN_IDS) {
    const g = W.guns[id], d = g.def;
    g.ammo = d.mag; g.reserve = Math.round(d.reserve * (hard ? 0.6 : 1)); g.zoomIdx = d.zoom0;
    g.model.bolt.position.copy(g.model.boltHome); g.model.bolt.rotation.set(0, 0, 0);
    g.model.mag.position.copy(g.model.magHome); g.model.mag.visible = true;
  }
  W.state = 'ready'; W.t = 0; W.ads = 0; W.toggled = false; W.sticky = false; W.bloom = 0; W.pending = null;
  W.breath.meter = 1; W.breath.holding = false; W.breath.gasp = 0;
  Object.assign(W.kick, { p: 0, pv: 0, y: 0, yv: 0, z: 0, zv: 0, r: 0, rv: 0 });
  show(W.guns.sniper);
  W.last = W.guns.marksman;
}

function show(g) {
  for (const id of GUN_IDS) W.guns[id].model.root.visible = W.guns[id] === g;
  W.cur = g;
}

function setState(s, dur) { W.state = s; W.t = 0; W.dur = dur; }

function select(id) {
  const g = W.guns[id];
  if (!g || (g === W.cur && W.state !== 'switchOut') || W.state === 'switchOut') return;
  W.pending = g;
  setState('switchOut', 0.2);
  sfx('switch');
}

function startReload() {
  const g = W.cur, d = g.def;
  if (W.state !== 'ready' && !(W.state === 'cycle' && d.kind !== 'bolt')) return false;
  if (g.ammo >= d.mag || (!W.infinite && g.reserve <= 0)) return false;
  W.wasEmpty = g.ammo === 0;
  setState('reload', d.reload * (W.wasEmpty ? 1 : 0.85));
  G.xr?.rumble?.(0.4, 12, 'gun');          // VR: magazine out
  return true;
}

function onHit(r) {
  const o = r.outcome;
  if (r.kind !== 'target' || !o) return;
  G.hud?.hitmarker?.(o);
  G.xr?.rumble?.(o.kill ? 0.75 : 0.55, o.kill ? 28 : 16, 'gun');   // VR: a short tick in the hand confirms the hit
  // a target may choose its own confirmation sound (o.sound: name, or '' for none)
  if (o.sound !== undefined) { if (o.sound) sfx(o.sound); }
  else if (o.part === 'head' && !o.armor) sfx('headshot'); else if (o.armor) sfx('armor'); else sfx('hit');
  if (o.kill) setTimeout(() => sfx('kill'), 60);
  G.score?.hit?.(o, r);
  G.game?.onHit?.(o, r);
}

function fire() {
  const g = W.cur, d = g.def, m = g.model, B = G.ballistics, P = G.player;
  g.ammo--;
  W.lastShot = G.rtime;
  m.muzzle.getWorldPosition(tM);
  if (G.isXR) {
    // VR: shoot along the sight line of the gun in the hand (the scope's axis, or the bore for the SMG)
    m.pivot.getWorldQuaternion(tQ);
    tD.set(0, 0, -1).applyQuaternion(tQ); tU.set(0, 1, 0).applyQuaternion(tQ);
    tO.set(0, m.sightY, 0).applyMatrix4(m.pivot.matrixWorld);
  } else {
    tO.copy(P.head); tD.copy(P.forward);
    tU.set(0, 1, 0).applyQuaternion(G.camera.getWorldQuaternion(tQ));
  }
  // zero: tilt the shot up so the bullet crosses the line of sight again at the zero range
  const a = B.zeroAngle(d.speed, d.drag, d.zero);
  tD.multiplyScalar(Math.cos(a)).addScaledVector(tU, Math.sin(a)).normalize();
  const s = W.spread;
  if (s > 0) {
    const r = s * Math.sqrt(Math.random()), th = Math.random() * Math.PI * 2;
    tA.crossVectors(tD, tU).normalize(); tB.crossVectors(tA, tD);
    tD.addScaledVector(tA, Math.cos(th) * r).addScaledVector(tB, Math.sin(th) * r).normalize();
  }
  g.shots = (g.shots || 0) + 1;
  B.fire(tO, tD, {
    speed: d.speed, drag: d.drag, dmg: d.dmg, owner: 'player', weapon: g.id, visualFrom: tM, onHit, data: d,
    onEnd: (r) => { if (r && r.point && r.kind !== 'miss') G.enemies?.impact?.(r.point); },   // near misses make robots duck
    tracer: d.kind !== 'auto' || g.shots % 2 === 0,
  });
  // feel: flash, smoke, sound, recoil
  W.flashT = 0.05;
  m.muzzle.getWorldQuaternion(tQ); tA.set(0, 0, -1).applyQuaternion(tQ);
  G.fx?.muzzle(tM, tA, d.flash);
  sfx(d.sfx, G.isXR ? tM : null);
  const k = W.kick, rec = d.recoil * (P.crouch ? 0.8 : 1);
  if (!G.isXR) { k.pv += 0.75 * rec; k.yv += (Math.random() - 0.5) * 0.25 * rec; }
  k.zv += 1.6 * rec; k.rv += 7 * rec;
  G.fx?.shake?.(0.08 * rec);
  G.xr?.rumble?.(0.4 + 0.5 * rec, 40 + 60 * rec, 'gun');
  G.birds?.startle();
  if (d.kind === 'auto') W.bloom = Math.min(d.bloomMax, W.bloom + d.bloom);
  if (d.kind !== 'bolt') ejectCasing(m, d.kind === 'semi');
  G.score?.shot?.(g.id);
  G.game?.onShot?.(g.id);
  G.enemies?.heard?.(tO);
  setState('cycle', d.cycle);
}

function ejectCasing(m, big) {
  m.port.getWorldPosition(tM);
  m.pivot.getWorldQuaternion(tQ);
  tA.set(1.6 + Math.random() * 0.6, 1.3 + Math.random() * 0.5, 0.4 + Math.random() * 0.4).applyQuaternion(tQ);
  G.fx?.casing(tM, tA, (G.perches ? G.perches.floorY() : G.rig.position.y) + 0.01, big);
  setTimeout(() => sfx('casing', tM.clone()), 420 + Math.random() * 200);
}

function readDesktopInput() {
  const m = input.mouse;
  ctl.firePressed = m.pressed[0]; ctl.fireHeld = m.down[0];
  if (G.settings.scopeToggle) { if (m.pressed[2]) W.toggled = !W.toggled; ctl.adsHeld = W.toggled; } else ctl.adsHeld = m.down[2];
  if (m.pressed[2]) W.sticky = false;
  ctl.wheel = m.wheel; ctl.zoomCycle = input.hit('KeyZ');
  ctl.reload = input.hit('KeyR'); ctl.last = input.hit('KeyQ');
  ctl.pick = input.hit('Digit1') ? 0 : input.hit('Digit2') ? 1 : input.hit('Digit3') ? 2 : -1;
  ctl.breath = input.held('ShiftLeft') || input.held('ShiftRight');
}

function clearCtl() { ctl.firePressed = ctl.zoomCycle = ctl.reload = ctl.last = ctl.next = false; ctl.wheel = 0; ctl.pick = -1; }

function zoomStep(dir) {
  const g = W.cur, z = g.def.zooms;
  const before = g.zoomIdx;
  g.zoomIdx = Math.max(0, Math.min(z.length - 1, g.zoomIdx + dir));
  if (g.zoomIdx !== before) sfx('zoom');
}

export function update(dt, rdt) {
  const P = G.player, playing = G.state === 'playing' && P.alive;
  if (!G.isXR) { if (playing) readDesktopInput(); else { clearCtl(); ctl.fireHeld = ctl.adsHeld = ctl.breath = false; } }
  const g = W.cur, d = g.def;
  W.t += rdt;

  // ---- weapon state machine ----
  if (playing) {
    if (ctl.pick >= 0) select(GUN_IDS[ctl.pick]);
    if (ctl.last && W.last) select(W.last.id);
    if (ctl.next) select(GUN_IDS[(GUN_IDS.indexOf(g.id) + 1) % GUN_IDS.length]);
    if (ctl.reload) startReload();
  }
  if (W.state === 'cycle' && W.t >= W.dur) W.state = 'ready';
  if (W.state === 'reload' && W.t >= W.dur) {
    const need = d.mag - g.ammo, take = W.infinite ? need : Math.min(need, g.reserve);
    g.ammo += take; if (!W.infinite) g.reserve -= take;
    G.xr?.rumble?.(0.45, 15, 'gun');       // VR: magazine in
    W.state = 'ready';
  }
  if (W.state === 'switchOut' && W.t >= W.dur) {
    W.last = g; show(W.pending); W.pending = null;
    W.ads = 0; setState('switchIn', 0.3);
  }
  if (W.state === 'switchIn' && W.t >= W.dur) W.state = 'ready';
  if (playing && W.state === 'ready') {
    const want = d.kind === 'auto' ? ctl.fireHeld : ctl.firePressed;
    if (want) {
      if (W.cur.ammo > 0) fire();
      else if (ctl.firePressed) { sfx('dry'); if (!startReload()) W.t = 0; }
    } else if (W.cur.ammo === 0 && (W.infinite || W.cur.reserve > 0) && G.rtime - W.lastShot > 0.35) startReload();
  }

  // ---- aiming down sights and zoom ----
  const busy = W.state === 'reload' || W.state === 'switchOut' || W.state === 'switchIn';
  if (playing && !G.isXR) {
    if (ctl.wheel < 0) { if (W.ads < 0.5 && !ctl.adsHeld) W.sticky = true; else zoomStep(1); }
    if (ctl.wheel > 0 && W.ads > 0.5) { if (W.cur.zoomIdx > 0) zoomStep(-1); else W.sticky = false; }
  }
  if (ctl.zoomCycle) { const z = W.cur.def.zooms; W.cur.zoomIdx = (W.cur.zoomIdx + 1) % z.length; sfx('zoom'); }
  const wantAds = playing && !busy && (ctl.adsHeld || W.sticky);
  W.ads = Math.max(0, Math.min(1, W.ads + (wantAds ? 1 : -1.4) * rdt / W.cur.def.adsTime));
  const cd = W.cur.def;
  W.scoped = !G.isXR && cd.scope && W.ads > 0.9;
  // Scope power is measured against a 40° view (roughly what a monitor covers of the eye), so "6x" looks like a
  // real 6x scope whatever the FOV setting. Other sights zoom from the normal view.
  const zTarget = G.isXR ? 1 : cd.scope ? (W.scoped ? cd.zooms[W.cur.zoomIdx] * G.settings.fov / 40 : 1) : 1 + (cd.zooms[0] - 1) * W.ads;
  W.zoomSm += (zTarget - W.zoomSm) * Math.min(1, rdt * (W.scoped ? 18 : 30));
  if (Math.abs(W.zoomSm - zTarget) < 0.01) W.zoomSm = zTarget;
  W.zoom = W.zoomSm; G.zoom = W.zoom;
  P.lookScale = 1 / W.zoom;
  if (!G.isXR) {
    const cam = G.camera, fov = G.settings.fov / W.zoom, near = W.scoped ? 0.5 : 0.05;
    if (Math.abs(cam.fov - fov) > 1e-4 || cam.near !== near) { cam.fov = fov; cam.near = near; cam.updateProjectionMatrix(); }
  }

  // ---- hold breath (Shift while aiming): about 4 s, then a 2 s gasp with extra sway ----
  const br = W.breath;
  br.holding = playing && ctl.breath && W.ads > 0.5 && br.gasp <= 0 && br.meter > 0;
  if (br.holding) {
    br.meter -= rdt / 4;
    if (br.meter <= 0) { br.meter = 0; br.holding = false; br.gasp = 2; sfx('hurt'); }
    br.beat -= rdt;
    if (br.meter < 0.35 && br.beat <= 0) { sfx('heartbeat'); br.beat = 0.75; }
  } else {
    br.gasp = Math.max(0, br.gasp - rdt);
    br.meter = Math.min(1, br.meter + rdt / 3.2);
  }

  // ---- sway: a slow figure-8 plus breathing; smaller when crouched, holding breath or in Focus Mode ----
  const sw = W.sway;
  let amp = (P.crouch ? 0.0009 : 0.0018) * (0.35 + 0.65 * W.ads);
  if (P.speed > 0) amp *= 2.6;
  if (br.holding) amp *= 0.1;
  if (br.gasp > 0) amp *= 2.3;
  if (G.focus?.active) amp *= 0.45;
  if (!playing || G.isXR) amp = 0;
  sw.amp += (amp - sw.amp) * Math.min(1, rdt * 4);
  sw.t += rdt;
  const t = sw.t, A = sw.amp, breathe = br.holding ? 0 : 0.55;
  P.swayYaw = A * (Math.sin(t * 0.83) + 0.3 * Math.sin(t * 1.9 + 1.1));
  P.swayPitch = A * (0.7 * Math.sin(t * 1.66 + 0.4) + 0.2 * Math.sin(t * 2.7) + breathe * Math.sin(t * 1.35));

  // ---- recoil springs (view kick returns to where you aimed) ----
  const k = W.kick;
  spring(k, 'p', 'pv', 13, rdt); spring(k, 'y', 'yv', 13, rdt);
  spring(k, 'z', 'zv', 20.5, rdt); spring(k, 'r', 'rv', 17.3, rdt);
  P.kickPitch = k.p; P.kickYaw = k.y;     // radians: the sniper peaks near 20 mrad and settles in ~0.35 s

  // ---- spread: tight when aimed, loose from the hip, worse while moving; SMG blooms while firing ----
  W.bloom = Math.max(0, W.bloom - rdt * 0.03);
  const base = cd.spreadHip + (cd.spreadAds - cd.spreadHip) * (G.isXR ? 1 : W.ads);
  W.spread = (base + W.bloom) * (P.speed > 0 ? 1.6 : 1) * (P.crouch ? 0.85 : 1);

  W.flashT -= rdt;
  poseViewModel(W, dt, rdt);
  if (G.isXR) clearCtl();
}

export function init() {
  for (const id of GUN_IDS) {
    const model = buildGun(id);
    setLayer(model.root, G.LAYER_VIEW);
    G.camera.add(model.root);
    W.guns[id] = { id, def: DEFS[id], model, ammo: DEFS[id].mag, reserve: DEFS[id].reserve, zoomIdx: DEFS[id].zoom0, shots: 0 };
  }
  W.reset = reset; W.select = select; W.reload = startReload; W.eject = ejectCasing; W.DEFS = DEFS;
  G.weapons = W;
  G.weaponCtl = ctl;
  reset('range');
}
