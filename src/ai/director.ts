import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { audio } from '../core/audio';
import { emitNoise, noises, type NoiseEvent } from '../core/noise';
import { SURFACE_NOISE } from '../core/footsteps';
import { Guard, type GuardOpts } from './guard';
import { SecurityCamera } from './camera';
import { NavGrid } from './nav';
import { DIFF, SOUND } from './config';
import { barks } from './barks';
import { stepGrenade } from '../weapons/grenade';
import type { Hittable } from '../weapons/targets';
import type { Player } from '../player/player';
import type { Ctx } from './perception';
import { dark, env } from '../world/lighting';
import type { FuseBox } from '../world/power';
import type { AlarmPanel } from '../world/tacticalProps';

const LOS_RAY = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
const RECON_RAY = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
const TAG_COS = Math.cos(6.5 * Math.PI / 180);
const ENEMY_NADE_GEO = new THREE.SphereGeometry(0.07, 10, 8);
const ENEMY_NADE_MAT = new THREE.MeshStandardMaterial({ color: 0x3b2822, emissive: 0xff2a18, emissiveIntensity: 1.8, roughness: 0.5 });

interface EnemyGrenade { p: THREE.Vector3; v: THREE.Vector3; t: number; mesh: THREE.Mesh; }

export class AIDirector {
  guards: Guard[] = [];
  cameras: SecurityCamera[] = [];
  alarmPanels: AlarmPanel[] = [];
  alarm = false; alarmDisabled = false; alarmsRaised = 0; alarmTimer = 0; takedowns = 0;
  reinforcementSpawns: GuardOpts[] = [];

  onGuardDeath?: (g: Guard) => void;
  onAlarm?: () => void;
  onAlarmClear?: () => void;
  onReinforcementsCut?: (why: 'cameras' | 'panels') => void;
  onAlarmRunner?: (panelLabel: string) => void;
  onEnemyGrenade?: () => void;
  onDetonate?: (pos: THREE.Vector3, radius: number, maxDmg: number) => void;
  onTag?: (label: string) => void;
  onCameraDestroy?: (c: SecurityCamera) => void;
  onShoot?: (from: THREE.Vector3) => void;
  onSettled?: (g: Guard, at: THREE.Vector3) => void;

  fuseBoxes: FuseBox[] = []; private fixT = [0, 0]; onRepair?: (b: FuseBox) => void;
  /** 0 calm, 1 someone is curious, 2 searching or fighting, 3 alarm. `edge` = seconds the yard stays nervous after trouble; patrols change while it lasts. */
  level = 0; edge = 0; private edgeOn = false; onLevel?: (l: number, edge: boolean) => void; onMissedCheck?: () => void; combats = 0;
  private radioT = 60; private missT = 0; private chatT = 14; private later: { t: number; f: () => void }[] = [];
  private after(t: number, f: () => void) { this.later.push({ t, f }); }
  /** Someone heard or glimpsed something: a nearby mate goes along, a few metres off. */
  private pairUp(g: Guard) {
    let mate: Guard | null = null, bd = 28 * 28; for (const o of this.guards) { if (o === g || o.dead || o.posted || o.state !== 'patrol' || o.fixTarget) continue; const d = o.pos.distanceToSquared(g.pos); if (d < bd) { bd = d; mate = o; } }
    if (!mate) return; const m = mate, at = g.lastHeard;
    this.after(1.9, () => { if (g.dead || g.state !== 'suspicious') return; barks.say('pair', g.id, g.pos, true); this.after(1.2, () => { if (m.dead || m.state !== 'patrol' || g.dead) return; m.onSuspicious = undefined; m.enterSuspicious(new THREE.Vector3(at.x + (Math.random() < 0.5 ? 3 : -3), 0, at.z + 2)); m.onSuspicious = x => this.pairUp(x); }); });
  }
  private tickRadio(dt: number) {
    for (let i = this.later.length - 1; i >= 0; i--) if ((this.later[i].t -= dt) <= 0) this.later.splice(i, 1)[0].f();
    const p = this.player.pos, calm = this.level === 0;
    const near = (max: number, f: (g: Guard) => boolean) => { let b: Guard | null = null, bd = max * max; for (const g of this.guards) if (!g.dead && f(g)) { const d = g.pos.distanceToSquared(p); if (d < bd) { bd = d; b = g; } } return b; };
    if (calm && (this.chatT -= dt) <= 0) { this.chatT = 20 + Math.random() * 24; const g = near(26, x => x.state === 'patrol' && !x.posted && x.route.length < 2 && !x.fixTarget); if (g && barks.say('chat', g.id, g.pos)) g.talkT = 3.4; }
    if (this.alarm) return;
    if ((this.radioT -= dt) <= 0) {
      this.radioT = DIFF.radio * (0.85 + Math.random() * 0.3); const g = near(60, x => x.state === 'patrol'); if (g) barks.say('checkin', g.id, g.pos);
      const gone = this.guards.find(x => x.dead && !x.missed && !x.found && performance.now() - x.diedAt > 15000);
      if (gone) this.after(4.5, () => {
        gone.missed = true; if (this.alarm) return; let s: Guard | null = null, bd = 1e9; for (const o of this.guards) if (!o.dead && !o.posted && o.state === 'patrol') { const d = o.pos.distanceToSquared(gone.home); if (d < bd) { bd = d; s = o; } }
        this.edge = Math.max(this.edge, 75); const c = near(60, x => !x.posted); if (c) barks.say('missed', c.id, c.pos, true);
        if (s) { (s as Guard).receiveIntel(gone.home); this.pairSearch(s as Guard, gone.home); } this.onMissedCheck?.();
      });
    }
  }
  private pairSearch(g: Guard, at: THREE.Vector3) { let m: Guard | null = null, bd = 40 * 40; for (const o of this.guards) if (o !== g && !o.dead && !o.posted && o.state === 'patrol') { const d = o.pos.distanceToSquared(g.pos); if (d < bd) { bd = d; m = o; } } (m as Guard | null)?.receiveIntel(at); }
  private tickLevel(dt: number) {
    let l = this.alarm ? 3 : 0, fight = 0; if (!l) for (const g of this.guards) { if (g.dead) continue; if (g.state === 'combat' || g.state === 'search') { l = 2; break; } if (g.state === 'suspicious') l = 1; }
    for (const g of this.guards) if (g.combats) fight++; this.combats = Math.max(this.combats, fight);
    if (l >= 2) this.edge = Math.max(this.edge, 60); else this.edge = Math.max(0, this.edge - dt);
    const on = this.edge > 0; if (on !== this.edgeOn) { this.edgeOn = on; const poi = this.alarmPanels.map(p => p.standPos).concat(this.fuseBoxes.map(b => b.standPos)); for (const g of this.guards) if (!g.fixTarget) g.setOnEdge(on, on ? poi.filter(q => q.distanceTo(g.pos) < 34).slice(0, 2) : []); }
    if (l !== this.level || on !== this.lastEdge) { this.level = l; this.lastEdge = on; this.onLevel?.(l, on); }
  }
  private lastEdge = false;
  /** Dead zone: cameras there are blind, and after a moment someone walks over to the box. */
  private tickPower(dt: number) {
    for (const c of this.cameras) c.setOffline(dark(c.x));
    for (const b of this.fuseBoxes) {
      if (!b.out) { this.fixT[b.zone] = 7; continue; } if (this.guards.some(g => !g.dead && g.fixTarget === b) || (this.fixT[b.zone] -= dt) > 0) continue; this.fixT[b.zone] = 16;
      let s: Guard | null = null, bd = 1e9; for (const g of this.guards) if (!g.dead && !g.posted && g.state === 'patrol') { const d = g.pos.distanceToSquared(b.standPos); if (d < bd) { bd = d; s = g; } }
      if (s) { (s as Guard).fixTarget = b; (s as Guard).resetPath(); barks.say('power', (s as Guard).id, (s as Guard).pos, true); this.onRepair?.(b); }
    }
  }
  private resetMood() { this.level = 0; this.edge = 0; this.edgeOn = this.lastEdge = false; this.combats = 0; this.radioT = 60; this.chatT = 14; this.later.length = 0; this.onLevel?.(0, false); }

  private reinforced = false;
  private barracksWaveCd = 24;
  /** Barracks squads sent so far this mission (capped by DIFF.squads). */
  private squadsSent = 0;
  /** No more reinforcements: every camera or every alarm box is out. */
  reinforcementsCut = false;
  /** Quiet spell after an alarm is shut off, so it cannot be re-raised the same second. */
  private rearmCd = 0;
  get squadsLeft() { return this.reinforcementsCut ? 0 : Math.max(0, DIFF.squads - this.squadsSent); }
  private runnerDispatchCd = 0;
  private enemyGrenades: EnemyGrenade[] = [];
  private campAnchor = new THREE.Vector3();
  private campTime = 0;
  private enemyNadeCd = 0;
  private thermalOn = false;

  private waveGuards = new Set<Guard>();
  private readonly MAX_WAVE_ALIVE = 8;
  private readonly WAVE_SPAWNS: [number, number][] = [[58, -18], [62, 24], [72, -38], [98, 14], [98, -14], [48, 2]];
  private readonly BARRACKS_DOORS: [number, number][] = [[49, -18.5], [61, -5.5]];
  private ctx: Ctx; private cover: THREE.Vector3[];
  private lastNoise = performance.now(); private alarmKlaxonCd = 0;
  private shareT = new Map<Guard, number>();
  private pathLines: THREE.Group; debug = false;
  private wanting: Guard[] = []; private noiseBuf: NoiseEvent[] = [];
  private pathBudget = 0; private maxShooters = 3;
  private threatBuf = { level: 0, x: 0, z: 0 };
  private reconBuf = { text: '', lock: 0 };
  private reconGuardCol?: RAPIER.Collider;
  private readonly reconPred = (c: RAPIER.Collider) => c !== this.reconGuardCol && !c.isSensor();
  private readonly onAlarmFn = () => this.raiseAlarm();
  private readonly shareFn = (s: Guard) => this.share(s);
  private readonly coverFn = (gg: Guard) => this.pickCover(gg);
  private readonly onBodyFn = (finder: Guard) => this.tryDispatchAlarmRunner(finder.pos);
  private readonly canPathFn = () => (this.pathBudget > 0 ? (this.pathBudget--, true) : false);
  private readonly tokenFreeFn = () => this.wanting.length < this.maxShooters;
  private readonly sortWantingFn = (a: Guard, b: Guard) => a.pos.distanceToSquared(this.player.pos) - b.pos.distanceToSquared(this.player.pos);

  constructor(private scene: THREE.Scene, private world: RAPIER.World, private player: Player, public nav: NavGrid, private registry: Map<number, Hittable>) {
    this.ctx = { world, player };
    this.cover = nav.coverPoints(3);
    this.pathLines = new THREE.Group();
    scene.add(this.pathLines);
  }

  addGuard(o: GuardOpts) {
    const g = new Guard(this.scene, this.world, this.nav, this.registry, o);
    g.coverFn = gg => this.pickCover(gg);
    g.onDeath = () => this.onGuardDeath?.(g); g.onSuspicious = x => this.pairUp(x);
    g.onShoot = from => this.onShoot?.(from); g.onSettled = at => this.onSettled?.(g, at);
    if (this.thermalOn) g.setThermal(true);
    this.guards.push(g);
    return g;
  }

  addCamera(x: number, y: number, z: number, yaw: number, sweep = 0.9) {
    const c = new SecurityCamera(this.scene, this.world, this.registry, x, y, z, yaw, sweep);
    c.onDestroy = cam => this.onCameraDestroy?.(cam);
    this.cameras.push(c);
    return c;
  }

  setThermal(on: boolean) {
    this.thermalOn = on;
    for (const g of this.guards) g.setThermal(on);
  }

  /** Find nearest intact physical wall alarm panel within `maxDist` metres. */
  nearestActivePanel(from: { x: number; z: number }, maxDist = 62): AlarmPanel | null {
    let best: AlarmPanel | null = null, bestD2 = maxDist * maxDist;
    for (let i = 0; i < this.alarmPanels.length; i++) {
      const p = this.alarmPanels[i];
      if (p.sabotaged) continue;
      const dx = p.standPos.x - from.x, dz = p.standPos.z - from.z, d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = p; }
    }
    return best;
  }

  /** Dispatch a nearby non-posted alert guard to physically sprint to an IGI wall alarm switch! */
  private tryDispatchAlarmRunner(nearPos: THREE.Vector3) {
    if (this.alarm || this.alarmDisabled || this.rearmCd > 0 || this.runnerDispatchCd > 0) return;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!g.dead && g.alarmTarget && !g.alarmTarget.sabotaged) return;
    }
    let bestG: Guard | null = null, bestPanel: AlarmPanel | null = null, bestScore = 1e9;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (g.dead || g.posted || (g.state !== 'combat' && g.state !== 'search')) continue;
      if (g.pos.distanceToSquared(nearPos) > 48 * 48) continue;
      const panel = this.nearestActivePanel(g.pos, 58);
      if (!panel) continue;
      const d = g.pos.distanceTo(panel.standPos);
      if (d < bestScore) { bestScore = d; bestG = g; bestPanel = panel; }
    }
    if (bestG && bestPanel) {
      bestG.sendForAlarm(bestPanel);
      this.runnerDispatchCd = 7.5;
      this.onAlarmRunner?.(bestPanel.def.label);
    }
  }

  raiseAlarm() {
    if (this.alarmDisabled || this.rearmCd > 0) return;
    if (!this.alarm) {
      this.alarm = true; this.alarmTimer = 50; this.alarmsRaised++;
      this.barracksWaveCd = 16;
      this.alarmKlaxonCd = 0;
      this.onAlarm?.();
    } else {
      this.alarmTimer = Math.max(this.alarmTimer, 25);
    }
    for (const g of this.guards) {
      g.alarmTarget = null;
      if (g.pos.distanceToSquared(this.player.pos) < 85 * 85) g.receiveIntel(this.player.pos);
    }
    if (!this.reinforced && !this.reinforcementsCut) {
      this.reinforced = true;
      for (const s of this.reinforcementSpawns) {
        const g = this.addGuard(s);
        g.receiveIntel(this.player.pos);
      }
    }
  }

  silenceAlarm() {
    if (!this.alarm) return;
    this.alarm = false; this.alarmTimer = 0; this.rearmCd = 20;
    for (const g of this.guards) {
      g.alarmTarget = null;
      if (!g.dead && g.state === 'search') { g.awareness = 35; }
    }
    this.onAlarmClear?.();
  }

  /** A wall box was broken (shot or sabotaged): kills a live alarm; with every box gone the alarm can never sound again. */
  onPanelBroken() {
    this.silenceAlarm();
    if (this.alarmPanels.length && this.alarmPanels.every(p => p.sabotaged)) { this.alarmDisabled = true; this.cutReinforcements('panels'); }
  }
  private cutReinforcements(why: 'cameras' | 'panels') {
    if (this.reinforcementsCut) return;
    this.reinforcementsCut = true;
    this.silenceAlarm();
    this.onReinforcementsCut?.(why);
  }

  /** Serializable snapshot for IGI 2 Map Computer Tactical Uplink Save / Restore! */
  saveState() {
    return {
      alarm: this.alarm,
      alarmsRaised: this.alarmsRaised,
      alarmTimer: this.alarmTimer,
      reinforced: this.reinforced,
      squadsSent: this.squadsSent, reinforcementsCut: this.reinforcementsCut, alarmDisabled: this.alarmDisabled,
      takedowns: this.takedowns, combats: this.combats, power: this.fuseBoxes.map(b => b.out),
      camerasDisabled: this.cameras.map(c => ({ disabled: c.disabled, destroyed: c.destroyed, tagged: c.tagged })),
      panelsSabotaged: this.alarmPanels.map(p => p.sabotaged),
      guards: this.guards.map(g => ({
        o: g.o,
        x: g.pos.x, y: g.pos.y, z: g.pos.z,
        yaw: g.yaw, hp: g.hp, dead: g.dead, missed: g.missed, home: g.home.toArray(), bodyHidden: g.bodyHidden,
        tagged: g.tagged, state: g.state,
      })),
    };
  }

  loadState(s: ReturnType<AIDirector['saveState']>) {
    for (const g of this.guards) g.dispose();
    this.guards.length = 0;
    this.waveGuards.clear();
    for (const eg of this.enemyGrenades) this.scene.remove(eg.mesh);
    this.enemyGrenades.length = 0;

    this.alarm = s.alarm; this.alarmsRaised = s.alarmsRaised; this.alarmTimer = s.alarmTimer;
    this.reinforced = s.reinforced; this.takedowns = s.takedowns;
    this.squadsSent = s.squadsSent; this.reinforcementsCut = s.reinforcementsCut; this.alarmDisabled = s.alarmDisabled; this.rearmCd = 0; const fought = s.combats; this.resetMood(); this.combats = fought; s.power.forEach((o, i) => this.fuseBoxes[i]?.reset(o));
    s.camerasDisabled.forEach((cs, i) => {
      const cam = this.cameras[i];
      if (!cam) return;
      cam.reset();
      cam.tagged = cs.tagged;
      if (cs.disabled) cam.disable();
      cam.destroyed = cs.destroyed;
    });
    s.panelsSabotaged.forEach((sab, i) => {
      const p = this.alarmPanels[i];
      if (!p) return;
      p.reset();
      if (sab) { p.sabotaged = true; p.hp = 0; }
    });
    for (const gs of s.guards) {
      const g = this.addGuard({ ...gs.o, x: gs.x, y: gs.y, z: gs.z, yaw: gs.yaw });
      g.tagged = gs.tagged; g.missed = gs.missed; g.home.fromArray(gs.home);
      if (gs.dead) {
        const cb = g.onDeath; g.onDeath = undefined; g.silentDie(); g.onDeath = cb; if (gs.bodyHidden) g.hideBody();
      } else {
        g.hp = gs.hp;
      }
    }
  }

  reset(guardDefs: GuardOpts[]) {
    for (const g of this.guards) g.dispose();
    this.guards.length = 0;
    for (const c of this.cameras) c.reset();
    for (const p of this.alarmPanels) p.reset();
    for (const eg of this.enemyGrenades) this.scene.remove(eg.mesh);
    this.enemyGrenades.length = 0;
    this.alarm = false; this.alarmTimer = 0; this.alarmsRaised = 0;
    this.reinforced = false; this.squadsSent = 0; this.reinforcementsCut = false; this.alarmDisabled = false; this.rearmCd = 0; this.takedowns = 0; this.waveGuards.clear();
    this.barracksWaveCd = 24; this.runnerDispatchCd = 0; this.campTime = 0; this.enemyNadeCd = 0;
    this.resetMood(); this.shareT.clear(); this.lastNoise = performance.now();
    for (const gd of guardDefs) this.addGuard({ ...gd, role: gd.role ?? 'guard' });
  }

  spawnAssaultWave(target: THREE.Vector3, count: number, includeOfficer = false) {
    for (const g of this.waveGuards) if (g.dead) this.waveGuards.delete(g);
    const pPos = this.player.pos;
    for (const g of this.guards) {
      if (!g.dead && g.state !== 'combat' && g.pos.distanceToSquared(target) < 75 * 75) g.receiveIntel(target);
    }
    const candidates = this.WAVE_SPAWNS.filter(([x, z]) => Math.hypot(x - pPos.x, z - pPos.z) > 18);
    if (!candidates.length) return;
    let spawned = 0;
    for (let i = 0; i < count && this.waveGuards.size < this.MAX_WAVE_ALIVE; i++) {
      const [sx, sz] = candidates[i % candidates.length];
      const role: 'guard' | 'officer' = includeOfficer && i === 0 ? 'officer' : 'guard';
      const g = this.addGuard({ x: sx + (Math.random() - 0.5) * 2.5, z: sz + (Math.random() - 0.5) * 2.5, role, yaw: Math.atan2(-(target.x - sx), -(target.z - sz)) });
      g.receiveIntel(target);
      this.waveGuards.add(g);
      spawned++;
    }
    return spawned;
  }

  /** Silent close-quarters takedown target: close guard who isn't alerted OR is facing away (`F` prompt). */
  takedownTarget(playerPos: THREE.Vector3, playerFwd: THREE.Vector3): Guard | null {
    let best: Guard | null = null, bestD2 = 2.25 * 2.25;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i]; if (g.dead) continue;
      if (Math.abs(g.pos.y - playerPos.y) > 1.45) continue;
      const dx = g.pos.x - playerPos.x, dz = g.pos.z - playerPos.z, d2 = dx * dx + dz * dz;
      if (d2 >= bestD2 || d2 < 1e-4) continue;
      const d = Math.sqrt(d2), ux = dx / d, uz = dz / d;
      if (ux * playerFwd.x + uz * playerFwd.z < 0.32) continue;
      const gfx = -Math.sin(g.yaw), gfz = -Math.cos(g.yaw);
      const facingAway = gfx * ux + gfz * uz > -0.15; // guard's forward points roughly same direction as player->guard!
      if (g.state === 'combat' && !facingAway) continue;
      bestD2 = d2; best = g;
    }
    return best;
  }

  /** Equippable M9 Combat Knife (`LMB` strike): instant silent lethal kill from behind/unalerted, or 55 slash dmg head-on! */
  onStab?: (at: THREE.Vector3) => void;
  meleeStrike(origin: THREE.Vector3, dir: THREE.Vector3): 'silent' | 'hit' | 'miss' {
    let best: Guard | null = null, bestD2 = 2.4 * 2.4;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i]; if (g.dead) continue;
      if (Math.abs(g.pos.y + 1.0 - origin.y) > 1.6) continue;
      const dx = g.pos.x - origin.x, dz = g.pos.z - origin.z, d2 = dx * dx + dz * dz;
      if (d2 >= bestD2 || d2 < 1e-4) continue;
      const d = Math.sqrt(d2), ux = dx / d, uz = dz / d;
      if (ux * dir.x + uz * dir.z < 0.42) continue;
      bestD2 = d2; best = g;
    }
    if (!best) return 'miss';
    const dx = best.pos.x - origin.x, dz = best.pos.z - origin.z, d = Math.hypot(dx, dz) || 1;
    const gfx = -Math.sin(best.yaw), gfz = -Math.cos(best.yaw);
    const behindOrUnaware = (gfx * (dx / d) + gfz * (dz / d)) > -0.12 || best.state === 'patrol' || best.state === 'suspicious';
    this.onStab?.(new THREE.Vector3(best.pos.x - dx / d * 0.12, best.pos.y + (behindOrUnaware ? 1.5 : 1.25), best.pos.z - dz / d * 0.12));
    if (behindOrUnaware) {
      best.silentDie();
      this.takedowns++;
      return 'silent';
    }
    best.takeHit(55, false, this.player.pos, true);
    return 'hit';
  }

  /** Nearby unhidden dead guard body that can be hidden/stashed (`Hold F: Hide body`). */
  hideableBodyTarget(playerPos: THREE.Vector3): Guard | null {
    let best: Guard | null = null, bestD2 = 2.1 * 2.1;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!g.dead || g.bodyHidden) continue;
      if (Math.abs(g.pos.y - playerPos.y) > 1.5) continue;
      const dx = g.pos.x - playerPos.x, dz = g.pos.z - playerPos.z, d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = g; }
    }
    return best;
  }

  recon(origin: THREE.Vector3, dir: THREE.Vector3, dt: number): { text: string; lock: number } {
    let bestG: Guard | null = null, bestC: SecurityCamera | null = null, bestDot = TAG_COS, bestDist = 300;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i]; if (g.dead) continue;
      const dx = g.pos.x - origin.x, dy = g.pos.y + 1.25 - origin.y, dz = g.pos.z - origin.z;
      const d = Math.hypot(dx, dy, dz); if (d > 280 || d < 2) continue;
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (dot > bestDot) {
        RECON_RAY.origin.x = origin.x; RECON_RAY.origin.y = origin.y; RECON_RAY.origin.z = origin.z;
        RECON_RAY.dir.x = dx / d; RECON_RAY.dir.y = dy / d; RECON_RAY.dir.z = dz / d;
        this.reconGuardCol = g.collider;
        const hit = this.world.castRay(RECON_RAY, d - 0.5, true, undefined, undefined, this.player.col, undefined, this.reconPred);
        if (!hit) { bestDot = dot; bestG = g; bestC = null; bestDist = d; }
      }
    }
    for (let i = 0; i < this.cameras.length; i++) {
      const c = this.cameras[i]; if (c.disabled) continue;
      const dx = c.x - origin.x, dy = c.y - origin.y, dz = c.z - origin.z;
      const d = Math.hypot(dx, dy, dz); if (d > 220 || d < 2) continue;
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (dot > bestDot) { bestDot = dot; bestC = c; bestG = null; bestDist = d; }
    }
    if (bestG) {
      const role = bestG.role.toUpperCase();
      if (!bestG.tagged) {
        bestG.tagProgress = Math.min(1, bestG.tagProgress + dt * 2.4);
        if (bestG.tagProgress >= 1) { bestG.tagged = true; audio.tag(); this.onTag?.(`${role} TAGGED`); }
      }
      this.reconBuf.text = `${Math.round(bestDist)} m · ${role}${bestG.tagged ? ' [TAGGED]' : ''}`;
      this.reconBuf.lock = bestG.tagged ? 1 : bestG.tagProgress;
      return this.reconBuf;
    }
    if (bestC) {
      if (!bestC.tagged) {
        bestC.tagProgress = Math.min(1, bestC.tagProgress + dt * 2.4);
        if (bestC.tagProgress >= 1) { bestC.tagged = true; audio.tag(); this.onTag?.('CAMERA TAGGED'); }
      }
      this.reconBuf.text = `${Math.round(bestDist)} m · CAMERA${bestC.tagged ? ' [TAGGED]' : ''}`;
      this.reconBuf.lock = bestC.tagged ? 1 : bestC.tagProgress;
      return this.reconBuf;
    }
    RECON_RAY.origin.x = origin.x; RECON_RAY.origin.y = origin.y; RECON_RAY.origin.z = origin.z;
    RECON_RAY.dir.x = dir.x; RECON_RAY.dir.y = dir.y; RECON_RAY.dir.z = dir.z;
    const hit = this.world.castRay(RECON_RAY, 340, true, undefined, undefined, this.player.col);
    this.reconBuf.text = hit ? `${Math.round(hit.timeOfImpact)} m` : '--- m';
    this.reconBuf.lock = 0;
    return this.reconBuf;
  }

  private pickCover(g: Guard): THREE.Vector3 | null {
    const p = this.player.camPos; let best: THREE.Vector3 | null = null, bd = 1e9, n = 0;
    const gDist = g.pos.distanceTo(p) + 1.5;
    for (let i = 0; i < this.cover.length; i++) {
      const c = this.cover[i], dg = c.distanceTo(g.pos);
      if (dg > 10 || dg < 1) continue;
      const dp = c.distanceTo(p); if (dp < 6 || dp > 45 || dp > gDist) continue;
      if (++n > 60) break;
      if (this.blocksLos(p, c) && dg < bd) { bd = dg; best = c; }
    }
    return best;
  }
  private blocksLos(from: THREE.Vector3, c: THREE.Vector3) {
    const dx = c.x - from.x, dy = 1.1 - from.y, dz = c.z - from.z, len = Math.hypot(dx, dy, dz) || 1;
    LOS_RAY.origin.x = from.x; LOS_RAY.origin.y = from.y; LOS_RAY.origin.z = from.z;
    LOS_RAY.dir.x = dx / len; LOS_RAY.dir.y = dy / len; LOS_RAY.dir.z = dz / len;
    return !!this.world.castRay(LOS_RAY, Math.max(0.1, len - 0.2), true, undefined, undefined, this.player.col);
  }

  /** Lob a live blinking-LED frag grenade from a combat guard to flush a cover-camping player! */
  private tryEnemyFlushGrenade(dt: number, anyCombat: boolean, anySeeing: boolean) {
    this.enemyNadeCd = Math.max(0, this.enemyNadeCd - dt);
    const pPos = this.player.pos;
    if (!anyCombat || anySeeing) {
      this.campTime = Math.max(0, this.campTime - dt * 1.5);
      return;
    }
    if (pPos.distanceToSquared(this.campAnchor) > 3.4 * 3.4) {
      this.campAnchor.copy(pPos);
      this.campTime = 0;
      return;
    }
    this.campTime += dt;
    if (this.campTime < 6.2 || this.enemyNadeCd > 0) return;

    // Pick a combat guard within 9..26 m to lob a flushing frag grenade
    let thrower: Guard | null = null;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (g.dead || g.posted || g.state !== 'combat') continue;
      const d = g.pos.distanceTo(pPos);
      if (d >= 9 && d <= 26) { thrower = g; break; }
    }
    if (!thrower) return;

    this.campTime = 0;
    this.enemyNadeCd = 16;
    barks.say('grenade', thrower.id, thrower.pos, true);
    audio.pin();
    this.onEnemyGrenade?.();

    const from = thrower.pos.clone().setY(thrower.pos.y + 1.55);
    const dx = pPos.x - from.x, dz = pPos.z - from.z, dist = Math.hypot(dx, dz) || 1;
    const flightT = THREE.MathUtils.clamp(dist / 13.5, 0.9, 1.85);
    const vx = (dx / flightT) * (0.94 + Math.random() * 0.12);
    const vz = (dz / flightT) * (0.94 + Math.random() * 0.12);
    const vy = (pPos.y + 0.3 - from.y) / flightT + 0.5 * 18 * flightT * 0.52;
    const mesh = new THREE.Mesh(ENEMY_NADE_GEO, ENEMY_NADE_MAT);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.enemyGrenades.push({ p: from, v: new THREE.Vector3(vx, Math.min(11, vy), vz), t: 2.35, mesh });
  }

  /** Below 1 when looking through a scope, so distant guards stay detailed. */
  zoom = 1;
  update(dt: number, camPos?: THREE.Vector3, frustum?: THREE.Frustum) {
    const now = performance.now(), pPos = this.player.pos;
    this.runnerDispatchCd = Math.max(0, this.runnerDispatchCd - dt);
    this.rearmCd = Math.max(0, this.rearmCd - dt);

    this.noiseBuf.length = 0;
    for (let i = 0; i < noises.length; i++) if (noises[i].time > this.lastNoise) this.noiseBuf.push(noises[i]);
    this.lastNoise = now;

    // Surface-coupled player movement noise (railway gravel & hollow metal amplify footsteps; grass dampens them!)
    const surf = audio.surfaceAt(pPos.x, pPos.y, pPos.z);
    const surfMul = SURFACE_NOISE[surf] ?? 1.0;
    const baseStep = !this.player.moving || this.player.ziplining
      ? 0
      : this.player.sprinting
        ? SOUND.sprint
        : this.player.stance === 'stand'
          ? SOUND.walk
          : this.player.stance === 'crouch'
            ? (surf === 'gravel' || surf === 'metal' ? SOUND.crouch : 0)
            : 0;
    const stepR = baseStep * surfMul * env.hearing;

    this.wanting.length = 0;
    let anySeeing = false, anyCombat = false;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!g.dead && g.state === 'combat') {
        anyCombat = true;
        if (g.sees) anySeeing = true;
        if (g.wantsShot) this.wanting.push(g);
      }
    }
    this.maxShooters = DIFF.maxShooters ?? 3;
    if (this.wanting.length > 1) this.wanting.sort(this.sortWantingFn);
    for (let i = 0; i < this.wanting.length; i++) this.wanting[i].canShoot = i < this.maxShooters;

    // Dispatch an IGI 2 physical alarm runner when combat erupts!
    if (anyCombat && !this.alarm) this.tryDispatchAlarmRunner(pPos);

    this.pathBudget = 2; this.tickRadio(dt); this.tickLevel(dt); this.tickPower(dt);

    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (g.dead) { g.animate(dt, camPos, frustum, this.zoom); continue; }
      const dist = g.pos.distanceTo(pPos);
      {
        if (g.state !== 'combat') {
          for (let j = 0; j < this.noiseBuf.length; j++) {
            const e = this.noiseBuf[j];
            if (g.pos.distanceTo(e.pos) < e.radius * (e.radius > 40 ? 1 : env.hearing)) {
              g.hear(e.pos, e.radius >= 12 && e.radius <= 14);
              // Loud unsuppressed gunfire (>50m noise) also prompts nearby patrols to trigger alarm panels!
              if (e.radius >= 75 && !this.alarm && g.pos.distanceTo(e.pos) < 38) {
                g.receiveIntel(e.pos);
                this.tryDispatchAlarmRunner(e.pos);
              }
            }
          }
          if (stepR && dist < stepR) g.hear(pPos);
        }
        g.update(dt, this.ctx, this.guards, this.onAlarmFn, this.shareFn, this.coverFn, this.tokenFreeFn, this.canPathFn, this.onBodyFn);
      }
      g.animate(dt, camPos, frustum, this.zoom);
    }

    for (let i = 0; i < this.cameras.length; i++) this.cameras[i].update(dt, this.ctx, this.onAlarmFn);
    if (!this.reinforcementsCut && this.cameras.length && this.cameras.every(c => c.disabled)) this.cutReinforcements('cameras');

    // Update enemy cover-flushing frag grenades
    this.tryEnemyFlushGrenade(dt, anyCombat, anySeeing);
    for (let i = this.enemyGrenades.length - 1; i >= 0; i--) {
      const eg = this.enemyGrenades[i];
      eg.t -= dt;
      stepGrenade(this.world, eg.p, eg.v, dt, () => { audio.bounce(); emitNoise(eg.p, 12); });
      eg.mesh.position.copy(eg.p);
      if (eg.t <= 0) {
        this.scene.remove(eg.mesh);
        this.enemyGrenades.splice(i, 1);
        this.onDetonate?.(eg.p, 7.5, Math.round(DIFF.dmg * 4.2));
      }
    }

    // Active Compound Alarm: spatialized dual-horn klaxons from nearest intact speaker pole + periodic Barracks squad waves!
    if (this.alarm) {
      if (anySeeing) this.alarmTimer = Math.max(this.alarmTimer, 25);
      else {
        this.alarmTimer -= dt;
        if (this.alarmTimer <= 0) {
          this.silenceAlarm();
          for (const g of this.guards) if (!g.dead && g.state === 'search') { g.state = 'patrol'; g.setIcon(null); g.awareness = 20; }
        }
      }
      this.alarmKlaxonCd -= dt;
      if (this.alarmKlaxonCd <= 0) {
        const nearestPanel = this.nearestActivePanel(pPos, 240);
        audio.klaxonAt(nearestPanel?.sirenPos);
        this.alarmKlaxonCd = 1.45;
      }
      // Barracks send a limited number of 2-man squads per mission; breaking a box or the cameras stops them
      this.barracksWaveCd -= dt;
      if (this.barracksWaveCd <= 0 && this.squadsLeft > 0) {
        this.barracksWaveCd = DIFF.squadGap; this.squadsSent++;
        for (const g of this.waveGuards) if (g.dead) this.waveGuards.delete(g);
        if (this.waveGuards.size < this.MAX_WAVE_ALIVE - 1) {
          for (let k = 0; k < 2; k++) {
            const [bx, bz] = this.BARRACKS_DOORS[k % this.BARRACKS_DOORS.length];
            if (Math.hypot(bx - pPos.x, bz - pPos.z) > 14) {
              const ng = this.addGuard({ x: bx, z: bz, role: 'guard' });
              ng.receiveIntel(pPos);
              this.waveGuards.add(ng);
            }
          }
        }
      }
    }
  }

  private share(g: Guard) {
    const t = this.shareT.get(g) ?? 0, now = performance.now();
    if (now - t < 500) return;
    this.shareT.set(g, now); let told = false;
    for (const o of this.guards) {
      if (o !== g && !o.dead && o.state !== 'combat' && o.pos.distanceToSquared(g.pos) < 32 * 32) { o.receiveIntel(this.player.pos); told = true; }
    }
    if (told) this.after(2.6, () => { if (!g.dead) barks.say('report', g.id, g.pos, true); });
  }

  threat(): { level: number; x: number; z: number } | null {
    let bestLvl = 5, bx = 0, bz = 0, found = false;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!g.dead && g.awareness > bestLvl) { bestLvl = g.awareness; bx = g.pos.x; bz = g.pos.z; found = true; }
    }
    for (let i = 0; i < this.cameras.length; i++) {
      const c = this.cameras[i];
      if (!c.disabled && c.awareness > bestLvl) { bestLvl = c.awareness; bx = c.x; bz = c.z; found = true; }
    }
    if (!found) return null;
    this.threatBuf.level = bestLvl; this.threatBuf.x = bx; this.threatBuf.z = bz;
    return this.threatBuf;
  }

  get kills() { return this.guards.filter(g => g.dead).length; }
  toggleDebug() { this.debug = !this.debug; this.pathLines.visible = this.debug; }
  drawDebug() {
    if (!this.debug) return;
    while (this.pathLines.children.length) {
      const ch = this.pathLines.children.pop() as THREE.Line;
      ch.geometry.dispose(); (ch.material as THREE.Material).dispose();
    }
    for (const g of this.guards) {
      const pts = (g as any).path as THREE.Vector3[]; if (!pts?.length || g.dead) continue;
      this.pathLines.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([g.pos.clone().setY(0.3), ...pts.map(p => p.clone().setY(0.3))]),
        new THREE.LineBasicMaterial({ color: g.alarmTarget ? 0xff9500 : g.state === 'combat' ? 0xff3030 : 0x30ff60 })
      ));
    }
  }
}
