/**
 * MCP 桥（M5 起，M21 补齐全流程）：stdio 上的薄转发器——每个工具都只是回环 HTTP 的一次调用。
 * 业务规则一条都不在这里：双闸、账本、围栏、合成、出片全在主进程；这里只负责「让任意 MCP 宿主
 * 用同一套契约改启镜的工程」。
 *
 * 用法（宿主配置）：
 *   command: node    args: ["<repo>/mcp/index.ts"]
 * 端口来源优先级：--port <n> / TAKEONE_PORT > TAKEONE_API > <userData>/loopback-port.txt
 * （主进程启动时会写端口文件，正常不需要手配。）
 *
 * M21 的两条设计约束：
 * 1. **入参 schema 直接取 `shared/agent-contract.ts` 的那一份**（`.shape`），不在这里手抄——
 *    内部 AI 与外部 AI 的参数面必须是同一个契约，抄一份就等着「同一件事两种写法」。
 * 2. **长片 / 小样 / 验收 / 骨架走阻塞语义**（一次请求等到终态），与内部工具逐字对齐；
 *    `run_build` 例外：发起即回 jobId（宿主调用超时打不过分钟级渲染），再用 get_status 轮询。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  createProjectArgsSchema,
  detectBpmArgsSchema,
  duplicateProjectArgsSchema,
  FILM_SIZE_CHOICES_TEXT,
  importMediaArgsSchema,
  locateMediaArgsSchema,
  annotateAssetArgsSchema,
  journalArgsSchema,
  openWorkspaceArgsSchema,
  probeAudioArgsSchema,
  readRefArgsSchema,
  createInspirationArgsSchema,
  deleteInspirationArgsSchema,
  listInspirationsArgsSchema,
  readInspirationArgsSchema,
  updateInspirationArgsSchema,
  voDraftArgsSchema,
  readStudioFileArgsSchema,
  renderPreviewArgsSchema,
  runBuildArgsSchema,
  runLongFilmArgsSchema,
  seeFrameArgsSchema,
  startStudioArgsSchema,
  synthBgmArgsSchema,
  synthSfxArgsSchema,
  ttsSynthesizeArgsSchema,
  writeStudioFileArgsSchema
} from '../src/shared/agent-contract.ts'
import { SYNTH_BGM_STYLES, SYNTH_SFX_KINDS } from '../src/shared/synth-spec.ts'
import { focusSchema, formatFocusNote } from '../src/shared/focus.ts'

const APP_DIR_NAME = 'takeone'
const GET_TIMEOUT_MS = 10_000
const POST_TIMEOUT_MS = 30_000
/** 出片是分钟级同步 POST：build / verify / scaffold 走这个上限（主进程 requestTimeout=0 已放开） */
const BUILD_TIMEOUT_MS = 30 * 60_000
/** 长片是几十分钟级的活儿：与 skills/long-run.ts 的 LONG_FILM_WAIT_MS 对齐 */
const LONG_FILM_TIMEOUT_MS = 90 * 60_000

function trimSlash(s: string): string {
  return s.replace(/\/+$/, '')
}

function defaultPortFile(): string {
  if (process.platform === 'win32')
    return join(
      process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
      APP_DIR_NAME,
      'loopback-port.txt'
    )
  if (process.platform === 'darwin')
    return join(homedir(), 'Library', 'Application Support', APP_DIR_NAME, 'loopback-port.txt')
  return join(
    process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'),
    APP_DIR_NAME,
    'loopback-port.txt'
  )
}

function argvPort(): number | null {
  const i = process.argv.indexOf('--port')
  if (i >= 0 && process.argv[i + 1]) {
    const n = Number(process.argv[i + 1])
    if (Number.isInteger(n) && n > 0) return n
  }
  const n = Number(process.env.TAKEONE_PORT)
  return Number.isInteger(n) && n > 0 ? n : null
}

function resolveBase(): string {
  if (process.env.TAKEONE_API) return trimSlash(process.env.TAKEONE_API)
  const direct = argvPort()
  if (direct) return `http://127.0.0.1:${direct}`
  const file = process.env.TAKEONE_PORT_FILE ?? defaultPortFile()
  if (existsSync(file)) {
    const n = Number(readFileSync(file, 'utf8').trim())
    if (Number.isInteger(n) && n > 0) return `http://127.0.0.1:${n}`
  }
  throw new Error(
    `找不到启镜回环端口：请先打开启镜；或设 TAKEONE_API=http://127.0.0.1:<port>（端口见主进程日志 / ${file}）`
  )
}

/** fetch 的网络错误只说「fetch failed」，真正原因埋在 cause 里——点名它 */
function describeFetchError(e: unknown, url: string): string {
  const cause = (e as { cause?: { code?: string; message?: string } })?.cause
  const detail = cause?.code ?? cause?.message ?? (e instanceof Error ? e.message : String(e))
  return `连不上启镜回环 API（${url}）：${detail}——确认启镜窗口开着，端口文件没过期`
}

function urlOf(path: string): string {
  return `${resolveBase()}${path}`
}

async function api(path: string, init?: RequestInit, timeoutMs = GET_TIMEOUT_MS): Promise<unknown> {
  const url = urlOf(path)
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(describeFetchError(e, url), { cause: e })
  }
  const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) {
    const named =
      typeof raw?.error === 'string'
        ? raw.error
        : Array.isArray(raw?.errors)
          ? (raw.errors as string[]).join('; ')
          : `HTTP ${res.status}`
    throw new Error(named)
  }
  return raw
}

/** 二进制通道（抽帧）：只回字节与 mime，不解析 JSON */
async function apiBytes(
  path: string,
  timeoutMs = GET_TIMEOUT_MS
): Promise<{ bytes: Buffer; mime: string }> {
  const url = urlOf(path)
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(describeFetchError(e, url), { cause: e })
  }
  if (!res.ok) {
    const raw = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(raw?.error ?? `HTTP ${res.status}`)
  }
  return {
    bytes: Buffer.from(await res.arrayBuffer()),
    mime: res.headers.get('content-type') ?? 'application/octet-stream'
  }
}

function post(path: string, body: unknown, timeoutMs = POST_TIMEOUT_MS): Promise<unknown> {
  return api(
    path,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    },
    timeoutMs
  )
}

type TextResult = { content: Array<{ type: 'text'; text: string }> }

function text(value: unknown): TextResult {
  return {
    content: [
      { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }
    ]
  }
}

function fail(message: string): TextResult & { isError: true } {
  return { ...text(message), isError: true }
}

/**
 * 出片类结果的判定：`ok:false` 是**业务失败**，对宿主必须表现为 isError——
 * 只是把 `{ok:false, error}` 当普通文本回，模型会当成「做完了，只是备注里有句话」。
 * digest 照样带上（qa 明细与日志尾段是它修下一步的唯一依据）。
 */
function runOutcome(r: unknown): TextResult | (TextResult & { isError: true }) {
  const t = text(r)
  const o = r as { ok?: unknown } | null
  return o && o.ok === false ? { ...t, isError: true } : t
}

/** 出片类工具的 try/catch 外壳：成功/失败都回结果体，异常回人话 */
async function guardRun(
  run: () => Promise<unknown>
): Promise<TextResult | (TextResult & { isError: true })> {
  try {
    return runOutcome(await run())
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}

/** 统一的 try/catch 外壳：失败如实回 isError + 人话，让模型自己修（与内部工具同口径） */
async function guard(
  run: () => Promise<unknown>
): Promise<TextResult | (TextResult & { isError: true })> {
  try {
    return text(await run())
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}

function qs(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
  const s = q.toString()
  return s ? `?${s}` : ''
}

export function createServer(): McpServer {
  const server = new McpServer({ name: 'takeone', version: '0.2.0' })

  // ===== 位置与状态（先看这个，再决定做什么） =====

  server.registerTool(
    'get_status',
    {
      title: '现状：工程 + 技能工程 + 出片 + 工作室阶段',
      description:
        '一眼看清现在在哪：current 工程（名字/片型/风格）、技能工程是否已 scaffold、build 是否在跑、' +
        '最近一条成片与工作区状态；另带 stage（阶段 / 下一道闸门 / 阻塞项），' +
        '只读展示、不锁任何工具。**每次开工先调这条**——没工程就先 create_project / open_project，' +
        '没 scaffold 就先 scaffold_project。',
      inputSchema: {}
    },
    () =>
      guard(async () => {
        const [project, studio, stage] = await Promise.all([
          api('/projects/status'),
          api('/studio/status'),
          // 阶段是旁证：拿不到（没工程 / 老宿主）不该让整条 get_status 失败
          api('/studio/stage').catch(() => null)
        ])
        return { project, studio, stage }
      })
  )

  // ===== 工程 =====

  server.registerTool(
    'create_project',
    {
      title: '创建工程并接管为当前',
      description:
        '帮用户把工程建出来（文件系统即数据库：project.json + media/audio/export）。' +
        'format 必填：片型是工程属性，建完 AI 改不了，别替用户猜。' +
        `size 是出片画幅，同样是建完就锁定的工程属性：${FILM_SIZE_CHOICES_TEXT}。` +
        '用户在软件首页选过画幅（任务卡「出片画幅」行）就按那一行原样传 size，别改成片型缺省；' +
        '用户没选就先问清楚要哪个比例。画幅会同时决定预览 ?film=W,H 与出片 --size，' +
        '画面源码必须按它的 W/H 排版。' +
        'name 留空自动命名；创建成功后客户端窗口会自动跳进工作室页（用户看得见），' +
        '同一工程出片完成后窗口也会自动跳进工作室页。',
      inputSchema: createProjectArgsSchema.shape
    },
    ({ name, format, size }) =>
      guard(() =>
        post('/projects', { name: name ?? '', format, ...(size ? { size } : {}) }, 60_000)
      )
  )

  server.registerTool(
    'open_project',
    {
      title: '打开工程目录并接管为当前',
      description:
        '把一个已有工程目录接管为当前工程（目录里必须有 project.json——没有就不是工程）；' +
        '成功后客户端窗口会自动跳进工作室页，同一工程出片完成后窗口也会自动跳进工作室页。',
      inputSchema: {
        dir: z.string().min(1).max(1000).describe('工程目录绝对路径')
      }
    },
    ({ dir }) => guard(() => post('/projects/open', { dir }, 60_000))
  )

  // ===== 流程切换（不碰画面，只记流程元数据；没有预算档位） =====

  server.registerTool(
    'start_studio',
    {
      title: '转工作室流程（阶段 + 四道人工闸门）',
      description:
        '把当前工程转进工作室流程。**只在普通对话里同一版结果被用户连续否定两轮以上、自由修改明显不收敛，' +
        '且用户同意转流程时调用**；转流程后按阶段推进，闸门到点会出现在对话区。',
      inputSchema: startStudioArgsSchema.shape
    },
    () => guard(() => post('/studio/stage/engage', {}))
  )

  server.registerTool(
    'duplicate_project',
    {
      title: '换画幅：复制工程为新工程',
      description:
        `换画幅的唯一途径（可选档：${FILM_SIZE_CHOICES_TEXT}）。画幅在编辑里已锁定：` +
        '不是裁切，必须按新画幅重新排版画面源码。' +
        '本工具把源工程复制成一个新工程（素材/音频/studio 源码全带，成片与 qa 不带），' +
        '写入目标 size，并生成 HANDOFF.md 交接包；旧工程一个字节都不动。' +
        '目标画幅只要与源工程不同即可，同方向换比例（如 4:5 → 9:16）也允许。' +
        '返回值里有 handoff 全文——换新会话时把它当第一条上下文，旧会话不会迁移。' +
        '**创建后必须调 open_project 切到返回的 dir**：读写源码、出片等工具作用域都是 current 工程，' +
        '不切就会改回旧工程。切过去之后再由 AI 按新画幅出《适配计划》并等用户认可。',
      inputSchema: duplicateProjectArgsSchema.shape
    },
    ({ name, size, sourceDir }) =>
      guard(() => post('/projects/duplicate', { name, size, sourceDir }, 60_000))
  )

  // ===== 素材与参考 =====

  server.registerTool(
    'list_media',
    {
      title: '列素材',
      description: '工程 media/ 下的素材清单（含 @media 引用、时长、分辨率、有无音轨）。',
      inputSchema: {}
    },
    () => guard(() => api('/projects/media'))
  )

  server.registerTool(
    'import_media',
    {
      title: '把外部文件复制进工程',
      description:
        '把用户拖进指令框的文件（[file:绝对路径] token 里的路径）复制进当前工程 media/ 目录，' +
        '重名自动编号，返回 {file, ref, durationSec, width, height, hasAudio, studioRef}。' +
        '复制成功后用返回的 studioRef（../media/…）在技能工程源码里指它。',
      inputSchema: importMediaArgsSchema.shape
    },
    ({ path }) => guard(() => post('/projects/media/import', { path }, 120_000))
  )

  server.registerTool(
    'locate_media',
    {
      title: '找回素材原片',
      description:
        '素材的来源反查：给工程内文件名，返回原片在哪。台账里记着导入时的绝对路径（origin）与内容指纹（sha1）；' +
        'origin 还在就直接返回，原片被移动或改名了就按指纹在 searchDirs 里找（体积先筛、sha1 确认）。' +
        'searchDirs 缺省用台账里 origin 所在目录。找不到时如实说找不到，别拿看起来像的文件冒充。',
      inputSchema: locateMediaArgsSchema.shape
    },
    ({ file, searchDirs }) =>
      guard(() =>
        post('/projects/media/locate', {
          file,
          ...(searchDirs && searchDirs.length > 0 ? { searchDirs } : {})
        })
      )
  )

  server.registerTool(
    'annotate_asset',
    {
      title: '补素材来源与备注',
      description:
        '往素材台账里补 note（这是哪一场、拍的谁、为什么选它）或 origin（手工素材的真实来源）。' +
        '用户口头给过线索、或你从上下文推断出来时立刻落账——下次换会话就靠它认人，' +
        '否则要改这张图只能拿画面去原片堆里反查。',
      inputSchema: annotateAssetArgsSchema.shape
    },
    (args) =>
      guard(() =>
        post('/projects/media/annotate', {
          file: args.file,
          ...(args.note !== undefined ? { note: args.note } : {}),
          ...(args.origin !== undefined ? { origin: args.origin } : {})
        })
      )
  )

  server.registerTool(
    'preflight',
    {
      title: '出片前体检',
      description:
        '出片前一次性检查：时间轴有没有空洞或重叠、每个 clip 镜头的帧数够不够、时间轴引用的素材是否都在、' +
        '视频的比例标记（SAR / rotation）会不会让画面变形、帧序列方向与画幅是否打架、小样是否已过期。' +
        '只读不写。ok:false 时先修 fail 项再出片——这些错在成片里都是黑帧、冻帧或人被压扁。',
      inputSchema: {}
    },
    () => guard(() => api('/projects/preflight', undefined, 120_000))
  )

  server.registerTool(
    'list_extensions',
    {
      title: '列参考库',
      description:
        '随应用内置的参考库清单：名字、本地目录、它教会 AI 什么。' +
        '画面定调时先 list_extensions 找到 builtin-styles，再用 read_ref 先读 CORE.json 的 28 张精选（都不贴切再看 INDEX.md 全量），然后读 styles/<slug>/FLASH.md 实现手册照着做，STYLE.md 只作气质参考，不要自己造轮子。',
      inputSchema: {}
    },
    () => guard(() => api('/extensions'))
  )

  server.registerTool(
    'read_ref',
    {
      title: '读参考文件（内置风格图鉴）',
      description:
        '按参考库 id + 相对路径读参考文件（只读、64KB 截断、白名单围栏）。' +
        '美术的正路：先 list_extensions 找到 builtin-styles，读 CORE.json 的 28 张精选（用户明确要更冷门方向再看 INDEX.md 全量），再读 styles/<slug>/FLASH.md——实现手册（5 条视觉判据、STYLE_LOCK、分层画法、范例代码、融合接口、自检清单），画面照它实现；STYLE.md 只作气质参考。' +
        '**不要**用它读工程自身源码——那是 read_studio_file 的事（技法库 studio/kit.js 也走它，头部速查表列了网点 / 抖线 / 纸纹 / 发光这些现成画法）。',
      inputSchema: readRefArgsSchema.shape
    },
    ({ extension, path }) => guard(() => api(`/extensions/ref${qs({ extension, path })}`))
  )

  // ===== 灵感库（全局清单；工程名称标签纯展示；没建工程也能读写） =====

  server.registerTool(
    'list_inspirations',
    {
      title: '列灵感库',
      description:
        '列用户在首页「灵感库」里记下的点子：每条给 id、一句话梗概、大纲与分镜表。' +
        '灵感是「有想法但还没想好怎么做」的暂存清单，条目带片型 / 风格 / 画幅标签，' +
        '也会记下用这条建过的工程名称（纯展示），没建工程也能读。' +
        '用户说「我之前记过一条」「灵感库那条」「帮我把想法细化一下」时，先列清单再按 id 读全文，别凭印象编内容。',
      inputSchema: listInspirationsArgsSchema.shape
    },
    () => guard(() => api('/inspirations'))
  )

  server.registerTool(
    'read_inspiration',
    {
      title: '读一条灵感',
      description:
        '按 id 读一条灵感的全文：一句话、大纲、简版分镜表（画面 / 旁白或字幕 / 预估秒 / 备注）。' +
        '分镜的秒数是预估，不是精确时间轴。改之前先读最新内容，别拿旧版本覆盖用户或别的会话刚改的。' +
        '找不到这个 id 就回 list_inspirations 重读清单。',
      inputSchema: readInspirationArgsSchema.shape
    },
    ({ id }) => guard(() => api(`/inspirations/item${qs({ id })}`))
  )

  server.registerTool(
    'get_current_inspiration',
    {
      title: '读当前打开的灵感',
      description:
        '读用户此刻在灵感库弹窗里选中/编辑的那条灵感的全文：一句话、大纲、分镜表、三个标签、建过的工程名。' +
        '用户说「把这条的大纲改三段」「这条的分镜重排一下」时先用它定位，别猜 id。' +
        'current=null 说明用户现在没开着灵感库（或已超时），先问是哪一条，不要凭上下文猜。' +
        '要改就用 update_inspiration，先读再改，只传要改的字段。',
      inputSchema: {}
    },
    () => guard(() => api('/inspirations/current'))
  )

  server.registerTool(
    'update_inspiration',
    {
      title: '改灵感的大纲与分镜',
      description:
        '改灵感库里某一条的大纲、分镜编排或一句话：只传要改的字段，不传的保持原样。' +
        '传 shots 就是整体替换那一条的分镜表，按你给的顺序重排，也能增删镜头；' +
        '每镜给 visual（画面）、vo（旁白或字幕）、estSec（预估秒，可空）、note（备注）。' +
        '**这条灵感还没有分镜时，顺手把分镜补上**（用户没明说不要就补 3-8 镜）：' +
        '只有一句话和大纲的灵感，进工程时 AI 还得从头想画面。' +
        'tags 可改片型 format / 风格 styleSlug / 画幅 size（宽x高，传 null 清掉某项）；' +
        '**styleSlug 必须是内置风格库里真实存在的 slug**（首页风格卡的名字；优先从 CORE.json 精选里挑）——先按用户描述挑一个最接近的，' +
        '拿不准就把 tags 留空或传 null，自己编一个会被服务端拒掉。' +
        '工程名称标签由「带入指令框后真建了工程」自动追加，AI 不用改。' +
        '标签只是意向，不是替用户建工程或定死画幅。' +
        '**先 read_inspiration 拿最新内容再改**，改完如实说明改了什么。' +
        '只动灵感库：不建工程、不碰 project.json。',
      inputSchema: updateInspirationArgsSchema.shape
    },
    ({ id, title, outline, shots, tags }) =>
      guard(() =>
        post('/inspirations', {
          action: 'patch',
          id,
          patch: {
            ...(title !== undefined ? { title } : {}),
            ...(outline !== undefined ? { outline } : {}),
            ...(shots !== undefined ? { shots } : {}),
            ...(tags !== undefined ? { tags } : {})
          }
        })
      )
  )

  server.registerTool(
    'create_inspiration',
    {
      title: '记一条灵感',
      description:
        '往灵感库新记一条：用户聊着聊着冒出点子、说「先记下来」「以后再说」「还没想好怎么做」时用。' +
        '一句话 title 必填；**大纲与简版分镜表默认一起写**——分镜是这条灵感唯一的「拍出来长什么样」，' +
        '除非用户明确说「只记一句话」或内容还太粗，否则给 3-8 镜：每镜 visual（画面）+ vo（旁白或字幕），' +
        'estSec（预估秒）与 note（备注）可空。用户给了时长或语气就照着填，别全留空。' +
        'id 与时间戳由服务端生成，别自己编。只写 <userData>/inspirations.json，不建工程、不碰 project.json。',
      inputSchema: createInspirationArgsSchema.shape
    },
    ({ title, outline, shots }) =>
      guard(() =>
        post('/inspirations', {
          action: 'add',
          draft: {
            title,
            ...(outline !== undefined ? { outline } : {}),
            ...(shots !== undefined ? { shots } : {})
          }
        })
      )
  )

  server.registerTool(
    'delete_inspiration',
    {
      title: '删一条灵感',
      description:
        '按 id 删掉灵感库里的一条。**先用 list_inspirations 确认 id 与内容**，用户明确说删才删；' +
        '删了不可恢复，别拿它当「清空重来」的快捷方式。',
      inputSchema: deleteInspirationArgsSchema.shape
    },
    ({ id }) => guard(() => post('/inspirations', { action: 'delete', id }))
  )

  // ===== 音频 =====

  server.registerTool(
    'list_audio',
    {
      title: '列音频产物',
      description:
        '当前工程 audio/ 下的产物（配音 / 配乐 / 音效），记录契约与素材相同，另带 studioRef。',
      inputSchema: {}
    },
    () => guard(() => api('/projects/audio'))
  )

  server.registerTool(
    'detect_bpm',
    {
      title: '实测配乐拍网格',
      description:
        '给工程里的配乐/音频素材量拍：返回 {ok, bpm, beatSec, firstBeatSec, confidence}。' +
        '卡点靠它：bpm 与 firstBeatSec 就是拍网格（60/bpm 秒、相位 = firstBeatSec）。' +
        'ok:false 说明没测出稳定拍（纯氛围垫乐/太短），此时别按 bpm 切点，按整秒估。' +
        '合成出来的曲子（synth_bgm）不用量：返回的 bpm 与 firstBeatSec 就是网格。',
      inputSchema: detectBpmArgsSchema.shape
    },
    ({ name }) => guard(() => api(`/projects/bpm?name=${encodeURIComponent(name)}`))
  )

  server.registerTool(
    'probe_audio',
    {
      title: '音频实测（时长 / 响度）',
      description:
        '量一条音频的**实测**时长与响度（Integrated LUFS / True Peak）。' +
        '混音师的落点与增益只认这个数，不认设计值——编进 wav 的实际秒数和设计值不是一回事。' +
        '量不到回 {ok:false, reason}（不是报错）：那就别硬给落点。',
      inputSchema: probeAudioArgsSchema.shape
    },
    ({ file }) => guard(() => api(`/projects/audio/probe${qs({ name: file })}`))
  )

  server.registerTool(
    'vo_draft',
    {
      title: '生成 VO 草稿',
      description:
        '把 audio/ 里的口播产物按播放顺序排成 timeline.js 可直接粘贴的 VO 草稿' +
        '（start/end 按实测时长顺序排布，返回 voLiteral 与每段 {file, ref, studioRef, durationSec, start, end, text}）。' +
        '**免人肉拿计算器填 start/end**；草稿只是起点，切点按画面节奏微调后用 write_studio_file 写进 timeline.js，本工具不落盘。',
      inputSchema: voDraftArgsSchema.shape
    },
    (args) => guard(() => post('/studio/audio/vo-draft', args, 60_000))
  )

  server.registerTool(
    'tts_synthesize',
    {
      title: '合成配音',
      description:
        '把一段文本合成为工程音频（写 audio/ 目录），返回 {file, ref, studioRef, durationSec, words, audioOffsetSec}。' +
        'words 是词级时间戳（本段原点，秒）——它就是技能工程排切点的依据，别自己估秒。一条一段，别并发。',
      inputSchema: ttsSynthesizeArgsSchema.shape
    },
    ({ text: body, voice, fileName }) =>
      guard(() => post('/tts', { text: body, voice, fileName }, 120_000))
  )

  server.registerTool(
    'synth_bgm',
    {
      title: '合成配乐',
      description:
        '产一条底乐（大引擎编排：12 条和弦走向 × 每风格自己的鼓型/贝斯型/琶音池 × seed 驱动的 fill 与人性化微调；' +
        `style 取 ${SYNTH_BGM_STYLES.join(' / ')}，` +
        '**八个风格是不同的结构，不是换音色**：和声节奏（1/2/4 小节换和弦）、和声语言（三音改写 / 色彩音 / 转位 / 低音改写）、' +
        'pad 行为（长音 / 反拍短和弦 / 每拍脉冲 / 渐入）、' +
        '和弦排列、琶音走向、军鼓位声部、鼓在哪几小节响、有没有旋律主题都不一样（每个风格的说明见 synth_bgm 的 style 字段）。' +
        '同参数同 seed 逐字节可复现，换 seed 连编曲一起换——不同工程别都用缺省 seed 1）。落 audio/。' +
        '**先读 timeline.js 再定 bpm / style / 段落**：配乐要贴着这份片子的节奏与情绪，不要凭片型套模板。' +
        'durationSec 与 bars 至少给一个。**多镜头分段配乐（推荐）**：每镜头一段独立 synth_bgm（bars=镜头小节数，' +
        '同 seed 保音色一致），段间衔接靠①和声承接——把上一段返回的 chordGrid.nextBarIndex 传给下一段的 continueFrom.barIndex，' +
        '和弦就按走向顺序续接（下一段首格恰是上一段末和弦的终止式解决）；②score.mjs 落位重叠交叉——每段 at=镜头t0−1拍、' +
        'dur=段秒+1拍，新段用 S.fadeEq 短淡入全响进、旧段长淡出垫底渐隐，不要「段尾淡出+冷启动」（那是可听停顿）。' +
        'sections.drums 不传=沿用上一段（想收静才显式 off）。' +
        '返回 {file, studioRef, durationSec, bars, bpm, beatSec, barSec, firstBeatSec, progression, style, sections, chordGrid}。' +
        '拍网格直接用返回的 bpm 与 firstBeatSec（第一拍就在 0s），不要再 detect_bpm。',
      inputSchema: synthBgmArgsSchema.shape
    },
    (args) => guard(() => post('/studio/audio/synth', { action: 'bgm', ...args }, 120_000))
  )

  server.registerTool(
    'synth_sfx',
    {
      title: '合成音效',
      description:
        `产一条音效，落 audio/。kind 取 ${SYNTH_SFX_KINDS.join(' / ')}（完整清单来自契约，别只认 impact / shimmer）。` +
        '选之前先问「画面上发生了什么」：重落点才用 impact / boom，普通落点用 thud，' +
        '轻移动用 swoosh / swipe，信息出现用 chime / pop / tick，转场用 whoosh / riser / downlifter。' +
        'seed 换着给（同 kind 换 seed 出变体，别每个工程都用缺省 1）；durationSec 只对部分 kind 有效。' +
        '返回 {file, studioRef, kind, durationSec, seed}；落点由技能工程的时间轴决定，要实测就 probe_audio。',
      inputSchema: synthSfxArgsSchema.shape
    },
    (args) => guard(() => post('/studio/audio/synth', { action: 'sfx', ...args }, 60_000))
  )

  // ===== 技能工程源码（画面 / 音频域的代码本身） =====

  server.registerTool(
    'read_studio_file',
    {
      title: '读技能工程源码',
      description:
        '按行窗读技能工程源码（`studio/` 下的白名单文件：index.html / timeline.js / motion.js / score.mjs …）。' +
        '返回体头部先说清「第几行到第几行、还剩多少行」，续读给 fromLine。' +
        '没 scaffold 就没有这些文件：先 scaffold_project。整份覆盖前必须先读现状。',
      inputSchema: readStudioFileArgsSchema.shape
    },
    ({ file, fromLine, maxLines }) =>
      guard(() => api(`/studio/source${qs({ file, fromLine, maxLines })}`))
  )

  server.registerTool(
    'write_studio_file',
    {
      title: '写技能工程源码（整份覆盖 / 分段写）',
      description:
        '**整份覆盖**一份技能工程源码（不是补丁），写通道由服务端围栏判名单：' +
        '只能写配置里列过的那些名字，产物目录（out/ / qa/ / build.sh）一律拒，被拒就按点名整批修、别拆开硬试。' +
        '画面代码写 timeline.js / motion.js / index.html，混音与轨表写 score.mjs。' +
        '**一份源码一条消息写不完时用分段写**：part:"first" 写开头 → part:"next" 续中段（可多次）→ part:"last" 收尾，' +
        '只有 last 那一段真落盘并过契约闸；first/next 只进内存（响应带 tail 与累计字节，续写前对一眼别重复写）。' +
        '落盘前会查断口：HTML 缺 </html>、JS 括号/字符串/注释没收口都会被拒，补完再发 last。' +
        '改完画面会自己重画（监视器里的实时预览零确认、不产 mp4）；' +
        '**正式成片只有用户明确说「出片 / 导出 / 要成片」时才跑 run_build**。',
      inputSchema: writeStudioFileArgsSchema.shape
    },
    ({ file, text, part }) =>
      guard(() => post('/studio/source', part ? { file, text, part } : { file, text }, 60_000))
  )

  // ===== 出片（阻塞到终态；只有 run_build / run_long_film 花钱花时间） =====

  server.registerTool(
    'scaffold_project',
    {
      title: '生成技能工程骨架',
      description:
        '跑一次 `scaffold.sh` 把技能工程建出来（只写 project.json 的 studio.dir，不覆盖已有画面代码）。' +
        '**任何写源码的动作之前先调这条**：没有骨架就没有 timeline.js / score.mjs 可读可写。' +
        '阻塞到终态，返回 {ok, digest, error}。',
      inputSchema: {
        audio: z
          .enum(['synth', 'tone', 'layer', 'file', 'none'])
          .optional()
          .describe('音频档：synth 自带合成 / tone 钢琴采样 / layer 叠加 / file 外部曲 / none 无音')
      }
    },
    ({ audio }) =>
      guardRun(() => post('/studio/run', { action: 'scaffold', audio }, BUILD_TIMEOUT_MS))
  )

  server.registerTool(
    'render_preview',
    {
      title: '渲一小段小样',
      description:
        '只渲一段 0.5–15 秒的小样到 `studio/preview/`，给眼睛核对用。' +
        '**它不产成片**：out/final.mp4 与 project.json 都不动，所以不需要用户点头，改完随时可以跑。' +
        '注意它占唯一的渲染任务槽（与 run_build/上一段小样互斥），且要起 Playwright+ffmpeg，慢；' +
        '要看整段就用监视器里的实时预览（改完即变），不要为了看一眼去跑 run_build。',
      inputSchema: renderPreviewArgsSchema.shape
    },
    ({ startSec, durationSec, fps }) =>
      guardRun(() =>
        post('/studio/run', { action: 'preview', startSec, durationSec, fps }, BUILD_TIMEOUT_MS)
      )
  )

  server.registerTool(
    'run_build',
    {
      title: '正式出片（要用户明确同意）',
      description:
        '发起完整出片链（渲 1410+ 帧约 1-2 分钟），**发起后立即返回 {ok, jobId, state:"running"}**，' +
        '产物落 `out/final.mp4`。**只在用户明确说出「出片 / 导出 / 要成片」时才调**——' +
        '这是唯一会覆盖成片与写 deliverable 的动作。' +
        '`scale` 是出片分辨率倍率：1 = 1080p（缺省），2 = 2160 短边（16:9 即 3840×2160）；' +
        '只改像素数，画幅比例与版式不变，不用复制工程、不用重排版，耗时与体积约 4 倍。' +
        '用户要 4K 就传 scale=2；要换横竖屏只能 duplicate_project 复制新工程，别往 size 里塞 3840x2160。' +
        '发起后用 get_status 轮询 build.state 到 done/failed（约 30-60 秒一次），' +
        'done 后 digest 在 build.result.qa 里（9 项检查 + review material）。' +
        '没过 qa：按 qa 明细修，不要重试同一份代码。',
      inputSchema: runBuildArgsSchema.shape
    },
    (spec) =>
      guardRun(() => post('/studio/run', { action: 'build', buildSpec: spec, wait: false }, 60_000))
  )

  server.registerTool(
    'run_verify',
    {
      title: '复核已有成片',
      description:
        '只跑 `inspect.mjs qa` 复核已有成片（不改 project.json、不重新渲染）。' +
        '返回 {ok, digest, error}；零 NOT CHECKED 才算真过。',
      inputSchema: {}
    },
    () => guardRun(() => post('/studio/run', { action: 'verify' }, BUILD_TIMEOUT_MS))
  )

  server.registerTool(
    'run_long_film',
    {
      title: '长片出片（要用户明确同意）',
      description:
        '长片一次编排：写章清单 → 补齐缺的章工程 → `build-long.mjs` → 等到终态（最长 90 分钟）。' +
        '**只在用户明确说要长片时才调**。章清单省略则用磁盘上已有的 `long/chapters.json`。' +
        '返回 {ok, digest, overview, error}；overview 带每章 scaffolded/hasAudio 与上轮渲染/复用情况。',
      inputSchema: runLongFilmArgsSchema.shape
    },
    ({ spec, audio, retries }) =>
      guardRun(() =>
        post(
          '/studio/run',
          { action: 'long', chapters: spec, audio, retries },
          LONG_FILM_TIMEOUT_MS
        )
      )
  )

  // ===== 看与审 =====

  server.registerTool(
    'see_frame',
    {
      title: '看一帧画面',
      description:
        '从工程素材里抽一帧（缩到 768 宽）当图片内容返回——外部 AI 靠它「看一眼」画面。' +
        'ref 给 media/ 下的素材名或 @media/… 引用；render_preview 的小样也认（裸名如 clip-5.80-3.00.mp4，' +
        '在 studio/preview/ 下找），改完画面随时抽帧核对、不用绕 ffmpeg。timeSec 是第几秒。这是读动作：不产任何文件。',
      inputSchema: seeFrameArgsSchema.shape
    },
    async ({ ref, timeSec }) => {
      try {
        const r = await apiBytes(`/projects/frame${qs({ ref, sec: timeSec })}`, 60_000)
        return {
          content: [
            { type: 'image', data: r.bytes.toString('base64'), mimeType: r.mime },
            { type: 'text', text: `${ref} 的第 ${timeSec ?? 0}s 一帧（缩到 768 宽）` }
          ]
        }
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  )

  server.registerTool(
    'get_cover',
    {
      title: '读封面现状',
      description:
        '读封面此刻的文案与状态：`studio/cover.js` 里 `window.COVER` 的 kicker / title / subtitle / foot 与配色、' +
        '有没有出过图（project.json.cover）、用户刚在封面上打的那些标记、上次自动出图失败的原因（error）、' +
        '以及历史里留着的几版旧图（history，新到旧）。' +
        '封面是**第二份画面源码**，跟片子里的旁白/字幕没有任何同步关系——改封面文案前先读它，别凭记忆写。' +
        '只读纯文本。想看图接着调 see_cover。',
      inputSchema: {}
    },
    () =>
      guard(async () => {
        const r = (await api('/studio/cover')) as {
          cover?: unknown
          rendered?: unknown
          marks?: unknown
          hasPage?: unknown
        }
        if (r.hasPage === false)
          return {
            note: '这个工程还没有封面页（studio/cover.js）。正常打开工程时应用会从 starter 补一份；补不上说明技能包缺文件。',
            cover: null
          }
        return r
      })
  )

  server.registerTool(
    'see_cover',
    {
      title: '看封面',
      description:
        '把封面当图片返回：用户停在封面态时给的是**带标记圈的实时那张**（序号与 get_cover 的 marks 一致），' +
        '否则给上次出图的 PNG（可能比 cover.js 旧，改完源码要 render_cover 再看）。' +
        '用户说「封面这里不对 / 这张不够吸引人」时先看它——封面的样子看文字描述猜不出来。只读。',
      inputSchema: {}
    },
    async () => {
      try {
        const r = await apiBytes('/studio/cover/frame', 30_000)
        return {
          content: [
            { type: 'text', text: '封面画面（与用户此刻看到的是同一张，标记圈就是用户指的位置）' },
            { type: 'image', data: r.bytes.toString('base64'), mimeType: r.mime }
          ]
        }
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  )

  server.registerTool(
    'render_cover',
    {
      title: '重新出封面图',
      description:
        '把 `studio/cover.html` 渲成一张 PNG（`studio/cover/cover.png`）并登记到 `project.json.cover`，' +
        '**不碰成片、不写 deliverable、不进审核轮次**，所以不需要用户点头。阻塞到出图完成，返回 digest。' +
        '画幅固定跟工程走（拿 project.json 的 size），不能在这里换比例。' +
        '写完 cover.js 主进程会自动出图并同步工程卡面，所以只有需要立刻确认成图时才调这一条；' +
        '它占唯一的渲染任务槽，别和 run_build / render_preview 抢着调。' +
        '传 restore（0 = 上一版）则**不重新出图**，直接把历史里那一版 PNG 换回来——' +
        '用户说「还是上一版好看」时用这条，比重新写一遍源码可靠。',
      inputSchema: {
        restore: z
          .number()
          .int()
          .min(0)
          .max(4)
          .optional()
          .describe(
            '回退到历史里的第 N 版（0 = 上一版）；给了它就不再重新出图。历史见 get_cover 的 history'
          )
      }
    },
    (args) =>
      guardRun(() =>
        post(
          '/studio/cover',
          { source: 'agent', ...(args.restore !== undefined ? { restore: args.restore } : {}) },
          BUILD_TIMEOUT_MS
        )
      )
  )

  server.registerTool(
    'get_focus',
    {
      title: '读当前焦点',
      description:
        '读用户此刻在编辑器里停在哪一帧（指哪打哪的「哪」）：时间轴秒数、命中的镜头 / 旁白 / 音效提示点、' +
        '节拍偏移、在响的 BGM 轨、选中的条目、本次定位序号。' +
        '用户说「这个画面 / 这里 / 这段 / 这里不卡点」却没报时间、也没拖引用卡时，先读它再动手。' +
        '用户每停一次焦点就更新一次，看 revision 判断是不是新的一次；没有有效焦点会如实说没有，别猜位置。' +
        '只读纯文本。想看那一帧长什么样，接着调 see_current_frame。',
      inputSchema: {}
    },
    async () => {
      try {
        const raw = (await api('/studio/focus')) as { focus?: unknown }
        const focus = raw.focus ? focusSchema.parse(raw.focus) : null
        if (!focus)
          return {
            content: [
              {
                type: 'text',
                text:
                  '当前没有有效焦点：用户还没在编辑器里停下来过，或已切走工程 / 关掉了自动定位。' +
                  '请先问一句「这里」是哪一段，别自己猜位置。'
              }
            ]
          }
        return {
          content: [
            { type: 'text', text: formatFocusNote(focus) },
            { type: 'text', text: `结构化数据：${JSON.stringify(focus)}` }
          ]
        }
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  )

  server.registerTool(
    'see_current_frame',
    {
      title: '看当前画面',
      description:
        '把用户此刻停着的那一帧合成画面当图片返回：它是编辑器里正在显示的那一帧，' +
        '不是素材原片，也不是可能过期的小样。配合 get_focus 用：先知道改哪儿，再看一眼那帧到底长什么样。' +
        '用户说「这个画面的图要换 / 这里的效果不对」时，这一张比任何抽帧都准。只读。',
      inputSchema: {}
    },
    async () => {
      try {
        const r = await apiBytes('/studio/focus/frame', 30_000)
        return {
          content: [
            {
              type: 'text',
              text: '用户此刻停着的那一帧合成画面（512 宽），不是素材原片，也不是可能过期的小样'
            },
            { type: 'image', data: r.bytes.toString('base64'), mimeType: r.mime }
          ]
        }
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  )

  server.registerTool(
    'read_qa',
    {
      title: '读审核报告',
      description:
        '读最新审核报告与 qa 明细的摘要（只读）：轮次、判定、PASS/FAIL/NOT CHECKED、连续不过次数。' +
        '审核只看导出材料，别去猜画面源码里写了什么。',
      inputSchema: {}
    },
    () => guard(() => api('/studio/review-digest'))
  )

  server.registerTool(
    'render_strip',
    {
      title: '列审片材料',
      description:
        '列本轮导出材料（审片拼图 / 手机框景 / 文字框 / 波形 / 频谱 / 文字帧）与它们的 URL。' +
        '只读；画面源码一个字都不给——这是审核的证据边界。',
      inputSchema: {}
    },
    () => guard(() => api('/studio/review-materials'))
  )

  // ===== 干活册与角色 =====

  server.registerTool(
    'get_journal',
    {
      title: '读改动账本',
      description:
        '当前工程 journal.jsonl 的最近条目（新在前）：谁（human/agent/system）改了什么路径、前后值、' +
        '被谁消费过。limit 默认 50（上限 500）；afterId 只取更新的。',
      inputSchema: journalArgsSchema.shape
    },
    ({ limit, afterId }) => guard(() => api(`/projects/journal${qs({ limit, afterId })}`))
  )

  server.registerTool(
    'list_roles',
    {
      title: '读角色卡（自己扮演）',
      description:
        '五张角色卡的原文：策划 / 美术 / 剪辑 / 混音师 / 审核。每张带 label、writes（要不要落盘）、' +
        'studioDomain（写哪一域）、tools（这次该用的工具，名字与本 MCP 的工具同名）、doctrine（硬口径）、instruction（人设）。' +
        '**用法**：按卡片自己扮演——先把 doctrine 当硬约束，再只用 tools 里列出那几条。' +
        'writes=false 的角色只交结论；writes=true 的只写自己那一域（剪辑 = 画面，混音师 = 音频）。' +
        '这是「读卡」，不是「转交」：没有另一个模型在替你干活。',
      inputSchema: {
        role: z
          .string()
          .max(40)
          .optional()
          .describe('只要某一张（planner / artist / editor / mixer / reviewer）；留空给全部五张')
      }
    },
    ({ role }) => guard(() => api(`/agent/roles${qs({ role })}`))
  )

  server.registerTool(
    'create_card',
    {
      title: '生成任务卡（给人粘贴用）',
      description:
        '把当前工程现状 + 契约口径 + 通道规则压成一段 markdown 任务卡（给**人**粘贴到别的对话里用）。' +
        'kind=create 出建片卡（goal 是目标），kind=command 出指令卡（instruction 是原话）。' +
        '你自己已经连着 MCP，一般不需要它——它是给「还没接上工具的对话」用的。',
      inputSchema: {
        kind: z.enum(['create', 'command']).default('create'),
        goal: z.string().optional(),
        instruction: z.string().optional()
      }
    },
    ({ kind, goal, instruction }) =>
      guard(() =>
        kind === 'command'
          ? post('/prompt/command-card', { instruction: instruction ?? '' })
          : post('/prompt/create-card', { goal: goal ?? '' })
      )
  )

  server.registerTool(
    'open_workspace',
    {
      title: '打开工作室页（用户看得见）',
      description:
        '把客户端窗口切到工作室页（画面实时预览 + 时间轴），让用户全程看到你在做什么、画面长什么样。' +
        '**开工时（scaffold 后、动手写源码前）调一次**，别闷头改完才让用户看见。' +
        '只做页面导航，不启动第三方页面或进程；AI 拿不到窗口里的内容。',
      inputSchema: openWorkspaceArgsSchema.shape
    },
    () => guard(() => post('/studio/workspace', { action: 'open' }, 60_000))
  )

  return server
}

async function main(): Promise<void> {
  const server = createServer()
  const transport = new StdioServerTransport()
  await server.connect(transport)
  // stdio 是协议通道：日志只能进 stderr
  console.error(`[takeone-mcp] ready · api=${resolveBase()}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`[takeone-mcp] 起不来：${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  })
}
