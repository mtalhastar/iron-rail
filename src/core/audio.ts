import { Footsteps, type Surface } from './footsteps';
/** Synthesized sounds, no asset files needed. Replace with real samples later. */
class AudioBus {
  ctx?: AudioContext;
  /** shared context (the music uses it too) */
  get context() { return this.ensure(); }
  private bus?: GainNode; muffle?: BiquadFilterNode;
  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      // every sound goes through one bus with a low-pass, so low health or a nearby blast can muffle the whole world
      this.bus = this.ctx.createGain(); this.muffle = this.ctx.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.5;
      this.bus.connect(this.muffle).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx;
  }
  /** The shared output every sound should connect to (instead of ctx.destination). */
  get out() { this.ensure(); return this.bus!; }
  private noise(dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'lowpass', sweepTo?: number) {
    const c = this.ensure(), n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, c.currentTime); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, c.currentTime + dur);
    const g = c.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(this.bus!); src.start();
  }
  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'square', to?: number) {
    const c = this.ensure(), o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
    if (to) o.frequency.exponentialRampToValueAtTime(to, c.currentTime + dur);
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    o.connect(g).connect(this.bus!); o.start(); o.stop(c.currentTime + dur);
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
  /** The player (position + facing), for distance and left/right of world sounds such as guard footsteps. */
  listener?: { pos: { x: number; y: number; z: number }; yaw: number };
  /** What the ground is made of at a point (set from the level at start-up). */
  surfaceAt: (x: number, y: number, z: number) => Surface = () => 'gravel';
  private feet?: Footsteps;
  /** Build the footstep bank (call from a user gesture, e.g. DEPLOY, so there is no hitch mid-game). */
  initFootsteps() { if (!this.feet) this.feet = new Footsteps(this.ensure(), this.bus!); }
  /** The player's own step. v = 0..1 loudness. */
  step(v: number, run = false, surface?: Surface) {
    if (v < 0.01) return; this.initFootsteps();
    const p = this.listener?.pos; this.feet!.play(surface ?? (p ? this.surfaceAt(p.x, p.y, p.z) : 'gravel'), run, v);
  }
  /** A step somewhere in the world: quieter with distance, panned left/right relative to where the player faces. */
  stepAt(p: { x: number; y: number; z: number }, run: boolean, range = 22) {
    const l = this.listener; if (!l || !this.feet) return; const dx = p.x - l.pos.x, dz = p.z - l.pos.z, d = Math.hypot(dx, dz); if (d > range) return;
    const pan = d > 0.1 ? ((dx * Math.cos(l.yaw) - dz * Math.sin(l.yaw)) / d) * 0.8 : 0;
    this.feet.play(this.surfaceAt(p.x, p.y, p.z), run, Math.pow(1 - d / range, 1.6) * (run ? 0.55 : 0.38), pan);
  }
  zoom() { this.noise(0.15, 1000, 1, 0.1, 'bandpass', 2500); }
}
export const audio = new AudioBus();
