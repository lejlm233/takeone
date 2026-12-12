// score.mjs — 和画面读同一条时间线的声音。A 小调，10 小节，第 6 小节留一次呼吸给大 hit。
// 构建：node <skill>/scripts/audio.mjs build score.mjs  →  audio/music.wav（−14 LUFS）
import { DUR, BPM, CUES, DROPS } from './timeline.js'
export { DUR }

export default function score(S) {
  S.tempo(BPM)
  const drums = S.bus('drums', { gain: 0.9 })
  const bass = S.bus('bass', { gain: 0.72, duck: 0.55 })
  const music = S.bus('music', { gain: 0.5, reverb: 0.34, duck: 0.6, highpass: 170 })
  const sfx = S.bus('sfx', { gain: 0.8, reverb: 0.2 })

  const barLen = S.bar(1)
  const bars = Math.round(DUR / barLen) // 10
  const hit = CUES.find((c) => c.sfx === 'impact')?.t ?? DUR
  const prog = [
    ['A2', 'min7'],
    ['F2', 'maj7'],
    ['C3', 'maj7'],
    ['G2', 'sus4']
  ]

  for (let bar = 0; bar < bars; bar++) {
    const [root, q] = prog[bar % prog.length]
    const t = S.bar(bar)
    const thin = bar < 2 || bar >= 8 // 头两小节与收尾：只留铺底
    const groove = bar >= 2 && bar <= 7 // 有鼓的段落
    const breath = bar === 5 // hit 前一小节：后半静下来

    music.add(S.pad(S.chord(S.midi(root) + 12, q), barLen * 0.99, { cutoff: thin ? 900 : 2400 }), t)

    if (!groove) continue
    for (let k = 0; k < 4; k++) {
      const bt = t + S.beat(k)
      const stop = breath && k >= 2 // 从 b(22) 起鼓停，留 1 秒给 riser
      if (!stop) {
        drums.add(S.kick({ decay: 0.3 }), bt, { gain: 0.72 })
        S.duck(bt)
        if (k % 2 === 1) drums.add(S.clap(), bt, { gain: 0.55 })
        bass.add(S.bass(root, S.beat(0.45), { cutoff: 520, sub: 0.3 }), bt + S.beat(0.5))
      }
      drums.add(S.hat({ decay: 0.035 }), bt + S.beat(0.5), { gain: stop ? 0.16 : 0.46, pan: 0.18 })
    }
  }

  // hit 前一小节的 riser —— DROPS 里那个点之前要有"吸气"
  if (DROPS.length) sfx.add(S.riser(barLen), hit - barLen, { gain: 0.55 })

  for (const c of CUES) {
    if (c.sfx === 'pop') sfx.add(S.pop('C6'), c.t, { gain: 0.5 })
    if (c.sfx === 'tick') sfx.add(S.tick(), c.t, { gain: 0.28, pan: Math.sin(c.t * 7) * 0.5 })
    if (c.sfx === 'whoosh') sfx.add(S.whoosh(0.65), c.t - 0.65 * 0.7, { gain: 0.7 })
    if (c.sfx === 'impact') {
      sfx.add(S.impact(), c.t, { gain: 0.95 })
      drums.add(S.crash(), c.t, { gain: 0.4 })
      S.duck(c.t, 1)
    }
    if (c.sfx === 'shimmer') sfx.add(S.shimmer(1.8), c.t, { gain: 0.5 })
  }
}
