/**
 * 常用模型目录：**识别用的内置表**，不是唯一真相。
 *
 * 为什么需要它：OpenAI 兼容端点的差异不在协议，而在三件事上——
 * 1. 上下文窗口（8k / 128k / 200k / 1M 差了三个数量级，压缩阈值与截断口径全靠它）；
 * 2. 思考档范围（有的只有开/关，有的分 minimal/low/medium/high，有的干脆没有）；
 * 3. 思考参数的**字段与取值**（`thinking:{type}` / `enable_thinking` / `reasoning_effort` …）。
 *    字段选择交给 pi 的 compat 自动识别（按 baseUrl 认出 deepseek / zai / qwen / openrouter…），
 *    这张表只回答「支持哪些档 + 每档在线上叫什么值」——`thinkingMap` 就是那个翻译层。
 *
 * 表里的窗口与价格是公开文档的常见口径，用于**预填**：端点自建、改名、涨价都很正常，
 * 用户在模型弹窗里改过的值永远优先（存进 settings.json 的模型条目），这里只做缺省。
 *
 * 纯数据 + 纯函数：不碰 fs、不联网、不读 env，主进程与渲染进程共用同一份。
 */
import {
  AGENT_THINKING_LEVELS,
  type AgentModel,
  type AgentSettings,
  type AgentThinkingLevel
} from './settings-schema.ts'

/** 认不出模型时的窗口：宁可保守（按 128k 算压缩），也不要按 1M 算完被端点截断 */
export const FALLBACK_CONTEXT_WINDOW = 128_000

/** 认不出模型时的思考档：全开（pi 会按端点 compat 自己 clamp，藏起来反而让人以为不支持） */
export const FALLBACK_THINKING_LEVELS: AgentThinkingLevel[] = [...AGENT_THINKING_LEVELS]

export interface ModelCatalogEntry {
  /** 稳定 key：存进模型条目的 catalogKey，改名不影响识别 */
  key: string
  /** 系列展示名（识别提示里说「认成 DeepSeek 系列」） */
  label: string
  vendor: string
  /**
   * 匹配 token（归一后按词边界比）：模型 id 或服务地址里出现即认。
   * 更长的 token 优先，所以 `gpt-4o-mini` 不会被 `gpt-4o` 抢走。
   */
  match: string[]
  /** 该系列官方/常见 OpenAI 兼容端点（留空 = 不预填，用户自己填） */
  baseUrl?: string
  contextWindow: number
  vision?: boolean
  /** 支持的 pi 思考档（顺序无关，缺 off = 这个模型关不掉思考） */
  thinkingLevels: AgentThinkingLevel[]
  /**
   * 档位 → 线上取值。只写「与档位名不同」的那些：
   * 缺省同名（low 就发 "low"），`null` = 该档不支持（pi 的 thinkingLevelMap 同款语义）。
   */
  thinkingMap?: Partial<Record<AgentThinkingLevel, string | null>>
  /** 一句话说明这家怎么发思考参数（设置页展示，避免用户以为所有厂商都一样） */
  thinkingNote?: string
  /** 每百万 token 美元；仅作预填，端点报价变了就改条目 */
  pricing?: { input: number; output: number; cacheRead?: number }
}

/**
 * 表按「越具体越前」排（识别时也另按 token 长度取最长命中，双保险）。
 * 新增一家：加一条，match 里放模型 id 里稳定出现的词根即可，别放版本号。
 */
export const MODEL_CATALOG: ModelCatalogEntry[] = [
  {
    key: 'deepseek',
    label: 'DeepSeek',
    vendor: '深度求索',
    match: ['deepseek'],
    baseUrl: 'https://api.deepseek.com/v1',
    contextWindow: 131_072,
    vision: false,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingMap: { minimal: 'low', low: 'low', medium: 'medium', high: 'high' },
    thinkingNote:
      '走 thinking:{type:"enabled"/"disabled"} 开关 + reasoning_effort（V4 起分低/中/高）；极简档并入低档',
    pricing: { input: 0.28, output: 0.42, cacheRead: 0.028 }
  },
  {
    key: 'openai-gpt-5',
    label: 'GPT-5 系列',
    vendor: 'OpenAI',
    match: ['gpt-5', 'gpt5'],
    baseUrl: 'https://api.openai.com/v1',
    contextWindow: 400_000,
    vision: true,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high'],
    thinkingNote: 'reasoning_effort: minimal / low / medium / high（off = 不发这个字段）',
    pricing: { input: 1.25, output: 10, cacheRead: 0.125 }
  },
  {
    key: 'openai-o',
    label: 'OpenAI 推理系列',
    vendor: 'OpenAI',
    match: ['o3', 'o4-mini', 'o1'],
    baseUrl: 'https://api.openai.com/v1',
    contextWindow: 200_000,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'reasoning_effort: low / medium / high；没有极简档',
    pricing: { input: 2, output: 8 }
  },
  {
    key: 'openai-gpt-4',
    label: 'GPT-4o / 4.1 系列',
    vendor: 'OpenAI',
    match: ['gpt-4o', 'gpt-4-1', 'gpt-4.1', 'gpt-4'],
    baseUrl: 'https://api.openai.com/v1',
    contextWindow: 128_000,
    vision: true,
    thinkingLevels: ['off'],
    thinkingNote: '非推理模型：只有「关」，选别的档没有意义',
    pricing: { input: 2.5, output: 10, cacheRead: 1.25 }
  },
  {
    key: 'anthropic',
    label: 'Claude',
    vendor: 'Anthropic',
    match: ['claude'],
    baseUrl: 'https://api.anthropic.com/v1',
    contextWindow: 200_000,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'thinking budget tokens（pi 按档换算预算，档名不上线）',
    pricing: { input: 3, output: 15, cacheRead: 0.3 }
  },
  {
    key: 'google',
    label: 'Gemini',
    vendor: 'Google',
    match: ['gemini'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    contextWindow: 1_048_576,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'thinkingConfig 的思考预算；窗口 1M，压缩阈值别照 128k 的抄',
    pricing: { input: 1.25, output: 10 }
  },
  {
    key: 'qwen',
    label: '通义千问 / Qwen',
    vendor: '阿里云',
    match: ['qwen', 'qwen3', 'tongyi', '通义'],
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    contextWindow: 131_072,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'enable_thinking: true/false（个别型号再带 reasoning_effort）',
    pricing: { input: 0.4, output: 1.2 }
  },
  {
    key: 'kimi',
    label: 'Kimi / Moonshot',
    vendor: '月之暗面',
    match: ['kimi', 'moonshot'],
    baseUrl: 'https://api.moonshot.cn/v1',
    contextWindow: 262_144,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'thinking 开关为主；长上下文型号窗口 256k',
    pricing: { input: 0.6, output: 2.5 }
  },
  {
    key: 'glm',
    label: 'GLM / 智谱',
    vendor: '智谱',
    match: ['glm', 'glm-4', 'zhipu', 'chatglm'],
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    contextWindow: 204_800,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote:
      'thinking:{type:"enabled"/"disabled"} + clear_thinking，部分型号带 reasoning_effort',
    pricing: { input: 0.6, output: 2.2 }
  },
  {
    key: 'doubao',
    label: '豆包 / Seed',
    vendor: '字节跳动',
    match: ['doubao', 'seed-', 'ark'],
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    contextWindow: 262_144,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'thinking:{type} 开关；推理强度按型号另配',
    pricing: { input: 0.15, output: 0.3 }
  },
  {
    key: 'grok',
    label: 'Grok',
    vendor: 'xAI',
    match: ['grok'],
    baseUrl: 'https://api.x.ai/v1',
    contextWindow: 262_144,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'reasoning_effort: low / medium / high',
    pricing: { input: 3, output: 15 }
  },
  {
    key: 'minimax',
    label: 'MiniMax',
    vendor: 'MiniMax',
    match: ['minimax', 'abab'],
    contextWindow: 204_800,
    vision: false,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'reasoning_effort（M2 起）',
    pricing: { input: 0.3, output: 1.2 }
  },
  {
    key: 'ernie',
    label: '文心 / ERNIE',
    vendor: '百度',
    match: ['ernie', '文心'],
    contextWindow: 131_072,
    vision: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    thinkingNote: 'thinking 开关为主',
    pricing: { input: 0.4, output: 1.6 }
  }
]

/** 归一：小写、分隔符统一成 `-`、去掉标点；中文原样留着（中文名靠子串匹配） */
export function normalizeModelKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s._/\\:]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 从模型 id / 展示名 / 服务地址里认出系列。多个来源拼在一起比，命中最长的 token 胜出。
 * 全都不中返回 null（调用方用 FALLBACK_* 兜底，界面明说「没认出来，按 128k / 全档」）。
 */
export function detectModelPreset(...raw: (string | undefined | null)[]): ModelCatalogEntry | null {
  const hay = raw
    .map((r) => (r ? normalizeModelKey(r) : ''))
    .filter(Boolean)
    .join(' ')
  if (!hay) return null
  let best: { entry: ModelCatalogEntry; len: number } | null = null
  for (const entry of MODEL_CATALOG) {
    for (const token of entry.match) {
      const t = normalizeModelKey(token)
      if (!t) continue
      const hit = /[\u4e00-\u9fa5]/.test(t)
        ? hay.includes(t)
        : new RegExp(`(^|-)${escapeRe(t)}(-|$)`).test(hay)
      if (hit && (!best || t.length > best.len)) best = { entry, len: t.length }
    }
  }
  return best?.entry ?? null
}

/** 这条模型支持哪些思考档：条目自己填的优先，其次识别到的系列，最后全档 */
export function thinkingLevelsOf(entry?: AgentModel): AgentThinkingLevel[] {
  const explicit = entry?.thinkingLevels?.filter((lv) => AGENT_THINKING_LEVELS.includes(lv))
  if (explicit && explicit.length) return explicit
  const preset = entry ? detectModelPreset(entry.model, entry.baseUrl) : null
  return preset?.thinkingLevels ?? FALLBACK_THINKING_LEVELS
}

/** 窗口：条目自己填的优先，其次识别到的系列，最后 128k */
export function contextWindowOf(entry?: AgentModel): number {
  if (entry?.contextWindow && entry.contextWindow >= 1000) return entry.contextWindow
  const preset = entry ? detectModelPreset(entry.model, entry.baseUrl) : null
  return preset?.contextWindow ?? FALLBACK_CONTEXT_WINDOW
}

/**
 * 把请求的档降到模型真支持的最近一档（往低找，找不到就 off）。
 * 为什么往低：往高会把「我想便宜点」悄悄变成更贵；往低最多是效果差些，账单不会翻倍。
 */
export function clampThinkingLevel(
  level: AgentThinkingLevel | undefined,
  levels: readonly AgentThinkingLevel[]
): AgentThinkingLevel {
  const want = level ?? 'off'
  if (levels.includes(want)) return want
  const from = AGENT_THINKING_LEVELS.indexOf(want)
  for (let i = from; i >= 0; i--) {
    const lv = AGENT_THINKING_LEVELS[i]
    if (levels.includes(lv)) return lv
  }
  return levels.includes('off') ? 'off' : (levels[0] ?? 'off')
}

export interface CompactBudget {
  /** 估算 token 超过它就压缩 */
  maxTokens: number
  /** 尾部原样保留的消息条数 */
  keepRecent: number
  /** 这个数从哪来的（日志与界面都要说清楚，别让人以为百分比没生效） */
  source: 'explicit' | 'ratio' | 'rule'
}

/**
 * 压缩触发预算（P6-7 + M20 可配）：
 * - 条目里填了绝对上限 → 用它（最直白，「超过 6 万 token 就压」）；
 * - 只给了比例 → 按**该模型自己的窗口**折算（128k×50% = 64k，1M×50% = 512k，
 *   这才是「按比例」的意义；拿全局 60k 套 1M 模型等于白压）；
 * - 都没配 → 规则表缺省。
 */
export function resolveCompactBudget(
  cfg: Pick<AgentSettings, 'compact'>,
  entry: AgentModel | undefined,
  fallback: { maxTokens: number; keepRecent: number },
  /** 本次请求的单次输出预算：触发阈值要给它留位，否则大输出模型永远压不到 */
  outputTokens = 0
): CompactBudget {
  const c = cfg.compact ?? {}
  const keepRecent = c.keepRecent ?? fallback.keepRecent
  if (c.maxTokens && c.maxTokens > 0) {
    return { maxTokens: Math.floor(c.maxTokens), keepRecent, source: 'explicit' }
  }
  if (c.ratio && c.ratio > 0) {
    const window = contextWindowOf(entry)
    return { maxTokens: Math.max(2000, Math.floor(window * c.ratio)), keepRecent, source: 'ratio' }
  }
  // 规则表缺省只兜「模型条目没给窗口」的旧配置；给了窗口就必须按窗口折算。
  // 真机事故：缺省 20 万 > 131k 窗口，压缩从未触发，上下文一路涨到把输出烧穿。
  const window = entry?.contextWindow && entry.contextWindow >= 1000 ? entry.contextWindow : 0
  if (!window) return { maxTokens: fallback.maxTokens, keepRecent, source: 'rule' }
  // 参照 OpenCode：留 max(单次输出, 窗口 15%/至少 16k) 的余量再触发
  const reserve = Math.max(Math.floor(window * 0.15), 16_000)
  const headroom = Math.max(outputTokens || 0, reserve)
  return {
    maxTokens: Math.max(2000, window - headroom),
    keepRecent,
    source: 'rule'
  }
}
