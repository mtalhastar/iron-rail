import { audio } from './audio';
import { inIndoorShadow } from '../world/lighting';

/**
 * Background soundscape, mostly synthesised: gusting wind, waves on the south shore, gulls over the water,
 * a rare distant train horn, a pump humming by the fuel tanks. Recorded wind and rain take over from the synthesised wind once loaded.
 * Positional sounds get distance fall-off and left/right pan relative to where the player is facing.
 */
type V = { x: number; y: number; z: number };
export interface AmbienceSources { coastZ: number; hums: V[] }

export class Ambience {
  private ctx = audio.context; private out = audio.out; private noise: AudioBuffer;
  private wind: { g: GainNode; f: BiquadFilterNode }; private sea: { g: GainNode; p: StereoPannerNode };
  private hums: { g: GainNode; p: StereoPannerNode; at: V }[] = [];
  private t = 0; private nextGull = 6; private nextHorn = 40 + Math.random() * 40; private gust = 0; private gustTarget = 0; private wave = 0;
  private shoreTmp: V = { x: 0, y: 0, z: 0 };
  private placeTmp = { vol: 0, pan: 0 };
  constructor(private src: AmbienceSources) {
    const c = this.ctx; this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = this.noise.getChannelData(0);
    let b = 0; for (let i = 0; i < d.length; i++) { b = 0.985 * b + 0.15 * (Math.random() * 2 - 1); d[i] = b; } // brownish noise: deeper, less hiss
    const loop = (filter: BiquadFilterType, freq: number, q: number) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; s.playbackRate.value = 0.8 + Math.random() * 0.4; const f = c.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(f).connect(g); s.start(); return { f, g }; };
    const w = loop('bandpass', 420, 0.6); w.g.connect(this.out); this.wind = w;
    const s = loop('lowpass', 650, 0.4), sp = c.createStereoPanner(); s.g.connect(sp).connect(this.out); this.sea = { g: s.g, p: sp };
    for (const at of src.hums) { // pump/generator: mains hum with a slow wobble
      const g = c.createGain(), p = c.createStereoPanner(); g.gain.value = 0; g.connect(p).connect(this.out);
      for (const [f, a] of [[50, 0.5], [100, 0.35], [150, 0.18], [200, 0.08]]) { const o = c.createOscillator(); o.frequency.value = f + Math.random() * 0.4; const og = c.createGain(); og.gain.value = a; o.connect(og).connect(g); o.start(); }
      this.hums.push({ g, p, at });
    }
  }
  private place(at: V, range: number) {
    const l = audio.listener;
    if (!l) { this.placeTmp.vol = 0; this.placeTmp.pan = 0; return this.placeTmp; }
    const dx = at.x - l.pos.x, dz = at.z - l.pos.z, d = Math.hypot(dx, dz);
    this.placeTmp.vol = d > range ? 0 : Math.pow(1 - d / range, 1.5);
    this.placeTmp.pan = d > 0.5 ? ((dx * Math.cos(l.yaw) - dz * Math.sin(l.yaw)) / d) * 0.85 : 0;
    return this.placeTmp;
  }
  /** Call every frame (zero heap allocations on steady frames). */
  update(dt: number) {
    const c = this.ctx, now = c.currentTime, l = audio.listener; if (!l) return; this.t += dt;
    // wind: slow random gusts, stronger up high
    if (Math.random() < dt * 0.25) this.gustTarget = Math.random();
    this.gust += (this.gustTarget - this.gust) * dt * 0.6;
    const high = Math.min(1, Math.max(0, (l.pos.y - 2) / 6));
    this.wind.g.gain.setTargetAtTime(0.035 + this.gust * 0.05 + high * 0.06, now, 0.3); this.wind.f.frequency.setTargetAtTime(320 + this.gust * 380 + high * 200, now, 0.4);
    // recordings: wind breathes with the gusts, rain is duller and quieter under a roof
    if (!this.rec && audio.loop('wind') && audio.loop('rain')) this.rec = [this.tape('wind'), this.tape('rain')];
    if (this.rec) { const [w, r] = this.rec, inn = inIndoorShadow(l.pos as any), k = audio.duck; w.g.gain.setTargetAtTime((0.1 + this.gust * 0.16 + high * 0.14) * (inn ? 0.35 : 1) * k, now, 0.4); r.g.gain.setTargetAtTime((this.raining ? (inn ? 0.3 : 0.42) : 0) * k, now, 0.5); r.f.frequency.setTargetAtTime(inn ? 900 : 14000, now, 0.25); w.f.frequency.setTargetAtTime(inn ? 500 : 9000, now, 0.25); this.wind.g.gain.setTargetAtTime(0.008, now, 0.3); }
    // sea: a swell every ~7 s, louder near the shore, coming from the south
    this.wave += dt; const swell = 0.45 + 0.55 * Math.pow(Math.sin(Math.min(1, (this.wave % 7.5) / 7.5) * Math.PI), 2);
    this.shoreTmp.x = l.pos.x; this.shoreTmp.z = this.src.coastZ + 6;
    const sp = this.place(this.shoreTmp, 170);
    this.sea.g.gain.setTargetAtTime(sp.vol * 0.16 * swell, now, 0.5); this.sea.p.pan.setTargetAtTime(sp.pan, now, 0.3);
    for (let i = 0; i < this.hums.length; i++) {
      const h = this.hums[i], p = this.place(h.at, 26);
      h.g.gain.setTargetAtTime(p.vol * 0.05, now, 0.3); h.p.pan.setTargetAtTime(p.pan, now, 0.3);
    }
    // one-shots
    if ((this.nextGull -= dt) <= 0 && !this.raining) { this.nextGull = 7 + Math.random() * 14; this.gull({ x: l.pos.x + (Math.random() - 0.5) * 120, y: 20, z: this.src.coastZ + 10 + Math.random() * 40 }); }
    if ((this.nextHorn -= dt) <= 0) { this.nextHorn = 80 + Math.random() * 70; this.horn(); }
  }
  raining = false; private rec?: { g: GainNode; f: BiquadFilterNode }[];
  private tape(n: 'wind' | 'rain') { const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = audio.loop(n)!; s.loop = true; f.type = 'lowpass'; f.frequency.value = 12000; g.gain.value = 0; s.connect(f).connect(g).connect(this.out); s.start(0, Math.random() * 4); return { g, f }; }
  private node(at: V | null, range: number, vol: number) {
    const c = this.ctx, g = c.createGain(), p = c.createStereoPanner(), pl = at ? this.place(at, range) : { vol: 1, pan: (Math.random() - 0.5) * 1.4 };
    g.gain.value = pl.vol * vol; p.pan.value = pl.pan; g.connect(p).connect(this.out); return { g, ok: pl.vol > 0.01 };
  }
  private gull(at: V) {
    const c = this.ctx, { g, ok } = this.node(at, 150, 0.05); if (!ok) return;
    for (let k = 0, n = 2 + Math.floor(Math.random() * 3); k < n; k++) {
      const t = c.currentTime + k * (0.32 + Math.random() * 0.12), o = c.createOscillator(), e = c.createGain(), vib = c.createOscillator(), va = c.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(1500, t); o.frequency.linearRampToValueAtTime(2150, t + 0.06); o.frequency.exponentialRampToValueAtTime(1150, t + 0.26);
      vib.frequency.value = 28; va.gain.value = 40; vib.connect(va).connect(o.frequency);
      e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(1, t + 0.03); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(e).connect(g); o.start(t); vib.start(t); o.stop(t + 0.3); vib.stop(t + 0.3);
    }
  }
  private horn() { // two-tone diesel horn, far away: muffled, slow swell
    const c = this.ctx, t = c.currentTime, { g } = this.node(null, 1, 0.035), f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.connect(g);
    for (const [a, b] of [[0, 2.4], [2.9, 1.5]]) for (const fr of [311, 370, 466]) {
      const o = c.createOscillator(), e = c.createGain(); o.type = 'sawtooth'; o.frequency.value = fr * (1 + (Math.random() - 0.5) * 0.004);
      e.gain.setValueAtTime(0.0001, t + a); e.gain.exponentialRampToValueAtTime(0.3, t + a + 0.5); e.gain.setValueAtTime(0.3, t + a + b - 0.4); e.gain.exponentialRampToValueAtTime(0.0001, t + a + b);
      o.connect(e).connect(f); o.start(t + a); o.stop(t + a + b + 0.05);
    }
  }
}
