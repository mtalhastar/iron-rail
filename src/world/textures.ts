import * as THREE from 'three';

/** Procedural PBR-ish textures (colour + bump) synthesized with zero allocations per pixel.
 *  Swap for Poly Haven / ambientCG files later by loading images into the same keys. */
let seed = 1337, maxAniso = 4;
/** Called by the renderer once it knows the GPU limit; sharper ground at grazing angles = less shimmer. */
export function setMaxAnisotropy(n: number) { maxAniso = Math.max(1, Math.min(16, n)); }
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

let gridBuf = new Float32Array(256 * 256);
function valueNoiseInto(acc: Float32Array, size: number, cells: number, amp: number) {
  const gs = cells + 1, need = gs * gs;
  if (gridBuf.length < need) gridBuf = new Float32Array(need);
  for (let i = 0; i < need; i++) gridBuf[i] = rnd();
  const inv = cells / size;
  for (let y = 0; y < size; y++) {
    const fy = y * inv, iy = fy | 0, y0 = iy % cells, y1 = (y0 + 1) % cells, fyf = fy - iy, ty = fyf * fyf * (3 - 2 * fyf);
    const r0 = y0 * gs, r1 = y1 * gs, row = y * size;
    for (let x = 0; x < size; x++) {
      const fx = x * inv, ix = fx | 0, x0 = ix % cells, x1 = (x0 + 1) % cells, fxf = fx - ix, tx = fxf * fxf * (3 - 2 * fxf);
      const a = gridBuf[r0 + x0], b = gridBuf[r0 + x1], c = gridBuf[r1 + x0], d = gridBuf[r1 + x1];
      acc[row + x] += ((a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty) * amp;
    }
  }
}

let fbmScratch: Float32Array | null = null;
function fbm(size: number, oct = 4, base = 4) {
  const len = size * size;
  if (!fbmScratch || fbmScratch.length !== len) fbmScratch = new Float32Array(len);
  else fbmScratch.fill(0);
  let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) { valueNoiseInto(fbmScratch, size, base << o, amp); tot += amp; amp *= 0.5; }
  const inv = 1 / tot;
  for (let i = 0; i < len; i++) fbmScratch[i] *= inv;
  return fbmScratch;
}

/** Convert a grayscale heightfield canvas into a seamless tangent-space RGB normal map (Sobel 3x3). */
function heightToNormal(bumpCanvas: HTMLCanvasElement, strength = 2.4): THREE.CanvasTexture {
  const S = bumpCanvas.width, src = bumpCanvas.getContext('2d')!.getImageData(0, 0, S, S).data;
  const out = document.createElement('canvas'); out.width = out.height = S;
  const og = out.getContext('2d')!, img = og.createImageData(S, S), d = img.data;
  const hAt = (x: number, y: number) => src[((((y + S) % S) * S + ((x + S) % S)) << 2)] / 255;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const tl = hAt(x - 1, y - 1), t = hAt(x, y - 1), tr = hAt(x + 1, y - 1);
    const l = hAt(x - 1, y), r = hAt(x + 1, y);
    const bl = hAt(x - 1, y + 1), b = hAt(x, y + 1), br = hAt(x + 1, y + 1);
    const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
    const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
    const nx = -dx, ny = -dy, nz = 1, inv = 1 / Math.hypot(nx, ny, nz);
    const j = (y * S + x) << 2;
    d[j] = clampByte((nx * inv * 0.5 + 0.5) * 255);
    d[j + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
    d[j + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255);
    d[j + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  const nt = new THREE.CanvasTexture(out);
  nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.anisotropy = maxAniso;
  return nt;
}

/** Synthesize a spatially varying roughness map from noise + material response profile (brighter = rougher). */
function makeRoughMap(bumpCanvas: HTMLCanvasElement, minR: number, maxR: number, puddle = false): THREE.CanvasTexture {
  const S = bumpCanvas.width, src = bumpCanvas.getContext('2d')!.getImageData(0, 0, S, S).data;
  const out = document.createElement('canvas'); out.width = out.height = S;
  const og = out.getContext('2d')!, img = og.createImageData(S, S), d = img.data;
  const n = fbm(S, 3, 3);
  for (let i = 0, len = S * S; i < len; i++) {
    const j = i << 2, h = src[j] / 255;
    let r = minR + (1 - h) * (maxR - minR) * 0.65 + n[i] * (maxR - minR) * 0.35;
    if (puddle && n[i] > 0.64) r *= 0.28; // damp dusk puddles catch sunset reflections
    const v = clampByte(r * 255);
    d[j] = v; d[j + 1] = v; d[j + 2] = v; d[j + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  const rt = new THREE.CanvasTexture(out);
  rt.wrapS = rt.wrapT = THREE.RepeatWrapping; rt.anisotropy = maxAniso;
  return rt;
}

type Painter = (g: CanvasRenderingContext2D, n: Float32Array, size: number, bump: CanvasRenderingContext2D) => void;
function make(size: number, painter: Painter, repeatMeters = 2, normalStrength = 2.0, roughRange: [number, number] = [0.65, 0.96], puddle = false) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const c = mk(), b = mk(), g = c.getContext('2d')!, bg = b.getContext('2d')!, n = fbm(size, 5, 4);
  painter(g, n, size, bg);
  const t = new THREE.CanvasTexture(c);
  const nt = heightToNormal(b, normalStrength);
  const rt = makeRoughMap(b, roughRange[0], roughRange[1], puddle);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso;
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.normal = nt; t.userData.rough = rt; t.userData.meters = repeatMeters;
  return t;
}

function clampByte(v: number) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }
function noisePaint(base: [number, number, number], vary: number, bumpAmt = 1) {
  return (g: CanvasRenderingContext2D, n: Float32Array, size: number, bump: CanvasRenderingContext2D) => {
    const img = g.createImageData(size, size), bi = bump.createImageData(size, size), cd = img.data, bd = bi.data;
    const r0 = base[0], g0 = base[1], b0 = base[2], jit = vary * 0.35, bs = 255 * bumpAmt;
    for (let i = 0, len = n.length; i < len; i++) {
      const nv = n[i] - 0.5, v = nv * vary + (rnd() - 0.5) * jit, j = i << 2;
      cd[j] = clampByte(r0 + v); cd[j + 1] = clampByte(g0 + v); cd[j + 2] = clampByte(b0 + v); cd[j + 3] = 255;
      const h = clampByte(128 + nv * bs + (rnd() - 0.5) * 36);
      bd[j] = h; bd[j + 1] = h; bd[j + 2] = h; bd[j + 3] = 255;
    }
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
  const P: Record<TexName, [Painter, number, number, [number, number], boolean?]> = {
    concrete: [(g, n, s, b) => {
      noisePaint([148, 146, 140], 68, 0.9)(g, n, s, b);
      g.fillStyle = '#0000003a'; g.fillRect(0, 0, s, 3); g.fillRect(0, 0, 3, s); g.fillRect(0, s >> 1, s, 2);
      b.fillStyle = '#101010'; b.fillRect(0, 0, s, 3); b.fillRect(0, 0, 3, s); b.fillRect(0, s >> 1, s, 2);
      g.strokeStyle = '#22222055'; g.lineWidth = 1.4;
      for (let i = 0; i < 7; i++) { g.beginPath(); let x = rnd() * s, y = rnd() * s; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 48; y += (rnd() - 0.2) * 38; g.lineTo(x, y); } g.stroke(); }
    }, 3, 2.2, [0.58, 0.95], true],
    gravel: [(g, n, s, b) => {
      noisePaint([112, 106, 98], 90, 1.4)(g, n, s, b);
      for (let i = 0; i < 2000; i++) { const x = rnd() * s, y = rnd() * s, d = 2 + rnd() * 3.5, v = (80 + rnd() * 100) | 0; g.fillStyle = `rgb(${v},${v - 4},${v - 10})`; g.fillRect(x, y, d, d * 0.85); b.fillStyle = `rgb(${Math.min(255, v + 42)},${Math.min(255, v + 42)},${Math.min(255, v + 42)})`; b.fillRect(x, y, d, d * 0.85); }
    }, 4, 2.8, [0.78, 0.98]],
    asphalt: [(g, n, s, b) => {
      noisePaint([48, 49, 52], 36, 0.65)(g, n, s, b);
      for (let i = 0; i < 1400; i++) { const v = (68 + rnd() * 72) | 0; g.fillStyle = `rgba(${v},${v},${v},0.45)`; g.fillRect(rnd() * s, rnd() * s, 2, 2); }
      g.strokeStyle = 'rgba(20,20,22,0.45)'; g.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) { g.beginPath(); let x = rnd() * s, y = rnd() * s; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * 60; y += (rnd() - 0.5) * 60; g.lineTo(x, y); } g.stroke(); }
    }, 4, 1.6, [0.42, 0.88], true],
    metal: [(g, n, s, b) => {
      noisePaint([130, 134, 138], 38, 0.35)(g, n, s, b);
      const step = 24;
      for (let p = 0; p < s; p += step) {
        const gr = g.createLinearGradient(p, 0, p + step, 0);
        gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(0.45, 'rgba(255,255,255,.02)'); gr.addColorStop(0.55, 'rgba(0,0,0,.18)'); gr.addColorStop(1, 'rgba(0,0,0,.04)');
        g.fillStyle = gr; g.fillRect(p, 0, step, s);
        const bg = b.createLinearGradient(p, 0, p + step, 0);
        bg.addColorStop(0, '#dcdcdc'); bg.addColorStop(0.5, '#909090'); bg.addColorStop(0.55, '#343434'); bg.addColorStop(1, '#a0a0a0');
        b.fillStyle = bg; b.fillRect(p, 0, step, s);
      }
    }, 2, 2.1, [0.28, 0.62]],
    rust: [(g, n, s, b) => {
      noisePaint([120, 68, 38], 82, 1.05)(g, n, s, b);
      for (let i = 0; i < 240; i++) { g.fillStyle = `rgba(${(58 + rnd() * 62) | 0},${(24 + rnd() * 26) | 0},10,0.26)`; g.beginPath(); g.arc(rnd() * s, rnd() * s, 3 + rnd() * 18, 0, 6.3); g.fill(); }
    }, 2, 2.6, [0.46, 0.94]],
    brick: [(g, n, s, b) => {
      noisePaint([142, 78, 62], 58)(g, n, s, b);
      const bh = 32, bw = 64;
      for (let y = 0; y < s; y += bh) {
        const off = (y / bh) % 2 ? bw / 2 : 0;
        for (let x = -bw; x < s + bw; x += bw) {
          const v = (rnd() - 0.5) * 42;
          g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 200 : 0},${v > 0 ? 180 : 0},${Math.abs(v) / 200})`;
          g.fillRect(x + off, y, bw, bh); g.strokeStyle = '#c6c0b2'; g.lineWidth = 3; g.strokeRect(x + off, y, bw, bh);
          b.strokeStyle = '#080808'; b.lineWidth = 4; b.strokeRect(x + off, y, bw, bh);
        }
      }
    }, 2.5, 2.0, [0.84, 0.99]],
    wood: [(g, n, s, b) => {
      noisePaint([128, 92, 56], 50)(g, n, s, b);
      for (let y = 0; y < s; y += 64) {
        g.fillStyle = '#00000048'; g.fillRect(0, y, s, 3); b.fillStyle = '#000'; b.fillRect(0, y, s, 4);
        for (let i = 0; i < 36; i++) { g.fillStyle = `rgba(58,34,14,${0.1 + rnd() * 0.15})`; g.fillRect(0, y + rnd() * 62, s, 1); }
      }
    }, 2, 2.2, [0.58, 0.92]],
    dirt: [(g, n, s, b) => noisePaint([96, 78, 56], 80, 1)(g, n, s, b), 6, 2.3, [0.85, 1.0]],
    plaster: [(g, n, s, b) => {
      noisePaint([186, 178, 160], 36, 0.5)(g, n, s, b);
      for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(80,70,55,${rnd() * 0.15})`; g.fillRect(rnd() * s, rnd() * s, 20 + rnd() * 60, 2 + rnd() * 8); }
    }, 3, 1.5, [0.72, 0.96]],
    grass: [(g, n, s, b) => {
      noisePaint([68, 84, 45], 70, 1.2)(g, n, s, b);
      for (let i = 0; i < 3200; i++) { const v = (rnd() * 50) | 0; g.fillStyle = `rgba(${50 + v},${80 + v},30,0.5)`; g.fillRect(rnd() * s, rnd() * s, 1, 3 + rnd() * 3); }
    }, 8, 2.0, [0.82, 1.0]],
    roof: [(g, n, s, b) => { noisePaint([90, 94, 98], 30, 0.45)(g, n, s, b); lines(g, b, s, 32, true, 3, '#0005', '#000'); }, 3, 1.9, [0.42, 0.78]],
  };
  const [paint, meters, nStr, rRange, puddle] = P[name];
  const t = make(S, paint, meters, nStr, rRange, puddle);
  cache[name] = t; return t;
}

let seaNormalCache: THREE.Texture | null = null;
/** Seamless tangent-space ripple normal map for the coastal water south of the freight yard. */
export function waterNormal(): THREE.Texture {
  if (seaNormalCache) return seaNormalCache;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!, n = fbm(S, 4, 6), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, w = Math.sin((x / S) * Math.PI * 10 + n[i] * 5) * 0.5 + Math.sin((y / S) * Math.PI * 16 + n[i] * 4) * 0.5;
    const h = clampByte(128 + (n[i] - 0.5) * 110 + w * 54), j = i << 2;
    d[j] = h; d[j + 1] = h; d[j + 2] = h; d[j + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const nt = heightToNormal(c, 2.2);
  nt.repeat.set(28, 18);
  return (seaNormalCache = nt);
}
export const waterBump = waterNormal;

let gunNormCache: THREE.Texture | null = null;
/** Shared micro-grain brushed metal/polymer tangent-space normal map for weapons and soldier armor. */
export function gunNormalMap(): THREE.Texture {
  if (gunNormCache) return gunNormCache;
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!, n = fbm(S, 3, 8), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, streak = Math.sin(y * 1.4) * 0.08;
    const v = clampByte(128 + (n[i] - 0.5 + streak) * 85), j = i << 2;
    d[j] = v; d[j + 1] = v; d[j + 2] = v; d[j + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const nt = heightToNormal(c, 1.1);
  nt.repeat.set(3, 3);
  return (gunNormCache = nt);
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
const ENV_MUL: Record<TexName, number> = {
  metal: 1.35, rust: 1.0, roof: 1.1, asphalt: 1.25, concrete: 0.95, brick: 0.72, wood: 0.65, plaster: 0.68, gravel: 0.6, dirt: 0.48, grass: 0.45,
};
/** Full PBR material (albedo + tangent-space normalMap + roughnessMap) cached per key to keep draw calls minimal. */
export function material(name: TexName, color = 0xffffff, roughness = 0.9, metalness = 0.02, emissive = 0) {
  const key = `${name}|${color}|${roughness}|${metalness}|${emissive}`; let m = matCache.get(key);
  if (!m) {
    const t = tex(name);
    const nScale = name === 'metal' || name === 'gravel' ? 0.92 : name === 'brick' ? 0.62 : 0.78;
    m = new THREE.MeshStandardMaterial({
      map: t,
      normalMap: t.userData.normal,
      normalScale: new THREE.Vector2(nScale, nScale),
      roughnessMap: t.userData.rough,
      color,
      roughness: Math.max(0.45, roughness),
      metalness,
      envMapIntensity: ENV_MUL[name] ?? 0.8,
    });
    if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = 1.6; }
    matCache.set(key, m);
  }
  return m;
}

/** Vertex-colored PBR material for static `Batch` merging: collapses all color variants of the same texture + quantized PBR finish into 1 draw call. */
export function materialBatched(name: TexName, roughness = 0.9, metalness = 0.02) {
  const rq = Math.round(Math.max(0.45, roughness) * 10) / 10;
  const mq = Math.round(metalness * 10) / 10;
  const key = `vc|${name}|${rq}|${mq}`;
  let m = matCache.get(key);
  if (!m) {
    const t = tex(name);
    const nScale = name === 'metal' || name === 'gravel' ? 0.92 : name === 'brick' ? 0.62 : 0.78;
    m = new THREE.MeshStandardMaterial({
      map: t,
      normalMap: t.userData.normal,
      normalScale: new THREE.Vector2(nScale, nScale),
      roughnessMap: t.userData.rough,
      color: 0xffffff,
      vertexColors: true,
      roughness: rq,
      metalness: mq,
      envMapIntensity: ENV_MUL[name] ?? 0.8,
    });
    matCache.set(key, m);
  }
  return m;
}
