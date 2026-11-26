import * as THREE from 'three';
import { createPhysics } from './core/physics';
import { Input } from './core/input';
import { Renderer } from './core/render';
import { Player } from './player/player';
import { WeaponSystem } from './weapons/weaponSystem';
import { Dummy, type Hittable } from './weapons/targets';
import { NavGrid } from './ai/nav';
import { AIDirector } from './ai/director';
import { Pickups } from './world/pickups';
import { buildLevel, makeSurfaceMap, type LevelDef } from './world/levelBuilder';
import { Editor } from './editor/editor';
import { loadAssets } from './ai/characters';
import { Mission } from './mission/mission';
import { setupTouch } from './ui/touch';
import { music } from './core/music';
import { Ambience } from './core/ambience';
import { BodySounds } from './core/body';
import { lightLevel } from './world/lighting';
import { barks } from './ai/barks';
import { audio } from './core/audio';
import { Hud, setStyle, setText } from './ui/hud';
import { difficulty, setDifficulty, type Difficulty } from './ai/config';

async function boot() {
  const status = document.getElementById('loading')!;
  const bar = document.querySelector('#loadbar i') as HTMLElement, label = document.getElementById('loadtext')!; let step = 0;
  const say = (t: string) => { label.textContent = t; bar.style.width = `${Math.round((step++ / 6) * 100)}%`; return new Promise(r => setTimeout(r, 16)); };
  // start the slow downloads/decoding together instead of one after another
  const physicsP = createPhysics(), assetsP = loadAssets();
  await say('Loading level…');
  const local = new URLSearchParams(location.search).has('local') && localStorage.ironRailLevel;
  const level: LevelDef = local ? JSON.parse(localStorage.ironRailLevel) : await (await fetch('/level/iron-rail.json')).json();
  const rend = new Renderer();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.08, 3500);
  rend.setup(scene, camera);
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

  await say('Loading soldiers and weapons…'); await assetsP;
  await say('Starting physics…');
  const world = await physicsP;
  await say('Building the yard…');
  const built = buildLevel(level, scene, world);

  const input = new Input(rend.gl.domElement);
  const player = new Player(world, camera);
  player.teleport(level.spawn.x, level.spawn.y ?? 1.5, level.spawn.z); player.yaw = level.spawn.yaw; player.ladders = built.ladders;
  const registry = new Map<number, Hittable>();
  const dummies = (level.dummies ?? []).map(([x, z]) => new Dummy(scene, world, x, z, registry));
  const weapons = new WeaponSystem(scene, world, camera, player, registry);
  const pickups = new Pickups(scene, world, camera, weapons);
  for (const c of level.crates) pickups.addCrate(c.x, c.z, { weapon: c.weapon, rounds: c.rounds, grenades: c.grenades, label: c.label }, c.rot ?? 0);

  await say('Baking navigation…');
  world.step();
  const bd = level.bounds, nav = new NavGrid(world, bd.minX + 12, bd.minZ + 5, bd.maxX - 12, bd.maxZ - 5, 1, player.col);
  const ai = new AIDirector(scene, world, player, nav, registry);
  for (const g of level.guards) ai.addGuard({ ...g, role: g.role ?? 'guard' });
  for (const c of level.cameras) ai.addCamera(c.x, c.y, c.z, c.yaw);
  ai.reinforcementSpawns = level.reinforcements;
  ai.onGuardDeath = g => pickups.drop(g.pos, 30);
  const mission = new Mission(scene, camera, player, ai, weapons, level, built.terminals);
  player.hurt = (d, from) => { player.health = Math.max(0, player.health - d); vigT = 0.5; if (from) hud.damage(from); player.pitch += 0.01 + Math.random() * 0.012; player.yaw += (Math.random() - 0.5) * 0.02; };

  const menu = document.getElementById('menu')!, vig = document.getElementById('vig')!, hudEl = document.getElementById('hud')!;
  const alarmEl = document.getElementById('alarm')!, detect = document.getElementById('detect')!, deadEl = document.getElementById('dead')!;
  const fpsEl = document.getElementById('fps')!, toastEl = document.getElementById('toast')!, hud = new Hud();
  let ambience: Ambience | undefined, body: BodySounds | undefined;
  let vigT = 0, started = false, toastT: ReturnType<typeof setTimeout> | undefined;
  const toast = (msg: string) => { toastEl.textContent = msg; toastEl.style.opacity = '1'; clearTimeout(toastT); toastT = setTimeout(() => (toastEl.style.opacity = '0'), 2600); };

  // ---- menu: start / resume, difficulty and graphics
  const start = () => { if (performance.now() - input.unlockedAt > 400) input.lock(); };
  document.getElementById('startBtn')!.onclick = e => { e.stopPropagation(); start(); };
  menu.onclick = e => { if (started && !input.touch && !(e.target as HTMLElement).closest('button')) start(); }; // paused: click anywhere resumes
  deadEl.onclick = () => location.reload();
  const seg = (id: string, current: () => string, pick: (v: string) => void) => {
    const btns = [...document.querySelectorAll(`#${id} button`)] as HTMLButtonElement[];
    const paint = () => btns.forEach(b => b.classList.toggle('on', b.dataset.v === current()));
    btns.forEach(b => (b.onclick = e => { e.stopPropagation(); pick(b.dataset.v!); paint(); })); paint(); return paint;
  };
  seg('diffSeg', () => difficulty, v => setDifficulty(v as Difficulty));
  barks.setListener(player.pos); audio.listener = player; audio.surfaceAt = makeSurfaceMap(level);
  seg('voiceSeg', () => (barks.enabled ? 'on' : 'off'), v => barks.setEnabled(v === 'on'));
  seg('musicSeg', () => (music.enabled ? 'on' : 'off'), v => music.setEnabled(v === 'on'));
  const paintQ = seg('qualSeg', () => (rend.auto ? 'auto' : rend.quality), v => rend.setQuality(v as any));
  const showMenu = () => {
    const show = !input.locked && player.health > 0 && !editor.active && !mission.won;
    menu.style.display = show ? 'flex' : 'none';
    if (started) { document.getElementById('menuEyebrow')!.textContent = 'PAUSED'; document.getElementById('startBtn')!.textContent = 'RESUME'; }
  };
  if (input.touch) document.body.classList.add('touch');
  const touch = setupTouch(input, { cycleWeapon: () => weapons.cycleWeapon() });
  document.addEventListener('pointerlockchange', () => {
    if (input.locked) { // first DEPLOY is the user gesture browsers need for audio
      music.start(); audio.initFootsteps();
      if (!ambience) {
        ambience = new Ambience({ coastZ: 90, hums: level.props.filter(p => p.t === 'tank').map(p => ({ x: p.x, y: 0, z: p.z })), radios: () => ai.guards.filter(g => !g.dead && !g.route.length).map(g => g.pos) });
        body = new BodySounds(); weapons.onBlast = a => body?.deafen(a);
      }
    }
    if (input.locked && !started) { started = true; document.body.classList.add('started'); }
    if (!input.locked) barks.stop();
    showMenu(); touch?.show(input.locked && player.health > 0);
  });
  const editor = new Editor(level, showMenu);
  addEventListener('keydown', e => {
    if (e.code === 'KeyV') ai.toggleDebug(); if (e.code === 'KeyK') ai.cameras.forEach(c => c.disable());
    if (e.code === 'KeyO') { toast(`Graphics: ${rend.cycleQuality()}`); paintQ(); }
    if (e.code === 'F3') { e.preventDefault(); fpsEl.classList.toggle('on'); }
    if (e.code === 'F2') { input.unlock(); editor.toggle(); }
  });
  (window as any).__game = { player, ai, input, weapons, pickups, scene, rend, built, camera, world, mission, music, audio };
  weapons['view'].visible = false; // no gun floating in the flyover
  document.getElementById('ctrlBtn')!.onclick = e => { e.stopPropagation(); document.body.classList.toggle('showctrl'); };
  await say('Ready'); status.style.display = 'none'; showMenu();
  if (new URLSearchParams(location.search).has('edit')) editor.toggle();

  // ---- title-screen flyover: orbit high over the whole yard until the first DEPLOY, then swoop into the player's eyes
  const yard = new THREE.Vector3((bd.minX + bd.maxX) / 2, 0, (bd.minZ + bd.maxZ) / 2), span = Math.max(bd.maxX - bd.minX, bd.maxZ - bd.minZ);
  const look = new THREE.Vector3(), fromPos = new THREE.Vector3(), fromQ = new THREE.Quaternion(); let introT = 0, swoop = 1;
  const orbit = (t: number) => {
    const a = t * 0.045 + 2.4, r = span * 0.62 + Math.sin(t * 0.11) * span * 0.08, h = 62 + Math.sin(t * 0.07) * 14;
    camera.position.set(yard.x + Math.cos(a) * r, h, yard.z + Math.sin(a) * r * 0.8);
    look.set(yard.x + Math.sin(t * 0.05) * 18, 0, yard.z + Math.cos(t * 0.04) * 12); camera.lookAt(look);
  };
  document.addEventListener('pointerlockchange', () => { if (input.locked && swoop === 1 && introT > 0) { fromPos.copy(camera.position); fromQ.copy(camera.quaternion); swoop = 0; } });
  document.body.classList.add('intro');

  let last = performance.now(), acc = 0, frames = 0, time = 0;
  rend.gl.setAnimationLoop(() => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; time += dt;
    const alive = player.health > 0, paused = mission.mapOpen || mission.won, playing = input.locked && alive && !paused;
    if (!started) { introT += dt; orbit(introT); ai.guards.forEach(g => g.animate(dt)); }
    if (playing) { player.update(dt, input); pickups.update(dt, input, player.pos); weapons.update(dt, input); }
    if (started && swoop < 1) { // blend from the flyover pose into the first-person view
      swoop = Math.min(1, swoop + dt / 1.6); const k = 1 - Math.pow(1 - swoop, 3);
      camera.position.lerpVectors(fromPos, camera.position.clone(), k); camera.quaternion.slerpQuaternions(fromQ, camera.quaternion.clone(), k);
      if (swoop === 1) { document.body.classList.remove('intro'); hudEl.classList.remove('off'); }
      weapons['view'].visible = false; // gun and HUD appear once the camera has landed
    }
    dummies.forEach(d => d.update(dt));
    if (playing) ai.update(dt);
    mission.update(dt, input);
    built.update(time);
    if (!alive && deadEl.style.display !== 'flex') { deadEl.style.display = 'flex'; input.unlock(); }
    ai.drawDebug();
    vigT = Math.max(0, vigT - dt); setStyle(vig, 'opacity', Math.max(vigT * 1.6, player.health < 35 ? 0.35 : 0).toFixed(2));
    setStyle(alarmEl, 'display', ai.alarm ? 'block' : 'none');
    const th = ai.threat();
    if (th && alive) {
      const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw), dx = th.x - player.pos.x, dz = th.z - player.pos.z;
      const ang = Math.atan2(dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw), dx * fx + dz * fz);
      setStyle(detect, 'opacity', Math.min(1, 0.3 + th.level / 100).toFixed(2)); setStyle(detect, 'transform', `rotate(${ang.toFixed(3)}rad)`);
      setStyle(detect.firstElementChild as HTMLElement, 'border-bottom-color', th.level < 50 ? '#ffc24a' : th.level < 100 ? '#ff9a2f' : '#ff4a3d');
    } else setStyle(detect, 'opacity', '0');
    hud.update(player.yaw, weapons.spreadNow, player.health, player.stance, player.sprinting);
    // how visible you are: same factors the guards use (light, stance, movement)
    const vis = Math.min(1, lightLevel(player.pos) * (player.stance === 'stand' ? 1 : player.stance === 'crouch' ? 0.55 : 0.3) * (player.sprinting ? 1.25 : player.moving ? 1 : 0.7) / 1.25);
    hud.update2(dt, vis, player.pos.x, player.pos.z, player.yaw);
    if (started) { if (playing) ambience?.update(dt); body?.update(dt, { exertion: 1 - player.stamina, holding: weapons.holdingBreath, gasp: weapons.consumeGasp(), health: player.health, alive }); }
    music.setIntensity(!alive || mission.won ? 0 : ai.alarm ? 1 : th ? 0.25 + Math.min(1, th.level / 100) * 0.5 : 0);
    rend.render(dt, started ? player.pos : yard); // keep the shadow area over the yard during the flyover
    input.endFrame();
    if (playing) { const q = rend.autoTune(dt); if (q) { toast(`Graphics lowered to ${q} to keep it smooth (change in the pause menu)`); paintQ(); } }
    acc += dt; frames++; if (acc >= 0.5) { setText(fpsEl, `${Math.round(frames / acc)} fps · ${rend.quality}${rend.auto ? ' (auto)' : ''}`); acc = frames = 0; }
  });
}
boot();
