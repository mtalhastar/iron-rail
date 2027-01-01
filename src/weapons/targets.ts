import * as THREE from 'three';
import { RAPIER } from '../core/physics';

/** Practice dummies, guards, and shootable security cameras implement Hittable. */
export interface Hittable { hp: number; mesh: THREE.Object3D; readonly isHead?: (hitY: number) => boolean; takeHit(dmg: number, head: boolean, from?: THREE.Vector3, isBlast?: boolean): void; /** Told where a round struck and its direction just before takeHit. */ hitAt?(p: THREE.Vector3, dir: THREE.Vector3, power?: number): void; }
export class Dummy implements Hittable {
  hp = 100; mesh: THREE.Group; private flash = 0; private deadT = 0; head: THREE.Mesh; body: THREE.Mesh;
  constructor(scene: THREE.Scene, world: RAPIER.World, public x: number, public z: number, registry: Map<number, Hittable>) {
    this.mesh = new THREE.Group(); this.mesh.position.set(x, 0, z);
    this.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.62, 6, 16).scale(1.1, 1, 0.65), new THREE.MeshStandardMaterial({ color: 0x8a3b2c, roughness: 0.8 }));
    this.body.position.y = 1.05; this.head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 18, 12), new THREE.MeshStandardMaterial({ color: 0xc89a7a, roughness: 0.7 }));
    this.head.position.y = 1.65;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.6, 12), new THREE.MeshStandardMaterial({ color: 0x3a3530, roughness: 0.9 })); post.position.y = 0.3;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.06, 20), post.material); foot.position.y = 0.03;
    for (const m of [this.body, this.head, post, foot]) { m.castShadow = true; this.mesh.add(m); }
    scene.add(this.mesh);
    const c = world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.9, 0.2).setTranslation(x, 0.9, z));
    registry.set(c.handle, this);
  }
  get dead() { return this.hp <= 0; }
  takeHit(dmg: number, head: boolean, _from?: THREE.Vector3, isBlast = false) {
    if (this.dead) return;
    if (head) this.hp = 0; // guaranteed 1-shot headshot
    else if (isBlast) this.hp -= dmg;
    else this.hp -= Math.min(34, dmg); // strictly >= 3 body bullets
    this.flash = 0.12;
    if (this.dead) this.deadT = 4;
  }
  update(dt: number) {
    if (this.flash <= 0 && !this.dead) return;
    this.flash = Math.max(0, this.flash - dt);
    (this.body.material as THREE.MeshStandardMaterial).emissive.setHex(this.flash > 0 ? 0xff4422 : 0);
    if (this.dead) {
      this.mesh.rotation.x += (-Math.PI / 2 - this.mesh.rotation.x) * Math.min(1, dt * 8);
      if ((this.deadT -= dt) <= 0) { this.hp = 100; this.mesh.rotation.x = 0; }
    }
  }
}
