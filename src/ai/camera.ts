import * as THREE from 'three';
import { canSee, type Ctx } from './perception';
import { DIFF, VISION } from './config';
import { lightLevel } from '../world/lighting';

/** Security camera: sweeps left and right, same vision check as guards, 60 degree cone, raises the alarm at 100. */
export class SecurityCamera {
  mesh = new THREE.Group(); head = new THREE.Group(); awareness = 0; disabled = false; yaw: number; private t = Math.random() * 6; private led: THREE.Mesh; private beam: THREE.Mesh;
  constructor(scene: THREE.Scene, public x: number, public y: number, public z: number, private baseYaw: number, private sweep = 0.9) {
    this.yaw = baseYaw; this.mesh.position.set(x, 0, z);
    const mat = new THREE.MeshStandardMaterial({ color: 0x333 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, y, 8), mat); pole.position.y = y / 2; this.mesh.add(pole);
    this.head.position.y = y; const body = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.22, 0.5), mat); this.led = new THREE.Mesh(new THREE.SphereGeometry(0.04), new THREE.MeshBasicMaterial({ color: 0xff2020 })); this.led.position.set(0, 0.08, -0.26);
    this.beam = new THREE.Mesh(new THREE.ConeGeometry(Math.tan(THREE.MathUtils.degToRad(VISION.cameraFov / 2)) * 10, 10, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.035, side: THREE.FrontSide, depthWrite: false }));
    this.beam.geometry.translate(0, -5, 0); this.beam.rotation.x = Math.PI / 2; // apex at head, opening forward (-z)
    this.head.add(body, this.led, this.beam); this.mesh.add(this.head); scene.add(this.mesh);
  }
  get eye() { return new THREE.Vector3(this.x, this.y, this.z); }
  disable() { this.disabled = true; (this.led.material as THREE.MeshBasicMaterial).color.setHex(0x222222); this.beam.visible = false; }
  update(dt: number, ctx: Ctx, alarm: () => void) {
    this.head.rotation.y = this.yaw;
    if (this.disabled) return;
    this.t += dt; this.yaw = this.baseYaw + Math.sin(this.t * 0.5) * this.sweep;
    if (canSee(ctx, this.eye, this.yaw, VISION.cameraFov, VISION.cameraRange)) {
      this.awareness += 60 * DIFF.meter * lightLevel(ctx.player.pos) * (ctx.player.stance === 'stand' ? 1 : 0.5) * dt;
      if (this.awareness >= 100) { this.awareness = 100; alarm(); }
    } else this.awareness = Math.max(0, this.awareness - 20 * dt);
  }
}
