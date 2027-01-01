# Operation Iron Rail: project context

First-person stealth shooter in the browser. Mission: sneak into a coastal freight yard at dusk, disable the cameras at the security terminal, take the ignition codes from the dispatch desk, start the supply truck in the east bay. Optional: kill the north-tower sniper. 14 guards, map about 250 x 180 m.

Build plan and phase checklist: [PLAN.md](PLAN.md). Read it before picking up "next steps".

## Stack and commands
- Three.js 0.187, Rapier physics (`@dimforge/rapier3d-compat`), `postprocessing`, Vite 8, TypeScript. No framework, no backend.
- `npm run dev` (Vite dev server), `npm run build` (type-check with `tsc --noEmit`, then `vite build` to `dist/`), `npm run preview`.
- Live: https://iron-rail.vercel.app (Vercel project `iron-rail` on the mtalhastar account, deployed with `vercel deploy --prod --yes` from this folder; not yet linked to GitHub auto-deploys). Repo: https://github.com/mtalhastar/iron-rail (push over SSH).

## Layout
- `src/main.ts`: boot sequence (loading bar steps), wiring, the main loop. Exposes `window.__game = { player, ai, input, weapons, scene, rend, built, camera, world }` for debugging and tests.
- `src/core`: `input.ts` (keyboard/mouse; pointer lock on desktop, `lock()`/`unlock()` fake it on touch), `render.ts` (renderer, sky, sun, quality presets, shadow texel snapping), `physics.ts`, `audio.ts` (all sounds synthesized with WebAudio, no files), `noise.ts` (sound events guards can hear), `music.ts` (generative suspense score: drone, minor pad, echo pings; heartbeat pulse and ticking fade in with `setIntensity`, driven from main by threat/alarm), footsteps: `footsteps.ts` pre-renders heel/roll/toe steps per surface (gravel, hard, grass, wood, metal; walk/run, 6 variants) at DEPLOY; `audio.step`/`stepAt` pick the surface via `audio.surfaceAt` (= `makeSurfaceMap(level)` in levelBuilder) and pan guard steps relative to the player.
- `src/player/player.ts`: kinematic capsule controller with stand/crouch/prone, lean, jump, ladder climbing, stamina (sprint drains it; winded below 0.02 until 0.35).
- Immersion: `core/ambience.ts` (wind, sea, gulls, train horn, tank hum, guard radio chatter; positional), `core/body.ts` (breathing by exertion, hold-breath gasp, low-health heartbeat + muffle, blast deafness/ringing). All audio goes through `audio.out` -> `audio.muffle` low-pass -> destination; never connect to ctx.destination directly. Weapon sway/bob/aim drift + hold breath (RMB + Shift, still) live in `weaponSystem.ts`. HUD: visibility meter (`hud.update2`) and directional damage arcs (`hud.damage`, fed by `player.hurt(dmg, from)`).
- `src/weapons`: `defs.ts` (stats), `weaponSystem.ts` (hitscan, recoil, spread, reload, ADS, grenades, binoculars, HUD), `gunModels.ts` (guns built from curved side profiles, see below), `fx.ts`, `grenade.ts`, `targets.ts` (`Hittable` interface + practice dummies).
- Title screen: before the first DEPLOY, `main.ts` orbits the camera over the whole yard (`orbit()`), with letterbox bars (`body.intro`); DEPLOY blends the camera into the player's eyes (`swoop`), then shows HUD and gun. Clicking empty menu space only resumes once started.
- `index.html`: all HUD, menu (difficulty + graphics selectors, DEPLOY/RESUME), loading, win/death screens and their CSS. Element ids are used by the TS code; keep them.
- `src/ai`: `guard.ts` (state machine patrol/suspicious/combat/search/dead), `director.ts` (squad, alarm, shooting tokens, reinforcements), `perception.ts`, `nav.ts` (grid navmesh baked from physics), `camera.ts` (security cameras), `barks.ts` (guard voice lines via browser speech synthesis + subtitle; throttled: 5 s global gap, 12 s per guard, 42 m range), `characters.ts` (loads `public/models/soldier.glb`, a rigged Mixamo character; `guard.glb` overrides it if present).
- `src/world`: `levelBuilder.ts` builds everything from `public/level/iron-rail.json`; `batch.ts` merges static geometry per material (few draw calls); `props.ts` (all prop types); `textures.ts` (procedural canvas textures, no downloads); `pickups.ts` (army crates, ammo drops); `lighting.ts` (shadow zones halve detection speed).
- `src/mission/mission.ts`: objectives, markers, radio lines, map (M), win screen and rank.
- `src/ui/hud.ts`: per-frame HUD (compass, spread crosshair, health, stance) plus `setText/setHTML/setStyle`, which only touch the DOM when a value changed. Use them for anything updated every frame.
- `src/ui/touch.ts`: on-screen controls, active only when `(pointer: coarse)` matches. Buttons send synthetic `KeyboardEvent`s so every key handler works; stick holds WASD; drags add to `input.dx/dy`.
- `src/editor/editor.ts`: top-down level editor (F2, or `?edit`). "Test" saves to localStorage and reloads with `?local=1`.
- `tools/gen_level.py`: generator for the level JSON.

## Conventions
- soldier.glb already faces -Z, the guards' forward. Do NOT rotate the model by PI (that made guards show their backs while shooting).
- In `characters.ts` the Rig line must keep `this.group.add(model)`: losing it makes guards invisible while their AI still shoots (happened once).
- Guards with `posted` (sniper, or placed above y 0.5 on a tower) never walk: `goTo` only turns them. Otherwise they walk off towers in mid-air.
- `Guard.goTo` re-plans only on a new goal, a stale route, or a reset path (`path = []; arrived = false`); unreachable goals count as reached. Do not re-run A* every frame.
- Towers: `levelBuilder` adds a ladder on the face toward the yard centre (no collider, a `Ladder` volume with `spot`/`inward`/`top`), solid railings with a 1 m gap there. `Player` climbs while inside the volume facing it with W (S down, Space lets go), no gravity, snaps to the centre line, steps inward at the top.
- Mobile: USE is a single tap. Crates open on tap or by walking into them; terminals and the truck run to completion after one tap while you stay in reach (`Mission.autoUse`), because browsers cancel long presses. It glows when a prompt is up. Desktop keeps hold F.
- Guard cover (`director.ts pickCover`) only accepts points no further from the player than the guard: guards must not retreat while engaging.
- Difficulty lives in `ai/config.ts` (`DIFF` is mutated live by `setDifficulty`, saved in localStorage; `?diff=` still works). Graphics: `render.ts` presets low/medium/high plus `auto` (drops a preset under ~42 fps), saved in localStorage; pixel ratio capped per preset.
- You start with only the pistol. Other guns come from crates; downed guards drop a rifle (goes to slot 2 without auto-equipping).
- Dense one-line-heavy style; keep new code consistent with it.
- Static level geometry goes through `Batch` (merged per material). Do not add per-object meshes for static props.
- Guns, soldiers and dummies must not look like boxes: use `gunModels.ts` helpers (`slab` = rounded outline extruded with bevel, `tube`, `ridged` lathe). Every gun points down -Z, bore on y = 0, `userData.muzzleU` = muzzle distance.
- Ground layers in the level JSON are flat planes a few mm apart. `levelBuilder.ts` gives each its own height (rank x 1.5 mm) and polygon offset; keep that when adding ground patches or they z-fight (flicker).
- Desktop uses `logarithmicDepthBuffer`; touch devices do not (too slow on mobile GPUs) and rely on the polygon offsets.
- Aiming: every gun's sight line is `GLB_WEAPON_SPECS[id].sight.y` in `gunModels.ts` (measured from the GLB, holder metres); `buildSights` fits iron / ring / reflex sights on it and `aimPos` centres it on the camera. Never tune `aimPos` by eye. Reflex dots are drawn on the true aim axis (`aimDot`). `flip: true` overrides the muzzle auto-detector (needed for sniper.glb).
- The AKM and Dragunov (player and guards) are built in `weapons/sculpted.ts` in real metres, not from GLBs; `attachSculpt` in `gunModels.ts` wires them up. Keep bevels under 6 mm on parts with holes or the cutouts fill in.
- Floors: collision is y = 0 everywhere. Never lay a visible slab across a whole building (a 28 cm one hid prone players, boots and bodies). `Player.update` clamps the feet to the floor because Rapier's controller creeps downward while crawling.
- `ragdoll.ts` `relax()` rolls the trunk flat and eases limbs into a random sprawl; without it bodies settle as crumpled balls.
- Smoothness: `rend.warm()` draws every hidden object once at load so no shader is built mid-fight. Anything created only during play (grenades, drops) must be listed in a `warmMeshes()`. Use the frame time passed to the animation loop, never `performance.now()`, and ease bob/sway amounts instead of switching them.
- Suppressed guns set `suppressed` in `defs.ts` (sound, flash, impact noise); `noise` is still the guard hearing radius.
- Alarm: `DIFF.squads` caps barracks squads for the whole mission. Breaking any box stops a live alarm (20 s before it can be raised again); all cameras or all boxes down = `reinforcementsCut`; all boxes = `alarmDisabled`. The timed END-hack waves in `mission.ts` are separate and finite.
- Guards move and animate every frame at any distance. Only perception is throttled when far (`senseT`); throttling `Guard.update` itself makes them stutter.
- `core/atmosphere.ts` overrides three's fog chunks (height haze + sun glow), caps sky HDR (`tameSky`), and holds ground detail and grass. `envMapIntensity` only works on materials with their own `envMap`. High/Ultra add N8AO (about 3 ms at 720p on Apple GPU).
- Scope rules from the plan: models < 20k tris, 1K to 2K textures, CC0 assets preferred. Extras go to a "Mission 2" list rather than this mission.

## Testing without a GPU
Headless Chromium works with `--use-angle=swiftshader --enable-unsafe-swiftshader` (Playwright with a cached `chromium_headless_shell`). Pointer lock is unavailable there: hide `#menu`, set `__game.input.locked = true` to run the player and weapons, or leave it false and move `__game.camera` by hand for still shots (AI only updates while locked). Mobile emulation (`isMobile`, `hasTouch`) turns on the touch controls. Swiftshader's depth buffer is more precise than real GPUs, so z-fighting does not reproduce there; check flicker on real hardware.

## Controls (desktop)
WASD, Shift sprint, C crouch, Z prone, Space jump, Q/E lean, LMB fire, RMB aim, R reload, 1-4 / numpad / mouse wheel weapons, hold G grenade, F or click to open crates, B binoculars, M map, O graphics quality, F3 fps counter, F2 editor, V AI debug paths, K disable cameras (dev builds only), Esc pause.

## Status
See PLAN.md. Open items: AI tuning (needs play-testing), real audio samples (sounds are synthesized), biggest download is rapier-compat with inlined wasm (~4.3 MB, 1.7 MB gzip) - switching to non-compat `@dimforge/rapier3d` + a wasm plugin would cut it; soldier.glb (2.1 MB) could be meshopt/webp-compressed with gltf-transform (MeshoptDecoder in the loader). vite.config splits three/rapier into their own cached chunks; vercel.json sets cache headers.
