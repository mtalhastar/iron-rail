import { audio } from './audio';

/**
 * Generative suspense score, synthesized live (no audio files).
 * Layers: a low filtered drone that slowly breathes, a dark pad walking a minor progression,
 * sparse echoing high notes, and a heartbeat pulse + ticking that fade in with `intensity`
 * (0 = sneaking, ~0.5 = guards suspicious, 1 = alarm / firefight).
 */
const NOTE = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
// D minor world: Dm, Bb, Gm, A (the A major chord gives the unresolved pull)
const CHORDS = [[50, 53, 57], [46, 50, 53], [43, 50, 55], [45, 49, 52]];
const BEAT = 60 / 92; // heartbeat tempo

class Music {
  private ctx?: AudioContext; private master?: GainNode; private pulseBus?: GainNode; private tickBus?: GainNode; private echoIn?: GainNode;
  private timer?: ReturnType<typeof setInterval>; private nextChord = 0; private chordIdx = 0; private nextBeat = 0; private nextPing = 0; private beatN = 0;
  private level = 0; private target = 0;
  enabled = localStorage.ironRailMusic !== 'off';
  volume = 0.55;

  /** Must be called from a user gesture (DEPLOY) so the browser allows audio. */
  start() {
    if (this.ctx) { this.applyEnabled(); return; }
    const c = (this.ctx = audio.context);
    this.master = c.createGain(); this.master.gain.value = 0; this.master.connect(audio.out);
    // gentle compression keeps the layers glued and stops peaks when guns fire over the music
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 3; comp.connect(this.master);
    const bus = c.createGain(); bus.gain.value = 1; bus.connect(comp);

    // drone: two detuned saws on D, lowpassed, cutoff breathing on a very slow LFO
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; lp.Q.value = 6; lp.connect(bus);
    const dg = c.createGain(); dg.gain.value = 0.1; dg.connect(lp);
    for (const [f, det] of [[NOTE(38), -7], [NOTE(38), 6], [NOTE(45), 0]] as const) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det; o.connect(dg); o.start(); }
    const lfo = c.createOscillator(), lfoAmt = c.createGain(); lfo.frequency.value = 0.045; lfoAmt.gain.value = 160; lfo.connect(lfoAmt).connect(lp.frequency); lfo.start();

    // echo for the sparse high notes
    const delay = c.createDelay(2), fb = c.createGain(), wet = c.createGain(); delay.delayTime.value = BEAT * 0.75; fb.gain.value = 0.45; wet.gain.value = 0.5;
    this.echoIn = c.createGain(); this.echoIn.connect(delay); this.echoIn.connect(bus); delay.connect(fb).connect(delay); delay.connect(wet).connect(bus);

    this.pulseBus = c.createGain(); this.pulseBus.gain.value = 0; this.pulseBus.connect(bus);
    this.tickBus = c.createGain(); this.tickBus.gain.value = 0; this.tickBus.connect(bus);

    const t = c.currentTime + 0.1; this.nextChord = t; this.nextBeat = t; this.nextPing = t + 6;
    this.timer = setInterval(() => this.schedule(), 100);
    this.applyEnabled();
  }
  setEnabled(on: boolean) { this.enabled = on; localStorage.ironRailMusic = on ? 'on' : 'off'; this.applyEnabled(); }
  private applyEnabled() { if (!this.ctx || !this.master) return; const now = this.ctx.currentTime; this.master.gain.cancelScheduledValues(now); this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, now, this.enabled ? 2.5 : 0.4); }
  /** 0..1, smoothed: called every frame by the game. */
  setIntensity(v: number) { this.target = Math.max(0, Math.min(1, v)); }

  private schedule() {
    const c = this.ctx!; if (c.state !== 'running') return;
    const ahead = c.currentTime + 0.3;
    if (this.enabled) this.master!.gain.setTargetAtTime(this.volume * audio.duck, c.currentTime, 0.25);
    // intensity eases up fast, down slowly (tension lingers after a fight)
    this.level += (this.target - this.level) * (this.target > this.level ? 0.08 : 0.012);
    this.pulseBus!.gain.setTargetAtTime(Math.max(0, (this.level - 0.15) / 0.85) * 0.9, c.currentTime, 0.5);
    this.tickBus!.gain.setTargetAtTime(Math.max(0, (this.level - 0.6) / 0.4) * 0.5, c.currentTime, 0.5);

    while (this.nextChord < ahead) { this.pad(CHORDS[this.chordIdx++ % CHORDS.length], this.nextChord, 9); this.nextChord += 8; }
    while (this.nextBeat < ahead) {
      const b = this.beatN++;
      if (b % 2 === 0 || this.level > 0.75) this.thump(this.nextBeat, b % 2 === 0 ? 1 : 0.6);
      this.tick(this.nextBeat + BEAT / 2);
      this.nextBeat += this.level > 0.75 ? BEAT / 2 : BEAT;
    }
    while (this.nextPing < ahead) { this.ping(this.nextPing); this.nextPing += 7 + Math.random() * 9 - this.level * 4; }
  }
  private pad(notes: number[], t: number, dur: number) {
    const c = this.ctx!, g = c.createGain(), f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.045, t + 3); g.gain.setValueAtTime(0.045, t + dur - 3.5); g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(f).connect(this.echoIn!); // dry + a little echo tail
    for (const n of notes) for (const det of [-5, 5]) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = NOTE(n + 12); o.detune.value = det; o.connect(g); o.start(t); o.stop(t + dur + 0.1); }
  }
  private thump(t: number, v: number) {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55 * v, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(this.pulseBus!); o.start(t); o.stop(t + 0.4);
  }
  private noiseBuf?: AudioBuffer;
  private tick(t: number) {
    const c = this.ctx!; if (!this.noiseBuf) { this.noiseBuf = c.createBuffer(1, c.sampleRate * 0.05, c.sampleRate); const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length); }
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noiseBuf; f.type = 'highpass'; f.frequency.value = 6000; g.gain.value = 0.25;
    s.connect(f).connect(g).connect(this.tickBus!); s.start(t);
  }
  private ping(t: number) {
    const c = this.ctx!, chord = CHORDS[(this.chordIdx + 3) % CHORDS.length], n = chord[Math.floor(Math.random() * 3)] + 24 + (Math.random() < 0.3 ? 1 : 0); // the occasional semitone rub is the unease
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = NOTE(n);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    o.connect(g).connect(this.echoIn!); o.start(t); o.stop(t + 2.3);
  }
}
export const music = new Music();
