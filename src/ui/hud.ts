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
  private readonly PX = 2; // compass pixels per degree
  constructor() {
    // three copies of 0..345 so the strip can scroll seamlessly
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    let html = '';
    for (let k = -1; k <= 1; k++) for (let d = 0; d < 360; d += 15) { const n = names[d]; html += `<span class="${n && n.length === 1 ? 'c' : ''}" style="left:${(d + k * 360) * this.PX}px">${n ?? '·'}</span>`; }
    this.strip.innerHTML = html;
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
