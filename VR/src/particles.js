// Effect pools, each drawn with a single draw call and fully preallocated (no allocations during play):
//   Sprites - soft point sprites (dust, smoke, sparks, fire); one normal-blended pool and one additive pool
//   Chunks  - small tumbling boxes with gravity and bounce (wood planks, robot parts, rubble)
//   Decals  - bullet holes and scorch marks stuck to surfaces
//   Tracers - camera-facing glowing streaks that follow bullets
import { THREE } from './three.js';
import { G } from './core.js';

const v2 = new THREE.Vector2();
// Height in pixels of whatever is being rendered now (canvas, the scope texture, or one VR eye).
export const viewHeight = (r) => { const rt = r.getRenderTarget(); return rt ? rt.height : r.getDrawingBufferSize(v2).y; };

const SPRITE_VS = `
attribute float psize;
attribute vec4 pcolor;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = pcolor;
  if (psize <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.5, psize * uScale * projectionMatrix[1][1] / max(0.05, -mv.z));
}`;
// uShade = 1 for dust and smoke: the top of each puff is brighter than its bottom (sunlight from above),
// which gives the clouds volume and keeps sand dust visible against sand.
const SPRITE_FS = `
uniform float uSoft;
uniform float uShade;
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vColor.a * (1.0 - smoothstep(uSoft, 1.0, d));
  if (a < 0.004) discard;
  float lit = mix(1.0, 0.74 + 0.56 * (1.0 - gl_PointCoord.y), uShade);
  gl_FragColor = vec4(vColor.rgb * lit, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Sprites {
  constructor(n, additive) {
    this.n = n; this.i = 0; this.live = 0;
    const F = (k) => new Float32Array(n * k);
    Object.assign(this, { pos: F(3), vel: F(3), col: F(4), size: F(1), age: F(1), life: F(1), s0: F(1), s1: F(1), a0: F(1), grav: F(1), drag: F(1), windK: F(1) });
    const g = new THREE.BufferGeometry();
    const attr = (a, k) => new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('pcolor', attr(this.col, 4));
    g.setAttribute('psize', attr(this.size, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 }, uSoft: { value: additive ? 0.05 : 0.25 }, uShade: { value: additive ? 0 : 1 } },
      vertexShader: SPRITE_VS, fragmentShader: SPRITE_FS, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 4 : 3;
    this.points.visible = false;            // hidden (no draw call) while the pool is empty
    this.points.onBeforeRender = (r) => { this.mat.uniforms.uScale.value = viewHeight(r) * 0.5; };
  }
  // life in s, size s0 -> s1 in metres, colour rgb + start alpha, gravity (m/s^2, positive = falls),
  // drag (1/s), windK (how strongly it is carried by the wind)
  spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, grav = 0, drag = 0, windK = 0) {
    const i = this.i; this.i = (i + 1) % this.n;
    const i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i4] = r; this.col[i4 + 1] = g; this.col[i4 + 2] = b; this.col[i4 + 3] = 0;
    this.age[i] = 0; this.life[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a;
    this.grav[i] = grav; this.drag[i] = drag; this.windK[i] = windK; this.size[i] = s0;
    this.live = Math.max(this.live, 1);
    this.points.visible = true;
  }
  update(dt) {
    if (!this.live) return;
    const { pos, vel, col, size, age, life } = this, wx = G.wind?.x || 0, wz = G.wind?.z || 0;
    let live = 0;
    for (let i = 0; i < this.n; i++) {
      if (life[i] <= 0) continue;
      const t = (age[i] += dt), L = life[i];
      if (t >= L) { life[i] = 0; size[i] = 0; col[i * 4 + 3] = 0; continue; }
      live++;
      const i3 = i * 3, dr = Math.max(0, 1 - this.drag[i] * dt), wk = this.windK[i] * dt;
      vel[i3] = vel[i3] * dr + (wx - vel[i3]) * wk;
      vel[i3 + 1] = vel[i3 + 1] * dr - this.grav[i] * dt;
      vel[i3 + 2] = vel[i3 + 2] * dr + (wz - vel[i3 + 2]) * wk;
      pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
      const k = t / L;
      size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * (1 - (1 - k) * (1 - k));
      col[i * 4 + 3] = this.a0[i] * Math.min(1, t / Math.min(0.06, L * 0.2)) * (1 - k) * (1 - k * 0.5);
    }
    this.live = live;
    this.points.visible = live > 0;
    const a = this.geo.attributes;
    a.position.needsUpdate = a.pcolor.needsUpdate = a.psize.needsUpdate = true;
  }
  clear() { this.life.fill(0); this.size.fill(0); this.live = 1; }
}

const UP = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0), col = new THREE.Color();

export class Chunks {
  constructor(n) {
    this.n = n; this.i = 0; this.live = 0;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.visible = false;
    this.p = []; for (let i = 0; i < n; i++) {
      this.p.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Quaternion(), spin: new THREE.Vector3(), size: new THREE.Vector3(), age: 0, life: 0, floor: 0 });
      this.mesh.setMatrixAt(i, HIDE); this.mesh.setColorAt(i, col.setRGB(1, 1, 1));
    }
  }
  spawn(x, y, z, vx, vy, vz, sx, sy, sz, color, life, floor) {
    const c = this.p[this.i]; this.mesh.setColorAt(this.i, col.set(color)); this.mesh.instanceColor.needsUpdate = true;
    this.i = (this.i + 1) % this.n;
    c.pos.set(x, y, z); c.vel.set(vx, vy, vz); c.size.set(sx, sy, sz);
    c.rot.setFromAxisAngle(v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), Math.random() * 6.28);
    c.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
    c.age = 0; c.life = life; c.floor = floor;
    this.live = 1;
    this.mesh.visible = true;
  }
  update(dt) {
    if (!this.live) return;
    let live = 0;
    for (let i = 0; i < this.n; i++) {
      const c = this.p[i];
      if (c.life <= 0) continue;
      c.age += dt;
      if (c.age >= c.life) { c.life = 0; this.mesh.setMatrixAt(i, HIDE); continue; }
      live++;
      c.vel.y -= 9.8 * dt;
      c.pos.addScaledVector(c.vel, dt);
      const half = c.size.y * 0.5;
      if (c.pos.y < c.floor + half) {
        c.pos.y = c.floor + half;
        if (c.vel.y < -1.2) { c.vel.y *= -0.32; c.vel.x *= 0.6; c.vel.z *= 0.6; c.spin.multiplyScalar(0.5); }
        else { c.vel.set(c.vel.x * 0.8, 0, c.vel.z * 0.8); c.spin.multiplyScalar(0.8); }
      }
      const w = c.spin.length();
      if (w > 0.01) c.rot.premultiply(q2.setFromAxisAngle(v.copy(c.spin).divideScalar(w), w * dt));
      const fade = Math.min(1, (c.life - c.age) / 0.5);
      this.mesh.setMatrixAt(i, m4.compose(c.pos, c.rot, s.copy(c.size).multiplyScalar(fade)));
    }
    this.live = live;
    this.mesh.visible = live > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() {
    for (let i = 0; i < this.n; i++) { this.p[i].life = 0; this.mesh.setMatrixAt(i, HIDE); }
    this.live = 0; this.mesh.visible = false; this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Decals {
  constructor(n, tex) {
    this.n = n; this.i = 0; this.refs = new Array(n).fill(null); this.refY = new Array(n).fill(0); this.checkT = 0;
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    for (let i = 0; i < n; i++) { this.mesh.setMatrixAt(i, HIDE); this.mesh.setColorAt(i, col.setRGB(1, 1, 1)); }
  }
  // collider: the decal disappears when that object is destroyed (e.g. a crate)
  add(point, normal, size, color, collider = null) {
    const i = this.i; this.i = (i + 1) % this.n;
    q.setFromUnitVectors(Z, normal).multiply(q2.setFromAxisAngle(Z, Math.random() * 6.28));
    v.copy(point).addScaledVector(normal, 0.012);
    this.mesh.setMatrixAt(i, m4.compose(v, q, s.set(size, size, size)));
    this.mesh.setColorAt(i, col.set(color));
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
    this.refs[i] = collider;
    this.refY[i] = collider ? collider.minY : 0;   // a crate that falls takes its holes with it: hide them
    this.mesh.visible = true;
  }
  update(dt) {
    if ((this.checkT += dt) < 0.25) return;
    this.checkT = 0;
    for (let i = 0; i < this.n; i++) {
      const c = this.refs[i];
      if (c && (!c.alive || c.minY !== this.refY[i])) { this.refs[i] = null; this.mesh.setMatrixAt(i, HIDE); this.mesh.instanceMatrix.needsUpdate = true; }
    }
  }
  clear() { for (let i = 0; i < this.n; i++) { this.refs[i] = null; this.mesh.setMatrixAt(i, HIDE); } this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = false; }
}

const TRACER_VS = `
attribute vec4 tcolor;
attribute vec2 tuv;
varying vec4 vColor;
varying vec2 vUv;
void main() { vColor = tcolor; vUv = tuv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const TRACER_FS = `
varying vec4 vColor;
varying vec2 vUv;
void main() {
  float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float a = vColor.a * across * across * (0.15 + 0.85 * vUv.x);
  gl_FragColor = vec4(vColor.rgb * (1.0 + across), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Tracers {
  constructor(n) {
    this.n = n; this.free = []; for (let i = n - 1; i >= 0; i--) this.free.push(i);
    this.pos = new Float32Array(n * 12); this.col = new Float32Array(n * 16);
    const uv = new Float32Array(n * 8), idx = [];
    for (let i = 0; i < n; i++) {
      uv.set([0, 0, 0, 1, 1, 1, 1, 0], i * 8);
      const b = i * 4; idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tcolor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tuv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: TRACER_VS, fragmentShader: TRACER_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    this.dirty = false;
  }
  alloc() { if (!this.free.length) return -1; this.mesh.visible = true; return this.free.pop(); }
  release(i) { if (i < 0) return; this.col.fill(0, i * 16, i * 16 + 16); this.free.push(i); this.dirty = true; }
  // tail -> head streak, width grows with distance so it stays visible far away
  draw(i, tail, head, r, g, b, a, cam) {
    if (i < 0) return;
    const P = this.pos, C = this.col, z = Math.sqrt(G.zoom || 1);
    v.subVectors(head, tail);
    const len = v.length();
    if (len < 1e-4) return;
    v.divideScalar(len);
    const o = i * 12;
    [tail, head].forEach((p, k) => {
      const dist = p.distanceTo(cam);
      s.subVectors(p, cam).cross(v).normalize().multiplyScalar(Math.min(1.5, Math.max(0.01, dist * 0.0017 / z)));
      const j = o + k * 6;   // vertices: tail-left, tail-right, head-right, head-left
      if (k === 0) { P[j] = p.x - s.x; P[j + 1] = p.y - s.y; P[j + 2] = p.z - s.z; P[j + 3] = p.x + s.x; P[j + 4] = p.y + s.y; P[j + 5] = p.z + s.z; }
      else { P[j] = p.x + s.x; P[j + 1] = p.y + s.y; P[j + 2] = p.z + s.z; P[j + 3] = p.x - s.x; P[j + 4] = p.y - s.y; P[j + 5] = p.z - s.z; }
    });
    for (let k = 0; k < 4; k++) { const c = i * 16 + k * 4; C[c] = r; C[c + 1] = g; C[c + 2] = b; C[c + 3] = a; }
    this.dirty = true;
  }
  clear() { this.free.length = 0; for (let i = this.n - 1; i >= 0; i--) this.free.push(i); this.col.fill(0); this.dirty = true; }
  update() {
    if (!this.dirty) return;
    this.dirty = false;
    this.mesh.visible = this.free.length < this.n;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.tcolor.needsUpdate = true;
  }
}
