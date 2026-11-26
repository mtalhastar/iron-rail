/** Synthesized sounds, no asset files needed. Replace with real samples later. */
class AudioBus {
  ctx?: AudioContext;
  /** shared context (the music uses it too) */
  get context() { return this.ensure(); }
  private ensure() { if (!this.ctx) this.ctx = new AudioContext(); if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; }
  private noise(dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'lowpass', sweepTo?: number) {
    const c = this.ensure(), n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, c.currentTime); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, c.currentTime + dur);
    const g = c.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(c.destination); src.start();
  }
  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'square', to?: number) {
    const c = this.ensure(), o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
    if (to) o.frequency.exponentialRampToValueAtTime(to, c.currentTime + dur);
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + dur);
  }
  rifle(v = 1) { this.noise(0.28, 3500, 0.7, 0.9 * v, 'lowpass', 300); this.tone(110, 0.12, 0.5 * v, 'sawtooth', 40); }
  alarm() { this.tone(880, 0.35, 0.12, 'square', 660); }
  voice() { this.tone(220, 0.12, 0.1, 'sawtooth', 180); }
  pistolSuppressed() { this.noise(0.12, 1800, 1, 0.25, 'bandpass', 600); }
  empty() { this.tone(900, 0.04, 0.15, 'square'); }
  reload(stage: 'out' | 'in' | 'bolt') { this.tone(stage === 'in' ? 300 : 500, 0.06, 0.2, 'square', stage === 'bolt' ? 900 : 200); this.noise(0.05, 4000, 1, 0.2, 'highpass'); }
  hit() { this.tone(1400, 0.05, 0.12, 'sine'); }
  impact() { this.noise(0.08, 2500, 2, 0.2, 'bandpass'); }
  pin() { this.tone(1800, 0.05, 0.2, 'triangle'); }
  bounce() { this.tone(700, 0.05, 0.15, 'triangle', 300); }
  explosion() { this.noise(1.2, 900, 0.5, 1.4, 'lowpass', 60); this.tone(60, 0.8, 0.9, 'sine', 25); }
  /** Where the player's ears are, for distance-scaled world sounds (guard footsteps). */
  listener?: { x: number; y: number; z: number };
  /** Footstep: a gravel crunch (filtered noise) plus a soft heel thud. v = 0..1 loudness. */
  step(v: number, run = false) {
    if (v < 0.01) return;
    const c = this.ensure(), t = c.currentTime, dur = run ? 0.11 : 0.08, n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) { const e = i / n; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - e, 3) * (Math.random() < 0.12 ? 1.6 : 1); } // grainy: little stones
    const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900 + Math.random() * 900; f.Q.value = 0.9;
    const g = c.createGain(); g.gain.value = 0.32 * v; src.connect(f).connect(g).connect(c.destination); src.start(t);
    const o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(run ? 95 : 80, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.07);
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.28 * v, t + 0.008); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(og).connect(c.destination); o.start(t); o.stop(t + 0.1);
  }
  /** Footstep from somewhere in the world: quieter with distance, silent beyond `range` metres. */
  stepAt(p: { x: number; z: number }, run: boolean, range = 22) {
    const l = this.listener; if (!l) return; const d = Math.hypot(p.x - l.x, p.z - l.z); if (d > range) return;
    this.step(Math.pow(1 - d / range, 1.6) * (run ? 0.55 : 0.35), run);
  }
  zoom() { this.noise(0.15, 1000, 1, 0.1, 'bandpass', 2500); }
}
export const audio = new AudioBus();
