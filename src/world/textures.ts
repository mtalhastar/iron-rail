import * as THREE from 'three';

/** Procedural PBR-ish textures (colour + bump) so the yard looks textured with zero downloads.
 *  Swap for Poly Haven / ambientCG files later by loading images into the same keys. */
let seed = 1337, maxAniso = 4;
/** Called by the renderer once it knows the GPU limit; sharper ground at grazing angles = less shimmer. */
export function setMaxAnisotropy(n: number) { maxAniso = Math.max(1, Math.min(16, n)); }
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
function valueNoise(size: number, cells: number) {
  const g = new Float32Array((cells + 1) * (cells + 1)).map(rnd), out = new Float32Array(size * size);
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = (x / size) * cells, fy = (y / size) * cells, x0 = Math.floor(fx) % cells, y0 = Math.floor(fy) % cells, x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells, tx = sm(fx - Math.floor(fx)), ty = sm(fy - Math.floor(fy));
    const a = g[y0 * (cells + 1) + x0], b = g[y0 * (cells + 1) + x1], c = g[y1 * (cells + 1) + x0], d = g[y1 * (cells + 1) + x1];
    out[y * size + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }
  return out;
}
function fbm(size: number, oct = 4, base = 4) { const out = new Float32Array(size * size); let amp = 1, tot = 0; for (let o = 0; o < oct; o++) { const n = valueNoise(size, base << o); for (let i = 0; i < out.length; i++) out[i] += n[i] * amp; tot += amp; amp *= 0.5; } for (let i = 0; i < out.length; i++) out[i] /= tot; return out; }

type Painter = (g: CanvasRenderingContext2D, n: Float32Array, size: number, bump: CanvasRenderingContext2D) => void;
function make(size: number, painter: Painter, repeatMeters = 2) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const c = mk(), b = mk(), g = c.getContext('2d')!, bg = b.getContext('2d')!, n = fbm(size, 5, 4);
  painter(g, n, size, bg);
  const t = new THREE.CanvasTexture(c), bt = new THREE.CanvasTexture(b);
  for (const x of [t, bt]) { x.wrapS = x.wrapT = THREE.RepeatWrapping; x.anisotropy = maxAniso; }
  t.colorSpace = THREE.SRGBColorSpace; t.userData.bump = bt; t.userData.meters = repeatMeters;
  return t;
}
function noisePaint(base: [number, number, number], vary: number, bumpAmt = 1) {
  return (g: CanvasRenderingContext2D, n: Float32Array, size: number, bump: CanvasRenderingContext2D) => {
    const img = g.createImageData(size, size), bi = bump.createImageData(size, size);
    for (let i = 0; i < n.length; i++) { const v = (n[i] - 0.5) * vary + (rnd() - 0.5) * vary * 0.35; img.data.set([base[0] + v, base[1] + v, base[2] + v, 255], i * 4); const h = 128 + (n[i] - 0.5) * 255 * bumpAmt + (rnd() - 0.5) * 40; bi.data.set([h, h, h, 255], i * 4); }
    g.putImageData(img, 0, 0); bump.putImageData(bi, 0, 0);
  };
}
const cache: Record<string, THREE.Texture> = {};
export type TexName = 'concrete' | 'gravel' | 'asphalt' | 'metal' | 'rust' | 'brick' | 'wood' | 'dirt' | 'plaster' | 'grass' | 'roof';
export function tex(name: TexName): THREE.Texture {
  if (cache[name]) return cache[name];
  const S = 512;
  const lines = (g: CanvasRenderingContext2D, bump: CanvasRenderingContext2D, size: number, step: number, vertical: boolean, w: number, col: string, bc = '#000') => {
    for (let p = 0; p < size; p += step) { for (const [ctx, c] of [[g, col], [bump, bc]] as const) { ctx.fillStyle = c; vertical ? ctx.fillRect(p, 0, w, size) : ctx.fillRect(0, p, size, w); } }
  };
  const P: Record<TexName, [Painter, number]> = {
    concrete: [(g, n, s, b) => { noisePaint([150, 148, 142], 70)(g, n, s, b); g.fillStyle = '#0003'; g.fillRect(0, 0, s, 3); g.fillRect(0, 0, 3, s); b.fillStyle = '#000'; b.fillRect(0, 0, s, 3); b.fillRect(0, 0, 3, s);
      g.strokeStyle = '#2a2a2a55'; g.lineWidth = 1.5; for (let i = 0; i < 6; i++) { g.beginPath(); let x = rnd() * s, y = rnd() * s; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 50; y += (rnd() - 0.2) * 40; g.lineTo(x, y); } g.stroke(); } }, 3],
    gravel: [(g, n, s, b) => { noisePaint([112, 106, 98], 90, 1.4)(g, n, s, b); for (let i = 0; i < 2500; i++) { const x = rnd() * s, y = rnd() * s, r = 1 + rnd() * 2.5, v = 80 + rnd() * 100; g.fillStyle = `rgb(${v},${v - 4},${v - 10})`; g.beginPath(); g.arc(x, y, r, 0, 6.3); g.fill(); b.fillStyle = `rgb(${v + 40},${v + 40},${v + 40})`; b.beginPath(); b.arc(x, y, r, 0, 6.3); b.fill(); } }, 4],
    asphalt: [(g, n, s, b) => { noisePaint([52, 52, 54], 38, 0.6)(g, n, s, b); for (let i = 0; i < 1500; i++) { const v = 70 + rnd() * 70; g.fillStyle = `rgba(${v},${v},${v},0.5)`; g.fillRect(rnd() * s, rnd() * s, 2, 2); } }, 4],
    metal: [(g, n, s, b) => { noisePaint([128, 132, 136], 40, 0.3)(g, n, s, b); const step = 32; for (let p = 0; p < s; p += step) { const gr = g.createLinearGradient(p, 0, p + step, 0); gr.addColorStop(0, 'rgba(255,255,255,.12)'); gr.addColorStop(0.5, 'rgba(0,0,0,.0)'); gr.addColorStop(1, 'rgba(0,0,0,.16)'); g.fillStyle = gr; g.fillRect(p, 0, step, s); const bg = b.createLinearGradient(p, 0, p + step, 0); bg.addColorStop(0, '#c0c0c0'); bg.addColorStop(1, '#404040'); b.fillStyle = bg; b.fillRect(p, 0, step, s); } }, 2],
    rust: [(g, n, s, b) => { noisePaint([120, 70, 40], 80, 1)(g, n, s, b); for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(${60 + rnd() * 60},${25 + rnd() * 25},10,0.25)`; g.beginPath(); g.arc(rnd() * s, rnd() * s, 3 + rnd() * 18, 0, 6.3); g.fill(); } }, 2],
    brick: [(g, n, s, b) => { noisePaint([140, 78, 62], 60)(g, n, s, b); const bh = 32, bw = 64; for (let y = 0; y < s; y += bh) { const off = (y / bh) % 2 ? bw / 2 : 0; for (let x = -bw; x < s + bw; x += bw) { const v = (rnd() - 0.5) * 40; g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 200 : 0},${v > 0 ? 180 : 0},${Math.abs(v) / 200})`; g.fillRect(x + off, y, bw, bh); g.strokeStyle = '#c9c4b8'; g.lineWidth = 3; g.strokeRect(x + off, y, bw, bh); b.strokeStyle = '#000'; b.lineWidth = 4; b.strokeRect(x + off, y, bw, bh); } } }, 2.5],
    wood: [(g, n, s, b) => { noisePaint([128, 92, 56], 50)(g, n, s, b); for (let y = 0; y < s; y += 64) { g.fillStyle = '#00000044'; g.fillRect(0, y, s, 3); b.fillStyle = '#000'; b.fillRect(0, y, s, 4); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(60,35,15,${0.1 + rnd() * 0.15})`; g.fillRect(0, y + rnd() * 62, s, 1); } } }, 2],
    dirt: [(g, n, s, b) => noisePaint([96, 78, 56], 80, 1)(g, n, s, b), 6],
    plaster: [(g, n, s, b) => { noisePaint([186, 178, 160], 36, 0.5)(g, n, s, b); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(80,70,55,${rnd() * 0.15})`; g.fillRect(rnd() * s, rnd() * s, 20 + rnd() * 60, 2 + rnd() * 8); } }, 3],
    grass: [(g, n, s, b) => { noisePaint([70, 84, 46], 70, 1.2)(g, n, s, b); for (let i = 0; i < 4000; i++) { const v = rnd() * 50; g.fillStyle = `rgba(${50 + v},${80 + v},${30},0.5)`; g.fillRect(rnd() * s, rnd() * s, 1, 3 + rnd() * 3); } }, 8],
    roof: [(g, n, s, b) => { noisePaint([90, 94, 98], 30, 0.4)(g, n, s, b); lines(g, b, s, 32, true, 3, '#0005', '#000'); }, 3],
  };
  const [paint, meters] = P[name]; const t = make(S, paint, meters); cache[name] = t; return t;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** Material by texture + tint. Cached so merged geometry stays at a handful of draw calls. */
export function material(name: TexName, color = 0xffffff, roughness = 0.9, metalness = 0.02, emissive = 0) {
  const key = `${name}|${color}|${roughness}|${metalness}|${emissive}`; let m = matCache.get(key);
  if (!m) { const t = tex(name); m = new THREE.MeshStandardMaterial({ map: t, bumpMap: t.userData.bump, bumpScale: 0.5, color, roughness, metalness }); if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = 1.5; } matCache.set(key, m); }
  return m;
}
