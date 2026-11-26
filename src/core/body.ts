import { audio } from './audio';

/**
 * The player's body as sound: breathing that follows exertion (and stops while holding breath, with a gasp after),
 * a heartbeat and muffled hearing at low health, and temporary deafness + ear ringing after a close explosion.
 */
export interface BodyState { exertion: number; holding: boolean; gasp: boolean; health: number; alive: boolean }

export class BodySounds {
  private ctx = audio.context; private out = audio.out; private noise: AudioBuffer;
  private nextBreath = 0; private nextBeat = 0; private deaf = 0;
  constructor() {
    const c = this.ctx; this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  private breath(t: number, dur: number, freq: number, vol: number) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = freq * (0.9 + Math.random() * 0.2); f.Q.value = 1.4;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  private beat(t: number, vol: number) {
    for (const [dt, v] of [[0, 1], [0.16, 0.6]]) { // lub-dub
      const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(58, t + dt); o.frequency.exponentialRampToValueAtTime(34, t + dt + 0.14);
      g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(vol * v, t + dt + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.2);
      o.connect(g).connect(this.out); o.start(t + dt); o.stop(t + dt + 0.25);
    }
  }
  /** A blast nearby: amount 0..1. Muffles everything and rings (the ringing itself is not muffled). */
  deafen(amount: number) {
    this.deaf = Math.max(this.deaf, amount); const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = 3700 + Math.random() * 300; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * amount, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8 * amount + 0.4);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 3.4);
  }
  update(dt: number, s: BodyState) {
    const c = this.ctx, now = c.currentTime;
    // hearing: muffled when badly hurt, much more right after a blast
    this.deaf = Math.max(0, this.deaf - dt * 0.35);
    const hurt = s.alive ? Math.max(0, (40 - s.health) / 40) : 1;
    const cutoff = Math.min(20000 * Math.pow(0.06, hurt), 20000 * Math.pow(0.015, this.deaf));
    audio.muffle?.frequency.setTargetAtTime(Math.max(300, cutoff), now, 0.15);
    if (!s.alive) return;
    // breathing: faster and louder with exertion; silent while holding breath; a gasp when letting go
    if (s.gasp) { this.breath(now, 0.5, 1500, 0.12); this.breath(now + 0.55, 0.7, 750, 0.1); this.nextBreath = now + 1.4; }
    if (!s.holding && now >= this.nextBreath) {
      const e = s.exertion, period = 4.2 - e * 3.1;
      if (e > 0.12) { this.breath(now, period * 0.38, 1500, 0.02 + e * 0.07); this.breath(now + period * 0.45, period * 0.45, 760, 0.03 + e * 0.1); }
      this.nextBreath = now + period;
    }
    // heartbeat under 40 health
    if (hurt > 0 && now >= this.nextBeat) { this.beat(now, 0.15 + hurt * 0.35); this.nextBeat = now + 60 / (72 + hurt * 60); }
  }
}
