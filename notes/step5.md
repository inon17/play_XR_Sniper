# Step 5 plan: enemy robots, AI, waves, gadgets

Working notes for the build (kept in the project so they survive long sessions).

## Scope (decided)
- Navigation is 2D on the ground (y = 0). No stair climbing.
- Roof / perch enemies (marksmen) spawn already in place and never move.
- Blob shadows for medium/low quality: moved to step 8. On medium/low robots do not cast shadows.

## Build order (each part tested live in tab-3 before the next)
1. `src/robots.js` (instanced models, pose, walk cycle, death) + the single enemy hitable.
   Test: static robots at 100 / 250 / 400 m, T harness shots: head / torso / limb multipliers,
   heavy armor (sniper exception), kill -> score + feed + sound, death fall + despawn, 12x screenshot.
2. `src/nav.js` (2 m grid, A*, cover slots) + movement. Test: trooper reaches a slot, hidden from the eye.
3. Return fire: LOS (staggered), laser telegraph, burst. Test: player loses hp standing, none crouched.
4. `src/game.js` waves (`?mode=arcade`), missions, hardcore, game over.
5. `src/gadgets.js`: frag (G), EMP (E), decoy (V), Focus (F) + HUD gadget row.
6. Bench with 12 robots alive vs 2.9 ms baseline; `enemies.update` well under 1 ms.

## Rules
- One entry in `G.hitables` for all robots (loops the live list, sphere pre-test, then per-part OBB test).
- `enemies.update` runs after `ballistics.update`; part matrices computed once per frame, used for render + hits.
- All robot meshes and the laser lines: `frustumCulled = false`.
- Inside hit() / blast() callbacks use `segmentBlocked`, never `G.world.raycast` (shared result object).
- All AI timers use scaled `dt` (Focus slows enemies).
- Cover slots computed once at init (threat point = tower eye (0, 9.62, -0.85)).
- Range targets: check `G.range.setActive(false)` removes their colliders / hitables in combat modes.

## Robot types
| type      | hp  | speed | weapon                    | notes |
|-----------|-----|-------|---------------------------|-------|
| trooper   | 110 | 3.0   | burst 3 x 8 dmg           | cover -> peek -> laser 1.0 s -> burst |
| scout     | 80  | 6.5   | none, breach 18 dmg       | rushes to the perimeter (z ~ -32), blows up |
| heavy     | 300 | 1.8   | burst 4 x 14 dmg          | torso armor x0.5 (sniper x0.85), EMP strips armor 8 s |
| marksman  | 90  | 0     | single 30 dmg, accurate   | perch / roof edge, glint 1.8 s before the shot |
| commander | 180 | 2.6   | burst 3 x 8               | HVT, gold, stays far, escapes after 60 s |

Damage: head x bullet.data.head, torso x1, legs x bullet.data.limb. Points: trooper 100, scout 120,
heavy 250, marksman 200, commander 500, headshot kill +50 label HEADSHOT, non-kill hit 10.

## Awareness
- Wave starts with unalerted patrols (amber visor). Alerted = red visor.
- `heard(origin)`: every robot reacts after distance / 343 s + 0.4..0.9 s reaction.
- Bullet impact within 6 m, ally killed within 25 m, explosion within 40 m: alert.
- Spotting: LOS to the player raises awareness (faster when standing / closer).

## Enemy fire
- `G.ballistics.fire` owner 'enemy', speed 320 m/s, drag 0.0003, red tracer.
- Aim at the player's head/chest with drop + wind compensation, random offset radius
  R = (0.25 + dist * 0.0025) m (trooper), divided by 1.3 in hardcore; damage x1.5 hardcore.
- Suppressive fire at the last seen position for 1.5 s after LOS is lost.

## Gadgets (later)
- Frag: impact grenade, radius 7 m, 200 dmg. EMP: 15 m stun 5 s + armor off 8 s. Decoy: 10 s beacon.
- Thrown at 32 m/s; hold key = arc preview + landing ring, release = throw.
- Charges per wave: frag 3 (+1/wave, max 4), EMP 1 (max 2), decoy 2.
- Focus (F): needs a full meter, 6 s at timeScale 0.3, `G.audio.setSlowmo`; recharge ~1/30 s + kills.

## Waves (arcade / hardcore)
- total = 4 + 2n, max 12 alive; scouts and marksmen from wave 2, heavies from 3, commander every 4th.
- 8 s intermission: refill ammo and gadgets, new wind; wave clear bonus.
- Missions per wave: NO BREACH, HEADHUNTER, HVT, LONG SHOT, SPEED (via `G.hud.objective`).
- Hardcore: enemy accuracy x1.3, damage x1.5, no regen, score x1.5.
- Game over -> `G.score.finish()` + results message; Enter restarts until the step 6 menus exist.

## Test API to add
- `__game.spawn(type, x, z, opts)` and `__game.bots()` (state readout per robot).
