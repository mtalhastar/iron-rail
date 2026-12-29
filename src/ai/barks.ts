import type * as THREE from 'three';

/**
 * Guard callouts ("Who's there?", "Running for the alarm!") using browser speech synthesis + subtitle.
 * Throttled so voices never overlap and stay crisp in combat.
 */
export type BarkKind = 'suspicious' | 'contact' | 'taunt' | 'search' | 'clear' | 'body' | 'hit' | 'alarm' | 'alarmRun' | 'panelDead' | 'grenade' | 'lure';
const LINES: Record<BarkKind, string[]> = {
  suspicious: ["Who's there?", 'Hello?', 'Did you hear that?', 'Show yourself.', 'Something moved over there.'],
  contact: ['There he is!', 'Contact!', 'Drop your weapon!', 'Intruder spotted!', 'Open fire!'],
  taunt: ['Come out!', 'Give it up!', "You're pinned down!", 'Flank around him!', 'Nowhere to run!'],
  search: ["Where'd he go?", 'Spread out, sweep the rooms!', 'Check behind the containers.', 'He was right here.'],
  clear: ["Must've been nothing.", 'Sector clear.', 'Back to your posts.'],
  body: ['Man down! Man down!', "Someone's been killed here!", 'We have a dead sentry — hit the alarm!'],
  hit: ["I'm hit!", 'Agh!', 'Taking fire!'],
  alarm: ['Alarm triggered! All units converge!', 'Command, base alarm is active — deploy barracks squad!'],
  alarmRun: ['Going for the alarm switch!', 'Cover me, hitting the alarm panel!', 'Sounding the compound alarm!'],
  panelDead: ["Alarm box is sabotaged — wires are cut!", "This alarm panel's dead!"],
  grenade: ['Flushing him out — grenade!', 'Frag out! Flush that cover!', 'Throwing grenade!'],
  lure: ['What was that?', 'Check that noise.', 'Did you hear metal clink?'],
};
const GAP = 4.5, PER_GUARD = 10, RANGE = 46;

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
  say(kind: BarkKind, guardId: number, at: THREE.Vector3, urgent = false) {
    if (!this.enabled || !this.listener) return false;
    const now = performance.now() / 1000, d = at.distanceTo(this.listener);
    if (d > RANGE || (!urgent && now - this.last < GAP) || (!urgent && now - (this.perGuard.get(guardId) ?? -1e9) < PER_GUARD)) return false;
    if ('speechSynthesis' in window && speechSynthesis.speaking && !urgent) return false;
    const pool = LINES[kind].filter(l => l !== this.lastLine), line = pool[Math.floor(Math.random() * pool.length)];
    this.last = now; this.perGuard.set(guardId, now); this.lastLine = line;
    if ('speechSynthesis' in window) {
      if (urgent && speechSynthesis.speaking) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(line); if (this.voice) u.voice = this.voice;
      u.pitch = 0.55 + (guardId % 4) * 0.08;
      u.rate = kind === 'contact' || kind === 'body' || kind === 'hit' || kind === 'alarmRun' || kind === 'grenade' ? 1.16 : 1.0;
      u.volume = Math.max(0.15, Math.min(1, 1.1 - d / RANGE));
      speechSynthesis.speak(u);
    }
    if (this.sub) { this.sub.textContent = `Guard: "${line}"`; this.sub.style.opacity = '1'; clearTimeout(this.subT); this.subT = setTimeout(() => this.sub && (this.sub.style.opacity = '0'), 2500); }
    return true;
  }
  stop() { if ('speechSynthesis' in window) speechSynthesis.cancel(); }
}
export const barks = new Barks();
