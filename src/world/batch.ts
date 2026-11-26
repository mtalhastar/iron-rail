import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { material, type TexName } from './textures';

/** Collects static geometry per material and merges it, so a whole yard is a few dozen draw calls. */
export class Batch {
  private groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  constructor(private scene: THREE.Scene, private world: RAPIER.World) {}
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler();

  /** Box centred at (x,y,z). UVs are scaled so textures keep a fixed real-world size. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, tx: TexName, color = 0xffffff, o: { rot?: number; collide?: boolean; rough?: number; metal?: number; emissive?: number; rotX?: number; rotZ?: number } = {}) {
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv as THREE.BufferAttribute, mat = material(tx, color, o.rough ?? 0.9, o.metal ?? 0.02, o.emissive ?? 0);
    const m = (mat.map!.userData.meters as number) || 2;
    const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = f * 4 + v; uv.setXY(i, uv.getX(i) * dims[f][0] / m, uv.getY(i) * dims[f][1] / m); }
    this.place(g, mat, x, y, z, o.rot ?? 0, o.rotX ?? 0, o.rotZ ?? 0);
    if (o.collide !== false) this.collider(x, y, z, w / 2, h / 2, d / 2, o.rot ?? 0, o.rotX ?? 0, o.rotZ ?? 0);
  }
  /** Any geometry (cylinders, cones) with a plain tinted material. */
  geo(g: THREE.BufferGeometry, x: number, y: number, z: number, tx: TexName, color = 0xffffff, o: { rot?: number; rotX?: number; rotZ?: number; rough?: number; metal?: number; emissive?: number } = {}) {
    const mat = material(tx, color, o.rough ?? 0.85, o.metal ?? 0.05, o.emissive ?? 0);
    const m = (mat.map!.userData.meters as number) || 2, uv = g.attributes.uv as THREE.BufferAttribute; if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3 / m, uv.getY(i) * 3 / m);
    this.place(g, mat, x, y, z, o.rot ?? 0, o.rotX ?? 0, o.rotZ ?? 0);
  }
  private place(g: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rot: number, rx: number, rz: number) {
    this.q.setFromEuler(this.e.set(rx, rot, rz, 'YXZ')); this.m4.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(1, 1, 1)); g.applyMatrix4(this.m4);
    if (!this.groups.has(mat)) this.groups.set(mat, []); this.groups.get(mat)!.push(g);
  }
  collider(x: number, y: number, z: number, hx: number, hy: number, hz: number, rot = 0, rx = 0, rz = 0) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, rot, rz, 'YXZ'));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
  }
  cylCollider(x: number, y: number, z: number, hh: number, r: number) { this.world.createCollider(RAPIER.ColliderDesc.cylinder(hh, r).setTranslation(x, y, z)); }
  finish() {
    for (const [mat, geos] of this.groups) {
      const norm = geos.map(g => { const c = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(c.attributes)) if (!['position', 'normal', 'uv'].includes(k)) c.deleteAttribute(k); return c; });
      const merged = mergeGeometries(norm, false); if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat); mesh.castShadow = true; mesh.receiveShadow = true; this.scene.add(mesh);
    }
    this.groups.clear();
  }
}
