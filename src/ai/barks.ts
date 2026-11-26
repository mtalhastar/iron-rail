import type * as THREE from 'three';

/**
 * Guard callouts ("Who's there?", "Surrender!") using the browser's speech synthesis, plus a short subtitle.
 * Deliberately sparse: one voice at a time, a global gap between lines, a per-guard cooldown and a hearing range.
 */
export type BarkKind = 'suspicious' | 'contact' | 'taunt' | 'search' | 'clear' | 'body' | 'hit';
const LINES: Record<BarkKind, string[]> = {
  suspicious: ["Who's there?", 'Hello?', 'Did you hear that?', 'Show yourself.', 'Something moved over there.'],
  contact: ['There he is!', 'Contact!', 'Drop your weapon!', 'Surrender! Hands up!', 'Intruder!', 'Stop right there!'],
  taunt: ['Come out!', 'Give it up!', "You're surrounded!", 'Surrender and you live!', 'Come here!', 'Nowhere to run!'],
  search: ["Where'd he go?", 'Spread out, find him.', 'Check behind the containers.', 'He was just here.'],
  clear: ["Must've been nothing.", 'All clear.', 'Back to your posts.'],
  body: ['Man down! Man down!', "Someone's been killed here!", 'We have a body!'],
  hit: ["I'm hit!", 'Agh!', 'Taking fire!'],
};
const GAP = 5, PER_GUARD = 12, RANGE = 42;

class Barks {
  enabled = localStorage.ironRailVoices !== 'off';
  private listener?: THREE.Vector3; private last = -1e9; private perGuard = new Map<number, number>();
  private voice?: SpeechSynthesisVoice; private sub?: HTMLElement; private subT?: ReturnType<typeof setTimeout>;
  private lastLine = '';
  setListener(p: THREE.Vector3) {
    this.listener = p; this.sub = document.getElementById('bark') ?? undefined;
    const pick = () => { const vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); this.voice = vs.find(v => /daniel|alex|fred|david|guy|male|ryan|george/i.test(v.name)) ?? vs[0]; };
    if ('speechSynthesis' in window) { pick(); speechSynthesis.addEventListener?.('voiceschanged', pick); }
  }
  setEnabled(on: boolean) { this.enabled = on; localStorage.ironRailVoices = on ? 'on' : 'off'; if (!on && 'speechSynthesis' in window) speechSynthesis.cancel(); }
  /** Returns true when the guard actually spoke. `urgent` lines (contact, body) skip the global gap but still never overlap. */
  say(kind: BarkKind, guardId: number, at: THREE.Vector3, urgent = false) {
    if (!this.enabled || !this.listener) return false;
    const now = performance.now() / 1000, d = at.distanceTo(this.listener);
    if (d > RANGE || (!urgent && now - this.last < GAP) || now - (this.perGuard.get(guardId) ?? -1e9) < PER_GUARD) return false;
    if ('speechSynthesis' in window && speechSynthesis.speaking) return false;
    const pool = LINES[kind].filter(l => l !== this.lastLine), line = pool[Math.floor(Math.random() * pool.length)];
    this.last = now; this.perGuard.set(guardId, now); this.lastLine = line;
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(line); if (this.voice) u.voice = this.voice;
      u.pitch = 0.55 + (guardId % 4) * 0.08; u.rate = kind === 'contact' || kind === 'body' || kind === 'hit' ? 1.15 : 1.0; // each guard sounds a bit different
      u.volume = Math.max(0.15, Math.min(1, 1.1 - d / RANGE));
      speechSynthesis.speak(u);
    }
    if (this.sub) { this.sub.textContent = `Guard: "${line}"`; this.sub.style.opacity = '1'; clearTimeout(this.subT); this.subT = setTimeout(() => this.sub && (this.sub.style.opacity = '0'), 2400); }
    return true;
  }
  stop() { if ('speechSynthesis' in window) speechSynthesis.cancel(); }
}
export const barks = new Barks();
