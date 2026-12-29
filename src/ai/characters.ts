import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildGuardRifle } from '../weapons/gunModels';
import type { WeaponId } from '../weapons/defs';
import { gunNormalMap } from '../world/textures';

const OFFICER_PACK_GEO: THREE.BufferGeometry = (() => {
  const paint = (src: THREE.BufferGeometry, hex: number) => {
    const g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    const c = new THREE.Color(hex), n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  const body = paint(new THREE.BoxGeometry(0.24, 0.34, 0.14).translate(0, 0.05, 0.18), 0x2a2e28);
  const ant = paint(new THREE.CylinderGeometry(0.008, 0.01, 0.42, 6).translate(0.08, 0.38, 0.2), 0x1a1c1e);
  const led = paint(new THREE.SphereGeometry(0.018, 6, 6).translate(0.08, 0.6, 0.2), 0xffc24a);
  const merged = mergeGeometries([body, ant, led], false)!;
  body.dispose(); ant.dispose(); led.dispose();
  merged.computeBoundingSphere();
  return merged;
})();
const OFFICER_PACK_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.35 });

export const assets: { soldier?: GLTF; weapons: Partial<Record<WeaponId, THREE.Group>> } = { weapons: {} };

/** Drop constant scale / non-moving bone translation tracks so AnimationMixer evaluates ~3x fewer bindings per guard. */
function pruneClip(clip: THREE.AnimationClip) {
  clip.tracks = clip.tracks.filter(tr => {
    const v = tr.values, stride = tr.getValueSize();
    if (v.length <= stride) {
      if (tr.name.endsWith('.scale') && Math.abs(v[0] - 1) < 1e-3 && Math.abs(v[1] - 1) < 1e-3 && Math.abs(v[2] - 1) < 1e-3) return false;
      return !tr.name.endsWith('.scale');
    }
    for (let i = stride; i < v.length; i++) if (Math.abs(v[i] - v[i % stride]) > 1e-4) return true;
    return !tr.name.endsWith('.scale') && /Hips\.position$/i.test(tr.name);
  });
  return clip;
}

export async function loadAssets() {
  const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder);
  const tryLoad = async (url: string, checkHead = false) => {
    try {
      if (checkHead) {
        const h = await fetch(url, { method: 'HEAD' });
        if (!h.ok || (h.headers.get('content-type') ?? '').includes('text/html')) return undefined;
      }
      return await l.loadAsync(url);
    } catch { return undefined; }
  };
  const WEAPON_IDS: WeaponId[] = ['knife', 'pistol', 'deagle', 'smg', 'rifle', 'shotgun', 'sniper'];
  const [guard, soldier, ...wGlbs] = await Promise.all([
    tryLoad('/models/guard.glb', true),
    tryLoad('/models/soldier.glb'),
    ...WEAPON_IDS.map(id => tryLoad(`/models/weapons/${id}.glb`)),
  ]);
  assets.soldier = guard ?? soldier;
  if (assets.soldier) assets.soldier.animations = assets.soldier.animations.filter(c => /^(idle|walk|run)$/i.test(c.name)).map(pruneClip);
  WEAPON_IDS.forEach((id, idx) => {
    const gltf = wGlbs[idx];
    if (gltf?.scene) assets.weapons[id] = gltf.scene;
  });
}

export function makeWorldRifle() { return buildGuardRifle(); }

const LIFT_Q = new THREE.Quaternion(), LIFT_E = new THREE.Euler(0.1, 0, 0), WS_TMP = new THREE.Vector3();

export class Rig {
  group = new THREE.Group();
  mixer: THREE.AnimationMixer;
  private actions: Record<string, THREE.AnimationAction> = {};
  private cur = '';
  materials: THREE.MeshStandardMaterial[] = [];
  meshes: THREE.Mesh[] = [];

  hips?: THREE.Bone;
  spine?: THREE.Bone;
  head?: THREE.Bone;
  rightArm?: THREE.Bone;
  leftArm?: THREE.Bone;
  rightFore?: THREE.Bone;
  leftFore?: THREE.Bone;
  rightUpLeg?: THREE.Bone;
  leftUpLeg?: THREE.Bone;
  rightLeg?: THREE.Bone;
  leftLeg?: THREE.Bone;
  hand?: THREE.Bone;
  gun?: THREE.Object3D;
  private hipsBaseY = 1.0;
  private thermalHot = false;

  constructor(tint: number, role: 'guard' | 'officer' | 'sniper' = 'guard') {
    const src = assets.soldier!, model = clone(src.scene);
    this.group.add(model); // IMPORTANT: soldier.glb faces -Z; keep this.group.add(model) intact!
    const microNorm = gunNormalMap();
    model.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true; m.frustumCulled = false; this.meshes.push(m);
        const mats = (Array.isArray(m.material) ? m.material : [m.material]).map(x => {
          const c = (x as THREE.MeshStandardMaterial).clone();
          if (!/visor/i.test(c.name)) {
            c.color.set(tint);
            c.roughness = 0.62;
            c.metalness = 0.14;
            c.normalMap = microNorm;
            c.normalScale.set(0.35, 0.35);
          } else {
            c.roughness = 0.12; c.metalness = 0.9;
          }
          this.materials.push(c); return c;
        });
        m.material = Array.isArray(m.material) ? mats : mats[0];
      }
      const b = o as THREE.Bone;
      if (b.isBone) {
        const n = b.name.replace(/^mixamorig:?/, '');
        if (n === 'Hips') { this.hips = b; this.hipsBaseY = b.position.y || 1.0; }
        else if (n === 'Spine1' || (n === 'Spine' && !this.spine)) this.spine = b;
        else if (n === 'Head') this.head = b;
        else if (n === 'RightArm') this.rightArm = b;
        else if (n === 'LeftArm') this.leftArm = b;
        else if (n === 'RightForeArm') this.rightFore = b;
        else if (n === 'LeftForeArm') this.leftFore = b;
        else if (n === 'RightUpLeg') this.rightUpLeg = b;
        else if (n === 'LeftUpLeg') this.leftUpLeg = b;
        else if (n === 'RightLeg') this.rightLeg = b;
        else if (n === 'LeftLeg') this.leftLeg = b;
        else if (n === 'RightHand') this.hand = b;
      }
    });
    this.mixer = new THREE.AnimationMixer(model);
    for (const c of src.animations) {
      const k = c.name.toLowerCase();
      if (k === 'idle' || k === 'walk' || k === 'run') this.actions[k] = this.mixer.clipAction(c);
    }
    this.play('idle');

    if (role === 'officer' && this.spine) {
      this.group.updateMatrixWorld(true); this.spine.getWorldScale(WS_TMP);
      const pack = new THREE.Mesh(OFFICER_PACK_GEO, OFFICER_PACK_MAT);
      pack.scale.setScalar(1 / WS_TMP.x);
      this.spine.add(pack);
    }
    if (this.hand) {
      this.group.updateMatrixWorld(true); this.hand.getWorldScale(WS_TMP);
      const gun = buildGuardRifle(role === 'sniper');
      gun.scale.setScalar(1 / WS_TMP.x);
      gun.position.set(0, 8, 2);
      gun.rotation.set(Math.PI / 2, 0, Math.PI / 2);
      this.hand.add(gun); this.gun = gun;
    }
  }

  play(name: 'idle' | 'walk' | 'run', speed = 1) {
    const a = this.actions[name]; if (!a) return;
    a.timeScale = speed;
    if (this.cur === name) return;
    const prev = this.actions[this.cur];
    a.reset().fadeIn(0.22).play();
    prev?.fadeOut(0.22);
    this.cur = name;
  }

  private deathFrozen = false;
  private startHipsWorldY = 0.95;
  private headTmp = new THREE.Vector3();

  resetPose() {
    this.deathFrozen = false;
    this.group.position.y = 0;
    this.group.rotation.set(0, 0, 0);
    if (this.gun) this.gun.visible = true;
    this.play('idle', 1);
  }

  /**
   * Articulated multi-joint collapse lying 100% FLAT on the ground (zero floating, zero upside-down legs!).
   * Rotates `this.group` cleanly into a supine/prone horizontal rest while articulating spine, head, knees,
   * and arms naturally, then solves world-space floor height so hips, head, and legs all rest flush on the floor.
   */
  applyDeathCollapse(k: number, side: number, headshot: boolean) {
    const floorY = this.group.parent ? this.group.parent.position.y : 0;
    if (!this.deathFrozen) {
      this.deathFrozen = true;
      this.mixer.stopAllAction();
      this.group.position.y = 0;
      this.group.rotation.set(0, 0, 0);
      this.group.updateMatrixWorld(true);
      if (this.hips) {
        this.hips.getWorldPosition(WS_TMP);
        this.startHipsWorldY = Math.max(floorY + 0.5, WS_TMP.y);
      } else {
        this.startHipsWorldY = floorY + 0.95;
      }
      if (this.gun) this.gun.visible = false; // weapon drops onto the ground as a pickup
    }
    const kneeK = Math.min(1, k * 2.0);
    const groundK = Math.pow(k, 1.3);

    // Pitch full character cleanly onto back (headshot) or forward-side onto ground (silent takedown / body shot)
    this.group.rotation.order = 'YXZ';
    this.group.rotation.x = THREE.MathUtils.lerp(0, headshot ? -1.48 : 1.48, groundK);
    this.group.rotation.z = side * 0.22 * groundK;

    // Articulated limb relaxation so it looks like a natural ragdoll slump, never a rigid board
    if (this.spine) {
      this.spine.rotation.x = headshot ? -0.18 * kneeK : 0.22 * kneeK * (1 - groundK * 0.55);
      this.spine.rotation.z = side * 0.16 * groundK;
    }
    if (this.head) {
      this.head.rotation.x = headshot ? -0.32 * kneeK : 0.18 * groundK;
      this.head.rotation.y = side * 0.45 * groundK;
    }
    if (this.leftUpLeg) this.leftUpLeg.rotation.x = -0.36 * kneeK * (1 - groundK * 0.55);
    if (this.rightUpLeg) this.rightUpLeg.rotation.x = -0.18 * kneeK * (1 - groundK * 0.5);
    if (this.leftLeg) this.leftLeg.rotation.x = 0.58 * kneeK * (1 - groundK * 0.45);
    if (this.rightLeg) this.rightLeg.rotation.x = 0.34 * kneeK * (1 - groundK * 0.45);
    if (this.leftArm) { this.leftArm.rotation.z = 0.68 * groundK; this.leftArm.rotation.x = -0.35 * groundK; }
    if (this.rightArm) { this.rightArm.rotation.z = -0.64 * groundK; this.rightArm.rotation.x = -0.28 * groundK; }
    if (this.leftFore) this.leftFore.rotation.y = -0.38 * groundK;
    if (this.rightFore) this.rightFore.rotation.y = 0.36 * groundK;

    // Exact world-space floor grounding: hips & head both settle right onto the floor (`floorY + 0.13..0.18m`)
    if (this.hips) {
      this.group.updateMatrixWorld(true);
      this.hips.getWorldPosition(WS_TMP);
      const targetY = THREE.MathUtils.lerp(this.startHipsWorldY, floorY + 0.15, groundK);
      this.group.position.y += targetY - WS_TMP.y;
      if (this.head) {
        this.group.updateMatrixWorld(true);
        this.head.getWorldPosition(this.headTmp);
        const minHeadY = floorY + 0.12;
        if (this.headTmp.y < minHeadY) this.group.position.y += minHeadY - this.headTmp.y;
      }
    }
  }

  private restQ?: THREE.Quaternion; private tmpA = new THREE.Quaternion(); private tmpB = new THREE.Quaternion();
  applyAim(aim: number, lift = 0.1) {
    if (!this.gun || !this.hand || !this.group.parent) return;
    if (!this.restQ) this.restQ = this.gun.quaternion.clone();
    if (aim <= 0.01) { this.gun.quaternion.copy(this.restQ); return; }
    this.hand.getWorldQuaternion(this.tmpA); this.group.parent.getWorldQuaternion(this.tmpB);
    LIFT_E.x = lift; this.tmpB.multiply(LIFT_Q.setFromEuler(LIFT_E));
    const local = this.tmpA.invert().multiply(this.tmpB);
    this.gun.quaternion.copy(this.restQ).slerp(local, aim);
  }
  setShadow(on: boolean) { for (const m of this.meshes) m.castShadow = on; }
  setThermal(on: boolean) {
    this.thermalHot = on;
    for (const m of this.materials) {
      m.emissive.setHex(on ? 0xff6a18 : 0);
      m.emissiveIntensity = on ? 1.85 : 1.0;
    }
  }
  flash(on: boolean) {
    for (const m of this.materials) {
      m.emissive.setHex(on ? 0xff3322 : this.thermalHot ? 0xff6a18 : 0);
      m.emissiveIntensity = on ? 1.5 : this.thermalHot ? 1.85 : 1.0;
    }
  }
}
