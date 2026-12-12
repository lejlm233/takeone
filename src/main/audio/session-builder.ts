/**
 * MusicSpec → 技能大引擎 session 的适配层：synth_bgm / synth_sfx 多样性的真正来源。
 *
 * 为什么存在：主进程原内置引擎（audio/synth.ts）只有 4 条走向、节奏型与音色全部写死、
 * seed 只影响军鼓/踩镲的噪声样本——几个工程产出的 BGM 听起来一样（2026-11-08 实战教训）。
 * 这层把 spec 翻译成 motion-showreel 大引擎（scripts/lib/synth.mjs，30+ 声部 + FX）的
 * session 编排：走向池 12 条、鼓/贝斯/琶音各有变体、seed 驱动变体选择 + fill + humanize、
 * style 给配器倾向。同 spec 同 seed 仍逐字节可复现（全部走引擎的确定性合成）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  BgmStyle,
  DrumLayer,
  MusicSection,
  MusicSpec,
  ProgressionId,
  SfxKind
} from '../../shared/synth-spec.ts'
import { MUSIC_PROGRESSIONS } from '../../shared/synth-spec.ts'

// ── 大引擎的最小结构类型（scripts/lib/synth.mjs 无类型，动态导入后按形状用） ──
export type BigSound = Float32Array | { L: Float32Array; R: Float32Array }

export interface BigBus {
  add(snd: BigSound, t: number, o?: { gain?: number; pan?: number }): unknown
}

export interface BigSession {
  bpm: number
  dur: number
  tempo(bpm: number, o?: { offset?: number; beatsPerBar?: number }): unknown
  beat(n: number): number
  bar(n: number): number
  swing(n: number, amount?: number, grid?: number): number
  humanize(t: number, ms?: number, seed?: number): number
  space(o?: { room?: number; damp?: number; width?: number }): unknown
  duck(t: number, depth?: number): void
  bus(name: string, o?: Record<string, unknown>): BigBus
  render(o?: { target?: number }): { L: Float32Array; R: Float32Array; lufs: number }
  kick(o?: Record<string, unknown>): Float32Array
  snare(o?: Record<string, unknown>): Float32Array
  clap(o?: Record<string, unknown>): Float32Array
  rim(o?: Record<string, unknown>): Float32Array
  hat(o?: Record<string, unknown>): Float32Array
  crash(o?: Record<string, unknown>): Float32Array
  tom(note?: number | string, o?: Record<string, unknown>): Float32Array
  shaker(o?: Record<string, unknown>): Float32Array
  bass(note: number, dur: number, o?: Record<string, unknown>): Float32Array
  sub(note: number, dur: number, o?: Record<string, unknown>): Float32Array
  pad(notes: number[], dur: number, o?: Record<string, unknown>): BigSound
  pluck(note: number, dur: number, o?: Record<string, unknown>): Float32Array
  keys(notes: number | number[], dur: number, o?: Record<string, unknown>): Float32Array
  bell(note: number, dur?: number, o?: Record<string, unknown>): Float32Array
  mallet(note: number, dur?: number, o?: Record<string, unknown>): Float32Array
  lead(note: number, dur?: number, o?: Record<string, unknown>): Float32Array
  organ(notes: number[], dur: number, o?: Record<string, unknown>): BigSound
  vox(notes: number[], dur: number, o?: Record<string, unknown>): BigSound
  ambience(dur: number, o?: Record<string, unknown>): BigSound
  drone(dur?: number, o?: Record<string, unknown>): Float32Array
}

export interface BigEngine {
  SR: number
  session(o: { dur: number }): BigSession
  master(
    L: Float32Array,
    R: Float32Array,
    o?: { target?: number; ceilingDb?: number }
  ): { L: Float32Array; R: Float32Array; lufs: number }
  writeWav(file: string, L: Float32Array, R: Float32Array, bits?: number): void
  // 音效用的顶层声部（module-level export，不必经 session）
  whoosh(dur?: number, o?: Record<string, unknown>): BigSound
  swoosh(dur?: number, o?: Record<string, unknown>): Float32Array
  impact(o?: Record<string, unknown>): Float32Array
  thud(o?: Record<string, unknown>): Float32Array
  riser(dur?: number, o?: Record<string, unknown>): Float32Array
  pop(note?: number, o?: Record<string, unknown>): Float32Array
  shimmer(dur?: number, o?: Record<string, unknown>): Float32Array
  boom(o?: Record<string, unknown>): Float32Array
  downlifter(dur?: number, o?: Record<string, unknown>): Float32Array
  click(o?: Record<string, unknown>): Float32Array
  tick(o?: Record<string, unknown>): Float32Array
  blip(note?: number, dur?: number): Float32Array
  swipe(dur?: number, o?: Record<string, unknown>): Float32Array
  glitch(dur?: number, o?: Record<string, unknown>): Float32Array
  reverseCymbal(dur?: number, o?: Record<string, unknown>): Float32Array
  stab(dur?: number, o?: Record<string, unknown>): Float32Array
  chime(dur?: number, o?: Record<string, unknown>): Float32Array
  paper(dur?: number, o?: Record<string, unknown>): Float32Array
  water(dur?: number, o?: Record<string, unknown>): Float32Array
  metal(dur?: number, o?: Record<string, unknown>): Float32Array
  vhs(dur?: number, o?: Record<string, unknown>): Float32Array
  drone(dur?: number, o?: Record<string, unknown>): Float32Array
  heartbeat(dur?: number, o?: Record<string, unknown>): Float32Array
}

/** 引擎加载（单一事实源：技能目录里的 synth.mjs；缺失/损坏回 null 走小引擎回退） */
let enginePromise: Promise<BigEngine | null> | null = null
export function loadBigEngine(): Promise<BigEngine | null> {
  enginePromise ??= (async () => {
    try {
      const { resolveShowreelRoot } = await import('../skills/locate.ts')
      const mod = (await import(
        pathToFileURL(path.join(resolveShowreelRoot(), 'scripts', 'lib', 'synth.mjs')).href
      )) as unknown as BigEngine
      if (typeof mod.session !== 'function' || typeof mod.master !== 'function') return null
      return mod
    } catch {
      return null
    }
  })()
  return enginePromise
}

// ── 风格 → 配器与织体 ──
/**
 * 一套鼓型：kick/snare 是 16 分步位图（'x' = 击），hat 决定踩镲密度与是否 swing。
 * 拆出 hat 是因为「有没有踩镲」比「踩镲打在哪」更决定风格听感：ambient 一旦有 16 分踩镲
 * 就变成 EDM，cinematic 一旦有就会盖过铺底。
 */
interface DrumPattern {
  kick: string
  snare: string
  hat: 'off' | 'eighth' | 'sixteenth' | 'swung'
}
/** 贝斯型：一小节里贝斯怎么走。sub 是长音铺底，offbeat 是反拍短音，walk 是级进 */
type BassVariant = 'drive' | 'sub' | 'glide' | 'offbeat' | 'walk'
/** 琶音型：每小节的 [拍位, 和弦音序号] */
type ArpPattern = [number, number][]
/** 军鼓位用什么声部：同一张步点图换成 clap / rim，风格立刻换了口音 */
type Backbeat = 'snare' | 'clap' | 'rim' | 'none'
/** pad 的节奏行为。这是「换风格像换了首歌」最直接的杠杆，比换音色有效得多 */
type PadMode = 'sustain' | 'stab' | 'pulse' | 'swell' | 'none'
/** 和弦排列：三音 / 加九 / 纯五度（无三音，明暗不定）/ 开离（跨两个八度） */
type PadVoicing = 'triad' | 'add9' | 'open5' | 'wide'
/** 琶音轮廓：同一个节奏型换走向，旋律线就完全不同 */
type ArpShape = 'up' | 'down' | 'pedal' | 'zigzag' | 'off'
/** 旋律动机：4 小节循环里的 [拍位, 和弦音序号, 时值(拍)]；deg 超过和弦音数会自动升八度 */
type Hook = [number, number, number][]

/**
 * 和声语言：同一个和弦走向，在不同风格里要读起来像**不同的和声**。
 *
 * 上一版只改了排列（voicing）与节奏，和弦本身还是那三个音、低音还是根音，
 * 所以八种风格听起来仍然是「同一段和声换乐器」。要换掉和声的读法得三件事一起做：
 * - 三音改写：三音决定明暗。换成四度（sus4）就明暗不定，换成二度（sus2）就柔和无向。
 * - 色彩音：九度 / 大七 / 六度 / 降九。同一个级数加不同延伸音，就是爵士、悬疑、开阔三种东西。
 * - 低音改写：低音换成五音或三音，同一个和弦就成了斜线和弦（C/E、C/G），低音线整体换走向；
 *   pedal 则是全曲一个持续低音，和声在上面漂。
 *
 * 三件事都不动和弦级数的推进顺序，所以 `continueFrom` 的续接语义不变。
 */
interface Harmony {
  /** 三音改写：sus4 四度替三音 / sus2 二度替三音 / none 保持三音 */
  third?: 'sus4' | 'sus2' | 'none'
  /** 附加色彩音（相对根音的半音数）：14 九度 / 11 大七 / 9 六度 / 13 降九 / 5 四度 */
  colors?: number[]
  /** pad 排列的转位：0 原位 / 1 三音在低 / 2 五音在低 */
  rotation?: number
  /** 贝斯落音：root 根音 / fifth 五音 / third 三音 / octave 高八度 / pedal 全曲持续低音 */
  bassNote?: 'root' | 'fifth' | 'third' | 'octave' | 'pedal'
}

interface StylePreset {
  arpVoice: 'pluck' | 'bell' | 'mallet' | 'keys'
  padVoice: 'pad' | 'vox' | 'organ'
  padWave?: string
  padCutoff: number
  padAttack: number
  bassCutoff: number
  drumGain: number
  room: number
  damp: number
  reverb: number
  delay: number
  duck: number
  /** 本风格可用的鼓型 / 贝斯型 / 琶音型：seed 在其中挑一个，跨风格不共享 */
  drums: DrumPattern[]
  basses: BassVariant[]
  arps: ArpPattern[]
  /** humanize 幅度（毫秒）：lofi 松、tense 紧 */
  humanizeMs: number
  /** 底层质感：vinyl/tape 噪、低频 drone、无 */
  bed?: 'vinyl' | 'tape' | 'drone'
  // ── 以下是结构层：决定「是不是另一首」，不是换音色 ──
  /** 军鼓位用什么声部 */
  backbeat: Backbeat
  /** 每 8 小节末的过门 */
  fill: 'snare' | 'tom' | 'none'
  /** 鼓只在 4 小节循环的前 N 小节响（0 = 全程） */
  drumBars: number
  /** 贝斯几小节响一次（1 = 每小节） */
  bassEvery: number
  /** 和声节奏：几小节换一次和弦（1 紧绷 / 2 常规 / 4 铺底） */
  chordBars: number
  padMode: PadMode
  padVoicing: PadVoicing
  /** pad 音区偏移（半音）：ambient 抬薄、epic 压厚 */
  padOctave: number
  arpShape: ArpShape
  arpOctave: number
  /** 和声语言：这一层决定「同一段和弦走向听起来是不是同一段和声」 */
  harmony: Harmony
  /** 旋律主题（可选）：多数风格靠琶音，需要「有个调子」的靠它 */
  hook?: Hook
  hookVoice?: 'lead' | 'bell' | 'mallet' | 'keys' | 'pluck' | 'organ'
  hookGain?: number
  hookOctave?: number
}

// 鼓型池（风格之间可复用同一条，但每个风格只从自己的列表里挑）
const D_FOUR: DrumPattern = {
  kick: 'x...x...x...x...',
  snare: '....x.......x...',
  hat: 'sixteenth'
}
const D_PUSH: DrumPattern = { kick: 'x.....x.x.....x.', snare: '....x.......x...', hat: 'eighth' }
const D_HALF: DrumPattern = { kick: 'x.......x.......', snare: '....x.......x...', hat: 'eighth' }
const D_SPARSE: DrumPattern = { kick: 'x...............', snare: '........x.......', hat: 'off' }
const D_HEART: DrumPattern = { kick: 'x.......x.......', snare: '..............x.', hat: 'off' }
const D_ROLL: DrumPattern = { kick: 'x.....x...x.....', snare: '....x.......x...', hat: 'off' }
const D_BRUSH: DrumPattern = { kick: 'x...x...x...x...', snare: '..x...x...x...x.', hat: 'swung' }
const D_DRIVE: DrumPattern = {
  kick: 'x...x.x.x...x.x.',
  snare: '....x.......x...',
  hat: 'sixteenth'
}
const D_BOOMBAP: DrumPattern = { kick: 'x......x..x.....', snare: '....x.......x...', hat: 'swung' }
const D_DUSTY: DrumPattern = { kick: 'x.....x.........', snare: '....x.......x...', hat: 'swung' }
const D_SKIP: DrumPattern = { kick: 'x...x.....x.x...', snare: '....x.......x...', hat: 'eighth' }
const D_NONE: DrumPattern = { kick: '................', snare: '................', hat: 'off' }
const D_BOUNCY: DrumPattern = {
  kick: 'x.....x...x.....',
  snare: '....x...x.......',
  hat: 'sixteenth'
}

// 琶音型池
const A_FLOW: ArpPattern = [
  [0, 0],
  [0.5, 1],
  [1, 2],
  [1.5, 1],
  [2, 0],
  [2.5, 1],
  [3, 2],
  [3.5, 3]
] // 8 分流动
const A_FAST: ArpPattern = [
  [0, 0],
  [0.25, 2],
  [0.5, 1],
  [0.75, 3],
  [1, 0],
  [1.25, 2],
  [1.5, 1],
  [1.75, 3],
  [2, 0],
  [2.25, 2],
  [2.5, 1],
  [2.75, 3],
  [3, 0],
  [3.25, 2],
  [3.5, 1],
  [3.75, 3]
] // 16 分碎闪
const A_SPARSE: ArpPattern = [
  [0.5, 0],
  [2, 2],
  [3, 1]
] // 稀疏摘音

/**
 * 八个风格是八首不同的曲子，不是八套音色。
 *
 * 2026-11-15 第一次改造只做到了「换音色 + 换池子」，用户听下来仍然是同一个变体：
 * 因为编排骨架一模一样（两小节换和弦、pad 只在和弦头铺长音、琶音只走和弦音上行），
 * 换风格等于换乐器。所以每个风格现在**各有自己的结构**：
 * 军鼓位用什么声部、鼓在哪几小节响、pad 是长音/反拍短和弦/每拍脉冲/渐入、
 * 和弦排列（纯五度、加九、跨八度）、琶音走向（上行/下行/踏音/跳八度），
 * 以及一段只在少数风格里出现的旋律主题。
 */
const STYLE_PRESETS: Record<BgmStyle, StylePreset> = {
  // 明亮推进（产品 / 企业）：正拍四踩、16 分踩镲、8 分驱动贝斯、16 分上行琶音
  uplift: {
    arpVoice: 'pluck',
    padVoice: 'pad',
    padWave: 'saw',
    padCutoff: 1800,
    padAttack: 0.45,
    bassCutoff: 700,
    drumGain: 0.9,
    room: 0.78,
    damp: 0.35,
    reverb: 0.16,
    delay: 0.18,
    duck: 0.35,
    drums: [D_FOUR, D_PUSH, D_HALF],
    basses: ['drive', 'offbeat'],
    arps: [A_FLOW, A_FAST],
    humanizeMs: 5,
    backbeat: 'snare',
    fill: 'snare',
    drumBars: 0,
    bassEvery: 1,
    chordBars: 2,
    padMode: 'sustain',
    padVoicing: 'triad',
    padOctave: 0,
    arpShape: 'up',
    arpOctave: 0,
    // 基准：正统三和弦、原位、根音低音。企业片不该有额外的和声色彩
    harmony: {}
  },
  // 电影铺底：没有鼓组律动，只有低频心跳与长啸和声，钟琴在八度上唱一条上行主题
  cinematic: {
    arpVoice: 'bell',
    padVoice: 'vox',
    padCutoff: 1200,
    padAttack: 0.8,
    bassCutoff: 400,
    drumGain: 0.55,
    room: 0.9,
    damp: 0.5,
    reverb: 0.32,
    delay: 0,
    duck: 0.18,
    drums: [D_SPARSE],
    basses: ['sub'],
    arps: [A_SPARSE],
    humanizeMs: 8,
    backbeat: 'none',
    fill: 'tom',
    drumBars: 0,
    bassEvery: 2,
    chordBars: 4,
    padMode: 'swell',
    padVoicing: 'wide',
    padOctave: -12,
    arpShape: 'off',
    arpOctave: 12,
    // 大七 + 九度叠在低八度的宽和声上，五音进低音：低音线与根音脱开，听着像斜线和弦
    harmony: { colors: [11, 14], rotation: 2, bassNote: 'fifth' },
    hook: [
      [0, 0, 3],
      [4, 2, 2],
      [7, 3, 2],
      [10, 4, 5]
    ],
    hookVoice: 'bell',
    hookGain: 0.42,
    hookOctave: 12
  },
  // 温暖（访谈 / 生活流）：风琴长音、马林巴 8 分跳进、刷子鼓、级进贝斯
  warm: {
    arpVoice: 'mallet',
    padVoice: 'organ',
    padCutoff: 1400,
    padAttack: 0.6,
    bassCutoff: 500,
    drumGain: 0.7,
    room: 0.82,
    damp: 0.55,
    reverb: 0.2,
    delay: 0.12,
    duck: 0.3,
    drums: [D_BRUSH, D_HALF],
    basses: ['walk'],
    arps: [A_FLOW],
    humanizeMs: 10,
    backbeat: 'rim',
    fill: 'snare',
    drumBars: 0,
    bassEvery: 1,
    chordBars: 2,
    padMode: 'sustain',
    padVoicing: 'add9',
    padOctave: 0,
    arpShape: 'zigzag',
    arpOctave: 0,
    // 二度替三音（sus2）+ 六度：没有明暗、没有解决感，访谈铺底最不容易抢话
    harmony: { third: 'sus2', colors: [9], rotation: 1 },
    hook: [
      [2, 1, 2],
      [4, 3, 2],
      [6, 2, 3]
    ],
    hookVoice: 'mallet',
    hookGain: 0.45,
    hookOctave: 12
  },
  // 紧绷（悬疑 / 冲突）：每拍短和弦脉冲、下行 FM keys、滑音贝斯、不过门
  tense: {
    arpVoice: 'keys',
    padVoice: 'pad',
    padWave: 'saw',
    padCutoff: 900,
    padAttack: 0.9,
    bassCutoff: 320,
    drumGain: 0.8,
    room: 0.86,
    damp: 0.6,
    reverb: 0.22,
    delay: 0.08,
    duck: 0.45,
    drums: [D_DRIVE, D_SPARSE],
    basses: ['glide'],
    arps: [A_FAST],
    humanizeMs: 3,
    backbeat: 'snare',
    fill: 'none',
    drumBars: 0,
    bassEvery: 1,
    chordBars: 1,
    padMode: 'pulse',
    padVoicing: 'open5',
    padOctave: 0,
    arpShape: 'down',
    arpOctave: 0,
    // 降九是最刺的一颗音，低音改落三音：低音与和弦根音错开三度，全程悬着不解决
    harmony: { colors: [13], bassNote: 'third' }
  },
  // 解说铺底：不要律动、不要琶音，只有高频薄和声的长呼吸、每 4 小节一次心跳
  ambient: {
    arpVoice: 'bell',
    padVoice: 'pad',
    padWave: 'tri',
    padCutoff: 1100,
    padAttack: 1.4,
    bassCutoff: 300,
    drumGain: 0.38,
    room: 0.92,
    damp: 0.45,
    reverb: 0.38,
    delay: 0.22,
    duck: 0.1,
    drums: [D_NONE],
    basses: ['sub'],
    arps: [A_SPARSE],
    humanizeMs: 16,
    backbeat: 'none',
    fill: 'none',
    drumBars: 0,
    bassEvery: 4,
    chordBars: 4,
    padMode: 'swell',
    padVoicing: 'wide',
    padOctave: 12,
    arpShape: 'off',
    arpOctave: 12,
    // 全曲一个持续低音（pedal）+ sus2 九度高悬：和声在上面漂，没有落地的重心
    harmony: { third: 'sus2', colors: [14], rotation: 2, bassNote: 'pedal' },
    hook: [
      [2, 1, 6],
      [9, 3, 6]
    ],
    hookVoice: 'bell',
    hookGain: 0.3,
    hookOctave: 12,
    bed: 'drone'
  },
  // 低保真：boom-bap、反拍短和弦、黑胶噪、懒散动机
  lofi: {
    arpVoice: 'keys',
    padVoice: 'organ',
    padCutoff: 1200,
    padAttack: 0.5,
    bassCutoff: 420,
    drumGain: 0.68,
    room: 0.74,
    damp: 0.62,
    reverb: 0.18,
    delay: 0.14,
    duck: 0.26,
    drums: [D_BOOMBAP, D_DUSTY],
    basses: ['walk'],
    arps: [A_SPARSE],
    humanizeMs: 20,
    backbeat: 'snare',
    fill: 'none',
    drumBars: 0,
    bassEvery: 1,
    chordBars: 2,
    padMode: 'stab',
    padVoicing: 'add9',
    padOctave: -12,
    arpShape: 'pedal',
    arpOctave: 0,
    // 大七 + 三音低音：爵士和声的读法，反拍短和弦落下来是「maj7 斜线」而不是干净三和弦
    harmony: { colors: [11], rotation: 1, bassNote: 'third' },
    hook: [
      [1.5, 1, 1.5],
      [3, 3, 1],
      [5, 2, 2],
      [9, 4, 3]
    ],
    hookVoice: 'keys',
    hookGain: 0.4,
    hookOctave: 12,
    bed: 'vinyl'
  },
  // 史诗：低八度纯五度大和声、tom 过门、号角式长音主题
  epic: {
    arpVoice: 'bell',
    padVoice: 'vox',
    padCutoff: 1600,
    padAttack: 1.0,
    bassCutoff: 380,
    drumGain: 0.85,
    room: 0.94,
    damp: 0.4,
    reverb: 0.34,
    delay: 0,
    duck: 0.25,
    drums: [D_ROLL, D_HEART, D_HALF],
    basses: ['sub', 'drive'],
    arps: [A_SPARSE],
    humanizeMs: 7,
    backbeat: 'clap',
    fill: 'tom',
    drumBars: 0,
    bassEvery: 1,
    chordBars: 4,
    padMode: 'sustain',
    padVoicing: 'open5',
    padOctave: -12,
    arpShape: 'pedal',
    arpOctave: 12,
    // 四度 + 八度叠在低八度的纯五度上：只有空五度与四度堆叠，没有三音，越大越空
    harmony: { colors: [5, 12] },
    hook: [
      [0, 0, 4],
      [4, 2, 4],
      [8, 3, 6]
    ],
    hookVoice: 'organ',
    hookGain: 0.35,
    hookOctave: 0
  },
  // 轻快（产品 / 教程）：反拍短和弦、弹跳马林巴、反拍贝斯
  playful: {
    arpVoice: 'mallet',
    padVoice: 'pad',
    padWave: 'square',
    padCutoff: 2200,
    padAttack: 0.3,
    bassCutoff: 800,
    drumGain: 0.78,
    room: 0.7,
    damp: 0.35,
    reverb: 0.12,
    delay: 0.2,
    duck: 0.32,
    drums: [D_SKIP, D_BOUNCY],
    basses: ['offbeat'],
    arps: [A_FLOW, A_SPARSE],
    humanizeMs: 4,
    backbeat: 'clap',
    fill: 'snare',
    drumBars: 0,
    bassEvery: 1,
    chordBars: 2,
    padMode: 'stab',
    padVoicing: 'triad',
    padOctave: 12,
    arpShape: 'zigzag',
    arpOctave: 12,
    // 四度替三音（sus4）+ 六度、五音进低音：轻快但不甜，没有大三度的「广告味」
    harmony: { third: 'sus4', colors: [9], bassNote: 'fifth' },
    hook: [
      [0, 0, 0.5],
      [1, 2, 0.5],
      [2, 4, 1],
      [6, 1, 0.5],
      [7, 3, 1.5]
    ],
    hookVoice: 'pluck',
    hookGain: 0.5,
    hookOctave: 12
  }
}

/** mulberry32：本地确定性随机（变体选择 / fill 概率），seed 驱动 */
function mulberry32(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let x = Math.imul(s ^ (s >>> 15), 1 | s)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** drums 已解析确定的一段（normalize 之后的形状：编排代码不再处理可选值） */
export type NormalizedSection = MusicSection & { drums: DrumLayer }

/**
 * 段表规范化：裁到 [0, bars)，每小节找生效段（atBar 排序，缺省段补 0）。
 * drums 缺省 = 沿用上一段（首段缺省 kick-snare 保兼容）——「想收静才显式写 off」，
 * 避免少传一个字段整段静默变重（2026-11-08 幼儿园实战教训）。
 */
function normalizeSections(sections: MusicSection[], bars: number): NormalizedSection[] {
  const sorted = [...sections].sort((a, b) => a.atBar - b.atBar).filter((s) => s.atBar < bars)
  if (sorted.length === 0 || sorted[0].atBar > 0)
    sorted.unshift({
      atBar: 0,
      drums: 'kick-snare',
      bass: 'on',
      pad: 'on',
      arp: 'off',
      gapBefore: false
    })
  let last: DrumLayer = 'kick-snare'
  return sorted.map((s) => {
    const drums = s.drums ?? last
    last = drums
    return { ...s, drums }
  })
}

const steps = (pattern: string): number[] => {
  const out: number[] = []
  for (let i = 0; i < pattern.length; i++) if (pattern[i] === 'x') out.push(i * 0.25)
  return out
}

/**
 * 和弦音取音：deg 可以超过和弦音数，多出的部分自动升八度。
 * 这条规则让「动机 / 琶音」能写到 4、5 度而不必自己算八度。
 */
function chordDegree(tones: number[], deg: number): number {
  const n = tones.length
  const oct = Math.floor(deg / n) * 12
  return tones[((deg % n) + n) % n] + oct
}

/** 一组和弦音读出来的结果：和声层与贝斯层各取所需 */
export interface HarmonyReading {
  /** 和弦音（三音可能已被改写、已加色彩音、已转位），pad / 琶音 / 主题共用 */
  tones: number[]
  /** 贝斯落音（低音区，已按 bassNote 改写） */
  bassRoot: number
  /** 和弦根音的音高（与 tones 同一音区）：pad 排列要按它判三音 */
  rootPitch: number
}

/** 音级差（0-11），负数会绕回来 */
const pitchClass = (a: number, b: number): number => (((a - b) % 12) + 12) % 12

/**
 * 三音在 tones 里的下标。纯五度和弦（open5 那种原始数据）没有三音，返回 -1。
 * 注意 progression 里的 tones 不保证 tone[0] 是根音（C 的 [55,60,64] 是 G 在低），
 * 所以判定必须按与根音的音级差来，不能按位置。
 */
function thirdIndex(tones: number[], rootPitch: number): number {
  for (let i = 0; i < tones.length; i++) {
    const pc = pitchClass(tones[i], rootPitch)
    if (pc === 3 || pc === 4) return i
  }
  return -1
}

/** 把最低音反复抬一个八度：转位就是这个动作 */
function rotateUp(notes: number[], times: number): number[] {
  const out = [...notes].sort((a, b) => a - b)
  for (let k = 0; k < times; k++) {
    const low = out.shift()
    if (low === undefined) break
    out.push(low + 12)
    out.sort((a, b) => a - b)
  }
  return out
}

/**
 * 按风格的和声语言读一个和弦：改写三音、叠色彩音、转位，并给出贝斯落音。
 *
 * 三件事都只作用于「这一个和弦怎么响」，不改变和弦级数的推进顺序，
 * 所以分段续接（continueFrom 的 barIndex）仍然按原来的网格走。
 */
export function readChord(
  chord: { root: number; tones: number[] },
  h: Harmony,
  pedalRoot: number
): HarmonyReading {
  const rootPitch = chord.root + 12
  const tones = [...chord.tones]
  const third = h.third ?? 'none'
  if (third !== 'none') {
    const i = thirdIndex(tones, rootPitch)
    // 四度替三音（sus4）明暗不定、二度替三音（sus2）柔和无向；找不到三音就原样留着
    if (i >= 0) tones[i] = rootPitch + (third === 'sus4' ? 5 : 2)
  }
  for (const c of h.colors ?? []) {
    const n = rootPitch + c
    // 同一音级已经有了就不叠（sus 改写后可能正好撞上四度）
    if (!tones.some((t) => pitchClass(t, n) === 0)) tones.push(n)
  }

  // 贝斯的三音用**改写前**的音级：改写是给和声层的色彩，低音该落在真正的三音上
  const thirdForBass = thirdIndex(chord.tones, rootPitch)
  let bassRoot: number
  switch (h.bassNote ?? 'root') {
    case 'fifth':
      bassRoot = chord.root + 7
      break
    case 'third':
      bassRoot = chord.root + (thirdForBass >= 0 ? chord.tones[thirdForBass] - rootPitch : 4)
      break
    case 'octave':
      bassRoot = chord.root + 12
      break
    case 'pedal':
      bassRoot = pedalRoot
      break
    default:
      bassRoot = chord.root
  }

  return { tones: rotateUp(tones, h.rotation ?? 0), bassRoot, rootPitch }
}

/**
 * 和弦排列：同一个和弦，排列不同就是不同的和声色彩。
 *
 * 2026-11-15 第二次改造：排列必须基于**全部**和弦音。上一版 open5 写死 `[t0, t0+7, t0+12]`、
 * wide 写死 `[t0-12, t1, t2, t2+12]`，和声层新加的色彩音（降九、大七、九度）全被挡在排列外，
 * 于是「加了色彩音却听不到」——和声层白改。
 */
function padNotes(
  tones: number[],
  voicing: PadVoicing,
  octave: number,
  rootPitch: number
): number[] {
  const t = [...tones].sort((a, b) => a - b)
  let notes: number[]
  switch (voicing) {
    case 'open5': {
      // 去掉三音（明暗），但根音、五度与和声层加上来的色彩音都留着
      const keep = t.filter((n) => {
        const pc = pitchClass(n, rootPitch)
        return pc !== 3 && pc !== 4
      })
      notes = [...keep, (keep[0] ?? t[0]) + 12]
      break
    }
    case 'add9': {
      // 三和弦 + 九度；和声层已经给了九度（sus2 或 colors 14）就不重复
      const has9 = t.some((n) => pitchClass(n, rootPitch) === 2)
      notes = [...t, ...(has9 ? [] : [rootPitch + 14])]
      break
    }
    case 'wide':
      // 跨两个八度：最低音下沉、最高音上扬，空、散，留给解说与铺底
      notes = [t[0] - 12, ...t, t[t.length - 1] + 12]
      break
    default:
      notes = [...t]
  }
  return notes.map((n) => n + octave)
}

/**
 * 琶音轮廓：节奏型给的是「第几个音」，走向决定这条线是往上爬、往下掉、
 * 踏着根音跳，还是每隔一个音跳八度。同一个节奏型听感完全不同就在这儿。
 */
function arpNote(tones: number[], deg: number, i: number, shape: ArpShape): number {
  const n = tones.length
  switch (shape) {
    case 'down': {
      const rev = n - 1 - (deg % n) + Math.floor(deg / n) * n
      return chordDegree(tones, rev)
    }
    case 'pedal': {
      if (i % 2 === 0) return tones[0]
      const idx = 1 + (Math.floor(i / 2) % Math.max(1, n - 1))
      return tones[idx]
    }
    case 'zigzag':
      return chordDegree(tones, deg) + (i % 2 ? 12 : 0)
    default:
      return chordDegree(tones, deg)
  }
}

/** 一次发声：bus 决定走哪条母线，voice 决定用哪个声部 */
export type BgmVoice =
  | 'kick'
  | 'snare'
  | 'clap'
  | 'rim'
  | 'hat'
  | 'crash'
  | 'tom'
  | 'bass'
  | 'sub'
  | 'pad'
  | 'vox'
  | 'organ'
  | 'keys'
  | 'bell'
  | 'mallet'
  | 'pluck'
  | 'lead'
  | 'drone'
  | 'ambience'

export type BgmLayer =
  'kick' | 'hat' | 'backbeat' | 'fill' | 'bass' | 'pad' | 'arp' | 'hook' | 'bed'

export interface BgmEvent {
  /** 秒。带 swing 的事件按拍位重算，这里的值只作为缺省 */
  t: number
  bus: 'drums' | 'bass' | 'music' | 'bed'
  voice: BgmVoice
  /** 单音给 midi 数，和弦给数组 */
  notes: number | number[]
  dur?: number
  gain?: number
  pan?: number
  opts?: Record<string, unknown>
  /** 属于哪一层：drums 按 voice 细分，music 里的 pad / arp / hook 靠这里区分 */
  layer?: BgmLayer
  /** swing 只认拍位（引擎的 swing 输入是拍数，返回秒） */
  swing?: { beat: number; amount: number; grid: number }
  humanizeMs?: number
  humanizeSeed?: number
}

export interface BgmPlan {
  style: BgmStyle
  bpm: number
  bars: number
  beatSec: number
  barSec: number
  dur: number
  appliedSections: NormalizedSection[]
  events: BgmEvent[]
  /** kick 落点（侧链用） */
  kicks: number[]
}

/**
 * 事件属于哪一层。drums 按声部细分（kick / hat / 军鼓位），
 * music 母线里 pad / arp / hook 共用声部名，只能靠 layer 标记区分。
 */
export function eventLayer(e: BgmEvent): BgmLayer {
  if (e.layer) return e.layer
  if (e.bus === 'drums') {
    if (e.voice === 'kick') return 'kick'
    if (e.voice === 'hat') return 'hat'
    if (e.voice === 'snare' || e.voice === 'clap' || e.voice === 'rim') return 'backbeat'
    return 'fill'
  }
  if (e.bus === 'bass') return 'bass'
  if (e.bus === 'bed') return 'bed'
  return 'arp'
}

/**
 * 编排（纯函数，不加载引擎）：把 spec 变成一张「谁在第几秒发什么声」的表。
 *
 * 拆成独立一步是为了能对**结构**下断言：以前只能比较两段 wav 的字节，
 * 八个风格音色一换字节差异就过半，测试全绿而人耳一听还是同一首。
 * 现在可以直接比落点表（哪一层、第几拍响了几次）。
 */
export function planBgm(spec: MusicSpec): BgmPlan {
  const { bpm, bars, seed } = spec
  const beatSec = 60 / bpm
  const barSec = beatSec * 4
  const dur = bars * barSec + 1.5
  const style = STYLE_PRESETS[spec.style ?? 'uplift']
  const chords = MUSIC_PROGRESSIONS[spec.progression].chords
  // 分段拼接：从全局第几格起铺和弦（上一段返回的 nextBarIndex），不传 = 从 0 起
  const gridStart = spec.continueFrom?.barIndex ?? 0
  const rand = mulberry32(seed * 2654435761 + 11)
  const events: BgmEvent[] = []
  const kicks: number[] = []

  // seed 在**本风格自己的池**里挑织体（跨风格不共享：选 ambient 就听不到 16 分踩镲）
  const drumPattern = style.drums[seed % style.drums.length]
  const bassVariant: BassVariant = style.basses[Math.floor(seed / 3) % style.basses.length]
  const arpPattern = style.arps[Math.floor(seed / 7) % style.arps.length]
  const kickTone = 44 + (seed % 7)
  const snareSeed = 11 + (seed % 5)
  const arpSeedBase = seed + 101

  const appliedSections = normalizeSections(spec.sections, bars)
  const sectionAt = (bar: number): MusicSection => {
    let cur = appliedSections[0]
    for (const s of appliedSections) if (bar >= s.atBar) cur = s
    return cur
  }
  /** 段交界呼吸：下一段 gapBefore 时，本段末尾半拍不排律动 */
  const inGap = (t: number): boolean => {
    for (let i = 1; i < appliedSections.length; i++) {
      const s = appliedSections[i]
      if (!s.gapBefore) continue
      const start = s.atBar * barSec
      if (t >= start - beatSec / 2 && t < start) return true
    }
    return false
  }

  // 底层质感：只补温度，不进旋律。lofi 的黑胶噪、ambient 的低频 drone
  if (style.bed === 'vinyl' || style.bed === 'tape') {
    events.push({
      t: 0,
      bus: 'bed',
      voice: 'ambience',
      notes: 0,
      dur,
      gain: 0.1,
      opts: { kind: style.bed, amount: 0.7, seed: seed + 5 }
    })
  } else if (style.bed === 'drone') {
    events.push({
      t: 0,
      bus: 'bed',
      voice: 'drone',
      notes: 0,
      dur,
      gain: 0.16,
      opts: { root: chords[0].root - 12, seed: seed + 5 }
    })
  }

  /** pad 的三种音色走各自的声部与参数；多出来的参数（attack / release）按模式覆盖 */
  const padEvent = (
    t: number,
    notes: number[],
    d: number,
    gain: number,
    extra: Record<string, unknown>
  ): BgmEvent => {
    if (style.padVoice === 'vox')
      return {
        t,
        bus: 'music',
        layer: 'pad',
        voice: 'vox',
        notes,
        dur: d,
        gain,
        opts: { vowel: 'o', attack: 0.6, seed: seed + 21, ...extra }
      }
    if (style.padVoice === 'organ')
      return {
        t,
        bus: 'music',
        layer: 'pad',
        voice: 'organ',
        notes,
        dur: d,
        gain,
        opts: { drawbars: '645300200', leslie: 0.25, seed: seed + 21, ...extra }
      }
    return {
      t,
      bus: 'music',
      layer: 'pad',
      voice: 'pad',
      notes,
      dur: d,
      gain,
      opts: {
        wave: style.padWave,
        cutoff: style.padCutoff,
        attack: style.padAttack,
        seed: seed + 21,
        ...extra
      }
    }
  }

  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionAt(bar)
    const t0 = bar * barSec
    // 和弦每两小节换一格（与小引擎网格一致，卡点文档的口径不变）；continueFrom 把本段接到全局网格上
    // 和声节奏按风格分家：gridStart 是 2 小节一格，先换回小节数再按 chordBars 取和弦
    const absBar = bar + gridStart * 2
    const chord = chords[Math.floor(absBar / style.chordBars) % chords.length]
    // 和声语言：只改「这个和弦怎么响」（三音、色彩音、转位、低音），不改级数的推进顺序
    const harmony = readChord(chord, style.harmony, chords[0].root)
    const chordDur = barSec * style.chordBars
    const isChordHead = absBar % style.chordBars === 0
    // 有些风格本来就没有鼓组（ambient）：段表写 kick 也不该强行塞四分底鼓
    const patternSilent = !drumPattern.kick.includes('x') && !drumPattern.snare.includes('x')
    const drumsOn =
      !patternSilent && sec.drums !== 'off' && (style.drumBars === 0 || bar % 4 < style.drumBars)

    // ── 鼓 ──
    if (drumsOn) {
      const kickSteps = sec.drums === 'kick' ? [0, 1, 2, 3] : steps(drumPattern.kick)
      for (const k of kickSteps) {
        const t = t0 + k * beatSec
        if (inGap(t)) continue
        events.push({ t, bus: 'drums', voice: 'kick', notes: 0, opts: { tone: kickTone } })
        kicks.push(t)
      }
      if (sec.drums !== 'kick' && style.backbeat !== 'none') {
        for (const k of steps(drumPattern.snare)) {
          const t = t0 + k * beatSec
          if (inGap(t)) continue
          if (style.backbeat === 'clap')
            events.push({
              t,
              bus: 'drums',
              voice: 'clap',
              notes: 0,
              gain: 0.72,
              opts: { seed: 5 + bar }
            })
          else if (style.backbeat === 'rim')
            events.push({
              t,
              bus: 'drums',
              voice: 'rim',
              notes: 0,
              gain: 0.8,
              opts: { seed: snareSeed }
            })
          else
            events.push({
              t,
              bus: 'drums',
              voice: 'snare',
              notes: 0,
              gain: 0.8,
              opts: { seed: snareSeed }
            })
        }
      }
      if (sec.drums === 'full' && drumPattern.hat !== 'off') {
        const pattern = drumPattern.hat === 'sixteenth' ? 'xxxxxxxxxxxxxxxx' : 'x.x.x.x.x.x.x.x.'
        const swung = drumPattern.hat === 'swung'
        for (const k of steps(pattern)) {
          const beat = bar * 4 + k * 0.25
          if (inGap(t0 + k * beatSec)) continue
          events.push({
            t: t0 + k * beatSec,
            bus: 'drums',
            voice: 'hat',
            notes: 0,
            gain: 0.5,
            pan: 0.15,
            opts: { tone: 0.95 },
            ...(swung ? { swing: { beat, amount: 1 / 3, grid: 0.5 } } : {})
          })
        }
        // 每四小节末一枚开镲
        if (bar % 4 === 3 && !inGap(t0 + 3.5 * beatSec))
          events.push({
            t: t0 + 3.5 * beatSec,
            bus: 'drums',
            voice: 'hat',
            notes: 0,
            gain: 0.4,
            opts: { open: true }
          })
      }
      // 过门：每 8 小节末（概率 0.6，seed 驱动）。军鼓滚 / tom 溜，两种风格两种手
      if (bar % 8 === 7 && sec.drums !== 'kick' && style.fill !== 'none' && rand() < 0.6) {
        const toms = [45, 48, 52, 55]
        for (let i = 0; i < 4; i++) {
          const t = t0 + (3 + i * 0.25) * beatSec
          if (inGap(t)) continue
          if (style.fill === 'tom')
            events.push({
              t,
              bus: 'drums',
              layer: 'fill',
              voice: 'tom',
              notes: toms[i],
              gain: 0.35 + i * 0.15,
              opts: { decay: 0.3 }
            })
          else
            events.push({
              t,
              bus: 'drums',
              layer: 'fill',
              voice: 'snare',
              notes: 0,
              gain: 0.35 + i * 0.15,
              opts: { seed: snareSeed + i }
            })
        }
      }
      // 段头（非第一段）一枚 crash
      if (bar > 0 && isChordHead && appliedSections.some((s) => s.atBar === bar))
        events.push({
          t: t0,
          bus: 'drums',
          layer: 'fill',
          voice: 'crash',
          notes: 0,
          gain: 0.3,
          opts: { seed: snareSeed + 3 }
        })
    }

    // ── 贝斯 ──
    if (sec.bass === 'on' && bar % style.bassEvery === 0) {
      const hit = (b: number, d: number, o: Record<string, unknown> = {}, iv = 0): void => {
        const t = t0 + b * beatSec
        if (inGap(t)) return
        if (bassVariant === 'sub') {
          events.push({ t, bus: 'bass', voice: 'sub', notes: harmony.bassRoot + iv, dur: d + 0.15 })
          return
        }
        events.push({
          t,
          bus: 'bass',
          voice: 'bass',
          notes: harmony.bassRoot + iv,
          dur: d,
          opts: { cutoff: style.bassCutoff, ...o }
        })
      }
      if (bassVariant === 'sub') hit(0, barSec * style.bassEvery * 0.95)
      else if (bassVariant === 'glide') {
        hit(0.5, 0.7 * beatSec, { glideFrom: harmony.bassRoot + 7 })
        hit(1.5, 0.7 * beatSec)
        hit(2.5, 0.7 * beatSec, { glideFrom: harmony.bassRoot + 7 })
        hit(3.25, 0.6 * beatSec)
      } else if (bassVariant === 'offbeat') {
        // 反拍短音：给轻快风格腾出正拍的鼓
        for (const b of [0.5, 1.5, 2.5, 3.5]) hit(b, 0.34 * beatSec, {}, b === 2.5 ? 7 : 0)
      } else if (bassVariant === 'walk') {
        // 级进走动：lofi / 温暖风格里让贝斯自己有一条小旋律
        hit(0, 0.42 * beatSec, {}, 0)
        hit(1, 0.42 * beatSec, { glideFrom: harmony.bassRoot }, 7)
        hit(2, 0.42 * beatSec, {}, 12)
        hit(3, 0.42 * beatSec, { glideFrom: harmony.bassRoot + 12 }, 7)
      } else {
        hit(0, 1.6 * beatSec)
        hit(2.5, 0.9 * beatSec)
        hit(3.5, 0.4 * beatSec, { glideFrom: harmony.bassRoot + 12 })
      }
    }

    // ── pad ──：节奏行为按风格分家（长音 / 反拍短和弦 / 每拍脉冲 / 渐入）
    if (sec.pad === 'on' && style.padMode !== 'none') {
      const notes = padNotes(harmony.tones, style.padVoicing, style.padOctave, harmony.rootPitch)
      switch (style.padMode) {
        case 'sustain':
          if (isChordHead) events.push(padEvent(t0, notes, chordDur, 1, {}))
          break
        case 'swell':
          if (isChordHead)
            events.push(
              padEvent(t0, notes, chordDur + beatSec, 0.85, {
                attack: style.padAttack * 1.5,
                release: 2
              })
            )
          break
        case 'stab':
          // 反拍短和弦：lofi / 轻快的标志，正拍故意留空给鼓与贝斯
          for (const b of [0.5, 1.5, 2.5, 3.5]) {
            const t = t0 + b * beatSec
            if (inGap(t)) continue
            events.push(padEvent(t, notes, beatSec * 0.3, 0.5, { attack: 0.004, release: 0.12 }))
          }
          break
        case 'pulse':
          // 每拍脉冲：紧绷风格的「滴答」，像节拍器压在底下
          for (const b of [0, 1, 2, 3]) {
            const t = t0 + b * beatSec
            if (inGap(t)) continue
            events.push(padEvent(t, notes, beatSec * 0.35, 0.42, { attack: 0.004, release: 0.1 }))
          }
          break
      }
    }

    // ── 琶音 ──（轮廓按风格：上行 / 下行 / 踏音 / 跳八度 / 不用）
    if (sec.arp !== 'off' && style.arpShape !== 'off') {
      const oct = (sec.arp === 'high' ? 12 : 0) + style.arpOctave
      const gain = sec.arp === 'high' ? 0.5 : 0.65
      arpPattern.forEach(([b, deg], i) => {
        const raw = t0 + b * beatSec
        if (inGap(raw)) return
        const note = arpNote(harmony.tones, deg, i, style.arpShape) + oct
        const hitSeed = arpSeedBase + i * 7 + bar
        const human = { humanizeMs: style.humanizeMs, humanizeSeed: arpSeedBase + i }
        switch (style.arpVoice) {
          case 'bell':
            events.push({
              t: raw,
              bus: 'music',
              voice: 'bell',
              notes: note,
              dur: 1.2,
              gain,
              opts: { seed: hitSeed },
              ...human
            })
            break
          case 'mallet':
            events.push({
              t: raw,
              bus: 'music',
              voice: 'mallet',
              notes: note,
              dur: 0.8,
              gain,
              opts: { material: 'marimba', bright: 0.55, seed: hitSeed },
              ...human
            })
            break
          case 'keys':
            events.push({
              t: raw,
              bus: 'music',
              voice: 'keys',
              notes: note,
              dur: 0.9,
              gain,
              opts: { index: 2, seed: hitSeed },
              ...human
            })
            break
          default:
            events.push({
              t: raw,
              bus: 'music',
              voice: 'pluck',
              notes: note,
              dur: 0.35,
              gain,
              opts: { bright: 0.6, seed: hitSeed },
              ...human
            })
        }
      })
    }

    // ── 主题（只有带 hook 的风格有）──：4 小节一循环，跟着和弦走
    if (style.hook && style.hookVoice && sec.pad === 'on') {
      const cycleBeat = (bar % 4) * 4
      for (const [b, deg, len] of style.hook) {
        if (b < cycleBeat || b >= cycleBeat + 4) continue
        const raw = t0 + (b - cycleBeat) * beatSec
        if (inGap(raw)) continue
        const note = chordDegree(harmony.tones, deg) + (style.hookOctave ?? 0)
        events.push({
          t: raw,
          bus: 'music',
          layer: 'hook',
          voice: style.hookVoice,
          notes: note,
          dur: len * beatSec,
          gain: style.hookGain ?? 0.45,
          opts: { seed: seed + 61 + Math.round(b * 3) }
        })
      }
    }
  }

  // 落点的层标记补齐：调用方（测试 / 体检脚本）不必自己再猜
  for (const e of events) e.layer = eventLayer(e)

  return {
    style: spec.style ?? 'uplift',
    bpm,
    bars,
    beatSec,
    barSec,
    dur,
    appliedSections,
    events,
    kicks
  }
}

export interface BgmRender {
  L: Float32Array
  R: Float32Array
  lufs: number
  bpm: number
  bars: number
  beatSec: number
  barSec: number
  durationSec: number
  appliedSections: NormalizedSection[]
  /** 全局和弦格（每两小节一格）：本段占用的起止格 + 下一段该接的格（分段拼接用） */
  chordGrid: { startBarIndex: number; endBarIndex: number; nextBarIndex: number }
}

/** 事件 → 引擎声部。签名不一致（单音 / 和弦 / 打击乐无音高）在这里收口 */
function voiceSound(S: BigSession, e: BgmEvent): BigSound {
  const o = e.opts ?? {}
  const one = typeof e.notes === 'number' ? e.notes : e.notes[0]
  const many = typeof e.notes === 'number' ? [e.notes] : e.notes
  switch (e.voice) {
    case 'kick':
      return S.kick(o)
    case 'snare':
      return S.snare(o)
    case 'clap':
      return S.clap(o)
    case 'rim':
      return S.rim(o)
    case 'hat':
      return S.hat(o)
    case 'crash':
      return S.crash(o)
    case 'tom':
      return S.tom(one, o)
    case 'bass':
      return S.bass(one, e.dur ?? 0.5, o)
    case 'sub':
      return S.sub(one, e.dur ?? 1, o)
    case 'pad':
      return S.pad(many, e.dur ?? 2, o)
    case 'vox':
      return S.vox(many, e.dur ?? 2, o)
    case 'organ':
      return S.organ(many, e.dur ?? 2, o)
    case 'keys':
      return S.keys(many, e.dur ?? 1, o)
    case 'bell':
      return S.bell(one, e.dur, o)
    case 'mallet':
      return S.mallet(one, e.dur, o)
    case 'pluck':
      return S.pluck(one, e.dur ?? 0.4, o)
    case 'lead':
      return S.lead(one, e.dur ?? 1, o)
    case 'drone':
      return S.drone(e.dur, o)
    case 'ambience':
      return S.ambience(e.dur ?? 4, o)
  }
}

/** spec → 编排 → 大引擎 session 混音（目标响度 −14 LUFS，与技能 audio.mjs 缺省一致） */
export function buildBgm(engine: BigEngine, spec: MusicSpec): BgmRender {
  const plan = planBgm(spec)
  const style = STYLE_PRESETS[spec.style ?? 'uplift']
  const { bpm, bars, beatSec, dur } = plan
  const S = engine.session({ dur })
  S.tempo(bpm)
  S.space({ room: style.room, damp: style.damp })

  const buses: Record<BgmEvent['bus'], BigBus> = {
    drums: S.bus('drums', { gain: style.drumGain, highpass: 30 }),
    bass: S.bus('bass', { gain: 0.72 }),
    music: S.bus('music', {
      gain: 0.55,
      reverb: style.reverb,
      delay: style.delay,
      delayTime: beatSec * 0.75,
      duck: style.duck,
      duckRelease: 0.18
    }),
    bed: S.bus('bed', { gain: 1, highpass: 24 })
  }

  for (const e of plan.events) {
    let t = e.t
    if (e.swing) t = S.swing(e.swing.beat, e.swing.amount, e.swing.grid)
    if (e.humanizeMs) t = S.humanize(t, e.humanizeMs, e.humanizeSeed)
    buses[e.bus].add(voiceSound(S, e), t, { gain: e.gain, pan: e.pan })
  }

  // 侧链：kick 压 music bus（抽吸感；cinematic 最浅）
  for (const t of plan.kicks.slice(0, 600)) S.duck(t, 1)

  const out = S.render({ target: -14 })
  const gridEnd = (spec.continueFrom?.barIndex ?? 0) + Math.ceil(bars / 2) - 1
  return {
    L: out.L,
    R: out.R,
    lufs: out.lufs,
    bpm,
    bars,
    beatSec,
    barSec: plan.barSec,
    durationSec: out.L.length / engine.SR,
    appliedSections: plan.appliedSections,
    chordGrid: {
      startBarIndex: spec.continueFrom?.barIndex ?? 0,
      endBarIndex: gridEnd,
      nextBarIndex: gridEnd + 1
    }
  }
}

export interface BgmWavResult {
  wav: Buffer
  bpm: number
  bars: number
  beatSec: number
  barSec: number
  firstBeatSec: number
  durationSec: number
  appliedSections: NormalizedSection[]
  progression: ProgressionId
  style: BgmStyle
  chordGrid: { startBarIndex: number; endBarIndex: number; nextBarIndex: number }
}

/** 渲染 + 24bit WAV 落临时文件 → 字节（与 importGeneratedAudioAt 的入参对齐） */
export function renderBgmWav(engine: BigEngine, spec: MusicSpec): BgmWavResult {
  const r = buildBgm(engine, spec)
  const tmp = path.join(
    os.tmpdir(),
    `takeone-bgm-${Date.now()}-${Math.floor(Math.random() * 1e6)}.wav`
  )
  try {
    engine.writeWav(tmp, r.L, r.R, 24)
    const wav = fs.readFileSync(tmp)
    return {
      wav,
      bpm: r.bpm,
      bars: r.bars,
      beatSec: r.beatSec,
      barSec: r.barSec,
      firstBeatSec: 0,
      durationSec: r.durationSec,
      appliedSections: r.appliedSections,
      progression: spec.progression,
      style: spec.style ?? 'uplift',
      chordGrid: r.chordGrid
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

// ── 音效：kind → 大引擎声部（seed 驱动变体，不再逐字节相同） ──

/**
 * 带音高的几类音效的根音池：同 kind 换 seed 换调，听感从「同一个声音反复用」
 * 变成「同一类声音的几版」。都取五声/大调内的音，避免和多轨配乐撞成小二度。
 */
const SFX_ROOTS = {
  stab: ['D4', 'E4', 'F4', 'G4', 'A4'],
  chime: ['A5', 'C6', 'D6', 'E6', 'G5'],
  metal: ['C5', 'D5', 'E5', 'G5'],
  drone: ['A1', 'C2', 'D2', 'E2', 'G1']
} as const

export interface SfxRender {
  wav: Buffer
  kind: SfxKind
  durationSec: number
  seed: number
}

export function renderSfxWav(
  engine: BigEngine,
  kind: SfxKind,
  opts: { seed?: number; durationSec?: number } = {}
): SfxRender {
  const seed = opts.seed ?? 1
  const dur = opts.durationSec
  let snd: BigSound
  switch (kind) {
    case 'whoosh':
      snd = engine.whoosh(dur ?? 0.6, {
        from: 300 + (seed % 7) * 60,
        to: 3800 + (seed % 5) * 500,
        seed
      })
      break
    case 'impact':
      snd = engine.impact({ size: Math.min(2, (dur ?? 1.6) / 1.6), seed })
      break
    case 'riser':
      snd = engine.riser(dur ?? 2, { from: 140 + (seed % 6) * 30, seed })
      break
    case 'pop':
      snd = engine.pop(84 + (seed % 5), { decay: 0.06 + (seed % 3) * 0.015 })
      break
    case 'shimmer':
      snd = engine.shimmer(dur ?? 1.5, { seed, root: 'E6' })
      break
    case 'boom':
      snd = engine.boom({ size: Math.min(2, (dur ?? 1.6) / 1.6), seed })
      break
    case 'downlifter':
      snd = engine.downlifter(dur ?? 1.5, { from: 2200 + (seed % 6) * 400, seed })
      break
    case 'click':
      snd = engine.click({ tone: 1 + (seed % 4) * 0.12, seed })
      break
    case 'tick':
      snd = engine.tick({ tone: 1 + (seed % 4) * 0.1 })
      break
    case 'blip':
      snd = engine.blip(88 + (seed % 6), dur ?? 0.07)
      break
    case 'swipe':
      snd = engine.swipe(dur ?? 0.22, { up: seed % 2 === 0, seed })
      break
    case 'glitch':
      snd = engine.glitch(dur ?? 0.25, { seed, bits: 3 + (seed % 3) })
      break
    case 'reverse':
      snd = engine.reverseCymbal(dur ?? 1.5, { seed: seed + 13 })
      break
    case 'swoosh':
      snd = engine.swoosh(dur ?? 0.5, {
        from: 500 + (seed % 6) * 90,
        to: 2200 + (seed % 5) * 350,
        seed
      })
      break
    case 'thud':
      snd = engine.thud({ size: Math.min(2, (dur ?? 0.4) / 0.32), seed })
      break
    case 'stab':
      snd = engine.stab(dur ?? 0.9, { root: SFX_ROOTS.stab[seed % SFX_ROOTS.stab.length], seed })
      break
    case 'chime':
      snd = engine.chime(dur ?? 1.2, { root: SFX_ROOTS.chime[seed % SFX_ROOTS.chime.length], seed })
      break
    case 'paper':
      snd = engine.paper(dur ?? 0.45, { seed })
      break
    case 'water':
      snd = engine.water(dur ?? 0.5, { seed })
      break
    case 'metal':
      snd = engine.metal(dur ?? 0.8, { root: SFX_ROOTS.metal[seed % SFX_ROOTS.metal.length], seed })
      break
    case 'vhs':
      snd = engine.vhs(dur ?? 0.4, { seed })
      break
    case 'drone':
      snd = engine.drone(dur ?? 3, { root: SFX_ROOTS.drone[seed % SFX_ROOTS.drone.length], seed })
      break
    case 'heartbeat':
      snd = engine.heartbeat(dur ?? 1.2, { bpm: 48 + (seed % 5) * 6, seed })
      break
    default:
      throw new Error(`unknown sfx kind ${kind}`)
  }
  const L = snd instanceof Float32Array ? snd : snd.L
  const R = snd instanceof Float32Array ? snd : snd.R
  const m = engine.master(L, R, { target: -14 })
  const tmp = path.join(
    os.tmpdir(),
    `takeone-sfx-${Date.now()}-${Math.floor(Math.random() * 1e6)}.wav`
  )
  try {
    engine.writeWav(tmp, m.L, m.R, 24)
    const wav = fs.readFileSync(tmp)
    return { wav, kind, durationSec: m.L.length / engine.SR, seed }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
