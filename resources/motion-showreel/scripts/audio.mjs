#!/usr/bin/env node
// Audio toolkit for motion-showreel. You cannot hear: every command prints numbers and draws pictures.
//
//   build  node audio.mjs build <score.mjs | score.tone.js> [--out audio/music.wav] [--dur D] [--lufs -14] [--stems] [--raw] [--timeline <proj>/timeline.js | none]
//          score.mjs      → tier 1: the built-in synth session (export default (S) => {...}), runs in Node.
//                           NARRATION / VO in the adjacent timeline.js drives the duck plan automatically
//                           (exact sentence boundaries, gap bridging, lead/hold/release); a loaded voice
//                           bus still works as the measured floor and the two are max()-combined.
//          score.tone.js  → tier 2: a Tone.js score rendered offline in the headless browser (samplers, convolution
//                           reverb, effects). Both are mastered to the loudness target (24-bit WAV); --raw skips mastering
//                           (use it when the result is a layer that another score loads with S.load()).
//   samples node audio.mjs samples [salamander]   fetch a licensed sample pack for Tone scores (lists packs without a name)
//   beats  node audio.mjs beats <track.mp3> [--out audio/beats.json] [--bpm 120] [--shift 0.5] [--engine auto|librosa|js]
//          uses librosa for the beat grid when python3 + librosa are available (more robust), the built-in tracker otherwise.
//          Measures a supplied track: bpm, beats, downbeats, onset hits, bar energy and likely drops.
//   check  node audio.mjs check <file.wav|mp4> [--out qa/audio] [--drops 12,24.5] [--timeline <proj>/timeline.js | none]
//          Loudness (LUFS / true peak), band balance, silences, clipping + waveform & spectrum PNGs.
//          Drops (--drops, or DROPS = [t, …] in the project's timeline.js): the breath before each hit (last half-beat vs
//          the bar before it) and how much the hit lifts the level.
//   mix    node audio.mjs mix <stems-dir> [--voice voice] [--min-sep 12] [--min-foley 6] [--max-rise 1] [--gate -30] [--presence -50] [--json]
//          Voice-first mix health from a --stems build: how far each bus sits under active speech, and whether
//          the duck gain rises while narration is still active (the recover-then-duck pump you hear). Exit 1 on
//          a masking or pumping music/percussion bus; foley/SFX are reported as warnings.
//   mux    node audio.mjs mux <video.mp4> <audio.wav> [--out final.mp4]
//   loudness node audio.mjs loudness <file>   streaming LUFS / true peak / range as JSON (also works for long tracks)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { session, writeWav, loadAudio, lufs, master, SR } from './lib/synth.mjs';
import { renderTone, fetchPack, PACKS, SAMPLES_DIR } from './lib/tone-render.mjs';
import { stft } from './lib/fft.mjs';
import { args, die } from './lib/browser.mjs';
import { findTimeline, findTimelineForSource, loadTimeline, sameClock } from './lib/project.mjs';

// Initialised before the top-level await below: the command function can use them while the
// rest of the module body is still paused.
const FRAME_SEC = 0.1;
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const quantile = (a, p) => {
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.max(0, Math.round(p * (b.length - 1))))];
};
const round1 = v => +v.toFixed(1), round2 = v => +v.toFixed(2);
const fmtDb = v => (Number.isFinite(v) ? v.toFixed(1) : '—');

const { pos, opt } = args(process.argv.slice(2));
const cmd = pos[0];
const cmds = { build, beats, check, mix, mux, samples, loudness };
if (!cmds[cmd]) die('usage: audio.mjs build|samples|beats|check|mix|mux|loudness …  (see the header of this file)');
await cmds[cmd]();

async function build() {
  const file = pos[1] && path.resolve(pos[1]);
  if (!file || !fs.existsSync(file)) die('usage: audio.mjs build <score.mjs | score.tone.js> [--out audio/music.wav]');
  if (/\.tone\.m?js$/.test(file)) return buildTone(file);
  const mod = await import(pathToFileURL(file).href);
  const dur = +(opt.dur || mod.DUR);
  if (!(dur > 0)) die('score needs a duration: export const DUR = <seconds> (or re-export it from timeline.js), or pass --dur');
  // The timeline next to score.mjs is the planned narration clock. Feeding it to the session makes
  // ducks follow exact sentence boundaries before the voice is even on a bus; scores can still call
  // S.narration() explicitly or S.duck() for one-shots.
  const tl = await loadTimeline(findTimelineForSource(file, opt.timeline));
  const S = session({ dur, narration: tl && !tl.error ? tl.NARRATION : null });
  // 静态护栏：score 里用到的 S.xxx 必须真实存在于会话。2026-11-09 实战：AI 记错 API 名
  // （S.fadeEq）静默写进 score.mjs，画面渲到混音步才崩。这里 3 秒拦住，并把可用名单给出来。
  {
    const apiKeys = new Set(Object.keys(S));
    const used = new Set();
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bS\.([A-Za-z_$][\w$]*)/g)) used.add(m[1]);
    const unknown = [...used].filter(k => !apiKeys.has(k));
    if (unknown.length) die(`score 用了会话里不存在的 API：${unknown.map(k => `S.${k}`).join(', ')}\n  可用的 S API：${[...apiKeys].sort().join(' ')}`);
  }
  const t0 = Date.now();
  await (mod.default || mod.score)(S);
  const out = path.resolve(typeof opt.out === 'string' ? opt.out : path.join(path.dirname(file), 'audio', 'music.wav'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  let stems = null;
  if (opt.stems) {
    stems = path.join(path.dirname(out), 'stems');
    fs.rmSync(stems, { recursive: true, force: true });   // stale buses from an older score must not pass for this build
    fs.mkdirSync(stems, { recursive: true });
  }
  // 母带目标：CLI --lufs > score 自声明 MASTER_LUFS（按内容留真峰余量，如重瞬态的卡点片）> 全局 −14
  const target = +(opt.lufs || mod.MASTER_LUFS || -14);
  const { L, R, lufs: lu } = S.render({ target, stems });
  writeWav(out, L, R);
  let peak = 0; for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  console.log(`${out}\n  ${dur.toFixed(2)}s, ${isFinite(lu) ? lu.toFixed(1) + ' LUFS' : 'silent'}, sample peak ${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dBFS, built in ${((Date.now() - t0) / 1000).toFixed(1)}s${stems ? `\n  stems → ${stems}` : ''}`);
  console.log('  next: node audio.mjs check ' + path.relative(process.cwd(), out));
}

async function buildTone(file) {
  const t0 = Date.now();
  const { L, R } = await renderTone(file, { dur: opt.dur ? +opt.dur : undefined });
  const out = path.resolve(typeof opt.out === 'string' ? opt.out : path.join(path.dirname(file), 'audio', 'music.wav'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const m = opt.raw ? { L, R, lufs: lufs(L, R) } : master(L, R, { target: +(opt.lufs || -14) });
  writeWav(out, m.L, m.R);
  let peak = 0; for (let i = 0; i < m.L.length; i++) peak = Math.max(peak, Math.abs(m.L[i]), Math.abs(m.R[i]));
  console.log(`${out}\n  tone score · ${(m.L.length / SR).toFixed(2)}s, ${isFinite(m.lufs) ? m.lufs.toFixed(1) + ' LUFS' : 'silent'}, sample peak ${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dBFS${opt.raw ? ' (raw, not mastered)' : ''}, built in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (!isFinite(m.lufs)) die('the Tone score rendered silence: check that instruments are connected .toDestination() and notes are scheduled inside DUR');
}

async function samples() {
  const name = pos[1];
  if (!name) { console.log(`sample packs (stored in ${SAMPLES_DIR}):`); for (const [k, p] of Object.entries(PACKS)) console.log(`  ${k.padEnd(12)} ${p.licence}`); return; }
  const r = await fetchPack(name);
  console.log(`${r.dir}: ${r.count} files\n  licence: ${r.licence}  → list it in the delivery notes`);
}

function librosaBeats(file) {
  const py = `import json,sys,librosa\ny,sr=librosa.load(sys.argv[1],sr=22050,mono=True)\nt,b=librosa.beat.beat_track(y=y,sr=sr,units='time')\nimport numpy as np\nprint(json.dumps({'bpm':float(np.atleast_1d(t)[0]),'beats':[float(x) for x in b]}))`;
  const r = spawnSync('python3', ['-c', py, file], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return null; }
}

async function beats() {
  const file = pos[1]; if (!file || !fs.existsSync(file)) die('usage: audio.mjs beats <track>');
  const sr = 22050, hop = 256, nfft = 1024;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(sr), '-'], { maxBuffer: 1 << 30 });
  const y = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const spec = stft(y, nfft, hop), fps = sr / hop, n = spec.length;
  if (n < 50) die('track too short to analyse');
  // spectral flux on 24 log-spaced bands (each band counts equally, so hats don't drown the kick)
  const edges = [...Array(25)].map((_, i) => Math.max(1, Math.round(40 * Math.pow(9000 / 40, i / 24) * nfft / sr)));
  const bandsOf = m => edges.slice(0, -1).map((e, i) => { let s = 0; for (let k = e; k < Math.max(e + 1, edges[i + 1]); k++) s += m[k]; return Math.log1p(10 * s / Math.max(1, edges[i + 1] - e)); });
  const B = spec.map(bandsOf), on = new Float64Array(n);
  for (let f = 1; f < n; f++) { let s = 0; for (let k = 0; k < 24; k++) { const d = B[f][k] - B[f - 1][k]; if (d > 0) s += d; } on[f] = s; }
  // low-band (kick) flux decides where the beat sits; the full-band flux finds the tempo
  const lowOn = new Float64Array(n), lowK = Math.ceil(180 * nfft / sr);
  for (let f = 1; f < n; f++) { let s = 0; for (let k = 1; k <= lowK; k++) { const d = Math.log1p(spec[f][k]) - Math.log1p(spec[f - 1][k]); if (d > 0) s += d; } lowOn[f] = s; }
  const z = a => { const m = a.reduce((s, v) => s + v, 0) / n, sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / n) || 1; for (let i = 0; i < n; i++) a[i] = (a[i] - m) / sd; };
  const smooth = a => { const c = Float64Array.from(a); for (let i = 1; i < n - 1; i++) a[i] = 0.25 * c[i - 1] + 0.5 * c[i] + 0.25 * c[i + 1]; };
  smooth(on); smooth(lowOn); z(on); z(lowOn);
  const acc = on.map((v, i) => v + 1.5 * lowOn[i]);
  // tempo by autocorrelation (60–180 BPM, gentle prior around 120) unless given
  let period;
  if (opt.bpm) period = 60 * fps / +opt.bpm;
  else {
    let best = -Infinity, bi = 0; const lo = Math.floor(fps * 60 / 180), hi = Math.ceil(fps * 60 / 60), sc = [];
    for (let l = lo; l <= hi; l++) { let s = 0; for (let i = 0; i + l < n; i++) s += on[i] * on[i + l]; s *= Math.exp(-0.5 * (Math.log2(60 * fps / l / 120) / 0.9) ** 2); sc.push(s); if (s > best) { best = s; bi = l; } }
    const ac = l => { let s = 0; for (let i = 0; i + l < n; i++) s += on[i] * on[i + l]; return s; };
    // octave check: kick/snare patterns make the 2-beat lag strong; prefer the faster tempo when it is well supported
    const half = Math.round(bi / 2), acH = Math.max(ac(half - 1), ac(half), ac(half + 1));
    if (process.env.BEATS_DEBUG) console.error({ bi, half, acBi: ac(bi), acH });
    if (60 * fps / half <= 185 && acH > 0.5 * ac(bi)) bi = [half - 1, half, half + 1].reduce((a, l) => (ac(l) > ac(a) ? l : a), half);
    period = bi;
    const refine = [bi - 1, bi, bi + 1].map(ac), den = refine[0] - 2 * refine[1] + refine[2];
    if (den) period += Math.max(-0.5, Math.min(0.5, 0.5 * (refine[0] - refine[2]) / den));
  }
  const engine = opt.engine || 'auto';
  const lb = engine === 'js' ? null : librosaBeats(file);
  if (engine === 'librosa' && !lb) die('librosa engine requested but python3 + librosa are not available (pip install librosa)');
  const grid = o => { const g = []; for (let t = o; t < n; t += period) g.push(Math.round(t)); return g; };
  let phase = 0, ps = -Infinity;
  for (let o = 0; o < period; o++) { const s = grid(o).reduce((a, i) => a + (acc[i] || 0), 0); if (s > ps) { ps = s; phase = o; } }
  const bt = [], w = Math.max(2, Math.round(period * 0.1));
  if (lb && lb.beats.length > 4 && !opt.bpm) {
    period = 60 * fps / lb.bpm;
    for (const s of lb.beats) bt.push(Math.max(0, Math.round((s - nfft / 2 / sr) * fps)));
  } else for (let t = phase; t < n;) { const c = Math.round(t); let j = c, m = -Infinity; for (let k = Math.max(0, c - w); k <= Math.min(n - 1, c + w); k++) if (acc[k] > m) { m = acc[k]; j = k; } const p = m > 0.5 ? j : c; bt.push(p); t = p + period; }
  const lag = nfft / 2 / sr + (+(opt.shift || 0)) * period / fps, sec = i => +(i / fps + lag).toFixed(3);   // --shift 0.5 moves the grid half a beat
  let d0 = 0, ds = -Infinity; for (let k = 0; k < Math.min(4, bt.length); k++) { const s = bt.filter((_, i) => i % 4 === k).reduce((a, i) => a + lowOn[i], 0); if (s > ds) { ds = s; d0 = k; } }
  const hits = []; let last = -1e9;
  for (let i = 1; i < n - 1; i++) if (on[i] > 2 && on[i] >= on[i - 1] && on[i] >= on[i + 1] && i - last > fps * 0.1) { hits.push(sec(i)); last = i; }
  // energy per bar → likely drops / quiet breaks
  const downs = bt.filter((_, i) => i % 4 === d0).map(sec), dur = y.length / sr, bars = [];
  for (let i = 0; i < downs.length; i++) {
    const a = Math.floor(downs[i] * sr), b = Math.floor((downs[i + 1] ?? dur) * sr); let s = 0; for (let k = a; k < b; k++) s += y[k] * y[k];
    bars.push({ t: downs[i], db: +(10 * Math.log10(s / Math.max(1, b - a) + 1e-12)).toFixed(1) });
  }
  const drops = bars.filter((b, i) => i >= 2 && b.db - (bars[i - 1].db + bars[i - 2].db) / 2 > 4).map(b => b.t);
  const breaks = bars.filter((b, i) => i >= 1 && bars[i - 1].db - b.db > 5).map(b => b.t);
  const res = { engine: lb && !opt.bpm ? 'librosa' : 'js', file: path.basename(file), duration: +dur.toFixed(3), bpm: +(60 * fps / period).toFixed(2), beats: bt.map(sec), downbeats: downs, hits, bars, drops, breaks };
  const out = typeof opt.out === 'string' ? opt.out : null;
  if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, JSON.stringify(res, null, 1)); }
  else console.log(JSON.stringify(res, null, 1));
  console.error(`bpm ≈ ${res.bpm}, ${res.beats.length} beats, first downbeat ${downs[0]}s, ${hits.length} hits, drops at [${drops.join(', ')}], breaks at [${breaks.join(', ')}]${out ? ' → ' + out : ''}`);
  console.error('Sanity-check the grid: tempo trackers can lock to half/double time. If a known BPM disagrees, rerun with --bpm; if beats sit on the off-beats, rerun with --shift 0.5.');
}

async function check() {
  const file = pos[1]; if (!file || !fs.existsSync(file)) die('usage: audio.mjs check <file>');
  if (opt.drops !== undefined && (opt.drops === true || String(opt.drops).split(',').some(v => v.trim() === '' || !Number.isFinite(+v)))) die(`bad --drops ${opt.drops === true ? '(no value)' : opt.drops}: comma-separated seconds, e.g. --drops 12,24.5`);
  const prefix = path.resolve(typeof opt.out === 'string' ? opt.out : path.join(path.dirname(path.resolve(file)), '..', 'qa', 'audio'));
  try { fs.mkdirSync(path.dirname(prefix), { recursive: true }); } catch (e) { die(`cannot create ${path.dirname(prefix)}: ${e.code || e.message}`); }
  const { I, LRA, TP } = measureLoudness(file);
  // the pictures are the only way to "listen": an image that was not written is an error, not a path to print
  const picture = (argv, png) => {
    fs.rmSync(png, { force: true });                       // a stale image from an earlier run must not pass for this one
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', file, ...argv, png], { encoding: 'utf8' });
    if (r.status !== 0 || !fs.existsSync(png) || fs.statSync(png).size === 0) die(`could not write ${png}${r.stderr ? ': ' + r.stderr.trim().split('\n').pop() : ''}`);
  };
  picture(['-filter_complex', 'showwavespic=s=1600x320:split_channels=1:colors=0x4fd1c5|0xf6ad55', '-frames:v', '1'], `${prefix}-wave.png`);
  picture(['-lavfi', 'showspectrumpic=s=1600x520:legend=1:scale=log'], `${prefix}-spectrum.png`);
  // Decode and analyse incrementally: full-length stereo + mono + every FFT frame used
  // several GB on 20-minute audio. This retains only one FFT window and 10 ms RMS buckets.
  const { n, clip, bins, quiet, rmsDb } = await analyseAudio(file), dur = n / SR;
  // power per octave band (pink noise = flat), in dB relative to the 1 kHz octave
  const band = (a, b) => { let s = 0; for (let k = Math.round(a * 4096 / SR); k < Math.round(b * 4096 / SR); k++) s += bins[k] || 0; return s; };
  const OCT = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000], pw = OCT.map(c => band(c / Math.SQRT2, c * Math.SQRT2) + 1e-20);
  const ref = pw[5], db = OCT.map((c, i) => +(10 * Math.log10(pw[i] / ref)).toFixed(1));
  const label = c => (c >= 1000 ? c / 1000 + 'k' : String(c));
  const lowDb = 10 * Math.log10((pw[0] + pw[1] + pw[2]) / 3 / ref), highDb = 10 * Math.log10((pw[7] + pw[8]) / 2 / ref);
  // drops: is there a breath before each hit, and does the hit land louder than what came before?
  const tl = await loadTimeline(findTimeline(file, opt.timeline));
  const tlOk = sameClock(tl, dur);
  const drops = typeof opt.drops === 'string' ? opt.drops.split(',').map(Number).filter(v => v > 0 && v < dur) : tlOk ? tl.DROPS.filter(v => v > 0 && v < dur) : [];
  const beat = (tlOk && tl.BEAT > 0 ? tl.BEAT : 0.5);
  const dropLines = [], dropWarn = [];
  for (const d of drops) {
    const breath = rmsDb(d - beat / 2, d - 0.01), bar = rmsDb(d - beat / 2 - 4 * beat, d - beat / 2), hit = rmsDb(d, d + 2 * beat);
    if (![breath, bar, hit].every(Number.isFinite)) continue;
    const dip = bar - breath, lift = hit - bar, f = v => (v >= 0 ? '+' : '') + v.toFixed(1);
    dropLines.push(`drop @${d.toFixed(2)}s: last ½ beat ${f(-dip)} dB vs the bar before · hit ${f(lift)} dB vs that bar`);
    if (dip < 4) dropWarn.push({ id: 'drop-breath', msg: `no audible breath before the drop at ${d.toFixed(2)}s (last half-beat only ${dip.toFixed(1)} dB below the bar before): stop drums / pads there, keep at most a riser tail (sound.md §8); if this piece does not use a drop arc, leave the hit out of DROPS` });
    if (lift < 1) dropWarn.push({ id: 'drop-lift', msg: `the drop at ${d.toFixed(2)}s does not land louder than the bar before it (${f(lift)} dB): thin the build-up or add weight on the hit` });
  }

  const warn = [];
  if (!(I > -15.5 && I < -12.5)) warn.push({ id: 'loudness', msg: `integrated loudness ${I} LUFS is off target (−14 ± 1)` });
  if (TP > -1) warn.push({ id: 'true-peak', msg: `true peak ${TP} dBFS is above −1 dBTP (lower the master or limit harder)` });
  if (clip > 10) warn.push({ id: 'clip', msg: `${clip} clipped samples` });
  if (lowDb > 14) warn.push({ id: 'boomy', msg: `boomy: the 31–125 Hz octaves sit ${lowDb.toFixed(1)} dB above 1 kHz (typical mixes: +4…+12). Cut sub/bass gain, shorten kick decay, high-pass pads/music` });
  if (lowDb < 0) warn.push({ id: 'thin-low', msg: `thin: almost no low end (${lowDb.toFixed(1)} dB re 1 kHz); add a kick/sub or bass, unless the piece is deliberately delicate` });
  if (highDb < -24) warn.push({ id: 'dull', msg: `dull: the 4–8 kHz octaves sit ${highDb.toFixed(1)} dB below 1 kHz (typical: −6…−18). Add hats/shakers, transients, brighter synth cutoffs` });
  if (highDb > -2) warn.push({ id: 'harsh', msg: `harsh/hissy: 4–8 kHz is ${highDb.toFixed(1)} dB re 1 kHz; tame noise layers, hats, risers` });
  if (quiet.length) warn.push({ id: 'silences', msg: `silences: ${quiet.map(q => q.join('–') + 's').join(', ')} (fine only if intentional, e.g. the breath before a drop)` });
  warn.push(...dropWarn);
  // bgm-gap：镜头切换（SHOTS 相邻 t0）±0.7s 交叉窗的短时凹坑——分段配乐「段尾淡出+冷启动」的可听停顿。
  // 与「两段响度本来不同」区分：凹坑必须连较轻一侧都低 3dB 以上才算停顿（一段轻一段响的正常过渡不报）。
  if (tlOk && tl.SHOTS.length > 1) {
    for (const t of tl.SHOTS.slice(1).map(s => s.t0).filter(t => t > 2 && t < dur - 2)) {
      const dip = rmsDb(t - 0.7, t + 0.7);
      const before = rmsDb(t - 2.2, t - 0.8), after = rmsDb(t + 0.8, t + 2.2);
      if (![dip, before, after].every(Number.isFinite)) continue;
      const depth = Math.min(before, after) - dip;
      if (depth > 3) warn.push({ id: 'bgm-gap', msg: `audible dip across the shot boundary at ${t.toFixed(2)}s (${depth.toFixed(1)} dB below the lighter side): overlap the neighbouring BGM segments instead of fading out and restarting — each starts one beat early (at = shot t0 − 1 beat) and ends one beat late; the new segment comes in full with S.fadeEq while the old one fades underneath (sound.md §8.1 分段配乐)` });
    }
  }
  console.log(`${file}\n  duration ${dur.toFixed(2)}s · ${I} LUFS · LRA ${LRA} LU · true peak ${TP} dBFS · streaming analysis (10 ms RMS buckets)`);
  console.log('  octave power, dB re 1 kHz (pink noise = all 0): ' + OCT.map((c, i) => `${label(c)} ${db[i] > 0 ? '+' : ''}${db[i]}`).join(' · '));
  if (dropLines.length) console.log('  ' + dropLines.join('\n  '));
  else if (tlOk && !tl.hasDrops) console.log('  drops: none declared (export DROPS = [t, …] in timeline.js to measure the breath before each hit)');
  console.log(`  images: ${prefix}-wave.png, ${prefix}-spectrum.png`);
  // ACK_WARNS：timeline.js 里声明的风格选择（同一钟表才认）——匹配的提示降级为 ACK，不进 WARN。
  // WARN 行带上 [id]：声明 ACK 必须精确写 id，只看 msg 猜不出来（实战把 'silences' 写成 'silence-0.55-1.2'）。
  const ack = tlOk && Array.isArray(tl.ACK_WARNS) ? tl.ACK_WARNS : [];
  const active = warn.filter(w => !ack.includes(w.id)), said = warn.filter(w => ack.includes(w.id));
  const unmatched = ack.filter(id => !warn.some(w => w.id === id));
  if (active.length) console.log('  WARN\n   - ' + active.map(w => `[${w.id}] ${w.msg}`).join('\n   - '));
  else console.log('  OK: loudness, peaks and band balance look sane');
  if (said.length) console.log('  ACK (declared in timeline.js ACK_WARNS — deliberate style, not a defect)\n   - ' + said.map(w => `[${w.id}] ${w.msg}`).join('\n   - '));
  if (unmatched.length) {
    const known = [...new Set(warn.map(w => w.id))];
    console.log(`  ! ACK_WARNS 里声明的 ${unmatched.map(id => `'${id}'`).join(', ')} 本轮没有匹配到任何提示（id 要精确，常见 warn id：${known.length ? known.join(', ') : '本轮无 warn 可 ACK'}）；写错的 id 不会报错，只是悄悄不生效`);
  }
}

function measureLoudness(file) {
  const meter = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'info', '-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], { encoding: 'utf8' });
  if (meter.error || meter.status !== 0) die(`could not measure audio: ${meter.error?.message || meter.stderr.trim().split('\n').pop()}`);
  if (!meter.stderr.includes('Summary:')) die('could not measure audio: ffmpeg returned no ebur128 summary');
  const sum = meter.stderr.slice(meter.stderr.lastIndexOf('Summary:'));
  const I = +(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1] ?? NaN), LRA = +(/LRA:\s+(-?[\d.]+) LU/.exec(sum)?.[1] ?? NaN), TP = +(/Peak:\s+(-?(?:[\d.]+|inf)) dBFS/.exec(sum)?.[1]?.replace('-inf', '-Infinity') ?? NaN);
  if ([I, LRA, TP].some(Number.isNaN)) die('could not measure audio: malformed ebur128 summary');
  return { I, LRA, TP };
}

async function loudness() {
  const file = pos[1]; if (!file || !fs.existsSync(file)) die('usage: audio.mjs loudness <file>');
  const values = measureLoudness(file);
  console.log(JSON.stringify(values, (_, value) => value === -Infinity ? '-Infinity' : value));
}

async function analyseAudio(file) {
  const ff = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-f', 'f32le', '-ac', '2', '-ar', String(SR), '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '', pending = Buffer.alloc(0), n = 0, clip = 0, count = 0, energy = 0, quietStart = -1;
  const fftWindow = new Float32Array(4096), bins = new Float64Array(2049), energies = [], quiet = [];
  const bucketSize = Math.round(SR * 0.01), quietSize = Math.round(SR * 0.05);
  let bucketEnergy = 0, quietEnergy = 0;
  ff.stderr.on('data', d => { err = (err + d).slice(-4096); });
  const closed = new Promise((resolve, reject) => { ff.on('error', reject); ff.on('close', code => code === 0 ? resolve() : reject(new Error(`audio decode failed: ${err.trim() || 'exit ' + code}`))); });
  // Observe rejection while stdout is consumed, then propagate it below.
  closed.catch(() => {});
  for await (const chunk of ff.stdout) {
    const buf = pending.length ? Buffer.concat([pending, chunk]) : chunk, end = buf.length - buf.length % 8;
    for (let i = 0; i < end; i += 8) {
      const l = buf.readFloatLE(i), r = buf.readFloatLE(i + 4), mono = (l + r) / 2;
      if (Math.abs(l) >= 0.999 || Math.abs(r) >= 0.999) clip++;
      energy = mono * mono; bucketEnergy += energy; quietEnergy += energy;
      fftWindow[count++] = mono; n++;
      if (count === fftWindow.length) {
        const spectrum = stft(fftWindow, 4096, 2048)[0];
        for (let k = 0; k < spectrum.length; k++) bins[k] += spectrum[k] * spectrum[k];
        fftWindow.copyWithin(0, 2048); count = 2048;
      }
      if (n % bucketSize === 0) { energies.push(bucketEnergy); bucketEnergy = 0; }
      if (n % quietSize === 0) {
        const s = n - quietSize, db = 10 * Math.log10(quietEnergy / quietSize + 1e-12);
        if (db < -50) { if (quietStart < 0) quietStart = s; }
        else { if (quietStart >= 0 && (s - quietStart) / SR >= 0.6) quiet.push([+(quietStart / SR).toFixed(2), +(s / SR).toFixed(2)]); quietStart = -1; }
        quietEnergy = 0;
      }
    }
    pending = Buffer.from(buf.subarray(end));
  }
  await closed;
  if (!n || pending.length) throw new Error('audio decoder returned empty or truncated PCM');
  if (n % bucketSize) energies.push(bucketEnergy);
  if (quietStart >= 0 && (n - quietStart) / SR >= 0.6) quiet.push([+(quietStart / SR).toFixed(2), +(n / SR).toFixed(2)]);
  const rmsDb = (a, b) => {
    const i0 = Math.max(0, Math.round(a * SR / bucketSize)), i1 = Math.min(energies.length, Math.round(b * SR / bucketSize));
    if (i1 <= i0) return NaN;
    let sum = 0; for (let i = i0; i < i1; i++) sum += energies[i];
    return 10 * Math.log10(sum / ((i1 - i0) * bucketSize) + 1e-12);
  };
  return { n, clip, bins, quiet, rmsDb };
}

function numberOpt(key, fallback) {
  if (opt[key] === undefined) return fallback;
  const v = +opt[key];
  if (!Number.isFinite(v)) die(`bad --${key} ${opt[key]}: needs a number`);
  return v;
}
function frameDb({ L, R }) {
  const hop = Math.round(SR * FRAME_SEC), n = Math.ceil(L.length / hop), out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let sum = 0, count = 0;
    const end = Math.min(L.length, (f + 1) * hop);
    for (let i = f * hop; i < end; i++) { sum += L[i] * L[i] + R[i] * R[i]; count += 2; }
    out[f] = 10 * Math.log10(sum / Math.max(1, count) + 1e-12);
  }
  return out;
}
function readDuckTrace(dir, name) {
  const file = path.join(dir, `${name}.duck.json`);
  if (!fs.existsSync(file)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!(j.rate > 0) || !Array.isArray(j.gain) || !j.gain.length) return null;
    return { rate: +j.rate, gain: j.gain.map(Number) };
  } catch {
    return null;
  }
}
function maxRiseUnderVoice(trace, voice, gate) {
  const hop = 1 / trace.rate, k = Math.max(1, Math.round(0.2 / hop));
  const db = trace.gain.map(g => 20 * Math.log10(Math.max(1e-6, g)));
  const activeAt = t => voice[Math.min(voice.length - 1, Math.max(0, Math.floor(t / FRAME_SEC)))] > gate;
  let max = 0, at = 0;
  for (let i = k; i < db.length; i++) {
    const t0 = (i - k) * hop, t1 = i * hop;
    if (!activeAt(t0) || !activeAt(t1)) continue;
    const d = db[i] - db[i - k];
    if (d > max) { max = d; at = t1; }
  }
  return { db: max, at };
}
function findPumps(trace) {
  const hop = 1 / trace.rate, db = trace.gain.map(g => 20 * Math.log10(Math.max(1e-6, g)));
  const half = Math.max(1, Math.round(0.75 / hop));
  const before = Math.max(1, Math.round(0.6 / hop));
  const after = Math.max(1, Math.round(1.5 / hop));
  const out = [];
  for (let i = half; i < db.length; i++) {
    let peak = true;
    for (let j = Math.max(0, i - half); j <= Math.min(db.length - 1, i + half); j++) {
      if (db[j] > db[i] + 1e-9) { peak = false; break; }
    }
    if (!peak) continue;
    let lo0 = Infinity, lo1 = Infinity;
    for (let j = Math.max(0, i - before); j <= i; j++) lo0 = Math.min(lo0, db[j]);
    for (let j = i; j <= Math.min(db.length - 1, i + after); j++) lo1 = Math.min(lo1, db[j]);
    if (db[i] - lo0 >= 2 && db[i] - lo1 >= 2) {
      out.push({ t: +(i * hop).toFixed(2), rise: +(db[i] - lo0).toFixed(1), fall: +(db[i] - lo1).toFixed(1) });
      i += after;
    }
  }
  return out;
}

async function mix() {
  const dir = path.resolve(typeof pos[1] === 'string' ? pos[1] : 'audio/stems');
  if (!fs.existsSync(dir)) die(`stems not found: ${dir} — build with: node audio.mjs build score.mjs --out audio/music.wav --stems`);
  const stems = fs.readdirSync(dir).filter(f => f.endsWith('.wav')).map(f => path.basename(f, '.wav')).sort();
  if (!stems.length) die(`no .wav stems in ${dir}`);
  const voiceName = typeof opt.voice === 'string'
    ? opt.voice.replace(/\.wav$/i, '')
    : ['voice', 'vo', 'narration', 'dialogue'].find(n => stems.includes(n));
  if (!voiceName || !stems.includes(voiceName)) {
    console.log(`${dir}\n  no voice stem (looked for voice / vo / narration / dialogue; pass --voice <bus>) — mix check skipped`);
    if (opt['require-voice']) die(`no voice stem in ${dir}`);
    return;
  }
  if (stems.length < 2) die(`only the voice stem in ${dir}; nothing to compare it against`);
  const minSep = numberOpt('min-sep', 12), minFoley = numberOpt('min-foley', 6);
  const maxRise = numberOpt('max-rise', 1), gate = numberOpt('gate', -30), presence = numberOpt('presence', -50);
  const voice = frameDb(loadAudio(path.join(dir, `${voiceName}.wav`)));
  const active = [];
  for (let i = 0; i < voice.length; i++) if (voice[i] > gate) active.push(i);
  if (!active.length) die(`the voice stem is silent (no 100 ms frame above ${gate} dBFS): check that narration is on the '${voiceName}' bus`);
  const results = [];
  for (const name of stems) {
    if (name === voiceName) continue;
    const db = frameDb(loadAudio(path.join(dir, `${name}.wav`)));
    // A stem that is silent for half the film must not look 30 dB clear: measure only frames where
    // that bus is actually audible, and report how much of the speech it covers.
    const present = active.filter(i => db[Math.min(i, db.length - 1)] > presence);
    const seps = present.map(i => voice[i] - db[Math.min(i, db.length - 1)]);
    const avg = seps.length ? mean(seps) : null;
    const p10 = seps.length ? quantile(seps, 0.1) : null;
    const worst = seps.length ? Math.min(...seps) : null;
    const coverage = active.length ? present.length / active.length : 0;
    const trace = readDuckTrace(dir, name);
    const rise = trace ? maxRiseUnderVoice(trace, voice, gate) : null;
    const pumps = trace ? findPumps(trace) : [];
    const sfx = /^(foley|sfx|fx|effects?|ui)$/i.test(name);
    const low = avg != null && avg < (sfx ? minFoley : minSep);
    const fail = !sfx && low;
    const notes = [];
    if (avg == null) notes.push(`silent under narration (no frame above ${presence} dBFS)`);
    else if (low) notes.push(sfx
      ? `average ${avg.toFixed(1)} dB under speech (SFX target ≥${minFoley} dB)`
      : `average ${avg.toFixed(1)} dB under speech (music target ≥${minSep} dB): lower its gain or deepen the sidechain`);
    if (!trace && !sfx) notes.push('no duck trace: rebuild with --stems on the current synth.mjs to check pumping');
    if (rise && rise.db > maxRise) notes.push(`duck gain rises ${rise.db.toFixed(1)} dB while the voice is active at ${rise.at.toFixed(2)}s — release/bridge starts too early`);
    if (pumps.length) notes.push(`${pumps.length} recover-then-duck bump(s), first at ${pumps[0].t}s`);
    const verdict = fail || (rise && rise.db > maxRise) ? 'FAIL'
      : (low || pumps.length || (!sfx && p10 != null && p10 < Math.max(6, minSep / 2))) ? 'WARN' : 'OK';
    results.push({
      name, avg: avg == null ? null : round1(avg), p10: p10 == null ? null : round1(p10),
      min: worst == null ? null : round1(worst), coverage: round2(coverage),
      rise: rise ? { db: round1(rise.db), at: round2(rise.at) } : null,
      pumps: pumps.length, trace: !!trace, sfx, verdict, notes,
    });
  }
  const failed = results.filter(r => r.verdict === 'FAIL');
  const report = {
    dir, voice: voiceName, durationSec: round2(voice.length * FRAME_SEC),
    activeSec: round2(active.length * FRAME_SEC), gate, presence, minSep, minFoley, maxRise,
    buses: results, pass: !failed.length,
  };
  if (opt.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`${dir}\n  voice ${voiceName}.wav · active speech ${(active.length * FRAME_SEC).toFixed(1)}s / ${(voice.length * FRAME_SEC).toFixed(1)}s (${Math.round(100 * active.length / voice.length)}%)`);
    console.log(`  separation is voice dB − bus dB over 100 ms frames above ${gate} dBFS, counting only frames where the bus is above ${presence} dBFS; foley may sit closer (warn <${minFoley} dB)\n`);
    console.log(`  ${'BUS'.padEnd(10)} ${'AVG'.padStart(6)} ${'P10'.padStart(6)} ${'MIN'.padStart(6)} ${'COV'.padStart(5)} ${'DUCK↑'.padStart(6)}  VERDICT`);
    for (const r of results) {
      console.log(`  ${r.name.padEnd(10)} ${fmtDb(r.avg).padStart(6)} ${fmtDb(r.p10).padStart(6)} ${fmtDb(r.min).padStart(6)} ${`${Math.round(r.coverage * 100)}%`.padStart(5)} ${(r.rise ? fmtDb(r.rise.db) : '—').padStart(6)}  ${r.verdict}`);
      for (const n of r.notes) console.log(`    - ${n}`);
    }
    console.log(`\n  mix: ${failed.length ? `FAIL — ${failed.map(r => r.name).join(', ')} mask(s) the voice or move under it` : 'PASS — music/percussion stays under narration and the duck does not climb during speech'}`);
    if (results.some(r => !r.sfx && !r.trace)) console.log('  note: some music buses have no duck trace; rebuild with --stems to enable the pump check');
  }
  if (failed.length) process.exitCode = 1;
}

async function mux() {
  const [, v, a] = pos; if (!v || !a) die('usage: audio.mjs mux <video.mp4> <audio.wav> [--out final.mp4]');
  const out = typeof opt.out === 'string' ? opt.out : v.replace(/\.mp4$/, '') + '-final.mp4';
  const vd = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', v]).toString().trim();
  // alimiter 在编码前压掉 PCM 的超限尖峰（look-ahead、削顶深度浅、响度几乎不动）——
  // WAV 母带的 sample peak 上限只有 −2.5 dBFS，而 AAC 编码还有 0.4-0.7 dB 的真峰过冲，
  // inspect 的 −1 dBTP 门限在编码层兜底（limit −1.8 dB → 编码后 ≈ −1.0～−1.2，稳定过闸）。
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', v, '-i', a, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-af', 'apad,alimiter=limit=0.815:level=0', '-t', String(vd), '-movflags', '+faststart', out], { stdio: 'inherit' });
  console.log(out);
}
