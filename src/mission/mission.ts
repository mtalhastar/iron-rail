import * as THREE from 'three';
import type { Input } from '../core/input';
import type { Player } from '../player/player';
import type { AIDirector } from '../ai/director';
import type { WeaponSystem } from '../weapons/weaponSystem';
import type { LevelDef } from '../world/levelBuilder';
import { audio } from '../core/audio';

interface Objective { id: string; text: string; short: string; pos: THREE.Vector3; color: string; optional?: boolean; hold: number; need?: string; done: boolean; beam: THREE.Mesh; el: HTMLElement; mark: HTMLElement; }

/** IGI-style mission: a short objective list, 3D beacons and HUD markers, a pausing map (M), hold-to-use interactions, end screen with rank. */
export class Mission {
  objectives: Objective[] = []; time = 0; won = false; mapOpen = false;
  private list = document.getElementById('objectives')!; private markers = document.getElementById('markers')!; private prompt = document.getElementById('prompt2')!;
  private holdBar = document.getElementById('hold')!; private holdFill = this.holdBar.firstElementChild as HTMLElement; private map = document.getElementById('map') as HTMLCanvasElement;
  /** autoUse: on touch, the objective being used after a single tap of USE */
  private held = 0; private heldId = ''; private autoUse = ''; private msgEl = document.getElementById('radio')!; private msgT = 0; private truckRolling = 0;
  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private player: Player, private ai: AIDirector, private weapons: WeaponSystem, private level: LevelDef, t: Record<string, THREE.Vector3>) {
    const add = (id: string, text: string, short: string, pos: THREE.Vector3, color: string, hold: number, o: Partial<Objective> = {}) => {
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 22, 10, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      beam.position.set(pos.x, pos.y + 8, pos.z); this.scene.add(beam);
      const el = document.createElement('div'); this.list.appendChild(el);
      const mark = document.createElement('div'); mark.className = 'mk'; mark.style.setProperty('--c', color); this.markers.appendChild(mark);
      this.objectives.push({ id, text, short, pos, color, hold, done: false, beam, el, mark, ...o });
    };
    const sniper = ai.guards.find(g => g.role === 'sniper');
    add('cameras', 'Disable the security cameras at the terminal in the security office', 'Camera terminal', t.camera_terminal, '#4aa8ff', 3);
    add('codes', "Take the ignition codes from the yard master's desk in the dispatch office", 'Ignition codes', t.ignition_codes, '#ffc040', 2);
    add('truck', 'Reach the supply truck in the east loading bay and start it', 'Supply truck', t.supply_truck, '#5dd66a', 6, { need: 'codes' });
    if (sniper) add('sniper', 'Optional: take out the sniper in the north watchtower', 'Sniper tower', new THREE.Vector3(sniper.pos.x, 0.2, sniper.pos.z), '#ff5a4a', 0, { optional: true });
    this.say('Echo: Rafe, the yard is crawling with militia. Stay low, take the cameras out first, then find the ignition codes. Check your map with M.', 9);
    addEventListener('keydown', e => { if (e.code === 'KeyM' && !this.won) { this.mapOpen = !this.mapOpen; this.map.style.display = this.mapOpen ? 'block' : 'none'; if (this.mapOpen) this.drawMap(); } });
    this.refreshList();
  }
  say(msg: string, secs = 5) { this.msgEl.textContent = msg; this.msgEl.style.opacity = '1'; this.msgT = secs; }
  private find(id: string) { return this.objectives.find(o => o.id === id)!; }
  private refreshList() { this.objectives.forEach((o, i) => { o.el.className = o.done ? 'done' : o.optional ? 'opt' : ''; o.el.textContent = `${o.done ? '✓' : i + 1 + '.'} ${o.text}`; }); }
  private complete(o: Objective) {
    o.done = true; o.beam.visible = false; o.mark.style.display = 'none'; this.refreshList(); audio.reload('bolt');
    if (o.id === 'cameras') { this.ai.cameras.forEach(c => c.disable()); this.say('Echo: Cameras are down. Now find the ignition codes in the dispatch office, north-east of the yard.'); }
    if (o.id === 'codes') this.say('Echo: Got the codes. Get to the truck in the east loading bay and start it.');
    if (o.id === 'truck') this.win();
    if (o.id === 'sniper') this.say('Echo: Sniper down. The north side is clear.');
  }
  private win() {
    this.won = true; if (document.pointerLockElement) document.exitPointerLock(); document.body.classList.add('won'); document.getElementById('hud')!.classList.add('off'); const w = this.weapons, acc = w.shots ? Math.round(100 * w.hits / w.shots) : 0, alarms = this.ai.alarmsRaised, kills = this.ai.kills;
    const rank = alarms === 0 && kills <= 3 ? 'GHOST' : alarms <= 1 && kills <= 8 ? 'OPERATOR' : 'SOLDIER';
    const m = Math.floor(this.time / 60), s = Math.floor(this.time % 60);
    document.getElementById('win')!.style.display = 'flex';
    document.getElementById('stats')!.innerHTML = `<div>Time<b>${m}:${String(s).padStart(2, '0')}</b></div><div>Kills<b>${kills}</b></div><div>Alarms<b>${alarms}</b></div><div>Accuracy<b>${acc}%</b></div><div class="rank">${rank}</div>`;
  }

  update(dt: number, input: Input) {
    if (this.mapOpen) { this.drawMap(); return; }
    if (this.won) return; this.time += dt;
    this.msgT -= dt; if (this.msgT <= 0) this.msgEl.style.opacity = '0';
    const sn = this.find('sniper'); if (sn && !sn.done) { const g = this.ai.guards.find(x => x.role === 'sniper'); if (g?.dead) this.complete(sn); }
    // interaction with the nearest unfinished objective in reach
    let near: Objective | null = null;
    for (const o of this.objectives) { if (o.done || o.hold <= 0) continue; const d = Math.hypot(o.pos.x - this.player.pos.x, o.pos.z - this.player.pos.z); if (d < 2.6 && Math.abs(o.pos.y - 1 - this.player.pos.y) < 3) near = o; }
    if (near) {
      const blocked = near.need && !this.find(near.need).done;
      this.prompt.style.display = 'block';
      this.prompt.textContent = blocked ? `Locked: complete "${this.find(near.need!).short}" first` : input.touch ? (this.autoUse === near.id ? `${near.short}…` : `Tap USE: ${near.short}`) : `Hold F: ${near.short}`;
      // phones: one tap starts it and it keeps going while you stay in reach (long presses get cancelled by the browser)
      if (input.touch && !blocked && input.hit('KeyF')) this.autoUse = near.id;
      if (!blocked && (input.down('KeyF') || this.autoUse === near.id)) { if (this.heldId !== near.id) { this.held = 0; this.heldId = near.id; } this.held += dt; this.holdBar.style.display = 'block'; this.holdFill.style.width = Math.min(100, this.held / near.hold * 100) + '%'; if (this.held >= near.hold) { this.held = 0; this.autoUse = ''; this.holdBar.style.display = 'none'; this.complete(near); } }
      else { this.held = 0; this.holdBar.style.display = 'none'; }
    } else { this.prompt.style.display = 'none'; this.holdBar.style.display = 'none'; this.held = 0; this.autoUse = ''; }
    this.updateMarkers();
  }

  private updateMarkers() {
    const v = new THREE.Vector3(), cam = this.camera, W = innerWidth, H = innerHeight;
    const current = this.objectives.find(o => !o.done && !o.optional);
    for (const o of this.objectives) {
      if (o.done) continue; (o.beam.material as THREE.MeshBasicMaterial).opacity = 0.25 + Math.sin(performance.now() / 400) * 0.1;
      v.copy(o.pos).setY(o.pos.y + 1.5); const dist = Math.round(v.distanceTo(cam.position)); v.project(cam);
      let x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H; const behind = v.z > 1; let edge = false;
      if (behind) { x = W - x; y = H - 40; edge = true; }
      const m = 36; if (x < m || x > W - m || y < m || y > H - m) { x = THREE.MathUtils.clamp(x, m, W - m); y = THREE.MathUtils.clamp(y, m, H - m); edge = true; }
      o.mark.style.transform = `translate(${x}px,${y}px)`; o.mark.className = 'mk' + (edge ? ' edge' : ''); o.mark.textContent = o === current || dist < 60 ? `${this.objectives.indexOf(o) + 1} · ${o.short} · ${dist} m` : `${this.objectives.indexOf(o) + 1}`;
    }
  }

  drawMap() {
    const c = this.map, g = c.getContext('2d')!, L = this.level; c.width = innerWidth; c.height = innerHeight;
    const b = L.bounds, pad = 80, sx = (c.width - pad * 2) / (b.maxX - b.minX + 60), sz = (c.height - pad * 2) / (b.maxZ - b.minZ + 60), S = Math.min(sx, sz), cx = c.width / 2, cy = c.height / 2;
    const X = (x: number) => cx + x * S, Z = (z: number) => cy + z * S;
    g.fillStyle = '#0d1410'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#17241a'; g.fillRect(X(-150), Z(b.minZ - 20), 150 * S, (b.maxZ - b.minZ + 40) * S);
    g.fillStyle = '#26261f'; g.fillRect(X(-100), Z(-70), 200 * S, 140 * S);
    g.fillStyle = '#10222c'; g.fillRect(X(-150), Z(70), 300 * S, 28 * S);
    for (const t of L.ground) if (t.tex === 'asphalt') { g.fillStyle = '#34353a'; g.fillRect(X(t.x - t.w / 2), Z(t.z - t.d / 2), t.w * S, t.d * S); }
    for (const r of L.rails) { g.strokeStyle = '#8a6a3a'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(r.x1), Z(r.z)); g.lineTo(X(r.x2), Z(r.z)); g.stroke(); }
    g.strokeStyle = '#7f8c92'; g.lineWidth = 1.5; for (const f of L.fences) { g.beginPath(); g.moveTo(X(f.x1), Z(f.z1)); g.lineTo(X(f.x2), Z(f.z2)); g.stroke(); }
    for (const p of L.props) if (p.t === 'container' || p.t === 'tank') { g.fillStyle = '#5a4a46'; p.t === 'tank' ? (g.beginPath(), g.arc(X(p.x), Z(p.z), (p.w ?? 4) * S, 0, 7), g.fill()) : g.fillRect(X(p.x) - 3 * S, Z(p.z) - 1.2 * S, 6 * S, 2.4 * S); }
    g.font = '12px system-ui'; g.textAlign = 'center';
    for (const bd of L.buildings) { g.fillStyle = '#4a4d48'; g.fillRect(X(bd.x - bd.w / 2), Z(bd.z - bd.d / 2), bd.w * S, bd.d * S); g.strokeStyle = '#bbb'; g.lineWidth = 1; g.strokeRect(X(bd.x - bd.w / 2), Z(bd.z - bd.d / 2), bd.w * S, bd.d * S); if (bd.sign) { g.fillStyle = '#e8e4c0'; g.fillText(bd.sign.text, X(bd.x), Z(bd.z) + 4); } }
    for (const t of L.towers) { g.fillStyle = '#cc8'; g.fillRect(X(t.x) - 4, Z(t.z) - 4, 8, 8); }
    g.fillStyle = '#e8e4c0'; g.fillText('WEST GATE', X(-100), Z(-8)); g.fillText('EAST GATE', X(100), Z(-8)); g.fillText('RAIL LINE', X(-60), Z(34)); g.fillText('SEA', cx, Z(86)); g.fillText('START', X(L.spawn.x), Z(L.spawn.z) - 10);
    this.objectives.forEach((o, i) => { if (o.done) return; const x = X(o.pos.x), y = Z(o.pos.z); g.fillStyle = o.color; g.beginPath(); g.moveTo(x, y - 12); g.lineTo(x + 10, y); g.lineTo(x, y + 12); g.lineTo(x - 10, y); g.closePath(); g.fill(); g.fillStyle = '#000'; g.font = 'bold 12px system-ui'; g.fillText(String(i + 1), x, y + 4); g.fillStyle = o.color; g.font = '12px system-ui'; g.fillText(o.short, x, y - 16); });
    const p = this.player, px = X(p.pos.x), py = Z(p.pos.z); g.save(); g.translate(px, py); g.rotate(-p.yaw + Math.PI); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, 10); g.lineTo(7, -8); g.lineTo(0, -4); g.lineTo(-7, -8); g.closePath(); g.fill(); g.restore();
    g.fillStyle = '#fff'; g.font = 'bold 18px system-ui'; g.textAlign = 'left'; g.fillText('MAP  ·  press M to close  ·  game paused', 24, 34);
  }
}
