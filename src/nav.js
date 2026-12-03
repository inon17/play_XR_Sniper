// Navigation for the robots: a 2 m walk grid over the battlefield, A* paths, and cover slots.
// Everything is computed once at startup from the level colliders (the same boxes bullets hit).
//   grid:   a cell is blocked if a collider covers it between 0.15 m and 1.7 m above the ground.
//   cover:  a free cell next to cover where a crouching robot is hidden from the tower but has a peek
//           spot (stand up, or one step sideways) from which it can see the tower deck.
// API: G.nav = { path(ax, az, bx, bz) -> [x0, z0, x1, z1, ...] | null, free(x, z), slots, nearestFree(x, z) }
import { G } from './core.js';
import { TOWER_H } from './layout.js';

const CS = 2;                              // cell size (m)
const X0 = -230, X1 = 230, Z0 = -478, Z1 = -30;   // grid area (world metres)
const W = Math.round((X1 - X0) / CS), H = Math.round((Z1 - Z0) / CS);
const EYE = { x: 0, y: TOWER_H + 1.62, z: -0.85 };  // the tower eye (where robots aim and hide from)
const MAX_NODES = 24000;                   // A* gives up after this many expanded cells

let blocked, coverAdj;                     // Uint8Array per cell
const slots = [];                          // { x, z, y, px, pz, stand, taken, dist }

const cx = (x) => Math.floor((x - X0) / CS), cz = (z) => Math.floor((z - Z0) / CS);
const wx = (i) => X0 + (i + 0.5) * CS, wz = (j) => Z0 + (j + 0.5) * CS;
const inside = (i, j) => i >= 0 && j >= 0 && i < W && j < H;
const idx = (i, j) => j * W + i;

function free(x, z) {
  const i = cx(x), j = cz(z);
  return inside(i, j) && !blocked[idx(i, j)];
}

function buildGrid() {
  blocked = new Uint8Array(W * H);
  coverAdj = new Uint8Array(W * H);
  const gh = G.world.groundHeight;
  for (const c of G.world.colliders) {
    if (c.maxZ < Z0 || c.minZ > Z1 || c.maxX < X0 || c.minX > X1) continue;
    const g = gh((c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2);
    if (c.maxY < g + 0.15 || c.minY > g + 1.7) continue;   // overhead beams, roofs, flat decals: walk under / over
    const m = 0.35;                                        // robot radius
    const i0 = cx(c.minX - m), i1 = cx(c.maxX + m - 0.001), j0 = cz(c.minZ - m), j1 = cz(c.maxZ + m - 0.001);
    const low = c.maxY - g < 2.2;                          // a wall to crouch behind (sandbags, cars, crates, low walls)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (!inside(i, j)) continue;
      // a cell counts as blocked only if the collider covers its centre area (keeps narrow alleys open)
      const x = wx(i), z = wz(j);
      if (x > c.minX - m && x < c.maxX + m && z > c.minZ - m && z < c.maxZ + m) blocked[idx(i, j)] = 1;
    }
    for (let j = j0 - 1; j <= j1 + 1; j++) for (let i = i0 - 1; i <= i1 + 1; i++) {
      if (inside(i, j)) coverAdj[idx(i, j)] |= low || c.cover ? 2 : 1;
    }
  }
}

// A cover slot: hidden when crouched (head at 1.0 m), able to see the deck from the peek spot.
function buildSlots() {
  const seg = G.world.segmentBlocked, gh = G.world.groundHeight, ty = EYE.y - 0.4;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = idx(i, j);
    if (blocked[k] || !coverAdj[k]) continue;
    const x = wx(i), z = wz(j);
    if (z > -45) continue;                                  // nothing right under the tower
    const g = gh(x, z);
    if (!seg(x, g + 1.0, z, EYE.x, EYE.y, EYE.z)) continue; // not hidden when crouched
    let px = x, pz = z, stand = false;
    if ((coverAdj[k] & 2) && !seg(x, g + 1.65, z, EYE.x, ty, EYE.z)) stand = true;   // stand up over the low wall
    else {
      // step sideways (left / right relative to the tower) until the deck is visible
      const dx = EYE.x - x, dz = EYE.z - z, L = Math.hypot(dx, dz), sx = -dz / L, sz = dx / L;
      let ok = false;
      for (const s of [1, -1]) {
        for (const d of [CS, CS * 2]) {
          const qx = x + sx * s * d, qz = z + sz * s * d;
          if (!free(qx, qz)) break;
          if (!seg(qx, gh(qx, qz) + 1.45, qz, EYE.x, ty, EYE.z)) { px = qx; pz = qz; ok = true; break; }
        }
        if (ok) break;
      }
      if (!ok) continue;
    }
    slots.push({ x, z, y: g, px, pz, stand, taken: null, dist: Math.hypot(x - EYE.x, z - EYE.z) });
  }
}

// ---- A* on the grid (8 neighbours, no corner cutting) ----
let gScore, came, closed, heap, heapF, hn = 0;
function push(n, f) {
  let i = hn++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heapF[p] <= f) break;
    heap[i] = heap[p]; heapF[i] = heapF[p]; i = p;
  }
  heap[i] = n; heapF[i] = f;
}
function pop() {
  const top = heap[0], ln = heap[--hn], lf = heapF[hn];
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= hn) break;
    if (c + 1 < hn && heapF[c + 1] < heapF[c]) c++;
    if (heapF[c] >= lf) break;
    heap[i] = heap[c]; heapF[i] = heapF[c]; i = c;
  }
  heap[i] = ln; heapF[i] = lf;
  return top;
}

function nearestFree(x, z) {
  let i = cx(x), j = cz(z);
  if (inside(i, j) && !blocked[idx(i, j)]) return [wx(i), wz(j)];
  for (let r = 1; r < 6; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    const a = i + di, b = j + dj;
    if (inside(a, b) && !blocked[idx(a, b)]) return [wx(a), wz(b)];
  }
  return null;
}

// Straight walkable line between two cells (sampled every half cell)?
function clearLine(ax, az, bx, bz) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / (CS * 0.5));
  for (let s = 1; s < n; s++) {
    const t = s / n;
    if (!free(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
  }
  return true;
}

let stamp = 1, stamps;
function path(ax, az, bx, bz) {
  const a = nearestFree(ax, az), b = nearestFree(bx, bz);
  if (!a || !b) return null;
  const si = cx(a[0]), sj = cz(a[1]), ti = cx(b[0]), tj = cz(b[1]);
  const s = idx(si, sj), goal = idx(ti, tj);
  stamp++; hn = 0;
  gScore[s] = 0; stamps[s] = stamp; came[s] = -1;
  push(s, 0);
  let found = false, n = 0;
  while (hn > 0 && n++ < MAX_NODES) {
    const cur = pop();
    if (cur === goal) { found = true; break; }
    if (closed[cur] === stamp) continue;
    closed[cur] = stamp;
    const ci = cur % W, cj = (cur - ci) / W, g0 = gScore[cur];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = ci + di, nj = cj + dj;
      if (!inside(ni, nj)) continue;
      const nk = idx(ni, nj);
      if (blocked[nk] || closed[nk] === stamp) continue;
      if (di && dj && (blocked[idx(ci + di, cj)] || blocked[idx(ci, cj + dj)])) continue;
      const g = g0 + (di && dj ? 1.4142 : 1);
      if (stamps[nk] === stamp && gScore[nk] <= g) continue;
      stamps[nk] = stamp; gScore[nk] = g; came[nk] = cur;
      const hx = Math.abs(ni - ti), hz = Math.abs(nj - tj);
      push(nk, g + Math.max(hx, hz) + 0.4142 * Math.min(hx, hz));
    }
  }
  if (!found) return null;
  const cells = [];
  for (let k = goal; k >= 0; k = came[k]) { cells.push(k); if (k === s) break; }
  cells.reverse();
  // string pulling: keep only the corners
  const out = [wx(cells[0] % W), wz(Math.floor(cells[0] / W))];
  let ax2 = out[0], az2 = out[1], prevX = ax2, prevZ = az2;
  for (let q = 1; q < cells.length; q++) {
    const x = wx(cells[q] % W), z = wz(Math.floor(cells[q] / W));
    if (!clearLine(ax2, az2, x, z)) { out.push(prevX, prevZ); ax2 = prevX; az2 = prevZ; }
    prevX = x; prevZ = z;
  }
  out.push(bx, bz);
  return out;
}

export function init() {
  const t0 = performance.now();
  buildGrid();
  buildSlots();
  const N = W * H;
  gScore = new Float32Array(N); came = new Int32Array(N); closed = new Uint32Array(N); stamps = new Uint32Array(N);
  heap = new Int32Array(MAX_NODES * 8 + 16); heapF = new Float32Array(MAX_NODES * 8 + 16);
  G.nav = { path, free, nearestFree, slots, clearLine, EYE, ms: +(performance.now() - t0).toFixed(1) };
  return G.nav;
}
