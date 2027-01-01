import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { canSee, type Ctx } from './perception';
import { DIFF, VISION } from './config';
import { env, lightLevel } from '../world/lighting';
import { audio } from '../core/audio';
import { emitNoise } from '../core/noise';
import type { Hittable } from '../weapons/targets';

const CAM_MAT = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.55, metalness: 0.5 });
const CAM_POLE_GEO = new THREE.CylinderGeometry(0.06, 0.08, 1, 8);
const CAM_BODY_GEO = new THREE.BoxGeometry(0.25, 0.22, 0.5);
const CAM_LED_GEO = new THREE.SphereGeometry(0.045, 8, 6);
const CAM_BEAM_GEO = new THREE.ConeGeometry(Math.tan(THREE.MathUtils.degToRad(VISION.cameraFov / 2)) * 10, 10, 20, 1, true).translate(0, -5, 0);

/** Security camera: sweeps left and right, shootable (implements Hittable), 60 degree cone, raises the alarm at 100. */
export class SecurityCamera implements Hittable {
  hp = 20; mesh = new THREE.Group(); head = new THREE.Group(); awareness = 0; disabled = false; destroyed = false;
  tagged = false; tagProgress = 0; yaw: number; onDestroy?: (c: SecurityCamera) => void;
  private t = Math.random() * 6; private led: THREE.Mesh; private beam: THREE.Mesh;
  private beamMat: THREE.MeshBasicMaterial; private ledMat: THREE.MeshBasicMaterial;
  private _eye: THREE.Vector3; private col: RAPIER.Collider;

  constructor(scene: THREE.Scene, world: RAPIER.World, registry: Map<number, Hittable>, public x: number, public y: number, public z: number, private baseYaw: number, private sweep = 0.9) {
    this.yaw = baseYaw; this._eye = new THREE.Vector3(x, y, z); this.mesh.position.set(x, 0, z);
    const pole = new THREE.Mesh(CAM_POLE_GEO, CAM_MAT);
    pole.scale.set(1, y, 1); pole.position.y = y / 2; pole.updateMatrix(); pole.matrixAutoUpdate = false;
    this.mesh.add(pole);
    this.head.position.y = y;
    const body = new THREE.Mesh(CAM_BODY_GEO, CAM_MAT);
    this.ledMat = new THREE.MeshBasicMaterial({ color: 0xff2020 });
    this.led = new THREE.Mesh(CAM_LED_GEO, this.ledMat); this.led.position.set(0, 0.08, -0.26);
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.04, side: THREE.FrontSide, depthWrite: false });
    this.beam = new THREE.Mesh(CAM_BEAM_GEO, this.beamMat);
    this.beam.rotation.x = Math.PI / 2; // apex at head, opening forward (-z)
    this.head.add(body, this.led, this.beam); this.mesh.add(this.head);
    this.mesh.updateMatrix(); this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
    this.col = world.createCollider(RAPIER.ColliderDesc.cuboid(0.24, 0.22, 0.34).setTranslation(x, y, z));
    registry.set(this.col.handle, this);
  }
  get eye() { return this._eye; }
  takeHit(dmg: number) {
    if (this.destroyed) return;
    this.hp -= dmg;
    if (this.hp <= 0) {
      this.destroyed = true; this.disable();
      this.head.rotation.x = 0.7;
      audio.cameraBreak();
      emitNoise(this._eye, 12);
      this.onDestroy?.(this);
    }
  }
  /** Power cut: blind until the fuse box is fixed. */
  offline = false;
  setOffline(on: boolean) { if (on === this.offline) return; this.offline = on; if (this.disabled) return; this.beam.visible = !on; this.awareness = 0; if (on) this.ledMat.color.setHex(0x222222); }
  disable() { this.disabled = true; this.awareness = 0; this.ledMat.color.setHex(0x222222); this.beam.visible = false; }
  reset() {
    this.hp = 20; this.disabled = false; this.destroyed = false; this.awareness = 0;
    this.tagged = false; this.tagProgress = 0; this.head.rotation.x = 0; this.offline = false;
    this.ledMat.color.setHex(0xff2020); this.beamMat.color.setHex(0xff3030); this.beamMat.opacity = 0.04; this.beam.visible = true;
  }
  update(dt: number, ctx: Ctx, alarm: () => void) {
    this.head.rotation.y = this.yaw;
    if (this.disabled || this.offline) return;
    this.t += dt; this.yaw = this.baseYaw + Math.sin(this.t * 0.5) * this.sweep;
    if (canSee(ctx, this._eye, this.yaw, VISION.cameraFov, VISION.cameraRange * env.sight)) {
      this.awareness += 60 * DIFF.meter * lightLevel(ctx.player.pos) * (ctx.player.stance === 'stand' ? 1 : 0.5) * dt;
      if (this.awareness >= 100) { this.awareness = 100; alarm(); }
    } else this.awareness = Math.max(0, this.awareness - 20 * dt);
    const k = Math.min(1, this.awareness / 100);
    if (k > 0.02) {
      this.beamMat.color.setRGB(1, 0.2 + (1 - k) * 0.35, 0.12);
      this.beamMat.opacity = 0.04 + k * (0.09 + Math.sin(this.t * 14) * 0.025);
      this.ledMat.color.setHex(k > 0.5 ? 0xff9a20 : 0xff2020);
    } else {
      this.beamMat.color.setHex(0xff3030);
      this.beamMat.opacity = 0.04;
      this.ledMat.color.setHex(0xff2020);
    }
  }
}
