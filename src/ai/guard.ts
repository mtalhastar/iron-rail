import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { audio } from '../core/audio';
import { emitNoise } from '../core/noise';
import type { Hittable } from '../weapons/targets';
import { canSee, type Ctx } from './perception';
import { DIFF, VISION } from './config';
import { lightLevel } from '../world/lighting';
import type { NavGrid } from './nav';
import { assets, Rig, makeWorldRifle } from './characters';
import { barks } from './barks';

export type GState = 'patrol' | 'suspicious' | 'combat' | 'search' | 'dead';
export interface GuardOpts { x: number; y?: number; z: number; route?: [number, number][]; role?: 'guard' | 'officer' | 'sniper'; yaw?: number; }

const mkTex = (ch: string, col: string) => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; g.font = 'bold 56px sans-serif'; g.fillStyle = col; g.textAlign = 'center'; g.fillText(ch, 32, 52); g.lineWidth = 3; g.strokeStyle = '#000'; g.strokeText(ch, 32, 52); return new THREE.CanvasTexture(c); };
const TEX = { '?': mkTex('?', '#ffd23f'), '!': mkTex('!', '#ff3b30') };
let gid = 0;

export class Guard implements Hittable {
  id = gid++; hp = 100; onDeath?: () => void; state: GState = 'patrol'; awareness = 0;
  mesh = new THREE.Group(); yaw: number; role: 'guard' | 'officer' | 'sniper';
  lastKnown = new THREE.Vector3(); hasLast = false; lastSeen = 0; // seconds since player visible
  collider: RAPIER.Collider; body: RAPIER.RigidBody;
  sees = false; wantsShot = false; canShoot = false; // director grants shooting tokens
  private path: THREE.Vector3[] = []; private pathTimer = 0; private wp = 0; private wait = 0; private lookT = 0;
  private stateT = 0; private reactT = 0; private burst = 0; private burstGap = 0; private mag = 30; private reload = 0;
  private coverPos: THREE.Vector3 | null = null; private coverWait = 0; private coverTimer = 0;
  private searchPoints: THREE.Vector3[] = []; private walkPhase = 0; private flash = 0; private shootCd = 0; private alarmT = 0;
  private legL!: THREE.Mesh; private legR!: THREE.Mesh; private armR!: THREE.Mesh; private armL!: THREE.Mesh; private torso!: THREE.Mesh; private rig?: Rig; private aim = 0;
  private icon: THREE.Sprite; private tracer: THREE.Line; private tracerT = 0; private pathLine?: THREE.Line;
  heardPos: THREE.Vector3 | null = null; reportedBody = new Set<number>(); tick = 0;
  readonly route: THREE.Vector3[]; private mat: THREE.MeshStandardMaterial;

  constructor(private scene: THREE.Scene, private world: RAPIER.World, private nav: NavGrid, registry: Map<number, Hittable>, public o: GuardOpts) {
    this.role = o.role ?? 'guard'; this.yaw = o.yaw ?? 0;
    this.route = (o.route ?? []).map(([x, z]) => new THREE.Vector3(x, o.y ?? 0, z));
    const y0 = o.y ?? 0; this.mesh.position.set(o.x, y0, o.z);
    const col = this.role === 'officer' ? 0x5a3a2a : this.role === 'sniper' ? 0x2f3a2f : 0x3d4a35;
    this.mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.9 });
    if (assets.soldier) { this.rig = new Rig(this.role === 'officer' ? 0xa07a5a : this.role === 'sniper' ? 0x5a6a50 : 0x6f7a58); this.mesh.add(this.rig.group); }
    else {
      const skin = new THREE.MeshStandardMaterial({ color: 0xc89a7a });
      const part = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const b = new THREE.Mesh(geo, m); b.position.set(x, y, z); b.castShadow = true; return b; };
      const limb = (r: number, len: number) => new THREE.CapsuleGeometry(r, len - 2 * r, 6, 12);
      this.torso = part(limb(0.21, 0.66).scale(1.15, 1, 0.68), this.mat, 0, 1.15, 0);
      this.legL = part(limb(0.1, 0.82).translate(0, -0.4, 0), this.mat, -0.12, 0.82, 0); this.legR = part(limb(0.1, 0.82).translate(0, -0.4, 0), this.mat, 0.12, 0.82, 0);
      this.armL = part(limb(0.065, 0.6).translate(0, -0.28, 0), this.mat, -0.32, 1.42, 0); this.armR = part(limb(0.065, 0.6).translate(0, -0.28, 0), this.mat, 0.32, 1.42, 0);
      const head = part(new THREE.SphereGeometry(0.13, 16, 12), skin, 0, 1.64, 0);
      const helmet = part(new THREE.SphereGeometry(0.155, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: 0x2c3326, roughness: 0.8 }), 0, 1.66, 0);
      const gun = makeWorldRifle(); gun.position.set(0.02, -0.5, 0.02); this.armR.add(gun);
      this.mesh.add(this.torso, this.legL, this.legR, this.armL, this.armR, head, helmet);
    }
    this.icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX['?'], depthTest: false, transparent: true })); this.icon.scale.set(0.5, 0.5, 1); this.icon.position.y = 2.25; this.icon.visible = false; this.mesh.add(this.icon);
    this.tracer = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffe9a0 })); this.tracer.visible = false; this.tracer.frustumCulled = false; scene.add(this.tracer);
    scene.add(this.mesh);
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(o.x, y0 + 0.9, o.z));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3), this.body);
    registry.set(this.collider.handle, this);
    this.registry = registry;
    this.mat.userData.base = col;
  }
  private registry: Map<number, Hittable>;
  get pos() { return this.mesh.position; }
  get eye() { return new THREE.Vector3(this.pos.x, this.pos.y + 1.6, this.pos.z); }
  get range() { return this.role === 'sniper' ? VISION.sniperRange : VISION.range; }
  get speed() { return this.state === 'combat' ? 3.6 : this.state === 'search' ? 2.8 : this.state === 'suspicious' ? 2.0 : 1.4; }
  get dead() { return this.state === 'dead'; }
  /** Guards placed up high (watchtowers) and snipers hold their post: they turn and shoot but never walk (they'd walk on air). */
  get posted() { return this.role === 'sniper' || (this.o.y ?? 0) > 0.5; }

  takeHit(dmg: number, head: boolean) {
    if (this.dead) return;
    this.hp -= head ? dmg * 2.5 : dmg; this.mat.emissive.setHex(0xff3322); this.rig?.flash(true); setTimeout(() => { this.mat.emissive.setHex(0); this.rig?.flash(false); }, 90);
    if (this.hp <= 0) { this.die(); return; }
    if (Math.random() < 0.4) barks.say('hit', this.id, this.pos);
    this.heardPos = null; // got shot: knows roughly where from
    if (this.state !== 'combat') this.enterCombat();
  }
  private die() {
    this.state = 'dead'; this.onDeath?.(); this.icon.visible = false; this.tracer.visible = false; emitNoise(this.pos, 10);
    this.world.removeCollider(this.collider, true); this.world.removeRigidBody(this.body); this.registry.delete(this.collider.handle);
    this.mesh.rotation.x = -Math.PI / 2; this.mesh.position.y += 0.2; this.mesh.rotation.order = 'YXZ'; this.mesh.rotation.y = this.yaw;
    if (!this.rig) { this.armR.rotation.x = 0; this.armL.rotation.x = 0; }
  }
  setIcon(s: '?' | '!' | null) { this.icon.visible = !!s; if (s) (this.icon.material as THREE.SpriteMaterial).map = TEX[s]; }
  enterCombat() { if (this.state !== 'combat') { barks.say('contact', this.id, this.pos, true); this.state = 'combat'; this.reactT = DIFF.reaction; this.burst = 0; this.burstGap = 0; this.coverPos = null; this.stateT = 0; this.alarmT = 0; this.setIcon('!'); audio.voice(); } this.awareness = 100; }
  enterSuspicious(at: THREE.Vector3) { if (this.state === 'patrol') { barks.say('suspicious', this.id, this.pos); this.state = 'suspicious'; this.stateT = 0; this.setIcon('?'); audio.voice(); } if (this.state === 'suspicious') { this.heardPos = at.clone(); this.stateT = 0; this.path = []; this.arrived = false; } }
  /** Squad intel / alarm: go check where the player was last known. */
  receiveIntel(at: THREE.Vector3) { if (this.dead || this.state === 'combat') return; this.lastKnown.copy(at); this.hasLast = true; this.state = 'search'; this.stateT = 0; this.path = []; this.arrived = false; this.searchPoints = []; this.setIcon('?'); }
  hear(at: THREE.Vector3) { if (!this.dead && (this.state === 'patrol' || this.state === 'suspicious')) this.enterSuspicious(at); else if (this.state === 'search') { this.lastKnown.copy(at); this.hasLast = true; } }

  private faceTo(p: THREE.Vector3, dt: number, rate = 8) {
    const want = Math.atan2(-(p.x - this.pos.x), -(p.z - this.pos.z)); let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * Math.min(1, dt * rate);
  }
  private stepT = 0; private lastFoot = 0; // >0 while the guard actually moved recently (drives walk/run animation)
  private pathGoal = new THREE.Vector3(1e9, 0, 1e9); private arrived = false;
  /** Walk toward target along the nav grid. Returns true once there (or as close as the grid allows). */
  private goTo(target: THREE.Vector3, dt: number, speedMul = 1, repath = 0.6, faceMove = false) {
    if (this.posted) { this.faceTo(target, dt, 3); return true; }
    this.pathTimer -= dt;
    const newGoal = this.pathGoal.distanceToSquared(target) > 1;
    // re-plan when the goal changed (and the old route is spent or stale), or periodically while still travelling;
    // an unreachable goal is planned once and then treated as reached, instead of re-running A* every frame
    if ((newGoal && (!this.path.length || this.pathTimer <= 0)) || (this.path.length && this.pathTimer <= 0) || (!this.path.length && !this.arrived)) {
      this.path = this.nav.findPath(this.pos, target); this.pathGoal.copy(target); this.pathTimer = repath * 4; this.arrived = false;
      if (!this.path.length) { this.arrived = true; return true; }
    }
    const next = this.path[0]; if (!next) { this.arrived = true; return true; }
    const dx = next.x - this.pos.x, dz = next.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.4) { this.path.shift(); if (!this.path.length) { this.arrived = true; return true; } return false; }
    const step = Math.min(d, this.speed * speedMul * dt);
    this.pos.x += dx / d * step; this.pos.z += dz / d * step; this.walkPhase += step * 2.4; if (step > 1e-4) this.stepT = 0.15;
    if (faceMove || this.state !== 'combat' || !this.sees) this.faceTo(next, dt, faceMove ? 10 : 8);
    return false;
  }

  /** One AI tick. `ctx` gives world + player. lod: seconds this update represents. */
  update(dt: number, ctx: Ctx, others: Guard[], onAlarm: () => void, share: (g: Guard) => void, coverFor: (g: Guard) => THREE.Vector3 | null, tokenFree: () => boolean) {
    if (this.dead) return;
    const p = ctx.player, toP = p.pos.distanceTo(this.pos);
    // ---- perception
    this.sees = canSee(ctx, this.eye, this.yaw, VISION.fov, this.range, this.collider);
    if (this.state === 'combat') this.sees = this.sees || (toP < 6 && canSee(ctx, this.eye, Math.atan2(-(p.pos.x - this.pos.x), -(p.pos.z - this.pos.z)), 360, 6, this.collider));
    if (this.sees) {
      this.lastKnown.copy(p.pos); this.hasLast = true; this.lastSeen = 0;
      if (this.state !== 'combat') {
        const closeness = THREE.MathUtils.clamp(Math.pow(Math.max(0, 1 - toP / this.range), 1.2) * 2.4, 0.1, 2);
        const move = p.sprinting ? 1.5 : p.moving ? 1 : 0.7, stance = p.stance === 'stand' ? 1 : 0.4;
        this.awareness += 80 * DIFF.meter * closeness * move * stance * lightLevel(p.pos) * dt;
        if (this.awareness >= 100) this.enterCombat(); else if (this.awareness >= 50 && this.state === 'patrol') this.enterSuspicious(p.pos);
      }
    } else { this.lastSeen += dt; if (this.state !== 'combat') this.awareness = Math.max(0, this.awareness - 12 * dt); }
    // dead bodies
    for (const o of others) if (o.dead && !this.reportedBody.has(o.id) && this.state !== 'combat' && o.pos.distanceTo(this.pos) < 25) {
      const d = new THREE.Vector3().subVectors(o.pos, this.pos), fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      if ((fx * d.x + fz * d.z) / (Math.hypot(d.x, d.z) || 1) > 0.5 && !ctx.world.castRay(new RAPIER.Ray(this.eye, d.clone().setY(0.4 - 1.6).normalize()), d.length() - 0.5, true, undefined, undefined, this.collider, undefined, c => c !== p.col)) {
        this.reportedBody.add(o.id); barks.say('body', this.id, this.pos, true); this.state = 'search'; this.lastKnown.copy(o.pos); this.hasLast = true; this.stateT = 0; this.path = []; this.arrived = false; this.searchPoints = []; this.setIcon('?'); audio.voice();
        for (const g of others) if (!g.dead && g !== this && g.pos.distanceTo(this.pos) < 30) g.receiveIntel(o.pos);
      }
    }
    // ---- state behaviours
    this.stateT += dt;
    switch (this.state) {
      case 'patrol': this.doPatrol(dt); break;
      case 'suspicious': {
        const at = this.heardPos ?? this.lastKnown; this.raise(true);
        if (this.pos.distanceTo(at) > 2) this.goTo(at, dt, 1); else this.faceTo(at, dt, 3);
        if (this.stateT > 10 && !this.sees) { barks.say('clear', this.id, this.pos); this.state = 'patrol'; this.setIcon(null); this.awareness = 0; this.path = []; this.arrived = false; this.heardPos = null; }
        break;
      }
      case 'search': this.doSearch(dt, coverFor); break;
      case 'combat': this.doCombat(dt, ctx, others, onAlarm, share, coverFor, tokenFree); break;
    }
    if (this.state !== 'combat') { this.canShoot = false; }
  }

  private raise(on: boolean) { this.aim = on ? 1 : 0; if (this.rig) return; this.armR.rotation.x += ((on ? -1.35 : -0.15) - this.armR.rotation.x) * 0.25; this.armL.rotation.x += ((on ? -1.2 : 0) - this.armL.rotation.x) * 0.25; }
  private doPatrol(dt: number) {
    this.raise(false);
    if (this.route.length < 2) { // stationary: scan left and right
      this.lookT += dt; this.yaw = (this.o.yaw ?? 0) + Math.sin(this.lookT * 0.4) * (this.role === 'sniper' ? 0.7 : 0.9); return;
    }
    if (this.wait > 0) { this.wait -= dt; this.lookT += dt; this.yaw += Math.sin(this.lookT * 1.3) * dt * 0.9; return; }
    const t = this.route[this.wp];
    if (this.goTo(t, dt)) { this.wp = (this.wp + 1) % this.route.length; this.wait = 1.5 + Math.random() * 2.5; this.path = []; this.arrived = false; }
  }
  private doSearch(dt: number, coverFor: (g: Guard) => THREE.Vector3 | null) {
    this.raise(true);
    if (!this.searchPoints.length && this.hasLast) {
      this.searchPoints = [this.lastKnown.clone()];
      for (let i = 0; i < 3; i++) { const a = Math.random() * 6.28, r = 4 + Math.random() * 6; this.searchPoints.push(new THREE.Vector3(this.lastKnown.x + Math.cos(a) * r, 0, this.lastKnown.z + Math.sin(a) * r)); }
    }
    const t = this.searchPoints[0];
    if (t) { if (this.goTo(t, dt, 1)) { this.searchPoints.shift(); this.path = []; this.arrived = false; this.wait = 1.2; } }
    if (this.wait > 0 && !t) this.wait -= dt;
    if (this.stateT > 30 || (!this.searchPoints.length && this.stateT > 4)) { barks.say('clear', this.id, this.pos); this.state = 'patrol'; this.setIcon(null); this.awareness = 30; this.path = []; this.arrived = false; this.hasLast = false; this.searchPoints = []; }
  }
  private doCombat(dt: number, ctx: Ctx, others: Guard[], onAlarm: () => void, share: (g: Guard) => void, coverFor: (g: Guard) => THREE.Vector3 | null, tokenFree: () => boolean) {
    this.raise(true);
    const p = ctx.player, toP = p.pos.distanceTo(this.pos);
    this.reactT -= dt; this.shootCd -= dt; this.coverTimer -= dt; this.flash -= dt; this.tracerT -= dt; this.tracer.visible = this.tracerT > 0;
    share(this);
    if (this.role === 'officer' && this.sees) { this.alarmT += dt; if (this.alarmT > 1.5) onAlarm(); }
    if (this.sees) {
      if (Math.random() < dt / 12) barks.say('taunt', this.id, this.pos);
      this.faceTo(p.pos, dt, 12);
      const moveOK = !this.posted;
      // cover logic
      if (moveOK && this.coverPos) {
        if (this.pos.distanceTo(this.coverPos) > 0.8) { this.goTo(this.coverPos, dt, 1, 0.6, true); this.canShoot = false; this.wantsShot = false; return; } // run to cover, don't fire on the move
        this.coverWait -= dt; if (this.coverWait > 0 && !this.sees) return;
      }
      if (this.reload > 0) { this.reload -= dt; if (this.reload <= 0) this.mag = 30; return; }
      if (this.reactT > 0) return;
      // request a token: at most 3 guards fire at once (director sets canShoot)
      this.wantsShot = true;
      if (this.canShoot || (this.burst > 0 && tokenFree())) this.shoot(ctx, dt);
      else if (moveOK && toP > 28) this.goTo(p.pos, dt, 0.6); // only close in from long range; otherwise hold and keep aiming
    } else {
      this.wantsShot = false; this.canShoot = false;
      if (this.lastSeen > 5) { barks.say('search', this.id, this.pos); this.state = 'search'; this.stateT = 0; this.path = []; this.arrived = false; this.searchPoints = []; this.setIcon('?'); this.awareness = 60; return; }
      if (this.posted) { this.faceTo(this.lastKnown, dt, 3); return; }
      if (this.coverPos && this.coverWait > 0) { this.coverWait -= dt; if (this.pos.distanceTo(this.coverPos) > 0.8) this.goTo(this.coverPos, dt); return; }
      this.goTo(this.lastKnown, dt, 1); // peek out / flank toward last known
    }
  }
  private shoot(ctx: Ctx, dt: number) {
    if (this.shootCd > 0) return;
    if (this.burst <= 0) { if (this.burstGap > 0) { this.burstGap -= dt; return; } this.burst = 3 + Math.floor(Math.random() * 3); }
    const p = ctx.player, d = p.pos.distanceTo(this.pos);
    this.mag--; this.burst--; this.shootCd = 0.13; if (this.mag <= 0) { this.reload = 2.5; this.burst = 0; }
    audio.rifle(Math.max(0.06, 0.5 - d / 120));
    // hit chance: interpolate 10 m -> 40 m values, penalise movement and low stances
    const t = THREE.MathUtils.clamp((d - 10) / 30, 0, 1.3);
    let hit = THREE.MathUtils.lerp(DIFF.hit10, DIFF.hit40, t) * (this.role === 'sniper' ? 1.3 : 1);
    const sp = Math.hypot(p.vel.x, p.vel.z); hit *= sp > 5 ? 0.5 : sp > 1 ? 0.75 : 1; hit *= p.stance === 'prone' ? 0.6 : p.stance === 'crouch' ? 0.8 : 1; hit *= 1 - Math.min(0.7, d / this.range) * 0.3;
    const from = this.eye.clone().add(new THREE.Vector3(-Math.cos(this.yaw) * -0.1, -0.35, 0)); // roughly the gun
    const aim = p.pos.clone().addScaledVector(p.vel, 0.2); aim.y += p.heightNow * 0.6;
    const hitP = Math.random() < hit;
    if (hitP) p.hurt?.(DIFF.dmg, this.pos.clone()); else { const a = Math.random() * 6.28; aim.x += Math.cos(a) * (0.6 + Math.random() * 1.2); aim.z += Math.sin(a) * (0.6 + Math.random() * 1.2); aim.y += (Math.random() - 0.3) * 1.2; }
    this.tracer.geometry.setFromPoints([from, aim]); this.tracerT = 0.06; this.flash = 0.05; if (!this.rig) this.armR.rotation.x -= 0.1;
    if (this.burst <= 0) {
      this.burstGap = 1.2 + Math.random() * 0.8;
      if (!this.posted && this.coverTimer <= 0) { const c = Math.random() < 0.35 ? this.coverFn?.(this) : null; if (c) { this.coverPos = c; this.coverWait = 3 + Math.random() * 2; this.coverTimer = 9; this.path = []; this.arrived = false; } }
    }
  }
  coverFn?: (g: Guard) => THREE.Vector3 | null;

  /** visual updates run every frame regardless of AI LOD */
  animate(dt: number) {
    if (this.dead) return;
    this.mesh.rotation.y = this.yaw;
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + 0.9, z: this.pos.z });
    this.stepT -= dt; const moving = this.stepT > 0;
    // footsteps every half walk cycle (one per foot), audible to the player within ~22 m
    const foot = Math.floor(this.walkPhase / Math.PI); if (moving && foot !== this.lastFoot) audio.stepAt(this.pos, this.state === 'combat' || this.state === 'search'); this.lastFoot = foot;
    if (this.rig) {
      const run = this.state === 'combat' || this.state === 'search';
      this.rig.play(moving ? (run ? 'run' : 'walk') : 'idle', moving ? (run ? this.speed / 4.2 : this.speed / 1.5) : 1);
      this.rig.mixer.update(dt); this.rig.applyAim(this.aimBlend = this.aimBlend + (this.aim - this.aimBlend) * Math.min(1, dt * 8));
      return;
    }
    const sw = Math.sin(this.walkPhase) * 0.6;
    this.legL.rotation.x = moving ? sw : 0; this.legR.rotation.x = moving ? -sw : 0;
    if (this.state === 'patrol' || !moving) this.armL.rotation.x += (0 - this.armL.rotation.x) * 0.2;
  }
  private aimBlend = 0;
}
