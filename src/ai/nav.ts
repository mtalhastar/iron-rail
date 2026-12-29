import * as THREE from 'three';
import { RAPIER } from '../core/physics';

/** Grid navigation baked from the physics colliders (so it always matches the level). A* + line-of-sight smoothing.
 *  All search buffers and binary heap arrays are pre-allocated once for zero-GC pathfinding. */
export class NavGrid {
  w: number; h: number; blocked: Uint8Array;
  private gScore: Float32Array; private came: Int32Array;
  private seenStamp: Uint32Array; private closedStamp: Uint32Array; private stamp = 0;
  private heapF: Float32Array; private heapI: Int32Array; private heapLen = 0;
  constructor(world: RAPIER.World, public minX: number, public minZ: number, maxX: number, maxZ: number, public cell = 1, exclude?: RAPIER.Collider) {
    this.w = Math.ceil((maxX - minX) / cell); this.h = Math.ceil((maxZ - minZ) / cell);
    const total = this.w * this.h;
    this.blocked = new Uint8Array(total);
    this.gScore = new Float32Array(total);
    this.came = new Int32Array(total);
    this.seenStamp = new Uint32Array(total);
    this.closedStamp = new Uint32Array(total);
    this.heapF = new Float32Array(total);
    this.heapI = new Int32Array(total);
    const shape = new RAPIER.Cuboid(cell * 0.45, 0.8, cell * 0.45), rot = { x: 0, y: 0, z: 0, w: 1 };
    for (let z = 0; z < this.h; z++) for (let x = 0; x < this.w; x++) {
      const c = this.center(x, z);
      if (world.intersectionWithShape({ x: c.x, y: 1.0, z: c.z }, rot, shape, undefined, undefined, exclude)) this.blocked[z * this.w + x] = 1;
    }
  }
  center(cx: number, cz: number) { return new THREE.Vector3(this.minX + (cx + 0.5) * this.cell, 0, this.minZ + (cz + 0.5) * this.cell); }
  toCell(p: { x: number; z: number }) { return [Math.floor((p.x - this.minX) / this.cell), Math.floor((p.z - this.minZ) / this.cell)] as const; }
  walkable(x: number, z: number) { return x >= 0 && z >= 0 && x < this.w && z < this.h && !this.blocked[z * this.w + x]; }
  /** nearest walkable cell to a world point */
  snap(p: { x: number; z: number }): [number, number] | null {
    const cx = Math.floor((p.x - this.minX) / this.cell), cz = Math.floor((p.z - this.minZ) / this.cell);
    for (let r = 0; r < 8; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
      if (Math.max(Math.abs(dx), Math.abs(dz)) === r && this.walkable(cx + dx, cz + dz)) return [cx + dx, cz + dz];
    return null;
  }
  lineClear(ax: number, az: number, bx: number, bz: number) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / (this.cell * 0.4));
    const inv = n ? 1 / n : 0, dx = bx - ax, dz = bz - az, invCell = 1 / this.cell;
    for (let i = 0; i <= n; i++) {
      const t = i * inv, x = ax + dx * t, z = az + dz * t;
      const cx = Math.floor((x - this.minX) * invCell), cz = Math.floor((z - this.minZ) * invCell);
      if (!this.walkable(cx, cz)) return false;
    }
    return true;
  }
  private push(f: number, i: number) {
    let k = this.heapLen++;
    const hf = this.heapF, hi = this.heapI;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hf[p] <= f) break;
      hf[k] = hf[p]; hi[k] = hi[p]; k = p;
    }
    hf[k] = f; hi[k] = i;
  }
  private pop(): number {
    const hf = this.heapF, hi = this.heapI;
    const top = hi[0];
    const len = --this.heapLen;
    if (len > 0) {
      const f = hf[len], idx = hi[len];
      let k = 0;
      for (;;) {
        const l = (k << 1) + 1;
        if (l >= len) break;
        const r = l + 1;
        const m = r < len && hf[r] < hf[l] ? r : l;
        if (hf[m] >= f) break;
        hf[k] = hf[m]; hi[k] = hi[m]; k = m;
      }
      hf[k] = f; hi[k] = idx;
    }
    return top;
  }
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const s = this.snap(from), g = this.snap(to); if (!s || !g) return [];
    const W = this.w, gx = g[0], gz = g[1], start = s[1] * W + s[0], goal = gz * W + gx;
    if (start === goal) return [this.center(gx, gz)];
    if (++this.stamp >= 0xfffffffe) { this.stamp = 1; this.seenStamp.fill(0); this.closedStamp.fill(0); }
    const st = this.stamp, gScore = this.gScore, came = this.came, seen = this.seenStamp, closed = this.closedStamp;
    this.heapLen = 0;
    const hf = (x: number, z: number) => { const dx = Math.abs(x - gx), dz = Math.abs(z - gz); return dx + dz + (Math.SQRT2 - 2) * (dx < dz ? dx : dz); };
    seen[start] = st; gScore[start] = 0; came[start] = -1;
    this.push(hf(s[0], s[1]), start);
    while (this.heapLen > 0) {
      const cur = this.pop();
      if (closed[cur] === st) continue;
      closed[cur] = st;
      if (cur === goal) break;
      const cx = cur % W, cz = (cur / W) | 0, curG = gScore[cur];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (!this.walkable(nx, nz)) continue;
        if (dx && dz && (!this.walkable(cx + dx, cz) || !this.walkable(cx, cz + dz))) continue; // no corner cutting
        const ni = nz * W + nx;
        if (closed[ni] === st) continue;
        const ng = curG + (dx && dz ? Math.SQRT2 : 1);
        if (seen[ni] !== st || ng < gScore[ni]) {
          seen[ni] = st; gScore[ni] = ng; came[ni] = cur;
          this.push(ng + hf(nx, nz), ni);
        }
      }
    }
    if (seen[goal] !== st) return [];
    const cells: THREE.Vector3[] = [];
    for (let c = goal; c !== -1; c = came[c]) cells.push(this.center(c % W, (c / W) | 0));
    cells.reverse();
    // string-pull: skip waypoints that have a clear straight line
    const out: THREE.Vector3[] = [];
    let ax = from.x, az = from.z, i = cells.length > 1 ? 1 : 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.lineClear(ax, az, cells[j].x, cells[j].z)) j--;
      const next = cells[j];
      out.push(next); ax = next.x; az = next.z; i = j + 1;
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
