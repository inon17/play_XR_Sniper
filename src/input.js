// Desktop keyboard + mouse input. VR controllers are handled in xr.js.
// Keys use KeyboardEvent.code (the physical key), so WASD works on any keyboard layout, Hebrew included.
// Mouse look uses pointer lock. If the browser refuses pointer lock, dragging with a held button looks around
// instead, and a short left click (under 5 px of movement) fires.
import { G } from './core.js';

const keys = new Set(), pressed = new Set(), released = new Set();
const mouse = {
  dx: 0, dy: 0, wheel: 0,
  down: [false, false, false], pressed: [false, false, false], released: [false, false, false],
};
const PREVENT = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backquote']);
let target = null, drag = null, lockFailed = false, lockedOnce = false;

const isTyping = (e) => {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};

export const input = {
  keys, mouse,
  held: (code) => keys.has(code),
  hit: (code) => pressed.has(code),
  up: (code) => released.has(code),
  locked: () => !!target && document.pointerLockElement === target,
  lockFailed: () => lockFailed,

  requestLock() {
    if (!target || input.locked() || G.isXR) return;
    try {
      const p = target.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => { if (!lockedOnce) lockFailed = true; });
    } catch (e) { if (!lockedOnce) lockFailed = true; }
  },
  exitLock() { if (input.locked()) document.exitPointerLock(); },

  consumeLook() {
    const r = [mouse.dx, mouse.dy];
    mouse.dx = 0; mouse.dy = 0;
    return r;
  },

  clear() {
    keys.clear();
    mouse.down.fill(false);
    drag = null;
  },

  init(el) {
    target = el;
    addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (PREVENT.has(e.code) && G.state === 'playing') e.preventDefault();
      if (!e.repeat) pressed.add(e.code);
      keys.add(e.code);
    });
    addEventListener('keyup', (e) => { keys.delete(e.code); released.add(e.code); });
    addEventListener('blur', input.clear);
    document.addEventListener('visibilitychange', () => { if (document.hidden) input.clear(); });

    el.addEventListener('mousedown', (e) => {
      const b = e.button;
      if (b > 2) return;
      mouse.down[b] = true;
      if (input.locked()) { mouse.pressed[b] = true; return; }
      drag = { b, moved: 0 };
      if (b === 2) mouse.pressed[2] = true;   // scope works the same with or without pointer lock
      if (G.state === 'playing' && !lockFailed) input.requestLock();
    });
    addEventListener('mouseup', (e) => {
      const b = e.button;
      if (b > 2) return;
      mouse.down[b] = false;
      mouse.released[b] = true;
      if (!input.locked() && drag && drag.b === 0 && b === 0 && drag.moved < 5) {
        mouse.pressed[0] = true;              // short click without pointer lock = one shot
      }
      if (drag && drag.b === b) drag = null;
    });
    addEventListener('mousemove', (e) => {
      // Some browsers send one huge jump right after pointer lock starts; ignore anything that large.
      const mx = Math.max(-250, Math.min(250, e.movementX || 0));
      const my = Math.max(-250, Math.min(250, e.movementY || 0));
      if (input.locked()) { mouse.dx += mx; mouse.dy += my; return; }
      if (drag) { drag.moved += Math.abs(mx) + Math.abs(my); mouse.dx += mx; mouse.dy += my; }
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); mouse.wheel += Math.sign(e.deltaY); }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      if (input.locked()) { lockedOnce = true; lockFailed = false; return; }
      mouse.down.fill(false); G.onLockLost?.();
    });
    // Chrome refuses a new lock for about 1 s after Esc: that is not a real failure once a lock has worked.
    document.addEventListener('pointerlockerror', () => { if (!lockedOnce) lockFailed = true; });
  },

  endFrame() {
    pressed.clear();
    released.clear();
    mouse.pressed.fill(false);
    mouse.released.fill(false);
    mouse.wheel = 0;
    mouse.dx = 0; mouse.dy = 0;
  },
};
