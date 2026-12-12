/**
 * 应用设置契约（userData/settings.json）。
 * 红线：settings.json 含未来 API key，绝不入库（.gitignore 已挡）；本文件只定形状与缺省。
 */
import { z } from 'zod'

/** 配音档位：silent 无 key 空跑 / edge 免费快档 / doubao 正式档 / http 自托管外置 */
export const TTS_PROVIDERS = ['silent', 'edge', 'doubao', 'http'] as const

/**
 * 配音设置。key 只住 settings.json（绝不入库、绝不回显全文）；
 * GET /settings 会摘掉 doubaoApiKey 只给 doubaoKeySet 布尔。
 */
export const ttsSettingsSchema = z.object({
  provider: z.enum(TTS_PROVIDERS).default('silent'),
  /** http 外置服务地址与可选 Authorization 头 */
  url: z.string().max(500).optional(),
  authHeader: z.string().max(500).optional(),
  /** 通用音色覆盖（各档位自己的缺省见 provider） */
  voice: z.string().max(120).optional(),
  edgeVoice: z.string().max(120).optional(),
  doubaoApiKey: z.string().max(500).optional(),
  doubaoResourceId: z.string().max(120).optional(),
  doubaoSpeaker: z.string().max(120).optional(),
  doubaoModel: z.string().max(120).optional(),
  /** 豆包语速 -50..100，0 = 原速 */
  speechRate: z.number().min(-50).max(100).optional()
})
export type TtsSettings = z.infer<typeof ttsSettingsSchema>

/** 内部 AI 档位：stub 无 key 空跑（CI 与 UI 联调用，仿 TTS silent）/ openai 兼容端点 */
export const AGENT_PROVIDERS = ['stub', 'openai'] as const

/**
 * 深度思考等级（reasoning effort）：pi 的内核档位是 off/minimal/low/medium/high/xhigh/max，
 * 但 xhigh 与 max 只有模型自报支持才算可用（`getSupportedThinkingLevels` 要看 `thinkingLevelMap`），
 * 而我们自建的是 OpenAI 兼容端点、没有目录数据可依据——所以档位只开到 high，
 * 不把会被静默 clamp 的档摆给用户看。
 */
export const AGENT_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high'] as const
export type AgentThinkingLevel = (typeof AGENT_THINKING_LEVELS)[number]

/** 中文标签单源（设置页与「测试」回音都用它，别在页面里各写一遍） */
export const AGENT_THINKING_LABELS: Record<AgentThinkingLevel, string> = {
  off: '关',
  minimal: '极简',
  low: '低',
  medium: '中',
  high: '高'
}

/**
 * 端点上报的档名可能不在我们暴露的五档里（自建网关自填），照原样显示而不是崩；
 * 缺字段 = 老帧/老配置，那一时代就是 off，报「关」不骗人。
 */
export function thinkingLabelOf(level: string | undefined): string {
  if (!level) return AGENT_THINKING_LABELS.off
  return AGENT_THINKING_LABELS[level as AgentThinkingLevel] ?? level
}

/** 每百万 token 美元计价。cacheRead = 命中上下文缓存的输入价（缺省按 input 计，不虚报折扣） */
export const agentPriceSchema = z.object({
  input: z.number().min(0).max(10000),
  output: z.number().min(0).max(10000),
  cacheRead: z.number().min(0).max(10000).optional()
})

/**
 * M18 模型库单条：凭证（baseUrl / apiKey）、能力（vision / thinking）、计价都跟模型走。
 * 旧版只有一个端点一把 Key，角色只能换模型名；现在一条 = 一个可独立测试、独立计价的模型。
 * key 仍只住 settings.json，GET /settings 只回 keySet 布尔。
 */
export const agentModelSchema = z.object({
  /** 稳定 id：角色分配表引用它，改名不会让分配失效 */
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  /** OpenAI 兼容端点根（留空 = 官方 api.openai.com/v1） */
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(500).optional(),
  /** 请求里的模型 id，如 deepseek-chat / gpt-4o-mini */
  model: z.string().max(120).optional(),
  vision: z.boolean().optional(),
  /** 该模型的缺省思考档（角色没单独选时用它；M20 起选择入口在「角色」页） */
  thinking: z.enum(AGENT_THINKING_LEVELS).optional(),
  /**
   * 上下文窗口（token）：进 pi 的 `model.contextWindow`，也是「按比例压缩」的分母。
   * 缺省 = 按 model/baseUrl 从常用模型目录里认；认不出按 128k。
   */
  contextWindow: z.number().int().min(1000).max(2_000_000).optional(),
  /**
   * 该模型支持的思考档（M20）：各厂商范围不同（有的只有开关，有的到 high）。
   * 缺省 = 目录识别结果；显式存了就以存的为准，角色页只在这个范围内给选项。
   */
  thinkingLevels: z.array(z.enum(AGENT_THINKING_LEVELS)).max(5).optional(),
  /** 识别到的系列 key（只用于展示「认成 DeepSeek 系列」，改模型 id 不会丢） */
  catalogKey: z.string().max(60).optional(),
  pricePerMTokens: agentPriceSchema.optional()
})
export type AgentModel = z.infer<typeof agentModelSchema>

/** GET /settings 回显：每把 apiKey 只给「有没有」 */
export const publicAgentModelSchema = agentModelSchema.omit({ apiKey: true }).extend({
  keySet: z.boolean()
})
export type PublicAgentModel = z.infer<typeof publicAgentModelSchema>

/** POST /settings 提交：整表替换；apiKey 留空 = 沿用旧 key，clearKey = 明确清除 */
export const agentModelPatchSchema = agentModelSchema.omit({ apiKey: true }).extend({
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional()
})
export type AgentModelPatch = z.infer<typeof agentModelPatchSchema>

/** 老配置迁移出来的那条 id；新条目由设置页自己生成 */
export const LEGACY_MODEL_ID = 'legacy'

/** 总编（主循环）在角色分配表里的 id：与 AGENT_SUB_ROLES 并列，但不是子循环 */
export const CHIEF_ROLE_ID = 'chief'
export const CHIEF_ROLE_LABEL = '总编'

/**
 * 上下文压缩（M20 可配）：pi 不做历史裁剪，工具回执每回合重发一遍（真机 163 万 token 那条账）。
 * - `ratio`：用到「该模型窗口」的百分之多少就压（1M 窗口的模型照 60k 压等于白压）；
 * - `maxTokens`：绝对上限，填了就盖过 ratio（「超过 6 万就压」最直白）；
 * - `keepRecent`：尾部原样保留几条（正在做的那几步不能被压）。
 * 三项都可缺省：全空 = 规则表 config/agent-rules.yaml 的 context_budget。
 */
export const agentCompactSchema = z.object({
  ratio: z.number().min(0.1).max(0.95).optional(),
  maxTokens: z.number().int().min(2000).max(1_000_000).optional(),
  keepRecent: z.number().int().min(2).max(60).optional()
})
export type AgentCompactSettings = z.infer<typeof agentCompactSchema>

/**
 * 内部 AI（M14 起，M18 加模型库）：治理闸 + 模型库 + 角色分配。
 * provider 由模型库推导（保存模型时自动推到 openai）：有模型就走端点，没有就是「不可用」，
 * 不再有「空跑」这层产品语义——stub 只留给 CI 与测试替身显式钉住。
 * 旧顶层 baseUrl / apiKey / model / vision / thinking / pricePerMTokens 保留为无模型库时的回退。
 */
export const agentSettingsSchema = z.object({
  /**
   * 内部 AI 档：openai 兼容端点（缺省）/ stub 空跑。
   * 产品面不再露出这个开关，也不再「没模型就假装在跑」：模型库空 = 内部 AI 不可用，
   * `status.blockedReason` 直接说原因。stub 只剩显式写进配置时生效——CI、自动化测试与本地联调用它，
   * 不配模型的人永远不会走到这里。
   */
  provider: z.enum(AGENT_PROVIDERS).default('openai'),
  /** 旧单模型端点根（模型库缺席时生效；load 时自动迁移进 models） */
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(500).optional(),
  /** 旧主循环模型 id（模型库缺席时生效） */
  model: z.string().max(120).optional(),
  /**
   * 端点能收图（视觉模型）才开：决定 see_frame 是否注册与 model.input 是否含 'image'。
   * 纯文本模型开了也白开——pi 适配层只对声明了 image 输入的模型转发工具结果里的图块。
   */
  vision: z.boolean().optional(),
  /** 旧全局思考档（模型库缺席时生效） */
  thinking: z.enum(AGENT_THINKING_LEVELS).optional(),
  /**
   * 角色×模型覆盖表：key = 角色 id，value = 模型条目 id（M18）。
   * 仍兼容 M16 的裸模型名：解析时若不是任何条目 id，就借默认条目的凭证、把它当模型名用。
   */
  roleModels: z.record(z.string(), z.string().max(120)).optional(),
  /**
   * 角色×思考档（M20）：key = 角色 id（含总编 `chief`），value = 档位。
   * 缺席 = 用该模型的缺省档（`models[].thinking`），再缺席就是 off。
   * 值会按该角色实际模型的 thinkingLevels 降档，不会把 high 发给只支持低档的端点。
   */
  roleThinking: z.record(z.string(), z.enum(AGENT_THINKING_LEVELS)).optional(),
  /** 模型库：设置页「模型」页维护，缺省 = 由旧单模型配置迁移出的一条 legacy */
  models: z.array(agentModelSchema).max(24).optional(),
  /** 总编（主循环）与未分配角色用的模型条目 id；非法或缺席 = 取第一条 */
  defaultModelId: z.string().max(64).optional(),
  /** 上下文压缩触发口径（M20）：全空 = 规则表缺省 */
  compact: agentCompactSchema.optional(),
  /** 旧全局计价表（只用于透明记账展示：费用用户承担，不做任何上限闸） */
  pricePerMTokens: agentPriceSchema.optional(),
  /**
   * 鹿溪助手会话归档天数（默认 7）：超过这个天数没聊过，下次打开或发消息时把旧会话
   * 移到 `<userData>/agent/archives/` 留痕并新开一条。0 = 永不归档。
   * 目的：太久的会话重新加载会拉低缓存命中率，不如从冷缓存重新起步。
   */
  assistantArchiveDays: z.number().int().min(0).max(365).optional()
})
export type AgentSettings = z.infer<typeof agentSettingsSchema>

/** 助手会话归档天数口径：缺席 = 7 天，0 = 不归档 */
export function assistantArchiveDaysOf(cfg: AgentSettings): number {
  const days = cfg.assistantArchiveDays
  return typeof days === 'number' && Number.isFinite(days) ? Math.min(365, Math.max(0, days)) : 7
}

/** 默认条目：defaultModelId 指向的，或列表第一条 */
export function defaultAgentModel(cfg: AgentSettings): AgentModel | undefined {
  const list = cfg.models ?? []
  if (!list.length) return undefined
  return list.find((m) => m.id === cfg.defaultModelId) ?? list[0]
}

/** 按条目 id 或模型名精确找一条；找不到不回退（调用方要能区分「旧式裸模型名」） */
export function findAgentModel(cfg: AgentSettings, ref?: string): AgentModel | undefined {
  const key = ref?.trim()
  if (!key) return undefined
  const list = cfg.models ?? []
  return list.find((m) => m.id === key) ?? list.find((m) => m.model?.trim() === key)
}

/**
 * 解析「用哪条凭证 + 用哪个模型名」，主循环（ref 空）与角色覆盖（ref = roleModels 值）共用。
 * - 有模型库：ref 是条目 id → 用那条的凭证与模型名；ref 是旧式裸名 → 借默认条目凭证、模型名用 ref。
 * - 无模型库：完全沿用旧顶层单模型配置。
 */
export function resolveModelRef(
  cfg: AgentSettings,
  ref?: string
): { entry?: AgentModel; modelName: string } {
  const key = ref?.trim() ?? ''
  const list = cfg.models ?? []
  if (!list.length) return { modelName: key || cfg.model?.trim() || '' }
  if (!key) {
    const def = defaultAgentModel(cfg)
    return { entry: def, modelName: def?.model?.trim() ?? '' }
  }
  const hit = findAgentModel(cfg, key)
  if (hit) return { entry: hit, modelName: hit.model?.trim() ?? '' }
  return { entry: defaultAgentModel(cfg), modelName: key }
}

function slugifyModelId(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return s || 'model'
}

/**
 * stub 只在不配模型时才成立：CI、自动化测试靠它空跑固定计划。
 * 一旦有模型，这一档就该是真实端点——老配置里手切过的 stub 不能把「明明配了模型」的人一直按在假跑上。
 * 纯函数、幂等；保存（routes）与加载（SettingsStore.load）都过它，盘上也就不会被写成「stub + 有模型」。
 */
export function normalizeAgentProvider(agent: AgentSettings): AgentSettings {
  if (agent.provider !== 'stub' || !agent.models?.length) return agent
  return { ...agent, provider: 'openai' }
}

/**
 * 一次性迁移（M18）：老 settings.json 没有 models，就把那一组单模型配置变成一条 legacy 条目；
 * roleModels 里写死的裸模型名也各建一条（共用老端点与 Key），分配表改存条目 id。
 * 幂等：已有 models 一律不动。纯函数，不写盘。
 */
export function migrateAgentModels(settings: AppSettings): AppSettings {
  const a = settings.agent
  if (!a || a.models !== undefined) return settings
  const legacy: AgentModel = {
    id: LEGACY_MODEL_ID,
    label: a.model?.trim() || '默认模型',
    ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}),
    ...(a.apiKey ? { apiKey: a.apiKey } : {}),
    ...(a.model ? { model: a.model } : {}),
    ...(a.vision ? { vision: a.vision } : {}),
    ...(a.thinking ? { thinking: a.thinking } : {}),
    ...(a.pricePerMTokens ? { pricePerMTokens: a.pricePerMTokens } : {})
  }
  const models: AgentModel[] = [legacy]
  const roleModels: Record<string, string> = {}
  for (const [role, name] of Object.entries(a.roleModels ?? {})) {
    const n = name?.trim()
    if (!n) continue
    const hit = models.find((m) => m.model?.trim() === n)
    if (hit) {
      roleModels[role] = hit.id
      continue
    }
    const base = `legacy-${slugifyModelId(n)}`
    let id = base
    let i = 2
    while (models.some((m) => m.id === id)) id = `${base}-${i++}`
    models.push({ ...legacy, id, label: n, model: n })
    roleModels[role] = id
  }
  return {
    ...settings,
    agent: {
      ...a,
      models,
      defaultModelId: LEGACY_MODEL_ID,
      ...(Object.keys(roleModels).length ? { roleModels } : { roleModels: undefined })
    }
  }
}

export const appSettingsSchema = z.object({
  /** 工程默认目录；缺省 = 主进程按平台算（文档/TakeOneProjects） */
  projectsDir: z.string().optional(),
  /**
   * 启动时恢复上次打开的工程（M22，设置页「启动」页）。缺省开。
   * 关掉 = 启动停在首页（最近工程列表照旧可用），适合每次都要换片子做的人。
   */
  resumeLastProject: z.boolean().optional(),
  /**
   * 上次打开的工程目录（M22）：打开/新建时写入，用户主动「回主页」退出工程时清掉。
   * 与 projectPaths 不同——那张表是「打开过的」历史（只增），这个是「当前留着的」一个。
   * 用 projectPaths[0] 顶替不行：回主页后再启动会把刚退掉的工程又拽回来。
   */
  lastProjectDir: z.string().optional(),
  /** 工程路径登记表（新→旧）：只记路径，删除条目不删目录；打开过的都会在这 */
  projectPaths: z.array(z.string()).optional(),
  /** 旧字段（M2-M9）：load 时迁移进 projectPaths */
  recentProjects: z.array(z.string()).optional(),
  /** 配音档位与凭据（M6） */
  tts: ttsSettingsSchema.optional(),
  /** 内部 AI 档位与凭据（M14） */
  agent: agentSettingsSchema.optional(),
  /** 最近落过片风格的工程（新→旧，cap 5）：create-card 注入，让 AI 定调时避重 */
  recentStyles: z
    .array(
      z.object({
        project: z.string(),
        name: z.string(),
        mood: z.string()
      })
    )
    .optional(),
  /**
   * 推荐入口激活链接（M23）：首页与设置页的推荐卡平时隐藏；
   * 主进程请求这个 URL，返回 promo.ts 契约的内容时卡片才出现。空串/缺席 = 没配。
   */
  promoSourceUrl: z.string().max(500).optional(),
  /** 用户点掉推荐卡的时刻（毫秒）：本地时区同一天内不再显示，隔天自动回来 */
  promoDismissedAt: z.number().optional()
})
export type AppSettings = z.infer<typeof appSettingsSchema>

/** GET/POST /settings 的回显契约：顶层 apiKey 与模型库里每把 apiKey 都只给「有没有」 */
export const publicSettingsSchema = z.object({
  projectsDir: z.string(),
  /** 启动恢复开关（回显给设置页「启动」页；缺省开） */
  resumeLastProject: z.boolean(),
  /** 上次打开的工程目录；空串 = 没有（开关关着、或上次是主动退出的） */
  lastProjectDir: z.string(),
  tts: ttsSettingsSchema.omit({ doubaoApiKey: true }),
  doubaoKeySet: z.boolean(),
  /** 推荐入口激活链接（空串 = 没配） */
  promoSourceUrl: z.string(),
  agent: agentSettingsSchema
    .omit({ apiKey: true, models: true })
    .extend({ models: z.array(publicAgentModelSchema).optional() }),
  agentKeySet: z.boolean()
})
export type PublicSettings = z.infer<typeof publicSettingsSchema>

/** 坏 settings.json 不掀程序：回退缺省并点名（调用方负责 console.warn） */
export function parseSettings(raw: unknown): { settings: AppSettings; errors: string[] } {
  const parsed = appSettingsSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      settings: {},
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || '(根)'}：${i.message}`)
    }
  }
  return { settings: parsed.data, errors: [] }
}

const PROJECT_PATHS_MAX = 50

/**
 * 工程目录统一口径（比较键）：Windows 下 `\` 与 `/`、盘符与整条路径大小写都指同一个目录，
 * 必须折成同一个键，否则 `C:\abc\def` 与 `C:/abc/def` 会在首页变成「两个工程」，删一个另一个打不开
 * （2026-11-12 用户实战踩到）。POSIX 严格大小写敏感、反斜杠是合法文件名字符，只折叠重复斜杠，
 * 不碰内容。纯字符串运算：shared 层零 node 依赖，主进程与测试直接用。
 */
export function projectDirKey(dir: string): string {
  const p = (dir ?? '').trim().replace(/[\\/]+$/, '')
  if (!p) return ''
  const winPath = /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') // 盘符路径 / UNC
  if (!winPath) return p.replace(/\/{2,}/g, '/')
  return p.replace(/[\\/]+/g, '/').toLowerCase()
}

/** 登记一条工程路径（新→旧，按统一口径去重，封顶 50 条）；不碰目录本身 */
export function withProjectPath(settings: AppSettings, dir: string): AppSettings {
  const key = projectDirKey(dir)
  const rest = (settings.projectPaths ?? []).filter((p) => projectDirKey(p) !== key)
  return { ...settings, projectPaths: [dir, ...rest].slice(0, PROJECT_PATHS_MAX) }
}

/** 只摘掉登记表里的这一条：目录与其中的工程原样保留 */
export function withoutProjectPath(settings: AppSettings, dir: string): AppSettings {
  const key = projectDirKey(dir)
  return {
    ...settings,
    projectPaths: (settings.projectPaths ?? []).filter((p) => projectDirKey(p) !== key)
  }
}

/**
 * 存量登记表归一（load 时跑，幂等）：同一种目录只留最早登记的那一条（表是新→旧，
 * 最早 = 用户当前还在用的写法），历史遗留的斜杠/大小写变体全部挤掉。
 */
export function normalizeProjectRegistry(settings: AppSettings): AppSettings {
  const seen = new Set<string>()
  const paths = (settings.projectPaths ?? []).filter((p) => {
    const key = projectDirKey(p)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
  return paths.length === (settings.projectPaths ?? []).length
    ? settings
    : { ...settings, projectPaths: paths }
}

/**
 * 一次性迁移：旧 recentProjects（最多 8 条）并入 projectPaths 头部去重，然后清掉旧字段。
 * load 时跑，幂等。
 */
export function migrateProjectPaths(settings: AppSettings): AppSettings {
  const old = settings.recentProjects
  if (!old || old.length === 0) return settings
  // 旧表新→旧排在登记表前面，去重封顶后清掉旧字段
  const head = old.reduce<string[]>((acc, p) => (acc.includes(p) ? acc : [...acc, p]), [])
  const paths = [...head, ...(settings.projectPaths ?? []).filter((p) => !head.includes(p))]
  return { ...settings, projectPaths: paths.slice(0, PROJECT_PATHS_MAX), recentProjects: undefined }
}

/** 启动恢复开关缺省：开。「上次在做哪条片子，打开就在哪」比「每次回首页」更像桌面应用 */
export const RESUME_LAST_PROJECT_DEFAULT = true

/** 开关的人话口径（设置页与主进程同源，别在两边各写一遍缺省） */
export function resumeLastProjectOf(settings: AppSettings): boolean {
  return settings.resumeLastProject ?? RESUME_LAST_PROJECT_DEFAULT
}

/**
 * 启动时该恢复哪个工程：开关开着且记着上次那个才给路径，否则 null。
 * 只管「要不要」，不查磁盘——目录被删/工程文件坏了由调用方 try/catch 降级成首页。
 */
export function resumeTargetOf(settings: AppSettings): string | null {
  if (!resumeLastProjectOf(settings)) return null
  return settings.lastProjectDir?.trim() || null
}
