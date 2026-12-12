// score.mjs (layer mode) — the Tone.js music from score.tone.js + tier-1 sound design on top, mastered once.
// build.sh (AUDIO=layer) first renders score.tone.js raw → audio/tone.wav, then builds this file → audio/music.wav.
// The music lives in score.tone.js; keep this file for SFX that must land on picture events (whooshes, impacts, ticks).
import { fileURLToPath } from 'node:url';
import { DUR, BPM, CUES } from './timeline.js';
export { DUR };

const TONE = fileURLToPath(new URL('./audio/tone.wav', import.meta.url));   // relative to this file, not to the cwd

export default function score(S) {
  S.tempo(BPM);
  // the Tone layer: already a finished mix, so unity gain and no extra processing (sound.md §11)
  S.bus('tone', { gain: 1 }).add(S.load(TONE), 0);
  const sfx = S.bus('sfx', { gain: 0.8, reverb: 0.18 });
  // Same rules as score.mjs: one voice per cue, chosen by what happens on screen,
  // and transitions pushed earlier so the sweep peaks on the cut.
  const LEAD = { whoosh: 0.42, swoosh: 0.25, riser: 1.2, reverse: 0.9 };
  const VOICE = {
    chime: () => S.chime(1.2),
    pop: () => S.pop('C6'),
    tick: () => S.tick(),
    blip: () => S.blip('E6'),
    click: () => S.click(),
    whoosh: () => S.whoosh(0.6),
    swoosh: () => S.swoosh(0.5),
    swipe: () => S.swipe(0.22),
    thud: () => S.thud(),
    impact: () => S.impact(),
    boom: () => S.boom(),
    shimmer: () => S.shimmer(1.4),
    drone: () => S.drone(1.6),
    riser: () => S.riser(1.2),
    downlifter: () => S.downlifter(1.2),
    glitch: () => S.glitch(0.25),
    vhs: () => S.vhs(0.35),
    paper: () => S.paper(0.45),
    water: () => S.water(0.5),
    metal: () => S.metal(0.8),
    stab: () => S.stab(0.9),
    heartbeat: () => S.heartbeat(1.2),
  };
  const landing = CUES.find(c => c.sfx === 'impact' || c.sfx === 'thud' || c.sfx === 'boom')?.t;
  if (landing) sfx.add(S.riser(S.bar(1)), landing - S.bar(1), { gain: 0.4 });

  for (const c of CUES) {
    const make = VOICE[c.sfx];
    if (!make) continue;
    const heavy = c.sfx === 'impact' || c.sfx === 'thud' || c.sfx === 'boom';
    sfx.add(make(), c.t - (LEAD[c.sfx] ?? 0), { gain: heavy ? 0.8 : 0.55 });
    if (heavy) S.duck(c.t, 1);
  }
}
