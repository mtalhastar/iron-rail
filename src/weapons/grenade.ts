import * as THREE from 'three';
import { RAPIER } from '../core/physics';

export const THROW_SPEED = 16;
/** Simulates a grenade path with bouncing; used both for the arc preview and the real throw. */
export function stepGrenade(world: RAPIER.World, p: THREE.Vector3, v: THREE.Vector3, dt: number, bounced?: () => void) {
  v.y -= 9.81 * dt;
  const dist = v.length() * dt; if (dist < 1e-6) return;
  const dir = v.clone().normalize();
  const hit = world.castRayAndGetNormal(new RAPIER.Ray(p, dir), dist + 0.1, true);
  if (hit) {
    const n = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
    p.addScaledVector(dir, Math.max(0, hit.timeOfImpact - 0.1));
    v.reflect(n).multiplyScalar(0.45);
    if (n.y > 0.7 && Math.abs(v.y) < 1) v.y = 0, v.x *= 0.9, v.z *= 0.9;
    bounced?.();
  } else p.addScaledVector(dir, dist);
}
