import { Samples } from './samples';
import { Footsteps, type StepMode, type Surface } from './footsteps';

export type WeaponFoleyStage =
  | 'magRelease'
  | 'magOut'
  | 'magIn'
  | 'magTap'
  | 'slideBack'
  | 'slideFwd'
  | 'pumpBack'
  | 'pumpFwd'
  | 'shellIn'
  | 'fireMode'
  | 'dropMag';

/**
 * Multi-layer tactical audio engine:
 * - Shared white/brown noise buffers (zero per-shot allocations)
 * - Outdoor coastal freight-yard ConvolverNode impulse response (container/warehouse slapback + diffuse tail)
 * - Tactile multi-stage metallic firearm foley, supersonic bullet cracks, dual-horn IGI compound klaxon, and real footsteps.
 */
class AudioBus {
  ctx?: AudioContext;
  get context() { return this.ensure(); }
  private bus?: GainNode;
  private verbSend?: GainNode;
  private master?: GainNode;
  muffle?: BiquadFilterNode;
  private whiteBuf?: AudioBuffer;
  volume = Number(localStorage.ironRailVol ?? '0.85');

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.bus = this.ctx.createGain();
      this.muffle = this.ctx.createBiquadFilter();
      this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.5;
      this.master = this.ctx.createGain(); this.master.gain.value = this.volume;
      this.bus.connect(this.muffle).connect(this.master).connect(this.ctx.destination);

      // Shared 1.6 s broadband noise buffer
      const rate = this.ctx.sampleRate, n = Math.floor(rate * 1.6);
      this.whiteBuf = this.ctx.createBuffer(1, n, rate);
      const d = this.whiteBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;

      // Synthesize a 1.35 s stereo coastal freight-yard impulse response (container slapbacks at 42ms, 86ms, 148ms + air tail)
      const irLen = Math.floor(rate * 1.35);
      const ir = this.ctx.createBuffer(2, irLen, rate);
      for (let ch = 0; ch < 2; ch++) {
        const cd = ir.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < irLen; i++) {
          const t = i / rate;
          const raw = Math.random() * 2 - 1;
          lp += (raw - lp) * Math.max(0.08, 0.48 - t * 0.28);
          let env = Math.exp(-t * 3.4) * 0.34;
          // Distinct early slapback echoes off steel containers & warehouse walls
          const e1 = t - (ch === 0 ? 0.041 : 0.047);
          const e2 = t - (ch === 0 ? 0.089 : 0.082);
          const e3 = t - (ch === 0 ? 0.152 : 0.161);
          if (e1 > 0 && e1 < 0.018) env += Math.exp(-e1 * 180) * 0.55;
          if (e2 > 0 && e2 < 0.024) env += Math.exp(-e2 * 140) * 0.38;
          if (e3 > 0 && e3 < 0.03) env += Math.exp(-e3 * 110) * 0.24;
          cd[i] = lp * env;
        }
      }
      const conv = this.ctx.createConvolver(); conv.buffer = ir;
      const verbHP = this.ctx.createBiquadFilter(); verbHP.type = 'highpass'; verbHP.frequency.value = 220;
      const verbGain = this.ctx.createGain(); verbGain.gain.value = 0.34;
      this.verbSend = this.ctx.createGain();
      this.verbSend.connect(verbHP).connect(conv).connect(verbGain).connect(this.bus);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    localStorage.ironRailVol = this.volume.toFixed(2);
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
  }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  /** The shared output every sound connects to (never connect directly to ctx.destination). */
  get out() { this.ensure(); return this.bus!; }

  private noise(dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'lowpass', sweepTo?: number, pan = 0, delay = 0, wet = 0) {
    if (vol < 0.002) return;
    const c = this.ensure(), t0 = c.currentTime + delay;
    const src = c.createBufferSource(); src.buffer = this.whiteBuf!;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(Math.max(0.0002, vol), t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let tail: AudioNode = g;
    if (Math.abs(pan) > 0.02) {
      const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); tail = p;
    }
    src.connect(f).connect(g);
    tail.connect(this.bus!);
    if (wet > 0.01 && this.verbSend) {
      const wg = c.createGain(); wg.gain.value = wet;
      tail.connect(wg).connect(this.verbSend);
    }
    const maxOff = Math.max(0, 1.52 - dur);
    src.start(t0, Math.random() * maxOff, dur + 0.02);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'square', to?: number, delay = 0, pan = 0, wet = 0) {
    if (vol < 0.002) return;
    const c = this.ensure(), t0 = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(18, to), t0 + dur);
    g.gain.setValueAtTime(Math.max(0.0002, vol), t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let tail: AudioNode = g;
    if (Math.abs(pan) > 0.02) {
      const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); tail = p;
    }
    o.connect(g);
    tail.connect(this.bus!);
    if (wet > 0.01 && this.verbSend) {
      const wg = c.createGain(); wg.gain.value = wet;
      tail.connect(wg).connect(this.verbSend);
    }
    o.start(t0); o.stop(t0 + dur + 0.015);
  }

  private bankRef?: Samples;
  get bank() { return (this.bankRef ??= new Samples(this.ensure())); }
  /** 1 outdoors at dusk; rain lowers it (wet air and noise floor). */
  private at(p?: { x: number; z: number }) {
    const l = this.listener; if (!p || !l) return { d: 0, pan: 0 };
    const dx = p.x - l.pos.x, dz = p.z - l.pos.z, d = Math.hypot(dx, dz); return { d, pan: d > 0.5 ? ((dx * Math.cos(l.yaw) - dz * Math.sin(l.yaw)) / d) * 0.85 : 0 };
  }
  /** Recorded shot. Distance rolls off the highs and adds yard echo. Returns false until the recordings are in. */
  private gun(name: string, vol: number, pan = 0, dist = 0, wet = 0.35, rate = 1) {
    const c = this.ensure(), g = c.createGain(), f = c.createBiquadFilter(), p = c.createStereoPanner(); f.type = 'lowpass'; f.frequency.value = Math.max(900, 19000 * Math.exp(-dist / 48)); g.gain.value = vol * (0.93 + Math.random() * 0.1); p.pan.value = pan;
    if (!this.bank.play('sfx', this.bank.pick('sfx', name), f, rate * (0.97 + Math.random() * 0.06), dist / 343)) return false;
    f.connect(g).connect(p).connect(this.bus!); if (this.verbSend) { const w = c.createGain(); w.gain.value = wet + Math.min(0.6, dist / 90); p.connect(w).connect(this.verbSend); } return true;
  }
  /** A guard's gun going off somewhere in the yard. */
  gunAt(kind: 'rifle' | 'sniper', p: { x: number; z: number }) {
    const { d, pan } = this.at(p);
    if (kind === 'sniper') { if (!this.gun('sups', 0.75 / (1 + d / 60), pan, d * 0.4, 0.15)) this.sniperSuppressed(Math.max(0.45, 1.1 - d / 160), pan); }
    else if (!this.gun('ak', 0.85 / (1 + d / 32), pan, d)) this.rifle(Math.max(0.08, 0.55 - d / 120), pan);
  }
  /** Speech from a place: quieter, duller and more echoey with distance. Music ducks under it. */
  speak(file: string, id: string, p: { x: number; z: number } | null, vol = 1, range = 46) {
    const { d, pan } = this.at(p ?? undefined), c = this.ensure(), g = c.createGain(), f = c.createBiquadFilter(), sp = c.createStereoPanner(); if (p && d > range) return null;
    g.gain.value = p ? (vol * Math.pow(1 - d / range, 1.15)) / (1 + d / 22) : vol; f.type = 'lowpass'; f.frequency.value = p ? Math.max(1500, 15000 * Math.exp(-d / 24)) : 16000; sp.pan.value = pan;
    const h = this.bank.play(file, id, f, p ? 0.985 + Math.random() * 0.03 : 1); if (!h) return null;
    f.connect(g).connect(sp).connect(this.bus!); if (p && this.verbSend) { const w = c.createGain(); w.gain.value = 0.12 + Math.min(0.5, d / 60); sp.connect(w).connect(this.verbSend); }
    this.duckUntil = Math.max(this.duckUntil, c.currentTime + h.len); return h;
  }
  /** Music reads this: 1 normally, lower while somebody is talking. */
  duckUntil = 0;
  get duck() { return this.ctx && this.ctx.currentTime < this.duckUntil ? 0.45 : 1; }

  // ---- Firearms with punchy sub-bass, supersonic crack, mechanical bolt clack & outdoor yard reverb
  pistolSuppressed() {
    if (this.gun('sup', 0.62, 0, 0, 0.06)) { this.noise(0.028, 5400, 2.2, 0.07, 'bandpass', 3200, 0, 0.04); return; }
    // Tight baffle "thwip" + muted sub thump + crisp metallic slide cycle clack
    this.noise(0.075, 2400, 1.4, 0.34, 'bandpass', 620, 0, 0, 0.08);
    this.tone(165, 0.052, 0.24, 'triangle', 58);
    this.noise(0.028, 5400, 2.2, 0.14, 'bandpass', 3200, 0, 0.032);
    this.tone(1850, 0.018, 0.06, 'sine', 1100, 0.035);
  }
  rifle(v = 1, pan = 0) {
    if (this.gun('ak', 0.95 * v, pan, 0, 0.4)) { this.tone(118, 0.1, 0.3 * v, 'sine', 40, 0, pan); return; }
    // Sharp supersonic crack + chest punch + bolt carrier slap + coastal yard slapback tail
    this.noise(0.045, 4800, 0.9, 0.92 * v, 'bandpass', 1400, pan, 0, 0.85);
    this.noise(0.32, 3200, 0.65, 0.95 * v, 'lowpass', 220, pan, 0.004, 0.95);
    this.tone(132, 0.12, 0.62 * v, 'sawtooth', 38, 0, pan, 0.35);
    if (v > 0.7) this.noise(0.03, 5800, 2.4, 0.18 * v, 'bandpass', 3600, pan, 0.042);
  }
  smg(v = 0.75) {
    if (this.bank.has('sfx')) { this.gun('smg', 0.5 * v, 0, 40, 0.1); return; }
    this.noise(0.038, 5100, 1.0, 0.76 * v, 'bandpass', 1650, 0, 0, 0.72);
    this.noise(0.21, 3800, 0.75, 0.74 * v, 'lowpass', 340, 0, 0.003, 0.78);
    this.tone(158, 0.085, 0.44 * v, 'sawtooth', 48);
    this.noise(0.024, 6200, 2.6, 0.15 * v, 'bandpass', 4100, 0, 0.032);
  }
  shotgun() {
    if (this.gun('sg', 1.05, 0, 0, 0.5)) { this.tone(84, 0.18, 0.5, 'sine', 30); return; }
    this.noise(0.06, 3600, 0.7, 1.15, 'bandpass', 950, 0, 0, 1.1);
    this.noise(0.48, 2500, 0.52, 1.25, 'lowpass', 130, 0, 0.005, 1.15);
    this.tone(92, 0.21, 0.85, 'sawtooth', 28, 0, 0, 0.45);
  }
  sniper(v = 1, pan = 0) {
    if (this.gun(v < 0.9 ? 'acp' : 'snp', 1.05 * v, pan, 0, 0.5)) { this.tone(100, 0.16, 0.45 * v, 'sine', 32, 0, pan); return; }
    // Thunderous SVD Dragunov 7.62x54R crack + deep low-end cannon + long rolling yard echo
    this.noise(0.055, 5600, 0.85, 1.15 * v, 'bandpass', 1600, pan, 0, 1.25);
    this.noise(0.56, 2900, 0.55, 1.2 * v, 'lowpass', 145, pan, 0.004, 1.35);
    this.tone(108, 0.22, 0.82 * v, 'sawtooth', 29, 0, pan, 0.55);
    if (v > 0.65) {
      this.noise(0.035, 6100, 2.4, 0.22 * v, 'bandpass', 3400, pan, 0.055);
      this.tone(2400, 0.028, 0.07 * v, 'triangle', 1450, 0.058, pan);
    }
  }

  /** Suppressed marksman rifle: heavy muffled thump and gas hiss, bolt clack, faint downrange crack. No boom, no yard echo. */
  sniperSuppressed(v = 1, pan = 0) {
    if (this.gun('sups', 0.7 * v, pan, 0, 0.1)) { this.noise(0.035, 4300, 2.4, 0.1 * v, 'bandpass', 2700, pan, 0.07); return; }
    this.noise(0.13, 1500, 0.9, 0.42 * v, 'bandpass', 380, pan, 0, 0.1);
    this.tone(118, 0.085, 0.34 * v, 'triangle', 44, 0, pan);
    this.noise(0.022, 5200, 1.8, 0.1 * v, 'bandpass', 2600, pan, 0.012, 0.18);
    this.noise(0.035, 4300, 2.4, 0.13 * v, 'bandpass', 2700, pan, 0.06);
    this.tone(1650, 0.022, 0.05 * v, 'triangle', 1050, 0.066, pan);
  }

  /** Supersonic whip-crack + Doppler whiz when an enemy bullet passes near the player's head. */
  bulletWhiz(pan = 0, closeness = 0.7) {
    const v = Math.max(0.08, Math.min(1, closeness));
    this.noise(0.028, 5200, 1.8, 0.42 * v, 'bandpass', 2200, pan);
    this.tone(2600 + Math.random() * 700, 0.11, 0.16 * v, 'sine', 620, 0.008, pan);
    this.noise(0.095, 2900, 2.2, 0.22 * v, 'bandpass', 680, pan, 0.01);
  }

  /** Tactile multi-stage physical weapon reload & handling foley (replaces old 8-bit square beeps). */
  weaponFoley(stage: WeaponFoleyStage) {
    switch (stage) {
      case 'magRelease':
        this.tone(1950, 0.018, 0.14, 'triangle', 1250);
        this.noise(0.025, 4800, 2.5, 0.16, 'bandpass', 2600);
        break;
      case 'magOut':
        this.noise(0.11, 2400, 1.6, 0.22, 'bandpass', 1350);
        this.tone(420, 0.045, 0.11, 'triangle', 260, 0.02);
        break;
      case 'dropMag':
        this.tone(780, 0.045, 0.12, 'triangle', 510, 0.24);
        this.noise(0.04, 3200, 2.2, 0.14, 'bandpass', 1800, 0.1, 0.24);
        this.tone(640, 0.035, 0.08, 'triangle', 420, 0.34);
        break;
      case 'magIn':
        this.noise(0.075, 1950, 1.4, 0.24, 'bandpass', 2800);
        this.tone(185, 0.055, 0.26, 'sine', 92, 0.035);
        this.tone(2250, 0.022, 0.15, 'triangle', 1550, 0.042);
        break;
      case 'magTap':
        this.tone(145, 0.05, 0.24, 'sine', 74);
        this.noise(0.032, 1600, 1.3, 0.2, 'lowpass', 620);
        break;
      case 'slideBack':
        this.noise(0.065, 4400, 1.8, 0.26, 'bandpass', 2900);
        this.tone(1480, 0.028, 0.13, 'sawtooth', 980, 0.015);
        break;
      case 'slideFwd':
        this.noise(0.052, 5200, 1.6, 0.34, 'bandpass', 2400);
        this.tone(2380, 0.026, 0.18, 'triangle', 1320);
        this.tone(260, 0.045, 0.2, 'sine', 110, 0.008);
        break;
      case 'pumpBack':
        this.noise(0.085, 3400, 1.5, 0.32, 'bandpass', 2100);
        this.tone(920, 0.04, 0.14, 'sawtooth', 620, 0.01);
        break;
      case 'pumpFwd':
        this.noise(0.075, 4100, 1.6, 0.36, 'bandpass', 2700);
        this.tone(1760, 0.03, 0.18, 'triangle', 1180, 0.012);
        this.tone(210, 0.045, 0.2, 'sine', 95, 0.015);
        break;
      case 'shellIn':
        this.noise(0.045, 3100, 2.0, 0.22, 'bandpass', 1900);
        this.tone(1620, 0.022, 0.14, 'triangle', 2280, 0.018);
        break;
      case 'fireMode':
        this.tone(2650, 0.016, 0.14, 'triangle', 1850);
        this.noise(0.015, 5500, 3.0, 0.12, 'bandpass');
        break;
    }
  }

  /** Legacy 3-stage reload alias kept compatible for medkit/crate interactions, routed to tactile foley. */
  reload(stage: 'out' | 'in' | 'bolt') {
    this.weaponFoley(stage === 'out' ? 'magOut' : stage === 'in' ? 'magIn' : 'slideFwd');
  }

  /** Authentic IGI 2 dual-horn industrial compound klaxon siren, spatialized from the nearest speaker pole. */
  klaxonAt(at?: { x: number; y: number; z: number }) {
    let vol = 0.22, pan = 0;
    if (at && this.listener) {
      const dx = at.x - this.listener.pos.x, dz = at.z - this.listener.pos.z, d = Math.hypot(dx, dz);
      vol = d > 135 ? 0.04 : 0.05 + Math.pow(Math.max(0, 1 - d / 135), 1.15) * 0.24;
      pan = d > 0.5 ? ((dx * Math.cos(this.listener.yaw) - dz * Math.sin(this.listener.yaw)) / d) * 0.78 : 0;
    }
    const c = this.ensure(), t0 = c.currentTime, dur = 0.92;
    const g = c.createGain(), lp = c.createBiquadFilter(), p = c.createStereoPanner();
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(1450, t0); lp.Q.value = 1.4;
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.gain.setValueAtTime(0.0002, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.14);
    g.gain.setValueAtTime(vol * 0.92, t0 + 0.58);
    g.gain.exponentialRampToValueAtTime(0.0002, t0 + dur);
    for (const [fStart, fPeak, fEnd, mul] of [[370, 442, 345, 0.65], [444, 528, 412, 0.52]] as const) {
      const o = c.createOscillator(), og = c.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(fStart, t0);
      o.frequency.exponentialRampToValueAtTime(fPeak, t0 + 0.22);
      o.frequency.setValueAtTime(fPeak, t0 + 0.56);
      o.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);
      og.gain.value = mul;
      o.connect(og).connect(lp);
      o.start(t0); o.stop(t0 + dur + 0.02);
    }
    lp.connect(g).connect(p).connect(this.bus!);
    if (this.verbSend) {
      const wg = c.createGain(); wg.gain.value = 0.75;
      p.connect(wg).connect(this.verbSend);
    }
  }
  alarm() { this.klaxonAt(); }

  panelSabotage() {
    this.noise(0.18, 4800, 1.8, 0.36, 'bandpass', 1400);
    this.tone(1900, 0.06, 0.18, 'sawtooth', 320);
    this.tone(120, 0.09, 0.22, 'triangle', 55, 0.04);
  }
  panelDeactivate() {
    this.tone(680, 0.07, 0.2, 'triangle', 520);
    this.tone(480, 0.14, 0.22, 'sine', 210, 0.06);
    this.noise(0.06, 2200, 1.5, 0.18, 'lowpass', 600);
  }
  doorMove(open: boolean) {
    this.noise(0.16, open ? 1200 : 950, 1.4, 0.18, 'bandpass', open ? 1850 : 480);
    this.tone(open ? 240 : 165, 0.09, 0.16, 'triangle', open ? 310 : 82, open ? 0.02 : 0.08);
  }
  ziplineSlide() {
    this.noise(0.09, 3400, 2.6, 0.11, 'bandpass', 3900);
  }
  thermalToggle(on: boolean) {
    this.tone(on ? 920 : 1840, 0.16, 0.12, 'sine', on ? 2480 : 680);
    this.noise(0.08, 2800, 1.8, 0.08, 'bandpass', on ? 4400 : 1200);
  }

  empty() { this.tone(1450, 0.024, 0.15, 'triangle', 880); this.noise(0.018, 4600, 2.8, 0.12, 'bandpass'); }
  hit() { this.tone(1350, 0.045, 0.13, 'sine', 950); }
  headshot() { this.tone(2150, 0.065, 0.2, 'triangle', 1450); this.tone(980, 0.08, 0.16, 'sine', 420, 0.02); this.noise(0.045, 5200, 2, 0.16, 'bandpass'); }
  kill() { this.tone(140, 0.12, 0.22, 'sine', 52); }
  takedown() { this.noise(0.14, 1400, 0.9, 0.34, 'bandpass', 420); this.tone(115, 0.1, 0.28, 'sine', 44, 0.04); }
  clink(at?: { x: number; y: number; z: number }) {
    let vol = 0.22, pan = 0;
    if (at && this.listener) {
      const dx = at.x - this.listener.pos.x, dz = at.z - this.listener.pos.z, d = Math.hypot(dx, dz);
      vol = d > 28 ? 0 : Math.pow(1 - d / 28, 1.4) * 0.26;
      pan = d > 0.2 ? ((dx * Math.cos(this.listener.yaw) - dz * Math.sin(this.listener.yaw)) / d) * 0.85 : 0;
    }
    if (vol < 0.005) return;
    this.tone(3100 + Math.random() * 500, 0.07, vol, 'sine', 2400, 0, pan);
    this.tone(4850 + Math.random() * 400, 0.045, vol * 0.65, 'triangle', 3900, 0.012, pan);
    this.noise(0.03, 5500, 3, vol * 0.5, 'bandpass', undefined, pan);
  }
  cameraBreak() { this.noise(0.22, 4600, 1.6, 0.42, 'bandpass', 1200, 0, 0, 0.4); this.tone(1600, 0.09, 0.18, 'sawtooth', 260); }
  tag() { this.tone(1320, 0.045, 0.09, 'sine', 1760); this.tone(1980, 0.055, 0.08, 'sine', 2040, 0.045); }
  truckStart() { this.tone(68, 0.45, 0.35, 'sawtooth', 92); this.tone(86, 1.1, 0.32, 'sawtooth', 112, 0.38); this.noise(1.2, 420, 0.8, 0.35, 'lowpass', 220); }
  /** Bullet strike, by what it hit. */
  impact(kind: 'hard' | 'metal' | 'wood' | 'dirt' = 'hard') {
    if (kind === 'metal') { this.noise(0.05, 4200, 2, 0.24, 'bandpass'); this.tone(1700 + Math.random() * 900, 0.16, 0.09, 'triangle', 900); if (Math.random() < 0.3) this.tone(3200, 0.34, 0.045, 'sine', 1100, 0.02); }
    else if (kind === 'wood') { this.noise(0.06, 1500, 1.6, 0.26, 'bandpass', 700); this.tone(210, 0.06, 0.14, 'triangle', 120); }
    else if (kind === 'dirt') { this.noise(0.11, 750, 0.9, 0.3, 'lowpass', 260); this.noise(0.16, 3200, 1, 0.05, 'bandpass', undefined, 0, 0.05); }
    else { this.noise(0.06, 2600, 1.6, 0.24, 'bandpass'); this.noise(0.12, 5200, 2, 0.06, 'bandpass', undefined, 0, 0.03); }
  }
  /** Bullet or blade into a body: a dull wet thud, kept low. */
  flesh(at?: { x: number; z: number }) { const { d, pan } = this.at(at), v = 1 / (1 + d / 18); this.noise(0.07, 620, 1, 0.34 * v, 'lowpass', 180, pan); this.noise(0.09, 1700, 1.4, 0.11 * v, 'bandpass', 700, pan, 0.012); }
  /** A body hitting the ground: gear, then weight. */
  bodyFall(at: { x: number; z: number }) { const { d, pan } = this.at(at), v = Math.max(0, 1 - d / 40); this.noise(0.16, 420, 0.8, 0.4 * v, 'lowpass', 110, pan); this.noise(0.08, 2600, 1.4, 0.1 * v, 'bandpass', 1400, pan, 0.03); this.tone(74, 0.12, 0.3 * v, 'sine', 40, 0, pan); }
  /** Recorded ambience loop, once loaded. */
  loop(name: 'wind' | 'rain') { return this.bank.loops[name]; }
  powerDown() { this.tone(100, 1.5, 0.3, 'sawtooth', 24); this.noise(0.25, 1800, 1, 0.3, 'bandpass', 300); this.tone(50, 0.9, 0.2, 'sine', 20, 0.1); }
  thunder() { const t = 0.2 + Math.random() * 1.6; this.noise(1.5, 220, 0.5, 0.5, 'lowpass', 60, Math.random() - 0.5, t, 0.8); this.noise(1.5, 110, 0.5, 0.45, 'lowpass', 40, Math.random() - 0.5, t + 0.7, 0.8); }
  pin() { this.tone(1800, 0.05, 0.2, 'triangle'); }
  bounce() { this.tone(700, 0.05, 0.16, 'triangle', 300); }
  explosion() {
    this.noise(0.08, 2800, 0.7, 1.3, 'bandpass', 520, 0, 0, 1.3);
    this.noise(1.45, 920, 0.48, 1.45, 'lowpass', 48, 0, 0.01, 1.4);
    this.tone(62, 0.92, 0.95, 'sine', 22);
  }

  listener?: { pos: { x: number; y: number; z: number }; yaw: number };
  surfaceAt: (x: number, y: number, z: number) => Surface = () => 'gravel';
  private feet?: Footsteps;
  initFootsteps() { this.bank.load(); if (!this.feet) this.feet = new Footsteps(this.ensure(), this.bus!, this.bank); }
  step(v: number, mode: StepMode | boolean = false, surface?: Surface) {
    if (v < 0.01) return;
    this.initFootsteps();
    const p = this.listener?.pos;
    this.feet!.play(surface ?? (p ? this.surfaceAt(p.x, p.y, p.z) : 'gravel'), mode, v);
  }
  stepAt(p: { x: number; y: number; z: number }, run: boolean, range = 24) {
    const l = this.listener;
    if (!l || !this.feet) return;
    const dx = p.x - l.pos.x, dz = p.z - l.pos.z, d = Math.hypot(dx, dz);
    if (d > range) return;
    const pan = d > 0.1 ? ((dx * Math.cos(l.yaw) - dz * Math.sin(l.yaw)) / d) * 0.82 : 0;
    this.feet.play(this.surfaceAt(p.x, p.y, p.z), run ? 'run' : 'walk', Math.pow(1 - d / range, 1.55) * (run ? 0.62 : 0.42), pan);
  }
  zoom() { this.noise(0.12, 1100, 1.4, 0.09, 'bandpass', 2500); this.tone(1420, 0.025, 0.05, 'sine', 1680); }
}
export const audio = new AudioBus();
