# VR upgrade plan (2026-12-04)

User choices: tower + sniper perches (walk on a perch, teleport between perches);
two-handed aim + real render-to-texture scope. Reload stays on a button (manual reload = optional setting).

## VR button map (gun hand = right unless "left-handed")

| Hand | Input | Action |
|------|-------|--------|
| Gun | trigger | fire |
| Gun | grip | reload |
| Gun | A | next weapon |
| Gun | B | cycle scope zoom (quality moved to settings) |
| Gun | stick left/right | turn (snap / smooth) |
| Gun | stick forward (hold, release) | aim teleport arc at a perch, release = jump |
| Off | grip near foregrip (<15 cm) | two-handed hold (rifle follows both hands) |
| Off | stick | walk on the current perch (head-relative) |
| Off | trigger | gadget aim/throw (only when not holding the foregrip); range: start challenge |
| Off | X | pick gadget (Arcade/Hardcore), else 72/90 Hz |
| Off | Y | Focus |
| Off | stick press | pause |

Desktop: T = next perch.

## Milestones
- M1 two-handed aim + VR scope (RT 512, render only when the eye is near the eyepiece, LAYER_VIEW hidden, reticle canvas)
- M2 smooth move (1.5 m/s, deadzone 0.2), perches + teleport, comfort vignette
- M3 haptics, robot hit flinch / death fall, dust + birds (instanced)
- M4 settings EN/HE: turn angle, move speed, vignette, move direction, height offset, haptics, manual reload, stats panel
- M5 manual reload gestures (default off)
