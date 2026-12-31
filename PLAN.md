# Operation Iron Rail: build plan

Source: Claude Docs "Stealth Shooter Build Plan (Three.js)". Original mission: sneak into a coastal freight yard at dusk, disable 3 cameras, take ignition codes, steal the truck. 14 guards. ~250x180 m map.

Stack: Three.js, Rapier (rapier3d-compat), Vite + TS, later three-pathfinding, postprocessing, Howler. Host: Vercel.

## Phases
- [x] 1. Core feel: walk, sprint, crouch, prone, jump, lean, pointer lock, Rapier collisions, test level (src/player, src/world/testLevel.ts)
- [x] 2. Weapons: suppressed pistol + rifle (hitscan, recoil, spread, reload), frag grenades, binoculars, muzzle flash, sounds. Guns are curved profile models (src/weapons/gunModels.ts), not boxes
- [x] 3. Enemy AI (src/ai): perception (cone, raycast, detection meter, hearing), state machine (patrol/suspicious/combat/search/dead), navmesh, cover, squad sharing, cameras
- [x] 4. Freight yard from public/level/iron-rail.json, navmesh bake, dusk lighting, post effects, dev top-down editor
- [x] 5. Mission + UI (core: objectives, markers, map, terminal, codes, truck, end screen): objectives, camera terminal, codes, truck start, HUD, map (M), end screen with rank
- [ ] 6. Polish: touch controls, quality presets, loading screen, AI tuning, deploy to Vercel
  - [x] touch controls (src/ui/touch.ts: stick, drag-to-look, buttons, pause; auto on coarse-pointer devices)
  - [x] quality presets (O key, plus a Graphics button on the menu for touch)
  - [x] loading screen with progress bar
  - [x] ground flicker fix: log depth buffer (desktop), one height + polygon offset per ground layer, shadow map texel snapping, max anisotropy
  - [ ] AI tuning (needs real play-testing)
  - [ ] deploy to Vercel

## Planned structure
src/core (input, physics, loop) · src/player · src/weapons · src/ai · src/world · src/mission · src/ui · public/level · public/models · public/audio

## Rules
Models < 20k tris, 1K-2K textures, CC0 assets preferred. Scope locked to this doc; extras go to a Mission 2 list.

## Improvement plan (2027-01)

### Phase A: feel and fairness (done)
- [x] Real sight picture per gun: tritium irons (Glock, Deagle), reflex dot (MP5, AKM), ghost ring (SPAS), scope (Dragunov)
- [x] Suppressed sniper: quiet report, 18 m noise radius (was 112 m); model no longer held backwards
- [x] Finite reinforcements (1 / 2 / 4 squads by difficulty); breaking boxes or cameras shuts them off
- [x] Distant guards move smoothly
- [x] Graphics pass: ambient occlusion, height haze, softer light, new ground / metal / rust, hills, grass

### Phase B: smarter, fairer challenge
- [ ] Guards investigate in pairs and call out what they saw; missed radio check-ins raise suspicion
- [ ] Alert levels (calm, suspicious, searching, alarm) shown on the HUD, with patrol routes changing per level
- [ ] Bullet drop and travel time for the sniper beyond 120 m, with scope range marks that match
- [ ] Fuse box that cuts power to lights, cameras and searchlights in one zone, but sends a guard to fix it
- [ ] Pick a loadout before DEPLOY; ammo scarce enough that the suppressed sniper is a choice, not the answer to everything

### Phase C: immersion
- [ ] Recorded CC0 gun, footstep and ambience samples (all sound is synthesised today): biggest single gain
- [ ] Hit reactions by body part and more guard animations (reload, crouch in cover, smoke, talk)
- [ ] Weather and time of day: rain or night, which also change visibility and hearing
- [ ] Muzzle smoke, surface-specific impact effects and decals

### Phase D: graphics
- [ ] Scanned CC0 PBR textures (Poly Haven / ambientCG) for ground, brick, metal, concrete
- [ ] Baked light probes for interiors; light shafts through doors and skylights
- [ ] Modelled containers, trucks and buildings to replace box-built props
- [ ] Two or three guard uniforms and faces

### Phase E: replay value
- [ ] Mission 2 (night, rain), silent-run and no-kill challenges, per-difficulty leaderboard
