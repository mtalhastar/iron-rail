import { useProbes } from '../world/probes';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { armMeshes, buildGuardRifle } from '../weapons/gunModels';
import type { WeaponId } from '../weapons/defs';
import { loadScans } from '../world/textures';
import { natureAssets } from '../world/nature';
import { Ragdoll } from './ragdoll';
import grips from './grips.json';

type Skin = 'a' | 'b' | 'sniper' | 'officer';
export const assets: { soldiers: Partial<Record<Skin, GLTF>>; clips: THREE.AnimationClip[]; weapons: Partial<Record<WeaponId, THREE.Group>> } = { soldiers: {}, clips: [], weapons: {} };

export async function loadAssets() {
  const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder);
  const tryLoad = async (url: string) => { try { return await l.loadAsync(url); } catch { return undefined; } };
  const WEAPON_IDS: WeaponId[] = ['knife', 'pistol', 'deagle', 'smg', 'shotgun'], SKINS: Skin[] = ['a', 'b', 'sniper', 'officer'];
  const leaf = async (u: string) => { try { const t = await new THREE.TextureLoader().loadAsync(u); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; } catch { return undefined; } };
  const natureP = Promise.all([leaf('/textures/fir.webp'), leaf('/textures/pine.webp'), tryLoad('/models/rocks.glb'), tryLoad('/models/shrubs.glb'), loadScans()])
    .then(([fir, pine, rocks, shrubs]) => { Object.assign(natureAssets, { fir, pine, rocks, shrubs }); });
  const [clips, arms, soldiers, wGlbs] = await Promise.all([
    tryLoad('/models/soldier_clips.glb'), tryLoad('/models/arms.glb'),
    Promise.all(SKINS.map(k => tryLoad(`/models/soldier_${k}.glb`))), Promise.all(WEAPON_IDS.map(id => tryLoad(`/models/weapons/${id}.glb`))),
  ]);
  await natureP;
  if (clips && soldiers.every(Boolean)) { SKINS.forEach((k, i) => { assets.soldiers[k] = soldiers[i]; }); assets.clips = clips.animations; }
  arms?.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) armMeshes[m.name] = m; });
  WEAPON_IDS.forEach((id, i) => { const g = wGlbs[i]; if (g?.scene) assets.weapons[id] = g.scene; });
}

export function makeWorldRifle() { return buildGuardRifle(); }

const V = () => new THREE.Vector3(), QT = () => new THREE.Quaternion();
const q1 = QT(), q2 = QT(), q3 = QT(), v1 = V(), v2 = V(), v3 = V(), v4 = V(), eu = new THREE.Euler(0, 0, 0, 'YXZ'), UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
type Pose = [number, number, number, number, number, number];
/** Rifle grip relative to the chest (x right, y up, z back) plus yaw / pitch / roll, in the guard's own frame. */
const LOW: Pose = [0.1, -0.2, -0.24, 0.85, -0.55, 0.12], AIM: Pose = [0.085, 0.115, -0.3, 0, 0, 0], LOAD: Pose = [0.12, -0.06, -0.26, 0.35, 0.5, -0.45];
/** Where each hand sits on the gun, in gun space. */
const HOLD = { rifle: { r: [0.004, -0.058, 0.0], l: [-0.004, -0.032, -0.3] }, sniper: { r: [0.004, -0.066, 0.0], l: [-0.004, -0.036, -0.4] } };
const GRIP_R = { q: new THREE.Quaternion().fromArray(grips.r_grip.q), w: new THREE.Vector3().fromArray(grips.r_grip.wrist) }, GRIP_L = { q: new THREE.Quaternion().fromArray(grips.l_fore.q), w: new THREE.Vector3().fromArray(grips.l_fore.wrist) };
export type Gait = 'idle' | 'look' | 'walk' | 'run' | 'hurt' | 'crouch' | 'talk';
/** Ground speed each cycle was captured at, so feet do not slide. */
const PACE: Record<Gait, number> = { idle: 0, look: 0, walk: 1.4, run: 3.07, hurt: 3.45, crouch: 0, talk: 0 };

export class Rig {
  group = new THREE.Group();
  mixer: THREE.AnimationMixer;
  private actions: Partial<Record<Gait, THREE.AnimationAction>> = {};
  private cur: Gait | '' = '';
  materials: THREE.MeshStandardMaterial[] = [];
  private near: THREE.Object3D[] = []; private far: THREE.Object3D[] = []; private lod = 0;
  bones: Record<string, THREE.Bone> = {};
  gun: THREE.Object3D;
  private hold: typeof HOLD.rifle; private pose: Pose = [...LOW]; private restFore = { r: QT(), l: QT() };
  private ragdoll?: Ragdoll; private thermalHot = false;
  /** 0..1 amounts the guard sets each frame. */
  aim = 0; load = 0; kick = 0; pitch = 0; private flinch = 0; private flinchAxis = V(); private flinchPart: 'head' | 'body' | 'leg' = 'body';

  constructor(role: 'guard' | 'officer' | 'sniper', seed = 0) {
    const src = assets.soldiers[role === 'guard' ? (seed % 2 ? 'b' : 'a') : role]!, model = clone(src.scene);
    this.group.add(model); // the soldiers are exported facing -Z, the guards' forward: never rotate the model
    let mat: THREE.MeshStandardMaterial | undefined;
    model.traverse(o => {
      const m = o as THREE.SkinnedMesh, b = o as THREE.Bone;
      if (m.isMesh) {
        m.frustumCulled = false; m.receiveShadow = true;
        if (!mat) useProbes(mat = (m.material as THREE.MeshStandardMaterial).clone()); m.material = mat;
        (m.name === 'far' ? this.far : this.near).push(m);
      }
      if (b.isBone) this.bones[b.name] = b;
    });
    this.materials.push(mat!); mat!.color.multiplyScalar(0.92 + ((seed * 37) % 17) / 100); model.scale.setScalar(0.975 + ((seed * 53) % 11) * 0.005);
    this.restFore.r.copy(this.bones.RightHand.quaternion).invert(); this.restFore.l.copy(this.bones.LeftHand.quaternion).invert();
    this.mixer = new THREE.AnimationMixer(model);
    for (const c of assets.clips) if (c.name in PACE) this.actions[c.name as Gait] = this.mixer.clipAction(c);
    this.play('idle', 0); this.mixer.setTime((seed * 1.7) % 9);
    this.gun = buildGuardRifle(role === 'sniper'); this.group.add(this.gun); this.hold = role === 'sniper' ? HOLD.sniper : HOLD.rifle;
    this.setLod(0); this.setShadow(true);
  }

  play(name: Gait, speed = 1) {
    const a = this.actions[name]; if (!a) return;
    a.timeScale = PACE[name] ? THREE.MathUtils.clamp(speed / PACE[name], 0.6, 1.5) : 1;
    if (this.cur === name) return;
    const prev = this.cur ? this.actions[this.cur] : undefined;
    a.reset().play(); if (prev) { a.crossFadeFrom(prev, 0.24, false); if (PACE[name] && PACE[this.cur as Gait]) a.time = (prev.time / prev.getClip().duration) * a.getClip().duration; }
    this.cur = name;
  }

  /** A bullet landed: `dir` is its travel direction in the world. */
  hit(part: 'head' | 'body' | 'leg', dir: THREE.Vector3) { this.flinch = 1; this.flinchPart = part; this.flinchAxis.crossVectors(UP, dir).normalize(); }

  private turn(name: string, axis: THREE.Vector3, a: number) { // rotate a bone about a world axis
    const b = this.bones[name]; b.parent!.getWorldQuaternion(q1); q2.setFromAxisAngle(axis, a).multiply(q1); b.quaternion.premultiply(q1.invert().multiply(q2)); b.updateMatrixWorld(true);
  }
  private setWorld(b: THREE.Bone, q: THREE.Quaternion) { b.parent!.getWorldQuaternion(q1); b.quaternion.copy(q1.invert()).multiply(q); b.updateMatrixWorld(true); }

  private arm(side: 'Right' | 'Left', gunP: THREE.Vector3, gunQ: THREE.Quaternion, at: number[], g: typeof GRIP_R, rest: THREE.Quaternion, right: THREE.Vector3) {
    const up = this.bones[side + 'Arm'], fore = this.bones[side + 'ForeArm'], hand = this.bones[side + 'Hand'];
    const S = v1.setFromMatrixPosition(up.matrixWorld), l1 = fore.position.length() * this.scale, l2 = hand.position.length() * this.scale;
    const W = v2.fromArray(at).add(g.w).applyQuaternion(gunQ).add(gunP), d = v3.subVectors(W, S), D = Math.min(d.length(), (l1 + l2) * 0.995); d.normalize(); W.copy(S).addScaledVector(d, D);
    const cosA = THREE.MathUtils.clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1), h = l1 * Math.sqrt(1 - cosA * cosA);
    const pole = v4.copy(UP).multiplyScalar(-1).addScaledVector(right, side === 'Right' ? 0.55 : -0.35); pole.addScaledVector(d, -pole.dot(d)).normalize();
    const E = pole.multiplyScalar(h).addScaledVector(d, l1 * cosA).add(S), wantU = d.subVectors(E, S).normalize(), curU = new THREE.Vector3(1, 0, 0);
    up.getWorldQuaternion(q3); curU.applyQuaternion(q3); this.setWorld(up, q3.premultiply(q2.setFromUnitVectors(curU, wantU)));
    const qh = QT().copy(gunQ).multiply(g.q), wantF = W.sub(E).normalize(); q3.copy(qh).multiply(rest); curU.set(1, 0, 0).applyQuaternion(q3); this.setWorld(fore, q3.premultiply(q2.setFromUnitVectors(curU, wantF)));
    this.setWorld(hand, qh);
  }
  private get scale() { return this.group.children[0].scale.x; }

  update(dt: number) {
    if (this.ragdoll) return;
    this.mixer.update(dt); this.group.updateWorldMatrix(true, true);
    const gq = this.group.getWorldQuaternion(QT()), right = new THREE.Vector3(1, 0, 0).applyQuaternion(gq), fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(gq), a = this.aim;
    if (a > 0.01) { this.turn('Spine0', right, -0.1 * a); this.turn('Spine1', UP, -0.3 * a); this.turn('Neck', UP, 0.3 * a); this.turn('Head', right, 0.06 * a + this.pitch * 0.5 * a); this.turn('Head', fwd, 0.12 * a); }
    if (this.flinch > 0) {
      const f = Math.sin(Math.min(1, (1 - this.flinch) * 3.2) * Math.PI * 0.5) * this.flinch; this.flinch = Math.max(0, this.flinch - dt / 0.42);
      if (this.flinchPart === 'head') this.turn('Head', this.flinchAxis, f * 0.6);
      else if (this.flinchPart === 'body') { this.turn('Spine1', this.flinchAxis, f * 0.42); this.turn('Spine2', UP, f * 0.25); }
      else { this.turn('Spine0', right, -f * 0.35); this.bones.Hips.position.y -= f * 0.1; this.bones.Hips.updateMatrixWorld(true); }
    }
    const k = Math.min(1, dt * 9), T = this.load > 0 ? LOAD : LOW; for (let i = 0; i < 6; i++) this.pose[i] += ((this.load > 0 ? T[i] : T[i] + (AIM[i] - T[i]) * a) - this.pose[i]) * k;
    const p = this.pose, chest = new THREE.Vector3().setFromMatrixPosition(this.bones.Spine2.matrixWorld); this.kick = Math.max(0, this.kick - dt * 9);
    const gunQ = QT().copy(gq).multiply(q1.setFromEuler(eu.set(p[4] + this.pitch * a + this.kick * 0.05, p[3], p[5]))), gunP = v1.set(p[0], p[1], p[2] + this.kick * 0.035).applyQuaternion(gq).add(chest).clone();
    this.gun.position.copy(this.group.worldToLocal(v2.copy(gunP))); this.gun.quaternion.copy(q1.copy(gq).invert()).multiply(gunQ);
    this.arm('Right', gunP, gunQ, this.hold.r, GRIP_R, this.restFore.r, right);
    // Reloading: the support hand travels from the handguard to the belt pouch and back up to the magazine
    const at = this.hold.l.slice(); if (this.load > 0) { const u = this.load, t = u < 0.25 ? u / 0.25 : u < 0.5 ? 1 : u < 0.8 ? 1 - (u - 0.5) / 0.3 * 0.7 : (1 - u) / 0.2 * 0.3; at[1] -= 0.3 * t; at[2] += 0.2 * Math.min(1, t * 3); at[0] -= 0.06 * t; }
    this.arm('Left', gunP, gunQ, at, GRIP_L, this.restFore.l, right);
  }

  /** Muzzle in world space, for tracers and smoke. */
  muzzle(out: THREE.Vector3) { return this.gun.localToWorld(out.set(0, 0.01, (this.gun.userData.muzzleZ as number) ?? -0.6)); }

  resetPose() { this.ragdoll = undefined; this.gun.visible = true; this.play('idle'); }
  die(floorY: number, push: THREE.Vector3, hitY: number, wall?: { n: THREE.Vector3; d: number }) {
    this.group.updateWorldMatrix(true, true); this.mixer.stopAllAction(); this.group.updateWorldMatrix(true, true);
    this.ragdoll = new Ragdoll(this.bones, floorY, push, hitY, wall); this.gun.visible = false; // the rifle drops as a pickup
  }
  /** Returns false once the body has settled. */
  fall(dt: number) { this.ragdoll?.update(dt); return !!this.ragdoll && !this.ragdoll.done; }

  setLod(dist: number) { const f = dist > (this.lod ? 46 : 50) ? 1 : 0; this.lod = f; for (const m of this.near) m.visible = !f; for (const m of this.far) m.visible = !!f; }
  setShadow(on: boolean) { for (const m of this.near) m.castShadow = on; for (const m of this.far) m.castShadow = on; }
  setThermal(on: boolean) { this.thermalHot = on; for (const m of this.materials) { m.emissive.setHex(on ? 0xff6a18 : 0); m.emissiveIntensity = on ? 1.85 : 1; } }
}
