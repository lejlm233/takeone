/**
 * 工程服务（主进程）：文件系统即数据库。
 * 工程 = projectsDir/<name>/{project.json, media/, audio/, studio/}；
 * 当前工程状态由主进程持有（renderer / 未来 CLI 经 HTTP 看同一份，契约单源）。
 * 每个能力两副入口：不带后缀的吃「当前工程」（HTTP 路由与 UI），带 At 后缀的显式收 dir
 * （内部 AI 的 run 绑定哪个目录就只写哪个目录）——多的是靶子目录，不多是一套写路径。
 *
 * 2026-11-04：doc（分镜/时间轴/调色）整层删除，画面状态归技能工程源码。
 * 这里只剩元数据、素材、账本——不再有「第二份真相」。
 */
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  appendFileSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { probeMedia, type BinPaths } from '../../node/ffmpeg-post.ts'
import { sha1OfFileSync } from '../../node/file-hash.ts'
import {
  JOURNAL_ARCHIVE_FILE_NAME,
  JOURNAL_FILE_NAME,
  markConsumed,
  parseJournalLines,
  pickNewer,
  splitArchivable,
  toJournalLine,
  journalEntry,
  type JournalEntry,
  type JournalPage
} from '../../shared/journal-schema.ts'
import type { FilmFormatId } from '../../shared/film-format.ts'
import {
  effectiveSize,
  filmSizeLabel,
  filmSizePresetOf,
  isFilmSize,
  isSupportedMedia,
  mediaRefOf,
  newProjectJson,
  parseProjectJson,
  HANDOFF_FILE_NAME,
  PROJECT_FILE_NAME,
  PROJECT_SUBDIRS,
  sanitizeProjectName,
  uniqueMediaName,
  type AssetLedgerEntry,
  type DuplicateProjectBody,
  type DuplicateProjectResult,
  type MediaRecord,
  type ProjectEntry,
  type ProjectJson,
  type ProjectStatus,
  type StyleRef,
  type Studio,
  type Deliverable
} from '../../shared/project-schema.ts'
import { buildHandoff } from '../../shared/handoff.ts'
import {
  projectDirKey,
  resumeTargetOf,
  withProjectPath,
  withoutProjectPath
} from '../../shared/settings-schema.ts'
import { exeName, runtimeBinDir } from '../setup/deps.ts'
import { sessionKeyOf } from '../agent/session.ts'
import type { SettingsStore } from '../settings.ts'

/**
 * 工程根目录的已知条目。deleteProjectAt 的残骸判定用：rmSync 半途被占用文件打断时，
 * 会留下只剩 studio（或 media 等部分子目录）的空壳——顶层全是这些名字就放行整删。
 */
export const PROJECT_ROOT_KNOWN_ENTRIES: ReadonlySet<string> = new Set([
  PROJECT_FILE_NAME,
  HANDOFF_FILE_NAME,
  JOURNAL_FILE_NAME,
  JOURNAL_ARCHIVE_FILE_NAME,
  ...PROJECT_SUBDIRS,
  // 旧 Remotion 管线的成片目录：不再创建，但存量工程要能整删
  'export',
  'studio',
  'qa',
  'out',
  'review',
  'media.proxies',
  '.showreel-cache',
  'node_modules'
])

/** 目录顶层里不属于工程已知条目的东西（没有 project.json 时不该带它们一起陪葬） */
export function foreignEntriesIn(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !PROJECT_ROOT_KNOWN_ENTRIES.has(n))
  } catch {
    return []
  }
}

/**
 * 卡面指纹（2026-11-12）：只 stat「决定 /projects/thumb 选哪张图」的那几个位置，
 * 不抽帧、不哈希、不读内容——首页每 5 秒拉一次 status，这里必须便宜到无感。
 *
 * 顺序与 projectThumbFile 的优先级一一对应（封面 → 成片 → 登记海报 → qa 拼图 → 小样目录），
 * 任何一格换了 mtime，前端拼出来的 `?v=` 就变，`<img>` 才会真的重新取图。
 * 全是 0 = 一条能当卡面的文件都没有，回 null（前端照旧走占位，不必给 URL 塞个假版本号）。
 */
function thumbStampOf(root: string, meta: ProjectJson | null): string | null {
  const studioRef = meta?.studio?.dir?.trim() || 'studio'
  const candidates: Array<string | undefined> = [
    meta?.cover,
    join(studioRef, 'out', 'final.mp4'),
    meta?.deliverable?.poster,
    join(studioRef, 'qa', 'final-sheet.png'),
    join(studioRef, 'preview')
  ]
  const parts = candidates.map((rel) => {
    if (!rel) return '0'
    try {
      return String(Math.floor(statSync(join(root, rel)).mtimeMs))
    } catch {
      return '0'
    }
  })
  return parts.every((p) => p === '0') ? null : parts.join('-')
}

/**
 * 延迟补删：rmSync 因占用句柄（预览音频/杀毒扫描）删到只剩目录壳时安排的后台清尾。
 * 30s 与 120s 各试一次，句柄释放后目录即消失；没释放就留着壳，用户可手动删。
 * timer unref——不挡应用退出。
 */
export function scheduleDelayedCleanup(dir: string): void {
  for (const delay of [30_000, 120_000]) {
    const t = setTimeout(() => {
      try {
        if (existsSync(join(dir, PROJECT_FILE_NAME))) return // 又有工程认领了这目录，别清
        rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
      } catch {
        // 仍被占用就算了：工程已从列表摘除，壳留给用户/下次启动清理
      }
    }, delay)
    t.unref?.()
  }
}

/**
 * 反查原片时的扫描上限。定死这两个数是因为它真的会遍历用户磁盘：
 * 深度 6 层够到「年份/活动名/视频」这种常见层级，两万个文件覆盖一次漫展的量级；
 * 超了就说「扫到上限没找到」，不偷偷把整个盘翻一遍。
 */
const LOCATE_MAX_DEPTH = 6
const LOCATE_MAX_FILES = 20_000

export class ProjectService {
  private current: { dir: string; meta: ProjectJson } | null = null
  /** 探针缓存：absPath → mtimeMs+结果（素材没动就不重复起 ffprobe） */
  private probeCache = new Map<
    string,
    { mtimeMs: number; result: Omit<MediaRecord, 'file' | 'ref'> }
  >()

  constructor(
    private readonly settings: SettingsStore,
    private readonly userDataDir: string
  ) {
    this.restoreLastProject()
  }

  /**
   * 主进程重启后恢复上次打开的工程。
   *
   * current 是纯内存态，而预览静态服务、出片工具、MCP 里所有「绑 current」的入口都靠它。
   * 应用重启（开发模式下改主进程文件触发的热重启也一样）若不恢复，/studio/preview/* 会
   * 全部 404，编辑器 iframe 直接黑屏，用户得手动回首页再点一次工程才看得见画面。
   * lastProjectDir 只在 close()（用户主动回首页）时清掉，所以有值就代表上次确实开着。
   */
  private restoreLastProject(): void {
    // 走设置页那个「启动时恢复上次工程」开关，别在关掉它之后还偷偷接管 current
    const dir = resumeTargetOf(this.settings.load())
    if (!dir) return
    try {
      const file = join(dir, PROJECT_FILE_NAME)
      if (!existsSync(file)) return
      const parsed = parseProjectJson(JSON.parse(readFileSync(file, 'utf8')))
      if (parsed.ok) this.current = { dir, meta: parsed.project }
    } catch {
      // 上次工程被删 / 外置盘没插 / project.json 损坏：当没打开过，别挡启动
    }
  }

  /** 与 M1 探针同口径：runtime/bin 自愈产物优先，其次 PATH */
  private bins(): BinPaths {
    const binDir = runtimeBinDir(this.userDataDir)
    const ff = join(binDir, exeName('ffmpeg'))
    const fp = join(binDir, exeName('ffprobe'))
    return existsSync(ff) && existsSync(fp)
      ? { ffmpeg: ff, ffprobe: fp }
      : { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
  }

  /** 路由侧做音频实测（头部静音）时复用同一套可执行路径解析 */
  binPaths(): BinPaths {
    return this.bins()
  }

  /** 登记表条目现状投影：目录在吗、是工程吗、叫什么、什么片型（读不到就用目录名/null） */
  private entry(dir: string): ProjectEntry {
    const base = basename(dir)
    const file = join(dir, PROJECT_FILE_NAME)
    if (!existsSync(dir))
      return {
        dir,
        name: base,
        exists: false,
        isProject: false,
        format: null,
        createdAt: null,
        thumb: null
      }
    if (!existsSync(file))
      return {
        dir,
        name: base,
        exists: true,
        isProject: false,
        format: null,
        createdAt: null,
        thumb: null
      }
    try {
      const parsed = parseProjectJson(JSON.parse(readFileSync(file, 'utf8')))
      return {
        dir,
        name: parsed.ok ? parsed.project.name : base,
        exists: true,
        isProject: true,
        format: parsed.ok ? parsed.project.format : null,
        createdAt: parsed.ok ? parsed.project.createdAt : null,
        thumb: thumbStampOf(dir, parsed.ok ? parsed.project : null)
      }
    } catch {
      return {
        dir,
        name: base,
        exists: true,
        isProject: true,
        format: null,
        createdAt: null,
        thumb: null
      }
    }
  }

  status(): ProjectStatus {
    const s = this.settings.load()
    return {
      current: this.current
        ? {
            dir: this.current.dir,
            name: this.current.meta.name,
            createdAt: this.current.meta.createdAt,
            format: this.current.meta.format,
            size: this.current.meta.size ?? null,
            style: this.current.meta.style ?? null,
            studio: this.current.meta.studio ?? null,
            deliverable: this.current.meta.deliverable ?? null
          }
        : null,
      projectsDir: this.settings.projectsDir,
      projects: (s.projectPaths ?? []).map((p) => this.entry(p))
    }
  }

  /** 留空自动命名：未命名工程 / 未命名工程 (2)……与资源管理器同款编号 */
  private autoName(projectsDir: string): string {
    const base = sanitizeProjectName('')
    if (!existsSync(join(projectsDir, base, PROJECT_FILE_NAME))) return base
    for (let i = 2; ; i++) {
      const candidate = `${base} (${i})`
      if (!existsSync(join(projectsDir, candidate, PROJECT_FILE_NAME))) return candidate
    }
  }

  /**
   * 建工程：片型是必需参数，不接受「先建了再说」。
   * 这条签名就是产品规则——「这支片是什么」必须在目录生成之前由人选定，
   * 之后没有改的入口（要换类型就新建工程），所以 AI 无法在对话里把它漂走。
   *
   * style 可选：风格是**引用**（库里 slug 或自有目录），空着就是「还没定」，
   * 绝不拿缺省风格顶上——有缺省就等于每支片又长成同一个样。
   */
  create(rawName: string, format: FilmFormatId, style?: StyleRef, size?: string): ProjectJson {
    const name = rawName.trim() === '' ? this.autoName(this.settings.projectsDir) : rawName
    const safe = sanitizeProjectName(name)
    const dir = join(this.settings.projectsDir, safe)
    if (existsSync(join(dir, PROJECT_FILE_NAME)))
      throw new Error(`工程已存在：${dir}（可直接打开）`)
    if (existsSync(dir) && readdirSync(dir).length > 0)
      throw new Error(`目录非空且不是工程：${dir}`)
    // 画幅是工程属性，建工程这一刻写死；缺席就让 effectiveSize 按片型推导（不落第二份真相）
    if (size && !isFilmSize(size)) throw new Error(`画幅非法：${size}`)
    mkdirSync(dir, { recursive: true })
    for (const sub of PROJECT_SUBDIRS) mkdirSync(join(dir, sub), { recursive: true })
    const meta = newProjectJson(safe, { format, style, size })
    writeFileSync(join(dir, PROJECT_FILE_NAME), JSON.stringify(meta, null, 2), 'utf8')
    this.adopt(dir, meta)
    return meta
  }

  /**
   * 换画幅的唯一正式途径：把源工程复制成一个新工程，写入目标画幅，旧工程零写入。
   * 复制的是「工程事实」（元数据、素材、音频、studio 源码），不复制出片产物与会话——
   * 新会话接手靠 HANDOFF.md（旧会话 key 绑目录，复制即断链，见 agent/session.ts）。
   * 不 adopt：复制完仍停在源工程，由调用方显式 open() 切换（MCP 侧就是 open_project）。
   */
  duplicate(opts: DuplicateProjectBody): DuplicateProjectResult {
    const src = this.requireDir(opts.sourceDir ?? this.currentDir())
    // 外部 AI 可以显式给 sourceDir：只认工程根（projectsDir）里的目录，别拿它当任意路径的复制器
    // 两侧统一成正斜杠再比对——settings 里存的是反斜杠形式，MCP/HTTP 调用方常给正斜杠，
    // 2026-11-09 实测分隔符不一致会把合法工程误拒在围栏外
    const root = this.dirKey(this.settings.projectsDir).replace(/[\\/]+$/, '')
    const key = this.dirKey(src)
    const norm = (s: string): string => s.replace(/[\\/]+/g, '/')
    if (!norm(key).startsWith(`${norm(root)}/`)) throw new Error(`只能复制工程目录里的工程：${src}`)
    const raw = JSON.parse(readFileSync(join(src, PROJECT_FILE_NAME), 'utf8')) as unknown
    const parsed = parseProjectJson(raw)
    if (!parsed.ok)
      throw new Error(`源工程 ${PROJECT_FILE_NAME} 校验被拒：${parsed.errors.join('; ')}`)
    const fromSize = effectiveSize({ format: parsed.project.format, size: parsed.project.size })
    const toSize = opts.size
    if (!isFilmSize(toSize)) throw new Error(`目标画幅非法：${toSize}`)
    // 常用比例不止横/竖两档：换 4:5 → 9:16 也算换画幅，唯一没意义的是复制成一个一模一样的比例
    if (fromSize === toSize)
      throw new Error(
        `目标画幅与源工程相同（${fromSize}）：复制工程是为了换画幅，同画幅请直接编辑源工程`
      )
    const destName = this.duplicateName(src, parsed.project.name, toSize, opts.name)
    const dest = join(dirname(src), destName)
    if (existsSync(dest)) throw new Error(`目标目录已存在：${dest}`)

    cpSync(src, dest, { recursive: true, filter: (abs) => this.duplicateFilter(src, abs) })
    mkdirSync(dest, { recursive: true })
    for (const sub of PROJECT_SUBDIRS) mkdirSync(join(dest, sub), { recursive: true })

    const next = parseProjectJson({
      ...parsed.project,
      name: destName,
      createdAt: new Date().toISOString(),
      size: toSize,
      deliverable: undefined
    })
    if (!next.ok) throw new Error(`新工程 ${PROJECT_FILE_NAME} 不合契约：${next.errors.join('; ')}`)
    writeFileSync(join(dest, PROJECT_FILE_NAME), JSON.stringify(next.project, null, 2), 'utf8')

    const studioRel = parsed.project.studio?.dir ?? 'studio'
    const handoff = buildHandoff({
      sourceDir: src,
      sourceName: parsed.project.name,
      destDir: dest,
      destName,
      fromSize,
      toSize,
      format: parsed.project.format,
      style: parsed.project.style ?? null,
      studioDir: parsed.project.studio?.dir ?? null,
      ...this.handoffMaterials(src, studioRel),
      qaNote: this.qaNote(src, studioRel)
    })
    const handoffPath = join(dest, HANDOFF_FILE_NAME)
    writeFileSync(handoffPath, handoff, 'utf8')
    this.noteAt(
      dest,
      '复制工程',
      `源「${parsed.project.name}」${fromSize}`,
      `${filmSizeLabel(toSize)} · 待 AI 适配`,
      'system'
    )
    return { ok: true, dir: dest, name: destName, size: toSize, handoff, handoffPath }
  }

  /** 新工程名：留空按「<原名>（目标比例）」，重名自动加序号，绝不覆盖已有目录 */
  private duplicateName(
    src: string,
    sourceName: string,
    toSize: string,
    requested?: string
  ): string {
    // 比例里的冒号在 Windows 文件名非法：9:16 → 9-16，别让消毒把它变成难认的 9_16
    const tag = filmSizePresetOf(toSize)?.ratio.replace(':', '-') ?? toSize.replace(':', '-')
    const suffix = `（${tag}）`
    const base = sanitizeProjectName(requested?.trim() || `${sourceName}${suffix}`)
    const parent = dirname(src)
    let candidate = base
    for (let i = 2; existsSync(join(parent, candidate)); i++) candidate = `${base} (${i})`
    return candidate
  }

  /** 只复制工程事实：成片/qa/preview/缓存/旧账本/旧交接包都不进新工程 */
  private duplicateFilter(root: string, abs: string): boolean {
    const rel = relative(root, abs).replace(/\\/g, '/')
    if (!rel) return true
    const parts = rel.split('/')
    const head = parts[0]
    if (head === PROJECT_FILE_NAME || head === HANDOFF_FILE_NAME) return false
    if (head === JOURNAL_FILE_NAME || head === JOURNAL_ARCHIVE_FILE_NAME) return false
    if (head === 'node_modules' || head === '.showreel-cache') return false
    // 旧 Remotion 管线的成片目录：来源工程可能还留着，不能当工程事实带进新工程
    if (head === 'export') return false
    if (head === 'studio' && parts.length > 1) {
      const sub = parts[1]
      if (['out', 'qa', 'preview', 'node_modules', '.showreel-cache', 'logs'].includes(sub))
        return false
    }
    return true
  }

  /** 交接包材料：素材清单、画面源码摘录、账本、旧会话结论——探针失败不挡复制 */
  private handoffMaterials(
    src: string,
    studioRel: string
  ): Pick<
    Parameters<typeof buildHandoff>[0],
    | 'media'
    | 'audio'
    | 'timelineExcerpt'
    | 'pictureExcerpt'
    | 'journalDigest'
    | 'sessionConclusions'
  > {
    let media: MediaRecord[] = []
    let audio: MediaRecord[] = []
    try {
      media = this.listMediaAt(src)
      audio = this.listAudioAt(src)
    } catch {
      // ffprobe 缺依赖/素材损坏都不该让「复制工程」失败，卡里少一列而已
    }
    const studio = join(src, studioRel)
    return {
      media,
      audio,
      timelineExcerpt: this.sourceExcerpt(join(studio, 'timeline.js'), 'head'),
      pictureExcerpt: this.sourceExcerpt(join(studio, 'index.html'), 'layout'),
      journalDigest: this.readJournalAt(src, { limit: 8 }).entries.map(
        (e) => `- ${e.source}｜${e.target}：${e.old || '（空）'} → ${e.new || '（空）'}`
      ),
      sessionConclusions: this.sessionConclusions(src)
    }
  }

  private sourceExcerpt(file: string, mode: 'head' | 'layout'): string {
    if (!existsSync(file)) return '（文件不存在：这个工程还没有 scaffold）'
    const lines = readFileSync(file, 'utf8').split('\n')
    const picked =
      mode === 'head'
        ? lines.slice(0, 40)
        : lines
            .flatMap((line, i) =>
              /stageSize\(|const\s+U\s*=|Math\.min\(W|\bW\s*[,/)]|\bH\s*[,/)]|\b\d{3,4}\b/.test(
                line
              )
                ? [`${i + 1}: ${line.trim()}`]
                : []
            )
            .slice(0, 28)
    return picked.length ? picked.join('\n') : '（没有可摘录的行）'
  }

  /** 旧会话只摘最后几条 assistant 结论：不搬聊天，避免旧画幅的判断污染新会话 */
  private sessionConclusions(src: string): string[] {
    const file = join(
      this.userDataDir,
      'agent',
      'sessions',
      sessionKeyOf({ kind: 'project', dir: src }),
      'main.jsonl'
    )
    if (!existsSync(file)) return []
    const out: string[] = []
    for (const raw of readFileSync(file, 'utf8').split('\n').slice(-300)) {
      if (!raw.trim()) continue
      try {
        const line = JSON.parse(raw) as { msg?: { role?: string; content?: unknown } }
        if (line.msg?.role !== 'assistant') continue
        const c = line.msg.content
        let text = typeof c === 'string' ? c : ''
        if (Array.isArray(c)) {
          text = (c as unknown[])
            .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
            .filter((p) => p.type === 'text')
            .map((p) => String(p.text ?? ''))
            .join(' ')
        }
        if (text.trim()) out.push(`- ${text.trim().slice(0, 400)}${text.length > 400 ? '…' : ''}`)
      } catch {
        // 坏行跳过：过程记录少一条比整条交接包读不出来好
      }
    }
    return out.slice(-5)
  }

  private qaNote(src: string, studioRel: string): string {
    const qa = join(src, studioRel, 'qa')
    const files = existsSync(qa) ? readdirSync(qa).slice(0, 8) : []
    return files.length
      ? `源工程 studio/qa/ 有 ${files.join('、')} 等产物，按约定未复制进新工程；新会话请调 read_qa 看最新审核结论。`
      : '源工程没有已落盘的 qa 产物；新会话请调 read_qa 确认，不要假设审核已通过。'
  }

  open(dir: string): ProjectJson {
    if (!dir || !existsSync(dir)) throw new Error(`目录不存在：${dir || '(空)'}`)
    const file = join(dir, PROJECT_FILE_NAME)
    // 不再有「把陌生目录登记成工程」这条通道：片型建工程时就定了，
    // 没有 project.json 的目录就不是工程，让它去首页新建。
    if (!existsSync(file))
      throw new Error(`这个目录不是工程（缺 ${PROJECT_FILE_NAME}）：${dir}——请在首页新建一个工程`)
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      throw new Error(
        `${PROJECT_FILE_NAME} 解析失败：${e instanceof Error ? e.message : String(e)}`,
        {
          cause: e
        }
      )
    }
    const parsed = parseProjectJson(raw)
    if (!parsed.ok) throw new Error(`${PROJECT_FILE_NAME} 校验被拒：${parsed.errors.join('; ')}`)
    for (const sub of PROJECT_SUBDIRS) mkdirSync(join(dir, sub), { recursive: true })
    this.archiveSweep(dir)
    this.adopt(dir, parsed.project)
    return parsed.project
  }

  private adopt(dir: string, meta: ProjectJson): void {
    this.current = { dir, meta }
    // M22：历史登记（只增）与「上次打开的那个」（单个）一次写盘；
    // 启动恢复读后者——用 projectPaths[0] 顶替不行，那张表是历史，包含已经退掉的工程
    this.settings.save({ ...withProjectPath(this.settings.load(), dir), lastProjectDir: dir })
  }

  /** 只摘登记条目：目录与工程文件原样保留 */
  forget(dir: string): void {
    const cur = this.settings.load()
    const next = withoutProjectPath(cur, dir)
    // 摘掉的正是「上次打开的那个」就一并清掉：否则下次启动会把它恢复回来，像没删掉
    const forgetLast =
      Boolean(cur.lastProjectDir) && projectDirKey(cur.lastProjectDir ?? '') === projectDirKey(dir)
    this.settings.save(forgetLast ? { ...next, lastProjectDir: undefined } : next)
  }

  /**
   * 连目录一起删（首页删除确认里勾了「同时删除工程目录」才走这条）：整目录 rm -rf。
   * 三道闸——当前打开的拒绝（先退出）、只在登记表里的目录动手（不删陌生路径）、
   * 目录必须长得像工程。第三闸 2026-11-09 放宽：有 project.json 照旧；没有时只认
   * 「顶层全是工程已知条目」的残骸（rmSync 半途被占用文件打断会留下只剩 studio 的空壳，
   * 这类目录若不放行，用户在 UI 里永远删不掉）。出现陌生条目仍然拒绝——防手滑选错目录。
   * rmSync 带 maxRetries：Windows 下杀毒/预览服务的瞬时句柄（EBUSY/EPERM）重试即过。
   * 返回 warning = 部分成功：工程文件已删净、登记已摘，只剩被占用的目录壳
   * （真机实测：预览页 Chromium 对播过的 wav 持句柄滞留，rmdir/rename 全 EPERM），
   * 延迟补删会接着清，UI 不该因此回滚成失败。
   */
  deleteProjectAt(dir: string): { warning?: string } {
    if (this.isCurrent(dir)) throw new Error('这个工程正开着：先退出当前工程再删除')
    const registered = (this.settings.load().projectPaths ?? []).some(
      (p) => this.dirKey(p) === this.dirKey(dir)
    )
    if (!registered) throw new Error(`不在工程登记表里，拒绝删除陌生目录：${dir}`)
    if (!existsSync(dir)) throw new Error(`目录已经不在磁盘上：${dir}`)
    if (!existsSync(join(dir, PROJECT_FILE_NAME))) {
      const foreign = foreignEntriesIn(dir)
      if (foreign.length > 0)
        throw new Error(
          `目录里没有 ${PROJECT_FILE_NAME} 且含工程外条目（${foreign.join('、')}），拒绝整目录删除：${dir}`
        )
    }
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
    } catch (e) {
      // 工程文件已不在 = 删除其实推进到了尾巴，只差一个被占用的目录壳：
      // 摘登记 + 延迟补删，向 UI 报部分成功；project.json 还在 = 第一批就没删动，如实报错
      if (!existsSync(join(dir, PROJECT_FILE_NAME))) {
        this.forget(dir)
        scheduleDelayedCleanup(dir)
        return {
          warning: `工程已删除，但目录暂被系统占用删不净（一般是预览的音频句柄还没释放），稍后会自动清掉：${dir}`
        }
      }
      throw e instanceof Error ? e : new Error(String(e))
    }
    this.forget(dir)
    return {}
  }

  /**
   * 退出当前工程：只清主进程持有的「当前」索引与内存缓存，**不碰盘上任何文件**。
   * 回主页就是准备新建或切换工程，留着 current 会让首页挂出「当前：xxx（已定，不可改）」，
   * 也会让 /projects/* 与 /studio/* 继续指到旧目录。登记表 projectPaths 保留，工程随时能再打开。
   */
  close(): void {
    this.current = null
    this.probeCache.clear()
    // M22：主动回主页 = 这次不留着。不清的话恢复会把刚退掉的工程在下次启动时拽回来。
    // 开关是开是关都该尊重这个动作——关掉开关反而不清，等于「下次仍认得它」，语义打架。
    if (this.settings.load().lastProjectDir) this.settings.save({ lastProjectDir: undefined })
  }

  private requireCurrent(): string {
    if (!this.current) throw new Error('还没打开工程：先新建或打开一个')
    return this.checkDirAlive(this.current.dir)
  }

  /** 路由侧的「当前工程目录」：UI 在看哪个就改哪个；工具层禁用（改走 *At(dir)） */
  currentDir(): string {
    return this.requireCurrent()
  }

  /** 目录显式入口的统一存在性检查：内部 AI 的 run 绑的就是这个 dir，与「当前工程」无关 */
  private requireDir(dir: string): string {
    if (!dir || !existsSync(dir)) throw new Error(`工程目录不在磁盘上：${dir || '(空)'}`)
    return dir
  }

  /** Windows 目录大小写/尾斜杠不敏感的比较键（只用于比对，不改存储） */
  /** 比较口径单源：shared 的 projectDirKey（\ 与 /、盘符与大小写在 Windows 下都折成同一个键） */
  private dirKey(dir: string): string {
    return projectDirKey(dir)
  }

  private isCurrent(dir: string): boolean {
    return Boolean(this.current && this.dirKey(this.current.dir) === this.dirKey(dir))
  }

  /** 工程目录被人在资源管理器里删掉时，给路由一层人话报错，别漏原始 ENOENT */
  private checkDirAlive(dir: string): string {
    if (!existsSync(dir))
      throw new Error(
        `当前工程的目录已不在磁盘上：${dir}（可能被删除了）——请重新导入或打开一个工程`
      )
    return dir
  }

  /**
   * P2 出片链的**唯一** project.json 写口：只写 studio / deliverable / assets 三个索引字段。
   * 画面状态（分镜、时间轴、调色）归技能工程源码，绝不在这里落第二份真相（§5.1）。
   * 走 *At(dir) 显式目录口径：内部 AI 的 gated 工具绑的是 run 的目录，不是「当前工程」。
   */
  setStudioAt(dir: string, studio: Studio): ProjectJson {
    return this.patchMetaAt(dir, { studio })
  }

  setDeliverableAt(dir: string, deliverable: Deliverable): ProjectJson {
    return this.patchMetaAt(dir, { deliverable })
  }

  /**
   * 登记封面（视频封面功能）：只写 `cover` 一个字段，deliverable 一个字都不碰——
   * 封面与成片是并列的两份交付物，出封面不该让「已经出过片」这个事实消失。
   * 传 null 表示撤下封面（回到「没有封面时按老链路取缩略图」的行为）。
   */
  setCoverAt(dir: string, cover: string | null): ProjectJson {
    return this.patchMetaAt(dir, cover === null ? { cover: undefined } : { cover })
  }

  /** 画幅锁定：size 不再有自由改的写口，只有 duplicate 建新工程时写入一次 */
  private patchMetaAt(
    dir: string,
    patch: Partial<Pick<ProjectJson, 'studio' | 'deliverable' | 'assets' | 'cover'>>
  ): ProjectJson {
    this.requireDir(dir)
    const file = join(dir, PROJECT_FILE_NAME)
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
    const parsed = parseProjectJson(raw)
    if (!parsed.ok) throw new Error(`project.json 校验被拒：${parsed.errors.join('; ')}`)
    const next = parseProjectJson({ ...parsed.project, ...patch })
    if (!next.ok) throw new Error(`写入后的 project.json 不合契约：${next.errors.join('; ')}`)
    writeFileSync(file, JSON.stringify(next.project, null, 2), 'utf8')
    if (this.isCurrent(dir)) this.current = { dir, meta: next.project }
    return next.project
  }

  /** 非 doc 类写入记账（素材导入、配音产物、配乐、字幕导出……） */
  note(
    target: string,
    oldValue: string,
    newValue: string,
    source: JournalEntry['source'] = 'system'
  ): JournalEntry {
    return this.noteAt(this.requireCurrent(), target, oldValue, newValue, source)
  }

  noteAt(
    dir: string,
    target: string,
    oldValue: string,
    newValue: string,
    source: JournalEntry['source'] = 'system'
  ): JournalEntry {
    const entry = journalEntry({ source, target, old: oldValue, new: newValue })
    this.appendJournalAt(dir, [entry])
    return entry
  }

  private appendJournalAt(dir: string, entries: JournalEntry[]): void {
    if (entries.length === 0) return
    this.requireDir(dir)
    for (const e of entries)
      appendFileSync(join(dir, JOURNAL_FILE_NAME), toJournalLine(e) + '\n', 'utf8')
  }

  /** 追加式账本读取：默认最新 limit 条（新在前），afterId 只给比它新的 */
  readJournal(opts: { limit?: number; afterId?: string | null } = {}): JournalPage {
    return this.readJournalAt(this.requireCurrent(), opts)
  }

  readJournalAt(dir: string, opts: { limit?: number; afterId?: string | null } = {}): JournalPage {
    this.requireDir(dir)
    const file = join(dir, JOURNAL_FILE_NAME)
    if (!existsSync(file)) return { entries: [], latestId: null }
    const { entries } = parseJournalLines(readFileSync(file, 'utf8'))
    const newer = pickNewer(entries, opts.afterId ?? null)
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500)
    const page = newer.slice(-limit).reverse()
    return { entries: page, latestId: (newer[newer.length - 1] ?? null)?.id ?? null }
  }

  /** 划账：整本重写（账本行数有上限，原子改名保证不留半截）；顺带把「已消费且超 7 天」的行归档 */
  consumeJournal(ids: string[], by: string): { changed: number } {
    return this.consumeJournalAt(this.requireCurrent(), ids, by)
  }

  consumeJournalAt(dir: string, ids: string[], by: string): { changed: number } {
    this.requireDir(dir)
    const file = join(dir, JOURNAL_FILE_NAME)
    if (!existsSync(file) || ids.length === 0) return { changed: 0 }
    const { entries } = parseJournalLines(readFileSync(file, 'utf8'))
    const { entries: next, changed } = markConsumed(entries, ids, by)
    if (changed === 0) return { changed: 0 }
    const { keep, archive } = splitArchivable(next)
    const tmp = `${file}.tmp`
    writeFileSync(
      tmp,
      keep.map((e) => toJournalLine(e)).join('\n') + (keep.length ? '\n' : ''),
      'utf8'
    )
    renameSync(tmp, file)
    if (archive.length)
      appendFileSync(
        join(dir, JOURNAL_ARCHIVE_FILE_NAME),
        archive.map((e) => toJournalLine(e)).join('\n') + '\n',
        'utf8'
      )
    return { changed }
  }

  /** 归档清扫：打开工程时跑一次，把满足条件的已消费老行挪进 journal-archive.jsonl */
  private archiveSweep(dir: string): void {
    const file = join(dir, JOURNAL_FILE_NAME)
    if (!existsSync(file)) return
    const { entries } = parseJournalLines(readFileSync(file, 'utf8'))
    const { keep, archive } = splitArchivable(entries)
    if (archive.length === 0) return
    const tmp = `${file}.tmp`
    writeFileSync(
      tmp,
      keep.map((e) => toJournalLine(e)).join('\n') + (keep.length ? '\n' : ''),
      'utf8'
    )
    renameSync(tmp, file)
    appendFileSync(
      join(dir, JOURNAL_ARCHIVE_FILE_NAME),
      archive.map((e) => toJournalLine(e)).join('\n') + '\n',
      'utf8'
    )
  }

  /** Player 拉素材用：只认 media/ 与 audio/ 下的裸文件名，路径穿越直接点名 */
  resolveMediaFile(name: string): string {
    return this.resolveMediaFileAt(this.requireCurrent(), name)
  }

  resolveMediaFileAt(dir: string, name: string): string {
    this.requireDir(dir)
    if (!name || name !== basename(name)) throw new Error('只接受裸文件名：' + name)
    for (const sub of ['media', 'audio'] as const) {
      const p = join(dir, sub, name)
      if (existsSync(p) && statSync(p).isFile()) return p
    }
    throw new Error(`工程素材里没有这个文件：${name}`)
  }

  mediaDir(): string {
    return this.mediaDirAt(this.requireCurrent())
  }
  /** 素材元信息（长片抽帧前的体积估算用）：仍只认 media/ 与 audio/ 下的裸文件名 */
  mediaInfoAt(dir: string, name: string): Omit<MediaRecord, 'file' | 'ref'> {
    return this.probe(this.resolveMediaFileAt(dir, name))
  }
  mediaDirAt(dir: string): string {
    return join(this.requireDir(dir), 'media')
  }

  importMedia(srcPath: string, opts: { overwrite?: boolean } = {}): MediaRecord {
    return this.importMediaAt(this.requireCurrent(), srcPath, opts)
  }

  importMediaAt(dir: string, srcPath: string, opts: { overwrite?: boolean } = {}): MediaRecord {
    this.requireDir(dir)
    const base = basename(srcPath)
    if (!isSupportedMedia(base)) throw new Error(`不支持的媒体类型：${base}`)
    if (!existsSync(srcPath) || !statSync(srcPath).isFile())
      throw new Error(`文件不存在：${srcPath}`)
    const mediaDir = join(dir, 'media')
    mkdirSync(mediaDir, { recursive: true })
    const srcAbs = resolve(srcPath)
    const srcStat = statSync(srcAbs)
    // overwrite：同名就地替换（素材迭代不再"新文件→改引用→留孤儿"三连）；缺省仍去重重命名
    const name =
      opts.overwrite && existsSync(join(mediaDir, base))
        ? base
        : uniqueMediaName(readdirSync(mediaDir), base)
    const target = join(mediaDir, name)
    copyFileSync(srcAbs, target)
    this.makeProxyIfVideo(dir, target)
    const probed = this.probe(target)
    // 台账：源绝对路径与内容指纹在**复制这一刻**记下来。以前这里只留文件名，
    // 事后要改某个素材就只能拿画面去原片堆里反查（2026-11-11 的实战教训）。
    this.upsertAssetAt(dir, this.ledgerEntryOf(target, name, srcAbs, srcStat.mtime, probed))
    return { file: name, ref: mediaRefOf(name), ...probed }
  }

  /** 组一条台账：探测结果只带有的字段才写（缺字段比写 0 更诚实） */
  private ledgerEntryOf(
    abs: string,
    file: string,
    origin: string | null,
    importedAt: Date,
    probed: { width?: number; height?: number; durationSec?: number }
  ): AssetLedgerEntry {
    const entry: AssetLedgerEntry = {
      file,
      origin,
      sha1: sha1OfFileSync(abs),
      bytes: statSync(abs).size,
      importedAt: importedAt.toISOString()
    }
    if (probed.width) entry.width = probed.width
    if (probed.height) entry.height = probed.height
    if (probed.durationSec) entry.durationSec = probed.durationSec
    return entry
  }

  /**
   * 台账写入：同 file 就地更新，不同则追加。
   * 更新时**保留人写过的 note**——重导一次同一张图不该把「这是哪一场」的备注抹掉。
   * 失败不抛：台账是辅助信息，不能因为它让一次成功的导入变成失败。
   */
  private upsertAssetAt(dir: string, entry: AssetLedgerEntry): void {
    try {
      const meta = this.readMetaAt(dir)
      const list = [...(meta.assets ?? [])]
      const i = list.findIndex((a) => a.file === entry.file)
      if (i >= 0) list[i] = { ...entry, note: entry.note ?? list[i].note }
      else list.push(entry)
      this.patchMetaAt(dir, { assets: list })
    } catch {
      // 台账尽力而为（见上）
    }
  }

  /** 读某个工程的 project.json；At 口径专用，不碰 current 缓存 */
  private readMetaAt(dir: string): ProjectJson {
    const file = join(this.requireDir(dir), PROJECT_FILE_NAME)
    const parsed = parseProjectJson(JSON.parse(readFileSync(file, 'utf8')) as unknown)
    if (!parsed.ok) throw new Error(`project.json 校验被拒：${parsed.errors.join('; ')}`)
    return parsed.project
  }

  /**
   * 台账视图：顺带标出「副本还在不在 / 源文件还在不在」。
   * 调用方（list_media、preflight）不该为了判断这个再挨个 stat 一遍。
   */
  listAssetsAt(dir: string): (AssetLedgerEntry & { present: boolean; originAlive: boolean })[] {
    const meta = this.readMetaAt(dir)
    const mediaDir = join(this.requireDir(dir), 'media')
    return (meta.assets ?? []).map((a) => ({
      ...a,
      present: existsSync(join(mediaDir, a.file)),
      originAlive: Boolean(a.origin && existsSync(a.origin))
    }))
  }

  /** 台账视图（当前工程）：HTTP 与 MCP 用这个，不必自己传 dir */
  listAssets(): (AssetLedgerEntry & { present: boolean; originAlive: boolean })[] {
    return this.listAssetsAt(this.requireCurrent())
  }

  /**
   * 封面图的绝对路径（登记过且文件真的在才给）：`project.json.cover` 是顶层字段，
   * 与 deliverable 并列——封面可以先于成片存在，所以不能走 deliverableAt 那条路。
   * 越界或文件缺失一律 null：调用方（get_cover / see_cover / 出图）宁可说「还没有封面」，
   * 也不要拿一个不存在的路径去读。
   */
  coverPathAt(dir: string): string | null {
    const root = this.requireDir(dir)
    const rel = this.readMetaAt(dir).cover
    if (!rel) return null
    const abs = resolve(root, rel)
    if (!abs.startsWith(resolve(root) + sep)) return null
    return existsSync(abs) && statSync(abs).isFile() ? abs : null
  }

  reconcileAssets(): { added: number; total: number } {
    return this.reconcileAssetsAt(this.requireCurrent())
  }

  locateOrigin(
    file: string,
    searchDirs: string[] = []
  ): ReturnType<ProjectService['locateOriginAt']> {
    return this.locateOriginAt(this.requireCurrent(), file, searchDirs)
  }

  annotateAsset(file: string, patch: { note?: string; origin?: string | null }): AssetLedgerEntry {
    return this.annotateAssetAt(this.requireCurrent(), file, patch)
  }

  /** 补登：把 media/ 里没有台账条目的文件登记进来（origin 留 null）。
   *
   * 手工拖进目录的、ffmpeg 从原片切出来的素材都走这条——它们没有导入记录，
   * 但至少把指纹留下来，日后还能按指纹反查来源。幂等：已登记的不重复写。
   */
  reconcileAssetsAt(dir: string): { added: number; total: number } {
    const mediaDir = join(this.requireDir(dir), 'media')
    const meta = this.readMetaAt(dir)
    const known = new Set((meta.assets ?? []).map((a) => a.file))
    if (!existsSync(mediaDir)) return { added: 0, total: known.size }
    const added: AssetLedgerEntry[] = []
    for (const name of readdirSync(mediaDir)) {
      if (known.has(name) || !isSupportedMedia(name)) continue
      const abs = join(mediaDir, name)
      try {
        const st = statSync(abs)
        if (!st.isFile()) continue
        added.push(this.ledgerEntryOf(abs, name, null, st.mtime, this.probe(abs)))
      } catch {
        // 单个文件读不了就跳过，不让整次补登失败
      }
    }
    if (added.length) this.patchMetaAt(dir, { assets: [...(meta.assets ?? []), ...added] })
    return { added: added.length, total: (meta.assets?.length ?? 0) + added.length }
  }

  /** 补写来源与备注：AI 从上下文里知道「这张图拍的是哪一场」时落回台账 */
  annotateAssetAt(
    dir: string,
    file: string,
    patch: { note?: string; origin?: string | null }
  ): AssetLedgerEntry {
    const meta = this.readMetaAt(dir)
    const list = [...(meta.assets ?? [])]
    const i = list.findIndex((a) => a.file === file)
    if (i < 0) throw new Error(`台账里没有这个素材：${file}（先 list_media 触发补登）`)
    const next = { ...list[i], ...patch }
    list[i] = next
    this.patchMetaAt(dir, { assets: list })
    return next
  }

  /**
   * 按台账指纹找回原片。
   *
   * origin 还在就直接返回它；失效了才去 searchDirs 里找——**先按字节数筛（便宜），
   * 命中再用 sha1 确认（贵）**，所以真正算 hash 的通常只有个位数文件。
   * 扫描有硬上限：找不回来说找不回来，比把主进程卡死在遍历一个盘上强。
   */
  locateOriginAt(
    dir: string,
    file: string,
    searchDirs: string[] = []
  ): {
    origin: string | null
    sha1: string
    searchedFiles: number
    scannedDirs: number
    hits: string[]
    truncated: boolean
  } {
    const entry = (this.readMetaAt(dir).assets ?? []).find((a) => a.file === file)
    if (!entry) throw new Error(`台账里没有这个素材：${file}（先 list_media 触发补登）`)
    if (entry.origin && existsSync(entry.origin)) {
      return {
        origin: entry.origin,
        sha1: entry.sha1,
        searchedFiles: 0,
        scannedDirs: 0,
        hits: [entry.origin],
        truncated: false
      }
    }
    const roots = searchDirs.length ? searchDirs : entry.origin ? [dirname(entry.origin)] : []
    const hits: string[] = []
    let searchedFiles = 0
    let scannedDirs = 0
    let truncated = false
    for (const root of roots) {
      if (!existsSync(root)) continue
      const stack: { path: string; depth: number }[] = [{ path: root, depth: 0 }]
      while (stack.length > 0) {
        const cur = stack.pop()
        if (!cur) break
        scannedDirs++
        let dirents
        try {
          dirents = readdirSync(cur.path, { withFileTypes: true })
        } catch {
          continue
        }
        for (const d of dirents) {
          const abs = join(cur.path, d.name)
          if (d.isDirectory()) {
            // 跳过隐藏目录：缓存、版本库、系统目录都不可能是用户素材的存放处
            if (cur.depth < LOCATE_MAX_DEPTH && !d.name.startsWith('.'))
              stack.push({ path: abs, depth: cur.depth + 1 })
            continue
          }
          if (++searchedFiles > LOCATE_MAX_FILES) {
            truncated = true
            break
          }
          try {
            if (statSync(abs).size !== entry.bytes) continue
            if (sha1OfFileSync(abs) === entry.sha1) hits.push(abs)
          } catch {
            // 读不了就跳过：权限、占用都不是致命错
          }
        }
        if (truncated) break
      }
      if (hits.length || truncated) break
    }
    return {
      origin: hits[0] ?? null,
      sha1: entry.sha1,
      searchedFiles,
      scannedDirs,
      hits,
      truncated
    }
  }

  /**
   * 删除 media 文件。旧版会先扫 doc 里的 @media 引用再决定是否拒；doc 已删，
   * 引用关系只在技能工程源码里，takeone 不再假装知道——删了就删了，账本留痕。
   */
  deleteMedia(name: string): { removed: boolean; referrers: string[] } {
    return this.deleteMediaAt(this.requireCurrent(), name)
  }

  deleteMediaAt(dir: string, name: string): { removed: boolean; referrers: string[] } {
    this.requireDir(dir)
    const target = join(dir, 'media', name)
    if (!existsSync(target)) throw new Error(`media/ 里没有这个文件：${name}`)
    unlinkSync(target)
    rmSync(join(dir, 'media.proxies', name), { force: true })
    this.probeCache.delete(target)
    return { removed: true, referrers: [] }
  }

  /** 预览代理：>720p 的视频文件生成 540 宽低码率副本到 media.proxies/（预览解码减负，成片仍用原片） */
  private makeProxyIfVideo(dir: string, absFile: string): void {
    const r = probeMedia(absFile, this.bins())
    if (!r.ok || !r.width || r.width <= 720) return
    const proxyDir = join(this.requireDir(dir), 'media.proxies')
    mkdirSync(proxyDir, { recursive: true })
    const out = join(proxyDir, basename(absFile))
    const r2 = spawnSync(
      this.bins().ffmpeg,
      [
        '-y',
        '-v',
        'error',
        '-i',
        absFile,
        '-vf',
        "scale='min(540,iw)':-2",
        '-c:v',
        'libx264',
        '-crf',
        '24',
        '-preset',
        'veryfast',
        '-g',
        '30',
        '-keyint_min',
        '30',
        '-sc_threshold',
        '0',
        '-an',
        '-movflags',
        '+faststart',
        out
      ],
      { timeout: 120_000 }
    )
    if (r2.status !== 0) {
      // 代理是尽力而为：失败不影响导入本身，预览回退原片
      rmSync(out, { force: true })
    }
  }

  /** 预览代理解析：没有代理或非视频 → null（调用方回退原片） */
  resolveProxyFile(name: string): string | null {
    return this.resolveProxyFileAt(this.requireCurrent(), name)
  }

  resolveProxyFileAt(dir: string, name: string): string | null {
    if (!this.isCurrent(dir) && !existsSync(dir)) return null
    if (!name || name !== basename(name)) return null
    const p = join(dir, 'media.proxies', name)
    return existsSync(p) && statSync(p).isFile() ? p : null
  }

  /** TTS 等合成产物入库：写 audio/，引用口径不变（@media/ 是跨目录统一语法） */
  importGeneratedAudio(fileName: string, data: Buffer): MediaRecord {
    return this.importGeneratedAudioAt(this.requireCurrent(), fileName, data)
  }

  importGeneratedAudioAt(dir: string, fileName: string, data: Buffer): MediaRecord {
    this.requireDir(dir)
    if (!isSupportedMedia(fileName)) throw new Error(`不支持的音频类型：${fileName}`)
    const audioDir = join(dir, 'audio')
    mkdirSync(audioDir, { recursive: true })
    const name = uniqueMediaName(readdirSync(audioDir), fileName)
    const abs = join(audioDir, name)
    writeFileSync(abs, data)
    return { file: name, ref: mediaRefOf(name), ...this.probe(abs) }
  }

  listMedia(): MediaRecord[] {
    return this.listMediaAt(this.requireCurrent())
  }

  listMediaAt(dir: string): MediaRecord[] {
    return this.listDirAt(dir, 'media')
  }

  /** TTS/配乐产物列表（audio/ 目录，引用仍是 @media/ 统一语法） */
  listAudio(): MediaRecord[] {
    return this.listAudioAt(this.requireCurrent())
  }

  listAudioAt(dir: string): MediaRecord[] {
    return this.listDirAt(dir, 'audio')
  }

  private listDirAt(dir: string, sub: 'media' | 'audio'): MediaRecord[] {
    this.requireDir(dir)
    const target = join(dir, sub)
    if (!existsSync(target)) return []
    return readdirSync(target)
      .filter((f) => isSupportedMedia(f) && statSync(join(target, f)).isFile())
      .map((f) => ({ file: f, ref: mediaRefOf(f), ...this.probe(join(target, f)) }))
  }

  private probe(absFile: string): Omit<MediaRecord, 'file' | 'ref'> {
    const mtimeMs = statSync(absFile).mtimeMs
    const hit = this.probeCache.get(absFile)
    if (hit && hit.mtimeMs === mtimeMs) return hit.result
    const r = probeMedia(absFile, this.bins())
    const result = r.ok
      ? { durationSec: r.durationSec, width: r.width, height: r.height, hasAudio: r.hasAudio }
      : { error: r.error ?? '探测失败' }
    this.probeCache.set(absFile, { mtimeMs, result })
    return result
  }
}
