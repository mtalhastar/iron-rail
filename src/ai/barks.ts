import type * as THREE from 'three';
import { audio } from '../core/audio';
import { GUARD_LINES, VOICES, type BarkKind } from './voiceLines';
export type { BarkKind } from './voiceLines';

/** What the game cuts off mid-sentence for. */
const RANK: Partial<Record<BarkKind, number>> = { hit: 2, contact: 3, body: 3, alarmRun: 3, alarm: 3, grenade: 4, panelDead: 2, taunt: 1, report: 2, power: 2 };
const GAP = 4.5, PER_GUARD = 10, RANGE = 46;

/** Guard speech: recorded lines from four actors, placed in the world, with a subtitle. Throttled so people do not talk over each other. */
class Barks {
  enabled = localStorage.ironRailVoices !== 'off';
  private listener?: THREE.Vector3; private last = -1e9; private perGuard = new Map<number, number>();
  private sub?: HTMLElement; private subT?: ReturnType<typeof setTimeout>; private lastLine = ''; private cur?: { src: AudioBufferSourceNode; end: number; rank: number };
  setListener(p: THREE.Vector3) { this.listener = p; this.sub = document.getElementById('bark') ?? undefined; }
  setEnabled(on: boolean) { this.enabled = on; localStorage.ironRailVoices = on ? 'on' : 'off'; if (!on) this.stop(); }
  say(kind: BarkKind, guardId: number, at: THREE.Vector3, urgent = false) {
    if (!this.enabled || !this.listener) return false;
    const now = performance.now() / 1000, d = at.distanceTo(this.listener), rank = RANK[kind] ?? 0;
    if (d > RANGE || (!urgent && (now - this.last < GAP || now - (this.perGuard.get(guardId) ?? -1e9) < PER_GUARD))) return false;
    if (this.cur && now < this.cur.end) { if (rank <= this.cur.rank) return false; this.stop(); }
    const pool = GUARD_LINES[kind].map((t, i) => [t, i] as const).filter(([t]) => t !== this.lastLine || GUARD_LINES[kind].length < 2), [line, i] = pool[Math.floor(Math.random() * pool.length)];
    const h = audio.speak(`g${guardId % VOICES}`, `${kind}${i}`, at, rank ? 1.5 : 1.15, RANGE + 4);
    this.last = now; this.perGuard.set(guardId, now); this.lastLine = line; if (h) this.cur = { src: h.src, end: now + h.len, rank };
    if (this.sub) { this.sub.textContent = `Guard: "${line}"`; this.sub.style.opacity = '1'; clearTimeout(this.subT); this.subT = setTimeout(() => this.sub && (this.sub.style.opacity = '0'), Math.max(2200, (h?.len ?? 2) * 1000 + 500)); }
    return true;
  }
  stop() { try { this.cur?.src.stop(); } catch { /* already ended */ } this.cur = undefined; }
}
export const barks = new Barks();
