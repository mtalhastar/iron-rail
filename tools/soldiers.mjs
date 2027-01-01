// node soldiers.mjs <src conv dir> <png dir> <out dir> <grips.json>   Builds guard GLBs, clips and first-person arms.
import { Document, NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer'; import { quantize, reorder, resample, prune, dedup } from '@gltf-transform/functions'; import sharp from 'sharp'; import fs from 'fs';
import { createRequire } from 'module'; const T = await import(createRequire('/Users/muhammadtalha/Desktop/code/iron-rail/x.js').resolve('three').replace('three.cjs', 'three.module.js'));
const [, , CONV, PNG, OUT, GRIPS] = process.argv; await MeshoptSimplifier.ready; await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const NAME = { 'Bip01': 'Hips', 'Bip01 Pelvis': 'Pelvis', 'Bip01 Spine': 'Spine0', 'Bip01 Spine1': 'Spine1', 'Bip01 Spine2': 'Spine2', 'Bip01 Neck': 'Neck', 'Bip01 Head': 'Head' };
for (const [a, b] of [['R', 'Right'], ['L', 'Left']]) for (const [c, d] of [['Clavicle', 'Shoulder'], ['UpperArm', 'Arm'], ['Forearm', 'ForeArm'], ['Hand', 'Hand'], ['Thigh', 'UpLeg'], ['Calf', 'Leg'], ['Foot', 'Foot'], ['Toe0', 'Toe']]) NAME[`Bip01 ${a} ${c}`] = b + d;
const TURN = new T.Matrix4().makeRotationY(Math.PI);

// ---------- textures
const noise = (() => { const p = new Float32Array(65536).map((_, i) => { let x = Math.imul(i ^ 0x5bd1e995, 0x1b873593); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return (x >>> 0) / 4294967296; }); const at = (x, y) => p[((y & 255) << 8) | (x & 255)];
  return (x, y) => { const X = Math.floor(x), Y = Math.floor(y), f = x - X, g = y - Y, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return (at(X, Y) * (1 - u) + at(X + 1, Y) * u) * (1 - v) + (at(X, Y + 1) * (1 - u) + at(X + 1, Y + 1) * u) * v; }; })();
const CAMO = { guard: [[82, 82, 56], [52, 58, 38], [90, 74, 52], [28, 30, 24]], sniper: [[74, 82, 48], [44, 56, 32], [84, 74, 48], [26, 30, 20]], officer: [[62, 66, 56], [44, 48, 42], [74, 74, 62], [28, 30, 28]] };
const camo = (pal, x, y) => { const w = noise(x / 90, y / 90) * 26, a = noise((x + w) / 34 + 9, y / 26), b = noise((x - w) / 26 + 40, y / 20 + 7), c = noise((x + w) / 20 + 80, y / 13 + 3); return c > 0.72 ? pal[3] : a > 0.6 ? pal[1] : b > 0.63 ? pal[2] : pal[0]; };
async function restyle(file, size, o) { // o: {pal, vest:[rects], patches:[rects], face}
  const img = sharp(`${PNG}/${file}.png`).removeAlpha().resize(size[0], size[1]), W = size[0], H = size[1], d = Buffer.from(await img.raw().toBuffer());
  for (const [x0, y0, x1, y1] of o.patches ?? []) { const X0 = x0 * W | 0, X1 = x1 * W | 0, Y0 = y0 * H | 0, Y1 = y1 * H | 0, h = (X1 - X0) * (x0 < .5 ? -1 : 1); for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) for (let k = 0; k < 3; k++) d[(y * W + x) * 3 + k] = d[(y * W + Math.max(0, Math.min(W - 1, x + h))) * 3 + k]; }
  const lum = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) lum[i] = d[i * 3] * .3 + d[i * 3 + 1] * .59 + d[i * 3 + 2] * .11;
  const R = W / 1024, sm = await sharp(lum, { raw: { width: W, height: H, channels: 1 } }).median(Math.max(3, Math.round(4 * R) * 2 + 1)).blur(2.2 * R).toColourspace('b-w').raw().toBuffer();
  const bl = await sharp(d, { raw: { width: W, height: H, channels: 3 } }).blur(3.5 * R).raw().toBuffer(), out = Buffer.alloc(W * H * 3), inR = (rs, u, v) => rs?.some(r => u > r[0] && v > r[1] && u < r[2] && v < r[3]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, r = d[i * 3], g = d[i * 3 + 1], b = d[i * 3 + 2], u = x / W, v = y / H, mx = Math.max(r, g, b), sat = mx ? (mx - Math.min(r, g, b)) / mx : 0, warm = r - b;
    let c; const skin = o.face ? v < o.face || (v > .6 && u < .16) || (v > .84 && u < .36) || (sat > .25 && warm > 15) : (sat > .36 && warm > 42 && !inR(o.vest, u, v)) || inR(o.skin, u, v);
    if (skin) c = [r * .93, g * .92, b * .92];
    else if (mx < 52 && !inR(o.glove, u, v)) c = [r * .8, g * .8, b * .78];
    else if (inR(o.glove, u, v)) { const k = (lum[i] / 105) ** 1.15; c = [38 * k, 39 * k, 38 * k]; }
    else if (inR(o.vest, u, v)) { const k = (.75 * lum[i] + .25 * sm[i]) / 125; c = [66 * k, 65 * k, 48 * k]; }
    else if (bl[i * 3] - bl[i * 3 + 2] > 17 && !o.face && !o.flat) { const k = (lum[i] / 160) ** 1.35; c = [58 * k, 47 * k, 37 * k]; } // boots
    else { const k = Math.min(1.5, .22 + .78 * (sm[i] * .86 + lum[i] * .14) / 112), p = camo(o.pal, x / R, y / R), wv = .96 + noise(x / R * 1.7, y / R * 1.7) * .08; c = [p[0] * k * wv, p[1] * k * wv, p[2] * k * wv]; }
    out[i * 3] = Math.min(255, c[0]); out[i * 3 + 1] = Math.min(255, c[1]); out[i * 3 + 2] = Math.min(255, c[2]);
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}
const px = (n, ...r) => r.map(q => q.map(v => v / n));
const SET = {
  a: { glb: 'm1', id: 'sm002', pal: CAMO.guard, body: { patches: px(420, [58, 218, 92, 270], [331, 222, 366, 270]), vest: px(420, [118, 45, 304, 300], [285, 0, 305, 170]), glove: px(420, [0, 362, 96, 420], [324, 362, 420, 420]) } },
  b: { glb: 'm3', id: 'sm004', pal: CAMO.guard, body: { patches: px(700, [92, 344, 154, 420], [546, 348, 606, 420], [385, 640, 412, 676]), vest: px(700, [186, 78, 515, 505], [488, 0, 516, 270], [112, 145, 190, 212], [515, 145, 590, 212]), glove: px(700, [0, 588, 152, 700], [548, 588, 700, 700]) } },
  sniper: { glb: 'm4', id: 'sm005', pal: CAMO.sniper, body: { patches: px(420, [58, 204, 94, 256], [328, 202, 366, 254]), vest: px(420, [110, 45, 304, 304], [285, 0, 310, 170]), glove: px(420, [0, 352, 96, 420], [324, 352, 420, 420]) } },
  officer: { glb: 'm2', id: 'sm024', pal: CAMO.officer, body: { patches: px(700, [88, 366, 150, 442], [550, 366, 610, 444], [274, 378, 326, 398], [336, 404, 366, 438], [372, 378, 432, 398]), skin: px(700, [0, 606, 160, 700], [540, 606, 700, 700]) }, head: { patches: px(500, [420, 280, 472, 306]) } },
};
async function atlas(s) {
  const has = n => fs.existsSync(`${PNG}/${s.id}_${n}_color.png`), parts = [['body', 0, 0, 1024, 1024], ['head', 1024, 0, 512, 512], ['helmet', 1536, 0, 512, 512], ['equipment', 1024, 512, 1024, 512]].filter(p => has(p[0]));
  const lay = async (f, w, h, k) => sharp({ create: { width: w, height: h, channels: 3, background: f === 'n' ? '#8080ff' : '#202020' } }).composite(await Promise.all(parts.map(async p => ({ left: p[1] * k, top: p[2] * k, input: await (f === 'c' ? restyle(`${s.id}_${p[0]}_color`, [p[3], p[4]], p[0] === 'body' ? { pal: s.pal, ...s.body } : p[0] === 'head' ? { pal: s.pal, face: s.id === 'sm024' ? .46 : 2, ...s.head }   : p[0] === 'helmet' ? { flat: 1, pal: s.pal, patches: px(500, [300, 270, 342, 300]) } : { pal: s.pal, vest: [[0, 0, 1, 1]] })
    : f === 'n' ? sharp(`${PNG}/${s.id}_${p[0]}_normal.png`).removeAlpha().resize(p[3] * k, p[4] * k).png().toBuffer() : rough(`${PNG}/${s.id}_${p[0]}_specular.png`, p[3] * k, p[4] * k, p[0])) })))).webp({ quality: f === 'c' ? 84 : 80 }).toBuffer();
  return { c: await lay('c', 2048, 1024, 1), n: await lay('n', 1024, 512, .5), r: await lay('r', 1024, 512, .5), parts };
}
async function rough(f, w, h, part) { const d = await sharp(f).removeAlpha().greyscale().resize(w, h).raw().toBuffer(), o = Buffer.alloc(w * h * 3); for (let i = 0; i < w * h; i++) { const r = (part === 'head' ? 168 : 232) - d[i] * (part === 'head' ? .35 : .5); o[i * 3] = 255; o[i * 3 + 1] = Math.max(70, r); o[i * 3 + 2] = 0; } return sharp(o, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer(); }

// ---------- skeleton + geometry
const ext = (a) => { const e = []; const n = a.getCount(), q = []; for (let i = 0; i < n; i++) e.push(a.getElement(i, q).slice()); return e; };
async function load(glb) {
  const doc = await io.read(`${CONV}/${glb}.glb`), root = doc.getRoot(), skin = root.listSkins()[0], nodes = new Map();
  const mk = (n, parent) => { const o = new T.Bone(); o.name = n.getName(); o.position.fromArray(n.getTranslation()); o.quaternion.fromArray(n.getRotation()); parent?.add(o); nodes.set(o.name, o); n.listChildren().forEach(c => mk(c, o)); return o; };
  const top = mk(root.listScenes()[0].listChildren()[0], null); top.updateMatrixWorld(true);
  const joints = skin.listJoints().map(j => j.getName()), ibm = ext(skin.getInverseBindMatrices()).map(m => new T.Matrix4().fromArray(m));
  const prims = root.listMeshes()[0].listPrimitives().map(p => ({ mat: p.getMaterial().getName().replace(/^sm\d+_/, ''), idx: [...p.getIndices().getArray()], pos: ext(p.getAttribute('POSITION')), nor: ext(p.getAttribute('NORMAL')), uv: ext(p.getAttribute('TEXCOORD_0')), j: ext(p.getAttribute('JOINTS_0')), w: ext(p.getAttribute('WEIGHTS_0')) }));
  return { top, nodes, joints, ibm, prims };
}
/** Bend fingers. curl: [index, middle, ring, little] radians per joint, thumb [a,b,c] */
function fingers(m, S, curl, thumb, sign) {
  for (let f = 1; f <= 4; f++) ['', '1', '2'].forEach((s, k) => { const b = m.nodes.get(`Bip01 ${S} Finger${f}${s}`); if (b) b.quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), sign * curl[f - 1] * [.9, 1.15, .8][k])); });
  ['', '1', '2'].forEach((s, k) => { const b = m.nodes.get(`Bip01 ${S} Finger0${s}`); if (b && thumb) b.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(...(k ? [0, 0, sign * thumb[k]] : [thumb[3] ?? 0, thumb[4] ?? 0, sign * thumb[0]])))); });
  m.top.updateMatrixWorld(true);
}
function skinned(m, p, extra = new T.Matrix4()) { // positions/normals in the current pose
  const M = m.joints.map((n, i) => new T.Matrix4().multiplyMatrices(m.nodes.get(n).matrixWorld, m.ibm[i]).premultiply(extra)), v = new T.Vector3(), a = new T.Vector3(), P = [], N = [];
  p.pos.forEach((q, i) => { a.set(0, 0, 0); const n = new T.Vector3(); let W = 0; for (let k = 0; k < 4; k++) { const w = p.w[i][k]; if (!w) continue; W += w; a.addScaledVector(v.fromArray(q).applyMatrix4(M[p.j[i][k]]), w); n.addScaledVector(v.fromArray(p.nor[i]).transformDirection(M[p.j[i][k]]), w); } P.push(a.clone().divideScalar(W || 1).toArray()); N.push(n.normalize().toArray()); });
  return { P, N };
}
const fold = n => { if (NAME[n]) return n; const m = /^Bip01 ([RL]) Finger/.exec(n); return m ? `Bip01 ${m[1]} Hand` : 'Bip01 Head'; };
function basis(m, S) { // hand frame measured from the finger roots
  const p = n => new T.Vector3().setFromMatrixPosition(m.nodes.get(`Bip01 ${S} ${n}`).matrixWorld), h = p('Hand'), f = p('Finger2').add(p('Finger3')).multiplyScalar(.5), dir = f.clone().sub(h).normalize(), side = p('Finger1').sub(p('Finger4')); side.addScaledVector(dir, -side.dot(dir)).normalize(); const palm = new T.Vector3().crossVectors(dir, side).multiplyScalar(S === 'R' ? -1 : 1);
  return { h, dir, side, palm, center: h.clone().lerp(f, .8).addScaledVector(palm, .022) };
}
const frame = (dir, side) => { const z = new T.Vector3().crossVectors(dir, side); return new T.Matrix4().makeBasis(dir, side, z); };
function simplify(g, target, err = .02) { const pos = new Float32Array(g.pos.flat()), at = new Float32Array(g.pos.length * 5); g.nor.forEach((n, i) => { at.set(n, i * 5); at[i * 5 + 3] = g.uv[i][0]; at[i * 5 + 4] = g.uv[i][1]; }); const [ix] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(g.idx), pos, 3, at, 5, [.25, .25, .25, 1.5, 1.5], null, target * 3, err, ['LockBorder'].slice(1)); return ix; }
function compact(g, ix) { const map = new Map(), o = { idx: [], pos: [], nor: [], uv: [], j: [], w: [] }; for (const i of ix) { let k = map.get(i); if (k === undefined) { k = map.size; map.set(i, k); for (const a of ['pos', 'nor', 'uv', 'j', 'w']) if (g[a]) o[a].push(g[a][i]); } o.idx.push(k); } return o; }
const acc = (doc, buf, type, A) => doc.createAccessor().setType(type).setArray(A).setBuffer(buf);
function primOf(doc, buf, g, mat, skin) { const p = doc.createPrimitive().setMaterial(mat).setIndices(acc(doc, buf, 'SCALAR', new Uint16Array(g.idx))).setAttribute('POSITION', acc(doc, buf, 'VEC3', new Float32Array(g.pos.flat()))).setAttribute('NORMAL', acc(doc, buf, 'VEC3', new Float32Array(g.nor.flat()))).setAttribute('TEXCOORD_0', acc(doc, buf, 'VEC2', new Float32Array(g.uv.flat()))); if (skin) p.setAttribute('JOINTS_0', acc(doc, buf, 'VEC4', new Uint8Array(g.j.flat()))).setAttribute('WEIGHTS_0', acc(doc, buf, 'VEC4', new Float32Array(g.w.flat()))); return p; }
const material = (doc, name, t) => { const tx = (n, b) => doc.createTexture(n).setMimeType('image/webp').setImage(b); doc.createExtension(EXTTextureWebP).setRequired(true); const m = doc.createMaterial(name).setBaseColorTexture(tx('c', t.c)).setNormalTexture(tx('n', t.n)).setMetallicFactor(0).setRoughnessFactor(1); if (t.r) m.setMetallicRoughnessTexture(tx('r', t.r)); return m; };
const finish = async (doc, file) => { await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), dedup(), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 13 })); doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE }); await io.write(file, doc); console.log(file.split('/').pop(), (fs.statSync(file).size / 1024 | 0) + ' KB'); };
fs.mkdirSync(OUT, { recursive: true });
// Finger poses: [index, middle, ring, little], thumb [root, mid, tip, twist, spread]
const POSE = { r_grip: ['R', [.22, .95, 1, 1.05], [.25, .35, .3, 0, 0]], r_fist: ['R', [.98, 1, 1.02, 1.05], [.45, .5, .5, 0, 0]], l_fore: ['L', [.55, .6, .62, .62], [.1, .15, .15, 0, 0]], l_pistol: ['L', [.75, .85, .9, .92], [.15, .2, .2, 0, 0]] };
const SIGN = Number(process.env.SIGN ?? 1);

const jobs = Object.entries(SET).map(async ([key, s]) => {
  const [t, m] = await Promise.all([atlas(s), load(s.glb)]); if (process.env.TEX) { await sharp(t.c).png().toFile(`${process.env.TEX}/atlas_${key}.png`); }
  fingers(m, 'R', ...POSE.r_grip.slice(1), SIGN); fingers(m, 'L', ...POSE.l_fore.slice(1), SIGN);
  const names = Object.keys(NAME).filter(n => m.joints.includes(n) || n === 'Bip01'), g = { idx: [], pos: [], nor: [], uv: [], j: [], w: [] };
  for (const p of m.prims) { const q = t.parts.find(x => x[0] === p.mat); if (!q) continue; const { P, N } = skinned(m, p, TURN), b = g.pos.length; g.idx.push(...p.idx.map(i => i + b)); g.pos.push(...P); g.nor.push(...N);
    g.uv.push(...p.uv.map(([u, v]) => [(q[1] + Math.min(.999, Math.max(.001, u)) * q[3]) / 2048, (q[2] + Math.min(.999, Math.max(.001, v)) * q[4]) / 1024]));
    p.j.forEach((js, i) => { const acc = new Map(); js.forEach((j, k) => { const w = p.w[i][k]; if (w > 0) { const n = names.indexOf(fold(m.joints[j])); acc.set(n, (acc.get(n) ?? 0) + w); } }); const e = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4), S = e.reduce((a, x) => a + x[1], 0); while (e.length < 4) e.push([0, 0]); g.j.push(e.map(x => x[0])); g.w.push(e.map(x => x[1] / S)); }); }
  const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene(), root = doc.createNode('Root').setRotation([0, 1, 0, 0]); scene.addChild(root);
  const made = new Map(); const mk = (o, parent) => { let n = parent; if (names.includes(o.name)) { n = doc.createNode(NAME[o.name]).setTranslation(o.position.toArray()).setRotation(o.quaternion.toArray()); parent.addChild(n); made.set(o.name, n); } o.children.forEach(c => mk(c, n)); }; mk(m.nodes.get('Bip01'), root);
  const inv = names.flatMap(n => new T.Matrix4().multiplyMatrices(TURN, m.nodes.get(n).matrixWorld).invert().toArray()), skin = doc.createSkin().setSkeleton(root).setInverseBindMatrices(acc(doc, buf, 'MAT4', new Float32Array(inv))); names.forEach(n => skin.addJoint(made.get(n)));
  const mat = material(doc, 'uniform', t), counts = [];
  for (const [n, tris, e] of [['body', 8200, .01], ['far', 3400, .012]]) { const c = compact(g, simplify(g, tris, e)); counts.push(c.idx.length / 3); scene.addChild(doc.createNode(n).setMesh(doc.createMesh(n).addPrimitive(primOf(doc, buf, c, mat, true))).setSkin(skin)); }
  console.log(key, 'src tris', g.idx.length / 3, '->', counts); await finish(doc, `${OUT}/soldier_${key}.glb`);
});

jobs.push((async () => { // clips
  const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene(), root = doc.createNode('Root'); scene.addChild(root); const nodes = {}; for (const n of Object.values(NAME)) root.addChild(nodes[n] = doc.createNode(n));
  const CL = { idle: ['m_idle_neutral_01', 0, 11.6, 12], look: ['m_idle_look_around_01', 0, 9, 15], breathe: ['m_idle_breathe_01', 0, 9, 12], walk: ['m_walk_neutral', 0, 9, 30], stroll: ['m_walk_slow_01', 0, 9, 30], run: ['m_run_neutral', 0, 9, 30], hurt: ['m_run_injured', 0, 9, 30], crouch: ['m_crouch_idle', 0, 9, 10], talk: ['m_gestic_talk_neutral_01', 2, 14, 15] };
  for (const [name, [file, a, b, fps]] of Object.entries(CL)) {
    const src = await io.read(`${CONV}/a_${file}.glb`), an = src.getRoot().listAnimations()[0], out = doc.createAnimation(name); let end = 0;
    for (const s of an.listSamplers()) end = Math.max(end, s.getInput().getMax([])[0]); const t1 = Math.min(b, end), n = Math.max(2, Math.round((t1 - a) * fps) + 1), T0 = new Float32Array(n).map((_, i) => i / (n - 1) * (t1 - a)), inp = acc(doc, buf, 'SCALAR', T0); let speed = 0;
    for (const c of an.listChannels()) { const bone = NAME[c.getTargetNode().getName()], path = c.getTargetPath(); if (!bone || path === 'scale' || (path === 'translation' && bone !== 'Hips')) continue;
      const I = c.getSampler().getInput().getArray(), O = ext(c.getSampler().getOutput()), at = t => { let k = 0; while (k < I.length - 2 && I[k + 1] < t) k++; const f = I.length < 2 ? 0 : Math.min(1, Math.max(0, (t - I[k]) / (I[k + 1] - I[k]))), A = O[k], B = O[Math.min(O.length - 1, k + 1)]; return path === 'rotation' ? new T.Quaternion(...A).slerp(new T.Quaternion(...B), f).toArray() : A.map((x, i) => x + (B[i] - x) * f); };
      let V = [...T0].map(t => at(t + a)); if (path === 'translation') { const d = [V[n - 1][0] - V[0][0], V[n - 1][2] - V[0][2]]; speed = Math.hypot(...d) / T0[n - 1]; const mx = V.reduce((q, v) => q + v[0], 0) / n, mz = V.reduce((q, v) => q + v[2], 0) / n; V = V.map((v, i) => { const f = i / (n - 1); return speed > .3 ? [v[0] - d[0] * f - V[0][0], v[1], v[2] - d[1] * f - V[0][2]] : [v[0] - mx, v[1], v[2] - mz]; }); }
      else for (let i = 1; i < V.length; i++) if (V[i].reduce((q, x, k) => q + x * V[i - 1][k], 0) < 0) V[i] = V[i].map(x => -x);
      out.addSampler; const sm = doc.createAnimationSampler().setInput(inp).setOutput(acc(doc, buf, path === 'rotation' ? 'VEC4' : 'VEC3', new Float32Array(V.flat()))).setInterpolation('LINEAR'); out.addSampler(sm).addChannel(doc.createAnimationChannel().setTargetNode(nodes[bone]).setTargetPath(path).setSampler(sm)); }
    console.log('clip', name, (t1 - a).toFixed(2) + 's', 'speed', speed.toFixed(2));
  }
  await doc.transform(resample()); await finish(doc, `${OUT}/soldier_clips.glb`);
})());

jobs.push((async () => { // first-person arms + grip frames in gun space (-Z forward, palm at the origin)
  const tex = async (f, k) => { const src = k === 'c' ? await restyle('sm002_body_color', [2048, 2048], { pal: CAMO.guard, ...SET.a.body }) : k === 'r' ? await rough(`${PNG}/sm002_body_specular.png`, 2048, 2048, 'body') : fs.readFileSync(`${PNG}/sm002_body_normal.png`); const cut = x => sharp(src).removeAlpha().extract({ left: x, top: 1024, width: 512, height: 1024 }).png().toBuffer(); let o = sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#000' } }).composite([{ input: await cut(0), left: 0, top: 0 }, { input: await cut(1536), left: 512, top: 0 }]); if (k !== 'c') o = sharp(await o.png().toBuffer()).resize(k === 'r' ? 512 : 1024); return o.webp({ quality: 86 }).toBuffer(); };
  const [c, n, r] = await Promise.all(['c', 'n', 'r'].map(k => tex('', k))), doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene(), mat = material(doc, 'arms', { c, n, r }), grips = {}; if (process.env.TEX) await sharp(c).png().toFile(`${process.env.TEX}/atlas_arms.png`);
  const V = (...a) => new T.Vector3(...a).normalize();
  const G = { r_grip: [V(-.12, -.22, -1), V(0, 1, -.22), [.2, -.2, .42]], r_fist: [V(-.75, -.1, -.65), V(.12, .5, -.85), [.2, -.24, .4]], l_fore: [V(.8, .3, -.5), V(.45, .1, -.9), [-.24, -.26, .3]], l_pistol: [V(.55, .05, -.8), V(-.05, 1, .1), [-.25, -.24, .3]] };
  for (const [k, [S, curl, th]] of Object.entries(POSE)) {
    const m = await load('m1'); fingers(m, S, curl, th, SIGN); const b = basis(m, S), hand = m.nodes.get(`Bip01 ${S} Hand`), fore = m.nodes.get(`Bip01 ${S} Forearm`), up = m.nodes.get(`Bip01 ${S} UpperArm`);
    const dir = G[k][0].clone(), side = G[k][1].clone().addScaledVector(dir, -G[k][1].dot(dir)).normalize(), want = frame(dir, side), R = want.clone().multiply(frame(b.dir, b.side).invert()); // rest world -> gun space rotation of the hand
    const qH = new T.Quaternion().setFromRotationMatrix(R).multiply(hand.getWorldQuaternion(new T.Quaternion())), off = b.h.clone().sub(b.center).applyMatrix4(R);
    grips[k] = { q: qH.toArray().map(x => +x.toFixed(5)), wrist: off.toArray().map(x => +x.toFixed(4)) };
    // aim forearm and upper arm at the elbow, twisted as little as possible away from the hand
    const wrist = off.clone(), el = new T.Vector3(...G[k][2]), toW = wrist.clone().sub(el).normalize(), lf = new T.Vector3().setFromMatrixPosition(hand.matrixWorld).distanceTo(new T.Vector3().setFromMatrixPosition(fore.matrixWorld)), lu = new T.Vector3().setFromMatrixPosition(fore.matrixWorld).distanceTo(new T.Vector3().setFromMatrixPosition(up.matrixWorld));
    const relF = hand.quaternion.clone(), qF = qH.clone().multiply(relF.invert()), cur = new T.Vector3(1, 0, 0).applyQuaternion(qF); qF.premultiply(new T.Quaternion().setFromUnitVectors(cur, toW)); const pF = wrist.clone().addScaledVector(toW, -lf), toU = toW.clone().multiplyScalar(.8).add(new T.Vector3(0, .1, -.35)).normalize(), qU = qF.clone().premultiply(new T.Quaternion().setFromUnitVectors(toW, toU)), pU = pF.clone().addScaledVector(toU, -lu);
    const one = new T.Vector3(1, 1, 1); up.matrixWorld.compose(pU, qU, one); fore.matrixWorld.compose(pF, qF, one); const hw = new T.Matrix4().compose(wrist, qH, one); hand.matrixWorld.copy(hw); const upd = o => o.children.forEach(ch => { if (/Finger/.test(ch.name)) { ch.updateMatrix(); ch.matrixWorld.multiplyMatrices(o.matrixWorld, ch.matrix); upd(ch); } }); upd(hand);
    const p = m.prims.find(x => x.mat === 'body'), ok = new Set(m.joints.map((n, i) => [n, i]).filter(([n]) => n.startsWith(`Bip01 ${S} `) && /UpperArm|Forearm|Hand|Finger/.test(n)).map(x => x[1])); const good = p.j.map((js, i) => js.reduce((a, j, q) => a + (ok.has(j) ? p.w[i][q] : 0), 0) > .98), { P, N } = skinned(m, p), ix = []; for (let i = 0; i < p.idx.length; i += 3) if (good[p.idx[i]] && good[p.idx[i + 1]] && good[p.idx[i + 2]]) ix.push(p.idx[i], p.idx[i + 1], p.idx[i + 2]);
    let bad = 0; const uv = p.uv.map(([u, v], i) => { if (good[i] && (v < .5 || (u > .25 && u < .75))) bad++; return [u < .5 ? u * 2 : .5 + (u - .75) * 2, (v - .5) * 2]; }); const g = compact({ pos: P, nor: N, uv }, ix); console.log('arm', k, 'tris', ix.length / 3, 'uv outside', bad, 'forearm', lf.toFixed(3)); delete g.j; delete g.w;
    scene.addChild(doc.createNode(k).setMesh(doc.createMesh(k).addPrimitive(primOf(doc, buf, g, mat, false))));
  }
  fs.writeFileSync(GRIPS, JSON.stringify(grips, null, 1) + '\n'); await finish(doc, `${OUT}/arms.glb`);
})());
await Promise.all(jobs);
