// The player on top of the sniper tower: desktop mouse look, WASD on the deck, crouch, health.
// In VR the headset moves the camera; this module then only tracks where the head is and handles health.
import { THREE } from './three.js';
import { G } from './core.js';
import { input } from './input.js';

const P = {
  yaw: 0, pitch: 0,
  pos: new THREE.Vector3(0, 0, -0.85),      // feet position, local to the rig (= the deck surface)
  standEye: 1.62, crouchEye: 0.92, crouch: false, crouchK: 0,
  bounds: { minX: -1.95, maxX: 1.95, minZ: -1.45, maxZ: 2.0 },
  head: new THREE.Vector3(), forward: new THREE.Vector3(),   // world space, updated every frame
  lookScale: 1,                             // weapons lower this while scoped
  swayYaw: 0, swayPitch: 0, kickYaw: 0, kickPitch: 0, // view offsets driven by weapons (sway, recoil)
  speed: 0, bob: 0,
  hp: 100, maxHp: 100, regen: true, sinceHit: 99, alive: true,
};

const PITCH_MAX = 1.45;
const tmpV = new THREE.Vector3();

function hurt(dmg, from) {
  if (!P.alive || G.god || G.state !== 'playing') return;
  P.hp = Math.max(0, P.hp - dmg);
  P.sinceHit = 0;
  G.hud?.damage?.(from, dmg);
  G.xr?.rumble?.(Math.min(1, 0.35 + dmg / 60), 80);   // VR: both hands feel the hit
  G.audio?.sfx?.('hurt');
  if (P.hp <= 0) { P.alive = false; G.game?.onPlayerDeath?.(); }
}

function reset(maxHp = 100, regen = true) {
  P.maxHp = maxHp; P.hp = maxHp; P.regen = regen; P.alive = true; P.sinceHit = 99;
  P.pos.set(0, 0, -0.85); P.yaw = 0; P.pitch = 0; P.crouch = false; P.crouchK = 0;
  P.swayYaw = P.swayPitch = P.kickYaw = P.kickPitch = 0;
  G.perches?.go(0, false);   // every game starts on the tower
}

export function init() {
  G.camera.rotation.order = 'YXZ';
  P.hurt = hurt;
  P.reset = reset;
  G.player = P;
}

export function update(dt, rdt) {
  const cam = G.camera, s = G.settings;
  const playing = G.state === 'playing';

  if (!G.isXR && playing) {
    // look: mouse (or arrow keys), slower while scoped so aiming stays precise
    const [mx, my] = input.consumeLook();
    const k = 0.0022 * s.sens * P.lookScale;
    P.yaw -= mx * k;
    P.pitch -= my * k * (s.invertY ? -1 : 1);
    const ak = 1.7 * rdt * P.lookScale;
    if (input.held('ArrowLeft')) P.yaw += ak;
    if (input.held('ArrowRight')) P.yaw -= ak;
    if (input.held('ArrowUp')) P.pitch += ak;
    if (input.held('ArrowDown')) P.pitch -= ak;
    P.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, P.pitch));

    // move on the deck
    if (input.hit('KeyC')) P.crouch = !P.crouch;
    let fx = 0, fz = 0;
    if (input.held('KeyW')) fz -= 1;
    if (input.held('KeyS')) fz += 1;
    if (input.held('KeyA')) fx -= 1;
    if (input.held('KeyD')) fx += 1;
    const len = Math.hypot(fx, fz);
    const speed = (P.crouch ? 1.1 : 2.2) * (P.lookScale < 0.9 ? 0.45 : 1);
    if (len > 0) {
      fx /= len; fz /= len;
      const c = Math.cos(P.yaw), sn = Math.sin(P.yaw);
      P.pos.x += (fx * c + fz * sn) * speed * rdt;
      P.pos.z += (-fx * sn + fz * c) * speed * rdt;
    }
    P.speed = len > 0 ? speed : 0;
    const b = P.bounds;
    P.pos.x = Math.max(b.minX, Math.min(b.maxX, P.pos.x));
    P.pos.z = Math.max(b.minZ, Math.min(b.maxZ, P.pos.z));
  } else if (!G.isXR) {
    input.consumeLook();
    P.speed = 0;
  }

  P.crouchK += ((P.crouch ? 1 : 0) - P.crouchK) * Math.min(1, rdt * 10);
  P.bob = P.speed > 0 ? P.bob + rdt * P.speed * 3.4 : P.bob * 0.9;

  if (!G.isXR) {
    const eye = P.standEye + (P.crouchEye - P.standEye) * P.crouchK;
    const bobY = P.lookScale < 0.9 ? 0 : Math.sin(P.bob * 2) * 0.012;
    const dv = G.debugView;
    if (dv) {
      cam.position.set(dv.x - G.rig.position.x, dv.y - G.rig.position.y, dv.z - G.rig.position.z);
      cam.rotation.set(dv.pitch, dv.yaw, 0);
    } else {
      cam.position.set(P.pos.x, eye + bobY, P.pos.z);
      cam.rotation.set(P.pitch + P.swayPitch + P.kickPitch, P.yaw + P.swayYaw + P.kickYaw, 0);
    }
  }
  cam.updateMatrixWorld();
  cam.getWorldPosition(P.head);
  cam.getWorldDirection(P.forward);

  // health regenerates after a few seconds without being hit (not in Hardcore)
  P.sinceHit += dt;
  if (P.alive && P.regen && P.sinceHit > 5 && P.hp < P.maxHp) P.hp = Math.min(P.maxHp, P.hp + 14 * dt);
}

// Feet position in world space (for AI targeting and VR bounds).
export function feetWorld(out = tmpV) {
  return G.rig.localToWorld(out.copy(P.pos));   // the VR rig may be turned (snap turn)
}
