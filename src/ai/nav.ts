import * as THREE from 'three';
import { RAPIER } from '../core/physics';

/** Grid navigation baked from the physics colliders (so it always matches the level). A* + line-of-sight smoothing. */
export class NavGrid {
  w: number; h: number; blocked: Uint8Array;
  constructor(world: RAPIER.World, public minX: number, public minZ: number, maxX: number, maxZ: number, public cell = 1, exclude?: RAPIER.Collider) {
    this.w = Math.ceil((maxX - minX) / cell); this.h = Math.ceil((maxZ - minZ) / cell);
    this.blocked = new Uint8Array(this.w * this.h);
    const shape = new RAPIER.Cuboid(cell * 0.45, 0.8, cell * 0.45), rot = { x: 0, y: 0, z: 0, w: 1 };
    for (let z = 0; z < this.h; z++) for (let x = 0; x < this.w; x++) {
      const c = this.center(x, z);
      if (world.intersectionWithShape({ x: c.x, y: 1.0, z: c.z }, rot, shape, undefined, undefined, exclude)) this.blocked[z * this.w + x] = 1;
    }
  }
  center(cx: number, cz: number) { return new THREE.Vector3(this.minX + (cx + 0.5) * this.cell, 0, this.minZ + (cz + 0.5) * this.cell); }
  toCell(p: THREE.Vector3) { return [Math.floor((p.x - this.minX) / this.cell), Math.floor((p.z - this.minZ) / this.cell)] as const; }
  walkable(x: number, z: number) { return x >= 0 && z >= 0 && x < this.w && z < this.h && !this.blocked[z * this.w + x]; }
  /** nearest walkable cell to a world point */
  snap(p: THREE.Vector3): [number, number] | null {
    const [cx, cz] = this.toCell(p);
    for (let r = 0; r < 8; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
      if (Math.max(Math.abs(dx), Math.abs(dz)) === r && this.walkable(cx + dx, cz + dz)) return [cx + dx, cz + dz];
    return null;
  }
  lineClear(a: THREE.Vector3, b: THREE.Vector3) {
    const d = a.distanceTo(b), n = Math.ceil(d / (this.cell * 0.4));
    for (let i = 0; i <= n; i++) {
      const t = n ? i / n : 0, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const [cx, cz] = this.toCell(new THREE.Vector3(x, 0, z)); if (!this.walkable(cx, cz)) return false;
    }
    return true;
  }
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const s = this.snap(from), g = this.snap(to); if (!s || !g) return [];
    const W = this.w, idx = (x: number, z: number) => z * W + x;
    const gScore = new Float32Array(W * this.h).fill(Infinity), came = new Int32Array(W * this.h).fill(-1), closed = new Uint8Array(W * this.h);
    const heap: [number, number][] = []; // [f, index]
    const push = (f: number, i: number) => { heap.push([f, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = 2 * k + 1, r = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    const hf = (x: number, z: number) => { const dx = Math.abs(x - g[0]), dz = Math.abs(z - g[1]); return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz); };
    gScore[idx(s[0], s[1])] = 0; push(hf(s[0], s[1]), idx(s[0], s[1]));
    const goal = idx(g[0], g[1]);
    while (heap.length) {
      const [, cur] = pop(); if (closed[cur]) continue; closed[cur] = 1; if (cur === goal) break;
      const cx = cur % W, cz = (cur / W) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue; const nx = cx + dx, nz = cz + dz;
        if (!this.walkable(nx, nz)) continue;
        if (dx && dz && (!this.walkable(cx + dx, cz) || !this.walkable(cx, cz + dz))) continue; // no corner cutting
        const ni = idx(nx, nz), ng = gScore[cur] + (dx && dz ? Math.SQRT2 : 1);
        if (ng < gScore[ni]) { gScore[ni] = ng; came[ni] = cur; push(ng + hf(nx, nz), ni); }
      }
    }
    if (came[goal] === -1 && goal !== idx(s[0], s[1])) return [];
    const cells: THREE.Vector3[] = []; for (let c = goal; c !== -1; c = came[c]) cells.push(this.center(c % W, (c / W) | 0));
    cells.reverse();
    // string-pull: skip waypoints that have a clear straight line
    const out: THREE.Vector3[] = []; let anchor = from.clone(), i = cells.length > 1 ? 1 : 0;
    while (i < cells.length) {
      let j = cells.length - 1; while (j > i && !this.lineClear(anchor, cells[j])) j--;
      out.push(cells[j]); anchor = cells[j]; i = j + 1;
    }
    return out;
  }
  /** walkable cells next to obstacles, spaced out: candidate cover spots */
  coverPoints(spacing = 3) {
    const pts: THREE.Vector3[] = [];
    for (let z = 0; z < this.h; z += 1) for (let x = 0; x < this.w; x += 1) {
      if (!this.walkable(x, z) || (x % spacing) || (z % spacing)) continue;
      let near = false; for (let dz = -1; dz <= 1 && !near; dz++) for (let dx = -1; dx <= 1; dx++) if (!this.walkable(x + dx, z + dz)) { near = true; break; }
      if (near) pts.push(this.center(x, z));
    }
    return pts;
  }
}
