import type { LevelDef } from '../world/levelBuilder';

/** Dev-mode top-down map editor (F2 or ?edit=1). Drag guards, patrol points, cameras, crates, buildings and the spawn,
 *  then Save (downloads the JSON) or Test (stores it locally and reloads with ?local=1). Wheel = zoom, drag empty space = pan. */
export class Editor {
  active = false; private cv = document.createElement('canvas'); private ctx = this.cv.getContext('2d')!; private bar = document.createElement('div');
  private scale = 3.2; private ox = 0; private oy = 0; private drag: null | { kind: 'pan' | 'item'; set: (x: number, z: number) => void; lx: number; ly: number } = null; private info = '';
  constructor(private level: LevelDef, private onClose: () => void) {
    Object.assign(this.cv.style, { position: 'fixed', inset: '0', zIndex: '20', display: 'none', background: '#14181c', cursor: 'crosshair' });
    Object.assign(this.bar.style, { position: 'fixed', top: '10px', left: '10px', zIndex: '21', display: 'none', font: '12px system-ui', color: '#ddd', background: '#000a', padding: '8px 10px', gap: '8px' });
    this.bar.innerHTML = '<b>LEVEL EDITOR</b> &nbsp; <button id="ed-save">Save JSON</button> <button id="ed-test">Test in game</button> <button id="ed-close">Close (F2)</button> <span id="ed-info"></span>';
    document.body.append(this.cv, this.bar);
    this.bar.querySelector('#ed-save')!.addEventListener('click', () => this.save());
    this.bar.querySelector('#ed-test')!.addEventListener('click', () => { localStorage.ironRailLevel = JSON.stringify(this.level); location.search = '?local=1'; });
    this.bar.querySelector('#ed-close')!.addEventListener('click', () => this.toggle());
    this.cv.addEventListener('mousedown', e => this.down(e)); addEventListener('mousemove', e => this.move(e)); addEventListener('mouseup', () => (this.drag = null));
    this.cv.addEventListener('wheel', e => { e.preventDefault(); const f = e.deltaY < 0 ? 1.15 : 1 / 1.15, [wx, wz] = this.toWorld(e.offsetX, e.offsetY); this.scale *= f; this.ox = e.offsetX - wx * this.scale; this.oy = e.offsetY - wz * this.scale; this.draw(); }, { passive: false });
    addEventListener('resize', () => this.draw());
  }
  toggle() { this.active = !this.active; this.cv.style.display = this.bar.style.display = this.active ? 'block' : 'none'; if (this.active) { this.cv.width = innerWidth; this.cv.height = innerHeight; if (!this.ox) { this.ox = innerWidth / 2; this.oy = innerHeight / 2; } this.draw(); } else this.onClose(); }
  private toWorld(px: number, py: number): [number, number] { return [(px - this.ox) / this.scale, (py - this.oy) / this.scale]; }
  private items(): { x: number; z: number; r: number; label: string; set: (x: number, z: number) => void }[] {
    const L = this.level, out: ReturnType<Editor['items']> = [];
    out.push({ x: L.spawn.x, z: L.spawn.z, r: 5, label: 'spawn', set: (x, z) => { L.spawn.x = x; L.spawn.z = z; } });
    L.guards.forEach((g, i) => { out.push({ x: g.x, z: g.z, r: 4, label: `guard ${i + 1} ${g.role ?? ''}`, set: (x, z) => { if (g.route?.length) { const dx = x - g.x, dz = z - g.z; g.route.forEach(p => { p[0] += dx; p[1] += dz; }); } g.x = x; g.z = z; } });
      g.route?.forEach((p, k) => out.push({ x: p[0], z: p[1], r: 3, label: `g${i + 1} point ${k + 1}`, set: (x, z) => { p[0] = x; p[1] = z; } })); });
    L.cameras.forEach((c, i) => out.push({ x: c.x, z: c.z, r: 4, label: `camera ${i + 1}`, set: (x, z) => { c.x = x; c.z = z; } }));
    L.crates.forEach(c => out.push({ x: c.x, z: c.z, r: 3, label: `crate: ${c.label}`, set: (x, z) => { c.x = x; c.z = z; } }));
    L.buildings.forEach(b => out.push({ x: b.x, z: b.z, r: 5, label: `building ${b.id} (moves walls only; props stay)`, set: (x, z) => { b.x = Math.round(x * 2) / 2; b.z = Math.round(z * 2) / 2; } }));
    return out;
  }
  private down(e: MouseEvent) {
    const [wx, wz] = this.toWorld(e.offsetX, e.offsetY), items = this.items(); let hit = null as null | (typeof items)[number], best = 1e9;
    for (const it of items) { const d = Math.hypot(it.x - wx, it.z - wz); if (d < it.r / Math.sqrt(this.scale / 3) + 1.5 && d < best && it.label.indexOf('building') !== 0) { best = d; hit = it; } }
    if (!hit) for (const it of items) if (it.label.startsWith('building') && Math.hypot(it.x - wx, it.z - wz) < 6) hit = it;
    this.drag = hit ? { kind: 'item', set: hit.set, lx: e.clientX, ly: e.clientY } : { kind: 'pan', set: () => {}, lx: e.clientX, ly: e.clientY };
    this.info = hit?.label ?? ''; this.draw();
  }
  private move(e: MouseEvent) {
    if (!this.active || !this.drag) return;
    if (this.drag.kind === 'pan') { this.ox += e.clientX - this.drag.lx; this.oy += e.clientY - this.drag.ly; this.drag.lx = e.clientX; this.drag.ly = e.clientY; }
    else { const [wx, wz] = this.toWorld(e.clientX, e.clientY); this.drag.set(Math.round(wx * 2) / 2, Math.round(wz * 2) / 2); }
    this.draw();
  }
  private save() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(this.level, null, 1)], { type: 'application/json' })); a.download = 'iron-rail.json'; a.click(); }
  private draw() {
    const g = this.ctx, L = this.level, S = this.scale; g.clearRect(0, 0, this.cv.width, this.cv.height); g.save(); g.translate(this.ox, this.oy); g.scale(S, S); g.lineWidth = 1 / S;
    g.fillStyle = '#1d2a1e'; g.fillRect(L.bounds.minX, L.bounds.minZ, L.bounds.maxX - L.bounds.minX, L.bounds.maxZ - L.bounds.minZ);
    g.fillStyle = '#2b2a26'; g.fillRect(-100, -70, 200, 140);
    for (const t of L.ground) { g.fillStyle = t.tex === 'asphalt' ? '#222' : '#3a3834'; g.fillRect(t.x - t.w / 2, t.z - t.d / 2, t.w, t.d); }
    for (const r of L.rails) { g.strokeStyle = '#8a6a3a'; g.beginPath(); g.moveTo(r.x1, r.z); g.lineTo(r.x2, r.z); g.stroke(); }
    for (const b of L.buildings) { g.fillStyle = '#6d6a62'; g.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); g.strokeStyle = '#ccc'; g.strokeRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); g.fillStyle = '#fff'; g.font = `${Math.max(2, 10 / S * 1.2)}px sans-serif`; g.fillText(b.id, b.x - b.w / 2 + 1, b.z - b.d / 2 + 4 / S * 3); }
    g.strokeStyle = '#9aa'; for (const f of L.fences) { g.beginPath(); g.moveTo(f.x1, f.z1); g.lineTo(f.x2, f.z2); g.stroke(); }
    for (const p of L.props) { g.fillStyle = p.t === 'container' ? '#a55' : p.t === 'wagon' ? '#a85' : p.t === 'tree' ? '#2a5a2a' : '#778'; const r = p.t === 'container' ? 3 : p.t === 'wagon' ? 7 : 0.8; if (p.t === 'tree' || p.t === 'bush') g.fillRect(p.x - 0.5, p.z - 0.5, 1, 1); else g.fillRect(p.x - r / (p.t === 'container' ? 1 : 1) , p.z - 1, r * 2, 2); }
    for (const t of L.towers) { g.fillStyle = '#cc8'; g.fillRect(t.x - 1.8, t.z - 1.8, 3.6, 3.6); }
    L.guards.forEach((gd, i) => { if (gd.route?.length) { g.strokeStyle = '#3c6'; g.beginPath(); gd.route.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.stroke(); gd.route.forEach(p => { g.fillStyle = '#3c6'; g.beginPath(); g.arc(p[0], p[1], 1.2, 0, 7); g.fill(); }); } g.fillStyle = gd.role === 'sniper' ? '#f80' : gd.role === 'officer' ? '#fd0' : '#f44'; g.beginPath(); g.arc(gd.x, gd.z, 2, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = `${3}px sans-serif`; g.fillText(String(i + 1), gd.x + 2, gd.z - 2); });
    for (const c of L.cameras) { g.fillStyle = '#5af'; g.beginPath(); g.arc(c.x, c.z, 2, 0, 7); g.fill(); g.strokeStyle = '#5af6'; g.beginPath(); g.moveTo(c.x, c.z); g.lineTo(c.x - Math.sin(c.yaw) * 30, c.z - Math.cos(c.yaw) * 30); g.stroke(); }
    for (const c of L.crates) { g.fillStyle = '#7d4'; g.fillRect(c.x - 1, c.z - 0.7, 2, 1.4); }
    g.fillStyle = '#fff'; g.beginPath(); g.arc(L.spawn.x, L.spawn.z, 2.4, 0, 7); g.fill(); g.restore();
    (this.bar.querySelector('#ed-info') as HTMLElement).textContent = this.info ? '  ' + this.info : '  drag items · wheel zoom · drag background to pan';
  }
}
