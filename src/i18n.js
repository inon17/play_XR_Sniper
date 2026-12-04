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
  'vr.controls2': '{b}: scope zoom · {x}: 72/90 Hz · {y}: hide this panel',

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

  'lbl.headshot': 'HEADSHOT',
  'lbl.blastkill': 'BLAST KILL',
  'lbl.kill.trooper': 'TROOPER DOWN',
  'lbl.kill.scout': 'SCOUT DOWN',
  'lbl.kill.heavy': 'HEAVY DOWN',
  'lbl.kill.marksman': 'MARKSMAN DOWN',
  'lbl.kill.commander': 'COMMANDER DOWN',
  'feed.breach': 'Scout breached the wire!',
  'feed.escaping': 'The commander is retreating!',
  'feed.escaped': 'The commander escaped',

  'u.m': 'M',
  'mode.range': 'TRAINING RANGE',
  'mode.arcade': 'ARCADE',
  'mode.hardcore': 'HARDCORE',
  'mode.range.desc': 'Steel plates, moving and pop-up targets. Free practice or a 2-minute challenge.',
  'mode.arcade.desc': 'Endless robot waves. Health regenerates. One bonus mission per wave.',
  'mode.hardcore.desc': 'No health regeneration, less ammo, harder hits. Every point is worth x1.5.',

  'menu.best': 'Best {n}',
  'menu.settings': 'Settings',
  'menu.restart': 'Play again',
  'menu.main': 'Main menu',
  'menu.back': 'Back',
  'help.title': 'Controls',
  'help.desktop': '[Mouse] aim · [LMB] fire · [RMB] scope · [Wheel] zoom · [Shift] hold breath · [R] reload · [1] [2] [3] weapons · [WASD] move · [T] next sniper perch · [C] crouch · [P] pause',
  'help.gadgets': '[G] frag grenade · [E] EMP · [V] decoy (hold to aim, release to throw) · [F] Focus slow motion',
  'help.vr': 'VR: trigger fires, grip reloads, A next weapon, B scope zoom, right stick left/right turns. Push the right stick forward, point at a sniper perch and let go to jump there; the left stick walks. Hold the rifle with both hands: press the left grip near the handguard (steadier aim). Bring your eye close to the scope to look through it. Left hand: hold trigger to aim a gadget and release to throw, X picks the gadget, Y = Focus, stick press pauses. In the range, left trigger starts the challenge.',
  'pause.title': 'PAUSED',
  'pause.resume': 'Resume',
  'res.title': 'GAME OVER',
  'res.newbest': 'NEW BEST!',
  'res.wave': 'Wave',
  'res.kills': 'Kills',
  'res.accuracy': 'Accuracy',
  'res.heads': 'Headshots',
  'res.longest': 'Longest hit',
  'res.chain': 'Best combo',
  'set.lang': 'Language',
  'set.auto': 'Automatic',
  'set.quality': 'Graphics quality',
  'set.volume': 'Volume',
  'set.sens': 'Mouse sensitivity',
  'set.fov': 'Field of view',
  'set.invertY': 'Invert mouse up/down',
  'set.scopeToggle': 'Scope: click to toggle (instead of hold)',
  'set.showFps': 'Show frame rate',
  'set.leftHanded': 'VR: rifle in the left hand',
  'set.snapTurn': 'VR: snap turn with the thumbstick',
  'set.snapAngle': 'VR: snap turn angle',
  'set.turnSpeed': 'VR: smooth turn speed',
  'set.moveSpeed': 'VR: walking speed',
  'set.moveDir': 'VR: walk towards',
  'set.dir.head': 'Where I look',
  'set.dir.hand': 'Where the controller points',
  'set.vignette': 'VR: comfort vignette while moving',
  'set.height': 'VR: eye height (+ when seated)',
  'set.haptics': 'VR: controller vibration',
  'set.on': 'On',
  'set.off': 'Off',
  'set.vrhead': 'Virtual reality (VR)',
  'vr.sethint': 'Stick up/down: choose  ·  stick left/right or trigger: change',
  'vr.menuhint': 'Thumbstick: choose · Trigger: select',

  'wave.title': 'WAVE {n}',
  'wave.clear': 'WAVE {n} CLEARED',
  'wave.next': 'Ammo and gadgets refilled · next wave in {s} s',
  'mis.label': 'Bonus mission',
  'mis.hvt': 'A commander is coming: take him down before he escapes',
  'mis.headhunter': 'Headhunter: {need} headshot kills',
  'mis.longshot': 'Long shot: a kill from 300 m or more',
  'mis.nobreach': 'Hold the wire: no scout may reach the tower',
  'mis.short.hvt': 'Commander',
  'mis.short.headhunter': 'Headhunter',
  'mis.short.longshot': 'Long shot',
  'mis.short.nobreach': 'Hold the wire',
  'mis.done': 'MISSION: {name}',
  'mis.failed': 'Mission failed: {name}',
  'lbl.waveclear': 'WAVE {n} CLEARED',
  'obj.ready': 'Get ready · {s}',
  'obj.break': 'Next wave in {s}',
  'obj.wave': 'Wave {n} · {left} left',
  'obj.getready': 'GET READY',
  'hint.combat': 'Robots come from the desert. [RMB] scope · [Shift] hold breath · [R] reload · [G] frag · [E] EMP · [V] decoy · [F] Focus · [P] pause',

  'lbl.hit': 'HIT',
  'lbl.longshot': 'LONG SHOT',
  'lbl.armor': 'ARMOR',
  'lbl.pierced': 'PIERCED',
  'lbl.bullseye': 'BULLSEYE',
  'lbl.mover': 'MOVER',
  'lbl.quick': 'QUICK',
  'lbl.quickhead': 'QUICK HEADSHOT',
  'lbl.targetdown': 'TARGET DOWN',
  'rng.free': 'FREE PRACTICE · ENTER: 2-MIN CHALLENGE',
  'rng.free.vr': 'FREE PRACTICE · LEFT TRIGGER: 2-MIN CHALLENGE',
  'rng.armorhint': 'Armor plate: only the [1] LR-9 can pierce it',
  'rng.go': 'GO!',
  'rng.go.sub': 'Two minutes · every hit counts',
  'rng.timeup': "TIME'S UP",
  'rng.result': 'Score {score} · Accuracy {acc}% · Best {best}',
  'rng.hits': 'HITS {h} / {s}',
  'rng.bulls': 'BULLSEYES {b} · HEADSHOTS {h}',
  'rng.longest': 'LONGEST {d} M',
  'rng.starts': 'Challenge starts',
  'rng.challenge': 'CHALLENGE {t}',
  'rng.intro': 'Steel plates on your left · moving and pop-up targets on your right',
  'rng.hint': '[RMB] scope · [Wheel] zoom · [Shift] hold breath · [R] reload · [1] [2] [3] weapons · [Enter] 2-min challenge',
  'sc.gasp': 'Out of breath',
  'sc.hold': 'Steady…',
  'sc.breath': 'Shift · hold breath',
  'hud.focus': 'Focus',
  'hud.health': 'Health',
  'hud.on': 'ON',
  'gad.frag': 'Frag',
  'gad.emp': 'EMP',
  'gad.decoy': 'Decoy',
  'gad.none': 'No {g} left',
  'gad.empHit': 'EMP: {n} robots stunned',
  'gad.decoyOn': 'Decoy active: robots shoot at it for 10 s',
  'kind.bolt': 'BOLT',
  'kind.semi': 'SEMI',
  'kind.auto': 'AUTO',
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
  'vr.controls2': '{b}: זום כוונת · {x}: 72/90 הרץ · {y}: הסתרת הלוח',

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

  'lbl.headshot': 'פגיעה בראש',
  'lbl.blastkill': 'חיסול בפיצוץ',
  'lbl.kill.trooper': 'חייל הושמד',
  'lbl.kill.scout': 'סייר הושמד',
  'lbl.kill.heavy': 'כבד הושמד',
  'lbl.kill.marksman': 'צלף הושמד',
  'lbl.kill.commander': 'מפקד הושמד',
  'feed.breach': 'סייר פרץ את הגדר!',
  'feed.escaping': 'המפקד נסוג!',
  'feed.escaped': 'המפקד ברח',

  'u.m': 'מ׳',
  'mode.range': 'מטווח אימונים',
  'mode.arcade': 'ארקייד',
  'mode.hardcore': 'הארדקור',
  'mode.range.desc': 'לוחות פלדה, מטרות נעות וקופצות. אימון חופשי או אתגר של שתי דקות.',
  'mode.arcade.desc': 'גלים של רובוטים בלי סוף. הבריאות מתמלאת. משימת בונוס בכל גל.',
  'mode.hardcore.desc': 'הבריאות לא מתמלאת, פחות תחמושת, פגיעות קשות יותר. כל נקודה שווה פי 1.5.',

  'menu.best': 'שיא {n}',
  'menu.settings': 'הגדרות',
  'menu.restart': 'שחק שוב',
  'menu.main': 'תפריט ראשי',
  'menu.back': 'חזרה',
  'help.title': 'שליטה',
  'help.desktop': '[עכבר] כיוון · [לחצן שמאלי] ירי · [לחצן ימני] כוונת · [גלגלת] זום · [Shift] עצירת נשימה · [R] טעינה · [1] [2] [3] נשקים · [WASD] תזוזה · [T] עמדת הצלפים הבאה · [C] כריעה · [P] השהיה',
  'help.gadgets': '[G] רימון · [E] EMP · [V] פיתיון (החזיקו לכיוון, שחררו לזריקה) · [F] פוקוס - הילוך איטי',
  'help.vr': 'VR: הדק יורה, אחיזה טוענת, A נשק הבא, B זום בכוונת, הסטיק הימני ימינה/שמאלה מסובב. דוחפים את הסטיק הימני קדימה, מכוונים לעמדת צלפים ומשחררים כדי לקפוץ אליה; הסטיק השמאלי הולך. אחיזה בשתי ידיים: לוחצים על האחיזה השמאלית ליד מגן היד של הרובה (כיוון יציב יותר). מקרבים את העין לכוונת כדי להסתכל דרכה. יד שמאל: החזיקו הדק לכיוון גאדג\'ט ושחררו לזריקה, X בוחר גאדג\'ט, Y = פוקוס, לחיצה על הסטיק משהה. במטווח, ההדק השמאלי מתחיל את האתגר.',
  'pause.title': 'מושהה',
  'pause.resume': 'המשך',
  'res.title': 'המשחק נגמר',
  'res.newbest': 'שיא חדש!',
  'res.wave': 'גל',
  'res.kills': 'חיסולים',
  'res.accuracy': 'דיוק',
  'res.heads': 'פגיעות ראש',
  'res.longest': 'הפגיעה הרחוקה',
  'res.chain': 'רצף שיא',
  'set.lang': 'שפה',
  'set.auto': 'אוטומטי',
  'set.quality': 'איכות גרפיקה',
  'set.volume': 'עוצמת קול',
  'set.sens': 'רגישות עכבר',
  'set.fov': 'שדה ראייה',
  'set.invertY': 'היפוך עכבר למעלה/למטה',
  'set.scopeToggle': 'כוונת: לחיצה מפעילה ומכבה (במקום החזקה)',
  'set.showFps': 'הצגת קצב פריימים',
  'set.leftHanded': 'VR: הרובה ביד שמאל',
  'set.snapTurn': 'VR: סיבוב בקפיצות עם הסטיק',
  'set.snapAngle': 'VR: זווית סיבוב בקפיצה',
  'set.turnSpeed': 'VR: מהירות סיבוב רציף',
  'set.moveSpeed': 'VR: מהירות הליכה',
  'set.moveDir': 'VR: כיוון ההליכה',
  'set.dir.head': 'לכיוון המבט',
  'set.dir.hand': 'לכיוון השלט',
  'set.vignette': 'VR: מסגרת נוחות (שוליים כהים בתנועה)',
  'set.height': 'VR: גובה עיניים (+ בישיבה)',
  'set.haptics': 'VR: רטט בשלטים',
  'set.on': 'פעיל',
  'set.off': 'כבוי',
  'set.vrhead': 'מציאות מדומה (VR)',
  'vr.sethint': 'סטיק למעלה/למטה: בחירה  ·  סטיק ימינה/שמאלה או הדק: שינוי',
  'vr.menuhint': 'סטיק: בחירה · הדק: אישור',

  'wave.title': 'גל {n}',
  'wave.clear': 'גל {n} הושמד',
  'wave.next': 'תחמושת וציוד מולאו · הגל הבא בעוד {s} שניות',
  'mis.label': 'משימת בונוס',
  'mis.hvt': 'מפקד בדרך: חסלו אותו לפני שהוא בורח',
  'mis.headhunter': 'צייד ראשים: {need} חיסולים בפגיעת ראש',
  'mis.longshot': 'ירייה רחוקה: חיסול ממרחק 300 מ׳ ויותר',
  'mis.nobreach': 'החזיקו את הגדר: אף סייר לא מגיע למגדל',
  'mis.short.hvt': 'מפקד',
  'mis.short.headhunter': 'צייד ראשים',
  'mis.short.longshot': 'ירייה רחוקה',
  'mis.short.nobreach': 'החזיקו את הגדר',
  'mis.done': 'משימה: {name}',
  'mis.failed': 'המשימה נכשלה: {name}',
  'lbl.waveclear': 'גל {n} הושמד',
  'obj.ready': 'היכונו · {s}',
  'obj.break': 'הגל הבא בעוד {s}',
  'obj.wave': 'גל {n} · נשארו {left}',
  'obj.getready': 'היכונו',
  'hint.combat': 'הרובוטים מגיעים מהמדבר. [לחצן ימני] כוונת · [Shift] עצירת נשימה · [R] טעינה · [G] רימון · [E] EMP · [V] פיתיון · [F] פוקוס · [P] השהיה',

  'lbl.hit': 'פגיעה',
  'lbl.longshot': 'ירייה רחוקה',
  'lbl.armor': 'שריון',
  'lbl.pierced': 'חדירה',
  'lbl.bullseye': 'בול',
  'lbl.mover': 'מטרה נעה',
  'lbl.quick': 'מהיר',
  'lbl.quickhead': 'פגיעת ראש מהירה',
  'lbl.targetdown': 'מטרה נפלה',
  'rng.free': 'אימון חופשי · ENTER: אתגר של 2 דקות',
  'rng.free.vr': 'אימון חופשי · הדק שמאלי: אתגר של 2 דקות',
  'rng.armorhint': 'לוח שריון: רק ה-LR-9 ([1]) חודר אותו',
  'rng.go': 'קדימה!',
  'rng.go.sub': 'שתי דקות · כל פגיעה נספרת',
  'rng.timeup': 'הזמן נגמר',
  'rng.result': 'ניקוד {score} · דיוק {acc}% · שיא {best}',
  'rng.hits': 'פגיעות {h} / {s}',
  'rng.bulls': 'בולים {b} · פגיעות ראש {h}',
  'rng.longest': 'הכי רחוק {d} מ׳',
  'rng.starts': 'האתגר מתחיל',
  'rng.challenge': 'אתגר {t}',
  'rng.intro': 'לוחות פלדה משמאל · מטרות נעות וקופצות מימין',
  'rng.hint': '[לחצן ימני] כוונת · [גלגלת] זום · [Shift] עצירת נשימה · [R] טעינה · [1] [2] [3] נשקים · [Enter] אתגר 2 דקות',
  'sc.gasp': 'חסר אוויר',
  'sc.hold': 'יציב…',
  'sc.breath': 'Shift · עצירת נשימה',
  'hud.focus': 'פוקוס',
  'hud.health': 'בריאות',
  'hud.on': 'פעיל',
  'gad.frag': 'רימון',
  'gad.emp': 'EMP',
  'gad.decoy': 'פיתיון',
  'gad.none': 'לא נשאר {g}',
  'gad.empHit': 'EMP: {n} רובוטים משותקים',
  'gad.decoyOn': 'פיתיון פעיל: הרובוטים יורים עליו 10 שניות',
  'kind.bolt': 'בריח',
  'kind.semi': 'חצי-אוטו',
  'kind.auto': 'אוטומטי',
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
