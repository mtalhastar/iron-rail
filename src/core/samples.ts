import sfx from './sfxIndex.json';
import voices from '../ai/voiceIndex.json';

type Index = Record<string, [number, number]>;
const FILES: Record<string, Index> = { sfx: sfx as unknown as Index, ...(voices as unknown as Record<string, Index>) };
/** MP3 encoders pad the start; reading a hair early keeps the attack. */
const PAD = 0.012;

/** Recorded sounds, packed several to a file. Everything here is optional: callers fall back to synthesis until a file has loaded. */
export class Samples {
  private buf: Record<string, AudioBuffer | undefined> = {}; private last: Record<string, number> = {}; private count: Record<string, number> = {}; loops: Record<string, AudioBuffer | undefined> = {}; private started = false;
  constructor(private ctx: AudioContext) {}
  load() {
    if (this.started) return; this.started = true;
    const get = async (u: string) => { try { return await this.ctx.decodeAudioData(await (await fetch(u)).arrayBuffer()); } catch { return undefined; } };
    get('/audio/sfx.mp3').then(async b => {
      this.buf.sfx = b; for (const k of ['wind', 'rain']) this.loops[k] = await get(`/audio/${k}.mp3`);
      for (const k of ['john', 'g0', 'g1', 'g2', 'g3']) this.buf[k] = await get(`/audio/voice_${k}.mp3`);
    });
  }
  /** How many takes share a name (ak0, ak1, ...). */
  takes(file: string, name: string) { return (this.count[file + name] ??= Object.keys(FILES[file]).filter(k => k.startsWith(name) && /^\d+$/.test(k.slice(name.length))).length); }
  has(file: string) { return !!this.buf[file]; }
  /** Pick a take, never the same one twice running. */
  pick(file: string, name: string) { const n = this.takes(file, name), key = file + name; let i = Math.floor(Math.random() * n); if (n > 1 && i === this.last[key]) i = (i + 1) % n; this.last[key] = i; return name + i; }
  /** Start one sound into `dest`; returns its length, or 0 if it is not loaded. */
  play(file: string, id: string, dest: AudioNode, rate = 1, delay = 0): { src: AudioBufferSourceNode; len: number } | null {
    const b = this.buf[file], e = FILES[file]?.[id]; if (!b || !e) return null;
    const src = this.ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = rate; src.connect(dest); src.start(this.ctx.currentTime + delay, Math.max(0, e[0] + PAD), e[1] + 0.04); return { src, len: e[1] / rate };
  }
}
