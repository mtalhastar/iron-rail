import { colliderSurf } from '../weapons/weaponSystem';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { material, materialBatched, type TexName } from './textures';

/** Collects static geometry per material and merges it using baked vertex colors,
 *  collapsing hundreds of tinted props into ~15 draw calls total. */
export class Batch {
  private groups = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
  constructor(private scene: THREE.Scene, private world: RAPIER.World) {}
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler();
  private posV = new THREE.Vector3(); private oneV = new THREE.Vector3(1, 1, 1); private tmpCol = new THREE.Color();

  /** Box centred at (x,y,z). UVs are scaled so textures keep a fixed real-world size. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, tx: TexName, color = 0xffffff, o: { rot?: number; collide?: boolean; rough?: number; metal?: number; emissive?: number; rotX?: number; rotZ?: number } = {}) {
    if (tx === 'metal' && Math.max(w, h, d) < 2.6) tx = 'steel'; // corrugated sheet only belongs on big panels
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv as THREE.BufferAttribute;
    const isEm = !!o.emissive;
    const mat = isEm ? material(tx, color, o.rough ?? 0.9, o.metal ?? 0.02, o.emissive) : materialBatched(tx, o.rough ?? 0.9, o.metal ?? 0.02);
    const m = (mat.map!.userData.meters as number) || 2;
    const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = f * 4 + v; uv.setXY(i, uv.getX(i) * dims[f][0] / m, uv.getY(i) * dims[f][1] / m); }
    if (!isEm) this.paintColor(g, color);
    this.place(g, mat, x, y, z, o.rot ?? 0, o.rotX ?? 0, o.rotZ ?? 0);
    if (o.collide !== false) this.collider(x, y, z, w / 2, h / 2, d / 2, o.rot ?? 0, o.rotX ?? 0, o.rotZ ?? 0, /metal|steel|rust|roof/.test(tx) ? 'metal' : /wood|bark/.test(tx) ? 'wood' : /dirt|gravel|grass/.test(tx) ? 'dirt' : undefined);
  }
  /** Any geometry (cylinders, cones) with a tinted material. */
  geo(g: THREE.BufferGeometry, x: number, y: number, z: number, tx: TexName, color = 0xffffff, o: { rot?: number; rotX?: number; rotZ?: number; rough?: number; metal?: number; emissive?: number } = {}) {
    if (tx === 'metal') tx = 'steel';
    const isEm = !!o.emissive;
    const mat = isEm ? material(tx, color, o.rough ?? 0.85, o.metal ?? 0.05, o.emissive) : materialBatched(tx, o.rough ?? 0.85, o.metal ?? 0.05);
    const m = (mat.map!.userData.meters as number) || 2, uv = g.attributes.uv as THREE.BufferAttribute;
    if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3 / m, uv.getY(i) * 3 / m);
    if (!isEm) this.paintColor(g, color);
    this.place(g, mat, x, y, z, o.rot ?? 0, o.rotX ?? 0, o.rotZ ?? 0);
  }
  private paintColor(g: THREE.BufferGeometry, hex: number) {
    this.tmpCol.setHex(hex);
    const n = g.attributes.position.count, arr = new Float32Array(n * 3);
    const r = this.tmpCol.r, gr = this.tmpCol.g, b = this.tmpCol.b;
    for (let i = 0; i < n; i++) { const j = i * 3; arr[j] = r; arr[j + 1] = gr; arr[j + 2] = b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  private place(g: THREE.BufferGeometry, mat: THREE.MeshStandardMaterial, x: number, y: number, z: number, rot: number, rx: number, rz: number) {
    this.q.setFromEuler(this.e.set(rx, rot, rz, 'YXZ')); this.m4.compose(this.posV.set(x, y, z), this.q, this.oneV); g.applyMatrix4(this.m4);
    let list = this.groups.get(mat); if (!list) this.groups.set(mat, (list = [])); list.push(g);
  }
  collider(x: number, y: number, z: number, hx: number, hy: number, hz: number, rot = 0, rx = 0, rz = 0, surf?: 'metal' | 'wood' | 'dirt') {
    this.q.setFromEuler(this.e.set(rx, rot, rz, 'YXZ'));
    const c = this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w })); if (surf) colliderSurf.set(c.handle, surf);
  }
  cylCollider(x: number, y: number, z: number, hh: number, r: number) { const c = this.world.createCollider(RAPIER.ColliderDesc.cylinder(hh, r).setTranslation(x, y, z)); colliderSurf.set(c.handle, 'metal'); }
  finish() {
    for (const [mat, geos] of this.groups) {
      const keep = mat.vertexColors ? ['position', 'normal', 'uv', 'color'] : ['position', 'normal', 'uv'];
      const norm = geos.map(g => {
        const c = g.index ? g.toNonIndexed() : g;
        if (c !== g) g.dispose();
        for (const k of Object.keys(c.attributes)) if (!keep.includes(k)) c.deleteAttribute(k);
        return c;
      });
      const merged = mergeGeometries(norm, false);
      for (const c of norm) c.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      const isEm = mat.emissive.getHex() !== 0;
      mesh.castShadow = !isEm;
      mesh.receiveShadow = !isEm;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
    }
    this.groups.clear();
  }
}
