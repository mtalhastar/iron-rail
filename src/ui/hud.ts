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

export class Hud {
  private strip = document.querySelector('#compass .strip') as HTMLElement;
  private ticks = [...document.querySelectorAll('#cross i')] as HTMLElement[];
  private hp = document.getElementById('hpnum')!; private hpBar = document.getElementById('health')!; private hpFill = document.querySelector('#health i') as HTMLElement;
  private stance = document.getElementById('stance')!;
  private visTxt = document.getElementById('vistxt')!; private visFill = document.querySelector('#visbar i') as HTMLElement;
  private arcs: { el: HTMLElement; from: { x: number; z: number }; t: number }[] = [];
  private readonly PX = 2; // compass pixels per degree
  constructor() {
    // three copies of 0..345 so the strip can scroll seamlessly
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    let html = '';
    for (let k = -1; k <= 1; k++) for (let d = 0; d < 360; d += 15) { const n = names[d]; html += `<span class="${n && n.length === 1 ? 'c' : ''}" style="left:${(d + k * 360) * this.PX}px">${n ?? '·'}</span>`; }
    this.strip.innerHTML = html;
  }
  /** Someone hit the player from `from`: a red arc that keeps pointing at them while it fades. */
  damage(from: { x: number; z: number }) {
    let a = this.arcs.find(x => x.t <= 0); if (!a) { if (this.arcs.length >= 4) a = this.arcs[0]; else { const el = document.createElement('div'); el.className = 'arc'; document.getElementById('dmgarcs')!.appendChild(el); a = { el, from: { x: 0, z: 0 }, t: 0 }; this.arcs.push(a); } }
    a.from = { x: from.x, z: from.z }; a.t = 1.4;
  }
  /** vis: 0 (hidden) .. 1 (fully exposed); px/pz: player position for the damage arcs */
  update2(dt: number, vis: number, px: number, pz: number, yaw: number) {
    setStyle(this.visFill, 'width', `${Math.round(vis * 100)}%`);
    const lvl = vis < 0.3 ? 0 : vis < 0.6 ? 1 : 2;
    setStyle(this.visFill, 'background', ['#5dd66a', '#ffc24a', '#ff4a3d'][lvl]); setText(this.visTxt, ['HIDDEN', 'PARTIAL', 'EXPOSED'][lvl]); setStyle(this.visTxt, 'color', ['#5dd66a', '#ffc24a', '#ff4a3d'][lvl]);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    for (const a of this.arcs) {
      if (a.t <= 0) { setStyle(a.el, 'opacity', '0'); continue; } a.t -= dt;
      const dx = a.from.x - px, dz = a.from.z - pz, ang = Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * fx + dz * fz);
      setStyle(a.el, 'transform', `rotate(${ang.toFixed(3)}rad)`); setStyle(a.el, 'opacity', Math.min(1, a.t).toFixed(2));
    }
  }
  /** yaw: player yaw (radians, 0 = looking toward -Z = north on the map). spread: weapon spread in radians. */
  update(yaw: number, spread: number, health: number, stance: string, sprinting: boolean) {
    const deg = ((-yaw * 180) / Math.PI % 360 + 360) % 360;
    setStyle(this.strip, 'transform', `translateX(${(180 - deg * this.PX).toFixed(1)}px)`);
    const gap = Math.round(5 + Math.min(40, spread * 900));
    const pos = [`translateY(${-gap - 8}px)`, `translateY(${gap}px)`, `translateX(${-gap - 8}px)`, `translateX(${gap}px)`];
    this.ticks.forEach((t, i) => setStyle(t, 'transform', pos[i]));
    setText(this.hp, String(Math.ceil(health)));
    setStyle(this.hpFill, 'width', `${Math.max(0, health)}%`);
    this.hpBar.classList.toggle('low', health < 35);
    setHTML(this.stance, `<b>${stance}</b>${sprinting ? ' · sprinting' : ''}`);
  }
}
