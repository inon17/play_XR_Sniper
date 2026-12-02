// View model: places the held gun in front of the desktop camera (hip <-> aim-down-sights, walk bob,
// look lag) and animates its moving parts every frame: recoil, the sniper bolt cycle, magazine reloads,
// weapon switching and the muzzle flash. In VR the hand controller places the gun root (xr.js);
// the part animation below still runs, because it only touches the pivot and the parts inside it.
import { G } from './core.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const seg = (t, a, b) => ease((t - a) / (b - a));               // 0 -> 1 between a and b
const bump = (t, a, b, c, d) => seg(t, a, b) * (1 - seg(t, c, d)); // up over a..b, back down over c..d
const sfx = (n, o) => G.audio?.sfx?.(n, null, o);

const lag = { x: 0, y: 0, yaw: null, pitch: 0 };
let shotSeen = -1;

// Sniper bolt motion for a time t inside [start, start + len]: handle up, back, forward, down.
function boltMotion(t, a, len) {
  const f = (x) => a + x * len;
  return {
    up: bump(t, f(0), f(0.21), f(0.79), f(1)),
    back: bump(t, f(0.21), f(0.5), f(0.5), f(0.79)),
  };
}

export function poseViewModel(W, dt, rdt) {
  const g = W.cur, m = g.model, d = g.def, P = G.player, st = W.state;
  const t = W.t, t0 = t - rdt;
  const crossed = (x) => t0 < x && t >= x;
  const adsK = ease(W.ads);

  // ---- pivot: everything that moves the gun in the hand ----
  let px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0;
  const kv = G.isXR ? 1 : 1 - 0.45 * adsK;          // aimed guns are held tighter: less visible kick
  pz += W.kick.z * kv;
  rx += W.kick.r * kv;
  py += W.kick.r * 0.02 * kv;

  let boltUp = 0, boltBack = 0, charge = 0, magDrop = 0, magHide = false;
  if (st === 'cycle' && d.kind === 'bolt') {
    // work the bolt: wait for the recoil, lift, pull back (the case flies out), push forward, lock down
    const b = boltMotion(t, 0.22, 0.56);
    boltUp = b.up; boltBack = b.back;
    const roll = bump(t, 0.12, 0.3, 0.74, 0.92);
    rz += 0.12 * roll; py -= 0.01 * roll; rx -= 0.04 * roll;
    if (crossed(0.22)) sfx('boltUp');
    if (crossed(0.34)) sfx('boltBack');
    if (crossed(0.45)) W.eject(m, true);
    if (crossed(0.5)) sfx('boltFwd');
    if (crossed(0.68)) sfx('boltDown');
  }

  if (st === 'reload') {
    const f = t / W.dur, f0 = t0 / W.dur, cr = (x) => f0 < x && f >= x;
    // tilt the gun to show the magazine well, drop the old magazine, bring in the new one
    const tilt = bump(f, 0, 0.15, 0.85, 1);
    rz += 0.35 * tilt; rx += 0.15 * tilt; ry -= 0.03 * tilt; py -= 0.025 * tilt; px -= 0.01 * tilt;
    if (f < 0.5) { magDrop = 0.25 * seg(f, 0.18, 0.32); magHide = f > 0.32; }
    else magDrop = 0.2 * (1 - seg(f, 0.5, 0.66));
    if (cr(0.18)) sfx('magOut');
    if (cr(0.66)) sfx('magIn');
    if (W.wasEmpty) {
      // chamber the first round
      if (d.kind === 'bolt') {
        const b = boltMotion(f, 0.7, 0.18);
        boltUp = b.up; boltBack = b.back;
        if (cr(0.7)) sfx('boltUp');
        if (cr(0.74)) sfx('boltBack');
        if (cr(0.79)) sfx('boltFwd');
        if (cr(0.85)) sfx('boltDown');
      } else {
        charge = bump(f, 0.72, 0.78, 0.8, 0.87);
        if (cr(0.73)) sfx('charge');
      }
    }
  }

  if (st === 'switchOut') { const e = seg(t, 0, W.dur); py -= 0.25 * e; rx -= 0.6 * e; }
  if (st === 'switchIn') { const e = 1 - seg(t, 0, W.dur); py -= 0.25 * e; rx -= 0.6 * e; }

  m.pivot.position.set(px, py, pz);
  m.pivot.rotation.set(rx, ry, rz);
  if (d.kind === 'bolt') {
    m.bolt.rotation.z = 1.0 * boltUp;
    m.bolt.position.z = m.boltHome.z + 0.085 * boltBack;
  } else {
    m.bolt.position.z = m.boltHome.z + 0.045 * charge;
  }
  m.mag.position.y = m.magHome.y - magDrop;
  m.mag.visible = !magHide;

  // ---- muzzle flash: a new random roll and size for every shot, fading over its short life ----
  if (W.lastShot !== shotSeen && W.flashT > 0) {
    shotSeen = W.lastShot;
    m.flash.rotation.z = Math.random() * Math.PI * 2;
    m.flash.userData.s = 0.8 + Math.random() * 0.4;
  }
  const life = clamp01(W.flashT / 0.05);
  m.flash.visible = life > 0;
  if (life > 0) {
    m.flash.scale.setScalar((m.flash.userData.s || 1) * (1.15 - 0.3 * life));
    for (const c of m.flash.children) c.material.opacity = 0.25 + 0.75 * life;
  }

  // ---- root: where the gun is held (desktop only; in VR the controller holds it) ----
  if (G.isXR) return;
  const h = m.hip, hr = m.hipRot, a = adsK;
  const ay = -m.sightY, az = -(m.eyeDist + m.eyeZ);   // sight line on the camera axis, eye behind the eyepiece
  // look lag: the gun trails a little behind fast mouse turns
  if (lag.yaw === null) { lag.yaw = P.yaw; lag.pitch = P.pitch; }
  const inv = 1 / Math.max(rdt, 1e-4);
  const yv = (P.yaw - lag.yaw) * inv, pv = (P.pitch - lag.pitch) * inv;
  lag.yaw = P.yaw; lag.pitch = P.pitch;
  const k = Math.min(1, rdt * 9), lim = (v, l) => Math.max(-l, Math.min(l, v));
  lag.x += (lim(yv * 0.004, 0.022) - lag.x) * k;
  lag.y += (lim(-pv * 0.004, 0.018) - lag.y) * k;
  const free = 1 - 0.85 * a;
  const bx = Math.sin(P.bob) * 0.008 * free, by = Math.sin(P.bob * 2 + 0.8) * 0.004 * free;
  const idle = Math.sin(G.rtime * 1.3) * 0.0012 * free;
  m.root.position.set(
    h[0] - h[0] * a + bx + lag.x * free,
    h[1] + (ay - h[1]) * a + by + idle + lag.y * free,
    h[2] + (az - h[2]) * a,
  );
  m.root.rotation.set(
    hr[0] * (1 - a) + lag.y * 0.8 * free,
    hr[1] * (1 - a) - lag.x * 0.8 * free,
    hr[2] * (1 - a) + lag.x * 0.4 * free,
  );
  m.root.visible = !W.scoped;
}
