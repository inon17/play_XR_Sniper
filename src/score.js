// Score, combo chain and run statistics. The best score of each mode is kept in localStorage.
// Weapons report every shot and every hit here; game modes call reset() when a run starts and finish() when it ends.
//   combo: every scoring hit within CHAIN_TIME seconds of the last one raises the multiplier by 0.5 (max x4).
//   long shot: hits from 250 m and further earn up to +75% extra.
import { G } from './core.js';
import { t } from './i18n.js';

const KEY = 'dunewatch.best.v1';
const CHAIN_TIME = 5;      // seconds of game time a combo stays alive after a scoring hit
const MAX_MULT = 4;
const MODES = ['range', 'arcade', 'hardcore'];
const GOLD = '#ffc94a', INK = '#f4ead8', KILL = '#ffb38a';

const blank = () => ({ shots: 0, hits: 0, heads: 0, kills: 0, longest: 0, bestChain: 0, bull: 0, time: 0 });

const S = {
  score: 0, chain: 0, chainT: 0, mult: 1, lastPts: 0, mode: 'range',
  best: { range: 0, arcade: 0, hardcore: 0 }, stats: blank(), CHAIN_TIME, MAX_MULT,
};

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && typeof v === 'object') for (const m of MODES) if (Number.isFinite(v[m]) && v[m] > 0) S.best[m] = Math.round(v[m]);
  } catch (e) { /* storage blocked (private window, strict settings): best scores simply will not persist */ }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S.best)); } catch (e) { /* see load() */ }
}

export function reset(mode = G.mode) {
  S.mode = mode; S.score = 0; S.chain = 0; S.chainT = 0; S.mult = 1; S.lastPts = 0; S.stats = blank();
}

export function shot() { S.stats.shots++; }

// Award points with the current combo: popup at pos, a feed line for the notable ones.
function award(base, pos, label, dist, color, notable) {
  S.chain = S.chainT > 0 ? S.chain + 1 : 1;
  S.chainT = CHAIN_TIME;
  if (S.chain > S.stats.bestChain) S.stats.bestChain = S.chain;
  S.mult = Math.min(MAX_MULT, 1 + 0.5 * (S.chain - 1));
  const long = dist >= 250 ? 1 + Math.min(0.75, (dist - 250) / 400) : 1;
  const mode = S.mode === 'hardcore' ? 1.5 : 1;          // hardcore pays more for every hit
  const pts = Math.max(5, Math.round((base * S.mult * long * mode) / 5) * 5);
  S.score += pts;
  S.lastPts = pts;
  if (pos) G.fx?.popup?.(pos, '+' + pts + (label ? '\n' + label : ''), color, 1, 1.3);
  if (notable || long > 1) {
    const what = label || t(long > 1 ? 'lbl.longshot' : 'lbl.hit');
    G.hud?.feed?.(what + (dist >= 1 ? ' · ' + Math.round(dist) + ' ' + t('u.m') : '') + '   +' + pts, color === GOLD ? 'gold' : color === KILL ? 'kill' : '');
  }
  return pts;
}

// A bullet hit something that keeps score (o = the target's outcome, r = the ballistics result).
export function hit(o, r) {
  const st = S.stats, dist = r?.dist || 0, head = o.part === 'head' && !o.armor;
  st.hits++;
  if (head) st.heads++;
  if (o.bull) st.bull++;
  if (o.kill) st.kills++;
  if (!(o.points > 0)) return 0;
  if (dist > st.longest) st.longest = dist;
  const color = o.color || (head || o.bull ? GOLD : o.kill ? KILL : INK);
  return award(o.points, r?.point, o.label || '', dist, color, !!(o.kill || o.label));
}

// Points that do not come from a bullet (explosions, bonuses). opt: { kill, dist, color, chain: false = no combo }
export function add(points, pos, label = '', opt = {}) {
  if (opt.kill) S.stats.kills++;
  if (!(points > 0)) return 0;
  if (opt.chain === false) {
    S.score += points;
    if (pos) G.fx?.popup?.(pos, '+' + points + (label ? '\n' + label : ''), opt.color || INK, 1, 1.3);
    if (label) G.hud?.feed?.(label + '   +' + points, 'dim');
    return points;
  }
  return award(points, pos, label, opt.dist || 0, opt.color || (opt.kill ? KILL : INK), !!(opt.kill || label));
}

export function accuracy() { return S.stats.shots ? S.stats.hits / S.stats.shots : 0; }

// End of a run: store a new best score and return everything a results screen needs.
export function finish(mode = S.mode) {
  const prev = S.best[mode] || 0, newBest = S.score > prev;
  if (newBest) { S.best[mode] = S.score; save(); }
  return { mode, score: S.score, best: S.best[mode], prevBest: prev, newBest, accuracy: accuracy(), stats: { ...S.stats } };
}

export function update(dt) {
  if (G.state !== 'playing') return;
  S.stats.time += dt;
  if (S.chainT > 0) {
    S.chainT -= dt;
    if (S.chainT <= 0) { S.chainT = 0; S.chain = 0; S.mult = 1; }
  }
}

export function init() {
  load();
  Object.assign(S, { reset, shot, hit, add, finish, accuracy });
  G.score = S;
}
