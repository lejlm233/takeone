// Read a project's shared clock (timeline.js) from Node, so the QA tools know what was *intended*:
//   DUR    seconds
//   BEAT   seconds per beat
//   HOLDS  [[t0, t1], …]  deliberate still moments (end card, a held breath): not reported as dead air
//   DROPS  [t, …]         hits that should follow a breath of silence (audio check measures the dip before each)
//   SHOTS  [{ id, t0, t1 }, …]  the shot list: motion is reported per shot
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The timeline for a file inside a project: <proj>/out/x.mp4 or <proj>/audio/x.wav → <proj>/timeline.js.
 *  `explicit` = a --timeline value: a path, or 'none' to switch the lookup off. */
export function findTimeline(media, explicit) {
  if (explicit === 'none' || explicit === false) return null;
  if (typeof explicit === 'string') return path.resolve(explicit);
  const f = path.join(path.dirname(path.resolve(media)), '..', 'timeline.js');
  return fs.existsSync(f) ? f : null;
}

/** The timeline next to a source file (score.mjs / score.tone.js), or the project root above it. */
export function findTimelineForSource(source, explicit) {
  if (explicit === 'none' || explicit === false) return null;
  if (typeof explicit === 'string') return path.resolve(explicit);
  const dir = path.dirname(path.resolve(source));
  for (const f of [path.join(dir, 'timeline.js'), path.join(dir, '..', 'timeline.js')]) {
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** Import timeline.js → { file, DUR, BEAT, HOLDS, DROPS } (normalised), or null when there is none.
 *  Never throws: a timeline that fails to import is reported as { file, error }. */
export async function loadTimeline(file) {
  if (!file) return null;
  if (!fs.existsSync(file)) return { file, error: 'not found' };
  let m;
  try { m = await import(pathToFileURL(file).href); }
  catch (e1) {
    // a project without "type": "module" in package.json: evaluate the source as a module anyway (timeline.js has no imports)
    try { m = await import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(file, 'utf8')).toString('base64')); }
    catch { return { file, error: String(e1.message || e1).split('\n')[0] }; }
  }
  const num = v => (Number.isFinite(+v) ? +v : null);
  const holds = (Array.isArray(m.HOLDS) ? m.HOLDS : [])
    .map(h => (Array.isArray(h) ? [num(h[0]), num(h[1])] : [num(h?.t0), num(h?.t1)]))
    .filter(([a, b]) => a != null && b != null && b > a);
  const drops = (Array.isArray(m.DROPS) ? m.DROPS : []).map(num).filter(v => v != null);
  const shots = (Array.isArray(m.SHOTS) ? m.SHOTS : [])
    .map((s, i) => ({ id: String(s?.id ?? `shot${i + 1}`), t0: num(s?.t0), t1: num(s?.t1), move: typeof s?.move === 'string' ? s.move : '', composition: typeof s?.composition === 'string' ? s.composition : '', style: typeof s?.style === 'string' ? s.style : '' }))
    .filter(s => s.t0 != null && s.t1 != null && s.t1 > s.t0);
  // STYLE_LOCK: the primary look this film declares (slug / palette / moves / signature); art-check reads it
  // so composition variety can be judged against the moves the author actually declared.
  const normStyle = (v) => ({
    slug: String(v?.slug ?? ''),
    palette: Array.isArray(v?.palette) ? v.palette.map(String) : [],
    type: Array.isArray(v?.type) ? v.type.map(String) : [],
    subtitle: String(v?.subtitle ?? ''),
    moves: Array.isArray(v?.moves) ? v.moves.map(String) : [],
    signature: String(v?.signature ?? ''),
    transitions: Array.isArray(v?.transitions) ? v.transitions.map(String) : [],
  });
  const lock = m.STYLE_LOCK && typeof m.STYLE_LOCK === 'object' ? m.STYLE_LOCK : null;
  const styleLock = lock ? normStyle(lock) : null;
  // STYLE_SET (optional): per-shot styles. A shot without `style` belongs to the primary lock.
  const rawSet = m.STYLE_SET && typeof m.STYLE_SET === 'object' && !Array.isArray(m.STYLE_SET) ? m.STYLE_SET : null;
  const styleSet = rawSet
    ? Object.entries(rawSet).map(([key, v]) => ({ key, ...normStyle(v) })).filter(v => v.slug || v.moves.length)
    : [];
  // ACK_WARNS: style warnings the author declares deliberate (ids match audio.mjs check's warn ids)
  const ackWarns = Array.isArray(m.ACK_WARNS) ? m.ACK_WARNS.map(String) : [];
  // ACK_TEXT: tiny/cut text the author declares deliberate (substrings matched by render.mjs text check)
  const ackText = Array.isArray(m.ACK_TEXT) ? m.ACK_TEXT.map(String) : [];
  // ACK_BOUNDS: deliberate off-frame / oversized graphics (substrings matched by render.mjs bounds check)
  const ackBounds = Array.isArray(m.ACK_BOUNDS) ? m.ACK_BOUNDS.map(String) : [];
  // TURNS: page-turn starts; NARRATION / VO: narration lines — the contract checks (inspect qa) compare them to SHOTS
  const turns = (Array.isArray(m.TURNS) ? m.TURNS : []).map(num).filter(v => v != null);
  // BARE_OK: absolute-second comparisons in index.html the author declares deliberate (the SHOTS are final
  // and these decimals are honest anchors). inspect.mjs bare-second hint skips them; same ACK spirit as HOLDS.
  const bareOk = (Array.isArray(m.BARE_OK) ? m.BARE_OK : []).map(num).filter(v => v != null);
  const narration = (Array.isArray(m.NARRATION) ? m.NARRATION : Array.isArray(m.VO) ? m.VO : [])
    .map((v, i) => ({ id: String(v?.id ?? `v${i + 1}`), start: num(v?.start), end: num(v?.end), text: typeof v?.text === 'string' ? v.text : '' }))
    .filter(v => v.start != null && v.end != null && v.end > v.start);
  return { file, DUR: num(m.DUR), BEAT: num(m.BEAT), HOLDS: holds, DROPS: drops, SHOTS: shots, styleLock, styleSet, hasHolds: Array.isArray(m.HOLDS), hasDrops: Array.isArray(m.DROPS), ACK_WARNS: ackWarns, ACK_TEXT: ackText, ACK_BOUNDS: ackBounds, TURNS: turns, BARE_OK: bareOk, VO: narration, NARRATION: narration };
}

/** A timeline only describes a video of the same length (a --start/--duration segment is on a different clock). */
export const sameClock = (tl, dur) => !!tl && !tl.error && tl.DUR != null && Math.abs(tl.DUR - dur) < 0.1;
