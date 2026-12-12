/**
 * 出片链 HTTP 路由（P2-5）：业务只经 LoopbackApi 这一个入口，写侧**不放进只读的 skills/routes.ts**。
 *
 * SSE 照 `/setup/install` 的快照式（单任务、分钟级）：迟到订阅者先补看 lastProgress + lastTerminal，
 * 之后收实况；带 15s 心跳、断开即退订。终端帧后**不 end**（避免 EventSource 立刻重连又拿到同一终态，
 * 形成重连风暴），由 UI 自己决定何时收订阅。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { z } from 'zod'
import { fail, readJsonBody, writeJson, type LoopbackApi } from '../http.ts'
import { serveFileWithRange } from '../project/routes.ts'
import type { ProjectService } from '../project/store.ts'
import { agentRulesProblem, studioFenceFor } from '../agent-rules.ts'
import { produceBgm, produceSfx } from '../audio/produce.ts'
import { buildDigest } from '../../shared/skill-digest.ts'
import { studioSourceHead } from '../../shared/studio-source.ts'
import { runLongFilm } from './long-run.ts'
import { reviewDigest } from './verify.ts'
import {
  synthBgmArgsSchema,
  synthSfxArgsSchema,
  voDraftArgsSchema
} from '../../shared/agent-contract.ts'
import { draftVo } from '../audio/vo-draft.ts'
import { SHOWREEL_AUDIO_MODES, isWithinProject } from './locate.ts'
import type { StudioService } from './project.ts'
import type { ReviewService } from './verify.ts'
import type { StageService } from './stage.ts'
import { STAGEFRAMES_SHEET } from './stage.ts'
import { STUDIO_PAUSE_ACTIONS } from '../../shared/studio-stage.ts'
import { REVIEW_FILE_KINDS } from './verify.ts'
import { chaptersSpecSchema, deliverableStampsSchema } from '../../shared/skill-protocol.ts'
import {
  emptyOutline,
  parseTimelineSource,
  studioOutlineSchema
} from '../../shared/studio-outline.ts'
import { safeAssetPath } from '../../shared/rich-text-url.ts'
import { outputScaleSchema } from '../../shared/project-schema.ts'
import { focusGetSchema } from '../../shared/focus.ts'
import { clearFocus, getFocus, getFocusFrame, setFocus } from '../studio/focus.ts'
import { injectPreviewBridge } from './preview-bridge.ts'

const specSchema = z.object({
  fps: z.number().int().min(1).max(120).optional(),
  /** 逻辑画幅：与 project.json.size 同一组数字，不是输出分辨率 */
  size: z
    .string()
    .regex(/^\d{2,4}x\d{2,4}$/)
    .optional(),
  /** 输出倍率 1|2：只改光栅化密度，画布坐标系不动 */
  scale: outputScaleSchema.optional(),
  audio: z.enum(SHOWREEL_AUDIO_MODES).optional(),
  determinism: z.boolean().optional(),
  textcheck: z.boolean().optional()
})
const sourceSchema = z.enum(['ui', 'agent'])
const workspaceBodySchema = z.object({ action: z.enum(['open', 'close']) })
/** 源码写：`text` 上限照规则表 `studio_source.max_bytes` 的量级（240KB），越界的由围栏点名 */
const sourceWriteBodySchema = z.object({
  file: z.string().min(1).max(200),
  text: z.string().max(240_000),
  /** 分段写：缺省 only = 整份覆盖；first / next / last 见 skills/studio-files.ts 的 StudioWritePart */
  part: z.enum(['only', 'first', 'next', 'last']).optional(),
  source: sourceSchema.optional()
})
/** 出片阻塞档的动作：字段按动作各取所需，缺件在 handler 里点名（错误只有一种人话） */
const runBodySchema = z.object({
  action: z.enum(['scaffold', 'build', 'verify', 'preview', 'long']),
  /** build 专用：true = 发起后立即返回 jobId，不等终态（MCP 宿主 30s 超时打不过分钟级渲染） */
  wait: z.boolean().optional(),
  /** long 的章清单（省略 = 用磁盘上已有的 long/chapters.json） */
  chapters: chaptersSpecSchema.optional(),
  /** build 的 spec（fps/size/audio/determinism/textcheck） */
  buildSpec: specSchema.optional(),
  audio: z.enum(SHOWREEL_AUDIO_MODES).optional(),
  retries: z.number().int().min(0).max(5).optional(),
  startSec: z.number().min(0).max(3600).optional(),
  durationSec: z.number().min(0.5).max(15).optional(),
  fps: z.number().int().min(1).max(120).optional(),
  source: sourceSchema.optional()
})
/** 工作室模式：人点闸门。撤销也是同一条，ok:false 只记 revokedAt/reason */
const gateBodySchema = z.object({
  gate: z.enum(['brief', 'style', 'preview', 'final']),
  ok: z.boolean(),
  /** 单张风格帧（老写法）；与 picks 同时给时以 picks 为准 */
  pick: z.string().min(1).max(300).optional(),
  /** G2 选 1–2 张风格帧：第一张作主风格 */
  picks: z.array(z.string().min(1).max(300)).min(1).max(2).optional(),
  slug: z.string().min(1).max(64).optional(),
  fast: z.boolean().optional(),
  reason: z.string().max(500).optional()
})
/** 风格方向帧：固定三张（拍板），名字与时间可给；不给就 a/b/c + 片中点 */
const directionsBodySchema = z.object({
  names: z.array(z.string().min(1).max(24)).length(3).optional(),
  at: z.array(z.number().min(0).max(3600)).min(1).max(3).optional()
})
/** 阶段超时三选一：继续 / 降档 / 停 */
const pauseBodySchema = z.object({
  action: z.enum(STUDIO_PAUSE_ACTIONS)
})
export interface WorkspaceApi {
  /** 只导航：把主窗口切到 StudioPage，画面由监视器托管；不启动任何子进程 */
  open(input: { studioDir: string }): { url: null }
  close(): void
  status(): { open: boolean; url: null }
}

export interface BuildRoutesCtx {
  studio: StudioService
  /** 工程服务：M21 的自合成音频要走 importGeneratedAudioAt 落 audio/；测试桩可不传 */
  projects?: ProjectService
  /** 工作区是窗口能力（Electron 主进程），测试环境不注入：路由仍可注册，只是回「不可用」 */
  workspace?: WorkspaceApi
  /** P3 审核闭环：测试环境可缺省 */
  review?: ReviewService
  /** 工作室模式阶段机：缺省时阶段路由回「没接线」，不影响既有出片链 */
  stage?: StageService
}

export function registerBuildRoutes(api: LoopbackApi, ctx: BuildRoutesCtx): void {
  const { studio } = ctx

  /**
   * 「总编档」拿工程目录：MCP 桥没有 run 绑定的 dir，只能用当前打开的工程。
   * 没开工程就点名拒绝——不许拿一个空串去拼路径（那会落到 cwd 上）。
   */
  const projectDirOrThrow = (): string => {
    const dir = studio.status().projectDir
    if (!dir) throw new Error('没开工程：先 create_project 或 open_project')
    return dir
  }

  /** 只读审核材料用：没开工程时回 null，不抛 */
  const projectDir = (): string | null => {
    try {
      return studio.status().projectDir
    } catch {
      return null
    }
  }

  /** 成片指纹：mtimeMs + size，不读文件内容；文件正被覆盖时如实回 null，不掀路由 */
  const fileStamp = (file: string | null): string | null => {
    if (!file) return null
    try {
      const s = statSync(file)
      return `${Math.floor(s.mtimeMs)}-${s.size}`
    } catch {
      return null
    }
  }

  api.register('GET', '/studio/status', (_req, res) => {
    try {
      const st = studio.status()
      writeJson(res, 200, {
        ...st,
        // 每次出片都会覆盖 out/final.mp4：URL 没变但字节全变，前端靠这两个指纹换 ?v=
        stamps: deliverableStampsSchema.parse({
          mp4: fileStamp(studio.deliverableFile('mp4')),
          poster: fileStamp(studio.deliverableFile('poster')),
          cover: fileStamp(studio.deliverableFile('cover'))
        }),
        // 输出目录（studio）：封面与成片都在这里落盘，给 UI「打开输出文件夹」用。
        // 取自 studioDirFor 的围栏结果，不给前端原始拼接路径。
        outputDir: st.studioDir
      })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 工作室模式的阶段快照（只读）：阶段、下一道闸门、阻塞项、产物清单。
   * 阶段由磁盘推导，`project.json` 里没有 stage 字段；UI 4s 轮询这里。
   */
  api.register('GET', '/studio/stage', (_req, res) => {
    try {
      if (!ctx.stage) {
        writeJson(res, 503, { error: '阶段服务没接线（这个宿主没有工作室模式）' })
        return
      }
      writeJson(res, 200, ctx.stage.snapshot(projectDirOrThrow()))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 打开工作室模式 = 正式进流程（落一份空 gates.json；幂等，已进流程的工程无副作用） */
  api.register('POST', '/studio/stage/engage', (_req, res) => {
    try {
      if (!ctx.stage) {
        writeJson(res, 503, { error: '阶段服务没接线（这个宿主没有工作室模式）' })
        return
      }
      writeJson(res, 200, ctx.stage.engage(projectDirOrThrow()))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 人点闸门：认可 / 选风格帧 / 可以出片 / 验收；撤销也走这里（ok:false） */
  api.register('POST', '/studio/gate', async (req, res) => {
    try {
      if (!ctx.stage) {
        writeJson(res, 503, { error: '阶段服务没接线（这个宿主没有工作室模式）' })
        return
      }
      const body = gateBodySchema.parse(await readJsonBody(req))
      const dir = projectDirOrThrow()
      const snap = ctx.stage.setGate(dir, body)
      writeJson(res, 200, snap)
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 阶段超时三选一：继续（重新计时）/ 降档（本工程改省档并重新计时）/ 停（保持暂停）。
   * 选择落 gates.json 的 controls，AI 下一回合从阶段上下文里看到。
   */
  api.register('POST', '/studio/stage/pause', async (req, res) => {
    try {
      if (!ctx.stage) {
        writeJson(res, 503, { error: '阶段服务没接线（这个宿主没有工作室模式）' })
        return
      }
      const body = pauseBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, ctx.stage.setPause(projectDirOrThrow(), body.action))
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 风格方向帧（S2）：人先看三张，再选 1–2 张（两张 = 主风格 + 按镜头混用）。
   * 复用 `render.mjs --directions`，页面按 `?dir=<name>` 换方向；输出只在 `studio/qa/styleframes/`。
   */
  api.register('POST', '/studio/stage/styleframes', async (req, res) => {
    try {
      if (!ctx.stage) {
        writeJson(res, 503, { error: '阶段服务没接线（这个宿主没有工作室模式）' })
        return
      }
      const body = directionsBodySchema.parse(await readJsonBody(req))
      const dir = projectDirOrThrow()
      const snap = ctx.stage.snapshot(dir)
      const names = body.names ?? ['a', 'b', 'c']
      const mid = snap.totalSec > 0 ? Math.round((snap.totalSec / 2) * 100) / 100 : 0
      const at = body.at ?? [mid]
      studio.renderDirections({ names, atSec: at, source: 'ui', dir })
      const r = await studio.waitForResult()
      const after = ctx.stage.snapshot(dir)
      writeJson(res, 200, {
        ok: r.ok && !r.error,
        error: r.error ?? null,
        sheet: STAGEFRAMES_SHEET,
        frames: after.styleframes
      })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/studio/stage/styleframes', (_req, res) => {
    try {
      if (!ctx.stage) {
        writeJson(res, 503, { error: '阶段服务没接线（这个宿主没有工作室模式）' })
        return
      }
      const snap = ctx.stage.snapshot(projectDirOrThrow())
      writeJson(res, 200, { sheet: snap.styleframeSheet, frames: snap.styleframes })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 只读时间轴（界面回归）：把技能工程 `studio/timeline.js` 的字面量解析成镜头/旁白/音效区间。
   * 路径只取自 StudioService.status().studioDir（已过 isWithinProject 围栏），不收 query 拼路径；
   * 只做正则文本解析，绝不 import / eval 画面源码（P0 红线）。
   */
  api.register('GET', '/studio/outline', (_req, res) => {
    try {
      const st = studio.status()
      if (!st.studioDir) {
        writeJson(res, 200, emptyOutline('还没初始化技能工程：对 AI 说一句让它建工程'))
        return
      }
      const file = join(st.studioDir, 'timeline.js')
      if (!existsSync(file)) {
        writeJson(
          res,
          200,
          emptyOutline('技能工程里还没有 timeline.js：对 AI 说一句让它写画面结构')
        )
        return
      }
      // UI 每 4s 轮询这里：顺手惰性挂 studio watcher，旁路写入的源码也能触发预览重载
      if (st.projectDir) studio.syncStudioWatch(st.projectDir, st.studioDir)
      // BGM 轨写在 score.mjs 里：与 timeline.js 一样只读文本、只静态求值，绝不 import 画面/音频源码
      const scoreFile = join(st.studioDir, 'score.mjs')
      const scoreText = existsSync(scoreFile) ? readFileSync(scoreFile, 'utf8') : ''
      const parsed = parseTimelineSource(readFileSync(file, 'utf8'), scoreText)
      writeJson(
        res,
        200,
        studioOutlineSchema.parse({ ...parsed, hasDeliverable: Boolean(st.deliverable?.mp4) })
      )
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 焦点快照（指哪打哪）：用户暂停在某一帧说「这个画面要换」，内外 AI 都从这一个槽读位置。
   * 槽在主进程内存里、不落盘；dir 由服务端取当前工程，外部调用不能自报归属。
   * 帧随 POST 一起上来（JPEG dataURL），GET 时按二进制吐回给 MCP 的图片内容。
   */
  api.register('POST', '/studio/focus', async (req, res) => {
    try {
      const st = studio.status()
      const focus = setFocus(await readJsonBody(req), st.projectDir ?? null, st.studioDir ?? null)
      writeJson(res, 200, { focus })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/studio/focus', (_req, res) => {
    try {
      const dir = studio.status().projectDir ?? null
      writeJson(res, 200, focusGetSchema.parse({ dir, focus: getFocus(dir) }))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('DELETE', '/studio/focus', (_req, res) => {
    clearFocus()
    writeJson(res, 200, { ok: true })
  })

  api.register('GET', '/studio/focus/frame', (_req, res) => {
    const buf = getFocusFrame(studio.status().projectDir ?? null)
    if (!buf) {
      writeJson(res, 404, { error: '当前没有可看的焦点画面：先在编辑器里暂停到某一帧' })
      return
    }
    res.writeHead(200, {
      'content-type': 'image/jpeg',
      'content-length': buf.length,
      'cache-control': 'no-store'
    })
    res.end(buf)
  })

  /**
   * 封面现状（只读）：COVER 文案 + 登记过的图 + 用户刚打的标记 + 出图失败原因 + 历史版本。
   * 内外 AI 想改封面文案前先读它——封面文字跟片子里的旁白没有任何同步关系，凭记忆改必错。
   */
  api.register('GET', '/studio/cover', (_req, res) => {
    try {
      const dir = studio.status().projectDir ?? null
      if (!dir) {
        writeJson(res, 200, {
          ok: true,
          cover: null,
          rendered: null,
          marks: [],
          hasPage: false,
          error: null,
          history: []
        })
        return
      }
      const info = studio.coverInfo({ dir })
      const focus = getFocus(dir)
      writeJson(res, 200, {
        ok: true,
        cover: info.copy,
        hasPage: info.hasPage,
        rendered: info.png ? { path: info.relative, bytes: statSync(info.png).size } : null,
        // 标记只在「用户此刻停在封面态」时才算这一轮的指代物
        marks: focus?.surface === 'cover' ? focus.marks : [],
        // 上次自动出图为什么没成；成功后自动清空
        error: studio.coverErrorAt(dir),
        // 历史版本（新→旧）：restore_cover 的 index 就是这里的下标
        history: studio.coverHistory({ dir })
      })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 封面画面（图片字节）：用户停在封面态时给**带标记圈的那张**，否则给登记过的 PNG。
   * 两条路都以 MIME 如实回：焦点槽统一 JPEG，出图产物是 PNG——别拿一个错 MIME 糊过去。
   */
  api.register('GET', '/studio/cover/frame', (_req, res) => {
    try {
      const dir = studio.status().projectDir ?? null
      const focus = dir ? getFocus(dir) : null
      const live = focus?.surface === 'cover' && dir ? getFocusFrame(dir) : null
      if (live) {
        res.writeHead(200, {
          'content-type': 'image/jpeg',
          'content-length': live.length,
          'cache-control': 'no-store'
        })
        res.end(live)
        return
      }
      const png = dir ? studio.coverInfo({ dir }).png : null
      if (!png) {
        writeJson(res, 404, {
          error: '还没有可看的封面：用户没停在封面态，这个工程也还没出过封面图'
        })
        return
      }
      const buf = readFileSync(png)
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': buf.length,
        'cache-control': 'no-store'
      })
      res.end(buf)
    } catch (e) {
      fail(res, e)
    }
  })

  /** 成片 / 验收拼图：只认 project.json 的 deliverable 字段，Range 流同 /media/file */
  const deliverableFile = (req: IncomingMessage, res: ServerResponse): void => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const kind = q.get('kind') === 'poster' ? 'poster' : 'mp4'
      const file = studio.deliverableFile(kind)
      if (!file) {
        writeJson(res, 404, { error: kind === 'poster' ? '还没有验收拼图' : '还没有成片：先出片' })
        return
      }
      serveFileWithRange(res, file, req.headers.range)
    } catch (e) {
      fail(res, e)
    }
  }
  api.register('GET', '/studio/file', deliverableFile)
  api.register('HEAD', '/studio/file', deliverableFile)

  /**
   * 会话区图片（P0-E）：只读技能工程内的白名单图片，让审稿拼图 / 框景能在对话里直接看到。
   * 路由名 /studio/image 是通用只读图片流（风格帧 / 拼图 / 封面），与出片动作分开。
   * query 里的相对路径先过形态检查（不许 .. / 绝对路径 / 反斜杠），再过 studioDir 前缀与
   * isWithinProject 双围栏；不收 svg（可内联脚本）与其它二进制。响应沿用 serveFileWithRange 的 no-store。
   */
  const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
  api.register('GET', '/studio/image', (req, res) => {
    try {
      const rel = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('path') ?? ''
      const st = studio.status()
      if (!st.studioDir || !st.projectDir) {
        writeJson(res, 404, { error: '还没打开技能工程，没有可看的图片' })
        return
      }
      if (!safeAssetPath(rel)) {
        writeJson(res, 400, { error: '图片路径不合法（只收技能工程内的相对路径）' })
        return
      }
      const abs = resolve(st.studioDir, rel)
      if (!abs.startsWith(resolve(st.studioDir) + sep) || !isWithinProject(st.projectDir, abs)) {
        writeJson(res, 403, { error: '这张图不在技能工程目录内' })
        return
      }
      if (
        !ASSET_EXT.has(extname(abs).toLowerCase()) ||
        !existsSync(abs) ||
        !statSync(abs).isFile()
      ) {
        writeJson(res, 404, { error: '没有这张图（只收 png/jpg/jpeg/webp/gif）' })
        return
      }
      serveFileWithRange(res, abs, req.headers.range)
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 技能工程源码读（M21）：`read_studio_file` 的 HTTP 面。
   * 名单制 + 角色写域全在 skills/studio-files.ts（围栏由 agent-rules 展开），这里不判卷：
   * 外部 AI 走的那一档等价于「总编」——两域都能读，写才分域（见下一条）。
   * 内容是**不透明文本**：主进程只搬运，不 import / 不 eval 画面代码（P0 红线）。
   */
  api.register('GET', '/studio/source', (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const dir = projectDirOrThrow()
      const problem = agentRulesProblem()
      if (problem) {
        writeJson(res, 400, { error: `源码读通道关闭：${problem}` })
        return
      }
      const fromLine = q.get('fromLine')
      const maxLines = q.get('maxLines')
      const r = studio.readStudioSourceAt(dir, q.get('file') ?? '', studioFenceFor(undefined), {
        ...(fromLine ? { fromLine: Number(fromLine) } : {}),
        ...(maxLines ? { maxLines: Number(maxLines) } : {})
      })
      // head 与内部 AI 那条工具是同一句话（shared/studio-source.ts）：两边的模型都得先知道
      // 「看到了第几行、还剩多少」，否则拿半截去整份覆盖就把代码写丢了
      writeJson(res, 200, { ...r, head: studioSourceHead(r) })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 技能工程源码写（M21）：`write_studio_file` 的 HTTP 面。**整份覆盖**，不是补丁
   * （diff 语义要解析画面代码，围栏不接这个活）。写域按「总编」展开 = 两域全；
   * 要按角色收窄的只有内部 AI 的子循环，MCP 这一档没有角色概念。
   */
  api.register('POST', '/studio/source', async (req, res) => {
    try {
      const body = sourceWriteBodySchema.parse(await readJsonBody(req))
      const dir = projectDirOrThrow()
      const problem = agentRulesProblem()
      if (problem) {
        writeJson(res, 400, { error: `源码写通道关闭：${problem}` })
        return
      }
      const w = studio.writeStudioSourceAt(dir, {
        file: body.file,
        text: body.text,
        fence: studioFenceFor(undefined),
        source: body.source ?? 'agent',
        ...(body.part ? { part: body.part } : {})
      })
      writeJson(res, 200, w)
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 出片动作的**阻塞**档（M21）：`scaffold_project` / `run_build` / `run_verify` /
   * `render_preview` / `run_long_film` 五条工具共用的 HTTP 面。
   *
   * 为什么缺省阻塞：内部 AI 工具与 MCP 宿主大多按「一次调用等到终态」设计，没有 SSE 消费方；
   * `server.requestTimeout = 0` 已经为分钟级同步 POST 放开。唯一的例外是 `build + wait:false`：
   * 宿主调用超时打不过分钟级渲染时，发起即回 jobId，再轮询 /studio/status。
   *
   * 业务判定用 `ok` 字段而不是 4xx：出片没过 qa 是一次**结果**，不是请求错误——
   * 4xx 会把 digest（qa 明细、日志尾段）丢掉，模型就没法自己修。
   */
  api.register('POST', '/studio/run', async (req, res) => {
    try {
      const body = runBodySchema.parse(await readJsonBody(req))
      const dir = projectDirOrThrow()
      if (body.action === 'long') {
        const r = await runLongFilm(studio, {
          dir,
          ...(body.chapters ? { spec: body.chapters } : {}),
          ...(body.audio ? { audio: body.audio } : {}),
          ...(body.retries === undefined ? {} : { retries: body.retries })
        })
        writeJson(res, 200, { action: 'long', ...r })
        return
      }
      if (body.action === 'scaffold') {
        studio.scaffold({ audio: body.audio, source: body.source ?? 'agent', dir })
        const r = await studio.waitForResult()
        writeJson(res, 200, {
          ok: r.ok,
          action: 'scaffold',
          digest: buildDigest(r),
          error: r.error ?? null
        })
        return
      }
      if (body.action === 'build') {
        const jobId = studio.build({ spec: body.buildSpec, source: body.source ?? 'agent', dir })
        // wait:false 给 MCP 的 run_build 用：发起即回，轮询走 /studio/status（jobId/state/digest 都在）
        if (body.wait === false) {
          writeJson(res, 200, {
            ok: true,
            action: 'build',
            jobId,
            state: 'running',
            note: '构建已在后台进行：用 get_status 轮询 build.state 到 done/failed，digest 在 result.qa 里'
          })
          return
        }
        const r = await studio.waitForResult()
        writeJson(res, 200, {
          ok: r.ok,
          action: 'build',
          digest: buildDigest(r),
          error: r.error ?? null
        })
        return
      }
      if (body.action === 'verify') {
        studio.verify({ source: body.source ?? 'agent', dir })
        const r = await studio.waitForResult()
        writeJson(res, 200, {
          ok: r.ok,
          action: 'verify',
          digest: buildDigest(r),
          error: r.error ?? null
        })
        return
      }
      // preview：小样只落 studio/preview/，runner 有一条「输出必须在 preview/ 下」的闸
      if (body.durationSec === undefined || body.startSec === undefined) {
        writeJson(res, 400, { error: 'preview 要给 startSec 与 durationSec（0.5–15 秒）' })
        return
      }
      studio.renderPreview({
        startSec: body.startSec,
        durationSec: body.durationSec,
        fps: body.fps,
        source: body.source ?? 'agent',
        dir
      })
      const r = await studio.waitForResult()
      writeJson(res, 200, {
        ok: r.ok,
        action: 'preview',
        startSec: body.startSec,
        durationSec: body.durationSec,
        dir: 'studio/preview/',
        deliverable: (r as { deliverable?: unknown }).deliverable ?? null,
        error: r.error ?? null
      })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 封面出图（2026-11-12）：`studio/cover.html` 渲一张 PNG，登记 `project.json.cover`。
   *
   * 为什么要独立一条路由而不是塞进 /studio/run 的 action：
   * 封面的语义与出片链正交——没有时间轴、不跑 qa、不碰 deliverable。合并进去会让
   * 「出片」这个词同时指两件事，之后所有判断（能不能出片、算不算验收）都要加例外。
   *
   * 阻塞语义与 /studio/run 一致：封面通常 1 到 3 秒出图，MCP 宿主一次请求就能拿到终态。
   * 失败照旧用 ok 字段表达（页面报错、截图失败、文件没落地），不掀 4xx 把原因吞掉。
   */
  api.register('POST', '/studio/cover', async (req, res) => {
    try {
      const raw = await readJsonBody(req).catch(() => ({}))
      /**
       * **画幅永远跟工程走**（`project.json.size`），这里不收 size。
       * 封面页与片子共用一套舞台坐标（U = min(W,H)/1080），在这里允许换比例就等于
       * 让「封面」和「成片」变成两个画幅，之后每一句「这里放大一点」都要先问「哪个画幅」。
       * 传上来的 size 一律忽略而不报错——旧调用不该因为字段多余就断。
       *
       * `restore` 是另一件事：把历史里第 N 版 PNG 换回来（0 = 上一版），不重新渲染、
       * 不碰 cover.js。AI 把封面改崩、用户说「退回上一版」时走这条，比重新写一遍源码可靠。
       */
      const body = z
        .object({
          source: sourceSchema.optional(),
          restore: z.number().int().min(0).max(4).optional()
        })
        .parse(raw)
      const dir = projectDirOrThrow()
      if (body.restore !== undefined) {
        const done = studio.restoreCover(body.restore, {
          dir,
          ...(body.source ? { source: body.source } : {})
        })
        writeJson(res, 200, {
          ok: true,
          action: 'cover-restore',
          stamp: fileStamp(studio.deliverableFile('cover')),
          relative: done.relative,
          restored: done.file,
          digest: null,
          error: null
        })
        return
      }
      studio.renderCover({ source: body.source ?? 'agent', dir })
      const r = await studio.waitForResult()
      const cover = studio.deliverableFile('cover')
      writeJson(res, 200, {
        ok: r.ok,
        action: 'cover',
        /** 封面指纹：前端拿它给封面 URL 拼 ?v=，null 表示这次没成 */
        stamp: fileStamp(cover),
        relative: cover ? 'studio/cover/cover.png' : null,
        digest: buildDigest(r),
        error: r.error ?? null
      })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 审核报告摘要 / 审片材料清单（M21）：`read_qa` 与 `render_strip` 的 HTTP 面。
   * 只读，且只给导出材料（画面源码一个字都不给）——这是审核角色的证据边界。
   */
  api.register('GET', '/studio/review-digest', (_req, res) => {
    try {
      if (!ctx.review) {
        writeJson(res, 400, { error: '审核服务没接线（这个实例读不到审核报告）' })
        return
      }
      const dir = studio.status().projectDir
      writeJson(res, 200, reviewDigest(ctx.review.overview(dir ?? ''), dir))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/studio/review-materials', (_req, res) => {
    try {
      if (!ctx.review) {
        writeJson(res, 400, { error: '审核服务没接线（这个实例读不到导出材料）' })
        return
      }
      const dir = projectDirOrThrow()
      const m = ctx.review.materials(dir)
      const items = [
        { kind: 'sheet', rel: m.sheet, url: '/studio/review-file?kind=sheet' },
        { kind: 'phone', rel: m.phone, url: '/studio/review-file?kind=phone' },
        { kind: 'text', rel: m.textJson, url: '/studio/review-file?kind=text' },
        { kind: 'wave', rel: m.audioWave, url: '/studio/review-file?kind=wave' },
        { kind: 'spectrum', rel: null, url: '/studio/review-file?kind=spectrum' }
      ].map((it) => ({ ...it, present: it.rel !== null }))
      writeJson(res, 200, {
        note: '只看导出材料，不给画面源码；拼图与文字框景图对着 read_qa 的结论看。',
        items,
        textFrames: m.textFrames.map((rel, index) => ({
          index,
          rel,
          url: `/studio/review-file?kind=textframe&index=${index}`
        })),
        readcheck: m.readcheck,
        extra: m.extra,
        missing: m.missing
      })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 自合成音频（M21）：`synth_bgm` / `synth_sfx` 的 HTTP 面。
   * 合成引擎与落盘在 audio/produce.ts（与内部工具同一份实现）：文件名规则、默认小节数、
   * `studioRef` 的算法只有一处，免得内外部各生成一堆叫法不同的文件。
   */
  api.register('POST', '/studio/audio/synth', async (req, res) => {
    try {
      const raw = (await readJsonBody(req)) as Record<string, unknown>
      // 判别键用 action 而不是 kind：音效自己的参数里就有一个 kind（whoosh / tick / impact…）
      const action = raw.action
      const rest: Record<string, unknown> = { ...raw }
      delete rest.action
      if (!ctx.projects) {
        writeJson(res, 400, { error: '工程服务没接线（这个实例合成不了音频）' })
        return
      }
      const dir = projectDirOrThrow()
      const produceCtx = { projects: ctx.projects, dir, studioDir: studio.studioDirAt(dir) }
      if (action === 'sfx') {
        const a = synthSfxArgsSchema.parse(rest)
        const r = await produceSfx(produceCtx, a)
        if (!r.ok) {
          writeJson(res, 400, { error: r.error })
          return
        }
        writeJson(res, 200, r)
        return
      }
      if (action === 'bgm') {
        const a = synthBgmArgsSchema.parse(rest)
        const r = await produceBgm(produceCtx, a)
        if (!r.ok) {
          writeJson(res, 400, { error: r.error })
          return
        }
        writeJson(res, 200, r)
        return
      }
      writeJson(res, 400, { error: "action 只能是 'bgm' 或 'sfx'" })
    } catch (e) {
      fail(res, e)
    }
  })

  // VO 草稿（只读）：audio/ 口播产物 → 顺序排布的 VO 字面量草稿；落盘仍走 write_studio_file
  api.register('POST', '/studio/audio/vo-draft', async (req, res) => {
    try {
      if (!ctx.projects) {
        writeJson(res, 400, { error: '工程服务没接线（这个实例出不了草稿）' })
        return
      }
      const dir = projectDirOrThrow()
      const a = voDraftArgsSchema.parse(await readJsonBody(req))
      const draft = draftVo(ctx.projects.listAudioAt(dir), a, studio.studioDirAt(dir))
      writeJson(res, 200, draft)
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 预览静态托管（P1-F）：把技能工程 `studio/` 原样只读发给监视器里的 iframe。
   *
   * - **必须走 http 而不是 file://**：技能工程的 index.html 用 ES module，file 协议下会被 CORS 挡；
   *   Chromium 也不给 file 页面开 module（`--allow-file-access-from-files` 不在我们的启动参数里）。
   * - 只读、只认 studio/ 内的相对路径：与 /studio/image 同一套形态闸（`safeAssetPath`）+ studioDir
   *   前缀 + isWithinProject 双围栏，挡 `..`、绝对路径与反斜杠。
   * - 后缀白名单只放网页与媒体；`.sh` / `.ts` / 无后缀一律 404——这个入口不发源码与脚本。
   * - `index.html` 带 `host=takeone` 时注入预览桥（preview-bridge.ts），父窗口才能 seek 与收播放头；
   *   不带这个参数原样返回，方便人直接用浏览器看真实页面。
   * - 一律 `no-store`：AI 刚写的画面代码要立刻可见，缓存只会让人看到上一版。
   */
  const PREVIEW_EXT = new Set([
    '.html',
    '.htm',
    '.js',
    '.mjs',
    '.css',
    '.json',
    '.png',
    '.jpg',
    '.jpeg',
    '.webp',
    '.gif',
    '.svg',
    '.wav',
    '.mp3',
    '.m4a',
    '.mp4',
    '.webm',
    '.woff',
    '.woff2',
    '.ttf',
    '.otf',
    '.txt'
  ])
  const PREVIEW_MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf'
  }
  const PREVIEW_PREFIX = '/studio/preview/'
  /** 预览里技法库本体的两种位置：主链 `kit.js`，或某个章工程下的 `long/chapters/<id>/kit.js` */
  const KIT_REF = /^(?:kit\.js|long\/chapters\/[a-z0-9][a-z0-9-]{0,63}\/kit\.js)$/
  /** 前缀静态托管：preview → studioDir；media / audio → 工程素材目录。
   *  页面（studio 内）用 ../media/…、../audio/… 引用工程素材，URL 规范化后落在
   *  /studio/media/、/studio/audio/ 两个前缀上——不挂载它们，画面里所有图都是占位色块。 */
  const staticAt =
    (prefix: string, baseDir: () => string | null) =>
    (req: IncomingMessage, res: ServerResponse): void => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        // URL.pathname 保留百分号编码：浏览器把中文文件名（如「哭穷的表情包.jpg」）编成
        // %E5%93%AD…，直接拿去 fs 查就 404——成片渲染走技能自己的静态服务会解码，
        // 于是「成片里有、工作台监视器里没有」。这里先解码，下面的 safeAssetPath / 围栏照旧守。
        let rel = url.pathname.slice(prefix.length)
        try {
          rel = decodeURIComponent(rel)
        } catch {
          writeJson(res, 404, { error: '文件路径编码不合法' })
          return
        }
        const st = studio.status()
        const dir = baseDir()
        if (!dir || !st.projectDir) {
          writeJson(res, 404, { error: '还没生成技能工程，没有可预览的页面' })
          return
        }
        if (!safeAssetPath(rel) || !PREVIEW_EXT.has(extname(rel).toLowerCase())) {
          writeJson(res, 404, { error: '预览只发技能工程内的网页与媒体文件' })
          return
        }
        const abs = resolve(dir, rel)
        if (!abs.startsWith(resolve(dir) + sep) || !isWithinProject(st.projectDir, abs)) {
          writeJson(res, 403, { error: '这个文件不在允许的目录内' })
          return
        }
        /**
         * 老工程补封面页：`cover.html` / `cover.js` 是 starter 里的默认骨架，2026-11 之前
         * 建的工程没有（scaffold 只对新建工程生效）。封面 iframe 随监视器常驻挂载，
         * 缺了就是 404、封面永远画不出来。
         *
         * 补页放在「第一次来要这两个文件」这一刻：幂等、已存在绝不覆盖（用户或 AI 改过的
         * 封面比 starter 新），且比在「打开工程」「启动恢复」两处各挂一次更不容易漏
         * （复制出来的新工程、MCP 直接 open_project 都走这条路）。
         * 只认这两个文件名，其余 404 照旧——这不是把 starter 变成万能兜底。
         */
        if (!existsSync(abs) && (rel === 'cover.html' || rel === 'cover.js')) {
          try {
            studio.ensureCoverPage()
          } catch {
            // 没 scaffold / 技能根缺 starter：照旧 404，前端按「还没有封面」提示
          }
        }
        /**
         * 老工程补技法库（2026-12-12）：画面源码从 `./kit.js` 取网点 / 抖线 / 纸纹这些画法，
         * 能力上线前建的工程没有这个文件，页面一引用就是 404、整页模块加载失败。
         * 与封面同口径：只认这个名字（主链或某个章工程）、幂等、已存在绝不覆盖。
         */
        if (!existsSync(abs) && KIT_REF.test(rel)) {
          try {
            if (st.projectDir) studio.seedKit(st.projectDir, dirname(abs))
          } catch {
            // 同上：照旧 404
          }
        }
        if (!existsSync(abs) || !statSync(abs).isFile()) {
          writeJson(res, 404, { error: `没有这个文件：${rel}` })
          return
        }
        const common = {
          'cache-control': 'no-store, must-revalidate',
          'access-control-allow-origin': '*'
        }
        const ext = extname(rel).toLowerCase()
        if ((ext === '.html' || ext === '.htm') && url.searchParams.get('host') === 'takeone') {
          const out = injectPreviewBridge(readFileSync(abs, 'utf8'))
          res.writeHead(200, {
            ...common,
            'content-type': 'text/html; charset=utf-8',
            'content-length': Buffer.byteLength(out)
          })
          res.end(req.method === 'HEAD' ? undefined : out)
          return
        }
        const size = statSync(abs).size
        const contentType = PREVIEW_MIME[ext] ?? 'application/octet-stream'
        // 音视频必须支持 Range（206）：Chromium 对不可 seek 的音频流会忽略 currentTime 赋值，
        // 而 preview.js 拿 <audio> 当主时钟——seek 之后播放头会被音频拽回 0，
        // 症状就是「拖到哪、点播放都从重头开始」。给 206 + content-range，音频才能真的跳。
        const rangeHeader = req.headers.range
        if (
          (ext === '.wav' ||
            ext === '.mp3' ||
            ext === '.m4a' ||
            ext === '.mp4' ||
            ext === '.webm') &&
          typeof rangeHeader === 'string' &&
          /^bytes=\d*-\d*$/.test(rangeHeader.trim())
        ) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
          if (!m) {
            res.writeHead(416, { ...common, 'content-range': `bytes */${size}` })
            res.end()
            return
          }
          const a = m[1]
          const b = m[2]
          const start = a === '' ? Math.max(0, size - Number(b)) : Number(a)
          const end = a === '' ? size - 1 : Math.min(b === '' ? size - 1 : Number(b), size - 1)
          if (!(start <= end && start < size && Number.isFinite(start) && Number.isFinite(end))) {
            res.writeHead(416, { ...common, 'content-range': `bytes */${size}` })
            res.end()
            return
          }
          res.writeHead(206, {
            ...common,
            'content-type': contentType,
            'content-length': end - start + 1,
            'content-range': `bytes ${start}-${end}/${size}`,
            'accept-ranges': 'bytes'
          })
          if (req.method === 'HEAD') {
            res.end()
            return
          }
          // 连接断开必须销毁源流：audio/video seek 的 Range 请求在页面卸载/切换时会被
          // Chromium 中途掐断，pipe 不会自动关源头 fd——泄漏的句柄会锁死工程目录
          // （Windows 上删目录 EPERM，应用退出才释放）。project/routes.ts 的 pumpFile
          // 注释里记着同一个坑。只监听 error 不够：客户端断开不是 stream error。
          const partial = createReadStream(abs, { start, end })
          partial.on('error', () => res.destroy())
          res.on('close', () => partial.destroy())
          partial.pipe(res)
          return
        }
        res.writeHead(200, {
          ...common,
          'content-type': contentType,
          'content-length': size,
          'accept-ranges': 'bytes'
        })
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        const stream = createReadStream(abs)
        stream.on('error', () => res.destroy())
        res.on('close', () => stream.destroy())
        stream.pipe(res)
      } catch (e) {
        fail(res, e)
      }
    }
  const studioDirAt = (): string | null => studio.status().studioDir ?? null
  const projectSubAt = (sub: string): string | null => {
    const st = studio.status()
    return st.projectDir ? join(st.projectDir, sub) : null
  }
  api.registerPrefix('GET', PREVIEW_PREFIX, staticAt(PREVIEW_PREFIX, studioDirAt))
  api.registerPrefix('HEAD', PREVIEW_PREFIX, staticAt(PREVIEW_PREFIX, studioDirAt))
  for (const [prefix, sub] of [
    ['/studio/media/', 'media'],
    ['/studio/audio/', 'audio']
  ] as const) {
    api.registerPrefix(
      'GET',
      prefix,
      staticAt(prefix, () => projectSubAt(sub))
    )
    api.registerPrefix(
      'HEAD',
      prefix,
      staticAt(prefix, () => projectSubAt(sub))
    )
  }

  /** 工作区导航：open = 把主窗口切到工作台页；close = 仅清状态，没有进程可杀 */
  api.register('POST', '/studio/workspace', async (req, res) => {
    try {
      const body = workspaceBodySchema.parse(await readJsonBody(req))
      if (!ctx.workspace) {
        writeJson(res, 400, { error: '工作区不可用（需要 Electron 窗口）' })
        return
      }
      if (body.action === 'close') {
        ctx.workspace.close()
        writeJson(res, 200, ctx.workspace.status())
        return
      }
      const dir = studio.currentStudioDir()
      if (!dir) {
        writeJson(res, 400, { error: '还没生成技能工程：先初始化' })
        return
      }
      const opened = ctx.workspace.open({ studioDir: dir })
      writeJson(res, 200, { ...ctx.workspace.status(), ...opened })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/studio/workspace', (_req, res) => {
    writeJson(res, 200, ctx.workspace?.status() ?? { open: false, url: null })
  })

  // ===== P3：审片材料（只读取证；审核报告由内部 AI / MCP 读 digest） =====

  /** 审片材料：kind 白名单映射固定文件名，越界即 404；Range 流同 /media/file */
  const reviewFile = (req: IncomingMessage, res: ServerResponse): void => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const kind = q.get('kind') ?? 'sheet'
      const index = Number(q.get('index') ?? '-1')
      const dir = projectDir()
      const file = ctx.review && dir ? ctx.review.reviewFile(kind, dir, index) : null
      if (!file) {
        writeJson(res, 404, {
          error: `没有这份审片材料（kind=${kind}）；可选 ${REVIEW_FILE_KINDS.join('/')}/textframe`
        })
        return
      }
      serveFileWithRange(res, file, req.headers.range)
    } catch (e) {
      fail(res, e)
    }
  }
  api.register('GET', '/studio/review-file', reviewFile)
  api.register('HEAD', '/studio/review-file', reviewFile)
}
