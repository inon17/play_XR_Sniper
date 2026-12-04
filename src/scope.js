// Desktop rifle scope: the full-screen view through the scope while a scoped rifle is aimed (weapons: W.scoped).
// Layers, bottom to top:
//  - reticle canvas: mil-dot crosshair plus bullet-drop (BDC) marks. First focal plane, like real tactical
//    scopes: the marks grow with the zoom, so a mark always means the same angle. It is redrawn only when the
//    zoom, the weapon or the window size changes, never as a per-frame cost;
//  - scope body: black with a round lens hole, drawn once per window size. When the gun kicks or turns fast it is
//    only slid with a CSS transform (the "scope shadow"), which the browser does for free on the GPU;
//  - readouts (HTML): zoom, laser range, wind, a hold suggestion (not in Hardcore) and the breath meter.
// paintReticle() is also used by the VR scope lens (xr.js), which draws the same reticle into a texture.
import { G } from './core.js';
import { t } from './i18n.js';

const BDC = [200, 300, 400, 500];
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

let root, ret, rctx, body, bctx, blink, left, right;
const el = {}, txt = {};
let vw = 0, vh = 0, dpr = 1, R = 0, pad = 0;
let drawnKey = '', on = false, inT = 0, readT = 0;
const shade = { x: 0, y: 0 }, look = { yaw: null, pitch: 0 };

const setText = (k, v) => { if (txt[k] !== v) { txt[k] = v; el[k].textContent = v; } };
const setHTML = (k, v) => { if (txt[k] !== v) { txt[k] = v; el[k].innerHTML = v; } };
function dot(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

// A heavy post along the unit direction (ux, uy) from distance a to b off the centre, pointed at its inner end.
function postBar(ctx, cx, cy, ux, uy, a, b, w) {
  const vx = -uy * w / 2, vy = ux * w / 2, tip = a + w * 1.8;
  ctx.beginPath();
  ctx.moveTo(cx + ux * a, cy + uy * a);
  ctx.lineTo(cx + ux * tip + vx, cy + uy * tip + vy);
  ctx.lineTo(cx + ux * b + vx, cy + uy * b + vy);
  ctx.lineTo(cx + ux * b - vx, cy + uy * b - vy);
  ctx.lineTo(cx + ux * tip - vx, cy + uy * tip - vy);
  ctx.closePath();
  ctx.fill();
}

// Draws the reticle centred on (cx, cy). R = lens radius and k = pixels per milliradian, both in canvas pixels.
// o.marks = [{ mil, label }]: bullet-drop marks below the centre. o.full: lines run on to the canvas edge.
export function paintReticle(ctx, cx, cy, R, k, o = {}) {
  const ink = o.ink || '#060606';
  const thin = Math.max(1, R * 0.0026), thick = Math.max(3, R * 0.021);
  const L = o.full ? Math.hypot(ctx.canvas.width, ctx.canvas.height) : R;
  ctx.save();
  ctx.fillStyle = ink;
  ctx.fillRect(cx - L, cy - thin / 2, 2 * L, thin);
  ctx.fillRect(cx - thin / 2, cy - L, thin, 2 * L);
  // heavy posts start 10 mil out (they move with the zoom), but never closer than 22% of the lens radius
  const post = clamp(10 * k, R * 0.22, R * 0.8);
  postBar(ctx, cx, cy, 1, 0, post, L, thick);
  postBar(ctx, cx, cy, -1, 0, post, L, thick);
  postBar(ctx, cx, cy, 0, -1, post, L, thick);
  postBar(ctx, cx, cy, 0, 1, post, L, thick);
  // mil dots on the left, right and top arms (only when far enough apart to read); short ticks on the bottom arm.
  // kc = screen pixels per mil: at low power the marks would melt into a solid line, so they are left out.
  const kc = k / (o.dpr || 1);
  if (kc >= 4.5) {
    const r = clamp(k * 0.11, 1.2, R * 0.008);
    for (let i = 1; i * k < post - r * 3; i++) {
      const d = i * k;
      dot(ctx, cx + d, cy, r); dot(ctx, cx - d, cy, r); dot(ctx, cx, cy - d, r);
      ctx.fillRect(cx - thin * 2.5, cy + d - thin / 2, thin * 5, thin);
      if (kc >= 11) {
        const h = d - k / 2, t = thin * 3;
        ctx.fillRect(cx + h - thin / 2, cy - t, thin, 2 * t); ctx.fillRect(cx - h - thin / 2, cy - t, thin, 2 * t);
        ctx.fillRect(cx - t, cy - h - thin / 2, 2 * t, thin);
      }
    }
  }
  // bullet-drop marks: where the bullet lands at 200 / 300 / 400 / 500 m for a rifle zeroed at 100 m
  const marks = kc >= 4 ? o.marks || [] : [];
  const fs = clamp(k, 9 * (o.dpr || 1), R * 0.04);
  ctx.font = `600 ${fs.toFixed(1)}px ui-monospace, Consolas, Menlo, monospace`;
  ctx.textBaseline = 'middle';
  let lastY = -1e9;
  marks.forEach((m, i) => {
    const y = cy + m.mil * k;
    if (y - cy > post - thin * 4) return;
    const hw = Math.max(R * 0.014, (0.8 + 0.35 * i) * k);
    ctx.fillRect(cx - hw, y - thin * 0.8, hw * 2, thin * 1.6);
    if (y - lastY >= fs * 0.95) { ctx.fillText(m.label, cx + hw + fs * 0.35, y); lastY = y; }
  });
  // illuminated centre dot
  ctx.shadowColor = 'rgba(255, 70, 30, 0.95)';
  ctx.shadowBlur = Math.max(3, R * 0.012);
  ctx.fillStyle = '#ff4a26';
  dot(ctx, cx, cy, clamp(k * 0.09, 1.3, R * 0.0065));
  ctx.restore();
}

function ring(ctx, cx, cy, r, w, color) {
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
}

// The black scope body with its lens hole: larger than the window, so it can slide without showing an edge.
function drawBody() {
  const cw = vw + 2 * pad, ch = vh + 2 * pad, w = Math.round(cw * dpr), h = Math.round(ch * dpr);
  body.width = w; body.height = h;
  Object.assign(body.style, { width: cw + 'px', height: ch + 'px', left: -pad + 'px', top: -pad + 'px' });
  const cx = w / 2, cy = h / 2, r = R * dpr;
  bctx.globalCompositeOperation = 'source-over';
  bctx.fillStyle = '#000';
  bctx.fillRect(0, 0, w, h);
  bctx.globalCompositeOperation = 'destination-out';
  const g = bctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.62, 'rgba(0,0,0,0.97)');
  g.addColorStop(0.9, 'rgba(0,0,0,0.84)');
  g.addColorStop(0.97, 'rgba(0,0,0,0.4)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  bctx.fillStyle = g;
  bctx.beginPath(); bctx.arc(cx, cy, r, 0, Math.PI * 2); bctx.fill();
  bctx.globalCompositeOperation = 'source-over';
  // faint colour fringes at the rim, like real glass, and the machined edge of the tube
  ring(bctx, cx, cy, r * 0.972, r * 0.018, 'rgba(90, 140, 255, 0.07)');
  ring(bctx, cx, cy, r * 0.99, r * 0.009, 'rgba(255, 150, 80, 0.06)');
  ring(bctx, cx, cy, r * 1.014, r * 0.012, 'rgba(255, 235, 210, 0.05)');
}

// Bullet-drop marks for a gun: where the bullet lands at 200 / 300 / 400 / 500 m (milliradians below the centre).
export function bdcMarks(d) {
  const B = G.ballistics;
  return BDC.filter((r) => r > d.zero).map((r) => ({ mil: B.holdAngle(d.speed, d.drag, d.zero, r) * 1000, label: String(r / 100) }));
}

function drawReticle() {
  const w = Math.round(vw * dpr), h = Math.round(vh * dpr);
  if (ret.width !== w || ret.height !== h) { ret.width = w; ret.height = h; }
  rctx.clearRect(0, 0, w, h);
  const k = 0.001 / Math.tan(G.camera.fov * Math.PI / 360) * (h / 2);   // canvas pixels per milliradian
  const marks = bdcMarks(G.weapons.cur.def);
  paintReticle(rctx, w / 2, h / 2, R * dpr, k, { marks, full: true, dpr });
}

function layout() {
  vw = innerWidth; vh = innerHeight; dpr = Math.min(devicePixelRatio || 1, 2);
  R = Math.round(0.46 * Math.min(vw, vh));
  pad = Math.round(0.14 * Math.min(vw, vh));
  Object.assign(ret.style, { width: vw + 'px', height: vh + 'px' });
  drawBody();
  drawnKey = '';
  const side = vw / 2 - R - 30;
  root.classList.toggle('corner', side < 150);
  if (side >= 150) {
    left.style.right = (vw / 2 + R + 30) + 'px'; left.style.left = 'auto';
    right.style.left = (vw / 2 + R + 30) + 'px'; right.style.right = 'auto';
  } else {
    left.style.right = 'auto'; left.style.left = '16px';
    right.style.left = 'auto'; right.style.right = '16px';
  }
}

// Laser range: the nearest thing (ground, buildings, props, targets, enemies) under the crosshair. -1 = nothing.
export function rangeAhead(maxT = 1500) {
  const P = G.player, h = P.head, f = P.forward;
  let best = maxT;
  const hit = G.world.raycast(h.x, h.y, h.z, f.x, f.y, f.z, best);
  if (hit) best = hit.t;
  for (const hb of G.hitables) {
    if (hb.team === 'player') continue;
    const r = hb.ray(h.x, h.y, h.z, f.x, f.y, f.z, best);
    if (r && r.t < best) best = r.t;
  }
  return best < maxT ? best : -1;
}

function readouts() {
  const Wp = G.weapons, g = Wp.cur, d = g.def, B = G.ballistics, P = G.player, f = P.forward, w = G.wind;
  setText('zoom', d.zooms[g.zoomIdx] + '×');
  setHTML('lv', d.zooms.map((z, i) => (i === g.zoomIdx ? `<b>${z}</b>` : String(z))).join('<i>·</i>'));
  const rng = rangeAhead();
  setText('rng', rng < 0 ? '- - -' : Math.round(rng) + ' m');
  // wind: speed, plus an arrow that shows where the air moves as seen from here (up = away from you)
  const fl = Math.hypot(f.x, f.z) || 1, fx = f.x / fl, fz = f.z / fl;
  const cross = w.x * -fz + w.z * fx, along = w.x * fx + w.z * fz;
  setText('wind', (w.speed || 0).toFixed(1) + ' m/s');
  el.warr.style.transform = `rotate(${(Math.atan2(cross, along) * 180 / Math.PI).toFixed(0)}deg)`;
  // hold: how far to aim above the target (bullet drop) and against the wind (drift), in mil (the dot spacing)
  const assist = G.mode !== 'hardcore' && rng > 0;
  el.holdRow.hidden = !assist;
  if (assist) {
    const r = Math.max(1, Math.round(rng));
    const up = Math.max(0, B.holdAngle(d.speed, d.drag, d.zero, r) * 1000);
    const t = B.flight(d.speed, d.drag, r).t;
    const drift = cross * B.WIND_GAIN * Math.max(0, t - r / d.speed);   // metres the wind pushes the bullet sideways
    const side = drift / r * 1000;
    const s = (up < 0.05 ? '▲ 0.0' : '▲ ' + up.toFixed(1)) + '   ' + (Math.abs(side) < 0.05 ? '◆ 0.0' : (side > 0 ? '◀ ' : '▶ ') + Math.abs(side).toFixed(1));
    setText('hold', s);
  }
}

function breath() {
  const b = G.weapons.breath;
  el.bfill.style.transform = `scaleX(${clamp(b.meter, 0, 1).toFixed(3)})`;
  const st = b.gasp > 0 ? 'gasp' : b.holding ? 'hold' : '';
  if (txt.bst !== st) {
    txt.bst = st;
    el.breath.className = 'sc-breath ' + st;
    el.bhint.textContent = t(st === 'gasp' ? 'sc.gasp' : st === 'hold' ? 'sc.hold' : 'sc.breath');
  }
}

export function update(dt, rdt) {
  const Wp = G.weapons;
  const want = !G.isXR && !!Wp?.scoped && (G.state === 'playing' || G.state === 'paused');
  if (want !== on) {
    on = want;
    root.classList.toggle('on', on);
    if (on) { inT = 0; look.yaw = null; readT = 0; drawnKey = ''; }
  }
  if (!on) return;
  inT += rdt;
  const key = G.camera.fov.toFixed(3) + '|' + Wp.cur.id + '|' + vw + 'x' + vh;
  if (key !== drawnKey) { drawnKey = key; drawReticle(); }
  // bringing the eye to the scope: a quick fade from black
  blink.style.opacity = (1 - ease(inT / 0.16)).toFixed(3);
  // scope shadow: the black ring trails fast turns and jumps with the recoil
  const P = G.player;
  if (look.yaw === null) { look.yaw = P.yaw; look.pitch = P.pitch; }
  const inv = 1 / Math.max(rdt, 1e-4), yv = (P.yaw - look.yaw) * inv, pv = (P.pitch - look.pitch) * inv;
  look.yaw = P.yaw; look.pitch = P.pitch;
  const lim = R * 0.09, a = Math.min(1, rdt * 14);
  const tx = clamp(yv * R * 0.03, -lim, lim) + Wp.kick.y * R * 3;
  const ty = clamp(pv * R * 0.03, -lim, lim) + Wp.kick.p * R * 3.5;
  shade.x += (tx - shade.x) * a; shade.y += (ty - shade.y) * a;
  body.style.transform = `translate3d(${shade.x.toFixed(1)}px, ${shade.y.toFixed(1)}px, 0)`;
  readT -= rdt;
  if (readT <= 0) { readT = 0.1; readouts(); }
  breath();
}

export function init() {
  root = document.createElement('div');
  root.id = 'scope';
  root.innerHTML = `
    <canvas class="sc-ret"></canvas><canvas class="sc-body"></canvas><div class="sc-blink"></div>
    <div class="sc-side sc-l">
      <div class="sc-zoom"><b data-k="zoom">6×</b><span data-k="lv"></span></div>
      <div class="sc-row"><i>Range</i><b data-k="rng">- - -</b></div>
    </div>
    <div class="sc-side sc-r">
      <div class="sc-row"><i>Wind</i><b class="sc-wind"><span data-k="wind">0.0 m/s</span>
        <svg data-k="warr" class="sc-warr" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 L19 12 H14.5 V22 H9.5 V12 H5 Z"/></svg></b></div>
      <div class="sc-row" data-k="holdRow"><i>Hold (mil)</i><b data-k="hold">▲ 0.0</b></div>
      <div class="sc-breath" data-k="breath"><i>Breath</i><span class="sc-bar"><span data-k="bfill"></span></span><em data-k="bhint">Shift · hold breath</em></div>
    </div>`;
  root.style.pointerEvents = 'none';
  document.getElementById('ui').appendChild(root);
  for (const n of root.querySelectorAll('[data-k]')) el[n.dataset.k] = n;
  ret = root.querySelector('.sc-ret'); rctx = ret.getContext('2d');
  body = root.querySelector('.sc-body'); bctx = body.getContext('2d');
  blink = root.querySelector('.sc-blink');
  left = root.querySelector('.sc-l'); right = root.querySelector('.sc-r');
  layout();
  addEventListener('resize', layout);
  G.scope = { paintReticle, rangeAhead, bdcMarks, get on() { return on; } };
}
