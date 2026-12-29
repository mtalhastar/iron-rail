import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { gunNormalMap } from '../world/textures';

/**
 * High-curvature, non-boxy articulated 3D weapons & tactical gloved hands.
 * Uses high-segment lathes, tapered barrels, rounded bevel extrusions (curveSegments: 14, bevelSegments: 4),
 * ventilated shrouds, and cylindrical optics. Static parts merge into ~4 draw calls per weapon while moving parts
 * (`mag`, `bolt`/`slide`, `pump`, `shell`, `leftHand`, `rightHand`) remain articulated for physical reloading.
 */
type P = [number, number, number?]; // u (forward along -Z), v (up along +Y), corner radius

const MICRO_NORM = gunNormalMap();
const MAT = {
  steel: new THREE.MeshStandardMaterial({ color: 0x202328, roughness: 0.31, metalness: 0.87, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.26, 0.26), envMapIntensity: 1.65 }),
  blued: new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.25, metalness: 0.9, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.2, 0.2), envMapIntensity: 1.75 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xb4bcc6, roughness: 0.19, metalness: 0.95, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.14, 0.14), envMapIntensity: 2.0 }),
  polymer: new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.68, metalness: 0.08, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.42, 0.42) }),
  wood: new THREE.MeshStandardMaterial({ color: 0x714426, roughness: 0.54, metalness: 0.0, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.2, 0.2) }),
  darkWood: new THREE.MeshStandardMaterial({ color: 0x4c2e1b, roughness: 0.62, metalness: 0.0, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.2, 0.2) }),
  olive: new THREE.MeshStandardMaterial({ color: 0x3a402d, roughness: 0.66, metalness: 0.12 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xd8a848, roughness: 0.25, metalness: 0.9 }),
  shellRed: new THREE.MeshStandardMaterial({ color: 0xa4221e, roughness: 0.46, metalness: 0.08 }),
  tritium: new THREE.MeshStandardMaterial({ color: 0x70ffa0, emissive: 0x45ff80, emissiveIntensity: 2.4, roughness: 0.2 }),
  amberDot: new THREE.MeshStandardMaterial({ color: 0xffd060, emissive: 0xffaa30, emissiveIntensity: 2.5, roughness: 0.2 }),
  lens: new THREE.MeshStandardMaterial({ color: 0x163648, roughness: 0.06, metalness: 0.94, envMapIntensity: 2.2 }),
  glove: new THREE.MeshStandardMaterial({ color: 0x1c1f1d, roughness: 0.75, metalness: 0.06, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.4, 0.4) }),
  glovePad: new THREE.MeshStandardMaterial({ color: 0x2b302d, roughness: 0.6, metalness: 0.14, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.48, 0.48) }),
  sleeve: new THREE.MeshStandardMaterial({ color: 0x2d3629, roughness: 0.85, metalness: 0.03, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.45, 0.45) }),
};

export interface ArticulatedWeaponRig {
  holder: THREE.Group;
  gun: THREE.Group;
  mag?: THREE.Group;
  bolt?: THREE.Group;
  pump?: THREE.Group;
  shell?: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  magRest: THREE.Vector3;
  boltRest: THREE.Vector3;
  pumpRest: THREE.Vector3;
  leftRest: THREE.Vector3;
  rightRest: THREE.Vector3;
  magGrab: THREE.Vector3;
  boltGrab: THREE.Vector3;
  boltTravel: number;
  magDropDir: THREE.Vector3;
  aimPos: THREE.Vector3;
  muzzleZ: number;
}

function outline(pts: P[], path: THREE.Path) {
  const n = pts.length, V = (i: number) => new THREE.Vector2(pts[(i + n) % n][0], pts[(i + n) % n][1]);
  const corner = (i: number) => {
    const p = V(i), a = V(i - 1), b = V(i + 1), r = pts[(i + n) % n][2] ?? 0.0025;
    if (r <= 0) return { p, from: p, to: p };
    const la = a.clone().sub(p), lb = b.clone().sub(p), rr = Math.min(r, la.length() * 0.46, lb.length() * 0.46);
    return { p, from: p.clone().add(la.normalize().multiplyScalar(rr)), to: p.clone().add(lb.normalize().multiplyScalar(rr)) };
  };
  const c0 = corner(0); path.moveTo(c0.to.x, c0.to.y);
  for (let i = 1; i <= n; i++) {
    const c = corner(i); path.lineTo(c.from.x, c.from.y);
    if (!c.from.equals(c.to)) path.quadraticCurveTo(c.p.x, c.p.y, c.to.x, c.to.y);
  }
}

/** Smoothly beveled, rounded-profile part (high curve & bevel segments eliminate boxy faceted silhouettes). */
function slab(pts: P[], width: number, mat: THREE.Material, holes: P[][] = [], bevel = 0.0032, x = 0) {
  const shape = new THREE.Shape(); outline(pts, shape);
  for (const h of holes) { const p = new THREE.Path(); outline(h, p); shape.holes.push(p); }
  const effBevel = Math.min(bevel, width * 0.36);
  const depth = Math.max(0.0008, width - 2 * effBevel);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: effBevel, bevelSize: effBevel,
    bevelOffset: -effBevel, bevelSegments: 4, curveSegments: 14,
  });
  g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.x = x; return m;
}

function tube(r: number, u0: number, u1: number, v: number, mat: THREE.Material, seg = 20, x = 0, r1 = r) {
  const g = new THREE.CylinderGeometry(r1, r, u1 - u0, seg); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.set(x, v, -(u0 + u1) / 2); return m;
}

function ridged(r: number, u0: number, u1: number, v: number, mat: THREE.Material, ridges = 8) {
  const pts: THREE.Vector2[] = [], steps = ridges * 4;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, edge = Math.min(1, Math.min(t, 1 - t) * 14);
    pts.push(new THREE.Vector2(r * (0.87 + 0.13 * edge) + (i % 4 < 2 ? 0 : -r * 0.085) * edge, u0 + (u1 - u0) * t));
  }
  const g = new THREE.LatheGeometry(pts, 20); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.y = v; return m;
}

function dot(x: number, y: number, u: number, r = 0.0016, mat: THREE.Material = MAT.tritium) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat);
  m.position.set(x, y, -u); return m;
}

function finishPart(g: THREE.Group, muzzle = 0, sightY = 0.028) {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  g.updateMatrixWorld(true);
  for (const o of [...g.children]) {
    const m = o as THREE.Mesh;
    if (!m.isMesh) continue;
    const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
    m.geometry.dispose();
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    const mat = m.material as THREE.Material;
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat)!.push(geo);
    g.remove(m);
  }
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    for (const geo of geos) geo.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true; mesh.frustumCulled = false;
    g.add(mesh);
  }
  g.userData.muzzleU = muzzle; g.userData.sightY = sightY;
  return g;
}

/** Sculpted tactical gloved hand + forearm anchored at palm `(0,0,0)`. */
export function buildTacticalHand(side: 'left' | 'right'): THREE.Group {
  const s = side === 'right' ? 1 : -1;
  const g = new THREE.Group();
  const limb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, mat: THREE.Material) => {
    const dir = to.clone().sub(from), len = dir.length();
    const cyl = new THREE.CylinderGeometry(r1, r0, len, 16);
    const m = new THREE.Mesh(cyl, mat);
    m.position.copy(from).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    return m;
  };
  const elbow = new THREE.Vector3(s * 0.21, -0.22, 0.34);
  const cuff = new THREE.Vector3(s * 0.042, -0.032, 0.075);
  const wrist = new THREE.Vector3(s * 0.016, -0.012, 0.032);
  const palm = new THREE.Vector3(0, 0, 0);

  g.add(limb(elbow, cuff, 0.046, 0.036, MAT.sleeve));
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.0375, 0.0375, 0.022, 16), MAT.polymer);
  strap.position.copy(cuff);
  strap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), wrist.clone().sub(elbow).normalize());
  g.add(strap);
  g.add(limb(cuff, wrist, 0.033, 0.028, MAT.glove));
  g.add(limb(wrist, palm, 0.028, 0.025, MAT.glove));

  // Rounded knuckle protector
  const pad = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.022, 4, 10), MAT.glovePad);
  pad.position.set(s * 0.008, 0.015, 0.003);
  pad.rotation.set(0, 0, Math.PI / 2 - s * 0.25);
  g.add(pad);

  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.026, 4, 10), MAT.glove);
  thumb.position.set(-s * 0.012, 0.018, -0.012);
  thumb.rotation.set(0.35, s * 0.45, Math.PI * 0.38 * s);
  g.add(thumb);

  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.0076, 0.028, 4, 10), MAT.glove);
    f.rotation.z = Math.PI / 2;
    f.rotation.y = s * 0.14;
    f.position.set(-s * 0.004, 0.011 - i * 0.0145, -0.016 - (i === 0 ? 0.006 : 0));
    g.add(f);
  }
  return finishPart(g);
}

/** Curved M9 tactical combat knife mesh (used for both quick-F takedown and equippable Slot 1 Knife). */
export function buildKnife() {
  const g = new THREE.Group(), S = MAT;
  g.add(ridged(0.0165, -0.115, 0.0, 0, S.olive, 6));
  g.add(tube(0.018, -0.122, -0.112, 0, S.blued, 16));
  g.add(slab([[-0.004, -0.032, 0.005], [0.009, -0.032, 0.005], [0.009, 0.034, 0.005], [-0.004, 0.034, 0.005]], 0.015, S.blued, [], 0.002));
  // Bowie clip-point blade + blood fuller groove + spine sawteeth
  g.add(slab([[0.007, -0.016, 0], [0.135, -0.014, 0.018], [0.205, 0.01, 0.0015], [0.145, 0.016, 0.014], [0.007, 0.016, 0]], 0.0046, S.chrome, [], 0.0009));
  g.add(slab([[0.022, 0.003, 0.001], [0.118, 0.003, 0.001], [0.118, 0.008, 0.001], [0.022, 0.008, 0.001]], 0.0052, S.steel, [], 0.0005));
  return finishPart(g, 0.205, 0.012);
}

function makeRig(opts: {
  gun: THREE.Group; scale: number;
  mag?: THREE.Group; bolt?: THREE.Group; pump?: THREE.Group; shell?: THREE.Group;
  rightPos: THREE.Vector3; leftPos: THREE.Vector3;
  magGrab: THREE.Vector3; boltGrab: THREE.Vector3;
  boltTravel: number; magDropDir: THREE.Vector3;
  foreAimZ?: number; hideLeft?: boolean;
}): ArticulatedWeaponRig {
  const { gun, scale } = opts;
  const holder = new THREE.Group();
  gun.scale.setScalar(scale);
  holder.add(gun);

  const rightHand = buildTacticalHand('right');
  const leftHand = buildTacticalHand('left');
  const rightRest = opts.rightPos.clone().multiplyScalar(scale);
  const leftRest = opts.leftPos.clone().multiplyScalar(scale);
  rightHand.position.copy(rightRest);
  leftHand.position.copy(leftRest);
  if (opts.hideLeft) leftHand.visible = false;
  holder.add(rightHand, leftHand);

  const sightY = ((gun.userData.sightY as number) ?? 0.028) * scale;
  const muzzleZ = -((gun.userData.muzzleU as number) ?? 0.4) * scale;
  const aimPos = new THREE.Vector3(0, -sightY, opts.foreAimZ ?? -0.35);

  return {
    holder, gun, mag: opts.mag, bolt: opts.bolt, pump: opts.pump, shell: opts.shell,
    leftHand, rightHand,
    magRest: opts.mag ? opts.mag.position.clone() : new THREE.Vector3(),
    boltRest: opts.bolt ? opts.bolt.position.clone() : new THREE.Vector3(),
    pumpRest: opts.pump ? opts.pump.position.clone() : new THREE.Vector3(),
    leftRest, rightRest,
    magGrab: opts.magGrab.clone().multiplyScalar(scale),
    boltGrab: opts.boltGrab.clone().multiplyScalar(scale),
    boltTravel: opts.boltTravel,
    magDropDir: opts.magDropDir.clone().normalize(),
    aimPos, muzzleZ,
  };
}

/** 0. Slot 1: Equippable M9 Tactical Combat Knife held in reverse/forward tactical combat grip. */
export function buildKnifeRig(): ArticulatedWeaponRig {
  const knife = buildKnife();
  knife.rotation.set(0.38, -0.22, 0.12);
  knife.position.set(-0.02, 0.02, -0.04);
  const wrap = new THREE.Group();
  wrap.add(knife);
  wrap.userData.muzzleU = 0.22;
  wrap.userData.sightY = 0.02;
  return makeRig({
    gun: wrap, scale: 1.28,
    rightPos: new THREE.Vector3(-0.015, -0.01, 0.025),
    leftPos: new THREE.Vector3(-0.09, -0.055, -0.03),
    magGrab: new THREE.Vector3(0, 0, 0),
    boltGrab: new THREE.Vector3(0, 0, 0),
    boltTravel: 0,
    magDropDir: new THREE.Vector3(0, -1, 0),
    foreAimZ: -0.34,
  });
}

/** 1. Slot 2: Glock 17 SD (Suppressed 9mm Pistol). */
export function buildPistolRig(): ArticulatedWeaponRig {
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[0.01, -0.011, 0.004], [0.186, -0.011, 0.004], [0.186, -0.023, 0.006], [0.112, -0.028, 0.006], [0.1, -0.033, 0.005], [0.04, -0.033, 0.005], [0.008, -0.029, 0.008]], 0.028, S.polymer));
  g.add(slab([[0.042, -0.03, 0.004], [0.104, -0.03, 0.004], [0.112, -0.042, 0.009], [0.1, -0.062, 0.013], [0.046, -0.061, 0.008]], 0.013, S.polymer,
    [[[0.052, -0.034, 0.003], [0.095, -0.034, 0.003], [0.1, -0.045, 0.007], [0.09, -0.055, 0.008], [0.054, -0.055, 0.005]]], 0.002));
  g.add(slab([[0.068, -0.034, 0.001], [0.075, -0.034, 0.001], [0.073, -0.049, 0.003], [0.064, -0.052, 0.002]], 0.006, S.steel, [], 0.001));
  // Contoured ergonomic finger-grooved grip
  g.add(slab([[0.0, -0.022, 0.008], [0.05, -0.028, 0.008], [0.044, -0.06, 0.018], [0.031, -0.12, 0.009], [-0.017, -0.116, 0.009], [-0.012, -0.06, 0.02], [-0.009, -0.028, 0.012]], 0.03, S.polymer));
  // Chrome chamber + sleek cylindrical Osprey/Gemtech suppressor with machined grooves
  g.add(tube(0.0085, 0.095, 0.198, 0.004, S.chrome, 16));
  g.add(tube(0.0168, 0.196, 0.352, 0.001, S.polymer, 22), tube(0.0178, 0.198, 0.214, 0.001, S.blued, 22), tube(0.0178, 0.336, 0.352, 0.001, S.blued, 22), tube(0.006, 0.351, 0.355, 0.001, S.steel, 14));
  finishPart(g, 0.355, 0.0268);

  const slide = new THREE.Group();
  slide.add(slab([[0, -0.011, 0.004], [0.19, -0.011, 0.004], [0.19, 0.012, 0.006], [0.182, 0.021, 0.006], [0.008, 0.021, 0.007], [0, 0.013, 0.004]], 0.0268, S.blued,
    [[[0.098, 0.003, 0.003], [0.138, 0.003, 0.003], [0.138, 0.019, 0.003], [0.098, 0.019, 0.003]]], 0.004));
  for (let i = 0; i < 5; i++) slide.add(slab([[0.013 + i * 0.007, 0.003, 0.001], [0.016 + i * 0.007, 0.003, 0.001], [0.016 + i * 0.007, 0.018, 0.001], [0.013 + i * 0.007, 0.018, 0.001]], 0.0282, S.steel, [], 0.0006));
  for (const sx of [-0.0068, 0.0068]) {
    slide.add(slab([[0.005, 0.021, 0.001], [0.019, 0.021, 0.001], [0.019, 0.03, 0.002], [0.005, 0.03, 0.002]], 0.006, S.steel, [], 0.0008, sx));
    slide.add(dot(sx * 0.85, 0.0265, 0.0045, 0.0013));
  }
  slide.add(slab([[0.171, 0.021, 0.001], [0.183, 0.021, 0.001], [0.181, 0.03, 0.002], [0.173, 0.03, 0.002]], 0.0042, S.steel, [], 0.0008));
  slide.add(dot(0, 0.0268, 0.171, 0.0015));
  finishPart(slide);
  g.add(slide);

  const mag = new THREE.Group();
  mag.add(slab([[0.004, -0.028, 0.002], [0.038, -0.03, 0.002], [0.025, -0.123, 0.003], [-0.011, -0.119, 0.003]], 0.022, S.steel, [], 0.0018));
  mag.add(slab([[-0.016, -0.118, 0.003], [0.031, -0.122, 0.003], [0.033, -0.131, 0.003], [-0.018, -0.127, 0.003]], 0.031, S.polymer, [], 0.002));
  mag.add(tube(0.0046, 0.009, 0.034, -0.025, S.brass, 12));
  finishPart(mag);
  g.add(mag);

  return makeRig({
    gun: g, scale: 1.32, mag, bolt: slide,
    rightPos: new THREE.Vector3(0.01, -0.072, -0.016),
    leftPos: new THREE.Vector3(-0.014, -0.082, -0.024),
    magGrab: new THREE.Vector3(-0.005, -0.125, -0.01),
    boltGrab: new THREE.Vector3(-0.01, 0.016, -0.04),
    boltTravel: 0.038,
    magDropDir: new THREE.Vector3(0, -0.96, 0.28),
    foreAimZ: -0.36,
  });
}

/** 2. Slot 3: Desert Eagle .50 AE (IGI 2 Heavy Brushed-Chrome Hand Cannon!). */
export function buildDeagleRig(): ArticulatedWeaponRig {
  const g = new THREE.Group(), S = MAT;
  // Massive brushed-chrome fixed triangular barrel shroud + lower frame + rubber wraparound grip
  g.add(slab([[0.01, -0.014, 0.004], [0.245, -0.014, 0.004], [0.245, -0.028, 0.006], [0.125, -0.032, 0.006], [0.01, -0.032, 0.006]], 0.032, S.steel));
  // Iconic fixed front triangular .50 AE barrel + top scope rail slots
  g.add(slab([[0.105, -0.01, 0.004], [0.252, -0.01, 0.003], [0.248, 0.026, 0.005], [0.105, 0.026, 0.004]], 0.03, S.chrome, [], 0.005));
  g.add(tube(0.0075, 0.248, 0.255, 0.008, S.polymer, 14));
  // Front combat sight
  g.add(slab([[0.228, 0.026, 0.001], [0.244, 0.026, 0.001], [0.24, 0.036, 0.002], [0.232, 0.036, 0.002]], 0.0046, S.blued, [], 0.0008));
  g.add(dot(0, 0.0325, 0.229, 0.0016, S.amberDot));
  // Trigger guard & oversized contoured rubber grip
  g.add(slab([[0.044, -0.031, 0.003], [0.115, -0.031, 0.003], [0.122, -0.048, 0.009], [0.108, -0.068, 0.012], [0.048, -0.066, 0.008]], 0.014, S.steel,
    [[[0.054, -0.036, 0.003], [0.105, -0.036, 0.003], [0.108, -0.056, 0.008], [0.056, -0.056, 0.005]]], 0.002));
  g.add(slab([[-0.004, -0.024, 0.008], [0.056, -0.03, 0.008], [0.048, -0.068, 0.018], [0.033, -0.134, 0.009], [-0.022, -0.128, 0.009], [-0.015, -0.065, 0.02]], 0.034, S.polymer));
  finishPart(g, 0.255, 0.0325);

  // Moving rear chrome slide yoke
  const slide = new THREE.Group();
  slide.add(slab([[-0.006, -0.012, 0.004], [0.112, -0.012, 0.004], [0.112, 0.025, 0.005], [0.004, 0.025, 0.006], [-0.008, 0.012, 0.005]], 0.032, S.chrome, [], 0.0045));
  for (let i = 0; i < 6; i++) slide.add(slab([[0.012 + i * 0.0075, 0.002, 0.001], [0.0155 + i * 0.0075, 0.002, 0.001], [0.0155 + i * 0.0075, 0.021, 0.001], [0.012 + i * 0.0075, 0.021, 0.001]], 0.0335, S.steel, [], 0.0006));
  for (const sx of [-0.0078, 0.0078]) {
    slide.add(slab([[0.004, 0.025, 0.001], [0.02, 0.025, 0.001], [0.02, 0.036, 0.002], [0.004, 0.036, 0.002]], 0.0065, S.blued, [], 0.0008, sx));
    slide.add(dot(sx * 0.85, 0.032, 0.0035, 0.0014));
  }
  finishPart(slide);
  g.add(slide);

  const mag = new THREE.Group();
  mag.add(slab([[0.004, -0.03, 0.002], [0.044, -0.032, 0.002], [0.028, -0.136, 0.003], [-0.016, -0.13, 0.003]], 0.025, S.chrome, [], 0.002));
  mag.add(tube(0.0064, 0.008, 0.04, -0.026, S.brass, 12));
  finishPart(mag);
  g.add(mag);

  return makeRig({
    gun: g, scale: 1.32, mag, bolt: slide,
    rightPos: new THREE.Vector3(0.011, -0.078, -0.018),
    leftPos: new THREE.Vector3(-0.015, -0.088, -0.026),
    magGrab: new THREE.Vector3(-0.006, -0.135, -0.01),
    boltGrab: new THREE.Vector3(-0.012, 0.02, -0.045),
    boltTravel: 0.048,
    magDropDir: new THREE.Vector3(0, -0.95, 0.3),
    foreAimZ: -0.35,
  });
}

/** 3. Slot 4: MP5SD6 (Integrally Suppressed Submachine Gun with ribbed cylindrical handguard & reflex dot!). */
export function buildSmgRig(): ArticulatedWeaponRig {
  const g = new THREE.Group(), S = MAT;
  // Rounded HK cylindrical upper receiver + lower receiver housing
  g.add(tube(0.022, 0.0, 0.29, 0.01, S.blued, 20));
  g.add(slab([[0, -0.022, 0.008], [0.285, -0.022, 0.006], [0.285, 0.012, 0.006], [0, 0.012, 0.008]], 0.042, S.steel, [], 0.005));
  // Iconic MP5SD ribbed rubber cylindrical integral suppressor shroud + barrel port
  g.add(ridged(0.0255, 0.285, 0.455, 0.004, S.polymer, 10));
  g.add(tube(0.021, 0.45, 0.535, 0.004, S.blued, 22), tube(0.007, 0.532, 0.538, 0.004, S.steel, 14));
  g.add(tube(0.011, 0.285, 0.44, 0.024, S.steel, 14)); // HK cocking tube
  // Top claw-mount rail + open reflex sight + HK hooded front ring
  g.add(slab([[0.04, 0.03, 0.002], [0.24, 0.03, 0.002], [0.24, 0.039, 0.002], [0.04, 0.039, 0.002]], 0.022, S.blued, [], 0.002));
  for (const sx of [-0.011, 0.011]) g.add(slab([[0.08, 0.038, 0.002], [0.145, 0.038, 0.002], [0.14, 0.068, 0.007], [0.085, 0.068, 0.007]], 0.0035, S.steel, [], 0.001, sx));
  g.add(slab([[0.085, 0.065, 0.002], [0.14, 0.065, 0.002], [0.138, 0.069, 0.002], [0.087, 0.069, 0.002]], 0.025, S.steel, [], 0.001));
  g.add(dot(0, 0.054, 0.112, 0.0015, S.amberDot));
  for (const sx of [-0.0085, 0.0085]) g.add(slab([[0.268, 0.028, 0.001], [0.288, 0.028, 0.001], [0.284, 0.058, 0.004], [0.272, 0.058, 0.004]], 0.003, S.steel, [], 0.0008, sx));
  g.add(slab([[0.275, 0.028, 0.001], [0.281, 0.028, 0.001], [0.279, 0.053, 0.001], [0.277, 0.053, 0.001]], 0.003, S.steel, [], 0.0006));
  // Contoured Navy polymer grip + collapsing A3 stock rails
  g.add(slab([[0.04, -0.02, 0.006], [0.092, -0.02, 0.006], [0.082, -0.06, 0.02], [0.072, -0.13, 0.01], [0.028, -0.127, 0.01], [0.034, -0.062, 0.02]], 0.033, S.polymer));
  g.add(slab([[0.092, -0.018, 0.002], [0.152, -0.018, 0.002], [0.15, -0.034, 0.006], [0.136, -0.06, 0.01], [0.092, -0.058, 0.004]], 0.014, S.polymer,
    [[[0.097, -0.025, 0.002], [0.143, -0.025, 0.002], [0.131, -0.052, 0.007], [0.098, -0.051, 0.003]]], 0.0018));
  for (const x of [-0.017, 0.017]) g.add(tube(0.0055, -0.22, 0.0, 0.004, S.steel, 12, x));
  g.add(slab([[-0.244, -0.06, 0.014], [-0.214, -0.06, 0.012], [-0.214, 0.03, 0.012], [-0.244, 0.03, 0.014]], 0.048, S.polymer, [], 0.005));
  finishPart(g, 0.538, 0.054);

  const bolt = new THREE.Group();
  bolt.add(slab([[0.16, 0.004, 0.002], [0.22, 0.004, 0.002], [0.22, 0.02, 0.002], [0.16, 0.02, 0.002]], 0.006, S.chrome, [], 0.001, 0.021));
  const cock = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0065, 0.028, 12).rotateZ(Math.PI / 2), S.polymer);
  cock.position.set(-0.022, 0.025, -0.405);
  bolt.add(cock);
  finishPart(bolt);
  g.add(bolt);

  const mag = new THREE.Group();
  mag.add(slab([[0.165, -0.018, 0.003], [0.212, -0.018, 0.003], [0.228, -0.11, 0.06], [0.256, -0.2, 0.009], [0.214, -0.211, 0.009], [0.188, -0.118, 0.06]], 0.026, S.blued, [], 0.003));
  mag.add(tube(0.0044, 0.172, 0.206, -0.016, S.brass, 12));
  finishPart(mag);
  g.add(mag);

  return makeRig({
    gun: g, scale: 1.05, mag, bolt,
    rightPos: new THREE.Vector3(0.012, -0.082, -0.052),
    leftPos: new THREE.Vector3(-0.015, -0.024, -0.37),
    magGrab: new THREE.Vector3(-0.008, -0.135, -0.21),
    boltGrab: new THREE.Vector3(-0.026, 0.025, -0.405),
    boltTravel: 0.072,
    magDropDir: new THREE.Vector3(0, -0.96, -0.25),
    foreAimZ: -0.34,
  });
}

/** 4. Slot 5: AKM 7.62 Assault Rifle (sculpted rounded dust cover, palm-swell wooden handguard, round barrel/gas block, curved steel mag). */
export function buildAssaultRifleRig(): ArticulatedWeaponRig {
  const g = new THREE.Group(), S = MAT;
  // Stamped steel lower + rounded ribbed top dust cover
  g.add(slab([[-0.11, -0.03, 0.008], [0.31, -0.03, 0.006], [0.31, 0.016, 0.006], [-0.11, 0.016, 0.008]], 0.042, S.blued, [], 0.0045));
  g.add(tube(0.021, -0.095, 0.295, 0.022, S.steel, 18));
  // Contoured palm-swell walnut handguard + upper gas tube cover
  g.add(slab([[0.305, -0.028, 0.014], [0.575, -0.018, 0.014], [0.575, 0.024, 0.01], [0.305, 0.026, 0.01]], 0.048, S.wood, [], 0.008));
  g.add(tube(0.017, 0.315, 0.545, 0.038, S.darkWood, 16));
  // Gas tube, slanted gas block, precision tapered barrel & AKM slant brake
  g.add(tube(0.009, 0.3, 0.635, 0.042, S.steel, 16));
  g.add(slab([[0.61, 0.008, 0.004], [0.655, 0.008, 0.004], [0.64, 0.048, 0.005], [0.615, 0.048, 0.005]], 0.018, S.blued, [], 0.003));
  g.add(tube(0.0108, 0.56, 0.89, 0.01, S.steel, 18, 0, 0.0095), tube(0.0135, 0.88, 0.945, 0.01, S.blued, 16, 0, 0.012));
  // Protective front sight ears + glowing tritium post + rear tangent leaf sight
  for (const sx of [-0.0075, 0.0075]) g.add(slab([[0.805, 0.01, 0.002], [0.838, 0.01, 0.002], [0.83, 0.068, 0.004], [0.812, 0.068, 0.004]], 0.0032, S.steel, [], 0.0008, sx));
  g.add(slab([[0.818, 0.01, 0.001], [0.825, 0.01, 0.001], [0.823, 0.062, 0.001], [0.82, 0.062, 0.001]], 0.0032, S.steel, [], 0.0006));
  g.add(dot(0, 0.063, 0.821, 0.0016));
  for (const sx of [-0.0072, 0.0072]) g.add(slab([[0.24, 0.036, 0.002], [0.285, 0.036, 0.002], [0.282, 0.064, 0.003], [0.244, 0.064, 0.003]], 0.0045, S.blued, [], 0.0009, sx));
  // Ergonomic bakelite grip, trigger guard & sculpted wooden stock
  g.add(slab([[-0.052, -0.028, 0.008], [0.012, -0.028, 0.008], [-0.004, -0.072, 0.022], [-0.028, -0.142, 0.012], [-0.078, -0.13, 0.012], [-0.054, -0.064, 0.022]], 0.034, S.darkWood, [], 0.006));
  g.add(slab([[0.012, -0.028, 0.002], [0.075, -0.028, 0.002], [0.072, -0.044, 0.008], [0.058, -0.07, 0.01], [0.012, -0.066, 0.004]], 0.014, S.steel,
    [[[0.018, -0.034, 0.002], [0.066, -0.034, 0.002], [0.054, -0.06, 0.008], [0.018, -0.058, 0.003]]], 0.0018));
  g.add(slab([[-0.106, 0.03, 0.008], [-0.106, -0.028, 0.008], [-0.2, -0.062, 0.032], [-0.362, -0.094, 0.016], [-0.378, -0.09, 0.014], [-0.378, 0.042, 0.014], [-0.36, 0.047, 0.014], [-0.2, 0.036, 0.04]], 0.042, S.wood, [], 0.008));
  finishPart(g, 0.945, 0.063);

  const bolt = new THREE.Group();
  bolt.add(slab([[0.12, 0.012, 0.003], [0.225, 0.012, 0.003], [0.225, 0.031, 0.003], [0.12, 0.031, 0.003]], 0.008, S.chrome, [], 0.0015, 0.021));
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0058, 0.028, 12).rotateZ(Math.PI / 2), S.steel);
  handle.position.set(0.036, 0.022, -0.205);
  bolt.add(handle);
  finishPart(bolt);
  g.add(bolt);

  const mag = new THREE.Group();
  mag.add(slab([[0.075, -0.026, 0.004], [0.155, -0.026, 0.004], [0.184, -0.12, 0.07], [0.236, -0.225, 0.012], [0.178, -0.246, 0.012], [0.124, -0.134, 0.07]], 0.032, S.steel, [], 0.0035));
  for (const off of [-0.006, 0.006]) mag.add(slab([[0.095, -0.045, 0.003], [0.142, -0.045, 0.003], [0.195, -0.195, 0.04], [0.172, -0.205, 0.04]], 0.035, S.blued, [], 0.0015, off));
  mag.add(tube(0.0052, 0.09, 0.145, -0.022, S.brass, 12));
  finishPart(mag);
  g.add(mag);

  return makeRig({
    gun: g, scale: 0.96, mag, bolt,
    rightPos: new THREE.Vector3(0.012, -0.088, 0.028),
    leftPos: new THREE.Vector3(-0.015, -0.026, -0.43),
    magGrab: new THREE.Vector3(-0.01, -0.145, -0.16),
    boltGrab: new THREE.Vector3(0.038, 0.022, -0.205),
    boltTravel: 0.095,
    magDropDir: new THREE.Vector3(0, -0.92, -0.38),
    foreAimZ: -0.33,
  });
}

/** 5. Slot 6: SPAS-12 Tactical Combat Shotgun (ventilated barrel shroud, dual round tubes, moving pump + physical 12ga shell!). */
export function buildShotgunRig(): ArticulatedWeaponRig {
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[0, -0.032, 0.008], [0.23, -0.032, 0.006], [0.23, 0.025, 0.006], [0.014, 0.027, 0.012], [0, 0.018, 0.008]], 0.042, S.blued, [], 0.005));
  // Cylindrical barrel + perforated SPAS-12 tactical heatshield + under-slung magazine tube + barrel clamp
  g.add(tube(0.0118, 0.21, 0.83, 0.012, S.steel, 20), tube(0.0162, 0.23, 0.64, 0.014, S.blued, 18), tube(0.0128, 0.2, 0.77, -0.018, S.steel, 18));
  g.add(slab([[0.71, -0.03, 0.004], [0.745, -0.03, 0.004], [0.745, 0.024, 0.004], [0.71, 0.024, 0.004]], 0.03, S.blued, [], 0.003));
  for (const sx of [-0.0072, 0.0072]) g.add(slab([[0.035, 0.025, 0.001], [0.058, 0.025, 0.001], [0.055, 0.035, 0.002], [0.038, 0.035, 0.002]], 0.0045, S.steel, [], 0.0008, sx));
  g.add(dot(0, 0.029, 0.812, 0.0024));
  // Pistol grip + tactical stock (SPAS-12 iconic silhouette!)
  g.add(slab([[-0.038, -0.028, 0.006], [0.016, -0.028, 0.006], [0.004, -0.072, 0.018], [-0.016, -0.134, 0.01], [-0.062, -0.126, 0.01], [-0.046, -0.065, 0.018]], 0.034, S.polymer, [], 0.005));
  g.add(slab([[0.022, -0.03, 0.002], [0.11, -0.03, 0.002], [0.106, -0.046, 0.008], [0.092, -0.07, 0.012], [0.03, -0.068, 0.008]], 0.014, S.blued,
    [[[0.032, -0.035, 0.002], [0.098, -0.035, 0.002], [0.088, -0.06, 0.008], [0.038, -0.058, 0.005]]], 0.0018));
  g.add(slab([[0.0, 0.022, 0.008], [0.0, -0.026, 0.006], [-0.29, -0.078, 0.02], [-0.335, -0.076, 0.012], [-0.335, 0.032, 0.012], [-0.14, 0.024, 0.03]], 0.038, S.polymer, [], 0.006));
  finishPart(g, 0.83, 0.029);

  const bolt = new THREE.Group();
  bolt.add(slab([[0.105, -0.002, 0.002], [0.185, -0.002, 0.002], [0.185, 0.018, 0.002], [0.105, 0.018, 0.002]], 0.007, S.chrome, [], 0.001, 0.019));
  finishPart(bolt);
  g.add(bolt);

  const pump = new THREE.Group();
  pump.add(ridged(0.0245, 0.39, 0.61, -0.016, S.polymer, 9));
  for (const sx of [-0.014, 0.014]) pump.add(tube(0.003, 0.21, 0.4, -0.014, S.chrome, 10, sx));
  finishPart(pump);
  g.add(pump);

  const shell = new THREE.Group();
  shell.add(tube(0.0095, 0.0, 0.052, 0, S.shellRed, 14));
  shell.add(tube(0.0102, -0.014, 0.002, 0, S.brass, 14));
  finishPart(shell);
  shell.visible = false;
  g.add(shell);

  return makeRig({
    gun: g, scale: 1.0, bolt, pump, shell,
    rightPos: new THREE.Vector3(0.012, -0.082, 0.032),
    leftPos: new THREE.Vector3(-0.015, -0.032, -0.5),
    magGrab: new THREE.Vector3(-0.008, -0.045, -0.14),
    boltGrab: new THREE.Vector3(-0.015, -0.032, -0.4),
    boltTravel: 0.092,
    magDropDir: new THREE.Vector3(0, -1, 0),
    foreAimZ: -0.34,
  });
}

/** 6. Slot 7: SVD Dragunov Sniper Rifle (IGI 2 Iconic Sniper: vented walnut handguard, PSO-1 scope, long barrel, 10-rd steel mag). */
export function buildSniperRig(): ArticulatedWeaponRig {
  const g = new THREE.Group(), S = MAT;
  g.add(slab([[-0.09, -0.028, 0.007], [0.33, -0.028, 0.006], [0.33, 0.016, 0.006], [-0.09, 0.016, 0.007]], 0.038, S.blued, [], 0.004));
  g.add(tube(0.0195, -0.08, 0.32, 0.02, S.steel, 18));
  // Long contoured vented walnut handguard
  g.add(slab([[0.325, -0.024, 0.012], [0.69, -0.018, 0.012], [0.69, 0.032, 0.01], [0.325, 0.034, 0.01]], 0.044, S.wood,
    [[[0.37, 0.006, 0.004], [0.43, 0.006, 0.004], [0.43, 0.02, 0.004], [0.37, 0.02, 0.004]],
     [[0.46, 0.006, 0.004], [0.52, 0.006, 0.004], [0.52, 0.02, 0.004], [0.46, 0.02, 0.004]],
     [[0.55, 0.006, 0.004], [0.61, 0.006, 0.004], [0.61, 0.02, 0.004], [0.55, 0.02, 0.004]]], 0.006));
  g.add(tube(0.01, 0.68, 1.05, 0.008, S.steel, 18, 0, 0.0088), tube(0.013, 1.04, 1.135, 0.008, S.blued, 16));
  g.add(slab([[1.0, 0.008, 0.002], [1.03, 0.008, 0.002], [1.024, 0.056, 0.003], [1.006, 0.056, 0.003]], 0.004, S.steel, [], 0.0008));
  // Dragunov skeletonized thumbhole walnut stock + leather cheek pad
  g.add(slab([[-0.088, 0.024, 0.008], [-0.088, -0.028, 0.006], [-0.035, -0.075, 0.02], [-0.058, -0.135, 0.012], [-0.11, -0.132, 0.012], [-0.365, -0.095, 0.014], [-0.39, -0.088, 0.012], [-0.39, 0.036, 0.012], [-0.21, 0.028, 0.022]], 0.038, S.wood,
    [[[-0.125, -0.018, 0.014], [-0.31, -0.014, 0.014], [-0.32, -0.068, 0.014], [-0.13, -0.092, 0.016]]], 0.006));
  g.add(slab([[-0.28, 0.028, 0.007], [-0.17, 0.028, 0.007], [-0.175, 0.054, 0.008], [-0.275, 0.054, 0.008]], 0.044, S.polymer, [], 0.005));
  g.add(slab([[0.0, -0.026, 0.002], [0.062, -0.026, 0.002], [0.058, -0.062, 0.008], [0.004, -0.06, 0.008]], 0.013, S.steel,
    [[[0.008, -0.032, 0.002], [0.052, -0.032, 0.002], [0.048, -0.054, 0.005], [0.01, -0.053, 0.005]]], 0.0015));
  // Side-mounted PSO-1 optical sniper scope with sunshade, turrets & coated glass lenses
  g.add(slab([[0.02, 0.01, 0.003], [0.16, 0.01, 0.003], [0.15, 0.068, 0.006], [0.03, 0.068, 0.006]], 0.008, S.steel, [], 0.0015, -0.019));
  g.add(tube(0.0175, -0.04, 0.255, 0.074, S.steel, 22), tube(0.023, 0.19, 0.285, 0.074, S.blued, 22), tube(0.0205, -0.098, -0.035, 0.074, S.polymer, 18));
  g.add(tube(0.0195, 0.282, 0.286, 0.074, S.lens, 20), tube(0.0165, -0.099, -0.095, 0.074, S.lens, 18));
  const turretTop = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.018, 14), S.blued);
  turretTop.position.set(0, 0.096, -0.105); g.add(turretTop);
  const turretSide = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.016, 14).rotateZ(Math.PI / 2), S.blued);
  turretSide.position.set(0.022, 0.074, -0.105); g.add(turretSide);
  finishPart(g, 1.135, 0.074);

  const bolt = new THREE.Group();
  bolt.add(slab([[0.11, 0.008, 0.002], [0.23, 0.008, 0.002], [0.23, 0.026, 0.002], [0.11, 0.026, 0.002]], 0.007, S.chrome, [], 0.0012, 0.019));
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0058, 0.026, 12).rotateZ(Math.PI / 2), S.steel);
  handle.position.set(0.033, 0.018, -0.21);
  bolt.add(handle);
  finishPart(bolt);
  g.add(bolt);

  const mag = new THREE.Group();
  mag.add(slab([[0.095, -0.024, 0.003], [0.195, -0.024, 0.003], [0.208, -0.118, 0.008], [0.106, -0.126, 0.008]], 0.026, S.steel, [], 0.0025));
  mag.add(tube(0.0055, 0.11, 0.18, -0.021, S.brass, 12));
  finishPart(mag);
  g.add(mag);

  return makeRig({
    gun: g, scale: 0.94, mag, bolt,
    rightPos: new THREE.Vector3(0.012, -0.082, 0.055),
    leftPos: new THREE.Vector3(-0.015, -0.024, -0.46),
    magGrab: new THREE.Vector3(-0.008, -0.095, -0.155),
    boltGrab: new THREE.Vector3(0.034, 0.018, -0.21),
    boltTravel: 0.095,
    magDropDir: new THREE.Vector3(0, -0.96, -0.26),
    foreAimZ: -0.24,
  });
}

const GUARD_RIFLE_MAT = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.44,
  metalness: 0.48,
  normalMap: MICRO_NORM,
  normalScale: new THREE.Vector2(0.24, 0.24),
});

let rifleTemplate: THREE.Group | null = null;
let sniperGuardTemplate: THREE.Group | null = null;
/** Assault/sniper rifle carried by guards & dropped on the ground (1 single vertex-colored draw call & lightweight 3rd-person mesh). */
export function buildGuardRifle(withScope = false) {
  if (withScope && sniperGuardTemplate) return sniperGuardTemplate.clone();
  if (!withScope && rifleTemplate) return rifleTemplate.clone();
  const geos: THREE.BufferGeometry[] = [];
  const col = new THREE.Color();
  const push = (geo: THREE.BufferGeometry, hex: number, x = 0, y = 0, z = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    if (x || y || z) g.translate(x, y, z);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    col.setHex(hex);
    const n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    geos.push(g);
  };
  const box = (w: number, h: number, l: number, u0: number, v: number, hex: number, rx = 0) => {
    const b = new THREE.BoxGeometry(w, h, l);
    if (rx) b.rotateX(rx);
    push(b, hex, 0, v, -(u0 + l * 0.5));
  };
  const cyl = (r: number, u0: number, u1: number, v: number, hex: number, seg = 8) => {
    const c = new THREE.CylinderGeometry(r, r, u1 - u0, seg);
    c.rotateX(-Math.PI / 2);
    push(c, hex, 0, v, -(u0 + u1) * 0.5);
  };

  // Receiver, dust cover, wood handguard, gas tube, barrel, muzzle brake, curved mag, pistol grip & wood stock
  box(0.044, 0.068, 0.42, -0.11, 0.004, 0x22262b);
  box(0.050, 0.068, 0.27, 0.29, 0.004, 0x714426);
  cyl(0.008, 0.30, 0.62, 0.048, 0x2b3036, 6);
  cyl(0.011, 0.55, withScope ? 1.05 : 0.86, 0.012, 0x22262b, 8);
  cyl(0.015, withScope ? 1.04 : 0.85, withScope ? 1.13 : 0.95, 0.012, 0x2b3036, 8);
  box(0.008, 0.065, 0.025, 0.77, 0.036, 0x2b3036);
  box(0.032, 0.21, 0.072, 0.11, -0.125, 0x2a2f35, 0.26);
  box(0.032, 0.115, 0.048, -0.055, -0.082, 0x4c2e1b, -0.24);
  box(0.042, 0.118, 0.27, -0.378, -0.022, 0x714426, 0.12);
  if (withScope) cyl(0.022, 0.02, 0.34, 0.085, 0x16191d, 8);

  const merged = mergeGeometries(geos, false)!;
  for (const g of geos) g.dispose();
  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, GUARD_RIFLE_MAT);
  mesh.castShadow = true;
  const g = new THREE.Group();
  g.add(mesh);
  g.userData.muzzleU = withScope ? 1.13 : 0.95;
  g.userData.sightY = 0.066;
  if (withScope) { sniperGuardTemplate = g; return sniperGuardTemplate.clone(); }
  rifleTemplate = g;
  return rifleTemplate.clone();
}

export const GUN_MATS = MAT;
