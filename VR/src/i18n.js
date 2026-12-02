// Languages: English and Hebrew.
//   t('vr.enter')                 -> the text in the current language (English if a Hebrew text is missing)
//   t('vr.failed', { msg: 'x' })  -> fills {msg} in the text
// The choice is stored in the settings (lang: 'auto' | 'en' | 'he'). 'auto' follows the browser language.
// ?lang=he or ?lang=en in the address forces a language for that visit without saving it.
//
// Hebrew is written right to left. Screen text sets dir="rtl" on its own container (the HUD layout itself
// stays put, so gauges and numbers keep their places). Canvas text sets ctx.direction from isRTL().
// Elements with a data-i18n="key" attribute are translated automatically when the language changes.
import { G, saveSettings } from './core.js';

const EN = {
  'boot.sub': 'VR sniper · desert outpost',
  'boot.loading': 'Loading…',
  'boot.renderer': 'Starting the renderer…',
  'boot.textures': 'Painting textures…',
  'boot.world': 'Building the outpost…',
  'boot.shaders': 'Compiling shaders…',
  'err.context': 'The graphics context was lost (GPU reset or out of memory). Please reload the page.',
  'err.startup': 'Startup failed: {msg}',

  'lang.other': 'עברית',
  'lang.title': 'Switch language / החלפת שפה',

  'vr.enter': 'ENTER VR',
  'vr.exit': 'EXIT VR',
  'vr.checking': 'Looking for a VR headset…',
  'vr.ready': 'VR headset ready',
  'vr.insecure': 'VR needs a secure https:// address. Open the https address that serve-lan shows.',
  'vr.noxr': 'This browser has no VR (WebXR) support. On a Quest, use the built-in Meta Quest Browser.',
  'vr.none': 'No VR headset found',
  'vr.starting': 'Starting VR…',
  'vr.failed': 'Could not start VR: {msg}',
  'vr.retry': 'Tap ENTER VR again to retry in compatibility mode.',
  'vr.in': 'In VR',
  'vr.controls1': 'Trigger: shoot · Grip: reload · {a}: next weapon',
  'vr.controls2': '{b}: quality · {x}: 72/90 Hz · {y}: hide this panel',

  'st.fps': 'fps',
  'st.worst': 'worst',
  'st.drops': 'drops',
  'st.cpu': 'cpu',
  'st.quality': 'quality',
  'st.hz': 'refresh',
  'st.calls': 'draw calls',
  'st.tris': 'triangles',
  'st.res': 'eye size',
  'st.layer': 'layer',
  'st.ms': 'ms',
  'st.hzunit': 'Hz',

  'q.low': 'low',
  'q.medium': 'medium',
  'q.high': 'high',
};

const HE = {
  'boot.sub': 'צלף VR · מוצב במדבר',
  'boot.loading': 'טוען…',
  'boot.renderer': 'מפעיל את מנוע הגרפיקה…',
  'boot.textures': 'מצייר טקסטורות…',
  'boot.world': 'בונה את המוצב…',
  'boot.shaders': 'מכין את הגרפיקה…',
  'err.context': 'הגרפיקה הפסיקה לעבוד (כרטיס המסך אותחל או שנגמר לו הזיכרון). טענו את הדף מחדש.',
  'err.startup': 'ההפעלה נכשלה: {msg}',

  'lang.other': 'English',
  'lang.title': 'החלפת שפה / Switch language',

  'vr.enter': 'כניסה ל-VR',
  'vr.exit': 'יציאה מ-VR',
  'vr.checking': 'מחפש משקפי VR…',
  'vr.ready': 'משקפי ה-VR מוכנים',
  'vr.insecure': 'מצב VR דורש כתובת מאובטחת (https). היכנסו דרך כתובת ה-https ש-serve-lan מציג.',
  'vr.noxr': 'בדפדפן הזה אין תמיכה ב-VR (WebXR). ב-Quest השתמשו בדפדפן המובנה של Meta Quest.',
  'vr.none': 'לא נמצאו משקפי VR',
  'vr.starting': 'מפעיל VR…',
  'vr.failed': 'לא הצלחתי להפעיל VR: {msg}',
  'vr.retry': 'לחצו שוב על "כניסה ל-VR" כדי לנסות במצב תאימות.',
  'vr.in': 'בתוך VR',
  'vr.controls1': 'הדק: ירי · אחיזה: טעינה · {a}: נשק הבא',
  'vr.controls2': '{b}: איכות · {x}: 72/90 הרץ · {y}: הסתרת הלוח',

  'st.fps': 'פריימים',
  'st.worst': 'הכי איטי',
  'st.drops': 'נפילות',
  'st.cpu': 'מעבד',
  'st.quality': 'איכות',
  'st.hz': 'רענון',
  'st.calls': 'קריאות ציור',
  'st.tris': 'משולשים',
  'st.res': 'גודל לעין',
  'st.layer': 'שכבה',
  'st.ms': 'ms',
  'st.hzunit': 'הרץ',

  'q.low': 'נמוכה',
  'q.medium': 'בינונית',
  'q.high': 'גבוהה',
};

const TABLES = { en: EN, he: HE };
const listeners = [];
let cur = 'en';

function browserLang() {
  const n = (navigator.languages && navigator.languages[0]) || navigator.language || '';
  return /^(he|iw)\b/i.test(n) ? 'he' : 'en';
}

function resolve(pref) {
  return pref === 'en' || pref === 'he' ? pref : browserLang();
}

export function t(key, vars) {
  let s = TABLES[cur][key];
  if (s === undefined) s = EN[key];
  if (s === undefined) return key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  return s;
}

export const lang = () => cur;
export const isRTL = () => cur === 'he';
export const dir = () => (cur === 'he' ? 'rtl' : 'ltr');
export const has = (key) => key in EN;

// fn(lang) runs after every language change (redraw canvas text, rebuild menus, ...)
export function onLang(fn) { listeners.push(fn); }

// Translate every element with data-i18n="key" under root (text only, never HTML).
export function applyDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const s = t(el.getAttribute('data-i18n'));
    if (el.textContent !== s) el.textContent = s;
  }
}

function apply() {
  const html = document.documentElement;
  html.lang = cur;
  html.classList.toggle('lang-he', cur === 'he');
  applyDom();
  for (const fn of listeners) {
    try { fn(cur); } catch (e) { console.error(e); }
  }
}

// l: 'en' | 'he' | 'auto'. persist = false changes the language for this visit only.
export function setLang(l, persist = true) {
  if (persist) {
    G.settings.lang = l === 'en' || l === 'he' ? l : 'auto';
    saveSettings(G.settings);
  }
  const next = resolve(l);
  if (next === cur && document.documentElement.lang === cur) return;
  cur = next;
  apply();
}

export function init() {
  const forced = G.params.get('lang');
  cur = resolve(forced === 'en' || forced === 'he' ? forced : G.settings.lang);
  apply();
  G.i18n = { t, lang, isRTL, dir, setLang, onLang, applyDom, has };
  return G.i18n;
}
