import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Input } from '../core/input';
import { audio } from '../core/audio';
import { feel } from '../core/feel';
import type { Ladder } from '../world/levelBuilder';
import type { Zipline } from '../world/tacticalProps';

export type Stance = 'stand' | 'crouch' | 'prone';
const STANCE = {
  stand:  { height: 1.8, eye: 1.65, speed: 4.25 },
  crouch: { height: 1.2, eye: 1.05, speed: 2.25 },
  prone:  { height: 0.5, eye: 0.45, speed: 0.95 },
};
const RADIUS = 0.35, SPRINT = 7.1, GRAVITY = -20, JUMP = 6.5;
/** Collision shape exactly `h` tall. A 0.35 m capsule cannot be shorter than 0.7 m, so lying down uses a flat rounded disc; a capsule there sank into the floor. */
const bodyShape = (h: number): RAPIER.Shape => h >= 2 * RADIUS + 0.02 ? new RAPIER.Capsule((h - 2 * RADIUS) / 2, RADIUS) : new RAPIER.RoundCylinder(h / 2 - 0.1, RADIUS - 0.1, 0.1);

export class Player {
  pos = new THREE.Vector3(0, 1, 30);
  yaw = 0; pitch = 0;
  stance: Stance = 'stand';
  sprinting = false; moving = false;
  /** Equipment movement weight multiplier from equipped weapon (Knife = 1.07x, Pistol = 1.0x, Dragunov = 0.87x). */
  weaponSpeedMul = 1.0;
  ladders: Ladder[] = []; climbing = false; private rungAcc = 0;
  /** Active IGI watchtower zipline ride state. */
  activeZipline: Zipline | null = null;
  private zipDist = 0; private zipSoundAcc = 0;
  get ziplining() { return this.activeZipline !== null; }

  private vy = 0; private grounded = false; private strideAcc = 0; private airT = 0;
  private eye = STANCE.stand.eye; private lean = 0;
  leanOffset = 0;
  get leaning() { return Math.abs(this.leanOffset) > 0.14; }
  sens = 1;
  userSens = Number(localStorage.ironRailSens ?? '1');
  health = 100;
  medkits = 1; maxMedkits = 3; healing = 0; readonly healDur = 1.2;
  private sinceHurt = 10;
  onHeal?: () => void;
  stamina = 1; winded = false;
  hurt?: (dmg: number, from?: THREE.Vector3) => void = d => { this.health = Math.max(0, this.health - d); };

  addShake(amt: number) {
    feel.addTrauma(amt);
  }
  markHurt() { this.sinceHurt = 0; }
  addMedkit(n = 1): boolean {
    if (this.medkits >= this.maxMedkits) return false;
    this.medkits = Math.min(this.maxMedkits, this.medkits + n);
    return true;
  }

  startZipline(z: Zipline) {
    if (this.activeZipline) return;
    if (this.stance !== 'stand') this.setStance('stand');
    this.activeZipline = z;
    this.zipDist = 0.6;
    this.zipSoundAcc = 0;
    this.climbing = false;
    this.vy = 0;
    this.yaw = Math.atan2(-z.dir.x, -z.dir.z);
    audio.ziplineSlide();
  }

  saveState() {
    return {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      yaw: this.yaw, pitch: this.pitch,
      stance: this.stance, health: this.health,
      stamina: this.stamina, medkits: this.medkits,
    };
  }
  loadState(s: ReturnType<Player['saveState']>) {
    this.activeZipline = null; this.climbing = false; this.healing = 0;
    this.health = s.health; this.stamina = s.stamina; this.medkits = s.medkits;
    this.yaw = s.yaw; this.pitch = s.pitch;
    this.stance = 'stand'; this.height = STANCE.stand.height;
    this.col.setShape(bodyShape(this.height));
    this.setStance(s.stance);
    this.eye = STANCE[this.stance].eye;
    this.teleport(s.x, s.y, s.z);
  }

  private body: RAPIER.RigidBody; col: RAPIER.Collider; private cc: RAPIER.KinematicCharacterController;
  private height = STANCE.stand.height;
  get heightNow() { return this.height; }
  get camPos() { return this.camera.position; }
  vel = new THREE.Vector3(); private prev = new THREE.Vector3();
  private upRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  private downRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private leanRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });

  constructor(private world: RAPIER.World, private camera: THREE.PerspectiveCamera) {
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(this.pos.x, this.pos.y, this.pos.z));
    this.col = world.createCollider(new RAPIER.ColliderDesc(bodyShape(this.height)), this.body);
    this.cc = world.createCharacterController(0.02);
    this.cc.setSlideEnabled(true);
    this.cc.enableAutostep(0.4, 0.2, false);
    this.cc.enableSnapToGround(0.3);
    this.cc.setMaxSlopeClimbAngle(Math.PI / 4);
  }
  setUserSens(v: number) { this.userSens = Math.max(0.35, Math.min(2.5, v)); localStorage.ironRailSens = this.userSens.toFixed(2); }
  teleport(x: number, y: number, z: number) {
    this.pos.set(x, y, z); this.vy = 0; this.prev.copy(this.pos);
    this.body.setTranslation({ x, y: y + this.height / 2, z }, true);
    this.world.step();
  }
  reset(x: number, y: number, z: number, yaw: number) {
    this.health = 100; this.stamina = 1; this.winded = false; this.climbing = false; this.activeZipline = null;
    this.sprinting = false; this.moving = false;
    this.medkits = 1; this.healing = 0; this.sinceHurt = 10;
    this.pitch = 0; this.yaw = yaw; this.lean = 0; this.leanOffset = 0; this.vel.set(0, 0, 0);
    if (this.stance !== 'stand') {
      this.stance = 'stand'; this.height = STANCE.stand.height;
      this.col.setShape(bodyShape(this.height));
    }
    this.eye = STANCE.stand.eye;
    this.teleport(x, y, z);
    this.camera.rotation.order = 'YXZ'; this.camera.rotation.set(0, yaw, 0);
    this.camera.position.set(x, y + this.eye, z);
  }
  private setStance(s: Stance) {
    if (s === this.stance) return;
    const h = STANCE[s].height;
    if (h > this.height) {
      this.upRay.origin.x = this.pos.x; this.upRay.origin.y = this.pos.y + this.height; this.upRay.origin.z = this.pos.z;
      const probe = this.world.castRay(this.upRay, h - this.height + 0.1, true, undefined, undefined, this.col);
      if (probe) return;
    }
    this.stance = s; this.height = h;
    this.col.setShape(bodyShape(h));
    // Re-centre now: otherwise the new shape spends a frame half inside the floor (getting up) or in the air (lying down)
    this.body.setTranslation({ x: this.pos.x, y: this.pos.y + h / 2, z: this.pos.z }, true); this.world.propagateModifiedBodyPositionsToColliders();
  }

  update(dt: number, input: Input) {
    this.sinceHurt += dt;
    if (this.health > 0 && this.health < 25 && this.sinceHurt > 8) this.health = Math.min(25, this.health + dt * 2);
    if (input.hit('KeyH') && this.medkits > 0 && this.health < 100 && this.healing <= 0) {
      this.healing = this.healDur; audio.weaponFoley('magOut');
    }
    if (this.healing > 0) {
      this.healing -= dt;
      if (this.healing <= 0) {
        this.healing = 0; this.medkits--;
        this.health = Math.min(100, this.health + 50);
        audio.weaponFoley('magIn'); this.onHeal?.();
      }
    }

    const kSens = 0.0022 * this.sens * this.userSens;
    this.yaw -= input.dx * kSens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.dy * kSens, -1.5, 1.5);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);

    // ---- Classic IGI Watchtower Steel Zipline traversal
    if (this.activeZipline) {
      const z = this.activeZipline;
      const zipSpeed = 11.8;
      this.zipDist += zipSpeed * dt;
      this.zipSoundAcc += zipSpeed * dt;
      if (this.zipSoundAcc > 1.8) { this.zipSoundAcc = 0; audio.ziplineSlide(); }
      const cableX = z.start.x + z.dir.x * this.zipDist;
      const cableY = z.start.y + z.dir.y * this.zipDist;
      const cableZ = z.start.z + z.dir.z * this.zipDist;
      this.pos.set(cableX, cableY - 1.85, cableZ);
      this.moving = true; this.sprinting = false; this.grounded = false;
      this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2, z: this.pos.z });
      this.vel.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-4));
      this.prev.copy(this.pos);
      if (this.zipDist >= z.len - 0.8 || input.hit('Space')) {
        this.activeZipline = null;
        this.vy = -1.5;
        this.airT = 0.28;
      }
      this.placeCamera(dt, input, sin, cos);
      return;
    }

    if (input.hit('KeyC')) this.setStance(this.stance === 'crouch' ? 'stand' : 'crouch');
    if (input.hit('KeyZ')) this.setStance(this.stance === 'prone' ? 'stand' : 'prone');
    if (input.hit('Space') && this.grounded) {
      if (this.stance !== 'stand') this.setStance('stand');
      if (this.stance === 'stand') { this.vy = JUMP; this.grounded = false; }
    }

    const f = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const r = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    this.moving = f !== 0 || r !== 0;
    if (this.stamina <= 0.02) this.winded = true; else if (this.stamina > 0.35) this.winded = false;
    const shift = input.down('ShiftLeft') || input.down('ShiftRight');
    this.sprinting = this.moving && f > 0 && this.stance === 'stand' && shift && !this.winded && !this.climbing;
    this.stamina = Math.min(1, Math.max(0, this.stamina + (this.sprinting ? -dt / 7.2 : dt * (this.moving ? 0.12 : 0.24))));
    const speed = (this.sprinting ? SPRINT : STANCE[this.stance].speed) * this.weaponSpeedMul;
    const len = Math.hypot(f, r) || 1;
    const wx = (-sin * f + cos * r) / len * speed, wz = (-cos * f - sin * r) / len * speed;

    // Ladders (zero-alloc loop)
    this.probe.set(this.pos.x, this.pos.y + 0.4, this.pos.z);
    let lad: Ladder | undefined;
    for (let i = 0; i < this.ladders.length; i++) {
      if (this.ladders[i].box.containsPoint(this.probe)) { lad = this.ladders[i]; break; }
    }
    const facing = lad ? (-sin * lad.inward.x - cos * lad.inward.z) : 0;
    if (lad && !(input.hit('Space') && this.climbing) && (this.climbing ? true : f > 0 && facing > 0.35)) {
      if (!this.climbing && this.stance !== 'stand') this.setStance('stand');
      this.climbing = true; this.vy = 0;
      const atTop = this.pos.y >= lad.top + 0.04, climb = f * (facing >= -0.2 || f < 0 ? 1 : -1) * 2.7;
      const k = Math.min(1, dt * 8), cx = (lad.spot.x - this.pos.x) * k, cz = (lad.spot.z - this.pos.z) * k;
      this.desired.x = atTop && f > 0 ? lad.inward.x * 2.5 * dt + (lad.inward.x ? 0 : cx) : cx;
      this.desired.y = atTop && f > 0 ? 0 : climb * dt;
      this.desired.z = atTop && f > 0 ? lad.inward.z * 2.5 * dt + (lad.inward.z ? 0 : cz) : cz;
      this.cc.computeColliderMovement(this.col, this.desired); const ml = this.cc.computedMovement();
      this.pos.x += ml.x; this.pos.y += ml.y; this.pos.z += ml.z;
      if (Math.abs(ml.y) > 1e-4) {
        this.rungAcc += Math.abs(ml.y);
        if (this.rungAcc > 0.3) { this.rungAcc = 0; audio.step(0.34, 'walk', 'metal'); }
      }
      if (this.cc.computedGrounded() && f <= 0) this.climbing = false;
      this.grounded = false; this.moving = f !== 0; this.sprinting = false;
      this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2, z: this.pos.z });
      this.vel.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-4)); this.prev.copy(this.pos);
      this.placeCamera(dt, input, sin, cos);
      return;
    }
    if (this.climbing && input.hit('Space')) {
      this.vy = 2.5;
      this.pos.x -= lad ? lad.inward.x * 0.3 : 0;
      this.pos.z -= lad ? lad.inward.z * 0.3 : 0;
    }
    this.climbing = false;

    this.vy += GRAVITY * dt;
    this.desired.x = wx * dt; this.desired.y = this.vy * dt; this.desired.z = wz * dt;
    this.cc.computeColliderMovement(this.col, this.desired);
    const m = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (this.grounded && this.vy < 0) this.vy = 0;
    if (m.y < this.desired.y - 1e-4 && this.vy > 0) this.vy = 0;

    this.pos.x += m.x; this.pos.y += m.y; this.pos.z += m.z;
    // The controller creeps a few mm into the floor per slide, which adds up when crawling: never let the feet end up under what is below us
    if (this.vy <= 0) {
      this.downRay.origin.x = this.pos.x; this.downRay.origin.y = this.pos.y + 0.25; this.downRay.origin.z = this.pos.z;
      const fl = this.world.castRay(this.downRay, 0.25, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, this.col);
      if (fl && fl.timeOfImpact > 0.01) this.pos.y = Math.max(this.pos.y, this.pos.y + 0.25 - fl.timeOfImpact + 0.015);
    }

    // Realistic physical footsteps & stance-specific cloth/crawl/landing foley + eased visual landing dip
    const wasAir = this.airT > 0.24;
    const airDur = this.airT;
    this.airT = this.grounded ? 0 : this.airT + dt;
    if (this.grounded && wasAir) {
      audio.step(0.82, 'land');
      feel.triggerLandDip(Math.min(0.13, 0.065 + airDur * 0.09));
      feel.feedback('small', { scale: Math.min(1.4, 0.8 + airDur) });
    }
    if (this.grounded) {
      this.strideAcc += Math.hypot(m.x, m.z);
      const stride = this.sprinting ? 1.04 : this.stance === 'crouch' ? 0.62 : this.stance === 'prone' ? 0.52 : 0.78;
      if (this.strideAcc >= stride) {
        this.strideAcc = 0;
        const mode = this.sprinting ? 'run' : this.stance === 'crouch' ? 'crouch' : this.stance === 'prone' ? 'prone' : 'walk';
        const vol = this.sprinting ? 0.8 : this.stance === 'stand' ? 0.44 : this.stance === 'crouch' ? 0.22 : 0.16;
        audio.step(vol, mode);
      }
    }
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2, z: this.pos.z });
    this.vel.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-4)); this.prev.copy(this.pos);
    this.placeCamera(dt, input, sin, cos);
  }

  private probe = new THREE.Vector3(); private desired = { x: 0, y: 0, z: 0 };
  private bobT = 0; private bobK = 0; private bobRate = 8; private eyeY = 0;
  private placeCamera(dt: number, input: Input, sin: number, cos: number) {
    this.eye += (STANCE[this.stance].eye - this.eye) * Math.min(1, dt * 12);
    const leanTarget = this.ziplining ? 0 : ((input.down('KeyE') ? 1 : 0) - (input.down('KeyQ') ? 1 : 0)) * 0.45;
    this.lean += (leanTarget - this.lean) * Math.min(1, dt * 11);
    let effLean = this.lean;
    if (Math.abs(effLean) > 0.01) {
      const sign = Math.sign(effLean), dist = Math.abs(effLean);
      this.leanRay.origin.x = this.pos.x; this.leanRay.origin.y = this.pos.y + this.eye; this.leanRay.origin.z = this.pos.z;
      this.leanRay.dir.x = cos * sign; this.leanRay.dir.y = 0; this.leanRay.dir.z = -sin * sign;
      const hit = this.world.castRay(this.leanRay, dist + 0.22, true, undefined, undefined, this.col);
      if (hit) effLean = sign * Math.max(0, hit.timeOfImpact - 0.22);
    }
    this.leanOffset = effLean;
    const kb = 1 - Math.exp(-dt * 9); this.bobK += ((this.moving && this.grounded ? 0.024 : 0) - this.bobK) * kb; this.bobRate += ((this.sprinting ? 12 : 8) - this.bobRate) * kb; this.bobT += dt * this.bobRate;
    const bob = Math.sin(this.bobT) * this.bobK;
    // Kerbs and the physics skin nudge the feet by millimetres: the eyes glide over that, but keep up with real climbs and falls
    const dy = this.pos.y - this.eyeY; this.eyeY = Math.abs(dy) > 0.5 || !this.grounded ? this.pos.y : this.eyeY + dy * (1 - Math.exp(-dt * 18));
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.pitch + feel.shakePitch, this.yaw + feel.shakeYaw, -effLean * 0.34 + feel.shakeRoll);
    this.camera.position.set(this.pos.x + cos * effLean, this.eyeY + this.eye + bob + feel.landDip, this.pos.z - sin * effLean);
  }
}
