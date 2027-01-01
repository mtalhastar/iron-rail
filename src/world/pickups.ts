import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Input } from '../core/input';
import type { WeaponSystem } from '../weapons/weaponSystem';
import { penetrableColliders } from '../weapons/weaponSystem';
import type { WeaponId } from '../weapons/defs';
import { audio } from '../core/audio';
import { buildGuardRifle } from '../weapons/gunModels';
import { setStyle, setText } from '../ui/hud';

export interface CrateLoot { weapon?: WeaponId; rounds?: number; grenades?: number; medkit?: number; label: string; }

const stencilCache = new Map<string, THREE.CanvasTexture>();
const stencil = (text: string) => {
  let tex = stencilCache.get(text); if (tex) return tex;
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = '#4b5a3a'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#e8e4c0'; g.lineWidth = 6; g.strokeRect(8, 8, 240, 112);
  g.fillStyle = '#e8e4c0'; g.font = 'bold 38px sans-serif'; g.textAlign = 'center'; g.fillText('★ I.G.I. ★', 128, 58);
  g.font = 'bold 24px sans-serif'; g.fillText(text, 128, 98);
  tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; stencilCache.set(text, tex); return tex;
};

const BOX_GEO = new THREE.BoxGeometry(1.2, 0.6, 0.7);
const LID_GEO = new THREE.BoxGeometry(1.24, 0.08, 0.74).translate(0, 0.04, 0.37);
const RING_GEO = new THREE.RingGeometry(0.35, 0.45, 24);
const LID_MAT = new THREE.MeshStandardMaterial({ color: 0x3b4a2c, roughness: 0.8 });

const WEAPON_LABELS: Record<string, string> = {
  pistol: 'GLOCK 17 SD',
  deagle: 'DESERT EAGLE .50',
  smg: 'MP5SD6 SUPPRESSED SMG',
  rifle: 'AKM ASSAULT RIFLE',
  shotgun: 'SPAS-12 SHOTGUN',
  sniper: 'DRAGUNOV SD (SUPPRESSED)',
};

/** Army crates (interact with F or click) and role-specific weapons dropped by downed enemies. */
export class Pickups {
  crates: { mesh: THREE.Group; lid: THREE.Mesh; pos: THREE.Vector3; loot: CrateLoot; open: boolean; t: number }[] = [];
  private drops: { mesh: THREE.Object3D; glow: THREE.Mesh; weapon: WeaponId; rounds: number; medkit: boolean }[] = [];
  private prompt = document.getElementById('prompt')!;
  private toastEl = document.getElementById('toast')!;
  private toastT = 0;
  private fwd = new THREE.Vector3();
  private toCrate = new THREE.Vector3();
  suppressPrompt = false;
  onMedkit?: (n: number) => boolean;

  constructor(private scene: THREE.Scene, private world: RAPIER.World, private camera: THREE.PerspectiveCamera, private weapons: WeaponSystem) {}

  addCrate(x: number, z: number, loot: CrateLoot, rotY = 0, y = 0) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotY;
    const tex = stencil(loot.label), side = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
    // Single material collapses 6-face multi-material crate base from 6 draw calls -> 1 draw call (lid covers top, floor covers bottom)
    const base = new THREE.Mesh(BOX_GEO, side);
    base.position.y = 0.3; base.castShadow = base.receiveShadow = true;
    const lid = new THREE.Mesh(LID_GEO, LID_MAT); lid.position.set(0, 0.6, -0.37); lid.castShadow = true;
    g.add(base, lid); this.scene.add(g);
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.6, 0.3, 0.35)
        .setTranslation(x, y + 0.3, z)
        .setRotation({ x: 0, y: Math.sin(rotY / 2), z: 0, w: Math.cos(rotY / 2) })
    );
    penetrableColliders.add(col.handle);
    this.crates.push({ mesh: g, lid, pos: new THREE.Vector3(x, y + 0.5, z), loot, open: false, t: 0 });
  }

  /** What `drop` creates, for the loading-time warm-up. */
  warmMeshes(): THREE.Object3D[] { return [buildGuardRifle(), buildGuardRifle(true), new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false }))]; }
  /** Role-specific enemy drop: Snipers drop SVD Dragunov, Officers drop Desert Eagle .50 + Medkit, Guards drop AKM! */
  drop(at: THREE.Vector3, rounds = 30, role: 'guard' | 'officer' | 'sniper' = 'guard') {
    const weapon: WeaponId = role === 'sniper' ? 'sniper' : role === 'officer' ? 'deagle' : 'rifle';
    const effRounds = role === 'sniper' ? 5 : role === 'officer' ? 14 : rounds;
    const medkit = role === 'officer';
    const m = buildGuardRifle(role === 'sniper'); if (role === 'officer') m.scale.setScalar(0.55);
    m.position.set(at.x, at.y + 0.12, at.z);
    m.rotation.set(0, Math.random() * 6.28, Math.PI / 2);
    const glowCol = role === 'sniper' ? 0x00f0c8 : medkit ? 0x5dd66a : 0xffd23f;
    const glow = new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ color: glowCol, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.set(at.x, at.y + 0.03, at.z);
    this.scene.add(m, glow);
    this.drops.push({ mesh: m, glow, weapon, rounds: effRounds, medkit });
  }

  saveState() {
    return { cratesOpen: this.crates.map(c => c.open) };
  }
  loadState(s: ReturnType<Pickups['saveState']>) {
    s.cratesOpen.forEach((op, i) => {
      const c = this.crates[i];
      if (!c) return;
      c.open = op; c.t = op ? 1 : 0;
      c.lid.rotation.x = op ? -1.9 : 0;
    });
    for (const d of this.drops) { this.scene.remove(d.mesh, d.glow); (d.glow.material as THREE.Material).dispose(); }
    this.drops.length = 0;
  }

  reset() {
    for (const c of this.crates) { c.open = false; c.t = 0; c.lid.rotation.x = 0; }
    for (const d of this.drops) { this.scene.remove(d.mesh, d.glow); (d.glow.material as THREE.Material).dispose(); }
    this.drops.length = 0;
  }
  toast(msg: string) { this.toastEl.textContent = msg; this.toastEl.style.opacity = '1'; this.toastT = 2.8; }

  update(dt: number, input: Input, playerPos: THREE.Vector3) {
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) this.toastEl.style.opacity = '0'; }
    const pulse = 0.35 + Math.sin(performance.now() * 0.006) * 0.2;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      (d.glow.material as THREE.MeshBasicMaterial).opacity = pulse;
      if (Math.hypot(d.mesh.position.x - playerPos.x, d.mesh.position.z - playerPos.z) < 1.4 && Math.abs(d.mesh.position.y - playerPos.y) < 1.6) {
        const had = this.weapons.has(d.weapon);
        this.weapons.giveWeapon(d.weapon, d.rounds, false);
        const gotMed = d.medkit && (this.onMedkit?.(1) ?? false);
        this.scene.remove(d.mesh, d.glow);
        (d.glow.material as THREE.Material).dispose();
        this.drops.splice(i, 1);
        audio.weaponFoley('magIn');
        const medTxt = gotMed ? ' + 1 MEDKIT' : '';
        const name = WEAPON_LABELS[d.weapon] ?? d.weapon.toUpperCase();
        this.toast(had ? `+${d.rounds} ${name} rounds${medTxt}` : `Picked up ${name} + ${d.rounds} rounds${medTxt}`);
      }
    }

    this.fwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    let target: typeof this.crates[number] | null = null, best = 0.55;
    for (const c of this.crates) {
      if (c.open) { if (c.t < 1) { c.t = Math.min(1, c.t + dt * 2.5); c.lid.rotation.x = -c.t * 1.9; } continue; }
      this.toCrate.copy(c.pos).sub(this.camera.position);
      const d = this.toCrate.length(); if (d > 3.4) continue;
      if (input.touch && Math.hypot(c.pos.x - playerPos.x, c.pos.z - playerPos.z) < 1.9 && Math.abs(c.pos.y - playerPos.y) < 1.6) { this.open(c); continue; }
      const dot = this.toCrate.divideScalar(d).dot(this.fwd);
      if (dot > best) { best = dot; target = c; }
    }
    if (!this.suppressPrompt) {
      setStyle(this.prompt, 'display', target ? 'block' : 'none');
      if (target) {
        setText(this.prompt, input.touch ? `Tap USE or walk into it: open crate (${target.loot.label})` : `Click or F: open crate (${target.loot.label})`);
        if (input.hit('KeyF') || input.mouseHit(0)) { input.btnPressed.delete(0); this.open(target); }
      }
    }
  }

  private open(c: typeof this.crates[number]) {
    c.open = true;
    const l = c.loot, parts: string[] = [];
    audio.weaponFoley('slideFwd');
    if (l.weapon) {
      const had = this.weapons.has(l.weapon);
      this.weapons.giveWeapon(l.weapon, l.rounds ?? 0);
      const wName = WEAPON_LABELS[l.weapon] ?? l.weapon.toUpperCase();
      parts.push(had ? `+${l.rounds} ${wName} rounds` : `${wName} + ${l.rounds ?? 0} rounds`);
    } else if (l.rounds) {
      this.weapons.giveAmmoCurrent(l.rounds);
      parts.push(`+${l.rounds} rounds`);
    }
    if (l.grenades) { this.weapons.grenades += l.grenades; parts.push(`${l.grenades} grenades`); }
    if (l.medkit || l.grenades) { if (this.onMedkit?.(l.medkit ?? 1)) parts.push(`+${l.medkit ?? 1} medkit`); }
    this.toast('Picked up: ' + parts.join(', '));
  }
}
