import * as THREE from 'three';
import { RAPIER } from '../core/physics';

export const THROW_SPEED = 16;
const DIR = new THREE.Vector3(), NORM = new THREE.Vector3();
const RAY = { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: -1, z: 0 } };

/** Simulates a projectile path with bouncing (zero allocations per step); used for grenades, arc preview, and distraction throws. */
export function stepGrenade(world: RAPIER.World, p: THREE.Vector3, v: THREE.Vector3, dt: number, bounced?: () => void, bounceRest = 0.45) {
  v.y -= 9.81 * dt;
  const speed = v.length(), dist = speed * dt; if (dist < 1e-6) return;
  DIR.copy(v).divideScalar(speed);
  RAY.origin.x = p.x; RAY.origin.y = p.y; RAY.origin.z = p.z;
  RAY.dir.x = DIR.x; RAY.dir.y = DIR.y; RAY.dir.z = DIR.z;
  const hit = world.castRayAndGetNormal(RAY as RAPIER.Ray, dist + 0.08, true);
  if (hit) {
    NORM.set(hit.normal.x, hit.normal.y, hit.normal.z);
    p.addScaledVector(DIR, Math.max(0, hit.timeOfImpact - 0.08));
    v.reflect(NORM).multiplyScalar(bounceRest);
    if (NORM.y > 0.7 && Math.abs(v.y) < 1) { v.y = 0; v.x *= 0.85; v.z *= 0.85; }
    bounced?.();
  } else p.addScaledVector(DIR, dist);
}
