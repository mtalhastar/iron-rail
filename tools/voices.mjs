// Records every line in src/ai/voiceLines.ts with a local neural voice (Kokoro-82M, Apache-2.0) and masters it with ffmpeg.
// `--pack` only rebuilds the packed files.
// Usage: node --experimental-strip-types tools/voices.mjs   (needs `npm i kokoro-js` somewhere on NODE_PATH, and ffmpeg). Drop in studio takes with the same names to replace them.
import { execFileSync } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import { createRequire } from 'module'; import { pathToFileURL } from 'url';
const lib = process.env.KOKORO ? pathToFileURL(createRequire(process.env.KOKORO + '/x.js').resolve('kokoro-js')).href.replace('.cjs', '.js') : 'kokoro-js';
const { GUARD_LINES, JOHN_LINES } = await import('../src/ai/voiceLines.ts');
const OUT = new URL('../assets-src/voice/', import.meta.url).pathname, PUB = new URL('../public/audio/', import.meta.url).pathname;
if (!process.argv.includes('--pack')) {
const { KokoroTTS } = await import(lib);
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32', device: 'cpu' }), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vo-'));
// voice, pitch ratio: four different men from three base voices
const ACTORS = [['am_fenrir', 0.95], ['am_michael', 0.9], ['am_puck', 0.93], ['bm_george', 0.97]];
const LOUD = new Set(['contact', 'taunt', 'body', 'hit', 'alarm', 'alarmRun', 'panelDead', 'grenade', 'report']), CALM = new Set(['chat', 'checkin', 'clear']);
const make = async (file, text, voice, speed, chain) => {
  fs.mkdirSync(path.dirname(file), { recursive: true }); const wav = path.join(tmp, 'a.wav'); await (await tts.generate(text, { voice, speed })).save(wav);
  execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', '-i', wav, '-af', `silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,${chain}`, '-ac', '1', '-ar', '32000', '-b:a', '56k', file]);
};
for (const [i, [voice, pitch]] of ACTORS.entries()) for (const [kind, lines] of Object.entries(GUARD_LINES)) for (const [k, t] of lines.entries()) {
  const loud = LOUD.has(kind), p = pitch * (loud ? 1.09 : 1); // a raised voice sits higher, brighter and gets rough
  const eq = loud ? 'highpass=f=170,equalizer=f=1300:t=q:w=0.9:g=4,equalizer=f=2900:t=q:w=1:g=6,acompressor=threshold=-24dB:ratio=6:attack=3:release=90:makeup=5,asoftclip=type=tanh:threshold=0.55' : 'highpass=f=110,equalizer=f=220:t=q:w=1:g=2,acompressor=threshold=-22dB:ratio=3:makeup=3';
  await make(`${OUT}g${i}/${kind}${k}.mp3`, loud ? t.replace(/\.$/, '!') : t, voice, (loud ? 1.12 : CALM.has(kind) ? 0.95 : 1.02) / p, `asetrate=${Math.round(24000 * p)},aresample=32000,${eq},loudnorm=I=${loud ? -15 : -18}:TP=-1.5`);
}
for (const [id, t] of Object.entries(JOHN_LINES)) await make(`${OUT}john/${id}.mp3`, t, 'bm_fable', 1.04, 'highpass=f=320,lowpass=f=3300,acompressor=threshold=-26dB:ratio=6:makeup=6,asoftclip=type=tanh:threshold=0.6,loudnorm=I=-17:TP=-1.5');
fs.rmSync(tmp, { recursive: true });
}
// Pack each voice into one file plus an index of [start, length], so the game makes 5 requests instead of 221 (`--pack` does only this step)
const ff = process.env.FFMPEG ?? 'ffmpeg', index = {}; fs.mkdirSync(PUB, { recursive: true });
for (const v of ['g0', 'g1', 'g2', 'g3', 'john']) {
  const files = fs.readdirSync(OUT + v).filter(f => f.endsWith('.mp3')).sort(), parts = [], gap = Buffer.alloc(32000 * 2 * 0.25); let at = 0; index[v] = {};
  for (const f of files) { const pcm = execFileSync(ff, ['-v', 'error', '-i', `${OUT}${v}/${f}`, '-ac', '1', '-ar', '32000', '-f', 's16le', '-'], { maxBuffer: 1e8 }); index[v][f.slice(0, -4)] = [+at.toFixed(3), +(pcm.length / 64000).toFixed(3)]; parts.push(pcm, gap); at += (pcm.length + gap.length) / 64000; }
  execFileSync(ff, ['-v', 'error', '-y', '-f', 's16le', '-ar', '32000', '-ac', '1', '-i', '-', '-b:a', '48k', `${PUB}voice_${v}.mp3`], { input: Buffer.concat(parts) }); console.log(v, files.length, 'lines', at.toFixed(0) + 's');
}
fs.writeFileSync(new URL('../src/ai/voiceIndex.json', import.meta.url).pathname, JSON.stringify(index) + '\n');
