// Procedural weapon models (no external assets).
// Each gun body is built from boxes and cylinders merged into ONE mesh with vertex colours (one draw call),
// plus the small parts that move on their own: the bolt / charging handle, the magazine and the muzzle flash.
// Model space: origin = top of the pistol grip (where the hand holds it), +Y up, -Z = where the barrel points, metres.
import { THREE } from './three.js';

const hex = (h) => new THREE.Color(h);          // sRGB hex -> linear colour
const PAL = {
  fde: hex(0x8a7558), fdeD: hex(0x6b5a43), steel: hex(0x3a3d41), black: hex(0x1a1b1d), rubber: hex(0x111112),
  olive: hex(0x535a42), grey: hex(0x2c2e31), glass: hex(0x0c1824), brass: hex(0xb89048), red: hex(0x9a2a1e),
};
const PI = Math.PI;
let MAT = null, LENS_MAT = null, FLASH = null;

const m4 = new THREE.Matrix4(), nm = new THREE.Matrix3(), q = new THREE.Quaternion(), eu = new THREE.Euler();
const V = new THREE.Vector3(), N = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);

// Collects primitives into one vertex-coloured geometry.
class Kit {
  constructor() { this.p = []; this.n = []; this.c = []; }
  add(geo, x, y, z, rx, ry, rz, color, order = 'XYZ') {
    eu.set(rx, ry, rz, order); q.setFromEuler(eu); m4.compose(V.set(x, y, z), q, ONE); nm.getNormalMatrix(m4);
    const P = geo.attributes.position, Nn = geo.attributes.normal, idx = geo.index, n = idx ? idx.count : P.count;
    for (let i = 0; i < n; i++) {
      const k = idx ? idx.getX(i) : i;
      V.fromBufferAttribute(P, k).applyMatrix4(m4);
      N.fromBufferAttribute(Nn, k).applyMatrix3(nm).normalize();
      this.p.push(V.x, V.y, V.z); this.n.push(N.x, N.y, N.z);
      const sh = 0.78 + 0.22 * (N.y * 0.5 + 0.5);    // baked light from above: undersides a little darker
      this.c.push(color.r * sh, color.g * sh, color.b * sh);
    }
    geo.dispose();
    return this;
  }
  box(x, y, z, w, h, d, c, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz, c); }
  // Cylinder along Z. r1 = radius at the front (-Z) end, r2 = at the back. roll turns it around its own axis.
  tube(x, y, z, r1, r2, len, c, seg = 14, roll = 0) { return this.add(new THREE.CylinderGeometry(r1, r2, len, seg), x, y, z, -PI / 2, roll, 0, c); }
  // Cylinder along X (r1 = +X end).
  xtube(x, y, z, r1, r2, len, c, seg = 12) { return this.add(new THREE.CylinderGeometry(r1, r2, len, seg), x, y, z, 0, 0, -PI / 2, c); }
  ytube(x, y, z, r, h, c, seg = 12) { return this.add(new THREE.CylinderGeometry(r, r, h, seg), x, y, z, 0, 0, 0, c); }
  ball(x, y, z, r, c) { return this.add(new THREE.SphereGeometry(r, 10, 8), x, y, z, 0, 0, 0, c); }
  // Picatinny-style rail: a bar with cross slots.
  rail(x, y, z, len, c) {
    this.box(x, y, z, 0.021, 0.008, len, c);
    for (let t = -len / 2 + 0.006; t < len / 2; t += 0.0105) this.box(x, y + 0.005, z + t, 0.022, 0.003, 0.0055, c);
    return this;
  }
  mesh(mat = MAT) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    // No world shadows on the held gun: under the tower roof it would turn into a black silhouette.
    m.receiveShadow = false;
    return m;
  }
}

// ---- muzzle flash: a star seen from behind plus two crossed flame planes along the barrel ----
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function flashAssets() {
  if (FLASH) return FLASH;
  const star = canvasTex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,250,235,1)'); r.addColorStop(0.22, 'rgba(255,205,120,0.95)');
    r.addColorStop(0.55, 'rgba(255,125,40,0.35)'); r.addColorStop(1, 'rgba(255,80,20,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    g.translate(32, 32); g.fillStyle = 'rgba(255,215,140,0.75)';
    for (let i = 0; i < 5; i++) { g.rotate(PI * 2 / 5); g.beginPath(); g.moveTo(-3, 0); g.lineTo(0, -31); g.lineTo(3, 0); g.fill(); }
  });
  const side = canvasTex(64, 32, (g) => {
    g.translate(9, 16); g.scale(3.3, 1);
    const r = g.createRadialGradient(0, 0, 0, 0, 0, 16);
    r.addColorStop(0, 'rgba(255,250,230,1)'); r.addColorStop(0.3, 'rgba(255,195,95,0.85)');
    r.addColorStop(0.7, 'rgba(255,110,30,0.3)'); r.addColorStop(1, 'rgba(255,80,20,0)');
    g.fillStyle = r; g.beginPath(); g.arc(0, 0, 16, 0, PI * 2); g.fill();
  });
  const mat = (map) => new THREE.MeshBasicMaterial({
    // depthTest off: seen from behind, the muzzle brake would otherwise hide the bright centre of the flash
    map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false, fog: false,
  });
  FLASH = { starMat: mat(star), sideMat: mat(side) };
  return FLASH;
}
function makeFlash(size) {
  const F = flashAssets(), L = 0.26 * size, H = 0.1 * size;
  // two crossed planes reaching forward from the muzzle (texture bright end at the muzzle)
  const a = new THREE.PlaneGeometry(L, H).rotateY(PI / 2).toNonIndexed();
  const b = new THREE.PlaneGeometry(L, H).rotateX(PI / 2).rotateY(PI / 2).toNonIndexed();
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'uv']) {
    const A = a.attributes[k].array, B = b.attributes[k].array, out = new Float32Array(A.length + B.length);
    out.set(A); out.set(B, A.length);
    g.setAttribute(k, new THREE.BufferAttribute(out, k === 'uv' ? 2 : 3));
  }
  g.translate(0, 0, -L * 0.42);
  a.dispose(); b.dispose();
  const grp = new THREE.Group();
  const sideM = new THREE.Mesh(g, F.sideMat), starM = new THREE.Mesh(new THREE.PlaneGeometry(0.13 * size, 0.13 * size), F.starMat);
  sideM.frustumCulled = starM.frustumCulled = false;
  sideM.renderOrder = starM.renderOrder = 10;
  grp.add(sideM, starM);
  grp.visible = false;
  return grp;
}

function lens(r, z, front) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(r, 24), LENS_MAT);
  m.position.z = z;
  if (front) m.rotation.y = PI;
  return m;
}

// ---- the three guns ----
function sniper() {
  const k = new Kit(), C = PAL, BY = 0.035;
  k.tube(0, BY, -0.06, 0.019, 0.019, 0.22, C.steel, 16);                 // round receiver
  k.rail(0, 0.059, -0.075, 0.25, C.black);
  k.tube(0, BY, -0.495, 0.0092, 0.0118, 0.65, C.steel, 12);              // barrel
  k.box(0, BY, -0.855, 0.03, 0.03, 0.07, C.black);                       // muzzle brake
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) k.box(s * 0.0155, BY, -0.835 - i * 0.018, 0.002, 0.018, 0.008, C.rubber);
  k.tube(0, 0.03, -0.35, 0.027, 0.027, 0.42, C.fde, 8, PI / 8);         // octagonal handguard
  k.rail(0, -0.0035, -0.43, 0.12, C.black);                              // bipod rail under the handguard
  for (const s of [-1, 1]) k.tube(s * 0.012, -0.012, -0.36, 0.0045, 0.0045, 0.16, C.black, 6);   // folded bipod legs
  k.box(0, -0.01, -0.45, 0.034, 0.016, 0.03, C.black);
  k.box(0, 0.003, -0.05, 0.046, 0.036, 0.23, C.fde);                     // chassis under the action
  k.box(0, -0.016, -0.09, 0.036, 0.012, 0.09, C.fdeD);                   // magazine well
  k.box(0, -0.035, -0.012, 0.011, 0.006, 0.075, C.black);                // trigger guard
  k.box(0, -0.02, -0.049, 0.011, 0.033, 0.006, C.black);
  k.box(0, -0.014, -0.018, 0.004, 0.022, 0.006, C.steel, -0.25);         // trigger
  k.box(0, -0.048, 0.03, 0.031, 0.105, 0.043, C.rubber, 0.32);           // pistol grip
  k.box(0, 0.03, 0.2, 0.04, 0.036, 0.3, C.fde);                          // stock beam
  k.box(0, 0.066, 0.245, 0.036, 0.03, 0.15, C.fdeD);                     // cheek riser
  k.box(0, -0.046, 0.25, 0.034, 0.02, 0.22, C.fde, 0.1);                 // lower stock bar
  k.box(0, -0.008, 0.335, 0.036, 0.09, 0.04, C.fde);
  k.box(0, -0.002, 0.368, 0.044, 0.155, 0.026, C.rubber);                // recoil pad
  // scope, axis at y = 0.105
  const SY = 0.105;
  k.tube(0, SY, -0.105, 0.0152, 0.0152, 0.17, C.black, 18);
  k.tube(0, SY, -0.23, 0.0265, 0.016, 0.08, C.black, 18);                // objective bell
  k.tube(0, SY, -0.285, 0.0272, 0.0272, 0.03, C.grey, 18);               // sunshade
  k.tube(0, SY, 0.02, 0.016, 0.0215, 0.08, C.black, 18);                 // eyepiece
  k.tube(0, SY, 0.055, 0.0222, 0.0222, 0.012, C.rubber, 18);
  k.ytube(0, SY + 0.025, -0.1, 0.0115, 0.022, C.grey);                   // elevation turret
  k.ytube(0, SY + 0.037, -0.1, 0.0118, 0.004, C.red);
  k.xtube(0.026, SY, -0.1, 0.0112, 0.0112, 0.02, C.grey);                // windage turret
  k.xtube(-0.025, SY, -0.1, 0.0125, 0.0125, 0.016, C.grey);              // parallax knob
  for (const z of [-0.155, -0.035]) { k.box(0, 0.077, z, 0.03, 0.022, 0.016, C.black); k.tube(0, SY, z, 0.0175, 0.0175, 0.016, C.black, 16); }
  const body = k.mesh();
  // bolt: turns up around the bore, then slides back
  const bk = new Kit();
  bk.tube(0, 0, 0.065, 0.0125, 0.0125, 0.04, C.steel, 12);               // bolt shroud behind the receiver
  bk.box(0.028, -0.006, 0.045, 0.05, 0.007, 0.007, C.steel, 0, 0, -0.35); // handle
  bk.ball(0.054, -0.016, 0.045, 0.0095, C.black);                        // knob
  const bolt = new THREE.Group(); bolt.position.set(0, BY, 0); bolt.add(bk.mesh());
  const mk = new Kit();
  mk.box(0, -0.04, 0, 0.03, 0.08, 0.072, C.black); mk.box(0, -0.082, 0, 0.033, 0.008, 0.077, C.grey);
  const mag = new THREE.Group(); mag.position.set(0, -0.012, -0.09); mag.add(mk.mesh());
  return {
    body, bolt, mag, muzzleZ: -0.892, muzzleY: BY, sightY: SY, eyeZ: 0.061, eyeDist: 0.085, flash: 1.15,
    lens: lens(0.019, 0.0615), objLens: lens(0.024, -0.3005, true), port: [0.022, 0.05, -0.05],
    fore: [0, 0.0, -0.36],                                                 // where the other hand holds the handguard
    hip: [0.165, -0.168, -0.33], hipRot: [0.0, 0.028, 0],
  };
}

function marksman() {
  const k = new Kit(), C = PAL, BY = 0.04;
  k.box(0, 0.043, -0.07, 0.034, 0.042, 0.22, C.black);                   // upper receiver
  k.rail(0, 0.068, -0.08, 0.2, C.black);
  k.box(0, 0.005, -0.045, 0.031, 0.036, 0.2, C.black);                   // lower receiver
  k.box(0.0175, 0.045, -0.05, 0.002, 0.016, 0.05, C.steel);              // ejection port
  k.tube(0, BY, -0.35, 0.025, 0.025, 0.34, C.olive, 8, PI / 8);         // handguard
  k.rail(0, 0.066, -0.35, 0.3, C.black);
  k.tube(0, BY, -0.61, 0.0085, 0.0085, 0.18, C.steel, 12);               // exposed barrel
  k.tube(0, BY, -0.725, 0.0125, 0.0125, 0.06, C.black, 10);              // muzzle device
  k.box(0, -0.012, -0.135, 0.028, 0.02, 0.06, C.black);                  // magazine well
  k.box(0, -0.033, -0.005, 0.01, 0.006, 0.07, C.black);
  k.box(0, -0.014, -0.016, 0.004, 0.02, 0.006, C.steel, -0.25);
  k.box(0, -0.045, 0.035, 0.03, 0.095, 0.04, C.black, 0.35);             // pistol grip
  k.tube(0, 0.022, 0.15, 0.015, 0.015, 0.2, C.black, 12);                // buffer tube
  k.box(0, 0.006, 0.25, 0.04, 0.08, 0.12, C.olive);                      // stock
  k.box(0, 0.053, 0.24, 0.034, 0.022, 0.11, C.olive);                    // cheek piece
  k.box(0, 0.004, 0.318, 0.043, 0.1, 0.02, C.rubber);
  const SY = 0.098;                                                       // low-power scope
  k.tube(0, SY, -0.09, 0.0152, 0.0152, 0.14, C.black, 18);
  k.tube(0, SY, -0.19, 0.021, 0.0155, 0.06, C.black, 18);
  k.tube(0, SY, 0.015, 0.016, 0.021, 0.07, C.black, 18);
  k.ytube(0, SY + 0.023, -0.08, 0.01, 0.018, C.grey);
  k.xtube(0.024, SY, -0.08, 0.01, 0.01, 0.017, C.grey);
  k.box(0, 0.081, -0.08, 0.03, 0.018, 0.12, C.black);                    // one-piece mount
  const body = k.mesh();
  const bk = new Kit();
  bk.box(0, 0, 0, 0.05, 0.008, 0.016, C.black); bk.box(0, 0, -0.03, 0.012, 0.008, 0.05, C.black);
  const bolt = new THREE.Group(); bolt.position.set(0, 0.068, 0.045); bolt.add(bk.mesh());
  const mk = new Kit();
  mk.box(0, -0.055, 0, 0.026, 0.11, 0.066, C.olive, 0.14); mk.box(0, -0.11, 0.008, 0.029, 0.01, 0.07, C.black, 0.14);
  const mag = new THREE.Group(); mag.position.set(0, -0.01, -0.135); mag.add(mk.mesh());
  return {
    body, bolt, mag, muzzleZ: -0.757, muzzleY: BY, sightY: SY, eyeZ: 0.05, eyeDist: 0.09, flash: 1.0,
    lens: lens(0.0185, 0.0505), objLens: lens(0.019, -0.2205, true), port: [0.02, 0.045, -0.05],
    fore: [0, 0.012, -0.36],
    hip: [0.16, -0.162, -0.31], hipRot: [0.0, 0.03, 0],
  };
}

function smg() {
  const k = new Kit(), C = PAL, BY = 0.035;
  k.box(0, 0.03, -0.08, 0.036, 0.062, 0.27, C.grey);                     // receiver
  k.rail(0, 0.065, -0.1, 0.22, C.black);
  k.tube(0, BY, -0.27, 0.017, 0.017, 0.12, C.black, 10);                 // barrel shroud
  k.tube(0, BY, -0.35, 0.0115, 0.0115, 0.04, C.black, 10);               // compensator
  k.box(0, -0.03, -0.2, 0.025, 0.07, 0.03, C.black, 0.1);                // vertical foregrip
  k.box(0, -0.034, -0.005, 0.01, 0.006, 0.06, C.black);
  k.box(0, -0.014, -0.016, 0.004, 0.02, 0.006, C.steel, -0.25);
  k.box(0, -0.042, 0.035, 0.03, 0.09, 0.037, C.black, 0.25);             // pistol grip
  for (const s of [-1, 1]) k.tube(s * 0.014, 0.035, 0.15, 0.004, 0.004, 0.2, C.black, 6);   // wire stock
  k.tube(0, -0.004, 0.17, 0.004, 0.004, 0.16, C.black, 6);
  k.box(0, 0.015, 0.252, 0.042, 0.075, 0.012, C.rubber);
  k.box(0, -0.0, -0.06, 0.026, 0.012, 0.04, C.black);                    // magazine well
  // red-dot sight: an open frame around a small window; sight line at y = 0.091
  k.box(0, 0.074, -0.02, 0.03, 0.008, 0.046, C.black);
  for (const s of [-1, 1]) k.box(s * 0.0135, 0.092, -0.025, 0.004, 0.03, 0.03, C.black);
  k.box(0, 0.108, -0.025, 0.031, 0.004, 0.03, C.black);
  k.xtube(0.018, 0.088, -0.02, 0.007, 0.007, 0.008, C.grey, 10);
  const body = k.mesh();
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.023, 0.026), new THREE.MeshBasicMaterial({
    color: 0x6a8fb0, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide,
  }));
  glass.position.set(0, 0.092, -0.035);
  body.add(glass);
  const bk = new Kit();
  bk.xtube(-0.03, 0, 0, 0.006, 0.006, 0.02, C.steel, 8);
  const bolt = new THREE.Group(); bolt.position.set(0, 0.04, -0.17); bolt.add(bk.mesh());
  const mk = new Kit();
  mk.box(0, -0.065, 0, 0.024, 0.13, 0.034, C.black); mk.box(0, -0.13, 0, 0.027, 0.008, 0.037, C.grey);
  const mag = new THREE.Group(); mag.position.set(0, -0.004, -0.06); mag.add(mk.mesh());
  return {
    body, bolt, mag, muzzleZ: -0.372, muzzleY: BY, sightY: 0.091, eyeZ: -0.01, eyeDist: 0.2, flash: 0.7,
    lens: null, objLens: null, port: [0.02, 0.045, -0.06],
    fore: [0, -0.03, -0.2],                                                // the vertical foregrip
    hip: [0.15, -0.15, -0.3], hipRot: [0.0, 0.035, 0],
  };
}

const BUILDERS = { sniper, marksman, smg };

// Build one gun. Returns { root, pivot, body, bolt, mag, muzzle, flash, lens, port, ... }.
// root: placed by the weapon code (camera or VR hand). pivot: recoil and reload motion around the grip.
export function buildGun(id) {
  if (!MAT) {
    MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.28 });
    LENS_MAT = new THREE.MeshStandardMaterial({ color: 0x0b1420, roughness: 0.12, metalness: 0.7, emissive: 0x03070c });
  }
  const d = BUILDERS[id]();
  const root = new THREE.Group(), pivot = new THREE.Group();
  root.name = 'gun-' + id;
  root.add(pivot);
  pivot.add(d.body, d.bolt, d.mag);
  if (d.lens) pivot.add(d.lens);
  if (d.objLens) pivot.add(d.objLens);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, d.muzzleY, d.muzzleZ);
  const flash = makeFlash(d.flash); muzzle.add(flash);
  const port = new THREE.Object3D(); port.position.fromArray(d.port);
  pivot.add(muzzle, port);
  return {
    id, root, pivot, body: d.body, bolt: d.bolt, mag: d.mag, magHome: d.mag.position.clone(), boltHome: d.bolt.position.clone(),
    muzzle, flash, port, lens: d.lens, sightY: d.sightY, eyeZ: d.eyeZ, eyeDist: d.eyeDist, hip: d.hip, hipRot: d.hipRot,
    fore: new THREE.Vector3().fromArray(d.fore || [0, 0, -0.3]), lensR: d.lens ? d.lens.geometry.parameters.radius : 0,
  };
}

export const GUN_IDS = ['sniper', 'marksman', 'smg'];
