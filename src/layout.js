// Level layout: the player's sniper tower, a perimeter, a ghost town and an industrial yard.
// Everything is axis-aligned boxes or cylinders, so the same colliders drive bullets, line of sight and the nav graph.
// The player stands on the tower at the origin and looks down -Z (enemies come from far -Z).
import { rng } from './textures.js';

const PLASTER = [[1, 0.96, 0.9], [0.98, 0.9, 0.8], [0.95, 0.93, 0.88], [1, 0.87, 0.72], [0.92, 0.85, 0.78], [0.9, 0.92, 0.94]];
const CONT = [[0.78, 0.28, 0.2], [0.26, 0.42, 0.66], [0.32, 0.52, 0.36], [0.88, 0.52, 0.2], [0.86, 0.86, 0.82], [0.55, 0.32, 0.5]];
const DARK = [0.09, 0.075, 0.065];
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
export const TOWER_H = 8;

export function buildLayout(b, props) {
  const R = rng(4242);
  tower(b);
  perches(b);
  nearZone(b, props, R);
  roads(b);
  TOWN.forEach((o, i) => building(b, { ...o, tint: o.tint || PLASTER[i % PLASTER.length] }, R));
  waterTower(b);
  yard(b, props, R);
  flanks(b, props, R);
  b.spawns.push([-60, -458], [0, -458], [60, -458], [-185, -390], [185, -390], [-195, -250], [195, -250], [-150, -462], [150, -462]);
}

function tower(b) {
  const H = TOWER_H;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('concrete', sx * 2.2, 0, sz * 1.9, 0.45, H - 0.4, 0.45);
  for (const y of [2.6, 5.2]) {
    b.box('concrete', 0, y, -1.9, 4.4, 0.3, 0.3); b.box('concrete', 0, y, 1.9, 4.4, 0.3, 0.3);
    b.box('concrete', -2.2, y, 0, 0.3, 0.3, 3.8); b.box('concrete', 2.2, y, 0, 0.3, 0.3, 3.8);
  }
  b.box('concrete', 0, H - 0.4, 0, 5.4, 0.3, 4.8);
  b.box('wood', 0, H - 0.1, 0, 5.2, 0.1, 4.6, { surf: 'wood' });
  // sandbags: chest high when standing, full cover when crouched
  b.box('sandbag', 0, H, -2.05, 5.2, 1.05, 0.55, { surf: 'sand' });
  b.box('sandbag', -2.35, H, -0.95, 0.5, 1.05, 1.7, { surf: 'sand' });
  b.box('sandbag', 2.35, H, -0.95, 0.5, 1.05, 1.7, { surf: 'sand' });
  b.box('wood', -2.48, H + 0.95, 1.1, 0.1, 0.1, 2.3, { surf: 'wood' });
  b.box('wood', 2.48, H + 0.95, 1.1, 0.1, 0.1, 2.3, { surf: 'wood' });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('wood', sx * 2.42, H, sz * 2.12, 0.16, 3.15, 0.16, { surf: 'wood' });
  b.box('metal', 0, H + 3.15, 0, 5.9, 0.12, 5.3, { surf: 'metal', color: [0.8, 0.74, 0.66] });
  // ladder at the back
  b.box('wood', -0.45, 0, 2.45, 0.08, H, 0.08, { collide: false }); b.box('wood', 0.45, 0, 2.45, 0.08, H, 0.08, { collide: false });
  for (let y = 0.4; y < H; y += 0.45) b.box('wood', 0, y, 2.45, 0.9, 0.05, 0.06, { collide: false });
}

function nest(b, x, z) {
  b.box('sandbag', x, 0, z + 1.3, 3.2, 1.1, 0.6, { surf: 'sand', cover: true });
  b.box('sandbag', x - 1.6, 0, z + 0.2, 0.6, 1.1, 1.8, { surf: 'sand', cover: true });
  b.box('sandbag', x + 1.6, 0, z + 0.2, 0.6, 1.1, 1.8, { surf: 'sand', cover: true });
}

function wreck(b, x, z, alongZ, color) {
  const L = 4.3, W = 1.9, s = (w, d) => (alongZ ? [d, w] : [w, d]);
  const [w1, d1] = s(L, W), [w2, d2] = s(2.2, 1.75);
  b.box('metal', x, 0.3, z, w1, 0.95, d1, { surf: 'metal', color, cover: true, bottom: true });
  b.box('metal', x + (alongZ ? 0 : -0.3), 1.25, z + (alongZ ? 0.3 : 0), w2, 0.7, d2, { surf: 'metal', color: shade(color, 0.8) });
  for (const [ox, oz] of [[-1.3, -0.8], [1.3, -0.8], [-1.3, 0.8], [1.3, 0.8]]) {
    b.box('trim', x + (alongZ ? oz : ox), 0, z + (alongZ ? ox : oz), 0.7, 0.55, 0.7, { color: DARK, collide: false });
  }
}

function ruin(b, x, z, R) {
  const n = 3 + ((R() * 3) | 0), along = R() < 0.5;
  for (let i = 0; i < n; i++) {
    const h = 0.8 + R() * 2.4, len = 1.6 + R() * 1.6;
    const off = (i - n / 2) * 1.9;
    b.box('plaster', x + (along ? off : 0), 0, z + (along ? 0 : off), along ? len : 0.5, h, along ? 0.5 : len,
      { color: PLASTER[(R() * PLASTER.length) | 0], surf: 'plaster', cover: h < 1.6 });
  }
}

function nearZone(b, props, R) {
  for (let x = -55.8; x <= 56; x += 3.6) if (Math.abs(x) > 7) b.box('concrete', x, 0, -28, 3.2, 1.0, 0.7, { cover: true });
  // checkpoint booth + boom barrier
  b.box('plaster', 10, 0, -31, 2.6, 2.7, 2.6, { color: PLASTER[2] });
  b.box('metal', 10, 2.7, -31, 3.3, 0.15, 3.3, { surf: 'metal' });
  b.box('trim', 10, 1.2, -29.68, 1.4, 0.9, 0.06, { color: DARK, collide: false });
  b.box('concrete', -6.5, 0, -30, 0.35, 1.2, 0.35);
  b.box('trim', 0, 1.05, -30, 12.5, 0.12, 0.12, { color: [0.75, 0.12, 0.08], collide: false });
  for (const [x, z] of [[-22, -58], [24, -66], [-6, -92], [38, -102], [-42, -98], [62, -82], [-72, -72]]) {
    nest(b, x, z);
    props.crate(x + 2.6, 0, z + 0.8, 1.1);
    if (R() < 0.6) props.crate(x + 2.6, 1.1, z + 0.8, 1.0);
    if (R() < 0.5) props.barrel(x - 2.5, 0, z + 1.5, true);
  }
  // gas station: shop, canopy, pumps and explosive barrels
  b.boxMM('plaster', -64, 0, -74, -53, 3.6, -64, { color: PLASTER[3] });
  b.boxMM('trim', -60, 0, -64.05, -57.5, 2.3, -63.95, { color: DARK, collide: false });
  for (const [x, z] of [[-49, -57], [-39, -57], [-49, -67], [-39, -67]]) b.box('concrete', x, 0, z, 0.4, 4.4, 0.4);
  b.boxMM('metal', -51, 4.4, -69, -37, 4.9, -55, { surf: 'metal', color: [0.85, 0.3, 0.22] });
  b.box('trim', -46, 0, -62, 0.7, 1.5, 1.0, { color: [0.7, 0.15, 0.1], surf: 'metal' });
  b.box('trim', -42, 0, -62, 0.7, 1.5, 1.0, { color: [0.7, 0.15, 0.1], surf: 'metal' });
  for (const [x, z] of [[-47.5, -64], [-44, -59.5], [-40.5, -64.5], [-54, -62]]) props.barrel(x, 0, z, true);
  wreck(b, 14, -84, false, [0.6, 0.55, 0.45]);
  wreck(b, -17, -110, true, [0.45, 0.5, 0.55]);
  wreck(b, 3, -148, true, [0.62, 0.3, 0.2]);
  wreck(b, -3, -236, false, [0.5, 0.45, 0.35]);
  wreck(b, 31, -56, true, [0.4, 0.42, 0.3]);
  for (const [x, z] of [[-80, -42], [86, -58], [75, -112], [-76, -114]]) ruin(b, x, z, R);
  for (const [x, z] of [[18, -40], [-30, -44], [5, -70], [-12, -76]]) { props.crate(x, 0, z, 1.2); if (R() < 0.5) props.barrel(x + 1.4, 0, z - 0.4, R() < 0.5); }
}

function roads(b) {
  const o = { collide: false, ao: 1, color: [0.95, 0.92, 0.86] };
  b.boxMM('asphalt', -6, 0, -452, 6, 0.06, -24, o);
  b.boxMM('asphalt', -75, 0, -164, -6, 0.06, -158, o);
  b.boxMM('asphalt', 6, 0, -164, 75, 0.06, -158, o);
  b.boxMM('asphalt', -110, 0, -284, -6, 0.06, -278, o);
  b.boxMM('asphalt', 6, 0, -284, 110, 0.06, -278, o);
}

// Ghost town. zN = side facing the player (larger z), zF = far side. The street face is the side nearer x = 0.
const TOWN = [
  { x0: -23, x1: -9.5, zN: -120, zF: -134, h: 7, stairs: true, awning: [0.7, 0.2, 0.15] },
  { x0: -21, x1: -9.5, zN: -140, zF: -156, h: 4, awning: [0.2, 0.35, 0.6] },
  { x0: -27, x1: -9.5, zN: -166, zF: -184, h: 9.5, stairs: true, belfry: true },
  { x0: -23, x1: -9.5, zN: -190, zF: -205, h: 7, stairs: true },
  { x0: -20, x1: -9.5, zN: -212, zF: -226, h: 4, awning: [0.25, 0.5, 0.3] },
  { x0: -24, x1: -9.5, zN: -232, zF: -250, h: 7, stairs: true },
  { x0: 9.5, x1: 22, zN: -118, zF: -130, h: 4, awning: [0.75, 0.55, 0.2] },
  { x0: 9.5, x1: 26, zN: -138, zF: -156, h: 7.5, stairs: true },
  { x0: 9.5, x1: 20, zN: -166, zF: -176, h: 4 },
  { x0: 9.5, x1: 24, zN: -184, zF: -202, h: 7, stairs: true },
  { x0: 9.5, x1: 21, zN: -222, zF: -236, h: 4, awning: [0.6, 0.2, 0.3] },
  { x0: 9.5, x1: 25, zN: -242, zF: -258, h: 7, stairs: true },
  { x0: -58, x1: -38, zN: -126, zF: -146, h: 5 },
  { x0: -66, x1: -44, zN: -184, zF: -208, h: 8, stairs: true },
  { x0: -52, x1: -36, zN: -228, zF: -246, h: 4 },
  { x0: 40, x1: 60, zN: -124, zF: -144, h: 6, stairs: true },
  { x0: 45, x1: 70, zN: -176, zF: -198, h: 4 },
  { x0: 38, x1: 58, zN: -226, zF: -246, h: 8, stairs: true },
];

function building(b, o, R) {
  const { x0, x1, zN, zF, h } = o, mat = o.mat || 'plaster', surf = o.surf || 'plaster';
  const w = x1 - x0, d = zN - zF, cx = (x0 + x1) / 2, cz = (zN + zF) / 2;
  const east = x1 < 0;                       // street face is +X (east) for buildings left of the street
  const sx = east ? x1 : x0, out = east ? 1 : -1;
  b.box(mat, cx, 0, cz, w, h, d, { color: o.tint, surf });
  // stairs along the player-facing wall, climbing away from the street
  let gap = null;
  if (o.stairs) {
    const n = Math.ceil(h / 0.5), rise = h / n, tread = Math.min(0.62, (w - 1.2) / n), cd = -out;
    const xs = sx + cd * 0.3;
    for (let i = 0; i < n; i++) {
      const a = xs + cd * i * tread, c = xs + cd * (i + 1) * tread;
      b.boxMM('concrete', Math.min(a, c), 0, zN, Math.max(a, c), (i + 1) * rise, zN + 1.3, { color: [0.92, 0.88, 0.82] });
    }
    const xt = xs + cd * n * tread;
    gap = [Math.min(xt, xt - cd * 1.4), Math.max(xt, xt - cd * 1.4)];
    const roof = b.roofs.length;
    b.links.push({ a: [xs - cd * 0.7, 0, zN + 0.65], b: [xt - cd * 0.35, h, zN + 0.65], r: [xt - cd * 0.7, h, zN - 1.2], roof });
  }
  // parapet: low wall around the roof, cover for robots up there
  const ph = 0.85, pt = 0.3, pc = shade(o.tint, 0.9), po = { color: pc, surf, cover: true };
  if (gap) {
    if (gap[0] > x0) b.boxMM(mat, x0, h, zN - pt, gap[0], h + ph, zN, po);
    if (gap[1] < x1) b.boxMM(mat, gap[1], h, zN - pt, x1, h + ph, zN, po);
  } else b.boxMM(mat, x0, h, zN - pt, x1, h + ph, zN, po);
  b.boxMM(mat, x0, h, zF, x1, h + ph, zF + pt, po);
  b.boxMM(mat, x0, h, zF + pt, x0 + pt, h + ph, zN - pt, po);
  b.boxMM(mat, x1 - pt, h, zF + pt, x1, h + ph, zN - pt, po);
  b.roofs.push({ minX: x0 + 0.7, maxX: x1 - 0.7, minZ: zF + 0.7, maxZ: zN - 0.7, y: h });
  if (o.belfry) {
    b.box(mat, cx, h, cz, 5, 6, 5, { color: o.tint, surf });
    b.box('trim', cx, h + 3.6, cz + 2.52, 1.4, 1.8, 0.06, { color: DARK, collide: false });
    const t = h + 6;
    b.boxMM(mat, cx - 2.5, t, cz + 2.2, cx + 2.5, t + 1, cz + 2.5, po);
    b.boxMM(mat, cx - 2.5, t, cz - 2.5, cx + 2.5, t + 1, cz - 2.2, po);
    b.perches.push([cx, t, cz]);
  }
  // windows and door
  const floors = Math.max(1, Math.round(h / 3.5));
  const win = (axis, plane, from, to, y, isStreet) => {
    const span = to - from, nW = Math.max(1, Math.floor((span - 2) / 3.2));
    for (let k = 0; k < nW; k++) {
      const t = from + (span / nW) * (k + 0.5);
      const door = isStreet && y < 1 && k === (nW >> 1);
      const boarded = !door && R() < 0.22;
      const yy = door ? 0 : y + 1.1, hh = door ? 2.3 : 1.4, ww = door ? 1.5 : 1.1;
      const m = boarded ? 'wood' : 'trim', c = boarded ? [0.9, 0.85, 0.8] : DARK;
      if (axis === 'x') b.box(m, plane, yy, t, 0.1, hh, ww, { color: c, collide: false, ao: 1 });
      else b.box(m, t, yy, plane, ww, hh, 0.1, { color: c, collide: false, ao: 1 });
    }
  };
  for (let f = 0; f < floors; f++) {
    const y = f * 3.4;
    win('x', sx, zF, zN, y, true);
    if (!o.stairs) win('z', zN, x0, x1, y, false);
  }
  if (o.awning) b.boxMM('trim', Math.min(sx, sx + out * 1.6), 2.7, cz - 1.8, Math.max(sx, sx + out * 1.6), 2.78, cz + 1.8, { color: o.awning, collide: false });
}

function waterTower(b) {
  const x = 32, z = -212, H = 13;
  for (const [ox, oz] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) b.box('metal', x + ox, 0, z + oz, 0.35, H, 0.35, { surf: 'metal', color: [0.6, 0.55, 0.5] });
  b.box('wood', x, H, z, 6.4, 0.25, 6.4, { surf: 'wood' });
  b.cyl('metal', x, H + 0.25, z, 2.6, 5, 16, { surf: 'metal', color: [0.75, 0.72, 0.66] });
  b.box('metal', x, H + 0.25, z + 3.05, 6.4, 0.9, 0.12, { surf: 'metal', cover: true, color: [0.6, 0.55, 0.5] });
  b.perches.push([x - 1.5, H + 0.25, z + 2.75], [x + 1.5, H + 0.25, z + 2.75]);
}

function container(b, x, y, z, color) {
  b.box('metal', x, y, z, 2.44, 2.59, 6.06, { surf: 'metal', color, cover: y < 0.1, bottom: y > 0 });
}

function yard(b, props, R) {
  for (let x = -100; x < 100; x += 6) {
    if (Math.abs(x + 3) < 9 || R() < 0.25) continue;
    b.box('concrete', x + 3, 0, -275, 5.4, 1.1 + R() * 0.3, 0.45, { cover: true });
  }
  building(b, { x0: -75, x1: -35, zN: -295, zF: -335, h: 11, stairs: true, mat: 'metal', surf: 'metal', tint: [0.86, 0.82, 0.74] }, R);
  building(b, { x0: 35, x1: 80, zN: -300, zF: -345, h: 9, stairs: true, mat: 'metal', surf: 'metal', tint: [0.7, 0.75, 0.78] }, R);
  const cols = [-24, -21.2, -13, -10.2, 10.2, 13, 21.2, 24], rows = [-298, -306.5, -322, -330.5, -350, -358.5];
  for (const x of cols) for (const z of rows) {
    if (R() < 0.3) continue;
    const stack = 1 + (R() < 0.45 ? 1 : 0) + (R() < 0.15 ? 1 : 0);
    for (let k = 0; k < stack; k++) container(b, x, k * 2.59, z, CONT[(R() * CONT.length) | 0]);
  }
  for (const z of [-314, -342]) for (const x of [-17, 17]) { props.crate(x, 0, z, 1.2); props.crate(x + 1.3, 0, z + 0.4, 1.0); if (R() < 0.6) props.barrel(x - 1.4, 0, z, true); }
  // silos with a catwalk (marksman perch on top)
  b.cyl('concrete', -98, 0, -386, 5, 22, 18, { color: [0.92, 0.9, 0.86] });
  b.cyl('concrete', -86, 0, -386, 5, 22, 18, { color: [0.88, 0.86, 0.82] });
  b.box('metal', -92, 21.7, -386, 2.6, 0.3, 1.4, { surf: 'metal' });
  b.box('metal', -98, 22, -381.6, 3.4, 0.9, 0.2, { surf: 'metal', cover: true });
  b.perches.push([-98, 22, -383]);
  // fuel tanks + pipe rack, explosive barrels around them
  for (const [x, z] of [[62, -392], [75, -403], [60, -415]]) b.cyl('metal', x, 0, z, 4.5, 7, 16, { surf: 'metal', color: [0.86, 0.86, 0.82] });
  b.boxMM('metal', 30, 5, -381, 56, 5.5, -380.5, { surf: 'metal', color: [0.55, 0.5, 0.45] });
  for (let x = 31; x <= 55; x += 8) b.box('metal', x, 0, -380.75, 0.3, 5, 0.3, { surf: 'metal' });
  for (const [x, z] of [[54, -398], [56, -400], [68, -410], [52, -420]]) props.barrel(x, 0, z, true);
  // gantry crane with a hanging container
  const yellow = [0.92, 0.7, 0.15];
  for (const x of [-28, 28]) for (const z of [-398, -406]) b.box('metal', x, 0, z, 1.1, 24, 1.1, { surf: 'metal', color: yellow });
  b.boxMM('metal', -29, 24, -403, 29, 25.6, -401, { surf: 'metal', color: yellow });
  b.boxMM('metal', -29, 24, -407, 29, 25.6, -405, { surf: 'metal', color: yellow });
  b.box('metal', 6, 23.2, -403.9, 3, 1.2, 3.6, { surf: 'metal', color: shade(yellow, 0.8) });
  b.box('trim', 6, 14.6, -403.9, 0.08, 8.6, 0.08, { color: DARK, collide: false });
  b.box('metal', 6, 12, -403.9, 2.44, 2.59, 6.06, { surf: 'metal', color: CONT[1], bottom: true });
  // guard tower (enemy perch) and the back wall with three gates
  for (const [ox, oz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) b.box('wood', 95 + ox, 0, -330 + oz, 0.3, 9, 0.3, { surf: 'wood' });
  b.box('wood', 95, 9, -330, 4, 0.3, 4, { surf: 'wood' });
  b.box('sandbag', 95, 9.3, -328.3, 4, 0.9, 0.5, { surf: 'sand', cover: true });
  b.perches.push([95, 9.3, -329.5]);
  for (const [a, c] of [[-130, -63], [-57, -3], [3, 57], [63, 130]]) b.boxMM('concrete', a, 0, -446, c, 3.2, -445.4);
}

function flanks(b, props, R) {
  for (const [x, z] of [[-110, -160], [112, -150], [-120, -262], [118, -282], [-150, -90], [150, -100], [-160, -340], [160, -350]]) ruin(b, x, z, R);
  // desert rocks
  for (let i = 0; i < 14; i++) {
    const side = i % 2 ? 1 : -1, x = side * (125 + R() * 80), z = -60 - R() * 380;
    const s = 1.5 + R() * 3.5;
    b.box('concrete', x, 0, z, s * (0.8 + R() * 0.6), s * (0.5 + R() * 0.5), s * (0.8 + R() * 0.6), { color: [0.78, 0.62, 0.46], surf: 'rock', cover: true });
  }
  for (let i = 0; i < 8; i++) props.crate((R() - 0.5) * 180, 0, -40 - R() * 400, 1.2);
}

// Sniper perches: places the player can stand. x/y/z = the floor point the perch is built around (y = floor height),
// rect = [minX, maxX, minZ, maxZ] walkable area relative to that point, spawn = [x, z] where a jump lands.
// The tower is first: every game starts there. perches.js moves the player between them.
export const PERCHES = [
  { id: 'tower', x: 0, y: TOWER_H, z: 0, rect: [-1.95, 1.95, -1.45, 2.0], spawn: [0, -0.85] },
  { id: 'bunker', x: -13, y: 3.2, z: -9, rect: [-2.3, 2.3, -1.7, 2.0], spawn: [0, -1.1] },
  { id: 'scaffold', x: 14, y: 5.0, z: -12, rect: [-1.85, 1.85, -1.1, 1.55], spawn: [0, -0.6] },
  { id: 'booth', x: 10, y: 2.85, z: -31, rect: [-1.45, 1.45, -1.0, 1.45], spawn: [0, -0.5] },
];

function perches(b) {
  // bunker: a low concrete block on the left, sandbags along the roof's front edge
  const [, bk, sc, bo] = PERCHES;
  b.box('concrete', bk.x, 0, bk.z, 5.8, bk.y, 4.6);
  b.box('trim', bk.x, 1.3, bk.z - 2.31, 3.2, 0.35, 0.04, { color: DARK, collide: false });   // gun slit
  b.box('sandbag', bk.x, bk.y, bk.z - 2.05, 5.6, 1.05, 0.5, { surf: 'sand' });
  for (const sx of [-1, 1]) b.box('sandbag', bk.x + sx * 2.65, bk.y, bk.z - 0.9, 0.5, 1.05, 1.8, { surf: 'sand' });
  for (const sx of [-0.4, 0.4]) b.box('metal', bk.x + sx, 0, bk.z + 2.36, 0.06, bk.y + 0.9, 0.06, { surf: 'metal', collide: false });
  for (let y = 0.35; y < bk.y; y += 0.4) b.box('metal', bk.x, y, bk.z + 2.36, 0.8, 0.04, 0.05, { surf: 'metal', collide: false });
  // scaffold: a wooden platform on the right, higher, with a sandbag front and rails
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('wood', sc.x + sx * 1.95, 0, sc.z + sz * 1.65, 0.22, sc.y - 0.15, 0.22, { surf: 'wood' });
  for (const y of [1.6, 3.2]) {
    b.box('wood', sc.x, y, sc.z - 1.65, 3.9, 0.12, 0.12, { surf: 'wood', collide: false });
    b.box('wood', sc.x, y, sc.z + 1.65, 3.9, 0.12, 0.12, { surf: 'wood', collide: false });
  }
  b.box('wood', sc.x, sc.y - 0.15, sc.z, 4.2, 0.15, 3.6, { surf: 'wood' });
  b.box('sandbag', sc.x, sc.y, sc.z - 1.55, 4.2, 1.0, 0.5, { surf: 'sand' });
  for (const sx of [-1, 1]) b.box('wood', sc.x + sx * 2.05, sc.y + 0.95, sc.z + 0.3, 0.08, 0.08, 3.0, { surf: 'wood' });
  b.box('wood', sc.x, sc.y + 0.95, sc.z + 1.75, 4.1, 0.08, 0.08, { surf: 'wood' });
  for (const sx of [-0.4, 0.4]) b.box('wood', sc.x + sx, 0, sc.z + 1.9, 0.07, sc.y + 0.9, 0.07, { collide: false });
  for (let y = 0.4; y < sc.y; y += 0.45) b.box('wood', sc.x, y, sc.z + 1.9, 0.8, 0.05, 0.06, { collide: false });
  // checkpoint booth roof (the booth is built in nearZone): a low sandbag lip, far forward and exposed
  b.box('sandbag', bo.x, bo.y, bo.z - 1.4, 3.2, 0.6, 0.4, { surf: 'sand' });
}
