import * as THREE from 'three';
import type { Batch } from './batch';

export interface PropDef { t: string; x: number; z: number; y?: number; rot?: number; color?: number; n?: number; w?: number; d?: number; h?: number; id?: string; v?: string; }
type Rot = (lx: number, lz: number) => [number, number];

/** All prop builders. Positions are the footprint centre on the ground; `rot` spins around Y. */
export function buildProp(b: Batch, p: PropDef, glows: GlowDef[], terminals: Record<string, THREE.Vector3>) {
  const rot = p.rot ?? 0, c = Math.cos(rot), s = Math.sin(rot), y0 = p.y ?? 0;
  const R: Rot = (lx, lz) => [p.x + lx * c + lz * s, p.z - lx * s + lz * c];
  const box = (lx: number, ly: number, lz: number, w: number, h: number, d: number, tx: any, col = 0xffffff, o: any = {}) => { const [x, z] = R(lx, lz); b.box(x, y0 + ly, z, w, h, d, tx, col, { rot, ...o }); };
  const cyl = (lx: number, ly: number, lz: number, r: number, h: number, tx: any, col: number, o: any = {}) => { const [x, z] = R(lx, lz); b.geo(new THREE.CylinderGeometry(r, r, h, 14), x, y0 + ly, z, tx, col, o); };
  const glow = (lx: number, ly: number, lz: number, color: number, size = 1.2, intensity = 1) => { const [x, z] = R(lx, lz); glows.push({ x, y: y0 + ly, z, color, size, intensity }); };
  const rnd = (i: number) => { const v = Math.sin((p.x * 12.9898 + p.z * 78.233 + i * 37.7) * 43758.5453); return v - Math.floor(v); };
  switch (p.t) {
    case 'container': {
      const cols = [0xc2523a, 0x4a86c0, 0x5aa05a, 0xc09040, 0xa04040, 0x7a8a96, 0xd0c8b0], col = p.color ?? cols[Math.floor(rnd(1) * cols.length)];
      for (let i = 0; i < (p.n ?? 1); i++) { box(0, 1.3 + i * 2.6, 0, 6.1, 2.6, 2.44, rnd(2 + i) > 0.7 ? 'rust' : 'metal', i ? cols[Math.floor(rnd(3 + i) * cols.length)] : col, { rough: 0.55, metal: 0.4 }); box(3.04, 1.3 + i * 2.6, 0, 0.1, 2.5, 2.3, 'metal', 0x9a9a9a, { collide: false }); }
      break;
    }
    case 'crates': { const n = p.n ?? 3; for (let i = 0; i < n; i++) box((i % 2) * 1.25 - 0.6, 0.55 + Math.floor(i / 2) * 1.1, ((i * 0.3) % 0.4) - 0.2, 1.15, 1.1, 1.15, 'wood', 0xd0b08a + Math.floor(rnd(i) * 0x101010)); break; }
    case 'pallet': { box(0, 0.08, 0, 1.2, 0.16, 1, 'wood', 0xb89060, {}); for (let i = 0; i < (p.n ?? 2); i++) box(0, 0.16 + 0.35 + i * 0.7, 0, 1.0, 0.7, 0.85, rnd(i) > 0.5 ? 'plaster' : 'wood', rnd(i) > 0.5 ? 0xc8b890 : 0xa88050, { collide: i === 0 }); break; }
    case 'barrel': { const cols = [0x2a4a8a, 0x8a2a2a, 0x3a6a3a, 0x555555]; cyl(0, 0.45, 0, 0.3, 0.9, 'rust', cols[Math.floor(rnd(1) * 4)], { rough: 0.5, metal: 0.4 }); const [x, z] = R(0, 0); b.cylCollider(x, y0 + 0.45, z, 0.45, 0.3); break; }
    case 'shelf': { const w = p.w ?? 2.4; for (const sx of [-w / 2, w / 2]) for (const sz of [-0.28, 0.28]) box(sx, 1.1, sz, 0.06, 2.2, 0.06, 'metal', 0x3a5a8a, { collide: false });
      for (let i = 0; i < 4; i++) { box(0, 0.15 + i * 0.7, 0, w, 0.05, 0.6, 'metal', 0x3a5a8a, { collide: false }); for (let k = 0; k < 3; k++) if (rnd(i * 5 + k) > 0.25) box(-w / 3 + k * w / 3, 0.15 + i * 0.7 + 0.25, 0, w / 3 - 0.2, 0.45, 0.5, rnd(i + k) > 0.5 ? 'wood' : 'plaster', 0xb0976a, { collide: false }); }
      box(0, 1.1, 0, w, 2.2, 0.6, 'metal', 0xffffff, { collide: true, rough: 1 }); break; }
    case 'desk': { box(0, 0.74, 0, p.w ?? 1.6, 0.06, p.d ?? 0.8, 'wood', 0x7a5a3a, { collide: false }); box(0, 0.37, 0, (p.w ?? 1.6) - 0.1, 0.74, (p.d ?? 0.8) - 0.1, 'wood', 0x5a4028); break; }
    case 'monitor': case 'terminal': { box(0, 0.74 + 0.25, 0, 0.5, 0.35, 0.05, 'metal', 0x0a0a0a, { collide: false }); box(0, 0.74 + 0.25, 0.03, 0.44, 0.29, 0.01, 'metal', p.color ?? 0x40ff90, { collide: false, emissive: p.color ?? 0x40ff90 }); glow(0, 1.0, 0.2, p.color ?? 0x40ff90, 1.2, 0.6); if (p.t === 'terminal') { box(0, 0.37, -0.1, 0.9, 0.74, 0.7, 'metal', 0x2a3038); { const [tx, tz] = R(0, 0); terminals[p.id ?? 'terminal'] = new THREE.Vector3(tx, y0 + 1, tz); } } break; }
    case 'table': box(0, 0.4, 0, p.w ?? 2, 0.8, p.d ?? 1, 'wood', 0x6a4a2a); break;
    case 'bunk': { box(0, 0.5, 0, 2, 0.12, 0.9, 'metal', 0x3a3f44, { collide: false }); box(0, 1.5, 0, 2, 0.12, 0.9, 'metal', 0x3a3f44, { collide: false }); for (const x of [-0.95, 0.95]) for (const z of [-0.42, 0.42]) box(x, 0.9, z, 0.06, 1.8, 0.06, 'metal', 0x2a2a2a, { collide: false }); box(0.1, 0.62, 0, 1.8, 0.12, 0.8, 'plaster', 0x6a7a5a, { collide: false }); box(0.1, 1.62, 0, 1.8, 0.12, 0.8, 'plaster', 0x6a7a5a, { collide: false }); box(0, 0.9, 0, 2, 1.8, 0.9, 'metal', 0xffffff, { rough: 1 }); break; }
    case 'locker': for (let i = 0; i < (p.n ?? 3); i++) box(i * 0.52, 0.95, 0, 0.5, 1.9, 0.5, 'metal', 0x4a5a6a, { rough: 0.5, metal: 0.5 }); break;
    case 'cabinet': box(0, 0.65, 0, 0.5, 1.3, 0.6, 'metal', 0x6a7078); break;
    case 'bench': box(0, 0.3, 0, p.w ?? 1.8, 0.1, 0.45, 'wood', 0x6a4a2a, { collide: false }); box(0, 0.15, 0, (p.w ?? 1.8) - 0.2, 0.3, 0.4, 'wood', 0x4a3220); break;
    case 'barrier': box(0, 0.4, 0, 3, 0.8, 0.5, 'concrete', 0xb0aca0); break;
    case 'sandbags': for (let i = 0; i < 3; i++) for (let k = 0; k < 4 - i; k++) box(-1 + k * 0.55 + i * 0.28, 0.17 + i * 0.3, 0, 0.55, 0.3, 0.4, 'dirt', 0xb09a6a, { collide: false }); box(0, 0.45, 0, 2.3, 0.9, 0.4, 'dirt', 0xb09a6a, { rough: 1 }); break;
    case 'tank': { const r = p.w ?? 4, h = p.h ?? 8; const [x, z] = R(0, 0); b.geo(new THREE.CylinderGeometry(r, r, h, 24), x, y0 + h / 2, z, 'metal', p.color ?? 0xcfcac0, { rough: 0.45, metal: 0.5 }); b.geo(new THREE.CylinderGeometry(r + 0.05, r + 0.05, 0.3, 24), x, y0 + h, z, 'rust', 0x666666); b.cylCollider(x, y0 + h / 2, z, h / 2, r); glow(0, h + 0.5, 0, 0xff3030, 1.4, 0.8); break; }
    case 'lightpole': { const h = p.h ?? 9; cyl(0, h / 2, 0, 0.1, h, 'metal', 0x2a2a2a); box(0.5, h, 0, 1.2, 0.15, 0.4, 'metal', 0x222222, { collide: false }); box(0.9, h - 0.12, 0, 0.5, 0.08, 0.3, 'metal', 0xffe0a0, { collide: false, emissive: 0xffd890 }); glow(0.9, h - 0.3, 0, 0xffd890, 6, 1); const [x, z] = R(0, 0); b.cylCollider(x, y0 + 1, z, 1, 0.12); break; }
    case 'tree': { const h = 3 + rnd(1) * 3; cyl(0, h / 2, 0, 0.18, h, 'wood', 0x5a4028); const [x, z] = R(0, 0); for (let i = 0; i < 3; i++) b.geo(new THREE.ConeGeometry(1.8 - i * 0.4, 2.6, 8), x, y0 + h + i * 1.2 - 0.4, z, 'grass', 0x3a5030, { rough: 1 }); b.cylCollider(x, 1, z, 1, 0.2); break; }
    case 'bush': { const [x, z] = R(0, 0); b.geo(new THREE.IcosahedronGeometry(0.8 + rnd(1) * 0.4, 1), x, y0 + 0.5, z, 'grass', 0x4a6030, { rough: 1 }); break; }
    case 'rock': { const [x, z] = R(0, 0), r = p.w ?? 1.2; const g = new THREE.IcosahedronGeometry(r, 1); const pos = g.attributes.position; for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) * (0.8 + rnd(i) * 0.4), pos.getY(i) * 0.7, pos.getZ(i) * (0.8 + rnd(i + 9) * 0.4)); g.computeVertexNormals(); b.geo(g, x, y0 + r * 0.5, z, 'concrete', 0x8a8478, { rough: 1 }); b.cylCollider(x, y0 + r * 0.4, z, r * 0.4, r * 0.8); break; }
    case 'truck': { // supply truck: cab, cargo bed with tarp, wheels
      box(-3.2, 1.9, 0, 2, 1.8, 2.5, 'metal', 0x4a5a3a, { rough: 0.5, metal: 0.4 }); box(-4.23, 2.2, 0, 0.06, 0.9, 2.2, 'metal', 0x9ac0d0, { collide: false, metal: 0.9, rough: 0.1 });
      box(0.9, 1.1, 0, 6.8, 0.4, 2.5, 'metal', 0x2a2e26); box(0.9, 2.5, 0, 6.6, 2.4, 2.4, 'plaster', 0x5a6a3a, { rough: 1 });
      for (const x of [-3, 1.5, 3.5]) for (const z of [-1.25, 1.25]) { const [wx, wz] = R(x, z); b.geo(new THREE.CylinderGeometry(0.55, 0.55, 0.4, 14), wx, y0 + 0.55, wz, 'asphalt', 0x1a1a1a, { rotX: Math.PI / 2, rot, rough: 1 }); }
      glow(-4.15, 1.4, -0.8, 0xfff0c0, 2, 0.8); glow(-4.15, 1.4, 0.8, 0xfff0c0, 2, 0.8); { const [tx, tz] = R(-1.5, 2.2); terminals[p.id ?? 'truck'] = new THREE.Vector3(tx, y0 + 1, tz); } break; }
    case 'booth': { box(0, 1.3, 0, 2.4, 2.6, 2.4, 'plaster', 0xa8a090); box(0, 2.7, 0, 3, 0.2, 3, 'roof', 0x555a60, { collide: false }); box(0, 1.6, 1.21, 1.6, 0.9, 0.04, 'metal', 0xffe9a0, { emissive: 0xffd890, collide: false }); break; }
    case 'crane': { const span = p.w ?? 12; for (const x of [-span / 2, span / 2]) box(x, 5, 0, 0.5, 10, 0.5, 'metal', 0xb08a20); box(0, 10, 0, span + 0.6, 0.6, 0.6, 'metal', 0xb08a20, { collide: false }); box(2, 9, 0, 0.3, 1.8, 0.3, 'metal', 0x333333, { collide: false }); break; }
    case 'block': box(0, (p.h ?? 1) / 2, 0, p.w ?? 1.2, p.h ?? 1, p.d ?? 1.2, 'wood', p.color ?? 0xb08a58); break;
    case 'wagon': { // 14 m wagon; underframe clearance 0.9 m so a prone player can crawl beneath
      const v = p.v ?? 'box', col = p.color ?? 0x6a3a2a;
      box(0, 1.0, 0, 14, 0.2, 2.6, 'metal', 0x222222, { rough: 0.6, metal: 0.5 });
      for (const bx of [-5, 5]) { box(bx, 0.62, 0, 2.6, 0.3, 2.0, 'metal', 0x151515, { collide: false }); for (const wx of [-0.9, 0.9]) for (const wz of [-1.0, 1.0]) { const [x, z] = R(bx + wx, wz); b.geo(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 14), x, y0 + 0.42, z, 'metal', 0x2a2a2a, { rotX: Math.PI / 2, rot, metal: 0.6 }); } }
      if (v === 'box') { box(0, 2.45, 0, 13.6, 2.7, 2.6, rnd(1) > 0.5 ? 'rust' : 'metal', col, { rough: 0.6, metal: 0.3 }); box(0, 2.45, 1.32, 3, 2.3, 0.1, 'metal', 0x2a2a2a, { collide: false }); box(0, 2.45, -1.32, 3, 2.3, 0.1, 'metal', 0x2a2a2a, { collide: false }); box(0, 3.85, 0, 14, 0.15, 2.8, 'roof', 0x3a3a3a, { collide: false }); }
      else if (v === 'flat') { for (const z of [-1.28, 1.28]) box(0, 1.3, z, 14, 0.4, 0.06, 'wood', 0x4a3a2a, { collide: false }); box(-3.5, 2.3, 0, 6.1, 2.6, 2.44, 'metal', rnd(1) > 0.5 ? 0x8a3a2a : 0x2a5a8a, { rough: 0.55, metal: 0.4 }); box(3.5, 2.3, 0, 6.1, 2.6, 2.44, 'rust', 0x6a5a3a); }
      else { const [x, z] = R(0, 0); b.geo(new THREE.CylinderGeometry(1.25, 1.25, 12.4, 20), x, y0 + 2.35, z, 'metal', col, { rotZ: Math.PI / 2, rot, rough: 0.4, metal: 0.6 }); b.collider(x, y0 + 2.35, z, 6.2, 1.25, 1.25, rot); }
      break; }
    case 'sign': break;
  }
}
export interface GlowDef { x: number; y: number; z: number; color: number; size: number; intensity: number; }
