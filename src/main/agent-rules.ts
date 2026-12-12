/**
 * 规则表的装载（主进程侧，P6-5）：`config/agent-rules.yaml` → `AgentRules`。
 *
 * 只在主进程读盘：`shared/agent-rules.ts` 管形状与纪律，这里管「文件在哪、坏了怎么办」。
 *
 * 坏法的口径只有一条——**拒开通道，不回落成全允许**：文件缺、YAML 断、形状不合、纪律闸不过，
 * 都换成一域为空的规则表 + 一条点名原因，读写工具据此把每一次调用挡回去并把原因说清。
 * 宁可让内部 AI 少一条通道，也不能让一份写坏的 YAML 把产物目录变成可写。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_CONTEXT_BUDGET,
  DEFAULT_LLM_OUTPUT,
  parseAgentRules,
  priceForModel,
  STUDIO_DOMAIN_KEYS,
  type AgentRules,
  type StudioDomainKey,
  type StudioSourceRules
} from '../shared/agent-rules.ts'
import { SUB_ROLE_MAX_TURNS, agentRoleCard, type AgentSubRole } from '../shared/agent-contract.ts'
import type { StudioFence } from './skills/studio-files.ts'

/** 相对 app 根（开发态=仓库根，打包态=app.asar 内）；electron-builder 的 files 不排它，所以会进包 */
export const AGENT_RULES_REL = join('config', 'agent-rules.yaml')
/** 显式指一份规则表（测试与「换一套策略跑一次」用） */
export const AGENT_RULES_ENV = 'TAKEONE_AGENT_RULES'
/** 用户级覆盖：asar 里的默认表改不动，外置规则表要能在发布版被换掉（发布版改策略仍是运维动作） */
export const AGENT_RULES_USER_FILE = 'agent-rules.yaml'

/** 装载失败时的锁死表：三域皆空 = 任何名字都不在可写名单里 */
function lockedStudio(): StudioSourceRules {
  return {
    maxBytes: 0,
    readDefaultLines: 0,
    domains: { picture: [], audio: [], docs: [] },
    deniedNames: [],
    deniedDirs: [],
    writableNames: [],
    readOnlyNames: []
  }
}

const LOCKED: AgentRules = {
  version: 1,
  studio: lockedStudio(),
  roleStudioWrites: {},
  turns: { default: null, perRole: {} },
  // 输出预算跟着锁死表也走代码兜底：它是调参不是安全闸，不该因为规则表写坏就退回 8192
  output: { maxTokens: DEFAULT_LLM_OUTPUT.maxTokens, maxResumes: DEFAULT_LLM_OUTPUT.maxResumes },
  context: {
    maxTokens: DEFAULT_CONTEXT_BUDGET.maxTokens,
    keepRecent: DEFAULT_CONTEXT_BUDGET.keepRecent
  },
  // 价目表不兜底：规则表没装载就没有可信报价，成本记 0（与设置里「不填」同口径）
  pricing: []
}

let cached: { rules: AgentRules; error: string | null; path: string } | null = null

/** 取径：env 指定 → <userData>/agent-rules.yaml → 包内 config/；前两级都是「发布版也能改策略」的口子 */
function rulesPath(appPath: string, userDataDir: string | null): string {
  const fromEnv = process.env[AGENT_RULES_ENV]?.trim()
  if (fromEnv) return fromEnv
  if (userDataDir) {
    const userFile = join(userDataDir, AGENT_RULES_USER_FILE)
    if (existsSync(userFile)) return userFile
  }
  return join(appPath, AGENT_RULES_REL)
}

/** 装载并缓存一次（同一路径重复调不重读盘）；换路径 = 显式重置，不给静默双份真相 */
export function loadAgentRules(
  appPath: string,
  userDataDir: string | null = null
): { rules: AgentRules; error: string | null } {
  const path = rulesPath(appPath, userDataDir)
  if (cached && cached.path === path) return { rules: cached.rules, error: cached.error }
  let rules: AgentRules
  let error: string | null
  try {
    if (!existsSync(path)) throw new Error(`规则表文件不在：${path}`)
    const parsed = parseAgentRules(readFileSync(path, 'utf8'))
    if (!parsed.ok) throw new Error(parsed.error)
    rules = parsed.rules
    error = null
  } catch (e) {
    // 坏法的口径只有一条：换成锁死表，绝不回落到「全都允许」
    error = e instanceof Error ? e.message : String(e)
    rules = LOCKED
  }
  cached = { rules, error, path }
  return { rules, error }
}

/** 当前规则表：还没装载（启动早期 / 单测没接线）也回锁死表，绝不回一份宽表 */
export function agentRules(): AgentRules {
  return cached?.rules ?? LOCKED
}

/** 装载失败的原因（没失败就是 null）——工具据此把「为什么这条通道现在是关的」讲明白 */
export function agentRulesProblem(): string | null {
  if (cached) return cached.error
  return '规则表还没装载（主进程启动时没读到 config/agent-rules.yaml）：源码读写通道暂时关闭'
}

/**
 * 一次读写要照办的围栏：`allow` 是这个角色的写域（规则表按 agent_roles 展开），
 * `readAllow` 是可读的并集（三域全 + 只读名单——跨域读是常态，互斥只作用在写；
 * 只读名单是 kit.js 这类公共技法库，谁都能读、谁也写不了），
 * `rules` 是上限与保护名单。总编不带角色卡 → 写域也给三域全（它自己也要能写导演案收尾）。
 * 规则表没装载 / 装载失败 = 两份名单皆空 = 通道关着，refusal() 会把原因说清。
 */
export function studioFenceFor(subRole?: AgentSubRole): StudioFence {
  const r = agentRules()
  const both = STUDIO_DOMAIN_KEYS.flatMap((k: StudioDomainKey) => r.studio.domains[k])
  const allow = subRole ? (r.roleStudioWrites[subRole] ?? []) : both
  return { allow, readAllow: [...both, ...r.studio.readOnlyNames], rules: r.studio }
}

/** 这个角色的写域键（卡片没点 = 不在任何域里；docs 门禁与工具回文都读它） */
export function studioDomainOf(subRole?: AgentSubRole): StudioDomainKey | null {
  return subRole ? (agentRoleCard(subRole)?.studioDomain ?? null) : null
}

/**
 * 子循环回合预算：规则表按角色覆盖 → 规则表 default → 代码的 SUB_ROLE_MAX_TURNS。
 * 上限已在 zod 钳过（≤60），总编的 80 回合与花费闸不受这张表影响。
 */
export function subRoleMaxTurns(role: AgentSubRole): number {
  const t = agentRules().turns
  return t.perRole[role] ?? t.default ?? SUB_ROLE_MAX_TURNS
}

/** 模型单次输出预算（进 pi 的模型对象；表坏/没装载时用代码兜底） */
export function maxOutputTokens(): number {
  return agentRules().output.maxTokens
}

/** 一条回合被输出上限截断后允许续写的次数（到顶仍接不上就如实报错） */
export function maxTruncationResumes(): number {
  return agentRules().output.maxResumes
}

/** 请求前压缩的估算预算与尾部保留条数（见 agent/compact.ts） */
export function contextBudget(): { maxTokens: number; keepRecent: number } {
  return agentRules().context
}

/** 按模型 id 从规则表取价；设置里的 pricePerMTokens 由调用方优先判断，这里只管规则表 */
export function pricingForModel(
  model: string
): { input: number; output: number; cacheRead?: number } | null {
  return priceForModel(agentRules().pricing, model)
}

/** 测试用：换一份表或清空缓存，避免用例之间互相带状态 */
export function resetAgentRulesForTest(next?: AgentRules): void {
  cached = next ? { rules: next, error: null, path: '<injected>' } : null
}
