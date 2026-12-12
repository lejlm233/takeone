/**
 * 工作室模式的阶段机（PLAN-STUDIO-MODE M0/M1）：只读磁盘事实，产出阶段快照与闸门状态。
 *
 * 三条纪律：
 * 1. **只推导，不写画面事实**：`project.json` 一个 stage 字段都不加；
 * 2. 闸门只落人的决定（`studio/gates.json`），AI 通过阶段快照只读看到；
 * 3. 降级有滞后：原始推导连续两次更早才真降，避免源码保存瞬间的 UI 抖动。
 *
 * 读盘口径全部复用既有检查：`preflight`、`qa/text.json`、`qa/bounds.json`、`qa/art.json`、
 * `review/rounds.json`，不另做一套判定。
 */
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import {
  STAGE_TIMEOUT_MIN,
  STUDIO_BUDGET_META,
  STUDIO_BUDGET_FILE_NAME,
  STUDIO_GATE_KEYS,
  STUDIO_GATE_META,
  STUDIO_STAGE_META,
  deriveStudioStage,
  gatePicks,
  nextGateOf,
  settleStage,
  stageTokenCap,
  studioBudgetFileSchema,
  studioGatesFileSchema,
  studioStageSnapshotSchema,
  type StudioBlocker,
  type StudioBudgetFile,
  type StudioBudgetTier,
  type StudioGateKey,
  type StudioGateRecord,
  type StudioGateView,
  type StudioGatesFile,
  type StudioPauseAction,
  type StudioStage,
  type StudioStageFacts,
  type StudioStageSnapshot
} from '../../shared/studio-stage.ts'
import {
  TREATMENT_FILE_NAME,
  treatmentProblems
} from '../../shared/studio-treatment.ts'
import {
  effectiveSize,
  parseProjectJson,
  PROJECT_FILE_NAME,
  type ProjectJson
} from '../../shared/project-schema.ts'
import { parseTimelineSource, type StudioOutline } from '../../shared/studio-outline.ts'
import { runPreflight, type PreflightCheck } from './preflight.ts'
import { studioDirOf } from './locate.ts'
import type { ProjectService } from '../project/store.ts'
import type { StudioService } from './project.ts'
import type { ReviewService } from './verify.ts'

export const GATES_FILE_NAME = 'gates.json'
export const STAGEFRAMES_DIR = 'qa/styleframes'
export const STAGEFRAMES_SHEET = 'qa/styleframes/contact.png'
const SNAPSHOT_TTL_MS = 3000

const PICTURE_CHECK_IDS = new Set([
  'timeline',
  'coverage-gap',
  'coverage-overlap',
  'coverage-tail',
  'coverage',
  'shot-grammar',
  'clip-frames',
  'clip-orphans',
  'asset-missing',
  'video-sar',
  'video-portrait',
  'frame-direction'
])
const SOUND_CHECK_IDS = new Set(['sound-design', 'narration-track'])

/** 工程键：目录名 + 路径短哈希；复制出的工程换了目录，旧闸门自然不继承 */
export function projectKeyOf(dir: string): string {
  const h = createHash('sha1').update(resolve(dir).toLowerCase()).digest('hex').slice(0, 8)
  return `${basename(resolve(dir))}-${h}`
}

function sha1(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

function stampOf(file: string): string | null {
  try {
    const s = statSync(file)
    return `${Math.floor(s.mtimeMs)}-${s.size}`
  } catch {
    return null
  }
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

interface QaFile {
  pass?: unknown
  fatal?: Array<{ kind?: unknown; what?: unknown }>
  issues?: Array<{ kind?: unknown; what?: unknown }>
}

/** qa/*.json 的 blocking：pass === false 才算拦；旧产物没有 pass 字段时不当成通过 */
function qaBlockers(abs: string, label: string, kind: 'text' | 'picture'): StudioBlocker[] {
  if (!existsSync(abs)) return []
  try {
    const raw = JSON.parse(readFileSync(abs, 'utf8')) as QaFile
    if (raw.pass !== false) return []
    const rows = [...(raw.fatal ?? []), ...(raw.issues ?? [])].slice(0, 12)
    if (rows.length === 0) return [{ kind, id: label, label, detail: `${label} 未通过` }]
    return rows.map((r, i) => ({
      kind,
      id: `${label}:${typeof r.kind === 'string' ? r.kind : i}`,
      label: typeof r.kind === 'string' ? r.kind : label,
      detail: typeof r.what === 'string' ? r.what : ''
    }))
  } catch {
    return []
  }
}

export interface GateInput {
  gate: StudioGateKey
  ok: boolean
  /** 单张风格帧（老写法）；与 picks 同时给时以 picks 为准 */
  pick?: string
  /** G2 选的 1–2 张风格帧：第一张作主风格 */
  picks?: string[]
  slug?: string
  fast?: boolean
  reason?: string
}

export interface StageServiceDeps {
  projects: ProjectService
  studio: StudioService
  review?: ReviewService
  /** 测试注入：不真跑 ffprobe */
  preflight?: typeof runPreflight
  now?: () => Date
  /** 设置页的全局成本档；缺省标准。工程里「降档」只覆盖那一个工程 */
  budgetTier?: () => StudioBudgetTier
}

/** `studio/qa/stage-cost.jsonl` 的一行：阶段迁移（kind=stage）或一次 run 的用量（kind=run） */
interface StudioCostEntry {
  kind?: 'stage' | 'run'
  at?: string
  runId?: string
  stage?: StudioStage
  from?: StudioStage
  to?: StudioStage
  wallMs?: number | null
  tokens?: number
  tokensIn?: number
  tokensOut?: number
  costUsd?: number
  turns?: number
  reviewRounds?: number
  buildCount?: number
}

export class StageService {
  private committed = new Map<string, StudioStage>()
  private pending = new Map<string, { stage: StudioStage; count: number }>()
  private lastChangeAt = new Map<string, number | null>()
  private cache = new Map<string, { at: number; snapshot: StudioStageSnapshot }>()

  constructor(private readonly deps: StageServiceDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  /**
   * 闸门文件位置：技能工程已登记就用它的 studio.dir；**还没 scaffold 也认默认位置**，
   * 否则「打开工作室模式」这一步在 S0 无处落盘（scaffold 不要求目录为空，提前建出来无害）。
   */
  private gatesFile(dir: string): string {
    return join(this.deps.studio.studioDirAt(dir) ?? studioDirOf(dir), GATES_FILE_NAME)
  }

  /** 读闸门：文件缺 / 坏 / 属于别的工程都当成「还没进工作室流程」 */
  readGates(dir: string): StudioGatesFile | null {
    const file = this.gatesFile(dir)
    if (!existsSync(file)) return null
    try {
      const parsed = studioGatesFileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
      if (!parsed.success) return null
      return parsed.data.project === projectKeyOf(dir) ? parsed.data : null
    } catch {
      return null
    }
  }

  private saveGates(dir: string, gates: StudioGatesFile): void {
    const file = this.gatesFile(dir)
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(gates, null, 2), 'utf8')
    renameSync(tmp, file)
  }

  /** 旧版 budget.json 读取（预算闸已移除，这里只保留兼容旧工程的只读函数） */
  private budgetFile(dir: string): string {
    return join(this.deps.studio.studioDirAt(dir) ?? studioDirOf(dir), STUDIO_BUDGET_FILE_NAME)
  }

  readBudget(dir: string): StudioBudgetFile | null {
    const file = this.budgetFile(dir)
    if (!existsSync(file)) return null
    try {
      const parsed = studioBudgetFileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  /** 旧版预算落盘（无调用方；预算治理已删除，保留只为不破坏旧工具签名） */
  setBudget(dir: string, tier: StudioBudgetTier, note?: string): StudioBudgetFile {
    const file = this.budgetFile(dir)
    mkdirSync(dirname(file), { recursive: true })
    const data: StudioBudgetFile = {
      version: 1,
      tier,
      at: this.now().toISOString(),
      note: note?.trim() || null
    }
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(tmp, file)
    const gates = this.readGates(dir)
    if (gates) {
      gates.controls = gates.controls ?? { budget: null, pause: null }
      gates.controls.budget = tier
      this.saveGates(dir, gates)
    }
    this.cache.delete(dir)
    return data
  }

  /** 当前工程定过的档：闸门降档 > 开工预算 > null（设置页的全局档只是兜底，不算定过） */
  budgetTierAt(dir: string): StudioBudgetTier | null {
    return this.readGates(dir)?.controls?.budget ?? this.readBudget(dir)?.tier ?? null
  }

  /** 第一次点闸门 = 这个工程正式进工作室流程；此前只读展示、不卡任何工具 */
  private ensureGates(dir: string): StudioGatesFile {
    return this.readGates(dir) ?? {
      version: 1,
      project: projectKeyOf(dir),
      gates: {},
      controls: { budget: null, pause: null }
    }
  }

  /** 源码 / 导演案 / 成片的当前指纹（闸门 hash 失效用） */
  private fingerprints(
    dir: string,
    studioDir: string | null,
    outline: Omit<StudioOutline, 'hasDeliverable'> | null
  ): { brief: string | null; style: string | null; preview: string | null; final: string | null } {
    const lock = outline?.styleLock ?? null
    const lockText = lock
      ? [
          lock.slug,
          lock.palette.join(','),
          lock.type.join(','),
          lock.subtitle,
          lock.moves.join(','),
          lock.signature,
          lock.transitions.join(',')
        ].join('|')
      : ''
    const treatment = studioDir ? readText(join(studioDir, TREATMENT_FILE_NAME)) : ''
    const src = studioDir
      ? ['timeline.js', 'index.html', 'motion.js'].map((n) => readText(join(studioDir, n))).join('\n')
      : ''
    const mp4 = studioDir
      ? (() => {
          try {
            const meta = this.readMeta(dir)
            const rel = meta.deliverable?.mp4
            return rel ? stampOf(resolve(dir, rel)) : null
          } catch {
            return null
          }
        })()
      : null
    return {
      brief: treatment.trim() ? sha1(`brief\n${treatment}`) : null,
      style: lockText ? sha1(`style\n${lockText}`) : null,
      preview: src.trim() ? sha1(`preview\n${src}`) : null,
      final: mp4
    }
  }

  private readMeta(dir: string): ProjectJson {
    const parsed = parseProjectJson(JSON.parse(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')))
    if (!parsed.ok) throw new Error(`project.json 校验被拒：${parsed.errors.join('; ')}`)
    return parsed.project
  }

  /**
   * 闸门有效性：`ok` + hash 未失效。hash 为 null 的老记录先当有效，
   * 产物一出现就补写指纹（只补 null，绝不覆盖已存在的 hash——那才是「产物变过」的证据）。
   */
  private gateViews(
    gates: StudioGatesFile | null,
    prints: ReturnType<StageService['fingerprints']>,
    stylePicksExist: boolean
  ): { views: StudioGateView[]; passed: Record<StudioGateKey, boolean>; backfill: Partial<Record<StudioGateKey, string>> } {
    const passed = { brief: false, style: false, preview: false, final: false }
    const views: StudioGateView[] = []
    const backfill: Partial<Record<StudioGateKey, string>> = {}
    for (const key of STUDIO_GATE_KEYS) {
      const rec: StudioGateRecord | undefined = gates?.gates[key]
      const current = prints[key]
      const stale = Boolean(
        rec?.ok &&
          ((rec.hash && current && rec.hash !== current) ||
            (key === 'style' && gatePicks(rec).length > 0 && !stylePicksExist))
      )
      const ok = Boolean(rec?.ok) && !stale
      passed[key] = ok
      if (ok && rec && !rec.hash && current) backfill[key] = current
      const detail = !rec
        ? '还没做决定'
        : !rec.ok
          ? rec.reason
            ? `已撤销：${rec.reason}`
            : '已撤销'
          : stale
            ? '产物改过了，这道闸门需要重新确认'
            : '已认可'
      views.push({
        key,
        title: STUDIO_GATE_META[key].title,
        question: STUDIO_GATE_META[key].question,
        due: false,
        passed: ok,
        stale,
        fast: Boolean(rec?.fast),
        at: rec?.at ?? null,
        pick: rec?.pick ?? null,
        picks: gatePicks(rec),
        slug: rec?.slug ?? null,
        detail
      })
    }
    return { views, passed, backfill }
  }

  private styleFrames(studioDir: string | null): { frames: Array<{ name: string; path: string }>; sheet: string | null } {
    if (!studioDir) return { frames: [], sheet: null }
    const dir = join(studioDir, ...STAGEFRAMES_DIR.split('/'), 'contact')
    let names: string[] = []
    try {
      names = readdirSync(dir)
        .filter((n) => n.toLowerCase().endsWith('.png'))
        .sort()
    } catch {
      // 还没出过帧
    }
    const sheetAbs = join(studioDir, ...STAGEFRAMES_SHEET.split('/'))
    const frames = names.map((n) => ({ name: n.replace(/_t[\d.]+\.png$/i, ''), path: `${STAGEFRAMES_DIR}/contact/${n}` }))
    return { frames, sheet: existsSync(sheetAbs) ? STAGEFRAMES_SHEET : null }
  }

  private factsOf(dir: string): {
    facts: StudioStageFacts
    outline: Omit<StudioOutline, 'hasDeliverable'> | null
    studioDir: string | null
    treatmentText: string | null
    preflightChecks: PreflightCheck[]
    review: StudioStageSnapshot['review']
    styleframes: Array<{ name: string; path: string }>
    styleframeSheet: string | null
    gates: StudioGatesFile | null
  } {
    const base: StudioStageFacts = {
      hasProject: false,
      hasTimeline: false,
      scaffolded: false,
      totalSec: 0,
      shots: 0,
      styleLockComplete: false,
      hasTreatment: false,
      treatmentComplete: false,
      engaged: false,
      gates: { brief: false, style: false, preview: false, final: false },
      fast: false,
      pictureFail: false,
      soundFail: false,
      textBlocking: false,
      artBlocking: false,
      hasReview: false,
      reviewPassed: false,
      reviewUnconverged: false,
      hasDeliverable: false
    }
    let studioDir: string | null = null
    let outline: Omit<StudioOutline, 'hasDeliverable'> | null = null
    let treatmentText: string | null = null
    let checks: PreflightCheck[] = []
    let review: StudioStageSnapshot['review'] = null
    let styleframes: Array<{ name: string; path: string }> = []
    let styleframeSheet: string | null = null
    let gates: StudioGatesFile | null = null
    try {
      studioDir = this.deps.studio.studioDirAt(dir)
    } catch {
      return { facts: base, outline, studioDir, treatmentText, preflightChecks: checks, review, styleframes, styleframeSheet, gates }
    }
    const meta = (() => {
      try {
        return this.readMeta(dir)
      } catch {
        return null
      }
    })()
    base.hasProject = Boolean(meta)
    base.scaffolded = Boolean(studioDir && existsSync(join(studioDir, 'build.sh')))
    const timelineFile = studioDir ? join(studioDir, 'timeline.js') : null
    base.hasTimeline = Boolean(timelineFile && existsSync(timelineFile))
    if (studioDir && base.hasTimeline) {
      const scoreFile = join(studioDir, 'score.mjs')
      outline = parseTimelineSource(readText(timelineFile!), readText(scoreFile))
      base.totalSec = outline.totalSec
      base.shots = outline.shots.length
    }
    const treatment = studioDir ? readText(join(studioDir, TREATMENT_FILE_NAME)) : ''
    base.hasTreatment = treatment.trim().length > 0
    base.treatmentComplete = base.hasTreatment && treatmentProblems(treatment).length === 0
    treatmentText = treatment.trim() ? treatment.slice(0, 6000) : null

    gates = this.readGates(dir)
    base.engaged = Boolean(gates)
    base.fast = Boolean(gates?.gates.brief?.fast)

    if (meta && studioDir) {
      try {
        const size = effectiveSize({ format: meta.format, size: meta.size ?? undefined })
        const pre = (this.deps.preflight ?? runPreflight)({
          projectDir: dir,
          studioAbs: studioDir,
          size,
          ffprobe: this.deps.projects.binPaths().ffprobe,
          fps: outline?.fps
        })
        checks = pre.checks
        base.pictureFail = checks.some((c) => PICTURE_CHECK_IDS.has(c.id) && c.status === 'fail')
        base.soundFail = checks.some((c) => SOUND_CHECK_IDS.has(c.id) && c.status === 'fail')
        base.styleLockComplete = checks.some((c) => c.id === 'style-lock' && c.status === 'pass')
      } catch {
        // 检查起不来（ffprobe 缺失 / 源码半截）不当通过：后面按 S3 兜
        base.pictureFail = true
      }
    }

    const qaDir = studioDir ? join(studioDir, 'qa') : null
    base.textBlocking = Boolean(
      qaDir &&
        (qaBlockers(join(qaDir, 'text.json'), '文字', 'text').length ||
          qaBlockers(join(qaDir, 'bounds.json'), '出画', 'text').length)
    )
    base.artBlocking = Boolean(qaDir && qaBlockers(join(qaDir, 'art.json'), '画面', 'picture').length)

    if (studioDir) {
      styleframes = this.styleFrames(studioDir).frames
      styleframeSheet = this.styleFrames(studioDir).sheet
    }

    if (this.deps.review) {
      try {
        const o = this.deps.review.overview(dir)
        const last = o.report
        review = {
          rounds: o.history.length,
          verdict: last?.verdict ?? null,
          consecutiveFailures: last?.consecutiveFailures ?? 0,
          requiresHuman: Boolean(last?.requiresHuman),
          whitewash: o.whitewash
        }
        base.hasReview = o.history.length > 0
        base.reviewPassed = Boolean(last && last.verdict === 'pass' && last.ok)
        base.reviewUnconverged = Boolean(
          last && (last.requiresHuman || last.consecutiveFailures >= 2)
        )
      } catch {
        // 审核文件坏：当作没审过，不冒充通过
      }
    }

    if (meta?.deliverable?.mp4) {
      try {
        base.hasDeliverable = existsSync(resolve(dir, meta.deliverable.mp4))
      } catch {
        base.hasDeliverable = false
      }
    }
    return { facts: base, outline, studioDir, treatmentText, preflightChecks: checks, review, styleframes, styleframeSheet, gates }
  }

  /** 阶段成本流水：坏行跳过，不让一条手写错误把整段账弄没 */
  private costLedger(studioDir: string | null): StudioCostEntry[] {
    if (!studioDir) return []
    try {
      const text = readFileSync(join(studioDir, 'qa', 'stage-cost.jsonl'), 'utf8')
      const out: StudioCostEntry[] = []
      for (const line of text.split('\n')) {
        const t = line.trim()
        if (!t) continue
        try {
          const rec = JSON.parse(t) as StudioCostEntry
          if (rec && typeof rec === 'object') out.push(rec)
        } catch {
          // 半行（进程被杀）不算账
        }
      }
      return out
    } catch {
      return []
    }
  }

  /** 进入当前阶段的时间：优先取最后一次「迁入」流水；还没迁过就用 engage 落下的 gates.json mtime */
  private stageEnteredAt(
    dir: string,
    stage: StudioStage,
    entries: StudioCostEntry[]
  ): number | null {
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i]!
      if ((e.kind ?? 'stage') !== 'stage' || e.to !== stage || !e.at) continue
      const t = Date.parse(e.at)
      if (Number.isFinite(t)) return t
    }
    try {
      return statSync(this.gatesFile(dir)).mtimeMs
    } catch {
      return null
    }
  }

  /** 成本档 + 当前阶段用量：给 UI 的 snapshot 与 agent 的刹车共用一份口径 */
  private budgetOf(
    dir: string,
    gates: StudioGatesFile | null,
    stage: StudioStage,
    entries: StudioCostEntry[]
  ): {
    tier: StudioBudgetTier
    tokensUsed: number
    tokenCap: number
    timeoutMin: number
    ageMinutes: number
    timedOut: boolean
    pauseAction: StudioPauseAction | null
    pauseAt: string | null
    note: string
  } {
    const tier: StudioBudgetTier =
      gates?.controls?.budget ??
      this.readBudget(dir)?.tier ??
      this.deps.budgetTier?.() ??
      'standard'
    const tokenCap = stageTokenCap(stage, tier)
    const tokensUsed = entries.reduce(
      (n, e) => (e.kind === 'run' && e.stage === stage ? n + (e.tokens ?? 0) : n),
      0
    )
    const pause =
      gates?.controls?.pause && gates.controls.pause.stage === stage ? gates.controls.pause : null
    const enteredAt = this.stageEnteredAt(dir, stage, entries)
    const restartAt =
      pause && pause.action !== 'stop' ? Date.parse(pause.at) : Number.NaN
    const base = enteredAt ?? this.now().getTime()
    const from =
      Number.isFinite(restartAt) && restartAt > base ? restartAt : base
    const timeoutMin = STAGE_TIMEOUT_MIN[stage]
    const ageMinutes = timeoutMin > 0 ? Math.max(0, (this.now().getTime() - from) / 60_000) : 0
    const timedOut = timeoutMin > 0 && ageMinutes >= timeoutMin
    const note = timedOut
      ? pause?.action === 'stop'
        ? '已按你的选择停下：点继续或降档才会再动。'
        : '到点暂停：继续 / 降档 / 停，选一个再动。'
      : ''
    return {
      tier,
      tokensUsed,
      tokenCap,
      timeoutMin,
      ageMinutes,
      timedOut,
      pauseAction: pause?.action ?? null,
      pauseAt: pause?.at ?? null,
      note
    }
  }

  /** 只读快照：UI 轮询、AI 系统提示、外部 get_status 共用这一份 */
  snapshot(dirOpt?: string): StudioStageSnapshot {
    const dir = dirOpt ?? this.deps.projects.currentDir()
    const cached = this.cache.get(dir)
    if (cached && Date.now() - cached.at < SNAPSHOT_TTL_MS) return cached.snapshot
    const { facts, outline, studioDir, treatmentText, preflightChecks, review, styleframes, styleframeSheet, gates } =
      this.factsOf(dir)
    const prints = this.fingerprints(dir, studioDir, outline)
    const stylePicks = gatePicks(gates?.gates.style)
    const picksRoot = studioDir
    const stylePicksExist =
      picksRoot !== null &&
      stylePicks.length > 0 &&
      stylePicks.every((p) => existsSync(resolve(picksRoot, p)))
    const views = this.gateViews(gates, prints, stylePicksExist)
    const derived = deriveStudioStage({ ...facts, gates: views.passed })

    // 滞后：降级要连续两次
    const prev = this.committed.get(dir) ?? null
    const settled = settleStage(prev, derived, this.pending.get(dir) ?? null)
    if (settled.pending) this.pending.set(dir, settled.pending)
    else this.pending.delete(dir)
    const stage = settled.stage
    if (prev !== stage) {
      this.committed.set(dir, stage)
      if (prev !== null) this.recordTransition(dir, studioDir, prev, stage)
    }

    // 闸门指纹补写：只补 null，不覆盖已有 hash
    const backfill = views.backfill
    if (gates && Object.keys(backfill).length) {
      for (const key of STUDIO_GATE_KEYS) {
        const h = backfill[key]
        const rec = gates.gates[key]
        if (h && rec) gates.gates[key] = { ...rec, hash: h }
      }
      try {
        this.saveGates(dir, gates)
      } catch {
        // 写不进盘不影响这一轮展示
      }
    }

    const nextGate = nextGateOf(stage, facts.fast)
    for (const v of views.views) v.due = v.key === nextGate
    const blockers = this.blockersOf(studioDir!, facts, preflightChecks, views.views, nextGate)
    const cost = this.budgetOf(dir, gates, stage, this.costLedger(studioDir))
    const snapshot = studioStageSnapshotSchema.parse({
      version: 1,
      dir,
      stage,
      label: STUDIO_STAGE_META[stage].title,
      aim: STUDIO_STAGE_META[stage].aim,
      engaged: facts.engaged,
      fast: facts.fast,
      nextGate,
      gates: views.views,
      blockers,
      products: {
        timeline: facts.hasTimeline,
        treatment: facts.hasTreatment,
        styleLock: facts.styleLockComplete,
        styleframes: styleframes.length,
        preview: this.previewClips(studioDir).length > 0,
        deliverable: facts.hasDeliverable,
        reviewRounds: review?.rounds ?? 0
      },
      styleframes,
      styleframeSheet,
      treatmentText,
      budget: {
        tier: cost.tier,
        label: STUDIO_BUDGET_META[cost.tier].label,
        frames: STUDIO_BUDGET_META[cost.tier].frames,
        tokensUsed: cost.tokensUsed,
        tokenCap: cost.tokenCap
      },
      timeout: {
        minutes: cost.timeoutMin,
        ageMinutes: Math.round(cost.ageMinutes * 10) / 10,
        timedOut: cost.timedOut,
        action: cost.pauseAction,
        at: cost.pauseAt,
        note: cost.note
      },
      totalSec: facts.totalSec,
      shots: facts.shots,
      review,
      demoting: settled.demoting,
      updatedAt: this.now().toISOString()
    })
    this.cache.set(dir, { at: Date.now(), snapshot })
    return snapshot
  }

  private previewClips(studioDir: string | null): string[] {
    if (!studioDir) return []
    try {
      const dir = join(studioDir, 'preview')
      return readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.mp4'))
    } catch {
      return []
    }
  }

  private blockersOf(
    studioDir: string,
    facts: StudioStageFacts,
    checks: PreflightCheck[],
    views: StudioGateView[],
    nextGate: StudioGateKey | null
  ): StudioBlocker[] {
    const out: StudioBlocker[] = []
    if (!facts.hasTimeline) {
      out.push({
        kind: 'picture',
        id: 'timeline',
        label: '时间轴',
        detail: '技能工程里还没有 timeline.js：先 scaffold_project'
      })
      return out
    }
    const gate = views.find((v) => v.key === nextGate)
    if (gate && !gate.passed) {
      out.push({
        kind: gate.key === 'brief' ? 'brief' : gate.key === 'style' ? 'style' : 'gate',
        id: `gate:${gate.key}`,
        label: `等${gate.title}`,
        detail: gate.question
      })
    }
    if (facts.engaged && !facts.fast && !facts.treatmentComplete) {
      const problems = treatmentProblems(readText(join(studioDir, TREATMENT_FILE_NAME)))
      out.push({
        kind: 'brief',
        id: 'treatment',
        label: '导演案',
        detail: problems.length ? problems.join('；') : '还没有 studio/treatment.md'
      })
    }
    for (const c of checks)
      if (c.status === 'fail')
        out.push({
          kind: SOUND_CHECK_IDS.has(c.id) ? 'sound' : 'picture',
          id: c.id,
          label: c.label,
          detail: c.detail
        })
    const qaDir = join(studioDir, 'qa')
    out.push(...qaBlockers(join(qaDir, 'text.json'), '文字', 'text'))
    out.push(...qaBlockers(join(qaDir, 'bounds.json'), '出画', 'text'))
    out.push(...qaBlockers(join(qaDir, 'art.json'), '画面', 'picture'))
    if (facts.reviewUnconverged)
      out.push({
        kind: 'review',
        id: 'review:unconverged',
        label: '审核不收敛',
        detail: '连续两轮同一问题没解决：停下来问人，别再自动返修'
      })
    else if (facts.engaged && !facts.fast && facts.hasReview && !facts.reviewPassed)
      out.push({
        kind: 'review',
        id: 'review:failed',
        label: '审核',
        detail: '最近一轮审核没过'
      })
    return out.slice(0, 80)
  }

  /** 阶段迁移落两处：账本（人看）与 stage-cost.jsonl（成本按阶段汇总） */
  private recordTransition(
    dir: string,
    studioDir: string | null,
    from: StudioStage,
    to: StudioStage
  ): void {
    const now = this.now()
    try {
      this.deps.projects.noteAt(dir, 'stage', from, to, 'host')
    } catch {
      // 账本写不进不影响阶段
    }
    if (!studioDir) return
    const prevAt = this.lastChangeAt.get(dir) ?? null
    this.lastChangeAt.set(dir, now.getTime())
    let reviewRounds = 0
    let buildCount = 0
    try {
      const o = this.deps.review?.overview(dir)
      reviewRounds = o?.history.length ?? 0
      buildCount = o?.history.filter((r) => r.origin === 'machine').length ?? 0
    } catch {
      // 审核文件坏：只记阶段墙钟，不编轮次
    }
    const spent = this.costLedger(studioDir).reduce<{ tokensIn: number; tokensOut: number }>(
      (acc, e) => {
        if (e.kind !== 'run' || e.stage !== from) return acc
        return {
          tokensIn: acc.tokensIn + (e.tokensIn ?? 0),
          tokensOut: acc.tokensOut + (e.tokensOut ?? 0)
        }
      },
      { tokensIn: 0, tokensOut: 0 }
    )
    try {
      const qa = join(studioDir, 'qa')
      mkdirSync(qa, { recursive: true })
      appendFileSync(
        join(qa, 'stage-cost.jsonl'),
        JSON.stringify({
          kind: 'stage',
          at: now.toISOString(),
          from,
          to,
          wallMs: prevAt === null ? null : now.getTime() - prevAt,
          ...spent,
          reviewRounds,
          buildCount
        }) + '\n',
        'utf8'
      )
    } catch {
      // 成本流水是旁证，写不进不挡阶段
    }
  }

  /**
   * 一次 run 的用量记到当前阶段（agent 收尾时调）：下一轮刹车与 UI 预算条都读这份账。
   * 定过开工预算的普通对话工程也落这笔——预算要能真的刹住，不能只在工作室流程里生效。
   */
  recordRun(
    dir: string,
    info: {
      runId: string
      tokens: number
      tokensIn: number
      tokensOut: number
      costUsd: number
      turns: number
    }
  ): void {
    let studioDir: string | null
    try {
      studioDir = this.deps.studio.studioDirAt(dir)
    } catch {
      return
    }
    if (!studioDir || (!this.readGates(dir) && !this.readBudget(dir))) return
    let stage: StudioStage
    try {
      stage = this.snapshot(dir).stage
    } catch {
      return
    }
    try {
      const qa = join(studioDir, 'qa')
      mkdirSync(qa, { recursive: true })
      appendFileSync(
        join(qa, 'stage-cost.jsonl'),
        JSON.stringify({
          kind: 'run',
          at: this.now().toISOString(),
          stage,
          ...info
        }) + '\n',
        'utf8'
      )
      this.cache.delete(dir)
    } catch {
      // 成本流水是旁证
    }
  }

  /** agent 每回合刹车：token 是否到本阶段上限（没定预算的普通对话返回 null） */
  budgetState(
    dir: string
  ): { stage: StudioStage; tier: StudioBudgetTier; tokensUsed: number; tokenCap: number } | null {
    try {
      if (!this.readGates(dir) && !this.readBudget(dir)) return null
      const snap = this.snapshot(dir)
      return {
        stage: snap.stage,
        tier: snap.budget.tier,
        tokensUsed: snap.budget.tokensUsed,
        tokenCap: snap.budget.tokenCap
      }
    } catch {
      return null
    }
  }

  /** 阶段超时 / 用户选「停」：agent 应在下一回合收手（null = 可以继续） */
  haltReason(dir: string): string | null {
    try {
      const snap = this.snapshot(dir)
      if (!snap.engaged || !snap.timeout.timedOut) return null
      const age = Math.floor(snap.timeout.ageMinutes)
      if (snap.timeout.action === 'stop')
        return `阶段 ${snap.stage} 已按你的选择停下（已跑 ${age} 分钟）：等你点继续 / 降档`
      return `阶段 ${snap.stage} 已跑 ${age} 分钟（上限 ${snap.timeout.minutes}）：先停手，等用户选继续 / 降档 / 停`
    } catch {
      return null
    }
  }

  /** 超时三选一：继续（重新计时）/ 降档（本工程改省档并重新计时）/ 停（保持暂停） */
  setPause(dir: string, action: StudioPauseAction): StudioStageSnapshot {
    const snap = this.snapshot(dir)
    if (!snap.engaged) throw new Error('这个工程还没进工作室流程：先打开工作室模式')
    const gates = this.ensureGates(dir)
    const controls = gates.controls ?? { budget: null, pause: null }
    if (action === 'lean') controls.budget = 'lean'
    controls.pause = { stage: snap.stage, action, at: this.now().toISOString() }
    gates.controls = controls
    this.saveGates(dir, gates)
    this.cache.delete(dir)
    return this.snapshot(dir)
  }

  /**
   * 阶段 token 记账清零（2026-11-22 霓虹实战沉淀）：S6 这类交付阶段按阶段累计 run 流水，
   * 长上下文修复轮每轮重读上千行画面代码（单轮 2-5 万 tokens），几轮就顶格、每轮几秒即 held。
   * 一键清当前阶段的 run 记账；被清走的条目先留档到 `stage-cost.jsonl.bak`（带时间戳头、
   * 追加不覆盖），账目可复核——这是给用户的运维出口，不改记账口径本身。
   */
  resetBudgetLedger(dirOpt?: string): StudioStageSnapshot {
    const dir = dirOpt ?? this.deps.projects.currentDir()
    const snap = this.snapshot(dir)
    // 旧版运维出口（已无调用方）：预算闸移除后不再有 held_budget，这里只保留兼容签名。
    if (!snap.engaged && !this.readBudget(dir))
      throw new Error('这个工程还没定开工预算：不需要清零')
    const stage = snap.stage
    const ledgerPath = join(dir, 'studio', 'qa', 'stage-cost.jsonl')
    try {
      const text = readFileSync(ledgerPath, 'utf8')
      const kept: string[] = []
      const removed: string[] = []
      for (const line of text.split('\n')) {
        const t = line.trim()
        if (!t) continue
        let drop = false
        try {
          const rec = JSON.parse(t) as StudioCostEntry
          drop = rec.kind === 'run' && rec.stage === stage
        } catch {
          // 半行（进程被杀）不算账，原样保留
        }
        ;(drop ? removed : kept).push(t)
      }
      if (removed.length) {
        const bak = existsSync(`${ledgerPath}.bak`) ? readFileSync(`${ledgerPath}.bak`, 'utf8') : ''
        writeFileSync(
          `${ledgerPath}.bak`,
          `${bak}${bak && !bak.endsWith('\n') ? '\n' : ''}# reset ${this.now().toISOString()} stage=${stage}（${removed.length} 条 run 流水移出额度）\n${removed.join('\n')}\n`,
          'utf8'
        )
        writeFileSync(ledgerPath, `${kept.join('\n')}\n`, 'utf8')
      }
    } catch {
      // 台账不存在 / 不可读 = 没有额度问题要清，直接回快照
    }
    this.cache.delete(dir)
    return this.snapshot(dir)
  }

  /**
   * 打开工作室模式 = 这个工程正式进流程：先落一份空 `gates.json`。
   * 幂等；此后 G1 开始生效（已有成片的工程直接停在 S6 等验收，不回退重走）。
   */
  engage(dirOpt?: string): StudioStageSnapshot {
    const dir = dirOpt ?? this.deps.projects.currentDir()
    this.saveGates(dir, this.ensureGates(dir))
    this.cache.delete(dir)
    this.committed.delete(dir)
    this.pending.delete(dir)
    return this.snapshot(dir)
  }

  /** 人点闸门（认可 / 选帧 / 出片 / 验收 / 撤销） */
  setGate(dirOpt: string | undefined, input: GateInput): StudioStageSnapshot {
    const dir = dirOpt ?? this.deps.projects.currentDir()
    const snap = this.snapshot(dir)
    const gates = this.ensureGates(dir)
    const prev = gates.gates[input.gate]
    const now = this.now().toISOString()
    if (!input.ok) {
      gates.gates[input.gate] = {
        ok: false,
        at: prev?.at ?? null,
        hash: prev?.hash ?? null,
        pick: prev?.pick ?? null,
        picks: prev?.picks ?? [],
        slug: prev?.slug ?? null,
        fast: prev?.fast ?? false,
        revokedAt: now,
        reason: input.reason?.trim() || null
      }
      this.saveGates(dir, gates)
      this.cache.delete(dir)
      return this.snapshot(dir)
    }

    if (input.gate === 'brief') {
      if (!input.fast && !snap.products.treatment)
        throw new Error('还没有 studio/treatment.md：先让 AI 把导演案写进盘，再点认可')
      if (!input.fast && snap.blockers.some((b) => b.id === 'treatment'))
        throw new Error(`导演案还不完整：${snap.blockers.find((b) => b.id === 'treatment')?.detail ?? ''}`)
      gates.gates.brief = {
        ok: true,
        at: now,
        hash: input.fast ? 'fast' : this.fingerprints(dir, this.deps.studio.studioDirAt(dir), null).brief,
        pick: null,
        picks: [],
        slug: null,
        fast: Boolean(input.fast),
        revokedAt: null,
        reason: null
      }
    } else if (input.gate === 'style') {
      const studioDir = this.deps.studio.studioDirAt(dir)
      if (!studioDir) throw new Error('技能工程还没初始化')
      // 1–2 张：老客户端传 pick，新客户端传 picks；同时给时以 picks 为准。
      // 第一张永远是主风格，顺序有意义，所以去重后保持原顺序，不排序。
      const requested = (input.picks?.length ? input.picks : input.pick ? [input.pick] : [])
        .map((p) => p.trim())
        .filter(Boolean)
      const uniq = [...new Set(requested)]
      if (uniq.length === 0)
        throw new Error(
          'G2 要选 1–2 张风格帧：picks 传 qa/styleframes/contact/<name>_t<sec>.png'
        )
      if (uniq.length > 2)
        throw new Error(
          'G2 最多选两张风格帧：选一张 = 全片一个风格，选两张 = 第一张主风格、第二张按镜头混用'
        )
      const root = resolve(studioDir)
      const rels = uniq.map((p) => {
        const abs = resolve(studioDir, p)
        if (abs !== root && !abs.startsWith(root + sep)) throw new Error('风格帧路径越界')
        const rel = relative(root, abs).split(sep).join('/')
        if (!rel.startsWith(`${STAGEFRAMES_DIR}/`))
          throw new Error('风格帧只能从 studio/qa/styleframes/ 里选')
        if (!existsSync(abs)) throw new Error(`这张风格帧不在盘上：${p}`)
        return rel
      })
      const slug =
        input.slug?.trim() || basename(rels[0]).replace(/_t[\d.]+\.png$/i, '') || null
      const outline = (() => {
        const t = readText(join(studioDir, 'timeline.js'))
        return t ? parseTimelineSource(t, readText(join(studioDir, 'score.mjs'))) : null
      })()
      gates.gates.style = {
        ok: true,
        at: now,
        hash: this.fingerprints(dir, studioDir, outline).style,
        pick: rels[0],
        picks: rels,
        slug,
        fast: false,
        revokedAt: null,
        reason: null
      }
    } else if (input.gate === 'preview') {
      if (snap.stage !== 'S5') {
        const why = snap.blockers
          .filter((b) => b.id !== 'gate:preview')
          .slice(0, 6)
          .map((b) => `${b.label}：${b.detail}`)
          .join('；')
        throw new Error(`还没到可以出片（当前 ${snap.stage} ${snap.label}）${why ? `：${why}` : ''}`)
      }
      gates.gates.preview = {
        ok: true,
        at: now,
        hash: this.fingerprints(dir, this.deps.studio.studioDirAt(dir), null).preview,
        pick: null,
        picks: [],
        slug: null,
        fast: false,
        revokedAt: null,
        reason: null
      }
    } else {
      if (!snap.products.deliverable)
        throw new Error('还没有成片：先让 AI 跑 run_build，再点验收')
      gates.gates.final = {
        ok: true,
        at: now,
        hash: this.fingerprints(dir, this.deps.studio.studioDirAt(dir), null).final,
        pick: null,
        picks: [],
        slug: null,
        fast: false,
        revokedAt: null,
        reason: null
      }
    }
    this.saveGates(dir, gates)
    this.cache.delete(dir)
    return this.snapshot(dir)
  }

  /**
   * `run_build` 的工作室模式前置：没进流程（没有 gates.json）就保持旧行为；
   * 进了流程必须到 S6（所有机器检查与 G3 都过）。
   */
  buildGateProblem(dir?: string): string | null {
    const d = dir ?? this.deps.projects.currentDir()
    let snap: StudioStageSnapshot
    try {
      snap = this.snapshot(d)
    } catch {
      return null
    }
    if (!snap.engaged) return null
    if (snap.stage === 'S6' || snap.stage === 'done') return null
    const why = snap.blockers
      .slice(0, 6)
      .map((b) => `${b.label}${b.detail ? `（${b.detail}）` : ''}`)
      .join('；')
    return `工作室模式还没到可以出片：当前 ${snap.stage} ${snap.label}${why ? `，还差 ${why}` : ''}`
  }

  /** 系统提示用的一段短上下文：阶段、下一道闸门、阻塞项（无任何预算口径） */
  promptNote(dir: string): string | null {
    // 没进工作室流程就没有阶段上下文：不跑 preflight（普通对话每轮都读一次，要够轻）
    if (!this.readGates(dir)) return null
    let snap: StudioStageSnapshot
    try {
      snap = this.snapshot(dir)
    } catch {
      return null
    }
    if (!snap.engaged) return null
    const lines = [
      `【工作室模式 · 当前 ${snap.stage} ${snap.label}】`,
      `这一阶段要做的：${snap.aim}。`,
      snap.nextGate
        ? `下一步是让人决定「${STUDIO_GATE_META[snap.nextGate].title}」：${STUDIO_GATE_META[snap.nextGate].question}在此之前不要越过它。`
        : '这一步轮不到人：把机器检查做绿，阶段会自己推进。',
      '阶段由磁盘产物推导，不用你自报完成；结论写进对应产物（treatment / timeline.js / score.mjs），不要只留在聊天里。'
    ]
    const blockers = snap.blockers.slice(0, 6)
    if (blockers.length)
      lines.push(
        '当前阻塞：' +
          blockers.map((b) => `${b.label}${b.detail ? `（${b.detail}）` : ''}`).join('；')
      )
    // 人已经选了风格帧：AI 写 STYLE_LOCK 要按这些帧定调，别自己另编一个方向
    const style = snap.gates.find((g) => g.key === 'style')
    const stylePicks = gatePicks(style ?? null)
    if (stylePicks.length > 0 && !style?.stale) {
      const dirs = stylePicks.map(
        (p) => basename(p).replace(/_t[\d.]+\.png$/i, '') || p
      )
      if (stylePicks.length === 1) {
        lines.push(
          `用户已选定风格帧：${stylePicks[0]}${style?.slug ? `（方向 ${style.slug}）` : ''}。` +
            '写 STYLE_LOCK 时按这张的配色、字体与动作定调，不要另起一个方向。'
        )
      } else if (new Set(dirs).size === 1) {
        // 同一方向的第 3 秒 / 第 10 秒：人看中的是这套风格的多个瞬间，不是两个风格。
        lines.push(
          `用户已选定同一方向的两张风格帧：${stylePicks.join(' / ')}（方向 ${dirs[0]}）。` +
            '把这两帧共同的配色、字体与动作写成一套 STYLE_LOCK；不要因为选了两张就注册第二个风格。'
        )
      } else {
        lines.push(
          `用户已选定两张风格帧：${stylePicks[0]}（方向 ${dirs[0]}）、${stylePicks[1]}（方向 ${dirs[1]}）。` +
            '以第一张为主风格写 STYLE_LOCK；第二张注册进 STYLE_SET（key 用第二张的方向名），在合适的连续镜头里按镜头混用；' +
            '两套共享至少一个色值或字族，切换处用共同转场，不要另起第三个方向。'
        )
      }
    }
    // 配音链前置提醒（2026-11-22 霓虹实战：出片后才发现 synth 混音里没有旁白，返工一整轮）：
    // 「synth 只混本工程有的声音」——任务书要配音就必须先走 TTS，不能只写乐谱。
    lines.push(
      '【配音链】任务书要求配音/旁白时，出片前必须走完整链：tts_synthesize 逐句合成（落工程根 audio/）→ ' +
        'write_studio_file 写 studio/audio/narration.json（逐句起止时间）→ score.mjs 的 voice 总线（S.narration + S.load）。' +
        '只跑 audio=synth 而没有 narration.json，成片和预览都只有配乐没有人声；预览音源 studio/audio/final.wav 由 build 成功后自动落盘，不用你写。'
    )
    if (snap.timeout.timedOut)
      lines.push(
        snap.timeout.action === 'stop'
          ? '【已暂停】用户选择停下：不要继续调用工具或出片，等用户再点继续 / 降档。'
          : `【超时暂停】本阶段已跑 ${Math.floor(snap.timeout.ageMinutes)} 分钟（上限 ${snap.timeout.minutes}）：先停手，等用户选继续 / 降档 / 停。`
      )
    return lines.join('\n')
  }

  /** 测试用：清掉内存里的滞后与缓存 */
  resetForTest(opts: { keepStage?: boolean } = {}): void {
    if (!opts.keepStage) {
      this.committed.clear()
      this.pending.clear()
    }
    this.lastChangeAt.clear()
    this.cache.clear()
  }
}
