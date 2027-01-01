import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * AKM and SVD Dragunov built to real dimensions in metres: pistol grip at the origin, bore on y = 0, muzzle toward -Z.
 * Profiles are written as [u forward, v up, corner radius]. `fine` is the first-person build; guards carry the light one.
 */
type P = [number, number, number?];
type Kind = 'steel' | 'dark' | 'wood' | 'polymer' | 'bright' | 'rubber' | 'brass' | 'lens';

const paint = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb: boolean, rep: [number, number]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
};
const rng = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;

/** UVs are metres (u along the gun), so a repeat of 4 means one tile every 25 cm. */
function makeMats(): Record<Kind, THREE.MeshStandardMaterial> {
  const r = rng(77), wave = (y: number, x: number) => Math.sin(x * 0.0123 + y * 0.05) * 5 + Math.sin(x * 0.0245 + y * 0.021) * 3;
  const grain = (base: string, lines: [string, number][]) => (g: CanvasRenderingContext2D) => {
    g.fillStyle = base; g.fillRect(0, 0, 512, 256);
    for (const [col, n] of lines) for (let i = 0; i < n; i++) {
      const y = r() * 256, x0 = r() * 512, L = 120 + r() * 392; g.strokeStyle = col; g.globalAlpha = 0.1 + r() * 0.35; g.lineWidth = 0.5 + r() * 1.8; g.beginPath();
      for (let x = x0; x <= x0 + L; x += 16) g.lineTo(x, y + wave(y, x)); g.stroke();
    }
    g.globalAlpha = 1;
  };
  const wood = paint(512, 256, grain('#84431f', [['#4a2009', 170], ['#b0662f', 120], ['#2c1206', 50]]), true, [4, 9]);
  const woodR = paint(512, 256, grain('#8c8c8c', [['#c8c8c8', 90], ['#606060', 90]]), false, [4, 9]);
  const scuff = (base: string, hi: string, lo: string) => (g: CanvasRenderingContext2D) => {
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) { g.fillStyle = r() < 0.5 ? hi : lo; g.globalAlpha = r() * 0.16; g.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 2); }
    for (let i = 0; i < 90; i++) { const x = r() * 512, y = r() * 512, a = (r() - 0.5) * 0.9, L = 8 + r() * 50; g.strokeStyle = hi; g.globalAlpha = 0.08 + r() * 0.25; g.lineWidth = 0.5 + r() * 0.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke(); }
    g.globalAlpha = 1;
  };
  const metal = paint(512, 512, scuff('#8f9298', '#d4d6da', '#4c4f54'), true, [6, 6]), metalR = paint(512, 512, scuff('#9a9a9a', '#5a5a5a', '#d0d0d0'), false, [6, 6]);
  const M = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 0.8, ...o });
  return {
    steel: M({ color: 0x7c8188, map: metal, roughnessMap: metalR, roughness: 0.72, metalness: 0.62 }),
    dark: M({ color: 0x55595f, map: metal, roughnessMap: metalR, roughness: 0.82, metalness: 0.5 }),
    wood: M({ color: 0xb4bca6, map: wood, roughnessMap: woodR, roughness: 0.78, metalness: 0, envMapIntensity: 0.6 }),
    polymer: M({ color: 0x1d1c1b, roughness: 0.62, metalness: 0.02 }),
    bright: M({ color: 0xa9adb2, map: metal, roughness: 0.34, metalness: 0.85 }),
    rubber: M({ color: 0x141414, roughness: 0.92, metalness: 0 }),
    brass: M({ color: 0xc79a45, roughness: 0.3, metalness: 0.85 }),
    lens: M({ color: 0x1c2f4a, roughness: 0.05, metalness: 0.9, envMapIntensity: 1.6 }),
  };
}
let mats: Record<Kind, THREE.MeshStandardMaterial> | undefined;
export const sculptMats = () => (mats ??= makeMats());

class Part {
  private geos = new Map<Kind, THREE.BufferGeometry[]>();
  constructor(private fine: boolean) {}
  private add(k: Kind, g: THREE.BufferGeometry, wear = 0) {
    const n = g.index ? g.toNonIndexed() : g, p = n.attributes.position, nor = n.attributes.normal, uv = new Float32Array(p.count * 2), col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i));
      uv[i * 2] = -z; uv[i * 2 + 1] = ax > ay ? y : x + 0.37; if (Math.abs(nor.getZ(i)) > 0.8) { uv[i * 2] = x; uv[i * 2 + 1] = y; }
      // Bevels are where the finish rubs off first, in uneven patches
      const edge = wear && ax > 0.2 && ax < 0.95 ? wear * Math.max(0, 0.55 + 0.45 * Math.sin(z * 71 + y * 53) * Math.sin(z * 23 + 1.3)) : 0, c = 1 + edge; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = c;
    }
    for (const a of Object.keys(n.attributes)) if (a !== 'position' && a !== 'normal') n.deleteAttribute(a);
    n.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); n.setAttribute('color', new THREE.BufferAttribute(col, 3));
    let l = this.geos.get(k); if (!l) this.geos.set(k, (l = [])); l.push(n); return this;
  }
  /** Side profile extruded across the gun with a rounded edge. */
  slab(k: Kind, pts: P[], width: number, o: { holes?: P[][]; bevel?: number; x?: number } = {}) {
    const trace = (q: P[], path: THREE.Path) => {
      const n = q.length, V = (i: number) => new THREE.Vector2(q[(i + n) % n][0], q[(i + n) % n][1]);
      for (let i = 0; i <= n; i++) {
        const p = V(i), a = V(i - 1).sub(p), b = V(i + 1).sub(p), rr = Math.min(q[i % n][2] ?? 0.002, a.length() * 0.46, b.length() * 0.46);
        const s = a.setLength(rr).add(p), e = b.setLength(rr).add(p); if (i === 0) { path.moveTo(e.x, e.y); continue; }
        path.lineTo(s.x, s.y); path.quadraticCurveTo(p.x, p.y, e.x, e.y);
      }
    };
    const sh = new THREE.Shape(); trace(pts, sh); for (const h of o.holes ?? []) { const p = new THREE.Path(); trace(h, p); sh.holes.push(p); }
    // With holes keep the bevel under ~6 mm: a wider one turns the cutout inside out and fills it
    const bv = Math.min(o.bevel ?? 0.0025, width * 0.42), depth = Math.max(0.0005, width - 2 * bv);
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelOffset: -bv, bevelSegments: this.fine ? (bv > 0.006 ? 7 : 3) : bv > 0.006 ? 2 : 1, curveSegments: this.fine ? 10 : 3 });
    g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2); g.translate(o.x ?? 0, 0, 0);
    return this.add(k, bv > 0.005 ? smooth(g) : g, k === 'wood' ? 0.25 : k === 'steel' || k === 'dark' ? 1.1 : 0.3);
  }
  /** Turned part along the barrel: [u, radius] stations, closed at both ends. */
  turn(k: Kind, st: [number, number][], v = 0, x = 0) {
    const g = new THREE.LatheGeometry([[st[0][0], 0], ...st, [st[st.length - 1][0], 0]].flatMap(([u, r], i, a) => i && i < a.length - 1 ? [new THREE.Vector2(r, u), new THREE.Vector2(r, u)] : [new THREE.Vector2(r, u)]), this.fine ? 28 : 8);
    g.rotateX(-Math.PI / 2); g.translate(x, v, 0); const f = g.toNonIndexed(); creased(f); return this.add(k, f);
  }
  tube(k: Kind, r: number, u0: number, u1: number, v = 0, x = 0) { const c = Math.min(0.0012, r * 0.3); return this.turn(k, [[u0, r - c], [u0 + c, r], [u1 - c, r], [u1, r - c]], v, x); }
  /** Pin, rivet or knob pointing sideways (axis x) or up (axis y). */
  pin(k: Kind, r: number, len: number, x: number, v: number, u: number, axis: 'x' | 'y' = 'x') {
    const g = new THREE.CylinderGeometry(r * 0.82, r, len, this.fine ? 16 : 6); if (axis === 'x') g.rotateZ(x < 0 ? Math.PI / 2 : -Math.PI / 2); g.translate(x, v, -u); return this.add(k, g);
  }
  rivets(at: [number, number][], half: number) { if (this.fine) for (const [u, v] of at) for (const s of [-1, 1]) this.pin('steel', 0.0028, 0.0016, s * (half + 0.0006), v, u); return this; }
  build() {
    const out = new THREE.Group();
    for (const [k, l] of this.geos) { const m = new THREE.Mesh(mergeGeometries(l, false)!, sculptMats()[k]); m.name = k; m.castShadow = true; m.receiveShadow = true; if (this.fine) m.frustumCulled = false; out.add(m); }
    return out;
  }
}
/** Recompute normals, smoothing across triangles that meet at under ~38 degrees. */
function creased(g: THREE.BufferGeometry) {
  const p = g.attributes.position, n = p.count, fn: THREE.Vector3[] = [], at = new Map<string, number[]>(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), key = (i: number) => `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`;
  for (let i = 0; i < n; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a); fn.push(b.cross(c).clone()); for (let j = 0; j < 3; j++) { const k = key(i + j), l = at.get(k); l ? l.push(i / 3) : at.set(k, [i / 3]); } }
  const out = new Float32Array(n * 3), un = fn.map(v => v.clone().normalize());
  for (let i = 0; i < n; i++) { const me = un[(i / 3) | 0]; a.set(0, 0, 0); for (const f of at.get(key(i))!) if (un[f].dot(me) > 0.79) a.add(fn[f]); if (a.lengthSq() < 1e-20) a.copy(me); a.normalize().toArray(out, i * 3); }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3)); return g;
}
const smooth = (g: THREE.BufferGeometry) => creased(g.index ? g.toNonIndexed() : g);

export interface Sculpt { body: THREE.Group; bolt: THREE.Group; mag: THREE.Group; magPos: THREE.Vector3; boltGrab: THREE.Vector3; muzzleZ: number }

function trigger(p: Part, w = 0.011) {
  p.slab('steel', [[0.016, -0.04, 0.001], [0.084, -0.04, 0.001], [0.083, -0.06, 0.008], [0.068, -0.069, 0.01], [0.03, -0.068, 0.009], [0.016, -0.05, 0.004]], w, { holes: [[[0.02, -0.042, 0.001], [0.08, -0.042, 0.001], [0.079, -0.059, 0.007], [0.066, -0.0665, 0.008], [0.032, -0.0655, 0.007], [0.02, -0.05, 0.003]]], bevel: 0.0008 });
  p.slab('bright', [[0.044, -0.04, 0.001], [0.051, -0.04, 0.001], [0.052, -0.052, 0.008], [0.057, -0.062, 0.001], [0.053, -0.063, 0.001], [0.046, -0.053, 0.008]], 0.006, { bevel: 0.0012 });
}

export function sculptAkm(fine: boolean): Sculpt {
  const p = new Part(fine);
  // Stamped receiver, its magazine-well dimple, rails and rivets
  p.slab('steel', [[-0.068, -0.041, 0.003], [0.205, -0.041, 0.003], [0.205, 0.008, 0.002], [-0.068, 0.008, 0.004]], 0.031, { bevel: 0.0018 });
  for (const s of [-1, 1]) {
    p.slab('dark', [[0.094, -0.031, 0.004], [0.142, -0.031, 0.004], [0.142, -0.014, 0.004], [0.094, -0.014, 0.004]], 0.0016, { bevel: 0.0007, x: s * 0.0155 });
    p.slab('steel', [[-0.066, 0.0035, 0.001], [0.2, 0.0035, 0.001], [0.2, 0.0085, 0.001], [-0.066, 0.0085, 0.001]], 0.0022, { bevel: 0.0008, x: s * 0.0155 });
  }
  p.rivets([[0.19, -0.03], [0.19, -0.006], [0.172, -0.033], [-0.055, -0.03], [-0.055, -0.01], [0.012, -0.034], [0.087, -0.035]], 0.0155);
  for (const s of [-1, 1]) { p.pin('steel', 0.0035, 0.002, s * 0.0162, -0.022, 0.034); p.pin('steel', 0.003, 0.002, s * 0.0162, -0.02, 0.056); }
  // Ribbed dust cover with its rear button
  p.turn('dark', [[-0.063, 0.0125], [-0.058, 0.0158], [0.168, 0.0158], [0.17, 0.0148]], 0.0115);
  for (let i = 0; i < 6; i++) p.turn('dark', [[-0.03 + i * 0.03, 0.0158], [-0.0285 + i * 0.03, 0.0168], [-0.0235 + i * 0.03, 0.0168], [-0.022 + i * 0.03, 0.0158]], 0.0115);
  p.slab('steel', [[-0.072, 0.012, 0.002], [-0.06, 0.012, 0.002], [-0.06, 0.02, 0.002], [-0.072, 0.02, 0.002]], 0.009);
  // Selector lever on the right
  p.slab('steel', [[0.022, -0.017, 0.006], [0.03, -0.012, 0.004], [0.128, -0.001, 0.002], [0.14, -0.001, 0.002], [0.14, 0.006, 0.002], [0.126, 0.006, 0.002], [0.026, -0.004, 0.006]], 0.002, { bevel: 0.0006, x: 0.0178 });
  p.slab('steel', [[0.118, -0.006, 0.001], [0.136, -0.006, 0.001], [0.136, -0.001, 0.001], [0.118, -0.001, 0.001]], 0.005, { bevel: 0.0008, x: 0.0195 });
  // Rear sight block and leaf
  p.slab('steel', [[0.17, 0.002, 0.002], [0.232, 0.002, 0.002], [0.232, 0.03, 0.003], [0.218, 0.036, 0.004], [0.182, 0.036, 0.004], [0.17, 0.028, 0.003]], 0.027);
  p.slab('dark', [[0.148, 0.0405, 0.001], [0.224, 0.037, 0.001], [0.224, 0.0405, 0.001], [0.154, 0.044, 0.001], [0.148, 0.05, 0.001]], 0.012, { bevel: 0.0007 }); p.slab('steel', [[0.184, 0.038, 0.001], [0.194, 0.038, 0.001], [0.194, 0.045, 0.001], [0.184, 0.045, 0.001]], 0.018, { bevel: 0.001 });
  // Handguards: lower with the palm swell, upper over the gas tube
  p.slab('wood', [[0.214, -0.036, 0.004], [0.25, -0.041, 0.02], [0.3, -0.042, 0.03], [0.372, -0.033, 0.006], [0.372, 0.006, 0.003], [0.214, 0.006, 0.003]], 0.043, { bevel: 0.013 });
  for (const s of [-1, 1]) p.slab('dark', [[0.24, -0.016, 0.003], [0.35, -0.014, 0.003], [0.35, -0.009, 0.002], [0.24, -0.011, 0.002]], 0.001, { bevel: 0.0004, x: s * 0.0214 });
  p.slab('wood', [[0.236, 0.009, 0.002], [0.366, 0.009, 0.002], [0.366, 0.036, 0.006], [0.236, 0.039, 0.006]], 0.034, { bevel: 0.0115 });
  for (const u of [0.205, 0.372]) p.slab('steel', [[u, -0.034, 0.004], [u + 0.01, -0.034, 0.004], [u + 0.01, 0.012, 0.003], [u, 0.012, 0.003]], 0.036, { bevel: 0.004 });
  p.turn('steel', [[0.228, 0.0105], [0.238, 0.0105]], 0.024).turn('steel', [[0.364, 0.0125], [0.374, 0.0125], [0.376, 0.0095], [0.408, 0.0095]], 0.024);
  // Gas block, barrel, cleaning rod, front sight, slant brake
  p.slab('steel', [[0.398, -0.011, 0.002], [0.43, -0.011, 0.002], [0.43, 0.01, 0.006], [0.414, 0.034, 0.004], [0.398, 0.036, 0.003]], 0.02, { bevel: 0.004 });
  p.turn('steel', [[0.2, 0.0095], [0.392, 0.0095], [0.394, 0.0078], [0.515, 0.0074]]); p.tube('bright', 0.0024, 0.37, 0.512, -0.0165); p.turn('bright', [[0.506, 0.0024], [0.508, 0.0036], [0.516, 0.0036]], -0.0165);
  p.turn('steel', [[0.462, 0.0112], [0.502, 0.0112]]); p.slab('steel', [[0.462, -0.02, 0.003], [0.48, -0.02, 0.003], [0.484, 0, 0.002], [0.462, 0, 0.002]], 0.008);
  p.slab('steel', [[0.462, 0.004, 0.002], [0.5, 0.004, 0.002], [0.49, 0.038, 0.004], [0.472, 0.038, 0.004]], 0.013, { bevel: 0.003 });
  for (const s of [-1, 1]) p.slab('steel', [[0.471, 0.034, 0.002], [0.491, 0.034, 0.002], [0.489, 0.061, 0.004], [0.474, 0.061, 0.004]], 0.0026, { bevel: 0.0009, x: s * 0.0072 });
  p.pin('steel', 0.0013, 0.02, 0, 0.046, 0.481, 'y');
  p.turn('dark', [[0.506, 0.0098], [0.51, 0.0108], [0.532, 0.0108], [0.537, 0.0095]]); p.slab('dark', [[0.53, -0.0105, 0.002], [0.55, -0.0105, 0.004], [0.536, 0.003, 0.002], [0.53, 0.003, 0.001]], 0.0195, { bevel: 0.0055 });
  trigger(p);
  // Pistol grip with side checkering
  p.slab('polymer', [[-0.03, -0.038, 0.004], [0.014, -0.038, 0.004], [0.012, -0.058, 0.012], [-0.012, -0.132, 0.006], [-0.052, -0.123, 0.007], [-0.034, -0.07, 0.02]], 0.029, { bevel: 0.0095 });
  if (fine) for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { const v = -0.066 - i * 0.006, u = -0.003 - i * 0.0021; p.slab('polymer', [[u - 0.021, v + 0.006, 0.0004], [u - 0.0195, v + 0.006, 0.0004], [u + 0.0005, v - 0.001, 0.0004], [u - 0.001, v - 0.001, 0.0004]], 0.0012, { bevel: 0.0004, x: s * 0.0146 }); }
  // Stock: straight comb, slimmer wrist, steel butt plate and sling loop
  p.slab('wood', [[-0.064, 0.002, 0.003], [-0.064, -0.036, 0.003], [-0.1, -0.044, 0.03], [-0.2, -0.078, 0.06], [-0.336, -0.126, 0.006], [-0.338, -0.006, 0.006], [-0.2, 0.001, 0.05], [-0.1, 0.0, 0.03]], 0.036, { bevel: 0.0125 });
  p.slab('steel', [[-0.335, -0.127, 0.004], [-0.342, -0.127, 0.004], [-0.3435, -0.006, 0.004], [-0.335, -0.004, 0.003]], 0.035, { bevel: 0.003 });
  p.slab('steel', [[-0.082, -0.03, 0.002], [-0.06, -0.03, 0.002], [-0.06, 0.006, 0.002], [-0.082, 0.004, 0.002]], 0.012, { x: 0, bevel: 0.002 });
  p.slab('steel', [[-0.27, -0.112, 0.003], [-0.246, -0.104, 0.003], [-0.25, -0.118, 0.004], [-0.264, -0.122, 0.004]], 0.006, { holes: [[[-0.265, -0.1125, 0.001], [-0.25, -0.1075, 0.001], [-0.2525, -0.1155, 0.002], [-0.262, -0.1185, 0.002]]], bevel: 0.0012 });
  // Side rail that carries the red dot
  p.slab('dark', [[0.03, -0.02, 0.002], [0.1, -0.02, 0.002], [0.095, 0.03, 0.004], [0.035, 0.03, 0.004]], 0.004, { bevel: 0.001, x: -0.0195 }); p.slab('dark', [[0.03, 0.03, 0.002], [0.1, 0.03, 0.002], [0.1, 0.037, 0.002], [0.03, 0.037, 0.002]], 0.03, { bevel: 0.0015, x: -0.0065 });
  // Magazine: one clean arc with pressed ribs
  const m = new Part(fine), arc = (t: number, r: number): P => { const a = 0.08 + t * 0.5, R = 0.36; return [R + 0.03 - Math.cos(a) * (R - r), -Math.sin(a) * (R - r) + 0.03, 0.004]; }, run = (r0: number, r1: number, t0: number, t1: number) => { const n = fine ? 12 : 5, o: P[] = []; for (let i = 0; i <= n; i++) o.push(arc(t0 + (t1 - t0) * i / n, r0)); for (let i = n; i >= 0; i--) o.push(arc(t0 + (t1 - t0) * i / n, r1)); return o.map(([u, v]) => [u, v, i3] as P); }, i3 = 0.0015;
  m.slab('dark', run(-0.033, 0.033, 0, 1), 0.0255, { bevel: 0.003 }); for (const [a, b] of [[-0.024, -0.016], [-0.005, 0.003], [0.014, 0.022]]) m.slab('dark', run(a, b, 0.22, 0.93), 0.0285, { bevel: 0.0014 });
  m.slab('dark', run(-0.036, 0.036, 0.97, 1.02), 0.0285, { bevel: 0.0015 }); m.tube('brass', 0.005, 0.02, 0.055, 0.004);
  const mag = m.build(), magPos = new THREE.Vector3(0, -0.03, -0.085);
  const b = new Part(fine); b.slab('bright', [[0.066, 0.006, 0.002], [0.145, 0.006, 0.002], [0.145, 0.0175, 0.002], [0.066, 0.0175, 0.002]], 0.003, { bevel: 0.001, x: 0.0152 });
  b.slab('steel', [[0.128, 0.0075, 0.002], [0.138, 0.0075, 0.002], [0.138, 0.016, 0.002], [0.128, 0.016, 0.002]], 0.018, { x: 0.024, bevel: 0.002 }); b.pin('steel', 0.0052, 0.016, 0.036, 0.012, 0.136);
  return { body: p.build(), bolt: b.build(), mag, magPos, boltGrab: new THREE.Vector3(0.038, 0.005, -0.136), muzzleZ: -0.55 };
}

export function sculptSvd(fine: boolean): Sculpt {
  const p = new Part(fine);
  // Milled receiver with lightening cut, smooth cover
  p.slab('steel', [[-0.07, -0.038, 0.004], [0.2, -0.038, 0.003], [0.2, 0.01, 0.002], [-0.07, 0.01, 0.005]], 0.031, { bevel: 0.002 });
  for (const s of [-1, 1]) { p.slab('dark', [[-0.03, -0.028, 0.004], [0.05, -0.028, 0.004], [0.05, -0.012, 0.004], [-0.03, -0.012, 0.004]], 0.0014, { bevel: 0.0006, x: s * 0.0155 }); p.slab('steel', [[-0.066, 0.004, 0.001], [0.195, 0.004, 0.001], [0.195, 0.0095, 0.001], [-0.066, 0.0095, 0.001]], 0.0022, { bevel: 0.0008, x: s * 0.0155 }); p.pin('steel', 0.0032, 0.002, s * 0.0162, -0.02, 0.06); }
  p.rivets([[0.185, -0.028], [0.185, -0.004], [-0.055, -0.024], [0.075, -0.032]], 0.0155);
  p.turn('dark', [[-0.066, 0.0125], [-0.061, 0.0155], [0.165, 0.0155], [0.167, 0.0145]], 0.0125);
  p.slab('steel', [[0.02, -0.014, 0.005], [0.03, -0.011, 0.004], [0.11, -0.003, 0.002], [0.11, 0.004, 0.002], [0.024, -0.003, 0.005]], 0.002, { bevel: 0.0006, x: 0.0178 });
  // Long ventilated handguard: two halves around the barrel, metal caps
  const vents: P[][] = []; for (let i = 0; i < 6; i++) vents.push([[0.235 + i * 0.033, 0.004, 0.003], [0.256 + i * 0.033, 0.004, 0.003], [0.256 + i * 0.033, 0.014, 0.003], [0.235 + i * 0.033, 0.014, 0.003]]);
  for (const s of [-1, 1]) p.slab('wood', [[0.212, -0.034, 0.005], [0.3, -0.036, 0.04], [0.452, -0.025, 0.006], [0.452, 0.029, 0.006], [0.212, 0.033, 0.006]], 0.013, { holes: vents, bevel: 0.0022, x: s * 0.0148 });
  p.slab('dark', [[0.214, -0.03, 0.002], [0.45, -0.021, 0.002], [0.45, 0.026, 0.002], [0.214, 0.029, 0.002]], 0.018);
  p.slab('steel', [[0.198, -0.035, 0.003], [0.215, -0.035, 0.003], [0.215, 0.034, 0.005], [0.198, 0.034, 0.005]], 0.04, { bevel: 0.007 }); p.slab('steel', [[0.449, -0.026, 0.003], [0.46, -0.025, 0.003], [0.46, 0.029, 0.005], [0.449, 0.03, 0.005]], 0.037, { bevel: 0.007 });
  // Gas block and regulator, barrel, front sight
  p.slab('steel', [[0.458, -0.011, 0.002], [0.5, -0.011, 0.002], [0.5, 0.01, 0.005], [0.488, 0.028, 0.004], [0.458, 0.028, 0.003]], 0.019, { bevel: 0.004 }); p.tube('steel', 0.007, 0.48, 0.508, 0.019);
  p.turn('steel', [[0.19, 0.0105], [0.5, 0.0098], [0.52, 0.0085], [0.65, 0.008]]);
  p.turn('steel', [[0.56, 0.0112], [0.592, 0.0112]]); p.slab('steel', [[0.56, 0.004, 0.002], [0.592, 0.004, 0.002], [0.584, 0.034, 0.004], [0.568, 0.034, 0.004]], 0.011, { bevel: 0.0028 });
  for (const s of [-1, 1]) p.slab('steel', [[0.568, 0.03, 0.002], [0.585, 0.03, 0.002], [0.583, 0.05, 0.003], [0.571, 0.05, 0.003]], 0.0024, { bevel: 0.0008, x: s * 0.0064 }); p.pin('steel', 0.0012, 0.016, 0, 0.038, 0.577, 'y');
  // Suppressor: stepped body, wrench flats, end cap
  p.turn('dark', [[0.618, 0.012], [0.626, 0.0175], [0.64, 0.019], [0.655, 0.019], [0.656, 0.0178], [0.66, 0.0178], [0.661, 0.019], [0.842, 0.019], [0.843, 0.0178], [0.847, 0.0178], [0.848, 0.019], [0.86, 0.0185], [0.864, 0.016]]);
  if (fine) for (let i = 0; i < 12; i++) { const g = i * Math.PI / 6; p.tube('dark', 0.0016, 0.642, 0.654, Math.sin(g) * 0.0188, Math.cos(g) * 0.0188); }
  p.tube('rubber', 0.0045, 0.862, 0.8648);
  trigger(p);
  // Thumbhole stock in one piece with the grip
  p.slab('wood', [[-0.064, 0.006, 0.004], [-0.064, -0.034, 0.003], [0.012, -0.036, 0.004], [0.01, -0.06, 0.012], [-0.012, -0.124, 0.01], [-0.05, -0.13, 0.012], [-0.14, -0.106, 0.03], [-0.298, -0.126, 0.01], [-0.304, 0.002, 0.008], [-0.2, 0.006, 0.05]], 0.036,
    { holes: [[[-0.062, -0.052, 0.014], [-0.05, -0.04, 0.008], [-0.12, -0.034, 0.02], [-0.25, -0.03, 0.016], [-0.246, -0.088, 0.018], [-0.14, -0.08, 0.03], [-0.07, -0.098, 0.016]]], bevel: 0.0055 });
  p.slab('rubber', [[-0.3, -0.127, 0.004], [-0.318, -0.126, 0.006], [-0.321, 0, 0.006], [-0.303, 0.003, 0.004]], 0.036, { bevel: 0.006 });
  p.slab('rubber', [[-0.215, 0.002, 0.004], [-0.09, 0.002, 0.004], [-0.094, 0.026, 0.01], [-0.21, 0.026, 0.01]], 0.037, { bevel: 0.011 });
  for (const u of [-0.19, -0.115]) p.slab('dark', [[u, -0.03, 0.001], [u + 0.01, -0.03, 0.001], [u + 0.01, 0.027, 0.002], [u, 0.027, 0.002]], 0.0385, { bevel: 0.0115 });
  // PSO-1 scope on its side mount: stepped tube, sunshade, turrets with knurling, rubber eyecup
  p.slab('dark', [[0.0, -0.016, 0.002], [0.1, -0.016, 0.002], [0.095, 0.03, 0.006], [0.085, 0.066, 0.004], [0.01, 0.066, 0.004], [0.005, 0.03, 0.006]], 0.006, { bevel: 0.0015, x: -0.0195, holes: [[[0.03, 0.02, 0.006], [0.07, 0.02, 0.006], [0.066, 0.05, 0.006], [0.034, 0.05, 0.006]]] });
  for (const u of [0.006, 0.076]) p.slab('dark', [[u, 0.06, 0.002], [u + 0.014, 0.06, 0.002], [u + 0.014, 0.078, 0.002], [u, 0.078, 0.002]], 0.026, { x: -0.009 }); p.pin('steel', 0.009, 0.008, -0.026, -0.004, 0.05);
  p.turn('dark', [[-0.05, 0.0165], [-0.046, 0.0185], [-0.02, 0.0185], [-0.014, 0.0145], [0.024, 0.0145], [0.027, 0.0175], [0.066, 0.0175], [0.069, 0.0145], [0.092, 0.0145], [0.116, 0.0205], [0.15, 0.0205], [0.152, 0.0195], [0.18, 0.0195], [0.182, 0.0185]], 0.09);
  p.turn('rubber', [[-0.092, 0.0215], [-0.088, 0.0225], [-0.07, 0.0195], [-0.066, 0.0205], [-0.058, 0.0188], [-0.048, 0.0188]], 0.09);
  p.tube('lens', 0.0172, 0.1815, 0.1828, 0.09); p.tube('lens', 0.0175, -0.0932, -0.0915, 0.09);
  p.pin('dark', 0.0115, 0.012, 0, 0.1125, 0.046, 'y'); p.pin('steel', 0.0095, 0.006, 0, 0.1215, 0.046, 'y'); p.pin('dark', 0.011, 0.012, 0.0225, 0.09, 0.046); p.pin('steel', 0.009, 0.005, 0.031, 0.09, 0.046);
  if (fine) for (let i = 0; i < 14; i++) { const a = i * Math.PI / 7; p.pin('dark', 0.0011, 0.01, Math.cos(a) * 0.0112, 0.113, 0.046 + Math.sin(a) * 0.0112, 'y'); }
  p.tube('dark', 0.006, 0.0, 0.03, 0.073, -0.017);
  const m = new Part(fine); m.slab('dark', [[-0.038, 0.004, 0.002], [0.04, 0.004, 0.002], [0.05, -0.083, 0.004], [-0.026, -0.093, 0.004]], 0.024, { bevel: 0.0025 });
  for (const u of [-0.024, -0.002, 0.02]) m.slab('dark', [[u, -0.008, 0.002], [u + 0.008, -0.008, 0.002], [u + 0.017, -0.076, 0.002], [u + 0.009, -0.077, 0.002]], 0.0268, { bevel: 0.0014 });
  m.slab('dark', [[-0.029, -0.088, 0.002], [0.053, -0.078, 0.002], [0.053, -0.084, 0.002], [-0.029, -0.095, 0.002]], 0.027, { bevel: 0.0015 }); m.tube('brass', 0.0055, -0.02, 0.03, 0.006);
  const b = new Part(fine); b.slab('bright', [[0.07, 0.007, 0.002], [0.15, 0.007, 0.002], [0.15, 0.019, 0.002], [0.07, 0.019, 0.002]], 0.003, { bevel: 0.001, x: 0.0152 }); b.slab('steel', [[0.134, 0.008, 0.002], [0.143, 0.008, 0.002], [0.143, 0.017, 0.002], [0.134, 0.017, 0.002]], 0.018, { x: 0.024, bevel: 0.002 }); b.pin('steel', 0.005, 0.014, 0.035, 0.0125, 0.14);
  return { body: p.build(), bolt: b.build(), mag: m.build(), magPos: new THREE.Vector3(0, -0.036, -0.12), boltGrab: new THREE.Vector3(0.036, 0.005, -0.14), muzzleZ: -0.865 };
}
