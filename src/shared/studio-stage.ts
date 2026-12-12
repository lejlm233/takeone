/**
 * 工作室模式的阶段契约（PLAN-STUDIO-MODE §3/§4）：阶段枚举、闸门形状、纯推导函数。
 *
 * 三条纪律：
 * 1. **阶段只从磁盘事实推导**，`project.json` 不加 stage 字段（第二真相禁令）；
 * 2. 闸门只存**人的决定**（认可 / 选帧 / 出片 / 验收），不存画面事实；
 * 3. 推导是纯函数：主进程读盘后填 facts，这里只返回阶段与阻塞项，单测不碰 fs。
 *
 * 本文件 node-free：主进程、renderer、node:test 共读。
 */
import { z } from 'zod'

export const STUDIO_STAGES = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'done'] as const
export type StudioStage = (typeof STUDIO_STAGES)[number]

export const STUDIO_GATE_KEYS = ['brief', 'style', 'preview', 'final'] as const
export type StudioGateKey = (typeof STUDIO_GATE_KEYS)[number]

export interface StudioStageMeta {
  id: StudioStage
  /** 阶段轨上的短名 */
  title: string
  /** 这一阶段在做什么（闸门卡上的一句「为什么现在要你决定」） */
  aim: string
}

export const STUDIO_STAGE_META: Record<StudioStage, StudioStageMeta> = {
  S0: { id: 'S0', title: '立项', aim: '任务书与画幅定了没有；定了就建技能工程' },
  S1: { id: 'S1', title: '导演案', aim: '受众、节拍、逐镜意图、声音与字幕策略落成 treatment' },
  S2: { id: 'S2', title: '风格定版', aim: '三张风格帧选 1–2 张，再写 STYLE_LOCK（选两张 = 按镜头混用）' },
  S3: { id: 'S3', title: '画面搭建', aim: '时间轴、构图、素材、帧序列都得铺满画幅' },
  S4: { id: 'S4', title: '声音', aim: '音效家族、配乐铺底、旁白与混音都过检查' },
  S5: { id: 'S5', title: '审片', aim: '文字 / 出画 / 空镜检查清零，再让审核与用户看一遍' },
  S6: { id: 'S6', title: '交付', aim: '成片已出，等人看完成片点验收' },
  done: { id: 'done', title: '完成', aim: '这一版已验收；改源码或重出片会让阶段退回去' }
}

export const STUDIO_GATE_META: Record<
  StudioGateKey,
  { title: string; question: string; stage: StudioStage }
> = {
  brief: { title: '任务书', question: '这份导演案就是这条片要做的吗？', stage: 'S1' },
  style: { title: '风格帧', question: '三张方向里选 1–2 张（或说不像）', stage: 'S2' },
  preview: { title: '预览', question: '这版可以出正式成片吗？', stage: 'S5' },
  final: { title: '成片', question: '看完成片，这一版验收吗？', stage: 'S6' }
}

/**
 * 成本档（PLAN-STUDIO-MODE §8）：只调 token 上限，不改阶段顺序。
 * 风格帧固定三张是拍板项——三个档都不改这一条。
 */
export const STUDIO_BUDGET_TIERS = ['lean', 'standard', 'fine'] as const
export type StudioBudgetTier = (typeof STUDIO_BUDGET_TIERS)[number]

export const STUDIO_BUDGET_META: Record<
  StudioBudgetTier,
  { label: string; desc: string; factor: number; frames: 3 }
> = {
  lean: { label: '省', desc: '预算压到六成：先保主线，不反复重渲', factor: 0.6, frames: 3 },
  standard: { label: '标准', desc: '按计划表初版跑', factor: 1, frames: 3 },
  fine: { label: '精细', desc: '预算抬到一倍半：允许多试几版', factor: 1.5, frames: 3 }
}

/** 计划表 §8 的标准档 token 上限；其余档按系数折算 */
export const STAGE_TOKEN_CAP_STANDARD: Record<StudioStage, number> = {
  S0: 50_000,
  S1: 250_000,
  S2: 250_000,
  S3: 800_000,
  S4: 300_000,
  S5: 400_000,
  S6: 120_000,
  done: 0
}

/** 阶段超时（分钟）：S3 / S5 按计划表，其余阶段取同一量级；到点先停手问人 */
export const STAGE_TIMEOUT_MIN: Record<StudioStage, number> = {
  S0: 15,
  S1: 15,
  S2: 15,
  S3: 30,
  S4: 15,
  S5: 20,
  S6: 20,
  done: 0
}

export function stageTokenCap(stage: StudioStage, tier: StudioBudgetTier): number {
  return Math.round((STAGE_TOKEN_CAP_STANDARD[stage] * STUDIO_BUDGET_META[tier].factor) / 1000) * 1000
}

export const STUDIO_PAUSE_ACTIONS = ['continue', 'lean', 'stop'] as const
export type StudioPauseAction = (typeof STUDIO_PAUSE_ACTIONS)[number]

/** 闸门落盘记录：`ok:false` 撤销时保留 at，另记 revokedAt / reason，复盘时知道哪一版被退回 */
export const studioGateRecordSchema = z.object({
  ok: z.boolean(),
  at: z.string().nullable().default(null),
  /** 产物指纹：源码 / treatment / 成片一改，旧闸门自动作废（null = 通过时还没产物可算） */
  hash: z.string().nullable().default(null),
  /** G2 选中的风格帧（相对技能工程的正斜杠路径）；单帧时等于 picks[0]，老记录只有 pick 也照读 */
  pick: z.string().nullable().default(null),
  /** G2 选中的 1–2 张风格帧，顺序即主次（picks[0] 作主风格） */
  picks: z.array(z.string().min(1).max(300)).max(2).default([]),
  /** G2 选中的方向名（文件名里 `_t` 之前那段；多选时取第一张） */
  slug: z.string().nullable().default(null),
  /** G1 快速通道：跳过导演案与风格帧闸门；STYLE_LOCK / sound-design / art-check 仍然要过 */
  fast: z.boolean().default(false),
  revokedAt: z.string().nullable().default(null),
  reason: z.string().max(500).nullable().default(null)
})
export type StudioGateRecord = z.infer<typeof studioGateRecordSchema>

/** 闸门记录的选帧列表：新记录读 picks；老记录只有 pick 时退回单元素（不丢已做的决定） */
export function gatePicks(
  rec: Pick<StudioGateRecord, 'pick' | 'picks'> | null | undefined
): string[] {
  if (!rec) return []
  return rec.picks.length > 0 ? rec.picks : rec.pick ? [rec.pick] : []
}

export const studioGatesFileSchema = z.object({
  version: z.literal(1),
  /** 工程键（目录名 + 路径短哈希）：复制出的新工程不会继承旧闸门 */
  project: z.string().min(1),
  gates: z.partialRecord(z.enum(STUDIO_GATE_KEYS), studioGateRecordSchema).default({}),
  /**
   * 成本与超时的人为决定（也是人的决定，不是画面事实）：
   * - `budget`：「降档」只改这个工程，缺省跟设置页的全局档；
   * - `pause`：到点后选了继续 / 降档 / 停；`at` 之后重新计时。
   */
  controls: z
    .object({
      budget: z.enum(STUDIO_BUDGET_TIERS).nullable().default(null),
      pause: z
        .object({
          stage: z.enum(STUDIO_STAGES),
          action: z.enum(STUDIO_PAUSE_ACTIONS),
          at: z.string()
        })
        .nullable()
        .default(null)
    })
    .default({ budget: null, pause: null })
})
export type StudioGatesFile = z.infer<typeof studioGatesFileSchema>

/**
 * 开工预算（`studio/budget.json`）：普通对话与工作室流程共用。
 * 与 `gates.json` 分开存，是因为预算在「还没决定要不要进工作室」时就该定下来；
 * gates.json 一旦落盘就等于进流程，不能拿来当预算开关。
 */
export const STUDIO_BUDGET_FILE_NAME = 'budget.json'
export const studioBudgetFileSchema = z.object({
  version: z.literal(1),
  tier: z.enum(STUDIO_BUDGET_TIERS),
  at: z.string(),
  /** 用户原话摘要，复盘用；不存画面事实 */
  note: z.string().max(200).nullable().default(null)
})
export type StudioBudgetFile = z.infer<typeof studioBudgetFileSchema>

export const STUDIO_BLOCKER_KINDS = [
  'gate',
  'brief',
  'style',
  'picture',
  'sound',
  'text',
  'review'
] as const
export type StudioBlockerKind = (typeof STUDIO_BLOCKER_KINDS)[number]

export const studioBlockerSchema = z.object({
  kind: z.enum(STUDIO_BLOCKER_KINDS),
  /** preflight 的 check id / qa 的 issue kind / 闸门键：点一条能跳过去 */
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  detail: z.string().max(2000).default('')
})
export type StudioBlocker = z.infer<typeof studioBlockerSchema>

export const studioGateViewSchema = z.object({
  key: z.enum(STUDIO_GATE_KEYS),
  title: z.string(),
  question: z.string(),
  /** 当前阶段是否轮到这道闸门（轮到时 GateCard 才出现） */
  due: z.boolean(),
  passed: z.boolean(),
  /** 通过后产物又改过：旧决定作废，需要重新确认 */
  stale: z.boolean(),
  fast: z.boolean(),
  at: z.string().nullable(),
  pick: z.string().nullable(),
  picks: z.array(z.string()).default([]),
  slug: z.string().nullable(),
  detail: z.string()
})
export type StudioGateView = z.infer<typeof studioGateViewSchema>

export const studioStyleFrameSchema = z.object({
  name: z.string().min(1).max(40),
  /** 相对技能工程目录：`qa/styleframes/contact/a_t3.00.png` */
  path: z.string().min(1).max(300)
})
export type StudioStyleFrame = z.infer<typeof studioStyleFrameSchema>

export const studioStageSnapshotSchema = z.object({
  version: z.literal(1),
  dir: z.string().min(1),
  stage: z.enum(STUDIO_STAGES),
  label: z.string(),
  aim: z.string(),
  /** 是否已进工作室流程（`studio/gates.json` 在盘上）；false = 只读展示，不卡闸门 */
  engaged: z.boolean(),
  fast: z.boolean(),
  nextGate: z.enum(STUDIO_GATE_KEYS).nullable(),
  gates: z.array(studioGateViewSchema),
  blockers: z.array(studioBlockerSchema).max(80),
  products: z.object({
    timeline: z.boolean(),
    treatment: z.boolean(),
    styleLock: z.boolean(),
    styleframes: z.number().int().nonnegative(),
    preview: z.boolean(),
    deliverable: z.boolean(),
    reviewRounds: z.number().int().nonnegative()
  }),
  styleframes: z.array(studioStyleFrameSchema),
  styleframeSheet: z.string().nullable(),
  /** G1 闸门卡要给人看导演案原文（有上限，完整版在 studio/treatment.md） */
  treatmentText: z.string().max(6000).nullable(),
  /** 成本档与这一阶段的 token 用量（stage-cost.jsonl 汇总；估不出就是 0，不编数） */
  budget: z.object({
    tier: z.enum(STUDIO_BUDGET_TIERS),
    label: z.string(),
    /** 拍板：三个档都固定三张，不给「精细档多出几张」 */
    frames: z.literal(3),
    tokensUsed: z.number().int().nonnegative(),
    tokenCap: z.number().int().nonnegative()
  }),
  /** 阶段超时：到点先停手，等人在继续 / 降档 / 停里选一个 */
  timeout: z.object({
    minutes: z.number().nonnegative(),
    ageMinutes: z.number().nonnegative(),
    timedOut: z.boolean(),
    action: z.enum(STUDIO_PAUSE_ACTIONS).nullable(),
    at: z.string().nullable(),
    note: z.string()
  }),
  totalSec: z.number().nonnegative(),
  shots: z.number().int().nonnegative(),
  review: z
    .object({
      rounds: z.number().int().nonnegative(),
      verdict: z.enum(['pass', 'revise', 'escalate']).nullable(),
      consecutiveFailures: z.number().int().nonnegative(),
      requiresHuman: z.boolean(),
      whitewash: z.boolean()
    })
    .nullable(),
  /** 连续两次轮询都判降级才真降：这一轮先如实标出「正在观察」 */
  demoting: z.boolean(),
  updatedAt: z.string()
})
export type StudioStageSnapshot = z.infer<typeof studioStageSnapshotSchema>

/** 主进程读盘后填进来的事实：推导函数的唯一输入 */
export interface StudioStageFacts {
  hasProject: boolean
  hasTimeline: boolean
  scaffolded: boolean
  totalSec: number
  shots: number
  /** STYLE_LOCK 存在且过 preflight 的同一套完整性口径 */
  styleLockComplete: boolean
  hasTreatment: boolean
  treatmentComplete: boolean
  /** 已进工作室流程（gates.json 在盘上） */
  engaged: boolean
  /** 四道闸门经 hash 校验后的有效通过态 */
  gates: Record<StudioGateKey, boolean>
  fast: boolean
  /** preflight 画面类检查有 fail */
  pictureFail: boolean
  /** preflight 声音类检查有 fail */
  soundFail: boolean
  /** qa/text.json 或 qa/bounds.json 有 blocking */
  textBlocking: boolean
  /** qa/art.json 有 blocking */
  artBlocking: boolean
  hasReview: boolean
  reviewPassed: boolean
  /** 审核连续两轮不收敛 / 已升级人工 */
  reviewUnconverged: boolean
  hasDeliverable: boolean
}

const RANK: Record<StudioStage, number> = {
  S0: 0,
  S1: 1,
  S2: 2,
  S3: 3,
  S4: 4,
  S5: 5,
  S6: 6,
  done: 7
}

export function stageRank(stage: StudioStage): number {
  return RANK[stage]
}

/**
 * 磁盘事实 → 阶段（§3 的推导表）。
 *
 * 两条与计划表不同的落地细节：
 * - 成片已存在时不回退到早期阶段：老工程第一次开工作室模式不该从「立项」重走；
 * - 快速通道（G1 上勾了 fast）跳过 treatment 与 G2，但 STYLE_LOCK / 声音 / art-check 照旧。
 */
export function deriveStudioStage(f: StudioStageFacts): StudioStage {
  if (!f.hasProject) return 'S0'
  if (!f.hasTimeline || !f.scaffolded) return 'S0'

  // 已交付：只在等 G4 验收（或已完成）之间摆动；审核没过则退回审片，先修再验收
  if (f.hasDeliverable) {
    if (f.engaged && f.hasReview && !f.reviewPassed) return 'S5'
    return f.engaged && !f.gates.final ? 'S6' : 'done'
  }

  if (f.engaged) {
    if (!f.gates.brief) return 'S1'
    if (!f.fast && !f.treatmentComplete) return 'S1'
  }

  if (!f.styleLockComplete) return 'S2'
  if (f.engaged && !f.fast && !f.gates.style) return 'S2'

  if (f.pictureFail) return 'S3'
  if (f.soundFail) return 'S4'

  if (f.textBlocking || f.artBlocking) return 'S5'
  if (f.engaged) {
    if (f.reviewUnconverged) return 'S5'
    if (!f.fast && f.hasReview && !f.reviewPassed) return 'S5'
    if (!f.gates.preview) return 'S5'
  }

  return 'S6'
}

/** 当前阶段该人决定的闸门；null = 轮不到人 */
export function nextGateOf(stage: StudioStage, fast: boolean): StudioGateKey | null {
  if (stage === 'S1') return 'brief'
  if (stage === 'S2') return fast ? null : 'style'
  if (stage === 'S5') return 'preview'
  if (stage === 'S6') return 'final'
  return null
}

/**
 * 滞后降级：原始推导比已确认阶段更早时，连续两次一致才真降。
 * 返回本轮应对外呈现的阶段 + 是否仍在观察。
 */
export function settleStage(
  committed: StudioStage | null,
  raw: StudioStage,
  pending: { stage: StudioStage; count: number } | null
): { stage: StudioStage; pending: { stage: StudioStage; count: number } | null; demoting: boolean } {
  if (committed === null) return { stage: raw, pending: null, demoting: false }
  if (raw === committed) return { stage: committed, pending: null, demoting: false }
  if (stageRank(raw) > stageRank(committed))
    return { stage: raw, pending: null, demoting: false }
  const count = pending?.stage === raw ? pending.count + 1 : 1
  if (count >= 2) return { stage: raw, pending: null, demoting: false }
  return { stage: committed, pending: { stage: raw, count }, demoting: true }
}
