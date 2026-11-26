import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Input } from '../core/input';
import type { Player } from '../player/player';
import { audio } from '../core/audio';
import { emitNoise } from '../core/noise';
import { WEAPONS, type WeaponDef } from './defs';
import { Fx } from './fx';
import type { Hittable } from './targets';
import { stepGrenade, THROW_SPEED } from './grenade';
import { assets } from '../ai/characters';
import { buildGuardRifle, buildPistol, buildShotgun, buildSmg } from './gunModels';
import { setHTML, setStyle, setText } from '../ui/hud';

interface Ammo { mag: number; reserve: number; }
interface Grenade { p: THREE.Vector3; v: THREE.Vector3; t: number; mesh: THREE.Mesh; }

export class WeaponSystem {
  private order: WeaponDef[] = [WEAPONS.pistol, WEAPONS.rifle, WEAPONS.smg, WEAPONS.shotgun];
  private owned = new Set<string>(['pistol']);
  private cur = 0; private ammo: Record<string, Ammo> = {};
  private cooldown = 0; private reloading = 0; private ads = 0; private kick = 0; private switchT = 0;
  grenades = 0; shots = 0; hits = 0; private aimingGrenade = false; private grenadeList: Grenade[] = [];
  private binoculars = false; private flashT = 0;
  private fx: Fx; private view = new THREE.Group(); private models: Record<string, THREE.Group> = {};
  private muzzle = new THREE.PointLight(0xffaa55, 0, 12); private flashMesh: THREE.Mesh;
  private preview: THREE.Line; private blast: THREE.Mesh[] = [];
  private dummies = new Map<number, Hittable>(); private hudEls: Record<string, HTMLElement>;
  private hitMarkerT = 0; private baseFov = 75;
  /** current spread in radians, read by the crosshair */
  spreadNow = 0;
  /** Hold breath: aiming + standing still + Shift steadies the aim for up to 4 s, then a gasp and a shaky moment. */
  holdingBreath = false; private holdT = 0; private breathCd = 0; private gasp = false;
  consumeGasp() { const g = this.gasp; this.gasp = false; return g; }
  private swayX = 0; private swayY = 0; private bobT = 0; private driftX = 0; private driftY = 0;
  /** called with 0..1 when a grenade goes off near the player */
  onBlast?: (amount: number) => void;

  constructor(private scene: THREE.Scene, private world: RAPIER.World, private camera: THREE.PerspectiveCamera, private player: Player, dummies: Map<number, Hittable>) {
    this.dummies = dummies;
    for (const w of this.order) this.ammo[w.id] = { mag: 0, reserve: 0 };
    this.ammo.pistol.mag = 8; // start with a single 8-round magazine: ammo has to be found
    this.fx = new Fx(scene);
    scene.add(camera); camera.add(this.view); camera.add(this.muzzle);
    this.muzzle.position.set(0.1, -0.1, -1);
    this.models.rifle = assets.rifle ? this.makeFpsRifle() : this.viewGun(buildGuardRifle(), 1);
    this.models.pistol = this.viewGun(buildPistol(), 1.35);
    this.models.smg = this.viewGun(buildSmg(), 1.05);
    this.models.shotgun = this.viewGun(buildShotgun(), 1.0);
    for (const m of Object.values(this.models)) this.view.add(m);
    this.flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.18), new THREE.MeshBasicMaterial({ color: 0xffd080, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.flashMesh.visible = false; this.view.add(this.flashMesh);
    this.preview = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffe080 })); this.preview.visible = false; this.preview.frustumCulled = false; scene.add(this.preview);
    const ids = ['weapon', 'ammo', 'nades', 'hit', 'binos', 'reload', 'slots', 'cross']; this.hudEls = Object.fromEntries(ids.map(i => [i, document.getElementById(i)!]));
    this.equip(0, true);
  }

  /** Wrap a profile-built gun (see gunModels.ts) as a first-person view model. */
  private viewGun(model: THREE.Group, scale: number) {
    const g = new THREE.Group(); model.scale.setScalar(scale); g.add(model);
    g.userData.muzzleZ = -(model.userData.muzzleU as number) * scale; g.position.set(0.2, -0.2, -0.45);
    return g;
  }
  /** CC0 first-person rifle + hands model (OpenGameArt). Falls back to the primitive gun if the file is missing. */
  private rifleMixer?: THREE.AnimationMixer; private rifleFire?: THREE.AnimationAction;
  private makeFpsRifle() {
    const holder = new THREE.Group(), model = assets.rifle!.scene, box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3());
    const k = 0.9 / size.z; model.scale.setScalar(k); model.position.set(-(box.min.x + size.x / 2) * k, -box.max.y * k + 0.02, -box.min.z * k * 0 + (-box.max.z * k) + 0.1);
    model.traverse(o => { (o as THREE.Mesh).frustumCulled = false; });
    holder.add(model); holder.userData.muzzleZ = -0.82; holder.position.set(0.2, -0.2, -0.45);
    const clip = assets.rifle!.animations.find(a => a.name === 'fire'); if (clip) { this.rifleMixer = new THREE.AnimationMixer(model); this.rifleFire = this.rifleMixer.clipAction(clip); this.rifleFire.setLoop(THREE.LoopOnce, 1); this.rifleFire.clampWhenFinished = false; }
    return holder;
  }
  private get w() { return this.order[this.cur]; }
  private get a() { return this.ammo[this.w.id]; }
  private equip(i: number, instant = false) {
    if (!this.owned.has(this.order[i].id)) return;
    this.cur = i; this.reloading = 0; this.switchT = instant ? 0 : 0.35;
    for (const [id, m] of Object.entries(this.models)) m.visible = id === this.w.id;
  }

  /** Pickup API used by crates and drops. */
  giveWeapon(id: string, rounds: number, equip = true) {
    const def = this.order.find(w => w.id === id)!;
    if (!this.owned.has(id)) { this.owned.add(id); this.ammo[id].mag = def.mag; if (equip) this.equip(this.order.indexOf(def)); }
    this.ammo[id].reserve += rounds;
  }
  giveAmmo(id: string, rounds: number) { if (this.owned.has(id)) this.ammo[id].reserve += rounds; }
  /** ammo for whatever is in hand (enemy drops) */
  giveAmmoCurrent(rounds: number) { this.ammo[this.w.id].reserve += rounds; }
  has(id: string) { return this.owned.has(id); }
  /** Next owned weapon (touch controls have no number keys). */
  cycleWeapon(dir = 1) {
    if (this.owned.size < 2) { this.notify('Only the pistol so far: open army crates or take a rifle from a downed guard'); return; }
    const n = this.order.length; for (let k = 1; k <= n; k++) { const i = (((this.cur + dir * k) % n) + n) % n; if (this.owned.has(this.order[i].id)) { if (i !== this.cur) this.equip(i); return; } }
  }
  private notify(msg: string) { const t = document.getElementById('toast')!; t.textContent = msg; t.style.opacity = '1'; clearTimeout(this.notifyT); this.notifyT = setTimeout(() => (t.style.opacity = '0'), 2500); }
  private notifyT?: ReturnType<typeof setTimeout>;
  get currentId() { return this.w.id; }
  private startReload() {
    if (this.reloading > 0 || this.a.mag === this.w.mag || this.a.reserve <= 0) return;
    this.reloading = this.w.reloadTime; audio.reload('out'); setTimeout(() => audio.reload('in'), this.w.reloadTime * 700);
  }
  private currentSpread(input: Input) {
    let s = this.w.spread;
    if (this.player.sprinting) s *= 3; else if (this.player.moving) s *= 1.8;
    if (this.player.stance === 'crouch') s *= 0.7; else if (this.player.stance === 'prone') s *= 0.45;
    return s * (1 + (this.ads > 0.5 ? this.w.adsSpread - 1 : 0)) + this.kick * 0.5;
  }

  private fire(input: Input) {
    const w = this.w, a = this.a;
    this.cooldown = 60 / w.rpm;
    if (a.mag <= 0) { audio.empty(); return; }
    a.mag--; this.shots++;
    w.id === 'pistol' ? audio.pistolSuppressed() : audio.rifle(w.sound);
    emitNoise(this.player.pos, w.noise);
    const sp = this.currentSpread(input), origin = this.camera.position;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    for (let i = 0; i < (w.pellets ?? 1); i++) {
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const r = Math.sqrt(Math.random()) * sp, th = Math.random() * Math.PI * 2;
      dir.addScaledVector(right, Math.cos(th) * r).addScaledVector(up, Math.sin(th) * r).normalize();
      const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(origin, dir), w.range, true, undefined, undefined, this.player.col);
      if (!hit) continue;
      const pt = origin.clone().addScaledVector(dir, hit.timeOfImpact), n = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
      const d = this.dummies.get(hit.collider.handle);
      if (d) { d.takeHit(w.damage, pt.y > d.mesh.position.y + 1.5); if (i === 0) this.hits++; this.hitMarkerT = 0.15; audio.hit(); this.fx.sparks(pt, n, 2); }
      else { this.fx.sparks(pt, n, 3); this.fx.hole(pt, n); if (i === 0) audio.impact(); }
    }
    // recoil: pitch kick plus a little yaw wobble; recovers over time
    const k = w.recoil * (this.ads > 0.5 ? 0.7 : 1) * (this.player.stance === 'stand' ? 1 : 0.8);
    this.player.pitch += k; this.player.yaw += (Math.random() - 0.5) * k * 0.6; this.kick = Math.min(0.06, this.kick + k);
    this.flashT = 0.045; this.viewKick = 0.05; if (w.id === 'rifle' && this.rifleFire) this.rifleFire.reset().play();
  }
  private viewKick = 0;

  private throwGrenade() {
    const dir = new THREE.Vector3(0, 0.25, -1).applyQuaternion(this.camera.quaternion).normalize();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshStandardMaterial({ color: 0x2d3a22 })); this.scene.add(mesh);
    this.grenadeList.push({ p: this.camera.position.clone().addScaledVector(dir, 0.5), v: dir.multiplyScalar(THROW_SPEED).add(new THREE.Vector3(0, 2, 0).multiplyScalar(0.3)), t: 2.5, mesh });
    this.grenades--; audio.pin();
  }
  private explode(g: Grenade) {
    audio.explosion(); emitNoise(g.p, 90);
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9 }));
    m.position.copy(g.p); m.userData.t = 0; this.scene.add(m); this.blast.push(m);
    const l = new THREE.PointLight(0xffa050, 60, 40); l.position.copy(g.p); m.add(l);
    this.fx.sparks(g.p, new THREE.Vector3(0, 1, 0), 40);
    for (const d of new Set(this.dummies.values())) {
      const dist = d.mesh.position.distanceTo(g.p);
      if (dist < 9) d.takeHit(150 * (1 - dist / 9), false);
    }
    const pd = this.player.pos.distanceTo(g.p); if (pd < 9) this.player.hurt?.(60 * (1 - pd / 9), g.p.clone()); if (pd < 14) this.onBlast?.(1 - pd / 14);
    this.scene.remove(g.mesh);
  }

  update(dt: number, input: Input) {
    this.cooldown -= dt; this.switchT -= dt; this.kick = Math.max(0, this.kick - dt * 0.08);
    // pitch recovery after kick
    // binoculars toggle
    if (input.hit('KeyB')) { this.binoculars = !this.binoculars; audio.zoom(); this.aimingGrenade = false; }
    const want = this.binoculars ? 0 : (input.mouseDown(2) && !this.player.sprinting && this.reloading <= 0 && !this.aimingGrenade ? 1 : 0);
    this.ads += (want - this.ads) * Math.min(1, dt * 12);
    this.breathCd = Math.max(0, this.breathCd - dt);
    const wantHold = this.ads > 0.5 && input.down('ShiftLeft') && !this.player.moving && this.breathCd <= 0;
    if (wantHold) { this.holdT += dt; if (this.holdT > 4) { this.holdT = 0; this.breathCd = 2.5; this.gasp = true; } }
    else if (this.holdT > 0) { if (this.holdT > 1.5) this.gasp = true; this.holdT = 0; this.breathCd = 0.6; }
    this.holdingBreath = wantHold && this.holdT > 0;
    // aim drift while aiming down sights: two slow sines, by stance, worse when out of breath, nearly still while holding breath
    {
      const t = performance.now() / 1000, st = this.player.stance === 'prone' ? 0.3 : this.player.stance === 'crouch' ? 0.6 : 1;
      const amp = 0.0042 * st * (1 + (1 - this.player.stamina) * 2.5) * (this.holdingBreath ? 0.12 : this.breathCd > 1 ? 1.8 : 1) * this.ads;
      const dx = amp * (Math.sin(t * 0.83) * 0.7 + Math.sin(t * 1.9 + 1.3) * 0.3), dy = amp * (Math.cos(t * 0.71) * 0.6 + Math.sin(t * 2.3) * 0.4);
      this.player.yaw += dx - this.driftX; this.player.pitch += dy - this.driftY; this.driftX = dx; this.driftY = dy;
    }

    const canShoot = !this.binoculars && !this.aimingGrenade && this.reloading <= 0 && this.switchT <= 0 && !this.player.sprinting;
    if (!this.binoculars) {
      for (let i = 0; i < this.order.length; i++) if ((input.hit('Digit' + (i + 1)) || input.hit('Numpad' + (i + 1))) && this.cur !== i) {
        if (this.owned.has(this.order[i].id)) this.equip(i); else this.notify(`No ${this.order[i].name.toLowerCase()} yet: open army crates or take a rifle from a downed guard`);
      }
      if (input.wheel) { this.cycleWeapon(input.wheel > 0 ? 1 : -1); }
      if (input.hit('KeyR')) this.startReload();
      if (input.hit('KeyG') && this.grenades > 0) this.aimingGrenade = true;
    }
    if (this.reloading > 0) { this.reloading -= dt; if (this.reloading <= 0) { const need = this.w.mag - this.a.mag, take = Math.min(need, this.a.reserve); this.a.mag += take; this.a.reserve -= take; audio.reload('bolt'); } }
    if (canShoot && this.cooldown <= 0 && (this.w.auto ? input.mouseDown(0) : input.mouseHit(0))) { if (this.a.mag <= 0 && this.a.reserve > 0) this.startReload(); else if (this.a.mag <= 0) { this.cooldown = 0.3; audio.empty(); } else this.fire(input); }

    // grenade aim + arc preview, throw on release
    if (this.aimingGrenade) {
      const dir = new THREE.Vector3(0, 0.25, -1).applyQuaternion(this.camera.quaternion).normalize();
      const p = this.camera.position.clone().addScaledVector(dir, 0.5), v = dir.multiplyScalar(THROW_SPEED).add(new THREE.Vector3(0, 0.6, 0));
      const pts = [p.clone()]; for (let i = 0; i < 60; i++) { stepGrenade(this.world, p, v, 1 / 30); pts.push(p.clone()); }
      this.preview.geometry.setFromPoints(pts); this.preview.visible = true;
      if (!input.down('KeyG')) { this.aimingGrenade = false; this.preview.visible = false; this.throwGrenade(); }
    } else this.preview.visible = false;
    for (let i = this.grenadeList.length - 1; i >= 0; i--) {
      const g = this.grenadeList[i]; g.t -= dt;
      stepGrenade(this.world, g.p, g.v, dt, () => { audio.bounce(); emitNoise(g.p, 15); }); g.mesh.position.copy(g.p);
      if (g.t <= 0) { this.explode(g); this.grenadeList.splice(i, 1); }
    }
    for (let i = this.blast.length - 1; i >= 0; i--) {
      const m = this.blast[i]; m.userData.t += dt; const t = m.userData.t; m.scale.setScalar(1 + t * 14); (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 - t * 2.5);
      const l = m.children[0] as THREE.PointLight; if (l) l.intensity = Math.max(0, 60 - t * 150);
      if (t > 0.4) { this.scene.remove(m); this.blast.splice(i, 1); }
    }

    // camera zoom + sensitivity
    const fov = this.binoculars ? 14 : THREE.MathUtils.lerp(this.baseFov, this.w.adsFov, this.ads);
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 14); this.camera.updateProjectionMatrix(); }
    this.player.sens = this.binoculars ? 0.15 : THREE.MathUtils.lerp(1, this.w.adsSens, this.ads);

    // view model pose
    this.viewKick = Math.max(0, this.viewKick - dt * 0.6);
    const m = this.models[this.w.id], hip = new THREE.Vector3(0.2, -0.2, -0.45), aim = new THREE.Vector3(0, this.w.id === 'rifle' ? -0.125 : -0.14, -0.4);
    m.position.lerpVectors(hip, aim, this.ads); m.position.z += this.viewKick;
    const swap = Math.max(0, this.switchT) / 0.35, rl = this.reloading > 0 ? Math.sin(Math.min(1, (1 - this.reloading / this.w.reloadTime)) * Math.PI) : 0;
    m.position.y -= swap * 0.25 + rl * 0.2; m.rotation.x = this.viewKick * 2 + rl * 0.6; m.rotation.z = rl * 0.3;
    // inertia: the gun lags behind fast turns; bob follows the stride (much less when aiming)
    const k = Math.min(1, dt * 9), clamp = (v: number) => Math.max(-0.05, Math.min(0.05, v));
    this.swayX += (clamp(-input.dx * 0.0008) - this.swayX) * k; this.swayY += (clamp(input.dy * 0.0008) - this.swayY) * k;
    const moving = this.player.moving && !this.player.climbing; if (moving) this.bobT += dt * (this.player.sprinting ? 12.5 : this.player.stance === 'stand' ? 8.5 : 6);
    const bamp = (moving ? (this.player.sprinting ? 0.022 : 0.01) : 0.0025) * (1 - this.ads * 0.85), still = 1 - this.ads * 0.7;
    m.position.x += this.swayX * still + Math.cos(this.bobT) * bamp; m.position.y += this.swayY * still - Math.abs(Math.sin(this.bobT)) * bamp * 0.8 + (moving ? 0 : Math.sin(performance.now() / 900) * 0.002);
    m.rotation.y = this.swayX * 1.6 * still; m.rotation.z += -this.swayX * 2.2 * still + Math.cos(this.bobT) * bamp * 1.5;
    this.view.visible = !this.binoculars;
    this.flashMesh.visible = this.flashT > 0; this.flashT -= dt;
    this.flashMesh.position.set(m.position.x, m.position.y, m.position.z + m.userData.muzzleZ); this.flashMesh.rotation.z = Math.random() * 6;
    this.muzzle.intensity = this.flashT > 0 ? 6 : 0; this.muzzle.position.copy(this.flashMesh.position);
    this.rifleMixer?.update(dt);
    this.fx.update(dt);

    // HUD (cached writes: only touches the DOM when something changed)
    this.spreadNow = this.binoculars ? 0 : this.currentSpread(input);
    setText(this.hudEls.weapon, this.w.name);
    setHTML(this.hudEls.ammo, `${this.a.mag}<small> / ${this.a.reserve}</small>`); this.hudEls.ammo.classList.toggle('empty', this.a.mag === 0);
    setHTML(this.hudEls.slots, this.order.map((x, i) => `<span class="${i === this.cur ? 'cur' : this.owned.has(x.id) ? 'own' : ''}">${i + 1}</span>`).join(''));
    setText(this.hudEls.nades, `GRENADES ${this.grenades}`);
    this.hitMarkerT -= dt; setStyle(this.hudEls.hit, 'opacity', this.hitMarkerT > 0 ? '1' : '0');
    setStyle(this.hudEls.binos, 'display', this.binoculars ? 'block' : 'none');
    setStyle(this.hudEls.reload, 'display', this.reloading > 0 ? 'block' : 'none');
    setStyle(this.hudEls.cross, 'opacity', this.ads > 0.5 || this.binoculars || this.aimingGrenade ? '0' : '1');
  }
}
