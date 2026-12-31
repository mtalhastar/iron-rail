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
import type { AlarmPanel } from '../world/tacticalProps';

export type GState = 'patrol' | 'suspicious' | 'combat' | 'search' | 'dead';
export interface GuardOpts { x: number; y?: number; z: number; route?: [number, number][]; role?: 'guard' | 'officer' | 'sniper'; yaw?: number; }

const mkTex = (ch: string, col: string) => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!; g.font = 'bold 56px sans-serif'; g.fillStyle = col; g.textAlign = 'center';
  g.fillText(ch, 32, 52); g.lineWidth = 3; g.strokeStyle = '#000'; g.strokeText(ch, 32, 52);
  return new THREE.CanvasTexture(c);
};
const TEX = { '?': mkTex('?', '#ffd23f'), '!': mkTex('!', '#ff3b30'), 'A': mkTex('!', '#ff9500') };
const GLINT_TEX = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,80,60,0.95)');
  gr.addColorStop(0.55, 'rgba(255,20,20,0.3)'); gr.addColorStop(1, 'rgba(255,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
// Soft ground-contact shadow blob underneath every guard so characters never appear to float on concrete/gravel
const SHADOW_TEX = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 4, 32, 32, 30);
  gr.addColorStop(0, 'rgba(0,0,0,0.52)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const CONTACT_GEO = new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2);
const CONTACT_MAT = new THREE.MeshBasicMaterial({ map: SHADOW_TEX, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });

const BODY_DIFF = new THREE.Vector3(), BODY_RAY = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
const SHOT_FROM = new THREE.Vector3(), SHOT_AIM = new THREE.Vector3(), MISS_TMP = new THREE.Vector3();
let _bodyPlayerCol: RAPIER.Collider | undefined;
const BODY_PRED = (c: RAPIER.Collider) => c !== _bodyPlayerCol;
let gid = 0;

export class Guard implements Hittable {
  id = gid++; hp = 100;
  onDeath?: () => void;
  onShoot?: (from: THREE.Vector3) => void;
  state: GState = 'patrol'; awareness = 0;
  tagged = false; tagProgress = 0;
  /** True once the player drags/stashes the dead guard out of sight so patrols won't raise a body alarm! */
  bodyHidden = false;
  /** Assigned physical IGI 2 wall alarm panel this guard is actively sprinting to slap! */
  alarmTarget: AlarmPanel | null = null;
  private alarmPressT = 0;

  mesh = new THREE.Group(); yaw: number; role: 'guard' | 'officer' | 'sniper';
  lastKnown = new THREE.Vector3(); hasLast = false; lastSeen = 0;
  collider: RAPIER.Collider; body: RAPIER.RigidBody;
  sees = false; wantsShot = false; canShoot = false;
  private _eye = new THREE.Vector3();
  private path: THREE.Vector3[] = []; private pathTimer = 0; private wp = 0; private wait = 0; private lookT = 0;
  private stateT = 0; private reactT = 0; private burst = 0; private burstGap = 0; private mag = 30; private reload = 0;
  private sniperCharge = 0;
  private coverPos: THREE.Vector3 | null = null; private coverWait = 0; private coverTimer = 0;
  private searchPool = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private searchIdx = 0; private searchCount = 0;
  private heardBuf = new THREE.Vector3();
  private walkPhase = 0; private flash = 0; private shootCd = 0;
  private hitFlashT = 0; private hitFlinchT = 0; private fallT = 0; private deathSide = 1; private diedHeadshot = false;
  private legL!: THREE.Mesh; private legR!: THREE.Mesh; private armR!: THREE.Mesh; private armL!: THREE.Mesh; private torso!: THREE.Mesh;
  private rig?: Rig; private aim = 0;
  private contactShadow: THREE.Mesh;
  private icon: THREE.Sprite; private tracer: THREE.Line; private tracerArr = new Float32Array(6); private tracerT = 0;
  private sniperLaser?: THREE.Line; private sniperLaserArr?: Float32Array; private sniperGlint?: THREE.Sprite;
  heardPos: THREE.Vector3 | null = null; reportedBody = new Set<number>(); private senseT = Math.random() * 0.2;
  readonly route: THREE.Vector3[]; private mat: THREE.MeshStandardMaterial;
  readonly isHead = (hitY: number) => hitY >= this.pos.y + 1.42;

  constructor(private scene: THREE.Scene, private world: RAPIER.World, private nav: NavGrid, registry: Map<number, Hittable>, public o: GuardOpts) {
    this.role = o.role ?? 'guard'; this.yaw = o.yaw ?? 0;
    this.route = (o.route ?? []).map(([x, z]) => new THREE.Vector3(x, o.y ?? 0, z));
    const y0 = o.y ?? 0; this.mesh.position.set(o.x, y0, o.z);
    const col = this.role === 'officer' ? 0x5a3a2a : this.role === 'sniper' ? 0x2f3a2f : 0x3d4a35;
    this.mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.9 });
    if (assets.soldier) {
      this.rig = new Rig(this.role === 'officer' ? 0xa07a5a : this.role === 'sniper' ? 0x5a6a50 : 0x6f7a58, this.role);
      this.mesh.add(this.rig.group);
    } else {
      const skin = new THREE.MeshStandardMaterial({ color: 0xc89a7a });
      const part = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
        const b = new THREE.Mesh(geo, m); b.position.set(x, y, z); b.castShadow = true; return b;
      };
      const limb = (r: number, len: number) => new THREE.CapsuleGeometry(r, len - 2 * r, 6, 12);
      this.torso = part(limb(0.21, 0.66).scale(1.15, 1, 0.68), this.mat, 0, 1.15, 0);
      this.legL = part(limb(0.1, 0.82).translate(0, -0.4, 0), this.mat, -0.12, 0.82, 0);
      this.legR = part(limb(0.1, 0.82).translate(0, -0.4, 0), this.mat, 0.12, 0.82, 0);
      this.armL = part(limb(0.065, 0.6).translate(0, -0.28, 0), this.mat, -0.32, 1.42, 0);
      this.armR = part(limb(0.065, 0.6).translate(0, -0.28, 0), this.mat, 0.32, 1.42, 0);
      const head = part(new THREE.SphereGeometry(0.13, 16, 12), skin, 0, 1.64, 0);
      const helmet = part(new THREE.SphereGeometry(0.155, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: 0x2c3326, roughness: 0.8 }), 0, 1.66, 0);
      const gun = makeWorldRifle(); gun.position.set(0.02, -0.5, 0.02); this.armR.add(gun);
      this.mesh.add(this.torso, this.legL, this.legR, this.armL, this.armR, head, helmet);
    }

    this.contactShadow = new THREE.Mesh(CONTACT_GEO, CONTACT_MAT);
    this.contactShadow.position.y = 0.035;
    this.contactShadow.renderOrder = 22;
    this.mesh.add(this.contactShadow);

    this.icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX['?'], depthTest: false, transparent: true }));
    this.icon.scale.set(0.5, 0.5, 1); this.icon.position.y = 2.25; this.icon.visible = false; this.mesh.add(this.icon);
    const trGeo = new THREE.BufferGeometry(); trGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerArr, 3));
    this.tracer = new THREE.Line(trGeo, new THREE.LineBasicMaterial({ color: 0xffe9a0 }));
    this.tracer.visible = false; this.tracer.frustumCulled = false; scene.add(this.tracer);

    if (this.role === 'sniper') {
      this.sniperLaserArr = new Float32Array(6);
      const slGeo = new THREE.BufferGeometry(); slGeo.setAttribute('position', new THREE.BufferAttribute(this.sniperLaserArr, 3));
      this.sniperLaser = new THREE.Line(slGeo, new THREE.LineBasicMaterial({ color: 0xff2a20, transparent: true, opacity: 0.48, blending: THREE.AdditiveBlending, depthWrite: false }));
      this.sniperLaser.visible = false; this.sniperLaser.frustumCulled = false; scene.add(this.sniperLaser);
      this.sniperGlint = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLINT_TEX, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
      this.sniperGlint.scale.set(0.75, 0.75, 1); this.sniperGlint.position.set(0, 1.62, -0.35); this.sniperGlint.visible = false; this.mesh.add(this.sniperGlint);
    }

    scene.add(this.mesh);
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(o.x, y0 + 0.9, o.z));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3), this.body);
    registry.set(this.collider.handle, this);
    this.registry = registry;
    this.mat.userData.base = col;
  }
  private registry: Map<number, Hittable>;
  get pos() { return this.mesh.position; }
  get eye() { return this._eye.set(this.pos.x, this.pos.y + 1.6, this.pos.z); }
  get range() { return this.role === 'sniper' ? VISION.sniperRange : VISION.range; }
  get speed() { return this.alarmTarget ? 4.25 : this.state === 'combat' ? 3.65 : this.state === 'search' ? 2.85 : this.state === 'suspicious' ? 2.05 : 1.45; }
  get dead() { return this.state === 'dead'; }
  get posted() { return this.role === 'sniper' || (this.o.y ?? 0) > 0.5; }

  setThermal(on: boolean) {
    if (this.dead) { this.rig?.setThermal(false); return; }
    this.rig?.setThermal(on);
    this.mat.emissive.setHex(on ? 0xff6a18 : 0);
  }

  takeHit(dmg: number, head: boolean, _from?: THREE.Vector3, isBlast = false) {
    if (this.dead) return;
    this.diedHeadshot = head;
    if (head) this.hp = 0;
    else if (isBlast) this.hp -= dmg;
    else this.hp -= Math.min(34, dmg);
    this.hitFlashT = 0.09; this.hitFlinchT = 0.22; this.mat.emissive.setHex(0xff3322); this.rig?.flash(true);
    if (this.hp <= 0) { this.die(); return; }
    if (Math.random() < 0.42) barks.say('hit', this.id, this.pos);
    this.heardPos = null;
    if (this.state !== 'combat') this.enterCombat();
  }

  private finishDeath() {
    this.state = 'dead';
    this.tagged = false; this.sees = false; this.canShoot = false; this.wantsShot = false;
    this.alarmTarget = null;
    this.icon.visible = false; this.tracer.visible = false;
    if (this.sniperLaser) this.sniperLaser.visible = false;
    if (this.sniperGlint) this.sniperGlint.visible = false;
    this.rig?.setThermal(false);
    this.mat.emissive.setHex(0);
    this.world.removeCollider(this.collider, true);
    this.world.removeRigidBody(this.body);
    this.registry.delete(this.collider.handle);
    this.mesh.rotation.order = 'YXZ';
    this.mesh.rotation.y = this.yaw;
    this.deathSide = (this.id & 1) === 0 ? 1 : -1;
    this.fallT = 0.001;
    if (!this.rig) { this.armR.rotation.x = 0; this.armL.rotation.x = 0; }
    this.onDeath?.();
  }

  private die() {
    if (this.dead) return;
    emitNoise(this.pos, 10);
    this.finishDeath();
  }

  silentDie() {
    if (this.dead) return;
    this.hp = 0;
    this.diedHeadshot = false;
    emitNoise(this.pos, 2.2);
    this.finishDeath();
  }

  /** Hide/stash dead body out of patrol sightlines (`Hold F: Hide body`). */
  hideBody() {
    if (!this.dead || this.bodyHidden) return;
    this.bodyHidden = true;
    this.mesh.visible = false;
  }

  dispose() {
    if (!this.dead) {
      this.world.removeCollider(this.collider, true);
      this.world.removeRigidBody(this.body);
      this.registry.delete(this.collider.handle);
    }
    this.scene.remove(this.mesh, this.tracer);
    this.tracer.geometry.dispose(); (this.tracer.material as THREE.Material).dispose();
    if (this.sniperLaser) {
      this.scene.remove(this.sniperLaser);
      this.sniperLaser.geometry.dispose(); (this.sniperLaser.material as THREE.Material).dispose();
    }
    this.mat.dispose();
    if (this.rig) for (const m of this.rig.materials) m.dispose();
  }

  setIcon(s: '?' | '!' | 'A' | null) {
    this.icon.visible = !!s;
    if (s) (this.icon.material as THREE.SpriteMaterial).map = TEX[s];
  }
  enterCombat() {
    if (this.state !== 'combat') {
      barks.say('contact', this.id, this.pos, true);
      this.state = 'combat'; this.reactT = DIFF.reaction;
      this.burst = 0; this.burstGap = 0; this.sniperCharge = 0;
      this.coverPos = null; this.stateT = 0;
      this.setIcon('!'); audio.voice();
    }
    this.awareness = 100;
  }
  enterSuspicious(at: THREE.Vector3, fromLure = false) {
    if (this.state === 'patrol') {
      barks.say(fromLure ? 'lure' : 'suspicious', this.id, this.pos);
      this.state = 'suspicious'; this.stateT = 0; this.setIcon('?'); audio.voice();
    }
    if (this.state === 'suspicious') {
      this.heardPos = this.heardBuf.copy(at); this.stateT = 0; this.path = []; this.arrived = false;
    }
  }
  receiveIntel(at: THREE.Vector3) {
    if (this.dead || this.state === 'combat') return;
    this.lastKnown.copy(at); this.hasLast = true; this.state = 'search'; this.stateT = 0;
    this.path = []; this.arrived = false; this.searchIdx = 0; this.searchCount = 0; this.setIcon('?');
  }
  hear(at: THREE.Vector3, fromLure = false) {
    if (!this.dead && (this.state === 'patrol' || this.state === 'suspicious')) this.enterSuspicious(at, fromLure);
    else if (this.state === 'search') { this.lastKnown.copy(at); this.hasLast = true; }
  }

  /** Assign a physical wall alarm panel for this guard to sprint to and activate! */
  sendForAlarm(panel: AlarmPanel) {
    if (this.dead || this.posted || this.alarmTarget) return;
    this.alarmTarget = panel;
    this.alarmPressT = 0;
    this.path = []; this.arrived = false;
    this.setIcon('A');
    barks.say('alarmRun', this.id, this.pos, true);
  }

  private faceTo(p: THREE.Vector3, dt: number, rate = 8) {
    const want = Math.atan2(-(p.x - this.pos.x), -(p.z - this.pos.z));
    let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * rate);
  }
  private stepT = 0; private lastFoot = 0;
  private pathGoal = new THREE.Vector3(1e9, 0, 1e9); private arrived = false;
  private canPathFn: () => boolean = () => true;
  private goTo(target: THREE.Vector3, dt: number, speedMul = 1, repath = 0.6, faceMove = false) {
    if (this.posted) { this.faceTo(target, dt, 3); return true; }
    this.pathTimer -= dt;
    const newGoal = this.pathGoal.distanceToSquared(target) > 1;
    if ((newGoal && (!this.path.length || this.pathTimer <= 0)) || (this.path.length && this.pathTimer <= 0) || (!this.path.length && !this.arrived)) {
      if (this.canPathFn()) {
        this.path = this.nav.findPath(this.pos, target);
        this.pathGoal.copy(target); this.pathTimer = repath * 4; this.arrived = false;
        if (!this.path.length) { this.arrived = true; return true; }
      }
    }
    const next = this.path[0];
    if (!next) { if (!this.arrived) return false; return true; }
    const dx = next.x - this.pos.x, dz = next.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.42) { this.path.shift(); if (!this.path.length) { this.arrived = true; return true; } return false; }
    const step = Math.min(d, this.speed * speedMul * dt);
    this.pos.x += dx / d * step; this.pos.z += dz / d * step;
    this.walkPhase += step * 2.4;
    if (step > 1e-4) this.stepT = 0.15;
    if (faceMove || this.state !== 'combat' || !this.sees) this.faceTo(next, dt, faceMove ? 11 : 8);
    return false;
  }

  update(
    dt: number,
    ctx: Ctx,
    others: Guard[],
    onAlarm: (panel?: AlarmPanel) => void,
    share: (g: Guard) => void,
    coverFor: (g: Guard) => THREE.Vector3 | null,
    tokenFree: () => boolean,
    canPath: () => boolean = () => true,
    onFoundBody?: (g: Guard) => void
  ) {
    if (this.dead) return;
    this.canPathFn = canPath;
    const p = ctx.player, toP = p.pos.distanceTo(this.pos);
    const eye = this.eye;

    // ---- perception
    // Far guards think at 5 Hz but still move every frame; throttling the whole update made them visibly stutter
    const far = toP > 62 && this.state !== 'combat' && !this.alarmTarget;
    const sense = !far || (this.senseT += dt) >= 0.2;
    if (sense) { this.senseT = 0; this.sees = canSee(ctx, eye, this.yaw, VISION.fov, this.range, this.collider); }
    if (this.state === 'combat') {
      this.sees = this.sees || (toP < 6 && canSee(ctx, eye, Math.atan2(-(p.pos.x - this.pos.x), -(p.pos.z - this.pos.z)), 360, 6, this.collider));
    }
    if (this.sniperLaser && this.sniperGlint) {
      const showAim = this.sees && !this.dead;
      this.sniperGlint.visible = showAim;
      this.sniperLaser.visible = showAim;
      if (showAim && this.sniperLaserArr) {
        const pulse = 0.55 + Math.sin(performance.now() * 0.018) * 0.35;
        this.sniperGlint.scale.setScalar(0.65 + this.sniperCharge * 0.45 * pulse);
        const a = this.sniperLaserArr;
        a[0] = eye.x; a[1] = eye.y - 0.15; a[2] = eye.z;
        a[3] = p.camPos.x; a[4] = p.camPos.y - 0.18; a[5] = p.camPos.z;
        (this.sniperLaser.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    }
    if (this.sees) {
      this.lastKnown.copy(p.pos); this.hasLast = true; this.lastSeen = 0;
      if (this.state !== 'combat') {
        const closeness = THREE.MathUtils.clamp(Math.pow(Math.max(0, 1 - toP / this.range), 1.15) * 2.45, 0.12, 2.1);
        const move = p.sprinting ? 1.55 : p.moving ? 1 : 0.72, stance = p.stance === 'stand' ? 1 : p.stance === 'crouch' ? 0.46 : 0.25;
        this.awareness += 84 * DIFF.meter * closeness * move * stance * lightLevel(p.pos) * dt;
        if (this.awareness >= 100) this.enterCombat();
        else if (this.awareness >= 48 && this.state === 'patrol') this.enterSuspicious(p.pos);
      }
    } else {
      this.lastSeen += dt;
      if (this.state !== 'combat') this.awareness = Math.max(0, this.awareness - 12 * dt);
    }

    // ---- discover unhidden dead bodies (triggers search + physical alarm runner!)
    if (sense) for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (!o.dead || o.bodyHidden || this.reportedBody.has(o.id) || this.state === 'combat') continue;
      if (o.pos.distanceToSquared(this.pos) >= 25 * 25) continue;
      BODY_DIFF.subVectors(o.pos, this.pos);
      const flat = Math.hypot(BODY_DIFF.x, BODY_DIFF.z) || 1;
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      if ((fx * BODY_DIFF.x + fz * BODY_DIFF.z) / flat <= 0.48) continue;
      const len = Math.hypot(BODY_DIFF.x, 0.4 - 1.6, BODY_DIFF.z) || 1;
      BODY_RAY.origin.x = eye.x; BODY_RAY.origin.y = eye.y; BODY_RAY.origin.z = eye.z;
      BODY_RAY.dir.x = BODY_DIFF.x / len; BODY_RAY.dir.y = -1.2 / len; BODY_RAY.dir.z = BODY_DIFF.z / len;
      _bodyPlayerCol = p.col;
      if (!ctx.world.castRay(BODY_RAY, Math.max(0.1, len - 0.5), true, undefined, undefined, this.collider, undefined, BODY_PRED)) {
        this.reportedBody.add(o.id);
        barks.say('body', this.id, this.pos, true);
        this.state = 'search'; this.lastKnown.copy(o.pos); this.hasLast = true; this.stateT = 0;
        this.path = []; this.arrived = false; this.searchIdx = 0; this.searchCount = 0; this.setIcon('?'); audio.voice();
        for (const g of others) if (!g.dead && g !== this && g.pos.distanceToSquared(this.pos) < 34 * 34) g.receiveIntel(o.pos);
        onFoundBody?.(this);
      }
    }

    // ---- IGI 2 Physical Alarm Panel Sprint: run to wall switch and slap it!
    if (this.alarmTarget) {
      if (this.alarmTarget.sabotaged && this.pos.distanceTo(this.alarmTarget.standPos) < 2.2) {
        barks.say('panelDead', this.id, this.pos, true);
        this.alarmTarget = null;
        this.setIcon(this.state === 'combat' ? '!' : '?');
      } else {
        this.raise(true);
        const dPanel = Math.hypot(this.pos.x - this.alarmTarget.standPos.x, this.pos.z - this.alarmTarget.standPos.z);
        if (dPanel > 1.35) {
          this.wantsShot = false; this.canShoot = false;
          this.goTo(this.alarmTarget.standPos, dt, 1, 0.5, true);
          return;
        }
        // Reached the wall panel: face it and slap the alarm button!
        this.faceTo(this.alarmTarget.pos, dt, 14);
        this.alarmPressT += dt;
        if (this.alarmPressT >= 0.45) {
          const panel = this.alarmTarget;
          this.alarmTarget = null;
          this.setIcon(this.state === 'combat' ? '!' : '?');
          if (!panel.sabotaged) onAlarm(panel);
          else barks.say('panelDead', this.id, this.pos, true);
        }
        return;
      }
    }

    // ---- state behaviours
    this.stateT += dt;
    switch (this.state) {
      case 'patrol': this.doPatrol(dt); break;
      case 'suspicious': {
        const at = this.heardPos ?? this.lastKnown; this.raise(true);
        if (this.pos.distanceTo(at) > 2) this.goTo(at, dt, 1); else this.faceTo(at, dt, 3);
        if (this.stateT > 11 && !this.sees) {
          barks.say('clear', this.id, this.pos);
          this.state = 'patrol'; this.setIcon(null); this.awareness = 0; this.path = []; this.arrived = false; this.heardPos = null;
        }
        break;
      }
      case 'search': this.doSearch(dt); break;
      case 'combat': this.doCombat(dt, ctx, share, tokenFree); break;
    }
    if (this.state !== 'combat') { this.canShoot = false; this.wantsShot = false; }
  }

  private raise(on: boolean) {
    this.aim = on ? 1 : 0;
    if (this.rig) return;
    this.armR.rotation.x += ((on ? -1.35 : -0.15) - this.armR.rotation.x) * 0.25;
    this.armL.rotation.x += ((on ? -1.2 : 0) - this.armL.rotation.x) * 0.25;
  }

  private doPatrol(dt: number) {
    this.raise(false);
    if (this.route.length < 2) {
      this.lookT += dt;
      this.yaw = (this.o.yaw ?? 0) + Math.sin(this.lookT * 0.42) * (this.role === 'sniper' ? 0.72 : 0.88);
      return;
    }
    if (this.wait > 0) { this.wait -= dt; this.lookT += dt; this.yaw += Math.sin(this.lookT * 1.3) * dt * 0.9; return; }
    const t = this.route[this.wp];
    if (this.goTo(t, dt)) {
      this.wp = (this.wp + 1) % this.route.length;
      this.wait = 1.4 + Math.random() * 2.2;
      this.path = []; this.arrived = false;
    }
  }

  private doSearch(dt: number) {
    this.raise(true);
    if (this.searchIdx >= this.searchCount && this.hasLast && this.searchCount === 0) {
      this.searchPool[0].copy(this.lastKnown);
      for (let i = 1; i < 4; i++) {
        const a = Math.random() * 6.28, r = 4 + Math.random() * 6;
        this.searchPool[i].set(this.lastKnown.x + Math.cos(a) * r, 0, this.lastKnown.z + Math.sin(a) * r);
      }
      this.searchIdx = 0; this.searchCount = 4;
    }
    const t = this.searchIdx < this.searchCount ? this.searchPool[this.searchIdx] : undefined;
    if (t) {
      if (this.goTo(t, dt, 1)) { this.searchIdx++; this.path = []; this.arrived = false; this.wait = 1.1; }
    }
    if (this.wait > 0 && !t) this.wait -= dt;
    if (this.stateT > 32 || (this.searchIdx >= this.searchCount && this.stateT > 4)) {
      barks.say('clear', this.id, this.pos);
      this.state = 'patrol'; this.setIcon(null); this.awareness = 30;
      this.path = []; this.arrived = false; this.hasLast = false; this.searchIdx = 0; this.searchCount = 0;
    }
  }

  private doCombat(dt: number, ctx: Ctx, share: (g: Guard) => void, tokenFree: () => boolean) {
    this.raise(true);
    const p = ctx.player, toP = p.pos.distanceTo(this.pos);
    this.reactT -= dt; this.shootCd -= dt; this.coverTimer -= dt; this.flash -= dt;
    this.tracerT -= dt; this.tracer.visible = this.tracerT > 0;
    share(this);

    if (this.sees) {
      if (Math.random() < dt / 12) barks.say('taunt', this.id, this.pos);
      this.faceTo(p.pos, dt, 12);
      const moveOK = !this.posted;
      if (moveOK && this.coverPos) {
        if (this.pos.distanceTo(this.coverPos) > 0.8) {
          this.goTo(this.coverPos, dt, 1, 0.6, true);
          this.canShoot = false; this.wantsShot = false;
          return;
        }
        this.coverWait -= dt;
        if (this.coverWait > 0 && !this.sees) return;
      }
      if (this.reload > 0) { this.reload -= dt; if (this.reload <= 0) this.mag = this.role === 'sniper' ? 10 : 30; return; }
      if (this.reactT > 0) return;

      // Deliberate high-caliber Overwatch Sniper shot (1.25s laser lock -> devastating Dragunov crack!)
      if (this.role === 'sniper') {
        this.sniperCharge += dt;
        if (this.sniperCharge >= 1.25 && this.shootCd <= 0) {
          this.sniperCharge = 0;
          this.shootSniper(ctx);
        }
        return;
      }

      this.wantsShot = true;
      if (this.canShoot || (this.burst > 0 && tokenFree())) this.shoot(ctx, dt);
      else if (moveOK && toP > 24) this.goTo(p.pos, dt, 0.72);
    } else {
      this.sniperCharge = Math.max(0, this.sniperCharge - dt * 1.5);
      this.wantsShot = false; this.canShoot = false;
      if (this.lastSeen > 6.5) {
        barks.say('search', this.id, this.pos);
        this.state = 'search'; this.stateT = 0; this.path = []; this.arrived = false;
        this.searchIdx = 0; this.searchCount = 0; this.setIcon('?'); this.awareness = 65;
        return;
      }
      if (this.posted) { this.faceTo(this.lastKnown, dt, 3); return; }
      if (this.coverPos && this.coverWait > 0) {
        this.coverWait -= dt;
        if (this.pos.distanceTo(this.coverPos) > 0.8) this.goTo(this.coverPos, dt);
        return;
      }
      this.goTo(this.lastKnown, dt, 1);
    }
  }

  private emitWhizIfClose(p: Ctx['player'], aim: THREE.Vector3) {
    MISS_TMP.copy(aim).sub(p.camPos);
    const missDist = MISS_TMP.length();
    if (missDist < 2.9) {
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const pan = missDist > 0.05 ? THREE.MathUtils.clamp((MISS_TMP.x * rx + MISS_TMP.z * rz) / 2.2, -0.9, 0.9) : 0;
      audio.bulletWhiz(pan, 1 - missDist / 2.9);
      p.addShake(0.035);
    }
  }

  private shootSniper(ctx: Ctx) {
    const p = ctx.player, d = p.pos.distanceTo(this.pos);
    this.mag--; this.shootCd = 2.05;
    if (this.mag <= 0) this.reload = 2.7;
    const dx = this.pos.x - p.pos.x, dz = this.pos.z - p.pos.z;
    const pan = d > 0.5 ? THREE.MathUtils.clamp(((dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw)) / d) * 0.8, -0.9, 0.9) : 0;
    audio.sniperSuppressed(Math.max(0.45, 1.1 - d / 160), pan);

    let hit = THREE.MathUtils.lerp(0.76, 0.42, THREE.MathUtils.clamp((d - 15) / 65, 0, 1)) * (DIFF.hit10 / 0.55);
    const sp = Math.hypot(p.vel.x, p.vel.z);
    hit *= sp > 5 ? 0.48 : sp > 1 ? 0.72 : 1;
    hit *= p.stance === 'prone' ? 0.52 : p.stance === 'crouch' ? 0.78 : 1;

    const eye = this.eye;
    SHOT_FROM.set(eye.x + Math.cos(this.yaw) * 0.1, eye.y - 0.3, eye.z);
    SHOT_AIM.copy(p.pos).addScaledVector(p.vel, 0.18); SHOT_AIM.y += p.heightNow * 0.65;
    if (Math.random() < hit) {
      p.hurt?.(Math.round(DIFF.dmg * 1.95), this.pos);
    } else {
      const a = Math.random() * 6.28;
      SHOT_AIM.x += Math.cos(a) * 0.85; SHOT_AIM.z += Math.sin(a) * 0.85; SHOT_AIM.y += (Math.random() - 0.3) * 0.8;
      this.emitWhizIfClose(p, SHOT_AIM);
    }
    this.tracerArr[0] = SHOT_FROM.x; this.tracerArr[1] = SHOT_FROM.y; this.tracerArr[2] = SHOT_FROM.z;
    this.tracerArr[3] = SHOT_AIM.x; this.tracerArr[4] = SHOT_AIM.y; this.tracerArr[5] = SHOT_AIM.z;
    (this.tracer.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.tracerT = 0.085; this.flash = 0.06; this.onShoot?.(SHOT_FROM);
  }

  private shoot(ctx: Ctx, dt: number) {
    if (this.shootCd > 0) return;
    if (this.burst <= 0) {
      if (this.burstGap > 0) { this.burstGap -= dt; return; }
      this.burst = 3 + Math.floor(Math.random() * 3);
    }
    const p = ctx.player, d = p.pos.distanceTo(this.pos);
    this.mag--; this.burst--; this.shootCd = 0.125;
    if (this.mag <= 0) { this.reload = 2.4; this.burst = 0; }
    const dx = this.pos.x - p.pos.x, dz = this.pos.z - p.pos.z;
    const pan = d > 0.5 ? THREE.MathUtils.clamp(((dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw)) / d) * 0.8, -0.9, 0.9) : 0;
    audio.rifle(Math.max(0.08, 0.55 - d / 120), pan);

    const t = THREE.MathUtils.clamp((d - 10) / 30, 0, 1.3);
    let hit = THREE.MathUtils.lerp(DIFF.hit10, DIFF.hit40, t);
    const sp = Math.hypot(p.vel.x, p.vel.z);
    hit *= sp > 5 ? 0.52 : sp > 1 ? 0.76 : 1;
    hit *= p.stance === 'prone' ? 0.58 : p.stance === 'crouch' ? 0.78 : 1;
    hit *= 1 - Math.min(0.7, d / this.range) * 0.28;

    const eye = this.eye;
    SHOT_FROM.set(eye.x + Math.cos(this.yaw) * 0.1, eye.y - 0.35, eye.z);
    SHOT_AIM.copy(p.pos).addScaledVector(p.vel, 0.2); SHOT_AIM.y += p.heightNow * 0.6;
    if (Math.random() < hit) {
      p.hurt?.(DIFF.dmg, this.pos);
    } else {
      const a = Math.random() * 6.28;
      SHOT_AIM.x += Math.cos(a) * (0.55 + Math.random() * 1.15);
      SHOT_AIM.z += Math.sin(a) * (0.55 + Math.random() * 1.15);
      SHOT_AIM.y += (Math.random() - 0.3) * 1.1;
      this.emitWhizIfClose(p, SHOT_AIM);
    }
    this.tracerArr[0] = SHOT_FROM.x; this.tracerArr[1] = SHOT_FROM.y; this.tracerArr[2] = SHOT_FROM.z;
    this.tracerArr[3] = SHOT_AIM.x; this.tracerArr[4] = SHOT_AIM.y; this.tracerArr[5] = SHOT_AIM.z;
    (this.tracer.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.tracerT = 0.06; this.flash = 0.05; this.onShoot?.(SHOT_FROM);
    if (!this.rig) this.armR.rotation.x -= 0.1;

    if (this.burst <= 0) {
      this.burstGap = 1.05 + Math.random() * 0.75;
      if (!this.posted && this.coverTimer <= 0) {
        const c = Math.random() < 0.38 ? this.coverFn?.(this) : null;
        if (c) {
          this.coverPos = c; this.coverWait = 2.8 + Math.random() * 2; this.coverTimer = 8.5;
          this.path = []; this.arrived = false;
        }
      }
    }
  }
  coverFn?: (g: Guard) => THREE.Vector3 | null;

  /** Visual updates every frame with articulated ragdoll-style knee-buckle collapse & frustum/distance LOD. */
  animate(dt: number, camPos?: THREE.Vector3, frustum?: THREE.Frustum) {
    if (this.hitFlashT > 0) {
      this.hitFlashT -= dt;
      if (this.hitFlashT <= 0) { this.mat.emissive.setHex(0); this.rig?.flash(false); }
    }
    if (this.dead) {
      if (this.fallT > 0 && this.fallT < 1) {
        this.fallT = Math.min(1, this.fallT + dt / 0.52);
        const k = 1 - Math.pow(1 - this.fallT, 2.6);
        if (this.rig) {
          this.rig.applyDeathCollapse(k, this.deathSide, this.diedHeadshot);
        } else {
          this.mesh.rotation.x = -Math.PI * 0.48 * k;
          this.mesh.rotation.z = this.deathSide * 0.25 * k;
          this.mesh.position.y = (this.o.y ?? 0) + 0.18 * k;
        }
        this.contactShadow.scale.set(1 + k * 0.35, 1 + k * 0.65, 1);
        if (this.fallT >= 1) this.rig?.setShadow(false);
      }
      return;
    }
    this.mesh.rotation.y = this.yaw;
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + 0.9, z: this.pos.z });
    this.stepT -= dt;
    const moving = this.stepT > 0;
    const foot = Math.floor(this.walkPhase / Math.PI);
    if (moving && foot !== this.lastFoot) audio.stepAt(this.pos, this.state === 'combat' || this.state === 'search' || !!this.alarmTarget);
    this.lastFoot = foot;

    if (this.rig) {
      const stepDt = dt;
      if (camPos) {
        const d2 = this.pos.distanceToSquared(camPos);
        const maxVis = 210; // whole yard: the sniper scope sees this far
        const inView = !frustum || frustum.containsPoint(this.eye);
        const vis = d2 < maxVis * maxVis && (inView || d2 < 16 * 16);
        this.mesh.visible = vis;
        this.rig.setShadow(vis && d2 < 54 * 54);
        if (!vis) return;
      }
      const run = this.state === 'combat' || this.state === 'search' || !!this.alarmTarget;
      this.rig.play(moving ? (run ? 'run' : 'walk') : 'idle', moving ? (run ? this.speed / 4.2 : this.speed / 1.5) : 1);
      this.rig.mixer.update(stepDt);
      this.rig.applyAim(this.aimBlend = this.aimBlend + (this.aim - this.aimBlend) * Math.min(1, stepDt * 8));
      // Visual-only upper-body impact flinch (ease-out settle, never touches physics collider!)
      if (this.hitFlinchT > 0) {
        this.hitFlinchT = Math.max(0, this.hitFlinchT - dt);
        if (this.rig.spine) {
          const fl = Math.sin((this.hitFlinchT / 0.22) * Math.PI);
          this.rig.spine.rotation.x -= fl * 0.26;
        }
      }
      return;
    }
    const sw = Math.sin(this.walkPhase) * 0.6;
    this.legL.rotation.x = moving ? sw : 0; this.legR.rotation.x = moving ? -sw : 0;
    if (this.state === 'patrol' || !moving) this.armL.rotation.x += (0 - this.armL.rotation.x) * 0.2;
  }
  private aimBlend = 0;
}
