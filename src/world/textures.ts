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
  const nt = heightToNormal(b, normalStrength * 0.55);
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
/** Photo-scanned replacements (public/textures, colour-matched to the painted versions). Real-world size of one tile in metres. */
const SCANS: Record<TexName, number> = { concrete: 3, gravel: 2.4, asphalt: 5, metal: 3.4, steel: 1.7, rust: 2, brick: 1.7, wood: 1.9, dirt: 3, plaster: 3.2, grass: 3.6, roof: 3, bark: 1 };
const scans: Partial<Record<TexName, [HTMLImageElement, HTMLImageElement]>> = {};
/** Fetch the scans before the level is built; anything that fails keeps its painted texture. */
export async function loadScans() {
  const img = (u: string) => new THREE.ImageLoader().loadAsync(u);
  await Promise.all((Object.keys(SCANS) as TexName[]).map(async n => { try { scans[n] = await Promise.all([img(`/textures/${n}.webp`), img(`/textures/${n}_nr.webp`)]); } catch { /* painted fallback */ } }));
}
/** `_nr` files pack normal XY in red/green and roughness in blue; split them into the two maps three expects. */
function fromScan(name: TexName): THREE.Texture | undefined {
  const s = scans[name]; if (!s) return;
  const wrap = (t: THREE.Texture) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso; t.needsUpdate = true; return t; };
  const S = s[1].width, mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; }, a = mk(), b = mk();
  const ag = a.getContext('2d', { willReadFrequently: true })!, bg = b.getContext('2d')!; ag.drawImage(s[1], 0, 0);
  const ni = ag.getImageData(0, 0, S, S), ri = bg.createImageData(S, S), n = ni.data, r = ri.data;
  for (let i = 0; i < n.length; i += 4) {
    const x = n[i] / 127.5 - 1, y = n[i + 1] / 127.5 - 1;
    r[i] = r[i + 1] = r[i + 2] = n[i + 2]; r[i + 3] = 255; n[i + 2] = 127.5 + 127.5 * Math.sqrt(Math.max(0, 1 - x * x - y * y));
  }
  ag.putImageData(ni, 0, 0); bg.putImageData(ri, 0, 0);
  const t = wrap(new THREE.Texture(s[0])); t.colorSpace = THREE.SRGBColorSpace;
  t.userData.normal = wrap(new THREE.CanvasTexture(a)); t.userData.rough = wrap(new THREE.CanvasTexture(b)); t.userData.meters = SCANS[name]; t.userData.scan = true;
  return t;
}
export type TexName = 'steel' | 'bark' | 'concrete' | 'gravel' | 'asphalt' | 'metal' | 'rust' | 'brick' | 'wood' | 'dirt' | 'plaster' | 'grass' | 'roof';
export function tex(name: TexName): THREE.Texture {
  if (cache[name]) return cache[name];
  const scan = fromScan(name); if (scan) return (cache[name] = scan);
  if (name === 'steel') return tex('metal');
  if (name === 'bark') return tex('wood');
  const S = 512;
  const lines = (g: CanvasRenderingContext2D, bump: CanvasRenderingContext2D, size: number, step: number, vertical: boolean, w: number, col: string, bc = '#000') => {
    for (let p = 0; p < size; p += step) { for (const [ctx, c] of [[g, col], [bump, bc]] as const) { ctx.fillStyle = c; vertical ? ctx.fillRect(p, 0, w, size) : ctx.fillRect(0, p, size, w); } }
  };
  const P: Record<Exclude<TexName, 'steel' | 'bark'>, [Painter, number, number, [number, number], boolean?]> = {
    concrete: [(g, n, s, b) => {
      noisePaint([136, 134, 128], 62, 0.95)(g, n, s, b);
      // Fine mineral grit speckle for crisp close-up sharpness
      for (let i = 0; i < 2400; i++) {
        const x = rnd() * s, y = rnd() * s, v = (92 + rnd() * 76) | 0;
        g.fillStyle = `rgba(${v},${v},${v - 2},0.35)`; g.fillRect(x, y, 1.5, 1.5);
      }
      // Architectural precast panel joints + tie-rod bolt recesses + rain streaks
      g.fillStyle = 'rgba(18,18,16,0.45)'; g.fillRect(0, 0, s, 3); g.fillRect(0, 0, 3, s); g.fillRect(0, s >> 1, s, 2); g.fillRect(s >> 1, 0, 2, s);
      b.fillStyle = '#080808'; b.fillRect(0, 0, s, 3); b.fillRect(0, 0, 3, s); b.fillRect(0, s >> 1, s, 2); b.fillRect(s >> 1, 0, 2, s);
      for (const tx of [s * 0.25, s * 0.75]) for (const ty of [s * 0.25, s * 0.75]) {
        g.fillStyle = 'rgba(22,22,20,0.65)'; g.beginPath(); g.arc(tx, ty, 3.5, 0, 6.3); g.fill();
        b.fillStyle = '#000'; b.beginPath(); b.arc(tx, ty, 4, 0, 6.3); b.fill();
        const sg = g.createLinearGradient(0, ty, 0, ty + 44);
        sg.addColorStop(0, 'rgba(32,30,26,0.22)'); sg.addColorStop(1, 'rgba(32,30,26,0)');
        g.fillStyle = sg; g.fillRect(tx - 3, ty, 6, 44);
      }
      g.strokeStyle = 'rgba(26,24,22,0.48)'; g.lineWidth = 1.2;
      for (let i = 0; i < 6; i++) { g.beginPath(); let x = rnd() * s, y = rnd() * s; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 44; y += (rnd() - 0.2) * 34; g.lineTo(x, y); } g.stroke(); }
    }, 3, 2.5, [0.74, 0.96], false],
    gravel: [(g, n, s, b) => {
      noisePaint([106, 100, 92], 58, 0.4)(g, n, s, b);
      for (let i = 0; i < 6500; i++) {
        const x = rnd() * s, y = rnd() * s, d = 1.4 + rnd() * 2.9, v = (70 + rnd() * 92) | 0, h = Math.min(255, v + 60), a = rnd() * 3.14;
        g.fillStyle = 'rgba(30,27,24,0.4)'; g.beginPath(); g.ellipse(x + 0.8, y + 1, d, d * 0.75, a, 0, 6.3); g.fill();
        g.fillStyle = `rgb(${v},${v - 4},${v - 11})`; g.beginPath(); g.ellipse(x, y, d, d * 0.72, a, 0, 6.3); g.fill();
        b.fillStyle = `rgb(${h},${h},${h})`; b.beginPath(); b.ellipse(x, y, d, d * 0.72, a, 0, 6.3); b.fill();
      }
    }, 3.5, 3.0, [0.82, 0.99]],
    asphalt: [(g, n, s, b) => {
      noisePaint([44, 45, 48], 32, 0.72)(g, n, s, b);
      for (let i = 0; i < 2800; i++) { const v = (58 + rnd() * 82) | 0; g.fillStyle = `rgba(${v},${v},${v},0.48)`; g.fillRect(rnd() * s, rnd() * s, 1.6, 1.6); }
      g.strokeStyle = 'rgba(16,16,18,0.55)'; g.lineWidth = 1.3;
      for (let i = 0; i < 5; i++) { g.beginPath(); let x = rnd() * s, y = rnd() * s; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * 56; y += (rnd() - 0.5) * 56; g.lineTo(x, y); } g.stroke(); }
    }, 3.5, 1.85, [0.58, 0.92], true],
    metal: [(g, n, s, b) => {
      // Crisp industrial corrugated steel with sharp trapezoidal ribs, horizontal weld seams, rivets & weathered grime
      noisePaint([122, 126, 130], 34, 0.42)(g, n, s, b);
      const step = 32;
      for (let p = 0; p < s; p += step) {
        // Soft trapezoid rib: gradients instead of 2 px lines, which shimmered into moire at distance
        const cg = g.createLinearGradient(p, 0, p + step, 0), bg = b.createLinearGradient(p, 0, p + step, 0);
        cg.addColorStop(0, 'rgba(255,255,255,0.10)'); cg.addColorStop(0.4, 'rgba(255,255,255,0.05)'); cg.addColorStop(0.55, 'rgba(0,0,0,0.2)'); cg.addColorStop(0.85, 'rgba(0,0,0,0.12)'); cg.addColorStop(1, 'rgba(255,255,255,0.08)');
        bg.addColorStop(0, '#d8d8d8'); bg.addColorStop(0.4, '#d8d8d8'); bg.addColorStop(0.56, '#404040'); bg.addColorStop(0.84, '#404040'); bg.addColorStop(1, '#d8d8d8');
        g.fillStyle = cg; g.fillRect(p, 0, step, s); b.fillStyle = bg; b.fillRect(p, 0, step, s);
      }
      // Horizontal panel seam + bolt rivets + subtle rust/grime streaks
      for (const sy of [0, s >> 1]) {
        g.fillStyle = 'rgba(14,16,18,0.45)'; g.fillRect(0, sy, s, 3);
        b.fillStyle = '#080808'; b.fillRect(0, sy, s, 3);
        for (let rx = 8; rx < s; rx += 32) {
          g.fillStyle = 'rgba(20,22,24,0.55)'; g.fillRect(rx, sy + 6, 3, 3);
          b.fillStyle = '#ffffff'; b.fillRect(rx, sy + 6, 3, 3);
        }
      }
      for (let i = 0; i < 65; i++) {
        const x = rnd() * s, y = rnd() * s, h = 16 + rnd() * 54;
        const sg = g.createLinearGradient(0, y, 0, y + h);
        sg.addColorStop(0, 'rgba(38,24,14,0.22)'); sg.addColorStop(1, 'rgba(38,24,14,0)');
        g.fillStyle = sg; g.fillRect(x, y, 2 + rnd() * 5, h);
      }
    }, 2, 2.8, [0.58, 0.88]],
    rust: [(g, n, s, b) => {
      noisePaint([112, 62, 34], 84, 0.45)(g, n, s, b);
      for (let i = 0; i < 320; i++) {
        // Flaked paint: small irregular chips and run-down streaks
        const x = rnd() * s, y = rnd() * s, r = 1 + rnd() * 4;
        g.fillStyle = `rgba(${(48 + rnd() * 64) | 0},${(20 + rnd() * 24) | 0},10,0.3)`;
        g.beginPath(); for (let k = 0; k < 7; k++) g.lineTo(x + Math.cos(k * 0.9) * r * (0.5 + rnd()), y + Math.sin(k * 0.9) * r * (0.5 + rnd())); g.fill();
        if (i % 4 === 0) g.fillRect(x, y, 1 + rnd() * 2, 10 + rnd() * 50);
      }
    }, 2, 2.9, [0.62, 0.96]],
    brick: [(g, n, s, b) => {
      noisePaint([132, 70, 56], 54)(g, n, s, b);
      const bh = 32, bw = 64;
      for (let y = 0; y < s; y += bh) {
        const off = (y / bh) % 2 ? bw / 2 : 0;
        for (let x = -bw; x < s + bw; x += bw) {
          const v = (rnd() - 0.5) * 48;
          g.fillStyle = `rgba(${v > 0 ? 220 : 0},${v > 0 ? 150 : 0},${v > 0 ? 120 : 0},${Math.abs(v) / 185})`;
          g.fillRect(x + off + 2, y + 2, bw - 4, bh - 4);
          // Crisp recessed weathered gray mortar (never cartoony bright white)
          g.strokeStyle = '#6f6a60'; g.lineWidth = 3.2; g.strokeRect(x + off, y, bw, bh);
          b.strokeStyle = '#040404'; b.lineWidth = 4.5; b.strokeRect(x + off, y, bw, bh);
        }
      }
      for (let i = 0; i < 1600; i++) { g.fillStyle = 'rgba(20,14,10,0.18)'; g.fillRect(rnd() * s, rnd() * s, 2, 1.5); }
    }, 2.4, 2.5, [0.85, 0.99]],
    wood: [(g, n, s, b) => {
      noisePaint([122, 86, 52], 46)(g, n, s, b);
      for (let y = 0; y < s; y += 64) {
        g.fillStyle = 'rgba(18,10,4,0.62)'; g.fillRect(0, y, s, 3); b.fillStyle = '#000'; b.fillRect(0, y, s, 4);
        g.fillStyle = 'rgba(255,220,180,0.08)'; g.fillRect(0, y + 3, s, 2);
        for (let i = 0; i < 56; i++) {
          g.fillStyle = `rgba(48,26,10,${0.12 + rnd() * 0.22})`; g.fillRect(0, y + 4 + rnd() * 58, s, 1.2);
          b.fillStyle = `rgba(80,80,80,0.28)`; b.fillRect(0, y + 4 + rnd() * 58, s, 1);
        }
        // Plank end joint + nail heads
        const jx = ((y * 3 + 110) % (s - 64)) + 32;
        g.fillStyle = 'rgba(16,8,4,0.55)'; g.fillRect(jx, y, 2, 64);
        b.fillStyle = '#000'; b.fillRect(jx, y, 3, 64);
        for (const ny of [y + 14, y + 50]) {
          g.fillStyle = 'rgba(24,22,20,0.7)'; g.fillRect(jx - 8, ny, 3, 3); g.fillRect(jx + 6, ny, 3, 3);
        }
      }
    }, 2, 2.5, [0.68, 0.95]],
    dirt: [(g, n, s, b) => noisePaint([90, 72, 52], 78, 1.1)(g, n, s, b), 6, 2.4, [0.86, 1.0]],
    plaster: [(g, n, s, b) => {
      noisePaint([174, 166, 150], 34, 0.55)(g, n, s, b);
      for (let i = 0; i < 55; i++) { g.fillStyle = `rgba(68,58,46,${rnd() * 0.16})`; g.fillRect(rnd() * s, rnd() * s, 18 + rnd() * 58, 2 + rnd() * 7); }
    }, 3, 1.65, [0.78, 0.97]],
    grass: [(g, n, s, b) => {
      noisePaint([64, 78, 42], 68, 1.2)(g, n, s, b);
      for (let i = 0; i < 3600; i++) { const v = (rnd() * 48) | 0; g.fillStyle = `rgba(${46 + v},${74 + v},28,0.52)`; g.fillRect(rnd() * s, rnd() * s, 1.2, 3 + rnd() * 3.5); }
    }, 7, 2.1, [0.84, 1.0]],
    roof: [(g, n, s, b) => { noisePaint([84, 88, 92], 32, 0.5)(g, n, s, b); lines(g, b, s, 24, true, 3, 'rgba(0,0,0,0.42)', '#000'); }, 2.6, 2.3, [0.58, 0.86]],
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
  steel: 0.72, bark: 0.4, metal: 0.72, rust: 0.58, roof: 0.68, asphalt: 0.82, concrete: 0.62, brick: 0.52, wood: 0.52, plaster: 0.54, gravel: 0.48, dirt: 0.42, grass: 0.4,
};
/** Full PBR material (albedo + tangent-space normalMap + roughnessMap) cached per key to keep draw calls minimal. */
export function material(name: TexName, color = 0xffffff, roughness = 0.9, metalness = 0.02, emissive = 0) {
  const key = `${name}|${color}|${roughness}|${metalness}|${emissive}`; let m = matCache.get(key);
  if (!m) {
    const t = tex(name);
    const nScale = name === 'metal' || name === 'gravel' ? 1.05 : name === 'brick' || name === 'concrete' || name === 'wood' ? 0.88 : 0.78;
    m = new THREE.MeshStandardMaterial({
      map: t,
      normalMap: t.userData.normal,
      normalScale: new THREE.Vector2(nScale, nScale),
      roughnessMap: t.userData.rough,
      color,
      roughness: Math.max(0.45, roughness),
      metalness,
      envMapIntensity: ENV_MUL[name] ?? 0.62,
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
    const nScale = name === 'metal' || name === 'gravel' ? 1.05 : name === 'brick' || name === 'concrete' || name === 'wood' ? 0.88 : 0.78;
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
