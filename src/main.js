// DUNEWATCH entry point: renderer, scene, camera rig and the game loop.
// Every frame the systems run in a fixed order (see SYSTEMS), then the scene is rendered once
// (plus any extra passes registered in G.beforeRender, such as the rifle scope).
import { THREE } from './three.js';
import { G } from './core.js';
import { makeTextures, setAnisotropy } from './textures.js';
import { createSky } from './sky.js';
import { createWorld } from './world.js';
import { input } from './input.js';
import * as player from './player.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import * as ballistics from './ballistics.js';
import * as weapons from './weapons.js';
import * as score from './score.js';
import * as scope from './scope.js';
import * as hud from './hud.js';
import * as range from './range.js';
import * as nav from './nav.js';
import * as robots from './robots.js';
import * as game from './game.js';
import * as gadgets from './gadgets.js';
import * as menu from './menu.js';
import * as xr from './xr.js';
import * as vrscope from './vrscope.js';
import * as perches from './perches.js';
import * as birds from './birds.js';
import * as i18n from './i18n.js';
import * as remotelog from './remotelog.js';
import { t } from './i18n.js';
import { TOWER_H } from './layout.js';

const $ = (id) => document.getElementById(id);
const bootMsg = (s) => { const el = $('boot-msg'); if (el) el.textContent = s; };
// Let the page paint the boot message. The timer is a fallback for background tabs, where
// requestAnimationFrame does not fire (the boot would otherwise wait until the tab is shown).
const nextFrame = () => new Promise((r) => {
  let done = false;
  const go = () => { if (!done) { done = true; r(); } };
  requestAnimationFrame(go);
  setTimeout(go, 120);
});

G.beforeRender = [];     // functions run right before the main render (scope camera, etc.)
G.systems = [];          // per-frame update functions, in order

function createRenderer() {
  const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(devicePixelRatio, 2));
  r.setSize(innerWidth, innerHeight);
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.0;
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.xr.enabled = true;
  r.info.autoReset = false;       // the scope adds extra render() calls; we reset the stats once per frame
  r.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    window.__showError?.(t('err.context'));
  });
  $('app').appendChild(r.domElement);
  return r;
}

// Quality tiers. High: live 4096 shadow map. Medium: static 2048 map (refreshed when something breaks),
// moving things use blob shadows. Low: no shadow map. "auto" = high on desktop, medium in VR.
G.applyQuality = (q = G.settings.quality) => {
  const r = G.renderer, sun = G.sky.sun;
  const tier = q === 'auto' ? (G.isXR ? 'medium' : 'high') : q;
  const shadows = tier !== 'low', size = tier === 'high' ? 4096 : 2048;
  if (r.shadowMap.enabled !== shadows) {
    r.shadowMap.enabled = shadows;
    G.scene.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true;
    });
  }
  sun.castShadow = shadows;
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.mapSize.set(size, size);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  // The frame code decides when the shadow map is redrawn (once per frame on High, on demand otherwise),
  // so extra passes such as the scope or the held rifle never redraw it a second time.
  r.shadowMap.autoUpdate = false;
  r.shadowMap.needsUpdate = true;
  if (!r.xr.isPresenting) r.setPixelRatio(Math.min(devicePixelRatio, tier === 'low' ? 1 : tier === 'medium' ? 1.5 : 2));
  G.quality = tier;
  G.onQuality?.(tier);
};
G.requestShadowUpdate = () => { if (G.renderer) G.renderer.shadowMap.needsUpdate = true; };

// ---- frame ----
function renderFrame() {
  const r = G.renderer, cam = G.camera;
  if (G.quality === 'high' && r.shadowMap.enabled) r.shadowMap.needsUpdate = true;
  for (const f of G.beforeRender) f();
  if (r.xr.isPresenting) { r.render(G.scene, cam); return; }
  // Desktop: draw the world, then the held weapon on top with a fresh depth buffer,
  // so the rifle never pokes into the sandbags when the player leans on them.
  // (A colour scene.background makes three.js clear on every render call, so it is removed for the weapon pass.)
  const mask = cam.layers.mask, view = 1 << G.LAYER_VIEW, bg = G.scene.background;
  r.autoClear = false;
  r.clear();
  cam.layers.mask = mask & ~view;
  r.render(G.scene, cam);
  r.clearDepth();
  cam.layers.mask = view;
  G.scene.background = null;
  r.render(G.scene, cam);
  G.scene.background = bg;
  cam.layers.mask = mask;
  r.autoClear = true;
}

// One full frame: every system in order, then the render. Used by the real loop and by __game.bench().
function frame(dt, rdt) {
  const c0 = performance.now();
  G.renderer.info.reset();
  for (const s of G.systems) s(dt, rdt);
  renderFrame();
  G.cpuMs = performance.now() - c0;      // JavaScript time of this frame (game code + issuing the draw calls)
  const ri = G.renderer.info.render;
  G.lastCalls = ri.calls; G.lastTris = ri.triangles;
}

let last = -1, fpsT = 0, fpsN = 0, fpsEl = null;
function loop(t, xrFrame) {
  const now = t || performance.now();
  const rdt = last < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  const dt = G.state === 'paused' ? 0 : rdt * G.timeScale;   // paused: the world stands still
  G.rdt = rdt; G.dt = dt; G.time += dt; G.rtime += rdt; G.xrFrame = xrFrame || null;
  frame(dt, rdt);
  input.endFrame();

  fpsN++; fpsT += rdt;
  if (fpsT >= 0.5) {
    G.fps = Math.round(fpsN / fpsT); fpsN = 0; fpsT = 0;
    if (fpsEl) {
      fpsEl.hidden = !(G.debug || G.settings.showFps);
      const i = G.renderer.info.render;
      fpsEl.textContent = G.fps + ' fps · ' + i.calls + ' calls · ' + (i.triangles / 1000).toFixed(0) + 'k tris · ' + G.quality;
    }
  }
}

function onResize() {
  if (G.renderer.xr.isPresenting) return;
  G.camera.aspect = innerWidth / innerHeight;
  G.camera.updateProjectionMatrix();
  G.renderer.setSize(innerWidth, innerHeight);
}

async function boot() {
  i18n.init();             // first: every text below comes from it
  remotelog.init();
  bootMsg(t('boot.renderer'));
  await nextFrame();
  const renderer = createRenderer();
  remotelog.device(renderer);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(G.settings.fov, innerWidth / innerHeight, 0.05, 3000);
  camera.layers.enable(G.LAYER_VIEW);          // the rifle model lives on its own layer (hidden from the scope camera)
  const rig = new THREE.Group();
  rig.name = 'rig';
  rig.position.set(0, TOWER_H, 0);
  rig.add(camera);
  scene.add(rig);
  Object.assign(G, { renderer, scene, camera, rig, timeScale: 1, fps: 0 });

  bootMsg(t('boot.textures'));
  await nextFrame();
  const T = makeTextures();
  setAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  G.tex = T;
  createSky(scene);
  // Lights must also be on the weapon layer, otherwise the rifle pass would render it unlit.
  G.sky.sun.layers.enable(G.LAYER_VIEW);
  G.sky.hemi.layers.enable(G.LAYER_VIEW);

  bootMsg(t('boot.world'));
  await nextFrame();
  createWorld(scene, T);
  input.init(renderer.domElement);
  player.init();
  audio.init();
  fx.init();
  birds.init();            // birds circling over the battlefield (scared by gunshots)
  ballistics.init();
  weapons.init();
  score.init();
  scope.init();
  hud.init();
  range.init();
  nav.init();
  robots.init();
  gadgets.init();
  game.init();
  xr.init();
  vrscope.init();          // VR scope picture (a render pass in G.beforeRender)
  perches.init();          // sniper perches: VR walking, jumps between perches, comfort vignette
  menu.init();

  // Fixed per-frame order: whoever moves the view first, then sound follows it, effects last.
  // xr.update is first: it reads the VR controllers into G.weaponCtl before weapons.update uses it.
  G.systems.push(
    xr.update,
    perches.update,         // perch jumps (desktop T), vignette / fade (after xr.update, which walks in VR)
    player.update,
    weapons.update,
    audio.update,
    ballistics.update,
    robots.update,
    gadgets.update,         // throws, flying grenades, Focus slow motion
    range.update,
    game.update,            // after range: one Enter press never both restarts and starts the range challenge
    fx.update,
    birds.update,
    (dt) => G.world.update(dt),
    score.update,
    scope.update,           // screen overlays last: they read the final view of this frame
    hud.update,
    menu.update,            // menu / pause / results screens (desktop overlay and VR panel)
  );
  G.applyQuality(G.settings.quality);

  fpsEl = document.createElement('div');
  fpsEl.id = 'fps';
  fpsEl.hidden = true;
  $('ui').appendChild(fpsEl);

  addEventListener('resize', onResize);
  bootMsg(t('boot.shaders'));
  await nextFrame();
  renderer.compile(scene, camera);

  // ?mode=range|arcade|hardcore jumps straight into a game (handy for testing); otherwise the main menu.
  const m = G.params.get('mode');
  if (m && game.MODES.includes(m)) game.start(m);
  else { G.state = 'menu'; G.mode = 'range'; }
  renderer.setAnimationLoop(loop);
  window.__booted = true;
  $('boot')?.classList.add('hide');
}

// Small console API used for testing: __game.info(), __game.look(yawDeg, pitchDeg), __game.view(x, y, z, yawDeg, pitchDeg)
window.__game = {
  G, THREE, input, xr: xr.testApi,
  info() {
    const i = G.renderer.info;
    return {
      fps: G.fps, calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries,
      textures: i.memory.textures, programs: i.programs?.length, colliders: G.world?.colliders.length,
      crates: G.world?.crates.length, barrels: G.world?.barrels.length, state: G.state, quality: G.quality,
    };
  },
  spawn(type = 'trooper', x = 0, z = -150, opts) { return G.enemies.spawn(type, x, z, opts); },
  bots() {
    return G.enemies.list.filter((r) => r.used).map((r) => ({ i: r.i, type: r.type, state: r.state, hp: Math.round(r.hp),
      alerted: r.alerted, x: +r.x.toFixed(1), y: +r.y.toFixed(1), z: +r.z.toFixed(1) }));
  },
  look(yawDeg, pitchDeg = 0) { G.player.yaw = yawDeg * Math.PI / 180; G.player.pitch = pitchDeg * Math.PI / 180; },
  view(x, y, z, yawDeg = 0, pitchDeg = 0) {
    G.debugView = x === undefined ? null : { x, y, z, yaw: yawDeg * Math.PI / 180, pitch: pitchDeg * Math.PI / 180 };
  },
  // Advance the simulation n frames of dt seconds right now (tests set G.timeScale = 0 afterwards to freeze a moment).
  step(n = 1, dt = 1 / 60) {
    for (let i = 0; i < n; i++) {
      const d = G.state === 'paused' ? 0 : dt * G.timeScale;
      G.time += d; G.rtime += dt; G.dt = d; G.rdt = dt;
      frame(d, dt);
      input.endFrame();
    }
  },
  // Stop or restart the real animation loop, so tests can drive frames one by one with step().
  freeze(on = true) { G.renderer.setAnimationLoop(on ? null : loop); last = -1; },
  // Real cost of one frame (all systems + render, waiting for the GPU to finish). The Browser pane caps rAF,
  // so the fps counter there is not a performance measure; this is.
  bench(n = 60) {
    const gl = G.renderer.getContext();
    const step = () => { frame(1 / 72, 1 / 72); gl.finish(); };
    step();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) step();
    const ms = (performance.now() - t0) / n;
    return { msPerFrame: +ms.toFixed(2), calls: G.renderer.info.render.calls, triangles: G.renderer.info.render.triangles };
  },
};

boot().catch((e) => {
  console.error(e);
  window.__showError?.(t('err.startup', { msg: e && e.message ? e.message : e }));
});
