/**
 * 独立审核报告（P3-1）：把「技术验收文本 + 导出材料」结构化成一份可回放的报告。
 *
 * 与 P2 的 StudioService.verify() 分工：那边只负责跑 `inspect.mjs qa` 并回 BuildResult，
 * 这里负责**证据、轮次、结论与升级**：报告落在 <工程>/review/，不写 project.json
 * （§5.1：工程只存索引，审核报告是过程材料，不是画面状态）。
 *
 * 读得到的材料全在技能工程的 qa/ 目录：final-sheet.png / final-phone.png / text.json /
 * text-t*.png / final-audio-wave.png 与 runner 日志里的 qa 文本。技能里没有 readcheck.mjs
 * （本机实测），所以它是可选材料：有就收，没有就在 missing 之外如实标注，绝不假装有。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { BuildResult, VerifyReport } from '../../shared/skill-protocol.ts'
import { parseQaText } from '../../shared/skill-protocol.ts'
import {
  decideReviewVerdict,
  hasBlockingIssue,
  issuesFromMaterials,
  issuesFromOpinion,
  issuesFromQa,
  isWhitewash,
  nextFailureCount,
  nextZeroIssueStreak,
  reviewOverviewSchema,
  reviewReportSchema,
  type ReviewIssue,
  type ReviewMaterials,
  type ReviewOpinion,
  type ReviewOverview,
  type ReviewReport
} from '../../shared/review-protocol.ts'
import { isWithinProject, studioDirRef } from './locate.ts'
import type { ProjectService } from '../project/store.ts'
import type { StudioService } from './project.ts'

export const REVIEW_FILE_KINDS = ['sheet', 'phone', 'text', 'wave', 'spectrum'] as const
export type ReviewFileKind = (typeof REVIEW_FILE_KINDS)[number]

interface Ledger {
  zeroIssueStreak: number
  lastProject: string
  reviewedFilms: number
}

const EMPTY_LEDGER: Ledger = { zeroIssueStreak: 0, lastProject: '', reviewedFilms: 0 }
const HISTORY_LIMIT = 30
/** 硬证据：成片、验收拼图、qa 日志。text.json / 文字框景图是 TEXTCHECK 可选产物，不算缺 */
const REQUIRED_MATERIALS = ['mp4', 'sheet', 'qaLog'] as const

export class ReviewService {
  constructor(
    private readonly projects: ProjectService,
    private readonly studio: StudioService,
    /** 全局「连续零 issue」计数放 userData，跨工程才数得出来；单测可指向临时目录 */
    private readonly ledgerDir: string,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  private reviewDir(dir: string): string {
    return join(dir, 'review')
  }

  private studioDir(dir: string): string | null {
    return this.studio.studioDirAt(dir)
  }

  private rel(...parts: string[]): string {
    return [studioDirRef(), ...parts].join('/')
  }

  private readJson<T>(file: string, parse: (raw: unknown) => T | null): T | null {
    if (!existsSync(file)) return null
    try {
      return parse(JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      return null
    }
  }

  private ledger(): Ledger {
    return (
      this.readJson(join(this.ledgerDir, 'review-ledger.json'), (raw) => {
        if (typeof raw !== 'object' || raw === null) return null
        const r = raw as Partial<Ledger>
        if (typeof r.zeroIssueStreak !== 'number' || typeof r.lastProject !== 'string') return null
        return {
          zeroIssueStreak: Math.max(0, Math.floor(r.zeroIssueStreak)),
          lastProject: r.lastProject,
          reviewedFilms: typeof r.reviewedFilms === 'number' ? Math.floor(r.reviewedFilms) : 0
        }
      }) ?? { ...EMPTY_LEDGER }
    )
  }

  private saveLedger(ledger: Ledger): void {
    mkdirSync(this.ledgerDir, { recursive: true })
    writeFileSync(
      join(this.ledgerDir, 'review-ledger.json'),
      JSON.stringify(ledger, null, 2),
      'utf8'
    )
  }

  /** 导出材料索引：只读固定文件名，不列技能源码，不把绝对路径写进报告 */
  materials(dir: string): ReviewMaterials {
    const studioDir = this.studioDir(dir)
    const empty: ReviewMaterials = {
      qaLog: null,
      mp4: null,
      sheet: null,
      phone: null,
      textJson: null,
      textFrames: [],
      audioWave: null,
      readcheck: null,
      extra: [],
      missing: [...REQUIRED_MATERIALS]
    }
    if (!studioDir) return empty
    const qaDir = join(studioDir, 'qa')
    const has = (rel: string): boolean => {
      const abs = resolve(dir, rel)
      return isWithinProject(dir, abs) && existsSync(abs) && statSync(abs).isFile()
    }
    const pick = (rel: string): string | null => (has(rel) ? rel : null)
    const textFrames: string[] = []
    const extra: string[] = []
    if (existsSync(qaDir)) {
      for (const name of readdirSync(qaDir).sort()) {
        const rel = this.rel('qa', name)
        if (/^text-t[\d.]+\.png$/.test(name)) textFrames.push(rel)
        else if (name.endsWith('.png') || name.endsWith('.json'))
          if (
            ![
              'final-sheet.png',
              'final-phone.png',
              'text.json',
              'final-audio-wave.png',
              'final-audio-spectrum.png',
              'readcheck.json'
            ].includes(name)
          )
            extra.push(rel)
      }
    }
    const logs = existsSync(qaDir)
      ? readdirSync(qaDir)
          .filter((n) => /^runner-.*\.log$/.test(n))
          .map((n) => ({ rel: this.rel('qa', n), abs: join(qaDir, n) }))
          .sort((a, b) => statSync(b.abs).mtimeMs - statSync(a.abs).mtimeMs)
      : []
    const qaLog = logs.find((l) =>
      /(^|\n)\s*(PASS|FAIL|NOT CHECKED)\b/.test(readFileSync(l.abs, 'utf8'))
    )
    const m: ReviewMaterials = {
      qaLog: qaLog?.rel ?? null,
      mp4: pick(this.rel('out', 'final.mp4')),
      sheet: pick(this.rel('qa', 'final-sheet.png')),
      phone: pick(this.rel('qa', 'final-phone.png')),
      textJson: pick(this.rel('qa', 'text.json')),
      textFrames: textFrames.slice(0, 24),
      audioWave: pick(this.rel('qa', 'final-audio-wave.png')),
      readcheck: pick(this.rel('qa', 'readcheck.json')),
      extra: extra.slice(0, 40),
      missing: []
    }
    for (const key of REQUIRED_MATERIALS) if (m[key] === null) m.missing.push(key)
    return reviewMaterialsShape(m)
  }

  /** 从 runner 落盘日志里复原 qa：刷新应用后审核角色仍能看到上一次的技术验收 */
  qaFromLogs(dir: string): VerifyReport | null {
    const rel = this.materials(dir).qaLog
    if (!rel) return null
    const abs = resolve(dir, rel)
    if (!isWithinProject(dir, abs)) return null
    const report = parseQaText(readFileSync(abs, 'utf8'))
    return report.checks.length ? report : null
  }

  report(dir: string): ReviewReport | null {
    return this.readJson(join(this.reviewDir(dir), 'latest.json'), (raw) => {
      const r = reviewReportSchema.safeParse(raw)
      return r.success ? r.data : null
    })
  }

  history(dir: string): ReviewReport[] {
    return (
      this.readJson(join(this.reviewDir(dir), 'rounds.json'), (raw) => {
        if (!Array.isArray(raw)) return null
        return raw
          .map((x) => reviewReportSchema.safeParse(x))
          .filter((r): r is { success: true; data: ReviewReport } => r.success)
          .map((r) => r.data)
      }) ?? []
    )
  }

  overview(dir: string): ReviewOverview {
    const ledger = this.ledger()
    return reviewOverviewSchema.parse({
      report: this.report(dir),
      history: this.history(dir),
      zeroIssueStreak: ledger.zeroIssueStreak,
      whitewash: isWhitewash(ledger.zeroIssueStreak)
    })
  }

  private save(dir: string, report: ReviewReport, ledger: Ledger): ReviewReport {
    const folder = this.reviewDir(dir)
    mkdirSync(folder, { recursive: true })
    const history = [...this.history(dir), report].slice(-HISTORY_LIMIT)
    writeFileSync(join(folder, 'latest.json'), JSON.stringify(report, null, 2), 'utf8')
    writeFileSync(join(folder, 'rounds.json'), JSON.stringify(history, null, 2), 'utf8')
    this.saveLedger(ledger)
    this.projects.noteAt(
      dir,
      'studio review',
      `${report.verdict} / ${report.issues.length} issue`,
      report.origin === 'agent' ? 'agent' : 'human'
    )
    return report
  }

  private compose(input: {
    dir: string
    origin: ReviewReport['origin']
    qa: VerifyReport | null
    issues: ReviewIssue[]
    reason: string
    forceEscalate?: boolean
  }): ReviewReport {
    const prev = this.report(input.dir)
    const materials = this.materials(input.dir)
    const issues = [...input.issues, ...issuesFromMaterials(materials)]
    const ok = input.qa?.ok === true && !hasBlockingIssue(issues)
    const consecutiveFailures = nextFailureCount(prev?.consecutiveFailures ?? 0, ok)
    // 一旦升级人工就停自动复审：后续轮次（含审核角色意见）都带 requiresHuman，
    // 只有人工自己回来处理，绝不因为某一轮临时通过就悄悄放行。
    const requiresHuman = Boolean(input.forceEscalate) || prev?.requiresHuman === true
    const decided = decideReviewVerdict({
      qa: input.qa,
      issues,
      consecutiveFailures,
      requiresHuman
    })
    const ledger0 = this.ledger()
    const zeroIssueStreak = nextZeroIssueStreak(ledger0, input.dir, ok && issues.length === 0)
    const ledger: Ledger = {
      zeroIssueStreak,
      lastProject: input.dir,
      reviewedFilms: ledger0.reviewedFilms + 1
    }
    const report = reviewReportSchema.parse({
      round: (prev?.round ?? 0) + 1,
      origin: input.origin,
      verdict: decided.verdict,
      ok,
      issues,
      qa: input.qa,
      materials,
      reason:
        decided.verdict === 'escalate'
          ? `${input.reason}；${decided.reason}`
          : input.reason || decided.reason,
      consecutiveFailures,
      requiresHuman: decided.verdict === 'escalate',
      whitewash: isWhitewash(zeroIssueStreak),
      zeroIssueStreak,
      createdAt: this.now()
    })
    return this.save(input.dir, report, ledger)
  }

  /** build / verify 终态自动记一轮「机器验收」；取消不算一轮，不消耗升级计数 */
  recordBuild(dir: string, result: BuildResult): ReviewReport | null {
    if (result.cancelled) return this.report(dir)
    return this.compose({
      dir,
      origin: 'machine',
      qa: result.qa ?? this.qaFromLogs(dir),
      issues: issuesFromQa(result.qa ?? this.qaFromLogs(dir)),
      reason: result.ok
        ? `build.sh 退出码 ${String(result.exitCode)}，qa ${result.qa?.passCount ?? 0} 项通过。`
        : (result.error ?? '出片没过：看 qa 明细与 runner 日志')
    })
  }

  /** 审核角色的意见：只审不改，结论按 origin=agent 署名，机器 qa 不因此被改写 */
  submitOpinion(dir: string, opinion: ReviewOpinion): ReviewReport {
    const qa = this.qaFromLogs(dir) ?? this.report(dir)?.qa ?? null
    const issues = [...issuesFromQa(qa), ...issuesFromOpinion(opinion)]
    return this.compose({
      dir,
      origin: 'agent',
      qa,
      issues,
      reason: opinion.summary
    })
  }

  /** 人工升级：立刻停自动复审，报告永久带 requiresHuman */
  escalate(dir: string, reason: string): ReviewReport {
    const qa = this.qaFromLogs(dir) ?? this.report(dir)?.qa ?? null
    return this.compose({
      dir,
      origin: 'human',
      qa,
      issues: issuesFromQa(qa),
      reason: reason || '人工升级：等人看导出材料。',
      forceEscalate: true
    })
  }

  /** 审片材料文件：kind 白名单映射到固定文件名，越界即拒（renderer 不能给任意路径） */
  reviewFile(kind: string, dir: string, frameIndex?: number): string | null {
    if (!REVIEW_FILE_KINDS.includes(kind as ReviewFileKind) && kind !== 'textframe') return null
    const materials = this.materials(dir)
    const rel =
      kind === 'sheet'
        ? materials.sheet
        : kind === 'phone'
          ? materials.phone
          : kind === 'text'
            ? materials.textJson
            : kind === 'wave'
              ? materials.audioWave
              : kind === 'spectrum'
                ? this.rel('qa', 'final-audio-spectrum.png')
                : (materials.textFrames[frameIndex ?? -1] ?? null)
    if (!rel) return null
    const abs = resolve(dir, rel)
    if (!isWithinProject(dir, abs) || !existsSync(abs) || !statSync(abs).isFile()) return null
    return abs
  }
}

/** 收口形状：zod 在 shared 里，这里只做一次字段裁剪，避免把 fs 细节写进契约 */
function reviewMaterialsShape(m: ReviewMaterials): ReviewMaterials {
  return {
    qaLog: m.qaLog,
    mp4: m.mp4,
    sheet: m.sheet,
    phone: m.phone,
    textJson: m.textJson,
    textFrames: m.textFrames,
    audioWave: m.audioWave,
    readcheck: m.readcheck,
    extra: m.extra,
    missing: m.missing
  }
}

/** 给 agent 的 read_qa 工具用：只报报告与材料索引，不吐日志全文 */
export function reviewDigest(overview: ReviewOverview, dir: string | null): string {
  const r = overview.report
  if (!r) return `工程 ${dir ?? '(未绑定)'} 还没有审核报告：先出片，再看导出材料。`
  return [
    `审核轮次 ${r.round}（${r.origin}）：${r.verdict}，${r.ok ? '通过' : '没过'}`,
    `理由：${r.reason}`,
    `qa：${r.qa ? `${r.qa.passCount} PASS / ${r.qa.failCount} FAIL / ${r.qa.notCheckedCount} NOT CHECKED` : '无'}`,
    `问题 ${r.issues.length} 条：${r.issues.map((i) => `[${i.severity}] ${i.label}`).join('；') || '无'}`,
    `导出材料：${[r.materials.mp4, r.materials.sheet, r.materials.phone, r.materials.textJson].filter(Boolean).join('、') || '无'}`,
    `文字框景图 ${r.materials.textFrames.length} 张；缺 ${r.materials.missing.join('、') || '无'}`,
    `连续没过 ${r.consecutiveFailures} 轮；${r.requiresHuman ? '需要人工处理' : '可继续复审'}`,
    overview.whitewash ? '警告：连续零 issue 达窗口，审核可能走过场' : ''
  ]
    .filter(Boolean)
    .join('\n')
}
