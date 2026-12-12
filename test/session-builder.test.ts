import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  eventLayer,
  loadBigEngine,
  planBgm,
  readChord,
  renderBgmWav,
  renderSfxWav,
  type BigEngine,
  type BgmPlan
} from '../src/main/audio/session-builder.ts'
import { synthSfxWav } from '../src/main/audio/synth.ts'
import {
  SYNTH_BGM_STYLES,
  SYNTH_PROGRESSION_IDS,
  SYNTH_SFX_KINDS,
  type MusicSpec as Spec
} from '../src/shared/synth-spec.ts'

/**
 * 2026-11-08 实战教训的回归锁：MCP synth_bgm 走主进程小引擎时只有 4 条走向、
 * 节奏型/音色写死、seed 只影响噪声——几个工程的 BGM 听起来一样。
 * 现在默认链路是技能大引擎（session-builder 编排），这组测试锁住「引擎接得上、
 * 同 seed 逐字节复现、换 seed 连编曲一起换、全走向/全风格/全音效可渲染」。
 */

const spec = (over: Partial<Spec> = {}): Spec => ({
  bpm: 96,
  bars: 4,
  progression: 'am-f-c-g',
  sections: [
    { atBar: 0, drums: 'kick-snare', bass: 'on', pad: 'on', arp: 'off', gapBefore: false },
    { atBar: 2, drums: 'full', bass: 'on', pad: 'on', arp: 'high', gapBefore: true }
  ],
  seed: 7,
  ...over
})

/** 引擎只加载一次；没有它（技能目录缺失）整组用例就地失败并说明原因 */
async function needEngine(): Promise<BigEngine> {
  const e = await loadBigEngine()
  assert.ok(e, '大引擎必须能从技能目录动态加载（bundled root）')
  return e
}

test('大引擎接得上：技能目录里的 synth.mjs 加载出 session/master/writeWav', async () => {
  await needEngine()
})

test('BGM 渲染：时长/网格字段齐全，wav 是合法 RIFF', async () => {
  const r = renderBgmWav(await needEngine(), spec())
  assert.ok(r.wav.length > 1000)
  assert.equal(r.wav.subarray(0, 4).toString('ascii'), 'RIFF')
  // 4 小节 @ 96BPM = 10s；尾巴由 release/混响余量决定，量级要在
  assert.ok(r.durationSec >= 11 && r.durationSec <= 12.5, `durationSec=${r.durationSec}`)
  assert.equal(r.bpm, 96)
  assert.equal(r.barSec, 2.5)
  assert.equal(r.firstBeatSec, 0)
  assert.equal(r.progression, 'am-f-c-g')
  assert.equal(r.style, 'uplift')
  assert.equal(r.appliedSections.length, 2)
})

test('同 seed 同参数逐字节复现；换 seed 连编曲一起换', async () => {
  const engine = await needEngine()
  const a = renderBgmWav(engine, spec())
  const b = renderBgmWav(engine, spec())
  assert.ok(a.wav.equals(b.wav), '同 seed 必须逐字节相同（重挂同一条配乐不变声）')
  const c = renderBgmWav(engine, spec({ seed: 8 }))
  assert.ok(!a.wav.equals(c.wav), '换 seed 要听得出来（变体选择/fill/humanize）')
})

test('全走向 × 全风格都能渲染出合法 wav（不抛不炸）', async () => {
  const engine = await needEngine()
  for (const p of SYNTH_PROGRESSION_IDS) {
    const r = renderBgmWav(engine, spec({ progression: p, bars: 2 }))
    assert.equal(r.wav.subarray(0, 4).toString('ascii'), 'RIFF', `走向 ${p} 渲染失败`)
    assert.ok(r.durationSec > 3, `走向 ${p} 时长异常`)
  }
  for (const style of SYNTH_BGM_STYLES) {
    const r = renderBgmWav(engine, spec({ style, bars: 2 }))
    assert.equal(r.wav.subarray(0, 4).toString('ascii'), 'RIFF', `风格 ${style} 渲染失败`)
    assert.equal(r.style, style)
  }
})

test('音效全 kind：同 seed 复现、换 seed 出变体、durationSec 合理', async () => {
  const engine = await needEngine()
  for (const kind of SYNTH_SFX_KINDS) {
    const a = renderSfxWav(engine, kind, { seed: 42 })
    const b = renderSfxWav(engine, kind, { seed: 42 })
    assert.equal(a.wav.subarray(0, 4).toString('ascii'), 'RIFF', `音效 ${kind} 不是合法 wav`)
    assert.ok(a.durationSec > 0 && a.durationSec < 10, `音效 ${kind} 时长异常 ${a.durationSec}`)
    assert.ok(a.wav.equals(b.wav), `音效 ${kind} 同 seed 必须逐字节相同`)
    const c = renderSfxWav(engine, kind, { seed: 43 })
    assert.ok(!a.wav.equals(c.wav), `音效 ${kind} 换 seed 要出变体（不再逐字节相同）`)
  }
})

test('音效 durationSec 参数生效：whoosh 拉长成 2s 级', async () => {
  const engine = await needEngine()
  const a = renderSfxWav(engine, 'whoosh', { seed: 1 })
  const b = renderSfxWav(engine, 'whoosh', { seed: 1, durationSec: 2 })
  assert.ok(b.durationSec > a.durationSec + 1, `短版 ${a.durationSec}s vs 长版 ${b.durationSec}s`)
})

/**
 * 2026-11-15：用户实测「AI 只会用 impact / shimmer，BGM 来回就那几个调调」。
 * 第一次改造只换了音色与池子，用户第二遍听下来仍然是「同一个变体的不同音乐」——
 * 因为编排骨架一模一样。所以现在锁的是**结构**：落点表分不分得开、每层有没有自己的行为。
 *
 * 用字节差异判风格是错的：音色一换字节就过半，测试全绿而人耳一听还是同一首。
 */
const layerCount = (plan: BgmPlan, layer: string): number =>
  plan.events.filter((e) => eventLayer(e) === layer).length

/** 落点签名：哪一层在哪个 16 分音符上响过 */
const onsetSignature = (plan: BgmPlan): Set<string> =>
  new Set(plan.events.map((e) => `${eventLayer(e)}@${Math.round((e.t / plan.beatSec) * 4)}`))

const structuralSpec = (style: (typeof SYNTH_BGM_STYLES)[number]): Spec =>
  spec({
    style,
    bars: 8,
    sections: [
      { atBar: 0, drums: 'kick', bass: 'on', pad: 'on', arp: 'off', gapBefore: false },
      { atBar: 2, drums: 'full', bass: 'on', pad: 'on', arp: 'mid', gapBefore: false },
      { atBar: 6, drums: 'full', bass: 'on', pad: 'on', arp: 'high', gapBefore: true }
    ]
  })

test('编排是纯函数：同 spec 同 seed 得到逐事件相同的落点表', () => {
  const a = planBgm(structuralSpec('lofi'))
  const b = planBgm(structuralSpec('lofi'))
  assert.deepEqual(a.events, b.events)
  assert.deepEqual(a.kicks, b.kicks)
})

test('八种风格是八首曲子的结构：落点表两两不同', () => {
  const plans = SYNTH_BGM_STYLES.map((style) => ({ style, plan: planBgm(structuralSpec(style)) }))
  const sigs = plans.map((p) => onsetSignature(p.plan))
  for (let i = 0; i < sigs.length; i++)
    for (let j = i + 1; j < sigs.length; j++) {
      let inter = 0
      for (const x of sigs[i]) if (sigs[j].has(x)) inter++
      const dist = 1 - inter / (sigs[i].size + sigs[j].size - inter)
      assert.ok(
        dist > 0.3,
        `${plans[i].style} 与 ${plans[j].style} 的落点表几乎一样（距离 ${dist.toFixed(2)}）`
      )
    }
})

test('每个风格有自己的织体：长音 / 反拍短和弦 / 每拍脉冲 / 无琶音 / 有主题', () => {
  const by = Object.fromEntries(
    SYNTH_BGM_STYLES.map((style) => [style, planBgm(structuralSpec(style))])
  ) as Record<(typeof SYNTH_BGM_STYLES)[number], BgmPlan>

  // 铺底与电影：不要 16 分琶音，靠和声与主题撑
  for (const s of ['cinematic', 'ambient'] as const) assert.equal(layerCount(by[s], 'arp'), 0)

  // pad 的三种行为，落点数差一个量级
  assert.ok(layerCount(by.tense, 'pad') > 24, 'tense 的 pad 应该是每拍脉冲')
  assert.ok(layerCount(by.uplift, 'pad') <= 8, 'uplift 的 pad 只该在和弦头铺长音')

  // 反拍短和弦：短促，且不落在正拍
  for (const s of ['lofi', 'playful'] as const) {
    const stabs = by[s].events.filter((e) => eventLayer(e) === 'pad')
    assert.ok(stabs.length > 8, `${s} 应该有一串短和弦`)
    for (const e of stabs) {
      const beat = e.t / by[s].beatSec
      assert.ok(Math.abs(beat - Math.round(beat)) > 0.2, `${s} 的短和弦应该落在反拍`)
      assert.ok((e.dur ?? 1) < by[s].beatSec * 0.4, `${s} 的短和弦不该拖成长音`)
    }
  }

  // 主题：多数风格要有一条能被记住的旋律，而不是全程琶音
  const withHook = SYNTH_BGM_STYLES.filter((s) => layerCount(by[s], 'hook') > 0)
  assert.ok(withHook.length >= 5, `只有 ${withHook.join('/')} 有主题`)

  // 军鼓位不是一律 snare：同一张步点图换声部是风格的一半
  const backbeats = new Set(
    by.warm.events.filter((e) => eventLayer(e) === 'backbeat').map((e) => e.voice)
  )
  assert.deepEqual([...backbeats], ['rim'], 'warm 的军鼓位应该是刷子感的 rim')
})

/**
 * 2026-11-15 第三轮：用户听完第二版仍然说「还是同一个变体的不同音乐」。
 * 鼓型、pad 行为、琶音走向都换了，剩下的同源项是**和声语言本身**：
 * 同一个走向、同一组三音、同一个低音。这两条锁住这一层。
 */
const pc = (n: number): number => ((n % 12) + 12) % 12
/** 与 am-f-c-g 里的 C 一致：根音 C3，和弦音是 G3 C4 E4（数据里本来就是第二转位） */
const C_MAJOR = { root: 48, tones: [55, 60, 64] }

test('和声语言：三音改写、色彩音、转位、低音改写各自动作', () => {
  // 基准：不改就是原样
  assert.deepEqual(readChord(C_MAJOR, {}, 48).tones, [55, 60, 64])
  assert.equal(readChord(C_MAJOR, {}, 48).bassRoot, 48)

  // sus4：三音 E 换成 F（四度），明暗不定
  const sus4 = readChord(C_MAJOR, { third: 'sus4' }, 48)
  assert.ok(sus4.tones.includes(65), `sus4 该出现 F(65)，实际 ${sus4.tones.join(',')}`)
  assert.ok(!sus4.tones.includes(64), 'sus4 不该再留三音 E')

  // sus2：三音 E 换成 D（二度），柔和无向
  const sus2 = readChord(C_MAJOR, { third: 'sus2' }, 48)
  assert.ok(sus2.tones.includes(62), `sus2 该出现 D(62)，实际 ${sus2.tones.join(',')}`)
  assert.ok(!sus2.tones.includes(64), 'sus2 不该再留三音 E')

  // 色彩音：大七 + 九度
  const maj9 = readChord(C_MAJOR, { colors: [11, 14] }, 48)
  assert.ok(maj9.tones.includes(71), '应该有大七 B4')
  assert.ok(maj9.tones.includes(74), '应该有九度 D5')
  // 同一音级不重复叠
  assert.equal(maj9.tones.filter((n) => pc(n) === 0).length, 1, '根音不该被叠成两个')

  // 转位：最低音依次换成三音、五音
  assert.equal(readChord(C_MAJOR, { rotation: 1 }, 48).tones[0], 60)
  assert.equal(readChord(C_MAJOR, { rotation: 2 }, 48).tones[0], 64)

  // 低音改写：五音 / 三音 / 高八度 / 全曲持续低音
  assert.equal(readChord(C_MAJOR, { bassNote: 'fifth' }, 48).bassRoot, 55)
  assert.equal(readChord(C_MAJOR, { bassNote: 'third' }, 48).bassRoot, 52)
  assert.equal(readChord(C_MAJOR, { bassNote: 'octave' }, 48).bassRoot, 60)
  assert.equal(readChord(C_MAJOR, { bassNote: 'pedal' }, 41).bassRoot, 41)
})

test('和声色彩真的出声了：pad 的音符里吃得到改写后的和弦音', () => {
  const by = Object.fromEntries(
    SYNTH_BGM_STYLES.map((style) => [style, planBgm(structuralSpec(style))])
  ) as Record<(typeof SYNTH_BGM_STYLES)[number], BgmPlan>

  /** pad 层响过的全部音级 */
  const padPcs = (plan: BgmPlan): Set<number> => {
    const set = new Set<number>()
    for (const e of plan.events) {
      if (eventLayer(e) !== 'pad') continue
      for (const n of Array.isArray(e.notes) ? e.notes : [e.notes]) set.add(pc(n))
    }
    return set
  }

  // 降九（C#）是 tense 的标志，必须出现在 pad 里而不是只写在配置里
  assert.ok(padPcs(by.tense).has(1), 'tense 的 pad 里应该有降九')
  // 大七（B）是电影与低保真的色彩
  assert.ok(padPcs(by.cinematic).has(11), 'cinematic 的 pad 里应该有大七')
  assert.ok(padPcs(by.lofi).has(11), 'lofi 的 pad 里应该有大七')
  // 四度是史诗的空
  assert.ok(padPcs(by.epic).has(5), 'epic 的 pad 里应该有四度')
  // 基准风格不该有降九
  assert.ok(!padPcs(by.uplift).has(1), 'uplift 不该有降九')

  // 排列必须吃掉全部和弦音：uplift 是干净的原位三和弦，
  // 加了色彩音的风格音符数必须更多（这条锁住「配置里加了、排列里被丢掉」）
  const padSizes = (plan: BgmPlan): number[] =>
    plan.events
      .filter((e) => eventLayer(e) === 'pad')
      .map((e) => (Array.isArray(e.notes) ? e.notes.length : 1))
  assert.ok(
    padSizes(by.uplift).every((n) => n === 3),
    'uplift 的 pad 该是干净的三和弦'
  )
  assert.ok(Math.max(...padSizes(by.cinematic)) >= 5, 'cinematic 的 pad 该把大七与九度都叠进去')
  assert.ok(Math.max(...padSizes(by.epic)) >= 4, 'epic 的 pad 该带上四度')

  // 八种风格的和声读法（和弦音级集合 + 低音线）两两不同
  const readings = SYNTH_BGM_STYLES.map((style) => {
    const plan = by[style]
    const pads = plan.events.filter((e) => eventLayer(e) === 'pad').sort((a, b) => a.t - b.t)
    const chords: string[] = []
    for (const e of pads) {
      const key = [...new Set((Array.isArray(e.notes) ? e.notes : [e.notes]).map(pc))]
        .sort((a, b) => a - b)
        .join(',')
      if (chords[chords.length - 1] !== key) chords.push(key)
    }
    const bass = plan.events
      .filter((e) => eventLayer(e) === 'bass')
      .sort((a, b) => a.t - b.t)
      .slice(0, 6)
      .map((e) => pc(Array.isArray(e.notes) ? e.notes[0] : e.notes))
      .join(',')
    return { style, sig: `${chords.join('|')} / ${bass}` }
  })
  for (let i = 0; i < readings.length; i++)
    for (let j = i + 1; j < readings.length; j++)
      assert.notEqual(
        readings[i].sig,
        readings[j].sig,
        `${readings[i].style} 与 ${readings[j].style} 读出来是同一段和声`
      )
})

test('小引擎回退：每种音效各是一个声音，不再有半半数落到同一个声部', () => {
  const rendered = SYNTH_SFX_KINDS.map((kind) => ({ kind, wav: synthSfxWav(kind).wav }))
  for (let i = 0; i < rendered.length; i++) {
    for (let j = i + 1; j < rendered.length; j++) {
      assert.ok(
        !rendered[i].wav.equals(rendered[j].wav),
        `回退路径里 ${rendered[i].kind} 与 ${rendered[j].kind} 是同一个声音`
      )
    }
  }
})
