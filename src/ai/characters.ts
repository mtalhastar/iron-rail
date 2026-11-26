import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { buildGuardRifle } from '../weapons/gunModels';

/** Real rigged character + first-person rifle, loaded from public/models.
 *  soldier.glb: Mixamo "Vanguard" (Idle/Walk/Run), the three.js examples sample. Drop your own Tripo/Mixamo model at public/models/guard.glb
 *  (same clip names: Idle, Walk, Run) and it is used instead. rifle.glb: "Low poly FPS rifle and hands" by OpenGameArt, CC0. */
export const assets: { soldier?: GLTF; rifle?: GLTF } = {};
export async function loadAssets() {
  const l = new GLTFLoader();
  const tryLoad = async (url: string) => { try { return await l.loadAsync(url); } catch { return undefined; } };
  const [guard, soldier, rifle] = await Promise.all([tryLoad('/models/guard.glb'), tryLoad('/models/soldier.glb'), tryLoad('/models/rifle.glb')]);
  assets.soldier = guard ?? soldier; assets.rifle = rifle;
}

/** Guard rifle, built from curved side profiles (gunModels.ts), pointing down -Z. */
export function makeWorldRifle() { return buildGuardRifle(); }

export class Rig {
  group = new THREE.Group(); mixer: THREE.AnimationMixer; private actions: Record<string, THREE.AnimationAction> = {}; private cur = ''; materials: THREE.MeshStandardMaterial[] = [];
  rightArm?: THREE.Bone; leftArm?: THREE.Bone; rightFore?: THREE.Bone; leftFore?: THREE.Bone; spine?: THREE.Bone; head?: THREE.Bone; hand?: THREE.Bone;
  constructor(tint: number) {
    const src = assets.soldier!, model = clone(src.scene); this.group.add(model); // soldier.glb already faces -Z (the guards' forward): no extra half-turn
    model.traverse(o => {
      const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; const mats = (Array.isArray(m.material) ? m.material : [m.material]).map(x => { const c = (x as THREE.MeshStandardMaterial).clone(); if (!/visor/i.test(c.name)) c.color.set(tint); c.roughness = 0.75; this.materials.push(c); return c; }); m.material = Array.isArray(m.material) ? mats : mats[0]; }
      const b = o as THREE.Bone; if (b.isBone) { const n = b.name.replace(/^mixamorig:?/, ''); if (n === 'RightArm') this.rightArm = b; else if (n === 'LeftArm') this.leftArm = b; else if (n === 'RightForeArm') this.rightFore = b; else if (n === 'LeftForeArm') this.leftFore = b; else if (n === 'Spine1') this.spine = b; else if (n === 'Head') this.head = b; else if (n === 'RightHand') this.hand = b; }
    });
    this.mixer = new THREE.AnimationMixer(model);
    for (const c of src.animations) { const k = c.name.toLowerCase(); if (k === 'idle' || k === 'walk' || k === 'run') this.actions[k] = this.mixer.clipAction(c); }
    this.play('idle');
    if (this.hand) { // put a rifle in the right hand
      this.group.updateMatrixWorld(true); const ws = new THREE.Vector3(); this.hand.getWorldScale(ws);
      const gun = makeWorldRifle(); gun.scale.setScalar(1 / ws.x); gun.position.set(0, 8, 2).multiplyScalar(1); gun.rotation.set(Math.PI / 2, 0, Math.PI / 2); this.hand.add(gun); this.gun = gun;
    }
  }
  gun?: THREE.Object3D; private rest = new Map<THREE.Bone, THREE.Quaternion>();
  play(name: 'idle' | 'walk' | 'run', speed = 1) {
    const a = this.actions[name]; if (!a) return; a.timeScale = speed;
    if (this.cur === name) return; const prev = this.actions[this.cur]; a.reset().fadeIn(0.25).play(); prev?.fadeOut(0.25); this.cur = name;
  }
  /** Raise the rifle: after the animation runs, rotate the gun in the hand so it points where the guard faces (aim 0..1). */
  private restQ?: THREE.Quaternion; private tmpA = new THREE.Quaternion(); private tmpB = new THREE.Quaternion();
  applyAim(aim: number, lift = 0.1) {
    if (!this.gun || !this.hand || !this.group.parent) return;
    if (!this.restQ) this.restQ = this.gun.quaternion.clone();
    if (aim <= 0.01) { this.gun.quaternion.copy(this.restQ); return; }
    this.hand.getWorldQuaternion(this.tmpA); this.group.parent.getWorldQuaternion(this.tmpB);
    this.tmpB.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(lift, 0, 0)));
    const local = this.tmpA.invert().multiply(this.tmpB); this.gun.quaternion.copy(this.restQ).slerp(local, aim);
  }
  fire() { }
  flash(on: boolean) { for (const m of this.materials) m.emissive.setHex(on ? 0xff3322 : 0); }
}
