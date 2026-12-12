/**
 * 音频合成引擎的对外口径（纯数据）：规格类型 + 词表 + 和弦走向表。
 *
 * 为什么放 shared：内部 AI 的工具契约（`agent-contract.ts` 的 zod enum）和主进程引擎
 * （`src/main/audio/synth.ts`）必须吃同一份词表—— kinds 与走向表一 drift，
 * 模型按说明书填的参数就会在服务端被拒。这里零依赖（不引 zod、不引 Buffer），
 * 所以渲染层与纯 Node 脚本都能直接 import。
 */

export type DrumLayer = 'off' | 'kick' | 'kick-snare' | 'full'
export type OnOff = 'off' | 'on'
export type ArpLayer = 'off' | 'mid' | 'high'

export const SYNTH_DRUM_LAYERS = ['off', 'kick', 'kick-snare', 'full'] as const
export const SYNTH_ARP_LAYERS = ['off', 'mid', 'high'] as const
export const SYNTH_ONOFF = ['off', 'on'] as const

/**
 * 音效种类：每种是一段确定性合成（长度见引擎的 durationSec 返回值）；seed 驱动变体。
 *
 * 顺序按**画面事件**分组，不按实现：转场移动 / 落点强调 / 细节质感 / 氛围情绪。
 * 分组是有意的——AI 挑音效时脑子里是「这里发生了什么」，不是「引擎里有什么」。
 * 2026-11-15 扩容：原来 13 种里只有 impact / shimmer 被 starter 示范，实际产出几乎只用这两个，
 * 而这两个又恰恰是最容易被用错（重落点用在轻转场、高频点缀用在信息出现）的。
 */
export const SYNTH_SFX_KINDS = [
  // 转场 / 移动：画面在动，声音跟着扫
  'whoosh',
  'swoosh',
  'swipe',
  'reverse',
  'riser',
  'downlifter',
  // 落点 / 强调：一件东西「到了」
  'impact',
  'thud',
  'boom',
  'stab',
  'chime',
  'pop',
  // 细节 / 质感：贴着具体物体或材质
  'click',
  'tick',
  'blip',
  'glitch',
  'paper',
  'water',
  'metal',
  'vhs',
  // 氛围 / 情绪：不落在某一帧，铺一段时间
  'shimmer',
  'drone',
  'heartbeat'
] as const
export type SfxKind = (typeof SYNTH_SFX_KINDS)[number]

/**
 * 配乐风格：不仅改音色，也改**织体**（鼓型池、贝斯型、琶音型、和声格宽度）。
 * 2026-11-15 前只有 4 个风格且共用同一套节奏池，风格之间只差音色——几个工程的曲子听起来
 * 是同一首换了乐器。现在每个风格带自己的织体组，见 session-builder 的 STYLE_PRESETS。
 */
export const SYNTH_BGM_STYLES = [
  'uplift',
  'cinematic',
  'warm',
  'tense',
  'ambient',
  'lofi',
  'epic',
  'playful'
] as const
export type BgmStyle = (typeof SYNTH_BGM_STYLES)[number]

/**
 * 和弦走向：root = 贝斯根音（midi），tones = pad/琶音用的和弦内音。
 * 前 4 条是历史内置缺省（逐音不变，`beat-grid.ts` 说的「缺省网格 124BPM/相位 0」就是它）；
 * 后 8 条是大引擎接入后的扩容（2026-11-08：只有 4 条时几个工程的曲子听起来一样）。
 */
export const SYNTH_PROGRESSION_IDS = [
  'am-f-c-g',
  'c-g-am-f',
  'am-g-f-e',
  'f-c-g-am',
  'c-am-f-g',
  'dm-bb-f-c',
  'em-c-g-d',
  'cm-ab-eb-bb',
  'd-a-bm-g',
  'am-dm-g-em',
  'gm-eb-bb-f',
  'c-f-am-g'
] as const
export type ProgressionId = (typeof SYNTH_PROGRESSION_IDS)[number]

export interface ProgressionTable {
  label: string
  chords: { root: number; tones: number[] }[]
}

/** 表与 id 同源：Record<ProgressionId, …> 让「加了名字忘了配表」变成编译错误 */
export const MUSIC_PROGRESSIONS: Record<ProgressionId, ProgressionTable> = {
  'am-f-c-g': {
    label: '小调起手、明亮推进（Am-F-C-G）',
    chords: [
      { root: 45, tones: [57, 60, 64] },
      { root: 41, tones: [53, 57, 60] },
      { root: 48, tones: [55, 60, 64] },
      { root: 43, tones: [55, 59, 62] }
    ]
  },
  'c-g-am-f': {
    label: '大调流行四和弦、正向（C-G-Am-F）',
    chords: [
      { root: 48, tones: [55, 60, 64] },
      { root: 43, tones: [55, 59, 62] },
      { root: 45, tones: [57, 60, 64] },
      { root: 41, tones: [53, 57, 60] }
    ]
  },
  'am-g-f-e': {
    label: '安达卢西亚下行、叙事张力（Am-G-F-E）',
    chords: [
      { root: 45, tones: [57, 60, 64] },
      { root: 43, tones: [55, 59, 62] },
      { root: 41, tones: [53, 57, 60] },
      { root: 40, tones: [52, 56, 59] }
    ]
  },
  'f-c-g-am': {
    label: '大调循环、轻松铺底（F-C-G-Am）',
    chords: [
      { root: 41, tones: [53, 57, 60] },
      { root: 48, tones: [55, 60, 64] },
      { root: 43, tones: [55, 59, 62] },
      { root: 45, tones: [57, 60, 64] }
    ]
  },
  'c-am-f-g': {
    label: '大调 1564、温暖抒情（C-Am-F-G）',
    chords: [
      { root: 48, tones: [55, 60, 64] },
      { root: 45, tones: [57, 60, 64] },
      { root: 41, tones: [53, 57, 60] },
      { root: 43, tones: [55, 59, 62] }
    ]
  },
  'dm-bb-f-c': {
    label: '小调下行、庄重史诗（Dm-Bb-F-C）',
    chords: [
      { root: 38, tones: [53, 57, 62] },
      { root: 46, tones: [50, 53, 58] },
      { root: 41, tones: [53, 57, 60] },
      { root: 48, tones: [55, 60, 64] }
    ]
  },
  'em-c-g-d': {
    label: '小调到关系大调、后摇式升扬（Em-C-G-D）',
    chords: [
      { root: 40, tones: [52, 55, 59] },
      { root: 48, tones: [55, 60, 64] },
      { root: 43, tones: [55, 59, 62] },
      { root: 38, tones: [54, 57, 62] }
    ]
  },
  'cm-ab-eb-bb': {
    label: '小调循环、电影感庄重（Cm-Ab-Eb-Bb）',
    chords: [
      { root: 48, tones: [51, 55, 58] },
      { root: 44, tones: [48, 51, 56] },
      { root: 51, tones: [55, 58, 63] },
      { root: 46, tones: [50, 53, 58] }
    ]
  },
  'd-a-bm-g': {
    label: '大调四度上行、希望明亮（D-A-Bm-G）',
    chords: [
      { root: 50, tones: [54, 57, 62] },
      { root: 45, tones: [49, 52, 57] },
      { root: 47, tones: [50, 54, 59] },
      { root: 43, tones: [55, 59, 62] }
    ]
  },
  'am-dm-g-em': {
    label: '小调徘徊、忧郁内敛（Am-Dm-G-Em）',
    chords: [
      { root: 45, tones: [57, 60, 64] },
      { root: 50, tones: [53, 57, 62] },
      { root: 43, tones: [55, 59, 62] },
      { root: 40, tones: [52, 55, 59] }
    ]
  },
  'gm-eb-bb-f': {
    label: '小调四度、沉稳推进（Gm-Eb-Bb-F）',
    chords: [
      { root: 43, tones: [46, 50, 55] },
      { root: 44, tones: [48, 51, 56] },
      { root: 46, tones: [50, 53, 58] },
      { root: 41, tones: [53, 57, 60] }
    ]
  },
  'c-f-am-g': {
    label: '大调上四度、上扬收束（C-F-Am-G）',
    chords: [
      { root: 48, tones: [55, 60, 64] },
      { root: 41, tones: [53, 57, 60] },
      { root: 45, tones: [57, 60, 64] },
      { root: 43, tones: [55, 59, 62] }
    ]
  }
}

/** 一段配器。drums 可省略 = 沿用上一段（首段缺省 kick-snare，保单段场景的旧行为）；
 *  引擎层在 normalize 时把可选值解析成确定值，编排代码拿到的 drums 一定有值 */
export interface MusicSection {
  /** 从第几小节起生效（含），0 基 */
  atBar: number
  drums?: DrumLayer
  bass: OnOff
  pad: OnOff
  arp: ArpLayer
  /** 进这一段之前撤半拍律动（交界留空：鼓/贝斯/琶音停，pad 延续） */
  gapBefore: boolean
}

export interface MusicSpec {
  bpm: number
  bars: number
  progression: ProgressionId
  sections: MusicSection[]
  /** 噪声种子：同 seed 同字节 */
  seed: number
  /** 配乐风格（大引擎适配层用；小引擎回退时忽略） */
  style?: BgmStyle
  /**
   * 分段配乐拼接：从全局和弦格第几格（0 基）起铺本段和弦。
   * synth_bgm 的走向每两小节换一格——把上一段返回的 chordGrid.nextBarIndex 传进来，
   * 本段首小节的和弦就接在上一段末和弦之后（g→c 之类的终止式衔接由走向表本身保证）。
   */
  continueFrom?: { barIndex: number }
}
