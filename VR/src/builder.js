// Static level builder.
// Boxes and cylinders are collected per material and merged into ONE mesh per material (few draw calls, good for Quest).
// Solid pieces also register axis-aligned colliders, used by bullets, AI line-of-sight checks and the nav graph.
import { THREE } from './three.js';

const WHITE = [1, 1, 1];

export class Builder {
  constructor() {
    this.groups = new Map();
    this.colliders = [];
    this.roofs = [];      // walkable roof areas (AI perches)
    this.links = [];      // stairs / ladders: { a: ground point, b: roof point, roof }
    this.spawns = [];     // enemy entry points far from the player
    this.perches = [];    // high sniper positions for marksmen
  }

  material(key, material, uvScale = 4) {
    this.groups.set(key, { material, uvScale, pos: [], nor: [], uv: [], col: [], idx: [], n: 0 });
    return this;
  }

  // One quad from 4 corners in order around the edge. The winding is fixed automatically so the face points along n.
  // UVs come from world coordinates, so textures line up across neighbouring boxes.
  quad(g, a, b, c, d, n, color, ao) {
    const s = 1 / g.uvScale;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const flip = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] < 0;
    const pts = flip ? [a, d, c, b] : [a, b, c, d];
    const ax = Math.abs(n[0]), ay = Math.abs(n[1]);
    const base = g.n;
    for (const p of pts) {
      g.pos.push(p[0], p[1], p[2]);
      g.nor.push(n[0], n[1], n[2]);
      if (ay > 0.7) g.uv.push(p[0] * s, p[2] * s);
      else if (ax > 0.7) g.uv.push(p[2] * s, p[1] * s);
      else g.uv.push(p[0] * s, p[1] * s);
      // cheap contact shadow: vertices touching the ground are darker
      const k = p[1] < 0.05 ? ao : 1;
      g.col.push(color[0] * k, color[1] * k, color[2] * k);
    }
    g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    g.n += 4;
  }

  // Axis-aligned box: x/z = centre, y = bottom, w/h/d = size along x/y/z.
  // opt: { color:[r,g,b], collide:true, kind, surf, cover, ao }
  box(key, x, y, z, w, h, d, opt = {}) {
    const g = this.groups.get(key);
    if (!g) throw new Error('Builder: unknown material ' + key);
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
    const c = opt.color || WHITE, ao = opt.ao ?? 0.72;
    this.quad(g, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0], c, ao);
    this.quad(g, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], c, ao);
    this.quad(g, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], c, ao);
    if (y0 > 0.01 || opt.bottom) this.quad(g, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], c, ao);
    this.quad(g, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], c, ao);
    this.quad(g, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [0, 0, -1], c, ao);
    if (opt.collide === false) return null;
    return this.collider(x0, y0, z0, x1, y1, z1, opt);
  }

  // Same as box() but from min/max corners.
  boxMM(key, x0, y0, z0, x1, y1, z1, opt) {
    return this.box(key, (x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, opt);
  }

  // Vertical cylinder (silos, tanks, water tower). The collider is an octagon made of 3 boxes.
  cyl(key, x, y, z, r, h, seg = 16, opt = {}) {
    const g = this.groups.get(key), s = 1 / g.uvScale, c = opt.color || WHITE;
    const ao = opt.ao ?? 0.72, circ = Math.PI * 2 * r;
    for (let i = 0; i < seg; i++) {
      const base = g.n;
      for (const [f, yy] of [[i, y], [i + 1, y], [i + 1, y + h], [i, y + h]]) {
        const a = (f / seg) * Math.PI * 2, nx = Math.cos(a), nz = Math.sin(a);
        g.pos.push(x + nx * r, yy, z + nz * r);
        g.nor.push(nx, 0, nz);
        g.uv.push((f / seg) * circ * s, yy * s);
        const k = yy < 0.05 ? ao : 1;
        g.col.push(c[0] * k, c[1] * k, c[2] * k);
      }
      g.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      g.n += 4;
    }
    if (opt.cap !== false) {
      const base = g.n, top = y + h;
      g.pos.push(x, top, z); g.nor.push(0, 1, 0); g.uv.push(x * s, z * s); g.col.push(c[0], c[1], c[2]);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        g.pos.push(px, top, pz); g.nor.push(0, 1, 0); g.uv.push(px * s, pz * s); g.col.push(c[0], c[1], c[2]);
      }
      for (let i = 0; i < seg; i++) g.idx.push(base, base + 2 + i, base + 1 + i);
      g.n += seg + 2;
    }
    if (opt.collide === false) return null;
    const a = r * 0.414, q = r * 0.707;
    const first = this.collider(x - r, y, z - a, x + r, y + h, z + a, opt);
    this.collider(x - a, y, z - r, x + a, y + h, z + r, opt);
    this.collider(x - q, y, z - q, x + q, y + h, z + q, opt);
    return first;
  }

  collider(x0, y0, z0, x1, y1, z1, opt = {}) {
    const c = {
      id: this.colliders.length,
      minX: x0, minY: y0, minZ: z0, maxX: x1, maxY: y1, maxZ: z1,
      kind: opt.kind || 'static',          // static | crate | barrel
      surf: opt.surf || 'concrete',        // impact effect + sound family
      cover: !!opt.cover,                  // hint for the AI cover finder
      alive: true,
      ref: opt.ref ?? null,
    };
    this.colliders.push(c);
    return c;
  }

  // Merge everything into one mesh per material and add them to parent.
  build(parent) {
    const meshes = {};
    for (const [key, g] of this.groups) {
      if (!g.n) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3));
      geo.setIndex(g.idx);
      geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, g.material);
      m.name = 'static-' + key;
      m.castShadow = m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      parent.add(m);
      meshes[key] = m;
      g.pos = g.nor = g.uv = g.col = g.idx = null;
      g.n = 0;
    }
    return meshes;
  }
}

// Ray against a list of colliders. d must be normalised. Returns the nearest hit or null.
// The result object is SHARED (reused every call): copy what you need before the next raycast.
const HIT = { t: 0, c: null, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
export function rayColliders(list, ox, oy, oz, dx, dy, dz, maxT, filter) {
  const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
  let best = maxT, bc = null;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c.alive || (filter && !filter(c))) continue;
    let t1 = (c.minX - ox) * ix, t2 = (c.maxX - ox) * ix;
    let tn = t1 < t2 ? t1 : t2, tf = t1 < t2 ? t2 : t1;
    t1 = (c.minY - oy) * iy; t2 = (c.maxY - oy) * iy;
    if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
    if (t1 > tn) tn = t1;
    if (t2 < tf) tf = t2;
    if (tn > tf) continue;
    t1 = (c.minZ - oz) * iz; t2 = (c.maxZ - oz) * iz;
    if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
    if (t1 > tn) tn = t1;
    if (t2 < tf) tf = t2;
    if (tn > tf || tf < 0) continue;
    const t = tn > 0 ? tn : 0;
    if (t < best) { best = t; bc = c; }
  }
  if (!bc) return null;
  const x = ox + dx * best, y = oy + dy * best, z = oz + dz * best;
  HIT.t = best; HIT.c = bc; HIT.x = x; HIT.y = y; HIT.z = z;
  // the face we hit is the one the hit point is closest to
  let m = Math.abs(x - bc.minX), e;
  HIT.nx = -1; HIT.ny = 0; HIT.nz = 0;
  if ((e = Math.abs(x - bc.maxX)) < m) { m = e; HIT.nx = 1; HIT.ny = 0; HIT.nz = 0; }
  if ((e = Math.abs(y - bc.minY)) < m) { m = e; HIT.nx = 0; HIT.ny = -1; HIT.nz = 0; }
  if ((e = Math.abs(y - bc.maxY)) < m) { m = e; HIT.nx = 0; HIT.ny = 1; HIT.nz = 0; }
  if ((e = Math.abs(z - bc.minZ)) < m) { m = e; HIT.nx = 0; HIT.ny = 0; HIT.nz = -1; }
  if ((e = Math.abs(z - bc.maxZ)) < m) { HIT.nx = 0; HIT.ny = 0; HIT.nz = 1; }
  return HIT;
}

// True if the segment a->b is blocked by any collider (used for AI line of sight).
export function segmentBlocked(list, ax, ay, az, bx, by, bz, filter) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return false;
  return rayColliders(list, ax, ay, az, dx / len, dy / len, dz / len, len, filter) !== null;
}
