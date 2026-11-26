import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { Batch } from './batch';
import { buildProp, type PropDef, type GlowDef } from './props';
import { material, tex, type TexName } from './textures';
import { addShadowZone } from './lighting';
import type { Surface } from '../core/footsteps';

export interface Opening { side: 'n' | 's' | 'e' | 'w'; at: number; w: number; }
export interface InnerWall { x1: number; z1: number; x2: number; z2: number; doors?: { at: number; w: number }[]; }
export interface BuildingDef { id: string; x: number; z: number; w: number; d: number; h: number; tex: TexName; color: number; doors: Opening[]; windows?: Opening[]; walls?: InnerWall[]; floor?: TexName; floorColor?: number; roofColor?: number; sign?: { text: string; side: 'n' | 's' | 'e' | 'w'; at: number }; lamp?: number; open?: boolean; skylight?: boolean; shadow?: boolean; }
export interface GuardDef { x: number; y?: number; z: number; role?: 'guard' | 'officer' | 'sniper'; route?: [number, number][]; yaw?: number; }
export interface CrateDef { x: number; z: number; rot?: number; weapon?: 'rifle' | 'smg' | 'shotgun' | 'pistol'; rounds?: number; grenades?: number; label: string; }
export interface LevelDef {
  name: string; bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  spawn: { x: number; y?: number; z: number; yaw: number }; buildings: BuildingDef[]; props: PropDef[];
  fences: { x1: number; z1: number; x2: number; z2: number; h?: number }[]; towers: { x: number; z: number; h: number; searchlight?: boolean }[];
  rails: { x1: number; x2: number; z: number }[]; ground: { tex: TexName; x: number; z: number; w: number; d: number; y: number; color?: number }[];
  guards: GuardDef[]; cameras: { x: number; y: number; z: number; yaw: number; sweep?: number }[]; crates: CrateDef[];
  reinforcements: GuardDef[]; shadowZones: { x: number; z: number; w: number; d: number }[]; dummies?: [number, number][];
}
export interface Ladder { box: THREE.Box3; top: number; inward: THREE.Vector3; /** where the climber's feet sit (on the centre line, just off the rungs) */ spot: THREE.Vector3; }
export interface BuiltLevel { ladders: Ladder[]; searchlights: { light: THREE.SpotLight; base: THREE.Vector3; phase: number }[]; terminals: Record<string, THREE.Vector3>; update(t: number): void; }

const wireTexture = () => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; g.strokeStyle = '#9aa0a6'; g.lineWidth = 2.2; for (let i = -64; i < 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke(); } const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; };
const glowTexture = () => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); };
const signTexture = (text: string) => { const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d')!; g.fillStyle = '#1b2a1f'; g.fillRect(0, 0, 512, 96); g.strokeStyle = '#e8e4c0'; g.lineWidth = 6; g.strokeRect(5, 5, 502, 86); g.fillStyle = '#e8e4c0'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 52); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };

export function buildLevel(level: LevelDef, scene: THREE.Scene, world: RAPIER.World): BuiltLevel {
  const b = new Batch(scene, world), glows: GlowDef[] = [], terminals: Record<string, THREE.Vector3> = {}, TH = 0.3;
  let realLights = 0;
  const addLight = (x: number, y: number, z: number, color: number, intensity: number, dist: number) => { if (realLights++ >= 8) return; const l = new THREE.PointLight(color, intensity, dist, 1.6); l.position.set(x, y, z); scene.add(l); };

  // ---------- ground
  const bg = level.bounds, GX = 170, GZ = 125;
  world.createCollider(RAPIER.ColliderDesc.cuboid(GX, 0.5, GZ).setTranslation(0, -0.5, 0));
  const planeUV = (g: THREE.PlaneGeometry, w: number, d: number, m: number) => { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / m, uv.getY(i) * d / m); };
  // Ground is several flat layers stacked a few mm apart. Each layer gets its own height and a polygon offset by stacking order,
  // so overlapping patches (crossing roads at the same height, roads under concrete pads) never fight for the same pixels.
  const flat = (t: TexName, x: number, z: number, w: number, d: number, y: number, color = 0xffffff, layer = 0) => {
    const g = new THREE.PlaneGeometry(w, d); planeUV(g, w, d, (tex(t).userData.meters as number) || 2); g.rotateX(-Math.PI / 2);
    const mat = material(t, color, 1, 0).clone(); mat.polygonOffset = true; mat.polygonOffsetFactor = -layer; mat.polygonOffsetUnits = -layer * 4;
    const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.receiveShadow = true; m.renderOrder = layer; scene.add(m);
  };
  // countryside beyond the yard (plain, fog hides its far edge) so the flyover never shows the world ending; stops at the shoreline
  { const g = new THREE.PlaneGeometry(2400, 1290).rotateX(-Math.PI / 2), m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x4c5638, roughness: 1, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 12 })); m.position.set(0, -0.08, 90 - 645); scene.add(m); }
  flat('grass', 0, 0, GX * 2, GZ * 2, -0.02, 0xa8b090, -2);
  flat('gravel', 0, 0, 200, 140, 0.0, 0xd8d0c4, 0);
  const order = level.ground.map((g, i) => ({ g, i })).sort((a, b) => a.g.y - b.g.y || a.i - b.i);
  order.forEach(({ g }, rank) => flat(g.tex, g.x, g.z, g.w, g.d, g.y + rank * 0.0015, g.color ?? 0xffffff, rank + 1));
  // sea along the south edge
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(900, 500).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x25424f, roughness: 0.12, metalness: 0.2, envMapIntensity: 1.4 })); sea.position.set(0, -0.6, 90 + 250); scene.add(sea);
  // hillside the player starts on (west), and distant ridges
  b.box(-132, 1.5, 0, 40, 1, 60, 'grass', 0x8a9070, { rotZ: -0.12, rough: 1 });
  const hills = new THREE.Group(); const hm = new THREE.MeshStandardMaterial({ color: 0x23302a, roughness: 1, flatShading: true });
  for (let i = 0; i < 26; i++) { const a = (i / 26) * Math.PI * 2 + Math.sin(i * 7) * 0.1, r = 560 + (i % 3) * 40; if (Math.sin(a) > 0.55) continue; const h = new THREE.Mesh(new THREE.SphereGeometry(130 + (i % 4) * 40, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.32 + (i % 5) * 0.06, 1), hm); h.position.set(Math.cos(a) * r, -4, Math.sin(a) * r); h.rotation.y = i; hills.add(h); } scene.add(hills);
  // invisible world edges
  for (const [x, z, hx, hz] of [[0, -GZ, GX, 1], [0, GZ, GX, 1], [-GX, 0, 1, GZ], [GX, 0, 1, GZ]]) world.createCollider(RAPIER.ColliderDesc.cuboid(hx, 12, hz).setTranslation(x, 12, z));

  // ---------- buildings
  const wallRun = (cx: number, cz: number, len: number, axis: 'x' | 'z', ops: { at: number; w: number; win: boolean }[], h: number, bd: BuildingDef, th = TH) => {
    const piece = (a: number, c: number, y0: number, y1: number) => { if (c - a < 0.02 || y1 - y0 < 0.02) return; const mid = (a + c) / 2, L = c - a, hh = y1 - y0, yy = y0 + hh / 2; axis === 'x' ? b.box(cx + mid, yy, cz, L, hh, th, bd.tex, bd.color) : b.box(cx, yy, cz + mid, th, hh, L, bd.tex, bd.color); };
    let cur = -len / 2; for (const o of [...ops].sort((p, q) => p.at - q.at)) { const a = o.at - o.w / 2, c = o.at + o.w / 2; piece(cur, a, 0, h);
      if (o.win) { piece(a, c, 0, 1.1); piece(a, c, 2.2, h); const [px, pz] = axis === 'x' ? [cx + o.at, cz] : [cx, cz + o.at]; const pane = new THREE.Mesh(new THREE.PlaneGeometry(o.w, 1.1), new THREE.MeshBasicMaterial({ color: 0xffd890, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide })); pane.position.set(px, 1.65, pz); if (axis === 'z') pane.rotation.y = Math.PI / 2; scene.add(pane); }
      else piece(a, c, 2.5, h);
      cur = c; }
    piece(cur, len / 2, 0, h);
  };
  for (const bd of level.buildings) {
    const { x, z, w, d, h } = bd;
    if (!bd.open) {
      const ops = (side: string) => [...bd.doors.filter(o => o.side === side).map(o => ({ at: o.at, w: o.w, win: false })), ...(bd.windows ?? []).filter(o => o.side === side).map(o => ({ at: o.at, w: o.w, win: true }))];
      wallRun(x, z - d / 2, w, 'x', ops('n'), h, bd); wallRun(x, z + d / 2, w, 'x', ops('s'), h, bd); wallRun(x + w / 2, z, d, 'z', ops('e'), h, bd); wallRun(x - w / 2, z, d, 'z', ops('w'), h, bd);
      for (const iw of bd.walls ?? []) { const len = Math.hypot(iw.x2 - iw.x1, iw.z2 - iw.z1), axis = Math.abs(iw.z2 - iw.z1) < 0.01 ? 'x' : 'z', cx = x + (iw.x1 + iw.x2) / 2, cz = z + (iw.z1 + iw.z2) / 2; wallRun(cx, cz, len, axis, (iw.doors ?? []).map(o => ({ ...o, win: false })), Math.min(h, 3.2), { ...bd, tex: 'plaster', color: 0xc8c0a8 }, 0.2); }
      b.box(x, 0.03, z, w - 0.2, 0.06, d - 0.2, bd.floor ?? 'concrete', bd.floorColor ?? 0x8a8780, { collide: false });
      if (bd.shadow !== false) addShadowZone(x, z, w - 0.6, d - 0.6);
    } else for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.box(x + sx * (w / 2 - 0.4), h / 2, z + sz * (d / 2 - 0.4), 0.5, h, 0.5, 'metal', 0x555a60);
    b.box(x, h + 0.15, z, w + 0.8, 0.3, d + 0.8, 'roof', bd.roofColor ?? 0x6a6e72, { rough: 0.7, metal: 0.3 });
    if (bd.skylight) for (let i = -1; i <= 1; i++) { b.box(x + i * (w / 3), h + 0.33, z, w / 6, 0.08, d * 0.5, 'metal', 0xcfe8ff, { collide: false, emissive: 0x6a8aa0 }); glows.push({ x: x + i * (w / 3), y: h - 0.8, z, color: 0xcfe8ff, size: 7, intensity: 0.25 }); }
    if (bd.lamp) { addLight(x, Math.min(h - 0.6, 5), z, 0xffd9a0, bd.lamp, Math.max(w, d) * 1.1); glows.push({ x, y: Math.min(h - 0.6, 5), z, color: 0xffd9a0, size: 3, intensity: 0.7 }); b.box(x, Math.min(h - 0.3, 5.3), z, 0.8, 0.1, 0.3, 'metal', 0xffe9b0, { collide: false, emissive: 0xffe0a0 }); }
    if (bd.sign) { const s = bd.sign, plane = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.64), new THREE.MeshStandardMaterial({ map: signTexture(s.text), emissive: 0xffffff, emissiveMap: signTexture(s.text), emissiveIntensity: 0.3 }));
      const off = 0.2; const px = s.side === 'e' ? x + w / 2 + off : s.side === 'w' ? x - w / 2 - off : x + s.at, pz = s.side === 'n' ? z - d / 2 - off : s.side === 's' ? z + d / 2 + off : z + s.at; plane.position.set(px, Math.min(h - 0.5, 3.0), pz);
      plane.rotation.y = s.side === 's' ? 0 : s.side === 'n' ? Math.PI : s.side === 'e' ? Math.PI / 2 : -Math.PI / 2; scene.add(plane); }
  }
  for (const sz of level.shadowZones) addShadowZone(sz.x, sz.z, sz.w, sz.d);

  // ---------- fences (visual wire + thin collider)
  const wireMat = new THREE.MeshStandardMaterial({ map: wireTexture(), transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 }); const wires: THREE.BufferGeometry[] = [];
  for (const f of level.fences) {
    const h = f.h ?? 3, dx = f.x2 - f.x1, dz = f.z2 - f.z1, len = Math.hypot(dx, dz), rot = Math.atan2(-dz, dx), cx = (f.x1 + f.x2) / 2, cz = (f.z1 + f.z2) / 2;
    b.collider(cx, h / 2, cz, len / 2, h / 2, 0.06, rot);
    const g = new THREE.PlaneGeometry(len, h); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / 0.8, uv.getY(i) * h / 0.8); g.rotateY(rot); g.translate(cx, h / 2, cz); wires.push(g);
    const posts = Math.max(1, Math.round(len / 3)); for (let i = 0; i <= posts; i++) { const t = i / posts; b.box(f.x1 + dx * t, h / 2 + 0.1, f.z1 + dz * t, 0.12, h + 0.2, 0.12, 'metal', 0x3a3f44, { collide: false }); }
    b.box(cx, h + 0.05, cz, len, 0.07, 0.07, 'metal', 0x3a3f44, { rot, collide: false }); b.box(cx, h * 0.5, cz, len, 0.05, 0.05, 'metal', 0x3a3f44, { rot, collide: false });
  }
  if (wires.length) { const m = new THREE.Mesh(mergeWire(wires), wireMat); m.castShadow = false; scene.add(m); }

  // ---------- towers with optional searchlights
  const searchlights: BuiltLevel['searchlights'] = [], ladders: Ladder[] = [];
  for (const t of level.towers) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(t.x + sx * 1.4, t.h / 2, t.z + sz * 1.4, 0.25, t.h, 0.25, 'metal', 0x4a4f55);
    for (let i = 1; i < t.h / 1.5; i++) b.box(t.x, i * 1.5, t.z - 1.4, 2.8, 0.06, 0.06, 'metal', 0x4a4f55, { collide: false });
    b.box(t.x, t.h, t.z, 3.6, 0.2, 3.6, 'wood', 0x6a5a48);
    // ladder on the face that looks toward the yard centre; the railing on that face has a gap to step through
    const lx = Math.abs(t.x) > Math.abs(t.z) ? -Math.sign(t.x) : 0, lz = lx ? 0 : -Math.sign(t.z) || 1; // outward direction of the ladder face
    const along = lx ? 'z' : 'x', lad = { x: t.x + lx * 1.88, z: t.z + lz * 1.88 }, top = t.h + 0.1;
    for (const s of [-0.32, 0.32]) b.box(lad.x + (along === 'x' ? s : 0), (t.h + 1.1) / 2, lad.z + (along === 'z' ? s : 0), along === 'x' ? 0.06 : 0.07, t.h + 1.1, along === 'z' ? 0.06 : 0.07, 'metal', 0x3c4146, { collide: false, metal: 0.6 });
    for (let y = 0.3; y < t.h + 0.05; y += 0.3) b.box(lad.x, y, lad.z, along === 'x' ? 0.64 : 0.04, 0.04, along === 'z' ? 0.64 : 0.04, 'metal', 0x5a6066, { collide: false, metal: 0.6 });
    ladders.push({ box: new THREE.Box3(new THREE.Vector3(Math.min(lad.x, lad.x + lx * 0.9) - (along === 'x' ? 0.55 : 0.05), -0.5, Math.min(lad.z, lad.z + lz * 0.9) - (along === 'z' ? 0.55 : 0.05)), new THREE.Vector3(Math.max(lad.x, lad.x + lx * 0.9) + (along === 'x' ? 0.55 : 0.05), top + 1.2, Math.max(lad.z, lad.z + lz * 0.9) + (along === 'z' ? 0.55 : 0.05))), top, inward: new THREE.Vector3(-lx, 0, -lz), spot: new THREE.Vector3(lad.x + lx * 0.4, 0, lad.z + lz * 0.4) });
    // railings are solid now (you can stand up there); split the ladder-side one around a 1 m gap
    for (const [ox, oz, w2, d2] of [[0, -1.7, 3.6, 0.06], [0, 1.7, 3.6, 0.06], [-1.7, 0, 0.06, 3.6], [1.7, 0, 0.06, 3.6]] as const) {
      const ladderSide = (lz && Math.sign(oz) === lz) || (lx && Math.sign(ox) === lx);
      if (!ladderSide) { b.box(t.x + ox, t.h + 0.55, t.z + oz, w2, 1.0, d2, 'wood', 0x5a4a38); continue; }
      for (const s of [-1, 1]) b.box(t.x + ox + (lz ? s * 1.15 : 0), t.h + 0.55, t.z + oz + (lx ? s * 1.15 : 0), lz ? 1.3 : w2, 1.0, lx ? 1.3 : d2, 'wood', 0x5a4a38);
    }
    b.box(t.x, t.h + 2.7, t.z, 4.2, 0.2, 4.2, 'roof', 0x4a4f55, { collide: false });
    for (const sx of [-1.8, 1.8]) for (const sz of [-1.8, 1.8]) b.box(t.x + sx, t.h + 1.4, t.z + sz, 0.1, 2.6, 0.1, 'metal', 0x4a4f55, { collide: false });
    if (t.searchlight) { const l = new THREE.SpotLight(0xfff0d0, 900, 90, 0.2, 0.5, 1.4); l.position.set(t.x, t.h + 1.2, t.z); l.target.position.set(t.x, 0, t.z + 20); scene.add(l, l.target); searchlights.push({ light: l, base: new THREE.Vector3(t.x, 0, t.z), phase: searchlights.length * 2.1 }); glows.push({ x: t.x, y: t.h + 1.2, z: t.z, color: 0xfff0d0, size: 5, intensity: 1 }); }
  }

  // ---------- rail track (visual) and props
  for (const r of level.rails) {
    const len = r.x2 - r.x1, cx = (r.x1 + r.x2) / 2;
    b.box(cx, 0.1, r.z, len, 0.2, 3.6, 'gravel', 0x9a948a, { collide: false });
    for (let x = r.x1; x < r.x2; x += 0.75) b.box(x, 0.24, r.z, 0.25, 0.1, 2.6, 'wood', 0x4a3a2a, { collide: false });
    for (const dz of [-0.72, 0.72]) b.box(cx, 0.34, r.z + dz, len, 0.14, 0.09, 'rust', 0x8a8a8a, { collide: false, metal: 0.7, rough: 0.4 });
  }
  for (const p of level.props) buildProp(b, p, glows, terminals);
  b.finish();

  // glow sprites (cheap fake bloom/light halos)
  const gtex = glowTexture(); const sprites = new THREE.Group();
  for (const g of glows) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: gtex, color: g.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 * g.intensity, fog: false })); s.position.set(g.x, g.y, g.z); s.scale.setScalar(g.size); sprites.add(s); }
  scene.add(sprites);

  // ---------- real lights at the poles that matter
  void addLight;
  return {
    searchlights, terminals, ladders,
    update(t: number) { for (const s of searchlights) { const a = t * 0.35 + s.phase; s.light.target.position.set(s.base.x + Math.sin(a) * 30, 0, s.base.z + 22 + Math.cos(a * 0.7) * 14); } },
  };
}
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
function mergeWire(g: THREE.BufferGeometry[]) { return mergeGeometries(g.map(x => { x.deleteAttribute('normal'); return x.toNonIndexed(); }).map(x => { x.computeVertexNormals(); return x; }))!; }

/** Ground material under a point, for footsteps. Later ground patches sit on top of earlier ones. */
export function makeSurfaceMap(level: LevelDef): (x: number, y: number, z: number) => Surface {
  const kind = (t: TexName): Surface => (t === 'asphalt' || t === 'concrete' ? 'hard' : t === 'grass' ? 'grass' : t === 'wood' ? 'wood' : 'gravel');
  const patches = level.ground.map((g, i) => ({ g, i })).sort((a, b) => b.g.y - a.g.y || b.i - a.i).map(({ g }) => g);
  return (x, y, z) => {
    if (y > 1.2) return level.towers.some(t => Math.abs(x - t.x) < 1.9 && Math.abs(z - t.z) < 1.9) ? 'wood' : 'metal'; // tower decks; anything else up high is a container or wagon roof
    for (const b of level.buildings) if (!b.open && Math.abs(x - b.x) < b.w / 2 && Math.abs(z - b.z) < b.d / 2) return 'hard';
    for (const g of patches) if (Math.abs(x - g.x) < g.w / 2 && Math.abs(z - g.z) < g.d / 2) return kind(g.tex);
    return Math.abs(x) < 100 && Math.abs(z) < 70 ? 'gravel' : 'grass';
  };
}
