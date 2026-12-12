/**
 * 长片编排（P5-3）：清单生成、章工程约定与技能侧机器可读结果的回读。
 *
 * 布局全部相对 `<studioDir>`（§17.2 实测出来的落点）：
 *   long/chapters.json           清单（build-long.mjs 唯一的机器可读输入）
 *   long/chapters/<id>/          每章一个技能工程，各自本地时间轴从 render(0) 开始
 *   long/out/final.mp4           成片
 *   long/.showreel-cache/        章节缓存 + last-build.json
 *   long/qa/final-*.png          全片验收材料（inspect.mjs qa 按清单目录写）
 *
 * 四条纪律：
 * 1. **不写 `inputs`**：章目录自带全部依赖，留空让技能按整个工程哈希（§17.1 T1b 实测：漏声明的文件改了照样复用旧缓存）。
 *    技能侧的 `serve()` 把 HTTP 根钉在章目录上，跨章共享文件本来也引用不到，所以没有需要声明的外部依赖。
 * 2. 音轨按文件探测：章里有 `audio/final.wav` 就声明该章音轨，没有就交给技能补等长静音；顶层音轨与章音轨互斥。
 * 3. `project.json` 不记长片产物（§17.3 裁定 4）：`deliverable` 仍是主链成片，长片事实只活在 `long/` 与路由响应里。
 * 4. 校验只做「写清单之前」的本地拦截，错误给中文；权威判定在技能侧，最终以退出码 + qa 文本为准。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  checkChaptersSpec,
  chaptersSpecSchema,
  longBuildReportSchema,
  type ChaptersSpec,
  type LongBuildReport,
  type LongOverview
} from '../../shared/skill-protocol.ts'
import { isSafeChapterId, isSafeFps, isSafeSize, missingLongClis } from './locate.ts'

export const LONG_DIR_NAME = 'long'
export const LONG_MANIFEST_REL = `${LONG_DIR_NAME}/chapters.json`
export const LONG_CHAPTERS_REL = `${LONG_DIR_NAME}/chapters`
export const LONG_OUT_REL = `${LONG_DIR_NAME}/out/final.mp4`
export const LONG_CACHE_REL = `${LONG_DIR_NAME}/${'.showreel-cache'}`
export const LONG_REPORT_REL = `${LONG_CACHE_REL}/last-build.json`
export const LONG_QA_PREFIX_REL = `${LONG_DIR_NAME}/qa/final`
/** 章音轨约定名（long-form.md：每章自己的 audio/final.wav） */
export const CHAPTER_AUDIO_FILE_REL = 'audio/final.wav'

export function chapterProjectRel(id: string): string {
  return `${LONG_CHAPTERS_REL}/${id}`
}

/** scaffold.sh 的 dest 用真实路径；清单里的 project 字段一律 `/`，别把 Windows 分隔符写进产物 */
export function chapterProjectDir(studioDir: string, id: string): string {
  return join(studioDir, LONG_DIR_NAME, 'chapters', id)
}

export function chapterScaffolded(studioDir: string, id: string): boolean {
  return existsSync(join(chapterProjectDir(studioDir, id), 'index.html'))
}

export function manifestPath(studioDir: string): string {
  return join(studioDir, LONG_DIR_NAME, 'chapters.json')
}

/**
 * 清单里的 `project` / `audio` 是**相对清单所在目录**的：技能侧 `path.resolve(dirname(chapters.json), chapter.project)`。
 * 应用侧展示与校验用的是相对 `<studioDir>` 的 `long/chapters/<id>`，两者差一层 `long/`。
 * 真机实测第一版直接把展示路径写进清单，技能报的是 `studio/long/long/chapters/c1 has no index.html`。
 */
function manifestRel(rel: string): string {
  return rel.startsWith(`${LONG_DIR_NAME}/`) ? rel.slice(LONG_DIR_NAME.length + 1) : rel
}

export function longOutPath(studioDir: string): string {
  return join(studioDir, LONG_DIR_NAME, 'out', 'final.mp4')
}

export function longLogDir(studioDir: string): string {
  return join(studioDir, LONG_DIR_NAME)
}

/** 长片链是否可用：核心四个 CLI 之外还缺哪两个（§17.1 实测短片主链用不到它们） */
export function longReadiness(root: string): { ready: boolean; missing: string[] } {
  const missing = missingLongClis(root)
  return { ready: missing.length === 0, missing }
}

/** 给界面的规模感：只给帧数与章数，不给假想的百分比（§15.2 的进度口径） */
export function longEstimate(spec: ChaptersSpec): { frames: number; chapters: number } {
  return { frames: Math.round(spec.duration * spec.fps), chapters: spec.chapters.length }
}

export interface SkillManifestChapter {
  id: string
  project: string
  start: number
  duration: number
  audio?: string
}
export interface SkillManifest {
  version: 1
  duration: number
  size: string
  fps: number
  audio?: string
  chapters: SkillManifestChapter[]
  render?: Record<string, number>
}

/** 章的磁盘事实：清单里该不该写该章音轨、能不能出片，都由这里的一次探测给出 */
export interface LongChapterState {
  id: string
  duration: number
  start: number
  /** 相对 studioDir 的章工程目录，斜杠分隔（写进清单与界面的都是它） */
  project: string
  scaffolded: boolean
  hasAudio: boolean
}

export function chapterStates(studioDir: string, spec: ChaptersSpec): LongChapterState[] {
  return spec.chapters.map((chapter) => {
    const dir = chapterProjectDir(studioDir, chapter.id)
    return {
      id: chapter.id,
      duration: chapter.duration,
      start: chapter.start,
      project: chapterProjectRel(chapter.id),
      scaffolded: existsSync(join(dir, 'index.html')),
      hasAudio: existsSync(join(dir, CHAPTER_AUDIO_FILE_REL))
    }
  })
}

/**
 * 规格 → 技能清单 + 中文错误。章音轨按文件探测：
/**
 * 章目录里有 `audio/final.wav` 就声明该章音轨（技能会把章音频归一化后拼接），没有就交给技能补等长静音。
 * 顶层 `audio` 与章音轨互斥，这条也在探测之后判——文件事实比客户端参数更可信。
 *
 * 两份名单要分清：`errors` 是「这份清单写坏了」（结构性，落盘前必须清空），
 * `notReady` 是「还没做完」（章工程没生成，先记下来不丢，生成完就消失）。
 * 混成一份的话，用户填完三章想先存盘会被告警「章节工程不存在」，而那正是他下一步要做的事。
 */
export function toSkillManifest(
  studioDir: string,
  spec: ChaptersSpec
): { manifest: SkillManifest; errors: string[]; notReady: string[] } {
  const errors: string[] = []
  const notReady: string[] = []
  if (!isSafeSize(spec.size) || !isSafeFps(spec.fps))
    errors.push(`尺寸/帧率不合法：${spec.size} @ ${spec.fps}fps`)
  if (spec.chapters.some((c) => !isSafeChapterId(c.id)))
    errors.push(
      '章节 id 只能用 a–z0–9 与 -，且必须以字母或数字开头（它同时是目录名，比技能侧再收紧一档）'
    )
  errors.push(...checkChaptersSpec(spec).errors)

  const manifestDir = dirname(manifestPath(studioDir))
  const chapters: SkillManifestChapter[] = []
  let hasChapterAudio = false
  for (const state of chapterStates(studioDir, spec)) {
    if (!isSafeChapterId(state.id)) continue
    if (!state.scaffolded) notReady.push(`${state.project} 还没有技能工程：先生成章节工程再出片`)
    const entry: SkillManifestChapter = {
      id: state.id,
      project: manifestRel(state.project),
      start: state.start,
      duration: state.duration
    }
    if (state.hasAudio) {
      entry.audio = `${manifestRel(state.project)}/${CHAPTER_AUDIO_FILE_REL}`
      hasChapterAudio = true
    }
    chapters.push(entry)
  }
  if (spec.audio) {
    if (!existsSync(join(manifestDir, spec.audio)))
      errors.push(`整片音轨不存在：${LONG_DIR_NAME}/${spec.audio}`)
    if (hasChapterAudio)
      errors.push('整片音轨与各章音轨只能二选一：已有章 audio/final.wav 时别再指定顶层音轨')
  }
  const manifest: SkillManifest = {
    version: 1,
    duration: spec.duration,
    size: spec.size,
    fps: spec.fps,
    chapters
  }
  if (spec.audio) manifest.audio = spec.audio
  if (spec.render && Object.keys(spec.render).length) manifest.render = { ...spec.render }
  return {
    manifest,
    errors: [...new Set(errors)],
    notReady: [...new Set(notReady)]
  }
}

/** 原子上锁写清单：临时文件 + rename，别的进程读到的永远是完整 JSON。章工程还没生成不拦（见 toSkillManifest） */
export function writeManifest(studioDir: string, spec: ChaptersSpec): SkillManifest {
  const { manifest, errors } = toSkillManifest(studioDir, spec)
  if (errors.length) throw new Error(errors.join('；'))
  const file = manifestPath(studioDir)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
  return manifest
}

/** 清单 → 规格（界面回显用）：磁盘上的 chapters.json 是唯一事实，不另存一份状态 */
export function readSpec(studioDir: string): ChaptersSpec | null {
  const file = manifestPath(studioDir)
  if (!existsSync(file)) return null
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as SkillManifest
    const parsed = chaptersSpecSchema.safeParse({
      duration: raw.duration,
      size: raw.size,
      fps: raw.fps,
      audio: raw.audio,
      chapters: raw.chapters.map((c) => ({ id: c.id, start: c.start, duration: c.duration })),
      render: raw.render
    })
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** `<缓存>/last-build.json`：技能写的唯一机器可读结果；坏文件如实回 null，不猜 */
export function readLastBuild(studioDir: string): LongBuildReport | null {
  const file = join(studioDir, LONG_REPORT_REL)
  if (!existsSync(file)) return null
  try {
    const parsed = longBuildReportSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** 长片成片的相对引用（相对工程目录恒用 `/`）：存在且非空才回 */
export function longOutRef(studioDir: string): { mp4: string; bytes: number } | null {
  const file = longOutPath(studioDir)
  if (!existsSync(file)) return null
  const bytes = statSync(file).size
  return bytes ? { mp4: LONG_OUT_REL, bytes } : null
}

/**
 * 长片面板的磁盘快照（不含技能根状态，那部分由服务补）。
 * `errors` = 结构性错误 + 未就绪（章工程缺失），就是「现在点出片会撞什么」；
 * 出片闸看这一份，写清单只看 toSkillManifest 的 `errors`（未就绪不该拦住存盘）。
 */
export function describeLong(
  studioDir: string
): Omit<LongOverview, 'skillReady' | 'missingClis' | 'studioDir'> {
  const spec = readSpec(studioDir)
  if (!spec)
    return {
      spec: null,
      chapters: [],
      errors: [],
      warnings: [],
      estimate: null,
      lastBuild: readLastBuild(studioDir),
      out: longOutRef(studioDir)
    }
  const { errors, notReady } = toSkillManifest(studioDir, spec)
  return {
    spec,
    chapters: chapterStates(studioDir, spec),
    errors: [...errors, ...notReady],
    warnings: checkChaptersSpec(spec).warnings,
    estimate: longEstimate(spec),
    lastBuild: readLastBuild(studioDir),
    out: longOutRef(studioDir)
  }
}
