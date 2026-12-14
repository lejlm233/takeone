/**
 * pi 适配层：全项目唯一碰 pi 的文件（坏消息只进这一道门）。
 *
 * 装载方式（别改回静态 import）：pi 是 ESM-only（package exports 里只有 "import"），而主进程打成
 * CJS——静态 import 会被 bundler 变成 require()，直接撞 ERR_PACKAGE_PATH_NOT_EXPORTED。
 * 所以类型面全走 `import type`（编译期即擦除），运行期用 new Function 造一条 bundler 看不见的
 * 原生 import()，按裸模块名装载。
 *
 * 打包态（asar）已核实（M18，`node scripts/probe-asar-esm.mjs`）：把 pi 的真实依赖闭包（82 个包）打进
 * app.asar，用仓库里的 electron 44 跑 asar 根入口，`new Function` 的原生 import() 按裸名装载
 * `@earendil-works/pi-agent-core`、`@earendil-works/pi-ai`、`@earendil-works/pi-ai/api/openai-completions`
 * 三条都成功——Electron 的 patched fs 让 ESM 解析走通 asar，所以不需要 asarUnpack。
 * Electron 大版本升级后可重跑那条探针复核（它自建临时目录，用完即删，不入仓）。
 */
import type {
  AgentEvent,
  AgentInitialState,
  AgentMessage,
  AgentTool,
  AgentToolResult,
  AgentTurnContext,
  AgentTurnDecision,
  BeforeToolCallContext,
  BeforeToolCallResult,
  FinishTurn,
  StreamFn
} from '@earendil-works/pi-agent-core'
import type { Api, Context, Model } from '@earendil-works/pi-ai'
import type { AgentSettings, AgentThinkingLevel } from '../../shared/settings-schema.ts'
import { AGENT_THINKING_LEVELS, resolveModelRef } from '../../shared/settings-schema.ts'
import {
  clampThinkingLevel,
  detectModelPreset,
  FALLBACK_CONTEXT_WINDOW,
  FALLBACK_THINKING_LEVELS
} from '../../shared/model-catalog.ts'
import type { AgentStubStep } from '../../shared/agent-contract.ts'
import { maxOutputTokens } from '../agent-rules.ts'
import { createResilientFetch } from './resilient-fetch.ts'

/** pi-agent-core 根导出的运行期形状（只在类型位出现，不产生 import） */
type PiAgentNs = typeof import('@earendil-works/pi-agent-core')
type PiAiNs = typeof import('@earendil-works/pi-ai')
type PiCompletionsNs = typeof import('@earendil-works/pi-ai/api/openai-completions')

export interface PiBundle {
  agentNs: PiAgentNs
  aiNs: PiAiNs
  Agent: PiAgentNs['Agent']
  createModels: PiAiNs['createModels']
  createProvider: PiAiNs['createProvider']
  fauxProvider: PiAiNs['fauxProvider']
  fauxAssistantMessage: PiAiNs['fauxAssistantMessage']
  fauxToolCall: PiAiNs['fauxToolCall']
  completions: PiCompletionsNs
}

/**
 * bundler 看不见的 import()：`new Function` 造一条它不会改写成 require 的通道。
 * 全项目只在这一处，且函数体是源码里的常量字符串——不拼接任何输入，没有注入面。
 *
 * 为什么是裸模块名而不是文件路径：pi 的 exports 表里没有 "./package.json"，
 * `require.resolve('pi/package.json')` 直接 ERR_PACKAGE_PATH_NOT_EXPORTED；而动态 import()
 * 按创建它的模块位置走 node 的正常解析，honored "import" 条件——一条通道解决装载与定位。
 */
const nativeImport = new Function('s', 'return import(s)') as (
  specifier: string
) => Promise<unknown>

let bundlePromise: Promise<PiBundle> | null = null

/** 装载 pi（只装一次；失败点名原因，不静默降级） */
export function loadPi(): Promise<PiBundle> {
  bundlePromise ??= (async () => {
    const agentNs = (await nativeImport('@earendil-works/pi-agent-core')) as PiAgentNs
    const aiNs = (await nativeImport('@earendil-works/pi-ai')) as PiAiNs
    const completions = (await nativeImport(
      '@earendil-works/pi-ai/api/openai-completions'
    )) as PiCompletionsNs
    return {
      agentNs,
      aiNs,
      Agent: agentNs.Agent,
      createModels: aiNs.createModels,
      createProvider: aiNs.createProvider,
      fauxProvider: aiNs.fauxProvider,
      fauxAssistantMessage: aiNs.fauxAssistantMessage,
      fauxToolCall: aiNs.fauxToolCall,
      completions
    }
  })().catch((e: unknown) => {
    bundlePromise = null
    throw new Error(
      `pi 装载失败（@earendil-works/pi-agent-core + pi-ai，ESM-only）：${e instanceof Error ? e.message : String(e)}`
    )
  })
  return bundlePromise
}

/** 一个 run 的请求目标：模型 + 流函数 + 思考档（stub 与真端点对上层同形） */
export interface RunTarget {
  model: Model<Api>
  streamFn: StreamFn
  /** OpenAI 兼容端点缺 key 时的点名原因；null = 配置齐 */
  missingAuth: string | null
  /**
   * 这次 run 实际用的深度思考等级（pi 的 Agent 拿它当 `thinkingLevel`，
   * 落到请求里就是 `reasoning`/`reasoning_effort`）。stub 档恒 'off'：空跑不思考。
   * 已经按该模型支持的档位降过档（clampThinkingLevel）。
   */
  thinkingLevel: AgentThinkingLevel
  /** 该模型支持哪些思考档（设置页按它给选项，测试回执也报它） */
  thinkingLevels: AgentThinkingLevel[]
  /** 这次用的上下文窗口（token），压缩预算与界面都读它 */
  contextWindow: number
}

/** 用不上的缺省窗口口径（模型条目缺 window、目录也认不出时） */
const DEFAULT_CONTEXT_WINDOW = FALLBACK_CONTEXT_WINDOW

/**
 * 思考档 → pi 的 thinkingLevelMap：
 * - 模型不支持的档写 `null`（pi 的 getSupportedThinkingLevels 据此过滤，界面也不摆这些档）；
 * - 支持的档若该厂商线上取值不同名，写映射值（如 DeepSeek 的 minimal → low）；
 * - 一条 null / 映射都没有就返回 undefined（走 pi 的端点缺省，不改协议）。
 */
function thinkingMapOf(
  preset: ReturnType<typeof detectModelPreset>,
  levels: readonly AgentThinkingLevel[],
  /** OpenCode 兼容代理一般没有 "none"，最低档是 low */
  lowestEffort = 'off'
): Model<'openai-completions'>['thinkingLevelMap'] {
  const map: Record<string, string | null> = {}
  for (const lv of AGENT_THINKING_LEVELS) {
    if (!levels.includes(lv)) {
      map[lv] = null
      continue
    }
    const mapped = preset?.thinkingMap?.[lv]
    if (mapped !== undefined) map[lv] = mapped
  }
  if (levels.includes('off') && lowestEffort !== 'off') map.off = lowestEffort
  return Object.keys(map).length
    ? (map as Model<'openai-completions'>['thinkingLevelMap'])
    : undefined
}

/** 留空时的官方基址（设置页 placeholder 承诺的就是这条口径） */
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'

/**
 * 归一 OpenAI 兼容端点的 baseUrl。
 *
 * 为什么要归一：pi 用 OpenAI SDK，SDK 自己往 baseURL 后面拼 `/chat/completions`；而各家文档里
 * 抄出来的「接口地址」常常已经把这一段带上了（DeepSeek 给的就是 https://api.deepseek.com/chat/completions）。
 * 照原样存进去，实际请求变成 `…/chat/completions/chat/completions`，服务端回一个**空 body 的 404**——
 * 用户只看得到 404，看不出是自己粘的地址重复了一段。
 */
export function normalizeCompletionsBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  return trimmed.replace(/\/chat\/completions$/i, '') || trimmed
}

function stubMessages(
  pi: PiBundle,
  steps: AgentStubStep[]
): ReturnType<PiBundle['fauxAssistantMessage']>[] {
  return steps.map((s) =>
    'text' in s
      ? pi.fauxAssistantMessage(s.text, s.stopReason ? { stopReason: s.stopReason } : undefined)
      : pi.fauxAssistantMessage([pi.fauxToolCall(s.tool, (s.args ?? {}) as never)])
  )
}

/**
 * 建 run 的流目标。
 * - stub：faux provider 按固定计划回放（无 key、不联网，CI 与 UI 联调用）
 * - openai：OpenAI 兼容端点，自建 provider，不走 pi 的内置目录
 *
 * M18：`modelRef` 是模型库条目 id（角色分配表存它），也兼容 M16 写死的裸模型名。
 * 有模型库时端点、key、视觉、窗口都取自那一条，不再全机共用一把 Key；
 * key 始终只从这条 settings 闭包里取，不进 env、不进日志。
 *
 * M20：`thinkingOverride` = 角色页给这个角色选的档（总编也有自己的一格）。
 * 最终档 = override ?? 模型缺省 ?? 旧全局 ?? off，再按该模型支持的档降一档——
 * 不会把 high 发给只支持开关的端点，也不会把 minimal 发给没有这档的厂商。
 */
export async function createRunTarget(
  cfg: AgentSettings,
  stubScript?: AgentStubStep[],
  modelRef?: string,
  thinkingOverride?: AgentThinkingLevel
): Promise<RunTarget> {
  const pi = await loadPi()
  const { entry, modelName } = resolveModelRef(cfg, modelRef)
  if (cfg.provider === 'stub') {
    const faux = pi.fauxProvider({
      provider: 'takeone-stub',
      models: [{ id: modelName || 'stub-1', name: 'stub' }]
    })
    const models = pi.createModels()
    models.setProvider(faux.provider)
    faux.setResponses(stubMessages(pi, stubScript ?? []))
    // 空跑不思考：faux 的模型面没有 reasoning 一说，这一档恒报 'off'
    return {
      model: faux.getModel(),
      streamFn: models.streamSimple.bind(models),
      missingAuth: null,
      thinkingLevel: 'off',
      thinkingLevels: ['off'],
      contextWindow: DEFAULT_CONTEXT_WINDOW
    }
  }
  const baseUrl = normalizeCompletionsBaseUrl(
    (entry ? entry.baseUrl : cfg.baseUrl)?.trim() || DEFAULT_OPENAI_BASE_URL
  )
  /**
   * 本机 OpenAI 兼容代理（Magpie / OpenCode 网关这一类）说的是 OpenCode 的方言：
   * reasoning 用 `reasoning: {effort}` 而不是 OpenAI 的 `reasoning_effort`。
   * pi 默认发后者，代理不认就按最高推理跑，把输出预算全吞掉、正文为空——
   * 真机表现就是同一个 key 在 OpenCode 连跑两小时、在 TakeOne 每轮都"空回复"。
   */
  const openCodeCompatible = /^(https?:\/\/)?(127\.0\.0\.1|localhost|\[::1\])(?:[:/]|$)/i.test(
    baseUrl
  )
  if (!modelName)
    throw new Error(
      `openai 档缺配置：模型条目要填 model（baseUrl 留空则走 ${DEFAULT_OPENAI_BASE_URL}，当前 baseUrl = ${baseUrl}）`
    )
  // 识别一次系列：窗口与思考档范围都从它预填（用户显式存过的值优先）
  const preset = detectModelPreset(modelName, baseUrl)
  const levels =
    entry?.thinkingLevels && entry.thinkingLevels.length
      ? entry.thinkingLevels
      : (preset?.thinkingLevels ?? FALLBACK_THINKING_LEVELS)
  const contextWindow = entry?.contextWindow ?? preset?.contextWindow ?? DEFAULT_CONTEXT_WINDOW
  const requested = thinkingOverride ?? entry?.thinking ?? cfg.thinking ?? 'off'
  const thinkingLevel = clampThinkingLevel(requested, levels)
  // 有模型库时严格用该条目的 key：不悄悄回退到旧全局 key，免得把 A 家的凭证串到 B 家
  const key = (entry ? entry.apiKey : cfg.apiKey)?.trim() ?? ''
  const vision = entry ? Boolean(entry.vision) : Boolean(cfg.vision)
  const model: Model<'openai-completions'> = {
    id: modelName,
    name: modelName,
    api: 'openai-completions',
    provider: 'takeone-openai',
    baseUrl,
    input: vision ? ['text', 'image'] : ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    // thinking=off 必须真关：旧版把本地代理的 off 映射成 low，推理型模型照样把
    // max_tokens 全花在 reasoning 上，正文与工具调用一起被截断作废（真机两次）。
    reasoning: thinkingLevel !== 'off' && levels.some((lv) => lv !== 'off'),
    // 各厂商档名/字段不同：不支持的档写 null，不同名的档在这里翻译（见 model-catalog.ts）
    thinkingLevelMap: thinkingMapOf(
      preset,
      levels,
      thinkingLevel !== 'off' && openCodeCompatible ? 'low' : 'off'
    ),
    // 本地 OpenCode 兼容代理用 reasoning:{effort}；关档时不带任何思考字段
    ...(thinkingLevel !== 'off' && openCodeCompatible
      ? { compat: { thinkingFormat: 'openrouter' as const, supportsReasoningEffort: true } }
      : {}),
    // 窗口按模型条目 → 目录识别 → 128k；压缩阈值也读这个数（main/agent/service.ts）
    contextWindow,
    // 输出预算归规则表（config/agent-rules.yaml 的 llm_output.max_tokens）：真机踩过 8192 截断
    maxTokens: maxOutputTokens()
  }
  const models = pi.createModels()
  models.setProvider(
    pi.createProvider({
      id: 'takeone-openai',
      name: 'TakeOne OpenAI 兼容端点',
      baseUrl,
      models: [model],
      auth: {
        apiKey: {
          name: 'TakeOne agent apiKey',
          // key 只从 settings 的闭包里取：不进 env、不进日志、不进 pi 的凭证存储
          resolve: async () =>
            key ? { auth: { apiKey: key }, source: 'settings.json' } : undefined
        }
      },
      api: { stream: pi.completions.stream, streamSimple: pi.completions.streamSimple }
    })
  )
  // 真端点才包超时重试：临时连不上时自动重试 10 轮，别让一次网络抖动掐死整条会话
  const resilientFetch = createResilientFetch()
  const streamSimple = models.streamSimple.bind(models)
  const streamFn: StreamFn = (m, context, options) =>
    streamSimple(m, context, { ...(options ?? {}), fetch: resilientFetch })
  return {
    model,
    streamFn,
    missingAuth: key ? null : 'openai 档没配 apiKey（设置页「模型」页）',
    thinkingLevel,
    thinkingLevels: levels,
    contextWindow
  }
}

/** Agent 构造的本地别名：service 只认这几个形状，不碰 pi 内部 */
export interface AgentSetup {
  streamFn: StreamFn
  initialState: AgentInitialState
  beforeToolCall?: (
    ctx: BeforeToolCallContext,
    signal?: AbortSignal
  ) => Promise<BeforeToolCallResult | undefined>
  finishTurn?: FinishTurn
  /**
   * 请求前改写发给模型的那一份消息（P6-7 上下文压缩）。pi 在每次 provider 请求前调用，
   * 返回值只影响这一次请求，不动内部 transcript。
   */
  transformContext?: (messages: AgentMessage[], signal?: AbortSignal) => Promise<AgentMessage[]>
  /**
   * 工具执行方式。这里恒用 sequential：审批闸一次只挂一个 callId，
   * parallel 模式下同一条消息里的两个 gated 调用会并发抢同一个 resolver。
   */
  toolExecution?: 'sequential' | 'parallel'
}

export type {
  AgentEvent,
  AgentMessage,
  AgentTool,
  AgentToolResult,
  AgentTurnContext,
  AgentTurnDecision,
  BeforeToolCallContext,
  Context,
  Model,
  StreamFn
}

/** Agent 实例的本地别名（service 只认这个，不碰 pi 内部） */
export type AgentInstance = InstanceType<PiAgentNs['Agent']>

/** 建 Agent（每次 run 一个，跑完即散） */
export async function createAgent(setup: AgentSetup): Promise<AgentInstance> {
  const pi = await loadPi()
  return new pi.Agent({
    convertToLlm: (msgs) =>
      msgs.filter(
        (m) =>
          typeof m.role === 'string' &&
          ['system', 'user', 'assistant', 'toolResult'].includes(m.role)
      ),
    ...setup
  })
}
