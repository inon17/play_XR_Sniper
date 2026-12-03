// Remote log for testing on a headset. The Quest has no easy way to read the browser console, so the page
// sends short lines (device info, VR start, frame-rate stats every 10 s, errors) to the PC that serves it.
// The home-network server (tools/serve-lan.py) appends them to logs/client.log.
//
// On only when the page comes from that server: https:// on localhost or a private home-network address
// (10.x, 172.16-31.x, 192.168.x). ?log=1 in the address forces it on, ?log=0 off. GitHub Pages: always off.
// What is sent: browser and GPU name, screen size, VR frame timings, quality, errors. No names, no settings,
// nothing typed by the player.
import { G } from './core.js';

const MAX_LINES = 500;        // per page load
const MAX_LINE = 1000;        // characters (server limit)
const MAX_BYTES = 7000;       // per request (the server accepts up to 8 KB)
const MAX_PER_POST = 20;      // lines per request (server limit)
const FLUSH_MS = 1500;

const queue = [];
let on = false, count = 0, timer = 0, busy = false, enc = null;

function schedule(ms = FLUSH_MS) {
  if (!timer) timer = setTimeout(flush, ms);
}

function flush() {
  timer = 0;
  if (busy || !queue.length) return;
  let bytes = 0, n = 0;
  while (n < queue.length && n < MAX_PER_POST) {
    const b = (enc ? enc.encode(queue[n]).length : queue[n].length * 3) + 1;
    if (n > 0 && bytes + b > MAX_BYTES) break;
    bytes += b;
    n++;
  }
  const body = queue.splice(0, n).join('\n');
  busy = true;
  let p;
  try {
    p = fetch('/__log', {
      method: 'POST', body, keepalive: true, cache: 'no-store', credentials: 'omit',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    });
  } catch (e) {
    p = Promise.reject(e);
  }
  p.catch(() => {}).then(() => {
    busy = false;
    if (queue.length) schedule(200);
  });
}

// Queue one line: "kind {json}". Lines beyond the per-page cap are dropped.
export function remotelog(kind, data) {
  if (!on || count >= MAX_LINES) return;
  count++;
  let s = String(kind);
  if (data !== undefined) {
    try { s += ' ' + (typeof data === 'string' ? data : JSON.stringify(data)); } catch (e) { s += ' ?'; }
  }
  if (count === MAX_LINES) s = 'log-cap reached, later lines dropped';
  queue.push(s.replace(/[\r\n]+/g, ' ').slice(0, MAX_LINE));
  schedule();
}

// Device line, sent once after the renderer exists.
export function device(renderer) {
  if (!on) return;
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
  } catch (e) { /* not available */ }
  remotelog('boot', {
    ua: navigator.userAgent, gpu, screen: [screen.width, screen.height], view: [innerWidth, innerHeight],
    dpr: devicePixelRatio, lang: document.documentElement.lang, xr: !!navigator.xr, secure: !!window.isSecureContext,
  });
}

export function init() {
  on = !!window.__logOn && typeof fetch === 'function';
  if (typeof TextEncoder === 'function') enc = new TextEncoder();
  G.remotelog = remotelog;
  if (!on) return;
  // Early errors (before this module) went straight out through the small sender in index.html; from here on
  // they join the queue.
  window.__postLog = (line) => remotelog('error', String(line));
  const now = () => { if (timer) { clearTimeout(timer); timer = 0; } flush(); };
  addEventListener('pagehide', now);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') now(); });
}
