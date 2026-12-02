// Training range construction. Finds spots where each target is in plain view from the sniper tower, then builds
// the meshes: frames, signs, berms and lifters are merged per material (4 draw calls); plates, chains, paint marks
// and silhouettes are instanced (4 more). Every solid static part also gets an oriented collision box, so bullets
// stop on posts and berms instead of flying through them.
// Bearings: 0 = straight ahead from the tower (-Z), positive = to the right (+X).
import { THREE } from './three.js';
import { G } from './core.js';
import { canvas } from './textures.js';
import { TOWER_H } from './layout.js';
import { ARENA } from './terrain.js';

export const EYE = new THREE.Vector3(0, TOWER_H + 1.62, -0.85);
export const MARKS = 16;                 // paint marks kept per plate
export const POP_SCALE = 0.65;           // pop-ups are smaller than the full-size mover
// Silhouette hit zones in metres at full size, hinge (base) at y = 0
export const HEAD = { y: 1.55, r: 0.13 };
export const TORSO = [[-0.25, 0.25], [0.25, 0.25], [0.25, 1.22], [0.2, 1.33], [0.06, 1.36], [0.06, 1.44],
  [-0.06, 1.44], [-0.06, 1.36], [-0.2, 1.33], [-0.25, 1.22]];

const D2R = Math.PI / 180;
// [range m, preferred bearing °, kind]. The far ones go first: their clear windows are the narrowest.
const PLATES = [[450, -28], [400, -22.5], [300, -36], [250, -41, 'armor'], [200, -31], [150, -46], [100, -14], [50, -8]];
const MOVER = [200, 31.5];
const POPUPS = [[300, 39], [250, 48], [180, 44], [150, 52], [120, 14], [80, 22]];
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const WHITE = [1, 1, 1], WOOD = [0.9, 0.82, 0.72], STEEL = [0.62, 0.64, 0.66];

// ---- geometry helpers ----
// Merge simple geometries into one indexed mesh with a colour per part. parts: [{ geo, color, m (Matrix4) }]
function merge(parts) {
  let nv = 0, ni = 0;
  for (const p of parts) {
    if (p.m) p.geo.applyMatrix4(p.m);
    nv += p.geo.attributes.position.count;
    ni += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count;
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const { geo, color } of parts) {
    const P = geo.attributes.position, n = P.count;
    pos.set(P.array, ov * 3);
    nor.set(geo.attributes.normal.array, ov * 3);
    for (let i = 0; i < n; i++) col.set(color, (ov + i) * 3);
    if (geo.index) { const a = geo.index.array; for (let i = 0; i < a.length; i++) idx[oi + i] = a[i] + ov; oi += a.length; }
    else { for (let i = 0; i < n; i++) idx[oi + i] = ov + i; oi += n; }
    ov += n;
    geo.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

// Steel gong: unit radius, axis along Z, front face (+Z, towards the shooter) at z = +0.5. A painted bullseye
// is part of the front face itself (no overlapping decal, so it cannot flicker at 450 m).
function plateGeometry() {
  const seg = 28, front = new THREE.Matrix4().makeTranslation(0, 0, 0.5);
  return merge([
    { geo: new THREE.CircleGeometry(0.35, seg), color: lin('#d8401c'), m: front },
    { geo: new THREE.RingGeometry(0.35, 1, seg, 1), color: lin('#ecebe4'), m: front },
    { geo: new THREE.CylinderGeometry(1, 1, 1, seg, 1, true), color: lin('#c9c7c0'), m: new THREE.Matrix4().makeRotationX(Math.PI / 2) },
    { geo: new THREE.CircleGeometry(1, seg), color: lin('#8c8a84'), m: new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, -0.5) },
  ]);
}

// Flat steel silhouette (head, neck, shoulders, torso) on a short post; it faces +Z and hinges at y = 0.
function silhouetteGeometry() {
  const s = new THREE.Shape(), a = Math.atan2(0.1153, 0.06);
  s.moveTo(-0.25, 0.25); s.lineTo(0.25, 0.25); s.lineTo(0.25, 1.22); s.lineTo(0.2, 1.33); s.lineTo(0.06, 1.36);
  s.lineTo(0.06, HEAD.y - 0.1153);
  s.absarc(0, HEAD.y, HEAD.r, -a, Math.PI + a, false);
  s.lineTo(-0.06, 1.36); s.lineTo(-0.2, 1.33); s.lineTo(-0.25, 1.22); s.closePath();
  const depth = 0.025;
  return merge([
    { geo: new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 }), color: WHITE, m: new THREE.Matrix4().makeTranslation(0, 0, -depth / 2) },
    { geo: new THREE.BoxGeometry(0.06, 0.27, 0.05), color: lin('#555555'), m: new THREE.Matrix4().makeTranslation(0, 0.135, 0) },
  ]);
}

// Boxes turned to face the tower (the world Builder only makes axis-aligned ones).
// Faces: [normal, u axis, v axis] with u × v = normal, so the corner order is counter-clockwise from outside.
const FACES = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];
class Boxes {
  constructor(uvScale, obbs) { this.s = 1 / uvScale; this.obbs = obbs; this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; this.n = 0; }
  // Box in frame f (a ground point turned to face the tower): centre (cx, cz), bottom cy and size w × h × d in
  // frame space (X = right as seen from the tower, Z = towards the tower).
  // o: { color, uv: [u0, v0, u1, v1] for the front face, uvRest: [u, v] for the other faces, surf: adds a collision box }
  add(f, cx, cy, cz, w, h, d, o = {}) {
    const half = [w / 2, h / 2, d / 2], cen = [cx, cy + h / 2, cz], c = o.color || WHITE, s = this.s;
    const ext = (a) => Math.abs(a[0]) * half[0] + Math.abs(a[1]) * half[1] + Math.abs(a[2]) * half[2];
    const off = (f.x + f.z + cx) * 0.37;
    for (let fi = 0; fi < 6; fi++) {
      const [n, u, v] = FACES[fi], hn = ext(n), hu = ext(u), hv = ext(v), base = this.n;
      for (let k = 0; k < 4; k++) {
        const su = k === 1 || k === 2 ? 1 : -1, sv = k >= 2 ? 1 : -1;
        const lx = cen[0] + n[0] * hn + u[0] * hu * su + v[0] * hv * sv;
        const ly = cen[1] + n[1] * hn + u[1] * hu * su + v[1] * hv * sv;
        const lz = cen[2] + n[2] * hn + u[2] * hu * su + v[2] * hv * sv;
        this.pos.push(f.x + lx * f.c + lz * f.s, f.y + ly, f.z - lx * f.s + lz * f.c);
        this.nor.push(n[0] * f.c + n[2] * f.s, n[1], -n[0] * f.s + n[2] * f.c);
        if (o.uv && fi === 4) this.uv.push(su < 0 ? o.uv[0] : o.uv[2], sv < 0 ? o.uv[1] : o.uv[3]);
        else if (o.uvRest) this.uv.push(o.uvRest[0], o.uvRest[1]);
        else this.uv.push(off + su * hu * s, (cen[1] + sv * hv) * s);
        this.col.push(c[0], c[1], c[2]);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      this.n += 4;
    }
    if (o.surf) {
      this.obbs.push({
        x: f.x + cen[0] * f.c + cen[2] * f.s, y: f.y + cen[1], z: f.z - cen[0] * f.s + cen[2] * f.c,
        c: f.c, s: f.s, h: half, rad: Math.hypot(half[0], half[1], half[2]), surf: o.surf,
      });
    }
  }
  mesh(mat, parent) {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    parent.add(m);
    return m;
  }
}

// ---- placement ----
const _v = new THREE.Vector3();
const inArena = (x, z, m) => x > ARENA.minX + m && x < ARENA.maxX - m && z > ARENA.minZ + m && z < ARENA.maxZ - m;
// height of the ground u metres to the right of frame f, relative to the frame's own ground point
const ground = (f, u) => G.world.groundHeight(f.x + f.c * u, f.z - f.s * u) - f.y;
function seen(x, y, z) {
  _v.set(x - EYE.x, y - EYE.y, z - EYE.z);
  const len = _v.length();
  _v.multiplyScalar(1 / len);
  return !G.world.raycast(EYE.x, EYE.y, EYE.z, _v.x, _v.y, _v.z, len - 0.25);
}
function free(f, u, tall) {
  const x = f.x + f.c * u, z = f.z - f.s * u, r = 0.8, y0 = f.y - 0.3, y1 = f.y + tall;
  for (const c of G.world.colliders) {
    if (c.alive && c.maxX > x - r && c.minX < x + r && c.maxZ > z - r && c.minZ < z + r && c.maxY > y0 && c.minY < y1) return false;
  }
  return true;
}
// Search around (range d0, bearing b0) for a spot where every probe [u (m to the right), height] is in plain view,
// every foot [u] stands on fairly level, empty ground, and the target's bearing span stays clear of earlier ones.
function find(d0, b0, spec, taken) {
  for (const dd of [0, 8, -8, 16, -16]) {
    const d = d0 + dd, half = Math.atan2(spec.hw, d) / D2R;
    for (let k = 0; k <= 24; k++) {
      const b = b0 + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
      if (taken.some(([lo, hi]) => b + half > lo - 1 && b - half < hi + 1)) continue;
      const x = EYE.x + d * Math.sin(b * D2R), z = EYE.z - d * Math.cos(b * D2R);
      if (!inArena(x, z, spec.hw + 4)) continue;
      const yaw = Math.atan2(EYE.x - x, EYE.z - z);
      const f = { x, y: G.world.groundHeight(x, z), z, yaw, c: Math.cos(yaw), s: Math.sin(yaw), d, b };
      if (!spec.feet.every((u) => Math.abs(ground(f, u)) <= spec.flat && free(f, u, spec.tall))) continue;
      if (!spec.probes.every(([u, h]) => seen(f.x + f.c * u, f.y + h, f.z - f.s * u))) continue;
      taken.push([b - half, b + half]);
      return f;
    }
  }
  return null;
}

// ---- distance signs: one canvas atlas of 4 × 4 cells (cell 0 = plain board) ----
const BLANK = [0.125, 0.875];
const cellUV = (i) => {
  const cx = i % 4, cy = (i / 4) | 0, e = 0.004;
  return [cx / 4 + e, 1 - (cy + 1) / 4 + e, (cx + 1) / 4 - e, 1 - cy / 4 - e];
};
function signAtlas(labels) {
  const c = canvas(512, 256), x = c.getContext('2d');
  x.fillStyle = '#e6dcc4';
  x.fillRect(0, 0, 512, 256);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let i = 1; i < 16; i++) {
    if (!labels[i]) continue;
    const cx = (i % 4) * 128, cy = ((i / 4) | 0) * 64;
    x.strokeStyle = '#2b2722'; x.lineWidth = 4;
    x.strokeRect(cx + 6, cy + 6, 116, 52);
    let fs = 40;
    x.font = `800 ${fs}px "Segoe UI", system-ui, sans-serif`;
    const w = x.measureText(labels[i]).width;
    if (w > 100) { fs = Math.floor(fs * 100 / w); x.font = `800 ${fs}px "Segoe UI", system-ui, sans-serif`; }
    x.fillStyle = '#1c1a17';
    x.fillText(labels[i], cx + 64, cy + 34);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---- build ----
export function buildRange() {
  const root = new THREE.Group();
  root.name = 'range';
  const obbs = [], taken = [], plates = [], sils = [], labels = [];
  const wood = new Boxes(2, obbs), sand = new Boxes(1.6, obbs), metal = new Boxes(3, obbs), signs = new Boxes(1, obbs);

  for (const [d0, b0, kind] of PLATES) {
    const armor = kind === 'armor', diam = armor ? 0.8 : 0.25 + 0.0017 * d0, r = diam / 2;
    const L = r + 0.25 + 0.15 * diam, hy = 1.2 + L, px = r + 0.28;          // hinge-to-centre length, hinge height, post offset
    const sw = 0.45 + 0.0022 * d0, sh = sw * 0.5, sx = px + 0.45 + sw / 2;   // sign size and position
    const f = find(d0, b0, {
      hw: sx + sw / 2, tall: hy + 0.2, flat: 0.6, feet: [-px, 0, px, sx],
      probes: [[0, 1.2], [-r * 0.85, 1.2], [r * 0.85, 1.2], [0, 1.2 + r * 0.85], [0, 1.2 - r * 0.85]],
    }, taken);
    if (!f) { console.warn('range: no clear spot for the ' + d0 + ' m plate'); continue; }
    for (const x of [-px, px]) {
      const g = ground(f, x) - 0.35;
      wood.add(f, x, g, 0, 0.09, hy + 0.1 - g, 0.09, { color: WOOD, surf: 'wood' });
    }
    wood.add(f, 0, hy, 0, 2 * px + 0.16, 0.09, 0.09, { color: WOOD, surf: 'wood' });
    const gs = ground(f, sx), cell = plates.length + 1;
    wood.add(f, sx, gs - 0.3, -0.03, 0.06, 0.55, 0.05, { color: WOOD, surf: 'wood' });
    signs.add(f, sx, gs + 0.25, 0, sw, sh, 0.04, { uv: cellUV(cell), uvRest: BLANK, surf: 'wood' });
    labels[cell] = (armor ? 'AP ' : '') + Math.round(f.d);
    plates.push({ kind: armor ? 'armor' : 'gong', i: plates.length, f, d: f.d, diam, r, L, chain: L - 0.866 * r,
      thk: armor ? 0.05 : 0.02, hinge: new THREE.Vector3(f.x, f.y + hy, f.z) });
  }

  let mover = null;
  for (const A of [10, 7, 5]) {                 // shorter track if the long one does not fit
    const probes = [], feet = [];
    for (let u = -A; u <= A + 0.01; u += A / 4) { probes.push([u, 0.6], [u, 1.55]); feet.push(u); }
    const f = find(MOVER[0], MOVER[1], { hw: A + 1.5, tall: 1.8, flat: 0.45, feet, probes }, taken);
    if (!f) continue;
    sand.add(f, 0, -0.6, 0.65, 2 * A + 3, 1.05, 0.7, { surf: 'sand' });     // berm: top 0.45 m above the track
    mover = { kind: 'mover', f, A, scale: 1 };
    sils.push(mover);
    break;
  }
  if (!mover) console.warn('range: no clear track for the moving target');
  for (const [d0, b0] of POPUPS) {
    const f = find(d0, b0, { hw: 0.7, tall: 1.2, flat: 0.5, feet: [0], probes: [[0, 1.0], [0, 0.55], [-0.15, 0.6], [0.15, 0.6]] }, taken);
    if (!f) { console.warn('range: no clear spot for the ' + d0 + ' m pop-up'); continue; }
    metal.add(f, 0, -0.3, 0.2, 0.62, 0.5, 0.26, { color: STEEL, surf: 'metal' });   // lifter box hides the hinge
    sils.push({ kind: 'popup', f, scale: POP_SCALE });
  }

  const M = G.world.mats;
  wood.mesh(M.wood, root); sand.mesh(M.sandbag, root); metal.mesh(M.metal, root);
  signs.mesh(new THREE.MeshLambertMaterial({ map: signAtlas(labels), vertexColors: true }), root);

  const inst = (geo, mat, n, shadow) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    m.count = n;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;          // instances spread over 400 m; the bounding sphere would never be tighter
    m.castShadow = shadow;
    root.add(m);
    return m;
  };
  const plateMesh = inst(plateGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), plates.length, true);
  const chainMesh = inst(new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0), new THREE.MeshLambertMaterial({ color: 0x2c2b29 }), plates.length * 2, false);
  // paint marks sit on the plate face: the polygon offset keeps them in front even where depth precision is coarse
  const markMesh = inst(new THREE.CircleGeometry(1, 7),
    new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), plates.length * MARKS, false);
  const silMesh = inst(silhouetteGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), sils.length, false);

  const col = new THREE.Color(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const p of plates) {
    plateMesh.setColorAt(p.i, col.set(p.kind === 'armor' ? '#4a4f55' : '#ffffff'));
    for (let k = 0; k < MARKS; k++) {
      markMesh.setMatrixAt(p.i * MARKS + k, zero);
      markMesh.setColorAt(p.i * MARKS + k, col.set(p.kind === 'armor' ? '#c8c6c0' : '#3a3733'));
    }
  }
  sils.forEach((s, i) => { s.i = i; silMesh.setColorAt(i, col.set(s.kind === 'mover' ? '#5e6e82' : '#f07020')); });
  return { root, obbs, plates, sils, mover, pops: sils.filter((s) => s.kind === 'popup'), plateMesh, chainMesh, markMesh, silMesh };
}
