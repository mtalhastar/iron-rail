import * as THREE from 'three';
/** Shadow zones: standing in one halves how fast guards notice you. Phase 4 derives these from the level JSON. */
export const shadowZones: THREE.Box3[] = [];
export function addShadowZone(x: number, z: number, w: number, d: number) {
  shadowZones.push(new THREE.Box3(new THREE.Vector3(x - w / 2, -1, z - d / 2), new THREE.Vector3(x + w / 2, 5, z + d / 2)));
}
export function lightLevel(p: THREE.Vector3) { return shadowZones.some(b => b.containsPoint(p)) ? 0.5 : 1; }
