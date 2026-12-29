import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { audio } from '../core/audio';
import { emitNoise } from '../core/noise';
import { materialBatched } from './textures';
import { penetrableColliders } from '../weapons/weaponSystem';
import type { Hittable } from '../weapons/targets';

// Shared lightweight geometries & materials for physical doors, IGI alarm panels, klaxon poles, and ziplines
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 8);
const PANEL_BOX = new THREE.BoxGeometry(0.46, 0.62, 0.16);
const PANEL_DOOR = new THREE.BoxGeometry(0.38, 0.52, 0.03);
const PANEL_LIGHT_GEO: THREE.BufferGeometry = (() => {
  const parts = [
    new THREE.CylinderGeometry(0.065, 0.065, 0.05, 12).rotateX(Math.PI / 2).translate(0, -0.04, 0.11),
    new THREE.SphereGeometry(0.085, 10, 8).translate(0, 0.38, 0.04),
  ].map(g => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    return ni;
  });
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
})();

const CONDUIT_GEO = new THREE.CylinderGeometry(0.018, 0.018, 2.4, 8);
const HORN_CONE = new THREE.ConeGeometry(0.22, 0.42, 14, 1, true).rotateX(Math.PI / 2);
const DOOR_HANDLE_GEO: THREE.BufferGeometry = (() => {
  const parts = [
    new THREE.CylinderGeometry(0.016, 0.016, 0.15, 10).rotateX(Math.PI * 0.5),
    new THREE.BoxGeometry(0.12, 0.022, 0.022).translate(-0.045, 0, 0.075),
    new THREE.BoxGeometry(0.12, 0.022, 0.022).translate(-0.045, 0, -0.075),
  ].map(g => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    return ni;
  });
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
})();

// Cached merged door assembly geometries (leaf + kickplate + dual lever handle -> 1 single draw call per door!)
const doorAssemblyGeoCache = new Map<string, THREE.BufferGeometry>();
const _tmpDoorCol = new THREE.Color();
function paintGeo(src: THREE.BufferGeometry, hex: number) {
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  _tmpDoorCol.setHex(hex);
  const n = g.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = _tmpDoorCol.r; arr[i * 3 + 1] = _tmpDoorCol.g; arr[i * 3 + 2] = _tmpDoorCol.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function getDoorAssemblyGeo(w: number, h: number, interior: boolean): THREE.BufferGeometry {
  const key = `${w.toFixed(2)}|${h.toFixed(2)}|${interior ? 1 : 0}`;
  let merged = doorAssemblyGeoCache.get(key);
  if (merged) return merged;
  const halfW = w * 0.5;
  const leaf = new THREE.BoxGeometry(w, h, 0.075).translate(halfW, h * 0.5, 0);
  const kick = new THREE.BoxGeometry(w - 0.08, 0.28, 0.085).translate(halfW, 0.16, 0);
  const handle = DOOR_HANDLE_GEO.clone().translate(w - 0.14, 1.04, 0);
  const parts = [
    paintGeo(leaf, interior ? 0x7c5838 : 0x455058),
    paintGeo(kick, 0x2b2e32),
    paintGeo(handle, 0xb8bec6),
  ];
  leaf.dispose(); kick.dispose(); handle.dispose();
  merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  doorAssemblyGeoCache.set(key, merged);
  return merged;
}

const MAT_PANEL_BODY = new THREE.MeshStandardMaterial({ color: 0x2b3136, roughness: 0.45, metalness: 0.72 });
const MAT_PANEL_YELLOW = new THREE.MeshStandardMaterial({ color: 0xc89628, roughness: 0.48, metalness: 0.42 });
const MAT_HORN = new THREE.MeshStandardMaterial({ color: 0x5c6268, roughness: 0.38, metalness: 0.78, side: THREE.DoubleSide });
const MAT_CONDUIT = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.5, metalness: 0.8 });
const MAT_HANDLE = new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.25, metalness: 0.9 });
const MAT_FRAME = new THREE.MeshStandardMaterial({ color: 0x2b2e32, roughness: 0.55, metalness: 0.55 });
const MAT_CABLE = new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.35, metalness: 0.88 });

const _mParent = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _mWorld = new THREE.Matrix4();
const _qTmp = new THREE.Quaternion();
const _eTmp = new THREE.Euler();
const _vPos = new THREE.Vector3();
const _vScale = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);

/**
 * Merges static geometry across all PhysicalDoor frames, AlarmPanel housings/conduits/horns,
 * and Zipline cables/posts/pulleys into 1 draw call per material (collapsing ~94 static draw calls into 6!).
 */
export class TacticalStaticBatch {
  private groups = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; castShadow: boolean }>();
  constructor(private scene: THREE.Scene) {}

  add(src: THREE.BufferGeometry, mat: THREE.Material, matrix: THREE.Matrix4, castShadow = false) {
    const g = src.index ? src.toNonIndexed() : src.clone();
    g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    let entry = this.groups.get(mat);
    if (!entry) {
      entry = { geos: [], castShadow };
      this.groups.set(mat, entry);
    } else if (castShadow) {
      entry.castShadow = true;
    }
    entry.geos.push(g);
  }

  finish() {
    for (const [mat, { geos, castShadow }] of this.groups) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
    }
    this.groups.clear();
  }
}

export interface AlarmPanelDef { x: number; y?: number; z: number; yaw: number; label: string; }

/**
 * Authentic IGI 2 Wall-Mounted Physical Alarm Panel + Conduit + Dual Klaxon Horns + Red Strobe Beacon.
 * - Guards physically sprint here to slap the alarm button when alerted!
 * - Players can pre-emptively SABOTAGE panels (Hold F or shoot them out) OR manually DEACTIVATE an active compound alarm!
 */
export class AlarmPanel implements Hittable {
  hp = 45;
  sabotaged = false;
  mesh = new THREE.Group();
  pos: THREE.Vector3;
  /** Floor stand spot 0.85 m in front of the wall panel where guards run to slap it. */
  standPos: THREE.Vector3;
  /** Elevated klaxon speaker position for spatial siren audio. */
  sirenPos: THREE.Vector3;
  col: RAPIER.Collider;
  private ledMat: THREE.MeshBasicMaterial;
  private lastVisState = -1;
  onSabotage?: (p: AlarmPanel, byShot: boolean) => void;

  constructor(scene: THREE.Scene, world: RAPIER.World, public def: AlarmPanelDef, staticBatch?: TacticalStaticBatch) {
    const y = def.y ?? 1.38;
    this.pos = new THREE.Vector3(def.x, y, def.z);
    const fx = Math.sin(def.yaw), fz = Math.cos(def.yaw);
    this.standPos = new THREE.Vector3(def.x + fx * 0.95, 0, def.z + fz * 0.95);
    this.sirenPos = new THREE.Vector3(def.x, y + 2.45, def.z);

    this.mesh.position.set(def.x, y, def.z);
    this.mesh.rotation.y = def.yaw;

    // Single merged mesh for button LED + top strobe beacon (1 draw call per panel instead of 2)
    this.ledMat = new THREE.MeshBasicMaterial({ color: 0x38ff7a });
    const lights = new THREE.Mesh(PANEL_LIGHT_GEO, this.ledMat);

    if (staticBatch) {
      // Bake all 5 non-moving housing/conduit/horn meshes into shared TacticalStaticBatch (25 -> 4 draw calls!)
      _qTmp.setFromEuler(_eTmp.set(0, def.yaw, 0));
      _mParent.compose(_vPos.set(def.x, y, def.z), _qTmp, _vScale.set(1, 1, 1));
      staticBatch.add(PANEL_BOX, MAT_PANEL_BODY, _mParent, true);

      _mLocal.makeTranslation(0, 0, 0.085);
      staticBatch.add(PANEL_DOOR, MAT_PANEL_YELLOW, _mWorld.multiplyMatrices(_mParent, _mLocal));

      _mLocal.makeTranslation(0, 1.35, -0.03);
      staticBatch.add(CONDUIT_GEO, MAT_CONDUIT, _mWorld.multiplyMatrices(_mParent, _mLocal));

      _qTmp.setFromEuler(_eTmp.set(0, -0.35, 0));
      _mLocal.compose(_vPos.set(-0.18, 2.45, 0.14), _qTmp, _vScale.set(1, 1, 1));
      staticBatch.add(HORN_CONE, MAT_HORN, _mWorld.multiplyMatrices(_mParent, _mLocal));

      _qTmp.setFromEuler(_eTmp.set(0, 0.35, 0));
      _mLocal.compose(_vPos.set(0.18, 2.45, 0.14), _qTmp, _vScale.set(1, 1, 1));
      staticBatch.add(HORN_CONE, MAT_HORN, _mWorld.multiplyMatrices(_mParent, _mLocal));

      this.mesh.add(lights);
    } else {
      const body = new THREE.Mesh(PANEL_BOX, MAT_PANEL_BODY);
      body.castShadow = true;
      const face = new THREE.Mesh(PANEL_DOOR, MAT_PANEL_YELLOW);
      face.position.z = 0.085;
      const pipe = new THREE.Mesh(CONDUIT_GEO, MAT_CONDUIT);
      pipe.position.set(0, 1.35, -0.03);
      const hornL = new THREE.Mesh(HORN_CONE, MAT_HORN);
      hornL.position.set(-0.18, 2.45, 0.14); hornL.rotation.y = -0.35;
      const hornR = new THREE.Mesh(HORN_CONE, MAT_HORN);
      hornR.position.set(0.18, 2.45, 0.14); hornR.rotation.y = 0.35;
      this.mesh.add(body, face, lights, pipe, hornL, hornR);
    }

    this.mesh.updateMatrix();
    this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);

    this.col = world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.28, 0.34, 0.16)
        .setTranslation(def.x, y, def.z)
        .setRotation({ x: 0, y: Math.sin(def.yaw * 0.5), z: 0, w: Math.cos(def.yaw * 0.5) })
    );
  }

  takeHit(dmg: number) {
    if (this.sabotaged) return;
    this.hp -= dmg;
    if (this.hp <= 0) {
      this.sabotage(true);
    }
  }

  sabotage(byShot = false) {
    if (this.sabotaged) return;
    this.sabotaged = true;
    this.hp = 0;
    this.lastVisState = -1;
    this.ledMat.color.setHex(0x1f2224);
    audio.panelSabotage();
    if (byShot) emitNoise(this.pos, 14);
    this.onSabotage?.(this, byShot);
  }

  reset() {
    this.hp = 45;
    this.sabotaged = false;
    this.lastVisState = 0;
    this.ledMat.color.setHex(0x38ff7a);
  }

  updateVisual(t: number, alarmActive: boolean) {
    if (this.sabotaged) return;
    const state = alarmActive ? (Math.sin(t * 11) > 0 ? 2 : 1) : 0;
    if (state === this.lastVisState) return;
    this.lastVisState = state;
    if (state === 2) this.ledMat.color.setHex(0xff3424);
    else if (state === 1) this.ledMat.color.setHex(0x5a0d08);
    else this.ledMat.color.setHex(0x38ff7a);
  }
}

/**
 * Physical Hinged 3D Door inside building doorways (replaces hollow open box holes!).
 * - Blocks AI & camera sightlines when closed, swings smoothly 95 deg when opened by player (`F`) or patrolling guards!
 * - Registered in `penetrableColliders` so AKM, Desert Eagle, and SVD Dragunov rounds punch straight through doors like IGI 2!
 */
export class PhysicalDoor {
  open = false;
  private angle = 0;
  private targetAngle = 0;
  pivot = new THREE.Group();
  hingePos: THREE.Vector3;
  centerPos: THREE.Vector3;
  private halfW: number;
  private baseYaw: number;
  body: RAPIER.RigidBody;
  col: RAPIER.Collider;
  private qTmp = new THREE.Quaternion();
  private eTmp = new THREE.Euler();

  constructor(
    scene: THREE.Scene,
    world: RAPIER.World,
    cx: number,
    cz: number,
    width: number,
    height: number,
    axis: 'x' | 'z',
    interior = false,
    staticBatch?: TacticalStaticBatch
  ) {
    const leafW = Math.max(0.8, width - 0.12);
    const leafH = Math.min(2.44, height - 0.08);
    this.halfW = leafW * 0.5;
    this.baseYaw = axis === 'x' ? 0 : Math.PI * 0.5;

    // Hinge sits at one jamb edge of the doorway
    const hx = axis === 'x' ? cx - this.halfW : cx;
    const hz = axis === 'x' ? cz : cz - this.halfW;
    this.hingePos = new THREE.Vector3(hx, 0, hz);
    this.centerPos = new THREE.Vector3(cx, leafH * 0.5, cz);

    this.pivot.position.set(hx, 0, hz);
    this.pivot.rotation.y = this.baseYaw;

    // Static steel door frame jambs + header -> merged across ALL doors into 1 single draw call!
    const jambH = leafH + 0.06;
    if (staticBatch) {
      _qTmp.setFromEuler(_eTmp.set(0, this.baseYaw, 0));
      _mParent.compose(_vPos.set(cx, 0, cz), _qTmp, _vScale.set(1, 1, 1));
      _qTmp.identity();
      for (const sx of [-width * 0.5 + 0.03, width * 0.5 - 0.03]) {
        _mLocal.compose(_vPos.set(sx, jambH * 0.5, 0), _qTmp, _vScale.set(0.07, jambH, 0.34));
        staticBatch.add(UNIT_BOX, MAT_FRAME, _mWorld.multiplyMatrices(_mParent, _mLocal));
      }
      _mLocal.compose(_vPos.set(0, leafH + 0.04, 0), _qTmp, _vScale.set(width + 0.06, 0.08, 0.35));
      staticBatch.add(UNIT_BOX, MAT_FRAME, _mWorld.multiplyMatrices(_mParent, _mLocal));
    } else {
      const frame = new THREE.Group();
      frame.position.set(cx, 0, cz);
      frame.rotation.y = this.baseYaw;
      for (const sx of [-width * 0.5 + 0.03, width * 0.5 - 0.03]) {
        const jamb = new THREE.Mesh(UNIT_BOX, MAT_FRAME);
        jamb.scale.set(0.07, jambH, 0.34);
        jamb.position.set(sx, jambH * 0.5, 0);
        frame.add(jamb);
      }
      const header = new THREE.Mesh(UNIT_BOX, MAT_FRAME);
      header.scale.set(width + 0.06, 0.08, 0.35);
      header.position.set(0, leafH + 0.04, 0);
      frame.add(header);
      frame.updateMatrix();
      frame.matrixAutoUpdate = false;
      scene.add(frame);
    }

    // Moving door leaf: 1 single merged vertex-colored mesh (leaf + kickplate + dual lever handle = 1 draw call!)
    const doorMat = interior
      ? materialBatched('wood', 0.68, 0.04)
      : materialBatched('metal', 0.48, 0.55);
    const leaf = new THREE.Mesh(getDoorAssemblyGeo(leafW, leafH, interior), doorMat);
    leaf.castShadow = leaf.receiveShadow = true;
    this.pivot.add(leaf);
    scene.add(this.pivot);

    // Kinematic collider registered as penetrable cover, excluded from initial navmesh bake via setDoorsColliderEnabled
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(cx, leafH * 0.5, cz));
    this.col = world.createCollider(RAPIER.ColliderDesc.cuboid(this.halfW, leafH * 0.5, 0.045), this.body);
    penetrableColliders.add(this.col.handle);
    this.syncPhysics(true);
  }

  toggle(fromPos?: { x: number; z: number }, silent = false) {
    this.open = !this.open;
    if (this.open && fromPos) {
      // Swing away from whoever opened the door!
      const yaw = this.baseYaw;
      const nx = -Math.sin(yaw), nz = Math.cos(yaw);
      const side = (fromPos.x - this.centerPos.x) * nx + (fromPos.z - this.centerPos.z) * nz;
      this.targetAngle = (side >= 0 ? -1 : 1) * (Math.PI * 0.53);
    } else {
      this.targetAngle = this.open ? Math.PI * 0.53 : 0;
    }
    if (!silent) {
      audio.doorMove(this.open);
      emitNoise(this.centerPos, 4.5);
    }
  }

  reset() {
    this.open = false;
    this.angle = 0;
    this.targetAngle = 0;
    this.pivot.rotation.y = this.baseYaw;
    this.syncPhysics(true);
  }

  private syncPhysics(immediate = false) {
    const totalYaw = this.baseYaw + this.angle;
    const cx = this.hingePos.x + Math.cos(totalYaw) * this.halfW;
    const cz = this.hingePos.z - Math.sin(totalYaw) * this.halfW;
    this.qTmp.setFromEuler(this.eTmp.set(0, totalYaw, 0));
    if (immediate) {
      this.body.setTranslation({ x: cx, y: this.centerPos.y, z: cz }, true);
      this.body.setRotation({ x: this.qTmp.x, y: this.qTmp.y, z: this.qTmp.z, w: this.qTmp.w }, true);
    } else {
      this.body.setNextKinematicTranslation({ x: cx, y: this.centerPos.y, z: cz });
      this.body.setNextKinematicRotation({ x: this.qTmp.x, y: this.qTmp.y, z: this.qTmp.z, w: this.qTmp.w });
    }
  }

  update(dt: number, guards?: { dead: boolean; pos: THREE.Vector3 }[], camPos?: THREE.Vector3) {
    if (camPos) {
      const dx = this.centerPos.x - camPos.x, dz = this.centerPos.z - camPos.z;
      this.pivot.visible = dx * dx + dz * dz < 105 * 105;
    }
    // Auto-open smoothly for living guards walking through doorways so AI patrols indoor rooms seamlessly!
    if (!this.open && guards) {
      for (let i = 0; i < guards.length; i++) {
        const g = guards[i];
        if (!g.dead && Math.abs(g.pos.x - this.centerPos.x) < 1.55 && Math.abs(g.pos.z - this.centerPos.z) < 1.55) {
          this.toggle(g.pos, true);
          break;
        }
      }
    }
    if (Math.abs(this.targetAngle - this.angle) > 1e-3) {
      this.angle += (this.targetAngle - this.angle) * Math.min(1, dt * 10);
      if (Math.abs(this.targetAngle - this.angle) <= 1e-3) this.angle = this.targetAngle;
      this.pivot.rotation.y = this.baseYaw + this.angle;
      this.syncPhysics(false);
    }
  }
}

export interface ZiplineDef { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number; label: string; }

/**
 * Classic Project IGI / IGI 2 Watchtower-to-Compound Steel Zipline!
 * Climb a watchtower, hook onto the cable (`F`), and glide silently above patrol routes (`Space` drops early).
 */
export class Zipline {
  start: THREE.Vector3;
  end: THREE.Vector3;
  len: number;
  dir: THREE.Vector3;
  label: string;

  constructor(scene: THREE.Scene, d: ZiplineDef, staticBatch?: TacticalStaticBatch) {
    this.start = new THREE.Vector3(d.x1, d.y1, d.z1);
    this.end = new THREE.Vector3(d.x2, d.y2, d.z2);
    this.label = d.label;
    this.dir = this.end.clone().sub(this.start);
    this.len = this.dir.length();
    this.dir.normalize();

    const mx = (d.x1 + d.x2) * 0.5, my = (d.y1 + d.y2) * 0.5, mz = (d.z1 + d.z2) * 0.5;
    _qTmp.setFromUnitVectors(_vUp, this.dir);

    if (staticBatch) {
      // Merge all zipline cables into 1 draw call, and share post/pulley batches with AlarmPanel (12 -> 1 extra draw call!)
      _mWorld.compose(_vPos.set(mx, my, mz), _qTmp, _vScale.set(0.016, this.len, 0.016));
      staticBatch.add(UNIT_CYL, MAT_CABLE, _mWorld);

      _qTmp.identity();
      _mWorld.compose(_vPos.set(d.x1, d.y1 - 0.65, d.z1), _qTmp, _vScale.set(0.05, 1.3, 0.05));
      staticBatch.add(UNIT_CYL, MAT_PANEL_BODY, _mWorld);

      _mWorld.compose(_vPos.set(d.x2, d.y2 - 1.1, d.z2), _qTmp, _vScale.set(0.06, 2.2, 0.06));
      staticBatch.add(UNIT_CYL, MAT_PANEL_BODY, _mWorld);

      _mWorld.compose(_vPos.set(d.x1, d.y1, d.z1), _qTmp, _vScale.set(0.16, 0.14, 0.16));
      staticBatch.add(UNIT_BOX, MAT_PANEL_YELLOW, _mWorld);
    } else {
      const cable = new THREE.Mesh(UNIT_CYL, MAT_CABLE);
      cable.position.set(mx, my, mz);
      cable.scale.set(0.016, this.len, 0.016);
      cable.quaternion.copy(_qTmp);
      cable.updateMatrix(); cable.matrixAutoUpdate = false;

      const postA = new THREE.Mesh(UNIT_CYL, MAT_PANEL_BODY);
      postA.position.set(d.x1, d.y1 - 0.65, d.z1);
      postA.scale.set(0.05, 1.3, 0.05);
      postA.updateMatrix(); postA.matrixAutoUpdate = false;

      const postB = new THREE.Mesh(UNIT_CYL, MAT_PANEL_BODY);
      postB.position.set(d.x2, d.y2 - 1.1, d.z2);
      postB.scale.set(0.06, 2.2, 0.06);
      postB.updateMatrix(); postB.matrixAutoUpdate = false;

      const pulley = new THREE.Mesh(UNIT_BOX, MAT_PANEL_YELLOW);
      pulley.position.copy(this.start);
      pulley.scale.set(0.16, 0.14, 0.16);
      pulley.updateMatrix(); pulley.matrixAutoUpdate = false;

      scene.add(cable, postA, postB, pulley);
    }
  }
}
