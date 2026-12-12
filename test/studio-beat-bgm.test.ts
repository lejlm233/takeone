/**
 * P0-D：时间轴节拍器 / BGM 轨的静态解析门禁。
 * 样本取自真机工程 `E2E 内部AI 20秒/studio/timeline.js` 与 `score.mjs` 的真实写法，
 * 全程正则与字符串切分，零 eval / 零 import 画面源码。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyOutline,
  parseBeat,
  parseBgmTracks,
  parseHoldsAndDrops,
  parseTimelineSource,
  studioOutlineSchema
} from '../src/shared/studio-outline.ts'

const TIMELINE = `// timeline.js — 20.0 s, BPM 120 (beat = 0.5 s). Word clock = the only clock.
export const BPM = 120;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
export const b = n => n * BEAT;
export const DUR = 20.0;
export const SHOTS = [
  { id: 'hook', t0: 0.0, t1: 3.0 },
  { id: 'resolve', t0: 11.75, t1: 20.0 },
];
export const CUES = [{ t: 3.0, sfx: 'whoosh' }];
export const HOLDS = [[17.30, 19.20], [19.20, 20.00]];
export const DROPS = [];
`

const SCORE = `import { DUR, BPM, BEAT, CUES } from './timeline.js';
const VOICEOVER = [{ file: '../audio/vo-01.wav', at: 0.0, dur: 2.1 }];
const LOW_LAYER = { file: '../audio/bgm-low.wav', at: 0.0, dur: 18, gain: 1.0 };
export default function score(S) {
  S.tempo(BPM);
  const music = S.bus('music', { gain: 0.42 });
  const low = S.bus('low', { gain: 0.72 });
  for (const v of VOICEOVER) vo.add(S.load(v.file), v.at, { gain: v.gain });
  music.add(S.load('../audio/bgm-bed.wav'), 0, { gain: 1.0 });
  low.add(S.load(LOW_LAYER.file), LOW_LAYER.at, { gain: LOW_LAYER.gain });
  const whooshClip = S.load('../audio/sfx-whoosh.wav');
}
`

test('节拍器：BPM 120 / BAR=BEAT*4 → 20s 画 40 拍 10 小节', () => {
  const beat = parseBeat(TIMELINE)
  assert.deepEqual(beat, { bpm: 120, beatSec: 0.5, barSec: 2, beatsPerBar: 4 })
  const beats: number[] = []
  for (let t = 0; t <= 20 + 1e-6; t += beat!.beatSec) beats.push(t)
  assert.equal(beats.length, 41, '含首尾那一拍；界面标题按拍数显示 40 拍')
  assert.equal(Math.ceil((beats.length - 1) / beat!.beatsPerBar), 10)
  assert.equal(parseBeat('export const DUR = 20;'), null, '没写 BPM 就不猜')
})

test('HOLDS / DROPS：只认数字与 b(n)，说明注释里的数字不算落点', () => {
  const { holds, drops } = parseHoldsAndDrops(TIMELINE, 0.5)
  assert.deepEqual(holds, [
    { start: 17.3, end: 19.2, label: '留白' },
    { start: 19.2, end: 20, label: '留白' }
  ])
  assert.deepEqual(drops, [], 'DROPS = [] 后面那一大段注释不能被当数据')
  const beats = parseHoldsAndDrops(
    'export const HOLDS = [[b(2), b(6)]]; export const DROPS = [b(4), 2.5]; // 19.2 is a stamp',
    0.5
  )
  assert.deepEqual(beats.holds, [{ start: 1, end: 3, label: '留白' }])
  assert.deepEqual(beats.drops, [
    { t: 2, label: '落点' },
    { t: 2.5, label: '落点' }
  ])
})

test('BGM 轨：常量对象与 S.load 两种写法都认，口播与音效不进轨', () => {
  const tracks = parseBgmTracks(SCORE, 0.5, 20)
  assert.equal(tracks.length, 2)
  const low = tracks.find((t) => t.id === 'bgm-low.wav')
  const bed = tracks.find((t) => t.id === 'bgm-bed.wav')
  assert.deepEqual({ start: low?.start, end: low?.end }, { start: 0, end: 18 })
  assert.deepEqual(
    { start: bed?.start, end: bed?.end },
    { start: 0, end: 18 },
    '没写 dur 时借同文件读到的 bed 长度'
  )
  assert.equal(
    tracks.some((t) => t.id.includes('vo-') || t.id.includes('sfx-')),
    false
  )
  assert.deepEqual(parseBgmTracks('', 0.5, 20), [], '没有 score.mjs 就不画 BGM 轨')
})

test('parseTimelineSource：节拍 / BGM / 留白一并进契约，旧两参调用仍安全', () => {
  const full = parseTimelineSource(TIMELINE, SCORE)
  assert.equal(full.totalSec, 20)
  assert.equal(full.totalSource, 'dur')
  assert.equal(full.beat?.bpm, 120)
  assert.equal(full.bgmTracks.length, 2)
  assert.equal(full.holds.length, 2)
  assert.equal(full.drops.length, 0)
  assert.doesNotThrow(() => studioOutlineSchema.parse({ ...full, hasDeliverable: true }))
  const legacy = parseTimelineSource(TIMELINE)
  assert.deepEqual(legacy.bgmTracks, [], '不传 score 文本 = 只解析时间轴，不编 BGM')
  assert.deepEqual(emptyOutline('空').bgmTracks, [])
  assert.equal(emptyOutline('空').beat, null)
})

// 程序化合成配乐：AI 造片最常见的形态（MCP-20s 城市入夜工程实测），score.mjs 里没有音频文件
const PROCEDURAL_SCORE = `// score.mjs — A 小调，10 小节
import { DUR, BPM, CUES, DROPS } from './timeline.js'
export default function score(S) {
  S.tempo(BPM)
  const drums = S.bus('drums', { gain: 0.9 })
  const music = S.bus('music', { gain: 0.5, reverb: 0.34, duck: 0.6 })
  music.add(S.pad(S.chord(S.midi('A2') + 12, 'min7'), 1.9, { cutoff: 900 }), 0)
  drums.add(S.kick({ decay: 0.3 }), 0)
}
`

test('BGM 轨：程序化合成（S.bus music + S.pad）生成一条覆盖全片的合成配乐轨', () => {
  const tracks = parseBgmTracks(PROCEDURAL_SCORE, 0.5, 20)
  assert.equal(tracks.length, 1)
  assert.deepEqual(tracks[0], {
    id: 'procedural-bgm',
    start: 0,
    end: 20,
    label: '合成配乐'
  })
  const noTotal = parseBgmTracks(PROCEDURAL_SCORE, 0.5, 0)
  assert.deepEqual(noTotal, [], '总时长还没读到就不画，等重解析补上')
})

test('BGM 轨：有文件型底乐时不再叠加合成配乐轨；纯音效总线不算配乐', () => {
  const both = `${SCORE}\n${PROCEDURAL_SCORE}`
  const tracks = parseBgmTracks(both, 0.5, 20)
  assert.equal(
    tracks.some((t) => t.id === 'procedural-bgm'),
    false,
    '文件型优先，不重复画'
  )
  const sfxOnly = `export default function score(S) {
  const sfx = S.bus('sfx', { gain: 0.8 })
  sfx.add(S.whoosh(0.65), 0)
}`
  assert.deepEqual(parseBgmTracks(sfxOnly, 0.5, 20), [], '只有音效总线没有配乐总线/合成乐器 → 不画')
})

// 记谱式配乐（2026-11-21《马桶》实战）：不用 music/pad 命名，配乐写在 mallet/bass/pluck 乐器总线上，
// 用 S.mallet / S.keys 出声——旧签名一条不认，BGM 轨整条空、用户误以为没配乐。
const NOTATION_SCORE = `export default function score(S) {
  S.tempo(BPM);
  const mallet = S.bus('mallet', { gain: 0.42, reverb: 0.2, duck: 0.8 });
  const bass = S.bus('bass', { gain: 0.3 });
  const pluck = S.bus('pluck', { gain: 0.24 });
  const sfx = S.bus('sfx', { gain: 0.5 });
  const tick = S.bus('tick', { gain: 0.14 });
  mallet.add(S.mallet(note, 0.9, { material: 'vibes' }), t, { gain: 0.8 });
  bass.add(S.keys([ROOTS[i % ROOTS.length]], 1.6, { decay: 1.1 }), t);
  pluck.add(S.mallet(86, 0.5, { material: 'glock' }), tt);
  tick.add(S.tick(), t);
  sfx.add(S.whoosh(0.6), 8.0);
}
`

test('BGM 轨：记谱式配乐（乐器总线 + S.mallet/S.keys）生成一条覆盖全片的合成配乐轨', () => {
  const tracks = parseBgmTracks(NOTATION_SCORE, 0.5, 52)
  assert.equal(tracks.length, 1)
  assert.deepEqual(tracks[0], { id: 'procedural-bgm', start: 0, end: 52, label: '合成配乐' })
})

test('BGM 轨：纯音效（tick/click/whoosh 等音效总线与音效函数）仍然不出轨', () => {
  const tickOnly = `export default function score(S) {
  const tick = S.bus('tick', { gain: 0.14 });
  const sfx = S.bus('sfx', { gain: 0.5 });
  tick.add(S.tick(), t);
  sfx.add(S.click(), 3.0);
  sfx.add(S.pop('C6'), 4.0);
}
`
  assert.deepEqual(parseBgmTracks(tickOnly, 0.5, 52), [], '音效总线与音效函数不是配乐')
  // 旁白总线同样不算配乐（voice 是给 S.narration / S.load 配音用的）
  const voiceOnly = `export default function score(S) {
  const voice = S.bus('voice', { gain: 1 });
  voice.add(S.load('../audio/vo-01.wav'), 0);
}
`
  assert.deepEqual(parseBgmTracks(voiceOnly, 0.5, 52), [], 'voice 总线不是配乐总线')
})
