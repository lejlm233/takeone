/**
 * 内部 AI 规则表的形状与解析（P6-5）：`config/agent-rules.yaml` 是这些策略数据的唯一事实。
 *
 * 为什么外置：改「一条片子能写哪几个文件、单次读写多大、一次看多少行、模型一次能吐多少 token」以前要动
 * TS 常量、走一遍出包；它是运维动作，不是发版动作。
 *
 * 为什么形状仍在这里：规则表管的是**取值**，管不了**纪律**。三条不动的东西留在代码里——
 * 1. 保护名单的底线（`MIN_DENIED_NAMES` / `MIN_DENIED_DIRS`）：YAML 只能往里加，摘不掉；
 * 2. 域必须互不相交：剪辑写画面、混音写音频的切分是这条纪律的地基；
 * 3. 拒写名单与可写域不能互相矛盾（同一个名字既在域里又在拒名单里 = 配置自相冲突，当场拒）；
 * 4. 只读名单就是只读（2026-12-12）：`read_only` 里的名字不许同时出现在任何写域里——
 *    技法库 kit.js 是所有片子共用的公共依赖，谁都能读、谁也不能改。
 *
 * 装载（读盘）在主进程 `src/main/agent-rules.ts`；这里只吃文本，不碰 fs——
 * shared 被渲染层共读，带 fs 的模块进不了那条线。
 */
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'

/**
 * 技能工程源码的写域键：角色卡点这个名，不点文件名（文件名归 YAML）。
 * `docs` 是工作室模式（S1）的导演案域：只有总编（不按角色收窄时）能写，剪辑 / 混音各自的域不变。
 */
export const STUDIO_DOMAIN_KEYS = ['picture', 'audio', 'docs'] as const
export type StudioDomainKey = (typeof STUDIO_DOMAIN_KEYS)[number]

/** 不可被 YAML 摘掉的保护底线：改这两条等于改纪律，得走代码评审 */
export const MIN_DENIED_NAMES = ['build.sh'] as const
export const MIN_DENIED_DIRS = ['out', 'qa', '.showreel-cache'] as const

/**
 * 模型输出预算的代码兜底：规则表没装载 / 装载失败也用它——这不是安全闸，不该跟着读写通道一起关。
 * 8192 是 P6 真机踩出来的：总编想一条消息写完整个画面，被输出上限截断，旧代码把截断当 done 收场。
 */
export const DEFAULT_LLM_OUTPUT = { maxTokens: 16_384, maxResumes: 3 } as const

/**
 * 请求前压缩的代码兜底（P6-7）：真机一条 20 秒片烧了 163 万 token，平均每回合约 11 万。
 * 2026-12-12 从 6 万上调到 20 万：主流模型窗口普遍 ≥ 20 万，风格执行手册与技法库 kit.js 要整份读得下。
 * 这仍是估算预算、不是安全闸，规则表坏了也照用；窗口更小的模型靠设置页的比例或绝对上限兜。
 */
export const DEFAULT_CONTEXT_BUDGET = { maxTokens: 200_000, keepRecent: 10 } as const

/** 一条价目：`match` 是模型 id 前缀（不区分大小写，**先命中先用**），单位美元/百万 token */
export interface PricingEntry {
  match: string
  input: number
  output: number
  /** 命中缓存的输入单价（可选；不填按 input 价算，不编折扣） */
  cacheRead?: number
}

/**
 * 按模型 id 取价：前缀匹配，先命中先用（所以更具体的写法要排在前面，例如 deepseek-reasoner 在 deepseek 前）。
 * 规则表没配 = null——调用方据此把成本记 0，绝不编一个价出来。
 */
export function priceForModel(
  entries: readonly PricingEntry[],
  model: string
): { input: number; output: number; cacheRead?: number } | null {
  const id = model.trim().toLowerCase()
  if (!id) return null
  const hit = entries.find((e) => id.startsWith(e.match.toLowerCase()))
  return hit
    ? {
        input: hit.input,
        output: hit.output,
        ...(hit.cacheRead !== undefined ? { cacheRead: hit.cacheRead } : {})
      }
    : null
}

/** 名单里的名字：相对技能工程目录的正向相对路径，禁穿越与绝对路径 */
const ruleNameSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._/-]+$/, '只收字母数字与 . _ - /，且不能带 .. 或绝对路径')
  .refine((v) => !v.includes('..') && !v.startsWith('/') && !v.includes(':'), '不能穿越目录')

const studioSourceSchema = z.object({
  max_bytes: z.number().int().min(4096).max(4_000_000),
  read_default_lines: z.number().int().min(20).max(4000),
  domains: z.object({
    picture: z.array(ruleNameSchema).min(1),
    audio: z.array(ruleNameSchema).min(1),
    /** 导演案 / 阶段文档：可缺省（旧规则表照常装载），缺省 = AI 读不到也写不了这份文档 */
    docs: z.array(ruleNameSchema).default([]),
    /**
     * 只读名单（2026-12-12）：技法库 kit.js 这类「随骨架下发、所有角色都读得到、谁也改不了」的文件。
     * 它不进任何角色的写域；与写域撞名或落在保护名单里 = 配置自相冲突，当场拒。可缺省。
     */
    read_only: z.array(ruleNameSchema).default([])
  }),
  denied_names: z.array(ruleNameSchema).default([]),
  denied_dirs: z.array(ruleNameSchema).default([])
})

export const agentRulesSchema = z.object({
  version: z.literal(1),
  studio_source: studioSourceSchema,
  /** 角色 id → 写域；缺省（没点名的角色）= 一个字都不许写 */
  agent_roles: z.record(z.string().min(2).max(40), z.enum(STUDIO_DOMAIN_KEYS)).default({}),
  /**
   * 角色子循环的回合预算：default 兜底，按角色覆盖（混音师一次要跑「读时间轴 + 几条配音 + 配乐 +
   * 音效 + 每条探针 + 写谱」，25 回合装不下）。这是**取值**不是纪律：总编的 80 回合与花费闸留在代码里。
   */
  sub_role_turns: z
    .object({
      default: z.number().int().min(5).max(60).optional(),
      per_role: z.record(z.string().min(2).max(40), z.number().int().min(5).max(60)).default({})
    })
    .default({ per_role: {} }),
  /**
   * 模型单次输出的预算（P6-6 真机）：`max_tokens` 是给 pi 的 maxTokens；撞到它不是收尾，
   * `max_resumes` 次续写仍接不上就如实报错（见 service.ts 的 decideTurn）。
   * 上限在 zod 钳住：改这张表能调参，调不成无限黑屏。
   */
  llm_output: z
    .object({
      max_tokens: z.number().int().min(2048).max(64_000).default(DEFAULT_LLM_OUTPUT.maxTokens),
      max_resumes: z.number().int().min(0).max(8).default(DEFAULT_LLM_OUTPUT.maxResumes)
    })
    .default({
      max_tokens: DEFAULT_LLM_OUTPUT.maxTokens,
      max_resumes: DEFAULT_LLM_OUTPUT.maxResumes
    }),
  /**
   * 请求前压缩（P6-7）：pi 不会裁剪历史，工具回执与写盘参数会一回合比一回合重。
   * `max_tokens` 是**估算**的提示词预算（中日韩字符按 1 token、其余按 4 字符 1 token），
   * `keep_recent` 是尾部原样保留的消息条数（正在做的那几步不能被压缩）。
   */
  context_budget: z
    .object({
      max_tokens: z
        .number()
        .int()
        .min(8_000)
        .max(200_000)
        .default(DEFAULT_CONTEXT_BUDGET.maxTokens),
      keep_recent: z.number().int().min(2).max(60).default(DEFAULT_CONTEXT_BUDGET.keepRecent)
    })
    .default({
      max_tokens: DEFAULT_CONTEXT_BUDGET.maxTokens,
      keep_recent: DEFAULT_CONTEXT_BUDGET.keepRecent
    }),
  /**
   * 价目表：自建端点在 pi 目录里查不到价，这里按模型 id 前缀给一份**可覆盖**的报价。
   * 规则表没配 = 成本记 0（只影响展示，不触发任何闸）；设置里的 pricePerMTokens 永远优先。
   */
  llm_pricing: z
    .array(
      z.object({
        match: z.string().min(1).max(120),
        input: z.number().min(0).max(10_000),
        output: z.number().min(0).max(10_000),
        /**
         * 命中缓存的输入单价（可选）。多数端点按输入价的 10–50% 收缓存读，
         * 不填就按 input 价算——宁可算贵，别算出一个不存在的折扣。
         */
        cacheRead: z.number().min(0).max(10_000).optional()
      })
    )
    .default([])
})

export interface StudioSourceRules {
  maxBytes: number
  readDefaultLines: number
  domains: Record<StudioDomainKey, string[]>
  deniedNames: string[]
  deniedDirs: string[]
  /** 可写全集 = 三域并集（已被拒名单在这里剔掉） */
  writableNames: string[]
  /** 只读名单：进所有角色的读域、不进任何写域（技法库 kit.js） */
  readOnlyNames: string[]
}

export interface AgentRules {
  version: 1
  studio: StudioSourceRules
  /** 角色 id → 可写文件名（由 agent_roles 的域展开） */
  roleStudioWrites: Record<string, string[]>
  /** 角色子循环回合预算：null = 规则表没点名，由代码的缺省闸兜（见 main/agent-rules.ts 的 subRoleMaxTurns） */
  turns: { default: number | null; perRole: Record<string, number> }
  /** 模型输出预算：maxTokens 进 pi 的模型对象，maxResumes 是截断后续写的次数上限 */
  output: { maxTokens: number; maxResumes: number }
  /** 请求前压缩：估算 token 预算 + 尾部原样保留条数（见 agent/compact.ts） */
  context: { maxTokens: number; keepRecent: number }
  /** 价目表：模型 id 前缀 → 每百万 token 美元；空 = 不估价 */
  pricing: PricingEntry[]
}

/** 解析失败要说人话：模型与人都得知道是哪一条规则把通道关了的 */
export type AgentRulesResult = { ok: true; rules: AgentRules } | { ok: false; error: string }

function issuesText(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(根)'} ${i.message}`).join('; ')
}

/**
 * 文本 → 规则表：zod 校形状，再过纪律闸（域互斥、拒名单不与域打架、只读名单不与两者打架），
 * 最后把底线并入名单。任何一步不合都返回 ok:false——装载方据此拒开读写通道。
 */
export function parseAgentRules(text: string): AgentRulesResult {
  let raw: unknown
  try {
    raw = parseYaml(text)
  } catch (e) {
    return { ok: false, error: `YAML 读不懂：${e instanceof Error ? e.message : String(e)}` }
  }
  const parsed = agentRulesSchema.safeParse(raw)
  if (!parsed.success)
    return { ok: false, error: `形状不合规则表契约：${issuesText(parsed.error)}` }
  const s = parsed.data.studio_source
  const picture = s.domains.picture
  const audio = s.domains.audio
  const docs = s.domains.docs
  const all = [...picture, ...audio, ...docs]
  const names = new Map<string, string>()
  const overlap: string[] = []
  for (const [domain, list] of Object.entries({ picture, audio, docs }))
    for (const n of list) {
      const prev = names.get(n)
      if (prev && prev !== domain) overlap.push(`${n}（${prev} / ${domain}）`)
      else names.set(n, domain)
    }
  if (overlap.length)
    return {
      ok: false,
      error: `写域必须互不相交（多个域撞了同一个名字）：${overlap.join(' / ')}`
    }
  const deniedNames = [...new Set([...MIN_DENIED_NAMES, ...s.denied_names])]
  const deniedDirs = [...new Set([...MIN_DENIED_DIRS, ...s.denied_dirs])]
  const both = all.filter((n) => deniedNames.includes(n))
  if (both.length)
    return {
      ok: false,
      error: `同一个名字不能既可写又被保护名单拒掉：${both.join(' / ')}——想保护它就把它从 domains 里删掉`
    }
  const dirHits = all.filter((n) => deniedDirs.some((d) => n === d || n.startsWith(`${d}/`)))
  if (dirHits.length)
    return {
      ok: false,
      error: `可写名单里有目录落在保护名单内：${dirHits.join(' / ')}（产物目录不是源码）`
    }
  const readOnlyNames = [...new Set(s.domains.read_only)]
  const halfWritable = readOnlyNames.filter((n) => names.has(n))
  if (halfWritable.length)
    return {
      ok: false,
      error: `同一个名字不能既在写域又在只读名单里：${halfWritable.join(' / ')}——只读就是谁也不能改，想让它可写就把它从 read_only 里删掉`
    }
  const halfDenied = readOnlyNames.filter(
    (n) => deniedNames.includes(n) || deniedDirs.some((d) => n === d || n.startsWith(`${d}/`))
  )
  if (halfDenied.length)
    return {
      ok: false,
      error: `只读名单里有名字落在保护名单里：${halfDenied.join(' / ')}——既拒读又可读，自相矛盾`
    }
  const studio: StudioSourceRules = {
    maxBytes: s.max_bytes,
    readDefaultLines: s.read_default_lines,
    domains: { picture, audio, docs },
    deniedNames,
    deniedDirs,
    writableNames: all,
    readOnlyNames
  }
  const roleStudioWrites: Record<string, string[]> = {}
  for (const [role, domain] of Object.entries(parsed.data.agent_roles))
    roleStudioWrites[role] = [...studio.domains[domain]]
  return {
    ok: true,
    rules: {
      version: 1,
      studio,
      roleStudioWrites,
      turns: {
        default: parsed.data.sub_role_turns.default ?? null,
        perRole: parsed.data.sub_role_turns.per_role
      },
      output: {
        maxTokens: parsed.data.llm_output.max_tokens,
        maxResumes: parsed.data.llm_output.max_resumes
      },
      context: {
        maxTokens: parsed.data.context_budget.max_tokens,
        keepRecent: parsed.data.context_budget.keep_recent
      },
      pricing: parsed.data.llm_pricing
    }
  }
}
