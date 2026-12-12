/**
 * 技能工程服务（P2-4）：把「应用里的工程」映射到「技能工程目录」。
 *
 * 只写索引，不解析技能目录里的画面代码（§5.1 单版本原则）：
 * project.json 里只会出现 `studio: {engine,dir}` 与 `deliverable: {mp4,...}`，
 * 画面状态仍只活在技能工程的 index.html / motion.js / timeline.js 里。
 *
 * 所有改动落 journal.jsonl：source 由调用方给（'ui' 是用户点按钮，'agent' 是内部 AI 的 gated 工具），
 * 账本里能看出是谁把出片链推动了。
 */
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { Deliverable, OutputScale, ProjectJson, Studio } from '../../shared/project-schema.ts'
import { outputSizeOf, parseProjectJson, PROJECT_FILE_NAME } from '../../shared/project-schema.ts'
import {
  parseTimelineSource,
  parseCoverSource,
  type CoverCopy
} from '../../shared/studio-outline.ts'
import { timelineSourceProblem } from '../../shared/timeline-contract.ts'
import { StudioWatcher } from './studio-watch.ts'
import type { FilmFormatId } from '../../shared/film-format.ts'
import {
  audioTierStatusSchema,
  BUILD_PHASES,
  buildResultSchema,
  buildStatusSchema,
  idleBuildStatus,
  longOverviewSchema,
  parseQaText,
  studioOverviewSchema,
  tailLines,
  type BuildActionName,
  type BuildEvent,
  type BuildResult,
  type BuildStatus,
  type AssetManifest,
  type AudioTierStatus,
  type BuildPhase,
  type ChaptersSpec,
  type LongOverview,
  type StudioOverview,
  type VerifyReport
} from '../../shared/skill-protocol.ts'
import {
  showreelStatus,
  resolveShowreelRoot,
  studioDirOf,
  studioDirRef,
  isSafeAudio,
  isSafeChapterId,
  isSafeFps,
  isSafeSize,
  isWithinProject,
  type ShowreelAudioMode
} from './locate.ts'
import {
  resolveCommand,
  SkillRunner,
  type RunOutcome,
  type SkillAction,
  type SpawnFn
} from './runner.ts'
import {
  chapterProjectDir,
  describeLong,
  longLogDir,
  longOutPath,
  longOutRef,
  longReadiness,
  LONG_CHAPTERS_REL,
  readLastBuild,
  readSpec,
  writeManifest
} from './longform.ts'
import {
  ASSET_DIR_NAME,
  assetDirRel,
  assetSlugOf,
  ensureChapterAssetDir,
  finalizeFrameManifest,
  importAssetStill,
  planAssetFrames,
  readAssetManifest,
  uniqueAssetSlug
} from './assets.ts'
import {
  SHOWREEL_PACKS,
  audioTierStatus,
  isShowreelPack,
  packState,
  samplesDirOf
} from './audio-tier.ts'
import {
  overCap,
  readStudioFile,
  resolveStudioSource,
  writeStudioFile,
  type StudioFence,
  type StudioFileText,
  type StudioFileWindow,
  type StudioFileWrite,
  type StudioWritePart,
  type StudioWriteResult
} from './studio-files.ts'
import type { ProjectService } from '../project/store.ts'

export type StudioSource = 'ui' | 'agent'
export interface BuildSpec {
  fps?: number
  /** 逻辑画幅：等于 project.json.size，不是输出分辨率 */
  size?: string
  /** 输出倍率 1|2：只改交付像素数，画面坐标系与预览都不变 */
  scale?: OutputScale
  audio?: ShowreelAudioMode
  determinism?: boolean
  textcheck?: boolean
}

/**
 * takeone 的默认出片规格：片型决定缺省横竖屏，其余沿技能 starter 的 30fps 缺省。
 * sizeOverride = project.json.size，即用户在新建工程时选定的常用画幅，给了就优先；
 * 预览的 ?film=W,H 与这里的 --size 都取它（P0：逻辑舞台不能减半）。
 */
export function specFromFormat(
  format: FilmFormatId,
  sizeOverride?: string
): Required<Omit<BuildSpec, 'audio'>> & {
  audio: ShowreelAudioMode
} {
  const portrait = format === 'feed' || format === 'vlog'
  const size = sizeOverride?.trim() || (portrait ? '1080x1920' : '1920x1080')
  return {
    fps: 30,
    size,
    scale: 1,
    audio: 'synth',
    determinism: true,
    textcheck: true
  }
}

/** 分段写的暂存线多久没人续就作废：模型被用户打断、换工程、关会话都在这个量级里 */
const STAGED_WRITE_TTL_MS = 30 * 60_000
/** 回执里带多长的暂存末尾：够模型对上「上一段停在哪」，又不至于把源码再灌回去一遍 */
const STAGED_TAIL_CHARS = 160

function countLines(text: string): number {
  return text.split('\n').length
}

function stagedTail(text: string): string {
  return text.length > STAGED_TAIL_CHARS ? `…${text.slice(-STAGED_TAIL_CHARS)}` : text
}

/** 这个相对名指的是不是技法库本体：主链的 `kit.js`，或某个章工程下的 `long/chapters/<id>/kit.js` */
function isKitFile(file: string): boolean {
  return /(?:^|\/)kit\.js$/.test(file.replace(/\\/g, '/').trim())
}

export class StudioService {
  private readonly runner: SkillRunner
  private st: BuildStatus = idleBuildStatus()
  private lastProgress: BuildEvent | null = null
  private lastTerminal: BuildEvent | null = null
  private listeners = new Set<(e: BuildEvent) => void>()
  private jobSeq = 0
  private logLines: string[] = []
  /** 长片：已出现过的章 id，按 stdout 顺序——「第 i/N 章」的 i 就从这里数 */
  private chapterOrder: string[] = []

  constructor(
    private readonly projects: ProjectService,
    private readonly getSkillRoot: () => string | undefined,
    /** 测试注入假 spawn：不真起 sh/node，也能验出片链的事件与 project.json 写入 */
    spawnFn?: SpawnFn,
    /** P3：build/verify 终态交给 ReviewService 记一轮机器验收（scaffold 不记） */
    private readonly onTerminal?: (dir: string, result: BuildResult) => void,
    /** 热力图计数：一次「出片成功」（build 或 long，qa 过 + 产物落地）回调一次；
     *  preview/verify/scaffold 不在此列——口径见 shared/usage.ts 头注 */
    private readonly onUsage?: () => void
  ) {
    this.runner = new SkillRunner(spawnFn)
  }

  private studioWatcher: StudioWatcher | null = null

  /**
   * UI journal 轮询路径上惰性挂 watcher（/studio/outline 每 4s 会调）：
   * 旁路写进 studio 的源码（AI 本地工具 / 人手改）也补记账，监视器才会重载预览页。
   */
  syncStudioWatch(projectDir: string, studioDir: string): void {
    if (!this.studioWatcher)
      this.studioWatcher = new StudioWatcher(
        {
          readJournalAt: (dir, opts) => this.projects.readJournalAt(dir, opts),
          noteAt: (dir, target, oldValue, newValue, source) =>
            this.projects.noteAt(dir, target, oldValue, newValue, source)
        },
        // 封面源码一变就自动重出一张 PNG：工程卡面与 AI 看到的图都跟着新
        (dir) => this.scheduleCover(dir),
        // 总谱一变就自动混音：预览页由此出声，不再等到成片
        (dir) => this.scheduleAudio(dir)
      )
    this.studioWatcher.sync(projectDir, studioDir)
  }

  status(): StudioOverview {
    let projectDir: string | null = null
    let studio: Studio | null = null
    let deliverable: Deliverable | null = null
    let coverError: string | null = null
    let audioError: string | null = null
    try {
      projectDir = this.projects.currentDir()
      const meta = this.readMeta(projectDir)
      studio = meta.studio ?? null
      deliverable = meta.deliverable ?? null
      coverError = this.coverErrorAt(projectDir)
      audioError = this.audioErrorAt(projectDir)
    } catch {
      // 没开工程：出片面板照常显示技能根状态，只是不能跑
    }
    const studioDir = studio && projectDir ? this.studioDirFor(projectDir, studio) : null
    return studioOverviewSchema.parse({
      skill: showreelStatus(this.getSkillRoot()),
      projectDir,
      studioDir,
      scaffolded: Boolean(studioDir && existsSync(join(studioDir, 'build.sh'))),
      studio,
      deliverable,
      build: buildStatusSchema.parse(this.st),
      coverError,
      audioError
    })
  }

  /** SSE 快照式：重挂补看最近进度 + 终态（照 /setup/install，不用 AgentFeed 的环形帧） */
  snapshot(): BuildEvent[] {
    return [this.lastProgress, this.lastTerminal].filter((e): e is BuildEvent => e !== null)
  }
  subscribe(cb: (e: BuildEvent) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  buildStatus(): BuildStatus {
    return buildStatusSchema.parse(this.st)
  }
  isRunning(): boolean {
    return this.runner.isRunning()
  }

  private emit(e: BuildEvent): void {
    if (e.kind === 'progress') this.lastProgress = e
    if (e.kind === 'done' || e.kind === 'failed' || e.kind === 'cancelled') this.lastTerminal = e
    for (const cb of this.listeners) {
      try {
        cb(e)
      } catch {
        // 一条 SSE 写失败不带走整个出片任务
      }
    }
  }

  private readMeta(dir: string): ProjectJson {
    const parsed = parseProjectJson(JSON.parse(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')))
    if (!parsed.ok) throw new Error(`project.json 校验被拒：${parsed.errors.join('; ')}`)
    return parsed.project
  }

  private studioDirFor(projectDir: string, studio: Studio): string {
    const abs = resolve(projectDir, studio.dir)
    if (!isWithinProject(projectDir, abs)) throw new Error('studio.dir 越界：必须落在工程目录内')
    return abs
  }

  private note(dir: string, target: string, newValue: string, source: StudioSource): void {
    this.projects.noteAt(
      dir,
      target,
      '无',
      newValue.slice(0, 200),
      source === 'ui' ? 'human' : 'agent'
    )
  }

  /** 出片链各入口共用的前置：当前工程 + project.json + 可用的技能根 */
  private ctx(dirOpt?: string): {
    dir: string
    meta: ProjectJson
    skill: ReturnType<typeof showreelStatus>
  } {
    const dir = dirOpt ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const skill = showreelStatus(this.getSkillRoot())
    if (!skill.ready)
      throw new Error(`技能根不可用：${skill.root}（缺 ${skill.missing.join('、')}）`)
    return { dir, meta, skill }
  }

  /** 技能工程目录：没 scaffold 就按 studio/ 算（路径仍受工程目录围栏） */
  private targetStudioDir(dir: string, meta: ProjectJson, required: boolean): string {
    if (!meta.studio) {
      if (required) throw new Error('还没生成技能工程：先点「初始化技能工程」')
      return studioDirOf(dir)
    }
    return this.studioDirFor(dir, meta.studio)
  }

  private begin(action: BuildActionName, chaptersTotal: number | null = null): string {
    if (this.runner.isRunning()) throw new Error('已有出片任务在进行中')
    this.jobSeq += 1
    const jobId = `${Date.now()}-${this.jobSeq}`
    this.logLines = []
    this.chapterOrder = []
    this.lastProgress = null
    this.lastTerminal = null
    this.st = {
      ...idleBuildStatus(),
      state: 'running',
      jobId,
      action,
      phase: 'preparing',
      chaptersTotal,
      startedAt: new Date().toISOString()
    }
    return jobId
  }

  private run(
    jobId: string,
    skillAction: SkillAction,
    finish: (outcome: RunOutcome) => {
      deliverable: Deliverable | null
      qa: VerifyReport | null
      error: string | null
    },
    /** 有值才会把终态交给审核服务（build/verify 有，scaffold 没有） */
    record?: { dir: string }
  ): void {
    const cmd = resolveCommand(skillAction)
    /** 验收（inspect）与编辑器常驻（editor）归到 build 名下：面板只关心「出片链在跑什么」 */
    const actionName: BuildActionName =
      skillAction.kind === 'scaffold' ||
      skillAction.kind === 'long' ||
      skillAction.kind === 'frames' ||
      skillAction.kind === 'samples'
        ? skillAction.kind
        : 'build'
    this.emit({
      kind: 'start',
      jobId,
      action: actionName,
      command: cmd.label,
      phase: 'preparing',
      at: new Date().toISOString()
    })
    this.runner.start(cmd, {
      onLine: (line, parsed) => {
        this.logLines.push(line)
        if (this.logLines.length > 400) this.logLines.splice(0, this.logLines.length - 400)
        this.emit({ kind: 'log', jobId, line, at: new Date().toISOString() })
        const phase = parsed.phase ?? this.st.phase
        if (parsed.chapterId && !this.chapterOrder.includes(parsed.chapterId))
          this.chapterOrder.push(parsed.chapterId)
        this.st = {
          ...this.st,
          phase: BUILD_PHASES.includes(phase) ? phase : this.st.phase,
          framesDone: parsed.framesDone ?? this.st.framesDone,
          framesTotal: parsed.framesTotal ?? this.st.framesTotal,
          chapterId: parsed.chapterId ?? this.st.chapterId,
          chapterIndex: this.chapterOrder.length || null,
          tail: tailLines(this.logLines)
        }
        this.emit({
          kind: 'progress',
          jobId,
          phase: this.st.phase,
          framesDone: this.st.framesDone,
          framesTotal: this.st.framesTotal,
          chapterId: this.st.chapterId,
          chapterIndex: this.st.chapterIndex,
          chaptersTotal: this.st.chaptersTotal,
          tail: this.st.tail,
          at: new Date().toISOString()
        })
      },
      onFinish: (outcome) => {
        const extra = finish(outcome)
        const result = buildResultSchema.parse({
          ok:
            !outcome.cancelled &&
            !outcome.timedOut &&
            outcome.exitCode === 0 &&
            extra.qa?.ok !== false,
          exitCode: outcome.exitCode,
          cancelled: outcome.cancelled,
          timedOut: outcome.timedOut,
          phase: outcome.cancelled ? 'cancelled' : outcome.exitCode === 0 ? 'done' : 'failed',
          durationMs: outcome.durationMs,
          logPath: cmd.logPath,
          qa: extra.qa,
          deliverable: extra.deliverable,
          framesDone: outcome.framesDone,
          framesTotal: outcome.framesTotal,
          error: extra.error ?? outcome.reason ?? null
        } as BuildResult)
        this.st = {
          ...this.st,
          state: result.cancelled ? 'cancelled' : result.ok ? 'done' : 'failed',
          phase: result.phase,
          framesDone: result.framesDone,
          framesTotal: result.framesTotal,
          tail: tailLines(this.logLines),
          finishedAt: new Date().toISOString(),
          result
        }
        const at = new Date().toISOString()
        if (result.cancelled) this.emit({ kind: 'cancelled', jobId, result, at })
        else if (!result.ok)
          this.emit({
            kind: 'failed',
            jobId,
            reason: result.error ?? `退出码 ${String(result.exitCode)}`,
            result,
            at
          })
        else {
          // 出片先落预览音源再报 done：preview.js 的首选音源就是它，预览从此与成片同源
          // （2026-11-22 霓虹实战：synth 混音只在 audio/music.wav，预览三症状之一「没声音」的根源）
          this.syncPreviewAudio(record?.dir ?? null)
          this.emit({ kind: 'done', jobId, result, at })
        }
        if (record) {
          try {
            this.onTerminal?.(record.dir, result)
          } catch {
            // 审核报告落盘失败不带走出片本身：报告可以事后单独复核
          }
        }
      }
    })
  }

  /**
   * 把本次成片用的混音落一份到 `studio/audio/final.wav`——preview.js 的首选音源（候选
   * final → narration → music.wav 相对 studio/ 解析）。synth/tone/layer 档的混音产物是
   * `audio/music.wav`，而 AI 没有 studio/audio/*.wav 的写域，不落这份预览就没声音；
   * file 档的成片混音默认就叫 audio/final.wav（外部混好），绝不覆盖；none 档没有音频。
   */
  private syncPreviewAudio(projectDir: string | null | undefined): void {
    if (!projectDir) return
    try {
      const studioDir = join(projectDir, 'studio')
      const delivery = JSON.parse(readFileSync(join(studioDir, 'delivery.json'), 'utf8')) as {
        audio?: string
      }
      if (delivery.audio !== 'synth' && delivery.audio !== 'tone' && delivery.audio !== 'layer') return
      const mix = join(studioDir, 'audio', 'music.wav')
      if (!existsSync(mix)) return
      copyFileSync(mix, join(studioDir, 'audio', 'final.wav'))
    } catch {
      // 预览音源缺位只是静音降级（preview.js 自带 music.wav 兜底与 3s 重探），不带走出片
    }
  }

  /** 生成技能工程：scaffold.sh 落 starter，project.json 只记 studio.dir */
  scaffold(opts: { audio?: ShowreelAudioMode; source?: StudioSource; dir?: string } = {}): string {
    const { dir, meta, skill } = this.ctx(opts.dir)
    const dest = this.targetStudioDir(dir, meta, false)
    if (existsSync(join(dest, 'index.html')))
      throw new Error(`技能工程已存在：${dest}（不会覆盖画面代码）`)
    const base = specFromFormat(meta.format, meta.size)
    return this.runScaffold({
      dir,
      skill,
      dest,
      audio: opts.audio ?? 'synth',
      size: base.size,
      fps: base.fps,
      source: opts.source ?? 'ui',
      recordStudio: true
    })
  }

  /**
   * 章节工程：同一条 scaffold.sh，dest 落在 `studio/long/chapters/<id>`。
   * 与主链的区别只有一条——不写 `project.json`（§17.3 裁定 4）：章工程是长片的内部结构，不是工程索引。
   */
  scaffoldChapter(opts: {
    chapterId: string
    audio?: ShowreelAudioMode
    source?: StudioSource
    dir?: string
  }): string {
    const { dir, meta, skill } = this.ctx(opts.dir)
    if (!isSafeChapterId(opts.chapterId))
      throw new Error(`章节 id 不合法：${opts.chapterId}（只用小写字母、数字与 -，且是目录名）`)
    const dest = chapterProjectDir(this.targetStudioDir(dir, meta, false), opts.chapterId)
    if (existsSync(join(dest, 'index.html')))
      throw new Error(`章节工程已存在：${opts.chapterId}（不会覆盖画面代码）`)
    const base = specFromFormat(meta.format, meta.size)
    return this.runScaffold({
      dir,
      skill,
      dest,
      audio: opts.audio ?? 'synth',
      size: base.size,
      fps: base.fps,
      source: opts.source ?? 'ui',
      recordStudio: false
    })
  }

  private runScaffold(opts: {
    dir: string
    skill: ReturnType<typeof showreelStatus>
    dest: string
    audio: ShowreelAudioMode
    size: string
    fps: number
    source: StudioSource
    recordStudio: boolean
  }): string {
    if (!isSafeAudio(opts.audio)) throw new Error(`--audio 不合法：${opts.audio}`)
    if (!isSafeFps(opts.fps) || !isSafeSize(opts.size))
      throw new Error(`FPS/SIZE 不合法：${opts.fps} / ${opts.size}`)
    const jobId = this.begin('scaffold')
    this.run(
      jobId,
      {
        kind: 'scaffold',
        root: opts.skill.root,
        projectDir: opts.dir,
        dest: opts.dest,
        audio: opts.audio,
        size: opts.size,
        fps: opts.fps,
        logDir: opts.dir
      },
      (outcome) => {
        const built =
          existsSync(join(opts.dest, 'build.sh')) && existsSync(join(opts.dest, 'index.html'))
        const error = outcome.cancelled
          ? outcome.reason
          : !built
            ? 'scaffold 结束但没生成 build.sh/index.html，看日志'
            : outcome.exitCode !== 0
              ? `scaffold 退出码 ${String(outcome.exitCode)}`
              : null
        if (!error && opts.recordStudio) {
          this.projects.setStudioAt(opts.dir, { engine: 'motion-showreel', dir: studioDirRef() })
          this.note(opts.dir, 'studio scaffold', `audio=${opts.audio}`, opts.source)
        } else if (!error) {
          this.note(opts.dir, 'long chapter scaffold', opts.dest.replace(/\\/g, '/'), opts.source)
        }
        return { qa: null, deliverable: null, error: error ?? null }
      }
    )
    return jobId
  }

  /* ── 长片（P5-3）──────────────────────────────────────────────────────────
   * 三条出口共用一个面板状态：写清单 → 分章 scaffold → build-long。
   * 清单是磁盘上的唯一事实（`long/chapters.json`），应用不缓存副本。
   */

  /** 长片快照：技能 CLI 在不在、清单长什么样、哪章还没工程、上轮结果与成片 */
  longOverview(opts: { dir?: string } = {}): LongOverview {
    let studioDir: string | null = null
    try {
      const dir = opts.dir ?? this.projects.currentDir()
      studioDir = this.targetStudioDir(dir, this.readMeta(dir), false)
    } catch {
      // 没开工程：面板照常显示技能根状态，只是没有清单可看
    }
    const skill = showreelStatus(this.getSkillRoot())
    // 主链四个 CLI 是长片的前提（render.mjs 等），长片再多加两个；缺哪个点名哪个
    const missing = [...skill.missing, ...longReadiness(skill.root).missing]
    const disk = studioDir ? describeLong(studioDir) : null
    return longOverviewSchema.parse({
      skillReady: missing.length === 0,
      missingClis: missing,
      studioDir,
      ...(disk ?? {
        spec: null,
        chapters: [],
        errors: [],
        warnings: [],
        estimate: null,
        lastBuild: null,
        out: null
      })
    })
  }

  /** 写清单：本地校验（中文错误）通过才落盘；技能侧仍是最终裁判 */
  writeLongSpec(opts: { spec: ChaptersSpec; source?: StudioSource; dir?: string }): LongOverview {
    const { dir } = this.ctx(opts.dir)
    const studioDir = this.targetStudioDir(dir, this.readMeta(dir), false)
    writeManifest(studioDir, opts.spec)
    this.note(
      dir,
      'long manifest',
      `${opts.spec.chapters.length} 章 / ${opts.spec.duration}s`,
      opts.source ?? 'ui'
    )
    return this.longOverview({ dir })
  }

  /**
   * 长片出片：`node build-long.mjs long/chapters.json --out … --cache … --retries …`。
   * 完成回调读 `last-build.json` + 全片 qa 文本，但**不写 project.json**（§17.3 裁定 4）。
   */
  buildLong(opts: { retries?: number; source?: StudioSource; dir?: string } = {}): string {
    const { dir, skill } = this.ctx(opts.dir)
    const readiness = longReadiness(skill.root)
    if (!readiness.ready)
      throw new Error(`长片链不可用：${skill.root}（缺 ${readiness.missing.join('、')}）`)
    const studioDir = this.targetStudioDir(dir, this.readMeta(dir), false)
    const spec = readSpec(studioDir)
    if (!spec) throw new Error('还没有长片清单：先写 chapters.json')
    // 清单能先存盘（章工程还没生成不算写坏），但出片必须齐：这里拦，技能侧才会只判结构性错误
    const blockers = describeLong(studioDir).errors
    if (blockers.length) throw new Error(`长片还没就绪：${blockers.join('；')}`)
    const retries = opts.retries ?? 1
    if (!Number.isInteger(retries) || retries < 0 || retries > 5)
      throw new Error(`--retries 只能是 0–5 的整数：${retries}`)
    const jobId = this.begin('long', spec.chapters.length)
    this.run(
      jobId,
      {
        kind: 'long',
        root: skill.root,
        projectDir: dir,
        studioDir,
        manifest: 'long/chapters.json',
        out: 'long/out/final.mp4',
        cache: 'long/.showreel-cache',
        retries,
        logDir: longLogDir(studioDir)
      },
      (outcome) => {
        const qa = outcome.cancelled ? null : parseQaText(outcome.logText)
        const report = readLastBuild(studioDir)
        const out = longOutRef(studioDir)
        let error: string | null = null
        if (outcome.cancelled) error = outcome.reason ?? '已取消'
        else if (outcome.timedOut) error = outcome.reason ?? '长片超时无输出'
        else if (outcome.exitCode !== 0) error = `build-long.mjs 退出码 ${String(outcome.exitCode)}`
        else if (!report) error = '构建成功但没读到 long/.showreel-cache/last-build.json'
        else if (!report.accepted) error = '技能侧全片验收未通过（last-build.accepted=false）'
        else if (!qa?.ok) error = '技术验收未通过（见 qa 明细）'
        else if (!out) error = '构建成功但没找到 long/out/final.mp4'
        if (!error) {
          this.note(
            dir,
            'long build',
            `${out?.mp4} / ${report?.rendered.length ?? 0} 渲染 ${report?.reused.length ?? 0} 复用`,
            opts.source ?? 'ui'
          )
          this.onUsage?.()
        }
        return { qa, deliverable: null, error }
      }
      // 不传 record：审核台账只认主链交付物，长片按裁定 4 不产交付物，喂进去每轮都判「缺材料→升级人工」还吃掉复审计数
    )
    return jobId
  }

  /** 出片：sh build.sh（cwd 固定技能工程目录，SKILL 由 runner 注入），完成后收集成片索引 */
  build(opts: { spec?: BuildSpec; source?: StudioSource; dir?: string } = {}): string {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const skill = showreelStatus(this.getSkillRoot())
    if (!skill.ready)
      throw new Error(`技能根不可用：${skill.root}（缺 ${skill.missing.join('、')}）`)
    const studioDir = this.targetStudioDir(dir, meta, true)
    if (!existsSync(join(studioDir, 'build.sh')))
      throw new Error('技能工程里没有 build.sh：先初始化技能工程')
    const base = specFromFormat(meta.format, meta.size)
    const spec: Required<BuildSpec> = {
      fps: opts.spec?.fps ?? base.fps,
      size: opts.spec?.size ?? base.size,
      scale: opts.spec?.scale ?? base.scale,
      audio: opts.spec?.audio ?? base.audio,
      determinism: opts.spec?.determinism ?? base.determinism,
      textcheck: opts.spec?.textcheck ?? base.textcheck
    }
    if (!isSafeFps(spec.fps) || !isSafeSize(spec.size))
      throw new Error(`FPS/SIZE 不合法：${spec.fps} / ${spec.size}`)
    if (!isSafeAudio(spec.audio)) throw new Error(`AUDIO 不合法：${spec.audio}`)
    // 成片实际像素（1920x1080 × 2 = 3840x2160）只记在交付物索引里，不碰锁死的 project.json.size；
    // 独立复核拿它当 --expect-size，否则 4K 成片会被按 1080p 判 FAIL。
    const outSize = outputSizeOf(spec.size, spec.scale)
    const source = opts.source ?? 'ui'
    const jobId = this.begin('build')

    this.run(
      jobId,
      {
        kind: 'build',
        root: skill.root,
        projectDir: dir,
        studioDir,
        fps: spec.fps,
        size: spec.size,
        scale: spec.scale,
        audio: spec.audio,
        determinism: spec.determinism,
        textcheck: spec.textcheck,
        logDir: studioDir
      },
      (outcome) => {
        const qa = outcome.cancelled ? null : parseQaText(outcome.logText)
        // 相对路径恒用 `/`：工程拷到别的系统也要能直接拼，别把 Windows 的 `\` 写进契约
        const mp4Rel = `${studioDirRef()}/out/final.mp4`
        const sheetRel = `${studioDirRef()}/qa/final-sheet.png`
        const mp4Abs = join(studioDir, 'out', 'final.mp4')
        const hasMp4 = existsSync(mp4Abs) && statSync(mp4Abs).size > 0
        const deliverable: Deliverable | null = hasMp4 ? { mp4: mp4Rel, resolution: outSize } : null
        const sheet = join(studioDir, 'qa', 'final-sheet.png')
        if (deliverable && existsSync(sheet)) deliverable.poster = sheetRel
        let error: string | null = null
        if (outcome.cancelled) error = outcome.reason ?? '已取消'
        else if (outcome.timedOut) error = '出片超时'
        else if (outcome.exitCode !== 0) error = `build.sh 退出码 ${String(outcome.exitCode)}`
        else if (!qa?.ok) error = '技术验收未通过（见 qa 明细）'
        else if (!deliverable) error = '构建成功但没找到 out/final.mp4'
        if (!error && deliverable) {
          this.projects.setDeliverableAt(dir, deliverable)
          this.note(dir, 'studio build', `${deliverable.mp4} / qa ${qa?.passCount ?? 0} 项`, source)
          this.onUsage?.()
        }
        return { qa, deliverable, error }
      },
      { dir }
    )
    return jobId
  }

  /**
   * 技能工程声明的总时长（秒）：只读 timeline.js 的文本，走 shared/studio-outline 的静态解析。
   * 拿不到就回 undefined——那时宁可不给 `--expect-duration`，也不编一个数去判人。
   */
  private expectedDurationSec(studioDir: string): number | undefined {
    try {
      const file = join(studioDir, 'timeline.js')
      if (!existsSync(file)) return undefined
      const scoreFile = join(studioDir, 'score.mjs')
      const parsed = parseTimelineSource(
        readFileSync(file, 'utf8'),
        existsSync(scoreFile) ? readFileSync(scoreFile, 'utf8') : ''
      )
      return parsed.totalSec > 0 ? Number(parsed.totalSec.toFixed(3)) : undefined
    } catch {
      return undefined
    }
  }

  /** 独立验收：只跑 inspect.mjs qa，不改 project.json（gated 工具 run_verify 的落点） */
  verify(opts: { dir?: string; source?: StudioSource } = {}): string {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const skill = showreelStatus(this.getSkillRoot())
    if (!skill.ready) throw new Error(`技能根不可用：${skill.root}`)
    const studioDir = this.targetStudioDir(dir, meta, true)
    const mp4 = join(studioDir, 'out', 'final.mp4')
    if (!existsSync(mp4)) throw new Error('还没有成片：先出片再验收')
    const base = specFromFormat(meta.format, meta.size)
    // 期望时长：build.sh 自己会带 `--expect-duration`，独立验收不带就等于把 duration 那一项跳过——
    // 于是 run_verify 永远报 1 项 NOT CHECKED、永远判不过（真机 MCP 全流程自检就是这么撞上的：
    // 片子 9 项全 PASS，复核却说没过）。这里从 timeline.js 的 DUR 静态取，绝不 import / eval 画面代码。
    const expectSec = this.expectedDurationSec(studioDir)
    const jobId = this.begin('build')
    this.run(
      jobId,
      {
        kind: 'inspect',
        root: skill.root,
        projectDir: dir,
        studioDir,
        mp4: 'out/final.mp4',
        fps: base.fps,
        // 复核的是已落盘的成片，尺寸按它自己的交付规格验（4K 就是 3840x2160）。
        // 这条 inspect 动作不注入 TAKEONE_SCALE，所以 inspect.mjs 不会把期望值再放大一次。
        size: meta.deliverable?.resolution ?? base.size,
        audioRequired: base.audio !== 'none',
        ...(expectSec === undefined ? {} : { durationSec: expectSec }),
        logDir: studioDir
      },
      (outcome) => {
        const qa = outcome.cancelled ? null : parseQaText(outcome.logText)
        return {
          qa,
          deliverable: meta.deliverable ?? null,
          error: outcome.cancelled
            ? (outcome.reason ?? '已取消')
            : !qa?.ok || outcome.exitCode !== 0
              ? '技术验收未通过'
              : null
        }
      },
      { dir }
    )
    return jobId
  }

  cancel(): boolean {
    return this.runner.cancel()
  }

  /**
   * 按需渲染一小段（P1-F 的第二态）：给预览表现不出来的场景（音画同步、真实编码）看小样。
   * 硬约束三条：产物只落 `studio/preview/`、**不写 deliverable / project.json**、不进审核轮次。
   * 这是「看一小段」，不是出片——整片仍然只有 build() 一条路，且要用户点头。
   */
  renderPreview(opts: {
    startSec: number
    durationSec: number
    fps?: number
    source?: StudioSource
    dir?: string
  }): string {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const skill = showreelStatus(this.getSkillRoot())
    if (!skill.ready)
      throw new Error(`技能根不可用：${skill.root}（缺 ${skill.missing.join('、')}）`)
    const studioDir = this.targetStudioDir(dir, meta, false)
    if (!existsSync(join(studioDir, 'index.html')))
      throw new Error('技能工程里没有 index.html：先初始化技能工程')
    const base = specFromFormat(meta.format, meta.size)
    const fps = opts.fps ?? base.fps
    if (!isSafeFps(fps) || !isSafeSize(base.size))
      throw new Error(`FPS/SIZE 不合法：${fps} / ${base.size}`)
    const start = Math.max(0, Math.round(opts.startSec * 100) / 100)
    const dur = Math.max(0.5, Math.min(15, Math.round(opts.durationSec * 100) / 100))
    const out = `preview/clip-${start.toFixed(2)}-${dur.toFixed(2)}.mp4`
    const jobId = this.begin('build')
    this.run(
      jobId,
      {
        kind: 'render',
        root: skill.root,
        projectDir: dir,
        studioDir,
        startSec: start,
        durationSec: dur,
        fps,
        size: base.size,
        out,
        logDir: studioDir
      },
      (outcome) => {
        const abs = join(studioDir, out)
        const made = existsSync(abs) && statSync(abs).size > 0
        const error = outcome.cancelled
          ? (outcome.reason ?? '已取消')
          : outcome.timedOut
            ? '小样渲染超时'
            : outcome.exitCode !== 0
              ? `render.mjs 退出码 ${String(outcome.exitCode)}`
              : made
                ? null
                : '渲染结束但没找到小样文件'
        if (!error)
          this.note(
            dir,
            'studio preview clip',
            `${out}（${start}s + ${dur}s）`,
            opts.source ?? 'ui'
          )
        // deliverable 恒 null：小样不是交付物，别让监视器把临时文件当片尾结果
        return { qa: null, deliverable: null, error }
      }
    )
    return jobId
  }

  /**
   * 风格方向帧（工作室模式 S2）：按 `?dir=<name>` 出三张候选画面 + 一张接触表。
   * 与 renderPreview 同理：产物只落 `studio/qa/styleframes/`，不写 deliverable、不进审核轮次。
   * 重出前先清目录：旧方向的残图混进新一轮会让人选错。
   */
  renderDirections(opts: {
    names: string[]
    atSec: number[]
    fps?: number
    source?: StudioSource
    dir?: string
  }): string {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const skill = showreelStatus(this.getSkillRoot())
    if (!skill.ready)
      throw new Error(`技能根不可用：${skill.root}（缺 ${skill.missing.join('、')}）`)
    const studioDir = this.targetStudioDir(dir, meta, false)
    if (!existsSync(join(studioDir, 'index.html')))
      throw new Error('技能工程里没有 index.html：先初始化技能工程')
    const base = specFromFormat(meta.format, meta.size)
    const fps = opts.fps ?? base.fps
    if (!isSafeFps(fps) || !isSafeSize(base.size))
      throw new Error(`FPS/SIZE 不合法：${fps} / ${base.size}`)
    const out = 'qa/styleframes/contact.png'
    const absDir = join(studioDir, 'qa', 'styleframes')
    rmSync(absDir, { recursive: true, force: true })
    const jobId = this.begin('build')
    this.run(
      jobId,
      {
        kind: 'directions',
        root: skill.root,
        projectDir: dir,
        studioDir,
        names: opts.names,
        atSec: opts.atSec,
        fps,
        size: base.size,
        out,
        logDir: studioDir
      },
      (outcome) => {
        const made = existsSync(join(studioDir, out)) && statSync(join(studioDir, out)).size > 0
        const error = outcome.cancelled
          ? (outcome.reason ?? '已取消')
          : outcome.timedOut
            ? '方向帧渲染超时'
            : outcome.exitCode !== 0
              ? `render.mjs 退出码 ${String(outcome.exitCode)}`
              : made
                ? null
                : '渲染结束但没找到方向接触表'
        if (!error)
          this.note(
            dir,
            'studio styleframes',
            `${opts.names.join('/')} @ ${opts.atSec.join('/')}s`,
            opts.source ?? 'ui'
          )
        return { qa: null, deliverable: null, error }
      }
    )
    return jobId
  }

  /**
   * 老工程补封面页（2026-11-12）：封面是**第二份画面源码**（`studio/cover.html` + `cover.js`），
   * scaffold 时随建随给；这份能力上线前建的工程没有这两个文件，于是「生成封面」会直接抛错。
   *
   * 三条纪律：
   * 1. **幂等且不覆盖**：任一文件已存在就跳过——用户或 AI 改过的封面比 starter 新，绝不能被重置。
   * 2. 唯一来源是技能 `assets/starter/`（和 scaffold.sh 同一对文件），在这里手抄一份画面代码就等于养两个版本。
   * 3. 只补到已经 scaffold 过的工程（`meta.studio` 存在）；还没初始化技能工程的工程连 index.html 都没有，
   *    补了封面也没有预览可看，等构建工程时自然带上。
   *
   * 标题顺手换成本工程的名字：默认骨架写着「一条过」，用户点开封面看到别人的标题会当成 bug。
   * 替换不上就原样落盘（starter 换写法了也只是回到默认文案，不该因此让整条链路失败）。
   */
  ensureCoverPage(dirOpt?: string): boolean {
    // 走 ctx() 会先要「技能根就绪」（三个 CLI 齐全），而补页只用到 starter 里那两份文件；
    // 这里只要工程与 studio 字段，缺什么都当「现在补不了」，交给调用方照旧报错/404。
    let dir: string
    let meta: ProjectJson
    try {
      dir = dirOpt ?? this.projects.currentDir()
      meta = this.readMeta(dir)
    } catch {
      return false
    }
    if (!meta.studio) return false
    const studioDir = this.studioDirFor(dir, meta.studio)
    const starter = join(resolveShowreelRoot(this.getSkillRoot()), 'assets', 'starter')
    let seeded = false
    const pages: Array<[string, string]> = [
      ['cover.html', readFileSync(join(starter, 'cover.html'), 'utf8')],
      ['cover.js', this.coverSourceFor(meta, starter)]
    ]
    for (const [name, body] of pages) {
      const dest = join(studioDir, name)
      if (existsSync(dest)) continue
      writeFileSync(dest, body)
      seeded = true
    }
    if (seeded) {
      /**
       * 补页写入不算「用户改了封面」：否则打开一个老工程、点一下封面页，
       * 就会凭空多出一张默认封面并把工程卡面换掉（用户没做任何设计）。
       * 3 秒抑制窗口足够覆盖 watcher 的 1.2s 防抖；超出窗口的写入一律当成真改动。
       */
      this.coverSuppressedUntil.set(resolve(dir).toLowerCase(), Date.now() + 3000)
      this.note(dir, 'studio cover scaffold', 'cover.html + cover.js', 'ui')
    }
    return seeded
  }

  /**
   * 老工程补技法库（2026-12-12）：`kit.js` 是随骨架下发的公共技法库（网点 / 抖线 / 纸纹 / 发光 /
   * 等距投影 / 字幕条……），画面源码从 `./kit.js` 取用。能力上线前建的工程没有这个文件，
   * 而内部 AI 新写的画面会按风格手册引用它——缺了就是整页模块加载失败：预览黑屏、READY 永远不置位。
   *
   * 纪律与 ensureCoverPage 同三条：幂等且不覆盖、唯一来源是技能 `assets/starter/`、只补到已 scaffold 的工程。
   * `target` 是 kit.js **所在的目录**：主链的技能工程根，或 `studio/long/chapters/<id>` 下一个已存在的章工程。
   * 别的目录一律不补——这不是把 starter 变成万能兜底。
   *
   * 三个入口都调它：读 kit.js、落盘一份引用了 kit.js 的源码、预览静态托管第一次来要 kit.js。
   */
  seedKit(dir: string, target: string): boolean {
    let meta: ProjectJson
    try {
      meta = this.readMeta(dir)
    } catch {
      return false
    }
    if (!meta.studio) return false
    const studioDir = resolve(this.studioDirFor(dir, meta.studio))
    const dest = resolve(target)
    const rel = relative(studioDir, dest).split(sep).join('/')
    const chapterId = rel.startsWith(`${LONG_CHAPTERS_REL}/`)
      ? rel.slice(LONG_CHAPTERS_REL.length + 1)
      : ''
    const inPlace =
      rel === '' ||
      (isSafeChapterId(chapterId) &&
        resolve(chapterProjectDir(studioDir, chapterId)) === dest &&
        existsSync(dest))
    if (!inPlace) return false
    const file = join(dest, 'kit.js')
    if (existsSync(file)) return false
    writeFileSync(
      file,
      readFileSync(join(resolveShowreelRoot(this.getSkillRoot()), 'assets', 'starter', 'kit.js'), 'utf8')
    )
    this.note(dir, 'studio kit scaffold', rel === '' ? 'kit.js' : `${rel}/kit.js`, 'ui')
    return true
  }

  /**
   * 源码读写落到 kit.js **旁边**之前先把它补齐。名字先过名单闸（越域照旧由调用方那一读/一写去拒），
   * 补不上也不在这里报：技能根缺 starter 时，随后的读或渲染会给出各自的原话。
   */
  private seedKitNextTo(
    dir: string,
    studioDir: string,
    file: string,
    fence: StudioFence,
    mode: 'read' | 'write'
  ): void {
    try {
      this.seedKit(dir, dirname(resolveStudioSource(studioDir, file, fence, mode)))
    } catch {
      // 见上：回填是顺手的补位，不是一道闸
    }
  }

  /**
   * 封面现状（只读）：`cover.js` 里 COVER 的文案 / 配色、登记过的 PNG 是否还在。
   *
   * 为什么由主进程读、而不是让 MCP 自己拼：封面文案是**画面源码的一部分**，
   * 解析口径（`parseCoverSource`）必须与时间轴解析同源同纪律——只读文本，绝不 import / eval。
   * 读不出来就如实给 null，别猜「大概写了什么」。
   */
  coverInfo(opts: { dir?: string } = {}): {
    copy: CoverCopy | null
    png: string | null
    relative: string | null
    hasPage: boolean
  } {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const studioDir = meta.studio ? this.studioDirFor(dir, meta.studio) : studioDirOf(dir)
    const pageFile = join(studioDir, 'cover.js')
    const hasPage = existsSync(pageFile)
    let copy: CoverCopy | null = null
    if (hasPage) {
      try {
        copy = parseCoverSource(readFileSync(pageFile, 'utf8'))
      } catch {
        copy = null
      }
    }
    const rel = meta.cover ?? null
    const abs = rel ? resolve(dir, rel) : null
    const png =
      abs && isWithinProject(dir, abs) && existsSync(abs) && statSync(abs).isFile() ? abs : null
    return { copy, png, relative: png ? rel : null, hasPage }
  }

  /** starter 的封面骨架 + 本工程的标题（替换不上就原样返回） */
  private coverSourceFor(meta: ProjectJson, starter: string): string {
    const raw = readFileSync(join(starter, 'cover.js'), 'utf8')
    const name = meta.name.trim()
    if (!name) return raw
    // 只认 starter 里那一行 `  title: '…',`，别去动下面的绘制代码
    return raw.replace(/^(\s*title:\s*)'[^']*'/m, `$1${JSON.stringify(name)}`)
  }

  /**
   * 封面出图（2026-11-12）：把 `studio/cover.html` 渲成一张 PNG，登记到 `project.json.cover`。
   *
   * 三条硬约束，和 renderPreview 同源但更窄：
   * 1. 产物只落 `studio/cover/`——runner 侧有闸，这里再算一次相对路径；
   * 2. **不碰 deliverable**：封面和成片是并列交付物，出一张封面不该把「已经出过片」抹掉；
   * 3. 不进审核轮次、不跑 qa：封面是设计物，验收口径是人的眼睛（缩略图里能不能读）。
   *
   * 画幅跟片子走（specFromFormat 的 size）：封面页与片子共用 stageSize/U 的坐标系，
   * 想换封面画幅请复制工程，别在这里单独开一个比例——两个坐标系是 AI 之后所有改动的噩梦。
   */
  renderCover(
    opts: {
      /**
       * 只给内部与测试用：HTTP（/studio/cover）与 MCP（render_cover）都**不透传**它。
       * 封面画幅必须等于工程画幅，否则封面与片子会变成两个坐标系。
       */
      size?: string
      source?: StudioSource
      dir?: string
      /** 终态回调（成功失败都调）：自动出图要靠它把队列往下推 */
      done?: () => void
    } = {}
  ): string {
    const { dir, meta, skill } = this.ctx(opts.dir)
    const studioDir = this.targetStudioDir(dir, meta, false)
    // 老工程先补页（幂等）：还缺就说明技能包里的 starter 不完整，这已经超出「补一份」的范畴
    if (!existsSync(join(studioDir, 'cover.html'))) this.ensureCoverPage(dir)
    if (!existsSync(join(studioDir, 'cover.html')))
      throw new Error(
        `没有封面页也补不上：${join(studioDir, 'cover.html')} 缺失，技能包的 assets/starter/ 里应有 cover.html + cover.js`
      )
    const base = specFromFormat(meta.format, meta.size)
    const size = opts.size ?? base.size
    if (!isSafeSize(size)) throw new Error(`SIZE 不合法：${size}`)
    const out = 'cover/cover.png'
    const rel = `${studioDirRef()}/cover/cover.png`
    // 出图会原地覆盖 cover.png：先记下上一张的字节，等新图真的变了才留进历史
    const prevCover = this.snapshotCover(studioDir)
    const jobId = this.begin('build')
    this.run(
      jobId,
      {
        kind: 'cover',
        root: skill.root,
        projectDir: dir,
        studioDir,
        size,
        out,
        logDir: studioDir
      },
      (outcome) => {
        try {
          const abs = join(studioDir, 'cover', 'cover.png')
          const made = existsSync(abs) && statSync(abs).size > 0
          const error = outcome.cancelled
            ? (outcome.reason ?? '已取消')
            : outcome.timedOut
              ? '封面出图超时'
              : outcome.exitCode !== 0
                ? `cover.mjs 退出码 ${String(outcome.exitCode)}`
                : made
                  ? null
                  : '出图结束但没找到 cover/cover.png'
          if (!error) {
            this.projects.setCoverAt(dir, rel)
            this.note(dir, 'studio cover', rel, opts.source ?? 'ui')
            /*
             * 内容真变了才留历史：同一份源码重跑两次（watcher + 手动/重试）不该往历史里塞两张
             * 一模一样的图。先比字节再归档——PNG 是确定性产物，同源同尺寸必然逐字节相同。
             */
            if (prevCover) {
              try {
                if (!readFileSync(abs).equals(prevCover)) this.archiveCover(studioDir, prevCover)
              } catch {
                // 读不到新图就当作没变，历史少一张不影响主链
              }
            }
          }
          // 成败都记到内存：监视器底部那行「封面出图失败：…」读的就是它
          if (error) this.coverErrors.set(resolve(dir).toLowerCase(), error)
          else this.coverErrors.delete(resolve(dir).toLowerCase())
          // deliverable 原样带回（可能有、可能还没有）：封面不改变成片事实
          return { qa: null, deliverable: meta.deliverable ?? null, error }
        } finally {
          opts.done?.()
        }
      },
      { dir }
    )
    return jobId
  }

  /**
   * 预览自动混音：总谱或配音一变，就把 `audio.mjs build` 的产物 `audio/music.wav` 备好。
   * preview.js 按 final/narration/music 的顺序探测，前两条只在正式出片时生成——
   * 没有这一步，用户在编辑器里看预览永远是无声的，直到出了成片才有声音（本末倒置）。
   */
  private audioTimers = new Map<string, NodeJS.Timeout>()
  private audioRunning = new Set<string>()
  private audioDirty = new Set<string>()
  private audioRenderedHash = new Map<string, string>()
  private audioErrors = new Map<string, string>()

  /** 这个工程上次自动混音为什么没成（成功过就是 null） */
  audioErrorAt(dir: string): string | null {
    return this.audioErrors.get(resolve(dir).toLowerCase()) ?? null
  }

  /** 总谱与配音的内容指纹：任何一处变了都要重混，免得预览听着是上一版 */
  private audioSourceHash(studioDir: string): string {
    const h = createHash('sha1')
    for (const name of ['score.mjs', 'score.tone.js']) {
      try {
        h.update(readFileSync(join(studioDir, name)))
      } catch {
        h.update(`missing:${name}`)
      }
    }
    const audioDir = join(studioDir, 'audio')
    try {
      for (const name of readdirSync(audioDir).sort()) {
        if (!/\.wav$/i.test(name)) continue
        try {
          const s = statSync(join(audioDir, name))
          h.update(`${name}:${s.size}:${Math.floor(s.mtimeMs)}`)
        } catch {
          h.update(`missing:${name}`)
        }
      }
    } catch {
      h.update('no-audio-dir')
    }
    return h.digest('hex')
  }

  /** 总谱落盘即排一次混音（1.5s 防抖：一条 AI 回复里的多次写入只混一次） */
  scheduleAudio(dir: string): void {
    const key = resolve(dir).toLowerCase()
    const prev = this.audioTimers.get(key)
    if (prev) clearTimeout(prev)
    this.audioTimers.set(
      key,
      setTimeout(() => {
        this.audioTimers.delete(key)
        this.runAudioJob(key, dir)
      }, 1500)
    )
  }

  private runAudioJob(key: string, dir: string): void {
    const { meta, skill } = this.ctx(dir)
    const studioDir = this.targetStudioDir(dir, meta, false)
    const score = existsSync(join(studioDir, 'score.mjs'))
      ? 'score.mjs'
      : existsSync(join(studioDir, 'score.tone.js'))
        ? 'score.tone.js'
        : null
    if (!score) return
    const hash = this.audioSourceHash(studioDir)
    if (this.audioRenderedHash.get(key) === hash) return
    if (this.audioRunning.has(key)) {
      this.audioDirty.add(key)
      return
    }
    this.audioRunning.add(key)
    this.audioDirty.delete(key)
    try {
      const jobId = this.begin('build')
      this.run(
        jobId,
        {
          kind: 'audio',
          root: skill.root,
          projectDir: dir,
          studioDir,
          score,
          out: 'audio/music.wav',
          logDir: studioDir
        },
        (outcome) => {
          const made = existsSync(join(studioDir, 'audio', 'music.wav'))
          const error = outcome.cancelled
            ? (outcome.reason ?? '已取消')
            : outcome.timedOut
              ? '自动混音超时'
              : outcome.exitCode !== 0
                ? `audio.mjs 退出码 ${String(outcome.exitCode)}`
                : made
                  ? null
                  : '混音结束但没找到 audio/music.wav'
          if (!error) {
            this.projects.noteAt(
              dir,
              'studio audio/music.wav',
              '无',
              '总谱落盘自动混音（预览有声）',
              'system'
            )
          }
          if (error) this.audioErrors.set(key, error)
          else this.audioErrors.delete(key)
          this.audioRenderedHash.set(key, hash)
          this.audioRunning.delete(key)
          if (!error && this.audioDirty.delete(key)) this.scheduleAudio(dir)
          return { qa: null, deliverable: meta.deliverable ?? null, error }
        },
        { dir }
      )
    } catch (e) {
      this.audioRunning.delete(key)
      const why = e instanceof Error ? e.message : String(e)
      this.audioErrors.set(key, why.slice(0, 200))
      if (why.includes('已有出片任务')) {
        // 出片占用 runner：别把这次算成「已混过」，等它结束再排一次
        setTimeout(() => this.scheduleAudio(dir), 5000)
      } else {
        this.audioRenderedHash.set(key, hash)
      }
    }
  }

  /** 封面自动出图：待跑定时器 / 正在跑 / 跑的时候又被改过（脏标记） */
  private coverTimers = new Map<string, NodeJS.Timeout>()
  private coverRunning = new Set<string>()
  private coverDirty = new Set<string>()
  /** 补页写入的抑制窗口：这一刻之前到来的 cover 事件不当作「用户改了封面」 */
  private coverSuppressedUntil = new Map<string, number>()
  /** 上一次真正出图时的源码指纹（内容 hash）：内容没变就不该再跑一次 Chromium */
  private coverRenderedHash = new Map<string, string>()
  /**
   * 最近一次封面出图的失败原因（内存态，成功一次就删）。
   * 出图是**自动**触发的：没有这条，AI 写坏 cover.js 时用户只会看到「卡面还是旧那张」，
   * 完全不知道出图挂了。状态的出口是 /studio/status 的 coverError，监视器底部一行。
   */
  private coverErrors = new Map<string, string>()

  /** 这个工程上次封面出图为什么没成（成功过就是 null） */
  coverErrorAt(dir: string): string | null {
    return this.coverErrors.get(resolve(dir).toLowerCase()) ?? null
  }

  /* ── 封面历史（2026-11-12）─────────────────────────────────────────────────
   * 封面是自动出图的：AI 改一版、出图、用户看一眼说不喜欢，改回去就没了——源码是 AI 现写的，
   * 旧版 PNG 是唯一能「退回上一版」的证据。所以每次出图前先记下上一张，
   * 新图真的不一样才把它落到历史里。
   *
   * 三条纪律：
   * 1. **按内容命名**（sha1 前 12 位）：同一张图重复存档自动去重，不会因为连跑几次渲染
   *    就把历史塞满同样的图；
   * 2. 只留最近 5 张：这是「回退一步」的余地，不是版本库，别把工程目录越滚越大；
   * 3. 全程 try/catch：历史是加分项，存不下最多没有回退，绝不能让出图中断。
   */
  private coverHistoryDir(studioDir: string): string {
    return join(studioDir, 'cover', 'history')
  }

  /** 出图前记下现在这张的字节（没有就 null）：出完拿它跟新图比，一样就不进历史 */
  private snapshotCover(studioDir: string): Buffer | null {
    try {
      const cur = join(studioDir, 'cover', 'cover.png')
      if (!existsSync(cur) || !statSync(cur).isFile()) return null
      return readFileSync(cur)
    } catch {
      return null
    }
  }

  private archiveCover(studioDir: string, buf: Buffer): void {
    try {
      const dir = this.coverHistoryDir(studioDir)
      const dest = join(
        dir,
        `cover-${createHash('sha1').update(buf).digest('hex').slice(0, 12)}.png`
      )
      if (existsSync(dest)) return
      mkdirSync(dir, { recursive: true })
      writeFileSync(dest, buf)
      const kept = readdirSync(dir)
        .filter((name) => name.endsWith('.png'))
        .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
      for (const stale of kept.slice(5)) rmSync(join(dir, stale.name), { force: true })
    } catch {
      // 存不下就算了：下一次出图照样跑
    }
  }

  /** 封面历史（新→旧）：`restore_cover` 的 index 就是这里的下标 */
  coverHistory(opts: { dir?: string } = {}): Array<{ file: string; bytes: number; at: string }> {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const studioDir = meta.studio ? this.studioDirFor(dir, meta.studio) : studioDirOf(dir)
    const hdir = this.coverHistoryDir(studioDir)
    if (!existsSync(hdir)) return []
    try {
      return readdirSync(hdir)
        .filter((name) => name.endsWith('.png'))
        .map((name) => {
          const st = statSync(join(hdir, name))
          return {
            file: name,
            bytes: st.size,
            at: new Date(st.mtimeMs).toISOString(),
            mtime: st.mtimeMs
          }
        })
        .sort((a, b) => b.mtime - a.mtime)
        .map(({ file, bytes, at }) => ({ file, bytes, at }))
    } catch {
      return []
    }
  }

  /**
   * 回退封面到历史里的第 index 张（0 = 上一版）。只换 `cover.png` 与登记，
   * **不重新渲染、不碰 cover.js**：源码还是那一版坏代码，所以出图失败的原因不会被这条清掉
   * ——AI 该改的仍然是源码。
   */
  restoreCover(
    index: number,
    opts: { dir?: string; source?: StudioSource } = {}
  ): { file: string; relative: string } {
    const dir = opts.dir ?? this.projects.currentDir()
    const meta = this.readMeta(dir)
    const studioDir = meta.studio ? this.studioDirFor(dir, meta.studio) : studioDirOf(dir)
    const list = this.coverHistory({ dir })
    const pick = list[index]
    if (!pick) throw new Error(`没有第 ${index} 版封面（历史里只有 ${list.length} 张）`)
    const from = join(this.coverHistoryDir(studioDir), pick.file)
    const to = join(studioDir, 'cover', 'cover.png')
    mkdirSync(join(studioDir, 'cover'), { recursive: true })
    copyFileSync(from, to)
    const rel = `${studioDirRef()}/cover/cover.png`
    this.projects.setCoverAt(dir, rel)
    this.note(dir, 'studio cover', `${rel} ← ${pick.file}（${pick.at}）`, opts.source ?? 'agent')
    return { file: pick.file, relative: rel }
  }

  /**
   * 封面源码被写过之后自动重出一张 PNG（2026-11-12 用户拍板：不要「生成封面」按钮）。
   *
   * 排队而不是直接调，有两个理由：
   * 1. cover.mjs 每次起一个 Chromium，约 2 秒；AI 一次改动常连着写 cover.js 好几遍
   *    （分段补丁、先写骨架再补细节），并发起三次既烧机器，还可能让先完成的那张反而后落盘；
   * 2. 用户看到的必须是「最后那一版」——正在跑就只记一个脏标记，跑完再补一次，永远只留最新。
   *
   * 起手防抖 1.5s：一条 AI 回复里的多次写入应该只出一次图。
   */
  scheduleCover(dir: string): void {
    const key = resolve(dir).toLowerCase()
    if (Date.now() < (this.coverSuppressedUntil.get(key) ?? 0)) return
    const prev = this.coverTimers.get(key)
    if (prev) clearTimeout(prev)
    this.coverTimers.set(
      key,
      setTimeout(() => {
        this.coverTimers.delete(key)
        this.runCoverJob(key, dir)
      }, 1500)
    )
  }

  /** 封面源码的内容指纹：cover.js + cover.html 一起算，谁改了都算变 */
  private coverSourceHash(studioDir: string): string {
    const h = createHash('sha1')
    for (const name of ['cover.js', 'cover.html']) {
      try {
        h.update(readFileSync(join(studioDir, name)))
      } catch {
        h.update(`missing:${name}`)
      }
    }
    return h.digest('hex')
  }

  private runCoverJob(key: string, dir: string): void {
    const studioDir = this.studioDirAt(dir)
    if (!studioDir) return
    const hash = this.coverSourceHash(studioDir)
    // 同一份源码只出一次图：写工具与 watcher 都会通知，一次改动常常触发两次；
    // 内容没变就跳过，省掉一次 2 秒的 Chromium（也避免两张图互相覆盖）。
    if (this.coverRenderedHash.get(key) === hash) return
    if (this.coverRunning.has(key)) {
      // 正在出图：只记脏，等这一轮 done 再补跑
      this.coverDirty.add(key)
      return
    }
    this.coverRunning.add(key)
    this.coverDirty.delete(key)
    try {
      this.renderCover({
        dir,
        // 自动触发算 agent 的账：不是人点的按钮（ui），也不是外部改文件（system）
        source: 'agent',
        done: () => {
          this.coverRenderedHash.set(key, hash)
          this.coverRunning.delete(key)
          if (this.coverDirty.delete(key)) this.scheduleCover(dir)
        }
      })
    } catch (e) {
      this.coverRunning.delete(key)
      // 也记下指纹：坏代码没必要每次改动都重试一遍，等用户/ AI 真改了内容再说
      this.coverRenderedHash.set(key, hash)
      const why = (e instanceof Error ? e.message : String(e)).slice(0, 200)
      this.coverErrors.set(key, why)
      try {
        this.projects.noteAt(dir, 'studio cover', '未出图', why, 'system')
      } catch {
        // 工程已关：丢弃
      }
    }
  }

  /* ── 素材进入章工程（P5-4）───────────────────────────────────────────────
   * 只有两种形态：静帧直拷、视频抽帧成序列（§17.3 裁定 1：技能 `serve()` 无 Range，`<video>` seek 归零）。
   * 落点在该章自己的 `assets/<slug>/`——`serve()` 的 HTTP 根就是章目录，跨目录引用不到。
   */

  /** 导入静帧：同步拷进该章自己的 assets/<slug>/，带 manifest 供章页面枚举 */
  importStill(opts: {
    chapterId: string
    mediaNames: string[]
    slug?: string
    source?: StudioSource
    dir?: string
  }): AssetManifest {
    const { dir, meta } = this.ctx(opts.dir)
    const studioDir = this.targetStudioDir(dir, meta, false)
    this.requireChapterDir(studioDir, opts.chapterId)
    if (!opts.mediaNames.length) throw new Error('没有要导入的静帧')
    const sourcesAbs = opts.mediaNames.map((n) => this.projects.resolveMediaFileAt(dir, n))
    const slug = this.assetSlugFor(studioDir, opts.chapterId, opts.slug, opts.mediaNames[0])
    const manifest = importAssetStill(studioDir, {
      chapterId: opts.chapterId,
      sourcesAbs,
      slug,
      fps: this.assetFps(studioDir)
    })
    this.note(
      dir,
      'long asset still',
      `${manifest.dir}（${manifest.frames} 张）`,
      opts.source ?? 'ui'
    )
    return manifest
  }

  /** 导入视频片段：ffmpeg 抽帧成 `f0000.jpg…`，帧数与体积先估后拒，产物以目录里的真实文件为准 */
  importFrames(opts: {
    chapterId: string
    mediaName: string
    fps?: number
    width?: number
    slug?: string
    source?: StudioSource
    dir?: string
  }): string {
    const { dir, meta, skill } = this.ctx(opts.dir)
    const studioDir = this.targetStudioDir(dir, meta, false)
    this.requireChapterDir(studioDir, opts.chapterId)
    const src = this.projects.resolveMediaFileAt(dir, opts.mediaName)
    const info = this.projects.mediaInfoAt(dir, opts.mediaName)
    if (info.error) throw new Error(`素材探测失败：${info.error}`)
    const fps = this.assetFps(studioDir, opts.fps)
    const slug = this.assetSlugFor(studioDir, opts.chapterId, opts.slug, src)
    const plan = planAssetFrames({
      durationSec: info.durationSec ?? NaN,
      fps,
      width: info.width ?? NaN,
      height: info.height ?? NaN,
      targetWidth: opts.width
    })
    if (plan.errors.length) throw new Error(plan.errors.join('；'))
    // ffmpeg 的 image2 muxer 不建目录（实测 Could not open file）：spawn 前 mkdir
    ensureChapterAssetDir(studioDir, opts.chapterId, slug)
    const jobId = this.begin('frames')
    this.run(
      jobId,
      {
        kind: 'frames',
        root: skill.root,
        projectDir: dir,
        studioDir,
        source: src,
        dest: assetDirRel(opts.chapterId, slug),
        fps,
        maxFrames: plan.frames,
        width: opts.width,
        logDir: studioDir
      },
      (outcome) => {
        let error: string | null = null
        let manifest: AssetManifest | null = null
        if (outcome.cancelled) error = outcome.reason ?? '已取消'
        else if (outcome.timedOut) error = '抽帧超时'
        else if (outcome.exitCode !== 0) error = `ffmpeg 抽帧退出码 ${String(outcome.exitCode)}`
        else {
          try {
            manifest = finalizeFrameManifest(studioDir, {
              chapterId: opts.chapterId,
              slug,
              fps,
              sourceAbs: src
            })
          } catch (e) {
            error = e instanceof Error ? e.message : String(e)
          }
        }
        if (manifest)
          this.note(
            dir,
            'long asset frames',
            `${manifest.dir} / ${manifest.frames} 帧 @ ${fps}fps`,
            opts.source ?? 'ui'
          )
        return { qa: null, deliverable: null, error }
      }
    )
    return jobId
  }

  /** 某一章已导入的素材（面板回显与章页面按 manifest preload 的依据） */
  chapterAssets(opts: { chapterId: string; dir?: string }): AssetManifest[] {
    const { dir, meta } = this.ctx(opts.dir)
    const studioDir = this.targetStudioDir(dir, meta, false)
    const assetsRoot = join(this.requireChapterDir(studioDir, opts.chapterId), ASSET_DIR_NAME)
    if (!existsSync(assetsRoot)) return []
    const out: AssetManifest[] = []
    for (const name of readdirSync(assetsRoot)) {
      const m = readAssetManifest(join(assetsRoot, name))
      if (m) out.push(m)
    }
    return out
  }

  /* ── Tone 档（P5-5）──────────────────────────────────────────────────────
   * 应用不跑 npm：探测 + 一条照抄命令；唯一主动动作是走白名单的 `audio.mjs samples <pack>`。
   */

  /** tone 依赖就绪了吗：缺 tone / 缺采样包各给一条命令。搜索基座是 score 所在的 studio/，不是工程根 */
  audioTier(opts: { dir?: string; audio?: ShowreelAudioMode } = {}): AudioTierStatus {
    const root = showreelStatus(this.getSkillRoot()).root
    let scoreDir: string | null = null
    try {
      const dir = opts.dir ?? this.projects.currentDir()
      scoreDir = this.targetStudioDir(dir, this.readMeta(dir), false)
    } catch {
      // 没开工程：仍然报得出 tone 在不在技能目录里，只是少一级搜索路径
    }
    return audioTierStatusSchema.parse(audioTierStatus(root, scoreDir, opts.audio))
  }

  /** 下载采样包：单任务互斥照旧（不能一边出片一边拉 2MB 的包） */
  fetchSamples(opts: { pack: string; source?: StudioSource; dir?: string }): string {
    const { dir, skill } = this.ctx(opts.dir)
    if (!isShowreelPack(opts.pack))
      throw new Error(`采样包只能是 ${SHOWREEL_PACKS.join('/')}：${opts.pack}`)
    const samplesRoot = samplesDirOf(skill.root)
    const jobId = this.begin('samples')
    this.run(
      jobId,
      {
        kind: 'samples',
        root: skill.root,
        projectDir: dir,
        pack: opts.pack,
        samplesDir: samplesRoot,
        logDir: dir
      },
      (outcome) => {
        const state = packState(samplesRoot, opts.pack)
        let error: string | null = null
        if (outcome.cancelled) error = outcome.reason ?? '已取消'
        else if (outcome.timedOut) error = '下载超时'
        else if (outcome.exitCode !== 0)
          error = `audio.mjs samples 退出码 ${String(outcome.exitCode)}`
        else if (!state.present) error = `下载结束但 ${state.dir} 里还是没有文件`
        if (!error)
          this.note(
            dir,
            'samples fetch',
            `${opts.pack} / ${state.files} 个文件`,
            opts.source ?? 'ui'
          )
        return { qa: null, deliverable: null, error }
      }
    )
    return jobId
  }

  /** 章工程必须先在：素材进的是该章自己的目录 */
  private requireChapterDir(studioDir: string, chapterId: string): string {
    if (!isSafeChapterId(chapterId))
      throw new Error(`章节 id 不合法：${chapterId}（只用小写字母、数字与 -，且是目录名）`)
    const dir = chapterProjectDir(studioDir, chapterId)
    if (!existsSync(join(dir, 'index.html')))
      throw new Error(`章节工程还不存在：long/chapters/${chapterId}（先生成章节工程再导素材）`)
    return dir
  }

  /** 缺省帧率跟着清单走：素材序列的帧率和章渲染的帧率不一致，页面就得自己换算 */
  private assetFps(studioDir: string, hint?: number): number {
    const fps = hint ?? readSpec(studioDir)?.fps ?? 30
    if (!isSafeFps(fps)) throw new Error(`帧率不合法：${fps}`)
    return fps
  }

  private assetSlugFor(
    studioDir: string,
    chapterId: string,
    wanted: string | undefined,
    src: string
  ): string {
    const raw = (wanted?.trim() || assetSlugOf(src)).replace(/[^a-z0-9-]/g, '')
    if (!raw) throw new Error(`素材名不能做成目录名：${wanted ?? src}`)
    return uniqueAssetSlug(studioDir, chapterId, raw)
  }

  /**
   * 长片成片的绝对路径：不查 project.json（裁定 4：长片不写索引），
   * 只认 `studio/long/out/final.mp4` 存在且落在工程目录内。
   */
  longFile(): string | null {
    try {
      const dir = this.projects.currentDir()
      const studioDir = this.targetStudioDir(dir, this.readMeta(dir), false)
      if (!longOutRef(studioDir)) return null
      const abs = longOutPath(studioDir)
      return isWithinProject(dir, abs) && existsSync(abs) ? abs : null
    } catch {
      return null
    }
  }

  /** 成片 / 海报 / 封面的绝对路径：只认 project.json 里的 deliverable 字段，且必须在工程目录内 */
  deliverableFile(kind: 'mp4' | 'poster' | 'cover' = 'mp4'): string | null {
    // 没开工程就没有「当前成片」：这里必须回 null 而不是抛——`/studio/status` 靠它算指纹，
    // 一抛就把整条状态路由打成 400，而「还没选工程」恰恰是最需要看状态的时候（M21 外部 AI 的第一步）。
    let dir: string
    try {
      dir = this.projects.currentDir()
    } catch {
      return null
    }
    const meta = this.readMeta(dir)
    // cover 在 project.json 顶层（与 deliverable 并列）：封面可以先于成片存在，
    // 而 deliverable.mp4 是必填，塞不进去。见 project-schema 里那段说明。
    const rel =
      kind === 'mp4'
        ? meta.deliverable?.mp4
        : kind === 'cover'
          ? meta.cover
          : meta.deliverable?.poster
    if (!rel) return null
    const abs = resolve(dir, rel)
    if (!isWithinProject(dir, abs) || !abs.startsWith(resolve(dir) + sep)) return null
    return existsSync(abs) && statSync(abs).isFile() ? abs : null
  }

  /** 应用退出：还活着的进程树必须跟着收 */
  dispose(): void {
    this.runner.dispose()
  }

  /** 给工作区 / agent 用：显式工程目录的技能工程路径（没有 scaffold 返回 null） */
  studioDirAt(dir: string): string | null {
    try {
      const meta = this.readMeta(dir)
      return meta.studio ? this.studioDirFor(dir, meta.studio) : null
    } catch {
      return null
    }
  }

  currentStudioDir(): string | null {
    try {
      return this.studioDirAt(this.projects.currentDir())
    } catch {
      return null
    }
  }

  /** 技能工程目录必须在：源码读写通道都从这一句起（没 scaffold 就点名，不猜路径） */
  private requireStudioDir(dir: string): string {
    const studioDir = this.studioDirAt(dir)
    if (!studioDir)
      throw new Error('这个工程还没有技能工程：先 scaffold_project（长片章先补章工程）')
    return studioDir
  }

  /**
   * 读技能工程源码（P6-1）：内容当**不透明文本**搬出去，主进程不解析画面代码
   * （PLAN §250 的裁定：红线拦的是进运行时 / 被打包 / 被执行，不是「主进程看不见」）。
   * `fence` 由调用方按角色组装（main/agent-rules.ts 的 studioFenceFor），这里不判名单。
   */
  readStudioSourceAt(
    dir: string,
    file: string,
    fence: StudioFence,
    window: StudioFileWindow = {}
  ): StudioFileText {
    const studioDir = this.requireStudioDir(dir)
    // 读 kit.js（主链或某个章工程）之前先补齐：老工程没有这份文件
    if (isKitFile(file)) this.seedKitNextTo(dir, studioDir, file, fence, 'read')
    return readStudioFile(studioDir, file, fence, window)
  }

  /**
   * 分段写的暂存区（P4，2026-11-15）：key = 目标源码的绝对路径。
   * **只放内存**：半份源码落盘会让预览与出片都看到断掉的画面，比不写更糟。
   * 30 分钟没动就当这条线放弃了（模型被用户打断、换工程、关会话都在这个量级里）。
   */
  private staged = new Map<string, { text: string; parts: number; touchedAt: number }>()

  /**
   * 写技能工程源码（P6-1）：`fence.allow` 是角色的写域（画面域归剪辑、音频域归混音；总编 = 两域全）。
   * 这里只落一次盘 + 记一条 journal 账，改动前后各是多少字节要看得见。
   *
   * `part` 是 P4 补的分段写：一份 30KB 的画面源码单条消息写不完，撞上输出上限就被整批判死；
   * 过去只有整份覆盖，模型没法「先写骨架再补」，只能原样重发又截断。现在分几段喂同一份内容，
   * 只有最后一段（`last`）真落盘并过契约闸——中途断了，盘上的文件一个字都不动。
   */
  writeStudioSourceAt(
    dir: string,
    opts: {
      file: string
      text: string
      fence: StudioFence
      source?: StudioSource
      /** 缺省 only = 整份覆盖（老行为） */
      part?: StudioWritePart
    }
  ): StudioWriteResult {
    const part = opts.part ?? 'only'
    const studioDir = this.requireStudioDir(dir)
    // 名单与章工程**每一段都先校验**：越域或章不存在要当场说，不能等最后一段才拒
    const abs = resolveStudioSource(studioDir, opts.file, opts.fence)
    // 空内容的两种合法用法只有「last 只落盘不追加」；整份覆盖给空串会把文件抹成 0 字节
    if (part !== 'last' && !opts.text)
      throw new Error(
        part === 'only'
          ? '整份覆盖不能给空内容：要改哪份文件就把全文给全（想分段写就 part:first → next → last）'
          : "part:'first' / 'next' 要带上这一段的内容，空串不算一段"
      )
    const now = Date.now()
    this.sweepStaged(now)
    if (part === 'only') this.staged.delete(abs)
    const prev = part === 'first' ? undefined : this.staged.get(abs)
    if ((part === 'next' || part === 'last') && !prev) {
      throw new Error(
        `${opts.file} 还没有开始分段写：先发 part:'first' 写开头，再 part:'next' 续中段、part:'last' 收尾。` +
          '（暂存 30 分钟没动就作废；作废期间盘上的文件一直是原来那份。）'
      )
    }
    const text = part === 'only' ? opts.text : `${prev?.text ?? ''}${opts.text}`
    const stagedBytes = Buffer.byteLength(text, 'utf8')
    if (stagedBytes > opts.fence.rules.maxBytes) {
      // 超上限就把这条线整条丢掉：留着它，后面每一段都只会撞同一面墙
      this.staged.delete(abs)
      throw new Error(overCap(stagedBytes, opts.fence, opts.file, false))
    }
    if (part === 'first' || part === 'next') {
      const parts = (prev?.parts ?? 0) + 1
      this.staged.set(abs, { text, parts, touchedAt: now })
      return {
        file: opts.file,
        bytes: 0,
        lines: 0,
        previousBytes: null,
        part,
        committed: false,
        parts,
        stagedBytes,
        stagedLines: countLines(text),
        tail: stagedTail(text)
      }
    }
    this.staged.delete(abs)
    const out = this.commitStudioSource(dir, { ...opts, text })
    return {
      ...out,
      part,
      committed: true,
      parts: (prev?.parts ?? 0) + 1,
      stagedBytes,
      stagedLines: countLines(text),
      tail: stagedTail(text)
    }
  }

  /** 暂存线只在内存里，没人续写就该自己散掉：别让一份被放弃的半成品一直占着名字 */
  private sweepStaged(now: number): void {
    for (const [key, cur] of this.staged) {
      if (now - cur.touchedAt > STAGED_WRITE_TTL_MS) this.staged.delete(key)
    }
  }

  /** 真落盘：形状闸 → 围栏写 → 记账 → 封面重排 */
  private commitStudioSource(
    dir: string,
    opts: { file: string; text: string; fence: StudioFence; source?: StudioSource }
  ): StudioFileWrite {
    /**
     * 时间轴形状闸（2026-11-15）：`timeline.js` 是界面静态解析的那份源码，写法一偏，源码照样落盘、
     * 轨道却是空的，要到出片前的 preflight 才暴露。这里在落盘**之前**按契约拒一次并给出该写成什么样，
     * 让 AI 当轮就改对。围栏层不管语义（它只搬不透明文本），所以这道闸放在编排层。
     */
    const shape = timelineSourceProblem(opts.file, opts.text)
    if (shape) throw new Error(shape)
    // 新写的源码引用了技法库：老工程要当场补上 kit.js，否则这一页连模块都加载不了
    if (/\bkit\.js\b/.test(opts.text))
      this.seedKitNextTo(dir, this.requireStudioDir(dir), opts.file, opts.fence, 'write')
    const out = writeStudioFile(this.requireStudioDir(dir), opts.file, opts.text, opts.fence)
    const source = opts.source === 'ui' ? 'human' : 'agent'
    this.projects.noteAt(
      dir,
      `studio ${out.file}`,
      out.previousBytes === null ? '无（新建）' : `${out.previousBytes}B`,
      `${out.bytes}B / ${out.lines} 行`,
      source
    )
    /**
     * 写到封面源码就直接排一次出图，**不依赖 watcher**：
     * watcher 是惰性挂载的（UI 在编辑器里轮询 /studio/outline 时才挂），而 AI 可以对着
     * 一个「已打开但用户停在首页」的工程改封面——那时候没有 watcher，改动就不该只停在磁盘上。
     */
    const name = out.file.split('/').pop()?.toLowerCase() ?? ''
    if (name === 'cover.js' || name === 'cover.html') this.scheduleCover(dir)
    // 总谱一落盘就自动混出 audio/music.wav：预览页靠它出声，不必等正式出片
    if (name === 'score.mjs' || name === 'score.tone.js') this.scheduleAudio(dir)
    return out
  }

  /** agent 的 gated 工具同步等终态：订阅一次，收到 done/failed/cancelled 即退订 */
  waitForResult(timeoutMs = 30 * 60_000): Promise<BuildResult> {
    return new Promise((resolveP, rejectP) => {
      let done = false
      const settle = (fn: () => void): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        unsubscribe()
        fn()
      }
      const unsubscribe = this.subscribe((e) => {
        if (e.kind === 'done' || e.kind === 'failed' || e.kind === 'cancelled')
          settle(() => resolveP(e.result))
      })
      const timer = setTimeout(
        () => settle(() => rejectP(new Error('等待出片结果超时'))),
        timeoutMs
      )
    })
  }

  /** 阶段名给 UI / agent 用（标签单源在 shared/skill-protocol.ts） */
  static phaseOf(value: string): BuildPhase {
    return BUILD_PHASES.includes(value as BuildPhase) ? (value as BuildPhase) : 'idle'
  }

  /** 给 agent 的只读摘要：不暴露日志全文，只报状态与 qa 结论 */
  summary(): {
    skillReady: boolean
    state: BuildStatus['state']
    phase: BuildPhase
    qaOk: boolean | null
  } {
    const st = this.buildStatus()
    return {
      skillReady: showreelStatus(this.getSkillRoot()).ready,
      state: st.state,
      phase: st.phase,
      qaOk: st.result?.qa?.ok ?? null
    }
  }

  /** 日志全文（验收报告 / 排错用；UI 常规只拿 tail） */
  lastLog(): string {
    return this.logLines.join('\n')
  }
}
