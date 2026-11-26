import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Input } from '../core/input';
import { audio } from '../core/audio';
import type { Ladder } from '../world/levelBuilder';

type Stance = 'stand' | 'crouch' | 'prone';
const STANCE = {
  stand:  { height: 1.8, eye: 1.65, speed: 4.2 },
  crouch: { height: 1.2, eye: 1.05, speed: 2.2 },
  prone:  { height: 0.5, eye: 0.45, speed: 0.9 },
};
const RADIUS = 0.35, SPRINT = 7, GRAVITY = -20, JUMP = 6.5;

export class Player {
  pos = new THREE.Vector3(0, 1, 30);
  yaw = 0; pitch = 0;
  stance: Stance = 'stand';
  sprinting = false; moving = false;
  ladders: Ladder[] = []; climbing = false; private rungAcc = 0;
  private vy = 0; private grounded = false; private strideAcc = 0; private airT = 0;
  private eye = STANCE.stand.eye; private lean = 0;
  sens = 1; health = 100;
  /** 0..1. Sprinting drains it; run it to zero and you can't sprint until it is back above 0.35. */
  stamina = 1; private winded = false;
  hurt?: (dmg: number, from?: THREE.Vector3) => void = (d) => { this.health = Math.max(0, this.health - d); };
  private body: RAPIER.RigidBody; col: RAPIER.Collider; private cc: RAPIER.KinematicCharacterController;
  private height = STANCE.stand.height;
  get heightNow() { return this.height; }
  get camPos() { return this.camera.position; }
  vel = new THREE.Vector3(); private prev = new THREE.Vector3();

  constructor(private world: RAPIER.World, private camera: THREE.PerspectiveCamera) {
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(this.pos.x, this.pos.y, this.pos.z));
    this.col = world.createCollider(this.capsule(this.height), this.body);
    this.cc = world.createCharacterController(0.02);
    this.cc.setSlideEnabled(true);
    this.cc.enableAutostep(0.4, 0.2, false);
    this.cc.enableSnapToGround(0.3);
    this.cc.setMaxSlopeClimbAngle(Math.PI / 4);
  }
  teleport(x: number, y: number, z: number) { this.pos.set(x, y, z); this.vy = 0; this.prev.copy(this.pos); this.body.setTranslation({ x, y: y + this.height / 2, z }, true); this.world.step(); }
  private capsule(h: number) { const half = Math.max(0.01, (h - 2 * RADIUS) / 2); return RAPIER.ColliderDesc.capsule(half, RADIUS); }

  /** Feet at pos.y; capsule center sits h/2 above. */
  private setStance(s: Stance) {
    if (s === this.stance) return;
    const h = STANCE[s].height;
    if (h > this.height) { // standing up needs headroom
      const probe = this.world.castRay(new RAPIER.Ray({ x: this.pos.x, y: this.pos.y + this.height, z: this.pos.z }, { x: 0, y: 1, z: 0 }), h - this.height + 0.1, true, undefined, undefined, this.col);
      if (probe) return;
    }
    this.stance = s; this.height = h;
    this.col.setShape(new RAPIER.Capsule(Math.max(0.01, (h - 2 * RADIUS) / 2), RADIUS));
  }

  update(dt: number, input: Input) {
    // look
    this.yaw -= input.dx * 0.0022 * this.sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.dy * 0.0022 * this.sens, -1.5, 1.5);

    // stance
    if (input.hit('KeyC')) this.setStance(this.stance === 'crouch' ? 'stand' : 'crouch');
    if (input.hit('KeyZ')) this.setStance(this.stance === 'prone' ? 'stand' : 'prone');
    if (input.hit('Space') && this.grounded) {
      if (this.stance !== 'stand') this.setStance('stand');
      if (this.stance === 'stand') { this.vy = JUMP; this.grounded = false; }
    }

    // move
    const f = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const r = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    this.moving = f !== 0 || r !== 0;
    if (this.stamina <= 0.02) this.winded = true; else if (this.stamina > 0.35) this.winded = false;
    this.sprinting = this.moving && f > 0 && this.stance === 'stand' && input.down('ShiftLeft') && !this.winded && !this.climbing;
    this.stamina = Math.min(1, Math.max(0, this.stamina + (this.sprinting ? -dt / 7 : dt * (this.moving ? 0.1 : 0.2))));
    const speed = this.sprinting ? SPRINT : STANCE[this.stance].speed;
    const len = Math.hypot(f, r) || 1;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const wx = (-sin * f + cos * r) / len * speed, wz = (-cos * f - sin * r) / len * speed;

    // ladders: inside a ladder's volume, facing it, W climbs and S descends; no gravity while on it; Space lets go
    const lad = this.ladders.find(l => l.box.containsPoint(this.probe.set(this.pos.x, this.pos.y + 0.4, this.pos.z)));
    const facing = lad ? (-sin * lad.inward.x - cos * lad.inward.z) : 0;
    if (lad && !(input.hit('Space') && this.climbing) && (this.climbing ? true : f > 0 && facing > 0.35)) {
      if (!this.climbing && this.stance !== 'stand') this.setStance('stand');
      this.climbing = true; this.vy = 0;
      const atTop = this.pos.y >= lad.top + 0.04, climb = f * (facing >= -0.2 || f < 0 ? 1 : -1) * 2.6;
      const k = Math.min(1, dt * 8), cx = (lad.spot.x - this.pos.x) * k, cz = (lad.spot.z - this.pos.z) * k; // settle onto the ladder's centre line
      const desiredL = atTop && f > 0 ? { x: lad.inward.x * 2.4 * dt + (lad.inward.x ? 0 : cx), y: 0, z: lad.inward.z * 2.4 * dt + (lad.inward.z ? 0 : cz) } : { x: cx, y: climb * dt, z: cz };
      this.cc.computeColliderMovement(this.col, desiredL); const ml = this.cc.computedMovement();
      this.pos.x += ml.x; this.pos.y += ml.y; this.pos.z += ml.z;
      if (Math.abs(ml.y) > 1e-4) { this.rungAcc += Math.abs(ml.y); if (this.rungAcc > 0.3) { this.rungAcc = 0; audio.step(0.3, false, 'metal'); } }
      if (this.cc.computedGrounded() && f <= 0) this.climbing = false; // stepped off at the bottom
      this.grounded = false; this.moving = f !== 0; this.sprinting = false;
      this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2, z: this.pos.z }); this.world.step();
      this.vel.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-4)); this.prev.copy(this.pos);
      this.placeCamera(dt, input, sin, cos); return;
    }
    if (this.climbing && input.hit('Space')) { this.vy = 2.5; this.pos.x -= lad ? lad.inward.x * 0.3 : 0; this.pos.z -= lad ? lad.inward.z * 0.3 : 0; } // push off
    this.climbing = false;

    this.vy += GRAVITY * dt;
    const desired = { x: wx * dt, y: this.vy * dt, z: wz * dt };
    this.cc.computeColliderMovement(this.col, desired);
    const m = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (this.grounded && this.vy < 0) this.vy = 0;
    if (m.y < desired.y - 1e-4 && this.vy > 0) this.vy = 0; // head bump

    this.pos.x += m.x; this.pos.y += m.y; this.pos.z += m.z;
    // footsteps: one per stride of ground actually covered; loudness by gait
    const wasAir = this.airT > 0.25; this.airT = this.grounded ? 0 : this.airT + dt;
    if (this.grounded && wasAir) audio.step(0.7, true); // landing
    if (this.grounded) {
      this.strideAcc += Math.hypot(m.x, m.z);
      const stride = this.sprinting ? 1.05 : this.stance === 'crouch' ? 0.6 : this.stance === 'prone' ? 0.55 : 0.78;
      if (this.strideAcc >= stride) { this.strideAcc = 0; audio.step(this.sprinting ? 0.75 : this.stance === 'stand' ? 0.38 : this.stance === 'crouch' ? 0.14 : 0.07, this.sprinting); }
    }
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2, z: this.pos.z });
    this.world.step(); // keep colliders in sync; the world has no dynamic bodies yet

    this.vel.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-4)); this.prev.copy(this.pos);
    this.placeCamera(dt, input, sin, cos);
  }
  private probe = new THREE.Vector3();
  private placeCamera(dt: number, input: Input, sin: number, cos: number) {
    // camera: smooth eye height and lean
    this.eye += (STANCE[this.stance].eye - this.eye) * Math.min(1, dt * 12);
    const leanTarget = ((input.down('KeyE') ? 1 : 0) - (input.down('KeyQ') ? 1 : 0)) * 0.45;
    this.lean += (leanTarget - this.lean) * Math.min(1, dt * 10);
    const bob = this.moving && this.grounded ? Math.sin(performance.now() * (this.sprinting ? 0.012 : 0.008)) * 0.025 : 0;
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.pitch, this.yaw, -this.lean * 0.35);
    this.camera.position.set(this.pos.x + cos * this.lean, this.pos.y + this.eye + bob, this.pos.z - sin * this.lean);
  }
}
