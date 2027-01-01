import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { Batch } from './batch';
import { buildProp, type PropDef, type GlowDef } from './props';
import { material, materialBatched, tex, waterNormal, type TexName } from './textures';
import { addShadowZone, lampSpots, searchlightSpots, dark, env } from './lighting';
import { FuseBox } from './power';
import { isTouch } from '../core/render';
import { buildNature, natureAssets, type NatureItem } from './nature';
import { buildGrass, groundDetail, hillDetail, SUN_DIR } from '../core/atmosphere';
import { AlarmPanel, PhysicalDoor, TacticalStaticBatch, Zipline, type AlarmPanelDef, type ZiplineDef } from './tacticalProps';
import { colliderSurf, penetrableColliders } from '../weapons/weaponSystem';
import type { WeaponId } from '../weapons/defs';
import type { Surface } from '../core/footsteps';
import type { LampSource } from '../core/render';
import type { Hittable } from '../weapons/targets';

export interface Opening { side: 'n' | 's' | 'e' | 'w'; at: number; w: number; }
export interface InnerWall { x1: number; z1: number; x2: number; z2: number; doors?: { at: number; w: number }[]; }
export interface BuildingDef { id: string; x: number; z: number; w: number; d: number; h: number; tex: TexName; color: number; doors: Opening[]; windows?: Opening[]; walls?: InnerWall[]; floor?: TexName; floorColor?: number; roofColor?: number; sign?: { text: string; side: 'n' | 's' | 'e' | 'w'; at: number }; lamp?: number; open?: boolean; skylight?: boolean; shadow?: boolean; }
export interface GuardDef { x: number; y?: number; z: number; role?: 'guard' | 'officer' | 'sniper'; route?: [number, number][]; yaw?: number; }
export interface CrateDef { x: number; y?: number; z: number; rot?: number; weapon?: WeaponId; rounds?: number; grenades?: number; label: string; }
export interface LevelDef {
  name: string; bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  spawn: { x: number; y?: number; z: number; yaw: number }; buildings: BuildingDef[]; props: PropDef[];
  fences: { x1: number; z1: number; x2: number; z2: number; h?: number }[]; towers: { x: number; z: number; h: number; searchlight?: boolean }[];
  rails: { x1: number; x2: number; z: number }[]; ground: { tex: TexName; x: number; z: number; w: number; d: number; y: number; color?: number }[];
  guards: GuardDef[]; cameras: { x: number; y: number; z: number; yaw: number; sweep?: number }[]; crates: CrateDef[];
  reinforcements: GuardDef[]; shadowZones: { x: number; z: number; w: number; d: number }[]; dummies?: [number, number][];
  alarmPanels?: AlarmPanelDef[]; ziplines?: ZiplineDef[];
}
export interface Ladder { box: THREE.Box3; top: number; inward: THREE.Vector3; spot: THREE.Vector3; }
export interface SearchlightRig { light: THREE.SpotLight; base: THREE.Vector3; origin: THREE.Vector3; phase: number; beam: THREE.Mesh; pool: THREE.Mesh; spotIdx: number; }

// Pre-merged vertex-colored explosive barrel (red steel drum + yellow hazard band -> 1 single InstancedMesh draw call for all barrels!)
const BARREL_MERGED_GEO: THREE.BufferGeometry = (() => {
  const paint = (src: THREE.BufferGeometry, hex: number) => {
    const g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    const c = new THREE.Color(hex), n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  const body = paint(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 12), 0xb62822);
  const band = paint(new THREE.CylinderGeometry(0.308, 0.308, 0.14, 12).translate(0, 0.08, 0), 0xffd040);
  const merged = mergeGeometries([body, band], false)!;
  body.dispose(); band.dispose();
  merged.computeBoundingSphere();
  return merged;
})();
const _barrelM4 = new THREE.Matrix4();

export class ExplosiveBarrel implements Hittable {
  hp = 35; exploded = false; mesh = new THREE.Object3D(); pos: THREE.Vector3; col: RAPIER.Collider;
  onExplode?: (pos: THREE.Vector3) => void;
  private inst?: THREE.InstancedMesh;
  private idx = 0;
  constructor(world: RAPIER.World, x: number, y: number, z: number) {
    this.pos = new THREE.Vector3(x, y + 0.45, z);
    this.mesh.position.copy(this.pos);
    this.col = world.createCollider(RAPIER.ColliderDesc.cylinder(0.45, 0.3).setTranslation(x, y + 0.45, z));
  }
  bindInstance(inst: THREE.InstancedMesh, idx: number) {
    this.inst = inst; this.idx = idx;
    _barrelM4.makeTranslation(this.pos.x, this.pos.y, this.pos.z);
    inst.setMatrixAt(idx, _barrelM4);
  }
  setExploded(ex: boolean) {
    this.exploded = ex;
    this.hp = ex ? 0 : 35;
    this.mesh.visible = !ex;
    if (this.inst) {
      if (ex) _barrelM4.makeScale(0, 0, 0);
      else _barrelM4.makeTranslation(this.pos.x, this.pos.y, this.pos.z);
      this.inst.setMatrixAt(this.idx, _barrelM4);
      this.inst.instanceMatrix.needsUpdate = true;
    }
    this.col.setEnabled(!ex);
  }
  takeHit(dmg: number) {
    if (this.exploded) return;
    this.hp -= dmg;
    if (this.hp <= 0) {
      this.setExploded(true);
      this.onExplode?.(this.pos);
    }
  }
  reset() { this.setExploded(false); }
}

export interface BuiltLevel {
  fuseBoxes: FuseBox[];
  /** Boat the player leaves by in mission 2. */
  boat: THREE.Vector3;
  ladders: Ladder[];
  searchlights: SearchlightRig[];
  terminals: Record<string, THREE.Vector3>;
  lamps: LampSource[];
  spotLights: THREE.SpotLight[];
  barrels: ExplosiveBarrel[];
  doors: PhysicalDoor[];
  alarmPanels: AlarmPanel[];
  ziplines: Zipline[];
  setDoorsColliderEnabled(on: boolean): void;
  registerBarrels(registry: Map<number, Hittable>, onExplode: (pos: THREE.Vector3) => void): void;
  registerAlarmPanels(registry: Map<number, Hittable>, onSabotage: (p: AlarmPanel, byShot: boolean) => void): void;
  resetBarrels(): void;
  resetTactical(): void;
  update(t: number, dt: number, camera?: THREE.Camera, alarmActive?: boolean, guards?: { dead: boolean; pos: THREE.Vector3 }[]): void;
}

const wireTexture = () => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; g.strokeStyle = '#9aa0a6'; g.lineWidth = 2.2; for (let i = -64; i < 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke(); } const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; };
const glowTexture = () => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); };
const signCache = new Map<string, THREE.CanvasTexture>();
const signTexture = (text: string) => {
  let t = signCache.get(text); if (t) return t;
  const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d')!;
  g.fillStyle = '#1b2a1f'; g.fillRect(0, 0, 512, 96); g.strokeStyle = '#e8e4c0'; g.lineWidth = 6; g.strokeRect(5, 5, 502, 86);
  g.fillStyle = '#e8e4c0'; g.font = 'bold 52px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 52);
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; signCache.set(text, t); return t;
};

const DEFAULT_ALARMS: AlarmPanelDef[] = [
  { x: -64, z: -5.8, yaw: 0, label: 'SECURITY WALL' },
  { x: -46, z: -36.8, yaw: 0, label: 'WAREHOUSE 1' },
  { x: -13, z: 22.3, yaw: Math.PI, label: 'ARMORY POST' },
  { x: 44, z: -18.2, yaw: Math.PI, label: 'BARRACKS GATE' },
  { x: 25, z: -41.3, yaw: 0, label: 'DISPATCH WALL' },
];

const DEFAULT_ZIPLINES: ZiplineDef[] = [
  { x1: -96.5, y1: 7.3, z1: -13, x2: -62, y2: 2.2, z2: -28, label: 'WEST TOWER -> WAREHOUSE' },
  { x1: 0, y1: 10.3, z1: -64.2, x2: 2, y2: 4.9, z2: -26.5, label: 'NORTH SNIPER -> CONTAINERS' },
  { x1: 90.2, y1: 8.3, z1: -34, x2: 73, y2: 2.3, z2: -10, label: 'EAST TOWER -> TRUCK BAY' },
];

export function buildLevel(level: LevelDef, scene: THREE.Scene, world: RAPIER.World): BuiltLevel {
  const b = new Batch(scene, world), glows: GlowDef[] = [], terminals: Record<string, THREE.Vector3> = {}, lamps: LampSource[] = [], TH = 0.3;
  searchlightSpots.length = 0; lampSpots.length = 0; penetrableColliders.clear(); colliderSurf.clear();

  // ---------- ground
  const GX = 170, GZ = 125;
  world.createCollider(RAPIER.ColliderDesc.cuboid(GX, 0.5, GZ).setTranslation(0, -0.5, 0));
  const planeUV = (g: THREE.PlaneGeometry, w: number, d: number, m: number) => {
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / m, uv.getY(i) * d / m);
  };
  const groundMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const ragged = (t: TexName) => t === 'dirt' || t === 'grass' || t === 'gravel';
  const flat = (t: TexName, x: number, z: number, w: number, d: number, y: number, color = 0xffffff, layer = 0) => {
    const g = new THREE.PlaneGeometry(w, d); planeUV(g, w, d, (tex(t).userData.meters as number) || 2); g.rotateX(-Math.PI / 2);
    g.setAttribute('aHalf', new THREE.Float32BufferAttribute([w / 2, d / 2, w / 2, d / 2, w / 2, d / 2, w / 2, d / 2], 2));
    const key = `${t}|${color}|${layer}`;
    let mat = groundMatCache.get(key);
    if (!mat) {
      mat = material(t, color, 1, 0).clone();
      mat.polygonOffset = true; mat.polygonOffsetFactor = -layer; mat.polygonOffsetUnits = -layer * 4;
      groundDetail(mat, t === 'asphalt' ? 0.6 : t === 'gravel' || t === 'dirt' ? 0.35 : 0, layer > 0 && ragged(t));
      groundMatCache.set(key, mat);
    }
    const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.receiveShadow = true; m.renderOrder = layer;
    m.updateMatrix(); m.matrixAutoUpdate = false; scene.add(m);
  };
  {
    const g = new THREE.PlaneGeometry(2400, 1290).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x4c5638, roughness: 1, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 12 }));
    m.position.set(0, -0.08, 90 - 645); m.updateMatrix(); m.matrixAutoUpdate = false; scene.add(m);
  }
  flat('grass', 0, (88 - GZ) / 2, GX * 2, GZ + 88, -0.02, 0xa8b090, -2);
  { const g = new THREE.PlaneGeometry(GX * 2, 8); planeUV(g, GX * 2, 8, 2.4); g.rotateX(-Math.PI / 2 + 0.16); const m = new THREE.Mesh(g, material('dirt', 0xc9b890, 1, 0)); m.position.set(0, -0.66, 91.9); m.receiveShadow = true; m.updateMatrix(); m.matrixAutoUpdate = false; scene.add(m); } // beach
  flat('gravel', 0, 0, 200, 140, 0.0, 0xd8d0c4, 0);
  const order = level.ground.map((g, i) => ({ g, i })).sort((a, b) => a.g.y - b.g.y || a.i - b.i);
  // Only patches that overlap need separating; stacking all of them buried boots 7 cm deep and covered the indoor floors
  const laid: { g: LevelDef['ground'][number]; y: number; layer: number }[] = [];
  order.forEach(({ g }) => {
    let y = Math.min(g.y, 0.012), layer = 1; for (const o of laid) if (Math.abs(o.g.x - g.x) < (o.g.w + g.w) / 2 && Math.abs(o.g.z - g.z) < (o.g.d + g.d) / 2) { y = Math.max(y, o.y + 0.004); layer = Math.max(layer, o.layer + 1); }
    laid.push({ g, y, layer }); flat(g.tex, g.x, g.z, g.w, g.d, y, g.color ?? 0xffffff, layer);
  });

  const wild = (x: number, z: number) => {
    if (z > 86 || (Math.abs(x) < 101.5 && Math.abs(z) < 71.5)) return false;
    return !level.ground.some(g => g.tex !== 'grass' && Math.abs(x - g.x) < g.w / 2 + 0.6 && Math.abs(z - g.z) < g.d / 2 + 0.6);
  };
  const landY = (x: number, z: number) => (Math.abs(z) < 30 && x > -152 && x < -112 ? Math.max(0, 2 - Math.tan(0.12) * (x + 132)) : 0);
  const grass = buildGrass(isTouch ? 0 : 15000, 165, 90, wild, landY);
  scene.add(grass.mesh);

  // sea
  const seaNorm = waterNormal();
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 500).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x163140, roughness: 0.12, metalness: 0.32, normalMap: seaNorm, normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 1.85 })
  );
  sea.position.set(0, -0.6, 90 + 250); sea.receiveShadow = false; sea.updateMatrix(); sea.matrixAutoUpdate = false; scene.add(sea);

  b.box(-132, 1.5, 0, 40, 1, 60, 'grass', 0x8a9070, { rotZ: -0.12, rough: 1 });
  const hillGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.sin(i * 7) * 0.1, r = 560 + (i % 3) * 40;
    if (Math.sin(a) > 0.55) continue;
    const R = 130 + (i % 4) * 40, hg = new THREE.SphereGeometry(R, 56, 18, 0, Math.PI * 2, 0, Math.PI / 2);
    // Ridges and gullies, then grass-to-rock colour by height
    const hp = hg.attributes.position, hc = new Float32Array(hp.count * 3);
    for (let v = 0; v < hp.count; v++) {
      const x = hp.getX(v), y = hp.getY(v), z = hp.getZ(v), th = Math.atan2(z, x), up = y / R;
      const ridge = Math.abs(Math.sin(th * 5 + i + up * 2)) * 0.55 + Math.abs(Math.sin(th * 13 + i * 3 + up * 5)) * 0.28 + Math.sin(th * 29 + up * 17 + i) * 0.09;
      const k = 1 - ridge * 0.24 * (0.35 + up * 0.65);
      hp.setXYZ(v, x * k, y * k, z * k);
      const rock = THREE.MathUtils.clamp((up - 0.35) * 1.5 + ridge * 0.35, 0, 1), sh = 0.85 + ridge * 0.3;
      hc[v * 3] = (0.075 + rock * 0.085) * sh; hc[v * 3 + 1] = (0.1 + rock * 0.045) * sh; hc[v * 3 + 2] = (0.05 + rock * 0.055) * sh;
    }
    hg.setAttribute('color', new THREE.BufferAttribute(hc, 3));
    hg.scale(1, 0.32 + (i % 5) * 0.06, 1).rotateY(i).translate(Math.cos(a) * r, -4, Math.sin(a) * r);
    hg.computeVertexNormals();
    hillGeos.push(hg);
  }
  if (hillGeos.length) {
    const mergedHills = mergeGeometries(hillGeos, false);
    for (const hg of hillGeos) hg.dispose();
    if (mergedHills) {
      const hm = new THREE.Mesh(mergedHills, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, envMapIntensity: 0.4 }));
      hillDetail(hm.material);
      hm.matrixAutoUpdate = false; scene.add(hm);
    }
  }

  // the water's edge stops you, except along the jetty
  for (const [x, z, hx, hz] of [[(4.3 - GX) / 2, 90, (GX + 4.3) / 2, 0.3], [(7.7 + GX) / 2, 90, (GX - 7.7) / 2, 0.3], [4.3, 93, 0.1, 3.2], [7.7, 93, 0.1, 3.2], [6, 96.2, 1.8, 0.2], [0, -GZ, GX, 1], [0, GZ, GX, 1], [-GX, 0, 1, GZ], [GX, 0, 1, GZ]]) {
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, 12, hz).setTranslation(x, 12, z));
  }

  // ---------- buildings, window mullions, interior ceiling rafters & physical hinged 3D doors!
  const tacticalBatch = new TacticalStaticBatch(scene);
  const doors: PhysicalDoor[] = [];
  const winPanes: THREE.BufferGeometry[] = [];
  const wallRun = (cx: number, cz: number, len: number, axis: 'x' | 'z', ops: { at: number; w: number; win: boolean }[], h: number, bd: BuildingDef, th = TH, interior = false) => {
    const piece = (a: number, c: number, y0: number, y1: number) => {
      if (c - a < 0.02 || y1 - y0 < 0.02) return;
      const mid = (a + c) / 2, L = c - a, hh = y1 - y0, yy = y0 + hh / 2;
      axis === 'x' ? b.box(cx + mid, yy, cz, L, hh, th, bd.tex, bd.color) : b.box(cx, yy, cz + mid, th, hh, L, bd.tex, bd.color);
      // Concrete plinth hugging the wall foot. Never one slab per building: that hid the real floor and everyone's legs under it
      if (y0 === 0 && !interior) axis === 'x' ? b.box(cx + mid, 0.14, cz, L, 0.28, th + 0.07, 'concrete', 0x5c5a55, { collide: false, rough: 0.94 }) : b.box(cx, 0.14, cz + mid, th + 0.07, 0.28, L, 'concrete', 0x5c5a55, { collide: false, rough: 0.94 });
    };
    let cur = -len / 2;
    for (const o of [...ops].sort((p, q) => p.at - q.at)) {
      const a = o.at - o.w / 2, c = o.at + o.w / 2;
      piece(cur, a, 0, h);
      if (o.win) {
        piece(a, c, 0, 1.05); piece(a, c, 2.25, h);
        const [px, pz] = axis === 'x' ? [cx + o.at, cz] : [cx, cz + o.at];
        if (axis === 'x') {
          b.box(px, 1.05, pz, o.w + 0.24, 0.1, th + 0.16, 'concrete', 0x62605b, { collide: false });
          b.box(px, 2.25, pz, o.w + 0.24, 0.1, th + 0.16, 'concrete', 0x62605b, { collide: false });
          // Vertical steel window mullion bars
          b.box(px, 1.65, pz, 0.05, 1.15, 0.06, 'metal', 0x2c3035, { collide: false });
        } else {
          b.box(px, 1.05, pz, th + 0.16, 0.1, o.w + 0.24, 'concrete', 0x62605b, { collide: false });
          b.box(px, 2.25, pz, th + 0.16, 0.1, o.w + 0.24, 'concrete', 0x62605b, { collide: false });
          b.box(px, 1.65, pz, 0.06, 1.15, 0.05, 'metal', 0x2c3035, { collide: false });
        }
        const pg = new THREE.PlaneGeometry(o.w, 1.2);
        if (axis === 'z') pg.rotateY(Math.PI / 2);
        pg.translate(px, 1.65, pz); winPanes.push(pg);
      } else {
        const doorH = Math.min(2.55, h - 0.35);
        piece(a, c, doorH, h);
        const [px, pz] = axis === 'x' ? [cx + o.at, cz] : [cx, cz + o.at];
        axis === 'x'
          ? b.box(px, doorH + 0.06, pz, o.w + 0.26, 0.16, th + 0.16, 'concrete', 0x585652, { collide: false })
          : b.box(px, doorH + 0.06, pz, th + 0.16, 0.16, o.w + 0.26, 'concrete', 0x585652, { collide: false });
        // Spawn physical hinged 3D door for human-scale doorways (<= 2.6 m; wide 3.6m+ cargo bays stay open for trucks/forklifts)
        if (o.w <= 2.6 && o.w >= 1.3 && bd.id !== 'gatehouse') {
          doors.push(new PhysicalDoor(scene, world, px, pz, o.w, doorH, axis, interior, tacticalBatch));
        }
      }
      cur = c;
    }
    piece(cur, len / 2, 0, h);
  };

  for (const bd of level.buildings) {
    const { x, z, w, d, h } = bd;
    if (!bd.open) {
      const ops = (side: string) => [
        ...bd.doors.filter(o => o.side === side).map(o => ({ at: o.at, w: o.w, win: false })),
        ...(bd.windows ?? []).filter(o => o.side === side).map(o => ({ at: o.at, w: o.w, win: true })),
      ];
      wallRun(x, z - d / 2, w, 'x', ops('n'), h, bd);
      wallRun(x, z + d / 2, w, 'x', ops('s'), h, bd);
      wallRun(x + w / 2, z, d, 'z', ops('e'), h, bd);
      wallRun(x - w / 2, z, d, 'z', ops('w'), h, bd);
      for (const iw of bd.walls ?? []) {
        const len = Math.hypot(iw.x2 - iw.x1, iw.z2 - iw.z1), axis = Math.abs(iw.z2 - iw.z1) < 0.01 ? 'x' : 'z';
        const cx = x + (iw.x1 + iw.x2) / 2, cz = z + (iw.z1 + iw.z2) / 2;
        wallRun(cx, cz, len, axis, (iw.doors ?? []).map(o => ({ ...o, win: false })), Math.min(h, 3.6), { ...bd, tex: 'plaster', color: 0xc8c0a8 }, 0.2, true);
      }
      flat(bd.floor ?? 'concrete', x, z, w - 0.2, d - 0.2, 0.036, bd.floorColor ?? 0x8a8780, 8);
      // Interior steel ceiling rafters & roof coping trim
      const beamStep = Math.max(4, Math.round(w / 4));
      for (let bx = -w / 2 + beamStep; bx <= w / 2 - beamStep * 0.6; bx += beamStep) {
        b.box(x + bx, h - 0.12, z, 0.18, 0.22, d - 0.4, 'metal', 0x3b4046, { collide: false, rough: 0.55, metal: 0.6 });
      }
      for (const sz of [-d / 2 - 0.25, d / 2 + 0.25]) b.box(x, h + 0.36, z + sz, w + 0.85, 0.24, 0.26, 'concrete', 0x5a5e62, { collide: false, rough: 0.85 });
      for (const sx of [-w / 2 - 0.25, w / 2 + 0.25]) b.box(x + sx, h + 0.36, z, 0.26, 0.24, d + 0.85, 'concrete', 0x5a5e62, { collide: false, rough: 0.85 });
      if (w >= 14) {
        b.box(x - w * 0.22, h + 0.72, z + d * 0.15, 2.4, 0.95, 1.8, 'metal', 0x62686e, { collide: false, rough: 0.48, metal: 0.62 });
        b.box(x + w * 0.25, h + 0.62, z - d * 0.18, 1.4, 0.7, 1.4, 'metal', 0x50555a, { collide: false, rough: 0.5, metal: 0.6 });
      }
      if (bd.shadow !== false) addShadowZone(x, z, w - 0.6, d - 0.6, true);
    } else {
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.box(x + sx * (w / 2 - 0.4), h / 2, z + sz * (d / 2 - 0.4), 0.5, h, 0.5, 'metal', 0x555a60);
    }
    b.box(x, h + 0.15, z, w + 0.8, 0.3, d + 0.8, 'roof', bd.roofColor ?? 0x6a6e72, { rough: 0.7, metal: 0.3 });
    if (bd.skylight) {
      for (let i = -1; i <= 1; i++) {
        b.box(x + i * (w / 3), h + 0.33, z, w / 6, 0.08, d * 0.5, 'metal', 0xcfe8ff, { collide: false, emissive: 0x6a8aa0 });
        glows.push({ x: x + i * (w / 3), y: h - 0.8, z, color: 0xcfe8ff, size: 7, intensity: 0.25 });
      }
    }
    if (bd.lamp) {
      const ly = Math.min(h - 0.6, 5.2);
      lamps.push({ x, y: ly, z, color: 0xffd9a0, intensity: bd.lamp, dist: Math.max(w, d) * 1.2 });
      glows.push({ x, y: ly, z, color: 0xffd9a0, size: 3.2, intensity: 0.75 });
      b.box(x, Math.min(h - 0.28, 5.45), z, 0.9, 0.1, 0.32, 'metal', 0xffe9b0, { collide: false, emissive: 0xffe0a0 });
    }
    if (bd.sign) {
      const s = bd.sign, st = signTexture(s.text);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 0.66), new THREE.MeshStandardMaterial({ map: st, emissive: 0xffffff, emissiveMap: st, emissiveIntensity: 0.32 }));
      const off = 0.2, px = s.side === 'e' ? x + w / 2 + off : s.side === 'w' ? x - w / 2 - off : x + s.at;
      const pz = s.side === 'n' ? z - d / 2 - off : s.side === 's' ? z + d / 2 + off : z + s.at;
      plane.position.set(px, Math.min(h - 0.5, 3.2), pz);
      plane.rotation.y = s.side === 's' ? 0 : s.side === 'n' ? Math.PI : s.side === 'e' ? Math.PI / 2 : -Math.PI / 2;
      plane.updateMatrix(); plane.matrixAutoUpdate = false;
      scene.add(plane);
    }
  }
  if (winPanes.length) {
    const mergedPanes = mergeGeometries(winPanes, false);
    for (const pg of winPanes) pg.dispose();
    if (mergedPanes) {
      const pm = new THREE.Mesh(mergedPanes, new THREE.MeshBasicMaterial({ color: 0xffd890, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }));
      pm.matrixAutoUpdate = false; scene.add(pm);
    }
  }
  for (const sz of level.shadowZones) addShadowZone(sz.x, sz.z, sz.w, sz.d, false);

  // ---------- fences
  const wireMat = new THREE.MeshStandardMaterial({ map: wireTexture(), transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 });
  const wires: THREE.BufferGeometry[] = [];
  for (const f of level.fences) {
    const h = f.h ?? 3, dx = f.x2 - f.x1, dz = f.z2 - f.z1, len = Math.hypot(dx, dz), rot = Math.atan2(-dz, dx), cx = (f.x1 + f.x2) / 2, cz = (f.z1 + f.z2) / 2;
    b.collider(cx, h / 2, cz, len / 2, h / 2, 0.06, rot);
    const g = new THREE.PlaneGeometry(len, h); const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / 0.8, uv.getY(i) * h / 0.8);
    g.rotateY(rot); g.translate(cx, h / 2, cz); wires.push(g);
    const posts = Math.max(1, Math.round(len / 3));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      b.box(f.x1 + dx * t, h / 2 + 0.1, f.z1 + dz * t, 0.12, h + 0.2, 0.12, 'metal', 0x3a3f44, { collide: false });
    }
    b.box(cx, h + 0.05, cz, len, 0.07, 0.07, 'metal', 0x3a3f44, { rot, collide: false });
    b.box(cx, h * 0.5, cz, len, 0.05, 0.05, 'metal', 0x3a3f44, { rot, collide: false });
  }
  if (wires.length) {
    const m = new THREE.Mesh(mergeWire(wires), wireMat);
    m.castShadow = false; m.matrixAutoUpdate = false; scene.add(m);
  }

  // ---------- towers with searchlights & ladders
  const searchlights: SearchlightRig[] = [], spotLights: THREE.SpotLight[] = [], ladders: Ladder[] = [];
  const gtex = glowTexture();
  const coneMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const poolMat = new THREE.MeshBasicMaterial({ map: gtex, color: 0xfff0c8, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  for (const t of level.towers) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(t.x + sx * 1.4, t.h / 2, t.z + sz * 1.4, 0.25, t.h, 0.25, 'metal', 0x4a4f55);
    for (let i = 1; i < t.h / 1.5; i++) b.box(t.x, i * 1.5, t.z - 1.4, 2.8, 0.06, 0.06, 'metal', 0x4a4f55, { collide: false });
    b.box(t.x, t.h, t.z, 3.6, 0.2, 3.6, 'wood', 0x6a5a48);
    const lx = Math.abs(t.x) > Math.abs(t.z) ? -Math.sign(t.x) : 0, lz = lx ? 0 : -Math.sign(t.z) || 1;
    const along = lx ? 'z' : 'x', lad = { x: t.x + lx * 1.88, z: t.z + lz * 1.88 }, top = t.h + 0.1;
    for (const s of [-0.32, 0.32]) b.box(lad.x + (along === 'x' ? s : 0), (t.h + 1.1) / 2, lad.z + (along === 'z' ? s : 0), along === 'x' ? 0.06 : 0.07, t.h + 1.1, along === 'z' ? 0.06 : 0.07, 'metal', 0x3c4146, { collide: false, metal: 0.6 });
    for (let y = 0.3; y < t.h + 0.05; y += 0.3) b.box(lad.x, y, lad.z, along === 'x' ? 0.64 : 0.04, 0.04, along === 'z' ? 0.64 : 0.04, 'metal', 0x5a6066, { collide: false, metal: 0.6 });
    ladders.push({
      box: new THREE.Box3(
        new THREE.Vector3(Math.min(lad.x, lad.x + lx * 0.9) - (along === 'x' ? 0.55 : 0.05), -0.5, Math.min(lad.z, lad.z + lz * 0.9) - (along === 'z' ? 0.55 : 0.05)),
        new THREE.Vector3(Math.max(lad.x, lad.x + lx * 0.9) + (along === 'x' ? 0.55 : 0.05), top + 1.2, Math.max(lad.z, lad.z + lz * 0.9) + (along === 'z' ? 0.55 : 0.05))
      ),
      top,
      inward: new THREE.Vector3(-lx, 0, -lz),
      spot: new THREE.Vector3(lad.x + lx * 0.4, 0, lad.z + lz * 0.4),
    });
    for (const [ox, oz, w2, d2] of [[0, -1.7, 3.6, 0.06], [0, 1.7, 3.6, 0.06], [-1.7, 0, 0.06, 3.6], [1.7, 0, 0.06, 3.6]] as const) {
      const ladderSide = (lz && Math.sign(oz) === lz) || (lx && Math.sign(ox) === lx);
      if (!ladderSide) { b.box(t.x + ox, t.h + 0.55, t.z + oz, w2, 1.0, d2, 'wood', 0x5a4a38); continue; }
      for (const s of [-1, 1]) b.box(t.x + ox + (lz ? s * 1.15 : 0), t.h + 0.55, t.z + oz + (lx ? s * 1.15 : 0), lz ? 1.3 : w2, 1.0, lx ? 1.3 : d2, 'wood', 0x5a4a38);
    }
    b.box(t.x, t.h + 2.7, t.z, 4.2, 0.2, 4.2, 'roof', 0x4a4f55, { collide: false });
    for (const sx of [-1.8, 1.8]) for (const sz of [-1.8, 1.8]) b.box(t.x + sx, t.h + 1.4, t.z + sz, 0.1, 2.6, 0.1, 'metal', 0x4a4f55, { collide: false });
    if (t.searchlight) {
      const origin = new THREE.Vector3(t.x, t.h + 1.2, t.z);
      const l = new THREE.SpotLight(0xfff0d0, 900, 90, 0.22, 0.5, 1.4); l.position.copy(origin); l.target.position.set(t.x, 0, t.z + 20); scene.add(l, l.target);
      spotLights.push(l);
      const cg = new THREE.ConeGeometry(8.5, 1, 20, 1, true); cg.translate(0, -0.5, 0); cg.rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(cg, coneMat); beam.position.copy(origin); beam.frustumCulled = false; scene.add(beam);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(18, 18).rotateX(-Math.PI / 2), poolMat); pool.position.set(t.x, 0.04, t.z + 20); pool.renderOrder = 25; scene.add(pool);
      const spotIdx = searchlightSpots.length; searchlightSpots.push({ x: t.x, z: t.z + 20, r: 8.5 });
      searchlights.push({ light: l, base: new THREE.Vector3(t.x, 0, t.z), origin, phase: searchlights.length * 2.1, beam, pool, spotIdx });
      glows.push({ x: t.x, y: t.h + 1.2, z: t.z, color: 0xfff0d0, size: 5, intensity: 1 });
    }
  }

  // ---------- rails & props
  for (const r of level.rails) {
    const len = r.x2 - r.x1, cx = (r.x1 + r.x2) / 2;
    b.box(cx, 0.1, r.z, len, 0.2, 3.6, 'gravel', 0x9a948a, { collide: false });
    for (let x = r.x1; x < r.x2; x += 0.75) b.box(x, 0.24, r.z, 0.25, 0.1, 2.6, 'wood', 0x4a3a2a, { collide: false });
    for (const dz of [-0.72, 0.72]) b.box(cx, 0.34, r.z + dz, len, 0.14, 0.09, 'rust', 0x8a8a8a, { collide: false, metal: 0.7, rough: 0.4 });
  }
  const barrels: ExplosiveBarrel[] = [], wildlife: NatureItem[] = [];
  for (const p of level.props) {
    if ((p.t === 'tree' && natureAssets.fir && natureAssets.pine) || (p.t === 'bush' && natureAssets.shrubs) || (p.t === 'rock' && natureAssets.rocks)) { if (p.z < 86) wildlife.push(p as unknown as NatureItem); continue; }
    if (p.t === 'barrel') {
      const v = Math.sin((p.x * 12.9898 + p.z * 78.233 + 37.7) * 43758.5453);
      if (Math.floor((v - Math.floor(v)) * 4) === 1) {
        barrels.push(new ExplosiveBarrel(world, p.x, p.y ?? 0, p.z));
        continue;
      }
    }
    buildProp(b, p, glows, terminals);
    if (p.t === 'lightpole') {
      const rot = p.rot ?? 0, lx = p.x + 0.9 * Math.cos(rot), lz = p.z - 0.9 * Math.sin(rot), h = p.h ?? 9;
      lamps.push({ x: lx, y: h - 0.4, z: lz, color: 0xffd28a, intensity: 14, dist: 22, pole: true });
      lampSpots.push({ x: lx, z: lz, r: 9 });
    }
  }
  if (!terminals.end_computer && terminals.supply_truck) {
    buildProp(b, { t: 'terminal', x: 80.5, z: 3.8, rot: Math.PI, id: 'end_computer', color: 0x00f0c8 }, glows, terminals);
  }
  buildDock(b);
  b.finish();
  const nature = buildNature(wildlife, scene, world, landY, wild);

  if (barrels.length) {
    const barrelInst = new THREE.InstancedMesh(BARREL_MERGED_GEO, materialBatched('rust', 0.46, 0.35), barrels.length);
    barrelInst.castShadow = barrelInst.receiveShadow = true;
    barrelInst.frustumCulled = false;
    barrels.forEach((br, i) => br.bindInstance(barrelInst, i));
    barrelInst.instanceMatrix.needsUpdate = true;
    scene.add(barrelInst);
  }

  // ---------- Physical IGI 2 Wall Alarm Panels & Watchtower Steel Ziplines (static parts merged in tacticalBatch)
  const alarmPanels = (level.alarmPanels ?? DEFAULT_ALARMS).map(d => new AlarmPanel(scene, world, d, tacticalBatch));
  const ziplines = (level.ziplines ?? DEFAULT_ZIPLINES).map(d => new Zipline(scene, d, tacticalBatch));
  tacticalBatch.finish();

  // ---------- batched glow halos
  let glowInst: THREE.InstancedMesh | undefined;
  const glowPos: THREE.Vector3[] = [], glowScale: number[] = [];
  if (glows.length) {
    const gMat = new THREE.MeshBasicMaterial({ map: gtex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.42, fog: false });
    glowInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), gMat, glows.length);
    glowInst.frustumCulled = false;
    const c = new THREE.Color(), m4 = new THREE.Matrix4();
    glows.forEach((g, i) => {
      const p = new THREE.Vector3(g.x, g.y, g.z); glowPos.push(p); g.size *= 0.6; glowScale.push(g.size);
      c.setHex(g.color).multiplyScalar(Math.min(1.2, g.intensity));
      glowInst!.setColorAt(i, c);
      m4.makeScale(g.size, g.size, g.size).setPosition(p);
      glowInst!.setMatrixAt(i, m4);
    });
    if (glowInst.instanceColor) glowInst.instanceColor.needsUpdate = true;
    scene.add(glowInst);
  }

  // ---------- light pools under lamps (night), sun shafts through doors and skylights (clear dusk), power
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolsM = new THREE.InstancedMesh(poolGeo, new THREE.MeshBasicMaterial({ map: gtex, color: 0xffc27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), Math.max(1, lampSpots.length));
  poolsM.frustumCulled = false; poolsM.renderOrder = 24; scene.add(poolsM);
  const shafts = buildShafts(level, scene), fuseBoxes = [new FuseBox(scene, world, 0, -71, -36.8, 0, 'WEST FUSE BOX'), new FuseBox(scene, world, 1, 43, -42.3, 0, 'EAST FUSE BOX')];
  let litKey = '';
  const slTarget = new THREE.Vector3(), instM = new THREE.Matrix4(), instS = new THREE.Vector3(), lastCamQ = new THREE.Quaternion(9, 9, 9, 9);
  return {
    fuseBoxes, boat: new THREE.Vector3(6.8, 1.1, 93.5), searchlights, terminals, ladders, lamps, spotLights, barrels, doors, alarmPanels, ziplines,
    setDoorsColliderEnabled(on: boolean) {
      for (const d of doors) d.col.setEnabled(on);
    },
    registerBarrels(registry, onExplode) {
      for (const br of barrels) { br.onExplode = onExplode; registry.set(br.col.handle, br); }
    },
    registerAlarmPanels(registry, onSabotage) {
      for (const ap of alarmPanels) { ap.onSabotage = onSabotage; registry.set(ap.col.handle, ap); }
    },
    resetBarrels() { for (const br of barrels) br.reset(); },
    resetTactical() {
      for (const d of doors) d.reset();
      for (const ap of alarmPanels) ap.reset();
      for (const f of fuseBoxes) f.reset();
    },
    update(t: number, dt: number, camera?: THREE.Camera, alarmActive = false, guards?: { dead: boolean; pos: THREE.Vector3 }[]) {
      grass.time.value = t; nature.update(t);
      seaNorm.offset.set(t * 0.018, Math.sin(t * 0.35) * 0.015 - t * 0.025);
      for (let i = 0; i < doors.length; i++) doors[i].update(dt, guards, camera?.position);
      for (let i = 0; i < alarmPanels.length; i++) alarmPanels[i].updateVisual(t, alarmActive);
      const key = `${env.night}${env.out}${env.ambient}`, relit = key !== litKey;
      if (relit) {
        litKey = key; (poolsM.material as THREE.MeshBasicMaterial).opacity = env.night ? 0.2 : 0.04; shafts.visible = env.ambient === 1;
        lampSpots.forEach((l, i) => { const k = dark(l.x) ? 0 : 17; poolsM.setMatrixAt(i, instM.makeScale(k, k, k).setPosition(l.x, 0.05, l.z)); }); poolsM.instanceMatrix.needsUpdate = true; lastCamQ.set(9, 9, 9, 9);
        if (glowInst) (glowInst.material as THREE.MeshBasicMaterial).opacity = env.night ? 0.3 : 0.42;
      }
      for (const s of searchlights) {
        const off = dark(s.base.x); if (relit) { s.beam.visible = s.pool.visible = !off; s.light.intensity = off ? 0 : env.night ? 1300 : 900; searchlightSpots[s.spotIdx].off = off; } if (off) continue;
        const a = t * 0.35 + s.phase;
        const tx = s.base.x + Math.sin(a) * 30, tz = s.base.z + 22 + Math.cos(a * 0.7) * 14;
        s.light.target.position.set(tx, 0, tz);
        slTarget.set(tx, 0, tz);
        const dist = s.origin.distanceTo(slTarget);
        s.beam.scale.set(1, 1, dist); s.beam.lookAt(slTarget);
        s.pool.position.set(tx, 0.04, tz);
        searchlightSpots[s.spotIdx].x = tx; searchlightSpots[s.spotIdx].z = tz;
      }
      if (glowInst && camera && Math.abs(1 - Math.abs(lastCamQ.dot(camera.quaternion))) > 1e-4) {
        lastCamQ.copy(camera.quaternion);
        for (let i = 0; i < glowPos.length; i++) {
          const sc = dark(glowPos[i].x) ? 0 : glowScale[i];
          instM.compose(glowPos[i], lastCamQ, instS.set(sc, sc, sc));
          glowInst.setMatrixAt(i, instM);
        }
        glowInst.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

/** Timber jetty through the south gate, with a rigid boat tied up at the end. */
function buildDock(b: Batch) {
  const x = 6, z0 = 78, z1 = 96;
  b.box(x, 0.24, (z0 + z1) / 2, 3.2, 0.12, z1 - z0, 'wood', 0x7a6650);
  for (let z = z0 + 0.5; z < z1; z += 3) for (const s of [-1.45, 1.45]) { b.geo(new THREE.CylinderGeometry(0.13, 0.15, 2.4, 10), x + s, 0.1, z, 'wood', 0x4a3c2c); b.geo(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 10), x + s, 1.32, z, 'steel', 0x2c3034); }
  for (const s of [-1.45, 1.45]) b.box(x + s, 1.0, (z0 + z1) / 2, 0.05, 0.05, z1 - z0 - 1, 'wood', 0x5a4a38, { collide: false });
  b.box(x, 0.12, z0 - 0.4, 3.2, 0.16, 0.8, 'wood', 0x6c5844);
  for (const s of [-1, 1]) { b.box(6 + s * 3, 1.6, 70, 0.22, 3.2, 0.22, 'steel', 0x3a3f44); }
  // boat: two inflated tubes meeting at the bow, a deck, console and outboard
  const bx = 9.2, bz = 93.5, by = -0.42, tube = (pts: [number, number, number][]) => b.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), 28, 0.3, 12), bx, by, bz, 'steel', 0x23282c, { rough: 0.8, metal: 0 });
  tube([[-0.95, -0.12, -2.6], [-1, -0.12, 0], [-0.9, -0.05, 1.7], [0, 0.18, 3.1], [0.9, -0.05, 1.7], [1, -0.12, 0], [0.95, -0.12, -2.6]]);
  b.box(bx, by - 0.2, bz - 0.4, 1.6, 0.12, 4.4, 'steel', 0x4a5054, { collide: false }); b.box(bx, by + 0.25, bz - 0.5, 0.6, 0.9, 0.5, 'steel', 0x5a6166, { collide: false }); b.box(bx, by + 0.78, bz - 0.35, 0.55, 0.3, 0.04, 'steel', 0x99a6ad, { collide: false, rotX: -0.4 });
  b.box(bx, by + 0.35, bz - 2.75, 0.42, 0.62, 0.5, 'steel', 0x16181a, { collide: false }); b.box(bx, by - 0.3, bz - 2.85, 0.14, 0.8, 0.2, 'steel', 0x2c3034, { collide: false });
}

/** Low sun through doorways, and daylight under skylights: soft additive wedges that fade along their length. */
function buildShafts(level: LevelDef, scene: THREE.Scene) {
  const pos: number[] = [], col: number[] = [], quad = (p: number[][], a: number[]) => { for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...p[i]); col.push(a[i], a[i] * 0.72, a[i] * 0.44); } };
  const sx = -SUN_DIR.x, sz = -SUN_DIR.z, drop = -SUN_DIR.y;
  for (const bd of level.buildings) {
    if (bd.open || bd.id === 'gatehouse') continue;
    for (const o of [...bd.doors.map(d => ({ ...d, lo: 0.05, hi: 2.4 })), ...(bd.windows ?? []).map(d => ({ ...d, lo: 1.1, hi: 2.2 }))]) {
      const ax = o.side === 'n' || o.side === 's', nx = o.side === 'e' ? -1 : o.side === 'w' ? 1 : 0, nz = o.side === 's' ? -1 : o.side === 'n' ? 1 : 0; if (nx * sx + nz * sz < 0.25) continue;
      const cx = bd.x - nx * bd.w / 2 + (ax ? o.at : 0), cz = bd.z - nz * bd.d / 2 + (ax ? 0 : o.at), h = o.w / 2 - 0.1, L = Math.min(4.2, (ax ? bd.d : bd.w) * 0.36), k = 0.02;
      const at = (s: number, y: number, t: number) => [cx + (ax ? s * h : nx * 0.2) + sx * L * t, Math.max(0.03, y + drop * L * t), cz + (ax ? nz * 0.2 : s * h) + sz * L * t];
      for (const s of [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9]) quad([at(s, o.lo, 0), at(s, o.hi, 0), at(s, o.hi, 1), at(s, o.lo, 1)], [k, k, 0, 0]);
      for (const y of [o.lo, o.hi]) quad([at(-1, y, 0), at(1, y, 0), at(1, y, 1), at(-1, y, 1)], [k * 1.6, k * 1.6, 0, 0]);
    }
    if (bd.skylight) for (let i = -1; i <= 1; i++) { const cx = bd.x + i * bd.w / 3, w = bd.w / 12, d = bd.d / 4, T = bd.h - 0.1, k = 0.011; for (const s of [-1, 0, 1]) { quad([[cx + s * w, T, bd.z - d], [cx + s * w, T, bd.z + d], [cx + s * w * 1.5, 0.05, bd.z + d * 1.2], [cx + s * w * 1.5, 0.05, bd.z - d * 1.2]], [k, k, 0, 0]); quad([[cx - w, T, bd.z + s * d], [cx + w, T, bd.z + s * d], [cx + w * 1.5, 0.05, bd.z + s * d * 1.2], [cx - w * 1.5, 0.05, bd.z + s * d * 1.2]], [k, k, 0, 0]); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })); m.renderOrder = 26; m.frustumCulled = false; scene.add(m); return m;
}

function mergeWire(g: THREE.BufferGeometry[]) {
  const prepped = g.map(x => { x.deleteAttribute('normal'); const ni = x.toNonIndexed(); x.dispose(); ni.computeVertexNormals(); return ni; });
  const merged = mergeGeometries(prepped)!;
  for (const x of prepped) x.dispose();
  return merged;
}

export function makeSurfaceMap(level: LevelDef): (x: number, y: number, z: number) => Surface {
  const kind = (t: TexName): Surface => (t === 'asphalt' || t === 'concrete' ? 'hard' : t === 'grass' ? 'grass' : t === 'wood' ? 'wood' : 'gravel');
  const patches = level.ground.map((g, i) => ({ g, i })).sort((a, b) => b.g.y - a.g.y || b.i - a.i).map(({ g }) => g);
  return (x, y, z) => {
    if (y > 1.2) return level.towers.some(t => Math.abs(x - t.x) < 1.9 && Math.abs(z - t.z) < 1.9) ? 'wood' : 'metal';
    for (const b of level.buildings) if (!b.open && Math.abs(x - b.x) < b.w / 2 && Math.abs(z - b.z) < b.d / 2) return b.floor === 'wood' ? 'wood' : 'hard';
    for (const g of patches) if (Math.abs(x - g.x) < g.w / 2 && Math.abs(z - g.z) < g.d / 2) return kind(g.tex);
    return Math.abs(x) < 100 && Math.abs(z) < 70 ? 'gravel' : 'grass';
  };
}
