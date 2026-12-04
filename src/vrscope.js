// VR rifle scope: a real magnified picture inside the scope, not a flat zoom of the whole view.
// A second camera looks along the rifle's sight line and draws the world into a small texture (512 x 512) that
// is shown on the eyepiece lens, with the reticle (the same one as the desktop scope) drawn on top.
// Cost: the scene is drawn a second time (narrow view, so most of it is culled). To keep the headset at full frame
// rate it only happens while one of the player's eyes is right behind the eyepiece; on 'low' quality every 2nd frame.
// Guns and the laser live on LAYER_VIEW, which the scope camera does not see.
// Like a real scope, the picture darkens when the eye is off the scope's axis ("eye box").
import { THREE } from './three.js';
import { G } from './core.js';

const SIZE = 512;                // texture size in pixels
const EYE_REL = 0.08;            // metres from the eyepiece to the eye: sets the apparent size of the lens picture
const BOX_R = 0.06;              // the eye must be within this distance of the sight axis ...
const BOX_BACK = 0.22;           // ... and at most this far behind the eyepiece
const DIM0 = 0.015, DIM1 = 0.05;  // eye off-axis distance where the picture starts to darken / is black

const S = {
  rt: null, cam: null, glass: null, ret: null, rctx: null, rtex: null,
  key: '', active: false, frame: 0, light: 1, gun: null,
};
const vE = new THREE.Vector3(), vBest = new THREE.Vector3(), vP = new THREE.Vector3();

// Field of view of the scope camera (radians): the angle the lens covers at the eye, divided by the magnification.
function fov(m, zoom) { return 2 * Math.atan(m.lensR / EYE_REL) / zoom; }

function drawReticle(g, f) {
  const c = S.rctx, R = SIZE / 2;
  c.clearRect(0, 0, SIZE, SIZE);
  const k = 0.001 / Math.tan(f / 2) * R;    // canvas pixels per milliradian
  G.scope.paintReticle(c, R, R, R, k, { marks: G.scope.bdcMarks(g.def), dpr: 1 });
  // dark rim, like looking down a real tube
  const gr = c.createRadialGradient(R, R, R * 0.8, R, R, R);
  gr.addColorStop(0, 'rgba(0,0,0,0)');
  gr.addColorStop(0.75, 'rgba(0,0,0,0.55)');
  gr.addColorStop(1, 'rgba(0,0,0,1)');
  c.fillStyle = gr;
  c.fillRect(0, 0, SIZE, SIZE);
  S.rtex.needsUpdate = true;
}

// Move the glass + reticle discs onto the current gun's eyepiece lens.
function mount(m) {
  if (S.glass.parent !== m.pivot) { m.pivot.add(S.glass, S.ret); }
  const z = m.lens.position.z, r = m.lensR;
  S.glass.position.set(0, m.sightY, z + 0.0004);
  S.ret.position.set(0, m.sightY, z + 0.0008);
  S.glass.scale.setScalar(r);
  S.ret.scale.setScalar(r);
}

function hide() {
  if (S.active) { S.active = false; S.glass.visible = S.ret.visible = false; }
}

// Per frame, right before the render: is an eye at the scope? If so, aim the scope camera and draw into the texture.
function beforeRender() {
  const W = G.weapons;
  if (!G.isXR || !W || G.state !== 'playing' && G.state !== 'paused') { hide(); return; }
  const g = W.cur, m = g.model;
  if (!g.def.scope || !m.lens || !m.root.visible || W.state === 'switchOut' || W.state === 'switchIn') { hide(); return; }
  m.root.updateWorldMatrix(true, true);
  // the eye closest to the sight axis (the headset's two eye cameras; the head itself in the desktop simulation)
  const r = G.renderer, cams = r.xr.isPresenting ? r.xr.getCamera().cameras : [];
  let best = Infinity, ez = 0;
  const list = cams.length ? cams : [G.camera];
  for (const c of list) {
    vE.setFromMatrixPosition(c.matrixWorld);
    m.pivot.worldToLocal(vE);
    const off = Math.hypot(vE.x, vE.y - m.sightY);
    if (off < best) { best = off; ez = vE.z - m.lens.position.z; vBest.copy(vE); }
  }
  if (!(best < BOX_R && ez > -0.01 && ez < BOX_BACK)) { hide(); return; }
  if (!S.active) { S.active = true; S.glass.visible = S.ret.visible = true; S.frame = 0; }
  mount(m);
  const zoom = g.def.zooms[g.zoomIdx] || 1, f = fov(m, zoom);
  const key = g.id + '|' + zoom;
  if (key !== S.key) {
    S.key = key;
    S.cam.fov = THREE.MathUtils.radToDeg(f);
    S.cam.far = G.camera.far;
    S.cam.updateProjectionMatrix();
    drawReticle(g, f);
  }
  // eye box: the picture fades to black as the eye moves off the axis
  const light = 1 - THREE.MathUtils.smoothstep(best, DIM0, DIM1);
  if (Math.abs(light - S.light) > 0.01) { S.light = light; S.glass.material.color.setScalar(light); }
  if (light <= 0.02) return;
  if (G.quality === 'low' && (S.frame++ & 1)) return;   // every 2nd frame on low quality
  // scope camera on the sight line at the eyepiece, looking where the bullets go (weapons.js fires along it)
  vP.set(0, m.sightY, m.lens.position.z);
  m.pivot.localToWorld(vP);
  S.cam.position.copy(vP);
  m.pivot.getWorldQuaternion(S.cam.quaternion);
  S.cam.updateMatrixWorld(true);
  const xr = r.xr, prevT = r.getRenderTarget(), prevXR = xr.enabled;
  const sh = r.shadowMap, prevAuto = sh.autoUpdate, prevNeed = sh.needsUpdate;
  xr.enabled = false;                       // a plain one-view render, not the headset's two eyes
  sh.autoUpdate = false; sh.needsUpdate = false;  // reuse this frame's shadows
  r.setRenderTarget(S.rt);
  r.clear();
  r.render(G.scene, S.cam);
  r.setRenderTarget(prevT);
  xr.enabled = prevXR;
  sh.autoUpdate = prevAuto; sh.needsUpdate = prevNeed;
}

export function init() {
  S.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, samples: 0 });
  S.cam = new THREE.PerspectiveCamera(5, 1, 0.5, 4000);
  S.cam.layers.set(0);
  const disc = new THREE.CircleGeometry(1, 32);
  // The texture holds the light of the scene before tone mapping, so this material tone-maps it like the main view.
  S.glass = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ map: S.rt.texture, fog: false }));
  const cv = document.createElement('canvas');
  cv.width = cv.height = SIZE;
  S.rctx = cv.getContext('2d');
  S.rtex = new THREE.CanvasTexture(cv);
  S.rtex.colorSpace = THREE.SRGBColorSpace;
  S.ret = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ map: S.rtex, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  for (const o of [S.glass, S.ret]) {
    o.layers.set(G.LAYER_VIEW);
    o.visible = false;
    o.frustumCulled = false;
    o.name = 'vr-scope';
  }
  S.glass.renderOrder = 11;
  S.ret.renderOrder = 12;
  G.beforeRender.push(beforeRender);
  G.vrscope = { get active() { return S.active; }, get light() { return S.light; }, S };
  return G.vrscope;
}
