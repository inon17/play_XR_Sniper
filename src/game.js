// Game flow: modes, waves, missions, pause and game over.
//   G.state: 'menu' -> 'playing' <-> 'paused' -> 'over' -> 'playing' (restart) or 'menu'
//   Modes: range (training, no enemies), arcade (waves, health regenerates), hardcore (waves, no regen,
//   less ammo, enemies hit harder, score x1.5).
// Waves: wave n queues a mix of robots and lets a few in at a time. When the queue is empty and no robot is
// left alive the wave is cleared: bonus, ammo and gadgets refilled, new wind, 8 s break, next wave.
// Each wave has one bonus mission (no breach / headhunter / long shot / high-value target).
// API: G.game = { start(mode), pause(), resume(), restart(), toMenu(), info(), hooks called by robots/weapons }
import { G } from './core.js';
import { input } from './input.js';
import { t } from './i18n.js';

export const MODES = ['range', 'arcade', 'hardcore'];
const READY_TIME = 4;           // seconds before wave 1
const BREAK_TIME = 8;           // seconds between waves
const GRACE = 1.5;              // seconds after game over before a key / trigger restarts (no accidental restart)
const sfx = (n, p, o) => G.audio?.sfx?.(n, p, o);
const rr = (a, b) => a + Math.random() * (b - a);

const GM = {
  mode: null, wave: 0, phase: 'idle', timer: 0, queue: [], spawnT: 0, cap: 4,
  mission: null, waveKills: 0, results: null, overT: 0, pausedAt: 0, obj: '',
};

const hard = () => GM.mode === 'hardcore';

// ---------------------------------------------------------------- waves

// The robots of wave n, in the order they come in (a few troopers first, specials mixed in after).
function composition(n) {
  const list = [];
  for (let i = 0; i < 2 + n; i++) list.push('trooper');
  if (n >= 2) {
    for (let i = 0; i < Math.floor(n / 2); i++) list.push('scout');
    for (let i = 0; i < Math.min(3, 1 + Math.floor((n - 2) / 2)); i++) list.push('marksman');
  }
  if (n >= 3) for (let i = 0; i < Math.floor((n - 1) / 2); i++) list.push('heavy');
  if (n % 3 === 0) list.push('commander');
  const head = list.splice(0, 2);
  for (let i = list.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [list[i], list[j]] = [list[j], list[i]]; }
  return head.concat(list);
}

function pickMission(n, comp) {
  if (comp.includes('commander')) return { id: 'hvt', have: 0, need: 1, done: false, failed: false };
  const pool = ['headhunter', 'longshot'];
  if (comp.includes('scout')) pool.push('nobreach');
  const id = pool[(n - 1) % pool.length];
  const need = id === 'headhunter' ? Math.min(5, 2 + Math.floor(n / 2)) : 1;
  return { id, have: 0, need, done: false, failed: false };
}

function startWave(n) {
  GM.wave = n;
  GM.queue = composition(n);
  GM.cap = Math.min(14, 4 + n);
  GM.spawnT = 0.5;
  GM.waveKills = 0;
  GM.phase = 'fight';
  GM.mission = pickMission(n, GM.queue);
  G.hud?.message?.(t('wave.title', { n }), t('mis.' + GM.mission.id, { need: GM.mission.need }), 3.5);
  G.hud?.feed?.(t('mis.label') + ': ' + t('mis.' + GM.mission.id, { need: GM.mission.need }), 'gold');
  G.xr?.toast?.(t('wave.title', { n }), t('mis.' + GM.mission.id, { need: GM.mission.need }), 3.5);
  sfx('wave');
}

function spawnOne() {
  const type = GM.queue[0], W = G.world, nav = G.nav;
  const sp = W.spawns[(Math.random() * W.spawns.length) | 0];
  let x = sp[0] + rr(-4, 4), z = sp[1] + rr(-4, 4);
  const f = nav?.nearestFree?.(x, z);
  if (f) { x = f[0]; z = f[1]; }
  const r = G.enemies.spawn(type, x, z, {});
  if (!r) return false;                       // every slot busy (dead robots keep theirs for 5 s): try again soon
  GM.queue.shift();
  return true;
}

function clearWave() {
  const n = GM.wave, k = hard() ? 1.5 : 1;
  G.score?.add?.(Math.round(200 * n * k), null, t('lbl.waveclear', { n }), { chain: false });
  const m = GM.mission;
  if (m && m.id === 'nobreach' && !m.failed) missionDone();
  // resupply: reserves back up to the starting amount, gadgets refilled, hardcore gets a little health back
  const W = G.weapons;
  for (const id of W.ids) {
    const g = W.guns[id];
    g.reserve = Math.max(g.reserve, Math.round(g.def.reserve * (hard() ? 0.6 : 1)));
  }
  G.gadgets?.refill?.(n + 1);
  const P = G.player;
  if (hard() && P.alive) P.hp = Math.min(P.maxHp, P.hp + 35);
  G.ballistics?.setWind?.(rr(1, Math.min(8, 2.5 + n * 0.6)), rr(0, Math.PI * 2));
  G.hud?.message?.(t('wave.clear', { n }), t('wave.next', { s: BREAK_TIME }), 4);
  G.xr?.toast?.(t('wave.clear', { n }), t('wave.next', { s: BREAK_TIME }), 4);
  sfx('clear');
  GM.phase = 'break';
  GM.timer = BREAK_TIME;
}

function missionDone() {
  const m = GM.mission;
  if (!m || m.done || m.failed) return;
  m.done = true;
  const pts = Math.round((300 + 100 * GM.wave) * (hard() ? 1.5 : 1));
  G.score?.add?.(pts, null, t('mis.done', { name: t('mis.short.' + m.id) }), { chain: false, color: '#ffc94a' });
  sfx('clear');
}

function missionFail() {
  const m = GM.mission;
  if (!m || m.done || m.failed) return;
  m.failed = true;
  G.hud?.feed?.(t('mis.failed', { name: t('mis.short.' + m.id) }), 'dim');
}

function objective() {
  if (GM.mode !== 'arcade' && GM.mode !== 'hardcore') return;   // the range writes its own objective line
  let s = '';
  if (GM.mode === 'arcade' || GM.mode === 'hardcore') {
    if (GM.phase === 'ready') s = t('obj.ready', { s: Math.ceil(GM.timer) });
    else if (GM.phase === 'break') s = t('obj.break', { s: Math.ceil(GM.timer) });
    else if (GM.phase === 'fight') {
      const left = GM.queue.length + (G.enemies?.count?.() || 0);
      s = t('obj.wave', { n: GM.wave, left });
      const m = GM.mission;
      if (m) s += '  ·  ' + t('mis.short.' + m.id) + (m.done ? ' ✓' : m.failed ? ' ✗' : m.need > 1 ? ' ' + m.have + '/' + m.need : '');
    }
  }
  if (s !== GM.obj) { GM.obj = s; G.hud?.objective?.(s); }
}

// ---------------------------------------------------------------- hooks (called by robots.js / weapons.js / player.js)

function onKill(r, { head } = {}) {
  GM.waveKills++;
  const m = GM.mission;
  if (!m) return;
  if (m.id === 'headhunter' && head && !m.done) { m.have++; if (m.have >= m.need) missionDone(); }
  if (m.id === 'hvt' && r.type === 'commander') { m.have = 1; missionDone(); }
}
function onKillShot(r, { dist } = {}) {
  const m = GM.mission;
  if (m && m.id === 'longshot' && dist >= 300) { m.have = 1; missionDone(); }
}
function onBreach() { if (GM.mission?.id === 'nobreach') missionFail(); }
function onEscape(r) { if (GM.mission?.id === 'hvt' && r.type === 'commander') missionFail(); }

function onPlayerDeath() {
  if (G.state !== 'playing') return;
  G.state = 'over';
  GM.overT = G.rtime;
  GM.phase = 'over';
  G.timeScale = 1;
  G.focus?.stop?.();
  const res = G.score?.finish?.(GM.mode) || { score: 0, best: 0, newBest: false, accuracy: 0, stats: {} };
  res.wave = GM.wave;
  GM.results = res;
  if (G.weaponCtl) G.weaponCtl.fireHeld = false;
  input.exitLock();
  input.clear();
  sfx('gameover');
  G.remotelog?.('game-over', { mode: GM.mode, wave: GM.wave, score: res.score, kills: res.stats.kills });
}

// ---------------------------------------------------------------- flow

export function start(mode = GM.mode || 'arcade') {
  if (!MODES.includes(mode)) mode = 'arcade';
  GM.mode = mode;
  G.mode = mode;
  G.timeScale = 1;
  G.focus?.stop?.();
  G.ballistics?.clear?.();
  G.enemies?.clear?.();
  G.world?.reset?.();
  G.fx?.clear?.();
  G.score?.reset?.(mode);
  G.weapons?.reset?.(mode);
  G.player?.reset?.(100, mode !== 'hardcore');
  G.gadgets?.reset?.(mode);
  G.range?.setActive?.(mode === 'range');
  G.ballistics?.setWind?.(3, -0.3);
  GM.wave = 0; GM.queue = []; GM.mission = null; GM.results = null; GM.obj = '-';
  if (mode === 'range') GM.phase = 'idle';
  else {
    GM.phase = 'ready';
    GM.timer = READY_TIME;
    G.hud?.message?.(t('mode.' + mode), t('obj.getready'), READY_TIME - 0.5);
    G.hud?.hint?.(t('hint.combat'), 12);
    G.xr?.toast?.(t('mode.' + mode), t('obj.getready'), READY_TIME - 0.5);
  }
  G.state = 'playing';
  input.clear();
  input.requestLock();       // works when start() runs inside a click; otherwise the first click on the view locks
  G.remotelog?.('game-start', { mode });
}

export function pause() {
  if (G.state !== 'playing') return;
  G.state = 'paused';
  GM.pausedAt = G.rtime;
  if (G.weaponCtl) G.weaponCtl.fireHeld = false;
  input.exitLock();
  input.clear();
}

export function resume() {
  if (G.state !== 'paused') return;
  G.state = 'playing';
  input.clear();
  input.requestLock();
}

export function restart() { start(GM.mode || 'arcade'); }

export function toMenu() {
  G.timeScale = 1;
  G.focus?.stop?.();
  G.gadgets?.clear?.();
  G.enemies?.clear?.();
  G.ballistics?.clear?.();
  G.state = 'menu';
  GM.phase = 'idle';
  input.exitLock();
  input.clear();
  G.hud?.objective?.('');
  GM.obj = '';
}

// Desktop keys that are not part of shooting: pause, resume, restart, back to the menu.
function keys() {
  const s = G.state, enter = input.hit('Enter') || input.hit('NumpadEnter'), esc = input.hit('Escape');
  if (s === 'playing') {
    if (input.hit('KeyP') || (esc && !input.locked())) pause();
  } else if (s === 'paused') {
    if (enter || input.hit('KeyP')) resume();
  } else if (s === 'over') {
    if (G.rtime - GM.overT < GRACE) return;
    if (enter || input.hit('Space')) restart();
    else if (esc) toMenu();
  }
}

export function update(dt) {
  if (!G.isXR) keys();
  if (G.state === 'playing' && (GM.mode === 'arcade' || GM.mode === 'hardcore')) {
    if (GM.phase === 'ready') {
      GM.timer -= dt;
      if (GM.timer <= 0) startWave(1);
    } else if (GM.phase === 'break') {
      GM.timer -= dt;
      if (GM.timer <= 0) startWave(GM.wave + 1);
    } else if (GM.phase === 'fight') {
      GM.spawnT -= dt;
      if (GM.queue.length && GM.spawnT <= 0 && G.enemies.count() < GM.cap) {
        GM.spawnT = spawnOne() ? Math.max(1, 3.5 - 0.25 * GM.wave) * rr(0.7, 1.3) : 0.5;
      }
      if (!GM.queue.length && G.enemies.count() === 0) clearWave();
    }
  }
  objective();
}

export function init() {
  // Pointer lock lost (Esc, Alt+Tab) while playing on a desktop = pause. VR entry also drops the lock: ignored.
  G.onLockLost = () => { if (!G.isXR && G.state === 'playing') pause(); };
  G.game = {
    start, pause, resume, restart, toMenu, update, GM, MODES, GRACE,
    onKill, onKillShot, onBreach, onEscape, onPlayerDeath,
    get canRestart() { return G.state === 'over' && G.rtime - GM.overT >= GRACE; },
    info() {
      return { state: G.state, mode: GM.mode, wave: GM.wave, phase: GM.phase, queue: GM.queue.length, alive: G.enemies?.count?.() || 0,
        mission: GM.mission ? { ...GM.mission } : null, timer: +GM.timer.toFixed(1), score: G.score?.score, hp: Math.round(G.player.hp) };
    },
  };
  return G.game;
}
