// World assembly: materials, the merged static level, the ground, and dynamic props (crates, barrels).
// Also the world query API used by bullets, explosions and the AI: raycast, line of sight, prop damage.
import { THREE } from './three.js';
import { G } from './core.js';
import { Builder, rayColliders, segmentBlocked } from './builder.js';
import { buildLayout } from './layout.js';
import { createGround, rayGround, groundHeight, groundNormal } from './terrain.js';

const EPS = 0.01;
const overlaps = (a, c) => a.minX < c.maxX - EPS && a.maxX > c.minX + EPS && a.minY < c.maxY - EPS &&
  a.maxY > c.minY + EPS && a.minZ < c.maxZ - EPS && a.maxZ > c.minZ + EPS;

export function createWorld(scene, T) {
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  const lambert = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  const mats = {
    plaster: lambert({ map: T.plaster }),
    concrete: lambert({ map: T.concrete }),
    metal: lambert({ map: T.metal }),
    wood: lambert({ map: T.wood }),
    sandbag: lambert({ map: T.sandbag }),
    asphalt: lambert({ map: T.asphalt, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }),
    trim: lambert(),
  };
  const b = new Builder();
  b.material('plaster', mats.plaster, 4).material('concrete', mats.concrete, 3).material('metal', mats.metal, 3)
    .material('wood', mats.wood, 2).material('sandbag', mats.sandbag, 1.6).material('asphalt', mats.asphalt, 8)
    .material('trim', mats.trim, 4);

  // Props are collected while the layout is built, then drawn as two instanced meshes (2 draw calls total).
  const crates = [], barrels = [];
  const free = (box) => !b.colliders.some((c) => overlaps(box, c));
  const props = {
    crate(x, y, z, s) {
      const box = { minX: x - s / 2, maxX: x + s / 2, minY: y, maxY: y + s, minZ: z - s / 2, maxZ: z + s / 2 };
      if (!free(box)) return null;
      const restOn = y > 0 ? crates.find((o) => Math.abs(o.y + o.s - y) < 0.05 && Math.abs(o.x - x) < o.s / 2 && Math.abs(o.z - z) < o.s / 2) : null;
      if (y > 0 && !restOn) return null;
      const p = { type: 'crate', x, y, z, s, hp: 60, alive: true, i: crates.length, restOn, vy: 0, targetY: y, rot: (crates.length % 4) * Math.PI / 2 };
      p.col = b.collider(box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ, { kind: 'crate', surf: 'wood', cover: true, ref: p });
      crates.push(p);
      return p;
    },
    barrel(x, y, z, explosive) {
      const box = { minX: x - 0.3, maxX: x + 0.3, minY: y, maxY: y + 0.9, minZ: z - 0.3, maxZ: z + 0.3 };
      if (!free(box)) return null;
      const p = { type: 'barrel', x, y, z, explosive: !!explosive, hp: 30, alive: true, i: barrels.length, fuse: -1, rot: barrels.length * 2.4 };
      p.col = b.collider(box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ, { kind: 'barrel', surf: 'metal', ref: p });
      barrels.push(p);
      return p;
    },
  };
  buildLayout(b, props);
  const meshes = b.build(root);
  const ground = createGround(T);
  root.add(ground);

  const crateMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    new THREE.MeshLambertMaterial({ map: T.crate }), Math.max(1, crates.length));
  const barrelMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 14).translate(0, 0.45, 0),
    new THREE.MeshLambertMaterial({ map: T.barrel }), Math.max(1, barrels.length));
  crateMesh.name = 'crates'; barrelMesh.name = 'barrels';
  crateMesh.count = crates.length; barrelMesh.count = barrels.length;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  const placeCrate = (p) => {
    if (p.alive) m4.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(Y, p.rot), sc.set(p.s, p.s, p.s));
    else m4.makeScale(0, 0, 0);
    crateMesh.setMatrixAt(p.i, m4); crateMesh.instanceMatrix.needsUpdate = true;
  };
  const placeBarrel = (p) => {
    if (p.alive) m4.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(Y, p.rot), sc.set(1, 1, 1));
    else m4.makeScale(0, 0, 0);
    barrelMesh.setMatrixAt(p.i, m4); barrelMesh.instanceMatrix.needsUpdate = true;
  };
  crates.forEach((p, i) => { placeCrate(p); crateMesh.setColorAt(i, col.setScalar(0.82 + ((i * 37) % 11) / 50)); });
  barrels.forEach((p, i) => { placeBarrel(p); barrelMesh.setColorAt(i, p.explosive ? col.setRGB(0.78, 0.16, 0.1) : col.setRGB(0.42, 0.47, 0.44)); });
  for (const m of [crateMesh, barrelMesh]) {
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;   // props are spread over the whole map, a bounding sphere would never cull anyway
    root.add(m);
  }

  // ---- destruction ----
  const falling = new Set(), fused = new Set();
  const changed = () => G.requestShadowUpdate?.();
  function drop(p, base) {
    p.targetY = base; p.vy = 0; falling.add(p);
    for (const o of crates) if (o.alive && o.restOn === p) drop(o, base + p.s);
  }
  function breakCrate(p) {
    p.alive = false; p.col.alive = false; placeCrate(p); falling.delete(p);
    v.set(p.x, p.y + p.s / 2, p.z);
    G.fx?.debris?.(v, 'wood', p.s);
    G.audio?.sfx?.('crate', v);
    for (const o of crates) if (o.alive && o.restOn === p) { o.restOn = p.restOn; drop(o, p.targetY); }
    changed();
  }
  function explodeBarrel(p) {
    p.alive = false; p.col.alive = false; fused.delete(p); placeBarrel(p);
    G.explode?.(new THREE.Vector3(p.x, p.y + 0.6, p.z), { radius: 7.5, damage: 170, source: 'barrel' });
    changed();
  }
  // Returns true if the hit object is a prop that reacted (so the caller can skip ricochet effects).
  function damageProp(c, dmg, source = 'bullet') {
    const p = c && c.ref;
    if (!p || !p.alive) return false;
    if (p.type === 'crate') { p.hp -= dmg; if (p.hp <= 0) breakCrate(p); return true; }
    if (p.type === 'barrel' && p.explosive) {
      p.hp -= dmg;
      if (p.hp <= 0) {
        if (source === 'blast') { if (p.fuse < 0) { p.fuse = 0.12 + Math.random() * 0.25; fused.add(p); } }
        else explodeBarrel(p);
      }
      return true;
    }
    return false;
  }
  // Explosion damage to props (enemies are handled by the explosion code itself). Falls off with distance.
  function blast(center, radius, damage) {
    const r2 = radius * radius;
    for (const list of [crates, barrels]) for (const p of list) {
      if (!p.alive) continue;
      const dx = p.x - center.x, dy = p.y + 0.5 - center.y, dz = p.z - center.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2) damageProp(p.col, damage * (1 - Math.sqrt(d2) / radius), 'blast');
    }
  }

  function update(dt) {
    for (const p of falling) {
      p.vy -= 9.8 * dt; p.y += p.vy * dt;
      if (p.y <= p.targetY) { p.y = p.targetY; falling.delete(p); G.audio?.sfx?.('thud', v.set(p.x, p.y, p.z)); changed(); }
      p.col.minY = p.y; p.col.maxY = p.y + p.s;
      placeCrate(p);
    }
    for (const p of fused) { p.fuse -= dt; if (p.fuse <= 0) explodeBarrel(p); }
  }

  // ---- queries ----
  const colliders = b.colliders;
  const RES = { t: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), collider: null, surf: 'sand' };
  // Nearest hit along a normalised ray, against level + props + ground. The result object is shared.
  function raycast(ox, oy, oz, dx, dy, dz, maxT, filter) {
    const h = rayColliders(colliders, ox, oy, oz, dx, dy, dz, maxT, filter);
    const tg = rayGround(ox, oy, oz, dx, dy, dz, h ? h.t : maxT);
    if (tg >= 0 && (!h || tg < h.t)) {
      RES.t = tg; RES.point.set(ox + dx * tg, oy + dy * tg, oz + dz * tg);
      groundNormal(RES.point.x, RES.point.z, RES.normal);
      RES.collider = null; RES.surf = 'sand';
      return RES;
    }
    if (!h) return null;
    RES.t = h.t; RES.point.set(h.x, h.y, h.z); RES.normal.set(h.nx, h.ny, h.nz);
    RES.collider = h.c; RES.surf = h.c.surf;
    return RES;
  }

  function reset() {
    for (const p of crates) {
      p.alive = true; p.hp = 60; p.col.alive = true; p.restOn = p.restOn0;
      p.y = p.targetY = p.y0; p.col.minY = p.y; p.col.maxY = p.y + p.s;
      placeCrate(p);
    }
    falling.clear();
    for (const p of barrels) { p.alive = true; p.hp = 30; p.fuse = -1; p.col.alive = true; placeBarrel(p); }
    fused.clear();
    changed();
  }
  for (const p of crates) { p.y0 = p.y; p.restOn0 = p.restOn; }

  G.world = {
    root, mats, meshes, ground, crateMesh, barrelMesh, colliders, crates, barrels,
    roofs: b.roofs, links: b.links, spawns: b.spawns, perches: b.perches,
    raycast, groundHeight, damageProp, blast, update, reset,
    segmentBlocked: (ax, ay, az, bx, by, bz, f) => segmentBlocked(colliders, ax, ay, az, bx, by, bz, f),
  };
  return G.world;
}
