/**
 * 片型（format）注册表：一个工程在**建立那一刻**就定死「这是一支什么片子」。
 *
 * 为什么要有这一层：片型过去是 AI 在对话里自己定的，于是同一套界面出来的片子
 * 版式、节奏、字幕、声音全一个样——不是模型不会换，是没有一个地方告诉它「这支片
 * 不属于同一类」。片型把这个判断从「模型临场发挥」改成「工程属性」：
 * 建工程时人选定、落进 project.json，之后 AI 只能在这个口径内工作。
 *
 * 落点为什么是 project.json 而不是 doc：doc 是 AI 的写入口（patch_doc），
 * project.json 不是。片型放进 project.json 就天然拿到「AI 改不了」这条保护——
 * 否则模型顺手一次 patch 就能把科普片改成营销号片。
 *
 * 三个维度互相正交，别把它们混成一个枚举：
 * - clock：谁在主宰时间（旁白词钟 / 原片时间码 / 音乐节拍）。决定 solver 用哪套排布规则。
 * - sources：画面内容从哪来（程序化画 / 模型生成 / 采集导入）。决定 agent 该找素材还是造画面。
 * - paints：渲染要用哪几族实现。决定渲染器分发与打包分块（webgl 只在需要时才加载）。
 *
 * 本文件 node-free：主进程、renderer、node:test 直吃。
 */
import { z } from 'zod'

export const FILM_FORMAT_IDS = ['explainer', 'textbook', 'promo', 'feed', 'vlog'] as const
export type FilmFormatId = (typeof FILM_FORMAT_IDS)[number]

/** 时间的主宰者。三种范式各有一种，决定 solver 的排布规则 */
export const FILM_CLOCKS = ['narration', 'source', 'music'] as const
export type FilmClock = (typeof FILM_CLOCKS)[number]

/** 画面内容来源。一个片型可以有多条来源，但第一条是主力 */
export const FILM_SOURCES = ['procedural', 'generated', 'captured'] as const
export type FilmSource = (typeof FILM_SOURCES)[number]

/** 渲染实现族。用于渲染器分发与打包分块，不是给用户看的分类 */
export const FILM_PAINTS = ['dom', 'svg', 'canvas', 'webgl', 'generated'] as const
export type FilmPaint = (typeof FILM_PAINTS)[number]

export const FILM_ENERGIES = ['calm', 'steady', 'punchy'] as const
export type FilmEnergy = (typeof FILM_ENERGIES)[number]

export interface FilmFormatSpec {
  id: FilmFormatId
  label: string
  /** 首页卡片上的单字标记（与镜型 glyph 同一套用法） */
  glyph: string
  /** 一句话：首页卡片副标题，长度受版面限制 */
  tagline: string
  /** 展开说明：用户选之前要知道「这支片会长成什么样」 */
  detail: string
  clock: FilmClock
  /** 主力来源在前：agent 按第一条决定先找素材还是先造画面 */
  sources: readonly FilmSource[]
  paints: readonly FilmPaint[]
  energy: FilmEnergy
  /** 教材专属：画面元素要能被学科校验器读懂（受力闭合 / 方程式配平 / 结构命名） */
  needsSubjectPrimitives?: boolean
  /**
   * 这个片型的硬口径：进 agent 的系统提示，也进任务卡。
   * 写法照 AGENT_ROLE_CARDS 的 doctrine——短句、命令式、可判真假，不写抒情。
   */
  doctrine: readonly string[]
}

export const FILM_FORMATS: Record<FilmFormatId, FilmFormatSpec> = {
  explainer: {
    id: 'explainer',
    label: '知识科普',
    glyph: '科',
    tagline: '把一个道理讲明白',
    detail:
      '图文并茂的解说片：概念先出现，再给图解，最后给例子。可以有 2.5D 与轻 3D，但不为炫技服务。',
    clock: 'narration',
    sources: ['procedural', 'generated'],
    paints: ['svg', 'dom', 'canvas'],
    energy: 'steady',
    doctrine: [
      '信息优先于气氛：每个镜头必须承载一个可复述的知识点，删掉没有信息量的过场',
      '术语第一次出现时必须配图解或一句定义，不能只念词',
      '图解是主体不是装饰：画面里图占的面积要大于装饰元素',
      '同一个概念只用一种图示语言，别在同一支片里换三套画风',
      '旁白说到的东西，画面里必须看得见；画面里的字不要和旁白重复'
    ]
  },
  textbook: {
    id: 'textbook',
    label: '教材动画',
    glyph: '教',
    tagline: '把知识点画准',
    detail:
      '物理、化学、生物的示意动画：受力图、分子结构、细胞器、光路。正确性高于美观，元素要能被校验。',
    clock: 'narration',
    sources: ['procedural'],
    paints: ['svg', 'canvas', 'webgl'],
    energy: 'calm',
    needsSubjectPrimitives: true,
    doctrine: [
      '正确性优先于美观：图画错了比图不好看严重得多，宁可朴素也不能错',
      '示意图的元素必须结构化（受力体/矢量/节点/化学键），不许用一张位图糊过去',
      '每个镜头只讲一个知识点，讲完必须停住让人看完再切',
      '不做艺术化夸张：不为了好看改比例、改颜色语义、加与知识点无关的装饰',
      '涉及数值或公式时，画面上的数字与旁白念的必须逐字一致'
    ]
  },
  promo: {
    id: 'promo',
    label: '产品宣传',
    glyph: '产',
    tagline: '把产品立起来',
    detail:
      '产品片、宣传片、功能介绍：真实页面截图 + 2.5D 运镜 + 必要的 3D 展示，视觉语言从产品自身设计系统生长。',
    clock: 'narration',
    sources: ['captured', 'procedural', 'generated'],
    paints: ['dom', 'svg', 'webgl'],
    energy: 'steady',
    doctrine: [
      '视觉语言必须从产品自身的设计系统生长，不能另造一套不相干的宣传片皮肤',
      '复刻真实页面必须用真实截图，不手搓 UI',
      '每个镜头只讲一个动效；关键信息落定后必须留 ≥1s 静止',
      '字体、字阶、圆角、栅格、配色一律复用产品 token，不许自创',
      '装饰性光效只在主角身上出现一次，批量元素靠运动本身入场'
    ]
  },
  feed: {
    id: 'feed',
    label: '营销号',
    glyph: '带',
    tagline: '三秒抓住人',
    detail: '信息流短视频、口播带货：强钩子开场、快切、逐词字幕、音效密集，节奏压在音乐拍子上。',
    clock: 'music',
    sources: ['captured', 'generated'],
    paints: ['dom', 'canvas'],
    energy: 'punchy',
    doctrine: [
      '前三秒必须给钩子：一个问题、一个反常识、或一个结果先摆出来',
      '1~2 秒一切，不留空镜；镜头切换优先落在音乐重拍上',
      '逐词字幕常开，关键词高亮，字幕位置避开画面主体',
      '音效密集：每次切点或强调都要有对应的声音',
      '信息密度优先，但每屏只留一句话，不能堆字'
    ]
  },
  vlog: {
    id: 'vlog',
    label: '实拍剪辑',
    glyph: '剪',
    tagline: '把拍到的串起来',
    detail:
      '旅行、日常、记录类：以原片时间码为时钟，AI 只做选段、排序、字幕、转场与声音，不生成画面。',
    clock: 'source',
    sources: ['captured'],
    paints: ['dom'],
    energy: 'steady',
    doctrine: [
      '原片时间码是唯一时钟：所有剪辑点都落在素材的真实时间上',
      '不生成画面：画面只能来自导入的素材，缺素材就如实报缺口',
      '转场服从素材：能硬切就硬切，不用转场掩盖节奏问题',
      '保留现场声与气口，配音是补充不是替代',
      '选段优先选「有事发生」的片段，不选单纯好看的'
    ]
  }
}

export const FILM_FORMAT_LIST: readonly FilmFormatSpec[] = FILM_FORMAT_IDS.map(
  (id) => FILM_FORMATS[id]
)

/** 单源 zod：project.json 的 format 字段与 HTTP 契约共用这一条 */
export const filmFormatSchema = z.enum(FILM_FORMAT_IDS)

export function isFilmFormat(value: string): value is FilmFormatId {
  return (FILM_FORMAT_IDS as readonly string[]).includes(value)
}

export function formatSpecOf(id: string): FilmFormatSpec | null {
  return isFilmFormat(id) ? FILM_FORMATS[id] : null
}

/** 时钟的人话名（UI 标签与 agent 口径共用，避免两处各写一套翻译） */
export const CLOCK_LABELS: Record<FilmClock, string> = {
  narration: '旁白主导',
  source: '原片时间码主导',
  music: '音乐节拍主导'
}

/**
 * 片型 → 给 AI 的一段口径。进 agent 系统提示的开头，也进任务卡。
 * 只写「这一型特有」的约束；通用规则（双闸、账本、时间戳口径）不在这重复。
 */
export function formatDoctrineText(id: FilmFormatId): string {
  const spec = FILM_FORMATS[id]
  return [
    `这支片的类型已经定死：${spec.label}（${spec.id}）——${spec.tagline}。`,
    spec.detail,
    `时间由${CLOCK_LABELS[spec.clock]}，画面主要靠${spec.sources
      .map((s) => ({ procedural: '程序化绘制', generated: '模型生成', captured: '导入素材' })[s])
      .join(' / ')}。`,
    '这一型的硬口径：',
    ...spec.doctrine.map((d) => `- ${d}`)
  ].join('\n')
}
