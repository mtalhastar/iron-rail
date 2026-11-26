import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { addShadowZone } from './lighting';

/** Phase 1 test level: flat ground, crates and one wagon. Replaced by iron-rail.json in phase 4. */
export function buildTestLevel(scene: THREE.Scene, world: RAPIER.World) {
  const addBox = (x: number, y: number, z: number, w: number, h: number, d: number, color: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m);
    world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y, z));
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(250, 180), new THREE.MeshStandardMaterial({ color: 0x4a4740, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  world.createCollider(RAPIER.ColliderDesc.cuboid(125, 0.5, 90).setTranslation(0, -0.5, 0));

  // crates (jumpable, crawl-under gaps)
  for (let i = 0; i < 10; i++) addBox(-8 + (i % 5) * 4, 0.6, -10 - Math.floor(i / 5) * 5, 1.2, 1.2, 1.2, 0x7a5a32);
  addBox(0, 1.1, -25, 3, 2.2, 3, 0x6b4a28);
  // wagon on raised bed with 0.6 m gap beneath: prone/crawl test
  addBox(12, 1.6, 6, 12, 0.4, 3, 0x3a4a3a);
  addBox(12, 3.2, 6, 12, 2.8, 3, 0x4a5a4a);
  for (const x of [7, 17]) addBox(x, 0.7, 6, 1.4, 1.4, 2.6, 0x222222);
  // stairs/step + low wall for jump and crouch cover
  for (let i = 0; i < 4; i++) addBox(-14, 0.2 + i * 0.4, 8 + i * 0.8, 4, 0.4 + i * 0.4, 0.8, 0x888888);
  addBox(6, 0.5, 14, 6, 1, 0.4, 0x999999);
  // sniper tower and shadow zones (guards notice you half as fast in shadow)
  addBox(-35, 3, -35, 4, 6, 4, 0x555a60);
  addShadowZone(12, 6, 14, 3.5); addShadowZone(0, -27, 8, 4);
  for (const [x, z, w, d] of [[12, 6, 14, 3.5], [0, -27, 8, 4]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.02, z); scene.add(m);
  }
  // supply hut: 8x6 room, door facing the yard (-z side is open at x 28..32), crates inside
  const wall = (x: number, z: number, w: number, d: number) => addBox(x, 1.5, z, w, 3, d, 0x7d776c);
  wall(30, -33.15, 8, 0.3); wall(26.15, -30, 0.3, 6); wall(33.85, -30, 0.3, 6);
  wall(27.1, -26.85, 2.2, 0.3); wall(32.9, -26.85, 2.2, 0.3); // front wall with a 3.6 m doorway
  addBox(30, 3.1, -30, 8.4, 0.2, 6.4, 0x55524b); // roof
  // ---- buildings and cover that break up the long sightlines
  addBox(-22, 2.5, -8, 10, 5, 14, 0x8a8478);   // warehouse A
  addBox(22, 2.5, -18, 12, 5, 8, 0x7a7f86);    // warehouse B
  addBox(-18, 2, -42, 8, 4, 6, 0x857a6c);      // office
  addBox(-8, 1.3, 18, 10, 2.6, 2.4, 0x8a3a2a); addBox(11, 1.3, 18, 10, 2.6, 2.4, 0x2a5a8a); // container row, gap in the middle
  addBox(-8, 3.9, 18, 10, 2.6, 2.4, 0x3a6a3a);                                               // stacked container
  addBox(16, 1.3, -42, 6, 2.6, 2.4, 0x8a6a2a); addBox(16, 1.3, -45, 6, 2.6, 2.4, 0x8a3a2a);
  addBox(-5, 1.3, -2, 2.4, 2.6, 8, 0x555a60);  // freestanding wall block mid-yard
  for (const [x, w] of [[-20, 24], [20, 24]]) addBox(x, 1.5, -50, w, 3, 0.4, 0x6d6a64); // long wall with a central gap
  addBox(-40, 1.5, 0, 0.4, 3, 40, 0x6d6a64);                                              // west fence line
}
