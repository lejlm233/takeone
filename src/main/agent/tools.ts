/**
 * 内部 AI 的工具面工厂：每条工具都是既有服务方法的一次进程内转发。
 *
 * 三条纪律：
 * 1. 只吃 `ctx.dir`（run 绑定的工程目录），永不读 ProjectService 的 current——这是防串工程的地基；
 *    dir 为 null（首页讨论态）时，需要工程的工具压根不进工具表，结构上就不存在写路径。
 * 2. 不新增业务规则：素材怎么导入、账本怎么记，全在 store / voice 那条既有链上。
 * 3. 失败如实回 `isError`，点名原因让模型自己修，不在这里替它猜（与 mcp/index.ts 同口径）。
 *
 * 2026-11-04：doc 写通道（patch_doc / add_narration / get_doc / solve_timeline）与旧出片
 * （render_video / get_render_status）随 Remotion 管线删除。出片工具挂在 gated 轨：
 * gated = 总编专属，角色子循环拿不到；其中只有 run_build / run_long_film 每次要用户点头。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { z } from 'zod'
import {
  INSPIRATION_TOOL_NAMES,
  agentRoleCard,
  agentToolSpec,
  createInspirationArgsSchema,
  deleteInspirationArgsSchema,
  listInspirationsArgsSchema,
  readInspirationArgsSchema,
  updateInspirationArgsSchema,
  getUiContextArgsSchema,
  listProjectsArgsSchema,
  navigateArgsSchema,
  assistantCreateProjectArgsSchema,
  openProjectArgsSchema,
  closeProjectArgsSchema,
  handoffToProjectArgsSchema,
  directProjectAgentArgsSchema,
  ASSISTANT_TOOL_NAMES,
  delegateArgsSchema,
  detectBpmArgsSchema,
  handoffBriefSchema,
  importMediaArgsSchema,
  locateMediaArgsSchema,
  annotateAssetArgsSchema,
  journalArgsSchema,
  openWorkspaceArgsSchema,
  probeAudioArgsSchema,
  readRefArgsSchema,
  voDraftArgsSchema,
  readQaArgsSchema,
  readStudioFileArgsSchema,
  renderPreviewArgsSchema,
  renderStripArgsSchema,
  runBuildArgsSchema,
  runLongFilmArgsSchema,
  runVerifyArgsSchema,
  scaffoldProjectArgsSchema,
  seeFrameArgsSchema,
  startStudioArgsSchema,
  synthBgmArgsSchema,
  synthSfxArgsSchema,
  ttsSynthesizeArgsSchema,
  writeStudioFileArgsSchema,
  type AgentSubRole,
  type AgentToolSpec,
  type HandoffBrief
} from '../../shared/agent-contract.ts'
import { installedCardExtensions } from '../extensions.ts'
import { readRefFile } from './refs.ts'
import { buildDigest } from '../../shared/skill-digest.ts'
import { studioSourceHead } from '../../shared/studio-source.ts'
import { parseCoverSource } from '../../shared/studio-outline.ts'
import { formatFocusNote } from '../../shared/focus.ts'
import { getFocus, getFocusFrame } from '../studio/focus.ts'
import { produceBgm, produceSfx, type AudioProduceCtx } from '../audio/produce.ts'
import { measureAudioShape } from '../audio/analysis.ts'
import { draftVo } from '../audio/vo-draft.ts'
import { measureBpmAt } from '../project/inspect.ts'
import { synthesizeIntoProject } from '../project/voice.ts'
import type { ProjectService } from '../project/store.ts'
import { agentRulesProblem, studioDomainOf, studioFenceFor } from '../agent-rules.ts'
import { rootRefPrefixFor } from '../skills/studio-files.ts'
import { runLongFilm } from '../skills/long-run.ts'
import { runPreflight } from '../skills/preflight.ts'
import { effectiveSize, isFilmSize } from '../../shared/project-schema.ts'
import { FILM_FORMAT_IDS } from '../../shared/film-format.ts'
import { formatUiContext, type UiContext } from '../../shared/ui-context.ts'
import type { AssistantAppControl, ProjectAgentControl } from './service.ts'
import {
  applyInspirationWrite,
  formatInspirationItem,
  formatInspirationList
} from '../../shared/inspirations.ts'
import { InspirationStore } from '../inspiration/store.ts'
import { styleChoices, styleSlugProblem } from '../inspiration/style-guard.ts'
import type { TtsSettings } from '../../shared/settings-schema.ts'
import type { AgentTool, AgentToolResult } from './pi.ts'
import type { StudioService } from '../skills/project.ts'
import type { WorkspaceApi } from '../skills/build-routes.ts'
import type { ReviewService } from '../skills/verify.ts'
import type { StageService } from '../skills/stage.ts'
import { reviewDigest } from '../skills/verify.ts'

/** 回给模型的文本上限：清单能到几万字，超这个量截断并点名截了多少 */
const MAX_TOOL_TEXT = 16_000

export interface AgentToolCtx {
  /** run 绑定的工程目录；null = 无工程（讨论态 / 灵感会话） */
  dir: string | null
  /** 有值 = 灵感库弹窗的专属会话：只挂灵感五条工具，与主页 / 编辑器会话完全分开 */
  inspirationId?: string | null
  /** 有值 = 全局鹿溪助手：挂应用控制面 + 灵感五条，可跨工程调度 */
  assistant?: boolean
  /** 助手的应用控制面（切页、建开退工程） */
  appControl?: AssistantAppControl
  /** 助手与工程会话的桥（投交接卡、下指令） */
  projectAgent?: ProjectAgentControl
  /** 助手专用：读渲染层上报的界面快照 */
  getUiContext?: () => UiContext | null
  /** 本轮用户诉求：create_project 自动投交接卡时作为默认目标 */
  runPrompt?: string
  projects: ProjectService
  getTts: () => TtsSettings
  userDataDir: string
  /** 包内路径（app.getAppPath()）：内置风格图鉴的 read_ref 白名单根；测试桩可不传 */
  appPath?: string
  /**
   * 端点能收图（视觉模型）才 true：决定 see_frame 是否注册。
   * 模型面的 'image' 输入声明在 pi.ts 那头——两处由同一个 settings 开关驱动。
   */
  vision?: boolean
  /** S0 的交接出口：propose_brief 把任务书交给会话状态机存着（不写盘、不建工程） */
  onBrief?: (brief: HandoffBrief) => void
  /**
   * 有值 = 这是某个角色的一次性子循环：工具面换成卡片白名单（无 delegate），跑完即散。
   * 总编循环不带这个字段。
   */
  subRole?: AgentSubRole
  /** 总编循环才有：把一次任务交给角色子循环（同步等结果，见 service.ts 的 runDelegate） */
  delegate?: (role: AgentSubRole, task: string, callId: string) => Promise<DelegateOutcome>
  /** P2 出片服务：只有总编循环（绑工程）会带；子循环与单测桩结构性拿不到 gated 工具 */
  studio?: StudioService
  /** 工作区子视图：同样是总编循环专属的窗口能力 */
  workspace?: WorkspaceApi
  /** P3 审核报告：总编与审核子循环都要（只读，审核子循环没有写工具） */
  review?: ReviewService
  /** 工作室模式：run_build 要过 G3（未激活的工程 buildGateProblem 回 null） */
  stage?: StageService
}

/** 一次转交的结果：文本要么是意见 JSON 要么是汇报，ok=false 时是子循环没能交回东西的原因 */
export interface DelegateOutcome {
  ok: boolean
  text: string
}

function clip(text: string): string {
  return (
    text.slice(0, MAX_TOOL_TEXT) +
    (text.length > MAX_TOOL_TEXT ? `…（截断 ${text.length - MAX_TOOL_TEXT} 字）` : '')
  )
}

function ok(data: unknown, text?: string): AgentToolResult<undefined> {
  const json = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  return {
    content: [{ type: 'text', text: clip(text ? `${text}\n${json}` : json) }],
    details: undefined
  }
}

function err(message: string, data?: unknown): AgentToolResult<undefined> {
  return {
    content: [
      { type: 'text', text: clip(data ? `${message}\n${JSON.stringify(data, null, 2)}` : message) }
    ],
    details: undefined,
    isError: true
  }
}

/**
 * 出片结果减量：实现在 `shared/skill-digest.ts`（MCP 桥的阻塞出片路由共用同一份口径）。
 * 这里转出是因为测试与旧调用点按这个名字取。
 */
export { buildDigest }

/** 工具名 → 契约里的描述符（名字、标签、说明单源在 shared/agent-contract.ts） */
function spec(name: string): AgentToolSpec {
  const s = agentToolSpec(name)
  if (!s) throw new Error(`工具 ${name} 不在 agent 契约里`)
  return s
}

/** 工程态工具的目录守卫：S0（dir=null）压根不会被注册到这些工具，这里只是二次确认 */
function needDir(dir: string | null): string | { error: string } {
  return dir ?? { error: '本会话没绑工程：工程读写工具不可用（首页态只谈方案，不动盘）' }
}

/** 参数用 zod 复核一遍（pi 只校验 JSON Schema 形状，边界值与业务上限在这里挡） */
function parseArgs<T>(schema: z.ZodType<T>, params: unknown): { data: T } | { error: string } {
  const r = schema.safeParse(params ?? {})
  return r.success
    ? { data: r.data }
    : {
        error: `参数不合契约：${r.error.issues.map((i) => `${i.path.join('.') || '(根)'} ${i.message}`).join('; ')}`
      }
}

/** 每条工具的工厂：一次 run 建一套（dir 闭包进去，跑完即散） */
export function buildAgentTools(ctx: AgentToolCtx): AgentTool[] {
  const tools: AgentTool[] = []
  const card = ctx.subRole ? agentRoleCard(ctx.subRole) : undefined
  /**
   * audio/ 与 media/ 里的文件在技能工程里怎么写：`@media/` 是应用台账的口径，score.mjs / timeline.js
   * 只认相对路径。这里给的是**主链技能工程根**那一档（../audio/…）；长片章层数不同，
   * 由写盘时的围栏按目标文件点名（skills/studio-files.ts 的 mediaRefProblem）。
   * 还没 scaffold（没有技能工程目录）就回 null：那时无所谓相对路径，别造一个假的前缀。
   */
  const studioRefOf = (dir: string, sub: 'audio' | 'media', file: string): string | null => {
    try {
      return ctx.studio?.studioDirAt(dir) ? `${rootRefPrefixFor(sub)}${file}` : null
    } catch {
      return null
    }
  }
  /** 音频产物的落盘上下文（studio/audio/produce.ts 的形状）：没 scaffold 就没有 studioDir */
  const produceCtx = (dir: string): AudioProduceCtx => ({
    projects: ctx.projects,
    dir,
    studioDir: (() => {
      try {
        return ctx.studio?.studioDirAt(dir) ?? null
      } catch {
        return null
      }
    })()
  })
  const add = (name: string, parameters: object, execute: AgentTool['execute']): void => {
    const s = spec(name)
    if (card) {
      // 角色子循环的面只有卡片白名单，而且结构上拿不到 delegate（能转交就能递归）
      if (name === 'delegate') return
      if (s.track === 'write' && !card.writes) return
      if (!card.tools.includes(name)) return
    } else if (ctx.assistant) {
      // 全局助手：不绑工程，拿得到全部「不需要工程」的工具 + 灵感五条 + 应用控制面。
      // 绑工程才有的写工具（studio/ 源码、出片、素材）结构上不给——那属于工程会话，
      // 助手通过 handoff_to_project / direct_project_agent 指挥它，不自己越域写盘。
      if (s.homeOnly) return
      if (s.needsProject && !ASSISTANT_TOOL_NAMES.has(name)) return
    } else if (ctx.inspirationId) {
      // 灵感库专属会话：只挂五条，别的工具（含出片、工程读写、任务书）结构上不存在
      if (!INSPIRATION_TOOL_NAMES.has(name)) return
    } else if (INSPIRATION_TOOL_NAMES.has(name)) {
      // 主会话（首页 S0 / 编辑器 S1）不再读写灵感库：它的活是把灵感实施成片子
      return
    } else if (ctx.dir === null ? s.needsProject : s.homeOnly) {
      // 讨论态（dir=null）按 needsProject 摘掉工程面：模型看不见工程读写工具，串工程无从谈起。
      // 工程态反过来摘掉 homeOnly——任务书是「还没建工程」这件事的产物
      return
    }
    tools.push({
      name,
      label: s.label,
      description: s.description,
      parameters: parameters as never,
      execute
    } as AgentTool)
  }

  // ===== 读轨（无工程也能用的两条） =====

  add('list_extensions', { type: 'object', properties: {} }, async () => {
    const list = await installedCardExtensions(ctx.appPath).catch((e: unknown) => {
      throw new Error(`列参考库失败：${e instanceof Error ? e.message : String(e)}`)
    })
    return ok(
      list.map((e) => ({
        id: e.id,
        name: e.name,
        note: e.note,
        filesHint: '用 read_ref 按 id + 相对路径读'
      }))
    )
  })

  add('read_ref', z.toJSONSchema(readRefArgsSchema), async (_id, params) => {
    const a = parseArgs(readRefArgsSchema, params)
    if ('error' in a) return err(a.error)
    // 白名单与截断在 agent/refs.ts（MCP 的 /extensions/ref 走同一份，别让两边各长一套围栏）
    const installed = await installedCardExtensions(ctx.appPath).catch(() => [])
    const r = readRefFile({
      installed,
      userDataDir: ctx.userDataDir,
      appPath: ctx.appPath,
      projectDir: ctx.dir,
      extension: a.data.extension,
      path: a.data.path
    })
    return r.ok ? ok(r.text) : err(r.error)
  })

  // ===== 读轨（工程态） =====

  add('list_media', { type: 'object', properties: {} }, async () => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    // 顺手补登：手工复制、ffmpeg 切出来的素材没有导入记录，这里把指纹补上，
    // 「这张图从哪来」至少还能靠指纹反查。幂等，失败不阻塞查看。
    let reconciled = 0
    try {
      reconciled = ctx.projects.reconcileAssetsAt(d).added
    } catch {
      // 台账是辅助信息，补登失败照样能列素材
    }
    const ledger = new Map(ctx.projects.listAssetsAt(d).map((a) => [a.file, a]))
    const files = ctx.projects.listMediaAt(d).map((f) => {
      const a = ledger.get(f.file)
      if (!a) return f
      return {
        ...f,
        origin: a.origin,
        originAlive: a.originAlive,
        sha1: a.sha1,
        ...(a.note ? { note: a.note } : {})
      }
    })
    return ok(
      { files, reconciled },
      '要改某个素材：先看 origin（originAlive:false 说明源文件被移走了，用 locate_media 找回来），' +
        '改原片再 import_media 覆盖同名文件；别直接改工程里的副本'
    )
  })

  add('locate_media', z.toJSONSchema(locateMediaArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(locateMediaArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      const r = ctx.projects.locateOriginAt(d, a.data.file, a.data.searchDirs)
      if (!r.origin) {
        return ok(
          r,
          r.truncated
            ? `扫描触到上限（${r.searchedFiles} 个文件）仍没找到：把 searchDirs 收窄到更具体的目录再来一次，别全盘扫`
            : `按指纹（${r.sha1}）扫了 ${r.scannedDirs} 个目录、${r.searchedFiles} 个文件都没找到。` +
                '如实告诉用户原片找不到了，别拿看起来像的文件冒充'
        )
      }
      return ok(r, `原片在这里：${r.origin}（改它就改原片，再 import_media 覆盖同名副本）`)
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e))
    }
  })

  add('annotate_asset', z.toJSONSchema(annotateAssetArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(annotateAssetArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      const entry = ctx.projects.annotateAssetAt(d, a.data.file, {
        ...(a.data.note !== undefined ? { note: a.data.note } : {}),
        ...(a.data.origin !== undefined ? { origin: a.data.origin } : {})
      })
      ctx.projects.noteAt(
        d,
        `assets ${entry.file}`,
        '（原）',
        entry.note ?? entry.origin ?? '',
        'agent'
      )
      return ok(entry, '台账已更新：下次换会话靠这条认得这个素材')
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e))
    }
  })

  // 视觉开关驱动：设置里没开就压根不注册，纯文本模型也调不着
  if (ctx.vision)
    add('see_frame', z.toJSONSchema(seeFrameArgsSchema), async (_id, params) => {
      const d = needDir(ctx.dir)
      if (typeof d === 'object') return err(d.error)
      const a = parseArgs(seeFrameArgsSchema, params)
      if ('error' in a) return err(a.error)
      let file: string
      try {
        // @media/ 引用剥掉前缀当裸文件名（resolveMediaFileAt 只认裸名、挡穿越）
        file = ctx.projects.resolveMediaFileAt(d, a.data.ref.replace(/^@media\//, ''))
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e))
      }
      const t = a.data.timeSec ?? 0
      const r = spawnSync(
        ctx.projects.binPaths().ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(t),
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
      if (r.status !== 0 || !r.stdout || r.stdout.length < 100)
        return err(
          `抽帧失败（${a.data.ref} @ ${t}s）：${(r.stderr?.toString() || '').slice(0, 300) || 'ffmpeg 没吐出画面（音频文件？秒点超过时长？）'}`
        )
      // 结果里带图块：文本说明只留给事件流/UI，图由 pi 适配层按 model.input 转给视觉模型
      return {
        content: [
          { type: 'text', text: `${a.data.ref} 的第 ${t}s 一帧（缩到 768 宽）` },
          { type: 'image', data: r.stdout.toString('base64'), mimeType: 'image/jpeg' }
        ],
        details: undefined
      } as AgentToolResult<undefined>
    })

  // 指哪打哪：内部 AI 与 MCP 的 get_focus 读的是同一个主进程焦点槽，口径不会分家
  add('get_focus', { type: 'object', properties: {} }, async () => {
    const focus = getFocus(ctx.dir)
    if (!focus)
      return err(
        '当前没有有效焦点：用户还没在编辑器里停下来过，或已切走工程 / 关掉了自动定位。' +
          '别自己猜位置，先问一句「这里」是哪一段。'
      )
    return {
      content: [
        { type: 'text', text: formatFocusNote(focus) },
        { type: 'text', text: `结构化数据：${JSON.stringify(focus)}` }
      ],
      details: undefined
    } as AgentToolResult<undefined>
  })

  // 当前焦点帧也归视觉闸：纯文本模型不该看见一条只能返回图的工具
  if (ctx.vision)
    add('see_current_frame', { type: 'object', properties: {} }, async () => {
      const frame = getFocusFrame(ctx.dir)
      if (!frame) return err('当前没有可看的焦点画面：先在编辑器里暂停到某一帧')
      return {
        content: [
          { type: 'text', text: '用户此刻停着的那一帧合成画面（512 宽），不是素材原片' },
          { type: 'image', data: frame.toString('base64'), mimeType: 'image/jpeg' }
        ],
        details: undefined
      } as AgentToolResult<undefined>
    })

  // 封面是第二份画面源码：读它的文案不必看图，但看它必须过视觉闸
  add('get_cover', { type: 'object', properties: {} }, async () => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const studioAbs = ctx.studio?.studioDirAt(d)
    if (!studioAbs)
      return err('这个工程还没有技能目录：先 scaffold_project，封面页会随骨架一起建出来')
    const coverSource = join(studioAbs, 'cover.js')
    if (!existsSync(coverSource))
      return err(
        '这个工程还没有封面页（studio/cover.js）。' +
          '正常打开工程时应用会从 starter 补一份；补不上就说明技能包缺文件，先跟用户说清楚，别自己凭空写一份。'
      )
    let copy: ReturnType<typeof parseCoverSource>
    try {
      copy = parseCoverSource(readFileSync(coverSource, 'utf8'))
    } catch {
      // 源码正在被改写时可能读到半截：这一轮就明说「读不出来」，让模型自己去 read_studio_file
      copy = null
    }
    const png = ctx.projects.coverPathAt(d)
    const focus = getFocus(ctx.dir)
    const marks = focus && focus.surface === 'cover' ? focus.marks : []
    const history = ctx.studio?.coverHistory({ dir: d }) ?? []
    const renderError = ctx.studio?.coverErrorAt(d) ?? null
    const payload = {
      file: 'studio/cover.js',
      cover: copy,
      rendered: png ? { path: relative(d, png), bytes: statSync(png).size } : null,
      focusMarks: marks,
      /** 出图失败的最近原因（成功一次就清空）：卡面没换多半是这里 */
      renderError,
      /** 历史版本（新→旧）：render_cover 的 restore 下标就是它 */
      history,
      filmSize: '跟片子走（改画幅请复制工程，别在封面里单开一个比例）'
    }
    const head = copy
      ? `封面现在是：${copy.title || '(标题空)'}` +
        `${copy.subtitle ? ` / ${copy.subtitle}` : ''}` +
        `${copy.kicker ? `（角标 ${copy.kicker}）` : ''}` +
        `${copy.foot ? `，页脚 ${copy.foot}` : ''}。`
      : '封面文件在，但 COVER 对象读不出来（可能是变量拼装或写法太自由）：要改就先 read_studio_file 打开看原文。'
    return ok(
      payload,
      `${head}` +
        `${png ? '已出过图，首页卡面用的就是它。' : '还没出过图（project.json 里没有 cover）。'}` +
        '改完 cover.js 会自动出图并同步卡面，不用手动调 render_cover。' +
        `${renderError ? `上次出图失败：${renderError}（源码修好之前卡面不会变）。` : ''}` +
        `${history.length ? `历史里有 ${history.length} 版旧封面，用户说「退回上一版」就用 render_cover 的 restore。` : ''}` +
        `${marks.length ? `用户刚在封面上标了 ${marks.length} 处，见 focusMarks。` : ''}` +
        '改封面只改 studio/cover.js，别去动 index.html / timeline.js。'
    )
  })

  if (ctx.vision)
    add('see_cover', { type: 'object', properties: {} }, async () => {
      const d = needDir(ctx.dir)
      if (typeof d === 'object') return err(d.error)
      // 优先给用户此刻正在看的那张（带标记圈）：AI 与用户看的是同一张图，才谈得上「指哪打哪」
      const focus = getFocus(ctx.dir)
      const live = focus && focus.surface === 'cover' ? getFocusFrame(ctx.dir) : null
      if (live)
        return {
          content: [
            {
              type: 'text',
              text: '用户此刻正在看的封面（带标记圈的那张，序号与 get_focus 里的标记序号一致）'
            },
            { type: 'image', data: live.toString('base64'), mimeType: 'image/jpeg' }
          ],
          details: undefined
        } as AgentToolResult<undefined>
      const png = ctx.projects.coverPathAt(d)
      if (!png)
        return err(
          '还没有可看的封面：用户没停在封面态，这个工程也还没出过封面图。' +
            '先让用户切到封面态，或改完文案后调 render_cover 出一张。'
        )
      const buf = readFileSync(png)
      if (buf.length > 6 * 1024 * 1024)
        return err(`封面图太大（${(buf.length / 1024 / 1024).toFixed(1)}MB），先让用户重新出图`)
      return {
        content: [
          {
            type: 'text',
            text: `上次出图的封面（${relative(d, png)}）：它可能比 cover.js 旧，改完源码要重新出图再看`
          },
          { type: 'image', data: buf.toString('base64'), mimeType: 'image/png' }
        ],
        details: undefined
      } as AgentToolResult<undefined>
    })

  add('preflight', { type: 'object', properties: {} }, async () => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const studioAbs = ctx.studio?.studioDirAt(d)
    if (!studioAbs) return err('这个工程还没有技能目录（先 scaffold 再体检）')
    const status = ctx.projects.status()
    const cur = status.current
    const size = cur
      ? effectiveSize({ format: cur.format, ...(cur.size ? { size: cur.size } : {}) })
      : '1920x1080'
    try {
      const report = runPreflight({
        projectDir: d,
        studioAbs,
        size,
        ffprobe: ctx.projects.binPaths().ffprobe
      })
      return ok(report, report.verdict)
    } catch (e) {
      return err(`体检自身出错（不是素材问题）：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('list_audio', { type: 'object', properties: {} }, async () => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    return ok(
      ctx.projects.listAudioAt(d).map((m) => ({
        ...m,
        studioRef: studioRefOf(d, 'audio', m.file)
      }))
    )
  })

  add('get_journal', z.toJSONSchema(journalArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(journalArgsSchema, params)
    if ('error' in a) return err(a.error)
    return ok(ctx.projects.readJournalAt(d, a.data))
  })

  add('detect_bpm', z.toJSONSchema(detectBpmArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(detectBpmArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      return ok(measureBpmAt(ctx.projects, d, a.data.name))
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e))
    }
  })

  // ===== P3 审核只读两条：审核子循环的全部证据来源，结构上没有写工具 =====

  add('read_qa', z.toJSONSchema(readQaArgsSchema), async () => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.review) return err('审核服务没接线（这个会话读不到审核报告）')
    try {
      return ok(reviewDigest(ctx.review.overview(d), d))
    } catch (e) {
      return err(`读审核报告失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('render_strip', z.toJSONSchema(renderStripArgsSchema), async () => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.review) return err('审核服务没接线（这个会话读不到导出材料）')
    try {
      const m = ctx.review.materials(d)
      const items = [
        { kind: 'sheet', rel: m.sheet, url: '/studio/review-file?kind=sheet' },
        { kind: 'phone', rel: m.phone, url: '/studio/review-file?kind=phone' },
        { kind: 'text', rel: m.textJson, url: '/studio/review-file?kind=text' },
        { kind: 'wave', rel: m.audioWave, url: '/studio/review-file?kind=wave' },
        { kind: 'spectrum', rel: null, url: '/studio/review-file?kind=spectrum' }
      ].map((it) => ({ ...it, present: it.rel !== null }))
      return ok({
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
      return err(`列审片材料失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  // ===== P6 源码读通道与音频实测（读轨两条：名单与上限都照规则表，工厂只转发不判卷） =====

  add('read_studio_file', z.toJSONSchema(readStudioFileArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(readStudioFileArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!ctx.studio) return err('技能编排层没接线（这个会话读不到技能工程）')
    const problem = agentRulesProblem()
    if (problem) return err(`源码读通道关闭：${problem}`)
    try {
      const r = ctx.studio.readStudioSourceAt(d, a.data.file, studioFenceFor(ctx.subRole), {
        ...(a.data.fromLine === undefined ? {} : { fromLine: a.data.fromLine }),
        // full=true 时把行窗拉到 schema 上限：覆盖写之前读整份，别拿默认 240 行的半截回去写。
        ...(a.data.full ? { maxLines: 4000 } : a.data.maxLines === undefined ? {} : { maxLines: a.data.maxLines })
      })
      // 头部先说清「这是第几行到第几行、还剩多少」：回文上限截断时模型至少知道自己看到了什么
      const head = studioSourceHead(r)
      return ok(
        {
          file: r.file,
          bytes: r.bytes,
          lines: r.lines,
          fromLine: r.fromLine,
          toLine: r.toLine,
          truncated: r.truncated
        },
        `${head}\n${r.text}`
      )
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e))
    }
  })

  /**
   * 音频实测：混音师的落点与增益全靠这两个数（设计值与编进 wav 的实际秒数不是一回事）。
   * 量不到回 ok:false + 原因，不抛——探针失败不该把角色的整轮设计掐断（与 measureBpmAt 同口径）。
   */
  add('probe_audio', z.toJSONSchema(probeAudioArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(probeAudioArgsSchema, params)
    if ('error' in a) return err(a.error)
    const r = measureAudioShape(ctx.projects, d, a.data.file)
    return ok(
      r,
      r.ok
        ? `实测 ${r.file}：${r.durationSec ?? '?'}s / ${r.lufs} LUFS${r.truePeakDb === undefined ? '' : ` / TP ${r.truePeakDb} dBTP`}${r.analyzedSec === undefined ? '' : `（只量了前 ${r.analyzedSec}s）`}；落点与响度按这个数给，别用设计值`
        : `量不到 ${r.file}：${r.reason}`
    )
  })

  add('vo_draft', z.toJSONSchema(voDraftArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(voDraftArgsSchema, params)
    if ('error' in a) return err(a.error)
    let studioDir: string | null
    try {
      studioDir = ctx.studio?.studioDirAt(d) ?? null
    } catch {
      studioDir = null
    }
    const draft = draftVo(ctx.projects.listAudioAt(d), a.data, studioDir)
    return ok(
      draft,
      '草稿只是起点：切点按画面节奏微调后再用 write_studio_file 写进 timeline.js 的 VO 数组；词级时间在 tts_synthesize 的应答里（本工具不落盘）'
    )
  })

  // ===== 写轨（只写 media/ 与 audio/，不碰工程元数据） =====

  add('tts_synthesize', z.toJSONSchema(ttsSynthesizeArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(ttsSynthesizeArgsSchema, params)
    if ('error' in a) return err(a.error)
    const r = await synthesizeIntoProject({
      projects: ctx.projects,
      dir: d,
      text: a.data.text,
      ...(a.data.voice !== undefined ? { voice: a.data.voice } : {}),
      ...(a.data.fileName !== undefined ? { fileName: a.data.fileName } : {}),
      getTts: ctx.getTts
    })
    ctx.projects.noteAt(
      d,
      `tts ${r.record.file}`,
      '无',
      `${r.provider} / ${r.record.durationSec ?? 0}s / ${r.audio.words?.length ?? 0} 词`,
      'agent'
    )
    return ok(
      {
        ...r.record,
        words: r.audio.words ?? [],
        provider: r.provider,
        studioRef: studioRefOf(d, 'audio', r.record.file)
      },
      `配音已落 audio/：ref 是台账口径，studioRef 才是技能工程里写的那一个；词级时间戳见 words（本段原点，秒）`
    )
  })

  /**
   * 合成配乐：引擎在主进程（audio/synth.ts），产物走 importGeneratedAudioAt 落 audio/。
   * 这条工具不碰工程元数据——曲子落盘，挂进技能工程的时间轴是编排层的事。
   */
  add('synth_bgm', z.toJSONSchema(synthBgmArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(synthBgmArgsSchema, params)
    if ('error' in a) return err(a.error)
    // 合成与落盘在 audio/produce.ts：MCP 的 /studio/audio/synth 是同一份（文件名与 studioRef 不许两边各算）
    const r = await produceBgm(produceCtx(d), a.data)
    if (!r.ok) return err(r.error)
    // `ok` 是给调用方判成败的，不进模型看到的载荷
    const data: Record<string, unknown> = { ...r }
    delete data.ok
    return ok(
      data,
      '配乐已落 audio/：拍网格用返回的 bpm 与 firstBeatSec（合成曲第一拍就在 0s，无需再 detect_bpm）；score.mjs 里写 studioRef，秒数落笔前用 probe_audio 复量'
    )
  })

  add('synth_sfx', z.toJSONSchema(synthSfxArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(synthSfxArgsSchema, params)
    if ('error' in a) return err(a.error)
    const r = await produceSfx(produceCtx(d), a.data)
    if (!r.ok) return err(r.error)
    // `ok` 是给调用方判成败的，不进模型看到的载荷
    const data: Record<string, unknown> = { ...r }
    delete data.ok
    return ok(
      data,
      `音效已落 audio/：落点由技能工程的时间轴决定，durSec 按 ${r.durationSec} 秒给（要实测就 probe_audio，score.mjs 里写 studioRef）`
    )
  })

  add('import_media', z.toJSONSchema(importMediaArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(importMediaArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!isAbsolute(a.data.path)) return err(`import_media 只收绝对路径：${a.data.path}`)
    const record = ctx.projects.importMediaAt(d, a.data.path)
    ctx.projects.noteAt(
      d,
      `media ${record.file}`,
      '无',
      record.error ? `探测失败：${record.error}` : `${record.durationSec ?? 0}s`,
      'agent'
    )
    return ok(
      { ...record, studioRef: studioRefOf(d, 'media', record.file) },
      `素材已复制进 media/：ref 是台账口径（@media/…），技能工程里写 studioRef（../media/…；长片章层数更多）`
    )
  })

  /**
   * 写技能工程源码（P6-1 通道）：能写哪几个名字由 `config/agent-rules.yaml` 按角色展开，
   * 越域在围栏里就被拒并把名单说回去。这里是**整份覆盖**，不是补丁——diff 语义要解析画面代码，围栏不接这个活。
   */
  add('write_studio_file', z.toJSONSchema(writeStudioFileArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    const a = parseArgs(writeStudioFileArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!ctx.studio) return err('技能编排层没接线（这个会话写不进技能工程）')
    const problem = agentRulesProblem()
    if (problem) return err(`源码写通道关闭：${problem}`)
    try {
      const w = ctx.studio.writeStudioSourceAt(d, {
        file: a.data.file,
        text: a.data.text,
        fence: studioFenceFor(ctx.subRole),
        source: 'agent',
        ...(a.data.part ? { part: a.data.part } : {})
      })
      const domain = studioDomainOf(ctx.subRole)
      if (!w.committed) {
        // 分段写的中间几段：盘上没动，所以别让模型以为「已经写完了」
        return ok(
          { ...w, domain: domain ?? '三域（总编：画面 / 声音 / 文档）' },
          `已暂存 ${w.file} 第 ${w.parts} 段：累计 ${w.stagedBytes}B / ${w.stagedLines} 行，盘上还没变（预览不会动）。` +
            "接着发下一段用 part:'next'，最后一段用 part:'last' 才真落盘。" +
            '响应里的 tail 是暂存末尾，续写前对一眼，别把上一段再写一遍。'
        )
      }
      return ok(
        { ...w, domain: domain ?? '两域（总编）' },
        `已整份覆盖 ${w.file}：${w.bytes}B / ${w.lines} 行（覆盖前 ${w.previousBytes ?? '不存在，新建'}）` +
          `${w.parts > 1 ? `，这次是分段写攒的第 ${w.parts} 段` : ''}。账本记了 studio ${w.file}。` +
          (domain === 'audio' ? '音频域改完先 probe_audio 复量落点，再谈出片。' : '') +
          '画面会自己重画：监视器里的实时预览零确认、不产 mp4。' +
          '正式成片（run_build）只在用户明确说「出片 / 导出 / 要成片」时才跑。'
      )
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e))
    }
  })

  // ===== 讨论态的交接出口（homeOnly：只交结论，不落盘） =====

  add('propose_brief', z.toJSONSchema(handoffBriefSchema), async (_id, params) => {
    const a = parseArgs(handoffBriefSchema, params)
    if ('error' in a) return err(a.error)
    if (!ctx.onBrief) return err('本会话没有交接出口（只有首页讨论态能交任务书）')
    ctx.onBrief(a.data)
    return ok(
      { goal: a.data.goal, segments: a.data.copySegments?.length ?? 0 },
      '任务书已交到用户手上：他点「同意实施」才会建工程并开工，在此之前别再交一遍。'
    )
  })

  // ===== 角色转交（总编循环专属：一次一个子循环，跑完即散） =====

  add('delegate', z.toJSONSchema(delegateArgsSchema), async (callId, params) => {
    if (!ctx.delegate) return err('本会话没有角色管线：只有绑了工程的总编循环能转交角色')
    const a = parseArgs(delegateArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!agentRoleCard(a.data.role)) return err(`角色 ${a.data.role} 不在注册表里`)
    try {
      const out = await ctx.delegate(a.data.role, a.data.task, callId)
      return out.ok ? ok(out.text) : err(out.text)
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e))
    }
  })

  // ===== 转流程（P7）：只改流程元数据，不碰画面；没有预算档位 =====

  add('start_studio', z.toJSONSchema(startStudioArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.stage) return err('工作室阶段服务没接线（这个会话转不了流程）')
    const a = parseArgs(startStudioArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      const snap = ctx.stage.engage(d)
      return ok(
        { stage: snap.stage, engaged: true, nextGate: snap.nextGate },
        `已转进工作室流程：当前 ${snap.stage}，下一道闸门是 ${snap.nextGate ?? '无'}。` +
          '闸门到点会出现在对话区，按阶段推进即可。'
      )
    } catch (e) {
      return err(`转工作室失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  // ===== gated 轨：总编专属；只有正式出片会在审批卡上单独点头，其余不产交付物 =====

  add('scaffold_project', z.toJSONSchema(scaffoldProjectArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.studio) return err('出片服务没接线（这个会话拿不到技能编排层）')
    const a = parseArgs(scaffoldProjectArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      ctx.studio.scaffold({ audio: a.data.audio, source: 'agent', dir: d })
      const result = await ctx.studio.waitForResult()
      return result.ok
        ? ok(buildDigest(result), '技能工程已生成：画面代码在 studio/，project.json 只记了索引。')
        : err(`初始化技能工程失败：${result.error ?? '看 runner 日志'}`, buildDigest(result))
    } catch (e) {
      return err(`初始化技能工程失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('run_build', z.toJSONSchema(runBuildArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.studio) return err('出片服务没接线（这个会话拿不到技能编排层）')
    const a = parseArgs(runBuildArgsSchema, params)
    if ('error' in a) return err(a.error)
    // 工作室模式：未过 G3（审片闸）就不让出片。未激活的工程回 null，旧行为不变
    const gateProblem = ctx.stage?.buildGateProblem(d) ?? null
    if (gateProblem) return err(gateProblem)
    try {
      ctx.studio.build({ spec: a.data, source: 'agent', dir: d })
      const result = await ctx.studio.waitForResult()
      return result.ok
        ? ok(
            buildDigest(result),
            `出片完成：${result.deliverable?.mp4 ?? ''}，qa ${result.qa?.passCount ?? 0} 项全过。`
          )
        : err(`出片没过：${result.error ?? '看 runner 日志'}`, buildDigest(result))
    } catch (e) {
      return err(`出片失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('run_long_film', z.toJSONSchema(runLongFilmArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.studio) return err('出片服务没接线（这个会话拿不到技能编排层）')
    const a = parseArgs(runLongFilmArgsSchema, params)
    if ('error' in a) return err(a.error)
    // 编排在 skills/long-run.ts：MCP 的 /studio/run {action:'long'} 是同一份
    const r = await runLongFilm(ctx.studio, {
      dir: d,
      spec: a.data.spec,
      audio: a.data.audio,
      retries: a.data.retries
    })
    if (!r.ok) return err(r.error, r.digest ?? r.overview)
    const done = r.overview
    return ok(
      { result: r.digest, overview: done },
      `长片完成：${done.out?.mp4 ?? 'studio/long/out/final.mp4'}${
        done.out ? ` / ${(done.out.bytes / 1024 / 1024).toFixed(1)} MB` : ''
      }，上轮 ${done.lastBuild?.rendered.length ?? 0} 章渲染、${done.lastBuild?.reused.length ?? 0} 章复用。`
    )
  })

  add('run_verify', z.toJSONSchema(runVerifyArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.studio) return err('出片服务没接线（这个会话拿不到技能编排层）')
    const a = parseArgs(runVerifyArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      ctx.studio.verify({ source: 'agent', dir: d })
      const result = await ctx.studio.waitForResult()
      return result.ok
        ? ok(
            buildDigest(result),
            `验收通过：${result.qa?.passCount ?? 0} 项 PASS，零 NOT CHECKED。`
          )
        : err(`验收没过：${result.error ?? '看 qa 明细'}`, buildDigest(result))
    } catch (e) {
      return err(`验收失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('render_preview', z.toJSONSchema(renderPreviewArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.studio) return err('出片服务没接线（这个会话拿不到技能编排层）')
    const a = parseArgs(renderPreviewArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      ctx.studio.renderPreview({
        startSec: a.data.startSec,
        durationSec: a.data.durationSec,
        fps: a.data.fps,
        source: 'agent',
        dir: d
      })
      const result = await ctx.studio.waitForResult()
      const clip = (result as { deliverable?: unknown }).deliverable
      return result.ok
        ? ok(
            {
              startSec: a.data.startSec,
              durationSec: a.data.durationSec,
              dir: 'studio/preview/',
              deliverable: clip ?? null
            },
            `小样渲好了：studio/preview/ 下这段（${a.data.startSec}s 起 ${a.data.durationSec}s）。` +
              '它只是给眼睛核对的小样，不是成片——out/final.mp4 与 project.json 都没动。'
          )
        : err(`小样没渲成：${result.error ?? '看 runner 日志'}`, buildDigest(result))
    } catch (e) {
      return err(`小样渲染失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  /**
   * 封面出图。与 render_preview 同为「不产交付物」的 gated 轨：不写 deliverable、不进审核，
   * 只把 studio/cover/cover.png 换新并登记 project.json.cover（首页卡面跟着换）。
   * 阻塞到终态——MCP 宿主没有 SSE 消费方，内部 AI 也需要「出好了没有」这个确定答案才能继续。
   *
   * `restore` 走另一条路：把历史里第 N 版（0 = 上一版）换回来，不重新渲染、不动 cover.js。
   * 用户说「还是上一版好看」时用它——重新写一遍源码既慢又对不上原来的像素。
   */
  add(
    'render_cover',
    {
      type: 'object',
      properties: {
        restore: {
          type: 'number',
          description:
            '回退到历史里的第 N 版封面（0 = 上一版，1 = 上上版…）。给了它就不再重新出图，' +
            '只把那张 PNG 换回来；历史见 get_cover 的 history 字段。'
        }
      }
    },
    async (_id, params) => {
      const d = needDir(ctx.dir)
      if (typeof d === 'object') return err(d.error)
      if (!ctx.studio) return err('出片服务没接线（这个会话拿不到技能编排层）')
      const raw = (params ?? {}) as { restore?: unknown }
      try {
        if (raw.restore !== undefined && raw.restore !== null) {
          const n = Number(raw.restore)
          if (!Number.isInteger(n) || n < 0 || n > 4)
            return err('restore 只能是 0 到 4 的整数（0 = 上一版）')
          const done = ctx.studio.restoreCover(n, { dir: d, source: 'agent' })
          return ok(
            { path: done.relative, restored: done.file, registered: true },
            `封面已回退到 ${done.file}（第 ${n + 1} 新的那一版），首页卡面跟着换了。` +
              'cover.js 没动——想彻底回到那一版的写法，还得自己把源码改回去。'
          )
        }
        ctx.studio.renderCover({ source: 'agent', dir: d })
        const result = await ctx.studio.waitForResult()
        if (!result.ok)
          return err(`封面没出成：${result.error ?? '看 runner 日志'}`, buildDigest(result))
        const png = ctx.projects.coverPathAt(d)
        return ok(
          { path: png ? relative(d, png) : null, registered: Boolean(png) },
          '封面出好了：studio/cover/cover.png，已登记到 project.json.cover，首页卡面会换成这张。' +
            '成片与 deliverable 一个字没动。想确认效果就 see_cover 看一眼，别只看文字描述。'
        )
      } catch (e) {
        return err(`封面出图失败：${e instanceof Error ? e.message : String(e)}`)
      }
    }
  )

  add('open_workspace', z.toJSONSchema(openWorkspaceArgsSchema), async (_id, params) => {
    const d = needDir(ctx.dir)
    if (typeof d === 'object') return err(d.error)
    if (!ctx.studio || !ctx.workspace) return err('工作区不可用（需要 Electron 主窗口）')
    const a = parseArgs(openWorkspaceArgsSchema, params)
    if ('error' in a) return err(a.error)
    const studioDir = ctx.studio.studioDirAt(d)
    if (!studioDir) return err('还没生成技能工程：先 scaffold_project')
    try {
      const opened = ctx.workspace.open({ studioDir })
      return ok(opened, '应用工作台已打开：画面落在监视器里实时预览，出片仍走 run_build。')
    } catch (e) {
      return err(`打开工作区失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  // ===== 灵感库（全局清单，不绑工程；总编专属，子角色白名单里没有这五条） =====

  const inspirationStore = new InspirationStore(ctx.userDataDir)

  add('list_inspirations', z.toJSONSchema(listInspirationsArgsSchema), async () => {
    try {
      return ok(formatInspirationList(inspirationStore.load().items))
    } catch (e) {
      return err(`读灵感库失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('read_inspiration', z.toJSONSchema(readInspirationArgsSchema), async (_id, params) => {
    const a = parseArgs(readInspirationArgsSchema, params)
    if ('error' in a) return err(a.error)
    const item = inspirationStore.load().items.find((i) => i.id === a.data.id)
    return item
      ? ok(formatInspirationItem(item))
      : err(`找不到灵感 ${a.data.id}，先用 list_inspirations 重读清单`)
  })

  add('update_inspiration', z.toJSONSchema(updateInspirationArgsSchema), async (_id, params) => {
    const a = parseArgs(updateInspirationArgsSchema, params)
    if ('error' in a) return err(a.error)
    const { id, title, outline, shots, tags } = a.data
    if (title === undefined && outline === undefined && shots === undefined && tags === undefined)
      return err('一个字段都没给：至少传 title / outline / shots / tags 之一')
    // 风格 slug 只认库里的真名：自己编一个听着像的，首页风格卡跳不过去、建工程也引用不到
    const badSlug = styleSlugProblem(styleChoices(ctx.appPath), tags?.styleSlug)
    if (badSlug) return err(badSlug)
    const patch = {
      ...(title !== undefined ? { title } : {}),
      ...(outline !== undefined ? { outline } : {}),
      ...(shots !== undefined ? { shots } : {}),
      ...(tags !== undefined ? { tags } : {})
    }
    try {
      // 每次都读盘：MCP / 弹窗可能刚改过同一条，绝不拿旧快照覆盖对方
      const next = applyInspirationWrite(inspirationStore.load(), { action: 'patch', id, patch })
      const item = inspirationStore.save(next).items.find((i) => i.id === id)
      return item ? ok(formatInspirationItem(item), '灵感库已更新：') : err('写入后找不到这条灵感')
    } catch (e) {
      return err(`改灵感失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('create_inspiration', z.toJSONSchema(createInspirationArgsSchema), async (_id, params) => {
    const a = parseArgs(createInspirationArgsSchema, params)
    if ('error' in a) return err(a.error)
    try {
      const next = applyInspirationWrite(inspirationStore.load(), { action: 'add', draft: a.data })
      const saved = inspirationStore.save(next)
      const item = saved.items.find((i) => i.id === next.items[0]?.id)
      return item
        ? ok(formatInspirationItem(item), '已记入灵感库：')
        : err('写入后找不到新建的灵感')
    } catch (e) {
      return err(`记灵感失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('delete_inspiration', z.toJSONSchema(deleteInspirationArgsSchema), async (_id, params) => {
    const a = parseArgs(deleteInspirationArgsSchema, params)
    if ('error' in a) return err(a.error)
    const cur = inspirationStore.load().items.find((i) => i.id === a.data.id)
    if (!cur) return err(`找不到灵感 ${a.data.id}，先用 list_inspirations 重读清单`)
    try {
      const saved = inspirationStore.save(
        applyInspirationWrite(inspirationStore.load(), { action: 'delete', id: a.data.id })
      )
      return ok(`已删除灵感「${cur.title}」，灵感库还剩 ${saved.items.length} 条。`)
    } catch (e) {
      return err(`删灵感失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  // ===== 鹿溪助手专属：应用控制面（只有 /assistant/* 的独立实例挂得到） =====

  add('get_ui_context', z.toJSONSchema(getUiContextArgsSchema), async () => {
    const ui = ctx.getUiContext?.() ?? null
    const dir = ui?.projectDir ?? ctx.projects.status().current?.dir ?? null
    const focus = dir ? getFocus(dir) : null
    return ok({
      text: formatUiContext(ui),
      focus: focus ? formatFocusNote(focus) : null,
      snapshot: ui
    })
  })

  add('list_projects', z.toJSONSchema(listProjectsArgsSchema), async () => {
    const st = ctx.projects.status()
    return ok({
      current: st.current?.dir ?? null,
      projects: st.projects.map((p) => ({
        name: p.name,
        dir: p.dir,
        format: p.format ?? null,
        createdAt: p.createdAt ?? null,
        exists: p.exists,
        isProject: p.isProject
      }))
    })
  })

  add('navigate', z.toJSONSchema(navigateArgsSchema), async (_id, params) => {
    const a = parseArgs(navigateArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!ctx.appControl) return err('助手的应用控制面没接上（服务未装配），切页暂不可用')
    try {
      ctx.appControl.navigate(a.data.target)
      return ok(`已切到${a.data.target}。`)
    } catch (e) {
      return err(`切页失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('create_project', z.toJSONSchema(assistantCreateProjectArgsSchema), async (_id, params) => {
    const a = parseArgs(assistantCreateProjectArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!(FILM_FORMAT_IDS as readonly string[]).includes(a.data.format))
      return err(
        `片型非法：${a.data.format}（可选 ${FILM_FORMAT_IDS.join(' / ')}）`
      )
    if (a.data.size && !isFilmSize(a.data.size))
      return err(`画幅非法：${a.data.size}（要 WxH，短边 1080 的常用档）`)
    if (!ctx.appControl || !ctx.projectAgent)
      return err('助手的应用控制面没接上（服务未装配），建工程暂不可用')
    try {
      const created = ctx.appControl.createProject(a.data)
      // 建完就把交接卡投进新工程的会话：用户不必再点一次「同意实施」，
      // 工程会话是绑死目录的那一位，接着由它动手。
      const goal = a.data.goal?.trim() || ctx.runPrompt?.trim() || created.name
      ctx.projectAgent.handoff(
        created.dir,
        {
          title: `鹿溪助手交接 · ${created.name}`,
          goal,
          ...(a.data.brief?.trim() ? { brief: a.data.brief.trim() } : {})
        },
        '鹿溪助手'
      )
      return ok({
        dir: created.dir,
        name: created.name,
        handedOff: true,
        hint: '工程已打开在编辑器，交接卡已投进那个工程的会话区，它正接着做。'
      })
    } catch (e) {
      return err(`建工程失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('open_project', z.toJSONSchema(openProjectArgsSchema), async (_id, params) => {
    const a = parseArgs(openProjectArgsSchema, params)
    if ('error' in a) return err(a.error)
    if (!ctx.appControl) return err('助手的应用控制面没接上（服务未装配），打开工程暂不可用')
    try {
      const opened = ctx.appControl.openProject(a.data.dir)
      return ok(`已打开工程「${opened.name}」（${opened.dir}），窗口切到编辑器。`)
    } catch (e) {
      return err(`打开工程失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('close_project', z.toJSONSchema(closeProjectArgsSchema), async () => {
    if (!ctx.appControl) return err('助手的应用控制面没接上（服务未装配），退出工程暂不可用')
    try {
      ctx.appControl.closeProject()
      return ok('已退出当前工程，窗口回到首页。文件没有删除，登记表仍在。')
    } catch (e) {
      return err(`退出工程失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('handoff_to_project', z.toJSONSchema(handoffToProjectArgsSchema), async (_id, params) => {
    const a = parseArgs(handoffToProjectArgsSchema, params)
    if ('error' in a) return err(a.error)
    const dir = a.data.dir?.trim() || ctx.projects.status().current?.dir || null
    if (!dir) return err('没定位到工程：先 list_projects，或把 dir 明确给我；不能凭空猜一个')
    if (!ctx.projectAgent) return err('助手的工程会话桥没接上（服务未装配），交接暂不可用')
    try {
      ctx.projectAgent.handoff(
        dir,
        {
          title: a.data.title?.trim() || '鹿溪助手交接',
          goal: a.data.goal,
          ...(a.data.brief?.trim() ? { brief: a.data.brief.trim() } : {}),
          ...(a.data.note?.trim() ? { note: a.data.note.trim() } : {})
        },
        '鹿溪助手'
      )
      return ok(`交接卡已投进工程 ${dir} 的会话区，那条会话接着做。`)
    } catch (e) {
      return err(`投交接卡失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  add('direct_project_agent', z.toJSONSchema(directProjectAgentArgsSchema), async (_id, params) => {
    const a = parseArgs(directProjectAgentArgsSchema, params)
    if ('error' in a) return err(a.error)
    const dir = a.data.dir?.trim() || ctx.projects.status().current?.dir || null
    if (!dir) return err('没定位到工程：先 list_projects，或把 dir 明确给我；不能凭空猜一个')
    if (!ctx.projectAgent) return err('助手的工程会话桥没接上（服务未装配），指挥暂不可用')
    try {
      const r = ctx.projectAgent.direct(dir, a.data.text)
      return ok(
        r === 'steered'
          ? `已把这句注入 ${dir} 正在跑的会话。`
          : r === 'started'
            ? `已让 ${dir} 的会话以这句起一轮。`
            : `${dir} 的会话正忙且注入失败，稍后再试。`
      )
    } catch (e) {
      return err(`指挥工程会话失败：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  // 描述符即白名单：add() 只认契约里点过名的条目
  return tools
}
