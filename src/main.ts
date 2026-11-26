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
import { buildLevel, type LevelDef } from './world/levelBuilder';
import { Editor } from './editor/editor';
import { loadAssets } from './ai/characters';
import { Mission } from './mission/mission';
import { setupTouch } from './ui/touch';

async function boot() {
  const status = document.getElementById('loading')!;
  const bar = document.querySelector('#loadbar i') as HTMLElement, label = document.getElementById('loadtext')!; let step = 0;
  const say = (t: string) => { label.textContent = t; bar.style.width = `${Math.round((step++ / 6) * 100)}%`; return new Promise(r => setTimeout(r, 16)); };
  await say('Loading level…');
  const local = new URLSearchParams(location.search).has('local') && localStorage.ironRailLevel;
  const level: LevelDef = local ? JSON.parse(localStorage.ironRailLevel) : await (await fetch('/level/iron-rail.json')).json();
  const rend = new Renderer();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.08, 3500);
  rend.setup(scene, camera);
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

  await say('Loading character and weapon models…'); await loadAssets();
  await say('Starting physics…');
  const world = await createPhysics();
  await say('Building the yard…');
  const built = buildLevel(level, scene, world);

  const input = new Input(rend.gl.domElement);
  const player = new Player(world, camera);
  player.teleport(level.spawn.x, level.spawn.y ?? 1.5, level.spawn.z); player.yaw = level.spawn.yaw;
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
  ai.onGuardDeath = g => pickups.drop(g.pos, 8);
  const mission = new Mission(scene, camera, player, ai, weapons, level, built.terminals);
  player.hurt = d => { player.health = Math.max(0, player.health - d); vigT = 0.5; };

  const menu = document.getElementById('menu')!, vig = document.getElementById('vig')!, healthBar = document.querySelector('#health i') as HTMLElement;
  const alarmEl = document.getElementById('alarm')!, detect = document.getElementById('detect')!, deadEl = document.getElementById('dead')!;
  const stanceEl = document.getElementById('stance')!, fpsEl = document.getElementById('fps')!;
  let vigT = 0;
  menu.onclick = () => { if (performance.now() - input.unlockedAt > 400) input.lock(); }; deadEl.onclick = () => location.reload();
  const qBtn = document.getElementById('quality')!, showQ = () => (qBtn.textContent = `Graphics: ${rend.quality}  (tap to change)`); showQ();
  qBtn.onclick = e => { e.stopPropagation(); rend.cycleQuality(); showQ(); };
  if (input.touch) document.body.classList.add('touch');
  const touch = setupTouch(input, { cycleWeapon: () => weapons.cycleWeapon() });
  document.addEventListener('pointerlockchange', () => { menu.style.display = input.locked || player.health <= 0 || editor.active ? 'none' : 'flex'; touch?.show(input.locked && player.health > 0); });
  const editor = new Editor(level, () => { menu.style.display = input.locked ? 'none' : 'flex'; });
  addEventListener('keydown', e => {
    if (e.code === 'KeyV') ai.toggleDebug(); if (e.code === 'KeyK') ai.cameras.forEach(c => c.disable());
    if (e.code === 'KeyO') fpsEl.dataset.q = rend.cycleQuality(); if (e.code === 'F2') { input.unlock(); editor.toggle(); }
  });
  (window as any).__game = { player, ai, input, weapons, scene, rend, built, camera, world };
  await say('Ready'); status.style.display = 'none'; menu.style.display = 'flex';
  if (new URLSearchParams(location.search).has('edit')) editor.toggle();

  let last = performance.now(), acc = 0, frames = 0, time = 0;
  rend.gl.setAnimationLoop(() => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; time += dt;
    const alive = player.health > 0, paused = mission.mapOpen || mission.won;
    if (input.locked && alive && !paused) { player.update(dt, input); pickups.update(dt, input, player.pos); weapons.update(dt, input); }
    dummies.forEach(d => d.update(dt));
    if (alive && input.locked && !paused) ai.update(dt);
    mission.update(dt, input);
    built.update(time);
    if (!alive && deadEl.style.display !== 'flex') { deadEl.style.display = 'flex'; input.unlock(); }
    ai.drawDebug();
    healthBar.style.width = player.health + '%'; vigT = Math.max(0, vigT - dt); vig.style.opacity = String(Math.max(vigT * 1.6, player.health < 35 ? 0.35 : 0));
    alarmEl.style.display = ai.alarm ? 'block' : 'none';
    const th = ai.threat();
    if (th && alive) {
      const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw), dx = th.x - player.pos.x, dz = th.z - player.pos.z;
      const ang = Math.atan2(dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw), dx * fx + dz * fz);
      detect.style.opacity = String(Math.min(1, 0.3 + th.level / 100)); detect.style.transform = `rotate(${ang}rad)`;
      (detect.firstElementChild as HTMLElement).style.borderBottomColor = th.level < 50 ? '#ffd23f' : th.level < 100 ? '#ff9a2f' : '#ff3b30';
    } else detect.style.opacity = '0';
    rend.render(dt, player.pos);
    input.endFrame();
    stanceEl.textContent = player.stance + (player.sprinting ? ' · sprint' : '');
    acc += dt; frames++; if (acc >= 0.5) { fpsEl.textContent = `${Math.round(frames / acc)} fps · ${rend.quality}`; acc = frames = 0; }
  });
}
boot();
