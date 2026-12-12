// score.mjs — music + sound design from the same timeline as the picture.
// Build: node <skill>/scripts/audio.mjs build score.mjs   →  audio/music.wav (−14 LUFS)
// The session S has every instrument / effect of scripts/lib/synth.mjs (read that file for the full API).
// This file only proves the pipeline. Its key, progression, four-on-the-floor groove, instruments
// and riser into the first landing are placeholders: write the music from the brief's sound
// direction, not by editing these numbers.
import { DUR, BPM, CUES, NARRATION } from './timeline.js';
export { DUR };
// 节拍坐标系：配乐侧直接用 session 上的 S.beat(n) / S.bar(n)（与 timeline.js 的 BPM 同源），
// 音符位置不要手写裸秒——那会让配乐和画面的节拍悄悄分家。画面侧要用拍号就 import { b, bar }。

export default function score(S) {
  S.tempo(BPM);
  const drums = S.bus('drums', { gain: 0.9 });
  const bass = S.bus('bass', { gain: 0.7, duck: 0.55 });
  const music = S.bus('music', { gain: 0.32, reverb: 0.3, duck: 0.6, highpass: 180 });
  const sfx = S.bus('sfx', { gain: 0.8, reverb: 0.18 });
  // When a `voice` bus exists, the engine automatically ducks every `music` bus (and any bus with
  // duck > 0) against the actual voice signal — a score that never calls S.duck is still safe.
  // NARRATION / VO in timeline.js is also read as the planned narration clock: exact line times
  // bridge short breaths and lead/hold/release once per run, so the bed never recovers between two
  // sentences. Add the voice like this when it is part of the score:
  //   const voice = S.bus('voice', { gain: 1 }); voice.add(S.load('../audio/vo.wav'), 0);
  //
  // Where voice files come from (2026-11-22 neon run): a `synth` mix only contains what this file
  // adds — no TTS pass means NO narration in the film or the preview, even though the brief asks
  // for voiceover. The full chain, in order:
  //   1. tts_synthesize per line   → WAVs land in the PROJECT ROOT audio/ (vo-*.wav)
  //   2. write_studio_file          → studio/audio/narration.json (line id/start/end, from word timing)
  //   3. this file's voice bus      → S.load('../audio/<vo>.wav') at NARRATION times, S.narration(NARRATION)
  //   4. run_build (audio=synth)    → mix includes voice; the host then drops the mix as
  //                                   studio/audio/final.wav so the preview plays the same sound.
  S.narration(NARRATION);

  const bars = Math.round(DUR / S.bar(1));
  const prog = [['A2', 'min7'], ['F2', 'maj7'], ['C3', 'maj7'], ['G2', 'sus4']];

  for (let bar = 0; bar < bars; bar++) {
    const [root, q] = prog[bar % prog.length], t = S.bar(bar);
    const intro = bar < 2;                       // thin intro, full groove after the first section
    music.add(S.pad(S.chord(S.midi(root) + 12, q), S.bar(1) * 0.98, { cutoff: intro ? 900 : 2200 }), t);
    for (let k = 0; k < 4; k++) {
      const bt = t + S.beat(k);
      if (!intro) { drums.add(S.kick({ decay: 0.3 }), bt, { gain: 0.7 }); S.duck(bt); }
      drums.add(S.hat({ decay: 0.035 }), bt + S.beat(0.5), { gain: intro ? 0.25 : 0.5, pan: 0.2 });
      if (!intro && k % 2 === 1) drums.add(S.clap(), bt, { gain: 0.6 });
      if (!intro) bass.add(S.bass(root, S.beat(0.45), { cutoff: 520, sub: 0.3 }), bt + S.beat(0.5));
    }
  }
  // ── sound design ─────────────────────────────────────────────────────
  // One voice per cue. Pick the voice by what happens on screen — a hard low-end landing
  // is wrong for a caption sliding in, and a bright shimmer is wrong under a heavy cut.
  // Transitions lead their cut so the sweep peaks ON it; LEAD pushes them earlier.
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
  // A real landing gets a riser into it; a small one must not (a riser + a tick reads as noise).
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
