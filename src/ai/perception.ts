import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Player } from '../player/player';

export interface Ctx { world: RAPIER.World; player: Player; }
const tmp = new THREE.Vector3();
/** Vision chain: distance -> cone angle (dot product) -> raycast to head and chest. */
export function canSee(ctx: Ctx, eye: THREE.Vector3, yaw: number, fovDeg: number, range: number, ignore?: RAPIER.Collider): boolean {
  const p = ctx.player, head = tmp.set(p.pos.x, p.camPos.y, p.pos.z);
  const dx = head.x - eye.x, dz = head.z - eye.z, dist = Math.hypot(dx, dz, head.y - eye.y);
  if (dist > range) return false;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), flat = Math.hypot(dx, dz) || 1e-6;
  const cos = (fx * dx + fz * dz) / flat;
  if (dist > 4 && cos < Math.cos(THREE.MathUtils.degToRad(fovDeg / 2))) return false; // very close: sensed even behind them
  const targets = [head.clone(), new THREE.Vector3(p.pos.x, p.pos.y + p.heightNow * 0.6, p.pos.z)];
  for (const t of targets) {
    const v = t.clone().sub(eye), d = v.length(); v.divideScalar(d);
    const hit = ctx.world.castRay(new RAPIER.Ray(eye, v), d, true, undefined, undefined, undefined, undefined, c => c !== ignore && c !== p.col && !c.isSensor());
    if (!hit) return true;
  }
  return false;
}
