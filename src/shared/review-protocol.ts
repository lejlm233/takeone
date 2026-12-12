/**
 * 审核闭环的契约单源（P3）。主进程的 verify.ts、renderer 的审核面板、内部 AI 的审核角色共读一份。
 *
 * 三条纪律（对齐 PLAN §7 / §9）：
 * 1. 审核只看**导出材料**（qa 文本、成片、验收拼图、文字框景图），不看技能工程源码；
 * 2. 机器判据与模型意见分开署名（origin），绝不自动放行：连续 3 轮不过升级人工；
 * 3. 连续 10 条片 0 issue 判定「走过场」，换模型或加严口径，不当成质量好。
 *
 * 本文件 node-free：node:test 与 renderer 都直接吃。
 */
import { z } from 'zod'
import { verifyReportSchema, type VerifyReport } from './skill-protocol.ts'

/** 连续 3 轮不过 → 升级人工，绝不自动放行 */
export const REVIEW_MAX_ROUNDS = 3
/** 审核连续 10 条片 0 issue → 判定走过场 */
export const REVIEW_WHITEWASH_WINDOW = 10

export const REVIEW_VERDICTS = ['pass', 'revise', 'escalate'] as const
export const reviewVerdictSchema = z.enum(REVIEW_VERDICTS)
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number]

export const REVIEW_ISSUE_SOURCES = ['qa', 'material', 'readcheck', 'agent'] as const
export const reviewIssueSchema = z.object({
  source: z.enum(REVIEW_ISSUE_SOURCES),
  severity: z.enum(['blocker', 'major', 'minor']),
  label: z.string().max(200),
  detail: z.string().max(1000),
  evidence: z.string().max(500).optional()
})
export type ReviewIssue = z.infer<typeof reviewIssueSchema>

/** 导出材料索引：全是相对工程目录的正斜杠路径，绝不暴露绝对路径 */
export const reviewMaterialsSchema = z.object({
  qaLog: z.string().nullable(),
  mp4: z.string().nullable(),
  sheet: z.string().nullable(),
  phone: z.string().nullable(),
  textJson: z.string().nullable(),
  textFrames: z.array(z.string()),
  audioWave: z.string().nullable(),
  readcheck: z.string().nullable(),
  extra: z.array(z.string()),
  /** 必需但没找到的材料：审核要如实点名，不能把缺失当通过 */
  missing: z.array(z.string())
})
export type ReviewMaterials = z.infer<typeof reviewMaterialsSchema>

export const reviewReportSchema = z.object({
  round: z.number().int().positive(),
  /** machine = build/verify 的技术验收；agent = 审核角色的意见；human = 人工升级 */
  origin: z.enum(['machine', 'agent', 'human']),
  verdict: reviewVerdictSchema,
  ok: z.boolean(),
  issues: z.array(reviewIssueSchema),
  qa: verifyReportSchema.nullable(),
  materials: reviewMaterialsSchema,
  reason: z.string(),
  consecutiveFailures: z.number().int().nonnegative(),
  requiresHuman: z.boolean(),
  /** 连续零 issue 的片子数达到窗口：判定走过场 */
  whitewash: z.boolean(),
  zeroIssueStreak: z.number().int().nonnegative(),
  createdAt: z.string()
})
export type ReviewReport = z.infer<typeof reviewReportSchema>

export const reviewOverviewSchema = z.object({
  report: reviewReportSchema.nullable(),
  history: z.array(reviewReportSchema),
  zeroIssueStreak: z.number().int().nonnegative(),
  whitewash: z.boolean()
})
export type ReviewOverview = z.infer<typeof reviewOverviewSchema>

/** 审核角色交回的意见：只审不改，工具面里没有任何写工具 */
export const reviewOpinionIssueSchema = z.object({
  severity: z.enum(['blocker', 'major', 'minor']),
  label: z.string().min(1).max(200),
  detail: z.string().min(1).max(1000),
  evidence: z.string().max(500).optional()
})
export const reviewOpinionSchema = z.object({
  verdict: z.enum(['pass', 'revise']),
  summary: z.string().min(1).max(1000),
  issues: z.array(reviewOpinionIssueSchema).max(20).default([])
})
export type ReviewOpinion = z.infer<typeof reviewOpinionSchema>

/** qa 三态 → 机器 issue：FAIL 是 blocker，NOT CHECKED 也算没过（A1 要求零 NOT CHECKED） */
export function issuesFromQa(qa: VerifyReport | null): ReviewIssue[] {
  if (!qa) {
    return [
      {
        source: 'qa',
        severity: 'blocker',
        label: '没有技术验收报告',
        detail: '这次没有读到 inspect.mjs qa 的检查行，不能判为通过。',
        evidence: 'qa=null'
      }
    ]
  }
  const out: ReviewIssue[] = []
  for (const c of qa.checks) {
    if (c.status === 'pass') continue
    out.push({
      source: 'qa',
      severity: c.status === 'fail' ? 'blocker' : 'major',
      label: c.label,
      detail: c.detail || (c.status === 'fail' ? '技术验收 FAIL' : '这一项 NOT CHECKED'),
      evidence: `${c.status}: ${c.label}`
    })
  }
  if (qa.checks.length === 0)
    out.push({
      source: 'qa',
      severity: 'blocker',
      label: 'qa 没有检查行',
      detail: qa.summary,
      evidence: 'checks=0'
    })
  return out
}

/** 缺导出材料不自动判失败，但要点名：审核证据不全（minor，不阻断放行） */
export function issuesFromMaterials(materials: ReviewMaterials): ReviewIssue[] {
  return materials.missing.map((m) => ({
    source: 'material' as const,
    severity: 'minor' as const,
    label: `缺导出材料：${m}`,
    detail: '审核只看导出材料，缺这一项就少一份证据；补跑 build.sh 后再审。',
    evidence: m
  }))
}

export function hasBlockingIssue(issues: ReviewIssue[]): boolean {
  return issues.some((i) => i.severity === 'blocker' || i.severity === 'major')
}

/** 连续失败计数：通过即清零，不过累加 */
export function nextFailureCount(previous: number, ok: boolean): number {
  return ok ? 0 : previous + 1
}

/** 判 verdict：人工升级优先，其次「不过」，连续 3 轮不过自动升级人工 */
export function decideReviewVerdict(input: {
  qa: VerifyReport | null
  issues: ReviewIssue[]
  consecutiveFailures: number
  requiresHuman: boolean
}): { verdict: ReviewVerdict; reason: string } {
  if (input.requiresHuman)
    return { verdict: 'escalate', reason: '人工升级：不再自动复跑，等人看导出材料。' }
  const bad = input.qa?.ok !== true || hasBlockingIssue(input.issues)
  if (!bad) return { verdict: 'pass', reason: '技术验收全过、审核没有阻断级问题。' }
  if (input.consecutiveFailures >= REVIEW_MAX_ROUNDS)
    return {
      verdict: 'escalate',
      reason: `连续 ${input.consecutiveFailures} 轮没过（上限 ${REVIEW_MAX_ROUNDS}）：升级人工，绝不自动放行。`
    }
  return {
    verdict: 'revise',
    reason: `第 ${input.consecutiveFailures} 轮没过：按点名的问题改完再复审。`
  }
}

/** 连续零 issue 达窗口 → 判定走过场（换模型或加严口径） */
export function isWhitewash(streak: number): boolean {
  return streak >= REVIEW_WHITEWASH_WINDOW
}

/** 一次通过的片子是否把「零 issue 连续」再加一；换片才计，同一片复审不重复计 */
export function nextZeroIssueStreak(
  ledger: { zeroIssueStreak: number; lastProject: string },
  projectKey: string,
  passedWithZeroIssues: boolean
): number {
  if (!passedWithZeroIssues) return 0
  if (ledger.lastProject === projectKey) return ledger.zeroIssueStreak
  return ledger.zeroIssueStreak + 1
}

/** 审核意见 → 报告 issue（署名 agent，不冒充机器判据） */
export function issuesFromOpinion(opinion: ReviewOpinion): ReviewIssue[] {
  return opinion.issues.map((i) => ({ ...i, source: 'agent' as const }))
}
