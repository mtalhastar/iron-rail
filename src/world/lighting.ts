import * as THREE from 'three';

/** Shadow zones: standing in one halves how fast guards notice you. Spotlights and streetlamps expose you. */
export interface ZoneEntry { box: THREE.Box3; indoor: boolean; }
export const shadowZones: THREE.Box3[] = [];
const zoneEntries: ZoneEntry[] = [];
export const searchlightSpots: { x: number; z: number; r: number; off?: boolean }[] = [];
export const lampSpots: { x: number; z: number; r: number }[] = [];

/** Weather, time of day and power, as the guards experience them. `out[0]` = west side dark, `out[1]` = east. */
export const env = { ambient: 1, sight: 1, hearing: 1, night: false, out: [false, false] };
export const dark = (x: number) => env.out[x < 0 ? 0 : 1];

export function addShadowZone(x: number, z: number, w: number, d: number, indoor = false) {
  const box = new THREE.Box3(new THREE.Vector3(x - w / 2, -1, z - d / 2), new THREE.Vector3(x + w / 2, 5, z + d / 2));
  shadowZones.push(box); zoneEntries.push({ box, indoor });
}

export function inIndoorShadow(p: { x: number; y: number; z: number }) {
  for (let i = 0; i < zoneEntries.length; i++) {
    const z = zoneEntries[i]; if (!z.indoor) continue;
    const b = z.box; if (p.x >= b.min.x && p.x <= b.max.x && p.z >= b.min.z && p.z <= b.max.z && p.y >= b.min.y && p.y <= b.max.y) return true;
  }
  return false;
}

/** True when an active tower searchlight beam sweeps over an outdoor position. */
export function inSpotlight(p: { x: number; y: number; z: number }): boolean {
  if (p.y > 6.5 || inIndoorShadow(p)) return false;
  for (let i = 0; i < searchlightSpots.length; i++) {
    const s = searchlightSpots[i], dx = p.x - s.x, dz = p.z - s.z; if (s.off) continue;
    if (dx * dx + dz * dz <= s.r * s.r) return true;
  }
  return false;
}

export function lightLevel(p: THREE.Vector3) {
  let inShadow = false, indoor = false;
  for (let i = 0; i < zoneEntries.length; i++) {
    const z = zoneEntries[i];
    if (z.box.containsPoint(p)) { inShadow = true; if (z.indoor) { indoor = true; break; } }
  }
  if (indoor) return dark(p.x) ? 0.26 : 0.5;
  for (let i = 0; i < searchlightSpots.length; i++) {
    const s = searchlightSpots[i], dx = p.x - s.x, dz = p.z - s.z, d2 = dx * dx + dz * dz; if (s.off) continue;
    if (p.y <= 6.5 && d2 <= s.r * s.r) return 1.8 - 0.35 * (d2 / (s.r * s.r));
  }
  if (inShadow) return 0.5 * Math.min(1, env.ambient * 1.25);
  for (let i = 0; i < lampSpots.length; i++) {
    const l = lampSpots[i], dx = p.x - l.x, dz = p.z - l.z, d2 = dx * dx + dz * dz;
    if (d2 < l.r * l.r && !dark(l.x)) return (env.night ? Math.max(env.ambient, 1.05 - 0.5 * d2 / (l.r * l.r)) : 1) + 0.2 * (1 - d2 / (l.r * l.r));
  }
  return env.ambient;
}
