// Procedural textures painted on canvases at startup.
// No image files are downloaded, so there is nothing that can fail to load (no 404s).
import { THREE } from './three.js';

// Small seeded random generator: the same textures and layout on every load.
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tileable value noise in [0,1]: random grid values, smooth interpolation, several octaves.
export function noiseField(size, cells, octaves, rand) {
  const out = new Float32Array(size * size);
  let amp = 1, total = 0, c = cells;
  for (let o = 0; o < octaves; o++) {
    const g = new Float32Array(c * c);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * c, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % c) * c, r1 = ((y0 + 1) % c) * c;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * c, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const xa = x0 % c, xb = (x0 + 1) % c;
        const top = g[r0 + xa] + (g[r0 + xb] - g[r0 + xa]) * sx;
        const bot = g[r1 + xa] + (g[r1 + xb] - g[r1 + xa]) * sx;
        out[y * size + x] += amp * (top + (bot - top) * sy);
      }
    }
    total += amp; amp *= 0.5; c *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

const made = [];

export function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Paint every pixel with fn(x, y, i, px); px is [r, g, b] in 0..255 (the canvas clamps values).
function pixels(c, fn) {
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(c.width, c.height);
  const d = img.data, px = [0, 0, 0];
  for (let y = 0, i = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++, i++) {
      fn(x, y, i, px);
      const o = i * 4;
      d[o] = px[0]; d[o + 1] = px[1]; d[o + 2] = px[2]; d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return ctx;
}

function finish(c, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  made.push(t);
  return t;
}

export function setAnisotropy(n) {
  for (const t of made) t.anisotropy = n;
}

function cracks(ctx, R, S, n, color) {
  ctx.strokeStyle = color; ctx.lineWidth = 1;
  for (let j = 0; j < n; j++) {
    let x = R() * S, y = R() * S;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let s = 0; s < 9; s++) { x += (R() - 0.5) * 18; y += R() * 12; ctx.lineTo(x, y); }
    ctx.stroke();
  }
}

export function makeTextures() {
  const R = rng(20261129);
  const T = {};
  const TAU = Math.PI * 2;

  { // Sand: large soft patches, fine grain and faint wind ripples (frequencies chosen so the tile repeats seamlessly).
    const S = 512, c = canvas(S), big = noiseField(S, 4, 5, R), fine = noiseField(S, 32, 2, R);
    pixels(c, (x, y, i, p) => {
      const rip = Math.sin((y + big[i] * 90) * (TAU * 34 / S)) * 0.5 + 0.5;
      const k = 0.74 + 0.32 * big[i] + 0.10 * fine[i] + 0.05 * rip + (R() - 0.5) * 0.10;
      p[0] = 226 * k; p[1] = 190 * k; p[2] = 142 * k;
    });
    T.sand = finish(c);
  }

  { // Plaster / adobe walls: warm off-white with stains and hairline cracks.
    const S = 256, c = canvas(S), n = noiseField(S, 4, 5, R), m = noiseField(S, 32, 2, R);
    const ctx = pixels(c, (x, y, i, p) => {
      let k = 0.84 + 0.14 * n[i] + 0.06 * m[i] + (R() - 0.5) * 0.05;
      if (n[i] > 0.68) k -= (n[i] - 0.68) * 0.6;
      p[0] = 238 * k; p[1] = 224 * k; p[2] = 198 * k;
    });
    cracks(ctx, R, S, 7, 'rgba(80,60,40,0.30)');
    T.plaster = finish(c);
  }

  { // Concrete: grey, pitted, with formwork seams.
    const S = 256, c = canvas(S), n = noiseField(S, 8, 4, R);
    const ctx = pixels(c, (x, y, i, p) => {
      let k = 0.72 + 0.22 * n[i] + (R() - 0.5) * 0.12;
      if (R() < 0.004) k *= 0.55;
      p[0] = 178 * k; p[1] = 174 * k; p[2] = 166 * k;
    });
    ctx.fillStyle = 'rgba(40,40,40,0.25)';
    ctx.fillRect(0, 0, S, 2); ctx.fillRect(0, S / 2, S, 2); ctx.fillRect(0, 0, 2, S);
    T.concrete = finish(c);
  }

  { // Corrugated sheet metal: vertical ribs, streaks and rust patches (light grey so vertex colours can tint it).
    const S = 256, c = canvas(S), n = noiseField(S, 4, 5, R), st = noiseField(S, 16, 3, R);
    pixels(c, (x, y, i, p) => {
      const rib = 0.80 + 0.20 * Math.sin((x / S) * TAU * 10);
      const rust = Math.max(0, n[i] - 0.6) * 2.2;
      const k = rib * (0.85 + 0.15 * st[i]) + (R() - 0.5) * 0.06;
      p[0] = (196 * (1 - rust) + 150 * rust) * k;
      p[1] = (198 * (1 - rust) + 84 * rust) * k;
      p[2] = (196 * (1 - rust) + 52 * rust) * k;
    });
    T.metal = finish(c);
  }

  { // Weathered wooden planks (horizontal).
    const S = 256, c = canvas(S), n = noiseField(S, 8, 4, R);
    const tones = Array.from({ length: 8 }, () => 0.75 + R() * 0.3);
    pixels(c, (x, y, i, p) => {
      const plank = (y / 32) | 0, yy = y % 32;
      const grain = Math.sin(x * (TAU * 4 / S) + n[i] * 9 + plank * 3) * 0.5 + 0.5;
      let k = tones[plank] * (0.82 + 0.14 * grain + 0.08 * n[i]) + (R() - 0.5) * 0.05;
      if (yy < 2) k *= 0.45;
      p[0] = 168 * k; p[1] = 128 * k; p[2] = 88 * k;
    });
    T.wood = finish(c);
  }

  { // Supply crate face: planks, frame, diagonal brace, nails and a stencil.
    const S = 256, c = canvas(S), ctx = c.getContext('2d');
    ctx.drawImage(T.wood.image, 0, 0);
    ctx.lineWidth = 26; ctx.strokeStyle = '#8d6639';
    ctx.strokeRect(13, 13, S - 26, S - 26);
    ctx.beginPath(); ctx.moveTo(26, 26); ctx.lineTo(S - 26, S - 26); ctx.stroke();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(40,25,10,0.75)';
    ctx.strokeRect(1.5, 1.5, S - 3, S - 3); ctx.strokeRect(26, 26, S - 52, S - 52);
    ctx.fillStyle = 'rgba(30,25,20,0.8)';
    for (const [x, y] of [[13, 13], [S - 13, 13], [13, S - 13], [S - 13, S - 13], [S / 2, 13], [S / 2, S - 13]]) {
      ctx.beginPath(); ctx.arc(x, y, 3, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(25,25,25,0.55)'; ctx.font = 'bold 26px monospace'; ctx.textAlign = 'center';
    ctx.fillText('DW-07', S * 0.68, S * 0.36);
    T.crate = finish(c, false);
  }

  { // Sandbag rows: rounded burlap bags in a running bond.
    const S = 256, c = canvas(S), n = noiseField(S, 16, 3, R);
    pixels(c, (x, y, i, p) => {
      const row = (y / 32) | 0, yy = (y % 32) / 32;
      const xx = ((x + (row % 2 ? 32 : 0)) % 64) / 64;
      const ex = Math.min(xx, 1 - xx) * 2, ey = Math.min(yy, 1 - yy) * 2;
      const shade = Math.pow(Math.min(1, ex * 3) * Math.min(1, ey * 2.2), 0.6);
      const weave = (x + y) % 4 < 2 ? 0.96 : 1.04;
      const k = (0.40 + 0.62 * shade) * weave * (0.88 + 0.16 * n[i]);
      p[0] = 176 * k; p[1] = 156 * k; p[2] = 116 * k;
    });
    T.sandbag = finish(c);
  }

  { // Dusty cracked asphalt.
    const S = 256, c = canvas(S), n = noiseField(S, 8, 4, R);
    const ctx = pixels(c, (x, y, i, p) => {
      let k = 0.80 + 0.25 * n[i] + (R() - 0.5) * 0.25;
      if (R() < 0.01) k *= 1.5;
      p[0] = 84 * k; p[1] = 80 * k; p[2] = 76 * k;
    });
    cracks(ctx, R, S, 9, 'rgba(20,20,20,0.45)');
    T.asphalt = finish(c);
  }

  { // Oil drum: light painted metal with two rolling hoops (tinted per instance).
    const S = 256, c = canvas(S), n = noiseField(S, 8, 3, R);
    pixels(c, (x, y, i, p) => {
      const v = y / S;
      const hoop = Math.abs(v - 0.33) < 0.02 || Math.abs(v - 0.66) < 0.02 ? 0.72 : 1;
      const rim = v < 0.03 || v > 0.97 ? 0.6 : 1;
      let k = (0.86 + 0.14 * n[i]) * hoop * rim;
      if (n[i] > 0.7) k *= 0.8 + R() * 0.2;
      p[0] = 235 * k; p[1] = 235 * k; p[2] = 235 * k;
    });
    T.barrel = finish(c);
  }

  { // Robot armour panels: seams, rivets and scuffs (tinted per enemy type).
    const S = 256, c = canvas(S), n = noiseField(S, 8, 3, R);
    const ctx = pixels(c, (x, y, i, p) => {
      const k = 0.82 + 0.16 * n[i] + (R() - 0.5) * 0.06;
      p[0] = 230 * k; p[1] = 230 * k; p[2] = 230 * k;
    });
    ctx.strokeStyle = 'rgba(25,25,25,0.65)'; ctx.lineWidth = 2;
    for (let r = 0; r < 4; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * 64 + 1); ctx.lineTo(S, r * 64 + 1); ctx.stroke();
      const off = r % 2 ? 48 : 0;
      for (let k = 0; k < 3; k++) {
        const x = (off + k * 96) % S;
        ctx.beginPath(); ctx.moveTo(x, r * 64); ctx.lineTo(x, r * 64 + 64); ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(40,40,40,0.7)';
    for (let r = 0; r < 4; r++) for (let k = 0; k < 16; k++) {
      ctx.beginPath(); ctx.arc(k * 16 + 8, r * 64 + 7, 1.6, 0, TAU); ctx.fill();
    }
    T.panel = finish(c);
  }

  { // Soft round blob (contact shadows under robots and props). Alpha only.
    const S = 64, c = canvas(S), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.75)'); g.addColorStop(0.6, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    T.blob = finish(c, false, false);
  }

  return T;
}
