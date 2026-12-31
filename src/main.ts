import * as THREE from 'three';
import { createPhysics } from './core/physics';
import { Input } from './core/input';
import { Renderer } from './core/render';
import { Player } from './player/player';
import { WeaponSystem } from './weapons/weaponSystem';
import { Dummy, type Hittable } from './weapons/targets';
import { NavGrid } from './ai/nav';
import { AIDirector } from './ai/director';
import { Guard } from './ai/guard';
import { Pickups } from './world/pickups';
import { buildLevel, makeSurfaceMap, type LevelDef } from './world/levelBuilder';
import { Editor } from './editor/editor';
import { loadAssets } from './ai/characters';
import { Mission, getBestText } from './mission/mission';
import { HackPuzzle } from './mission/hackPuzzle';
import { setupTouch } from './ui/touch';
import { music } from './core/music';
import { Ambience } from './core/ambience';
import { BodySounds } from './core/body';
import { inSpotlight, lightLevel } from './world/lighting';
import { barks } from './ai/barks';
import { audio } from './core/audio';
import { feel } from './core/feel';
import { noises } from './core/noise';
import { Hud, setStyle, setText } from './ui/hud';
import { difficulty, setDifficulty, type Difficulty } from './ai/config';

const yieldToMain = (): Promise<void> => {
  const s = (globalThis as any).scheduler;
  if (s && typeof s.yield === 'function') return s.yield();
  return new Promise(r => setTimeout(r, 16));
};

async function boot() {
  const status = document.getElementById('loading')!;
  const bar = document.querySelector('#loadbar i') as HTMLElement, label = document.getElementById('loadtext')!;
  let step = 0;
  const say = (t: string) => { label.textContent = t; bar.style.width = `${Math.round((step++ / 7) * 100)}%`; return yieldToMain(); };

  const physicsP = createPhysics(), assetsP = loadAssets();
  await say('Loading level…');
  const local = new URLSearchParams(location.search).has('local') && localStorage.ironRailLevel;
  const level: LevelDef = local ? JSON.parse(localStorage.ironRailLevel) : await (await fetch('/level/iron-rail.json')).json();
  const rend = new Renderer();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(Number(localStorage.ironRailFov ?? '75'), innerWidth / innerHeight, 0.1, 950);
  rend.setup(scene, camera);
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

  await say('Loading soldiers and weapons…'); await assetsP;
  await say('Starting physics…');
  const world = await physicsP;
  await say('Building the yard…');
  const built = buildLevel(level, scene, world);
  rend.setLamps(built.lamps, built.spotLights);

  const input = new Input(rend.gl.domElement);
  const player = new Player(world, camera);
  player.teleport(level.spawn.x, level.spawn.y ?? 1.5, level.spawn.z);
  player.yaw = level.spawn.yaw;
  player.ladders = built.ladders;

  const registry = new Map<number, Hittable>();
  const dummies = (level.dummies ?? []).map(([x, z]) => new Dummy(scene, world, x, z, registry));
  const weapons = new WeaponSystem(scene, world, camera, player, registry);
  const pickups = new Pickups(scene, world, camera, weapons);
  pickups.onMedkit = n => player.addMedkit(n);
  for (const c of level.crates) {
    pickups.addCrate(c.x, c.z, { weapon: c.weapon, rounds: c.rounds, grenades: c.grenades, label: c.label }, c.rot ?? 0, c.y ?? 0);
  }

  await say('Baking navigation…');
  // Temporarily disable closed-door colliders during navmesh bake so guards pathfind through doorways seamlessly, then re-enable!
  built.setDoorsColliderEnabled(false);
  world.step();
  const bd = level.bounds, nav = new NavGrid(world, bd.minX + 12, bd.minZ + 5, bd.maxX - 12, bd.maxZ - 5, 1, player.col);
  built.setDoorsColliderEnabled(true);
  world.step();

  const ai = new AIDirector(scene, world, player, nav, registry);
  ai.alarmPanels = built.alarmPanels;
  for (const g of level.guards) ai.addGuard({ ...g, role: g.role ?? 'guard' });
  for (const c of level.cameras) ai.addCamera(c.x, c.y, c.z, c.yaw, c.sweep ?? 0.9);
  ai.reinforcementSpawns = level.reinforcements;

  const hud = new Hud();
  hud.initRadar(level);

  // Wire explosive red fuel barrels & shootable physical IGI 2 wall alarm panels
  built.registerBarrels(registry, pos => {
    weapons.detonateAt(pos, 10, 175);
    hud.feed('FUEL BARREL DETONATED', 'warn');
  });
  built.registerAlarmPanels(registry, (panel, byShot) => {
    ai.onPanelBroken();
    hud.feed(byShot ? `ALARM BOX SHOT OUT · ${panel.def.label}` : `ALARM SABOTAGED · ${panel.def.label}`, 'good');
  });

  // Wire combat, stealth, melee knife backstab, enemy grenades, recon, thermal & audio feedback hooks
  weapons.onFlash = (pos, color, intensity, dist, dur) => rend.flash(pos, color, intensity, dist, dur);
  weapons.onShake = amt => player.addShake(amt);
  weapons.onRecon = (origin, dir, dt) => ai.recon(origin, dir, dt);
  weapons.onMeleeStrike = (origin, dir) => {
    const res = ai.meleeStrike(origin, dir);
    if (res === 'silent') {
      hud.feed('SILENT KNIFE KILL', 'good');
      feel.feedback('medium', { scale: 0.9 });
    }
    return res;
  };
  weapons.onKill = (target, head) => {
    if (target instanceof Guard) {
      const role = target.role === 'sniper' ? 'SNIPER' : target.role === 'officer' ? 'OFFICER' : 'GUARD';
      hud.feed(head ? `HEADSHOT · ${role}` : `${role} ELIMINATED`, head ? 'warn' : 'good');
      feel.feedback(head ? 'large' : weapons.currentId === 'sniper' ? 'medium' : 'small', { scale: head ? 0.72 : 0.9 });
    }
  };
  ai.onShoot = from => rend.flash(from, 0xffaa55, 6.5, 13, 0.05);
  ai.onGuardDeath = g => pickups.drop(g.pos, 30, g.role);
  ai.onAlarm = () => { hud.feed('COMPOUND ALARM · BREAK ANY ALARM BOX TO STOP IT', 'danger'); player.addShake(0.2); };
  ai.onAlarmClear = () => hud.feed('ALARM DEACTIVATED', 'good');
  ai.onReinforcementsCut = why => hud.feed(why === 'cameras' ? 'CAMERAS DOWN · NO MORE REINFORCEMENTS' : 'ALARM NETWORK DEAD · NO MORE REINFORCEMENTS', 'good');
  ai.onAlarmRunner = lbl => hud.feed(`HOSTILE SPRINTING TO ALARM (${lbl})!`, 'danger');
  ai.onEnemyGrenade = () => hud.feed('INCOMING FRAG GRENADE — MOVE!', 'danger');
  ai.onDetonate = (pos, radius, maxDmg) => weapons.detonateAt(pos, radius, maxDmg);
  ai.onTag = label => hud.feed(label, 'info');
  ai.onCameraDestroy = () => { hud.feed('CAMERA DESTROYED', 'good'); player.addShake(0.08); };
  player.onHeal = () => { hud.pulseHeal(); hud.feed('MEDKIT USED (+50 HP)', 'good'); };
  rend.onThermalChange = on => {
    ai.setThermal(on);
    hud.feed(on ? 'THERMAL OPTIC ONLINE [N]' : 'THERMAL OPTIC OFFLINE', 'info');
  };

  const mission = new Mission(scene, camera, player, ai, weapons, level, built);
  const hackPuzzle = new HackPuzzle();
  mission.hackPuzzle = hackPuzzle;
  const origOpen = hackPuzzle.open.bind(hackPuzzle);
  hackPuzzle.open = () => {
    origOpen();
    if (hackPuzzle.active && input.locked) input.unlock();
  };
  hackPuzzle.onSolved = () => {
    mission.onEndPuzzleSolved();
    hud.feed('PROTOCOL "END" INITIATED — 3:00', 'warn');
    if (player.health > 0) start();
  };
  hackPuzzle.onClose = () => {
    if (player.health > 0 && !mission.won) start();
  };
  mission.onObjectiveComplete = (_id, short) => hud.feed(`COMPLETE · ${short.toUpperCase()}`, 'good');
  mission.onExtractStart = () => { weapons['view'].visible = false; player.addShake(0.35); };

  const menu = document.getElementById('menu')!, vig = document.getElementById('vig')!, hudEl = document.getElementById('hud')!;
  const alarmEl = document.getElementById('alarm')!, detect = document.getElementById('detect')!, deadEl = document.getElementById('dead')!;
  const fpsEl = document.getElementById('fps')!, toastEl = document.getElementById('toast')!;
  const promptEl = document.getElementById('prompt')!, bestBadge = document.getElementById('bestBadge')!;
  const holdBarEl = document.getElementById('hold')!, holdFillEl = holdBarEl.firstElementChild as HTMLElement;

  // Dynamic Thermal Battery HUD pill & Dead-Screen Uplink Restore button
  const thermBadge = document.createElement('div');
  thermBadge.id = 'thermBadge';
  Object.assign(thermBadge.style, {
    position: 'absolute', left: '18px', bottom: '176px', padding: '3px 9px', borderRadius: '4px',
    border: '1px solid rgba(0,240,200,0.45)', background: 'rgba(6,16,16,0.72)',
    font: '700 9.5px ui-monospace, monospace', letterSpacing: '.16em', color: '#7dffea', display: 'none',
  });
  hudEl.appendChild(thermBadge);

  const uplinkRetryBtn = document.createElement('button');
  uplinkRetryBtn.className = 'btn';
  uplinkRetryBtn.id = 'uplinkRetryBtn';
  uplinkRetryBtn.textContent = 'RESTORE TACTICAL UPLINK';
  uplinkRetryBtn.style.display = 'none';
  deadEl.insertBefore(uplinkRetryBtn, document.getElementById('retryBtn')!);

  // ---- IGI 2 Mid-Mission Tactical Uplink Checkpoint Snapshot
  let savedSnapshot: {
    player: ReturnType<Player['saveState']>;
    weapons: ReturnType<WeaponSystem['saveState']>;
    pickups: ReturnType<Pickups['saveState']>;
    ai: ReturnType<AIDirector['saveState']>;
    mission: ReturnType<Mission['saveState']>;
    doorsOpen: boolean[];
    barrelsExploded: boolean[];
  } | null = null;

  mission.onSaveUplink = () => {
    savedSnapshot = {
      player: player.saveState(),
      weapons: weapons.saveState(),
      pickups: pickups.saveState(),
      ai: ai.saveState(),
      mission: mission.saveState(),
      doorsOpen: built.doors.map(d => d.open),
      barrelsExploded: built.barrels.map(b => b.exploded),
    };
    hud.feed(`UPLINK CHECKPOINT SAVED (${mission.uplinksLeft} LEFT)`, 'info');
  };

  let ambience: Ambience | undefined, body: BodySounds | undefined;
  let vigT = 0, started = false, toastT: ReturnType<typeof setTimeout> | undefined;
  let worldHoldT = 0, worldHoldKind = '', mobileAutoHold = '';
  const toast = (msg: string) => {
    toastEl.textContent = msg; toastEl.style.opacity = '1';
    clearTimeout(toastT); toastT = setTimeout(() => (toastEl.style.opacity = '0'), 2600);
  };

  player.hurt = (d, from) => {
    player.health = Math.max(0, player.health - d);
    player.markHurt();
    player.addShake(Math.min(0.45, d / 30));
    vigT = 0.52;
    if (from) hud.damage(from);
    player.pitch += 0.01 + Math.random() * 0.013;
    player.yaw += (Math.random() - 0.5) * 0.022;
  };

  const paintBest = () => { bestBadge.textContent = getBestText(difficulty); };
  const start = () => { if (performance.now() - input.unlockedAt > 400) input.lock(); };
  document.getElementById('startBtn')!.onclick = e => { e.stopPropagation(); start(); };
  menu.onclick = e => {
    if (started && !input.touch && !(e.target as HTMLElement).closest('button, input, label, .ctrl-row')) start();
  };

  const restoreUplink = () => {
    if (!savedSnapshot) return;
    feel.reset();
    if (rend.thermal) rend.toggleThermal();
    player.loadState(savedSnapshot.player);
    weapons.loadState(savedSnapshot.weapons);
    pickups.loadState(savedSnapshot.pickups);
    built.resetBarrels();
    savedSnapshot.barrelsExploded.forEach((ex, i) => {
      if (ex && built.barrels[i]) built.barrels[i].setExploded(true);
    });
    built.doors.forEach((d, i) => { d.reset(); if (savedSnapshot!.doorsOpen[i]) d.toggle(undefined, true); });
    ai.loadState(savedSnapshot.ai);
    mission.loadState(savedSnapshot.mission);
    hud.reset();
    vigT = 0; worldHoldT = 0; worldHoldKind = ''; mobileAutoHold = '';
    deadEl.style.display = 'none';
    hudEl.classList.remove('off');
    weapons['view'].visible = true;
    showMenu();
    if (!input.touch) start(); else input.lock();
  };
  uplinkRetryBtn.onclick = e => { e.stopPropagation(); restoreUplink(); };

  const restartMission = () => {
    savedSnapshot = null;
    feel.reset();
    if (rend.thermal) rend.toggleThermal();
    player.reset(level.spawn.x, level.spawn.y ?? 1.5, level.spawn.z, level.spawn.yaw);
    weapons.reset();
    pickups.reset();
    built.resetBarrels();
    built.resetTactical();
    ai.reset(level.guards);
    hackPuzzle.reset();
    mission.reset();
    hud.reset();
    vigT = 0; worldHoldT = 0; worldHoldKind = ''; mobileAutoHold = '';
    deadEl.style.display = 'none';
    hudEl.classList.remove('off');
    weapons['view'].visible = true;
    paintBest();
    showMenu();
    if (!input.touch) start(); else input.lock();
  };
  document.getElementById('restartBtn')!.onclick = e => { e.stopPropagation(); restartMission(); };
  document.getElementById('retryBtn')!.onclick = e => { e.stopPropagation(); restartMission(); };
  document.getElementById('playAgainBtn')!.onclick = e => { e.stopPropagation(); restartMission(); };

  const seg = (id: string, current: () => string, pick: (v: string) => void) => {
    const root = document.getElementById(id);
    if (!root) return () => {};
    const btns = [...root.querySelectorAll('button')] as HTMLButtonElement[];
    const paint = () => btns.forEach(b => b.classList.toggle('on', b.dataset.v === current()));
    btns.forEach(b => (b.onclick = e => { e.stopPropagation(); pick(b.dataset.v!); paint(); }));
    paint();
    return paint;
  };
  seg('diffSeg', () => difficulty, v => { setDifficulty(v as Difficulty); mission.uplinksLeft = Math.min(mission.uplinksLeft, ( difficulty === 'easy' ? 5 : difficulty === 'normal' ? 3 : 1 )); paintBest(); });
  barks.setListener(player.pos); audio.listener = player; audio.surfaceAt = makeSurfaceMap(level);
  seg('voiceSeg', () => (barks.enabled ? 'on' : 'off'), v => barks.setEnabled(v === 'on'));
  seg('musicSeg', () => (music.enabled ? 'on' : 'off'), v => music.setEnabled(v === 'on'));
  seg('radarSeg', () => (hud.enabled ? 'on' : 'off'), v => hud.setRadar(v === 'on'));
  const paintBlur = seg('blurSeg', () => (rend.motionBlur ? 'on' : 'off'), v => rend.setMotionBlur(v === 'on'));
  seg('flashSeg', () => (feel.reduceFlash ? 'reduced' : 'full'), v => feel.setReduceFlash(v === 'reduced'));
  const paintSR = seg('srSeg', () => rend.upscaleMode, v => { rend.upscaleMode = (v as any) || 'auto'; localStorage.ironRailSR = rend.upscaleMode; rend.applyQuality(); });
  const paintQ = seg('qualSeg', () => (rend.auto ? 'auto' : rend.quality), v => rend.setQuality(v as any));
  paintBest();

  const bindSlider = (id: string, valId: string, init: number, fmt: (v: number) => string, set: (v: number) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | null, val = document.getElementById(valId);
    if (!el || !val) return;
    el.value = String(init); val.textContent = fmt(init);
    el.oninput = e => { e.stopPropagation(); const v = Number(el.value); val.textContent = fmt(v); set(v); };
  };
  bindSlider('volRange', 'volVal', audio.volume, v => `${Math.round(v * 100)}%`, v => audio.setVolume(v));
  bindSlider('sensRange', 'sensVal', player.userSens, v => `${v.toFixed(1)}×`, v => player.setUserSens(v));
  bindSlider('fovRange', 'fovVal', weapons.baseFov, v => `${Math.round(v)}°`, v => weapons.setFov(v));
  bindSlider('shakeRange', 'shakeVal', feel.shakeStrength, v => (v <= 0.01 ? 'OFF' : `${Math.round(v * 100)}%`), v => feel.setShakeStrength(v));

  const showMenu = () => {
    const show = !input.locked && player.health > 0 && !editor.active && !mission.won && mission.extracting <= 0 && !hackPuzzle.active;
    menu.style.display = show ? 'flex' : 'none';
    if (show) paintBest();
    if (started) {
      document.getElementById('menuEyebrow')!.textContent = 'PAUSED';
      document.getElementById('startBtn')!.textContent = 'RESUME';
    }
  };
  if (input.touch) document.body.classList.add('touch');
  const touch = setupTouch(input, { cycleWeapon: () => weapons.cycleWeapon() });

  document.addEventListener('pointerlockchange', () => {
    if (input.locked) {
      music.start(); audio.initFootsteps(); audio.resume();
      if (!ambience) {
        const radioPosBuf: THREE.Vector3[] = [];
        ambience = new Ambience({
          coastZ: 90,
          hums: level.props.filter(p => p.t === 'tank').map(p => ({ x: p.x, y: 0, z: p.z })),
          radios: () => {
            radioPosBuf.length = 0;
            for (let i = 0; i < ai.guards.length; i++) {
              const g = ai.guards[i];
              if (!g.dead && !g.route.length) radioPosBuf.push(g.pos);
            }
            return radioPosBuf;
          },
        });
        body = new BodySounds();
        weapons.onBlast = a => body?.deafen(a);
      }
    }
    if (input.locked && !started) { started = true; document.body.classList.add('started'); }
    if (!input.locked) { barks.stop(); feel.reset(); }
    showMenu();
    touch?.show(input.locked && player.health > 0 && swoop >= 1);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.suspend();
    else if (input.locked) audio.resume();
  });

  const editor = new Editor(level, showMenu);
  addEventListener('keydown', e => {
    if (e.code === 'KeyV') ai.toggleDebug();
    if (import.meta.env.DEV && e.code === 'KeyK') ai.cameras.forEach(c => c.disable());
    if (e.code === 'KeyO') { toast(`Graphics: ${rend.cycleQuality()}`); paintQ(); }
    if (e.code === 'KeyN' && input.locked && player.health > 0 && !mission.won) {
      if (!rend.toggleThermal()) toast('Thermal battery depleted — recharging…');
    }
    if (e.code === 'KeyP') { rend.setMotionBlur(!rend.motionBlur); paintBlur(); toast(`Motion Blur: ${rend.motionBlur ? 'ON' : 'OFF'}`); }
    if (e.code === 'KeyY') { const lbl = rend.cycleUpscale(); paintSR(); toast(`Super-Resolution: ${lbl}`); }
    if (e.code === 'F3') { e.preventDefault(); fpsEl.classList.toggle('on'); }
    if (e.code === 'F2') { input.unlock(); editor.toggle(); }
  });
  (window as any).__game = { player, ai, input, weapons, pickups, scene, rend, built, camera, world, mission, hackPuzzle, music, audio, hud, feel, restart: restartMission, restoreUplink };
  weapons['view'].visible = false;
  document.getElementById('ctrlBtn')!.onclick = e => { e.stopPropagation(); document.body.classList.toggle('showctrl'); };

  await say('Compiling shaders…');
  rend.compile(scene, camera);
  await say('Ready'); status.style.display = 'none'; showMenu();
  if (new URLSearchParams(location.search).has('edit')) editor.toggle();

  // ---- title-screen flyover
  const yard = new THREE.Vector3((bd.minX + bd.maxX) / 2, 0, (bd.minZ + bd.maxZ) / 2), span = Math.max(bd.maxX - bd.minX, bd.maxZ - bd.minZ);
  const look = new THREE.Vector3(), fromPos = new THREE.Vector3(), fromQ = new THREE.Quaternion();
  const swoopTargetPos = new THREE.Vector3(), swoopTargetQ = new THREE.Quaternion(), fwdTmp = new THREE.Vector3();
  let introT = 0, swoop = 1;
  const orbit = (t: number) => {
    const a = t * 0.045 + 2.4, r = span * 0.62 + Math.sin(t * 0.11) * span * 0.08, h = 62 + Math.sin(t * 0.07) * 14;
    camera.position.set(yard.x + Math.cos(a) * r, h, yard.z + Math.sin(a) * r * 0.8);
    look.set(yard.x + Math.sin(t * 0.05) * 18, 0, yard.z + Math.cos(t * 0.04) * 12);
    camera.lookAt(look);
  };
  document.addEventListener('pointerlockchange', () => {
    if (input.locked && swoop === 1 && introT > 0) {
      fromPos.copy(camera.position); fromQ.copy(camera.quaternion); swoop = 0;
    }
  });
  document.body.classList.add('intro');

  const bodyState = { exertion: 0, holding: false, gasp: false, health: 100, alive: true };
  let last = performance.now(), acc = 0, frames = 0, time = 0;
  rend.gl.setAnimationLoop(() => {
    const now = performance.now(), realDt = Math.min(0.05, (now - last) / 1000); last = now;
    const dt = feel.step(realDt);
    time += dt;
    const alive = player.health > 0, extracting = mission.extracting > 0;
    // Authentic IGI 2: opening the Live GPS Map Computer (`M`) keeps the compound running in real time!
    const playing = input.locked && alive && !mission.won && !extracting && !hackPuzzle.active;
    if (!started) {
      introT += dt; orbit(introT);
      for (let i = 0; i < ai.guards.length; i++) ai.guards[i].animate(dt, camera.position, rend.frustum);
    }

    if (playing) {
      player.weaponSpeedMul = weapons.moveSpeedMul;
      if (!mission.mapOpen) player.update(dt, input);
      ai.update(dt, camera.position, rend.frustum);
      built.update(time, dt, camera, ai.alarm, ai.guards);
      world.step();

      // ---- Priority Contextual World Interactions (`F` / Mobile `ACTION` pill):
      // 1. Silent Knife Takedown -> 2. Alarm Panel Deactivate/Sabotage -> 3. Watchtower Zipline -> 4. Physical Hinged Door -> 5. Hide Dead Body -> 6. Loot Crates
      fwdTmp.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
      const tk = !player.ziplining ? ai.takedownTarget(player.pos, fwdTmp) : null;

      // Nearest intact physical IGI 2 wall alarm panel within 2.5 m
      let nearPanel = null as (typeof built.alarmPanels)[number] | null;
      if (!tk && !player.ziplining) {
        let bestP = 2.55 * 2.55;
        for (let i = 0; i < built.alarmPanels.length; i++) {
          const ap = built.alarmPanels[i];
          if (ap.sabotaged || Math.abs(ap.pos.y - (player.pos.y + 1.2)) > 2.0) continue;
          const dx = ap.pos.x - player.pos.x, dz = ap.pos.z - player.pos.z, d2 = dx * dx + dz * dz;
          if (d2 < bestP) { bestP = d2; nearPanel = ap; }
        }
      }

      // Nearest watchtower zipline launch anchor within 2.5 m
      let nearZip = null as (typeof built.ziplines)[number] | null;
      if (!tk && !nearPanel && !player.ziplining) {
        for (let i = 0; i < built.ziplines.length; i++) {
          const zl = built.ziplines[i];
          if (Math.hypot(zl.start.x - player.pos.x, zl.start.z - player.pos.z) < 2.6 && Math.abs(zl.start.y - (player.pos.y + 1.2)) < 2.0) {
            nearZip = zl; break;
          }
        }
      }

      // Nearest physical hinged door within 2.35 m roughly in front of camera
      let nearDoor = null as (typeof built.doors)[number] | null;
      if (!tk && !nearPanel && !nearZip && !player.ziplining) {
        let bestD = 2.35 * 2.35;
        for (let i = 0; i < built.doors.length; i++) {
          const dr = built.doors[i];
          if (Math.abs(dr.centerPos.y - (player.pos.y + 1.1)) > 2.0) continue;
          const dx = dr.centerPos.x - player.pos.x, dz = dr.centerPos.z - player.pos.z, d2 = dx * dx + dz * dz;
          if (d2 < bestD) {
            const dist = Math.sqrt(d2) || 1;
            if ((dx / dist) * fwdTmp.x + (dz / dist) * fwdTmp.z > 0.18) { bestD = d2; nearDoor = dr; }
          }
        }
      }

      // Nearby unhidden dead guard body to hide/stash (`Hold F: Hide body`)
      const nearBody = !tk && !nearPanel && !nearZip && !nearDoor && !player.ziplining ? ai.hideableBodyTarget(player.pos) : null;

      const hasCustomPrompt = !!(tk || nearPanel || nearZip || nearDoor || nearBody);
      pickups.suppressPrompt = hasCustomPrompt || mission.mapOpen;

      if (mission.mapOpen) {
        setStyle(promptEl, 'display', 'none');
        worldHoldT = 0; mobileAutoHold = '';
      } else if (tk) {
        worldHoldT = 0; mobileAutoHold = '';
        setStyle(promptEl, 'display', 'block');
        setText(promptEl, input.touch ? 'Tap ACTION: Silent takedown' : 'F: Silent takedown');
        if (input.hit('KeyF')) {
          tk.silentDie();
          weapons.triggerTakedown();
          ai.takedowns++;
          feel.feedback('medium', { scale: 0.9 });
          hud.feed('SILENT TAKEDOWN', 'good');
        }
      } else if (nearPanel) {
        const deact = ai.alarm;
        const dur = deact ? 1.45 : 1.15;
        const kind = (deact ? 'deact:' : 'sab:') + nearPanel.def.label;
        setStyle(promptEl, 'display', 'block');
        setText(promptEl, deact
          ? (input.touch ? 'Tap ACTION: Deactivate alarm' : `Hold F: Deactivate alarm (${nearPanel.def.label})`)
          : (input.touch ? 'Tap ACTION: Sabotage alarm panel' : `Hold F: Sabotage alarm panel (${nearPanel.def.label})`));
        if (input.touch && input.hit('KeyF')) mobileAutoHold = kind;
        if (input.down('KeyF') || mobileAutoHold === kind) {
          if (worldHoldKind !== kind) { worldHoldT = 0; worldHoldKind = kind; }
          worldHoldT += dt;
          setStyle(holdBarEl, 'display', 'block');
          setStyle(holdFillEl, 'width', `${Math.min(100, (worldHoldT / dur) * 100).toFixed(1)}%`);
          if (worldHoldT >= dur) {
            worldHoldT = 0; mobileAutoHold = '';
            setStyle(holdBarEl, 'display', 'none');
            if (deact) { audio.panelDeactivate(); ai.silenceAlarm(); }
            else nearPanel.sabotage(false);
          }
        } else {
          worldHoldT = 0;
        }
      } else if (nearZip) {
        worldHoldT = 0; mobileAutoHold = '';
        setStyle(promptEl, 'display', 'block');
        setText(promptEl, input.touch ? `Tap ACTION: Zipline (${nearZip.label})` : `F: Ride zipline (${nearZip.label})`);
        if (input.hit('KeyF')) {
          player.startZipline(nearZip);
          hud.feed('RIDING ZIPLINE · [SPACE] DROP', 'info');
        }
      } else if (nearDoor) {
        worldHoldT = 0; mobileAutoHold = '';
        setStyle(promptEl, 'display', 'block');
        setText(promptEl, nearDoor.open ? 'F: Close door' : 'F: Open door');
        if (input.hit('KeyF')) nearDoor.toggle(player.pos);
      } else if (nearBody) {
        const dur = 0.9, kind = `body:${nearBody.id}`;
        setStyle(promptEl, 'display', 'block');
        setText(promptEl, input.touch ? 'Tap ACTION: Hide body' : 'Hold F: Hide body');
        if (input.touch && input.hit('KeyF')) mobileAutoHold = kind;
        if (input.down('KeyF') || mobileAutoHold === kind) {
          if (worldHoldKind !== kind) { worldHoldT = 0; worldHoldKind = kind; }
          worldHoldT += dt;
          setStyle(holdBarEl, 'display', 'block');
          setStyle(holdFillEl, 'width', `${Math.min(100, (worldHoldT / dur) * 100).toFixed(1)}%`);
          if (worldHoldT >= dur) {
            worldHoldT = 0; mobileAutoHold = '';
            setStyle(holdBarEl, 'display', 'none');
            nearBody.hideBody();
            audio.step(0.35, 'prone');
            hud.feed('BODY HIDDEN FROM PATROLS', 'good');
          }
        } else {
          worldHoldT = 0;
        }
      } else {
        worldHoldT = 0; mobileAutoHold = '';
      }

      pickups.update(dt, input, player.pos);
      if (!mission.mapOpen) weapons.update(dt, input);
      rend.setAimBlurAttenuation(weapons.isScopedAiming ? 1 : (weapons as any).ads ?? 0);
    } else {
      built.update(time, dt, camera, ai.alarm);
    }

    if (started && swoop < 1) {
      swoop = Math.min(1, swoop + dt / 1.6); const k = 1 - Math.pow(1 - swoop, 3);
      swoopTargetPos.copy(camera.position); swoopTargetQ.copy(camera.quaternion);
      camera.position.lerpVectors(fromPos, swoopTargetPos, k);
      camera.quaternion.slerpQuaternions(fromQ, swoopTargetQ, k);
      if (swoop === 1) { document.body.classList.remove('intro'); hudEl.classList.remove('off'); touch?.show(input.locked && player.health > 0); }
      weapons['view'].visible = false;
    }

    for (let i = 0; i < dummies.length; i++) dummies[i].update(dt);
    mission.update(dt, input);
    if (!alive && deadEl.style.display !== 'flex') {
      uplinkRetryBtn.style.display = savedSnapshot ? 'inline-block' : 'none';
      deadEl.style.display = 'flex';
      input.unlock();
    }
    ai.drawDebug();

    vigT = Math.max(0, vigT - realDt);
    const vigPeak = feel.reduceFlash ? 0.34 : 0.72;
    setStyle(vig, 'opacity', Math.min(vigPeak, Math.max(vigT * 1.4, player.health < 35 ? 0.32 : 0)).toFixed(2));
    setStyle(alarmEl, 'display', ai.alarm ? 'block' : 'none');
    if (ai.alarm) setText(alarmEl, `ALARM ${Math.max(1, Math.ceil(ai.alarmTimer))}s · BREAK AN ALARM BOX · ${ai.squadsLeft ? `${ai.squadsLeft} SQUAD${ai.squadsLeft > 1 ? 'S' : ''} LEFT` : 'NO REINFORCEMENTS'}`);

    const showTherm = rend.thermal || rend.thermalBattery < 0.99;
    setStyle(thermBadge, 'display', showTherm ? 'block' : 'none');
    if (showTherm) {
      setText(thermBadge, `THERMAL [N] · ${rend.thermal ? 'ACTIVE' : 'CHARGING'} ${Math.round(rend.thermalBattery * 100)}%`);
      setStyle(thermBadge, 'border-color', rend.thermal ? '#00f0c8' : 'rgba(255,255,255,0.22)');
    }

    const th = ai.threat();
    if (th && alive) {
      const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw), dx = th.x - player.pos.x, dz = th.z - player.pos.z;
      const ang = Math.atan2(dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw), dx * fx + dz * fz);
      setStyle(detect, 'opacity', Math.min(1, 0.3 + th.level / 100).toFixed(2));
      setStyle(detect, 'transform', `rotate(${ang.toFixed(3)}rad)`);
      setStyle(detect.firstElementChild as HTMLElement, 'border-bottom-color', th.level < 50 ? '#ffc24a' : th.level < 100 ? '#ff9a2f' : '#ff4a3d');
    } else setStyle(detect, 'opacity', '0');

    hud.update(player.yaw, weapons.spreadNow, player.health, player.stance, player.sprinting);
    const inSpot = inSpotlight(player.pos);
    const vis = Math.min(1, lightLevel(player.pos) * (player.stance === 'stand' ? 1 : player.stance === 'crouch' ? 0.55 : 0.3) * (player.sprinting ? 1.25 : player.moving ? 1 : 0.7) / 1.25);
    hud.update2(dt, vis, player.pos.x, player.pos.z, player.yaw, inSpot);
    hud.updateVitals(player.stamina, player.winded, player.medkits, player.healing, weapons.holdingBreath);
    if (started && !mission.won && !extracting) {
      hud.updateTags(camera, ai, player.pos);
      hud.updateRadar(dt, player, ai, mission, built.searchlights, noises);
    }
    if (started) {
      if (playing) ambience?.update(dt);
      if (body) {
        bodyState.exertion = 1 - player.stamina;
        bodyState.holding = weapons.holdingBreath;
        bodyState.gasp = weapons.consumeGasp();
        bodyState.health = player.health;
        bodyState.alive = alive;
        body.update(dt, bodyState);
      }
    }
    music.setIntensity(!alive || mission.won ? 0 : ai.alarm ? 1 : th ? 0.25 + Math.min(1, th.level / 100) * 0.5 : 0);
    rend.render(realDt, started ? player.pos : yard);
    input.endFrame();

    if (playing) {
      const q = rend.autoTune(realDt);
      if (q) { toast(`Graphics lowered to ${q} to keep it smooth (change in pause menu)`); paintQ(); }
    }
    acc += realDt; frames++;
    if (acc >= 0.5) {
      const info = rend.gl.info.render;
      setText(
        fpsEl,
        `${Math.round(frames / acc)} fps (${rend.avgFrameMs.toFixed(1)}ms) · ${info.calls} draws · ${Math.round(info.triangles / 1000)}k tris · ${rend.gpuVendor} · ${rend.quality} · ${rend.upscaleLabel}${rend.motionBlur ? ' · BLUR' : ''}`
      );
      acc = frames = 0;
    }
  });
}
boot();
