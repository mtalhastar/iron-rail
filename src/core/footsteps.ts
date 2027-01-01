/**
 * Realistic multi-band acoustic footsteps & tactical movement foley, pre-rendered into buffers at DEPLOY.
 * Models physical boot-sole compression (55-95 Hz damped thud), broadband sole friction, authentic surface-specific
 * impulse clusters (crushed railway ballast gravel, concrete/asphalt grit slap, hollow steel plate ring, timber plank creak,
 * coastal grass brush), plus dedicated crouch-stealth, prone-crawl, and landing gear-rattle foley.
 */
import type { Samples } from './samples';
export type Surface = 'gravel' | 'hard' | 'grass' | 'wood' | 'metal';
export type StepMode = 'walk' | 'run' | 'crouch' | 'prone' | 'land';
const SURFACES: Surface[] = ['gravel', 'hard', 'grass', 'wood', 'metal'];
const MODES: StepMode[] = ['walk', 'run', 'crouch', 'prone', 'land'];
const VARIANTS = 6;

/** Acoustic stealth loudness multiplier per surface (couples real surface acoustics into AI hearing!). */
export const SURFACE_NOISE: Record<Surface, number> = {
  grass: 0.72,
  hard: 1.0,
  wood: 1.18,
  gravel: 1.45,
  metal: 1.6,
};

let seed = 4242;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = () => rnd() * 2 - 1;

export function render(rate: number, surface: Surface, mode: StepMode): Float32Array {
  const dur = mode === 'prone' ? 0.44 : mode === 'land' ? 0.46 : 0.38;
  const len = Math.floor(rate * dur), out = new Float32Array(len);
  const at = (s: number) => Math.floor(s * rate);
  const add = (start: number, d: number, fn: (t: number, i: number) => number) => {
    const a = at(start), n = at(d);
    for (let i = 0; i < n && a + i < len; i++) out[a + i] += fn(i / rate, i);
  };

  // Prone crawl: elbow/knee ripstop canvas drag + subtle surface grit scrape
  if (mode === 'prone') {
    let bp = 0, lp = 0;
    const dragDur = 0.28 + rnd() * 0.1;
    add(0.01, dragDur, t => {
      const n = noise();
      lp += (n - lp) * 0.16;
      bp += (n - lp - bp) * 0.28;
      const env = Math.sin(Math.PI * Math.min(1, t / dragDur));
      return (bp * 0.34 + lp * 0.14) * env;
    });
    if (surface === 'gravel' || surface === 'hard') {
      const grains = surface === 'gravel' ? 28 : 10;
      for (let k = 0; k < grains; k++) {
        const st = 0.03 + rnd() * 0.24, gd = 0.004 + rnd() * 0.009, amp = 0.08 + rnd() * 0.14;
        let sLP = 0;
        add(st, gd, t => { sLP += (noise() - sLP) * 0.48; return sLP * Math.exp(-t / gd * 3.2) * amp; });
      }
    }
    return finalize(out, rate, 0.55);
  }

  const run = mode === 'run' || mode === 'land';
  const crouch = mode === 'crouch';
  const land = mode === 'land';
  const roll = land ? 0.022 : run ? 0.042 + rnd() * 0.02 : crouch ? 0.095 + rnd() * 0.03 : 0.072 + rnd() * 0.028;
  const weight = land ? 1.35 : run ? 1.05 : crouch ? 0.48 : 0.78;

  // 1. Physical rubber/leather boot heel impact (deep sub-bass body-weight thud + sole slap transient)
  const fHeel = (surface === 'wood' ? 118 : surface === 'metal' ? 148 : surface === 'grass' ? 68 : 82) + rnd() * 14;
  add(0, 0.11, t => Math.sin(2 * Math.PI * (fHeel * t - 210 * t * t)) * Math.exp(-t * (land ? 36 : run ? 44 : 54)) * 0.68 * weight);
  // Broadband sole slap (filtered impulse, never synthetic sine beep)
  let slapLP = 0, slapPrev = 0;
  const cut = surface === 'grass' ? 0.18 : surface === 'hard' ? 0.46 : 0.36;
  add(0, 0.026, t => {
    const n = noise();
    slapLP += (n - slapLP) * cut;
    const hp = slapLP - slapPrev * 0.55; slapPrev = slapLP;
    return hp * Math.exp(-t * 165) * 0.72 * weight;
  });

  // 2. Mid-foot roll & toe push-off
  add(roll, 0.075, t => Math.sin(2 * Math.PI * (fHeel * 1.18 * t - 90 * t * t)) * Math.exp(-t * 68) * 0.28 * weight);
  let toeLP = 0;
  add(roll + 0.004, 0.042, t => {
    toeLP += (noise() - toeLP) * (cut * 0.85);
    return toeLP * Math.exp(-t * 95) * 0.32 * weight;
  });

  // 3. Authentic surface material response
  if (surface === 'gravel') {
    // Crushed railway ballast stones grinding against rubber lugs: broadband filtered noise bursts + stone clacks
    const bursts = Math.floor((land ? 95 : run ? 78 : crouch ? 34 : 54) + rnd() * 20);
    for (let k = 0; k < bursts; k++) {
      const ph = rnd();
      const base = ph < 0.52 ? 0.002 : ph < 0.88 ? roll : roll + 0.045;
      const st = base + Math.pow(rnd(), 1.8) * (run ? 0.095 : 0.14);
      const gd = 0.003 + rnd() * 0.011;
      const amp = (0.09 + rnd() * 0.28) * weight;
      const toneF = 1400 + rnd() * 3400;
      let gLP = 0, gPrev = 0;
      const coeff = 0.32 + rnd() * 0.45;
      add(st, gd, t => {
        const n = noise();
        gLP += (n - gLP) * coeff;
        const bp = gLP - gPrev * 0.72; gPrev = gLP;
        const stone = bp * 0.82 + Math.sin(2 * Math.PI * toneF * t) * 0.18;
        return stone * Math.exp(-t / gd * 3.1) * amp;
      });
    }
  } else if (surface === 'hard') {
    // Concrete / asphalt: crisp sole scuff + fine sand grit under boot tread
    let hp = 0, lp = 0;
    const scuffDur = run ? 0.075 : crouch ? 0.04 : 0.055;
    add(0.003, scuffDur, t => {
      const n = noise();
      lp += (n - lp) * 0.52;
      hp = n - lp * 0.78;
      return (lp * 0.35 + hp * 0.45) * Math.exp(-t * (run ? 38 : 55)) * 0.42 * weight;
    });
    const gritN = run ? 22 : 12;
    for (let k = 0; k < gritN; k++) {
      const st = rnd() * (roll + 0.05), gd = 0.002 + rnd() * 0.004;
      add(st, gd, t => noise() * Math.exp(-t / gd * 3.5) * 0.11 * weight);
    }
  } else if (surface === 'grass') {
    // Coastal grass & soil: soft earth compression + dual-band dry blade swish
    let sw1 = 0, sw2 = 0;
    const swDur = crouch ? 0.2 : 0.17;
    add(0.005, swDur, t => {
      const n = noise();
      sw1 += (n - sw1) * 0.14;
      sw2 += (n - sw1 - sw2) * 0.32;
      const env = Math.sin(Math.PI * Math.min(1, t / swDur));
      return (sw1 * 0.22 + sw2 * 0.38) * env * weight;
    });
  } else if (surface === 'wood') {
    // Hollow timber deck / watchtower planks: damped woody body + subtle board creak
    for (const [f, a, dec] of [[165, 0.32, 26], [345, 0.18, 38], [690, 0.08, 54], [1120, 0.04, 75]] as const) {
      const fj = f * (0.95 + rnd() * 0.1);
      add(0, 0.19, t => Math.sin(2 * Math.PI * fj * t) * Math.exp(-t * dec) * a * weight);
      add(roll, 0.12, t => Math.sin(2 * Math.PI * fj * 1.06 * t) * Math.exp(-t * dec * 1.25) * a * 0.38 * weight);
    }
    if (rnd() > 0.4) {
      const cf = 420 + rnd() * 220;
      add(0.025, 0.09, t => Math.sin(2 * Math.PI * (cf + 35 * Math.sin(t * 90)) * t) * Math.sin(Math.PI * t / 0.09) * 0.055 * weight);
    }
  } else {
    // Hollow steel container roof / ladder / catwalk: metallic boot clank + damped plate modes
    let clank = 0;
    add(0, 0.032, t => { clank += (noise() - clank) * 0.65; return clank * Math.exp(-t * 115) * 0.55 * weight; });
    for (const [f, a, dec] of [[285, 0.22, 18], [610, 0.15, 22], [1290, 0.09, 28], [2480, 0.05, 36], [3920, 0.025, 48]] as const) {
      const fj = f * (0.97 + rnd() * 0.06);
      add(0, 0.28, t => Math.sin(2 * Math.PI * fj * t) * Math.exp(-t * dec) * a * weight);
    }
  }

  // 4. Tactical trouser cloth & webbing/holster foley (subtle realism on every step, stronger on sprint/land)
  let cloth = 0;
  const clothAmp = land ? 0.22 : run ? 0.14 : crouch ? 0.11 : 0.075;
  add(0.015, 0.14, t => {
    cloth += (noise() - cloth) * 0.22;
    return cloth * Math.sin(Math.PI * Math.min(1, t / 0.14)) * clothAmp;
  });
  if (run || land) {
    const ticks = land ? 7 : 4;
    for (let k = 0; k < ticks; k++) {
      const st = 0.012 + rnd() * 0.085, f = 2900 + rnd() * 2800;
      add(st, 0.016, t => (Math.sin(2 * Math.PI * f * t) * 0.6 + noise() * 0.4) * Math.exp(-t * 320) * (land ? 0.09 : 0.055));
    }
  }

  return finalize(out, rate, crouch ? 0.68 : land ? 0.96 : 0.88);
}

function finalize(out: Float32Array, rate: number, targetPeak: number) {
  const len = out.length;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    out[i] *= Math.min(1, (len - i) / (rate * 0.035));
    peak = Math.max(peak, Math.abs(out[i]));
  }
  if (peak > 1e-5) {
    const g = targetPeak / peak;
    for (let i = 0; i < len; i++) out[i] *= g;
  }
  return out;
}

export class Footsteps {
  private bank = new Map<string, AudioBuffer[]>();
  private foot = 0;
  constructor(private ctx: AudioContext, private dest: AudioNode, private rec?: Samples) {
    for (const s of SURFACES) for (const m of MODES) {
      const list: AudioBuffer[] = [];
      const count = m === 'land' || m === 'prone' ? 4 : VARIANTS;
      for (let v = 0; v < count; v++) {
        const data = render(ctx.sampleRate, s, m);
        const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
        b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
        list.push(b);
      }
      this.bank.set(`${s}|${m}`, list);
    }
  }
  /** Play a physical step/crawl/landing sound. Alternates left/right foot pitch and stereo image automatically. */
  play(surface: Surface, mode: StepMode | boolean, vol: number, pan?: number) {
    if (vol < 0.01) return;
    const m: StepMode = typeof mode === 'boolean' ? (mode ? 'run' : 'walk') : mode;
    const c = this.ctx, list = this.bank.get(`${surface}|${m}`)!;
    // Recorded boots on gravel, grass and stone; wood and steel keep their modelled ring over a recorded stone step
    if (this.rec?.has('sfx') && m !== 'prone') {
      const left = (this.foot & 1) === 0, name = surface === 'gravel' || surface === 'grass' ? surface : 'hard', ring = surface === 'wood' || surface === 'metal', g = c.createGain(), f = c.createBiquadFilter(), p = c.createStereoPanner();
      f.type = 'lowpass'; f.frequency.value = m === 'crouch' ? 2600 : 9000; p.pan.value = pan ?? (left ? -0.14 : 0.14); g.gain.value = vol * (m === 'crouch' ? 0.45 : m === 'run' || m === 'land' ? 1.05 : 0.8) * (ring ? 0.5 : 1);
      this.rec.play('sfx', this.rec.pick('sfx', name), f, (m === 'run' ? 1.07 : m === 'land' ? 0.82 : m === 'crouch' ? 0.92 : 0.98) * (0.95 + Math.random() * 0.1)); f.connect(g).connect(p).connect(this.dest);
      if (!ring) { this.foot++; return; } vol *= 0.55;
    }
    const src = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner();
    src.buffer = list[Math.floor(Math.random() * list.length)];
    const left = (this.foot++ & 1) === 0;
    src.playbackRate.value = (left ? 0.965 : 1.035) * (0.95 + Math.random() * 0.09);
    p.pan.value = pan ?? (left ? -0.14 : 0.14);
    g.gain.value = vol * (surface === 'metal' ? 0.72 : 1);
    src.connect(g).connect(p).connect(this.dest);
    src.start(c.currentTime + Math.random() * 0.01);
  }
}
