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
