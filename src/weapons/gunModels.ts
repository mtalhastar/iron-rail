import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { gunNormalMap } from '../world/textures';
import { sculptAkm, sculptMats, sculptSvd } from './sculpted';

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
  glove: new THREE.MeshStandardMaterial({ color: 0x1c1f1d, roughness: 0.78, metalness: 0.05, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.42, 0.42) }),
  glovePad: new THREE.MeshStandardMaterial({ color: 0x2b302d, roughness: 0.58, metalness: 0.16, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.48, 0.48) }),
  sleeve: new THREE.MeshStandardMaterial({ color: 0x2d3629, roughness: 0.88, metalness: 0.02, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.48, 0.48) }),
  skin: new THREE.MeshStandardMaterial({ color: 0xb8815f, roughness: 0.7, metalness: 0.0, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.18, 0.18), envMapIntensity: 0.45 }),
  skinShadow: new THREE.MeshStandardMaterial({ color: 0x9e6a4a, roughness: 0.74, metalness: 0.0, normalMap: MICRO_NORM, normalScale: new THREE.Vector2(0.18, 0.18), envMapIntensity: 0.42 }),
  nail: new THREE.MeshStandardMaterial({ color: 0xd4ad96, roughness: 0.46, metalness: 0.03, envMapIntensity: 0.55 }),
  watchDial: new THREE.MeshStandardMaterial({ color: 0x14221c, roughness: 0.18, metalness: 0.75, emissive: 0x123828, emissiveIntensity: 0.7 }),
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
  muzzleY: number;
  isGlb?: boolean;
  /** Reflex optics get a collimated dot drawn on the true aim axis while aiming. */
  reflex?: boolean;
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

/**
 * Anatomically sculpted human tactical operator hand + bare tanned forearm + rolled BDU sleeve + fingerless combat glove.
 * Anchored at palm `(0,0,0)` with distinct trigger-hand (`right`) and support-cradle (`left`) finger poses,
 * multi-phalanx curled human fingers, knuckles, fingernails, thumb muscles, and a tactical wrist watch on the left wrist.
 */
export function buildTacticalHand(side: 'left' | 'right'): THREE.Group {
  const s = side === 'right' ? 1 : -1;
  const g = new THREE.Group();
  const up = new THREE.Vector3(0, 1, 0);

  const limb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, mat: THREE.Material, sx = 1, sz = 1, seg = 16) => {
    const dir = to.clone().sub(from), len = dir.length();
    const cyl = new THREE.CylinderGeometry(r1, r0, len, seg);
    if (sx !== 1 || sz !== 1) cyl.scale(sx, 1, sz);
    const m = new THREE.Mesh(cyl, mat);
    m.position.copy(from).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(up, dir.normalize());
    return m;
  };
  const joint = (p: THREE.Vector3, rx: number, ry: number, rz: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), mat);
    m.scale.set(rx, ry, rz);
    m.position.copy(p);
    return m;
  };
  // Multi-phalanx articulated human finger (proximal gloved base -> bare skin middle -> distal tip + fingernail!)
  const addFinger = (
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
    radius: number,
    gloveBase = true
  ) => {
    g.add(limb(p0, p1, radius * 1.06, radius * 0.96, gloveBase ? MAT.glove : MAT.skin, 1, 1, 10));
    g.add(joint(p1, radius * 0.98, radius * 0.96, radius * 0.98, MAT.skinShadow));
    g.add(limb(p1, p2, radius * 0.92, radius * 0.84, MAT.skin, 1, 1, 10));
    g.add(joint(p2, radius * 0.84, radius * 0.84, radius * 0.84, MAT.skinShadow));
    g.add(limb(p2, p3, radius * 0.82, radius * 0.68, MAT.skin, 1, 1, 10));
    g.add(joint(p3, radius * 0.68, radius * 0.62, radius * 0.68, MAT.skin));
    // Subtle human fingernail plate on outer dorsal tip
    const tipDir = p3.clone().sub(p2).normalize();
    const nail = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.52, 8, 6), MAT.nail);
    nail.scale.set(0.95, 0.35, 1.15);
    nail.position.copy(p3).addScaledVector(tipDir, -radius * 0.28).add(new THREE.Vector3(s * radius * 0.22, radius * 0.44, 0));
    g.add(nail);
  };

  // Forearm path: rolled olive BDU sleeve -> fuller muscular tanned human forearm -> wrist -> fingerless combat glove -> palm
  const elbow = new THREE.Vector3(s * 0.22, -0.23, 0.35);
  const sleeveRoll = new THREE.Vector3(s * 0.088, -0.082, 0.145);
  const wrist = new THREE.Vector3(s * 0.028, -0.02, 0.052);
  const gloveStart = new THREE.Vector3(s * 0.018, -0.014, 0.035);
  const palmCenter = new THREE.Vector3(s * 0.004, -0.004, -0.002);

  // 1. Rolled combat sleeve + thick folded BDU cloth cuff (frames edge naturally)
  g.add(limb(elbow, sleeveRoll, 0.056, 0.047, MAT.sleeve, 1.06, 0.94));
  const cuffDir = wrist.clone().sub(elbow).normalize();
  const cuffRing = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0095, 10, 18), MAT.sleeve);
  cuffRing.position.copy(sleeveRoll);
  cuffRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), cuffDir);
  g.add(cuffRing);

  // 2. Muscular tapered bare human skin forearm + oval wrist contour
  g.add(limb(sleeveRoll, wrist, 0.041, 0.031, MAT.skin, 1.14, 0.88));
  g.add(joint(wrist, 0.031, 0.025, 0.029, MAT.skinShadow));

  // Tactical field watch on left bare wrist
  if (side === 'left') {
    const watchPos = sleeveRoll.clone().lerp(wrist, 0.72);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0335, 0.0335, 0.017, 16), MAT.polymer);
    band.scale.set(1.14, 1, 0.9);
    band.position.copy(watchPos);
    band.quaternion.setFromUnitVectors(up, cuffDir);
    g.add(band);
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0185, 0.0085, 16), MAT.blued);
    bezel.position.copy(watchPos).add(new THREE.Vector3(-0.006, 0.028, 0));
    bezel.rotation.set(0.25, 0, 0.35);
    g.add(bezel);
    const face = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0145, 0.0095, 14), MAT.watchDial);
    face.position.copy(bezel.position);
    face.rotation.copy(bezel.rotation);
    g.add(face);
  }

  // 3. Fingerless tactical glove wrist strap + sculpted metacarpal palm & backhand + molded carbon knuckle guard
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.033, 0.02, 16), MAT.polymer);
  strap.scale.set(1.14, 1, 0.88);
  strap.position.copy(gloveStart);
  strap.quaternion.setFromUnitVectors(up, cuffDir);
  g.add(strap);
  g.add(limb(gloveStart, palmCenter, 0.031, 0.026, MAT.glove, 1.15, 0.74));

  // Sculpted anatomical palm core + thenar (thumb base) & hypothenar (pinky edge) muscle pads
  const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), MAT.glove);
  palm.scale.set(0.02, 0.036, 0.033);
  palm.position.set(s * 0.005, -0.004, -0.006);
  g.add(palm);

  const thenar = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), MAT.glovePad);
  thenar.scale.set(0.015, 0.022, 0.022);
  thenar.position.set(-s * 0.004, 0.008, 0.002);
  g.add(thenar);

  // Molded carbon knuckle armor ridge across the back of the hand
  for (let i = 0; i < 4; i++) {
    const kn = new THREE.Mesh(new THREE.SphereGeometry(0.0072, 10, 8), MAT.glovePad);
    kn.scale.set(0.75, 0.95, 1.05);
    kn.position.set(s * 0.019, 0.019 - i * 0.0145, -0.022 + i * 0.0025);
    g.add(kn);
  }

  // 4. Anatomically posed bare human skin fingers + thumb!
  if (side === 'right') {
    // RIGHT TRIGGER HAND: Thumb wraps across upper backstrap; index extends along trigger/frame; 3 fingers curl tightly around grip
    addFinger(
      new THREE.Vector3(-0.002, 0.016, 0.006),
      new THREE.Vector3(-0.015, 0.024, -0.008),
      new THREE.Vector3(-0.023, 0.022, -0.026),
      new THREE.Vector3(-0.024, 0.016, -0.04),
      0.0082,
      false
    );
    // Extended trigger index finger (bare skin curving cleanly toward trigger)
    addFinger(
      new THREE.Vector3(0.014, 0.019, -0.024),
      new THREE.Vector3(0.013, 0.018, -0.046),
      new THREE.Vector3(0.004, 0.015, -0.064),
      new THREE.Vector3(-0.008, 0.012, -0.072),
      0.0068,
      true
    );
    // Middle, ring, pinky fingers curled tightly around pistol grip
    const curlSpecs = [
      { y: 0.004, len: 1.02, r: 0.007 },
      { y: -0.011, len: 0.95, r: 0.0065 },
      { y: -0.025, len: 0.82, r: 0.0058 },
    ];
    for (const f of curlSpecs) {
      addFinger(
        new THREE.Vector3(0.013, f.y, -0.021),
        new THREE.Vector3(0.009, f.y - 0.002, -0.021 - 0.024 * f.len),
        new THREE.Vector3(-0.012, f.y - 0.003, -0.024 - 0.022 * f.len),
        new THREE.Vector3(-0.022, f.y - 0.002, -0.014 - 0.012 * f.len),
        f.r,
        true
      );
    }
  } else {
    // LEFT SUPPORT HAND: Cupped underneath forend/slide with thumb angled forward along left side & 4 curved human skin fingers cradling right side
    addFinger(
      new THREE.Vector3(-0.006, 0.014, 0.004),
      new THREE.Vector3(-0.016, 0.024, -0.014),
      new THREE.Vector3(-0.015, 0.027, -0.036),
      new THREE.Vector3(-0.01, 0.026, -0.052),
      0.0082,
      false
    );
    const supportSpecs = [
      { z: -0.026, y: -0.004, len: 0.98, r: 0.0068 },
      { z: -0.014, y: -0.009, len: 1.04, r: 0.007 },
      { z: -0.002, y: -0.014, len: 0.96, r: 0.0065 },
      { z: 0.01, y: -0.018, len: 0.82, r: 0.0058 },
    ];
    for (const f of supportSpecs) {
      addFinger(
        new THREE.Vector3(-0.008, f.y - 0.006, f.z),
        new THREE.Vector3(0.012, f.y - 0.006, f.z - 0.006),
        new THREE.Vector3(0.026 * f.len, f.y + 0.009, f.z - 0.009),
        new THREE.Vector3(0.024 * f.len, f.y + 0.024 * f.len, f.z - 0.01),
        f.r,
        true
      );
    }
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
  const muzzleY = sightY * 0.55;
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
    aimPos, muzzleZ, muzzleY,
  };
}

/**
 * Calibration specs for full 3D PBR `.glb` weapon models (`public/models/weapons/*.glb`):
 * - `length`: real-world model length along barrel axis (metres, pre-rig-scale)
 * - `gripZFrac`: fraction from rear (0) to muzzle (1) where the trigger/grip anchor sits at `(0,0,0)`
 * - `barrelYFrac`: fraction from bottom (0) to top (1) where the barrel centerline sits at `y=0`
 * - `flipY`: if the GLB was exported pointing along `+Z` instead of `-Z`, auto-detector or explicit flip turns it forward
 */
const GLB_WEAPON_SPECS: Record<string, {
  length: number; gripZFrac: number; barrelYFrac: number;
  rightPos: [number, number, number]; leftPos: [number, number, number];
  aimYOffset?: number; aimZ?: number; rot?: [number, number, number];
  /** Force the 180 deg turn when the muzzle auto-detector guesses wrong. */
  flip?: boolean;
  /** Sights fitted on top of the model: `y` = sight line, `rear`/`front` = z, `base` = top of the gun there. All in holder metres. */
  sight?: { kind: 'iron' | 'ring' | 'reflex'; y: number; base: number; rear: number; front?: number; frontBase?: number };
  /** Bolt-on suppressor: radius and length, ends 4 cm past the model's muzzle. */
  can?: [number, number];
}> = {
  knife:   { length: 0.31, gripZFrac: 0.30, barrelYFrac: 0.50, rightPos: [0.008, -0.015, 0.02], leftPos: [-0.095, -0.065, -0.02], aimZ: -0.34, rot: [0.35, -0.22, 0.14] },
  pistol:  { length: 0.35, gripZFrac: 0.24, barrelYFrac: 0.74, rightPos: [0.012, -0.062, -0.014], leftPos: [-0.014, -0.072, -0.022], aimZ: -0.33, sight: { kind: 'iron', y: 0.055, base: 0.038, rear: 0.036, front: -0.15, frontBase: 0.038 } },
  deagle:  { length: 0.29, gripZFrac: 0.24, barrelYFrac: 0.72, rightPos: [0.012, -0.066, -0.012], leftPos: [-0.014, -0.076, -0.02], aimZ: -0.32, sight: { kind: 'iron', y: 0.046, base: 0.029, rear: 0.022, front: -0.2, frontBase: 0.029 } },
  smg:     { length: 0.64, gripZFrac: 0.38, barrelYFrac: 0.70, rightPos: [0.014, -0.056, -0.005], leftPos: [-0.016, -0.028, -0.24], aimZ: -0.13, sight: { kind: 'reflex', y: 0.09, base: 0.043, rear: -0.1 } },
  shotgun: { length: 0.94, gripZFrac: 0.37, barrelYFrac: 0.72, rightPos: [0.014, -0.056, -0.002], leftPos: [-0.016, -0.024, -0.38], aimZ: -0.25, sight: { kind: 'ring', y: 0.07, base: 0.05, rear: -0.02, front: -0.57, frontBase: 0.05 } },
};

/**
 * Detect whether a Z-aligned firearm/knife GLB has its muzzle/blade tip at `-Z` or `+Z`
 * by measuring the vertical Y-extent of vertices in the front 25% vs rear 25% slices
 * (the muzzle/blade tip is always vertically slimmer than the grip/buttstock/guard!).
 */
function detectMuzzleAtPlusZ(root: THREE.Object3D, minZ: number, maxZ: number): boolean {
  const span = Math.max(1e-4, maxZ - minZ);
  const cutNeg = minZ + span * 0.25;
  const cutPos = maxZ - span * 0.25;
  let negMinY = 1e9, negMaxY = -1e9, posMinY = 1e9, posMaxY = -1e9;
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry?.attributes?.position) return;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      if (v.z <= cutNeg) { if (v.y < negMinY) negMinY = v.y; if (v.y > negMaxY) negMaxY = v.y; }
      else if (v.z >= cutPos) { if (v.y < posMinY) posMinY = v.y; if (v.y > posMaxY) posMaxY = v.y; }
    }
  });
  const negH = negMaxY > negMinY ? negMaxY - negMinY : 1;
  const posH = posMaxY > posMinY ? posMaxY - posMinY : 1;
  return posH < negH; // true => thinner muzzle end is currently at +Z, so rotate 180 deg around Y!
}

/** Low-gloss sight metal: dark on purpose so the sight picture reads against bright sky. */
const SIGHT_MAT = new THREE.MeshStandardMaterial({ color: 0x0d0f11, roughness: 0.72, metalness: 0.25, envMapIntensity: 0.35 });
const GLASS_MAT = new THREE.MeshBasicMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide });

/** Build sights whose line of sight is exactly (x 0, y `s.y`), so aiming puts them on the bullet path for every gun. */
function buildSights(s: NonNullable<(typeof GLB_WEAPON_SPECS)[string]['sight']>): THREE.Group {
  const g = new THREE.Group();
  const post = (x: number, w: number, y0: number, y1: number, z: number, d: number, mat: THREE.Material = SIGHT_MAT) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, y1 - y0, d), mat); m.position.set(x, (y0 + y1) / 2, z); g.add(m);
  };
  if (s.kind === 'reflex') {
    const w = 0.048, h = 0.04, rim = new THREE.Shape(), hole = new THREE.Path();
    const rr = (p: THREE.Path, hw: number, hh: number, r: number) => {
      p.moveTo(-hw + r, -hh); p.lineTo(hw - r, -hh); p.quadraticCurveTo(hw, -hh, hw, -hh + r); p.lineTo(hw, hh - r); p.quadraticCurveTo(hw, hh, hw - r, hh);
      p.lineTo(-hw + r, hh); p.quadraticCurveTo(-hw, hh, -hw, hh - r); p.lineTo(-hw, -hh + r); p.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    };
    rr(rim, w / 2 + 0.0028, h / 2 + 0.0028, 0.011); rr(hole, w / 2, h / 2, 0.009); rim.holes.push(hole);
    const frame = new THREE.Mesh(new THREE.ExtrudeGeometry(rim, { depth: 0.02, bevelEnabled: true, bevelSize: 0.0008, bevelThickness: 0.0008, bevelSegments: 2, curveSegments: 8 }), SIGHT_MAT);
    frame.position.set(0, s.y, s.rear - 0.01); g.add(frame);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), GLASS_MAT); glass.position.set(0, s.y, s.rear); g.add(glass);
    const by = s.y - h / 2 - 0.002;
    post(0, 0.015, s.base - 0.012, by, s.rear + 0.005, 0.07);
    post(0.019, 0.008, by - 0.012, by - 0.002, s.rear + 0.012, 0.016);
    return g;
  }
  const fz = s.front!, fb = s.frontBase!;
  if (s.kind === 'ring') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0105, 0.0019, 10, 28), SIGHT_MAT); ring.position.set(0, s.y, s.rear); g.add(ring);
    post(0, 0.009, s.base - 0.006, s.y - 0.0105, s.rear, 0.02);
    post(0, 0.0034, fb - 0.004, s.y, fz, 0.008);
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 12, 8), MAT.amberDot); bead.position.set(0, s.y - 0.001, fz + 0.005); g.add(bead);
    return g;
  }
  // Notch + post: tops level with the sight line, three tritium dots
  post(0, 0.021, s.base - 0.004, s.y - 0.0075, s.rear, 0.009);
  for (const x of [-0.0068, 0.0068]) {
    post(x, 0.0074, s.y - 0.008, s.y, s.rear, 0.009);
    g.add(dot(x, s.y - 0.0036, -(s.rear + 0.0048), 0.0011));
  }
  post(0, 0.0036, fb - 0.004, s.y, fz, 0.007);
  g.add(dot(0, s.y - 0.003, -(fz + 0.0038), 0.0014));
  return g;
}

/**
 * Upgrade an `ArticulatedWeaponRig` with a loaded full 3D PBR `.glb` weapon mesh while preserving
 * realistic human hands, physical reload magazine/shell extraction, recoil, and muzzle flash anchors.
 */
/** Gloved arms cut from the soldier model with fingers baked around a grip: r_grip, r_fist, l_fore, l_pistol. Filled by loadAssets. */
export const armMeshes: Record<string, THREE.Mesh> = {};

/** Swap the simple sculpted hands for the real ones. */
function fitArms(rig: ArticulatedWeaponRig, id: string, env: THREE.Texture | null) {
  const R = armMeshes[id === 'knife' ? 'r_fist' : 'r_grip'], L = armMeshes[id === 'pistol' || id === 'deagle' ? 'l_pistol' : 'l_fore']; if (!R || !L) return;
  for (const [h, src] of [[rig.rightHand, R], [rig.leftHand, L]] as const) {
    for (const c of [...h.children]) h.remove(c);
    const m = src.clone(), mat = m.material as THREE.MeshStandardMaterial; mat.envMap = env; mat.envMapIntensity = 0.45; m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false; h.add(m);
  }
  if (id === 'knife') rig.leftHand.visible = false;
}

export function attachGlbWeaponToRig(rig: ArticulatedWeaponRig, id: string, glbScene: THREE.Group, env: THREE.Texture | null = null) {
  fitArms(rig, id, env);
  const spec = GLB_WEAPON_SPECS[id];
  if (!spec) return;

  const model = glbScene.clone(true);
  model.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (std && std.isMeshStandardMaterial) {
        // Parkerised gunmetal, not chrome: the dusk sky is very bright in the env map
        std.envMap = env; // envMapIntensity only counts for a material's own env map
        std.envMapIntensity = 0.6;
        std.roughnessMap = std.metalnessMap = null; std.metalness = 0.3; std.roughness = 0.6; std.normalScale.setScalar(0.45); std.needsUpdate = true;
      }
    }
  });

  // Measure raw bounds and orient barrel strictly toward -Z (forward away from camera)
  const rawBox = new THREE.Box3().setFromObject(model);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const wrap = new THREE.Group();
  wrap.add(model);

  // If longest horizontal axis is X instead of Z, rotate 90 deg so weapon runs along Z
  if (rawSize.x > rawSize.z * 1.15) {
    model.rotation.y = Math.PI / 2;
    wrap.updateMatrixWorld(true);
    rawBox.setFromObject(wrap);
    rawSize.copy(rawBox.getSize(new THREE.Vector3()));
  }
  if (detectMuzzleAtPlusZ(wrap, rawBox.min.z, rawBox.max.z) !== !!spec.flip) {
    model.rotation.y += Math.PI;
    wrap.updateMatrixWorld(true);
    rawBox.setFromObject(wrap);
    rawSize.copy(rawBox.getSize(new THREE.Vector3()));
  }

  // Scale to authentic real-world weapon length (accounting for rig.gun.scale)
  const gunScale = rig.gun.scale.x || 1;
  const targetLen = spec.length / gunScale;
  const sc = targetLen / Math.max(0.05, rawSize.z);
  model.scale.multiplyScalar(sc);
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrap);
  const sz = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  // Position so grip sits at (0,0,0), barrel centerline sits near y=0, and muzzle extends toward -Z
  const gripWorldZ = box.max.z - sz.z * spec.gripZFrac;
  const barrelWorldY = box.min.y + sz.y * spec.barrelYFrac;
  model.position.x -= center.x;
  model.position.y -= barrelWorldY;
  model.position.z -= gripWorldZ;
  if (spec.rot) wrap.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);

  // Remove old procedural static receiver meshes from rig.gun, keeping articulated mag/shell for reload animation!
  for (const child of [...rig.gun.children]) {
    if (child === rig.mag || child === rig.shell) continue;
    rig.gun.remove(child);
  }
  rig.bolt = undefined;
  rig.pump = undefined;
  rig.gun.add(wrap);
  rig.isGlb = true;
  if (rig.mag) rig.mag.visible = false; // hidden while seated inside GLB; pops out visibly in left hand during reloads!

  // Update hand rest poses, ADS sight alignment, and exact barrel muzzle anchor
  rig.rightRest.set(spec.rightPos[0], spec.rightPos[1], spec.rightPos[2]);
  rig.leftRest.set(spec.leftPos[0], spec.leftPos[1], spec.leftPos[2]);
  rig.rightHand.position.copy(rig.rightRest);
  rig.leftHand.position.copy(rig.leftRest);

  rig.holder.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(wrap);
  // finalBox is already in rig.holder space (scaled by rig.gun.scale) — do not double-scale!
  rig.muzzleZ = finalBox.min.z;
  rig.muzzleY = finalBox.min.y + (finalBox.max.y - finalBox.min.y) * Math.min(0.86, spec.barrelYFrac + 0.08);
  if (spec.can) {
    const [cr, cl] = spec.can, z1 = finalBox.min.z - 0.04;
    const can = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, cl, 24).rotateX(Math.PI / 2), SIGHT_MAT);
    can.position.set(0, 0.004, z1 + cl / 2); rig.holder.add(can);
    for (let i = 0; i < 5; i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(cr, 0.0012, 6, 24), SIGHT_MAT); band.position.set(0, 0.004, z1 + 0.02 + i * 0.045); rig.holder.add(band);
    }
    rig.muzzleZ = z1; rig.muzzleY = 0.004;
  }
  if (spec.sight) { const sg = buildSights(spec.sight); sg.scale.setScalar(1 / gunScale); rig.gun.add(sg); }
  rig.reflex = spec.sight?.kind === 'reflex';
  const sightY = spec.sight?.y ?? spec.aimYOffset ?? (finalBox.max.y * 0.85);
  rig.aimPos.set(0, -sightY, spec.aimZ ?? rig.aimPos.z);
}

/** AKM and SVD: put the sculpted model (see sculpted.ts) in place of the simple one, with moving bolt and magazine. */
export function attachSculpt(rig: ArticulatedWeaponRig, id: 'rifle' | 'sniper', env: THREE.Texture | null) {
  fitArms(rig, id, env);
  const k = id === 'rifle' ? sculptAkm(true) : sculptSvd(true), spec = SCULPT[id]; for (const m of Object.values(sculptMats())) m.envMap = env;
  rig.gun.clear(); rig.gun.scale.setScalar(1); rig.gun.add(k.body, k.bolt, k.mag); k.mag.position.copy(k.magPos);
  rig.mag = k.mag; rig.bolt = k.bolt; rig.magRest.copy(k.magPos); rig.boltRest.set(0, 0, 0); rig.boltTravel = 0.07; rig.boltGrab.copy(k.boltGrab); rig.magGrab.copy(k.magPos).add(new THREE.Vector3(-0.012, -0.075, -0.03));
  rig.rightRest.fromArray(spec.right); rig.leftRest.fromArray(spec.left); rig.rightHand.position.copy(rig.rightRest); rig.leftHand.position.copy(rig.leftRest);
  rig.muzzleZ = k.muzzleZ; rig.muzzleY = 0; rig.aimPos.set(0, -spec.sightY, spec.aimZ);
  if (spec.sight) { rig.gun.add(buildSights(spec.sight)); rig.reflex = true; }
}
const SCULPT = {
  rifle: { right: [0.014, -0.058, -0.005], left: [-0.012, -0.03, -0.3], sightY: 0.07, aimZ: -0.13, sight: { kind: 'reflex', y: 0.07, base: 0.038, rear: -0.065 } },
  sniper: { right: [0.014, -0.066, -0.002], left: [-0.012, -0.026, -0.36], sightY: 0.09, aimZ: -0.12, sight: undefined },
} satisfies Record<string, { right: number[]; left: number[]; sightY: number; aimZ: number; sight?: Parameters<typeof buildSights>[0] }>;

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

let rifleTemplate: THREE.Group | null = null;
let sniperGuardTemplate: THREE.Group | null = null;
/** Rifle or Dragunov carried by guards and dropped on the ground: the light build of the player's own gun. */
export function buildGuardRifle(withScope = false) {
  const had = withScope ? sniperGuardTemplate : rifleTemplate; if (had) return had.clone();
  const k = withScope ? sculptSvd(false) : sculptAkm(false), h = new THREE.Group(); k.mag.position.copy(k.magPos);
  // One mesh per material: bolt and magazine never move on these
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const part of [k.body, k.bolt, k.mag]) for (const o of part.children) { const m = o as THREE.Mesh; if (part === k.mag) m.geometry.translate(k.magPos.x, k.magPos.y, k.magPos.z); const mt = m.material as THREE.Material; by.has(mt) ? by.get(mt)!.push(m.geometry) : by.set(mt, [m.geometry]); }
  for (const [mt, l] of by) { const m = new THREE.Mesh(mergeGeometries(l, false)!, mt); m.castShadow = true; h.add(m); }
  h.userData.muzzleZ = k.muzzleZ; if (withScope) sniperGuardTemplate = h; else rifleTemplate = h; return h.clone();
}
