import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RAPIER } from '../core/physics';
import { isTouch } from '../core/render';
import { tex } from './textures';

/** Real vegetation and stones: conifers built from photo-scanned bough cards, plus scanned shrubs and mossy rocks.
 *  Everything is instanced (one draw per variant). `props.ts` keeps simple shapes as a fallback when files fail to load. */
export const natureAssets: { fir?: THREE.Texture; pine?: THREE.Texture; rocks?: GLTF; shrubs?: GLTF } = {};
export interface NatureItem { t: 'tree' | 'bush' | 'rock'; x: number; z: number; w?: number; rot?: number; }

const wind = { value: 0 }, UP = new THREE.Vector3(0, 1, 0);
const rng = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** Alpha-tested foliage: soft outward normals on both faces, wind sway, and mip-aware alpha so distant needles do not vanish. */
function foliage(mat: THREE.MeshStandardMaterial, sway: number, size: number) {
  mat.side = THREE.DoubleSide; mat.alphaTest = 0.4; mat.transparent = false;
  mat.onBeforeCompile = s => {
    s.uniforms.uTime = wind;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 wp = instanceMatrix[3].xz;
          float wk = ${sway.toFixed(3)} * ( 0.25 + length( position.xz ) ) * smoothstep( 0.0, 3.0, position.y );
          transformed.x += wk * ( sin( uTime * 1.1 + wp.x * 0.3 + position.y * 0.6 ) + 0.35 * sin( uTime * 3.7 + position.z * 2.0 + wp.y ) );
          transformed.y += wk * 0.5 * sin( uTime * 1.9 + position.x * 1.3 + wp.x );
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <alphatest_fragment>', `vec2 fUv = vMapUv * ${size.toFixed(1)};
        float fLod = 0.5 * log2( max( dot( dFdx( fUv ), dFdx( fUv ) ), dot( dFdy( fUv ), dFdy( fUv ) ) ) );
        diffuseColor.a *= 1.0 + max( 0.0, fLod ) * 0.45;
        #include <alphatest_fragment>`)
      .replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
  };
  mat.customProgramCacheKey = () => `foliage${sway}${size}`;
  return mat;
}

/** One conifer in metres, trunk at the origin. `fir` = full skirt of drooping boughs, `pine` = bare trunk with a clumped crown. */
function conifer(kind: 'fir' | 'pine', seed: number, lite: boolean): { trunk: THREE.BufferGeometry; leaves: THREE.BufferGeometry; h: number } {
  const r = rng(seed), H = kind === 'fir' ? 9.5 + r() * 2 : 10.5 + r() * 2, R = 0.115 + r() * 0.035, bend = (r() - 0.5) * 0.5;
  const axis = (y: number, out: THREE.Vector3) => { const k = y / H; return out.set(Math.sin(k * 2.2) * bend, y, Math.sin(k * 3.1 + seed) * bend * 0.6); };
  const c0 = new THREE.Vector3();
  const trunk = new THREE.CylinderGeometry(1, 1, H, lite ? 6 : 10, lite ? 4 : 10, true), tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i) + H / 2, k = y / H, a = Math.atan2(tp.getZ(i), tp.getX(i));
    const flare = Math.exp(-y * 3) * (0.6 + 0.3 * Math.sin(a * 5 + seed)), rad = R * Math.max(0, 1 - k) ** 0.85 + 0.012 + R * flare;
    axis(y, c0); tp.setXYZ(i, c0.x + Math.cos(a) * rad, y - 0.08, c0.z + Math.sin(a) * rad);
  }
  const tuv = trunk.attributes.uv; for (let i = 0; i < tuv.count; i++) tuv.setXY(i, tuv.getX(i) * 2, tuv.getY(i) * H / 1.1);
  trunk.computeVertexNormals();

  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const d = new THREE.Vector3(), side = new THREE.Vector3(), nrm = new THREE.Vector3(), base = new THREE.Vector3(), p = new THREE.Vector3(), dir = new THREE.Vector3();
  const card = (at: THREE.Vector3, out: THREE.Vector3, len: number, wid: number, roll: number, sag: number, cell: number, shade: number, segs: number) => {
    // Bent strip: starts at the trunk, follows `out`, tips sag under their own weight
    const b0 = pos.length / 3, u0 = (cell % 2) * 0.5, v0 = (cell >> 1) * 0.5;
    d.copy(out).normalize(); side.crossVectors(UP, d); if (side.lengthSq() < 0.01) side.set(1, 0, 0); side.normalize().applyAxisAngle(d, roll);
    p.copy(at); dir.copy(d);
    for (let s = 0; s <= segs; s++) {
      const k = s / segs;
      for (const e of [-1, 1]) {
        const x = p.x + side.x * e * wid / 2, y = p.y + side.y * e * wid / 2, z = p.z + side.z * e * wid / 2;
        pos.push(x, y, z); uv.push(u0 + (e + 1) * 0.25, v0 + 0.012 + k * 0.476);
        axis(y, c0); nrm.set(x - c0.x, 0, z - c0.z).normalize().multiplyScalar(0.85); nrm.y = 0.55 + k * 0.25; nrm.normalize(); nor.push(nrm.x, nrm.y, nrm.z);
        const ao = shade * (0.42 + 0.58 * k); col.push(ao, ao, ao);
      }
      if (s) { const q = b0 + s * 2; idx.push(q - 2, q - 1, q, q - 1, q + 1, q); }
      p.addScaledVector(dir, len / segs); dir.y -= sag / segs; dir.normalize();
    }
  };
  const lo = kind === 'fir' ? 0.09 : 0.42, step = (kind === 'fir' ? 0.4 : 0.5) * (lite ? 1.5 : 1);
  let ring = r() * 6;
  for (let y = H * lo; y < H - 0.7; y += step * (0.8 + r() * 0.4)) {
    const k = (y / H - lo) / (1 - lo), n = kind === 'fir' ? (k < 0.6 ? 6 : 5) : 4;
    const span = kind === 'fir' ? 2.75 * (1 - k) ** 0.8 + 0.45 : (1.35 + 1.5 * Math.sin(Math.min(1, k * 1.25) * Math.PI * 0.8)) * (1 - k * 0.45);
    ring += 2.4;
    for (let i = 0; i < n; i++) {
      if (r() < (kind === 'fir' ? 0.06 : 0.16)) continue;
      const a = ring + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.5, len = span * (0.78 + r() * 0.42);
      const lift = kind === 'fir' ? -0.3 + k * 0.85 + (r() - 0.5) * 0.18 : 0.1 + k * 0.7 + (r() - 0.5) * 0.4;
      axis(y + (r() - 0.5) * step, base); d.set(Math.cos(a), lift, Math.sin(a)); const out = d.clone();
      const roll = (r() - 0.5) * 0.5, sh = 0.72 + 0.28 * k + (r() - 0.5) * 0.12, cell = (r() * 4) | 0;
      card(base, out, len, len * 1.12, roll + 0.5, kind === 'fir' ? 0.35 : -0.15, cell, sh, lite ? 1 : 2);
      card(base, out, len * 0.95, len * 1.05, roll - 0.75, kind === 'fir' ? 0.45 : -0.1, (cell + 1) % 4, sh * 0.92, lite ? 1 : 2);
    }
  }
  // Leader: upright crossed cards form the tip
  for (let i = 0; i < 3; i++) { axis(H - 1.7, base); card(base, new THREE.Vector3(Math.cos(i * 1.05) * 0.02, 1, Math.sin(i * 1.05) * 0.02), 2.2, 1.7, i * 1.05, 0, i, 1, 1); }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); leaves.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); leaves.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); leaves.setIndex(idx);
  return { trunk, leaves, h: H };
}

export function buildNature(items: NatureItem[], scene: THREE.Scene, world: RAPIER.World, groundY: (x: number, z: number) => number, clear: (x: number, z: number) => boolean): { update(t: number): void } {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color(), r = rng(90210);
  const spread = <T,>(list: T[], n: number, i: number) => list.filter((_, k) => k % n === i);
  const place = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], tints: THREE.Color[] | null, shadow: boolean) => {
    if (!mats.length) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((mm, i) => { im.setMatrixAt(i, mm); if (tints) im.setColorAt(i, tints[i]); });
    im.castShadow = shadow; im.receiveShadow = true; im.matrixAutoUpdate = false; im.computeBoundingSphere(); scene.add(im);
  };
  const at = (x: number, z: number, y: number, rot: number, sc: number, tilt = 0) => m.compose(v.set(x, y, z), q.setFromEuler(e.set(tilt, rot, tilt * 0.6)), s.set(sc, sc, sc)).clone();
  const outside = (n: number, far: number) => {
    const out: { x: number; z: number }[] = [];
    for (let t = 0; t < n * 12 && out.length < n; t++) {
      const x = (r() * 2 - 1) * (165 + far), z = -(120 + far) + r() * (200 + far);
      // Tree line hugs the outer edge; the approach road and the insertion hill keep a clear view
      if (!clear(x, z) || (Math.abs(x) < 106 && z > -76) || (Math.abs(z) < 48 && x < -98) || (Math.abs(z) < 12 && x > 98)) continue;
      if (Math.sin(x * 0.07 + 2) + Math.sin(z * 0.09 + x * 0.03) < -0.5) continue;
      out.push({ x, z });
    }
    return out;
  };

  // ---- conifers
  if (natureAssets.fir && natureAssets.pine) {
    const near = items.filter(i => i.t === 'tree'), back = outside(isTouch ? 30 : 130, 70), bark = tex('bark' as never);
    const trunkMat = new THREE.MeshStandardMaterial({ map: bark, normalMap: bark.userData.normal, roughness: 0.95, envMapIntensity: 0.4, color: 0xa79c92 });
    const leafMat = (map: THREE.Texture) => foliage(new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.82, metalness: 0, color: 0xd6e0c8 }), 0.022, (map.image as HTMLImageElement).width);
    const mats = { fir: leafMat(natureAssets.fir), pine: leafMat(natureAssets.pine) };
    const sets = [{ l: near, lite: isTouch }, { l: back, lite: true }] as const;
    for (const { l, lite } of sets) (['fir', 'fir', 'pine'] as const).forEach((kind, vi) => {
      const mine = spread(l as { x: number; z: number; rot?: number }[], 3, vi), g = conifer(kind, 11 + vi * 37, lite);
      const ms = mine.map(p => at(p.x, p.z, groundY(p.x, p.z), p.rot ?? r() * 6.28, 0.72 + r() * 0.5, (r() - 0.5) * 0.06));
      const tint = mine.map(() => c.setHSL(0.2 + r() * 0.08, 0.16 + r() * 0.14, 0.62 + r() * 0.2).clone());
      place(g.trunk, trunkMat, ms, null, true); place(g.leaves, mats[kind], ms, tint, !lite || isTouch);
    });
    for (const p of [...near, ...back]) if (Math.abs(p.x) < 168 && p.z > -123) world.createCollider(RAPIER.ColliderDesc.cylinder(1.2, 0.22).setTranslation(p.x, groundY(p.x, p.z) + 1.2, p.z));
  }

  // ---- scanned shrubs and stones (node matrices undo mesh quantisation)
  const parts = (g: GLTF) => { const o: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; mx: THREE.Matrix4 }[] = []; g.scene.updateMatrixWorld(true); g.scene.traverse(n => { const me = n as THREE.Mesh; if (me.isMesh) o.push({ geo: me.geometry, mat: me.material as THREE.MeshStandardMaterial, mx: me.matrixWorld }); }); return o; };
  if (natureAssets.shrubs) {
    const vs = parts(natureAssets.shrubs), all = [...items.filter(i => i.t === 'bush'), ...outside(isTouch ? 0 : 26, 0).map(p => ({ ...p, w: 0.7 + r() * 0.8, rot: r() * 6 }))];
    const mat = foliage(vs[0].mat, 0.012, 1024); mat.color.set(0xc9d2b4);
    vs.forEach((part, i) => place(part.geo, mat, spread(all, vs.length, i).map(p => at(p.x, p.z, groundY(p.x, p.z) - 0.05, p.rot ?? 0, (p.w ?? 1) * 0.82).multiply(part.mx)), null, true));
  }
  if (natureAssets.rocks) {
    const vs = parts(natureAssets.rocks), big = items.filter(i => i.t === 'rock');
    const small = Array.from({ length: isTouch ? 40 : 220 }, () => ({ x: (r() * 2 - 1) * 165, z: -120 + r() * 204 })).filter(p => clear(p.x, p.z)).map(p => ({ ...p, w: 0.06 + r() * r() * 0.42, rot: r() * 6 }));
    const mat = vs[0].mat; mat.color.set(0xd2cdc2); mat.envMapIntensity = 0.5;
    for (const [list, shadow] of [[big, true], [small, false]] as const) vs.forEach((part, i) => place(part.geo, mat, spread(list as NatureItem[], vs.length, i).map(p => at(p.x, p.z, groundY(p.x, p.z) + 0.12 * (p.w ?? 1), p.rot ?? 0, (p.w ?? 1) * 0.8, 0.08).multiply(part.mx)), null, shadow));
    for (const p of big) world.createCollider(RAPIER.ColliderDesc.cylinder((p.w ?? 1) * 0.35, (p.w ?? 1) * 0.85).setTranslation(p.x, groundY(p.x, p.z) + (p.w ?? 1) * 0.3, p.z));
  }
  return { update(t) { wind.value = t; } };
}
