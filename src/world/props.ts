import * as THREE from 'three';
import type { Batch } from './batch';

export interface PropDef { t: string; x: number; z: number; y?: number; rot?: number; color?: number; n?: number; w?: number; d?: number; h?: number; id?: string; v?: string; }
type Rot = (lx: number, lz: number) => [number, number];

/** All prop builders. Multi-part mechanical & architectural silhouettes batched per material (zero extra draw calls). */
export function buildProp(b: Batch, p: PropDef, glows: GlowDef[], terminals: Record<string, THREE.Vector3>) {
  const rot = p.rot ?? 0, c = Math.cos(rot), s = Math.sin(rot), y0 = p.y ?? 0;
  const R: Rot = (lx, lz) => [p.x + lx * c + lz * s, p.z - lx * s + lz * c];
  const box = (lx: number, ly: number, lz: number, w: number, h: number, d: number, tx: any, col = 0xffffff, o: any = {}) => { const [x, z] = R(lx, lz); b.box(x, y0 + ly, z, w, h, d, tx, col, { rot, ...o }); };
  const cyl = (lx: number, ly: number, lz: number, r: number, h: number, tx: any, col: number, o: any = {}, seg = 12, rTop = r) => { const [x, z] = R(lx, lz); b.geo(new THREE.CylinderGeometry(rTop, r, h, seg), x, y0 + ly, z, tx, col, { rot, ...o }); };
  const glow = (lx: number, ly: number, lz: number, color: number, size = 1.2, intensity = 1) => { const [x, z] = R(lx, lz); glows.push({ x, y: y0 + ly, z, color, size, intensity }); };
  const rnd = (i: number) => { const v = Math.sin((p.x * 12.9898 + p.z * 78.233 + i * 37.7) * 43758.5453); return v - Math.floor(v); };

  switch (p.t) {
    case 'container': {
      // Realistic weathered matte-painted ISO 20ft freight containers (recessed corrugated bays, corner twist-lock castings,
      // top/bottom I-beam rails, forklift pockets, air vents, dark ground contact skirt, and full double cargo doors!)
      const cols = [0xa64a38, 0x3f6b94, 0x4c7c4e, 0xa87c3a, 0x863b3a, 0x627380, 0xa49c8c];
      const baseCol = p.color ?? cols[Math.floor(rnd(1) * cols.length)];
      for (let i = 0; i < (p.n ?? 1); i++) {
        const y = i * 2.6, col = i ? cols[Math.floor(rnd(3 + i) * cols.length)] : baseCol;
        const tx = rnd(2 + i) > 0.66 ? 'rust' : 'metal';
        // Recessed main corrugated steel hull (slightly inset from corner rails -> deep realistic shadow reveal!)
        box(0, y + 1.3, 0, 5.96, 2.38, 2.32, tx, col, { rough: 0.78, metal: 0.28 });
        // Dark weathered underside skid & bottom contact shadow trim
        if (i === 0) box(0, 0.04, 0, 6.08, 0.08, 2.42, 'metal', 0x1c1f22, { collide: false, rough: 0.92, metal: 0.25 });
        // Heavy cast-steel corner posts + top/bottom corner twist-lock blocks
        for (const sx of [-2.96, 2.96]) for (const sz of [-1.14, 1.14]) {
          box(sx, y + 1.3, sz, 0.22, 2.58, 0.22, 'metal', 0x2c3035, { collide: false, rough: 0.72, metal: 0.48 });
          for (const cy of [y + 0.12, y + 2.48]) box(sx, cy, sz, 0.26, 0.22, 0.26, 'metal', 0x22262a, { collide: false, rough: 0.68, metal: 0.58 });
        }
        // Top & bottom structural steel I-beam side rails + dark forklift pocket slots along bottom rail
        for (const ry of [y + 0.1, y + 2.5]) {
          box(0, ry, -1.16, 5.84, 0.16, 0.16, 'metal', 0x30353a, { collide: false, rough: 0.74, metal: 0.45 });
          box(0, ry, 1.16, 5.84, 0.16, 0.16, 'metal', 0x30353a, { collide: false, rough: 0.74, metal: 0.45 });
        }
        for (const fx of [-1.05, 1.05]) for (const sz of [-1.24, 1.24]) {
          box(fx, y + 0.1, sz, 0.42, 0.11, 0.04, 'metal', 0x121416, { collide: false, rough: 0.95, metal: 0.1 });
        }
        // Dense vertical trapezoidal corrugation ribs along both long sides + roof ribs
        for (let rx = -2.52; rx <= 2.52; rx += 0.42) {
          for (const sz of [-1.18, 1.18]) {
            box(rx, y + 1.3, sz, 0.14, 2.26, 0.08, tx, col, { collide: false, rough: 0.76, metal: 0.3 });
          }
          box(rx, y + 2.53, 0, 0.16, 0.07, 2.24, tx, col, { collide: false, rough: 0.8, metal: 0.28 });
        }
        // Upper corner ventilation louvers & industrial shipping placard on each side
        for (const sz of [-1.22, 1.22]) {
          box(-2.35, y + 2.15, sz, 0.32, 0.14, 0.04, 'metal', 0x1e2226, { collide: false, rough: 0.82, metal: 0.35 });
          box(2.15, y + 1.72, sz, 0.82, 0.34, 0.025, 'plaster', 0xc2b89a, { collide: false, rough: 0.92, metal: 0.02 });
        }
        // Recessed rear double cargo doors + dark rubber center gasket + 4 vertical galvanized locking rods + cam handles
        box(2.99, y + 1.3, 0, 0.1, 2.34, 2.18, 'metal', 0x454a50, { collide: false, rough: 0.74, metal: 0.42 });
        box(3.05, y + 1.3, 0, 0.04, 2.34, 0.05, 'metal', 0x14171a, { collide: false, rough: 0.9, metal: 0.1 });
        for (const rz of [-0.62, -0.26, 0.26, 0.62]) {
          box(3.07, y + 1.3, rz, 0.045, 2.24, 0.045, 'metal', 0x7e858c, { collide: false, rough: 0.52, metal: 0.65 });
          box(3.1, y + 1.02, rz + 0.06, 0.04, 0.06, 0.18, 'metal', 0x262a2e, { collide: false, rough: 0.65, metal: 0.55 });
        }
      }
      break;
    }
    case 'crates': {
      // Framed military freight crates with recessed plank panels, diagonal wood X-bracing & corner steel brackets
      const n = p.n ?? 3;
      for (let i = 0; i < n; i++) {
        const lx = (i % 2) * 1.25 - 0.6, ly = 0.55 + Math.floor(i / 2) * 1.1, lz = ((i * 0.3) % 0.4) - 0.2;
        const col = [0x9e7f5d, 0x947452, 0xa88c68][i % 3];
        box(lx, ly, lz, 1.08, 1.02, 1.08, 'wood', col, { rough: 0.9 });
        // Thick perimeter wooden frame battens + top/bottom rims
        for (const ry of [-0.47, 0.47]) box(lx, ly + ry, lz, 1.18, 0.11, 1.18, 'wood', 0x62482e, { collide: false, rough: 0.92 });
        for (const sx of [-0.53, 0.53]) for (const sz of [-0.53, 0.53]) {
          box(lx + sx, ly, lz + sz, 0.11, 0.98, 0.11, 'wood', 0x5c432a, { collide: false, rough: 0.92 });
          // Steel corner reinforcement brackets
          for (const cy of [-0.47, 0.47]) box(lx + sx * 1.03, ly + cy, lz + sz * 1.03, 0.14, 0.12, 0.14, 'metal', 0x2b2f33, { collide: false, rough: 0.68, metal: 0.55 });
        }
        // Diagonal brace strip across front/back faces
        for (const sz of [-0.56, 0.56]) box(lx, ly, lz + sz, 0.92, 0.09, 0.04, 'wood', 0x6a4f33, { collide: false, rotZ: 0.72, rough: 0.92 });
      }
      break;
    }
    case 'pallet': {
      box(0, 0.08, 0, 1.2, 0.14, 1, 'wood', 0x9f7a4e, {});
      for (let i = 0; i < (p.n ?? 2); i++) {
        const col = rnd(i) > 0.5 ? 0xc0b28a : 0x9e7848;
        box(0, 0.16 + 0.35 + i * 0.7, 0, 1.0, 0.68, 0.85, rnd(i) > 0.5 ? 'plaster' : 'wood', col, { collide: i === 0 });
        box(0, 0.16 + 0.35 + i * 0.7, 0, 1.03, 0.06, 0.88, 'metal', 0x26292e, { collide: false, rough: 0.45, metal: 0.6 });
      }
      break;
    }
    case 'barrel': {
      const cols = [0x2a4a8a, 0x8a2a2a, 0x3a6a3a, 0x555555];
      const idx = Math.floor(rnd(1) * 4);
      if (idx === 1) break; // red fuel barrels are spawned as interactive ExplosiveBarrel instances in levelBuilder
      cyl(0, 0.45, 0, 0.3, 0.9, 'rust', cols[idx], { rough: 0.48, metal: 0.48 }, 14);
      for (const ry of [0.22, 0.68, 0.88]) cyl(0, ry, 0, 0.312, 0.045, 'metal', 0x3a3d42, { rough: 0.4, metal: 0.7 }, 14);
      const [x, z] = R(0, 0); b.cylCollider(x, y0 + 0.45, z, 0.45, 0.3);
      break;
    }
    case 'shelf': {
      const w = p.w ?? 2.4;
      for (const sx of [-w / 2, w / 2]) for (const sz of [-0.28, 0.28]) box(sx, 1.1, sz, 0.06, 2.2, 0.06, 'metal', 0x324e76, { collide: false, metal: 0.65, rough: 0.45 });
      for (let i = 0; i < 4; i++) {
        box(0, 0.15 + i * 0.7, 0, w, 0.05, 0.6, 'metal', 0x324e76, { collide: false, metal: 0.6, rough: 0.45 });
        for (let k = 0; k < 3; k++) if (rnd(i * 5 + k) > 0.25) box(-w / 3 + k * w / 3, 0.15 + i * 0.7 + 0.25, 0, w / 3 - 0.2, 0.45, 0.5, rnd(i + k) > 0.5 ? 'wood' : 'plaster', 0xa89066, { collide: false });
      }
      box(0, 1.1, 0, w, 2.2, 0.6, 'metal', 0xffffff, { collide: true, rough: 1 });
      break;
    }
    case 'desk': {
      const w = p.w ?? 1.6, d = p.d ?? 0.8;
      box(0, 0.74, 0, w, 0.06, d, 'wood', 0x6e4f32, { collide: false, rough: 0.62 });
      for (const sx of [-w / 2 + 0.08, w / 2 - 0.08]) box(sx, 0.36, 0, 0.08, 0.72, d - 0.08, 'metal', 0x2e3236, { collide: false, metal: 0.6 });
      box(0, 0.38, -d * 0.3, w - 0.18, 0.62, 0.05, 'wood', 0x523922);
      break;
    }
    case 'monitor':
    case 'terminal': {
      const isEnd = p.id === 'end_computer';
      const scCol = p.color ?? 0x40ff90;
      if (isEnd) {
        // Ruggedized military East Bay Override console ("END" protocol terminal)
        box(0, 0.52, -0.05, 1.35, 1.04, 0.78, 'metal', 0x22282d, { rough: 0.48, metal: 0.65 });
        box(0, 0.06, -0.05, 1.5, 0.12, 0.92, 'concrete', 0x505458, { collide: false });
        // sloped armored keyboard deck + glowing status keys
        box(0, 1.05, 0.24, 1.24, 0.09, 0.42, 'metal', 0x1a1f24, { collide: false, rotX: 0.26, rough: 0.5, metal: 0.6 });
        box(0, 1.11, 0.26, 0.86, 0.025, 0.2, 'metal', 0x38e0a8, { collide: false, rotX: 0.26, emissive: 0x0f7858 });
        // dual tilted bezel monitors
        for (const sx of [-0.34, 0.34]) {
          box(sx, 1.46, -0.08, 0.62, 0.46, 0.07, 'metal', 0x101417, { collide: false, rotX: -0.14, rough: 0.4, metal: 0.7 });
          box(sx, 1.46, -0.04, 0.54, 0.38, 0.015, 'metal', scCol, { collide: false, rotX: -0.14, emissive: scCol });
        }
        // top hood canopy + side cable conduit + antenna mast with pulsing beacon
        box(0, 1.72, -0.04, 1.42, 0.06, 0.48, 'metal', 0x2f363c, { collide: false, rough: 0.48, metal: 0.7 });
        cyl(-0.72, 0.7, -0.25, 0.04, 1.4, 'metal', 0x1c2024, { collide: false, metal: 0.7 }, 8);
        cyl(0.68, 2.15, -0.28, 0.024, 1.7, 'metal', 0x454c54, { collide: false, metal: 0.8 }, 8);
        box(0.68, 3.04, -0.28, 0.1, 0.1, 0.1, 'metal', scCol, { collide: false, emissive: scCol });
        glow(0, 1.48, 0.26, scCol, 2.6, 0.9);
        glow(0.68, 3.06, -0.28, scCol, 1.6, 0.85);
        const [tx, tz] = R(0, 0);
        terminals[p.id!] = new THREE.Vector3(tx, y0 + 1.1, tz);
        break;
      }
      box(0, 0.74 + 0.26, 0, 0.56, 0.4, 0.06, 'metal', 0x101316, { collide: false, rough: 0.4, metal: 0.7 });
      box(0, 0.74 + 0.26, 0.035, 0.48, 0.32, 0.012, 'metal', scCol, { collide: false, emissive: scCol });
      glow(0, 1.0, 0.22, scCol, 1.5, 0.7);
      if (p.t === 'terminal') {
        box(0, 0.37, -0.1, 0.94, 0.74, 0.72, 'metal', 0x262c34, { rough: 0.52, metal: 0.62 });
        box(0, 0.76, 0.18, 0.76, 0.05, 0.28, 'metal', 0x181c20, { collide: false, rotX: 0.18 });
        const [tx, tz] = R(0, 0); terminals[p.id ?? 'terminal'] = new THREE.Vector3(tx, y0 + 1, tz);
      }
      break;
    }
    case 'table': {
      const w = p.w ?? 2, d = p.d ?? 1;
      box(0, 0.76, 0, w, 0.07, d, 'wood', 0x6a4a2a, { collide: false, rough: 0.72 });
      for (const sx of [-w / 2 + 0.1, w / 2 - 0.1]) for (const sz of [-d / 2 + 0.1, d / 2 - 0.1]) box(sx, 0.37, sz, 0.08, 0.74, 0.08, 'wood', 0x4a3220, { collide: false });
      box(0, 0.4, 0, w, 0.8, d, 'wood', 0x5a4028, { rough: 0.9 });
      break;
    }
    case 'bunk': {
      box(0, 0.5, 0, 2, 0.1, 0.9, 'metal', 0x353a40, { collide: false, metal: 0.65 });
      box(0, 1.5, 0, 2, 0.1, 0.9, 'metal', 0x353a40, { collide: false, metal: 0.65 });
      for (const x of [-0.95, 0.95]) for (const z of [-0.42, 0.42]) box(x, 0.9, z, 0.06, 1.8, 0.06, 'metal', 0x26292e, { collide: false, metal: 0.7 });
      box(0.08, 0.62, 0, 1.8, 0.14, 0.8, 'plaster', 0x5a6b4e, { collide: false, rough: 0.95 });
      box(0.08, 1.62, 0, 1.8, 0.14, 0.8, 'plaster', 0x5a6b4e, { collide: false, rough: 0.95 });
      box(-0.74, 0.72, 0, 0.28, 0.1, 0.58, 'plaster', 0xcac6ba, { collide: false, rough: 0.95 });
      box(-0.74, 1.72, 0, 0.28, 0.1, 0.58, 'plaster', 0xcac6ba, { collide: false, rough: 0.95 });
      box(0, 0.9, 0, 2, 1.8, 0.9, 'metal', 0xffffff, { rough: 1 });
      break;
    }
    case 'locker': {
      for (let i = 0; i < (p.n ?? 3); i++) {
        box(i * 0.52, 0.95, 0, 0.5, 1.9, 0.5, 'metal', 0x435362, { rough: 0.46, metal: 0.58 });
        box(i * 0.52, 1.55, 0.255, 0.34, 0.2, 0.02, 'metal', 0x20262d, { collide: false });
      }
      break;
    }
    case 'cabinet': box(0, 0.65, 0, 0.5, 1.3, 0.6, 'metal', 0x5e666e, { rough: 0.48, metal: 0.55 }); break;
    case 'bench': box(0, 0.3, 0, p.w ?? 1.8, 0.09, 0.45, 'wood', 0x6a4a2a, { collide: false }); box(0, 0.15, 0, (p.w ?? 1.8) - 0.2, 0.3, 0.38, 'metal', 0x34383d); break;
    case 'barrier': {
      // Realistic 3-tier tapered Jersey concrete barrier with weathered base skirt, drainage slots & reflectors
      box(0, 0.14, 0, 3.0, 0.28, 0.66, 'concrete', 0x868279, { rough: 0.94 });
      box(0, 0.42, 0, 2.98, 0.30, 0.48, 'concrete', 0x989489, { rough: 0.92 });
      box(0, 0.72, 0, 2.96, 0.32, 0.26, 'concrete', 0xa4a095, { rough: 0.9 });
      for (const sx of [-0.9, 0.9]) box(sx, 0.08, 0, 0.44, 0.14, 0.68, 'concrete', 0x363430, { collide: false, rough: 0.98 });
      for (const sx of [-1.15, 1.15]) box(sx, 0.76, 0.14, 0.24, 0.08, 0.025, 'metal', 0xd88218, { collide: false, emissive: 0x381600 });
      break;
    }
    case 'sandbags': {
      for (let i = 0; i < 3; i++) for (let k = 0; k < 4 - i; k++) box(-1 + k * 0.55 + i * 0.28, 0.17 + i * 0.3, 0, 0.54, 0.28, 0.42, 'dirt', 0xa49062, { collide: false, rough: 1 });
      box(0, 0.45, 0, 2.3, 0.9, 0.4, 'dirt', 0xa49062, { rough: 1 });
      break;
    }
    case 'tank': {
      const r = p.w ?? 4, h = p.h ?? 8;
      const [x, z] = R(0, 0);
      // concrete plinth + steel tank cylinder + domed roof cap + safety railing + ladder + manifold pipe
      b.geo(new THREE.CylinderGeometry(r + 0.35, r + 0.45, 0.5, 20), x, y0 + 0.25, z, 'concrete', 0x807e78, { rough: 0.92 });
      b.geo(new THREE.CylinderGeometry(r, r, h, 22), x, y0 + h / 2, z, 'metal', p.color ?? 0xc4beb4, { rough: 0.42, metal: 0.58 });
      b.geo(new THREE.CylinderGeometry(r * 0.2, r + 0.08, 0.85, 20), x, y0 + h + 0.42, z, 'metal', 0x9ea2a6, { rough: 0.42, metal: 0.65 });
      b.geo(new THREE.CylinderGeometry(r + 0.06, r + 0.06, 0.24, 22), x, y0 + h - 0.1, z, 'rust', 0x5c524a, { rough: 0.65, metal: 0.5 });
      // horizontal stiffening bands
      for (const ry of [h * 0.3, h * 0.62]) b.geo(new THREE.CylinderGeometry(r + 0.05, r + 0.05, 0.12, 20), x, y0 + ry, z, 'metal', 0x585c62, { rough: 0.45, metal: 0.65 });
      // top safety handrail posts
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        box(Math.cos(a) * (r - 0.18), h + 0.65, Math.sin(a) * (r - 0.18), 0.08, 0.95, 0.08, 'metal', 0xd8a830, { collide: false, rough: 0.45, metal: 0.6 });
      }
      // exterior access ladder & manifold pipe
      for (const sy of [-0.25, 0.25]) box(r + 0.18, h / 2, sy, 0.06, h + 0.8, 0.06, 'metal', 0x2e3236, { collide: false, metal: 0.7 });
      cyl(r + 0.48, 1.4, 1.2, 0.18, 2.8, 'rust', 0x706258, { rough: 0.5, metal: 0.65 }, 10);
      b.cylCollider(x, y0 + h / 2, z, h / 2, r);
      glow(0, h + 1.15, 0, 0xff2820, 1.8, 0.9);
      break;
    }
    case 'lightpole': {
      const h = p.h ?? 9;
      cyl(0, 0.35, 0, 0.26, 0.7, 'concrete', 0x787670, { rough: 0.92 }, 10, 0.22);
      cyl(0, h / 2, 0, 0.13, h, 'metal', 0x2b3036, { rough: 0.42, metal: 0.72 }, 10, 0.075);
      // angled gooseneck luminaire arm + hooded fixture + warm glass diffuser
      box(0.55, h + 0.05, 0, 1.25, 0.1, 0.12, 'metal', 0x252a30, { collide: false, rotZ: 0.14, rough: 0.42, metal: 0.72 });
      box(1.05, h + 0.06, 0, 0.62, 0.18, 0.42, 'metal', 0x1c2026, { collide: false, rough: 0.38, metal: 0.78 });
      box(1.05, h - 0.05, 0, 0.5, 0.06, 0.32, 'metal', 0xffe4aa, { collide: false, emissive: 0xffd280 });
      glow(1.05, h - 0.25, 0, 0xffd890, 7.5, 1.05);
      const [x, z] = R(0, 0); b.cylCollider(x, y0 + 1, z, 1, 0.18);
      break;
    }
    case 'tree': {
      const h = 3.2 + rnd(1) * 3.0;
      const [x, z] = R(0, 0);
      // root flare + tapered bark trunk
      b.geo(new THREE.CylinderGeometry(0.24, 0.42, 1.0, 9), x, y0 + 0.5, z, 'wood', 0x453222, { rough: 0.98 });
      b.geo(new THREE.CylinderGeometry(0.11, 0.24, h, 9), x, y0 + h / 2 + 0.4, z, 'wood', 0x4e3724, { rough: 0.96 });
      // multi-tier coastal pine boughs with dusk foliage color variation
      const shades = [0x243620, 0x2a3f24, 0x304828, 0x2c4226, 0x354d2b];
      for (let i = 0; i < 5; i++) {
        const tierR = (2.15 - i * 0.34) * (0.9 + rnd(4 + i) * 0.22);
        const tierH = 2.0 - i * 0.16;
        const g = new THREE.ConeGeometry(tierR, tierH, 9);
        const pos = g.attributes.position;
        for (let k = 0; k < pos.count; k++) {
          if (pos.getY(k) < 0) pos.setY(k, pos.getY(k) + (rnd(k + i * 7) - 0.5) * 0.32);
        }
        g.computeVertexNormals();
        b.geo(g, x + (rnd(i + 2) - 0.5) * 0.22, y0 + h * 0.68 + i * 0.98, z + (rnd(i + 8) - 0.5) * 0.22, 'grass', shades[i], { rot: i * 0.72 + rnd(1) * 2, rough: 0.96 });
      }
      b.cylCollider(x, 1, z, 1, 0.24);
      break;
    }
    case 'bush': {
      const [x, z] = R(0, 0);
      const shades = [0x334726, 0x3c522c, 0x2d3f22];
      for (let i = 0; i < 3; i++) {
        const ox = (rnd(i + 1) - 0.5) * 0.95, oz = (rnd(i + 5) - 0.5) * 0.95;
        const r = 0.55 + rnd(i + 9) * 0.38;
        b.geo(new THREE.IcosahedronGeometry(r, 1).scale(1.15, 0.78, 1.05), x + ox, y0 + r * 0.52, z + oz, 'grass', shades[i], { rot: rnd(i) * 3, rough: 0.98 });
      }
      break;
    }
    case 'rock': {
      const [x, z] = R(0, 0), r = p.w ?? 1.2;
      const g = new THREE.IcosahedronGeometry(r, 1);
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) * (0.78 + rnd(i) * 0.44), pos.getY(i) * (0.58 + rnd(i + 4) * 0.24), pos.getZ(i) * (0.78 + rnd(i + 9) * 0.44));
      g.computeVertexNormals();
      b.geo(g, x, y0 + r * 0.44, z, 'concrete', 0x7c786e, { rough: 0.96 });
      b.cylCollider(x, y0 + r * 0.4, z, r * 0.4, r * 0.78);
      break;
    }
    case 'truck': {
      // Detailed military 6x6 supply truck (front faces -X local)
      // steel chassis frame rails + fuel tanks
      for (const sz of [-0.62, 0.62]) box(0.2, 0.95, sz, 8.2, 0.24, 0.16, 'metal', 0x1c201e, { collide: false, rough: 0.55, metal: 0.7 });
      box(-0.9, 0.88, -1.06, 1.35, 0.52, 0.42, 'metal', 0x2a3028, { collide: false, rough: 0.5, metal: 0.65 });
      box(-0.9, 0.88, 1.06, 1.35, 0.52, 0.42, 'metal', 0x2a3028, { collide: false, rough: 0.5, metal: 0.65 });
      // heavy front steel bumper + tow hooks
      box(-4.36, 0.96, 0, 0.26, 0.34, 2.58, 'metal', 0x1b1e1c, { collide: false, rough: 0.45, metal: 0.75 });
      for (const sz of [-0.7, 0.7]) box(-4.52, 0.96, sz, 0.16, 0.12, 0.12, 'metal', 0x454a4f, { collide: false, metal: 0.8 });
      // tapered engine hood + slatted radiator grille + wheel fenders
      box(-3.55, 1.56, 0, 1.65, 0.92, 1.72, 'metal', 0x3f4e32, { rough: 0.48, metal: 0.45 });
      box(-4.39, 1.5, 0, 0.06, 0.68, 1.32, 'metal', 0x161918, { collide: false, rough: 0.4, metal: 0.7 });
      for (let gy = 1.28; gy <= 1.72; gy += 0.11) box(-4.42, gy, 0, 0.03, 0.035, 1.22, 'metal', 0x525852, { collide: false, metal: 0.75 });
      for (const sz of [-1.06, 1.06]) box(-3.1, 1.24, sz, 1.5, 0.14, 0.52, 'metal', 0x2c3426, { collide: false, rough: 0.52, metal: 0.5 });
      // armored cab + sloped windshield + tinted glass + side mirrors + roof lights + vertical exhaust stack
      box(-2.45, 2.02, 0, 1.75, 1.85, 2.38, 'metal', 0x445336, { rough: 0.48, metal: 0.45 });
      box(-3.36, 2.36, 0, 0.09, 0.82, 2.08, 'metal', 0x1d2326, { collide: false, rotZ: -0.18, rough: 0.25, metal: 0.8 });
      box(-3.4, 2.36, 0, 0.03, 0.68, 1.92, 'metal', 0x527488, { collide: false, rotZ: -0.18, rough: 0.08, metal: 0.92 });
      for (const sz of [-1.32, 1.32]) {
        box(-2.95, 2.18, sz, 0.08, 0.34, 0.2, 'metal', 0x1b1e20, { collide: false, metal: 0.7 });
        box(-2.95, 2.18, sz * 0.93, 0.04, 0.04, 0.26, 'metal', 0x1b1e20, { collide: false });
      }
      for (const sz of [-0.85, 0, 0.85]) box(-3.2, 2.98, sz, 0.12, 0.08, 0.14, 'metal', 0xffa830, { collide: false, emissive: 0xff8c1a });
      cyl(-1.55, 2.25, -1.22, 0.075, 2.1, 'rust', 0x463d36, { collide: false, rough: 0.55, metal: 0.72 }, 10);
      // steel cargo bed deck + drop sides + rear tailgate
      box(1.15, 1.18, 0, 5.9, 0.26, 2.52, 'metal', 0x262a24, { rough: 0.6, metal: 0.55 });
      for (const sz of [-1.22, 1.22]) box(1.15, 1.62, sz, 5.82, 0.64, 0.1, 'wood', 0x445032, { rough: 0.75 });
      box(4.06, 1.62, 0, 0.1, 0.66, 2.48, 'wood', 0x445032, { rough: 0.75 });
      // arched ribbed canvas cargo canopy + dark tie-down straps
      const canopyG = new THREE.CylinderGeometry(1.22, 1.22, 5.72, 12, 1, false, 0, Math.PI);
      canopyG.rotateZ(Math.PI / 2); canopyG.rotateX(-Math.PI / 2);
      const [cx, cz] = R(1.15, 0);
      b.geo(canopyG, cx, y0 + 2.45, cz, 'plaster', 0x525e3c, { rot, rough: 0.96, metal: 0.02 });
      box(1.15, 2.18, 0, 5.72, 0.65, 2.42, 'plaster', 0x525e3c, { rough: 0.96 });
      for (let rx = -1.2; rx <= 3.5; rx += 1.15) {
        const ribG = new THREE.CylinderGeometry(1.255, 1.255, 0.14, 12, 1, false, 0, Math.PI);
        ribG.rotateZ(Math.PI / 2); ribG.rotateX(-Math.PI / 2);
        const [rxW, rzW] = R(rx, 0);
        b.geo(ribG, rxW, y0 + 2.45, rzW, 'plaster', 0x3b442c, { rot, rough: 0.95 });
      }
      // 6 rugged military tires + recessed steel hubs
      for (const x of [-3.1, 0.9, 2.65]) for (const z of [-1.22, 1.22]) {
        const [wx, wz] = R(x, z);
        b.geo(new THREE.CylinderGeometry(0.56, 0.56, 0.42, 14), wx, y0 + 0.56, wz, 'asphalt', 0x161719, { rotX: Math.PI / 2, rot, rough: 0.95 });
        b.geo(new THREE.CylinderGeometry(0.28, 0.28, 0.45, 10), wx, y0 + 0.56, wz, 'metal', 0x3c4434, { rotX: Math.PI / 2, rot, rough: 0.45, metal: 0.65 });
      }
      // headlights + glowing rear tail lights
      for (const sz of [-0.88, 0.88]) {
        box(-4.42, 1.22, sz, 0.08, 0.18, 0.24, 'metal', 0xfff0c8, { collide: false, emissive: 0xffe4a0 });
        glow(-4.52, 1.22, sz, 0xfff0c0, 2.4, 0.85);
        box(4.12, 1.26, sz, 0.06, 0.14, 0.22, 'metal', 0xff3020, { collide: false, emissive: 0xff2218 });
        glow(4.18, 1.26, sz, 0xff2a1e, 1.2, 0.55);
      }
      const [tx, tz] = R(-1.5, 2.2);
      terminals[p.id ?? 'truck'] = new THREE.Vector3(tx, y0 + 1, tz);
      break;
    }
    case 'booth': {
      box(0, 1.3, 0, 2.4, 2.6, 2.4, 'plaster', 0x9e9686);
      box(0, 0.12, 0, 2.6, 0.24, 2.6, 'concrete', 0x6c6a64, { collide: false });
      box(0, 2.7, 0, 3.1, 0.22, 3.1, 'roof', 0x454a50, { collide: false, rough: 0.6, metal: 0.4 });
      box(0, 1.6, 1.22, 1.65, 0.92, 0.05, 'metal', 0xffe49c, { emissive: 0xffcc72, collide: false });
      break;
    }
    case 'crane': {
      const span = p.w ?? 12;
      for (const x of [-span / 2, span / 2]) {
        box(x, 5, 0, 0.54, 10, 0.54, 'metal', 0xb68d22, { rough: 0.46, metal: 0.62 });
        box(x, 0.2, 0, 1.1, 0.4, 1.1, 'concrete', 0x6e6c66, { collide: false });
      }
      box(0, 10, 0, span + 0.8, 0.65, 0.65, 'metal', 0xb68d22, { collide: false, rough: 0.46, metal: 0.62 });
      box(2, 9.0, 0, 0.62, 1.4, 0.62, 'metal', 0x262a2e, { collide: false, metal: 0.72 });
      cyl(2, 7.6, 0, 0.04, 1.8, 'metal', 0x1a1c1e, { collide: false, metal: 0.85 }, 6);
      glow(-span / 2, 10.6, 0, 0xff3020, 1.4, 0.8);
      glow(span / 2, 10.6, 0, 0xff3020, 1.4, 0.8);
      break;
    }
    case 'block': box(0, (p.h ?? 1) / 2, 0, p.w ?? 1.2, p.h ?? 1, p.d ?? 1.2, 'wood', p.color ?? 0xb08a58); break;
    case 'wagon': { // 14 m rail wagon; underframe clearance 0.9 m so a prone player can crawl beneath
      const v = p.v ?? 'box', col = p.color ?? 0x6a3a2a;
      box(0, 1.0, 0, 14, 0.22, 2.6, 'metal', 0x1f2224, { rough: 0.55, metal: 0.62 });
      // front & rear coupler buffers
      for (const sx of [-7.18, 7.18]) for (const sz of [-0.75, 0.75]) {
        cyl(sx, 1.0, sz, 0.16, 0.34, 'metal', 0x2a2d30, { rotZ: Math.PI / 2, collide: false, metal: 0.75 }, 8);
      }
      // detailed railcar bogies + steel wheels
      for (const bx of [-5, 5]) {
        box(bx, 0.62, 0, 2.6, 0.3, 2.08, 'metal', 0x151718, { collide: false, metal: 0.7 });
        for (const wx of [-0.9, 0.9]) for (const wz of [-1.0, 1.0]) {
          const [x, z] = R(bx + wx, wz);
          b.geo(new THREE.CylinderGeometry(0.42, 0.42, 0.13, 12), x, y0 + 0.42, z, 'metal', 0x35393e, { rotX: Math.PI / 2, rot, metal: 0.78, rough: 0.38 });
        }
      }
      if (v === 'box') {
        box(0, 2.45, 0, 13.6, 2.7, 2.6, rnd(1) > 0.5 ? 'rust' : 'metal', col, { rough: 0.56, metal: 0.4 });
        for (const sz of [-1.32, 1.32]) {
          box(0, 2.45, sz, 3.0, 2.34, 0.08, 'metal', 0x2a2d30, { collide: false, metal: 0.65 });
          for (let rx = -5.6; rx <= 5.6; rx += 1.4) if (Math.abs(rx) > 1.8) box(rx, 2.45, sz, 0.1, 2.62, 0.05, 'rust', 0x3c2c24, { collide: false });
        }
        box(0, 3.86, 0, 14, 0.16, 2.82, 'roof', 0x36393c, { collide: false, rough: 0.55, metal: 0.5 });
      } else if (v === 'flat') {
        for (const z of [-1.28, 1.28]) box(0, 1.3, z, 14, 0.4, 0.06, 'wood', 0x4a3a2a, { collide: false });
        box(-3.5, 2.3, 0, 6.1, 2.6, 2.44, 'metal', rnd(1) > 0.5 ? 0x8a3a2a : 0x2a5a8a, { rough: 0.5, metal: 0.48 });
        box(3.5, 2.3, 0, 6.1, 2.6, 2.44, 'rust', 0x6a5a3a, { rough: 0.62, metal: 0.42 });
      } else {
        const [x, z] = R(0, 0);
        b.geo(new THREE.CylinderGeometry(1.25, 1.25, 12.4, 18), x, y0 + 2.35, z, 'metal', col, { rotZ: Math.PI / 2, rot, rough: 0.36, metal: 0.7 });
        // tanker dome hatch + safety catwalk + end stanchions
        cyl(0, 3.72, 0, 0.52, 0.46, 'metal', 0x3a3f44, { collide: false, rough: 0.4, metal: 0.72 }, 12);
        box(0, 3.62, 0, 5.2, 0.08, 0.56, 'metal', 0x2a2e32, { collide: false, metal: 0.75 });
        for (const sx of [-6.2, 6.2]) box(sx, 2.35, 0, 0.25, 2.52, 2.52, 'rust', 0x4a403a, { collide: false });
        b.collider(x, y0 + 2.35, z, 6.2, 1.25, 1.25, rot);
      }
      break;
    }
    case 'sign': break;
  }
}
export interface GlowDef { x: number; y: number; z: number; color: number; size: number; intensity: number; }
