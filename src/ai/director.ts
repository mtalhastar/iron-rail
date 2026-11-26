import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { audio } from '../core/audio';
import { noises } from '../core/noise';
import { Guard, type GuardOpts } from './guard';
import { SecurityCamera } from './camera';
import { NavGrid } from './nav';
import { SOUND } from './config';
import type { Hittable } from '../weapons/targets';
import type { Player } from '../player/player';
import type { Ctx } from './perception';

/** Owns every guard and camera: ticks them (with distance LOD), shares intel, hands out shooting tokens, runs the alarm. */
export class AIDirector {
  guards: Guard[] = []; cameras: SecurityCamera[] = []; alarm = false; alarmDisabled = false; alarmsRaised = 0;
  reinforcementSpawns: GuardOpts[] = []; onGuardDeath?: (g: Guard) => void; private reinforced = false;
  private ctx: Ctx; private cover: THREE.Vector3[]; private lastNoise = performance.now(); private alarmBeep = 0; private shareT = new Map<Guard, number>();
  private pathLines: THREE.Group; debug = false;
  constructor(private scene: THREE.Scene, private world: RAPIER.World, private player: Player, public nav: NavGrid, private registry: Map<number, Hittable>) {
    this.ctx = { world, player }; this.cover = nav.coverPoints(3); this.pathLines = new THREE.Group(); scene.add(this.pathLines);
  }
  addGuard(o: GuardOpts) { const g = new Guard(this.scene, this.world, this.nav, this.registry, o); g.coverFn = gg => this.pickCover(gg); g.onDeath = () => this.onGuardDeath?.(g); this.guards.push(g); return g; }
  addCamera(x: number, y: number, z: number, yaw: number) { const c = new SecurityCamera(this.scene, x, y, z, yaw); this.cameras.push(c); return c; }

  raiseAlarm() {
    if (this.alarm || this.alarmDisabled) return;
    this.alarm = true; this.alarmsRaised++;
    for (const g of this.guards) g.receiveIntel(this.player.pos);
    if (!this.reinforced) { this.reinforced = true; for (const s of this.reinforcementSpawns) { const g = this.addGuard(s); g.receiveIntel(this.player.pos); } }
  }
  /** cover point near the guard that blocks the player's line of sight */
  private pickCover(g: Guard): THREE.Vector3 | null {
    const p = this.player.camPos; let best: THREE.Vector3 | null = null, bd = 1e9, n = 0;
    for (const c of this.cover) {
      const dg = c.distanceTo(g.pos); if (dg > 10 || dg < 1) continue; const dp = c.distanceTo(p); if (dp < 6 || dp > 45) continue;
      if (dp > g.pos.distanceTo(p) + 1.5) continue; // never fall back away from the player
      if (++n > 60) break;
      if (this.blocksLos(p, c) && dg < bd) { bd = dg; best = c; }
    }
    return best;
  }
  private blocksLos(from: THREE.Vector3, c: THREE.Vector3) {
    const to = new THREE.Vector3(c.x, 1.1, c.z).sub(from), len = to.length(); to.divideScalar(len);
    return !!this.world.castRay(new RAPIER.Ray(from, to), len - 0.2, true, undefined, undefined, this.player.col);
  }

  update(dt: number) {
    const now = performance.now(), pPos = this.player.pos;
    // sounds this frame
    const events = noises.filter(n => n.time > this.lastNoise); this.lastNoise = now;
    const stepR = this.player.moving && this.player.stance === 'stand' ? (this.player.sprinting ? SOUND.sprint : SOUND.walk) : 0;
    let tokens = 3; const shooters = this.guards.filter(g => g.state === 'combat' && g.canShoot && !g.dead).length; tokens -= shooters;
    // token grant: closest wanting guards first
    const wanting = this.guards.filter(g => g.state === 'combat' && g.wantsShot && !g.dead).sort((a, b) => a.pos.distanceTo(pPos) - b.pos.distanceTo(pPos));
    wanting.forEach((g, i) => { g.canShoot = i < 3; });
    for (const g of this.guards) {
      if (g.dead) { g.animate(dt); continue; }
      const dist = g.pos.distanceTo(pPos), interval = g.state === 'combat' || dist < 60 ? 0 : 0.2;
      g.tick += dt;
      if (g.tick >= interval) {
        for (const e of events) if (g.pos.distanceTo(e.pos) < e.radius && !(g.state === 'combat')) g.hear(e.pos);
        if (stepR && dist < stepR) g.hear(pPos);
        g.update(g.tick, this.ctx, this.guards, () => this.raiseAlarm(), s => this.share(s), gg => this.pickCover(gg), () => wanting.length < 3);
        g.tick = 0;
      }
      g.animate(dt);
    }
    for (const c of this.cameras) c.update(dt, this.ctx, () => this.raiseAlarm());
    if (this.alarm) { this.alarmBeep -= dt; if (this.alarmBeep <= 0) { audio.alarm(); this.alarmBeep = 0.8; } }
  }
  private share(g: Guard) {
    const t = this.shareT.get(g) ?? 0, now = performance.now(); if (now - t < 500) return; this.shareT.set(g, now);
    for (const o of this.guards) if (o !== g && !o.dead && o.state !== 'combat' && o.pos.distanceTo(g.pos) < 30) o.receiveIntel(this.player.pos);
  }
  /** Highest awareness among non-dead guards and cameras, for the HUD arrow. */
  threat(): { level: number; x: number; z: number } | null {
    let best: { level: number; x: number; z: number } | null = null;
    for (const g of this.guards) if (!g.dead && g.awareness > 5 && (!best || g.awareness > best.level)) best = { level: g.awareness, x: g.pos.x, z: g.pos.z };
    for (const c of this.cameras) if (!c.disabled && c.awareness > 5 && (!best || c.awareness > best.level)) best = { level: c.awareness, x: c.x, z: c.z };
    return best;
  }
  get kills() { return this.guards.filter(g => g.dead).length; }
  /** Dev view (V): draws each guard's current path. */
  toggleDebug() { this.debug = !this.debug; this.pathLines.visible = this.debug; }
  drawDebug() {
    if (!this.debug) return; this.pathLines.clear();
    for (const g of this.guards) { const pts = (g as any).path as THREE.Vector3[]; if (!pts?.length || g.dead) continue; this.pathLines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([g.pos.clone().setY(0.3), ...pts.map(p => p.clone().setY(0.3))]), new THREE.LineBasicMaterial({ color: g.state === 'combat' ? 0xff3030 : 0x30ff60 }))); }
  }
}
