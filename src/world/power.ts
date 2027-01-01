import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { audio } from '../core/audio';
import { emitNoise } from '../core/noise';
import { env } from './lighting';
import { PROBE } from './probes';
import type { Hittable } from '../weapons/targets';

const canvas = () => { const c = document.createElement('canvas'); c.width = 128; c.height = 192; const g = c.getContext('2d')!; g.fillStyle = '#7d868a'; g.fillRect(0, 0, 128, 192); g.strokeStyle = '#3d4346'; g.lineWidth = 5; g.strokeRect(7, 7, 114, 178); g.fillStyle = '#f2c21b'; g.beginPath(); g.moveTo(64, 34); g.lineTo(100, 96); g.lineTo(28, 96); g.fill(); g.fillStyle = '#17181a'; g.beginPath(); g.moveTo(69, 48); g.lineTo(53, 72); g.lineTo(64, 72); g.lineTo(58, 91); g.lineTo(76, 66); g.lineTo(65, 66); g.fill(); g.font = 'bold 17px sans-serif'; g.textAlign = 'center'; g.fillText('DANGER', 64, 122); g.font = 'bold 13px sans-serif'; g.fillText('HIGH VOLTAGE', 64, 140); g.fillStyle = '#30363a'; for (let i = 0; i < 3; i++) g.fillRect(36, 154 + i * 8, 56, 3); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };

/** Wall fuse box feeding half the yard (0 = west of the centre line, 1 = east). Cut it or shoot it: lamps, cameras and searchlights on that side go dark until a guard comes to fix it. */
export class FuseBox implements Hittable {
  hp = 30; out = false; mesh = new THREE.Group(); pos: THREE.Vector3; standPos: THREE.Vector3; col: RAPIER.Collider; onCut?: (b: FuseBox) => void; onFixed?: (b: FuseBox) => void;
  private led = new THREE.MeshBasicMaterial({ color: 0x5dff8a });
  constructor(scene: THREE.Scene, world: RAPIER.World, public zone: 0 | 1, x: number, z: number, yaw: number, public label: string) {
    this.pos = new THREE.Vector3(x, 1.4, z); this.standPos = new THREE.Vector3(x + Math.sin(yaw) * 0.95, 0, z + Math.cos(yaw) * 0.95);
    const steel = new THREE.MeshStandardMaterial({ color: 0x6f787c, roughness: 0.55, metalness: 0.5 }), face = new THREE.MeshStandardMaterial({ map: canvas(), roughness: 0.6, metalness: 0.3 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.94, 0.2), steel), door = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.86), face); door.position.z = 0.104; box.castShadow = true;
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), this.led); led.position.set(0.21, 0.36, 0.11);
    for (const px of [-0.16, 0, 0.16]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 1.6, 8), steel); p.position.set(px, 1.27, -0.04); this.mesh.add(p); }
    this.mesh.add(box, door, led); this.mesh.position.copy(this.pos); this.mesh.rotation.y = yaw; scene.add(this.mesh);
    this.col = world.createCollider(RAPIER.ColliderDesc.cuboid(0.31, 0.47, 0.12).setTranslation(x, 1.4, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }));
  }
  private apply(out: boolean) { this.out = out; env.out[this.zone] = out; PROBE.lamp.value.setComponent(this.zone, out ? 0 : 1); this.led.color.setHex(out ? 0x2a0a08 : 0x5dff8a); }
  takeHit(d: number) { if (!this.out && (this.hp -= d) <= 0) { emitNoise(this.pos, 14); this.cut(); } }
  cut() { if (this.out) return; this.apply(true); audio.powerDown(); this.onCut?.(this); }
  fix() { if (!this.out) return; this.hp = 30; this.apply(false); audio.tag(); this.onFixed?.(this); }
  reset(out = false) { this.hp = out ? 0 : 30; this.apply(out); }
}
