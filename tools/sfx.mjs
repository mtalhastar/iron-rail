// Cuts the CC0 recordings listed in ASSETS.md into one packed file + index, plus two weather loops.
// Usage: node tools/sfx.mjs <gun library dir> <opengameart dir>
import { execFileSync } from 'child_process'; import fs from 'fs';
const [, , GUN, OGA] = process.argv, ff = process.env.FFMPEG ?? 'ffmpeg', PUB = new URL('../public/audio/', import.meta.url).pathname;
const cut = (f, at, len, af) => execFileSync(ff, ['-v', 'error', '-ss', String(Math.max(0, at)), '-t', String(len), '-i', f, '-af', `${af ? af + ',' : ''}afade=t=out:st=${(len * 0.55).toFixed(2)}:d=${(len * 0.45).toFixed(2)}`, '-ac', '1', '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 1e8 });
const L = [], g = (id, f, times, len, af) => times.forEach((t, i) => L.push([`${id}${i}`, `${GUN}/${f}`, t, len, af]));
g('ak', 'AK-47/C_34P.wav', [5.17, 9.11, 13.56, 17.94, 21.53], 1.9); g('acp', '1911/A_34P.wav', [1.54, 6.65], 1.7, 'asetrate=96000*0.86,aresample=44100');
g('smg', 'Carl Gustav M45/G_20P.wav', [0.34, 2.25, 5.26], 1.2); g('sg', 'Nova/O_17P.wav', [0.69, 3.7], 2.2); g('snp', 'Mosin Nagant/M_26P.wav', [1.13, 6.1], 2.4);
// Suppressed: a real shot with the blast filtered off, leaving the thump, gas and action
g('sup', 'Ruger Mark III/R_30P.wav', [0.45, 3.87], 0.42, 'highpass=f=90,lowpass=f=2100,lowpass=f=3200,acompressor=threshold=-20dB:ratio=4:attack=1:release=60'); g('sups', 'Tikka/W_24P.wav', [0.75, 5.37], 0.75, 'lowpass=f=1100,lowpass=f=1900,equalizer=f=140:t=q:w=1:g=5,acompressor=threshold=-20dB:ratio=5:attack=1:release=80');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]), flac = walk(OGA).filter(f => f.endsWith('.flac')).sort();
const st = (id, re, af) => flac.filter(f => re.test(f)).forEach((f, i) => L.push([`${id}${i}`, f, -1, 0.6, af]));
st('grass', /SandL|SandR/, 'lowpass=f=5200'); st('hard', /StoneL|StoneR/); st('gravel', /gravel_and_ice_(0|1[0-2])/, 'highpass=f=120');
const parts = [], index = {}, gap = Buffer.alloc(44100 * 4 * 0.15); let at = 0;
for (const [id, f, t, len, af] of L) {
  let b = t < 0 ? cut(f, 0, len, af) : cut(f, t - 0.05, len + 0.05, af); const a = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); let pk = 0; for (const x of a) pk = Math.max(pk, Math.abs(x));
  let i0 = a.findIndex(x => Math.abs(x) > pk * (t < 0 ? 0.04 : 0.12)); i0 = Math.max(0, i0 - 90); const o = a.slice(i0); for (let i = 0; i < o.length; i++) o[i] *= 0.92 / pk;
  index[id] = [+at.toFixed(4), +(o.length / 44100).toFixed(4)]; parts.push(Buffer.from(o.buffer), gap); at += o.length / 44100 + 0.15;
}
execFileSync(ff, ['-v', 'error', '-y', '-f', 'f32le', '-ar', '44100', '-ac', '1', '-i', '-', '-b:a', '128k', `${PUB}sfx.mp3`], { input: Buffer.concat(parts) });
fs.writeFileSync(new URL('../src/core/sfxIndex.json', import.meta.url).pathname, JSON.stringify(index) + '\n');
const loop = (f, ss, len, out, af) => execFileSync(ff, ['-v', 'error', '-y', '-ss', ss, '-t', len, '-i', f, '-af', af, '-ac', '2', '-ar', '44100', '-b:a', '80k', PUB + out]);
loop(`${OGA}/rain-loopable/x/1.ogg`, '0', '26', 'rain.mp3', 'highpass=f=80,loudnorm=I=-20:TP=-2'); loop(`${OGA}/storm-arwen-2022/storm_arwen_2022.mp3`, '30', '32', 'wind.mp3', 'highpass=f=60,lowpass=f=6000,loudnorm=I=-22:TP=-3');
console.log(L.length, 'sounds', at.toFixed(1) + 's');
