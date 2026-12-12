/**
 * M2 工程路由（挂 LoopbackApi）：业务契约全走 HTTP（renderer / MCP / CLI 同一入口）；
 * 唯一例外是文件夹选择对话框——那是窗口能力，走 IPC，不属业务契约。
 * 所有业务失败都变成 {error} + 4xx，点名原因，不掀 server。
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync
} from 'node:fs'
import { statfs } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { ServerResponse } from 'node:http'
import { fail, readJsonBody, writeJson, type LoopbackApi, type RouteHandler } from '../http.ts'
import { filmFormatSchema } from '../../shared/film-format.ts'
import { runPreflight } from '../skills/preflight.ts'
import {
  duplicateProjectBodySchema,
  isFilmSize,
  PROJECT_FILM_SIZES
} from '../../shared/project-schema.ts'
import { projectDirKey } from '../../shared/settings-schema.ts'
import { buildCommandCard, buildCreateCard, cardContext } from '../../shared/prompt-cards.ts'
import type { CardExtension } from '../../shared/extensions-registry.ts'
import {
  AGENT_PROVIDERS,
  AGENT_THINKING_LEVELS,
  RESUME_LAST_PROJECT_DEFAULT,
  TTS_PROVIDERS,
  agentModelPatchSchema,
  agentSettingsSchema,
  normalizeAgentProvider,
  type AgentModel,
  type AgentSettings,
  type AgentThinkingLevel,
  type PublicSettings,
  type TtsSettings
} from '../../shared/settings-schema.ts'
import { measureBpmAt } from './inspect.ts'
import { measureAudioShape } from '../audio/analysis.ts'
import { synthesizeIntoProject } from './voice.ts'
import { isSafeSlug } from '../skills/library.ts'
import type { PromoState } from '../../shared/promo.ts'
import type { ProjectService } from './store.ts'

const createBodySchema = z.object({
  name: z.string(),
  format: filmFormatSchema,
  /**
   * 首页新建工程选的画面比例。缺席 = 按片型推导（feed/vlog 竖屏，其余横屏）；
   * 给值只认常用画幅预设——非标尺寸会把预览 film、build --size 与 AI 版式口径带歪。
   */
  size: z
    .string()
    .refine(isFilmSize, `画幅只能是 ${PROJECT_FILM_SIZES.join(' / ')}`)
    .optional(),
  /**
   * 风格引用可省（空着 = 还没定，不许拿缺省风格顶上）。
   * slug 在这里就过 isSafeSlug：project.json 会长期存这个值，P2 要拿它去拼库内路径，
   * 现在不挡，等于把一个穿越入口留给以后。
   */
  style: z
    .union([
      z.object({ slug: z.string().refine(isSafeSlug, '风格 slug 形态不合法') }),
      z.object({ ownStyleDir: z.string().min(1) })
    ])
    .optional()
})
const openBodySchema = z.object({ dir: z.string() })
/** 删除工程：withDirectory = 连盘上目录一起删（UI 二次确认勾选后才带） */
const deleteBodySchema = z.object({ dir: z.string(), withDirectory: z.boolean().optional() })
const importBodySchema = z.object({ path: z.string(), overwrite: z.boolean().optional() })
/** tts 片段：每个字段都可省（省 = 不动），空字符串 = 清空（比如撤销 doubaoApiKey） */
const ttsPatchSchema = z.object({
  provider: z.enum(TTS_PROVIDERS).optional(),
  url: z.string().max(500).optional(),
  authHeader: z.string().max(500).optional(),
  voice: z.string().max(120).optional(),
  edgeVoice: z.string().max(120).optional(),
  doubaoApiKey: z.string().max(500).optional(),
  doubaoResourceId: z.string().max(120).optional(),
  doubaoSpeaker: z.string().max(120).optional(),
  doubaoModel: z.string().max(120).optional(),
  speechRate: z.number().min(-50).max(100).optional()
})
/** agent 片段：与 tts 同款「可省 = 不动，空串 = 清空」；key 永不回显 */
const agentPatchSchema = z.object({
  provider: z.enum(AGENT_PROVIDERS).optional(),
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(500).optional(),
  model: z.string().max(120).optional(),
  /** 视觉开关（端点能收图才开）：省 = 不动 */
  vision: z.boolean().optional(),
  /** 深度思考等级：只能整档切（off/minimal/low/medium/high），省 = 不动；回缺省就传 'off' */
  thinking: z.enum(AGENT_THINKING_LEVELS).optional(),
  /** 角色×模型覆盖表：按角色增量合并，值给空串 = 摘掉这一条（回到默认模型）；值 = 模型条目 id */
  roleModels: z.record(z.string().max(40), z.string().max(120)).optional(),
  /** 角色×思考档（M20）：按角色增量合并，值给空串 = 摘掉（回到该模型的缺省档） */
  roleThinking: z.record(z.string().max(40), z.string().max(20)).optional(),
  /** 上下文压缩口径：null = 恢复规则表缺省；字段给 null = 摘掉该字段 */
  compact: z
    .object({
      ratio: z.number().min(0.1).max(0.95).nullable().optional(),
      maxTokens: z.number().int().min(2000).max(1_000_000).nullable().optional(),
      keepRecent: z.number().int().min(2).max(60).nullable().optional()
    })
    .nullable()
    .optional(),
  /** M18 模型库整表替换：apiKey 留空 = 沿用旧 key，clearKey = 明确清除；缺省 = 不动 */
  models: z.array(agentModelPatchSchema).max(24).optional(),
  /** 默认模型条目 id（总编与未分配角色用）；空串 = 跟随第一条 */
  defaultModelId: z.string().max(64).optional(),
  /** 计价只作透明记账（用户承担费用）：null = 摘掉覆盖，不设任何上限 */
  pricePerMTokens: agentSettingsSchema.shape.pricePerMTokens.nullable().optional(),
  /** 鹿溪助手会话归档天数：0 = 不归档，null = 恢复默认 7 天 */
  assistantArchiveDays: z.number().int().min(0).max(365).nullable().optional()
})
const settingsBodySchema = z.object({
  projectsDir: z.string().optional(),
  /** 启动时恢复上次打开的工程（M22）：省 = 不动 */
  resumeLastProject: z.boolean().optional(),
  /** 推荐入口激活链接：省 = 不动；空串 = 清掉（卡片回隐藏） */
  promoSourceUrl: z.string().max(500).optional(),
  tts: ttsPatchSchema.optional(),
  agent: agentPatchSchema.optional()
})
const ttsBodySchema = z.object({
  text: z.string().min(1).max(2000),
  voice: z.string().max(64).optional(),
  /** 落盘文件名（可省，默认 tts-<provider>-<毫秒>.<ext>） */
  fileName: z.string().max(80).optional()
})
const consumeBodySchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(500),
  by: z.string().min(1).max(32)
})
/**
 * 任务卡自由文本上限：首页「复制任务卡」把整条指令草稿（人话 + [shot/…]/[file:…] 引用卡，
 * 即 serializeDraft(draft)）原样塞进 goal，长指令很容易超过早期「一句话目标」的 600 字遗留值，
 * 复制时就撞 400（goal：不能大于 600）。两条建卡路由同一档，别再分家。
 */
const CARD_TEXT_MAX = 2000
const createCardBodySchema = z.object({
  goal: z.string().max(CARD_TEXT_MAX).default(''),
  projectName: z.string().max(80).optional(),
  /** 首页「画面比例」选中的档：还没建工程时，任务卡靠它把 size 交给外部 AI 的 create_project */
  size: z.string().refine(isFilmSize, '画幅不在常用档里').optional()
})
const commandCardBodySchema = z.object({
  instruction: z.string().min(1).max(CARD_TEXT_MAX),
  projectName: z.string().max(80).optional()
})

/** 账本查询：limit 缺省 50，afterId 缺省全量 */
function journalQuery(url: string | undefined): { limit: number; afterId: string | null } {
  const q = new URL(url ?? '/', 'http://127.0.0.1').searchParams
  const limit = Number(q.get('limit') ?? 50)
  const afterId = q.get('afterId')
  return {
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 500) : 50,
    afterId: afterId && afterId !== 'null' ? afterId : null
  }
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

/**
 * 视频 seek 依赖 Range：单段 bytes 请求（Player 只发一个 Range）；风格库海报等非素材文件共用这一条。
 *
 * **不要改回 createReadStream().pipe(res)**：媒体元素常常只读取开头就暂停，pipe 会让 fd 一直开着。
 * Windows 上 `build.sh` 用 `renameSync(joined.mp4 -> out/final.mp4)` 覆盖成片，目标文件被任何进程
 * 持有时会直接 EPERM —— P3 确定性连跑两次时，第二次就死在这里。这里按 1 MiB 分片，
 * 每片 open/read/close 同步完成再写响应，fd 从不在异步写期间存活；内存也只占一片。
 */
const FILE_CHUNK = 1 << 20

function pumpFile(res: ServerResponse, absPath: string, start: number, length: number): void {
  let offset = 0
  const step = (): void => {
    if (res.destroyed || res.writableEnded) return
    let chunk: Buffer
    try {
      const fd = openSync(absPath, 'r')
      try {
        const want = Math.min(FILE_CHUNK, length - offset)
        const buf = Buffer.allocUnsafe(want)
        const got = readSync(fd, buf, 0, want, start + offset)
        chunk = buf.subarray(0, got)
      } finally {
        closeSync(fd)
      }
    } catch {
      // 文件被下一次出片覆盖/删掉了：断掉这条响应即可，不要掀 server
      res.destroy()
      return
    }
    if (chunk.length === 0) {
      res.end()
      return
    }
    offset += chunk.length
    if (offset >= length) {
      res.end(chunk)
      return
    }
    // setImmediate 而不是递归：大文件不会吃调用栈；背压则交给 drain
    if (res.write(chunk)) setImmediate(step)
    else res.once('drain', step)
  }
  step()
}

export function serveFileWithRange(
  res: ServerResponse,
  absPath: string,
  rangeHeader: string | undefined
): void {
  const st = statSync(absPath)
  const size = st.size
  const type = MIME[extname(absPath).toLowerCase()] ?? 'application/octet-stream'
  // 成片会被下一次出片原地覆盖：绝不让 Chromium 拿缓存里的旧片充数。
  // ETag / Last-Modified 用 mtime + size，配合前端 ?v= 双保险； Range 与 HEAD 都带同一组头。
  const common = {
    'cache-control': 'no-store, must-revalidate',
    etag: `"${Math.floor(st.mtimeMs)}-${size}"`,
    'last-modified': new Date(st.mtimeMs).toUTCString(),
    'access-control-allow-origin': '*'
  }
  const m = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/)
  if (m && (m[1] !== '' || m[2] !== '')) {
    const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1])
    const end = m[1] !== '' && m[2] !== '' ? Number(m[2]) : size - 1
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
      res.writeHead(416, { 'content-range': `bytes */${size}`, ...common })
      res.end()
      return
    }
    const clampedEnd = Math.min(end, size - 1)
    res.writeHead(206, {
      ...common,
      'content-type': type,
      'content-length': clampedEnd - start + 1,
      'content-range': `bytes ${start}-${clampedEnd}/${size}`,
      'accept-ranges': 'bytes'
    })
    if (res.req?.method === 'HEAD') {
      res.end()
      return
    }
    pumpFile(res, absPath, start, clampedEnd - start + 1)
    return
  }
  res.writeHead(200, {
    ...common,
    'content-type': type,
    'content-length': size,
    'accept-ranges': 'bytes'
  })
  if (res.req?.method === 'HEAD') {
    res.end()
    return
  }
  pumpFile(res, absPath, 0, size)
}

/**
 * 从一段 mp4 抽一张 320 宽的卡面，落系统临时目录并返回图片绝对路径。
 *
 * 缓存键 = 源文件绝对路径 + mtime（换片重出自动换键，不会拿旧帧充数）。
 * seekSec 有值 = 定点抽帧（成片一定比 seek 点长，1s 处通常已经进入正片）；
 * seekSec 为 null = 让 thumbnail 滤镜在开头几秒里挑一张最有代表性的帧——小样可能只有
 * 0.1s，定点 seek 会抽空，而小样的第一帧往往正是淡入的半黑帧。
 *
 * 小样那条路只读前 4s：这里在路由里同步跑，主进程会被卡住，而小样最长可以到 15s。
 * 实测 4s 的 1080p 片段全解 0.4s、限 4s 后 0.36s——省下的不是这段时间，是长度失控的尾部。
 */
function thumbFromVideo(src: string, ffmpegPath: string, seekSec: number | null): string | null {
  let mtime: number
  try {
    mtime = Math.floor(statSync(src).mtimeMs)
  } catch {
    return null
  }
  const cacheDir = join(tmpdir(), 'takeone-thumbs')
  const key = createHash('sha1')
    .update(`${src}|${mtime}|${seekSec ?? 'best'}`)
    .digest('hex')
    .slice(0, 16)
  const out = join(cacheDir, `${key}.jpg`)
  if (existsSync(out)) return out
  const args =
    seekSec === null
      ? [
          '-y',
          '-v',
          'error',
          '-t',
          '4',
          '-i',
          src,
          '-vf',
          'scale=320:-2,thumbnail',
          '-frames:v',
          '1',
          '-q:v',
          '4',
          out
        ]
      : [
          '-y',
          '-v',
          'error',
          '-ss',
          String(seekSec),
          '-i',
          src,
          '-frames:v',
          '1',
          '-vf',
          'scale=320:-2',
          out
        ]
  try {
    mkdirSync(cacheDir, { recursive: true })
    const r = spawnSync(ffmpegPath, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: seekSec === null ? 25_000 : 15_000
    })
    if (r.status === 0 && existsSync(out)) return out
  } catch {
    // 抽不出来就让调用方往下一级找，不掀路由
  }
  return null
}

/**
 * `studio/preview/` 里最新的几个小样，新到旧。
 *
 * 未出片的工程唯一像「画面」的东西就是这些小样：AI 彩排、对过音画同步、
 * 用户点过「看这一小段」之后它们就在那儿了。按 mtime 取最新的，符合
 * 「最后一次看到的就是现在这个样子」的直觉；名字里的起止秒数不参与排序
 * （同一个时间点可能反复重渲，只有 mtime 知道哪次是最后的）。
 */
export function newestPreviewClips(root: string, limit = 3): string[] {
  const dir = join(root, 'studio', 'preview')
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir)
      .filter((name) => name.startsWith('clip-') && name.endsWith('.mp4'))
      .map((name) => {
        const abs = join(dir, name)
        return { abs, mtime: statSync(abs).mtimeMs }
      })
      .filter((c) => c.mtime > 0)
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit)
      .map((c) => c.abs)
  } catch {
    return []
  }
}

/**
 * 工程列表卡片的缩略图来源，按优先级取第一张能用的：
 * ⓪ project.json.cover（**用户生成过的封面**）——封面是专门为「被点进去」设计的，
 *    拿它当卡面永远比抽一帧准；没有这一项时，下面的链路与旧行为逐字一致
 * ① 从 studio/out/final.mp4 的 1s 处抽一帧——单帧小体积，最适合当卡面
 * ② project.json.deliverable.poster（出片登记的海报；技能现在把 qa 拼图登记进来，
 *    竖长条放卡面会被乱裁，所以排在抽帧后面兜底；相对路径必须留在工程目录内，防穿越）
 * ③ studio/qa/final-sheet.png（qa 拼图本体，出过片才有，垫在 ② 后面）
 * ④ studio/preview/clip-*.mp4 里最新的一个抽帧——**还没出片**的工程走这条：
 *    以前这里直接回 null，于是一个做了几小时、彩排过七八次的工程在首页是块空图，
 *    看着像没建成功。小样不是交付物（不写 deliverable），但它是真实画面，够当卡面。
 * 都没有才回 null，前端降级成占位图标。
 */
export function projectThumbFile(dir: string, ffmpegPath: string): string | null {
  const root = resolve(dir)
  const within = (abs: string): boolean => abs === root || abs.startsWith(root + sep)
  const metaFile = join(root, 'project.json')
  let meta: {
    cover?: string
    deliverable?: { poster?: string }
  } | null = null
  if (existsSync(metaFile)) {
    try {
      meta = JSON.parse(readFileSync(metaFile, 'utf8')) as {
        cover?: string
        deliverable?: { poster?: string }
      }
    } catch {
      // 坏 json 就当作没有交付物登记，往下一级找
      meta = null
    }
  }
  // ⓪ 生成过的封面优先：它是唯一专门为卡片尺寸设计过的图（构图、字号都为缩略图服务）
  if (typeof meta?.cover === 'string' && meta.cover) {
    const abs = resolve(root, meta.cover)
    if (within(abs) && existsSync(abs)) return abs
  }
  const mp4 = join(root, 'studio', 'out', 'final.mp4')
  if (existsSync(mp4)) {
    const still = thumbFromVideo(mp4, ffmpegPath, 1)
    if (still) return still
  }
  const rel = meta?.deliverable?.poster
  if (rel) {
    const abs = resolve(root, rel)
    if (within(abs) && existsSync(abs)) return abs
  }
  const sheet = join(root, 'studio', 'qa', 'final-sheet.png')
  if (existsSync(sheet)) return sheet
  for (const clip of newestPreviewClips(root)) {
    const still = thumbFromVideo(clip, ffmpegPath, null)
    if (still) return still
  }
  return null
}

export function registerProjectRoutes(
  api: LoopbackApi,
  projects: ProjectService,
  settingsCtl: {
    getProjectsDir: () => string
    saveProjectsDir: (dir: string) => void
    /** 启动恢复（M22）：开关与「上次打开的工程」，主进程启动时读、设置页读写 */
    getResumeLastProject?: () => boolean
    saveResumeLastProject?: (on: boolean) => void
    getLastProjectDir?: () => string
    getTts: () => TtsSettings
    saveTts: (tts: TtsSettings) => void
    /** 推荐入口激活链接与状态拉取（M23）：缺省 = 卡片永远隐藏 */
    getPromoSourceUrl?: () => string
    savePromoSourceUrl?: (url: string) => void
    promoState?: (refresh?: boolean) => Promise<PromoState>
    /** 用户点掉推荐卡（POST /promo/dismiss）：落 settings.promoDismissedAt */
    dismissPromo?: () => void
    /** 内部 AI 档位（含 key）：只在主进程内流通，回显走 publicSettings 的摘除版 */
    getAgent: () => AgentSettings
    saveAgent: (agent: AgentSettings) => void
    /** 可用参考库（任务卡注入风格图鉴用）；缺省 = 卡里不出现参考库节 */
    listExtensions?: () => Promise<CardExtension[]>
    /** 最近落过片风格的工程（create-card 定调避重用）；缺省 = 卡里不出现避重提示 */
    recentStyles?: () => { project: string; name: string; mood: string }[]
    /** patch 落了 doc.style 时记一条（内部存 settings.recentStyles） */
    noteStyle?: (project: string, style: { name: string; mood: string }) => void
    /** 工程打开成功之后顺带跑一次（M18 用来清扫过期的内部 AI 过程记录）；失败不牵动这次打开 */
    onProjectOpened?: (dir: string) => void
    /** 退出工程后释放资源（关工作区子视图与 editor 服务、取消在跑的出片）；失败不牵动这次退出 */
    onProjectClosed?: () => void
    /** 复制工程的前置闸：有出片任务在跑就拒绝（边跑边拷会拷到半截产物）；测试桩可省 */
    isBuildRunning?: () => boolean
    /** 热力图计数：导入一个素材成功一次（record.error 只表示 ffprobe 探测失败，文件已入库仍算） */
    onMediaImported?: () => void
  }
): void {
  api.register('GET', '/projects/status', (_req, res) => writeJson(res, 200, projects.status()))

  api.register('POST', '/projects', async (req, res) => {
    try {
      const body = createBodySchema.parse(await readJsonBody(req))
      projects.create(body.name, body.format, body.style, body.size)
      writeJson(res, 200, projects.status())
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', '/projects/open', async (req, res) => {
    try {
      const body = openBodySchema.parse(await readJsonBody(req))
      projects.open(body.dir)
      writeJson(res, 200, projects.status())
      // 清扫放在响应之后：过程记录摘没摘成都不该让用户这次打开跟着失败
      try {
        settingsCtl.onProjectOpened?.(body.dir)
      } catch (e) {
        console.warn(`[takeone] 打开工程后的顺带清扫失败：${e instanceof Error ? e.message : e}`)
      }
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 退出当前工程（编辑器「回首页」确认后调用）：清 current 与资源，不删任何文件。
   * 与 /projects/forget 的区别：forget 只摘登记表，close 摘的是「现在在看哪个工程」。
   */
  api.register('POST', '/projects/close', (_req, res) => {
    try {
      projects.close()
      writeJson(res, 200, projects.status())
      // 释放放在响应之后：工作区关不掉也不该让用户回不了主页
      try {
        settingsCtl.onProjectClosed?.()
      } catch (e) {
        console.warn(`[takeone] 退出工程后的资源释放失败：${e instanceof Error ? e.message : e}`)
      }
    } catch (e) {
      fail(res, e)
    }
  })

  /** 只摘登记条目：目录与工程文件原样保留 */
  api.register('POST', '/projects/forget', async (req, res) => {
    try {
      const body = openBodySchema.parse(await readJsonBody(req))
      projects.forget(body.dir)
      writeJson(res, 200, projects.status())
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 换画幅：复制源工程成一个新工程，写入目标画幅、落 HANDOFF.md，旧工程零写入。
   * 不自动接管 current——调用方（UI / MCP 的 open_project）显式切换，
   * 否则一堆作用域绑 current 的源码与出片工具会写回旧工程。
   */
  api.register('POST', '/projects/duplicate', async (req, res) => {
    try {
      if (settingsCtl.isBuildRunning?.())
        throw new Error('有出片任务在跑：等它结束再复制工程，免得拷到半截产物')
      const body = duplicateProjectBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, projects.duplicate(body))
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 删除工程：默认只摘登记条目（/projects/forget 的口径）；勾了 withDirectory = 连目录
   * 一起删（整目录 rm -rf，不可恢复）。UI 侧必须先过二次确认对话框才发这个请求。
   */
  api.register('POST', '/projects/delete', async (req, res) => {
    try {
      const body = deleteBodySchema.parse(await readJsonBody(req))
      // withDirectory 可能「部分成功」（工程删净、目录壳被占用）：warning 随 200 带回给 UI
      const r = body.withDirectory ? projects.deleteProjectAt(body.dir) : undefined
      const status = projects.status()
      if (r?.warning) status.deleteWarning = r.warning
      writeJson(res, 200, status)
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 工程列表卡片的缩略图：?dir=<工程目录>。只服务登记表里的工程（枚举别人的目录没有意义）。
   * 顺序：封面（生成过才有）→ 成片 1s 抽帧 → 出片登记海报 → qa 拼图 → 最新预览小样抽帧
   *（未出片也有画面）；都没有才 404，前端给占位。
   *
   * 目录比较走 `projectDirKey`（与登记表、删除、焦点槽同一口径）：
   * 登记表里 `C://a//b` 与 `C:/a/b` 两种写法都可能存在，按字符串精确比会把同一个工程判成「不认识」。
   */
  api.register('GET', '/projects/thumb', (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const dir = q.get('dir') ?? ''
      const key = projectDirKey(dir)
      const entry = projects.status().projects.find((p) => projectDirKey(p.dir) === key)
      if (!entry || !entry.isProject) {
        writeJson(res, 404, { error: '不是登记表里的工程' })
        return
      }
      const file = projectThumbFile(dir, projects.binPaths().ffmpeg)
      if (!file) {
        writeJson(res, 404, { error: '还没有画面：出过片或渲过小样后这里会有缩略图' })
        return
      }
      serveFileWithRange(res, file, req.headers.range)
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/projects/media', (_req, res) => {
    try {
      writeJson(res, 200, projects.listMedia())
    } catch (e) {
      fail(res, e)
    }
  })

  /** 资源区：TTS/配乐产物（audio/ 目录）——与 media 同契约，AI 引用同是 @media/ */
  api.register('GET', '/projects/audio', (_req, res) => {
    try {
      writeJson(res, 200, projects.listAudio())
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 音频实测（M21）：`probe_audio` 的 HTTP 面。混音师与外部 AI 都靠这两个数落点与增益——
   * 设计值与编进 wav 的实际秒数不是一回事。量不到回 `ok:false` + 原因（不 4xx）：探针失败不该掐断整轮设计。
   */
  api.register('GET', '/projects/audio/probe', (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      writeJson(res, 200, measureAudioShape(projects, projects.currentDir(), q.get('name') ?? ''))
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 抽一帧画面（M21）：`see_frame` 的 HTTP 面。回 image/jpeg 字节流（缩到 768 宽），
   * MCP 桥把它包成 image 内容块交给视觉模型——外部 AI 才有「看一眼」的能力。
   * 素材名照 media/ 裸名（`@media/` 前缀剥掉），穿越由 resolveMediaFileAt 挡。
   * 2026-11-08 扩：render_preview 的小样不在 media 索引里，AI 每次都绕 ffmpeg 抽帧——
   * media 找不到的裸名回退到 `studio/preview/<name>`（仍只认裸文件名，穿越照挡）。
   */
  api.register('GET', '/projects/frame', (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const dir = projects.currentDir()
      const name = (q.get('ref') ?? '').replace(/^@media\//, '')
      if (!name) {
        writeJson(res, 400, { error: '缺 ref：给 media/ 下的素材名（或 @media/… 引用）' })
        return
      }
      let file: string
      try {
        file = projects.resolveMediaFileAt(dir, name)
      } catch (mediaErr) {
        // media 索引里没有：试技能工程的小样目录（render_preview 产物）。裸名之外一律拒。
        if (/[\\/]/.test(name) || name.includes('..')) throw mediaErr
        const preview = join(dir, 'studio', 'preview', name)
        if (!existsSync(preview)) throw mediaErr
        file = preview
      }
      const t = Number(q.get('sec') ?? '0')
      const at = Number.isFinite(t) && t > 0 ? t : 0
      const r = spawnSync(
        projects.binPaths().ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(at),
          '-i',
          file,
          '-frames:v',
          '1',
          '-vf',
          'scale=768:-2',
          '-q:v',
          '4',
          '-f',
          'image2',
          'pipe:1'
        ],
        { timeout: 30_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }
      )
      if (r.status !== 0 || !r.stdout || r.stdout.length < 100) {
        writeJson(res, 400, {
          error: `抽帧失败（${name} @ ${at}s）：${(r.stderr?.toString() ?? '').slice(0, 300) || 'ffmpeg 没吐出画面（音频文件？秒点超过时长？）'}`
        })
        return
      }
      const out = r.stdout as Buffer
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'content-length': out.length,
        'cache-control': 'no-store',
        'access-control-allow-origin': '*'
      })
      res.end(out)
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', '/projects/media/import', async (req, res) => {
    try {
      const body = importBodySchema.parse(await readJsonBody(req))
      const record = projects.importMedia(body.path, { overwrite: body.overwrite === true })
      projects.note(
        `media ${record.file}`,
        '无',
        record.error ? `探测失败：${record.error}` : `${record.durationSec ?? 0}s`,
        'human'
      )
      settingsCtl.onMediaImported?.()
      writeJson(res, 200, record)
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 素材台账（含 origin / sha1 / note，并标出源文件还在不在）。
   * 顺手补登：手工复制、ffmpeg 切出来的文件没有导入记录，这里补上指纹。
   */
  api.register('GET', '/projects/assets', (_req, res) => {
    try {
      try {
        projects.reconcileAssets()
      } catch {
        // 补登失败不影响查看
      }
      writeJson(res, 200, projects.listAssets())
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 按台账指纹找回原片：origin 还在直接给，失效了才去 searchDirs 里按
   * 「体积先筛、sha1 确认」找回来。外部 AI 换会话后最缺的就是这一条。
   */
  api.register('POST', '/projects/media/locate', async (req, res) => {
    try {
      const body = z
        .object({
          file: z.string().min(1).max(260),
          searchDirs: z.array(z.string().min(1).max(1000)).max(5).optional()
        })
        .parse(await readJsonBody(req))
      writeJson(res, 200, projects.locateOrigin(body.file, body.searchDirs ?? []))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 补台账：note（这是哪一场、拍的谁）与 origin（手工素材的真实来源） */
  api.register('POST', '/projects/media/annotate', async (req, res) => {
    try {
      const body = z
        .object({
          file: z.string().min(1).max(260),
          note: z.string().max(500).optional(),
          origin: z.string().max(1000).nullable().optional()
        })
        .refine((v) => v.note !== undefined || v.origin !== undefined, {
          message: 'note 与 origin 至少给一个'
        })
        .parse(await readJsonBody(req))
      writeJson(
        res,
        200,
        projects.annotateAsset(body.file, {
          ...(body.note !== undefined ? { note: body.note } : {}),
          ...(body.origin !== undefined ? { origin: body.origin } : {})
        })
      )
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 出片前体检。studio 目录从 project.json 推导，不依赖 StudioService——
   * 外部 AI 走 HTTP 时也希望这条能用。
   */
  api.register('GET', '/projects/preflight', (_req, res) => {
    try {
      const cur = projects.status().current
      if (!cur) {
        writeJson(res, 409, { error: '还没有打开工程' })
        return
      }
      const studioAbs = join(cur.dir, cur.studio?.dir ?? 'studio')
      const report = runPreflight({
        projectDir: cur.dir,
        studioAbs,
        size: cur.size ?? '1920x1080',
        ffprobe: projects.binPaths().ffprobe
      })
      writeJson(res, 200, report)
    } catch (e) {
      fail(res, e)
    }
  })

  /** 删除 media：无引用才删（引用计数扫描在 store），有引用 409 并点名谁在用 */
  api.register('DELETE', '/projects/media', (req, res) => {
    try {
      const name = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('name') ?? ''
      const r = projects.deleteMedia(name)
      if (!r.removed) {
        writeJson(res, 409, {
          error: `素材仍被引用，先解开再删：${r.referrers.join('、')}`,
          referrers: r.referrers
        })
        return
      }
      projects.note(`media ${name}`, name, '无（已删除）', 'human')
      writeJson(res, 200, { ok: true, removed: name })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 拍网格实测：给配乐文件量出 bpm / 相位 / 置信度。只读不改 doc——
   * 拿到数之后由调用方（UI 按钮或 AI）自己 patch 进 bgm.bpm，账本里留得清是谁写的。
   */
  api.register('GET', '/projects/bpm', (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      writeJson(res, 200, measureBpmAt(projects, projects.currentDir(), q.get('name') ?? ''))
    } catch (e) {
      fail(res, e)
    }
  })

  // ===== M5：AI 回路账本 =====

  api.register('GET', '/projects/journal', (_req, res) => {
    try {
      writeJson(res, 200, projects.readJournal(journalQuery(_req.url)))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', '/projects/journal/consume', async (req, res) => {
    try {
      const body = consumeBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, projects.consumeJournal(body.ids, body.by))
    } catch (e) {
      fail(res, e)
    }
  })

  // ===== M5：任务卡（人复制给外部 AI 的上下文，卡片文本由共享纯函数单源） =====

  /** 配音缺省行：按当前 TTS 设置动态生成——卡里的口径不许跟设置脱节（2026-11-08 实战教训） */
  const ttsDefaultLine = (): string => {
    const p = settingsCtl.getTts().provider
    if (p === 'doubao')
      return '豆包云（缺省音色 zh_female_vv_uranus_bigtts 女声；以火山控制台音色列表为准）'
    if (p === 'silent') return '（未配置 TTS）——动手配音前先问用户用什么渠道与音色'
    if (p === 'http') return '自定义 HTTP TTS（音色以用户配置为准）'
    return 'Edge 晓晓（zh-CN-XiaoxiaoNeural）'
  }

  const cardRoute =
    (kind: 'create' | 'command'): RouteHandler =>
    async (req, res) => {
      try {
        const st = projects.status()
        const raw = await readJsonBody(req)
        // 2026-11-06 改口径：首页「复制任务卡」按钮已按「有工程才亮」做闸，建卡（create）
        // 有工程时同样注入全量现状（目录/片型/素材/配音）——外部 AI 拿卡就能 open_project
        // 直接开工。没工程时才回退到空现状的建片说明书（AI 按卡先 create_project）。
        // 就地改卡（command）照旧注入现状：那是 AI 在当前工程里主动要的上下文。
        let ctx
        if (!st.current) {
          ctx = cardContext(null, [])
        } else {
          let audio: Awaited<ReturnType<typeof projects.listAudio>> = []
          try {
            audio = projects.listAudio()
          } catch {
            audio = []
          }
          ctx = cardContext(st, projects.listMedia(), audio)
        }
        ctx.recentStyles = settingsCtl.recentStyles?.() ?? []
        ctx.ttsDefault = ttsDefaultLine()
        if (settingsCtl.listExtensions)
          ctx.extensions = await settingsCtl.listExtensions().catch(() => undefined)
        let card
        if (kind === 'create') {
          const body = createCardBodySchema.parse(raw)
          // 用户在名称框里输入的意向工程名：没有同名工程时进卡（命名场合用）
          ctx.intendedName = body.projectName?.trim() || undefined
          ctx.intendedSize = body.size
          card = buildCreateCard(ctx, body.goal)
        } else {
          const body = commandCardBodySchema.parse(raw)
          ctx.intendedName = body.projectName?.trim() || undefined
          card = buildCommandCard(ctx, body.instruction)
        }
        if (st.current)
          projects.note(
            `任务卡 ${kind} ${card.cardId}`,
            '无',
            `${card.markdown.length} 字 / ${card.refs.length} 个便签`,
            'human'
          )
        writeJson(res, 200, card)
      } catch (e) {
        fail(res, e)
      }
    }

  api.register('POST', '/prompt/create-card', cardRoute('create'))
  api.register('POST', '/prompt/command-card', cardRoute('command'))

  const mediaFile: Parameters<typeof api.register>[2] = (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const name = q.get('name') ?? ''
      // 预览代理：要得到代理就回代理，没有代理回退原片（尽力而为，不挡播放）
      const wantProxy = q.get('proxy') === '1'
      const target =
        (wantProxy ? projects.resolveProxyFile(name) : null) ?? projects.resolveMediaFile(name)
      serveFileWithRange(res, target, req.headers.range)
    } catch (e) {
      fail(res, e)
    }
  }
  api.register('GET', '/media/file', mediaFile)
  api.register('HEAD', '/media/file', mediaFile)

  // ===== M3/M6：TTS、旁白落段与字幕导出 =====

  /**
   * 合成/落段的业务口径全在 project/narration.ts（路由与内部 AI 工具面共用同一条链）；
   * 路由只负责把「当前工程目录」显式传进去，以及把结果翻成 HTTP 应答。
   */
  api.register('POST', '/tts', async (req, res) => {
    try {
      const body = ttsBodySchema.parse(await readJsonBody(req))
      const r = await synthesizeIntoProject({
        projects,
        dir: projects.currentDir(),
        text: body.text,
        ...(body.voice !== undefined ? { voice: body.voice } : {}),
        ...(body.fileName !== undefined ? { fileName: body.fileName } : {}),
        getTts: settingsCtl.getTts
      })
      const wordCount = r.audio.words?.length ?? 0
      projects.note(
        `tts ${r.record.file}`,
        '无',
        `${r.provider} / ${r.record.durationSec ?? 0}s / ${wordCount} 词${
          r.audioOffsetSec !== undefined ? ` / 头部偏移 ${r.audioOffsetSec}s` : ''
        }`,
        'system'
      )
      writeJson(res, 200, {
        provider: r.provider,
        // 词级时间戳数组（与内部 AI 工具面同构；MCP tts_synthesize 的描述承诺的就是它）
        words: r.audio.words ?? [],
        ...(r.audioOffsetSec !== undefined ? { audioOffsetSec: r.audioOffsetSec } : {}),
        ...r.record
      })
    } catch (e) {
      fail(res, e)
    }
  })

  /** 设置回显：顶层 apiKey 与模型库里每一把 apiKey 都只给「有没有」，绝不回显全文 */
  const publicSettings = (): PublicSettings => {
    const { doubaoApiKey, ...tts } = settingsCtl.getTts()
    const { apiKey, models, ...agent } = settingsCtl.getAgent()
    const pubModels = models?.map(({ apiKey: k, ...rest }) => ({
      ...rest,
      keySet: Boolean(k?.trim())
    }))
    const def = pubModels?.find((m) => m.id === agent.defaultModelId) ?? pubModels?.[0]
    return {
      projectsDir: settingsCtl.getProjectsDir(),
      resumeLastProject: settingsCtl.getResumeLastProject?.() ?? RESUME_LAST_PROJECT_DEFAULT,
      lastProjectDir: settingsCtl.getLastProjectDir?.() ?? '',
      tts,
      doubaoKeySet: Boolean(doubaoApiKey),
      promoSourceUrl: settingsCtl.getPromoSourceUrl?.() ?? '',
      agent: { ...agent, ...(pubModels ? { models: pubModels } : {}) },
      // 旧 UI 口径：顶层 agentKeySet = 默认模型（或旧顶层）有没有 key
      agentKeySet: Boolean(apiKey?.trim()) || Boolean(def?.keySet)
    }
  }

  api.register('GET', '/settings', (_req, res) => writeJson(res, 200, publicSettings()))

  /**
   * 推荐入口状态（M23）：?refresh=1 绕过缓存强拉一次（设置页改完链接/手动刷新用）。
   * 失败也回 200 + inactive——推荐位挂了不能让页面报错。
   * dismissedToday 在 index.ts 的 promoState 闭包里按 settings.promoDismissedAt 现算合并。
   */
  api.register('GET', '/promo', async (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const state = await settingsCtl.promoState?.(q.get('refresh') === '1')
      writeJson(res, 200, state)
    } catch (e) {
      fail(res, e)
    }
  })

  /** 用户点掉推荐卡：落 settings.promoDismissedAt（当天不再显示，隔天自动回来） */
  api.register('POST', '/promo/dismiss', async (_req, res) => {
    try {
      settingsCtl.dismissPromo?.()
      writeJson(res, 200, { ok: true })
    } catch (e) {
      fail(res, e)
    }
  })

  /** 磁盘占用（设置页「通用」卡）：对目录所在盘 statfs；dir 缺省用工程默认目录 */
  api.register('GET', '/system/disk', async (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const dir = q.get('dir')?.trim() || settingsCtl.getProjectsDir()
      const st = await statfs(dir)
      const totalBytes = Number(st.blocks) * Number(st.bsize)
      const freeBytes = Number(st.bavail) * Number(st.bsize)
      // 工程目录自身占用：整棵树求和（media/ 成片都在里面）。个别文件读不了就跳过，不算失败。
      let dirBytes = 0
      const walk = (d: string): void => {
        let names: string[]
        try {
          names = readdirSync(d)
        } catch {
          return
        }
        for (const name of names) {
          const p = join(d, name)
          try {
            const fst = statSync(p)
            if (fst.isDirectory()) walk(p)
            else if (fst.isFile()) dirBytes += fst.size
          } catch {
            // 删了一半 / 无权限的项：不计入，不让整张卡挂掉
          }
        }
      }
      walk(dir)
      writeJson(res, 200, {
        dir,
        totalBytes,
        freeBytes,
        usedBytes: Math.max(0, totalBytes - freeBytes),
        dirBytes
      })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', '/settings', async (req, res) => {
    try {
      const body = settingsBodySchema.parse(await readJsonBody(req))
      if (body.projectsDir !== undefined) settingsCtl.saveProjectsDir(body.projectsDir)
      if (body.resumeLastProject !== undefined)
        settingsCtl.saveResumeLastProject?.(body.resumeLastProject)
      if (body.promoSourceUrl !== undefined) settingsCtl.savePromoSourceUrl?.(body.promoSourceUrl)
      if (body.tts) {
        const patch = Object.fromEntries(
          Object.entries(body.tts).filter(([, v]) => v !== undefined)
        ) as Partial<TtsSettings>
        const next: TtsSettings = { ...settingsCtl.getTts(), ...patch }
        if (!next.provider) next.provider = 'silent'
        settingsCtl.saveTts(next)
      }
      if (body.agent) {
        // 与 tts 同款逐字段合并：undefined 不动，空串清空（撤销顶层 apiKey 就靠这条）；
        // pricePerMTokens 给 null = 摘掉覆盖，落成 undefined——JSON.stringify 直接不写这个键
        const { roleModels, roleThinking, compact, models, ...rest } = body.agent
        const patch: Partial<AgentSettings> = {}
        for (const [k, v] of Object.entries(rest)) {
          if (v === undefined) continue
          Object.assign(patch, { [k]: v === null ? undefined : v })
        }
        const prev = settingsCtl.getAgent()
        const next: AgentSettings = { ...prev, ...patch }
        if (!next.provider) next.provider = 'stub'
        if (models) {
          // 整表替换，但 key 不跟着整表丢：留空 = 沿用同 id 的旧 key，clearKey = 明确清除
          const list: AgentModel[] = models.map((p) => {
            const { apiKey, clearKey, ...shape } = p
            const old = prev.models?.find((m) => m.id === p.id)
            const key = clearKey ? undefined : apiKey?.trim() || old?.apiKey
            return { ...shape, ...(key ? { apiKey: key } : {}) }
          })
          next.models = list
          // 模型库里没有「档位」开关：保存了模型就是真实端点（删空 = 不可用，由 status.blockedReason 说原因）。
          // 请求里显式带 provider 的（CI、测试替身、老客户端）以它为准，不在这里改。
          if (body.agent.provider === undefined) next.provider = 'openai'
          // 分配表不许留死引用：被删掉的条目引用一律摘掉（回到默认模型）
          if (next.roleModels) {
            const alive = Object.fromEntries(
              Object.entries(next.roleModels).filter(([, id]) =>
                list.some((m) => m.id === id || m.model?.trim() === id)
              )
            )
            next.roleModels = Object.keys(alive).length ? alive : undefined
          }
        }
        // 默认条目必须真的在表里；空串/指到已删条目就落到第一条，缺席 = 保留原值
        if (
          next.defaultModelId === '' ||
          (next.defaultModelId && !next.models?.some((m) => m.id === next.defaultModelId))
        )
          next.defaultModelId = next.models?.[0]?.id
        if (roleModels) {
          const merged = { ...next.roleModels }
          for (const [role, model] of Object.entries(roleModels)) {
            if (model.trim()) merged[role] = model.trim()
            else delete merged[role]
          }
          next.roleModels = Object.keys(merged).length ? merged : undefined
        }
        // 角色×思考档：与模型分配同款增量合并；不认识的档当场点名（别把错值写进 settings.json）
        if (roleThinking) {
          const merged: Record<string, AgentThinkingLevel> = { ...next.roleThinking }
          for (const [role, level] of Object.entries(roleThinking)) {
            const v = level.trim()
            if (!v) {
              delete merged[role]
              continue
            }
            if (!(AGENT_THINKING_LEVELS as readonly string[]).includes(v))
              throw new Error(
                `角色 ${role} 的思考档不认识：${v}（只认 ${AGENT_THINKING_LEVELS.join(' / ')}）`
              )
            merged[role] = v as AgentThinkingLevel
          }
          next.roleThinking = Object.keys(merged).length ? merged : undefined
        }
        // 上下文压缩：null = 整块恢复缺省；字段 null = 摘掉这一项（undefined 不动）
        if (compact !== undefined) {
          if (compact === null) {
            next.compact = undefined
          } else {
            const merged: NonNullable<AgentSettings['compact']> = { ...next.compact }
            for (const key of ['ratio', 'maxTokens', 'keepRecent'] as const) {
              const v = compact[key]
              if (v === undefined) continue
              if (v === null) delete merged[key]
              else merged[key] = v
            }
            next.compact = Object.keys(merged).length ? merged : undefined
          }
        }
        // 有模型就不该还是 stub：这里与 SettingsStore.load 同一口径（normalizeAgentProvider）
        settingsCtl.saveAgent(normalizeAgentProvider(next))
      }
      writeJson(res, 200, publicSettings())
    } catch (e) {
      fail(res, e)
    }
  })
}
