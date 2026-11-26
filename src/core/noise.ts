import * as THREE from 'three';
/** Sound events for enemy hearing (phase 3). Radii in metres. */
export interface NoiseEvent { pos: THREE.Vector3; radius: number; time: number; }
export const noises: NoiseEvent[] = [];
export function emitNoise(pos: THREE.Vector3, radius: number) {
  noises.push({ pos: pos.clone(), radius, time: performance.now() });
  if (noises.length > 64) noises.shift();
}
