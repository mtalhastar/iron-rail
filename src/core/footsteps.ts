/**
 * Human-sounding footsteps, synthesized once at start-up into a bank of short buffers.
 * A step = heel strike (low thump + click) -> ~50-100 ms roll -> toe push-off, with the surface texture on top:
 * gravel = many tiny stone grains, hard (asphalt/concrete) = sole scuff, grass = soft swish, wood = hollow knock, metal = rung clank.
 * Running: harder heel, shorter roll, more grains, a faint rattle of kit.
 */
export type Surface = 'gravel' | 'hard' | 'grass' | 'wood' | 'metal';
const SURFACES: Surface[] = ['gravel', 'hard', 'grass', 'wood', 'metal'];
const VARIANTS = 6;

let seed = 4242; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = () => rnd() * 2 - 1;

export function render(rate: number, surface: Surface, run: boolean): Float32Array {
  const len = Math.floor(rate * 0.36), out = new Float32Array(len), at = (s: number) => Math.floor(s * rate);
  const add = (start: number, dur: number, fn: (t: number, i: number) => number) => { const a = at(start), n = at(dur); for (let i = 0; i < n && a + i < len; i++) out[a + i] += fn(i / rate, i); };
  const roll = run ? 0.035 + rnd() * 0.025 : 0.065 + rnd() * 0.035, heelAmp = run ? 1 : 0.75;

  // heel: body-weight thump (pitch drops as the shoe compresses) + a short contact click
  const f0 = (surface === 'wood' ? 150 : surface === 'metal' ? 200 : 105) + rnd() * 20;
  add(0, 0.09, t => Math.sin(2 * Math.PI * (f0 * t - 300 * t * t)) * Math.exp(-t * (run ? 45 : 55)) * 0.55 * heelAmp);
  let lp = 0; add(0, 0.018, t => { lp += (noise() - lp) * 0.35; return lp * Math.exp(-t * 220) * 0.6 * heelAmp; });
  // toe push-off: softer second contact
  add(roll, 0.06, t => Math.sin(2 * Math.PI * f0 * 1.3 * t) * Math.exp(-t * 70) * 0.22 * heelAmp);

  // surface texture
  if (surface === 'gravel') {
    const grains = (run ? 150 : 90) + Math.floor(rnd() * 40);
    for (let k = 0; k < grains; k++) {
      // most stones move right at the heel and again at the toe, a few trickle after
      const phase = rnd(), base = phase < 0.55 ? 0 : phase < 0.9 ? roll : roll + 0.04;
      const start = base + Math.pow(rnd(), 2) * (run ? 0.09 : 0.13), amp = (0.05 + rnd() * 0.22) * heelAmp, f = 2200 + rnd() * 5200, d = 0.0015 + rnd() * 0.004;
      add(start, d, t => Math.sin(2 * Math.PI * f * t) * Math.exp(-t / d * 3) * amp * (0.6 + 0.4 * noise()));
    }
  } else if (surface === 'hard') {
    let hp = 0, prev = 0; // sole scuff: high-passed noise, longer when running (shoe slides a little)
    add(0.004, run ? 0.07 : 0.045, t => { const n = noise(); hp = 0.85 * (hp + n - prev); prev = n; return hp * Math.exp(-t * (run ? 40 : 60)) * 0.16 * heelAmp; });
    add(roll, 0.04, t => { const n = noise(); hp = 0.8 * (hp + n - prev); prev = n; return hp * Math.exp(-t * 80) * 0.09 * heelAmp; });
    for (let k = 0; k < 8; k++) { const s = rnd() * 0.05, f = 3000 + rnd() * 3000; add(s, 0.002, t => Math.sin(2 * Math.PI * f * t) * 0.05); }
  } else if (surface === 'grass') {
    let l = 0; // blades brushing the shoe: soft band-limited swish
    add(0, 0.17, t => { l += (noise() - l) * 0.12; return l * Math.sin(Math.PI * Math.min(1, t / 0.17)) * 0.3 * heelAmp; });
  } else if (surface === 'wood') {
    for (const [f, a, dec] of [[f0 * 1.9, 0.18, 30], [f0 * 4.3, 0.08, 45], [f0 * 7.1, 0.04, 60]]) { add(0, 0.2, t => Math.sin(2 * Math.PI * f * t) * Math.exp(-t * dec) * a * heelAmp); add(roll, 0.12, t => Math.sin(2 * Math.PI * f * t) * Math.exp(-t * dec * 1.3) * a * 0.4); }
  } else { // metal rung: inharmonic ring
    for (const [f, a, dec] of [[520, 0.12, 14], [1370, 0.08, 20], [2330, 0.05, 26], [3810, 0.025, 34]]) add(0, 0.33, t => Math.sin(2 * Math.PI * (f + rnd() * 0) * t) * Math.exp(-t * dec) * a);
  }
  // running: kit and webbing rattle (tiny metallic ticks just after the heel)
  if (run) for (let k = 0; k < 5; k++) { const s = 0.01 + rnd() * 0.08, f = 3500 + rnd() * 3000; add(s, 0.012, t => Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 400) * 0.06); }

  // fade the tail and normalise peaks so every surface sits at a similar loudness
  let peak = 0; for (let i = 0; i < len; i++) { out[i] *= Math.min(1, (len - i) / (rate * 0.03)); peak = Math.max(peak, Math.abs(out[i])); }
  if (peak > 0) for (let i = 0; i < len; i++) out[i] *= 0.9 / peak;
  return out;
}

export class Footsteps {
  private bank = new Map<string, AudioBuffer[]>(); private foot = 0;
  constructor(private ctx: AudioContext, private dest: AudioNode) {
    for (const s of SURFACES) for (const run of [false, true]) {
      const list: AudioBuffer[] = [];
      for (let v = 0; v < VARIANTS; v++) { const data = render(ctx.sampleRate, s, run), b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.copyToChannel(data as Float32Array<ArrayBuffer>, 0); list.push(b); }
      this.bank.set(`${s}|${run}`, list);
    }
  }
  /** vol 0..1. pan: -1..1 (left/right). Alternates feet automatically when pan is omitted (the player's own steps). */
  play(surface: Surface, run: boolean, vol: number, pan?: number) {
    if (vol < 0.01) return;
    const c = this.ctx, list = this.bank.get(`${surface}|${run}`)!, src = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner();
    src.buffer = list[Math.floor(Math.random() * list.length)];
    const left = (this.foot++ & 1) === 0;
    src.playbackRate.value = (left ? 0.97 : 1.03) * (0.96 + Math.random() * 0.08); // the two feet never land identically
    p.pan.value = pan ?? (left ? -0.12 : 0.12);
    g.gain.value = vol * (surface === 'metal' ? 0.6 : 1);
    src.connect(g).connect(p).connect(this.dest); src.start(c.currentTime + Math.random() * 0.012);
  }
}
