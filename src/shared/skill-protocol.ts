/**
 * 技能出片链的事件契约单源（P2）。主进程 SSE、renderer 出片面板、内部 AI 的出片工具共读一份。
 *
 * 两条纪律：
 * 1. **不编全局百分比**：showreel 的 build.sh 只有「阶段 + 帧数」两级事实（§15.2），
 *    render.mjs 每约 10% 打一行 `<done>/<TOTAL> frames`，其余阶段是自然语言。
 * 2. **qa 是纯文本**：`inspect.mjs qa` 输出 `PASS/FAIL/NOT CHECKED  label — detail`
 *    + 结尾汇总行，没有 JSON。结构化在这里的纯函数里做，别写 JSON.parse。
 *
 * 本文件 node-free（不 import node:fs/path）：node:test 与 renderer 都直接吃。
 */
import { z } from 'zod'
import { deliverableSchema, studioSchema } from './project-schema.ts'

/** scaffold.sh 的 --audio 五档：契约单源，settings/UI/agent 参数表都从这里派生 */
export const SHOWREEL_AUDIO_MODES = ['synth', 'tone', 'layer', 'file', 'none'] as const
export type ShowreelAudioMode = (typeof SHOWREEL_AUDIO_MODES)[number]

/** 构建阶段：与 build.sh 的真实顺序对齐，不塞入想象中的中间态。
 *  长片的「拼接」没有 stdout（ffmpeg 走 `-v error`），所以不给它编一个阶段：只按看得见的行走。 */
export const BUILD_PHASES = [
  'idle',
  'preparing',
  'scaffold',
  'determinism',
  'render',
  'textcheck',
  'qa',
  'done',
  'failed',
  'cancelled'
] as const
export const buildPhaseSchema = z.enum(BUILD_PHASES)
export type BuildPhase = (typeof BUILD_PHASES)[number]

export const BUILD_PHASE_LABELS: Record<BuildPhase, string> = {
  idle: '待命',
  preparing: '准备',
  scaffold: '生成技能工程',
  determinism: '确定性检查',
  render: '渲染画面',
  textcheck: '文字框景',
  qa: '技术验收',
  done: '完成',
  failed: '失败',
  cancelled: '已取消'
}

/** 出片动作名：长片与抽帧各自一条，别把长片塞进 build 的语义里（runner 里的 `BuildAction` 是参数表，不是这个） */
export const BUILD_ACTIONS = ['scaffold', 'build', 'long', 'frames', 'samples'] as const
export const buildActionSchema = z.enum(BUILD_ACTIONS)
export type BuildActionName = (typeof BUILD_ACTIONS)[number]

/** qa 单行结果：PASS / FAIL / NOT CHECKED 三态，A1 要求零 NOT CHECKED */
export const qaCheckStatusSchema = z.enum(['pass', 'fail', 'not_checked'])
export type QaCheckStatus = z.infer<typeof qaCheckStatusSchema>
export const qaCheckSchema = z.object({
  status: qaCheckStatusSchema,
  label: z.string(),
  detail: z.string()
})
export type QaCheck = z.infer<typeof qaCheckSchema>

export const verifyReportSchema = z.object({
  /** 全 PASS 且无 NOT CHECKED 才算过（退出码另算，两者都看） */
  ok: z.boolean(),
  checks: z.array(qaCheckSchema),
  summary: z.string(),
  raw: z.string(),
  passCount: z.number().int().nonnegative(),
  failCount: z.number().int().nonnegative(),
  notCheckedCount: z.number().int().nonnegative()
})
export type VerifyReport = z.infer<typeof verifyReportSchema>

/** 一次出片的最终结果：退出码 + qa 原文 + 产物索引（不存画面状态） */
export const buildResultSchema = z.object({
  ok: z.boolean(),
  exitCode: z.number().int().nullable(),
  cancelled: z.boolean(),
  timedOut: z.boolean(),
  phase: buildPhaseSchema,
  durationMs: z.number().int().nonnegative(),
  logPath: z.string(),
  /** qa 文本结构化；非 build 动作（scaffold）为 null */
  qa: verifyReportSchema.nullable(),
  /** 相对工程目录的成片路径；产物收集失败为 null */
  deliverable: deliverableSchema.nullable(),
  framesDone: z.number().int().nullable(),
  framesTotal: z.number().int().nullable(),
  error: z.string().nullable()
})
export type BuildResult = z.infer<typeof buildResultSchema>

const at = z.string()
const jobId = z.string()

/** 出片进程的进度/终态事件（StudioService 内部广播，不再经 SSE 暴露给前端） */
export const buildEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('start'),
    jobId,
    action: buildActionSchema,
    command: z.string(),
    phase: buildPhaseSchema,
    at
  }),
  z.object({
    kind: z.literal('progress'),
    jobId,
    phase: buildPhaseSchema,
    framesDone: z.number().int().nullable(),
    framesTotal: z.number().int().nullable(),
    /** 长片专用：帧数每章重置，所以「第 i/N 章」必须单独带，不能混进帧进度 */
    chapterId: z.string().nullable(),
    chapterIndex: z.number().int().nullable(),
    chaptersTotal: z.number().int().nullable(),
    tail: z.array(z.string()),
    at
  }),
  z.object({ kind: z.literal('log'), jobId, line: z.string(), at }),
  z.object({ kind: z.literal('done'), jobId, result: buildResultSchema, at }),
  z.object({ kind: z.literal('failed'), jobId, reason: z.string(), result: buildResultSchema, at }),
  z.object({ kind: z.literal('cancelled'), jobId, result: buildResultSchema, at })
])
export type BuildEvent = z.infer<typeof buildEventSchema>

/** GET /studio/status 的响应：UI 刷新后靠它对齐，不必等 SSE 重放 */
export const buildStatusSchema = z.object({
  state: z.enum(['idle', 'running', 'done', 'failed', 'cancelled']),
  jobId: z.string().nullable(),
  action: buildActionSchema.nullable(),
  phase: buildPhaseSchema,
  framesDone: z.number().int().nullable(),
  framesTotal: z.number().int().nullable(),
  chapterId: z.string().nullable(),
  chapterIndex: z.number().int().nullable(),
  chaptersTotal: z.number().int().nullable(),
  /** 日志尾（最多 12 行），UI 只显示这个，不拉全文 */
  tail: z.array(z.string()),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  result: buildResultSchema.nullable()
})
export type BuildStatus = z.infer<typeof buildStatusSchema>

export const TAIL_LINES = 12

/** GET /studio/status 的契约：renderer 用 safeParse，坏契约点名而不是白屏 */
export const showreelStatusSchema = z.object({
  ready: z.boolean(),
  root: z.string(),
  source: z.enum(['override', 'env', 'bundled']),
  missing: z.array(z.string()),
  setupCommand: z.string()
})
export type ShowreelStatus = z.infer<typeof showreelStatusSchema>

export const studioOverviewSchema = z.object({
  skill: showreelStatusSchema,
  projectDir: z.string().nullable(),
  studioDir: z.string().nullable(),
  scaffolded: z.boolean(),
  studio: studioSchema.nullable(),
  deliverable: deliverableSchema.nullable(),
  build: buildStatusSchema,
  /**
   * 最近一次封面出图的失败原因（内存态，成功即清空）；null = 没失败过。
   * 封面出图是自动触发的：没有这条，AI 写坏 cover.js 时用户只会看到「卡面还是旧的那张」，
   * 完全不知道出图挂了——成败都要有一句话挂到监视器上。
   */
  coverError: z.string().nullable().default(null),
  /** 最近一次预览自动混音的失败原因（内存态，成功即清空）；null = 没失败过 */
  audioError: z.string().nullable().default(null)
})
export type StudioOverview = z.infer<typeof studioOverviewSchema>

/**
 * 成片与海报的「变了没有」指纹：mtimeMs + size，不读文件内容、不做哈希。
 * 出片会 `renameSync` 覆盖 out/final.mp4，URL 不变但字节全变；监视器拿它拼 `?v=` 才不会
 * 继续播 Chromium 缓存里的旧片（P0-A：以前必须退出工程重进才看得到新画面）。
 */
export const deliverableStampsSchema = z.object({
  mp4: z.string().nullable(),
  poster: z.string().nullable(),
  /** 封面指纹：出过封面才有值；前端拿它给封面 URL 拼 ?v=，也据此判断「要不要用封面做卡面」 */
  cover: z.string().nullable().default(null)
})
export type DeliverableStamps = z.infer<typeof deliverableStampsSchema>

export function idleBuildStatus(): BuildStatus {
  return {
    state: 'idle',
    jobId: null,
    action: null,
    phase: 'idle',
    framesDone: null,
    framesTotal: null,
    chapterId: null,
    chapterIndex: null,
    chaptersTotal: null,
    tail: [],
    startedAt: null,
    finishedAt: null,
    result: null
  }
}

/** 一行 stdout 能告诉我们的全部事实；phase 为空表示「这一行不改阶段」 */
export interface ParsedBuildLine {
  phase: BuildPhase | null
  framesDone: number | null
  framesTotal: number | null
  /** 长片：`chapter <id>: cached|render attempt n/m` 与拼接行带来的章 id；短片为 null */
  chapterId: string | null
  /** `render attempt n/m` 的 n（重试会让它 >1）；cached 行没有尝试次数，为 null */
  chapterAttempt: number | null
}

const CHAPTER_LINE =
  /^chapter ([a-zA-Z0-9][a-zA-Z0-9_-]{0,63}): (cached|render attempt (\d+)\/(\d+))/

/**
 * 阶段识别按 build.sh 与 build-long.mjs 的真实输出，不按关键字联想：
 * determinism 是 `--determinism` 或 `deterministic: N frames match`，正文渲染是 `rendering N frames` 与 `d/total frames`，
 * 文字审查是 `--text-check`，qa 是 PASS/FAIL/NOT CHECKED 与技术验收汇总行；
 * 长片另有 `chapter <id>: …` 与 `K chapter(s) rendered, M reused`。
 */
export function parseBuildLine(line: string): ParsedBuildLine {
  const text = line.trim()
  if (!text) return noneParse()
  const none = noneParse()

  const chapter = CHAPTER_LINE.exec(text)
  if (chapter)
    return {
      ...none,
      /** cached 没有下一步可看；render attempt 之后紧跟的是这一章的确定性抽帧 */
      phase: chapter[2] === 'cached' ? null : 'determinism',
      chapterId: chapter[1] ?? null,
      chapterAttempt: chapter[3] ? Number(chapter[3]) : null
    }

  const frame = /(\d+)\/(\d+)\s+frames/.exec(text)
  if (frame) {
    return {
      ...none,
      phase: 'render',
      framesDone: Number(frame[1]),
      framesTotal: Number(frame[2])
    }
  }
  const rendering = /rendering\s+(\d+)\s+frames/.exec(text)
  if (rendering)
    return { ...none, phase: 'render', framesDone: 0, framesTotal: Number(rendering[1]) }

  if (/--determinism|deterministic:.*frames match/.test(text))
    return { ...none, phase: 'determinism' }
  if (/--text-check|text check/i.test(text)) return { ...none, phase: 'textcheck' }
  if (/^\s*(PASS|FAIL|NOT CHECKED)\b/.test(text)) return { ...none, phase: 'qa' }
  if (/technical check|All technical checks passed/i.test(text)) return { ...none, phase: 'qa' }
  if (/inspect\.mjs\s+qa/.test(text)) return { ...none, phase: 'qa' }
  if (/\bproject at\b|scaffold\.sh/.test(text)) return { ...none, phase: 'scaffold' }
  if (/^\s*done\s+\S+\.mp4/i.test(text)) return { ...none, phase: 'render' }
  return none
}

function noneParse(): ParsedBuildLine {
  return { phase: null, framesDone: null, framesTotal: null, chapterId: null, chapterAttempt: null }
}

const QA_LINE = /^\s*(PASS|FAIL|NOT CHECKED)\s+(.+?)\s*$/

/** qa 纯文本 → 结构化验收报告；坏行不解析成 check，但原文完整留在 raw 里 */
export function parseQaText(raw: string): VerifyReport {
  const checks: QaCheck[] = []
  let summary = ''
  for (const line of raw.split(/\r?\n/)) {
    const m = QA_LINE.exec(line)
    if (m) {
      const status: QaCheckStatus =
        m[1] === 'PASS' ? 'pass' : m[1] === 'FAIL' ? 'fail' : 'not_checked'
      const body = m[2] ?? ''
      const dash = body.indexOf(' — ')
      checks.push({
        status,
        label: (dash >= 0 ? body.slice(0, dash) : body).trim(),
        detail: (dash >= 0 ? body.slice(dash + 3) : '').trim()
      })
      continue
    }
    if (/All technical checks passed|technical check\(s\) FAILED/i.test(line)) {
      summary = line.trim()
    }
  }
  const passCount = checks.filter((c) => c.status === 'pass').length
  const failCount = checks.filter((c) => c.status === 'fail').length
  const notCheckedCount = checks.filter((c) => c.status === 'not_checked').length
  const ok =
    checks.length > 0 && failCount === 0 && notCheckedCount === 0 && !/FAILED/i.test(summary)
  return {
    ok,
    checks,
    summary: summary || (checks.length ? `${passCount} 项通过` : '没有读到 qa 检查行'),
    raw,
    passCount,
    failCount,
    notCheckedCount
  }
}

/** 日志尾部：qa 文本与日志尾共用这一条口径，避免 UI 和报告各截一段 */
export function tailLines(lines: string[], count = TAIL_LINES): string[] {
  return lines.slice(-count)
}

/* ── 长片（P5）───────────────────────────────────────────────────────────────
 * 清单的最终裁判是技能侧 `build-long.mjs` 的 validateManifest（§17.2 实测契约）。
 * 这里只做「写清单之前」的本地校验：错误以中文回到界面，而不是从子进程 stderr 里刨。
 * 别把这份校验当权威去替代技能检查——它只负责提前拦住明显填错的东西。
 */

/** 技能硬上限：`duration must be explicit and within 0–1200 seconds` */
export const LONG_MAX_DURATION_SEC = 1200
export const LONG_MAX_CHAPTERS = 40
export const LONG_CHAPTER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
/** long-form.md 的建议区间（控制渲染与音频内存），不是闸；越界只提醒 */
export const LONG_CHAPTER_RECOMMENDED_SEC: readonly [number, number] = [30, 90]

export const longChapterSpecSchema = z.object({
  id: z.string(),
  duration: z.number().positive(),
  /** 章内取帧起点（不是全片里的开始时间）：多章共用同一页时靠它错开 */
  start: z.number().nonnegative().default(0)
})
export type LongChapterSpec = z.infer<typeof longChapterSpecSchema>

/**
 * 长片规格：章音轨不在这里——`audio/final.wav` 在不在章目录里是文件事实，由编排层探测后写进清单
 * （技能侧同一条规则：缺音轨的章补等长静音）。顶层 `audio` 是「已有整片混音」的出口。
 */
export const chaptersSpecSchema = z.object({
  duration: z.number().positive(),
  size: z.string(),
  fps: z.number().int().min(1),
  audio: z.string().min(1).optional(),
  chapters: z.array(longChapterSpecSchema).min(1),
  render: z
    .object({
      workers: z.number().int().min(1).max(8).optional(),
      crf: z.number().int().min(0).max(51).optional()
    })
    .optional()
})
export type ChaptersSpec = z.infer<typeof chaptersSpecSchema>

/** 秒数是否落在帧边界上：技能侧容差 1e-6，这里同口径 */
export function isFrameAligned(seconds: number, fps: number): boolean {
  if (!Number.isFinite(seconds) || !Number.isFinite(fps) || fps <= 0) return false
  return Math.abs(seconds * fps - Math.round(seconds * fps)) <= 1e-6
}

export interface ChaptersCheck {
  errors: string[]
  warnings: string[]
}

/** 中文错误 + 提醒；校验规则逐条对齐 §17.2，一条不改技能侧的语义 */
export function checkChaptersSpec(spec: ChaptersSpec): ChaptersCheck {
  const errors: string[] = []
  const warnings: string[] = []
  const size = /^(\d{2,4})x(\d{2,4})$/.exec(spec.size.trim())
  if (!size) errors.push(`尺寸要写成 宽x高，例如 1920x1080（当前「${spec.size}」）`)
  else if (Number(size[1]) % 2 || Number(size[2]) % 2 || +size[1] < 2 || +size[2] < 2)
    errors.push('尺寸的宽和高都必须是正偶数')
  if (spec.fps > 240) errors.push(`帧率上限 240（当前 ${spec.fps}）`)
  if (!Number.isInteger(spec.fps) || spec.fps < 1) errors.push('帧率必须是正整数')
  if (spec.duration > LONG_MAX_DURATION_SEC)
    errors.push(
      `整片时长上限 ${LONG_MAX_DURATION_SEC} 秒（当前 ${spec.duration}），超出不会自动裁掉`
    )
  if (spec.chapters.length > LONG_MAX_CHAPTERS)
    errors.push(`章节数上限 ${LONG_MAX_CHAPTERS}（当前 ${spec.chapters.length}）`)
  if (!isFrameAligned(spec.duration, spec.fps))
    errors.push(`整片时长 ${spec.duration}s 在 ${spec.fps}fps 下不落在帧边界上`)

  const ids = new Set<string>()
  let sum = 0
  spec.chapters.forEach((chapter, i) => {
    const at = `第 ${i + 1} 章`
    if (!LONG_CHAPTER_ID_RE.test(chapter.id))
      errors.push(
        `${at} 的 id「${chapter.id}」不合法：只用字母、数字、- 和 _，以字母或数字开头，最长 64`
      )
    else if (ids.has(chapter.id)) errors.push(`章节 id 重复：${chapter.id}`)
    ids.add(chapter.id)
    sum += chapter.duration
    if (!isFrameAligned(chapter.duration, spec.fps))
      errors.push(
        `${at}（${chapter.id}）时长 ${chapter.duration}s 在 ${spec.fps}fps 下不落在帧边界上`
      )
    if (!isFrameAligned(chapter.start, spec.fps))
      errors.push(`${at}（${chapter.id}）起点 ${chapter.start}s 不落在帧边界上`)
    if (
      chapter.duration < LONG_CHAPTER_RECOMMENDED_SEC[0] ||
      chapter.duration > LONG_CHAPTER_RECOMMENDED_SEC[1]
    )
      warnings.push(`${at}（${chapter.id}）${chapter.duration}s 超出建议的 30–90 秒构建单元`)
  })
  if (Math.abs(sum - spec.duration) > 1e-6)
    errors.push(`各章时长之和 ${round(sum)}s 与整片时长 ${spec.duration}s 不符`)
  return { errors, warnings }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000
}

/** `<缓存>/last-build.json`：技能写的唯一机器可读结果，长片链的复用与产物口径都读它 */
export const longBuildReportSchema = z.object({
  rendered: z.array(z.string()),
  reused: z.array(z.string()),
  output: z.string(),
  accepted: z.boolean(),
  duration: z.number(),
  chapters: z.array(z.object({ id: z.string(), t0: z.number(), t1: z.number() }))
})
export type LongBuildReport = z.infer<typeof longBuildReportSchema>

/** 抽帧素材的硬闸：1920x1080 序列约 4.7MB/s，20 分钟全序列是 GB 级，只允许短片段逐帧用 */
export const LONG_ASSET_MAX_FRAMES = 900
export const assetManifestSchema = z.object({
  kind: z.enum(['still', 'sequence']),
  slug: z.string(),
  /** 帧率（= 清单/章渲染帧率）；静帧只是跟着记，供页面换算 */
  fps: z.number(),
  frames: z.number().int().min(0),
  /** 相对章目录（技能 `serve()` 的根）：`assets/<slug>` */
  dir: z.string(),
  files: z.array(z.string()),
  bytes: z.number().int().min(0),
  /** media/ 下的裸文件名，留一条可追的来源线索 */
  source: z.string()
})
export type AssetManifest = z.infer<typeof assetManifestSchema>

/** 单章的磁盘事实：scaffolded 决定能不能出片，hasAudio 由 `audio/final.wav` 在不在决定 */
export const longChapterStateSchema = z.object({
  id: z.string(),
  duration: z.number(),
  start: z.number(),
  project: z.string(),
  scaffolded: z.boolean(),
  hasAudio: z.boolean()
})
export type LongChapterState = z.infer<typeof longChapterStateSchema>

/**
 * 长片面板的只读快照（事实全部来自磁盘，应用不另存一份状态）：
 * `spec` 是 `long/chapters.json` 的回显，`errors` 是「现在点出片会撞什么」，
 * `lastBuild` / `out` 是上一次长片留下的机器可读结果与成片索引。
 */
export const longOverviewSchema = z.object({
  skillReady: z.boolean(),
  missingClis: z.array(z.string()),
  studioDir: z.string().nullable(),
  spec: chaptersSpecSchema.nullable(),
  chapters: z.array(longChapterStateSchema),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  estimate: z.object({ frames: z.number(), chapters: z.number() }).nullable(),
  lastBuild: longBuildReportSchema.nullable(),
  out: z.object({ mp4: z.string(), bytes: z.number() }).nullable()
})
export type LongOverview = z.infer<typeof longOverviewSchema>

/* ── Tone 档（P5-5）─────────────────────────────────────────────────────────
 * 探测结果给面板与 gated 工具用；判据来自技能源码的 findTone / SAMPLES_DIR（§17.1 T2）。
 */
export const packStateSchema = z.object({
  name: z.string(),
  files: z.number().int().min(0),
  bytes: z.number().int().min(0),
  present: z.boolean(),
  dir: z.string()
})
export type PackState = z.infer<typeof packStateSchema>

export const audioTierStatusSchema = z.object({
  needsTone: z.boolean(),
  toneReady: z.boolean(),
  toneFile: z.string().nullable(),
  toneSearched: z.array(z.string()),
  samplesRoot: z.string(),
  samplesWritable: z.boolean(),
  packs: z.array(packStateSchema),
  setupCommands: z.array(z.string())
})
export type AudioTierStatus = z.infer<typeof audioTierStatusSchema>
