// Sniper perches: the tower plus three other spots near it (PERCHES in layout.js). Every game starts on the tower.
// VR:  the other hand's stick walks (in the direction the head looks), kept inside the current perch.
//      The gun hand's stick pushed forward aims a jump arc at another perch (point the controller at it);
//      letting the stick go jumps there. A short fade to black hides the jump.
// Desktop: T jumps to the next perch (WASD already walks, player.js keeps the player inside P.bounds).
// Comfort vignette (VR): the edges of the view darken while walking with the stick. Most VR motion sickness comes from
// motion seen at the edges of the view, so hiding them while the body stands still helps a lot (setting 'vignette').
// Robots still choose cover that hides them from the tower (nav.js); from a flank perch some of them are exposed:
// that is the point of moving.
import { THREE } from './three.js';
import { G } from './core.js';
import { input } from './input.js';
import { PERCHES } from './layout.js';

const DEAD = 0.2;                          // stick deadzone (old sticks drift)
const ACCEL = 0.12;                        // seconds to reach full walking speed / to stop
const AIM_ON = -0.65, AIM_OFF = -0.35;     // gun stick forward: start aiming / back to centre = jump
const MAX_ANG = 0.6;                       // radians: a perch this far off where the controller points can still be picked
const BLINK = 0.2;                         // seconds of the fade after a jump
const FADE_IN = 0.1, FADE_OUT = 0.3;       // vignette fade times (seconds)

const S = {
  i: 0, vel: new THREE.Vector2(), want: 0, vig: 0, blink: 0,
  aiming: false, target: -1, arc: null, rings: [], vigMesh: null, blinkMesh: null,
};
const vH = new THREE.Vector3(), vF = new THREE.Vector3(), vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
const q = new THREE.Quaternion();
const ARC_N = 32;

const cur = () => PERCHES[S.i];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// World position of a perch's landing spot (on its floor).
function spot(p, out) { return out.set(p.x + p.spawn[0], p.y, p.z + p.spawn[1]); }

// With a 'local' reference space the headset's origin is the head, not the floor: the rig then sits 1.6 m higher.
// G.settings.height adds the player's own eye-height correction (+ for seated play).
function lift() {
  const X = G.xr && G.xr.X;
  return (X && X.session && X.space === 'local' ? 1.6 : 0) + (+G.settings.height || 0);
}

// Desktop: the rig sits on the perch's floor point and player.js keeps the feet inside rect (P.bounds).
function placeDesktop() {
  const p = cur(), P = G.player;
  G.rig.position.set(p.x, p.y, p.z);
  G.rig.rotation.set(0, 0, 0);
  G.rig.updateMatrixWorld(true);
  const [a, b, c, d] = p.rect;
  Object.assign(P.bounds, { minX: a, maxX: b, minZ: c, maxZ: d });
  P.pos.set(p.spawn[0], 0, p.spawn[1]);
}

// VR start: the headset's origin (where the player stands in the room) goes onto the landing spot.
function placeXR() {
  const p = cur();
  G.rig.position.set(p.x + p.spawn[0], p.y + lift(), p.z + p.spawn[1]);
}

// Jump to perch i. In VR the rig moves so that the head lands above the landing spot (the room stays as it is).
function go(i, fade = true) {
  S.i = ((i % PERCHES.length) + PERCHES.length) % PERCHES.length;
  S.vel.set(0, 0);
  stopAim();
  if (G.isXR) {
    const p = cur(), rig = G.rig;
    spot(p, vA);
    G.camera.getWorldPosition(vH);
    rig.position.x += vA.x - vH.x;
    rig.position.z += vA.z - vH.z;
    rig.position.y = p.y + lift();
    rig.updateMatrixWorld(true);
  } else placeDesktop();
  if (fade) S.blink = 1;
}

// ---------------------------------------------------------------- VR walking
// Called by xr.js every frame while playing, with the other (non-gun) hand.
function walkXR(h, rdt) {
  const ax = h && h.src && h.src.gamepad && h.src.gamepad.axes;
  let x = ax ? ax[2] || 0 : 0, y = ax ? ax[3] || 0 : 0;
  const m = Math.hypot(x, y);
  if (m < DEAD) x = y = 0;
  else { const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m; x *= k; y *= k; }   // smooth start just past the deadzone
  // walk where the head looks, or (setting) where the walking hand's controller points
  if (G.settings.moveDir === 'hand' && h.ctrl) h.ctrl.getWorldDirection(vF).negate();
  else G.camera.getWorldDirection(vF);
  vF.y = 0;
  if (vF.lengthSq() < 1e-6) vF.set(0, 0, -1);
  vF.normalize();
  const sp = G.settings.moveSpeed || 1.5;
  // stick forward is axes y < 0; right of the view = (-fz, fx)
  const tx = (vF.x * -y - vF.z * x) * sp, tz = (vF.z * -y + vF.x * x) * sp;
  const a = 1 - Math.exp(-rdt * 3 / ACCEL);
  S.vel.x += (tx - S.vel.x) * a;
  S.vel.y += (tz - S.vel.y) * a;
  if (S.vel.lengthSq() < 1e-5 && !x && !y) { S.vel.set(0, 0); return; }
  // keep the feet inside the perch. If the player physically walked out, the stick may only bring them back.
  const p = cur(), [r0, r1, r2, r3] = p.rect, rig = G.rig;
  G.camera.getWorldPosition(vH);
  const fx = vH.x, fz = vH.z, dx = S.vel.x * rdt, dz = S.vel.y * rdt;
  const nx = clamp(fx + dx, Math.min(p.x + r0, fx), Math.max(p.x + r1, fx));
  const nz = clamp(fz + dz, Math.min(p.z + r2, fz), Math.max(p.z + r3, fz));
  if (Math.abs(nx - fx - dx) > 1e-6) S.vel.x = 0;   // against a wall: no speed builds up into it
  if (Math.abs(nz - fz - dz) > 1e-6) S.vel.y = 0;
  rig.position.x += nx - fx;
  rig.position.z += nz - fz;
  rig.updateMatrixWorld(true);
  comfort(Math.min(1, S.vel.length() / sp));
}

// Something moves the view without the body moving (walking, smooth turning): darken the edges by k (0..1).
function comfort(k) { S.want = Math.max(S.want, k); }

// ---------------------------------------------------------------- VR jump between perches
// Called by xr.js every frame while playing, with the gun hand. Returns true while aiming (xr.js then does not turn).
function aimXR(h) {
  const ax = h && h.src && h.src.gamepad && h.src.gamepad.axes;
  const y = ax ? ax[3] || 0 : 0;
  if (!S.aiming) {
    if (y > AIM_ON) return false;
    S.aiming = true;
    S.target = -1;
  }
  if (y > AIM_OFF) {                       // stick released: jump to the picked perch (if any)
    const t = S.target;
    stopAim();
    if (t >= 0) { go(t); G.xr?.pulse?.(h, 0.5, 30); }
    return true;
  }
  h.ctrl.getWorldPosition(vA);
  vF.set(0, 0, -1).applyQuaternion(h.ctrl.getWorldQuaternion(q));
  const fl = Math.hypot(vF.x, vF.z);
  let best = -1, bestA = MAX_ANG;
  if (fl > 0.05) {
    for (let j = 0; j < PERCHES.length; j++) {
      if (j === S.i) continue;
      spot(PERCHES[j], vB);
      const dx = vB.x - vA.x, dz = vB.z - vA.z, dl = Math.hypot(dx, dz);
      if (dl < 0.5) continue;
      const ang = Math.acos(clamp((dx * vF.x + dz * vF.z) / (dl * fl), -1, 1));
      if (ang < bestA) { bestA = ang; best = j; }
    }
  }
  if (best !== S.target) { S.target = best; if (best >= 0) G.xr?.pulse?.(h, 0.2, 10); }
  showAim(vA);
  return true;
}

function showAim(from) {
  for (let j = 0; j < S.rings.length; j++) {
    const r = S.rings[j];
    r.visible = j !== S.i;
    r.material.opacity = j === S.target ? 0.95 : 0.35;
    r.material.color.setHex(j === S.target ? 0x4fe3ff : 0xffffff);
    r.scale.setScalar(j === S.target ? 1 + 0.12 * Math.sin(performance.now() * 0.012) : 0.8);
  }
  const arc = S.arc;
  if (S.target < 0) { arc.visible = false; return; }
  // a curved line from the hand to the landing spot (quadratic curve, peak above the middle)
  spot(PERCHES[S.target], vB);
  const dist = from.distanceTo(vB);
  vC.addVectors(from, vB).multiplyScalar(0.5);
  vC.y = Math.max(from.y, vB.y) + 0.6 + dist * 0.18;
  const pos = arc.geometry.attributes.position;
  for (let k = 0; k <= ARC_N; k++) {
    const t = k / ARC_N, u = 1 - t;
    pos.setXYZ(k,
      u * u * from.x + 2 * u * t * vC.x + t * t * vB.x,
      u * u * from.y + 2 * u * t * vC.y + t * t * vB.y,
      u * u * from.z + 2 * u * t * vC.z + t * t * vB.z);
  }
  pos.needsUpdate = true;
  arc.geometry.computeBoundingSphere();
  arc.visible = true;
}

function stopAim() {
  S.aiming = false;
  S.target = -1;
  if (S.arc) S.arc.visible = false;
  for (const r of S.rings) r.visible = false;
}

// ---------------------------------------------------------------- per frame
export function update(dt, rdt) {
  const playing = G.state === 'playing';
  if (!playing && S.aiming) stopAim();
  if (!G.isXR && playing && input.hit('KeyT')) go(S.i + 1);
  // the eye-height setting was changed in the VR menu: move the rig up / down now
  if (G.isXR) {
    const y = cur().y + lift();
    if (Math.abs(G.rig.position.y - y) > 1e-4) { G.rig.position.y = y; G.rig.updateMatrixWorld(true); }
  }
  // vignette: fades in fast, out slower (a sudden change is noticed more than a slow one)
  const want = G.isXR && playing ? S.want * (G.settings.vignette ?? 0.7) : 0;
  S.want = 0;
  S.vig += (want - S.vig) * Math.min(1, rdt / (want > S.vig ? FADE_IN : FADE_OUT));
  S.vigMesh.material.opacity = S.vig;
  S.vigMesh.visible = S.vig > 0.01;
  S.blink = Math.max(0, S.blink - rdt / BLINK);
  S.blinkMesh.material.opacity = S.blink;
  S.blinkMesh.visible = S.blink > 0.01;
}

function vignetteTexture() {
  const N = 256, R = N / 2, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const c = cv.getContext('2d');
  // clear up to ~30° from the centre of the view, black from ~50° (the plane: half size 0.3 m at 0.1 m)
  const g = c.createRadialGradient(R, R, R * 0.19, R, R, R * 0.42);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,1)');
  c.fillStyle = g;                         // past the outer circle the gradient keeps its last colour: corners stay black
  c.fillRect(0, 0, N, N);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function screenPlane(map, order) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({
    color: 0x000000, map, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  }));
  m.position.set(0, 0, -0.1);
  m.renderOrder = order;
  m.frustumCulled = false;
  m.visible = false;
  m.layers.set(G.LAYER_VIEW);              // the VR scope camera must not see it
  G.camera.add(m);
  return m;
}

export function init() {
  S.vigMesh = screenPlane(vignetteTexture(), 1000);
  S.vigMesh.material.color.setHex(0xffffff);   // the texture carries the black
  S.blinkMesh = screenPlane(null, 1001);
  const ring = new THREE.RingGeometry(0.32, 0.42, 40).rotateX(-Math.PI / 2);
  for (const p of PERCHES) {
    const r = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, fog: false }));
    spot(p, r.position);
    r.position.y += 0.03;
    r.visible = false;
    r.layers.set(G.LAYER_VIEW);
    G.scene.add(r);
    S.rings.push(r);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ARC_N + 1) * 3), 3));
  S.arc = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x4fe3ff, transparent: true, opacity: 0.9, fog: false }));
  S.arc.frustumCulled = false;
  S.arc.visible = false;
  S.arc.layers.set(G.LAYER_VIEW);
  G.scene.add(S.arc);
  G.perches = {
    go, placeDesktop, placeXR, walkXR, aimXR, comfort, stopAim,
    floorY: () => cur().y, get i() { return S.i; }, get id() { return cur().id; }, list: PERCHES, S,
  };
  return G.perches;
}
