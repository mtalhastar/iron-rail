import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Input } from '../core/input';
import type { WeaponSystem } from '../weapons/weaponSystem';
import { audio } from '../core/audio';
import { buildGuardRifle } from '../weapons/gunModels';

export interface CrateLoot { weapon?: 'rifle' | 'smg' | 'shotgun' | 'pistol'; rounds?: number; grenades?: number; label: string; }

const stencil = (text: string) => { const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!; g.fillStyle = '#4b5a3a'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#e8e4c0'; g.lineWidth = 6; g.strokeRect(8, 8, 240, 112); g.fillStyle = '#e8e4c0'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.fillText('★ ARMY ★', 128, 62); g.font = 'bold 26px sans-serif'; g.fillText(text, 128, 100); return new THREE.CanvasTexture(c); };

/** Army crates (interact with F or click) and ammo dropped by dead guards. */
export class Pickups {
  private crates: { mesh: THREE.Group; lid: THREE.Mesh; pos: THREE.Vector3; loot: CrateLoot; open: boolean; t: number }[] = [];
  private drops: { mesh: THREE.Object3D; glow: THREE.Mesh; rounds: number }[] = [];
  private prompt = document.getElementById('prompt')!; private toastEl = document.getElementById('toast')!; private toastT = 0;
  constructor(private scene: THREE.Scene, private world: RAPIER.World, private camera: THREE.PerspectiveCamera, private weapons: WeaponSystem) {}

  addCrate(x: number, z: number, loot: CrateLoot, rotY = 0) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY;
    const tex = stencil(loot.label), side = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }), plain = new THREE.MeshStandardMaterial({ color: 0x4b5a3a, roughness: 0.8 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.6, 0.7), [side, side, plain, plain, side, side]); base.position.y = 0.3; base.castShadow = base.receiveShadow = true;
    const lid = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.08, 0.74), new THREE.MeshStandardMaterial({ color: 0x3b4a2c })); lid.geometry.translate(0, 0.04, 0.37); lid.position.set(0, 0.6, -0.37); lid.castShadow = true;
    g.add(base, lid); this.scene.add(g);
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.6, 0.3, 0.35).setTranslation(x, 0.3, z).setRotation({ x: 0, y: Math.sin(rotY / 2), z: 0, w: Math.cos(rotY / 2) }));
    this.crates.push({ mesh: g, lid, pos: new THREE.Vector3(x, 0.5, z), loot, open: false, t: 0 });
  }
  /** Rifle dropped by a downed guard: walk over it to take the rifle, or its ammo if you already have one. */
  drop(at: THREE.Vector3, rounds = 30) {
    const m = buildGuardRifle(); m.position.set(at.x, at.y + 0.12, at.z); m.rotation.set(0, Math.random() * 6.28, Math.PI / 2);
    const glow = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.45, 24), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })); glow.rotation.x = -Math.PI / 2; glow.position.set(at.x, at.y + 0.03, at.z);
    this.scene.add(m, glow); this.drops.push({ mesh: m, glow, rounds });
  }
  toast(msg: string) { this.toastEl.textContent = msg; this.toastEl.style.opacity = '1'; this.toastT = 2.5; }

  update(dt: number, input: Input, playerPos: THREE.Vector3) {
    this.toastT -= dt; if (this.toastT <= 0) this.toastEl.style.opacity = '0';
    // ammo drops: walk over them
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]; (d.glow.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(performance.now() * 0.006) * 0.2;
      if (Math.hypot(d.mesh.position.x - playerPos.x, d.mesh.position.z - playerPos.z) < 1.3) {
        const had = this.weapons.has('rifle'); this.weapons.giveWeapon('rifle', d.rounds, false); // don't swap a quiet pistol for a loud rifle mid-sneak
        this.scene.remove(d.mesh, d.glow); this.drops.splice(i, 1); audio.reload('in');
        this.toast(had ? `+${d.rounds} rifle rounds` : `Picked up RIFLE + ${d.rounds} rounds (press 2, loud: guards will hear it)`);
      }
    }
    // crates: nearest one in front of the camera within 3 m
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion); let target: typeof this.crates[number] | null = null, best = 0.55;
    for (const c of this.crates) {
      if (c.open) { c.t = Math.min(1, c.t + dt * 2.5); c.lid.rotation.x = -c.t * 1.9; continue; }
      const v = c.pos.clone().sub(this.camera.position), d = v.length(); if (d > 3.4) continue;
      if (input.touch && Math.hypot(c.pos.x - playerPos.x, c.pos.z - playerPos.z) < 1.9) { this.open(c); continue; } // phones: walk into a crate to open it
      const dot = v.divideScalar(d).dot(fwd); if (dot > best) { best = dot; target = c; }
    }
    this.prompt.style.display = target ? 'block' : 'none';
    if (target) { this.prompt.textContent = input.touch ? `Tap USE or walk into it: open crate (${target.loot.label})` : `Click or F: open crate (${target.loot.label})`;
      if (input.hit('KeyF') || input.mouseHit(0)) { input.btnPressed.delete(0); this.open(target); } }
  }
  private open(c: typeof this.crates[number]) {
    c.open = true; const l = c.loot, parts: string[] = []; audio.reload('bolt');
    if (l.weapon) { const had = this.weapons.has(l.weapon); this.weapons.giveWeapon(l.weapon, l.rounds ?? 0); parts.push(had ? `${l.rounds} ${l.weapon} rounds` : `${l.weapon.toUpperCase()} + ${l.rounds ?? 0} rounds`); }
    else if (l.rounds) { this.weapons.giveAmmoCurrent(l.rounds); parts.push(`+${l.rounds} rounds`); }
    if (l.grenades) { this.weapons.grenades += l.grenades; parts.push(`${l.grenades} grenades`); }
    this.toast('Picked up: ' + parts.join(', '));
  }
}
