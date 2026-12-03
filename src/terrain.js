// Ground: a flat playable arena (y = 0, keeps physics and AI simple) surrounded by rolling dunes.
// The mesh uses a non-uniform grid: dense near the arena, coarse far away (cheap but smooth where it matters).
import { THREE } from './three.js';
import { rng } from './textures.js';

export const ARENA = { minX: -230, maxX: 230, minZ: -480, maxZ: 70 };
export const GROUND_EXTENT = 2600;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function groundHeight(x, z) {
  const dx = Math.max(ARENA.minX - x, 0, x - ARENA.maxX);
  const dz = Math.max(ARENA.minZ - z, 0, z - ARENA.maxZ);
  if (dx === 0 && dz === 0) return 0;
  const d = Math.hypot(dx, dz);
  const ramp = smooth(0, 110, d);
  const dunes = 9
    + 5.5 * Math.sin(x * 0.011 + Math.sin(z * 0.0068) * 2.2)
    + 4.0 * Math.sin(z * 0.0165 + x * 0.004)
    + 2.2 * Math.sin((x + z) * 0.031 + 1.3)
    + 1.0 * Math.sin(x * 0.07 - z * 0.05);
  return ramp * Math.max(1, dunes) + Math.max(0, d - 260) * 0.035;
}

export function groundNormal(x, z, out) {
  const e = 0.8;
  const hx = groundHeight(x + e, z) - groundHeight(x - e, z);
  const hz = groundHeight(x, z + e) - groundHeight(x, z - e);
  return out.set(-hx, 2 * e, -hz).normalize();
}

// Ray against the ground. Flat arena part is analytic; dunes use marching + bisection. Returns t or -1.
export function rayGround(ox, oy, oz, dx, dy, dz, maxT) {
  if (oy - groundHeight(ox, oz) < 0) return 0;
  // quick exit: ray stays inside the flat arena and goes up
  const step = 3;
  let prev = 0;
  for (let t = step; prev < maxT; t += step) {
    const tt = Math.min(t, maxT);
    const x = ox + dx * tt, y = oy + dy * tt, z = oz + dz * tt;
    if (y - groundHeight(x, z) < 0) {
      let a = prev, b = tt;
      for (let i = 0; i < 14; i++) {
        const m = (a + b) / 2;
        if (oy + dy * m - groundHeight(ox + dx * m, oz + dz * m) < 0) b = m; else a = m;
      }
      return (a + b) / 2;
    }
    // above the highest possible dune and climbing: no hit
    if (dy >= 0 && y > 60) return -1;
    prev = tt;
  }
  return -1;
}

function axis(min, max, lo, hi, base) {
  const pts = [];
  for (let v = lo; v <= hi + 1e-6; v += base) pts.push(v);
  let step = base, v = lo;
  while (v > min) { step *= 1.13; v = Math.max(min, v - step); pts.unshift(v); }
  step = base; v = pts[pts.length - 1];
  while (v < max) { step *= 1.13; v = Math.min(max, v + step); pts.push(v); }
  return pts;
}

export function createGround(tex) {
  const xs = axis(-GROUND_EXTENT, GROUND_EXTENT, ARENA.minX - 40, ARENA.maxX + 40, 10);
  const zs = axis(-GROUND_EXTENT, GROUND_EXTENT, ARENA.minZ - 40, ARENA.maxZ + 40, 10);
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), col = new Float32Array(nx * nz * 3);
  const R = rng(77);
  const blot = Array.from({ length: 24 }, () => ({ x: (R() - 0.5) * 520, z: -R() * 560 + 60, r: 15 + R() * 45, k: 0.86 + R() * 0.1 }));
  for (let j = 0, v = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++, v++) {
      const x = xs[i], z = zs[j], y = groundHeight(x, z);
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
      uv[v * 2] = x / 7; uv[v * 2 + 1] = z / 7;
      // colour: darker in dune troughs, paler on crests, a few darker blotches of compacted ground in the arena
      let k = 1 + Math.sin(x * 0.013) * Math.sin(z * 0.011) * 0.05;
      if (y > 0.5) k *= 0.93 + Math.min(0.14, y * 0.006);
      for (const b of blot) { const d = Math.hypot(x - b.x, z - b.z); if (d < b.r) k *= 1 - (1 - b.k) * (1 - d / b.r); }
      col[v * 3] = k; col[v * 3 + 1] = k * 0.985; col[v * 3 + 2] = k * 0.96;
    }
  }
  const idx = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ map: tex.sand, vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ground';
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  return mesh;
}
