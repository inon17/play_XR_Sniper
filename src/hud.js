// Desktop HUD (DOM layer over the 3D view): crosshair, hitmarker, damage direction, health and Focus,
// weapon panel, score and combo, feed, centre messages and control hints.
// In VR this layer is hidden (the 3D HUD in xr.js takes over). Every value is written to the DOM only when
// it changes, so the HUD costs next to nothing per frame.
// API: G.hud = { hitmarker(o), damage(from, dmg), message(title, sub, sec), feed(text, cls), hint(text, sec), objective(text) }
import { G } from './core.js';
import { t, applyDom, onLang } from './i18n.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const SLOT = { sniper: 'LR-9', marksman: 'DMR', smg: 'SMG' };
const KIND = (k) => t('kind.' + k);      // BOLT / SEMI / AUTO in the current language
const DMG_LIFE = 1.4;
const ARC = '<svg viewBox="-50 -50 100 100" aria-hidden="true"><path d="M -15 -43.5 A 46 46 0 0 1 15 -43.5"/></svg>';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let root, vh = innerHeight;
const el = {}, cache = {};
const setText = (k, v) => { if (cache[k] !== v) { cache[k] = v; el[k].textContent = v; } };
const setHTML = (k, v) => { if (cache['h:' + k] !== v) { cache['h:' + k] = v; el[k].innerHTML = v; } };
const setStyle = (k, p, v) => { const c = k + '.' + p; if (cache[c] !== v) { cache[c] = v; el[k].style[p] = v; } };
const setVar = (k, p, v) => { const c = k + '-' + p; if (cache[c] !== v) { cache[c] = v; el[k].style.setProperty(p, v); } };
const setClass = (k, cls, on) => { const c = k + '?' + cls; if (cache[c] !== on) { cache[c] = on; el[k].classList.toggle(cls, on); } };
const setHidden = (k, h) => { const c = k + '!'; if (cache[c] !== h) { cache[c] = h; el[k].hidden = h; } };

const dmg = [];          // damage direction arcs: { svg, x, z, age, k }
let hurt = 0, msgUntil = 0, hintUntil = 0, roundsGun = null, roundsAmmo = -1;

// ---- API ----
function hitmarker(o) {
  const cls = o.kill ? 'kill' : o.armor ? 'armor' : (o.part === 'head' || o.bull) ? 'head' : 'body';
  el.hm.className = 'hm ' + cls;
  el.hm.animate([
    { opacity: 1, transform: 'scale(1.55)' }, { opacity: 1, transform: 'scale(1)', offset: 0.2 }, { opacity: 0, transform: 'scale(1.05)' },
  ], { duration: o.kill ? 480 : 340, easing: 'ease-out' });
  if (o.label) {
    const s = el.hml;
    s.textContent = o.label;
    s.className = cls;
    s.animate([
      { opacity: 0, transform: 'translateY(6px) scale(.92)' }, { opacity: 1, transform: 'none', offset: 0.12 },
      { opacity: 1, transform: 'none', offset: 0.7 }, { opacity: 0, transform: 'translateY(-5px)' },
    ], { duration: 1000, easing: 'ease-out' });
  }
}

// Something hurt the player. from = world position of the attacker (or null): shows a red arc pointing at it.
function damage(from, amount = 10) {
  hurt = Math.min(1, hurt + 0.3 + amount / 60);
  if (!from) return;
  let d = dmg[0];
  for (const x of dmg) if (x.age > d.age) d = x;
  d.x = from.x; d.z = from.z; d.age = 0; d.k = clamp(0.45 + amount / 40, 0.45, 1);
}

function message(title, sub = '', sec = 2.5) {
  setText('mt', title || '');
  setText('ms', sub || '');
  setClass('msg', 'show', !!title);
  msgUntil = sec > 0 ? G.rtime + sec : Infinity;
}

function feed(text, cls = '') {
  const d = document.createElement('div');
  d.textContent = text;
  if (cls) d.className = cls;
  el.feed.appendChild(d);
  while (el.feed.children.length > 5) el.feed.firstElementChild.remove();
  setTimeout(() => d.remove(), 2800);
}

// Control hint at the bottom. [Key] becomes a key cap: hint('[R] reload')
function hint(text, sec = 6) {
  if (!text) { setClass('hint', 'show', false); hintUntil = 0; return; }
  setHTML('hint', esc(text).replace(/\[([^\]]+)\]/g, '<kbd>$1</kbd>'));
  setClass('hint', 'show', true);
  hintUntil = sec > 0 ? G.rtime + sec : Infinity;
}

function objective(text) { setText('obj', text || ''); }

// ---- per frame ----
function crosshair(W, d) {
  const switching = W.state === 'switchOut' || W.state === 'switchIn';
  let op = switching || W.scoped ? 0 : clamp(1 - W.ads * 1.2, 0, 1);
  if (W.state === 'reload') op *= 0.4;
  setStyle('xh', 'opacity', op.toFixed(2));
  if (op > 0) {
    // the four ticks sit on the edge of the current spread cone
    const px = W.spread * (vh / 2) / Math.tan(G.camera.fov * Math.PI / 360);
    setVar('xh', '--gap', (Math.round(Math.max(3, px) * 2) / 2) + 'px');
  }
  setClass('rdot', 'on', d.kind === 'auto' && W.ads > 0.8 && !switching);
}

function weaponPanel(W) {
  const g = W.cur, d = g.def;
  if (roundsGun !== g) {
    roundsGun = g; roundsAmmo = -1;
    setHTML('wname', esc(d.name) + '<span>' + esc(KIND(d.kind)) + '</span>');
    el.rounds.innerHTML = '<i></i>'.repeat(d.mag);
    el.rounds.classList.toggle('thin', d.mag > 12);
    for (const s of el.slots.children) s.classList.toggle('on', s.dataset.id === g.id);
  }
  if (roundsAmmo !== g.ammo) {
    roundsAmmo = g.ammo;
    const r = el.rounds.children;
    for (let i = 0; i < r.length; i++) r[i].classList.toggle('e', i >= g.ammo);
  }
  setText('mag', String(g.ammo));
  setText('res', '/ ' + (W.infinite ? '∞' : g.reserve));
  setClass('ammo', 'empty', g.ammo === 0);
  const rl = W.state === 'reload';
  setClass('rl', 'on', rl);
  if (rl) setStyle('rlf', 'transform', 'scaleX(' + clamp(W.t / W.dur, 0, 1).toFixed(3) + ')');
}

function meters(P) {
  const f = clamp(P.hp / P.maxHp, 0, 1);
  setStyle('hpf', 'transform', 'scaleX(' + f.toFixed(3) + ')');
  setText('hpv', String(Math.ceil(P.hp)));
  setClass('hp', 'low', f < 0.35);
  const F = G.focus;
  setHidden('fo', !F);
  if (F) {
    setStyle('fof', 'transform', 'scaleX(' + clamp(F.meter, 0, 1).toFixed(3) + ')');
    const ready = !F.active && F.meter >= 1;
    setText('fov', F.active ? t('hud.on') : ready ? (F.key || 'F') : Math.floor(F.meter * 100) + '%');
    setClass('fo', 'ready', ready);
    setClass('fo', 'active', !!F.active);
  }
  // gadget charges: [G] 3  [E] 1  [V] 2 (the one being aimed is lit)
  const Gd = G.gadgets, on = !!Gd?.enabled;
  setHidden('gad', !on);
  if (on) {
    const c = Gd.counts, a = Gd.aiming?.type || '';
    setHTML('gad', Gd.TYPES.map((k) => '<span class="' + (a === k ? 'aim' : c[k] ? '' : 'out') + '"><kbd>' + ({ frag: 'G', emp: 'E', decoy: 'V' })[k] + '</kbd>' + esc(t('gad.' + k)) + ' <b>' + c[k] + '</b></span>').join(''));
  }
  // red vignette: pulses when health is low, flashes when hit
  const low = clamp((0.4 - f) / 0.4, 0, 1) * (0.6 + 0.15 * Math.sin(G.rtime * 6));
  setStyle('vig', 'opacity', Math.max(low, hurt * 0.85).toFixed(2));
}

function scoreLine() {
  const S = G.score;
  if (!S) return;
  setText('score', S.score.toLocaleString('en-US'));
  setClass('combo', 'on', S.mult > 1);
  if (S.mult > 1) setText('combo', '×' + S.mult.toFixed(1));
  const on = S.chainT > 0;
  setClass('cbar', 'on', on);
  if (on) setStyle('cfill', 'transform', 'scaleX(' + (S.chainT / S.CHAIN_TIME).toFixed(3) + ')');
}

function damageArcs(P, rdt) {
  const f = P.forward, face = Math.atan2(f.x, -f.z);
  for (const d of dmg) {
    if (d.age >= DMG_LIFE) continue;
    d.age += rdt;
    const a = Math.atan2(d.x - P.head.x, -(d.z - P.head.z)) - face;
    const op = d.age >= DMG_LIFE ? 0 : d.k * (1 - d.age / DMG_LIFE) ** 1.5;
    d.svg.style.opacity = op.toFixed(2);
    d.svg.style.transform = 'rotate(' + a.toFixed(3) + 'rad)';
  }
}

export function update(dt, rdt) {
  const vis = !G.isXR && (G.state === 'playing' || G.state === 'paused');
  setHidden('root', !vis);
  if (!vis) return;
  const W = G.weapons, P = G.player;
  hurt = Math.max(0, hurt - rdt * 1.6);
  setClass('root', 'scoped', !!W.scoped);
  crosshair(W, W.cur.def);
  weaponPanel(W);
  meters(P);
  scoreLine();
  damageArcs(P, rdt);
  if (msgUntil && G.rtime > msgUntil) { msgUntil = 0; setClass('msg', 'show', false); }
  if (hintUntil && G.rtime > hintUntil) { hintUntil = 0; setClass('hint', 'show', false); }
}

export function init() {
  root = document.createElement('div');
  root.id = 'hud';
  root.style.pointerEvents = 'none';
  root.hidden = true;
  const slots = G.weapons.ids.map((id, i) => '<div data-id="' + id + '"><b>' + (i + 1) + '</b>' + (SLOT[id] || id) + '</div>').join('');
  root.innerHTML = `
    <div class="vig" data-k="vig"></div>
    <div class="dmg" data-k="dmg">${ARC.repeat(4)}</div>
    <div class="xh" data-k="xh"><i></i><i></i><i></i><i></i><b></b></div>
    <div class="rdot" data-k="rdot"></div>
    <div class="hm" data-k="hm"><i></i><i></i><i></i><i></i></div>
    <div class="hml"><span data-k="hml"></span></div>
    <div class="hud-top">
      <div class="score"><b data-k="score">0</b><span class="combo" data-k="combo"></span></div>
      <div class="cbar" data-k="cbar"><span data-k="cfill"></span></div>
      <div class="obj" data-k="obj" dir="auto"></div>
    </div>
    <div class="feed" data-k="feed" dir="auto"></div>
    <div class="msg" data-k="msg"><h2 data-k="mt" dir="auto"></h2><p data-k="ms" dir="auto"></p></div>
    <div class="hint" data-k="hint" dir="auto"></div>
    <div class="hud-bl">
      <div class="gad" data-k="gad" hidden></div>
      <div class="meter focus" data-k="fo" hidden><i data-i18n="hud.focus">Focus</i><span class="bar"><span data-k="fof"></span></span><b data-k="fov"></b></div>
      <div class="meter" data-k="hp"><i data-i18n="hud.health">Health</i><span class="bar"><span data-k="hpf"></span></span><b data-k="hpv">100</b></div>
    </div>
    <div class="hud-br">
      <div class="wname" data-k="wname"></div>
      <div class="ammo" data-k="ammo"><b data-k="mag">0</b><span data-k="res"></span></div>
      <div class="rounds" data-k="rounds"></div>
      <div class="reload" data-k="rl"><span data-k="rlf"></span></div>
      <div class="slots" data-k="slots">${slots}</div>
    </div>`;
  for (const n of root.querySelectorAll('[data-k]')) el[n.dataset.k] = n;
  el.root = root;
  for (const svg of el.dmg.children) dmg.push({ svg, x: 0, z: 0, age: DMG_LIFE, k: 0 });
  document.getElementById('ui').appendChild(root);
  applyDom(root);
  onLang(() => { roundsGun = null; });        // redraw the weapon name line in the new language
  addEventListener('resize', () => { vh = innerHeight; });
  G.hud = { hitmarker, damage, message, feed, hint, objective };
}
