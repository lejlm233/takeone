#!/usr/bin/env node
// Look at a rendered video. Two kinds of output, kept apart on purpose:
//   • technical checks (PASS / FAIL, exit code 1 on any FAIL): file, size, fps, duration, frames, audio, black frames, loudness
//   • review material (images + notes) for a human-style look: contact sheets, strips, dead air, cuts, loop seam
//
//   node inspect.mjs qa <video> [--out qa/final] [--expect-size 1920x1080] [--expect-fps 30] [--expect-duration 16]
//                              [--audio required|none|any] [--loop] [--timeline <proj>/timeline.js | none]
//                              [--spec <proj>/delivery.json | none]  (auto-finds delivery.json next to out/)
//   node inspect.mjs sheet <video> [--cells 24] [--width 320] [--out qa/sheet]
//   node inspect.mjs phone <video> [--out qa/phone]
//   node inspect.mjs strip <video> --at 4.1 [--frames 12] [--step 1] [--width 320]
//   node inspect.mjs frames <video> 1.5 4 9.2 [--out qa/f]
//   node inspect.mjs loop <video>
//   node inspect.mjs motion <video> [--freeze 0.8] [--timeline …]
// Reading a reference video (step 1: learn its structure, not its assets):
//   node inspect.mjs grid <ref> [--thresh 5] [--debounce 0.2] [--tol 1.5] [--strips]   cut/transition starts + the beat grid they sit on
//   node inspect.mjs heat <ref> [--at 1.2,3.4,…] [--skip 0.35]                         where inside each segment things move
// qa without --expect-size / --expect-fps / --expect-duration / --audio says which checks did NOT run (never "all passed").
// TAKEONE_SCALE=2 in the environment means the film was rendered at 2× delivery pixels: --expect-size
// is still given as the logical stage (e.g. 1920x1080) and is scaled to 3840x2160 here. Run a
// standalone re-check of an existing 4K film WITHOUT the env and pass --expect-size 3840x2160 instead.
// The project's timeline.js (found next to out/ automatically) may export HOLDS = [[t0, t1], …]: freezes inside a
// declared hold are reported as intended holds instead of dead air. SHOTS = [{ id, t0, t1 }] makes motion report per shot.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { args, die } from './lib/browser.mjs';
import { findTimeline, loadTimeline, sameClock } from './lib/project.mjs';
import { deliveryFor } from './lib/delivery.mjs';
import { diffProfile, shotMotion, bursts, findStarts, fitGrid, heatmap } from './lib/frames.mjs';

const { pos, opt } = args(process.argv.slice(2));
const [cmd, video] = pos;
const CMDS = { qa, sheet, phone, strip, frames, loop, motion, grid, heat };
if (!CMDS[cmd]) die('usage: inspect.mjs qa|sheet|phone|strip|frames|loop|motion|grid|heat <video> …');
if (!video || !fs.existsSync(video)) die(`video not found: ${video}`);
const info = probe(video);
const outPrefix = path.resolve(typeof opt.out === 'string' ? opt.out.replace(/\.png$/, '') : path.join(path.dirname(path.resolve(video)), '..', 'qa', path.basename(video, path.extname(video))));
fs.mkdirSync(path.dirname(outPrefix), { recursive: true });

function probe(v) {
  let j;
  try { j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-count_packets', v], { stdio: ['ignore', 'pipe', 'pipe'] }).toString()); }
  catch (e) { die(`cannot read ${v}: ${String(e.stderr || e.message).trim().split('\n')[0]}`); }
  const vs = j.streams.find(s => s.codec_type === 'video'); if (!vs) die(`no video stream in ${v}`);
  const [a, b] = vs.r_frame_rate.split('/').map(Number);
  return { dur: +j.format.duration, w: vs.width, h: vs.height, fps: b ? a / b : 0, frames: +(vs.nb_read_packets || vs.nb_frames || 0), audio: j.streams.some(s => s.codec_type === 'audio') };
}
// run ffmpeg and insist the output file really exists and is non-empty
function ffOut(argv, file) {
  try { fs.rmSync(file, { force: true }); } catch {}
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...argv, file], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(file) || fs.statSync(file).size === 0) die(`ffmpeg produced no ${path.basename(file)}${r.stderr ? ': ' + r.stderr.trim().split('\n').pop() : ''}`);
  return file;
}
const inRange = (t, label) => { if (!(t >= 0 && t < info.dur)) die(`${label} ${t}s is outside the video (0–${info.dur.toFixed(2)}s)`); return t; };
const hasDrawtext = (() => { try { return execFileSync('ffmpeg', ['-hide_banner', '-filters'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().includes(' drawtext '); } catch { return false; } })();
const stamp = hasDrawtext ? `,drawtext=text='%{pts\\:hms}':x=8:y=8:fontsize=h/9:fontcolor=white:box=1:boxcolor=black@0.6` : '';

function makeSheet(file, cells, width) {
  const cols = cells <= 12 ? 4 : cells <= 20 ? 5 : 6, rows = Math.ceil(cells / cols);
  ffOut(['-i', video, '-vf', `fps=${cells}/${info.dur},scale=${width}:-2${stamp},tile=${cols}x${rows}:padding=4:color=0x111111`, '-frames:v', '1'], file);
  return { cols, rows, step: info.dur / cells };
}
async function sheet() {
  const file = `${outPrefix}-sheet.png`, s = makeSheet(file, +(opt.cells || 24), +(opt.width || 320));
  console.log(`${file}  (${s.cols}×${s.rows}, one cell every ${s.step.toFixed(2)}s${hasDrawtext ? ', timestamps burned in' : ''})`);
}
async function phone() {
  const file = `${outPrefix}-phone.png`;
  makeSheet(file, +(opt.cells || 12), info.h > info.w ? 180 : 320);
  console.log(`${file}  (feed-size cells: if a word is hard to read here, it is too small or too short on screen)`);
}
// n frames, every `step`-th one, starting at `from` seconds
function stripTile(from, n, step, file, width = 320) {
  const cols = Math.min(n, n > 12 ? 5 : 6), rows = Math.ceil(n / cols), pick = step > 1 ? `select='not(mod(n\\,${step}))',` : '';
  ffOut(['-ss', String(from), '-i', video, '-vf', `${pick}scale=${width}:-2${stamp},tile=${cols}x${rows}:padding=4:color=0x111111`, '-frames:v', '1'], file);
  return file;
}
async function strip() {
  if (opt.at === undefined) die('strip needs --at <seconds>');
  const at = inRange(+opt.at, '--at'), n = +(opt.frames || 12), step = Math.max(1, +(opt.step || 1) | 0), from = Math.max(0, at - n * step / 2 / info.fps);
  const file = stripTile(from, n, step, `${outPrefix}-strip-${at.toFixed(2)}.png`, +(opt.width || 320));
  console.log(`${file}  (${n} frames${step > 1 ? `, every ${step}th` : ' in a row'} from ${from.toFixed(2)}s at ${info.fps.toFixed(0)}fps)`);
}
async function frames() {
  const ts = pos.slice(2).map(Number); if (!ts.length) die('frames needs seconds, e.g. frames out/video.mp4 1.5 4');
  for (const t of ts) console.log(ffOut(['-ss', String(inRange(t, 'time')), '-i', video, '-frames:v', '1'], `${outPrefix}-t${t.toFixed(2)}.png`));
}
// A loop's last frame is one frame step BEFORE the first (render(DUR) = render(0)), so first vs last differ by one step
// of motion: comparing that to a fixed threshold fails every loop with fast full-frame motion. Instead, the seam step
// (last → first) must look like the ordinary steps on either side of it (last-1 → last, first → second).
const ssimOf = (a, b) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; return +(/All:(-?[\d.]+)/.exec(r)?.[1] ?? NaN); };   // SSIM goes negative for inverted images: keep the sign
async function loop() {
  const n = info.frames; if (n < 4) die(`loop check needs at least 4 frames (got ${n})`);
  const frame = (k, name) => ffOut(['-i', video, '-vf', `select=eq(n\\,${k})`, '-frames:v', '1'], `${outPrefix}-${name}.png`);
  const first = frame(0, 'first'), second = frame(1, 'second'), prev = frame(n - 2, 'before-last'), last = frame(n - 1, 'last');
  const seam = ssimOf(last, first), steps = [ssimOf(prev, last), ssimOf(first, second)];
  if (![seam, ...steps].every(Number.isFinite)) die('could not measure SSIM between the loop frames');
  const ref = Math.min(...steps);
  // seamless = as similar as a normal step (small tolerance for encoder noise), or near-identical outright
  const ok = seam > 0.97 || seam >= ref - 0.03;
  const twice = ffOut(['-stream_loop', '1', '-i', video, '-c', 'copy'], `${outPrefix}-loop2x.mp4`);
  console.log(`loop seam: last→first SSIM ${seam.toFixed(4)} vs ordinary frame steps ${steps.map(s => s.toFixed(4)).join(' / ')} ${ok ? '(seamless)' : '(visible jump)'} · watch ${twice}`);
  return { ok, seam, ref };
}
function detect() {
  const freezeMin = +(opt.freeze || 0.8);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', video, '-vf', `freezedetect=n=0.0005:d=${freezeMin},blackdetect=d=0.04:pix_th=0.06,select='gt(scene,0.32)',metadata=print:key=lavfi.scene_score:file=-`, '-an', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) die(`ffmpeg could not analyse ${video}: ${r.error?.message || r.stderr.trim().split('\n').pop()}`);
  const txt = r.stdout + '\n' + r.stderr;
  // freezes: pair starts with ends in order; a freeze still open at EOF runs to the end of the video
  const freezes = [];
  for (const m of txt.matchAll(/freeze_(start|end): ([\d.]+)/g)) {
    if (m[1] === 'start') freezes.push([+m[2], null]);
    else if (freezes.length && freezes.at(-1)[1] == null) freezes.at(-1)[1] = +m[2];
  }
  for (const f of freezes) if (f[1] == null) f[1] = info.dur;
  const blacks = [...txt.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map(m => [+m[1], +m[2]]);
  const cuts = [];
  for (const block of r.stdout.split(/(?=frame:)/)) { const t = /pts_time:([\d.]+)/.exec(block), s = /lavfi\.scene_score=([\d.]+)/.exec(block); if (t && s) cuts.push(+t[1]); }
  const fmt = a => a.map(([x, y]) => `${x.toFixed(2)}–${y.toFixed(2)}s`).join(', ');
  return { freezes, blacks, cuts, fmt, freezeMin };
}
// Split freezes into declared holds (timeline.js HOLDS) and the rest. freezedetect needs a few frames to notice a freeze,
// so a freeze counts as a hold when it sits inside a declared window give or take 0.35 s.
async function classifyFreezes(freezes) {
  const tl = await loadTimeline(findTimeline(video, opt.timeline));
  let note = '';
  if (!tl) note = 'no timeline.js found: declare deliberate holds as HOLDS = [[t0, t1]] in timeline.js (or pass --timeline)';
  else if (tl.error) note = `could not read ${tl.file}: ${tl.error}`;
  else if (!sameClock(tl, info.dur)) note = `timeline DUR ${tl.DUR ?? '?'}s ≠ video ${info.dur.toFixed(2)}s (a segment?): HOLDS not applied`;
  else if (!tl.hasHolds) note = 'timeline.js has no HOLDS: declare deliberate holds (end card, a held breath) as HOLDS = [[t0, t1]]';
  const holds = note ? [] : tl.HOLDS;
  const isHold = ([a, b]) => holds.some(([h0, h1]) => a >= h0 - 0.35 && b <= h1 + 0.35);
  return { intended: freezes.filter(isHold), dead: freezes.filter(f => !isHold(f)), note };
}
async function motion() {
  const { freezes, blacks, cuts, fmt, freezeMin } = detect();
  const { intended, dead, note } = await classifyFreezes(freezes);
  const b = [0, ...cuts, info.dur]; let longest = 0; for (let i = 1; i < b.length; i++) longest = Math.max(longest, b[i] - b[i - 1]);
  console.log(`dead air (frozen ≥ ${freezeMin}s): ${dead.length ? fmt(dead) : 'none'}`);
  if (intended.length) console.log(`intended holds (HOLDS in timeline.js): ${fmt(intended)}`);
  else if (note && dead.length) console.log(`  (${note})`);
  console.log(`black frames: ${blacks.length ? fmt(blacks) : 'none'}`);
  console.log(`hard cuts (${cuts.length}): ${cuts.map(c => c.toFixed(2)).join(', ') || 'none'}; longest uncut stretch ${longest.toFixed(2)}s`);
  for (const l of await motionReport(cuts)) console.log(l);
}

// Per shot (SHOTS in timeline.js, else the stretches between hard cuts): how much of the frame changes per step,
// how many steps change nothing, sudden spikes, stutter; plus one-frame flashes. Review material, never pass/fail:
// a quiet style is allowed to be still, a stepped style is allowed to stutter.
async function motionReport(cuts) {
  const prof = await diffProfile(video, info), fps = info.fps;
  const tl = await loadTimeline(findTimeline(video, opt.timeline));
  const clockOk = sameClock(tl, info.dur), holds = clockOk ? tl.HOLDS : [];
  const b = [0, ...cuts, info.dur];
  const segs = clockOk && tl.SHOTS.length ? tl.SHOTS : b.slice(1).map((t1, i) => ({ id: `#${i + 1}`, t0: b[i], t1 })).filter(s => s.t1 - s.t0 >= 0.2);
  const pct = v => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`, ts = a => a.slice(0, 6).map(t => t.toFixed(2)).join(', ') + (a.length > 6 ? ', …' : '') + 's';
  const held = s => holds.some(([h0, h1]) => Math.min(h1, s.t1) - Math.max(h0, s.t0) >= 0.8 * (s.t1 - s.t0));
  const lines = [`motion per ${clockOk && tl.SHOTS.length ? 'shot (SHOTS in timeline.js)' : 'stretch between hard cuts'}: share of the frame changing per frame step · steps where nothing changes · sudden jumps`];
  // a run of 3+ "cuts" each < 0.35 s apart is the picture being regenerated, not editing: measure those steps.
  // One or two close cuts stay cuts (a hit that inverts the frame for a beat and back is two cuts).
  const runs = []; for (const c of cuts) { if (runs.length && c - runs.at(-1).at(-1) < 0.35) runs.at(-1).push(c); else runs.push([c]); }
  const realCuts = runs.filter(r => r.length <= 2).flat();
  // 转场窗口（cut / 镜头边界 / TURNS ±0.6s）：圆形揭示、擦除、收缩这类画面重建天然整帧变化，
  // 窗口里的 spike 是转场的一部分，不是 glitch（2026-11-21《马桶》实战：圆收缩被记 3 处 jumps）。
  const turns = clockOk ? tl.TURNS : [];
  const boundaries = clockOk && tl.SHOTS.length ? tl.SHOTS.slice(1).map(s => s.t0) : [];
  const transition = t => [...realCuts, ...boundaries, ...turns].some(b0 => Math.abs(t - b0) < 0.6);
  for (const r of shotMotion(prof, fps, segs, realCuts)) {
    const head = `  ${r.id.padEnd(10)} ${r.t0.toFixed(2)}–${r.t1.toFixed(2)}s`;
    if (r.moving === undefined) { lines.push(`${head}  (too short to measure)`); continue; }
    const notes = [];
    const spikes = r.spikes, inTurn = spikes.filter(transition), outTurn = spikes.filter(t => !transition(t));
    if (r.still >= 0.95 && !held(r)) notes.push('nothing moves: a deliberate hold (add it to HOLDS) or dead air?');
    if (outTurn.length) notes.push(`sudden jumps at ${ts(outTurn)}: a deliberate hit (inversion, smash), whole-frame churn (noise reseeded every few frames reads as flicker) or a glitch? look with strip --at`);
    if (inTurn.length) notes.push(`jumps at ${ts(inTurn)} sit in a transition window (cut / turn ± 0.6s): the frame is being rebuilt by the reveal / wipe — expected, not a glitch`);
    if (r.alternation > 0.5 && r.still > 0.2 && r.still < 0.8) notes.push('every other step is still: stepped animation (fine if the style steps, but the camera should stay smooth) or duplicated frames');
    lines.push(`${head}  moving ${pct(r.moving)} · still ${pct(r.still)} · jumps ${r.spikes.length}${notes.map(n => `\n      ↳ ${n}`).join('')}`);
  }
  for (const r of bursts(prof, fps)) lines.push(`rapid whole-frame changes ${r.t0.toFixed(2)}–${r.t1.toFixed(2)}s: ${r.n} in a row, one every ~${r.every.toFixed(2)}s — a deliberate fast montage, or strokes / noise / textures regenerated every few frames (reads as flicker: keep positions fixed, vary a parameter continuously)`);
  const fl = prof.flashes.map(k => k / fps);
  lines.push(`flash frames (one frame unlike both neighbours, which match each other): ${fl.length ? ts(fl) + ' — a glitch, a blank frame or a stray layer, unless it is a deliberate one-frame strobe' : 'none'}`);
  return lines;
}

// ── reading a reference video ──
async function grid() {
  const prof = await diffProfile(video, info), fps = info.fps;
  const starts = findStarts(prof, fps, { thresh: +(opt.thresh || 5), debounce: +(opt.debounce || 0.2) });
  const fit = fitGrid(starts, fps, { tol: +(opt.tol || 1.5) });
  const sec = starts.map(f => +(f / fps).toFixed(3));
  const json = `${outPrefix}-grid.json`;
  fs.writeFileSync(json, JSON.stringify({ video: path.basename(video), fps: +info.fps.toFixed(3), duration: +info.dur.toFixed(3), starts: sec, grid: fit }, null, 1));
  console.log(`${starts.length} cut / transition starts: ${sec.map(t => t.toFixed(2)).join(', ') || 'none'}`);
  if (fit) {
    console.log(`grid: one step = ${fit.stepFrames} frames (${fit.stepSec}s), first on ${fit.offsetSec}s; ${fit.inliers}/${fit.total} starts sit on it (worst ${fit.maxResidualFrames} frames off)`);
    console.log(`  BPM if one step is…  ${fit.bpmCandidates.map(c => `${c.step}: ${c.bpm}`).join(' · ') || '(outside 60–200 BPM for every reading)'}`);
    console.log(`  segment lengths in steps: ${fit.unitsPerSegment.join(' ')}   (shrinking numbers = the cut accelerates while the tempo stays)`);
    if (fit.outliers.length) console.log(`  off the grid: ${fit.outliers.join(', ')}s (false detections, or deliberate off-beat cuts)`);
    console.log('  confirm with the music when there is a track: audio.mjs beats <ref> (the picture grid and the beat grid should agree)');
  } else console.log('no regular grid: fewer than 4 starts, or no step holds 80 % of them (cut to phrases, or to the voice, not to a fixed beat)');
  if (opt.strips) {
    const step = Math.max(1, Math.round(fps / 30));
    for (const f of starts) console.log('  ' + stripTile(Math.max(0, (f - 2) / fps), 15, step, `${outPrefix}-start-${(f / fps).toFixed(2)}.png`, 240));
    console.log(`  (15 frames from 2 frames before each start, ${step > 1 ? `every ${step}th frame` : 'every frame'}: read the transition mechanism here, not from a sheet)`);
  }
  console.log(`${json}\nnext: inspect.mjs heat ${path.relative(process.cwd(), video)}  (what moves inside each segment)`);
}

async function heat() {
  const fps = info.fps;
  let cutsAt;
  if (opt.at !== undefined) {
    cutsAt = String(opt.at).split(',').map(Number);
    if (opt.at === true || cutsAt.some(v => !Number.isFinite(v))) die(`bad --at ${opt.at}: segment boundaries in seconds, e.g. --at 1.2,3.4`);
  } else {
    const tl = await loadTimeline(findTimeline(video, opt.timeline));
    if (sameClock(tl, info.dur) && tl.SHOTS.length) cutsAt = tl.SHOTS.slice(1).map(s => s.t0);
    else cutsAt = findStarts(await diffProfile(video, info), fps, { thresh: +(opt.thresh || 5), debounce: +(opt.debounce || 0.2) }).map(f => f / fps);
  }
  const b = [0, ...cutsAt.filter(t => t > 0 && t < info.dur).sort((x, y) => x - y), info.dur];
  const segs = b.slice(1).map((t1, i) => ({ t0: b[i], t1 })).filter(s => s.t1 - s.t0 >= 0.15);
  if (!segs.length) die('no segment is long enough (≥ 0.15 s) to measure');
  const file = `${outPrefix}-heat.png`;
  const areas = await heatmap(video, info, segs, file, { skip: +(opt.skip ?? 0.35) });
  console.log(`${file}  (${segs.length} cells, left to right: each segment's last frame in gray, everything that moved inside it in red)`);
  segs.forEach((s, i) => console.log(`  #${String(i + 1).padEnd(3)} ${s.t0.toFixed(2)}–${s.t1.toFixed(2)}s  ${areas[i] == null ? 'too short' : `${(areas[i] * 100).toFixed(1)}% of the frame moves`}`));
  console.log('Write down what moves and where (a main action plus small loops?), and how much: that is the motion budget to learn, not the imagery.');
}

function loudness(file) {
  // Per-frame ebur128 messages are verbose; keep only the final info-level summary.
  // Capturing 10 log lines/s overflowed spawnSync's buffer on videos around ten minutes long.
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'info', '-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) die(`could not measure loudness: ${r.error?.message || r.stderr.trim().split('\n').pop()}`);
  const st = r.stderr;
  if (!st.includes('Summary:')) die('could not measure loudness: ffmpeg returned no ebur128 summary');
  const sum = st.slice(st.lastIndexOf('Summary:'));
  const I = +(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1] ?? NaN), TP = +(/Peak:\s+(-?(?:[\d.]+|inf)) dBFS/.exec(sum)?.[1]?.replace('-inf', '-Infinity') ?? NaN);
  if (Number.isNaN(I) || Number.isNaN(TP)) die('could not measure loudness: malformed ebur128 summary');
  return { I, TP };
}

async function qa() {
  // TAKEONE_SCALE (host's build.sh chain) scales the delivery pixels, not the logical stage:
  // build.sh still passes --expect-size as the 1080p stage, so scale the expectation the same way.
  const SCALE = [1, 2].includes(+process.env.TAKEONE_SCALE) ? +process.env.TAKEONE_SCALE : 1;
  // delivery.json is the project's confirmed spec. Fill anything the caller did not pass explicitly;
  // an explicit flag still wins, so build.sh and a one-off re-check keep their own precedence.
  let spec = null;
  try { spec = deliveryFor(video, opt.spec); }
  catch (e) { die(`delivery spec: ${e.message}`); }
  if (opt.audio === undefined && spec?.audio) opt.audio = spec.audio === 'none' ? 'none' : 'required';
  if (opt['expect-size'] === undefined && spec?.size) opt['expect-size'] = spec.size;
  if (opt['expect-fps'] === undefined && spec?.fps) opt['expect-fps'] = String(spec.fps);
  if (opt.loop === undefined && spec?.loop) opt.loop = true;
  // a typo in the spec must not silently switch a check off
  if (opt.audio !== undefined && !['required', 'none', 'any'].includes(opt.audio)) die(`bad --audio ${opt.audio === true ? '(no value)' : opt.audio}: use required | none | any`);
  let expectSize = opt['expect-size'] === undefined ? null : String(opt['expect-size']);
  if (expectSize && !/^\d+x\d+$/.test(expectSize)) die(`bad --expect-size ${expectSize}: use WxH, e.g. 1920x1080`);
  if (expectSize && SCALE !== 1) {
    const [w, h] = expectSize.split('x').map(Number);
    expectSize = `${w * SCALE}x${h * SCALE}`;
  }
  for (const k of ['expect-fps', 'expect-duration']) if (opt[k] !== undefined && !(+opt[k] > 0)) die(`bad --${k} ${opt[k]}: needs a positive number`);
  const checks = [];   // [ok, label, detail]
  const check = (ok, label, detail) => checks.push([ok, label, detail]);
  check(info.dur > 0 && info.frames > 0, 'file decodes', `${info.frames} frames, ${info.dur.toFixed(2)}s`);
  if (expectSize) check(`${info.w}x${info.h}` === expectSize, 'size', `${info.w}x${info.h} (expected ${expectSize})`);
  if (opt['expect-fps']) check(Math.abs(info.fps - +opt['expect-fps']) < 0.01, 'fps', `${info.fps.toFixed(2)} (expected ${opt['expect-fps']})`);
  if (opt['expect-duration']) check(Math.abs(info.dur - +opt['expect-duration']) <= 1.5 / (info.fps || 30) + 0.05, 'duration', `${info.dur.toFixed(3)}s (expected ${opt['expect-duration']}s)`);
  check(Math.abs(info.frames - Math.round(info.dur * info.fps)) <= 2, 'frame count matches duration × fps', `${info.frames} vs ${Math.round(info.dur * info.fps)}`);
  const audioMode = opt.audio || 'any';
  if (audioMode === 'required') check(info.audio, 'audio track present', info.audio ? 'yes' : 'missing');
  if (audioMode === 'none') check(!info.audio, 'no audio track (silent piece)', info.audio ? 'unexpected audio track' : 'ok');
  const { freezes, blacks, cuts, fmt, freezeMin } = detect();
  check(!blacks.length, 'no black frames', blacks.length ? `${fmt(blacks)} — 多半不是内容缺失：画面底色亮度低于 blackdetect 的 pix_th=0.06（≈15/255）就会被整段判黑（深空/夜场景常见），把背景色抬到亮度 ≥16/255（如 #10151F）即过` : 'none');
  if (info.audio) {
    const { I, TP } = loudness(video);
    check(I > -15.5 && I < -12.5, 'loudness −14 ± 1.5 LUFS', `${I} LUFS`);
    check(TP <= -1, 'true peak ≤ −1 dBTP', `${TP} dBTP`);
  }
  if (opt.loop) { const s = await loop(); check(s.ok, 'loop seam (last→first is an ordinary frame step)', `SSIM ${s.seam.toFixed(4)} vs ordinary steps ≥ ${s.ref.toFixed(4)}`); }
  // Text framing gate retrofitted to builds that ran text-check before inspect (old build.sh copies
  // included). If the report exists, cut / overlap / bleed copy is a delivery failure, not a note —
  // EXCEPT text the page explicitly declared as transition / decorative (window.__msrTextRole). That
  // copy is deliberately masked / cross-faded by the edit, so a cut or an overlap is expected. It is
  // removed from the blocking list but kept as review material below (never silently dropped).
  // A declared role must be EXPLICIT — on the entry or on an embedded box from the text hook. No
  // string guessing from `what`: ordinary copy that happens to mention a role must stay checked.
  // Missing / unrecognised roles remain ordinary copy and are still checked exactly as before.
  const declaredRole = f => {
    const d = f && f.role;
    if (typeof d === 'string' && /^(transition|decorative)$/.test(d)) return d;
    return (Array.isArray(f?.boxes) ? f.boxes : []).map(b => b?.role).find(r => typeof r === 'string' && /^(transition|decorative)$/.test(r)) ?? null;
  };
  let textRoleExempt = [];   // { role, kind, what, t0, t1 } — review material, not a pass/fail item
  {
    const textFile = [...new Set([path.join(path.dirname(outPrefix), 'text.json'), path.join(path.dirname(outPrefix), '..', 'text.json')])].find(p => fs.existsSync(p));
    if (textFile) {
      try {
        const report = JSON.parse(fs.readFileSync(textFile, 'utf8'));
        const blocking = Array.isArray(report.fatal)
          ? report.fatal
          : (report.issues ?? []).filter(i => ['cut', 'overlap', 'bleed'].includes(i.kind));
        // Only entries carrying an explicitly declared role are diverted; everything else unchanged.
        textRoleExempt = blocking.filter(f => declaredRole(f)).map(f => ({ ...f, role: declaredRole(f) }));
        const fatal = blocking.filter(f => !declaredRole(f));
        const exemptNote = textRoleExempt.length
          ? ` (${textRoleExempt.length} declared transition/decorative listed under REVIEW MATERIAL)`
          : '';
        check(fatal.length === 0, 'text framing (cut / overlap / bleed)',
          fatal.length
            ? `${fatal.slice(0, 3).map(f => `${f.kind} @${Number(f.t0).toFixed(2)}s ${f.what}`).join('; ')}${fatal.length > 3 ? `; +${fatal.length - 3} more in ${path.relative(process.cwd(), textFile)}` : ''}`
            : `no blocking text issue in ${path.relative(process.cwd(), textFile)}${exemptNote}`);
      } catch { /* malformed / partial report: the text-check run explains it */ }
    }
  }

  // timeline contract: structural mistakes the eye never catches in a sheet (a scene showing before its
  // page turn, a fractional frame tail truncated by the muxer). Same clock only — a segment render compares apples to oranges.
  const tl = await loadTimeline(findTimeline(video, opt.timeline));
  if (tl && !tl.error && sameClock(tl, info.dur) && tl.SHOTS.length) {
    const aligned = tl.TURNS.length
      ? tl.TURNS.length === tl.SHOTS.length - 1 && tl.SHOTS.slice(1).every((s, i) => Math.abs(s.t0 - tl.TURNS[i]) <= 0.05)
      : null;
    check(aligned !== false, 'TURNS[i] aligns with SHOTS[i+1].t0',
      aligned === false
        ? `TURNS ${JSON.stringify(tl.TURNS)} ≠ shot starts ${JSON.stringify(tl.SHOTS.slice(1).map(s => s.t0))} — a turn that starts before/after the new shot's t0 shows the next scene early (blank page before the flip)`
        : aligned === null ? 'no TURNS exported (fine for cut-based pieces)' : 'every turn starts exactly at the next shot');
    const last = tl.SHOTS.at(-1);
    check(Math.abs(last.t1 - tl.DUR) <= 0.05, 'last shot ends at DUR', `SHOTS end ${last.t1}s vs DUR ${tl.DUR}s — a gap renders frozen/empty frames after the final shot`);
    const frames = tl.DUR * info.fps;
    check(Math.abs(frames - Math.round(frames)) < 0.01, 'DUR × fps is a whole frame count', `${tl.DUR}s × ${info.fps.toFixed(2)} fps = ${frames.toFixed(2)} frames — a fractional tail is truncated by the muxer and the duration check mis-fires`);
    const orphan = tl.VO.filter(v => !tl.SHOTS.some(sh => v.start >= sh.t0 - 0.05 && v.start < sh.t1));
    check(orphan.length === 0, 'every VO line starts inside a shot',
      orphan.length ? `${orphan.map(v => v.id).join(', ')} start outside any SHOTS range — the subtitle pops while its scene does not exist` : `all ${tl.VO.length} lines start inside their shots`);
  }
  // narration contract: TTS/narration audio in the project but no VO exported in timeline.js = the
  // takeone timeline shows an EMPTY narration track. Missed twice in real projects (VO written into
  // the page instead) — hard rule now: if narration files exist, VO must be exported.
  {
    // narration audio lives next to the slug (takeone project layout: <proj>/audio/) or inside it
    // (standalone skill layout: <slug>/audio/) — check both, dedupe by name.
    const slugDir = path.resolve(video, '..', '..');
    const dirs = [path.join(slugDir, 'audio'), path.join(slugDir, '..', 'audio')];
    const seen = new Set();
    const voFiles = [];
    for (const audioDir of dirs) {
      if (!fs.existsSync(audioDir)) continue;
      for (const f of fs.readdirSync(audioDir)) {
        if (!/\.(wav|mp3)$/i.test(f) || seen.has(f)) continue;
        if (/(vo|tts|narration)[-_ .]/i.test(f.replace(/^\d+/, ''))) { seen.add(f); voFiles.push(f); }
      }
    }
    if (voFiles.length) {
      const ok = Boolean(tl && !tl.error && tl.VO.length > 0);
      check(ok, 'narration audio files have a VO export in timeline.js',
        ok ? `${tl.VO.length} VO lines exported for ${voFiles.length} narration file(s)`
          : `${voFiles.length} narration audio file(s) (${voFiles.slice(0, 3).join(', ')}${voFiles.length > 3 ? '…' : ''}) but timeline.js exports no VO — the takeone timeline narration track stays empty. Export VO as [{ id, start, end, text }, …] in timeline.js`);
    }
  }

  // voiceover alignment (2026-11-08, self-promo v4): the piece shrank 100s→88s and the VO table moved
  // with it, but audio/final.wav was still the previous mix — subtitles (driven by the VO table)
  // appeared seconds before the voice did. Three source-level cross-checks catch exactly that drift:
  //   ① audio/final.wav duration vs DUR — a stale mix left behind by any timeline rewrite
  //   ② VO table line duration vs the narration file's measured length
  //   ③ score.mjs VO drop position vs the VO table (the mix must land where the table says)
  {
    const probeSec = (p) => {
      try {
        const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', p], { stdio: ['ignore', 'pipe', 'pipe'] }).toString());
        return +j.format?.duration || 0;
      } catch { return 0; }
    };
    const normName = (s) => s.replace(/\.[a-z0-9]+$/i, '').replace(/^(?:vo|tts|narration)[-_. ]?/i, '').toLowerCase();
    const normId = (s) => s.replace(/^v/i, '').toLowerCase();
    const projRoot = path.resolve(video, '..', '..');
    const audioDirsAlign = [path.join(projRoot, 'audio'), path.join(projRoot, '..', 'audio')];
    const audioFiles = [];
    const seenAudio = new Set();
    for (const d of audioDirsAlign) {
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) {
        if (!/\.(wav|mp3)$/i.test(f) || seenAudio.has(f)) continue;
        seenAudio.add(f);
        audioFiles.push({ name: f, path: path.join(d, f) });
      }
    }
    // ① 成片混音时长 vs DUR：整片长度改了、音频没重建，字幕（跟新表）就会先于配音（跟旧混音）出现。
    //    混音产物名随档位：file 档是 audio/final.wav（外部混好），synth/layer 档是 audio/music.wav（audio.mjs build）
    const finalFile = audioFiles.find((a) => /^final\.wav$/i.test(a.name)) ?? audioFiles.find((a) => /^music\.wav$/i.test(a.name));
    if (finalFile && tl && !tl.error && tl.DUR > 0) {
      const dur = probeSec(finalFile.path);
      if (dur > 0) {
        const drift = Math.abs(dur - tl.DUR);
        check(drift <= 1.5, 'mix duration matches DUR (mix is not stale)',
          drift <= 1.5 ? `${finalFile.name} ${dur.toFixed(2)}s ≈ DUR ${tl.DUR}s`
            : `${finalFile.name} ${dur.toFixed(2)}s vs DUR ${tl.DUR}s — the mix was built for a different timeline length. Rebuild audio after ANY timeline.js change (node audio.mjs build score.mjs): subtitles follow the new table while the stale mix still follows the old one, so the voice lags the subtitles`);
      }
    }
    // ② preview skeleton gate (2026-11-22, neon run)：AI 分段覆写 index.html 丢了 starter 的
    //    preview.js 引用行，预览桥拿不到 __showreelPreview 就 bare 兜底——预览没声音、画幅外
    //    花屏、无画幅虚线框，排查花了八轮。一行 grep 能查的事就该是交付闸，不该是调试局。
    {
      const indexHtml = (() => { try { return fs.readFileSync(path.join(projRoot, 'index.html'), 'utf8'); } catch { return ''; } })();
      check(/src=["']\.\/preview\.js["']/.test(indexHtml), 'preview skeleton — index.html imports ./preview.js',
        indexHtml.includes('preview.js') ? 'ok'
          : 'index.html 缺 starter 骨架的 <script type="module" src="./preview.js"></script>：主进程预览桥 30s 拿不到 __showreelPreview 就 bare 兜底（预览没声音、画幅外花屏、无画幅虚线框）。照 starter/index.html 第 15 行补回');
      check(/<canvas[^>]*id=["']stage["']/.test(indexHtml), 'preview skeleton — canvas #stage present',
        'preview.js 与 motion.js 的 layoutDirectorCanvas 以 #stage 为画布锚点（starter 骨架：<canvas id="stage"></canvas>；不要给它加 position:fixed 满屏 CSS，布局归 layoutDirectorCanvas）');
    }
    // ② VO 表每句时长 vs 口播文件实测：表必须写实测词钟，不认估算
    if (tl && !tl.error && tl.VO.length && audioFiles.length) {
      const byName = new Map(audioFiles.map((a) => [normName(a.name), a]));
      const used = new Set();
      const pairs = [];
      for (const v of tl.VO) {
        const hit = byName.get(normId(v.id)) ?? byName.get(normName(v.id));
        if (hit && !used.has(hit.name)) { used.add(hit.name); pairs.push([v, hit]); }
      }
      const rest = tl.VO.filter((v) => !pairs.some(([vv]) => vv === v));
      const spare = audioFiles.filter((a) => !used.has(a.name) && !/(bgm|bed|final|sfx)/i.test(a.name));
      if (rest.length && spare.length === rest.length) {
        rest.sort((a, b) => a.start - b.start);
        spare.sort((a, b) => a.name.localeCompare(b.name));
        rest.forEach((v, i) => pairs.push([v, spare[i]]));
      }
      const bad = [];
      let matched = 0;
      for (const [v, a] of pairs) {
        const d = probeSec(a.path);
        if (d <= 0) continue;
        if (Math.abs(d - (v.end - v.start)) <= 0.35) matched++;
        else bad.push(`${v.id} table ${(v.end - v.start).toFixed(2)}s ≠ ${a.name} ${d.toFixed(2)}s`);
      }
      if (pairs.length) {
        check(bad.length === 0, 'VO table line durations match narration audio',
          bad.length ? `${bad.join('; ')} — VO start/end must be the measured word-clock (tts_synthesize durationSec / words timestamps), never estimates`
            : `${matched}/${pairs.length} line(s) within ±0.35s`);
      }
    }
    // ③ score.mjs 的 VO 落位 vs VO 表：混音把每句放在 score.mjs 写的 at 上，字幕跟 timeline.js 走——两处必须同一张表
    const tlPathAlign = findTimeline(video, opt.timeline);
    const scorePath = tlPathAlign ? path.join(path.dirname(tlPathAlign), 'score.mjs') : null;
    if (tl && !tl.error && tl.VO.length && scorePath && fs.existsSync(scorePath)) {
      const scoreText = fs.readFileSync(scorePath, 'utf8');
      const entries = [];
      for (const m of scoreText.matchAll(/\{([^{}]*)\}/g)) {
        const body = m[1];
        const fm = body.match(/file:\s*(['"`][^'"`]+['"`])/);
        if (!fm) continue;
        const name = fm[1].slice(1, -1).split('/').pop() ?? '';
        if (!name || /(bgm|bed)/i.test(name) || !/(vo|tts|narration)[-_ .]/i.test(name.replace(/^\d+/, ''))) continue;
        const at = /(?:^|[,{\s])at:\s*([0-9.]+)/.exec(body)?.[1];
        entries.push({ name, at: at !== undefined ? +at : null });
      }
      if (entries.length) {
        const byName = new Map(entries.map((e) => [normName(e.name), e]));
        const mis = [];
        let paired = 0;
        for (const v of tl.VO) {
          const e = byName.get(normId(v.id)) ?? byName.get(normName(v.id));
          if (!e || e.at === null) continue;
          paired++;
          if (Math.abs(e.at - v.start) > 0.15) mis.push(`${v.id} VO start ${v.start.toFixed(2)}s ≠ score at ${e.at.toFixed(2)}s`);
        }
        if (paired) {
          check(mis.length === 0, 'score.mjs VO positions match the VO table',
            mis.length ? `${mis.join('; ')} — the mix drops each line where score.mjs says while subtitles follow timeline.js: keep every VO_LAYERS at equal to VO.start (copy the table, never re-time by hand)`
              : `all ${paired} position(s) within ±0.15s`);
        }
      }
    }
  }

  // what the brief's spec would have checked but nobody asked for: say so, never call that "all passed"
  const unchecked = [['expect-size', 'size'], ['expect-fps', 'fps'], ['expect-duration', 'duration'], ['audio', 'audio track']].filter(([k]) => !opt[k]).map(([, l]) => l);

  const specLine = spec
    ? `\n  spec: ${path.relative(process.cwd(), spec.file)} — ${spec.size ?? 'size ?'} · ${spec.fps ?? 'fps ?'} fps · audio ${spec.audio ?? '?'}${spec.loop ? ' · loop' : ''}`
    : '';
  console.log(`${video}\n  ${info.w}×${info.h} · ${info.fps.toFixed(2)} fps · ${info.dur.toFixed(2)}s · audio: ${info.audio ? 'yes' : 'no'}${specLine}\n\nTECHNICAL CHECKS`);
  for (const [ok, label, detail] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} — ${detail}`);
  if (unchecked.length) console.log(`  NOT CHECKED  ${unchecked.join(', ')} — pass --expect-size WxH --expect-fps N --expect-duration S --audio required|none (build.sh does)`);

  console.log('\nREVIEW MATERIAL (not pass/fail: look at it and judge)');
  makeSheet(`${outPrefix}-sheet.png`, +(opt.cells || 24), 320); console.log(`  sheet: ${outPrefix}-sheet.png`);
  makeSheet(`${outPrefix}-phone.png`, 12, info.h > info.w ? 180 : 320); console.log(`  phone: ${outPrefix}-phone.png`);
  const { intended, dead, note } = await classifyFreezes(freezes);
  const frozen = [...(intended.length ? [fmt(intended) + ' (intended hold: HOLDS in timeline.js)'] : []), ...(dead.length ? [fmt(dead) + (note ? ' (intended hold or dead air?)' : ' (not a declared hold: dead air?)')] : [])];
  console.log(`  frozen ≥ ${freezeMin}s: ${frozen.join('; ') || 'none'}`);
  if (dead.length && note) console.log(`    ${note}`);
  console.log(`  hard cuts: ${cuts.map(c => c.toFixed(2)).join(', ') || 'none'}`);
  // Declared transition / decorative copy is exempt from the framing gate, but stays visible here:
  // a human still judges whether the mask / cross-fade really hides the crop or the stacking.
  if (textRoleExempt.length) {
    console.log(`  text with a declared role (transition / decorative; exempt from the text framing gate, review the marked frames):`);
    for (const f of textRoleExempt) console.log(`    role=${f.role} ${f.kind} @${Number(f.t0).toFixed(2)}–${Number(f.t1).toFixed(2)}s — ${f.what}`);
  }
  // bare-second hint: scene events anchored to absolute seconds break silently when SHOTS move.
  // Comparisons that exactly equal a shot boundary / DUR are global bookends (cover open, close) — fine.
  // BARE_OK (timeline.js): decimals the author declares deliberate because the SHOTS are final —
  // same ACK spirit as HOLDS; writing an unlisted decimal keeps the hint.
  if (tl && !tl.error && sameClock(tl, info.dur) && tl.SHOTS.length) {
    const page = path.join(path.dirname(tl.file), 'index.html');
    if (fs.existsSync(page)) {
      const src = fs.readFileSync(page, 'utf8');
      const anchors = [...tl.SHOTS.map(s => s.t0), ...tl.TURNS, tl.DUR, ...(tl.BARE_OK || [])];
      const bare = [...src.matchAll(/\bt\s*(?:[<>]=?|[+\-*/]=)\s*(\d+\.\d+)\b/g)]
        .filter(m => !anchors.some(a => Math.abs(+m[1] - a) < 0.05));
      if (bare.length) console.log(`  bare-second comparisons in index.html: ${bare.length}× (e.g. ${bare.slice(0, 3).map(m => m[0].trim()).join(', ')}) — anchor scene events to t0-relative delays instead: when SHOTS move, absolute seconds silently point at the wrong moment (SHOTS final and the decimals are honest? declare them as BARE_OK = [32.4, …] in timeline.js)`);
    }
  }
  for (const l of await motionReport(cuts)) console.log('  ' + l);
  // preview.js 副本漂移：scaffold 把技能包的 starter/preview.js 复制进工程，之后各改各的——技能包
  // 修了预览 bug（如 2026-11-21 预览静音自愈）存量工程不会自动更新。工程可以刻意覆写，所以只提示
  // 不覆盖：hash 不同就 diff 一眼，确认是定制还是落后。
  try {
    const projectPreview = path.join(path.dirname(tl?.file ?? video), 'preview.js');
    const starterPreview = fileURLToPath(new URL('../assets/starter/preview.js', import.meta.url));
    if (fs.existsSync(projectPreview) && fs.existsSync(starterPreview)) {
      const h = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 12);
      if (h(projectPreview) !== h(starterPreview))
        console.log(`  note: studio/preview.js differs from the skill's starter/preview.js (${h(projectPreview)} vs ${h(starterPreview)}) — a deliberate project tweak or a stale copy from before a skill fix; diff them after skill updates`);
    }
  } catch { /* hashing is best-effort */ }
  if (info.audio) {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./audio.mjs', import.meta.url)), 'check', video, '--out', `${outPrefix}-audio`, ...(opt.timeline ? ['--timeline', String(opt.timeline)] : [])], { encoding: 'utf8' });
    process.stdout.write((r.stdout + r.stderr).split('\n').map(l => '  ' + l).join('\n') + '\n');
    if (r.status !== 0) console.log('  ! the audio review material is incomplete (audio check failed above); loudness / peak checks were measured separately');
  }
  const failed = checks.filter(c => !c[0]).length;
  if (failed) console.log(`\n${failed} technical check(s) FAILED: fix before delivery.`);
  else if (unchecked.length) console.log(`\nThe ${checks.length} checks that ran passed, but ${unchecked.join(', ')} ${unchecked.length > 1 ? 'were' : 'was'} NOT checked: rerun with the brief's spec before calling this accepted.`);
  else console.log('\nAll technical checks passed. Now review the rendered images by eye against the shot plan.');
  process.exit(failed ? 1 : 0);
}

await CMDS[cmd]();
