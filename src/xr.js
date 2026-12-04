// VR (WebXR) for DUNEWATCH: the ENTER VR button, the headset session, both hand controllers, the gun in
// the hand, a short aiming laser and a small stats panel that floats below the view.
// Tuned for the Meta Quest 3S in its built-in browser (standalone); works with any WebXR headset.
//
// VR controls. Gun hand = right (left with the left-handed setting). On the left controller A / B are called X / Y.
// (The full map is in notes/vr-upgrade.md and in the README.)
//   gun hand:   trigger = shoot, grip = reload, A = next weapon, B = scope zoom (2x / 6x / 12x),
//               thumbstick left / right = turn (30° snap or smooth, see settings),
//               thumbstick forward (hold, point at a perch, let go) = jump to that sniper perch (perches.js)
//   other hand: grip near the rifle's handguard = hold the rifle with both hands (steady aim, see twoHand()),
//               X = 72 / 90 Hz refresh rate (in Arcade / Hardcore: pick gadget),
//               Y = show / hide the stats panel (in Arcade / Hardcore: Focus),
//               trigger = hold to aim a gadget, release to throw (not while holding the rifle),
//               thumbstick = walk on the current perch (where the head looks), stick press = pause
// The scope shows a real magnified picture when an eye is close to it (vrscope.js).
//
// Browsers only start VR from a click, and only on a secure page (https://, or http://localhost).
// The first try asks for the optional 'layers' feature (sharper and cheaper on Quest). If the headset grants the
// session but setting it up fails, the next ENTER VR tap retries without layers, then with a simpler floor mode.
// update() runs as the FIRST system of the frame: it fills G.weaponCtl before weapons.update reads it.
import { THREE } from './three.js';
import { G } from './core.js';
import { input } from './input.js';
import { t, onLang, lang, setLang, isRTL, dir } from './i18n.js';

const HAND_OFFSET = new THREE.Vector3(0, -0.035, 0.065);   // gun grip relative to the controller's pointing ray
const LASER_LEN = 60;            // metres; the laser is an aiming aid near the hand, not a range finder
const BTN = { trigger: 0, grip: 1, stick: 3, a: 4, b: 5 };   // xr-standard gamepad mapping
const NB = 6;                    // buttons read per controller
const PW = 1024, PH = 384, PAD = 34;                          // stats panel canvas
const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace';

// Session setups, tried in this order after failures.
const LEVELS = [
  { features: ['local-floor', 'layers'], space: 'local-floor' },
  { features: ['local-floor'], space: 'local-floor' },
  { features: [], space: 'local' },          // no floor tracking: the eye is placed 1.6 m above the deck instead
];

const X = {
  status: 'checking', err: '', retry: false, busy: false, level: 0, space: 'local-floor',
  session: null, sim: false, vis: 'visible', hz: 0, quality: null, panelOn: true, first: false,
  hands: [], gun: null, off: null, hold: false, box: null, panel: null, laser: null, eye: '', layer: '',
  st: { skip: 0, n: 0, t: 0, worst: 0, cpu: 0, cpuMax: 0, drops: 0, fps: 0, worstMs: 0, cpuMs: 0, cpuPeak: 0,
    L: { n: 0, t: 0, worst: 0, drops: 0, cpu: 0, cpuMax: 0 }, start: 0, totalDrops: 0, frames: 0 },
};

const vO = new THREE.Vector3(), vD = new THREE.Vector3();
const log = (kind, data) => G.remotelog?.(kind, data);

// ---------------------------------------------------------------- button + status (top right of the page)

function makeBox() {
  const ui = document.getElementById('ui');
  if (!ui) return null;
  const root = document.createElement('div');
  root.id = 'xrbox';
  const row = document.createElement('div');
  row.className = 'xr-row';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'xr-btn';
  const lb = document.createElement('button');
  lb.type = 'button';
  lb.className = 'lang-btn';
  const st = document.createElement('div');
  st.className = 'xr-status';
  st.setAttribute('role', 'status');
  st.setAttribute('aria-live', 'polite');
  row.append(btn, lb);
  root.append(row, st);
  ui.appendChild(root);
  btn.addEventListener('click', onVrButton);
  lb.addEventListener('click', () => { lb.blur(); setLang(lang() === 'he' ? 'en' : 'he'); });
  return { root, btn, lb, st };
}

const STATUS_KEY = {
  checking: 'vr.checking', insecure: 'vr.insecure', noxr: 'vr.noxr', none: 'vr.none',
  ready: 'vr.ready', starting: 'vr.starting', in: 'vr.in',
};

function drawBox() {
  const b = X.box;
  if (!b) return;
  const s = X.status, inVR = s === 'in', can = s === 'ready' || s === 'failed';
  b.root.dir = dir();
  b.btn.textContent = t(inVR ? 'vr.exit' : 'vr.enter');
  b.btn.disabled = !(can || (inVR && !!X.session));
  b.btn.classList.toggle('ready', can);
  b.btn.classList.toggle('in', inVR);
  b.st.textContent = s === 'failed' ? t('vr.failed', { msg: X.err }) + (X.retry ? ' ' + t('vr.retry') : '') : t(STATUS_KEY[s] || '');
  b.st.classList.toggle('bad', s === 'failed' || s === 'insecure');
  b.lb.textContent = t('lang.other');
  b.lb.title = t('lang.title');
  b.lb.lang = lang() === 'he' ? 'en' : 'he';
}

function setStatus(s) {
  X.status = s;
  drawBox();
}

// Is a headset available? (Needs a secure page; the answer can change when a headset is plugged in.)
function probe() {
  if (X.session || X.busy) return;
  if (!window.isSecureContext) { setStatus('insecure'); return; }
  const xr = navigator.xr;
  if (!xr || typeof xr.isSessionSupported !== 'function') { setStatus('noxr'); return; }
  const done = (ok) => { if (!X.session && !X.busy && X.status !== 'failed') setStatus(ok ? 'ready' : 'none'); };
  xr.isSessionSupported('immersive-vr').then(done, () => done(false));
}

function failed(e, retry) {
  X.err = String((e && (e.message || e.name)) || e || 'error').slice(0, 200);
  X.retry = retry;
  setStatus('failed');
  console.warn('VR start failed:', e);
  log('xr-fail', { err: X.err, name: (e && e.name) || '', level: X.level });
}

// Click on ENTER VR. requestSession() must be called right here, inside the click (browsers require a user gesture).
function onVrButton() {
  X.box?.btn.blur();
  if (X.session) { X.session.end().catch(() => {}); return; }
  if (X.busy || !(X.status === 'ready' || X.status === 'failed')) return;
  const r = G.renderer, lv = LEVELS[X.level];
  try { G.audio?.unlock?.(); } catch (e) { /* sound stays off; VR still starts */ }
  let req;
  try {
    req = navigator.xr.requestSession('immersive-vr', { optionalFeatures: lv.features });
  } catch (e) { failed(e, false); return; }
  X.busy = true;
  X.space = lv.space;
  setStatus('starting');
  req.then(async (s) => {
    try {
      r.xr.setReferenceSpaceType(lv.space);
      r.xr.setFramebufferScaleFactor(1);     // the headset's own recommended resolution
      r.xr.setFoveation(1);                  // full fixed foveation: the edges of the view are drawn at lower detail
      await r.xr.setSession(s);              // fires 'sessionstart' -> enterXR()
      X.busy = false;
    } catch (e) {
      X.busy = false;
      try { await s.end(); } catch (e2) { /* already ended */ }
      restoreView();
      const more = X.level < LEVELS.length - 1;
      if (more) X.level++;
      failed(e, more);
    }
  }, (e) => { X.busy = false; failed(e, false); });
}

// ---------------------------------------------------------------- controllers

function makeHand(r, i) {
  const ctrl = r.xr.getController(i);       // the controller's pointing ray ("target ray space")
  ctrl.name = 'xr-hand-' + i;
  const h = {
    i, ctrl, src: null, side: '', sel: false,
    on: new Array(NB).fill(false), prev: new Array(NB).fill(true), edge: new Array(NB).fill(false), ok: new Array(NB).fill(false),
  };
  ctrl.addEventListener('connected', (e) => {
    const src = e.data || null;
    h.src = src;
    h.side = (src && src.handedness) || '';
    h.prev.fill(true); h.ok.fill(false); h.sel = false;
    assignHands();
    const gp = src && src.gamepad;
    log('xr-input', { i, side: h.side, profiles: src && src.profiles ? Array.from(src.profiles).slice(0, 4) : [],
      hand: !!(src && src.hand), pad: !!gp, buttons: gp ? gp.buttons.length : 0, haptics: !!(gp && gp.hapticActuators && gp.hapticActuators.length) });
  });
  ctrl.addEventListener('disconnected', () => { h.src = null; h.side = ''; h.sel = false; assignHands(); });
  // fallback trigger for inputs without a gamepad (hand tracking pinch)
  ctrl.addEventListener('selectstart', () => { h.sel = true; });
  ctrl.addEventListener('selectend', () => { h.sel = false; });
  G.rig.add(ctrl);
  return h;
}

// Which controller holds the gun: the preferred hand if it is there, otherwise any connected one.
function assignHands() {
  const want = G.settings.leftHanded ? 'left' : 'right';
  let gun = null, any = null;
  for (const h of X.hands) {
    if (!h.src) continue;
    if (!any) any = h;
    if (!gun && h.side === want) gun = h;
  }
  X.gun = gun || any || X.hands[0] || null;
  X.off = null;
  for (const h of X.hands) if (h.src && h !== X.gun) { X.off = h; break; }
  if (G.isXR) attachGuns();
}

// Guns (and the laser) go to the gun hand in VR, back to the camera on desktop.
function attachGuns() {
  const W = G.weapons;
  if (!W) return;
  const inXR = G.isXR && !!X.gun;
  const parent = inXR ? X.gun.ctrl : G.camera;
  for (const id of W.ids) {
    const g = W.guns[id], root = g.model.root;
    if (root.parent !== parent) parent.add(root);
    if (inXR) { root.position.copy(HAND_OFFSET); root.rotation.set(0, 0, 0); root.scale.set(1, 1, 1); }
    root.visible = g === W.cur;
  }
  const L = X.laser;
  if (L) {
    if (inXR) { if (L.group.parent !== parent) parent.add(L.group); }
    else L.group.visible = false;
  }
}

// Read one controller's buttons: on = held now, edge = pressed this frame. Trigger and grip are analog, so they
// get a little hysteresis. A button held while VR starts (the click on ENTER VR) counts only after a release.
function poll(h, active) {
  const gp = h.src && h.src.gamepad, bs = gp && gp.buttons;
  for (let i = 0; i < NB; i++) {
    if (!active) { h.on[i] = false; h.edge[i] = false; h.prev[i] = true; h.ok[i] = false; continue; }
    let on = false;
    if (!bs) on = i === BTN.trigger && h.sel;
    else {
      const b = bs[i];
      if (b) {
        if (i === BTN.trigger || i === BTN.grip) {
          const v = b.value || (b.pressed ? 1 : 0);
          on = h.prev[i] ? v > 0.3 : v > 0.6;
        } else on = !!b.pressed;
      }
    }
    if (!on) h.ok[i] = true;
    h.edge[i] = on && !h.prev[i];
    h.on[i] = on;
    h.prev[i] = on;
  }
}

function pulse(h, a, ms) {
  const gp = h && h.src && h.src.gamepad;
  if (!gp) return;
  try {
    const act = gp.hapticActuators && gp.hapticActuators[0];
    const v = Math.min(1, Math.max(0, a * (G.settings.haptics ?? 1)));   // the vibration-strength setting
    if (v <= 0) return;
    let p = null;
    if (act && typeof act.pulse === 'function') p = act.pulse(v, ms);
    else if (gp.vibrationActuator && typeof gp.vibrationActuator.playEffect === 'function') {
      p = gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: v, weakMagnitude: v * 0.5 });
    }
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) { /* no haptics on this controller */ }
}

// Controller vibration. kind 'gun' = only the gun hand (shots); anything else = both hands (explosions).
function rumble(a, ms, kind) {
  if (!G.isXR || !X.session) return;
  if (kind === 'gun') {
    pulse(X.gun, a, ms);
    if (X.hold) pulse(X.off, a * 0.35, ms);  // the hand on the handguard feels the kick too, softer
  } else for (const h of X.hands) pulse(h, a, ms);
}

// ---------------------------------------------------------------- laser

function makeLaser() {
  const group = new THREE.Group();
  group.name = 'xr-laser';
  group.visible = false;
  const geo = new THREE.BoxGeometry(0.002, 0.002, 1);
  geo.translate(0, 0, -0.5);                 // from the origin forward along -Z; scale.z = length
  const beam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    color: 0xff3b24, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false, fog: false,
  }));
  const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff5a3a, toneMapped: false, fog: false }));
  beam.frustumCulled = false;
  dot.frustumCulled = false;
  beam.renderOrder = 10;
  beam.layers.set(G.LAYER_VIEW);             // like the guns: not seen by the scope camera
  dot.layers.set(G.LAYER_VIEW);
  group.add(beam, dot);
  return { group, beam, dot };
}

function updateLaser(show) {
  const L = X.laser;
  if (!L) return;
  L.group.visible = show;
  if (!show) return;
  const m = G.weapons.cur.model, q = m.root.quaternion;
  // start on the gun's sight line, at the muzzle, pointing where the gun points (it turns in a two-handed hold)
  L.group.quaternion.copy(q);
  L.group.position.set(0, m.sightY, m.muzzle.position.z).applyQuaternion(q).add(HAND_OFFSET);
  L.group.updateMatrixWorld(true);
  const e = L.group.matrixWorld.elements;
  vO.set(e[12], e[13], e[14]);
  vD.set(-e[8], -e[9], -e[10]).normalize();
  const hit = G.world.raycast(vO.x, vO.y, vO.z, vD.x, vD.y, vD.z, LASER_LEN);
  const len = hit ? Math.max(0.05, hit.t) : LASER_LEN;
  L.beam.scale.z = len;
  L.dot.visible = !!hit;
  if (hit) {
    L.dot.position.set(0, 0, -len * 0.985);
    L.dot.scale.setScalar(Math.min(0.3, Math.max(0.008, len * 0.005)));
  }
}

// ---------------------------------------------------------------- stats panel (head-locked, below the view)

function makePanel() {
  const canvas = document.createElement('canvas');
  canvas.width = PW; canvas.height = PH;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
  const w = 0.26;                            // metres; about 25 degrees wide at 60 cm
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * PH / PW), mat);
  mesh.name = 'xr-panel';
  mesh.position.set(-0.08, -0.2, -0.6);     // 60 cm ahead, low and a little left
  mesh.rotation.x = -0.32;                   // tilted up to face the eye
  mesh.renderOrder = 1000;                   // drawn last, on top of everything
  mesh.frustumCulled = false;
  mesh.visible = false;
  G.camera.add(mesh);
  return { canvas, ctx, tex, mesh };
}

function rrect(c, x, y, w, h, r) {
  c.beginPath();
  if (typeof c.roundRect === 'function') c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}

const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '-');

function cell(c, i, row, label, value, color, valueRtl) {
  const rtl = isRTL(), cw = (PW - 2 * PAD) / 4;
  const x = rtl ? PW - PAD - i * cw : PAD + i * cw, y = 108 + row * 96;
  c.textAlign = rtl ? 'right' : 'left';
  c.direction = rtl ? 'rtl' : 'ltr';
  c.font = '600 24px ' + FONT;
  c.fillStyle = 'rgba(244, 234, 216, 0.55)';
  c.fillText(label, x, y, cw - 12);
  c.direction = valueRtl && rtl ? 'rtl' : 'ltr';   // numbers always left to right
  c.font = '700 40px ' + MONO;
  c.fillStyle = color || '#f4ead8';
  c.fillText(String(value), x, y + 44, cw - 12);
}

function drawPanel(force) {
  const p = X.panel;
  if (!p || (!force && !(G.isXR && X.panelOn))) return;
  const c = p.ctx, rtl = isRTL(), s = X.st, hz = X.hz || 72;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, PW, PH);
  rrect(c, 3, 3, PW - 6, PH - 6, 22);
  c.fillStyle = 'rgba(18, 14, 10, 0.84)';
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(240, 180, 90, 0.55)';
  c.stroke();
  c.textBaseline = 'alphabetic';

  // header: name on the reading side, eye resolution and layer type on the other
  c.direction = 'ltr';
  c.textAlign = rtl ? 'right' : 'left';
  c.font = '800 34px ' + FONT;
  c.fillStyle = '#f0b45a';
  c.fillText('DUNEWATCH VR', rtl ? PW - PAD : PAD, 56);
  c.textAlign = rtl ? 'left' : 'right';
  c.font = '600 24px ' + MONO;
  c.fillStyle = 'rgba(244, 234, 216, 0.6)';
  c.fillText((X.eye || '-') + ' · ' + (X.layer || (X.sim ? 'sim' : '-')), rtl ? PAD : PW - PAD, 54);

  const fpsCol = s.fps >= hz - 2 ? '#9be08a' : s.fps >= hz * 0.8 ? '#f0b45a' : '#ff7a5a';
  const worstCol = s.worstMs <= 1500 / hz ? '#f4ead8' : '#ff9a7a';
  cell(c, 0, 0, t('st.fps'), Math.round(s.fps), fpsCol);
  cell(c, 1, 0, t('st.worst'), fmt(s.worstMs) + ' ' + t('st.ms'), worstCol);
  cell(c, 2, 0, t('st.drops'), s.totalDrops);
  cell(c, 3, 0, t('st.cpu'), fmt(s.cpuMs) + ' ' + t('st.ms'));
  cell(c, 0, 1, t('st.quality'), t('q.' + G.quality), null, true);
  cell(c, 1, 1, t('st.hz'), X.hz ? Math.round(X.hz) + ' ' + t('st.hzunit') : '-', null, true);
  cell(c, 2, 1, t('st.calls'), G.lastCalls || 0);
  cell(c, 3, 1, t('st.tris'), Math.round((G.lastTris || 0) / 1000) + 'k');

  // controls: button names depend on which controller holds the gun
  const left = !!X.gun && X.gun.side === 'left';
  const n = left ? { a: 'X', b: 'Y', x: 'A', y: 'B' } : { a: 'A', b: 'B', x: 'X', y: 'Y' };
  c.direction = rtl ? 'rtl' : 'ltr';
  c.textAlign = rtl ? 'right' : 'left';
  c.font = '600 28px ' + FONT;
  c.fillStyle = 'rgba(244, 234, 216, 0.85)';
  const x0 = rtl ? PW - PAD : PAD;
  c.fillText(t('vr.controls1', n), x0, 306, PW - 2 * PAD);
  c.fillText(t('vr.controls2', n), x0, 350, PW - 2 * PAD);
  p.tex.needsUpdate = true;
}

function togglePanel() {
  X.panelOn = !X.panelOn;
  if (X.panel) X.panel.mesh.visible = X.panelOn && G.isXR;
  drawPanel();
}

// ---------------------------------------------------------------- session start / end

function setRate(hz) {
  const s = X.session;
  if (!s || typeof s.updateTargetFrameRate !== 'function') return;
  const list = s.supportedFrameRates ? Array.from(s.supportedFrameRates) : [];
  if (list.length && !list.some((v) => Math.abs(v - hz) < 0.5)) return;
  s.updateTargetFrameRate(hz).then(() => { X.hz = s.frameRate || hz; drawPanel(); log('xr-hz', { hz: X.hz }); }, () => {});
}

function onRate() { if (X.session) X.hz = X.session.frameRate || X.hz; }

function onVisibility() {
  if (!X.session) return;
  X.vis = X.session.visibilityState || 'visible';
  if (X.vis !== 'visible' && G.weaponCtl) G.weaponCtl.fireHeld = false;
  log('xr-visibility', { v: X.vis });
}

function resetStats() {
  const s = X.st;
  Object.assign(s, { skip: 10, n: 0, t: 0, worst: 0, cpu: 0, cpuMax: 0, drops: 0, fps: 0, worstMs: 0, cpuMs: 0, cpuPeak: 0,
    totalDrops: 0, frames: 0, start: performance.now() });
  Object.assign(s.L, { n: 0, t: 0, worst: 0, drops: 0, cpu: 0, cpuMax: 0 });
}

function enterXR(session) {
  try {
    X.session = session || null;
    X.sim = !session;
    X.first = !!session;
    X.vis = 'visible';
    X.eye = ''; X.layer = '';
    G.isXR = true;
    input.exitLock();
    input.clear();
    const cam = G.camera;
    cam.near = 0.05;                         // the desktop scope may have pushed the near plane out
    cam.updateProjectionMatrix();
    // The headset's floor = the deck. The direction the player faces when VR starts = toward the desert (-Z).
    G.perches.placeXR();                     // the room's centre onto the current perch's landing spot
    G.rig.rotation.set(0, 0, 0);
    G.rig.updateMatrixWorld(true);
    for (const h of X.hands) { h.prev.fill(true); h.ok.fill(false); }
    assignHands();
    resetStats();
    if (X.panel) X.panel.mesh.visible = X.panelOn;
    G.applyQuality(X.quality || G.settings.quality);
    if (session) {
      session.addEventListener('visibilitychange', onVisibility);
      session.addEventListener('frameratechange', onRate);
      X.hz = session.frameRate || 0;
      setRate(72);                            // start at 72 Hz (most headroom); X on the other hand switches to 90
    }
    setStatus('in');
    drawPanel();
  } catch (e) {
    console.error(e);
    window.__showError?.('VR: ' + (e && e.message ? e.message : e));
  }
}

// Desktop view settings that the headset overrides while it is in use.
function restoreView() {
  const r = G.renderer, cam = G.camera;
  G.perches.placeDesktop();                // rig back on the perch, feet on its landing spot
  G.rig.rotation.set(0, 0, 0);
  cam.fov = G.settings.fov;
  cam.zoom = 1;
  cam.near = 0.05;
  cam.scale.set(1, 1, 1);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
  X.quality = null;
  G.applyQuality();
  if (!r.xr.isPresenting) r.setSize(innerWidth, innerHeight);
}

function exitXR() {
  const was = G.isXR, s = X.session;
  if (s) {
    s.removeEventListener('visibilitychange', onVisibility);
    s.removeEventListener('frameratechange', onRate);
    const st = X.st, secs = (performance.now() - st.start) / 1000;
    log('xr-end', { secs: Math.round(secs), frames: st.frames, drops: st.totalDrops });
  }
  X.session = null;
  X.busy = false;
  G.isXR = false;
  try {
    if (was) {
      if (X.sim) for (const h of X.hands) if (h.src && h.src.test) { h.src = null; h.side = ''; }
      X.sim = false;
      assignHands();
      attachGuns();
      X.hold = false;
      for (const id of G.weapons?.ids || []) G.weapons.guns[id].model.root.quaternion.identity();
      if (X.laser) X.laser.group.visible = false;
      if (X.panel) X.panel.mesh.visible = false;
      if (G.weaponCtl) G.weaponCtl.fireHeld = false;
      G.perches.stopAim();
    }
    restoreView();
  } catch (e) {
    console.error(e);
  }
  if (was) { setStatus('checking'); probe(); }
}

// ---------------------------------------------------------------- per frame

// ---------------------------------------------------------------- two-handed aim
// Press the other hand's grip near the rifle's handguard to hold it with both hands, like a real rifle: the barrel
// then points from the gun hand towards the other hand and the gun hand's wrist only sets the roll. Two hands far
// apart shake much less than one wrist, so this is the steady way to aim. Let go of the grip to release.
const HOLD_NEAR = 0.15;                  // metres between the other hand and the foregrip to take hold
const HOLD_MIN = 0.1, HOLD_MAX = 0.9;    // hands closer / farther apart than this let go of the handguard
const qT = new THREE.Quaternion(), qW = new THREE.Quaternion(), qFix = new THREE.Quaternion(), mL = new THREE.Matrix4();
const vG = new THREE.Vector3(), vF = new THREE.Vector3(), vUp = new THREE.Vector3(), vFore = new THREE.Vector3();
const FWD = new THREE.Vector3(0, 0, -1);
let holdGun = null;

function release(reason) {
  if (!X.hold) return;
  X.hold = false;
  log('xr-hold', { on: false, reason });
}

function twoHand(rdt, playing) {
  const W = G.weapons, gun = X.gun, off = X.off;
  if (!W || !gun) return;
  const g = W.cur, m = g.model, root = m.root;
  if (holdGun && holdGun !== g) {                    // weapon switched: the old gun goes back to rest in the hand
    holdGun.model.root.quaternion.identity();
    release('switch');
  }
  holdGun = g;
  const offOk = playing && off && off.src && (X.sim || off.ctrl.visible);
  if (offOk) {
    off.ctrl.updateMatrixWorld(true);
    vF.copy(HAND_OFFSET).applyMatrix4(off.ctrl.matrixWorld);      // centre of the other hand's grip
    root.updateWorldMatrix(true, true);
    vG.setFromMatrixPosition(root.matrixWorld);                    // the rifle's pistol grip (gun hand)
    const span = vG.distanceTo(vF);
    if (X.hold) {
      if (!off.on[BTN.grip]) release('grip');
      else if (span < HOLD_MIN || span > HOLD_MAX) { release('span'); pulse(off, 0.2, 15); }
    } else if (off.edge[BTN.grip]) {
      vFore.copy(m.fore).applyMatrix4(m.pivot.matrixWorld);
      if (vFore.distanceTo(vF) < HOLD_NEAR) {
        X.hold = true;
        pulse(off, 0.35, 25);
        log('xr-hold', { on: true, gun: g.id });
      }
    }
  } else release('lost');
  if (X.hold) {
    gun.ctrl.getWorldQuaternion(qW);
    vUp.set(0, 1, 0).applyQuaternion(qW);                          // the gun hand's wrist sets the roll
    mL.lookAt(vG, vF, vUp);                                         // -Z from the gun hand to the other hand
    qT.setFromRotationMatrix(mL);
    // the foregrip sits a little below the barrel line: turn so that it, not the barrel axis, lies on the hand line
    qFix.setFromUnitVectors(vFore.copy(m.fore).normalize(), FWD);
    qT.multiply(qFix);
    qT.premultiply(qW.invert());                                    // world -> local to the gun hand's controller
  } else qT.identity();
  root.quaternion.slerp(qT, 1 - Math.exp(-rdt * (X.hold ? 45 : 16)));
}

function stats(rdt) {
  const s = X.st, L = s.L, hz = X.hz || 72;
  s.frames++;
  // wait for the first tracked frame: before it the headset has not reported the eye views yet
  if (X.first && G.renderer.xr.getCamera().cameras.length) { X.first = false; logStart(); }
  if (s.skip > 0) { s.skip--; return; }      // the first frames after the switch to the headset are not typical
  const c = G.cpuMs || 0, drop = rdt > 1.5 / hz;
  s.n++; s.t += rdt; s.cpu += c;
  if (rdt > s.worst) s.worst = rdt;
  if (c > s.cpuMax) s.cpuMax = c;
  if (drop) { s.drops++; s.totalDrops++; }
  L.n++; L.t += rdt; L.cpu += c;
  if (rdt > L.worst) L.worst = rdt;
  if (c > L.cpuMax) L.cpuMax = c;
  if (drop) L.drops++;
  if (s.t >= 1) {                            // the panel is redrawn (and re-uploaded to the GPU) once a second
    s.fps = s.n / s.t; s.worstMs = s.worst * 1000; s.cpuMs = s.cpu / s.n; s.cpuPeak = s.cpuMax;
    s.n = 0; s.t = 0; s.worst = 0; s.cpu = 0; s.cpuMax = 0; s.drops = 0;
    drawPanel();
  }
  if (L.t >= 10 && X.session) {
    log('xr-stats', {
      fps: +(L.n / L.t).toFixed(1), worstMs: +(L.worst * 1000).toFixed(1), drops: L.drops, cpuMs: +(L.cpu / L.n).toFixed(2),
      cpuMax: +L.cpuMax.toFixed(1), calls: G.lastCalls || 0, tris: G.lastTris || 0, quality: G.quality, hz: X.hz || null,
    });
    L.n = 0; L.t = 0; L.worst = 0; L.drops = 0; L.cpu = 0; L.cpuMax = 0;
  }
}

function logStart() {
  const r = G.renderer, s = X.session;
  if (!s) return;
  const cams = r.xr.getCamera().cameras, vp = cams[0] && cams[0].viewport;
  X.eye = vp ? vp.z + '×' + vp.w : '';
  const bl = r.xr.getBaseLayer();
  X.layer = !bl ? 'none' : 'textureWidth' in bl ? 'projection' : 'webgl';
  log('xr-start', {
    layer: X.layer, eye: vp ? [vp.z, vp.w] : null, views: cams.length, hz: s.frameRate || null,
    rates: s.supportedFrameRates ? Array.from(s.supportedFrameRates) : null, blend: s.environmentBlendMode || null,
    space: X.space, level: X.level, quality: G.quality,
  });
  drawPanel();
}

// Turning with the gun hand's thumbstick (left / right): steps of G.settings.snapAngle degrees (snap turn setting on,
// easier on the stomach) or a smooth turn at G.settings.turnSpeed degrees per second. The rig turns around the head, so the player stays where they stand.
const DEG = Math.PI / 180;
const vH = new THREE.Vector3();
let snapArmed = true;
function turn(h, rdt) {
  const ax = h.src && h.src.gamepad && h.src.gamepad.axes;
  const x = ax ? ax[2] || 0 : 0;
  let a = 0;
  if (G.settings.snapTurn) {
    if (Math.abs(x) < 0.3) snapArmed = true;
    else if (snapArmed && Math.abs(x) > 0.6) { snapArmed = false; a = -Math.sign(x) * (G.settings.snapAngle || 30) * DEG; }
  } else if (Math.abs(x) > 0.2) a = -x * (G.settings.turnSpeed || 90) * DEG * rdt;
  if (!G.settings.snapTurn) G.perches.comfort(Math.abs(x));   // smooth turning moves the view: vignette
  if (!a) return;
  const rig = G.rig;
  G.camera.getWorldPosition(vH);
  rig.rotation.y += a;
  rig.updateMatrixWorld(true);
  const after = G.camera.getWorldPosition(vO);
  rig.position.x += vH.x - after.x;
  rig.position.z += vH.z - after.z;
  rig.updateMatrixWorld(true);
}

export function update(dt, rdt) {
  if (!G.isXR) return;
  const ctl = G.weaponCtl, gun = X.gun, off = X.off, P = G.player;
  if (gun) gun.ctrl.updateMatrixWorld(true);   // this frame's hand pose for the shots fired below
  const active = X.vis === 'visible';
  for (const h of X.hands) poll(h, active);
  const playing = G.state === 'playing' && P.alive;
  if (gun && ctl) {
    ctl.fireHeld = playing && gun.on[BTN.trigger] && gun.ok[BTN.trigger];
    if (playing) {
      if (gun.edge[BTN.trigger]) ctl.firePressed = true;
      if (gun.edge[BTN.grip]) ctl.reload = true;
      if (gun.edge[BTN.a]) ctl.next = true;
      if (gun.edge[BTN.b] && G.weapons.cur.def.zooms.length > 1) { ctl.zoomCycle = true; pulse(gun, 0.25, 12); }
    }
  }
  if (off) {
    // in Arcade / Hardcore, X picks the gadget and Y is Focus (gadgets.js); elsewhere X = 72 / 90 Hz, Y = stats panel
    const gadgets = playing && G.gadgets?.enabled;
    if (off.edge[BTN.a] && !gadgets) setRate((X.hz || 72) > 80 ? 72 : 90);
    if (off.edge[BTN.b] && !gadgets) togglePanel();
  }
  twoHand(rdt, playing && active);
  // gun stick forward = aim a jump to another perch (no turning meanwhile); other stick = walk
  const aiming = playing && active && gun ? G.perches.aimXR(gun) : false;
  if (playing && gun && !aiming) turn(gun, rdt);
  if (playing && active && off) G.perches.walkXR(off, rdt);
  updateLaser(playing && active && !!gun && (X.sim || gun.ctrl.visible) && !G.vrscope?.active);
  P.pos.set(G.camera.position.x, 0, G.camera.position.z);   // feet under the head (rig space), for AI aiming
  stats(rdt);
}

export function init() {
  const r = G.renderer;
  for (let i = 0; i < 2; i++) X.hands.push(makeHand(r, i));
  X.gun = X.hands[0];
  X.laser = makeLaser();
  X.panel = makePanel();
  X.box = makeBox();
  r.xr.addEventListener('sessionstart', () => enterXR(r.xr.getSession()));
  r.xr.addEventListener('sessionend', exitXR);
  onLang(() => { drawBox(); drawPanel(); });
  drawBox();
  probe();
  if (navigator.xr && typeof navigator.xr.addEventListener === 'function') navigator.xr.addEventListener('devicechange', probe);
  G.xr = { rumble, pulse, assignHands, X };
  return G.xr;
}

// Test hooks (window.__game.xr): run the VR code paths on a desktop without a headset.
export const testApi = {
  // Without a headset the controllers have no pose; the simulation holds controller 0 where a right hand would be.
  simEnter() {
    if (G.isXR) return false;
    const c = X.hands[0].ctrl;
    c.matrix.makeTranslation(0.16, 1.32, -0.32);
    c.matrix.decompose(c.position, c.quaternion, c.scale);
    c.matrixWorldNeedsUpdate = true;
    c.visible = true;
    enterXR(null);
    return true;
  },
  simExit() {
    if (!X.sim) return false;
    exitXR();
    const c = X.hands[0].ctrl;
    c.matrix.identity();
    c.matrix.decompose(c.position, c.quaternion, c.scale);
    c.matrixWorldNeedsUpdate = true;
    c.visible = false;
    return true;
  },
  // A fake controller with an xr-standard gamepad; returns its buttons so a test can press them.
  fakePad(side = 'right') {
    const h = X.hands[side === 'left' ? 1 : 0];
    const buttons = [];
    for (let i = 0; i < NB; i++) buttons.push({ pressed: false, touched: false, value: 0 });
    h.src = { test: true, handedness: side, profiles: ['test'], gamepad: { buttons, axes: [0, 0, 0, 0], hapticActuators: [] } };
    h.side = side;
    h.prev.fill(true); h.ok.fill(false);
    assignHands();
    return buttons;
  },
  // Place a controller (rig space, metres) and turn it: yaw / pitch / roll in degrees (0 = pointing at -Z).
  pose(side, pos, yaw = 0, pitch = 0, roll = 0) {
    const c = X.hands[side === 'left' ? 1 : 0].ctrl, d = Math.PI / 180;
    c.position.fromArray(pos);
    c.rotation.set(pitch * d, yaw * d, roll * d, 'YXZ');
    c.updateMatrix();
    c.matrixWorldNeedsUpdate = true;
    c.visible = true;
    return true;
  },
  // Thumbstick axes of a fake pad: [touchpad x, touchpad y, stick x, stick y] (xr-standard).
  axes(side, a) {
    const h = X.hands[side === 'left' ? 1 : 0], gp = h.src && h.src.gamepad;
    if (!gp) return false;
    for (let i = 0; i < 4; i++) gp.axes[i] = a[i] || 0;
    return true;
  },
  status() {
    const W = G.weapons, cam = G.camera, root = W.cur.model.root, b = X.box;
    return {
      status: X.status, err: X.err, retry: X.retry, level: X.level, isXR: G.isXR, sim: X.sim,
      gunParent: root.parent ? root.parent.name || root.parent.type : null, gunVisible: root.visible, gun: W.cur.id,
      laser: X.laser.group.visible, laserLen: +X.laser.beam.scale.z.toFixed(2), panel: X.panel.mesh.visible, panelOn: X.panelOn,
      quality: G.quality, sessionQuality: X.quality, fov: cam.fov, near: cam.near, aspect: +cam.aspect.toFixed(3),
      rig: G.rig.position.toArray(), gunHand: X.gun ? X.gun.side || X.gun.i : null, offHand: X.off ? X.off.side : null,
      hold: X.hold, scope: !!G.vrscope?.active, scopeLight: G.vrscope ? +G.vrscope.light.toFixed(2) : null, zoom: W.cur.def.zooms[W.cur.zoomIdx],
      box: b ? { dir: b.root.dir, btn: b.btn.textContent, disabled: b.btn.disabled, status: b.st.textContent, lang: b.lb.textContent } : null,
    };
  },
  // The stats panel as a PNG data URL, optionally drawn in another language (not saved).
  panel(l) {
    const prev = lang();
    if (l && l !== prev) setLang(l, false);
    drawPanel(true);
    const url = X.panel.canvas.toDataURL('image/png');
    if (l && l !== prev) setLang(prev, false);
    return url;
  },
};
