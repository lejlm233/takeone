import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  beatSecondsOf,
  emptyOutline,
  parseTimelineSource,
  parseTimelineTotal,
  studioOutlineSchema,
  timeValue
} from '../src/shared/studio-outline.ts'

/** 与 motion-showreel 的 starter / 真机成片同形状：注释、BPM/DUR=b(n)、SHOTS、NARRATION、CUES */
const SAMPLE = `
// timeline.js — the single source of truth for time.
// 全片 20.000s / 1080x1920 / 30fps / 600 帧。
export const BPM = 120;
export const BEAT = 60 / BPM;
export const FPS = 30;
export const DUR = b(40); // 20 s

export const NARRATION = [
  {
    id: 'n1', file: 'audio/narr-01.wav', start: 0.5, end: 4.078,
    lines: [[['我', 0.5, 0.635], ['就', 0.635, 0.755]]]
  },
  {
    id: 'n2', file: 'audio/narr-02.wav', start: 5.0, end: 10.968,
    text: '把它写成口播，配音念一遍，每个字就成了刻度。',
    words: [['把', 5.0, 5.125], ['它', 5.125, 5.235]]
  }
];

export const SHOTS = [
  { id: 'empty', t0: 0.0, t1: 0.5 },
  { id: 'type', t0: 0.5, t1: 4.078 },
  { id: 'bars', t0: 4.078, t1: 5.0 },
  { id: 'title', t0: 17.155, t1: DUR }
];

export const CUES = [
  { t: 3.685, sfx: 'shimmer' },
  { t: 6.0, sfx: 'kick' }
];
`

test('解析真机形状的 timeline.js：镜头 / 旁白 / 音效 / 总时长 / fps', () => {
  const o = parseTimelineSource(SAMPLE)
  assert.equal(o.available, true)
  assert.equal(o.source, 'timeline.js')
  assert.equal(o.totalSec, 20)
  assert.equal(o.totalSource, 'annotation')
  assert.equal(o.fps, 30)
  assert.equal(o.shots.length, 4)
  assert.deepEqual(o.shots[0], {
    id: 'empty',
    t0: 0,
    t1: 0.5,
    label: 'empty',
    move: '',
    composition: '',
    style: ''
  })
  assert.equal(o.shots[3].id, 'title')
  assert.equal(o.shots[3].t1, 20, 't1: DUR 这类符号要用总时长补齐')
  assert.equal(o.narration.length, 2)
  assert.equal(o.narration[0].id, 'n1')
  assert.equal(o.narration[0].start, 0.5)
  assert.equal(o.narration[0].end, 4.078)
  assert.equal(o.narration[0].text, '', '只有 lines 没有 text 的段不编文案')
  assert.equal(o.narration[1].text, '把它写成口播，配音念一遍，每个字就成了刻度。')
  assert.equal(o.cues.length, 2)
  assert.deepEqual(o.cues[1], { t: 6.0, sfx: 'kick' })
  assert.doesNotThrow(() => studioOutlineSchema.parse({ ...o, hasDeliverable: true }))
})

test('总时长来路：注释 > 纯数字 DUR > b(n)×BPM > SHOTS 最大 t1 > 0', () => {
  assert.deepEqual(parseTimelineTotal('// 全片 12.5s\nexport const DUR = 99;', []), {
    totalSec: 12.5,
    totalSource: 'annotation'
  })
  assert.deepEqual(parseTimelineTotal('export const DUR = 8;', []), {
    totalSec: 8,
    totalSource: 'dur'
  })
  assert.deepEqual(parseTimelineTotal('export const BPM = 120;\nexport const DUR = b(40);', []), {
    totalSec: 20,
    totalSource: 'dur'
  })
  assert.deepEqual(parseTimelineTotal('', [1, 4.5, 9]), {
    totalSec: 9,
    totalSource: 'shots'
  })
  assert.deepEqual(parseTimelineTotal('', []), { totalSec: 0, totalSource: 'fallback' })
  assert.equal(
    parseTimelineTotal('export const DUR = somethingUnknown(3);', []).totalSource,
    'fallback',
    '算不出来的表达式不猜一个数'
  )
})

test('只做文本解析：源码里的执行语句与可疑字串不会被执行，也不进结果', () => {
  const evil = `
export const SHOTS = [
  { id: 'safe', t0: 0, t1: 2 },
  { id: 'x', t0: 2, t1: 3 }
];
import fs from 'node:fs';
// eval('do something')
// new Function('return 1')()
export const NARRATION = [];
`
  const src = parseTimelineSource.toString() + parseTimelineTotal.toString()
  assert.ok(!/\b(eval|new Function|require|import)\s*\(/.test(src), '解析器里不出现执行原语调用')
  const o = parseTimelineSource(evil)
  assert.deepEqual(
    o.shots.map((s) => s.id),
    ['safe', 'x'],
    '只取 SHOTS 的字面量；import/eval 只是文本，不影响结果'
  )
  assert.equal(o.available, true)
})

test('空骨架 / 没有 SHOTS 与 NARRATION 时给可安全渲染的形状', () => {
  const o = parseTimelineSource('export const BPM = 120;\n// 还没有画面')
  assert.equal(o.available, false)
  assert.equal(o.source, 'none')
  assert.equal(o.totalSec, 0)
  assert.deepEqual(o.shots, [])
  assert.match(String(o.reason), /还没有可读的镜头/)
  const empty = emptyOutline('还没初始化技能工程')
  assert.equal(empty.available, false)
  assert.equal(empty.reason, '还没初始化技能工程')
  assert.equal(empty.hasDeliverable, false)
  assert.doesNotThrow(() => studioOutlineSchema.parse(empty))
})

test('t1 是符号且总时长未知时退化成同点，界面画最小宽度而不是 NaN', () => {
  const o = parseTimelineSource('export const SHOTS = [{ id: "only", t0: 1.5, t1: DUR }];')
  assert.equal(o.shots.length, 1)
  assert.equal(o.shots[0].t0, 1.5)
  assert.equal(o.shots[0].t1, 1.5)
  assert.ok(Number.isFinite(o.shots[0].t1))
})

test('镜头对象带 kind / asset / focus 等额外字段时仍然全部上轨（实拍混剪形状）', () => {
  // 真机形态：每镜要声明用哪段素材、从第几秒入、往哪构图，t1 后面必然还有逗号。
  // 2026-11-11 实拍混剪工程实测：这种写法下严格三连正则一条都匹配不到，整条时间轴显示为空。
  const text = `
export const DUR = 6;
export const FPS = 24;
export const SHOTS = [
  { id: 'hook-ink', t0: 0,   t1: 0.5, kind: 'ink' },
  { id: 'hook-a',   t0: 0.5, t1: 1,   kind: 'photo', asset: 'p35.jpg', focus: [0.42, 0.40] },
  { id: 'sea-1',    t0: 1,   t1: 4,   kind: 'clip',  asset: 'c1-sea-sun.mp4', at: 1.0 },
  { id: 'end',      t0: 4,   t1: 6,   kind: 'photo', asset: 'p19.jpg', slow: true }
];
`
  const o = parseTimelineSource(text)
  assert.equal(o.available, true)
  assert.equal(o.shots.length, 4, '四条镜头都要上轨，不是零条')
  assert.deepEqual(
    o.shots.map((s) => [s.id, s.t0, s.t1]),
    [
      ['hook-ink', 0, 0.5],
      ['hook-a', 0.5, 1],
      ['sea-1', 1, 4],
      ['end', 4, 6]
    ]
  )
  assert.equal(o.totalSec, 6)
  assert.equal(o.totalSource, 'dur')
})

/** 技能 starter 的默认写法：拍号 b(n) 而不是秒；真机 P6 工程就是这一族 */
const STARTER = `
export const BPM = 120;
export const BEAT = 60 / BPM;
export const b = n => n * BEAT;
export const FPS = 30;
export const DUR = b(16); // 8 s
export const SHOTS = [
  { id: 'hook', t0: b(0), t1: b(4) },
  { id: 'word', t0: b(4), t1: b(11) },
  { id: 'resolve', t0: b(11), t1: b(16) },
];
export const CUES = [
  { t: b(0.5), sfx: 'pop' },
  { t: b(4), sfx: 'whoosh' },
  ...[0, 1, 2].map(i => ({ t: b(4.5) + i * BEAT / 2, sfx: 'tick' })),
  { t: b(11), sfx: 'impact' },
];
`

test('真机变体一：b(n) 拍号 SHOTS / DUR / CUES 全部折算成秒，算不出的表达式跳过', () => {
  assert.equal(beatSecondsOf(STARTER), 0.5)
  assert.equal(timeValue('b(16)', 0.5), 8)
  assert.equal(timeValue('12.5', 0), 12.5)
  assert.equal(timeValue('b(4.5) + i * BEAT / 2', 0.5), null)
  const o = parseTimelineSource(STARTER)
  assert.equal(o.available, true)
  assert.equal(o.totalSec, 8)
  assert.equal(o.totalSource, 'dur')
  assert.deepEqual(
    o.shots.map((s) => [s.id, s.t0, s.t1]),
    [
      ['hook', 0, 2],
      ['word', 2, 5.5],
      ['resolve', 5.5, 8]
    ]
  )
  assert.deepEqual(
    o.cues.map((c) => [c.t, c.sfx]),
    [
      [0.25, 'pop'],
      [2, 'whoosh'],
      [5.5, 'impact']
    ],
    'map 展开那条 t 含变量，算不出来就跳过而不是编一个数'
  )
})

/** 真机 P6d：旁白数组叫 VO，段用 start + dur，镜头 t1 用 DUR */
const VO_SHAPE = `
export const BPM = 120;
export const FPS = 30;
export const DUR = 19.6;
export const SHOTS = [
  { id: 'ring', t0: 0.000, t1: 4.400 },
  { id: 'verdict', t0: 14.800, t1: DUR },
];
export const VO = [
  { id: 'vo-01', src: '../audio/a.wav', start: 0.30, dur: 3.978, words: [{ w: '满电', t: 1.265 }] },
  { id: 'vo-02', src: '../audio/b.wav', start: 4.68, dur: 5.009, words: [] },
];
`

test('真机变体二：VO 数组 + start/dur 段 + t1:DUR 都能读出来', () => {
  const o = parseTimelineSource(VO_SHAPE)
  assert.equal(o.available, true)
  assert.equal(o.totalSec, 19.6)
  assert.equal(o.shots[1].t1, 19.6)
  assert.equal(o.narration.length, 2)
  assert.equal(o.narration[0].id, 'vo-01')
  assert.equal(o.narration[0].start, 0.3)
  assert.ok(Math.abs(o.narration[0].end - 4.278) < 1e-9)
  assert.equal(o.narration[1].start, 4.68)
  assert.ok(Math.abs(o.narration[1].end - 9.689) < 1e-9)
})

/** 真机 P6e（2026-11-09）：词钟落盘的惯用两段式——RAW 数组未导出，VO 经 .map 导出 */
const RAW_VO_SHAPE = `
export const BPM = 120;
export const BEAT = 60 / BPM;
export const b = n => n * BEAT;
export const DUR = b(80);
export const SHOTS = [
  { id: 'define', t0: 0, t1: 4 },
];
const RAW_VO = [
  { id: '01-define', file: '../audio/vo-01-define.wav', start: 0.9, end: 3.905,
    text: '一句话：先跑起来，再变热。',
    words: [['一',0],['句',0.14]] },
  { id: '02-fan', file: '../audio/vo-02-fan.wav', start: 4.4, end: 9.027375,
    text: '第一件是风扇。',
    words: [['第',0],['一',0.215]] },
];
export const VO = RAW_VO.map(v => ({
  id: v.id, start: v.start, end: v.end, text: v.text, file: v.file,
  chunks: v.words.map(w => w[0]),
  beats: v.words.map(w => +(v.start + w[1]).toFixed(3)),
}));
export const CUES = [{ t: 0.35, sfx: 'swipe' }];
`

test('真机变体三：RAW_VO + export const VO = RAW_VO.map(...) 两段式不再丢旁白', () => {
  const o = parseTimelineSource(RAW_VO_SHAPE)
  assert.equal(o.available, true)
  assert.equal(o.shots.length, 1)
  assert.equal(o.narration.length, 2, 'map 导出式此前被当成不可读，旁白轨全空')
  assert.equal(o.narration[0].id, '01-define')
  assert.equal(o.narration[0].start, 0.9)
  assert.equal(o.narration[0].end, 3.905)
  assert.equal(o.narration[0].text, '一句话：先跑起来，再变热。')
  assert.equal(o.narration[1].text, '第一件是风扇。')
  assert.doesNotThrow(() => studioOutlineSchema.parse({ ...o, hasDeliverable: false }))
})

test('旁白兜底：timeline.js 没写 NARRATION 时从 score.mjs 的口播条目补（真机 E2E 形态）', () => {
  // 真机 E2E 工程形态：词钟全挂在 score.mjs 的 VOICEOVER 条目上，timeline.js 只有 SHOTS/CUES
  const timeline = [
    'export const BPM = 120;',
    'export const BEAT = 60 / BPM;',
    'export const DUR = 20.0;',
    'export const SHOTS = [{ id: "hook", t0: 0.0, t1: 3.0 }];'
  ].join('\n')
  const score = [
    'const VOICEOVER = [',
    "  { file: '../audio/vo-01.wav', at: 0.0, dur: 2.188, gain: 1.0 },",
    "  { file: '../audio/vo-02.wav', at: 3.0, dur: 3.806, gain: 1.0 },",
    '];',
    'const PAPER = [{ at: 15.62, len: 0.34, pan: -0.14, gain: 0.34 }];',
    'const WHOOSH = { 3.0: { lead: 0.42, gain: 0.22 } };'
  ].join('\n')
  const o = parseTimelineSource(timeline, score)
  assert.equal(o.available, true)
  assert.equal(o.narration.length, 2)
  assert.equal(o.narration[0].id, 'vo-01.wav')
  assert.equal(o.narration[0].start, 0)
  assert.ok(Math.abs(o.narration[0].end - 2.188) < 1e-9)
  assert.equal(o.narration[1].id, 'vo-02.wav')
  assert.equal(o.narration[1].start, 3)
  // 拟音（PAPER，无 file）与音效（WHOOSH，无 vo 名）都不冒充旁白
  assert.ok(!o.narration.some((n) => /paper|whoosh/i.test(n.id)))
})

test('旁白兜底不越权：timeline.js 里已有 NARRATION 时不重复从 score.mjs 补，BGM 文件不进旁白轨', () => {
  const timeline = [
    'export const SHOTS = [{ id: "x", t0: 0, t1: 5 }];',
    'export const NARRATION = [{ id: "v1", start: 0, end: 2, text: "你好" }];'
  ].join('\n')
  const score = [
    "const BED = [{ file: '../audio/bgm-low.wav', at: 0, dur: 18 },",
    "  { file: '../audio/vo-09.wav', at: 9, dur: 1.5 }];"
  ].join('\n')
  const o = parseTimelineSource(timeline, score)
  assert.equal(o.narration.length, 1)
  assert.equal(o.narration[0].id, 'v1')
  // BGM 文件即便和 vo 挤在同一个数组也不进旁白轨
  const o2 = parseTimelineSource('export const SHOTS = [{ id: "x", t0: 0, t1: 5 }];', score)
  assert.ok(o2.narration.every((n) => !/bgm/i.test(n.id)))
})

test('时间全用算不出来的表达式：如实说读不出来，不画一条假时间轴', () => {
  const o = parseTimelineSource('export const SHOTS = [{ id: "x", t0: someFn(0), t1: someFn(9) }];')
  assert.equal(o.available, false)
  assert.equal(o.shots.length, 0)
  assert.match(String(o.reason), /写法读不出来/)
})

test('SHOTS 里有对象但字段名不对：说的是字段读不到，不是「还没写镜头」', () => {
  const o = parseTimelineSource('export const SHOTS = [{ shotId: "x", start: 0, end: 1 }];')
  assert.equal(o.available, false)
  assert.match(String(o.reason), /id \/ t0 \/ t1/)
  assert.doesNotMatch(String(o.reason), /还没有可读的镜头/)
})

test('bar(n) 小节号能静态求值：BAR = BEAT * N 的纯乘法，轨表不必再全写字面量', () => {
  // 2026-11-08 实战教训：parseBeat 早就读出了 barSec，却认不出 bar(n)——轨表被迫全写数字
  const src = [
    'export const BPM = 96',
    'export const BEAT = 60 / BPM',
    'export const BAR = BEAT * 4',
    'export const bar = n => n * BAR',
    '',
    'export const DUR = bar(32)',
    '',
    'export const SHOTS = [',
    "  { id: 'a', t0: bar(0), t1: bar(3) },",
    "  { id: 'b', t0: bar(3), t1: bar(10) },",
    ']',
    '',
    'export const CUES = [',
    "  { t: bar(4), sfx: 'impact' },",
    ']'
  ].join('\n')
  const o = parseTimelineSource(src)
  assert.equal(o.available, true)
  // barSec = (60/96)*4 = 2.5s
  assert.equal(o.shots[0].t0, 0)
  assert.equal(o.shots[0].t1, 7.5)
  assert.equal(o.shots[1].t1, 25)
  assert.equal(o.totalSec, 80)
  assert.equal(o.totalSource, 'dur')
  assert.equal(o.cues[0]?.t, 10)
  // 没写 BPM 时 bar(n) 依旧读不出来（不猜），退回「读不出来」口径
  const noBpm = parseTimelineSource('export const SHOTS = [{ id: "x", t0: bar(0), t1: bar(3) }];')
  assert.equal(noBpm.shots.length, 0)
})

/**
 * 2026-11-16 真机：手机卡顿三真相把六句旁白写成 `{ start, end, text }`（没有 id）。
 * 旧解析只认 `{ id: ...` 打头的条目，于是「配音在、文案在、旁白轨全空」——用户提了无数遍的
 * 「有旁白但时间轴是空的」就是这一条。字段顺序不该是能不能上轨的条件。
 */
test('旁白不写 id 也能上轨：id 按 n1、n2 补齐，文案与时间照读', () => {
  const o = parseTimelineSource(`
export const BPM = 120;
export const DUR = 8;
export const SHOTS = [{ id: 'a', t0: 0, t1: 8 }];
export const NARRATION = [
  { start: 0.00, end: 2.60, text: '你的手机卡，不是因为它老了。' },
  { end: 8.79, start: 3.23, text: '第一个真相，缓存越攒越多。' }
];
`)
  assert.equal(o.narration.length, 2)
  assert.equal(o.narration[0].id, 'n1')
  assert.equal(o.narration[0].start, 0)
  assert.equal(o.narration[0].text, '你的手机卡，不是因为它老了。')
  assert.equal(o.narration[1].id, 'n2')
  assert.equal(o.narration[1].start, 3.23, '字段顺序颠倒也要读得出来')
  assert.equal(o.narrationNote, null, '全读出来了就不该有提示')
})

test('旁白文案里有花括号 / 注释也不破切分，显式 id 照旧优先', () => {
  const o = parseTimelineSource(`
export const DUR = 8;
export const SHOTS = [{ id: 'a', t0: 0, t1: 8 }];
export const NARRATION = [
  { id: 'own', start: 0, dur: 2.5, text: '他说「{ 这个 }」不行 // 不是注释' },
  { start: 3, end: 5, text: '第二句' }
];
`)
  assert.equal(o.narration.length, 2)
  assert.equal(o.narration[0].id, 'own')
  assert.equal(o.narration[0].end, 2.5, 'start + dur 也认')
  assert.equal(o.narration[0].text, '他说「{ 这个 }」不行 // 不是注释')
  assert.equal(o.narration[1].id, 'n2')
})

test('旁白写了却读不出来时给 narrationNote：轨上空着，但配音可能已经在盘上', () => {
  const o = parseTimelineSource(`
export const DUR = 8;
export const SHOTS = [{ id: 'a', t0: 0, t1: 8 }];
export const NARRATION = [
  { start: SOME_CLOCK, end: 2.6, text: '读不出来的时间' }
];
`)
  assert.equal(o.narration.length, 0)
  assert.ok(o.narrationNote, '零条上轨必须显式说明，不许沉默')
  assert.match(o.narrationNote!, /NARRATION 里写了 1 段/)
})
