import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Input } from '../core/input';
import type { Player } from '../player/player';
import { audio } from '../core/audio';
import { feel } from '../core/feel';
import { emitNoise } from '../core/noise';
import { WEAPONS, type WeaponDef, type WeaponId } from './defs';
import { Fx, type Surf } from './fx';
import type { Hittable } from './targets';
import { stepGrenade, THROW_SPEED } from './grenade';
import {
  attachGlbWeaponToRig,
  attachSculpt,
  buildAssaultRifleRig,
  buildDeagleRig,
  buildKnife,
  buildKnifeRig,
  buildPistolRig,
  buildShotgunRig,
  buildSmgRig,
  buildSniperRig,
  type ArticulatedWeaponRig,
} from './gunModels';
import { assets } from '../ai/characters';
import { setHTML, setStyle, setText } from '../ui/hud';

interface Ammo { mag: number; reserve: number; chambered: boolean; }
interface Grenade { p: THREE.Vector3; v: THREE.Vector3; t: number; mesh: THREE.Mesh; }
interface Lure { p: THREE.Vector3; v: THREE.Vector3; t: number; bounces: number; mesh: THREE.Mesh; }

const GRENADE_GEO = new THREE.SphereGeometry(0.055, 10, 8);
const GRENADE_MAT = new THREE.MeshStandardMaterial({ color: 0x2d3a22, roughness: 0.65 });
const LURE_GEO = new THREE.CylinderGeometry(0.009, 0.009, 0.032, 8).rotateZ(Math.PI / 2);
const LURE_MAT = new THREE.MeshStandardMaterial({ color: 0xd8a848, metalness: 0.85, roughness: 0.25, emissive: 0x332000 });
const BLAST_GEO = new THREE.SphereGeometry(1, 16, 12);
const DIGIT_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'];
const NUMPAD_CODES = ['Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7'];
const clampSway = (v: number) => (v < -0.05 ? -0.05 : v > 0.05 ? 0.05 : v);
let _penHandle = -1;
const PEN_PRED = (c: RAPIER.Collider) => c.handle !== _penHandle && !c.isSensor();

/** Set of Rapier collider handles representing thin penetrable cover (wooden doors, crates, window panes). */
export type Loadout = 'ghost' | 'marksman' | 'assault';
/** Sniper sight is zeroed here (m); beyond it the round is simulated at this speed (m/s). */
const ZERO = 120, SUBSONIC = 240;
export const penetrableColliders = new Set<number>();
/** What a collider is made of, for impacts. Anything unlisted is concrete or brick. */
export const colliderSurf = new Map<number, Surf>();

export class WeaponSystem {
  private order: WeaponDef[] = [
    WEAPONS.knife,
    WEAPONS.pistol,
    WEAPONS.deagle,
    WEAPONS.smg,
    WEAPONS.rifle,
    WEAPONS.shotgun,
    WEAPONS.sniper,
  ];
  private owned = new Set<string>(['knife', 'pistol']);
  private cur = 1; // Start with Glock 17 SD ready in hand; Slot 1 is M9 Combat Knife!
  private ammo: Record<string, Ammo> = {};
  private semiOverride = new Set<string>();
  private cooldown = 0;
  private reloading = 0;
  private reloadDur = 1;
  private reloadDry = false;
  private reloadStage = 0;
  // Shotgun shell-by-shell physical reload state
  private shellReload = false;
  private shellTimer = 0;
  private shellDry = false;
  private pumpT = 0; // >0 after firing shotgun: physical fore-end pump rack!
  private boltSnapT = 0; // >0 after firing pistol/rifle/sniper/deagle: physical slide/bolt reciprocation!

  private ads = 0;
  private kick = 0;
  private switchT = 0;
  private recPitch = 0;
  private recYaw = 0;
  grenades = 0; shots = 0; hits = 0; headshots = 0;
  private aimingGrenade = false; private grenadeList: Grenade[] = [];
  private lureList: Lure[] = []; private lureCd = 0;
  binoculars = false; private binoZoom = 0; // 0 = 4x (18 deg), 1 = 8x (9 deg)
  private sniperZoom = 0; // 0 = 4.5x (16 deg), 1 = 10x (7.4 deg)
  private flashT = 0;
  fx: Fx;
  private view = new THREE.Group();
  private rigs: Record<WeaponId, ArticulatedWeaponRig>;
  private quickKnife: THREE.Group; private slashT = 0;
  private flashGroup: THREE.Group;
  private flashMat: THREE.MeshBasicMaterial;
  private preview: THREE.Line; private previewArr = new Float32Array(61 * 3);
  private blast: THREE.Mesh[] = [];
  private dummies = new Map<number, Hittable>();
  private hudEls: Record<string, HTMLElement>;
  private binoInfoEl: HTMLElement | null;
  private binoLockEl: HTMLElement | null;
  private scopeEl!: HTMLElement;
  private scopeInfoEl!: HTMLElement;
  private slotsDirty = true;
  private lastHitKind = '';
  private hitMarkerT = 0; private hitKind: 'body' | 'head' | 'kill' = 'body';
  baseFov = Number(localStorage.ironRailFov ?? '75');
  spreadNow = 0;
  holdingBreath = false; holdT = 0; breathCd = 0; private gasp = false;
  consumeGasp() { const g = this.gasp; this.gasp = false; return g; }
  private swayX = 0; private swayY = 0; private turnX = 0; private turnY = 0; private moveK = 0; private bobRate = 8.5; private idleT = 0; private bobT = 0; private driftX = 0; private driftY = 0;

  onBlast?: (amount: number) => void;
  onFlash?: (pos: THREE.Vector3, color: number, intensity: number, dist: number, dur?: number) => void;
  onShake?: (amount: number) => void;
  onKill?: (target: Hittable, head: boolean) => void;
  onSilentKill?: (target: Hittable) => void;
  onRecon?: (origin: THREE.Vector3, dir: THREE.Vector3, dt: number) => { text: string; lock: number };
  /** Callback to test/execute close-quarters silent backstab against an enemy guard. */
  onMeleeStrike?: (origin: THREE.Vector3, dir: THREE.Vector3) => 'silent' | 'hit' | 'miss';
  /** Neck or chest of whoever the blade just met. */
  slashBlood(at: THREE.Vector3) { this.bDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion); const side = this.rRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion); this.rDir.copy(this.bDir).multiplyScalar(0.4).addScaledVector(side, -0.8).normalize(); this.bleed(at, this.rDir.clone(), 1.3); audio.flesh(at); }

  setFov(v: number) { this.baseFov = Math.max(60, Math.min(100, Math.round(v))); localStorage.ironRailFov = String(this.baseFov); }

  // Zero-alloc scratch vectors
  /** Hip pose per gun: long guns sit closer and lower so the stock stays off screen. */
  private hipV = new THREE.Vector3(0.17, -0.19, -0.42);
  private static readonly HIP: Partial<Record<WeaponId, [number, number, number]>> = {
    smg: [0.155, -0.19, -0.34], rifle: [0.155, -0.2, -0.32], shotgun: [0.155, -0.185, -0.32], sniper: [0.16, -0.215, -0.3],
  };
  private aimDot!: THREE.Mesh;
  private rRight = new THREE.Vector3(); private rUp = new THREE.Vector3(); private rDir = new THREE.Vector3();
  private hitPt = new THREE.Vector3(); private hitN = new THREE.Vector3(); private muzWorld = new THREE.Vector3();
  private gDir = new THREE.Vector3(); private gPos = new THREE.Vector3(); private gVel = new THREE.Vector3();
  private tmpV = new THREE.Vector3();
  private rayObj = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  private penRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  private shotHits = new Map<Hittable, { dmg: number; head: boolean }>();

  constructor(private scene: THREE.Scene, private world: RAPIER.World, private camera: THREE.PerspectiveCamera, private player: Player, dummies: Map<number, Hittable>) {
    this.dummies = dummies;
    for (const w of this.order) this.ammo[w.id] = { mag: 0, reserve: 0, chambered: false };
    this.ammo.pistol = { mag: 12, reserve: 24, chambered: true }; // Start covertly armed with Glock 17 SD (12+1) + 2 spare mags
    this.fx = new Fx(scene);
    scene.add(camera); camera.add(this.view);

    this.rigs = {
      knife: buildKnifeRig(),
      pistol: buildPistolRig(),
      deagle: buildDeagleRig(),
      smg: buildSmgRig(),
      rifle: buildAssaultRifleRig(),
      shotgun: buildShotgunRig(),
      sniper: buildSniperRig(),
    };
    for (const [id, r] of Object.entries(this.rigs)) {
      const glb = assets.weapons[id as WeaponId];
      if (id === 'rifle' || id === 'sniper') attachSculpt(r, id, scene.environment); else if (glb) attachGlbWeaponToRig(r, id, glb, scene.environment);
      r.holder.position.copy(this.hipV);
      this.view.add(r.holder);
    }
    {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,190,170,1)'); gr.addColorStop(0.22, 'rgba(255,50,30,1)'); gr.addColorStop(0.42, 'rgba(255,30,15,0.28)'); gr.addColorStop(1, 'rgba(255,20,10,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      this.aimDot = new THREE.Mesh(new THREE.PlaneGeometry(0.011, 0.011), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, fog: false }));
      this.aimDot.position.z = -0.5; this.aimDot.renderOrder = 60; this.aimDot.visible = false; this.view.add(this.aimDot);
    }
    this.quickKnife = buildKnife(); this.quickKnife.visible = false; this.quickKnife.scale.setScalar(1.25); this.view.add(this.quickKnife);

    // Procedural 3D volumetric radial starburst muzzle flash (replaces flat orange square!)
    const fc = document.createElement('canvas'); fc.width = fc.height = 128;
    const fg = fc.getContext('2d')!;
    const gr = fg.createRadialGradient(64, 64, 2, 64, 64, 62);
    gr.addColorStop(0, 'rgba(255,255,245,1)');
    gr.addColorStop(0.22, 'rgba(255,220,130,0.95)');
    gr.addColorStop(0.55, 'rgba(255,130,38,0.42)');
    gr.addColorStop(1, 'rgba(255,80,10,0)');
    fg.fillStyle = gr; fg.fillRect(0, 0, 128, 128);
    // Crisp radial gas spikes for authentic firearm muzzle blast silhouette
    fg.save(); fg.translate(64, 64);
    for (let i = 0; i < 8; i++) {
      fg.rotate(Math.PI / 4);
      const len = i % 2 === 0 ? 60 : 42;
      const sg = fg.createLinearGradient(0, 0, len, 0);
      sg.addColorStop(0, 'rgba(255,250,220,0.95)');
      sg.addColorStop(0.5, 'rgba(255,165,60,0.55)');
      sg.addColorStop(1, 'rgba(255,90,20,0)');
      fg.fillStyle = sg;
      fg.beginPath(); fg.moveTo(0, -6); fg.lineTo(len, 0); fg.lineTo(0, 6); fg.closePath(); fg.fill();
    }
    fg.restore();
    const fTex = new THREE.CanvasTexture(fc);
    this.flashMat = new THREE.MeshBasicMaterial({ map: fTex, color: 0xffe4a8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.flashGroup = new THREE.Group();
    const frontStar = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), this.flashMat);
    const sideA = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.18), this.flashMat);
    sideA.rotation.y = Math.PI / 2; sideA.position.z = -0.14;
    const sideB = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.18), this.flashMat);
    sideB.rotation.y = Math.PI / 2; sideB.rotation.x = Math.PI / 2; sideB.position.z = -0.14;
    this.flashGroup.add(frontStar, sideA, sideB);
    this.flashGroup.visible = false;
    this.view.add(this.flashGroup);

    const prevGeo = new THREE.BufferGeometry(); prevGeo.setAttribute('position', new THREE.BufferAttribute(this.previewArr, 3));
    this.preview = new THREE.Line(prevGeo, new THREE.LineBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.85 }));
    this.preview.visible = false; this.preview.frustumCulled = false; scene.add(this.preview);

    const ids = ['weapon', 'ammo', 'nades', 'hit', 'binos', 'reload', 'slots', 'cross'];
    this.hudEls = Object.fromEntries(ids.map(i => [i, document.getElementById(i)!]));
    this.binoInfoEl = document.getElementById('binoInfo');
    this.binoLockEl = document.querySelector('#binoLock i') as HTMLElement | null;
    this.buildScopeOverlay();
    this.equip(1, true);
  }

  /** Build illuminated Russian PSO-1 optical sniper scope overlay dynamically inside `#hud` (zero HTML merge conflict). */
  private buildScopeOverlay() {
    let el = document.getElementById('sniperScope');
    if (!el) {
      const style = document.createElement('style');
      style.textContent = `
#sniperScope{position:absolute;inset:0;display:none;pointer-events:none;z-index:2;background:radial-gradient(circle at 50% 50%,transparent 0 33vh,rgba(0,0,0,.65) 33.6vh,rgba(2,5,4,.985) 35vh)}
#sniperScope .ring{position:absolute;left:50%;top:50%;width:68vh;height:68vh;margin:-34vh 0 0 -34vh;border-radius:50%;border:2.5px solid rgba(18,26,22,.95);box-shadow:inset 0 0 28px rgba(0,0,0,.9),0 0 0 2px rgba(255,90,60,.16)}
#sniperScope svg{position:absolute;left:50%;top:50%;width:64vh;height:64vh;margin:-32vh 0 0 -32vh;overflow:visible}
#sniperScopeInfo{position:absolute;left:50%;top:calc(50% + 23vh);transform:translateX(-50%);padding:4px 12px;border:1px solid rgba(255,95,70,.42);border-radius:3px;background:rgba(6,12,10,.78);font:700 11px ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.18em;color:#ff8976;white-space:nowrap;text-shadow:0 0 8px rgba(255,70,50,.5)}`;
      document.head.appendChild(style);
      el = document.createElement('div');
      el.id = 'sniperScope';
      el.innerHTML = `
        <div class="ring"></div>
        <svg viewBox="-200 -200 400 400">
          <line x1="-195" y1="0" x2="-36" y2="0" stroke="rgba(15,20,18,0.9)" stroke-width="1.6"/>
          <line x1="36" y1="0" x2="195" y2="0" stroke="rgba(15,20,18,0.9)" stroke-width="1.6"/>
          <line x1="0" y1="46" x2="0" y2="195" stroke="rgba(15,20,18,0.9)" stroke-width="1.6"/>
          <line x1="0" y1="-195" x2="0" y2="-45" stroke="rgba(15,20,18,0.45)" stroke-width="1"/>
          ${[-30, -20, -10, 10, 20, 30].map(x => `<line x1="${x}" y1="-4" x2="${x}" y2="4" stroke="#ff4f3b" stroke-width="1.2" opacity="0.88"/>`).join('')}
          <polyline points="-7,7 0,0 7,7" fill="none" stroke="#ff422e" stroke-width="2" stroke-linecap="round"/>
          <g id="rangeMarks"></g>
          <circle cx="0" cy="0" r="1.4" fill="#ff6a55"/>
          <path d="M -115 80 Q -75 76 -48 48" fill="none" stroke="#ff422e" stroke-width="1.2" opacity="0.62"/>
          <line x1="-115" y1="84" x2="-48" y2="84" stroke="#ff422e" stroke-width="1.1" opacity="0.55"/>
        </svg>
        <div id="sniperScopeInfo">PSO-1 · 4.5× · [WHEEL] ZOOM · [SHIFT] HOLD BREATH</div>`;
      document.getElementById('hud')!.appendChild(el);
    }
    this.scopeEl = el;
    this.scopeInfoEl = document.getElementById('sniperScopeInfo')!;
  }

  private get w() { return this.order[this.cur]; }
  private get a() { return this.ammo[this.w.id]; }
  private get rig() { return this.rigs[this.w.id]; }
  get moveSpeedMul() { return this.w.moveMul; }
  get isScopedAiming() { return !!this.w.scoped && this.ads > 0.76 && !this.binoculars && this.reloading <= 0 && !this.shellReload; }

  private resetRigPose(r: ArticulatedWeaponRig, emptySlideLock = false) {
    if (r.mag) { r.mag.visible = !r.isGlb; r.mag.position.copy(r.magRest); r.mag.rotation.set(0, 0, 0); }
    if (r.bolt) { r.bolt.position.copy(r.boltRest); if (emptySlideLock) r.bolt.position.z += r.boltTravel * 0.88; }
    if (r.pump) r.pump.position.copy(r.pumpRest);
    if (r.shell) r.shell.visible = false;
    r.leftHand.position.copy(r.leftRest); r.leftHand.rotation.set(0, 0, 0);
    r.rightHand.position.copy(r.rightRest); r.rightHand.rotation.set(0, 0, 0);
    r.gun.rotation.set(0, 0, 0);
  }

  private equip(i: number, instant = false) {
    if (i < 0 || i >= this.order.length || !this.owned.has(this.order[i].id)) return;
    this.cur = i;
    const hip = WeaponSystem.HIP[this.w.id] ?? [0.17, -0.19, -0.42];
    this.hipV.set(hip[0], hip[1], hip[2]);
    this.slotsDirty = true;
    this.reloading = 0; this.reloadStage = 0; this.shellReload = false; this.pumpT = 0; this.boltSnapT = 0;
    this.kickVelZ = 0; this.kickPitch = 0; this.kickVelP = 0; this.kickRoll = 0;
    this.switchT = instant ? 0 : 0.3;
    for (const [id, r] of Object.entries(this.rigs)) {
      const active = id === this.w.id;
      r.holder.visible = active;
      if (active) {
        const a = this.ammo[id];
        this.resetRigPose(r, (id === 'pistol' || id === 'deagle') && a.mag === 0 && !a.chambered);
        // Lock 3D volumetric starburst muzzle flash directly onto the active weapon's barrel tip!
        r.holder.add(this.flashGroup);
        this.flashGroup.position.set(0, r.muzzleY, r.muzzleZ - 0.02);
      }
    }
  }

  /**Serializable state for IGI 2 Map Computer Tactical Uplink Save / Restore! */
  saveState() {
    return {
      owned: [...this.owned],
      cur: this.cur,
      ammo: Object.fromEntries(Object.entries(this.ammo).map(([k, v]) => [k, { ...v }])),
      grenades: this.grenades, lures: this.lures,
      shots: this.shots,
      hits: this.hits,
      headshots: this.headshots,
      semi: [...this.semiOverride],
    };
  }
  loadState(s: ReturnType<WeaponSystem['saveState']>) {
    this.owned = new Set(s.owned);
    for (const [k, v] of Object.entries(s.ammo)) if (this.ammo[k]) this.ammo[k] = { ...v };
    this.grenades = s.grenades; this.lures = s.lures; this.rounds.length = 0; this.shots = s.shots; this.hits = s.hits; this.headshots = s.headshots;
    this.semiOverride = new Set(s.semi);
    this.reloading = 0; this.shellReload = false; this.ads = 0; this.binoculars = false;
    this.equip(s.cur, true);
  }

  loadout: Loadout = (['ghost', 'marksman', 'assault'] as Loadout[]).find(l => l === localStorage.ironRailLoadout) ?? 'ghost';
  setLoadout(l: Loadout) { this.loadout = l; localStorage.ironRailLoadout = l; }
  private kit() {
    const give = (id: WeaponId, mag: number, reserve: number) => { this.owned.add(id); this.ammo[id] = { mag, reserve, chambered: mag > 0 }; };
    if (this.loadout === 'ghost') { give('pistol', 12, 36); this.lures = 6; }
    else if (this.loadout === 'marksman') { give('pistol', 12, 12); give('sniper', 5, 5); this.lures = 3; }
    else { give('pistol', 12, 12); give('rifle', 30, 60); this.grenades = 2; this.lures = 2; }
  }
  /** Pebbles and casings to throw as a distraction. */
  lures = 6;
  private rounds: { p: THREE.Vector3; v: THREE.Vector3; t: number }[] = [];
  /** Past 120 m a sniper round is a real projectile: heavy, subsonic, dropping. Matches the marks in the scope. */
  private flyRounds(dt: number) {
    for (let i = this.rounds.length - 1; i >= 0; i--) {
      const b = this.rounds[i]; let left = dt; b.t += dt; let end = b.t > 1.6;
      while (left > 0 && !end) {
        const h = Math.min(left, 1 / 90); left -= h; const len = b.v.length() * h; this.rDir.copy(b.v).normalize(); Object.assign(this.rayObj.origin, { x: b.p.x, y: b.p.y, z: b.p.z }); Object.assign(this.rayObj.dir, { x: this.rDir.x, y: this.rDir.y, z: this.rDir.z });
        const hit = this.world.castRayAndGetNormal(this.rayObj, len, true, undefined, undefined, this.player.col);
        if (hit) { this.hitPt.copy(b.p).addScaledVector(this.rDir, hit.timeOfImpact); this.hitN.set(hit.normal.x, hit.normal.y, hit.normal.z); this.land(hit.collider.handle); end = true; break; }
        b.p.addScaledVector(b.v, h); b.v.y -= 9.8 * h;
      }
      if (end) this.rounds.splice(i, 1);
    }
  }
  private land(handle: number) {
    const d = this.dummies.get(handle), at = this.hitPt; if (!d) { this.fx.impact(at, this.hitN, this.surfOf(handle, at, this.hitN)); emitNoise(at, 6.5); return; }
    const head = d.isHead ? d.isHead(at.y) : at.y >= d.mesh.position.y + 1.42, was = d.hp > 0; if (d.hitAt) { d.hitAt(at, this.rDir, 2); this.bleed(at, this.rDir, 1.5, true); } else this.fx.sparks(at, this.hitN, 5);
    d.takeHit(150, head, this.player.pos, true); this.hits++; const kill = was && d.hp <= 0; this.hitKind = kill ? 'kill' : head ? 'head' : 'body'; this.hitMarkerT = kill ? 0.25 : 0.16; audio.hit(); if (kill) { audio.kill(); if (head) this.headshots++; this.onKill?.(d, head); }
  }
  private marksFov = 0;
  /** Range marks under the crosshair: where a round lands at 160, 200 and 250 m for the current zoom. */
  private drawMarks() {
    const f = Math.round(this.camera.fov * 10) / 10; if (f === this.marksFov) return; this.marksFov = f; const g = this.scopeEl.querySelector('#rangeMarks'); if (!g) return;
    g.innerHTML = [160, 200, 250].map((d, i) => { const y = (4.9 * (d - ZERO) / (SUBSONIC * SUBSONIC)) / Math.tan(f * Math.PI / 360) * 50 / 0.16; return `<line x1="${-13 + i * 3}" y1="${y}" x2="${13 - i * 3}" y2="${y}" stroke="#ff422e" stroke-width="1.4"/><text x="17" y="${y + 3}" fill="#ff7a66" font-size="8" font-family="monospace">${d}</text>`; }).join('');
  }

  reset() {
    this.owned.clear(); this.owned.add('knife'); this.owned.add('pistol');
    this.semiOverride.clear();
    for (const w of this.order) this.ammo[w.id] = { mag: 0, reserve: 0, chambered: false };
    this.ammo.pistol = { mag: 12, reserve: 24, chambered: true };
    this.grenades = 0; this.shots = 0; this.hits = 0; this.headshots = 0; this.rounds.length = 0; this.kit();
    this.cooldown = 0; this.reloading = 0; this.reloadStage = 0; this.shellReload = false; this.pumpT = 0; this.boltSnapT = 0;
    this.ads = 0; this.kick = 0; this.switchT = 0; this.sniperZoom = 0;
    this.recPitch = 0; this.recYaw = 0; this.slashT = 0; this.quickKnife.visible = false;
    this.binoculars = false; this.aimingGrenade = false; this.preview.visible = false;
    this.holdingBreath = false; this.holdT = 0; this.breathCd = 0; this.gasp = false; this.lureCd = 0;
    for (const g of this.grenadeList) this.scene.remove(g.mesh); this.grenadeList.length = 0;
    for (const l of this.lureList) this.scene.remove(l.mesh); this.lureList.length = 0;
    for (const b of this.blast) { this.scene.remove(b); (b.material as THREE.Material).dispose(); } this.blast.length = 0;
    this.fx.reset();
    this.equip(1, true);
  }

  /** Trigger visual + audio silent knife takedown lunge (`F` prompt or `LMB` knife backstab). */
  triggerTakedown() {
    this.slashT = 0.36;
    if (this.w.id !== 'knife') this.quickKnife.visible = true;
    audio.takedown();
    this.hitKind = 'kill'; this.hitMarkerT = 0.26;
  }

  giveWeapon(id: string, rounds: number, equip = true) {
    const def = this.order.find(w => w.id === id);
    if (!def) return;
    if (!this.owned.has(id)) {
      this.owned.add(id);
      this.slotsDirty = true;
      this.ammo[id].mag = def.mag;
      this.ammo[id].chambered = !!def.plusOne;
      if (equip) this.equip(this.order.indexOf(def));
    }
    this.ammo[id].reserve += rounds;
  }
  giveAmmo(id: string, rounds: number) { if (this.owned.has(id)) this.ammo[id].reserve += rounds; }
  giveAmmoCurrent(rounds: number) {
    const target = this.w.melee ? 'pistol' : this.w.id;
    this.ammo[target].reserve += rounds;
  }
  has(id: string) { return this.owned.has(id); }
  cycleWeapon(dir = 1) {
    const n = this.order.length;
    for (let k = 1; k <= n; k++) {
      const i = (((this.cur + dir * k) % n) + n) % n;
      if (this.owned.has(this.order[i].id)) { if (i !== this.cur) this.equip(i); return; }
    }
  }
  notify(msg: string) {
    const t = document.getElementById('toast')!;
    t.textContent = msg; t.style.opacity = '1';
    clearTimeout(this.notifyT);
    this.notifyT = setTimeout(() => (t.style.opacity = '0'), 2500);
  }
  private notifyT?: ReturnType<typeof setTimeout>;
  get currentId() { return this.w.id; }

  private maxMag(w: WeaponDef, a: Ammo) {
    return w.mag + (w.plusOne && a.chambered ? 1 : 0);
  }

  private startReload() {
    const w = this.w, a = this.a;
    if (w.melee || this.reloading > 0 || this.shellReload || a.reserve <= 0) return;
    const cap = this.maxMag(w, a);
    if (a.mag >= cap) return;

    // Shotgun: physical shell-by-shell insertion into the bottom loading port!
    if (w.id === 'shotgun') {
      this.shellReload = true;
      this.shellDry = a.mag === 0;
      this.shellTimer = 0.36;
      this.reloadStage = 0;
      return;
    }

    // Box-magazine weapons: physical tactical (+1 chamber retained) vs dry (empty mag drop + bolt rack) reload
    this.reloadDry = a.mag === 0 && !a.chambered;
    if (a.mag > 0 && w.plusOne) a.chambered = true;
    const mul = this.reloadDry ? 1.0 : (w.tacReloadMul ?? 0.78);
    this.reloadDur = w.reloadTime * mul;
    this.reloading = this.reloadDur;
    this.reloadStage = 1;
    audio.weaponFoley('magRelease');
  }

  private currentSpread() {
    if (this.w.melee) return 0;
    let s = this.w.spread;
    if (this.player.sprinting) s *= 3; else if (this.player.moving) s *= 1.75;
    if (this.player.stance === 'crouch') s *= 0.7; else if (this.player.stance === 'prone') s *= 0.45;
    const breathMul = this.holdingBreath ? 0.25 : 1;
    return s * THREE.MathUtils.lerp(1, this.w.adsSpread, this.ads) * breathMul + this.kick * 0.45;
  }

  private fireMelee() {
    this.cooldown = 60 / this.w.rpm;
    this.slashT = 0.34;
    this.rDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const res = this.onMeleeStrike?.(this.camera.position, this.rDir) ?? 'miss';
    if (res === 'silent') {
      audio.takedown();
      this.hitKind = 'kill'; this.hitMarkerT = 0.26;
      return;
    }
    if (res === 'hit') {
      audio.takedown();
      this.hitKind = 'body'; this.hitMarkerT = 0.18;
      emitNoise(this.player.pos, 4.5);
      return;
    }
    // Check non-guard Hittables (practice dummies, cameras, glass) within knife reach
    this.rayObj.origin.x = this.camera.position.x; this.rayObj.origin.y = this.camera.position.y; this.rayObj.origin.z = this.camera.position.z;
    this.rayObj.dir.x = this.rDir.x; this.rayObj.dir.y = this.rDir.y; this.rayObj.dir.z = this.rDir.z;
    const hit = this.world.castRayAndGetNormal(this.rayObj, this.w.range, true, undefined, undefined, this.player.col);
    if (hit) {
      const d = this.dummies.get(hit.collider.handle);
      if (d) {
        const wasAlive = d.hp > 0;
        d.takeHit(60, false, this.player.pos, true);
        audio.takedown();
        this.hitKind = wasAlive && d.hp <= 0 ? 'kill' : 'body';
        this.hitMarkerT = 0.2;
        if (wasAlive && d.hp <= 0) this.onKill?.(d, false);
        return;
      }
      audio.impact();
    } else {
      audio.weaponFoley('magOut'); // crisp air whoosh
    }
  }

  private surf: Surf = 'hard'; private bDir = new THREE.Vector3(); private bPt = new THREE.Vector3(); private bN = new THREE.Vector3();
  private surfOf(handle: number, at: THREE.Vector3, n: THREE.Vector3): Surf {
    const k = colliderSurf.get(handle); if (k) return k; if (penetrableColliders.has(handle)) return 'wood';
    if (n.y > 0.7) { const s = audio.surfaceAt(at.x, at.y, at.z); return s === 'gravel' || s === 'grass' ? 'dirt' : s === 'metal' || s === 'wood' ? s : 'hard'; } return 'hard';
  }
  /** Spray from a wound, plus stains on whatever is behind and below. */
  bleed(at: THREE.Vector3, dir: THREE.Vector3, k = 1, stain = true) {
    this.fx.blood(at, dir, k); if (!stain) return;
    for (let i = 0; i < 2; i++) {
      const b = this.bDir.copy(dir); if (i) b.set(dir.x * 0.55 + (Math.random() - 0.5) * 0.5, -1, dir.z * 0.55 + (Math.random() - 0.5) * 0.5); b.x += (Math.random() - 0.5) * 0.16; b.y += (Math.random() - 0.6) * 0.16; b.normalize();
      const h = this.world.castRayAndGetNormal(new RAPIER.Ray({ x: at.x, y: at.y, z: at.z }, { x: b.x, y: b.y, z: b.z }), 2.8, true, undefined, undefined, this.player.col, undefined, c => !c.isSensor() && !this.dummies.has(c.handle));
      if (h) this.fx.splat(this.bPt.copy(at).addScaledVector(b, h.timeOfImpact), this.bN.set(h.normal.x, h.normal.y, h.normal.z), (i ? 0.26 : 0.36 + h.timeOfImpact * 0.12) * (0.8 + k * 0.25));
    }
  }

  private fire() {
    const w = this.w, a = this.a;
    if (w.melee) { this.fireMelee(); return; }
    this.cooldown = 60 / w.rpm;
    const totalRounds = a.mag;
    if (totalRounds <= 0) { audio.empty(); return; }
    a.mag--;
    if (a.mag === 0) a.chambered = false;
    else if (w.plusOne) a.chambered = true;
    this.shots++;

    if (w.id === 'pistol') audio.pistolSuppressed();
    else if (w.id === 'smg') { audio.pistolSuppressed(); audio.smg(0.28); } // MP5SD6 subsonic integral suppressor bark!
    else if (w.id === 'deagle') audio.sniper(0.78);
    else if (w.id === 'sniper') audio.sniperSuppressed();
    else if (w.id === 'shotgun') { audio.shotgun(); this.pumpT = 0.56; this.pumpSoundStage = 0; }
    else audio.rifle(w.sound);

    this.boltSnapT = 0.11;
    emitNoise(this.player.pos, w.noise);

    const sp = this.currentSpread(), origin = this.camera.position;
    this.rRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.rUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const r = this.rig, m = r.holder;
    this.muzWorld.set(m.position.x, m.position.y + r.muzzleY, m.position.z + r.muzzleZ).applyMatrix4(this.camera.matrixWorld);

    // Eject spinning brass casing (shotgun ejects when pump racks back!)
    if (w.id !== 'shotgun') {
      this.gPos.set(m.position.x + 0.03, m.position.y + 0.02, m.position.z - 0.08).applyMatrix4(this.camera.matrixWorld);
      this.fx.casing(this.gPos, this.rRight, this.rUp);
    }

    let anyHit = false, bestHit: 'none' | 'body' | 'head' | 'kill' = 'none', surfaceImpact = false;
    this.shotHits.clear();
    const pellets = w.pellets ?? 1;
    const suppressed = !!w.suppressed;

    for (let i = 0; i < pellets; i++) {
      this.rDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const rad = Math.sqrt(Math.random()) * sp, th = Math.random() * Math.PI * 2;
      this.rDir.addScaledVector(this.rRight, Math.cos(th) * rad).addScaledVector(this.rUp, Math.sin(th) * rad).normalize();
      this.rayObj.origin.x = origin.x; this.rayObj.origin.y = origin.y; this.rayObj.origin.z = origin.z;
      this.rayObj.dir.x = this.rDir.x; this.rayObj.dir.y = this.rDir.y; this.rayObj.dir.z = this.rDir.z;
      const hit = this.world.castRayAndGetNormal(this.rayObj, w.scoped ? ZERO : w.range, true, undefined, undefined, this.player.col);
      if (!hit) {
        if (w.scoped) this.rounds.push({ p: origin.clone().addScaledVector(this.rDir, ZERO), v: this.rDir.clone().multiplyScalar(SUBSONIC).add(new THREE.Vector3(0, -9.8 * ZERO / (2 * SUBSONIC), 0)), t: 0 });
        if (i === 0) { this.hitPt.copy(origin).addScaledVector(this.rDir, Math.min(w.range, 80)); this.fx.tracer(this.muzWorld, this.hitPt, suppressed); }
        continue;
      }
      this.hitPt.copy(origin).addScaledVector(this.rDir, hit.timeOfImpact);
      this.hitN.set(hit.normal.x, hit.normal.y, hit.normal.z);
      if (i === 0 || (pellets > 1 && i % 2 === 0)) this.fx.tracer(this.muzWorld, this.hitPt, suppressed);

      const hHandle = hit.collider.handle;
      const d = this.dummies.get(hHandle);
      if (d) {
        const head = d.isHead ? d.isHead(this.hitPt.y) : this.hitPt.y >= d.mesh.position.y + 1.42;
        const acc = this.shotHits.get(d);
        if (acc) { acc.dmg += w.damage; if (head) acc.head = true; }
        else this.shotHits.set(d, { dmg: w.damage, head });
        if (d.hitAt) { d.hitAt(this.hitPt, this.rDir, w.damage > 60 ? 2.2 : w.pellets ? 0.6 : 1); this.bleed(this.hitPt, this.rDir, w.damage > 50 ? 1.5 : 1, i < 3); }
        else { this.fx.sparks(this.hitPt, this.hitN, 4); audio.impact('metal'); }
      } else {
        this.surf = this.surfOf(hHandle, this.hitPt, this.hitN); this.fx.impact(this.hitPt, this.hitN, this.surf);
        surfaceImpact = true;
        if (i === 0) emitNoise(this.hitPt, suppressed ? 6.5 : 15);

        // IGI 2 Material Bullet Penetration: punch through thin wooden doors, crates, and glass!
        if ((w.penetration ?? 0) >= 0.5 && penetrableColliders.has(hHandle)) {
          const remRange = w.range - hit.timeOfImpact - 0.28;
          if (remRange > 1) {
            this.penRay.origin.x = this.hitPt.x + this.rDir.x * 0.28;
            this.penRay.origin.y = this.hitPt.y + this.rDir.y * 0.28;
            this.penRay.origin.z = this.hitPt.z + this.rDir.z * 0.28;
            this.penRay.dir.x = this.rDir.x; this.penRay.dir.y = this.rDir.y; this.penRay.dir.z = this.rDir.z;
            _penHandle = hHandle;
            const hit2 = this.world.castRayAndGetNormal(
              this.penRay, remRange, true, undefined, undefined, this.player.col, undefined,
              PEN_PRED
            );
            if (hit2) {
              this.tmpV.set(
                this.penRay.origin.x + this.rDir.x * hit2.timeOfImpact,
                this.penRay.origin.y + this.rDir.y * hit2.timeOfImpact,
                this.penRay.origin.z + this.rDir.z * hit2.timeOfImpact
              );
              const d2 = this.dummies.get(hit2.collider.handle);
              if (d2) {
                const head2 = d2.isHead ? d2.isHead(this.tmpV.y) : this.tmpV.y >= d2.mesh.position.y + 1.42;
                const penDmg = w.damage * 0.75;
                const acc2 = this.shotHits.get(d2);
                if (acc2) { acc2.dmg += penDmg; if (head2) acc2.head = true; }
                else this.shotHits.set(d2, { dmg: penDmg, head: head2 });
                if (d2.hitAt) { d2.hitAt(this.tmpV, this.rDir); this.bleed(this.tmpV, this.rDir, 1, true); }
              } else {
                this.hitN.set(hit2.normal.x, hit2.normal.y, hit2.normal.z);
                this.fx.impact(this.tmpV, this.hitN, this.surfOf(hit2.collider.handle, this.tmpV, this.hitN));
              }
            }
          }
        }
      }
    }

    this.rDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion); this.fx.smoke(this.muzWorld, this.rDir, suppressed ? 0.8 : w.pellets ? 1.7 : 1.15);
    // Resolve damage: SVD Dragunov is guaranteed 1-SHOT KILL anywhere; Deagle is 2-shot body; headshots are always 1-shot kill!
    for (const [d, info] of this.shotHits) {
      const wasAlive = d.hp > 0;
      const isOneShot = !!w.oneShotBody || info.head;
      const cap = w.bodyCap ?? 34;
      const effDmg = isOneShot ? Math.max(150, info.dmg) : Math.min(cap, info.dmg);
      // Pass `isBlast = true` when weapon exceeds standard 34 body cap (Sniper 1-shot, Deagle 2-shot, close-range Shotgun blast!)
      d.takeHit(effDmg, info.head, this.player.pos, isOneShot || effDmg > 34.5);
      anyHit = true;
      if (wasAlive && d.hp <= 0) { bestHit = 'kill'; if (info.head) this.headshots++; this.onKill?.(d, info.head); }
      else if (info.head && bestHit !== 'kill') bestHit = 'head';
      else if (bestHit === 'none') bestHit = 'body';
    }
    if (anyHit) {
      this.hits++;
      this.hitKind = bestHit === 'none' ? 'body' : bestHit;
      this.hitMarkerT = bestHit === 'kill' ? 0.25 : bestHit === 'head' ? 0.2 : 0.14;
      if (bestHit === 'head' || (bestHit === 'kill' && w.id !== 'shotgun')) audio.headshot(); else audio.hit();
      audio.flesh();
      if (bestHit === 'kill') audio.kill();
    } else if (surfaceImpact) audio.impact(this.surf);

    const k = w.recoil * (this.ads > 0.5 ? 0.62 : 1) * (this.player.stance === 'stand' ? 1 : 0.74);
    const yawK = (Math.random() - 0.5) * k * 0.48;
    this.player.pitch = Math.min(1.5, this.player.pitch + k);
    this.player.yaw += yawK;
    this.recPitch += k * 0.76; this.recYaw += yawK * 0.68;
    this.kick = Math.min(0.068, this.kick + k);
    this.flashT = suppressed ? 0.022 : 0.052;
    this.flashMat.color.setHex(suppressed ? 0xcce4ff : 0xffdf96);
    const fScale = suppressed ? 0.42 : w.id === 'sniper' || w.id === 'shotgun' ? 1.42 : w.id === 'deagle' ? 1.25 : 0.96;
    this.flashGroup.scale.setScalar(fScale * (0.88 + Math.random() * 0.28));

    // Snappy damped-spring weapon recoil velocity (distinct feel per weapon caliber!)
    const zImp = w.id === 'shotgun' ? 0.78 : w.id === 'sniper' ? 0.74 : w.id === 'deagle' ? 0.62 : w.id === 'rifle' ? 0.46 : 0.34;
    const pImp = w.id === 'deagle' ? 2.4 : w.id === 'shotgun' ? 2.1 : w.id === 'sniper' ? 1.9 : w.id === 'rifle' ? 1.25 : 0.9;
    this.kickVelZ += zImp;
    this.kickVelP += pImp;
    this.kickRoll += (Math.random() - 0.5) * (w.id === 'rifle' || w.id === 'smg' ? 0.09 : 0.14);

    // Crisp tactile camera & FOV punch via GameFeel (no oversized polygonal smoke sphere blocking viewmodel!)
    if (w.id === 'shotgun') {
      this.onShake?.(0.18);
      feel.punchFov(2.4);
    } else if (w.id === 'sniper') {
      this.onShake?.(0.09);
      feel.punchFov(1.1);
    } else if (w.id === 'deagle') {
      this.onShake?.(0.13);
      feel.punchFov(1.5);
    } else if (w.id === 'rifle') {
      this.onShake?.(0.055);
      feel.punchFov(0.65);
    } else {
      this.onShake?.(0.025);
    }
    this.onFlash?.(this.muzWorld, suppressed ? 0xaad0ff : 0xffaa50, suppressed ? 0.9 : 9.5, suppressed ? 5.0 : 16, 0.048);
  }
  private viewKick = 0;
  private kickVelZ = 0;
  private kickPitch = 0;
  private kickVelP = 0;
  private kickRoll = 0;
  private pumpSoundStage = 0;

  tossDistraction() {
    if (this.lureCd > 0 || this.binoculars || this.aimingGrenade || this.lures <= 0) return;
    this.lures--;
    this.lureCd = 2.4;
    const dir = new THREE.Vector3(0, 0.22, -1).applyQuaternion(this.camera.quaternion).normalize();
    const mesh = new THREE.Mesh(LURE_GEO, LURE_MAT); this.scene.add(mesh);
    this.lureList.push({
      p: this.camera.position.clone().addScaledVector(dir, 0.45),
      v: dir.multiplyScalar(13.5).add(new THREE.Vector3(0, 1.2, 0)),
      t: 2.8, bounces: 0, mesh,
    });
    this.viewKick = 0.025;
  }

  /** What throwing and blowing up creates, for the loading-time warm-up. */
  warmMeshes(): THREE.Object3D[] { return [new THREE.Mesh(LURE_GEO, LURE_MAT), new THREE.Mesh(GRENADE_GEO, GRENADE_MAT), new THREE.Mesh(BLAST_GEO, new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9 }))]; }

  private throwGrenade() {
    const dir = new THREE.Vector3(0, 0.25, -1).applyQuaternion(this.camera.quaternion).normalize();
    const mesh = new THREE.Mesh(GRENADE_GEO, GRENADE_MAT); this.scene.add(mesh);
    this.grenadeList.push({ p: this.camera.position.clone().addScaledVector(dir, 0.5), v: dir.multiplyScalar(THROW_SPEED).add(new THREE.Vector3(0, 0.6, 0)), t: 2.5, mesh });
    this.grenades--; audio.pin();
  }

  detonateAt(pos: THREE.Vector3, radius = 9, maxDmg = 160) {
    const p = pos.clone();
    audio.explosion(); emitNoise(p, 92);
    const m = new THREE.Mesh(BLAST_GEO, new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9 }));
    m.position.copy(p); m.userData.t = 0; this.scene.add(m); this.blast.push(m);
    if (feel.allowFlash()) {
      const flInt = feel.reduceFlash ? 16 : 55;
      this.onFlash?.(p, 0xff9a45, flInt, 42, 0.36);
    }
    this.fx.sparks(p, new THREE.Vector3(0, 1, 0), 42);
    const seen = new Set<Hittable>();
    for (const d of this.dummies.values()) {
      if (seen.has(d)) continue; seen.add(d);
      const dist = d.mesh.position.distanceTo(p);
      if (dist < radius) {
        const wasAlive = d.hp > 0;
        d.takeHit(maxDmg * (1 - dist / radius), false, p, true);
        if (wasAlive && d.hp <= 0) this.onKill?.(d, false);
      }
    }
    const pd = this.player.pos.distanceTo(p);
    if (pd < radius) this.player.hurt?.(60 * (1 - pd / radius), p.clone());
    if (pd < 14) this.onBlast?.(1 - pd / 14);
    if (pd < 28) {
      const sc = Math.max(0.25, 1 - pd / 28);
      feel.feedback(pd < 12 ? 'large' : 'medium', { scale: sc, skipStop: pd > 16 });
    }
  }
  private explode(g: Grenade) {
    this.detonateAt(g.p, 9, 160);
    this.scene.remove(g.mesh);
  }

  /** Animate articulated magazine, bolt/slide, pump, shell, and left support hand during physical reloads & firing. */
  private animatePhysicalWeapon(dt: number) {
    const r = this.rig, w = this.w, a = this.a;

    // 1. Bolt / slide reciprocation on shot + slide-lock when pistol/deagle runs dry
    if (this.boltSnapT > 0) this.boltSnapT = Math.max(0, this.boltSnapT - dt);
    const lockOpen = (w.id === 'pistol' || w.id === 'deagle') && a.mag === 0 && !a.chambered && this.reloading <= 0;
    if (r.bolt && this.reloading <= 0 && !this.shellReload && this.pumpT <= 0) {
      const snap = this.boltSnapT > 0 ? Math.sin((this.boltSnapT / 0.11) * Math.PI) : 0;
      r.bolt.position.copy(r.boltRest);
      r.bolt.position.z += r.boltTravel * (lockOpen ? 0.88 : snap);
    }

    // 2. Physical shotgun pump-action rack after every shot!
    if (this.pumpT > 0 && w.id === 'shotgun') {
      this.pumpT = Math.max(0, this.pumpT - dt);
      const prog = 1 - this.pumpT / 0.56; // 0 -> 1
      if (prog > 0.22 && this.pumpSoundStage === 0) {
        this.pumpSoundStage = 1;
        audio.weaponFoley('pumpBack');
        this.rRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        this.rUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
        this.gPos.set(r.holder.position.x + 0.03, r.holder.position.y + 0.01, r.holder.position.z - 0.16).applyMatrix4(this.camera.matrixWorld);
        this.fx.casing(this.gPos, this.rRight, this.rUp);
      }
      if (prog > 0.62 && this.pumpSoundStage === 1) {
        this.pumpSoundStage = 2;
        audio.weaponFoley('pumpFwd');
      }
      const rack = prog < 0.2 ? 0 : prog < 0.52 ? Math.sin(((prog - 0.2) / 0.32) * Math.PI * 0.5) : prog < 0.86 ? Math.cos(((prog - 0.52) / 0.34) * Math.PI * 0.5) : 0;
      if (r.pump) { r.pump.position.copy(r.pumpRest); r.pump.position.z += rack * r.boltTravel; }
      if (r.bolt) { r.bolt.position.copy(r.boltRest); r.bolt.position.z += rack * r.boltTravel * 0.9; }
      r.leftHand.position.copy(r.leftRest); r.leftHand.position.z += rack * r.boltTravel;
      r.gun.rotation.set(rack * 0.08, 0, rack * 0.06);
      return;
    }

    // 3. Shotgun physical shell-by-shell loading into bottom port!
    if (this.shellReload && w.id === 'shotgun') {
      this.shellTimer -= dt;
      // Interruptible by pressing fire if at least 1 shell is in the tube!
      const cyc = 1 - Math.max(0, this.shellTimer) / 0.38;
      r.gun.rotation.set(0.28, 0.22, -0.52); // roll shotgun to reveal bottom loading gate
      if (r.shell) {
        r.shell.visible = this.reloadStage === 0;
        const up = Math.min(1, cyc * 1.45);
        r.shell.position.set(-0.025 * (1 - up), -0.11 + up * 0.085, -0.12 - up * 0.035);
        r.shell.rotation.set(-0.35 * (1 - up), 0, 0);
      }
      if (this.reloadStage === 0) {
        // Left hand brings red 12ga shell from shell caddy up into loading gate
        const up = Math.sin(Math.min(1, cyc) * Math.PI);
        r.leftHand.position.set(
          THREE.MathUtils.lerp(-0.09, r.magGrab.x, up),
          THREE.MathUtils.lerp(-0.22, r.magGrab.y, up),
          THREE.MathUtils.lerp(-0.1, r.magGrab.z, up)
        );
        if (this.shellTimer <= 0) {
          a.mag++; a.reserve--;
          audio.weaponFoley('shellIn');
          this.player.addShake(0.035);
          if (a.mag >= w.mag || a.reserve <= 0) {
            if (this.shellDry) {
              this.reloadStage = 1;
              this.shellTimer = 0.42;
              audio.weaponFoley('pumpBack');
            } else {
              this.shellReload = false;
              this.resetRigPose(r);
            }
          } else {
            this.shellTimer = 0.38;
          }
        }
      } else {
        // Dry finish: rack the fore-end pump to chamber the first 12ga shell!
        const p = 1 - Math.max(0, this.shellTimer) / 0.42;
        if (p > 0.5 && this.reloadStage === 1) { this.reloadStage = 2; audio.weaponFoley('pumpFwd'); }
        const rack = Math.sin(Math.min(1, p) * Math.PI);
        r.gun.rotation.set(0.14 * (1 - p), 0.1 * (1 - p), -0.25 * (1 - p));
        if (r.pump) { r.pump.position.copy(r.pumpRest); r.pump.position.z += rack * r.boltTravel; }
        if (r.bolt) { r.bolt.position.copy(r.boltRest); r.bolt.position.z += rack * r.boltTravel * 0.9; }
        r.leftHand.position.copy(r.leftRest); r.leftHand.position.z += rack * r.boltTravel;
        if (this.shellTimer <= 0) {
          this.shellReload = false;
          this.resetRigPose(r);
        }
      }
      return;
    }

    // 4. Box-magazine physical multi-part reload choreography (Cant -> Mag Pull/Drop -> Fresh Mag Insert & Tap -> Dry Slide/Bolt Rack!)
    if (this.reloading > 0) {
      this.reloading -= dt;
      const p = THREE.MathUtils.clamp(1 - this.reloading / this.reloadDur, 0, 1);
      const dry = this.reloadDry;
      const tOutEnd = dry ? 0.32 : 0.42;
      const tInStart = dry ? 0.38 : 0.48;
      const tInEnd = dry ? 0.68 : 0.88;
      const tRackStart = 0.72;

      // Trigger exact mechanical audio & dropped mag FX at physical keyframe thresholds
      if (this.reloadStage === 1 && p >= 0.11) {
        this.reloadStage = 2;
        audio.weaponFoley('magOut');
        if (dry) {
          audio.weaponFoley('dropMag');
          this.rRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
          this.gPos.set(r.holder.position.x, r.holder.position.y - 0.08, r.holder.position.z - 0.15).applyMatrix4(this.camera.matrixWorld);
          this.fx.dropMag(this.gPos, this.rRight, this.player.pos.y);
        }
      }
      if (this.reloadStage === 2 && p >= tInEnd - 0.11) {
        this.reloadStage = 3;
        audio.weaponFoley('magIn');
        this.player.addShake(0.05);
      }
      if (this.reloadStage === 3 && p >= tInEnd) {
        this.reloadStage = 4;
        audio.weaponFoley('magTap');
      }
      if (dry && this.reloadStage === 4 && p >= tRackStart + 0.05) {
        this.reloadStage = 5;
        audio.weaponFoley('slideBack');
      }
      if (dry && this.reloadStage === 5 && p >= 0.88) {
        this.reloadStage = 6;
        audio.weaponFoley('slideFwd');
        this.player.addShake(0.045);
      }

      // Gun cant angle so the player clearly sees the magwell & ejection port!
      const cant = p < 0.12 ? p / 0.12 : p > 0.9 ? (1 - p) / 0.1 : 1;
      r.gun.rotation.set(0.18 * cant, 0.16 * cant, -0.38 * cant);

      // Magazine motion along magwell axis
      if (r.mag) {
        if (p < 0.1) {
          r.mag.visible = true;
          r.mag.position.copy(r.magRest);
          r.mag.rotation.set(0, 0, 0);
        } else if (p < tOutEnd) {
          const k = Math.pow((p - 0.1) / (tOutEnd - 0.1), 1.4);
          r.mag.visible = true;
          r.mag.position.copy(r.magRest).addScaledVector(r.magDropDir, k * 0.24);
          r.mag.rotation.x = k * (w.id === 'rifle' || w.id === 'smg' ? 0.38 : 0.08);
        } else if (p < tInStart) {
          r.mag.visible = false;
        } else if (p < tInEnd) {
          const k = 1 - Math.pow(1 - (p - tInStart) / (tInEnd - tInStart), 2.2);
          r.mag.visible = true;
          r.mag.position.copy(r.magRest).addScaledVector(r.magDropDir, (1 - k) * 0.24);
          r.mag.rotation.x = (1 - k) * (w.id === 'rifle' || w.id === 'smg' ? 0.35 : 0.05);
        } else {
          r.mag.visible = true;
          r.mag.position.copy(r.magRest);
          r.mag.rotation.set(0, 0, 0);
        }
      }

      // Left hand choreography: foregrip -> magwell -> belt pouch -> magwell seat -> bolt/slide rack -> foregrip!
      const beltPos = this.tmpV.set(-0.11, -0.28, -0.08);
      if (p < 0.1) {
        r.leftHand.position.lerpVectors(r.leftRest, r.magGrab, p / 0.1);
      } else if (p < tOutEnd) {
        const k = (p - 0.1) / (tOutEnd - 0.1);
        r.leftHand.position.lerpVectors(r.magGrab, beltPos, k);
      } else if (p < tInStart) {
        r.leftHand.position.copy(beltPos);
      } else if (p < tInEnd) {
        const k = 1 - Math.pow(1 - (p - tInStart) / (tInEnd - tInStart), 2);
        r.leftHand.position.lerpVectors(beltPos, r.magGrab, k);
      } else if (dry && p < 0.94) {
        // Move left hand to charging handle / slide serrations and physically pull bolt back & release!
        const rk = (p - tInEnd) / (0.94 - tInEnd);
        if (rk < 0.32) {
          r.leftHand.position.lerpVectors(r.magGrab, r.boltGrab, rk / 0.32);
        } else {
          const pull = rk < 0.72 ? Math.sin(((rk - 0.32) / 0.4) * Math.PI * 0.5) : Math.cos(((rk - 0.72) / 0.28) * Math.PI * 0.5);
          r.leftHand.position.copy(r.boltGrab);
          r.leftHand.position.z += pull * r.boltTravel;
          if (r.bolt) {
            r.bolt.position.copy(r.boltRest);
            r.bolt.position.z += pull * r.boltTravel;
          }
        }
      } else {
        const endStart = dry ? 0.94 : tInEnd;
        const k = THREE.MathUtils.clamp((p - endStart) / Math.max(0.04, 1 - endStart), 0, 1);
        r.leftHand.position.lerpVectors(dry ? r.boltGrab : r.magGrab, r.leftRest, k);
        if (r.bolt) r.bolt.position.copy(r.boltRest);
      }

      // While the magazine is out, the hand is on it
      if (r.mag?.visible && r.isGlb && p > 0.05 && p < tInEnd + 0.03) {
        r.mag.getWorldPosition(this.tmpV); r.leftHand.parent!.worldToLocal(this.tmpV); this.tmpV.y -= 0.045; this.tmpV.x -= 0.012;
        r.leftHand.position.lerp(this.tmpV, Math.min(1, (p - 0.05) / 0.05));
      }

      if (this.reloading <= 0) {
        this.reloading = 0; this.reloadStage = 0;
        const cap = this.maxMag(w, a);
        const need = cap - a.mag, take = Math.min(need, a.reserve);
        a.mag += take; a.reserve -= take;
        if (a.mag > 0 && w.plusOne) a.chambered = true;
        this.resetRigPose(r);
      }
      return;
    }

    // Idle / ready reset
    r.gun.rotation.set(0, 0, 0);
    r.leftHand.position.copy(r.leftRest);
  }

  update(dt: number, input: Input) {
    this.cooldown -= dt; this.switchT -= dt; this.lureCd = Math.max(0, this.lureCd - dt);
    this.kick = Math.max(0, this.kick - dt * 0.09); if (this.rounds.length) this.flyRounds(dt); if (this.isScopedAiming) this.drawMarks();

    // Smooth recoil spring recovery
    if (this.cooldown <= 0.02 && (Math.abs(this.recPitch) > 1e-4 || Math.abs(this.recYaw) > 1e-4)) {
      const rp = this.recPitch * Math.min(1, dt * 8.5), ry = this.recYaw * Math.min(1, dt * 8.5);
      this.player.pitch = Math.max(-1.5, this.player.pitch - rp);
      this.player.yaw -= ry;
      this.recPitch -= rp; this.recYaw -= ry;
    }

    // Binoculars toggle & zoom (`B`)
    if (input.hit('KeyB')) { this.binoculars = !this.binoculars; audio.zoom(); this.aimingGrenade = false; }
    if (this.binoculars && input.wheel) { this.binoZoom = this.binoZoom ? 0 : 1; audio.zoom(); }
    if (input.hit('KeyT')) this.tossDistraction();

    // Selective fire-mode switch (`X` toggles Auto <-> Semi on AKM & MP5SD6)
    if (input.hit('KeyX') && this.w.selectiveFire) {
      if (this.semiOverride.has(this.w.id)) this.semiOverride.delete(this.w.id);
      else this.semiOverride.add(this.w.id);
      audio.weaponFoley('fireMode');
      this.notify(`${this.w.shortName}: ${this.semiOverride.has(this.w.id) ? 'SEMI-AUTO (1-TAP PRECISION)' : 'FULL-AUTO'}`);
    }

    const wantAds = this.binoculars || this.w.melee
      ? 0
      : (input.mouseDown(2) && !this.player.sprinting && this.reloading <= 0 && !this.shellReload && !this.aimingGrenade && this.slashT <= 0 ? 1 : 0);
    this.ads += (wantAds - this.ads) * Math.min(1, dt * (this.w.scoped ? 10 : 13));

    // Variable zoom on SVD Dragunov PSO-1 Sniper Scope (`Wheel` while scoped!)
    if (this.isScopedAiming && input.wheel) {
      this.sniperZoom = this.sniperZoom ? 0 : 1;
      audio.zoom();
    }

    this.breathCd = Math.max(0, this.breathCd - dt);
    const shift = input.down('ShiftLeft') || input.down('ShiftRight');
    const wantHold = this.ads > 0.5 && shift && !this.player.moving && this.breathCd <= 0;
    if (wantHold) { this.holdT += dt; if (this.holdT > 4.5) { this.holdT = 0; this.breathCd = 2.4; this.gasp = true; } }
    else if (this.holdT > 0) { if (this.holdT > 1.5) this.gasp = true; this.holdT = 0; this.breathCd = 0.6; }
    this.holdingBreath = wantHold && this.holdT > 0;

    // Aim drift while aiming down sights / sniper scope
    {
      const t = performance.now() / 1000, st = this.player.stance === 'prone' ? 0.28 : this.player.stance === 'crouch' ? 0.58 : 1;
      const scopeMul = this.w.scoped ? 1.45 : 1;
      const amp = 0.004 * scopeMul * st * (1 + (1 - this.player.stamina) * 2.4) * (this.holdingBreath ? 0.06 : this.breathCd > 1 ? 1.75 : 1) * this.ads;
      const dx = amp * (Math.sin(t * 0.83) * 0.7 + Math.sin(t * 1.9 + 1.3) * 0.3);
      const dy = amp * (Math.cos(t * 0.71) * 0.6 + Math.sin(t * 2.3) * 0.4);
      this.player.yaw += dx - this.driftX; this.player.pitch += dy - this.driftY; this.driftX = dx; this.driftY = dy;
    }

    if (!this.binoculars) {
      for (let i = 0; i < this.order.length; i++) {
        if ((input.hit(DIGIT_CODES[i]) || input.hit(NUMPAD_CODES[i])) && this.cur !== i) {
          if (this.owned.has(this.order[i].id)) this.equip(i);
          else this.notify(`No ${this.order[i].name} yet — check weapon crates, armory, or downed snipers/guards`);
        }
      }
      if (input.wheel && !this.isScopedAiming) this.cycleWeapon(input.wheel > 0 ? 1 : -1);
      if (input.hit('KeyR')) this.startReload();
      if (input.hit('KeyG') && this.grenades > 0) this.aimingGrenade = true;
    }

    // Interruptible shotgun shell-by-shell reload when player clicks Fire with >=1 shell loaded!
    if (this.shellReload && input.mouseHit(0) && this.a.mag > 0) {
      this.shellReload = false;
      this.resetRigPose(this.rig);
    }

    const canShoot = !this.binoculars && !this.aimingGrenade && this.reloading <= 0 && !this.shellReload && this.pumpT <= 0.08 && this.switchT <= 0 && !this.player.sprinting && this.slashT <= 0;
    const isAuto = this.w.auto && !this.semiOverride.has(this.w.id);
    if (canShoot && this.cooldown <= 0 && (isAuto ? input.mouseDown(0) : input.mouseHit(0))) {
      if (this.w.melee) this.fire();
      else if (this.a.mag <= 0 && this.a.reserve > 0) this.startReload();
      else if (this.a.mag <= 0) { this.cooldown = 0.28; audio.empty(); }
      else this.fire();
    }

    this.animatePhysicalWeapon(dt);

    // Grenade trajectory arc preview & throw
    if (this.aimingGrenade) {
      this.gDir.set(0, 0.25, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.gPos.copy(this.camera.position).addScaledVector(this.gDir, 0.5);
      this.gVel.copy(this.gDir).multiplyScalar(THROW_SPEED); this.gVel.y += 0.6;
      this.previewArr[0] = this.gPos.x; this.previewArr[1] = this.gPos.y; this.previewArr[2] = this.gPos.z;
      for (let i = 1; i <= 60; i++) {
        stepGrenade(this.world, this.gPos, this.gVel, 1 / 30);
        const j = i * 3; this.previewArr[j] = this.gPos.x; this.previewArr[j + 1] = this.gPos.y; this.previewArr[j + 2] = this.gPos.z;
      }
      (this.preview.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      this.preview.visible = true;
      if (!input.down('KeyG')) { this.aimingGrenade = false; this.preview.visible = false; this.throwGrenade(); }
    } else this.preview.visible = false;

    for (let i = this.grenadeList.length - 1; i >= 0; i--) {
      const g = this.grenadeList[i]; g.t -= dt;
      stepGrenade(this.world, g.p, g.v, dt, () => { audio.bounce(); emitNoise(g.p, 15); }); g.mesh.position.copy(g.p);
      if (g.t <= 0) { this.explode(g); this.grenadeList.splice(i, 1); }
    }
    for (let i = this.lureList.length - 1; i >= 0; i--) {
      const l = this.lureList[i]; l.t -= dt;
      stepGrenade(this.world, l.p, l.v, dt, () => {
        if (l.bounces++ < 3) { audio.clink(l.p); if (l.bounces === 1) { emitNoise(l.p, 13); this.fx.sparks(l.p, new THREE.Vector3(0, 1, 0), 3); } }
      }, 0.5);
      l.mesh.position.copy(l.p); l.mesh.rotation.x += dt * 14; l.mesh.rotation.z += dt * 11;
      if (l.t <= 0) { this.scene.remove(l.mesh); this.lureList.splice(i, 1); }
    }
    for (let i = this.blast.length - 1; i >= 0; i--) {
      const m = this.blast[i]; m.userData.t += dt; const t = m.userData.t; m.scale.setScalar(1 + t * 14);
      (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 - t * 2.5);
      if (t > 0.4) { this.scene.remove(m); (m.material as THREE.Material).dispose(); this.blast.splice(i, 1); }
    }

    // Camera zoom + mouse sensitivity (supports Binoculars 4x/8x AND SVD Dragunov PSO-1 Scope 4.5x/10x!)
    const binoFov = this.binoZoom ? 9 : 18;
    const sniperTargetFov = this.sniperZoom ? 7.4 : 16;
    const targetAdsFov = this.w.scoped ? sniperTargetFov : this.w.adsFov;
    const fov = (this.binoculars ? binoFov : THREE.MathUtils.lerp(this.baseFov, targetAdsFov, this.ads)) + (this.isScopedAiming || this.binoculars ? 0 : feel.fovOffset);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 14);
      this.camera.updateProjectionMatrix();
    }
    const adsSens = this.w.scoped ? (this.sniperZoom ? 0.095 : 0.19) : this.w.adsSens;
    this.player.sens = this.binoculars ? (this.binoZoom ? 0.09 : 0.17) : THREE.MathUtils.lerp(1, adsSens, this.ads);

    // Binoculars & Sniper Scope rangefinder telemetry (uses cached DOM refs — zero per-frame DOM queries)
    const scoped = this.isScopedAiming;
    if ((this.binoculars || scoped) && this.onRecon) {
      this.rDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const res = this.onRecon(this.camera.position, this.rDir, dt);
      if (this.binoculars) {
        if (this.binoInfoEl) setText(this.binoInfoEl, `${this.binoZoom ? '8.0×' : '4.0×'} · ${res.text}`);
        if (this.binoLockEl) setStyle(this.binoLockEl, 'width', `${Math.round(res.lock * 100)}%`);
      }
      if (scoped) {
        setText(this.scopeInfoEl, `PSO-1 · ${this.sniperZoom ? '10.0×' : '4.5×'} · ${res.text}${this.holdingBreath ? ' · LOCKED' : ' · [SHIFT] STEADY'}`);
      }
    } else if (this.binoLockEl) {
      setStyle(this.binoLockEl, 'width', '0%');
    }
    setStyle(this.scopeEl, 'display', scoped ? 'block' : 'none');

    // Viewmodel positioning with damped spring-damper kickback + muzzle flip + recoil roll, sway & bob
    const sdt = Math.min(dt, 0.04);
    const springK = 220, damp = 24;
    this.kickVelZ += (-springK * this.viewKick - damp * this.kickVelZ) * sdt;
    this.viewKick = THREE.MathUtils.clamp(this.viewKick + this.kickVelZ * sdt, -0.015, 0.095);
    this.kickVelP += (-210 * this.kickPitch - 22 * this.kickVelP) * sdt;
    this.kickPitch = THREE.MathUtils.clamp(this.kickPitch + this.kickVelP * sdt, -0.05, 0.28);
    this.kickRoll *= Math.exp(-16 * sdt);

    const r = this.rig, m = r.holder;
    const adsK = this.ads > 0.995 ? 1 : this.ads;
    m.position.lerpVectors(this.hipV, r.aimPos, adsK);
    m.position.z += this.viewKick * (1 - this.ads * 0.35);
    m.position.y += this.kickPitch * 0.055 * (1 - this.ads * 0.55);
    const sw = Math.min(1, Math.max(0, this.switchT) / 0.3), swap = sw * sw * (3 - 2 * sw);
    const slash = this.slashT > 0 ? Math.sin((1 - this.slashT / 0.36) * Math.PI) : 0;
    if (this.slashT > 0) {
      this.slashT = Math.max(0, this.slashT - dt);
      if (this.w.id === 'knife') {
        this.quickKnife.visible = false;
        m.position.x -= slash * 0.19;
        m.position.y += slash * 0.06;
        m.position.z -= slash * 0.24;
        r.gun.rotation.set(-0.35 + slash * 0.65, 0.25 - slash * 0.85, -0.35);
      } else {
        this.quickKnife.visible = this.slashT > 0;
        this.quickKnife.position.set(0.14 - slash * 0.22, -0.18 + slash * 0.08, -0.32 - slash * 0.24);
        this.quickKnife.rotation.set(-0.3 + slash * 0.5, 0.35 - slash * 0.8, -0.4);
      }
    } else {
      this.quickKnife.visible = false;
    }

    m.position.y -= swap * 0.24 + (this.w.id !== 'knife' ? slash * 0.22 : 0);
    m.rotation.x = this.kickPitch * (1 - this.ads * 0.42) + this.viewKick * 0.8 - swap * 0.35;

    // Mouse counts per frame are lumpy: turn them into a speed, smooth that, then let the gun trail it (two stages = no visible steps)
    const perFrame = 0.0008 / (60 * Math.max(dt, 0.004)), k1 = 1 - Math.exp(-dt * 22), k = 1 - Math.exp(-dt * 13);
    this.turnX += (clampSway(-input.dx * perFrame) - this.turnX) * k1; this.turnY += (clampSway(input.dy * perFrame) - this.turnY) * k1;
    this.swayX += (this.turnX - this.swayX) * k; this.swayY += (this.turnY - this.swayY) * k;
    const moving = this.player.moving && !this.player.climbing;
    // Bob size and pace ease in and out, so starting, stopping and sprinting never snap the gun to a new place
    const kb = 1 - Math.exp(-dt * 9); this.moveK += ((moving ? (this.player.sprinting ? 0.022 : 0.01) : 0) - this.moveK) * kb;
    this.bobRate += ((this.player.sprinting ? 12.5 : this.player.stance === 'stand' ? 8.5 : 6) - this.bobRate) * kb; this.bobT += dt * this.bobRate * Math.min(1, this.moveK / 0.006); this.idleT += dt;
    const bamp = this.moveK * (1 - this.ads * 0.94), calm = 1 - Math.min(1, this.moveK / 0.01);
    const still = 1 - this.ads * 0.9;
    m.position.x += this.swayX * still + Math.cos(this.bobT) * bamp;
    m.position.y += this.swayY * still - (0.5 - 0.5 * Math.cos(this.bobT * 2)) * bamp * 0.8 + Math.sin(this.idleT * 1.11) * 0.0018 * still * calm;
    m.rotation.y = this.swayX * 1.5 * still;
    m.rotation.z = -this.swayX * 2.0 * still + Math.cos(this.bobT) * bamp * 1.5 + this.kickRoll;

    // Collimated dot: sits on the bullet path whatever the gun is doing, like a real reflex sight
    this.aimDot.visible = !!r.reflex && this.ads > 0.8;
    if (this.aimDot.visible) (this.aimDot.material as THREE.MeshBasicMaterial).opacity = Math.min(1, (this.ads - 0.8) * 6);
    this.view.visible = !this.binoculars && !scoped;
    this.flashGroup.visible = this.flashT > 0 && !this.w.melee && !scoped;
    this.flashT -= dt;
    this.flashGroup.rotation.z = Math.random() * Math.PI * 2;
    this.fx.update(dt);

    // HUD updates (cached DOM writes)
    this.spreadNow = this.binoculars || scoped ? 0 : this.currentSpread();
    const modeSuffix = this.w.selectiveFire ? (this.semiOverride.has(this.w.id) ? ' · SEMI [X]' : ' · AUTO [X]') : this.w.scoped ? ' · SCOPE [RMB]' : '';
    setText(this.hudEls.weapon, this.w.name + modeSuffix);
    if (this.w.melee) {
      setHTML(this.hudEls.ammo, `SILENT<small> BLADE</small>`);
      this.hudEls.ammo.classList.remove('empty');
    } else {
      setHTML(this.hudEls.ammo, `${this.a.mag}<small> / ${this.a.reserve}</small>`);
      this.hudEls.ammo.classList.toggle('empty', this.a.mag === 0);
    }
    if (this.slotsDirty) {
      this.slotsDirty = false;
      let html = '';
      for (let i = 0; i < this.order.length; i++) {
        const cls = i === this.cur ? 'cur' : this.owned.has(this.order[i].id) ? 'own' : '';
        html += `<span class="${cls}">${i + 1}</span>`;
      }
      setHTML(this.hudEls.slots, html);
    }
    setText(this.hudEls.nades, `GRENADES ${this.grenades} · [T] LURE ${this.lures}${this.lureCd > 0 ? ' …' : ''}`);
    this.hitMarkerT -= dt;
    setStyle(this.hudEls.hit, 'opacity', this.hitMarkerT > 0 ? '1' : '0');
    if (this.lastHitKind !== this.hitKind) { this.lastHitKind = this.hitKind; this.hudEls.hit.dataset.kind = this.hitKind; }
    setStyle(this.hudEls.binos, 'display', this.binoculars ? 'block' : 'none');
    const isRel = this.reloading > 0 || this.shellReload;
    setStyle(this.hudEls.reload, 'display', isRel ? 'block' : 'none');
    if (isRel) setText(this.hudEls.reload, this.shellReload ? `LOADING SHELLS (${this.a.mag}/${this.w.mag})` : this.reloadDry ? 'CHAMBERING…' : 'TACTICAL RELOAD');
    setStyle(this.hudEls.cross, 'opacity', this.ads > 0.65 || this.binoculars || scoped || this.aimingGrenade ? '0' : '1');
  }
}
