# DUNEWATCH

A WebXR sniper game in the browser: you hold a desert watchtower against waves of robots.
Plays on a desktop (mouse + keyboard) and in VR (tuned for Meta Quest 3 / 3S, built-in Meta Quest Browser).
English and Hebrew (switch with the language button, top right). No build step: plain ES modules, three.js 0.170 from a CDN
(jsdelivr), so the PC or headset needs internet access to load the game.

## Modes

| Mode | What it is |
|------|------------|
| Training range | Steel plates, moving and pop-up targets. Free practice, or a 2-minute challenge. |
| Arcade | Endless robot waves, health regenerates, a bonus mission each wave. Gadgets and Focus. |
| Hardcore | No health regeneration, less ammo and fewer gadgets, harder hits. Every point is worth ×1.5. |

Best scores and settings are saved in the browser (localStorage).

## Controls

**Desktop**

| Key | Action |
|-----|--------|
| Mouse / left button | Aim / fire (click the view first to lock the mouse) |
| Right button | Scope (Z cycles zoom, wheel zooms) |
| Shift (hold) | Hold breath: steadier scope |
| R / 1 2 3 / Q | Reload / pick weapon / last weapon |
| WASD, C | Move on the deck, crouch |
| G / E / V (hold, release) | Frag grenade / EMP / decoy: hold to see the throw arc, release to throw |
| F | Focus: slow motion for 6 s, recharges in 45 s |
| T | Jump to the next sniper perch (tower, bunker, scaffold, booth roof) |
| P or Esc | Pause. Enter resumes / restarts after game over |
| Enter (training range) | Start the scored 2-minute challenge |

**VR** (gun in the right hand; "left-handed" in settings swaps it)

| Button | Action |
|--------|--------|
| Right trigger / grip / A | Fire / reload / next weapon |
| Right B | Scope zoom (2× / 6× / 12×). Bring the scope to your eye to see the magnified picture |
| Left grip near the rifle's handguard | Hold the rifle with both hands: much steadier aim. Let go of the grip to release |
| Right stick left / right | Turn (snap or smooth, angle and speed in settings) |
| Right stick forward (hold, point, let go) | Jump to another sniper perch: an arc shows where you land |
| Left stick | Walk around on the current perch (speed, direction and comfort vignette in settings) |
| Left trigger (hold, release) | Aim the selected gadget from the left hand, release to throw. In the range: start the challenge |
| Left X | Pick gadget (while playing Arcade / Hardcore). Otherwise: switch 72 / 90 Hz |
| Left Y | Focus (Arcade / Hardcore). Otherwise: show / hide the performance panel |
| Left stick press | Pause. Menus: stick up / down chooses, trigger selects; in Settings stick left / right changes a value |

The controllers vibrate on shots, hits, kills, reloads and when you are hit (strength in settings).
VR settings (in the headset: main menu or pause > Settings): snap turn on / off, snap angle, smooth turn speed,
walking speed, walk towards head or controller, comfort vignette, eye height (+ when playing seated), vibration,
left-handed, volume.

## Run it

### On this Windows PC (quick test)

```powershell
pwsh -File tools\serve-local.ps1
```

Open http://localhost:8765/ . Only this PC can reach it. Ctrl+C stops it.

### On the Linux home server, for the Quest headset

WebXR only runs on a secure page (https), so the headset needs the HTTPS server. It is stdlib Python 3.8+ and
openssl and serves only `index.html` and `src/`. It writes only inside the project folder (`.certs/` for the
self-signed certificate, `logs/`); it does not touch system settings or the firewall (it only prints hints).

1. Copy the folder to the server (for example `/opt/dunewatch`).
2. Dry run first, then the real run:

   ```bash
   cd /opt/dunewatch
   bash tools/serve-lan.sh --dry-run
   bash tools/serve-lan.sh            # creates .certs/ once, then serves https://<server-ip>:8443/
   ```

3. On the Quest open the `https://<server-ip>:8443/` address it prints. The certificate is self-signed, so the
   first visit shows a warning: Advanced > Proceed. Then tap ENTER VR.
4. Optional, to run it as a service that starts on boot: see the steps at the top of `tools/dunewatch.service`
   (replace `USER` and the path first; rollback steps are in the same file).

If the headset cannot connect and the firewall is on, the script prints the exact LAN-only allow rule and how to
remove it. Logs: `logs/server.log`, `logs/client.log` (the game posts short VR performance notes there).

## Test hooks

In the browser console: `__game.info()`, `__game.step(n, dt)`, `__game.bench()`, `__game.xr.simEnter()` /
`fakePad('left')` (drive the VR code without a headset), `?mode=arcade` in the URL starts a mode directly.

## Files

- `index.html`: page, boot screen, import map
- `src/main.js`: renderer, the per-frame system order, test hooks
- `src/game.js`: modes, waves, missions, pause / game over. `src/menu.js`: menus (desktop + VR panel), VR strip HUD
- `src/gadgets.js`: grenades, EMP, decoy, Focus. `src/weapons.js`, `src/ballistics.js`, `src/scope.js`: shooting
- `src/robots.js`, `src/nav.js`: enemies. `src/range.js`, `src/rangebuild.js`: training range
- `src/xr.js`: VR session, controllers, turning, two-hand hold, stats panel. `src/vrscope.js`: magnified VR scope.
  `src/perches.js`: sniper perches, VR walking and jumping, comfort vignette. `src/birds.js`: birds.
- `src/hud.js`: desktop HUD. `src/i18n.js`: all texts (EN / HE)
- `tools/`: `serve-local.ps1` (Windows), `serve-lan.sh` + `serve-lan.py` (Linux HTTPS), `dunewatch.service` (systemd), `update-server.ps1` (one-command update from Windows: bundle + scp + git pull + start)

---

## בקצרה בעברית

- **להריץ על המחשב:** `pwsh -File tools\serve-local.ps1` ואז לפתוח http://localhost:8765/
- **להריץ בשביל ה-Quest:** להעתיק את התיקייה לשרת הלינוקס, להריץ `bash tools/serve-lan.sh --dry-run` ואחר כך בלי
  `--dry-run`, ולפתוח ב-Quest את כתובת ה-https שהסקריפט מציג (באזהרת התעודה: Advanced > Proceed).
- **שליטה ב-VR:** הדק ימני יורה, אחיזה טוענת, A נשק הבא, B זום בכוונת, סטיק ימני מסובב, סטיק ימני קדימה (להחזיק,
  לכוון, לשחרר) = קפיצה לעמדת צלפים אחרת. יד שמאל: אחיזה ליד קנה הרובה = החזקה בשתי ידיים (כיוון יציב), סטיק שמאלי =
  הליכה, החזקת הדק = כיוון גאדג'ט ושחרור = זריקה, X בוחר גאדג'ט, Y = פוקוס (הילוך איטי), לחיצה על הסטיק = השהיה.
- **הגדרות VR בתוך המשקפת:** תפריט ראשי או השהיה > הגדרות: זווית ומהירות סיבוב, מהירות וכיוון הליכה, מסגרת נוחות,
  גובה עיניים (לשחק בישיבה), עוצמת רטט, יד שמאל, עוצמת קול.
- **שפה:** כפתור השפה בפינה הימנית העליונה, או בהגדרות.
