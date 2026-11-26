import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Gun models built from side profiles instead of boxes. Each part is a 2D outline (forward u, up v, in metres) with
 * rounded corners, extruded to its width with a bevel, plus round barrels, tubes and ridged fore-ends from lathes.
 * Every gun points down -Z with the bore on y = 0 and its origin at the rear of the receiver.
 */
type P = [number, number, number?]; // u (forward), v (up), corner radius

const MAT = {
  steel: new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.38, metalness: 0.75 }),
  blued: new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.32, metalness: 0.8 }),
  polymer: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.75, metalness: 0.05 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6a4126, roughness: 0.62, metalness: 0.0 }),
  darkWood: new THREE.MeshStandardMaterial({ color: 0x4a2e1c, roughness: 0.7, metalness: 0.0 }),
  olive: new THREE.MeshStandardMaterial({ color: 0x3a3f2c, roughness: 0.7, metalness: 0.1 }),
};

/** Outline with rounded corners: each point can carry its own radius. */
function outline(pts: P[], path: THREE.Path) {
  const n = pts.length, V = (i: number) => new THREE.Vector2(pts[(i + n) % n][0], pts[(i + n) % n][1]);
  const corner = (i: number) => {
    const p = V(i), a = V(i - 1), b = V(i + 1), r = pts[(i + n) % n][2] ?? 0;
    if (!r) return { p, from: p, to: p };
    const la = a.clone().sub(p), lb = b.clone().sub(p), rr = Math.min(r, la.length() * 0.45, lb.length() * 0.45);
    return { p, from: p.clone().add(la.normalize().multiplyScalar(rr)), to: p.clone().add(lb.normalize().multiplyScalar(rr)) };
  };
  const c0 = corner(0); path.moveTo(c0.to.x, c0.to.y);
  for (let i = 1; i <= n; i++) { const c = corner(i); path.lineTo(c.from.x, c.from.y); if (!c.from.equals(c.to)) path.quadraticCurveTo(c.p.x, c.p.y, c.to.x, c.to.y); }
}

function slab(pts: P[], width: number, mat: THREE.Material, holes: P[][] = [], bevel = 0.0025, x = 0) {
  const shape = new THREE.Shape(); outline(pts, shape);
  for (const h of holes) { const p = new THREE.Path(); outline(h, p); shape.holes.push(p); }
  const depth = Math.max(0.001, width - 2 * bevel);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2); // shape u -> -Z, extrusion -> X
  const m = new THREE.Mesh(g, mat); m.position.x = x; return m;
}

/** Round tube along the bore axis from u0 to u1. */
function tube(r: number, u0: number, u1: number, v: number, mat: THREE.Material, seg = 14, x = 0, r1 = r) {
  const g = new THREE.CylinderGeometry(r1, r, u1 - u0, seg); g.rotateX(-Math.PI / 2); // +Y -> -Z, so the r1 end is at the muzzle side
  const m = new THREE.Mesh(g, mat); m.position.set(x, v, -(u0 + u1) / 2); return m;
}

/** Ridged pump / grip sleeve from a lathe profile (radius per step along u). */
function ridged(r: number, u0: number, u1: number, v: number, mat: THREE.Material, ridges = 7) {
  const pts: THREE.Vector2[] = [], steps = ridges * 4;
  for (let i = 0; i <= steps; i++) { const t = i / steps, edge = Math.min(1, Math.min(t, 1 - t) * 14); pts.push(new THREE.Vector2(r * (0.86 + 0.14 * edge) + (i % 4 < 2 ? 0 : -r * 0.09) * edge, u0 + (u1 - u0) * t)); }
  const g = new THREE.LatheGeometry(pts, 16); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.y = v; return m;
}

/** Merge all parts that share a material into one mesh: a gun becomes ~4 draw calls instead of ~12. */
function finish(g: THREE.Group, muzzle: number) {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  g.updateMatrixWorld(true);
  for (const o of [...g.children]) {
    const m = o as THREE.Mesh; if (!m.isMesh) continue;
    const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    const mat = m.material as THREE.Material; if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat)!.push(geo); g.remove(m);
  }
  for (const [mat, geos] of byMat) { const merged = mergeGeometries(geos, false); if (!merged) continue; const mesh = new THREE.Mesh(merged, mat); mesh.castShadow = true; mesh.frustumCulled = false; g.add(mesh); }
  g.userData.muzzleU = muzzle; return g;
}

export function buildPistol() {
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[0, -0.012, 0.002], [0.19, -0.012, 0.002], [0.19, 0.011, 0.004], [0.183, 0.021, 0.004], [0.006, 0.021, 0.006], [0, 0.013, 0.003]], 0.026, S.blued));
  for (let i = 0; i < 5; i++) g.add(slab([[0.012 + i * 0.007, 0.004], [0.015 + i * 0.007, 0.004], [0.015 + i * 0.007, 0.02], [0.012 + i * 0.007, 0.02]], 0.0275, S.steel, [], 0.0006)); // slide serrations
  g.add(slab([[0.01, -0.012], [0.186, -0.012], [0.186, -0.024, 0.004], [0.112, -0.028], [0.1, -0.033], [0.04, -0.033], [0.01, -0.03]], 0.028, S.polymer));
  g.add(slab([[0.042, -0.03], [0.104, -0.03], [0.112, -0.042, 0.008], [0.1, -0.062, 0.012], [0.046, -0.061, 0.006]], 0.013, S.polymer,
    [[[0.052, -0.034, 0.002], [0.095, -0.034, 0.002], [0.1, -0.045, 0.006], [0.09, -0.055, 0.007], [0.054, -0.055, 0.004]]], 0.0015));
  g.add(slab([[0.068, -0.034], [0.075, -0.034], [0.073, -0.049, 0.003], [0.064, -0.052, 0.002]], 0.006, S.steel, [], 0.001));
  g.add(slab([[0.0, -0.024, 0.004], [0.05, -0.028, 0.004], [0.043, -0.062, 0.02], [0.031, -0.122, 0.009], [-0.018, -0.118, 0.009], [-0.011, -0.062, 0.02], [-0.008, -0.03, 0.012]], 0.03, S.polymer));
  g.add(slab([[0.005, 0.021], [0.02, 0.021], [0.02, 0.029, 0.002], [0.005, 0.029, 0.002]], 0.02, S.steel, [], 0.001));
  g.add(slab([[0.172, 0.021], [0.182, 0.021], [0.18, 0.028, 0.002], [0.174, 0.028, 0.002]], 0.006, S.steel, [], 0.001));
  g.add(tube(0.009, 0.185, 0.198, 0, S.steel, 12));
  g.add(tube(0.017, 0.196, 0.345, 0, S.polymer, 18), tube(0.0175, 0.2, 0.208, 0, S.steel, 18), tube(0.0175, 0.335, 0.345, 0, S.steel, 18), tube(0.006, 0.344, 0.348, 0, MAT.steel, 10));
  return finish(g, 0.348);
}

export function buildSmg() {
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[0, -0.02, 0.006], [0.3, -0.02, 0.004], [0.3, 0.026, 0.006], [0.02, 0.03, 0.012], [0, 0.017, 0.008]], 0.045, S.steel));
  g.add(slab([[0.03, 0.03], [0.28, 0.03], [0.28, 0.039, 0.002], [0.03, 0.039, 0.002]], 0.022, S.blued, [], 0.0015));
  g.add(slab([[0.03, 0.038], [0.062, 0.038], [0.062, 0.07, 0.012], [0.03, 0.07, 0.012]], 0.018, S.steel, [[[0.04, 0.047, 0.005], [0.052, 0.047, 0.005], [0.052, 0.06, 0.005], [0.04, 0.06, 0.005]]], 0.0015));
  g.add(slab([[0.268, 0.03], [0.29, 0.03], [0.284, 0.062, 0.004], [0.274, 0.062, 0.004]], 0.008, S.steel, [], 0.001));
  g.add(tube(0.02, 0.3, 0.42, 0.004, S.polymer, 10), tube(0.009, 0.42, 0.47, 0.004, S.blued, 12), tube(0.014, 0.465, 0.5, 0.004, S.steel, 12));
  g.add(slab([[0.165, -0.02], [0.212, -0.02], [0.226, -0.11, 0.06], [0.252, -0.198, 0.008], [0.212, -0.209, 0.008], [0.188, -0.118, 0.06]], 0.03, S.blued));
  g.add(slab([[0.04, -0.02], [0.092, -0.02], [0.082, -0.06, 0.02], [0.072, -0.13, 0.01], [0.028, -0.127, 0.01], [0.034, -0.062, 0.02], [0.028, -0.03, 0.01]], 0.034, S.polymer));
  g.add(slab([[0.092, -0.018], [0.152, -0.018], [0.15, -0.034, 0.006], [0.136, -0.06, 0.01], [0.092, -0.058]], 0.014, S.polymer, [[[0.097, -0.025], [0.143, -0.025], [0.131, -0.052, 0.007], [0.098, -0.051]]], 0.0015));
  for (const x of [-0.016, 0.016]) g.add(tube(0.0055, -0.22, 0.0, 0.004, S.steel, 10, x));
  g.add(slab([[-0.244, -0.06, 0.012], [-0.214, -0.06, 0.01], [-0.214, 0.03, 0.01], [-0.244, 0.03, 0.012]], 0.05, S.polymer));
  return finish(g, 0.5);
}

export function buildShotgun() {
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[0, -0.032, 0.006], [0.22, -0.032, 0.004], [0.22, 0.026, 0.004], [0.012, 0.03, 0.01], [0, 0.02, 0.008]], 0.042, S.blued));
  g.add(tube(0.0115, 0.21, 0.82, 0.012, S.steel, 16), tube(0.0125, 0.2, 0.74, -0.018, S.steel, 14), tube(0.0135, 0.73, 0.75, -0.018, S.blued, 14));
  g.add(ridged(0.022, 0.4, 0.6, -0.012, S.darkWood, 8));
  const bead = new THREE.Mesh(new THREE.SphereGeometry(0.004, 10, 8), new THREE.MeshStandardMaterial({ color: 0xd8c890, metalness: 0.9, roughness: 0.2 })); bead.position.set(0, 0.026, -0.81); g.add(bead);
  g.add(slab([[0.03, -0.03], [0.115, -0.03], [0.112, -0.046, 0.008], [0.096, -0.07, 0.012], [0.04, -0.068, 0.008]], 0.014, S.blued, [[[0.04, -0.035], [0.103, -0.035], [0.092, -0.06, 0.008], [0.045, -0.058, 0.005]]], 0.0015));
  g.add(slab([[0.062, -0.034], [0.069, -0.034], [0.066, -0.054, 0.003], [0.057, -0.056, 0.002]], 0.006, S.steel, [], 0.001));
  g.add(slab([[0.004, 0.024, 0.006], [0.004, -0.03, 0.004], [-0.036, -0.04, 0.02], [-0.052, -0.095, 0.014], [-0.086, -0.096, 0.012], [-0.08, -0.05, 0.03], [-0.3, -0.082, 0.02], [-0.334, -0.078, 0.012], [-0.334, 0.034, 0.012], [-0.14, 0.022, 0.05], [-0.03, 0.026, 0.01]], 0.04, S.wood, [], 0.004));
  g.add(slab([[-0.338, -0.08, 0.01], [-0.33, -0.08], [-0.33, 0.036], [-0.338, 0.036, 0.01]], 0.042, S.polymer, [], 0.002)); // rubber butt pad
  return finish(g, 0.82);
}

let rifleTemplate: THREE.Group | null = null;
/** Assault rifle carried by the guards (pistol grip near the origin so it sits in the hand bone). */
export function buildGuardRifle() {
  if (rifleTemplate) return rifleTemplate.clone();
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[-0.11, -0.03, 0.006], [0.31, -0.03, 0.004], [0.31, 0.034, 0.006], [-0.07, 0.045, 0.02], [-0.11, 0.03, 0.008]], 0.055, S.steel));
  g.add(slab([[0.29, -0.032, 0.012], [0.56, -0.022, 0.014], [0.56, 0.036, 0.012], [0.29, 0.04, 0.01]], 0.06, S.wood, [], 0.006));
  g.add(tube(0.008, 0.3, 0.62, 0.05, S.blued, 10));
  g.add(tube(0.012, 0.55, 0.86, 0.012, S.steel, 14), tube(0.02, 0.85, 0.95, 0.012, S.blued, 12, 0, 0.017));
  g.add(slab([[0.77, 0.0], [0.8, 0.0], [0.795, 0.07, 0.004], [0.785, 0.07, 0.004]], 0.014, S.blued, [], 0.0015));
  g.add(slab([[0.07, -0.03], [0.15, -0.03], [0.178, -0.12, 0.07], [0.228, -0.222, 0.012], [0.172, -0.244, 0.012], [0.12, -0.134, 0.07]], 0.038, S.blued));
  g.add(slab([[-0.052, -0.03], [0.012, -0.03], [-0.004, -0.072, 0.02], [-0.028, -0.142, 0.012], [-0.078, -0.13, 0.012], [-0.054, -0.064, 0.02]], 0.036, S.darkWood, [], 0.004));
  g.add(slab([[0.012, -0.028], [0.075, -0.028], [0.072, -0.044, 0.008], [0.058, -0.07, 0.01], [0.012, -0.066]], 0.014, S.steel, [[[0.018, -0.034], [0.066, -0.034], [0.054, -0.06, 0.008], [0.018, -0.058]]], 0.0015));
  g.add(slab([[-0.106, 0.03], [-0.106, -0.028], [-0.2, -0.062, 0.03], [-0.362, -0.094, 0.014], [-0.378, -0.09, 0.012], [-0.378, 0.042, 0.012], [-0.36, 0.047, 0.012], [-0.2, 0.036, 0.04]], 0.046, S.wood, [], 0.005));
  g.add(slab([[-0.01, 0.044], [0.03, 0.044], [0.026, 0.06, 0.004], [-0.006, 0.058, 0.004]], 0.03, S.blued, [], 0.0015));
  rifleTemplate = finish(g, 0.95);
  return rifleTemplate.clone();
}

export const GUN_MATS = MAT;
