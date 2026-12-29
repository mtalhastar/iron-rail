import { RAPIER } from '../core/physics';
import type { Player } from '../player/player';

export interface Ctx { world: RAPIER.World; player: Player; }
const RAY = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
const DEG2RAD = Math.PI / 180;
let _visIgnore: RAPIER.Collider | undefined;
let _visPlayerCol: RAPIER.Collider | undefined;
const VIS_PRED = (c: RAPIER.Collider) => c !== _visIgnore && c !== _visPlayerCol && !c.isSensor();

/** Zero-allocation vision chain: squared distance -> cone angle (dot product) -> raycast to head and chest.
 *  Guards only have 360-deg sixth-sense when bumped (< 0.95 m) or sprinted right behind (< 2.4 m),
 *  allowing authentic silent knife backstabs on guards facing the opposite way! */
export function canSee(ctx: Ctx, eye: { x: number; y: number; z: number }, yaw: number, fovDeg: number, range: number, ignore?: RAPIER.Collider): boolean {
  const p = ctx.player, cp = p.camPos;
  const dx = cp.x - eye.x, dy = cp.y - eye.y, dz = cp.z - eye.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > range * range) return false;
  const dist = Math.sqrt(distSq);
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), flat = Math.hypot(dx, dz) || 1e-6;
  const cos = (fx * dx + fz * dz) / flat;
  const senseDist = p.sprinting ? 2.4 : 0.95;
  if (dist > senseDist && cos < Math.cos(fovDeg * 0.5 * DEG2RAD)) return false;
  _visIgnore = ignore; _visPlayerCol = p.col;
  RAY.origin.x = eye.x; RAY.origin.y = eye.y; RAY.origin.z = eye.z;
  if (dist > 1e-4) {
    RAY.dir.x = dx / dist; RAY.dir.y = dy / dist; RAY.dir.z = dz / dist;
    if (!ctx.world.castRay(RAY, dist, true, undefined, undefined, undefined, undefined, VIS_PRED)) return true;
  } else return true;
  const cx = p.pos.x - eye.x, cy = p.pos.y + p.heightNow * 0.6 - eye.y, cz = p.pos.z - eye.z;
  const cDist = Math.hypot(cx, cy, cz);
  if (cDist > 1e-4) {
    RAY.dir.x = cx / cDist; RAY.dir.y = cy / cDist; RAY.dir.z = cz / cDist;
    if (!ctx.world.castRay(RAY, cDist, true, undefined, undefined, undefined, undefined, VIS_PRED)) return true;
  }
  return false;
}
