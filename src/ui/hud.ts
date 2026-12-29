import * as THREE from 'three';
import type { LevelDef, SearchlightRig } from '../world/levelBuilder';
import type { Player } from '../player/player';
import type { AIDirector } from '../ai/director';
import type { Mission } from '../mission/mission';
import type { NoiseEvent } from '../core/noise';

/**
 * HUD pieces that update every frame. Everything writes to the DOM only when the value changed,
 * so a steady frame costs no style recalculation.
 */
const cache = new WeakMap<HTMLElement, string>();
export function setText(el: HTMLElement, v: string) { if (cache.get(el) !== v) { cache.set(el, v); el.textContent = v; } }
export function setHTML(el: HTMLElement, v: string) { if (cache.get(el) !== v) { cache.set(el, v); el.innerHTML = v; } }
const styleCache = new WeakMap<HTMLElement, Record<string, string>>();
export function setStyle(el: HTMLElement, k: string, v: string) {
  let c = styleCache.get(el); if (!c) styleCache.set(el, (c = {}));
  if (c[k] !== v) { c[k] = v; el.style.setProperty(k, v); }
}

export type FeedTone = 'info' | 'good' | 'warn' | 'danger';
const VIS_COLS = ['#5dd66a', '#ffc24a', '#ff4a3d'];
const VIS_LABELS = ['HIDDEN', 'PARTIAL', 'EXPOSED'];

export class Hud {
  private strip = document.querySelector('#compass .strip') as HTMLElement;
  private ticks = [...document.querySelectorAll('#cross i')] as HTMLElement[];
  private hp = document.getElementById('hpnum')!;
  private hpBar = document.getElementById('health')!;
  private hpFill = document.querySelector('#health i') as HTMLElement;
  private stance = document.getElementById('stance')!;
  private visTxt = document.getElementById('vistxt')!;
  private visFill = document.querySelector('#visbar i') as HTMLElement;
  private stamBar = document.getElementById('stambar')!;
  private stamFill = document.querySelector('#stambar i') as HTMLElement;
  private medsEl = document.getElementById('meds')!;
  private breathEl = document.getElementById('breath')!;
  private healPulseEl = document.getElementById('healPulse')!;
  private healPulseT = 0;

  private arcs: { el: HTMLElement; from: { x: number; z: number }; t: number }[] = [];
  private feedEls: { el: HTMLElement; t: number }[] = [];
  private tagPool: HTMLElement[] = [];
  private tagProj = new THREE.Vector3();
  private lastGap = -1;

  // Tactical radar state (static yard pre-rendered once onto an offscreen canvas)
  enabled = localStorage.ironRailRadar !== 'off';
  private radarWrap = document.getElementById('radarWrap')!;
  private radar = document.getElementById('radar') as HTMLCanvasElement;
  private rCtx = this.radar.getContext('2d')!;
  private rBase: HTMLCanvasElement | null = null;
  private rBounds = { minX: -125, maxX: 125, minZ: -90, maxZ: 90, w: 250, h: 180 };
  private rAcc = 0;
  private readonly RSIZE = 512;
  private readonly PX = 2; // compass pixels per degree

  constructor() {
    // three copies of 0..345 so the strip can scroll seamlessly
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    let html = '';
    for (let k = -1; k <= 1; k++) for (let d = 0; d < 360; d += 15) {
      const n = names[d];
      html += `<span class="${n && n.length === 1 ? 'c' : ''}" style="left:${(d + k * 360) * this.PX}px">${n ?? '·'}</span>`;
    }
    this.strip.innerHTML = html;

    // pre-allocate 4 killfeed slots
    const kfRoot = document.getElementById('killfeed')!;
    for (let i = 0; i < 4; i++) {
      const el = document.createElement('div'); el.className = 'kf';
      kfRoot.appendChild(el); this.feedEls.push({ el, t: 0 });
    }
    // pre-allocate 24 3D recon tag elements
    const tagsRoot = document.getElementById('tags')!;
    for (let i = 0; i < 24; i++) {
      const el = document.createElement('div'); el.className = 'tag';
      el.innerHTML = '<i></i><span></span>';
      tagsRoot.appendChild(el); this.tagPool.push(el);
    }
    this.radarWrap.classList.toggle('off', !this.enabled);
  }

  setRadar(on: boolean) {
    this.enabled = on;
    localStorage.ironRailRadar = on ? 'on' : 'off';
    this.radarWrap.classList.toggle('off', !on);
  }

  /** Pre-render the static freight yard once into an offscreen canvas for fast rotated radar crops. */
  initRadar(level: LevelDef) {
    const b = level.bounds, w = b.maxX - b.minX + 60, h = b.maxZ - b.minZ + 60;
    this.rBounds = { minX: b.minX - 30, maxX: b.maxX + 30, minZ: b.minZ - 30, maxZ: b.maxZ + 30, w, h };
    const cv = document.createElement('canvas'); cv.width = this.RSIZE; cv.height = this.RSIZE;
    const g = cv.getContext('2d')!;
    const sx = this.RSIZE / w, sz = this.RSIZE / h;
    const X = (x: number) => (x - this.rBounds.minX) * sx;
    const Z = (z: number) => (z - this.rBounds.minZ) * sz;

    g.fillStyle = '#0e1712'; g.fillRect(0, 0, this.RSIZE, this.RSIZE);
    g.fillStyle = '#1f221d'; g.fillRect(X(-100), Z(-70), 200 * sx, 140 * sz);
    g.fillStyle = '#0c1f2b'; g.fillRect(X(this.rBounds.minX), Z(70), w * sx, (this.rBounds.maxZ - 70) * sz);
    for (const t of level.ground) {
      if (t.tex === 'asphalt') { g.fillStyle = '#2d3035'; g.fillRect(X(t.x - t.w / 2), Z(t.z - t.d / 2), t.w * sx, t.d * sz); }
    }
    g.strokeStyle = '#6c5a38'; g.lineWidth = 2;
    for (const r of level.rails) { g.beginPath(); g.moveTo(X(r.x1), Z(r.z)); g.lineTo(X(r.x2), Z(r.z)); g.stroke(); }
    g.strokeStyle = '#6f8088'; g.lineWidth = 1.4;
    for (const f of level.fences) { g.beginPath(); g.moveTo(X(f.x1), Z(f.z1)); g.lineTo(X(f.x2), Z(f.z2)); g.stroke(); }
    for (const p of level.props) {
      if (p.t === 'container') { g.fillStyle = '#66504a'; g.fillRect(X(p.x - 3), Z(p.z - 1.2), 6 * sx, 2.4 * sz); }
      else if (p.t === 'tank') { g.fillStyle = '#5e5e58'; g.beginPath(); g.arc(X(p.x), Z(p.z), (p.w ?? 4) * sx, 0, 6.283); g.fill(); }
    }
    for (const bd of level.buildings) {
      g.fillStyle = '#484f4a'; g.fillRect(X(bd.x - bd.w / 2), Z(bd.z - bd.d / 2), bd.w * sx, bd.d * sz);
      g.strokeStyle = '#9aa8a0'; g.lineWidth = 1; g.strokeRect(X(bd.x - bd.w / 2), Z(bd.z - bd.d / 2), bd.w * sx, bd.d * sz);
    }
    for (const t of level.towers) { g.fillStyle = '#cc9'; g.fillRect(X(t.x) - 3, Z(t.z) - 3, 6, 6); }
    this.rBase = cv;
  }

  /** Push a compact event pill into the top-right tactical feed. */
  feed(text: string, tone: FeedTone = 'info') {
    // shift older entries down by reusing slots
    let slot = this.feedEls.find(x => x.t <= 0) ?? this.feedEls.reduce((a, b) => (a.t < b.t ? a : b));
    slot.t = 3.2;
    slot.el.textContent = text;
    slot.el.className = `kf ${tone} show`;
  }

  pulseHeal() { this.healPulseT = 0.65; }

  reset() {
    for (const a of this.arcs) { a.t = 0; setStyle(a.el, 'opacity', '0'); }
    for (const f of this.feedEls) { f.t = 0; f.el.className = 'kf'; }
    for (const t of this.tagPool) setStyle(t, 'display', 'none');
    this.healPulseT = 0; setStyle(this.healPulseEl, 'opacity', '0');
  }

  /** Someone hit the player from `from`: a red arc that keeps pointing at them while it fades. */
  damage(from: { x: number; z: number }) {
    let a = this.arcs.find(x => x.t <= 0);
    if (!a) {
      if (this.arcs.length >= 4) a = this.arcs[0];
      else {
        const el = document.createElement('div'); el.className = 'arc';
        document.getElementById('dmgarcs')!.appendChild(el);
        a = { el, from: { x: 0, z: 0 }, t: 0 }; this.arcs.push(a);
      }
    }
    a.from.x = from.x; a.from.z = from.z; a.t = 1.4;
  }

  /** vis: 0 (hidden) .. 1 (fully exposed); px/pz: player position for the damage arcs */
  update2(dt: number, vis: number, px: number, pz: number, yaw: number, inSpot = false) {
    setStyle(this.visFill, 'width', `${Math.round(vis * 100)}%`);
    const lvl = inSpot ? 2 : vis < 0.3 ? 0 : vis < 0.6 ? 1 : 2;
    const col = VIS_COLS[lvl];
    setStyle(this.visFill, 'background', col);
    setText(this.visTxt, inSpot ? 'EXPOSED · SPOTLIGHT' : VIS_LABELS[lvl]);
    setStyle(this.visTxt, 'color', col);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    for (const a of this.arcs) {
      if (a.t <= 0) { setStyle(a.el, 'opacity', '0'); continue; }
      a.t -= dt;
      const dx = a.from.x - px, dz = a.from.z - pz, ang = Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * fx + dz * fz);
      setStyle(a.el, 'transform', `rotate(${ang.toFixed(3)}rad)`);
      setStyle(a.el, 'opacity', Math.min(1, a.t).toFixed(2));
    }
    // killfeed fade
    for (const f of this.feedEls) {
      if (f.t <= 0) continue;
      f.t -= dt;
      if (f.t <= 0) f.el.className = 'kf';
    }
    // green medkit pulse
    if (this.healPulseT > 0) {
      this.healPulseT = Math.max(0, this.healPulseT - dt);
      setStyle(this.healPulseEl, 'opacity', (this.healPulseT / 0.65).toFixed(2));
    } else setStyle(this.healPulseEl, 'opacity', '0');
  }

  /** Update stamina bar, medkit counter/channel, and hold-breath badge. */
  updateVitals(stamina: number, winded: boolean, medkits: number, healing: number, holdingBreath: boolean) {
    setStyle(this.stamFill, 'width', `${Math.round(Math.max(0, Math.min(1, stamina)) * 100)}%`);
    this.stamBar.classList.toggle('winded', winded);
    this.medsEl.classList.toggle('empty', medkits <= 0 && healing <= 0);
    setHTML(this.medsEl, healing > 0 ? '<span>MEDKIT</span><span>HEALING…</span>' : `<span>MEDKIT</span><span>${medkits} [H]</span>`);
    setStyle(this.breathEl, 'opacity', holdingBreath ? '1' : '0');
  }

  /** yaw: player yaw (radians, 0 = looking toward -Z = north on the map). spread: weapon spread in radians. */
  update(yaw: number, spread: number, health: number, stance: string, sprinting: boolean) {
    const deg = ((-yaw * 180) / Math.PI % 360 + 360) % 360;
    setStyle(this.strip, 'transform', `translateX(${(180 - deg * this.PX).toFixed(1)}px)`);
    const gap = Math.round(5 + Math.min(40, spread * 900));
    if (gap !== this.lastGap) {
      this.lastGap = gap;
      setStyle(this.ticks[0], 'transform', `translateY(${-gap - 8}px)`);
      setStyle(this.ticks[1], 'transform', `translateY(${gap}px)`);
      setStyle(this.ticks[2], 'transform', `translateX(${-gap - 8}px)`);
      setStyle(this.ticks[3], 'transform', `translateX(${gap}px)`);
    }
    setText(this.hp, String(Math.ceil(health)));
    setStyle(this.hpFill, 'width', `${Math.max(0, health)}%`);
    this.hpBar.classList.toggle('low', health < 35);
    setHTML(this.stance, `<b>${stance}</b>${sprinting ? ' · sprinting' : ''}`);
  }

  private placeTag(idx: number, camera: THREE.PerspectiveCamera, playerPos: THREE.Vector3, W: number, H: number, wx: number, wy: number, wz: number, cls: string, label: string): number {
    if (idx >= this.tagPool.length) return idx;
    const v = this.tagProj;
    v.set(wx, wy, wz);
    const dist = Math.round(v.distanceTo(playerPos));
    v.project(camera);
    if (v.z > 1 || v.z < -1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.05) return idx;
    const sx = (v.x * 0.5 + 0.5) * W, sy = (-v.y * 0.5 + 0.5) * H;
    const el = this.tagPool[idx];
    if (el.className !== cls) el.className = cls;
    setStyle(el, 'display', 'flex');
    setStyle(el, 'transform', `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0)`);
    const sp = el.lastElementChild as HTMLElement;
    setText(sp, `${label}${dist}m`);
    return idx + 1;
  }

  /** Project 3D recon diamonds above tagged guards and active tagged cameras (zero per-frame allocations). */
  updateTags(camera: THREE.PerspectiveCamera, ai: AIDirector, playerPos: THREE.Vector3) {
    const W = innerWidth, H = innerHeight;
    let idx = 0;
    for (let i = 0; i < ai.guards.length; i++) {
      const g = ai.guards[i];
      if (g.dead || !g.tagged) continue;
      const cls = g.state === 'combat' ? 'tag combat' : g.role === 'officer' ? 'tag officer' : 'tag';
      idx = this.placeTag(idx, camera, playerPos, W, H, g.pos.x, g.pos.y + 2.3, g.pos.z, cls, g.role === 'sniper' ? 'S·' : g.role === 'officer' ? 'O·' : '');
    }
    for (let i = 0; i < ai.cameras.length; i++) {
      const c = ai.cameras[i];
      if (c.disabled || !c.tagged) continue;
      idx = this.placeTag(idx, camera, playerPos, W, H, c.x, c.y + 0.65, c.z, 'tag cam', 'C·');
    }
    for (let i = idx; i < this.tagPool.length; i++) setStyle(this.tagPool[i], 'display', 'none');
  }

  /** Circular north-up tactical radar throttled to 20 Hz. */
  updateRadar(dt: number, player: Player, ai: AIDirector, mission: Mission, searchlights: SearchlightRig[], noises: NoiseEvent[]) {
    if (!this.enabled || !this.rBase) return;
    this.rAcc += dt;
    if (this.rAcc < 0.05) return;
    this.rAcc = 0;

    const g = this.rCtx, sz = 140, half = sz / 2, range = 62; // metres radius visible
    const scale = half / range;
    const px = player.pos.x, pz = player.pos.z;
    const rb = this.rBounds;

    g.clearRect(0, 0, sz, sz);
    g.save();
    g.beginPath(); g.arc(half, half, half - 1, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#09110c'; g.fillRect(0, 0, sz, sz);

    // Draw pre-baked yard cropped around the player in a single drawImage
    const baseSX = this.RSIZE / rb.w, baseSZ = this.RSIZE / rb.h;
    const srcX = (px - range - rb.minX) * baseSX;
    const srcY = (pz - range - rb.minZ) * baseSZ;
    const srcW = range * 2 * baseSX;
    const srcH = range * 2 * baseSZ;
    g.drawImage(this.rBase, srcX, srcY, srcW, srcH, 0, 0, sz, sz);

    // subtle range rings
    g.strokeStyle = 'rgba(93,214,106,0.16)'; g.lineWidth = 1;
    g.beginPath(); g.arc(half, half, half * 0.5, 0, Math.PI * 2); g.stroke();

    const mx = (wx: number) => half + (wx - px) * scale;
    const my = (wz: number) => half + (wz - pz) * scale;

    // sweeping searchlight pools
    for (let i = 0; i < searchlights.length; i++) {
      const s = searchlights[i].light.target.position;
      g.fillStyle = 'rgba(255,240,180,0.22)';
      g.beginPath(); g.arc(mx(s.x), my(s.z), 8.5 * scale, 0, Math.PI * 2); g.fill();
    }

    // recent noise ripples
    const now = performance.now();
    for (let i = noises.length - 1; i >= 0; i--) {
      const n = noises[i], age = (now - n.time) / 1000;
      if (age > 1.4) break;
      const a = 1 - age / 1.4;
      g.strokeStyle = `rgba(255,210,120,${(a * 0.55).toFixed(2)})`;
      g.lineWidth = 1;
      g.beginPath(); g.arc(mx(n.pos.x), my(n.pos.z), Math.max(2, n.radius * age * 0.45 * scale), 0, Math.PI * 2); g.stroke();
    }

    // active objectives
    for (let i = 0; i < mission.objectives.length; i++) {
      const o = mission.objectives[i]; if (o.done) continue;
      const ox = mx(o.pos.x), oy = my(o.pos.z);
      const dx = ox - half, dy = oy - half, d = Math.hypot(dx, dy);
      const lim = half - 7;
      const rx = d > lim ? half + (dx / d) * lim : ox;
      const ry = d > lim ? half + (dy / d) * lim : oy;
      g.fillStyle = o.color;
      g.beginPath(); g.moveTo(rx, ry - 4.5); g.lineTo(rx + 4.5, ry); g.lineTo(rx, ry + 4.5); g.lineTo(rx - 4.5, ry); g.closePath(); g.fill();
    }

    // cameras (show when tagged or within 28 m)
    for (let i = 0; i < ai.cameras.length; i++) {
      const c = ai.cameras[i]; if (c.disabled) continue;
      const d = Math.hypot(c.x - px, c.z - pz);
      if (!c.tagged && d > 28) continue;
      const cx = mx(c.x), cy = my(c.z);
      g.fillStyle = c.awareness > 15 ? 'rgba(255,90,60,0.3)' : 'rgba(74,168,255,0.22)';
      const ang = Math.atan2(-Math.cos(c.yaw), -Math.sin(c.yaw));
      g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, 18 * scale, ang - 0.52, ang + 0.52); g.closePath(); g.fill();
      g.fillStyle = c.awareness > 15 ? '#ff5a4a' : '#4aa8ff';
      g.fillRect(cx - 2.5, cy - 2.5, 5, 5);
    }

    // guards (show when tagged, in combat/suspicious, or close < 24 m)
    for (let i = 0; i < ai.guards.length; i++) {
      const gd = ai.guards[i]; if (gd.dead) continue;
      const d = Math.hypot(gd.pos.x - px, gd.pos.z - pz);
      if (!gd.tagged && gd.state === 'patrol' && d > 24) continue;
      const gx = mx(gd.pos.x), gy = my(gd.pos.z);
      const col = gd.state === 'combat' ? '#ff3a2d' : gd.state === 'suspicious' || gd.state === 'search' ? '#ffc24a' : gd.role === 'officer' ? '#ffd85a' : '#ff6b5a';
      const ang = Math.atan2(-Math.cos(gd.yaw), -Math.sin(gd.yaw));
      g.fillStyle = gd.state === 'combat' ? 'rgba(255,58,45,0.25)' : 'rgba(255,194,74,0.14)';
      g.beginPath(); g.moveTo(gx, gy); g.arc(gx, gy, Math.min(20, gd.range * 0.4) * scale, ang - 0.65, ang + 0.65); g.closePath(); g.fill();
      g.fillStyle = col; g.beginPath(); g.arc(gx, gy, 3, 0, Math.PI * 2); g.fill();
    }

    // player directional chevron
    g.save(); g.translate(half, half); g.rotate(-player.yaw);
    g.fillStyle = '#fff';
    g.beginPath(); g.moveTo(0, -6.5); g.lineTo(4.5, 5); g.lineTo(0, 2.5); g.lineTo(-4.5, 5); g.closePath(); g.fill();
    g.restore();

    g.restore();
  }
}
