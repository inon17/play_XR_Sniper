// Menus: main menu, pause, results and settings.
//   Desktop: a DOM overlay (#menu) with buttons; game.js handles the keys (Enter / Esc / P).
//   VR: a canvas panel that floats in the world in front of the player. Thumbstick up/down chooses, trigger selects.
//   VR while playing: a small head-locked strip at the top of the view (health, score, ammo, objective, messages).
//   VR buttons: off-hand thumbstick press = pause; off-hand trigger in the range = start the 2-minute challenge.
import { THREE } from './three.js';
import { G, saveSettings } from './core.js';
import { t, onLang, setLang, lang, isRTL, dir } from './i18n.js';

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace';
const MODES = ['range', 'arcade', 'hardcore'];
const QUALITIES = ['auto', 'low', 'medium', 'high'];
const BTN_TRIGGER = 0, BTN_STICK = 3;
const sfx = (n) => G.audio?.sfx?.(n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Math.round(n || 0).toLocaleString('en-US');

const M = {
  root: null, card: null, key: '', screen: '', back: 'main',
  // VR
  panel: null, strip: null, sel: 0, items: [], stickArmed: true, vrKey: '', stripSig: '', stripT: 0,
  toast: null, lastFeed: null, lastObj: '',
};

// ---------------------------------------------------------------- results helper

function results() { return G.game?.GM?.results || null; }

function statRows(res) {
  const st = res.stats || {}, rows = [];
  if (res.mode !== 'range') rows.push([t('res.wave'), String(res.wave || 0)]);
  rows.push([t('res.kills'), String(st.kills || 0)]);
  rows.push([t('res.accuracy'), Math.round((res.accuracy || 0) * 100) + '%']);
  rows.push([t('res.heads'), String(st.heads || 0)]);
  rows.push([t('res.longest'), Math.round(st.longest || 0) + ' ' + t('u.m')]);
  rows.push([t('res.chain'), String(st.bestChain || 0)]);
  return rows;
}

// ---------------------------------------------------------------- desktop overlay

function bestOf(m) { return G.score?.best?.[m] || 0; }

function htmlMain() {
  const modes = MODES.map((m) => `
    <button class="m-mode" data-act="start:${m}">
      <b>${esc(t('mode.' + m))}</b>
      <span>${esc(t('mode.' + m + '.desc'))}</span>
      <small>${esc(t('menu.best', { n: num(bestOf(m)) }))}</small>
    </button>`).join('');
  return `
    <h1>DUNEWATCH</h1>
    <p class="m-sub">${esc(t('boot.sub'))}</p>
    <div class="m-modes">${modes}</div>
    <div class="m-row"><button data-act="settings">${esc(t('menu.settings'))}</button></div>
    <div class="m-help">
      <h3>${esc(t('help.title'))}</h3>
      <p>${keycaps(t('help.desktop'))}</p>
      <p>${keycaps(t('help.gadgets'))}</p>
      <p>${esc(t('help.vr'))}</p>
    </div>`;
}

function htmlPause() {
  return `
    <h2>${esc(t('pause.title'))}</h2>
    <p class="m-sub">${esc(t('mode.' + (G.mode || 'range')))}</p>
    <div class="m-col">
      <button class="m-primary" data-act="resume">${esc(t('pause.resume'))} <kbd>Enter</kbd></button>
      <button data-act="restart">${esc(t('menu.restart'))}</button>
      <button data-act="settings">${esc(t('menu.settings'))}</button>
      <button data-act="menu">${esc(t('menu.main'))}</button>
    </div>`;
}

function htmlOver() {
  const res = results() || { score: 0, best: 0, stats: {}, mode: G.mode };
  const rows = statRows(res).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  return `
    <h2>${esc(t('res.title'))}</h2>
    <p class="m-sub">${esc(t('mode.' + (res.mode || 'arcade')))}</p>
    <div class="m-score"><b>${num(res.score)}</b>${res.newBest ? `<span class="m-new">${esc(t('res.newbest'))}</span>` : `<span>${esc(t('menu.best', { n: num(res.best) }))}</span>`}</div>
    <div class="m-stats">${rows}</div>
    <div class="m-col">
      <button class="m-primary" data-act="restart" data-wait="1">${esc(t('menu.restart'))} <kbd>Enter</kbd></button>
      <button data-act="menu" data-wait="1">${esc(t('menu.main'))} <kbd>Esc</kbd></button>
    </div>`;
}

function htmlSettings() {
  const s = G.settings;
  const opt = (v, cur, label) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const range = (k, min, max, step, val) =>
    `<input type="range" data-set="${k}" min="${min}" max="${max}" step="${step}" value="${val}"><output>${fmtSetting(k, val)}</output>`;
  const check = (k) => `<input type="checkbox" data-set="${k}"${s[k] ? ' checked' : ''}>`;
  const row = (label, ctl) => `<label class="m-set"><span>${esc(label)}</span><span class="m-ctl">${ctl}</span></label>`;
  return `
    <h2>${esc(t('menu.settings'))}</h2>
    <div class="m-sets">
      ${row(t('set.lang'), `<select data-set="lang">${opt('auto', s.lang, t('set.auto'))}${opt('en', s.lang, 'English')}${opt('he', s.lang, 'עברית')}</select>`)}
      ${row(t('set.quality'), `<select data-set="quality">${QUALITIES.map((q) => opt(q, s.quality, t(q === 'auto' ? 'set.auto' : 'q.' + q))).join('')}</select>`)}
      ${row(t('set.volume'), range('volume', 0, 1, 0.05, s.volume))}
      ${row(t('set.sens'), range('sens', 0.3, 3, 0.05, s.sens))}
      ${row(t('set.fov'), range('fov', 55, 95, 1, s.fov))}
      ${row(t('set.invertY'), check('invertY'))}
      ${row(t('set.scopeToggle'), check('scopeToggle'))}
      ${row(t('set.showFps'), check('showFps'))}
      ${row(t('set.leftHanded'), check('leftHanded'))}
      ${row(t('set.snapTurn'), check('snapTurn'))}
    </div>
    <div class="m-col"><button class="m-primary" data-act="back">${esc(t('menu.back'))}</button></div>`;
}

function fmtSetting(k, v) {
  v = +v;
  if (k === 'volume') return Math.round(v * 100) + '%';
  if (k === 'sens') return v.toFixed(2) + '×';
  if (k === 'fov') return Math.round(v) + '°';
  return String(v);
}

// "[Key] text" -> key caps (same style as the HUD hints)
function keycaps(s) { return esc(s).replace(/\[([^\]]+)\]/g, '<kbd>$1</kbd>'); }

function render() {
  const sc = M.screen;
  M.card.innerHTML = sc === 'main' ? htmlMain() : sc === 'pause' ? htmlPause() : sc === 'over' ? htmlOver() : htmlSettings();
  M.card.dataset.screen = sc;
  M.root.dir = dir();
  waitButtons();
}

// Results buttons stay disabled for the first moments, so a click or key meant for the game does not restart it.
function waitButtons() {
  const wait = G.state === 'over' && !G.game?.canRestart;
  for (const b of M.card.querySelectorAll('[data-wait]')) b.disabled = wait;
}

function screenFor(state) {
  if (state === 'menu') return 'main';
  if (state === 'paused') return 'pause';
  if (state === 'over') return 'over';
  return '';
}

function applySetting(k, v) {
  const s = G.settings;
  if (k === 'lang') { setLang(v); return; }                 // saves and redraws everything itself
  s[k] = v;
  saveSettings(s);
  if (k === 'quality') G.applyQuality(v);
  else if (k === 'volume') G.audio?.setVolume?.(v);
  else if (k === 'fov' && !G.isXR) { G.camera.fov = v; G.camera.updateProjectionMatrix(); }
}

function onClick(e) {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled) return;
  G.audio?.unlock?.();
  const [act, arg] = b.dataset.act.split(':');
  const game = G.game;
  if (act === 'back') sfx('uiBack'); else sfx('ui');
  if (act === 'start') game.start(arg);
  else if (act === 'resume') game.resume();
  else if (act === 'restart') game.restart();
  else if (act === 'menu') game.toMenu();
  else if (act === 'settings') { M.back = M.screen; M.screen = 'settings'; render(); }
  else if (act === 'back') { M.screen = M.back || screenFor(G.state) || 'main'; render(); }
}

function onInput(e) {
  const el = e.target, k = el.dataset && el.dataset.set;
  if (!k) return;
  let v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
  if (el.type === 'range' && el.nextElementSibling) el.nextElementSibling.textContent = fmtSetting(k, v);
  applySetting(k, v);
}

function updateDom() {
  const show = !G.isXR && (G.state === 'menu' || G.state === 'paused' || G.state === 'over');
  if (M.root.hidden === show) M.root.hidden = !show;
  if (!show) { M.key = ''; return; }
  const key = G.state + '|' + lang();
  if (key !== M.key) {
    M.key = key;
    // a state change replaces the settings screen (e.g. Enter resumed the game, or the game ended)
    M.screen = screenFor(G.state);
    render();
  }
  if (M.screen === 'over') waitButtons();
}

// ---------------------------------------------------------------- VR: shared canvas helpers

function makeCanvasPlane(w, h, metresW, parent) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(metresW, metresW * h / w), mat);
  mesh.renderOrder = 1001;
  mesh.frustumCulled = false;
  mesh.visible = false;
  parent.add(mesh);
  return { canvas, ctx, tex, mesh, w, h };
}

function rrect(c, x, y, w, h, r) {
  c.beginPath();
  if (typeof c.roundRect === 'function') c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}

function box(c, w, h) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  rrect(c, 3, 3, w - 6, h - 6, 24);
  c.fillStyle = 'rgba(18, 14, 10, 0.88)';
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(240, 180, 90, 0.6)';
  c.stroke();
  c.textBaseline = 'alphabetic';
}

// Text on the reading side of the panel (right in Hebrew).
function text(c, s, y, w, pad, font, color, center) {
  const rtl = isRTL();
  c.font = font;
  c.fillStyle = color;
  c.direction = rtl ? 'rtl' : 'ltr';
  c.textAlign = center ? 'center' : rtl ? 'right' : 'left';
  c.fillText(s, center ? w / 2 : rtl ? w - pad : pad, y, w - 2 * pad);
}

// ---------------------------------------------------------------- VR: world menu panel

const PW = 1024, PH = 760, PP = 56;

function vrItems() {
  const s = G.state;
  if (s === 'menu') {
    return [
      ...MODES.map((m) => ({ id: 'start:' + m, label: t('mode.' + m), sub: t('menu.best', { n: num(bestOf(m)) }) })),
      { id: 'lang', label: t('set.lang') + ': ' + (lang() === 'he' ? 'עברית' : 'English') },
    ];
  }
  if (s === 'paused') return [{ id: 'resume', label: t('pause.resume') }, { id: 'restart', label: t('menu.restart') }, { id: 'menu', label: t('menu.main') }];
  if (s === 'over') return [{ id: 'restart', label: t('menu.restart') }, { id: 'menu', label: t('menu.main') }];
  return [];
}

function drawVrPanel() {
  const p = M.panel, c = p.ctx, s = G.state;
  box(c, PW, PH);
  let y = 92;
  if (s === 'menu') {
    text(c, 'DUNEWATCH', y, PW, PP, '800 64px ' + FONT, '#f0b45a', true);
    y += 48;
    text(c, t('boot.sub'), y, PW, PP, '500 30px ' + FONT, 'rgba(244,234,216,0.7)', true);
    y += 40;
  } else if (s === 'paused') {
    text(c, t('pause.title'), y, PW, PP, '800 60px ' + FONT, '#f0b45a', true);
    y += 60;
  } else if (s === 'over') {
    const res = results() || { score: 0, best: 0, stats: {}, mode: G.mode };
    text(c, t('res.title'), y, PW, PP, '800 54px ' + FONT, '#f0b45a', true);
    y += 70;
    c.direction = 'ltr';
    text(c, num(res.score), y, PW, PP, '800 64px ' + MONO, '#f4ead8', true);
    y += 44;
    text(c, res.newBest ? t('res.newbest') : t('menu.best', { n: num(res.best) }), y, PW, PP, '700 28px ' + FONT, res.newBest ? '#ffc94a' : 'rgba(244,234,216,0.65)', true);
    y += 46;
    const rows = statRows(res);
    const line = rows.map(([k, v]) => k + ' ' + v).join('   ·   ');
    text(c, line, y, PW, PP, '500 26px ' + FONT, 'rgba(244,234,216,0.85)', true);
    y += 26;
  }
  // items
  const items = M.items, ih = 74, gap = 12, total = items.length * ih + (items.length - 1) * gap;
  let iy = Math.max(y + 30, Math.min(PH - 100 - total, y + 40));
  const waiting = s === 'over' && !G.game?.canRestart;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], on = i === M.sel;
    rrect(c, PP, iy, PW - 2 * PP, ih, 16);
    c.fillStyle = on ? (waiting ? 'rgba(240,180,90,0.35)' : '#f0b45a') : 'rgba(255,255,255,0.06)';
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = on ? '#f0b45a' : 'rgba(240,180,90,0.3)';
    c.stroke();
    const col = on && !waiting ? '#1a140d' : '#f4ead8';
    text(c, it.label, iy + 48, PW, PP + 28, '700 36px ' + FONT, col, false);
    if (it.sub) {
      const rtl = isRTL();
      c.font = '600 24px ' + FONT;
      c.direction = rtl ? 'rtl' : 'ltr';
      c.textAlign = rtl ? 'left' : 'right';
      c.fillStyle = on && !waiting ? 'rgba(26,20,13,0.75)' : 'rgba(244,234,216,0.6)';
      c.fillText(it.sub, rtl ? PP + 28 : PW - PP - 28, iy + 46);
    }
    iy += ih + gap;
  }
  text(c, t('vr.menuhint'), PH - 36, PW, PP, '500 24px ' + FONT, 'rgba(244,234,216,0.55)', true);
  p.tex.needsUpdate = true;
}

// Put the panel 1.8 m in front of where the player looks now, level, facing them.
const _p = new THREE.Vector3(), _d = new THREE.Vector3();
function placeVrPanel() {
  const cam = G.camera, m = M.panel.mesh;
  cam.updateMatrixWorld(true);
  cam.getWorldPosition(_p);
  cam.getWorldDirection(_d);
  _d.y = 0;
  if (_d.lengthSq() < 1e-4) _d.set(0, 0, -1);
  _d.normalize();
  m.position.set(_p.x + _d.x * 1.8, _p.y - 0.1, _p.z + _d.z * 1.8);
  m.lookAt(_p.x, _p.y - 0.1, _p.z);
}

function stickY() {
  let best = 0;
  for (const h of G.xr?.X?.hands || []) {
    const ax = h.src && h.src.gamepad && h.src.gamepad.axes;
    if (!ax) continue;
    const v = ax.length >= 4 ? ax[3] : ax.length >= 2 ? ax[1] : 0;
    if (Math.abs(v) > Math.abs(best)) best = v;
  }
  return best;
}

// After a menu choice the trigger is still down: make the weapon wait for a release.
function holdTriggers() { for (const h of G.xr?.X?.hands || []) h.ok[BTN_TRIGGER] = false; }

function vrChoose(id) {
  const game = G.game;
  const [act, arg] = id.split(':');
  sfx('ui');
  G.xr?.rumble?.(0.4, 25);
  holdTriggers();
  if (act === 'start') game.start(arg);
  else if (act === 'resume') game.resume();
  else if (act === 'restart') game.restart();
  else if (act === 'menu') game.toMenu();
  else if (act === 'lang') setLang(lang() === 'he' ? 'en' : 'he');
}

function updateVrMenu() {
  const X = G.xr?.X, p = M.panel;
  const show = G.isXR && (G.state === 'menu' || G.state === 'paused' || G.state === 'over');
  if (!show) { if (p.mesh.visible) p.mesh.visible = false; M.vrKey = ''; return; }
  const key = G.state + '|' + lang();
  if (key !== M.vrKey) {
    const fresh = !M.vrKey || M.vrKey.split('|')[0] !== G.state;
    M.vrKey = key;
    M.items = vrItems();
    if (fresh) { M.sel = 0; placeVrPanel(); }
    M.sel = Math.min(M.sel, M.items.length - 1);
    p.mesh.visible = true;
    drawVrPanel();
  }
  // thumbstick: one step per push
  const y = stickY();
  if (M.stickArmed && Math.abs(y) > 0.6) {
    M.stickArmed = false;
    M.sel = (M.sel + (y > 0 ? 1 : -1) + M.items.length) % M.items.length;
    sfx('ui');
    drawVrPanel();
  } else if (Math.abs(y) < 0.3) M.stickArmed = true;
  // the results panel greys the highlight until the restart grace time is over
  if (G.state === 'over') {
    const ok = !!G.game?.canRestart;
    if (ok !== M.overOk) { M.overOk = ok; drawVrPanel(); }
  }
  // trigger on either hand selects
  if (!X) return;
  for (const h of X.hands) {
    if (!h.edge[BTN_TRIGGER]) continue;
    if (G.state === 'over' && !G.game?.canRestart) return;
    const it = M.items[M.sel];
    if (it) vrChoose(it.id);
    return;
  }
}

// ---------------------------------------------------------------- VR: head-locked strip and messages

const SW = 1024, SH = 220;

function toast(title, sub = '', sec = 3) { M.toast = { title: String(title), sub: String(sub || ''), until: G.rtime + sec }; M.stripSig = ''; }

function drawStrip(sig) {
  const s = M.strip, c = s.ctx, P = G.player, S = G.score, W = G.weapons;
  box(c, SW, SH);
  const rtl = isRTL(), pad = 34;
  // row 1: health bar (reading side), score in the middle, ammo on the far side
  const hpF = Math.max(0, Math.min(1, P.hp / P.maxHp));
  const bx = rtl ? SW - pad - 260 : pad, by = 26;
  rrect(c, bx, by, 260, 22, 11); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fill();
  rrect(c, rtl ? bx + 260 * (1 - hpF) : bx, by, Math.max(6, 260 * hpF), 22, 11);
  c.fillStyle = hpF < 0.35 ? '#ff6a4a' : '#9be08a'; c.fill();
  c.font = '700 26px ' + MONO; c.fillStyle = '#f4ead8'; c.direction = 'ltr';
  c.textAlign = rtl ? 'right' : 'left';
  c.fillText(t('hud.health') + ' ' + Math.ceil(P.hp), rtl ? SW - pad : pad, 82);
  c.textAlign = 'center';
  c.font = '800 44px ' + MONO;
  c.fillText(num(S?.score) + (S && S.mult > 1 ? '  ×' + S.mult.toFixed(1) : ''), SW / 2, 64);
  if (W && W.cur) {
    const g = W.cur;
    c.textAlign = rtl ? 'left' : 'right';
    c.font = '700 34px ' + MONO;
    c.fillStyle = g.ammo === 0 ? '#ff7a5a' : '#f4ead8';
    c.fillText(g.ammo + ' / ' + (W.infinite ? '∞' : g.reserve), rtl ? pad : SW - pad, 52);
    c.font = '600 22px ' + FONT;
    c.fillStyle = 'rgba(244,234,216,0.6)';
    c.fillText(g.def.name, rtl ? pad : SW - pad, 82);
  }
  // rows 2-3: a message, or the objective and the last feed line
  const T = M.toast && G.rtime < M.toast.until ? M.toast : null;
  if (T) {
    text(c, T.title, 146, SW, pad, '800 46px ' + FONT, '#f0b45a', true);
    if (T.sub) text(c, T.sub, 192, SW, pad, '500 28px ' + FONT, 'rgba(244,234,216,0.85)', true);
  } else {
    if (M.lastObj) text(c, M.lastObj, 140, SW, pad, '700 30px ' + FONT, '#f4ead8', true);
    const f = M.lastFeed && G.rtime - M.lastFeed.t < 3.5 ? M.lastFeed.s : '';
    if (f) text(c, f, 188, SW, pad, '600 26px ' + FONT, '#ffc94a', true);
  }
  const F = G.focus;
  if (F) {
    c.direction = 'ltr';
    c.textAlign = rtl ? 'right' : 'left';
    c.font = '600 22px ' + FONT;
    c.fillStyle = F.active ? '#7fd4ff' : F.meter >= 1 ? '#ffc94a' : 'rgba(244,234,216,0.55)';
    c.fillText(t('hud.focus') + ' ' + (F.active ? t('hud.on') : Math.floor(F.meter * 100) + '%'), rtl ? SW - pad : pad, 112);
  }
  // gadget charges under the score; the selected one (X on the left hand picks it) is lit
  const Gd = G.gadgets;
  if (Gd?.enabled) {
    c.direction = 'ltr';
    c.font = '600 22px ' + FONT;
    const parts = Gd.TYPES.map((k) => ({ k, s: t('gad.' + k) + ' ' + Gd.counts[k] }));
    const gap = 26, w = parts.reduce((a, p) => a + c.measureText(p.s).width, 0) + gap * (parts.length - 1);
    let x = (SW - w) / 2;
    c.textAlign = 'left';
    for (const p of (rtl ? parts.reverse() : parts)) {
      c.fillStyle = p.k === Gd.sel ? '#ffc94a' : Gd.counts[p.k] ? 'rgba(244,234,216,0.8)' : 'rgba(244,234,216,0.3)';
      c.fillText(p.s, x, 104);
      x += c.measureText(p.s).width + gap;
    }
  }
  s.tex.needsUpdate = true;
  M.stripSig = sig;
}

function updateStrip(rdt) {
  const s = M.strip, show = G.isXR && G.state === 'playing';
  if (s.mesh.visible !== show) { s.mesh.visible = show; M.stripSig = ''; }
  if (!show) return;
  M.stripT -= rdt;
  if (M.stripT > 0) return;
  M.stripT = 0.1;                     // at most 10 redraws a second, and only when something changed
  const P = G.player, S = G.score, W = G.weapons, g = W?.cur, F = G.focus;
  const T = M.toast && G.rtime < M.toast.until ? M.toast.title + M.toast.sub : '';
  const f = M.lastFeed && G.rtime - M.lastFeed.t < 3.5 ? M.lastFeed.s : '';
  const sig = [Math.ceil(P.hp), S?.score, S?.mult, g?.id, g?.ammo, g?.reserve, T, M.lastObj, f, F ? (F.active ? 'on' : Math.floor(F.meter * 20)) : '',
    G.gadgets?.enabled ? G.gadgets.sel + G.gadgets.TYPES.map((k) => G.gadgets.counts[k]).join('') : '', lang()].join('|');
  if (sig !== M.stripSig) drawStrip(sig);
}

// VR buttons that act during play
function updateVrPlay() {
  const X = G.xr?.X;
  if (!G.isXR || !X || G.state !== 'playing') return;
  // the Quest system menu (or taking the headset off) hides the session: pause
  if (X.vis && X.vis !== 'visible') { G.game.pause(); return; }
  const off = X.off;
  if (off && off.edge[BTN_STICK]) { G.game.pause(); sfx('ui'); return; }
  if (off && off.edge[BTN_TRIGGER] && G.mode === 'range' && G.range?.mode === 'free') G.range.startChallenge();
}

// ---------------------------------------------------------------- per frame / init

export function update(dt, rdt) {
  updateVrPlay();
  updateDom();
  updateVrMenu();
  updateStrip(rdt);
}

export function init() {
  M.root = document.createElement('div');
  M.root.id = 'menu';
  M.root.hidden = true;
  M.card = document.createElement('div');
  M.card.className = 'm-card';
  M.root.appendChild(M.card);
  document.getElementById('ui').appendChild(M.root);
  M.root.addEventListener('click', onClick);
  M.root.addEventListener('input', onInput);
  M.root.addEventListener('change', onInput);

  M.panel = makeCanvasPlane(PW, PH, 1.3, G.scene);
  M.panel.mesh.name = 'vr-menu';
  M.strip = makeCanvasPlane(SW, SH, 0.34, G.camera);
  M.strip.mesh.name = 'vr-strip';
  M.strip.mesh.position.set(0, 0.16, -0.62);     // top of the view, 62 cm ahead
  M.strip.mesh.rotation.x = 0.22;                 // tilted down to face the eye

  // The VR strip mirrors the desktop HUD's objective line and feed.
  const hud = G.hud;
  if (hud) {
    const obj = hud.objective, feed = hud.feed;
    hud.objective = (s) => { M.lastObj = s || ''; obj(s); };
    hud.feed = (s, cls) => { M.lastFeed = { s: String(s), t: G.rtime }; feed(s, cls); };
  }
  if (G.xr) G.xr.toast = toast;
  else G.xr = { toast };

  // redraw in the new language (the VR panel keeps its place and the highlighted item)
  onLang(() => { M.key = ''; if (M.vrKey) M.vrKey = M.vrKey.split('|')[0] + '|'; M.stripSig = ''; });
  G.menu = { M, toast, render };
  return G.menu;
}
