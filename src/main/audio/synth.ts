/**
 * 音频合成引擎（纯 Node 零依赖，主进程内）：程序化产出配乐 wav 与音效 wav。
 *
 * 为什么在这重而不是终端脚本：内部 AI 的工具面刻意没有 shell，`scripts/synth-*.mjs` 它看不见——
 * 于是「按任务书作曲」这件事在会话里根本落不了地（2026-11-04 真模型端到端跑出来的缺口）。
 * 引擎进内核后，脚本只是这层的 CLI 外壳（同一份实现，两条入口，与 narration/inspect 的抽法一致）。
 *
 * 词表与规格类型在 `shared/synth-spec.ts`（工具契约的 zod enum 与这里必须同源）。
 * 确定性：噪声走带种子的 LCG，同参数两次渲出逐字节相同的 wav——
 * 预览与成片、重配与重挂都靠这条，不然同一份 doc 每次跑出来的配乐都不一样。
 * 输出统一 44.1kHz 立体声 16-bit PCM。
 */
import {
  MUSIC_PROGRESSIONS,
  type ArpLayer,
  type DrumLayer,
  type MusicSection,
  type MusicSpec,
  type OnOff,
  type SfxKind
} from '../../shared/synth-spec.ts'

export const SR = 44100

/** 每小节十六分音符步数（STEP = 1/4 拍） */
const STEPS = 16

/** sections 交空数组时的兜底：整曲四声部全开（引擎不崩，编排缺省由工具层的 zod 决定） */
const FULL_SECTION: MusicSection = {
  atBar: 0,
  drums: 'full',
  bass: 'on',
  pad: 'on',
  arp: 'mid',
  gapBefore: false
}

export interface MusicRender {
  wav: Buffer
  durationSec: number
  bars: number
  bpm: number
  beatSec: number
  barSec: number
  /** 第一拍落在文件头 0s：底鼓就在第 0 小节第 0 拍，网格相位无需实测 */
  firstBeatSec: number
  /** 实际生效的配器段（回给模型对账用：它写的 atBar 越界会被夹到有效区间） */
  appliedSections: {
    fromBar: number
    toBar: number
    drums: DrumLayer
    bass: OnOff
    pad: OnOff
    arp: ArpLayer
  }[]
  /** 全局和弦格（每两小节一格）：分段配乐拼接时下一段的 continueFrom 用 nextBarIndex */
  chordGrid: { startBarIndex: number; endBarIndex: number; nextBarIndex: number }
}

export interface SfxRender {
  wav: Buffer
  durationSec: number
  kind: SfxKind
}

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12)

/** 带种子 LCG：可复现的白噪（Math.random 会把同一份 doc 的两次渲染岔开） */
function makeNoise(n: number, seed: number): Float64Array {
  const out = new Float64Array(n)
  let s = seed >>> 0 || 1
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    out[i] = (s / 0x3fffffff - 1) * 0.9
  }
  return out
}

/** 一阶低通（软化锯齿的毛刺） */
function onepole(xs: Float64Array, cutoff: number): Float64Array {
  const a = Math.exp((-2 * Math.PI * cutoff) / SR)
  const out = new Float64Array(xs.length)
  let z = 0
  for (let i = 0; i < xs.length; i++) {
    z = (1 - a) * xs[i] + a * z
    out[i] = z
  }
  return out
}

const env = (x: number, a: number, d: number): number => (x < a ? x / a : Math.exp(-(x - a) / d))

/** 立体声 16-bit PCM WAV（RIFF 头 44 字节） */
export function encodeWav16(L: Float64Array, R: Float64Array, peakTarget = 0.92): Buffer {
  const n = Math.min(L.length, R.length)
  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
  const g = peak > 0 ? peakTarget / peak : 1
  const pcm = Buffer.alloc(44 + n * 4)
  pcm.write('RIFF', 0)
  pcm.writeUInt32LE(36 + n * 4, 4)
  pcm.write('WAVE', 8)
  pcm.write('fmt ', 12)
  pcm.writeUInt32LE(16, 16)
  pcm.writeUInt16LE(1, 20)
  pcm.writeUInt16LE(2, 22)
  pcm.writeUInt32LE(SR, 24)
  pcm.writeUInt32LE(SR * 4, 28)
  pcm.writeUInt16LE(4, 32)
  pcm.writeUInt16LE(16, 34)
  pcm.write('data', 36)
  pcm.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    const l = Math.max(-32768, Math.min(32767, Math.round(Math.tanh(L[i] * 1.1) * g * 32767)))
    const r = Math.max(-32768, Math.min(32767, Math.round(Math.tanh(R[i] * 1.1) * g * 32767)))
    pcm.writeInt16LE(l, 44 + i * 4)
    pcm.writeInt16LE(r, 44 + i * 4 + 2)
  }
  return pcm
}

/**
 * 配乐：按 spec 排一遍曲子。sections 决定每个小节区间开着哪些声部，
 * gapBefore 在段交界前撤半拍律动（任务书里「每进一节加一层、收尾留白」那种写法）。
 */
export function synthMusicWav(spec: MusicSpec): MusicRender {
  const bpm = clamp(spec.bpm, 40, 220)
  const bars = Math.max(1, Math.round(spec.bars))
  const beatSec = 60 / bpm
  const barSec = beatSec * 4
  const step = barSec / STEPS
  const totalSec = bars * barSec
  const N = Math.ceil(totalSec * SR)
  const L = new Float64Array(N)
  const R = new Float64Array(N)

  const noise = makeNoise(N, spec.seed)
  let noiseAt = 0

  const add = (t: number, v: number, pan = 0): void => {
    const i = Math.round(t * SR)
    if (i < 0 || i >= N) return
    L[i] += v * (1 - Math.max(0, pan))
    R[i] += v * (1 + Math.min(0, pan))
  }

  // ===== 声部（与历史缺省曲逐音同构，噪声换成可复现的那条） =====
  const kick = (t: number): void => {
    const n = Math.round(0.3 * SR)
    for (let i = 0; i < n; i++) {
      const x = i / SR
      const f = 45 + 95 * Math.exp(-x / 0.028)
      add(t + x, Math.sin(2 * Math.PI * f * x) * env(x, 0.002, 0.09) * 0.95)
    }
  }
  const snare = (t: number): void => {
    const n = Math.round(0.22 * SR)
    for (let i = 0; i < n; i++) {
      const x = i / SR
      const e = env(x, 0.001, 0.06) * 0.5
      const w = (): number => noise[noiseAt++ % N]
      add(t + x, w() * e, -0.15)
      add(t + x, w() * e, 0.15)
      add(t + x, Math.sin(2 * Math.PI * 192 * x) * env(x, 0.001, 0.045) * 0.3)
    }
  }
  const hat = (t: number, open: boolean, pan: number): void => {
    const dur = open ? 0.16 : 0.05
    const n = Math.round(dur * SR)
    const a = Math.exp((-2 * Math.PI * 6000) / SR)
    let z = 0
    for (let i = 0; i < n; i++) {
      const x = i / SR
      const w = noise[noiseAt++ % N]
      z = (1 - a) * w + a * z
      add(t + x, (w - z) * env(x, 0.001, open ? 0.05 : 0.018) * 0.3, pan)
    }
  }
  const bass = (t: number, midi: number, dur: number): void => {
    const f = midiHz(midi)
    const n = Math.round(dur * SR)
    const raw = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const x = i / SR
      const ph = f * x
      raw[i] =
        (Math.sin(2 * Math.PI * ph) * 0.6 +
          (2 * ((ph * 1.003) % 1) - 1) * 0.3 +
          (2 * ((ph * 0.5) % 1) - 1) * 0.2) *
        env(x, 0.004, dur * 0.5)
    }
    const soft = onepole(raw, 900)
    for (let i = 0; i < n; i++) add(t + i / SR, soft[i] * 0.85)
  }
  const pad = (t: number, midis: readonly number[], dur: number): void => {
    const n = Math.round((dur + 0.5) * SR)
    for (const m of midis) {
      const f = midiHz(m)
      const raw = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const x = i / SR
        const ph = f * x
        raw[i] =
          ((2 * ((ph * 0.996) % 1) - 1) * 0.5 + (2 * ((ph * 1.004) % 1) - 1) * 0.5) *
          env(x, 0.55, dur * 0.6)
      }
      const soft = onepole(raw, 1500)
      for (let i = 0; i < n; i++) add(t + i / SR, soft[i] * 0.09)
    }
  }
  const pluck = (t: number, midi: number, pan: number, gain = 0.3): void => {
    const f = midiHz(midi)
    const n = Math.round(0.16 * SR)
    for (let i = 0; i < n; i++) {
      const x = i / SR
      const ph = f * x
      const tri = 2 * Math.abs(2 * ((ph + 0.25) % 1) - 1) - 1
      add(t + x, tri * env(x, 0.001, 0.05) * gain, pan)
    }
  }

  // ===== 段落归一：atBar 夹进 [0, bars)、按起点排序、首段补 0；drums 缺省沿用上一段（与大引擎一致） =====
  const sorted = [...(spec.sections.length > 0 ? spec.sections : [FULL_SECTION])]
    .map((s) => ({ ...s, atBar: Math.max(0, Math.min(bars - 1, Math.round(s.atBar))) }))
    .sort((a, b) => a.atBar - b.atBar)
  if (sorted[0].atBar !== 0) sorted.unshift({ ...sorted[0], atBar: 0, gapBefore: false })
  {
    let last: DrumLayer = 'kick-snare'
    for (const s of sorted) {
      s.drums = s.drums ?? last
      last = s.drums
    }
  }
  const dedup = sorted.filter((s, i) => s.atBar !== sorted[i - 1]?.atBar)
  const appliedSections = dedup.map((s, i) => ({
    fromBar: s.atBar,
    toBar: dedup[i + 1]?.atBar ?? bars,
    // 回填循环已把 drums 解析成确定值；这里再兜一层满足类型（永不触发）
    drums: s.drums ?? 'kick-snare',
    bass: s.bass,
    pad: s.pad,
    arp: s.arp
  }))
  const at = (bar: number): (typeof dedup)[number] => {
    let cur = dedup[0]
    for (const s of dedup) if (s.atBar <= bar) cur = s
    return cur
  }
  /** 段交界前的半拍（最后两个十六分步）撤律动 */
  const inGap = (bar: number, stepIdx: number): boolean => {
    if (stepIdx < STEPS - 2) return false
    const next = dedup.find((s) => s.atBar === bar + 1)
    return Boolean(next?.gapBefore)
  }

  const progression = MUSIC_PROGRESSIONS[spec.progression]
  // 分段拼接：从全局第几格起铺和弦（与大引擎口径一致）
  const gridStart = spec.continueFrom?.barIndex ?? 0
  for (let bar = 0; bar < bars; bar++) {
    const chord = progression.chords[Math.floor(bar / 2 + gridStart) % progression.chords.length]
    const sec = at(bar)
    const barT = bar * barSec

    if (sec.pad === 'on') pad(barT, chord.tones, barSec * 2 * 0.98)

    for (let s = 0; s < STEPS; s++) {
      const t = barT + s * step
      // 交界的半拍只留 pad：律动声部在这两步静音
      const rest = inGap(bar, s)
      if (sec.drums !== 'off' && !rest) {
        if (s % 4 === 0) kick(t)
        if ((sec.drums === 'kick-snare' || sec.drums === 'full') && (s === 4 || s === 12)) snare(t)
        const hatPan = (s % 2 ? 0.25 : -0.25) * 0.6
        if (sec.drums === 'full') {
          hat(t, false, hatPan)
          if (s % 4 === 2) hat(t + step / 2, true, hatPan)
        } else if (s % 2 === 0) hat(t, false, hatPan)
      }
      if (sec.bass === 'on' && !rest) {
        if (s === 0) bass(t, chord.root, step * 3.2)
        if (s === 6) bass(t, chord.root + 12, step * 0.9)
        if (s === 10) bass(t, chord.root, step * 1.4)
        if (s === 14) bass(t, chord.root + 7, step * 0.9)
      }
      if (sec.arp !== 'off' && s % 2 === 0 && !rest) {
        const seq = [0, 1, 2, 1, 0, 1, 2, 3]
        const idx = seq[(s / 2) % seq.length]
        const tone = idx < 3 ? chord.tones[idx] : chord.tones[0] + 12
        const octave = sec.arp === 'high' ? 12 : 0
        pluck(t, tone + octave, (s % 4 ? 0.35 : -0.35) * 0.7)
        pluck(t + step * 1.5, tone + octave, (s % 4 ? -0.3 : 0.3) * 0.5, 0.12)
      }
    }
  }

  const gridEnd = gridStart + Math.ceil(bars / 2) - 1
  return {
    wav: encodeWav16(L, R),
    durationSec: Math.round((N / SR) * 1000) / 1000,
    bars,
    bpm,
    beatSec: Math.round(beatSec * 1e6) / 1e6,
    barSec: Math.round(barSec * 1e6) / 1e6,
    firstBeatSec: 0,
    appliedSections,
    chordGrid: { startBarIndex: gridStart, endBarIndex: gridEnd, nextBarIndex: gridEnd + 1 }
  }
}

/**
 * 音效：五种确定性合成（谁先谁后、声像、衰减都定死），长度就是 kind 的固有长度。
 * 返回的 durationSec 直接填 sfx cue 的 durSec（少了它渲染侧会按 15s 白开音频标签窗）。
 */
export function synthSfxWav(kind: SfxKind): SfxRender {
  const build = (seconds: number): { n: number; L: Float64Array; R: Float64Array } => {
    const n = Math.ceil(seconds * SR)
    return { n, L: new Float64Array(n), R: new Float64Array(n) }
  }
  const bandpass = (xs: Float64Array, lo: number, hi: number): Float64Array => {
    const aLo = Math.exp((-2 * Math.PI * lo) / SR)
    const aHi = Math.exp((-2 * Math.PI * hi) / SR)
    const out = new Float64Array(xs.length)
    let z1 = 0
    let z2 = 0
    for (let i = 0; i < xs.length; i++) {
      z1 = (1 - aHi) * xs[i] + aHi * z1
      z2 = (1 - aLo) * z1 + aLo * z2
      out[i] = z1 - z2
    }
    return out
  }

  /** 单声道、逐样本生成（大多数音效都是这种形状） */
  const mono = (seconds: number, fn: (t: number, p: number) => number): SfxRender => {
    const n = Math.ceil(seconds * SR)
    const L = new Float64Array(n)
    const R = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const v = fn(i / SR, i / n)
      L[i] = v
      R[i] = v
    }
    return { wav: encodeWav16(L, R, 0.85), durationSec: seconds, kind }
  }
  /** 有音高的打击：频率从上往下掉 + 噪声起音 */
  const knock = (
    seconds: number,
    f0: number,
    f1: number,
    decay: number,
    seed: number,
    noiseGain = 0.3
  ): SfxRender => {
    const n = Math.ceil(seconds * SR)
    const nz = makeNoise(n, seed)
    const L = new Float64Array(n)
    const R = new Float64Array(n)
    let phase = 0
    for (let i = 0; i < n; i++) {
      const t = i / SR
      const f = f1 + (f0 - f1) * Math.exp(-t / 0.03)
      phase += (2 * Math.PI * f) / SR
      const v =
        Math.sin(phase) * Math.exp(-t / decay) +
        nz[i] * noiseGain * Math.exp(-t / Math.max(0.008, decay * 0.35))
      L[i] = v
      R[i] = v
    }
    return { wav: encodeWav16(L, R, 0.85), durationSec: seconds, kind }
  }
  /** 泛音簇：非谐比给出金属/钟类音色 */
  const partials = (
    seconds: number,
    f: number,
    parts: readonly [number, number, number][],
    seed: number,
    noiseGain = 0
  ): SfxRender => {
    const n = Math.ceil(seconds * SR)
    const nz = makeNoise(n, seed)
    const L = new Float64Array(n)
    const R = new Float64Array(n)
    for (const [ratio, gain, decay] of parts) {
      let phase = 0
      for (let i = 0; i < n; i++) {
        const t = i / SR
        phase += (2 * Math.PI * f * ratio) / SR
        const v = Math.sin(phase) * Math.exp(-t / decay) * gain * Math.min(1, t * 120)
        L[i] += v
        R[i] += v
      }
    }
    if (noiseGain > 0) {
      for (let i = 0; i < n; i++) {
        const t = i / SR
        L[i] += nz[i] * noiseGain * Math.exp(-t / 0.02)
        R[i] += nz[i] * noiseGain * Math.exp(-t / 0.02)
      }
    }
    return { wav: encodeWav16(L, R, 0.85), durationSec: seconds, kind }
  }

  switch (kind) {
    case 'whoosh': {
      const buf = build(0.55)
      const swept = bandpass(makeNoise(buf.n, 12345), 260, 1250)
      for (let i = 0; i < buf.n; i++) {
        const p = i / buf.n
        const e = Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.15)), 1.6)
        const pan = p * 1.4 - 0.7
        buf.L[i] = swept[i] * e * (1 - Math.max(0, pan) * 0.7)
        buf.R[i] = swept[i] * e * (1 + Math.min(0, pan) * 0.7)
      }
      return { wav: encodeWav16(buf.L, buf.R, 0.85), durationSec: 0.55, kind }
    }
    case 'swoosh': {
      const buf = build(0.5)
      const swept = bandpass(makeNoise(buf.n, 54321), 520, 2200)
      for (let i = 0; i < buf.n; i++) {
        const p = i / buf.n
        const e = Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.1)), 1.2)
        buf.L[i] = swept[i] * e
        buf.R[i] = swept[i] * e * 0.96
      }
      return { wav: encodeWav16(buf.L, buf.R, 0.7), durationSec: 0.5, kind }
    }
    case 'impact':
      return knock(0.5, 100, 42, 0.16, 12345, 0.35)
    case 'thud':
      return knock(0.3, 96, 58, 0.07, 5353, 0.22)
    case 'boom':
      // 比 impact 更闷更长：不带上扬的噪声爆裂，落点更"沉"
      return knock(0.6, 88, 34, 0.26, 909, 0.14)
    case 'riser': {
      const buf = build(1.4)
      const bright = bandpass(makeNoise(buf.n, 67890), 900, 500)
      for (let i = 0; i < buf.n; i++) {
        const t = i / SR
        const p = i / buf.n
        const tone = Math.sin(2 * Math.PI * (180 + 640 * p * p) * t) * 0.35
        const v = (bright[i] * 0.8 + tone) * Math.pow(p, 1.8)
        buf.L[i] = v
        buf.R[i] = v * 0.96
      }
      return { wav: encodeWav16(buf.L, buf.R, 0.85), durationSec: 1.4, kind }
    }
    case 'downlifter': {
      const n = Math.ceil(1.3 * SR)
      const nz = makeNoise(n, 24680)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      let phase = 0
      for (let i = 0; i < n; i++) {
        const p = i / n
        phase += (2 * Math.PI * (2400 * Math.pow(0.03, p))) / SR
        const e = Math.pow(1 - p, 1.5)
        const v = (Math.sin(phase) * 0.4 + nz[i] * 0.5) * e
        L[i] = v
        R[i] = v * 0.96
      }
      return { wav: encodeWav16(L, R, 0.8), durationSec: 1.3, kind }
    }
    case 'stab': {
      const n = Math.ceil(0.9 * SR)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      for (const iv of [0, 3, 7, 12]) {
        const f = midiHz(62 + iv)
        let phase = 0
        for (let i = 0; i < n; i++) {
          const t = i / SR
          phase += (2 * Math.PI * f) / SR
          const saw = 2 * (phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI) + 0.5))
          L[i] += saw * env(t, 0.012, 0.3) * 0.28
          R[i] += saw * env(t, 0.012, 0.3) * 0.28
        }
      }
      return { wav: encodeWav16(soften(L), soften(R), 0.8), durationSec: 0.9, kind }
    }
    case 'chime':
      return partials(
        1.2,
        midiHz(81),
        [
          [1, 0.55, 0.5],
          [2.01, 0.22, 0.3],
          [3.03, 0.1, 0.18]
        ],
        777
      )
    case 'metal':
      return partials(
        0.8,
        midiHz(72),
        [
          [1, 0.5, 0.35],
          [2.76, 0.3, 0.22],
          [5.4, 0.18, 0.14],
          [8.93, 0.1, 0.09]
        ],
        7331,
        0.3
      )
    case 'pop': {
      const buf = build(0.15)
      let phase = 0
      for (let i = 0; i < buf.n; i++) {
        const t = i / SR
        const f = 300 + 340 * Math.exp(-t * 22)
        phase += (2 * Math.PI * f) / SR
        const v = Math.sin(phase) * Math.exp(-t * 26)
        buf.L[i] = v
        buf.R[i] = v
      }
      return { wav: encodeWav16(buf.L, buf.R, 0.6), durationSec: 0.15, kind }
    }
    case 'shimmer': {
      // 与引擎同形：5 个音均匀散在时长里，音高落在五声内（不再随机撒 9 个无关音）
      const buf = build(0.7)
      const steps = [2126, 2390, 2670, 3180, 3580]
      for (let k = 0; k < steps.length; k++) {
        const i0 = Math.round((k / steps.length) * 0.35 * SR)
        let phase = 0
        for (let i = i0; i < buf.n; i++) {
          const t = (i - i0) / SR
          phase += (2 * Math.PI * steps[k]) / SR
          const v = Math.sin(phase) * (Math.exp(-t / 0.2) * Math.min(1, t * 90)) * 0.26
          buf.L[i] += v * (k % 2 ? 0.82 : 1)
          buf.R[i] += v * (k % 2 ? 1 : 0.82)
        }
      }
      return { wav: encodeWav16(buf.L, buf.R, 0.5), durationSec: 0.7, kind }
    }
    case 'click': {
      const n = Math.ceil(0.03 * SR)
      const nz = makeNoise(n, 333)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / SR
        const v =
          nz[i] * Math.exp(-t / 0.0016) +
          Math.sin(2 * Math.PI * 2600 * t) * Math.exp(-t / 0.004) * 0.6
        L[i] = v
        R[i] = v
      }
      return { wav: encodeWav16(L, R, 0.7), durationSec: 0.03, kind }
    }
    case 'tick':
      return mono(0.03, (t) => Math.sin(2 * Math.PI * 4400 * t) * Math.exp(-t / 0.006))
    case 'blip':
      return mono(0.08, (t) => {
        const p = (1318.5 * t) % 1
        return (p < 0.5 ? 1 : -1) * env(t, 0.001, 0.02)
      })
    case 'swipe': {
      const n = Math.ceil(0.22 * SR)
      const nz = makeNoise(n, 8181)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      let lo = 0
      for (let i = 0; i < n; i++) {
        const p = i / n
        lo += (0.02 + 0.4 * p) * (nz[i] - lo)
        const e = Math.sin(Math.PI * p) * 2
        L[i] = lo * e
        R[i] = lo * e * (1 - 0.4 * p)
      }
      return { wav: encodeWav16(L, R, 0.6), durationSec: 0.22, kind }
    }
    case 'glitch': {
      const n = Math.ceil(0.25 * SR)
      const nz = makeNoise(n, 4242)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      const step = Math.max(1, Math.round(SR / 64))
      for (let s = 0; s < n; s += step) {
        if ((s * 7919) % 100 < 35) continue
        const held = nz[s]
        for (let i = s; i < Math.min(n, s + step); i++) {
          const v = (Math.round(held * 16) / 16) * 0.6
          L[i] = v
          R[i] = v
        }
      }
      return { wav: encodeWav16(L, R, 0.6), durationSec: 0.25, kind }
    }
    case 'reverse': {
      const n = Math.ceil(1.2 * SR)
      const nz = makeNoise(n, 6161)
      const bright = bandpass(nz, 2000, 900)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const p = i / n
        const e = Math.pow(p, 2.4)
        L[i] = bright[n - 1 - i] * e
        R[i] = bright[n - 1 - i] * e * 0.96
      }
      return { wav: encodeWav16(L, R, 0.7), durationSec: 1.2, kind }
    }
    case 'paper': {
      const n = Math.ceil(0.45 * SR)
      const nz = makeNoise(n, 2727)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        if ((i * 2654435761) % 220 !== 0) continue
        const l = Math.round(0.02 * SR)
        for (let k = 0; k < l && i + k < n; k++) {
          const v = nz[(i + k) % n] * Math.exp(-k / (l * 0.35)) * 0.7
          L[i + k] += v
          R[i + k] += v
        }
      }
      return {
        wav: encodeWav16(bandpass(L, 900, 2600), bandpass(R, 900, 2600), 0.7),
        durationSec: 0.45,
        kind
      }
    }
    case 'water': {
      const n = Math.ceil(0.5 * SR)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      for (let d = 0; d < 2; d++) {
        const at = Math.round((0.08 + d * 0.16) * SR)
        const l = Math.min(n - at, Math.round(0.16 * SR))
        let phase = 0
        for (let k = 0; k < l; k++) {
          const t = k / SR
          phase += (2 * Math.PI * (760 + d * 140) * (1 + 0.9 * (k / l))) / SR
          const v = Math.sin(phase) * Math.exp(-t / 0.05)
          L[at + k] += v
          R[at + k] += v
        }
      }
      return { wav: encodeWav16(L, R, 0.7), durationSec: 0.5, kind }
    }
    case 'vhs': {
      const n = Math.ceil(0.4 * SR)
      const nz = makeNoise(n, 9191)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      let phase = 0
      for (let i = 0; i < n; i++) {
        const t = i / SR
        phase += (2 * Math.PI * (1200 + 300 * Math.sin(2 * Math.PI * 7 * t))) / SR
        const crushed = Math.round(Math.sin(phase) * 8) / 8
        const v = crushed * Math.exp(-t / 0.25) + nz[i] * 0.25 * Math.exp(-t / 0.06)
        L[i] = v
        R[i] = v
      }
      return { wav: encodeWav16(L, R, 0.7), durationSec: 0.4, kind }
    }
    case 'drone': {
      const n = Math.ceil(3 * SR)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      const f = midiHz(33)
      for (const [m, g] of [
        [1, 0.5],
        [1.005, 0.4],
        [2, 0.18]
      ]) {
        let phase = 0
        for (let i = 0; i < n; i++) {
          const t = i / SR
          phase += (2 * Math.PI * f * m) / SR
          const saw = 2 * (phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI) + 0.5))
          const e = Math.min(1, t / 0.75) * Math.min(1, (3 - t) / 1.05)
          L[i] += saw * e * g * 0.4
          R[i] += saw * e * g * 0.4
        }
      }
      return { wav: encodeWav16(soften(L), soften(R), 0.6), durationSec: 3, kind }
    }
    case 'heartbeat': {
      const n = Math.ceil(1.2 * SR)
      const L = new Float64Array(n)
      const R = new Float64Array(n)
      for (const [at, g] of [
        [0, 1],
        [0.32, 0.62]
      ]) {
        const i0 = Math.round(at * SR)
        const l = Math.min(n - i0, Math.round(0.22 * SR))
        let phase = 0
        for (let k = 0; k < l; k++) {
          const t = k / SR
          phase += (2 * Math.PI * (46 + 28 * Math.exp(-t / 0.014))) / SR
          const v = Math.sin(phase) * Math.exp(-t / 0.06) * g
          L[i0 + k] += v
          R[i0 + k] += v
        }
      }
      return { wav: encodeWav16(L, R, 0.85), durationSec: 1.2, kind }
    }
    default: {
      const never: never = kind
      throw new Error(`unknown sfx kind ${String(never)}`)
    }
  }
}

/** 一阶低通软化的快捷方式（本文件内部用） */
function soften(xs: Float64Array): Float64Array {
  return onepole(xs, 900)
}

function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x))
}

/** 时长（秒）折算小节数：向上取整，配乐必须盖过片子 */
export function barsForDuration(durationSec: number, bpm: number): number {
  return Math.max(1, Math.ceil(durationSec / ((60 / bpm) * 4)))
}
