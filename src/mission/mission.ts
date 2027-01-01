import * as THREE from 'three';
import type { Input } from '../core/input';
import type { Player } from '../player/player';
import type { AIDirector } from '../ai/director';
import type { WeaponSystem } from '../weapons/weaponSystem';
import type { BuiltLevel, LevelDef } from '../world/levelBuilder';
import { inIndoorShadow } from '../world/lighting';
import { audio } from '../core/audio';
import { JOHN_LINES, type JohnLine } from '../ai/voiceLines';
import { DIFF, difficulty, type Difficulty } from '../ai/config';
import { setStyle, setText } from '../ui/hud';
import type { HackPuzzle } from './hackPuzzle';

export interface Objective { id: string; text: string; short: string; pos: THREE.Vector3; color: string; optional?: boolean; hold: number; /** Ids that must be done first. */ need?: string[]; done: boolean; beam: THREE.Mesh; el: HTMLElement; mark: HTMLElement; }

const HOLDOUT_SECS = 180;

export type MissionKind = 1 | 2;
interface Run { score: number; rank: string; time: number; tags: string[]; }
/** Local leaderboard: the five best runs per mission and difficulty. */
export function readRuns(kind: MissionKind, diff: Difficulty): Run[] {
  try {
    const all = JSON.parse(localStorage.ironRailRuns ?? '{}'), r = all[`${kind}|${diff}`]; if (r) return r;
    const old = kind === 1 ? JSON.parse(localStorage.ironRailBest ?? '{}')[diff] : null; return old ? [{ ...old, tags: [] }] : [];
  } catch { return []; }
}
function addRun(kind: MissionKind, diff: Difficulty, run: Run): number {
  const list = [...readRuns(kind, diff), run].sort((a, b) => b.score - a.score).slice(0, 5); let all = {}; try { all = JSON.parse(localStorage.ironRailRuns ?? '{}'); } catch { /* start over */ }
  localStorage.ironRailRuns = JSON.stringify({ ...all, [`${kind}|${diff}`]: list }); return list.indexOf(run);
}
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export function getBestText(diff: Difficulty, kind: MissionKind = 1): string { const b = readRuns(kind, diff)[0]; return b ? `BEST (${diff.toUpperCase()}): ${b.rank} · ${b.score} PTS · ${clock(b.time)}` : ''; }
export function boardHTML(kind: MissionKind, diff: Difficulty, mine = -1) { return readRuns(kind, diff).map((r, i) => `<li class="${i === mine ? 'me' : ''}"><b>${r.score}</b><span>${r.rank}</span><span>${clock(r.time)}</span><em>${r.tags.join(' · ')}</em></li>`).join(''); }

/**
 * Modern IGI 2 Mission Controller:
 * - Objectives, 3D beacons & edge markers, 3-sniper watchtower overwatch tracking
 * - Live Real-Time IGI 2 GPS / Satellite Thermal Map Computer (`M`): world stays LIVE, rotating satellite scanline,
 *   roof-shielded indoor thermal masking, live alarm panel & zipline telemetry, AND Limited Mid-Mission Tactical Uplink Saves!
 * - East Bay "END" computer puzzle, 3-minute holdout survival waves, cinematic extraction & ranking.
 */
export class Mission {
  objectives: Objective[] = [];
  time = 0; won = false; mapOpen = false;
  extracting = 0;
  holdoutActive = false; holdoutTimer = HOLDOUT_SECS;
  uplinksLeft = DIFF.saves ?? 3;
  hasSavedUplink = false;
  /** Screen-space hit box of the `[SAVE UPLINK]` button inside the live GPS Map canvas (for mouse click / touch tap). */
  uplinkBtnRect = { x: 0, y: 0, w: 0, h: 0 };

  private waveFired = new Set<number>(); private lastTickSec = -1;
  private totalSnipers = 0; private lastSniperDown = -1;
  private objMap = new Map<string, Objective>();
  onObjectiveComplete?: (id: string, short: string) => void;
  onExtractStart?: () => void;
  onSaveUplink?: () => void;
  hackPuzzle?: HackPuzzle;

  private list = document.getElementById('objectives')!;
  private markers = document.getElementById('markers')!;
  private prompt = document.getElementById('prompt2')!;
  private holdBar = document.getElementById('hold')!;
  private holdFill = this.holdBar.firstElementChild as HTMLElement;
  private map = document.getElementById('map') as HTMLCanvasElement;
  private holdoutEl = document.getElementById('holdout')!;
  private holdoutTxt = document.getElementById('holdoutTxt')!;
  private holdoutFill = document.querySelector('#holdoutBar i') as HTMLElement;
  private held = 0; private heldId = ''; private autoUse = '';
  private msgEl = document.getElementById('radio')!; private msgT = 0;
  private projV = new THREE.Vector3();
  private mapBase: HTMLCanvasElement | null = null; private mapW = 0; private mapH = 0; private mapAcc = 0;
  private mapMeta = { S: 1, cx: 0, cy: 0 };
  private extractFrom = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private player: Player,
    private ai: AIDirector,
    private weapons: WeaponSystem,
    private level: LevelDef,
    private built: BuiltLevel
  ) {
    this.build();

    this.uplinksLeft = DIFF.saves ?? 3;
    

    addEventListener('keydown', e => {
      if (e.code === 'KeyM' && !this.won && this.extracting <= 0 && !this.hackPuzzle?.active && this.player.health > 0) {
        this.toggleMap();
      } else if (e.code === 'KeyU' && this.mapOpen) {
        this.triggerUplinkSave();
      }
    });

    // Click on `[UPLINK SAVE]` inside the Map Computer canvas (on desktop when unlocked, or pointer click)
    this.map.addEventListener('pointerdown', e => {
      if (!this.mapOpen) return;
      const r = this.uplinkBtnRect;
      if (e.clientX >= r.x && e.clientX <= r.x + r.w && e.clientY >= r.y && e.clientY <= r.y + r.h) {
        e.preventDefault();
        e.stopPropagation();
        this.triggerUplinkSave();
      }
    }, true);

    this.refreshList();
  }

  kind: MissionKind = 1; private charges: THREE.Mesh[] = [];
  /** Quiet up to the point where the mission itself makes noise: no alarm, and nobody ever opened fire. */
  private quiet = true;
  onBoom?: (at: THREE.Vector3) => void;
  setKind(k: MissionKind) { if (k !== this.kind) { this.kind = k; this.build(); } }
  private build() {
    for (const o of this.objectives) { this.scene.remove(o.beam); o.beam.geometry.dispose(); (o.beam.material as THREE.Material).dispose(); o.el.remove(); o.mark.remove(); } this.objectives.length = 0; this.objMap.clear();
    const t = this.built.terminals;
    const add = (id: string, text: string, short: string, pos: THREE.Vector3, color: string, hold: number, o: Partial<Objective> = {}) => {
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 22, 10, 1, true),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide })
      );
      beam.position.set(pos.x, pos.y + 8, pos.z); this.scene.add(beam);
      const el = document.createElement('div'); this.list.appendChild(el);
      const mark = document.createElement('div'); mark.className = 'mk'; mark.style.setProperty('--c', color); this.markers.appendChild(mark);
      const obj: Objective = { id, text, short, pos, color, hold, done: false, beam, el, mark, ...o };
      this.objectives.push(obj);
      this.objMap.set(id, obj);
    };

    const snipers = this.ai.guards.filter(g => g.role === 'sniper');
    this.totalSnipers = snipers.length;
    const northSniper = snipers[0];
    const endPos = t.end_computer ?? new THREE.Vector3(t.supply_truck.x - 5.5, t.supply_truck.y, t.supply_truck.z + 1.6);

    if (this.kind === 1) {
    add('cameras', 'Disable security cameras at the Security Office terminal (or shoot them)', 'Camera terminal', t.camera_terminal, '#4aa8ff', 2.8);
    add('codes', 'Take the ignition codes from the Dispatch Center desk', 'Ignition codes', t.ignition_codes, '#ffc040', 2);
    add('end_computer', 'Hack the East Bay computer and enter "END" for John', 'END computer', endPos, '#00f0c8', 0.1, { need: ['codes'] });
    add('holdout', 'Survive 3:00 in the East Bay while "END" activates', 'END activation', endPos.clone(), '#ff8a3d', 0, { need: ['end_computer'] });
    add('truck', 'Start the supply truck in the East Bay and extract', 'Supply truck', t.supply_truck, '#5dd66a', 2.5, { need: ['holdout'] });
    } else {
      add('manifest', 'Take the shipping manifest from Warehouse 1', 'Manifest', new THREE.Vector3(-60, 1.1, -52.6), '#ffc040', 1.8);
      add('tank', 'Plant a charge on the fuel tanks', 'Charge: fuel tanks', new THREE.Vector3(-35, 1.1, 50.6), '#ff8a3d', 3, { need: ['manifest'] });
      add('crane', 'Plant a charge on the crane', 'Charge: crane', new THREE.Vector3(10, 1.1, 36.2), '#ff8a3d', 3, { need: ['manifest'] });
      add('boat', 'Leave by the boat at the docks, south gate', 'Boat', this.built.boat, '#5dd66a', 1.2, { need: ['tank', 'crane'] });
    }
    if (northSniper) {
      add(
        'sniper',
        `Optional: neutralize watchtower snipers (0/${this.totalSnipers})`,
        'Overwatch snipers',
        new THREE.Vector3(northSniper.pos.x, 0.2, northSniper.pos.z),
        '#ff5a4a',
        0,
        { optional: true }
      );
    }

    this.refreshList();
  }
  private charge(at: THREE.Vector3) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.24), new THREE.MeshStandardMaterial({ color: 0x3c4436, roughness: 0.8 })), l = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a18 })); l.position.set(0.1, 0.12, 0); m.add(l); m.position.set(at.x, 0.12, at.z + (at.z > 45 ? 0.9 : 0.6)); m.castShadow = true; this.scene.add(m); this.charges.push(m); }
  private clearCharges() { for (const c of this.charges) this.scene.remove(c); this.charges.length = 0; }

  toggleMap(force?: boolean) {
    this.mapOpen = force ?? !this.mapOpen;
    this.map.style.display = this.mapOpen ? 'block' : 'none';
    if (this.mapOpen) {
      audio.tag();
      this.mapAcc = 1;
      this.drawMap();
    }
  }

  triggerUplinkSave(): boolean {
    if (this.won || this.extracting > 0 || this.player.health <= 0) return false;
    if (this.uplinksLeft <= 0) {
      audio.empty();
      this.weapons.notify('NO SATELLITE UPLINKS REMAINING ON THIS DIFFICULTY');
      return false;
    }
    this.uplinksLeft--;
    this.hasSavedUplink = true;
    audio.tag();
    this.onSaveUplink?.();
    this.weapons.notify(`TACTICAL UPLINK SAVED (${this.uplinksLeft} REMAINING)`);
    if (this.mapOpen) this.drawMap();
    return true;
  }

  saveState() {
    return {
      time: this.time,
      holdoutActive: this.holdoutActive,
      holdoutTimer: this.holdoutTimer,
      waveFired: [...this.waveFired],
      doneIds: this.objectives.filter(o => o.done).map(o => o.id),
      quiet: this.quiet, hackSolved: this.hackPuzzle?.solved ?? false,
    };
  }

  loadState(s: ReturnType<Mission['saveState']>) {
    this.time = s.time; this.quiet = s.quiet; this.clearCharges();
    this.won = false; this.extracting = 0; this.mapOpen = false;
    this.map.style.display = 'none';
    this.holdoutActive = s.holdoutActive;
    this.holdoutTimer = s.holdoutTimer;
    this.waveFired = new Set(s.waveFired);
    this.lastTickSec = -1;
    setStyle(this.holdoutEl, 'display', this.holdoutActive ? 'block' : 'none');
    this.held = 0; this.heldId = ''; this.autoUse = '';
    this.holdBar.style.display = 'none'; this.prompt.style.display = 'none';
    if (this.hackPuzzle) {
      this.hackPuzzle.reset();
      if (s.hackSolved) this.hackPuzzle.solved = true;
    }
    for (const o of this.objectives) {
      const done = s.doneIds.includes(o.id);
      o.done = done; if (done && (o.id === 'tank' || o.id === 'crane')) this.charge(o.pos);
      o.beam.visible = !done;
      o.mark.style.display = done ? 'none' : 'block';
    }
    this.lastSniperDown = -1;
    this.refreshList();
    this.john('restore');
  }

  reset() {
    this.quiet = true; this.clearCharges(); document.getElementById('hud')!.classList.remove('off');
    this.time = 0; this.won = false; this.extracting = 0; this.mapOpen = false;
    this.holdoutActive = false; this.holdoutTimer = HOLDOUT_SECS; this.waveFired.clear(); this.lastTickSec = -1;
    this.uplinksLeft = DIFF.saves ?? 3;
    this.hasSavedUplink = false;
    this.lastSniperDown = -1;
    setStyle(this.holdoutEl, 'display', 'none');
    this.held = 0; this.heldId = ''; this.autoUse = '';
    this.map.style.display = 'none';
    document.body.classList.remove('won');
    document.getElementById('win')!.style.display = 'none';
    this.holdBar.style.display = 'none';
    this.prompt.style.display = 'none';
    const snObj = this.objectives.find(o => o.id === 'sniper');
    if (snObj) snObj.text = `Optional: neutralize watchtower snipers (0/${this.totalSnipers})`;
    for (const o of this.objectives) {
      o.done = false; o.beam.visible = true; o.mark.style.display = 'block';
    }
    this.refreshList();
    this.john(this.kind === 1 ? 'fresh' : 'm2_fresh');
  }

  onEndPuzzleSolved() {
    const o = this.find('end_computer');
    if (o && !o.done) this.complete(o);
  }
  private johnT?: ReturnType<typeof setTimeout>; private johnSrc?: AudioBufferSourceNode;
  /** Mission control on the radio: subtitle at once, voice as soon as the recording is in. */
  john(id: JohnLine) {
    const text = JOHN_LINES[id]; this.msgEl.textContent = `John: ${text}`; this.msgEl.style.opacity = '1'; this.msgT = 2.5 + text.length * 0.062; clearTimeout(this.johnT); try { this.johnSrc?.stop(); } catch { /* ended */ }
    const go = (n: number) => { if (!document.body.classList.contains('started') || document.getElementById('menu')!.style.display !== 'none') { this.johnT = setTimeout(() => go(n), 300); return; } this.johnSrc = audio.speak('john', id, null, 0.85)?.src; if (!this.johnSrc && n > 0) this.johnT = setTimeout(() => go(n - 1), 400); else if (this.johnSrc) this.msgT = Math.max(this.msgT, 2.5 + text.length * 0.062); }; go(20);
  }
  private find(id: string) { return this.objMap.get(id)!; }
  private refreshList() {
    this.objectives.forEach((o, i) => {
      o.el.className = o.done ? 'done' : o.optional ? 'opt' : '';
      o.el.textContent = `${o.done ? '✓' : i + 1 + '.'} ${o.text}`;
    });
  }
  completeObjective(id: string) { const o = this.find(id); if (o && !o.done) this.complete(o); }

  private complete(o: Objective) {
    o.done = true; o.beam.visible = false; o.mark.style.display = 'none'; this.refreshList();
    audio.weaponFoley('slideFwd');
    this.onObjectiveComplete?.(o.id, o.short);
    if (o.id === 'cameras') {
      this.ai.cameras.forEach(c => c.disable());
      this.ai.silenceAlarm();
      this.john('cameras');
    }
    if (o.id === 'codes') this.john('codes');
    if (o.id === 'manifest') this.john('m2_manifest');
    if (o.id === 'tank' || o.id === 'crane') { this.charge(o.pos); audio.pin(); this.john(this.find('tank').done && this.find('crane').done ? 'm2_both' : 'm2_one'); }
    if (o.id === 'boat') { this.snap(); this.extracting = 5.2; this.boomT = 0; this.extractFrom.copy(this.camera.position); this.onExtractStart?.(); this.john('m2_out'); }
    if (o.id === 'end_computer') {
      this.snap(); this.holdoutActive = true;
      this.holdoutTimer = HOLDOUT_SECS;
      this.waveFired.clear();
      setStyle(this.holdoutEl, 'display', 'block');
      this.john('end');
    }
    if (o.id === 'holdout') {
      this.holdoutActive = false;
      setStyle(this.holdoutEl, 'display', 'none');
      audio.tag();
      this.john('live');
    }
    if (o.id === 'truck') {
      this.extracting = 1.8;
      this.extractFrom.copy(this.camera.position);
      audio.truckStart();
      this.onExtractStart?.();
      this.john('truck');
    }
    if (o.id === 'sniper') this.john('snipers');
  }

  private boomT = 0;
  private snap() { this.quiet = this.quiet && this.ai.alarmsRaised === 0 && this.ai.combats === 0; }
  private win() {
    this.won = true;
    setStyle(this.holdoutEl, 'display', 'none');
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.classList.add('won');
    document.getElementById('hud')!.classList.add('off');
    const w = this.weapons, acc = w.shots ? Math.round(100 * w.hits / w.shots) : 0;
    const alarms = this.ai.alarmsRaised, kills = this.ai.kills, tk = this.ai.takedowns, hs = w.headshots;
    const sniperDone = this.find('sniper')?.done ?? false;
    const speedBonus = Math.max(0, Math.round((600 - this.time) * 2.5));
    const stealthBonus = alarms === 0 ? 800 : alarms === 1 ? 250 : 0;
    const score = Math.max(100, 1400 + speedBonus + stealthBonus + tk * 130 + hs * 90 + (sniperDone ? 450 : 0) + acc * 4 - alarms * 300 + (this.quiet ? 900 : 0) + (kills === 0 ? 1200 : 0));
    const rank = alarms === 0 && (hs >= 3 || tk >= 3) ? 'PHANTOM' : alarms === 0 ? 'GHOST' : alarms <= 1 ? 'OPERATOR' : 'SOLDIER';

    const tags = [...(this.quiet ? ['SILENT RUN'] : []), ...(kills === 0 ? ['NO KILLS'] : [])];
    const place = addRun(this.kind, difficulty, { score, rank, time: Math.round(this.time), tags }), isNewBest = place === 0;
    document.querySelector('#win .sub')!.textContent = this.kind === 1 ? 'Protocol END complete. The truck is through the gate. John out.' : 'Fuel and crane are gone, and the manifest is with John. Nobody saw the boat.';
    document.getElementById('win')!.style.display = 'flex';
    document.getElementById('stats')!.innerHTML =
      `<div>Time<b>${clock(this.time)}</b></div>` +
      `<div>Score<b>${score}</b></div>` +
      `<div>Kills / Silent<b>${kills} / ${tk}</b></div>` +
      `<div>Accuracy<b>${acc}%</b></div>` +
      `<div class="rank">${rank}</div>` +
      `<div class="best">${isNewBest ? 'NEW PERSONAL BEST · ' : ''}${alarms === 0 ? 'ZERO ALARMS' : `${alarms} ALARM${alarms > 1 ? 'S' : ''}`} · ${hs} HEADSHOT${hs === 1 ? '' : 'S'}</div>` +
      `<div class="chal"><span class="${this.quiet ? 'on' : ''}">SILENT RUN +900</span><span class="${kills === 0 ? 'on' : ''}">NO KILLS +1200</span></div><ol class="board">${boardHTML(this.kind, difficulty, place)}</ol>`;
  }

  private tickHoldout(dt: number) {
    if (!this.holdoutActive || this.won) return;
    this.holdoutTimer = Math.max(0, this.holdoutTimer - dt);
    const rem = this.holdoutTimer, truckPos = this.find('truck').pos;
    const m = Math.floor(rem / 60), s = Math.floor(rem % 60);
    const pct = ((HOLDOUT_SECS - rem) / HOLDOUT_SECS) * 100;
    const far = Math.hypot(this.player.pos.x - truckPos.x, this.player.pos.z - truckPos.z) > 45;
    setStyle(this.holdoutEl, 'display', 'block');
    setText(this.holdoutTxt, `END PROTOCOL ACTIVATING · ${m}:${String(s).padStart(2, '0')}${far ? ' · RETURN TO EAST BAY' : ''}`);
    setStyle(this.holdoutFill, 'width', `${pct.toFixed(1)}%`);

    if (rem <= 10 && rem > 0) {
      const sec = Math.ceil(rem);
      if (sec !== this.lastTickSec) { this.lastTickSec = sec; audio.pin(); }
    }
    const wave = (at: number, fn: () => void) => {
      if (rem <= at && !this.waveFired.has(at)) { this.waveFired.add(at); fn(); }
    };
    wave(178, () => { this.ai.spawnAssaultWave(truckPos, 2, false); });
    wave(135, () => { this.ai.spawnAssaultWave(truckPos, 3, true); this.john('two'); });
    wave(90, () => { this.ai.spawnAssaultWave(truckPos, 3, false); this.john('ninety'); });
    wave(45, () => { this.ai.spawnAssaultWave(truckPos, 3, true); this.john('fortyfive'); });
    wave(15, () => { this.john('fifteen'); });
    if (rem <= 0) this.complete(this.find('holdout'));
  }

  update(dt: number, input: Input) {
    if (this.won) return;
    if (!this.hackPuzzle?.active) this.time += dt;
    this.msgT -= dt;
    setStyle(this.msgEl, 'opacity', this.msgT > 0 ? '1' : '0');

    // Live GPS Satellite Map Computer refreshes at ~18 Hz while the world stays live!
    if (this.mapOpen) {
      this.mapAcc += dt;
      if (this.mapAcc >= 0.055) { this.mapAcc = 0; this.drawMap(); }
    }

    if (this.extracting > 0) {
      if (this.mapOpen) this.toggleMap(false);
      this.extracting -= dt;
      if (this.kind === 2) { // the boat pulls away while both charges go off
        const t = 5.2 - Math.max(0, this.extracting), out = Math.min(1, t / 1.2); this.camera.position.set(9.2 + Math.sin(t) * 0.1, 1.9 + Math.sin(t * 2.3) * 0.12, 92 + t * t * 1.1); this.projV.set(-10, 9, 44); this.camera.position.lerpVectors(this.extractFrom, this.camera.position, out); this.camera.lookAt(this.projV);
        for (const [i, id, at] of [[1, 'tank', 1.7], [2, 'crane', 2.6]] as const) if (t > at && this.boomT < i) { this.boomT = i; audio.explosion(); this.onBoom?.(this.find(id).pos); }
        if (this.extracting <= 0) this.win(); return;
      }
      const k = 1 - Math.max(0, this.extracting) / 1.8;
      const truckPos = this.find('truck').pos;
      this.camera.position.set(
        this.extractFrom.x + k * 6,
        this.extractFrom.y + k * 3.2 + Math.sin(k * 42) * 0.05,
        this.extractFrom.z + k * 8
      );
      this.camera.lookAt(truckPos.x, truckPos.y + 1.2, truckPos.z);
      if (this.extracting <= 0) this.win();
      return;
    }

    if (this.hackPuzzle?.active) {
      setStyle(this.prompt, 'display', 'none');
      setStyle(this.holdBar, 'display', 'none');
      let nearD = 999;
      for (const g of this.ai.guards) if (!g.dead) nearD = Math.min(nearD, g.pos.distanceTo(this.player.pos));
      this.hackPuzzle.setThreatText(nearD < 18 ? `⚠ HOSTILE ${Math.round(nearD)}m — ABORT [ESC] TO DEFEND` : `PERIMETER: CLEAR (${Math.round(nearD)}m)`);
      return;
    }

    this.tickHoldout(dt);

    // Track all watchtower overwatch snipers (zero per-frame array/closure allocations)
    const sn = this.objMap.get('sniper');
    if (sn && !sn.done) {
      let total = 0, down = 0;
      let nextAlive: (typeof this.ai.guards)[number] | null = null;
      const guards = this.ai.guards;
      for (let i = 0; i < guards.length; i++) {
        const x = guards[i];
        if (x.role !== 'sniper') continue;
        total++;
        if (x.dead) down++;
        else if (!nextAlive) nextAlive = x;
      }
      if (down !== this.lastSniperDown) {
        this.lastSniperDown = down;
        sn.text = `Optional: neutralize watchtower snipers (${down}/${total})`;
        if (nextAlive) { sn.pos.set(nextAlive.pos.x, 0.2, nextAlive.pos.z); sn.beam.position.set(nextAlive.pos.x, 8.2, nextAlive.pos.z); }
        this.refreshList();
      }
      if (total > 0 && down >= total) this.complete(sn);
    }

    const camObj = this.objMap.get('cameras');
    if (camObj && !camObj.done && this.ai.cameras.length > 0) {
      let allDisabled = true;
      for (let i = 0; i < this.ai.cameras.length; i++) {
        if (!this.ai.cameras[i].disabled) { allDisabled = false; break; }
      }
      if (allDisabled) this.complete(camObj);
    }

    // Interact with nearest unfinished objective terminal/truck
    let near: Objective | null = null;
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i]; if (o.done || o.hold <= 0) continue;
      const d = Math.hypot(o.pos.x - this.player.pos.x, o.pos.z - this.player.pos.z);
      if (d < 2.8 && Math.abs(o.pos.y - 1 - this.player.pos.y) < 3) near = o;
    }
    if (near && !this.mapOpen) {
      const first = near.need?.find(n => !this.find(n).done), blocked = !!first;
      setStyle(this.prompt, 'display', 'block');
      if (near.id === 'end_computer') {
        setText(this.prompt, blocked ? `Locked: take "${this.find(first!).short}" first` : input.touch ? 'Tap USE: Hack END computer' : 'Press F: Hack END computer');
        if (!blocked && input.hit('KeyF') && this.hackPuzzle && !this.hackPuzzle.solved) {
          this.hackPuzzle.open();
          setStyle(this.prompt, 'display', 'none');
          return;
        }
      } else {
        setText(this.prompt, blocked ? `Locked: complete "${this.find(first!).short}" first` : input.touch ? (this.autoUse === near.id ? `${near.short}…` : `Tap USE: ${near.short}`) : `Hold F: ${near.short}`);
        if (input.touch && !blocked && input.hit('KeyF')) this.autoUse = near.id;
        if (!blocked && (input.down('KeyF') || this.autoUse === near.id)) {
          if (this.heldId !== near.id) { this.held = 0; this.heldId = near.id; }
          this.held += dt;
          setStyle(this.holdBar, 'display', 'block');
          setStyle(this.holdFill, 'width', Math.min(100, this.held / near.hold * 100).toFixed(1) + '%');
          if (this.held >= near.hold) { this.held = 0; this.autoUse = ''; setStyle(this.holdBar, 'display', 'none'); this.complete(near); }
        } else { this.held = 0; setStyle(this.holdBar, 'display', 'none'); }
      }
    } else {
      setStyle(this.prompt, 'display', 'none');
      setStyle(this.holdBar, 'display', 'none');
      this.held = 0; this.autoUse = '';
    }
    this.updateMarkers();
  }

  private updateMarkers() {
    const v = this.projV, cam = this.camera, W = innerWidth, H = innerHeight;
    let current: Objective | undefined;
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i];
      if (!o.done && !o.optional) { current = o; break; }
    }
    const pulse = 0.25 + Math.sin(performance.now() / 400) * 0.1;
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i]; if (o.done) continue;
      (o.beam.material as THREE.MeshBasicMaterial).opacity = pulse;
      v.copy(o.pos).setY(o.pos.y + 1.5);
      const dist = Math.round(v.distanceTo(cam.position));
      v.project(cam);
      let x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
      const behind = v.z > 1; let edge = false;
      if (behind) { x = W - x; y = H - 40; edge = true; }
      const m = 36;
      if (x < m || x > W - m || y < m || y > H - m) {
        x = THREE.MathUtils.clamp(x, m, W - m);
        y = THREE.MathUtils.clamp(y, m, H - m);
        edge = true;
      }
      setStyle(o.mark, 'transform', `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`);
      const cls = edge ? 'mk edge' : 'mk';
      if (o.mark.className !== cls) o.mark.className = cls;
      setText(o.mark, o === current || dist < 60 ? `${i + 1} · ${o.short} · ${dist} m` : `${i + 1}`);
    }
  }

  private ensureMapBase(W: number, H: number) {
    if (this.mapBase && this.mapW === W && this.mapH === H) return;
    this.mapW = W; this.mapH = H;
    this.map.width = W; this.map.height = H;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d')!, L = this.level;
    const b = L.bounds, pad = 74;
    const sx = (W - pad * 2) / (b.maxX - b.minX + 60), sz = (H - pad * 2) / (b.maxZ - b.minZ + 60);
    const S = Math.min(sx, sz), cx = W / 2, cy = H / 2;
    this.mapMeta = { S, cx, cy };
    const X = (x: number) => cx + x * S, Z = (z: number) => cy + z * S;
    g.fillStyle = '#07120e'; g.fillRect(0, 0, W, H);
    // Subtle IGI satellite tactical coordinate grid
    g.strokeStyle = 'rgba(0,240,200,0.06)'; g.lineWidth = 1;
    for (let gx = -140; gx <= 140; gx += 20) { g.beginPath(); g.moveTo(X(gx), 0); g.lineTo(X(gx), H); g.stroke(); }
    for (let gz = -100; gz <= 100; gz += 20) { g.beginPath(); g.moveTo(0, Z(gz)); g.lineTo(W, Z(gz)); g.stroke(); }

    g.fillStyle = '#112219'; g.fillRect(X(-150), Z(b.minZ - 20), 300 * S, (b.maxZ - b.minZ + 40) * S);
    g.fillStyle = '#1c241e'; g.fillRect(X(-100), Z(-70), 200 * S, 140 * S);
    g.fillStyle = '#0b1e29'; g.fillRect(X(-150), Z(70), 300 * S, 36 * S);
    for (const t of L.ground) if (t.tex === 'asphalt') { g.fillStyle = '#293236'; g.fillRect(X(t.x - t.w / 2), Z(t.z - t.d / 2), t.w * S, t.d * S); }
    for (const r of L.rails) { g.strokeStyle = '#7c6438'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(r.x1), Z(r.z)); g.lineTo(X(r.x2), Z(r.z)); g.stroke(); }
    g.strokeStyle = '#6f898e'; g.lineWidth = 1.5;
    for (const f of L.fences) { g.beginPath(); g.moveTo(X(f.x1), Z(f.z1)); g.lineTo(X(f.x2), Z(f.z2)); g.stroke(); }
    for (const p of L.props) {
      if (p.t === 'container' || p.t === 'tank') {
        g.fillStyle = '#4c4642';
        p.t === 'tank'
          ? (g.beginPath(), g.arc(X(p.x), Z(p.z), (p.w ?? 4) * S, 0, 7), g.fill())
          : g.fillRect(X(p.x) - 3 * S, Z(p.z) - 1.2 * S, 6 * S, 2.4 * S);
      }
    }
    // Zipline cables on satellite feed
    g.strokeStyle = 'rgba(0,240,200,0.45)'; g.setLineDash([4, 4]); g.lineWidth = 1.5;
    for (const zl of this.built.ziplines) {
      g.beginPath(); g.moveTo(X(zl.start.x), Z(zl.start.z)); g.lineTo(X(zl.end.x), Z(zl.end.z)); g.stroke();
    }
    g.setLineDash([]);

    for (const c of L.crates) { g.fillStyle = '#6ee07a'; g.fillRect(X(c.x) - 3, Z(c.z) - 2, 6, 4); }
    g.font = '11px ui-monospace, monospace'; g.textAlign = 'center';
    for (const bd of L.buildings) {
      g.fillStyle = bd.open ? 'rgba(65,78,74,0.35)' : '#384640';
      g.fillRect(X(bd.x - bd.w / 2), Z(bd.z - bd.d / 2), bd.w * S, bd.d * S);
      g.strokeStyle = '#8ec8b8'; g.lineWidth = 1;
      g.strokeRect(X(bd.x - bd.w / 2), Z(bd.z - bd.d / 2), bd.w * S, bd.d * S);
      if (bd.sign) { g.fillStyle = '#d6f5ea'; g.fillText(bd.sign.text, X(bd.x), Z(bd.z) + 4); }
    }
    for (const t of L.towers) { g.fillStyle = '#d8d088'; g.fillRect(X(t.x) - 4, Z(t.z) - 4, 8, 8); }
    g.fillStyle = '#b7e6d8';
    g.fillText('WEST GATE', X(-100), Z(-8)); g.fillText('EAST GATE', X(100), Z(-8));
    g.fillText('DOCKS', X(6), Z(82)); g.fillText('RAIL SIDING', X(-60), Z(34)); g.fillText('COAST', cx, Z(86));
    g.textAlign = 'left'; g.font = '11px ui-monospace, monospace';
    g.fillStyle = 'rgba(200,245,232,0.72)';
    g.fillText('LEGEND: ■ Crate  ◆ Objective  ▲ You  ● Outdoor Thermal Signature  ▣ Alarm Panel  ϟ Fuse Box  --- Zipline  (Roofs mask untagged indoor guards)', 24, H - 18);
    this.mapBase = cv;
  }

  drawMap() {
    const W = innerWidth, H = innerHeight;
    this.ensureMapBase(W, H);
    const c = this.map, g = c.getContext('2d')!, { S, cx, cy } = this.mapMeta;
    const X = (x: number) => cx + x * S, Z = (z: number) => cy + z * S;
    g.drawImage(this.mapBase!, 0, 0);

    // Animated IGI 2 live satellite horizontal scanline
    const sweepY = ((performance.now() * 0.14) % H);
    const grad = g.createLinearGradient(0, sweepY - 34, 0, sweepY + 4);
    grad.addColorStop(0, 'rgba(0,240,200,0)');
    grad.addColorStop(1, 'rgba(0,240,200,0.14)');
    g.fillStyle = grad; g.fillRect(0, sweepY - 34, W, 38);

    // Physical IGI 2 Alarm Panels
    for (const ap of this.built.alarmPanels) {
      const x = X(ap.pos.x), y = Z(ap.pos.z);
      g.fillStyle = ap.sabotaged ? '#555d5a' : this.ai.alarm ? '#ff3a2d' : '#38ff7a';
      g.fillRect(x - 4, y - 4, 8, 8);
      g.strokeStyle = '#000'; g.lineWidth = 1; g.strokeRect(x - 4, y - 4, 8, 8);
    }

    for (const f of this.built.fuseBoxes) { g.fillStyle = f.out ? '#555d5a' : '#ffd23f'; g.beginPath(); g.moveTo(X(f.pos.x) + 2, Z(f.pos.z) - 7); g.lineTo(X(f.pos.x) - 5, Z(f.pos.z) + 1); g.lineTo(X(f.pos.x), Z(f.pos.z) + 1); g.lineTo(X(f.pos.x) - 2, Z(f.pos.z) + 7); g.lineTo(X(f.pos.x) + 5, Z(f.pos.z) - 1); g.lineTo(X(f.pos.x), Z(f.pos.z) - 1); g.fill(); }
    // Security Cameras
    for (const cam of this.ai.cameras) {
      if (cam.disabled || cam.offline) continue;
      const x = X(cam.x), y = Z(cam.z), ang = Math.atan2(-Math.cos(cam.yaw), -Math.sin(cam.yaw));
      g.fillStyle = cam.awareness > 15 ? 'rgba(255,80,60,0.3)' : 'rgba(74,168,255,0.22)';
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, 22 * S, ang - 0.52, ang + 0.52); g.closePath(); g.fill();
      g.fillStyle = '#4aa8ff'; g.fillRect(x - 3.5, y - 3.5, 7, 7);
    }

    // Live satellite thermal signatures: outdoor guards appear live; indoor guards under roofs are masked unless tagged or in combat!
    for (const gd of this.ai.guards) {
      if (gd.dead) continue;
      const indoorMasked = inIndoorShadow(gd.pos) && !gd.tagged && gd.state === 'patrol';
      if (indoorMasked) continue;
      const x = X(gd.pos.x), y = Z(gd.pos.z), ang = Math.atan2(-Math.cos(gd.yaw), -Math.sin(gd.yaw));
      g.fillStyle = gd.state === 'combat' ? 'rgba(255,60,50,0.26)' : 'rgba(255,160,60,0.16)';
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, Math.min(28, gd.range * 0.45) * S, ang - 0.65, ang + 0.65); g.closePath(); g.fill();
      g.fillStyle = gd.state === 'combat' ? '#ff3a2d' : gd.role === 'sniper' ? '#00f0c8' : gd.role === 'officer' ? '#ffd23f' : '#ff7b4a';
      g.beginPath(); g.arc(x, y, gd.role === 'sniper' ? 5.2 : 4.3, 0, Math.PI * 2); g.fill();
    }

    this.objectives.forEach((o, i) => {
      if (o.done) return;
      const x = X(o.pos.x), y = Z(o.pos.z);
      g.fillStyle = o.color;
      g.beginPath(); g.moveTo(x, y - 12); g.lineTo(x + 10, y); g.lineTo(x, y + 12); g.lineTo(x - 10, y); g.closePath(); g.fill();
      g.fillStyle = '#000'; g.font = 'bold 12px system-ui'; g.textAlign = 'center'; g.fillText(String(i + 1), x, y + 4);
      g.fillStyle = o.color; g.font = '12px system-ui'; g.fillText(o.short, x, o.id === 'holdout' || o.id === 'end_computer' ? y + 24 : y - 16);
    });

    const p = this.player, px = X(p.pos.x), py = Z(p.pos.z);
    g.save(); g.translate(px, py); g.rotate(-p.yaw + Math.PI);
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, 10); g.lineTo(7, -8); g.lineTo(0, -4); g.lineTo(-7, -8); g.closePath(); g.fill();
    g.restore();

    g.fillStyle = '#00f0c8'; g.font = 'bold 15px ui-monospace, monospace'; g.textAlign = 'left';
    g.fillText('I.G.I. SAT-COM THERMAL UPLINK  ·  LIVE FEED (NOT PAUSED)  ·  [M] CLOSE', 24, 34);

    // Top-right clickable / tappable `[U] SAVE UPLINK` button box
    const bw = 248, bh = 40, bx = W - bw - 24, by = 14;
    this.uplinkBtnRect = { x: bx, y: by, w: bw, h: bh };
    g.fillStyle = this.uplinksLeft > 0 ? 'rgba(0,240,200,0.16)' : 'rgba(90,90,90,0.18)';
    g.strokeStyle = this.uplinksLeft > 0 ? '#00f0c8' : '#666';
    g.lineWidth = 1.5;
    g.fillRect(bx, by, bw, bh);
    g.strokeRect(bx, by, bw, bh);
    g.fillStyle = this.uplinksLeft > 0 ? '#d8fff6' : '#888';
    g.font = 'bold 12px ui-monospace, monospace';
    g.textAlign = 'center';
    g.fillText(`[U] SAVE UPLINK (${this.uplinksLeft} LEFT)`, bx + bw / 2, by + 24);
  }
}
