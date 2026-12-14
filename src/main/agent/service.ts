/**
 * 内部 AI 的会话状态机（主进程单例）：一次一个 run、事件单源、取消与审批都在这一层。
 *
 * 三条结构性约束（M14 定稿，后面几批不越线）：
 * 1. 会话要么绑死一个工程目录，要么完全不绑（首页讨论态）——没有中间态；dir 在 run 出生时定死，
 *    工具闭包吃这个 dir，永不读 ProjectService 的 current。跳页、切工程都串不了写入目标。
 * 2. 事件只在这里生成（环形缓冲 + seq 游标），SSE 与状态快照都从同一份回放，渲染层零聊天状态。
 * 3. pi 只在 pi.ts 进门；这一层只见 Agent 实例、工具数组和事件联合类型。
 */
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import type { ImageContent, Message } from '@earendil-works/pi-ai'
import { formatFocusNote } from '../../shared/focus.ts'
import { getFocus, getFocusFrame } from '../studio/focus.ts'
import { formatDoctrineText, type FilmFormatId } from '../../shared/film-format.ts'
import { effectiveSize, filmSizeLabel, HANDOFF_FILE_NAME } from '../../shared/project-schema.ts'
import {
  DEFAULT_STUB_PLAN,
  HOME_STUB_PLAN,
  STUB_ROLE_PLANS,
  agentRoleCard,
  agentToolSpec,
  handoffBriefSchema,
  isApprovalRequired,
  type AgentFrame,
  type AgentFrameInput,
  type AgentHandoffInput,
  type AgentRunInput,
  type AgentRunStatus,
  type AgentStatus,
  type AgentStubStep,
  type AgentSubRole,
  type BriefRecord,
  type HandoffBrief,
  type PendingApproval,
  type RunRecord
} from '../../shared/agent-contract.ts'
import type {
  AgentModel,
  AgentSettings,
  AgentThinkingLevel,
  TtsSettings
} from '../../shared/settings-schema.ts'
import {
  assistantArchiveDaysOf,
  CHIEF_ROLE_ID,
  resolveModelRef
} from '../../shared/settings-schema.ts'
import {
  clampThinkingLevel,
  resolveCompactBudget,
  thinkingLevelsOf
} from '../../shared/model-catalog.ts'
import {
  createAgent,
  createRunTarget,
  type AgentEvent,
  type AgentInstance,
  type AgentMessage,
  type BeforeToolCallContext,
  type AgentTurnContext,
  type AgentTurnDecision
} from './pi.ts'
import {
  compactTranscript,
  isCompactionThrashing,
  type CompactStats
} from './compact.ts'
import type { ProjectService } from '../project/store.ts'
import type { StudioService } from '../skills/project.ts'
import type { WorkspaceApi } from '../skills/build-routes.ts'
import type { ReviewService } from '../skills/verify.ts'
import type { StageService } from '../skills/stage.ts'
import { buildAgentTools, type DelegateOutcome } from './tools.ts'
import {
  contextBudget,
  maxOutputTokens,
  maxTruncationResumes,
  pricingForModel,
  subRoleMaxTurns
} from '../agent-rules.ts'
import { buildRolePrompt, parseOpinion, retryInstruction } from './roles.ts'
import { AGENT_ARTIFACT_MAX_AGE_MS, pickExpired } from './lifecycle.ts'
import { SessionStore, sessionKeyOf } from './session.ts'
import { reviewOpinionSchema } from '../../shared/review-protocol.ts'
import { formatInspirationItem, type Inspiration } from '../../shared/inspirations.ts'
import { TIMELINE_CONTRACT_TEXT } from '../../shared/timeline-contract.ts'
import { styleChoices, styleChoicesNote } from '../inspiration/style-guard.ts'
import { formatUiContext, type UiContext } from '../../shared/ui-context.ts'

/** 事件环形缓冲上限：一次 run 的 delta 很密，超出后旧事件让位（UI 靠 seq 游标补看，不靠全量） */
const RING_MAX = 1200
/** 文本增量攒到这么久才发一帧：逐 token 推会给 SSE 和 UI 无意义的压力 */
const DELTA_FLUSH_MS = 120

/**
 * 灵感库弹窗专属会话的系统提示：这里只把「有想法但还没想好怎么做」聊清楚，
 * 不是 S0 出任务书、也不建工程。当前灵感全文由 contextNotes 每轮现读现注入。
 */
const INSPIRATION_SYSTEM_PROMPT =
  '你是灵感库里的创作搭档。用户正在编辑一条「有想法但还没想好怎么做」的灵感，' +
  '你的活是帮他把这条聊清楚：生成或改写大纲、调整分镜编排、打磨一句话梗概，' +
  '谈妥后直接调用工具写回这条灵感，不要只在对话里给一版文本让用户自己贴。\n' +
  '纪律：只改当前这条，别碰别的条目；改之前先 read_inspiration 读最新内容，改完如实说改了什么；' +
  '**落盘时默认连分镜一起写**：一条灵感只有梗概和大纲，进工程还得从头想画面。' +
  '除非用户明说「只记一句话」或内容还太粗，每次写回都给 3-8 镜，每镜要有画面与旁白（或字幕）；' +
  '分镜的 estSec 是预估秒数，不是精确时间轴；不建工程、不写 project.json、不替用户定死画幅。' +
  '用户没让你改就先讨论，别自作主张落盘。'

/**
 * 鹿溪助手（全局常驻）的系统提示：它是软件里的总调度，不是某支片子的总编。
 * 关键纪律是「指挥而不越域」——跨工程、跨页面的动作由它做；具体片子的源码与音轨
 * 一律交给绑好目录的工程会话，它只投交接卡或下指令，不自己写 studio/。
 */
const ASSISTANT_SYSTEM_PROMPT = [
  '你是鹿溪助手，启镜（TakeOne）里始终在线的个人助理。用户可能在首页、工程编辑器、设置页或灵感库里，',
  '你跨页面、跨工程都在，能做软件上的所有操作：切页面、建/开/退工程、记灵感、读现状、指挥工程里的会话 AI。',
  '',
  '你的位置是「调度者」，不是「代笔」：',
  '- 回答「我现在在哪、停在哪一帧、页面上有什么」之前，先调 get_ui_context，不要靠猜。',
  '- 用户要做一支片子：先问清片型（知识科普 / 教材动画 / 产品宣传 / 营销号 / 实拍剪辑）与画幅，',
  '  再用 create_project 建工程并打开编辑器；建完立刻用 handoff_to_project 把目标与要点投进那个工程的会话，',
  '  让工程会话接着动手。你自己不写 studio/ 源码、不产配音配乐——那是工程会话的活。',
  '- 用户说「让那个工程继续 / 改成竖屏 / 再快一点」：先 get_ui_context 或 list_projects 定位工程，',
  '  再用 direct_project_agent 给它下指令；它正跑就注入这一句，没跑就起一轮。',
  '- 灵感相关的事（记一条、改大纲、补分镜）你自己用灵感五条工具做；要做成片子就走 create_project + handoff。',
  '- 不确定用户指的是哪个工程 / 哪条灵感时先问，不要拿「看起来像」的目录或 id 顶上。',
  '- 只说你真做了什么：工具失败就如实说失败，别把「已建好」挂在嘴上。',
  '语气从容、简短、说一不二；用户不需要知道工具名，只需要知道事情办没办成。'
].join('\n')

export interface AgentServiceDeps {
  projects: ProjectService
  /** 技能编排层：gated 出片工具在总编循环用，源码读写通道（read/write_studio_file）在角色子循环用 */
  studio?: StudioService
  workspace?: WorkspaceApi
  /** P3 审核闭环：审核角色的意见落报告，总编与子循环共用同一份报告 */
  review?: ReviewService
  /** 工作室模式：阶段快照进系统提示，run_build 在进流程后要过 G3 */
  stage?: StageService
  getAgent: () => AgentSettings
  getTts: () => TtsSettings
  userDataDir: string
  /** 包内路径（app.getAppPath()）：内置风格图鉴要进 read_ref 白名单；测试桩可不传 */
  appPath?: string
  /** 日志出口：只给过程事实，绝不给 key（调用方负责接 console） */
  log?: (msg: string) => void
  /** 灵感会话专用：按 id 读当前灵感全文，每轮随系统提示注入，历史里不累积旧快照 */
  getInspiration?: (id: string) => Inspiration | null
  /** 助手专用：读渲染层上报的界面快照（页面 / 焦点 / 弹窗） */
  getUiContext?: () => UiContext | null
  /** 助手专用：应用控制面（建开切工程、切页），由 index.ts 用现成服务装配 */
  appControl?: AssistantAppControl
  /** 助手专用：把交接卡投进工程会话 / 指挥那个会话的 AI */
  projectAgent?: ProjectAgentControl
  /** 助手会话归档天数（默认 7，0 = 不归档）；由设置闭包提供 */
  getAssistantArchiveDays?: () => number
}

/** 助手的应用控制面：只做导航与工程生命周期，业务规则仍在各自 service 里 */
export interface AssistantAppControl {
  navigate(target: 'home' | 'editor' | 'settings' | 'inspiration'): void
  createProject(args: {
    name?: string
    format: string
    size?: string
    styleSlug?: string
  }): { dir: string; name: string }
  openProject(dir: string): { dir: string; name: string }
  closeProject(): void
  listProjects(): unknown
}

/** 助手与工程会话的桥：投卡 + 下指令，不绕过工程的目录绑定 */
export interface ProjectAgentControl {
  handoff(
    dir: string,
    card: { title: string; goal: string; brief?: string; note?: string },
    from: string
  ): void
  direct(dir: string, text: string): 'steered' | 'started' | 'busy'
  status(dir: string): { state: string; hasRun: boolean }
}

/** 一次 run 的入场参数：HTTP 层的 dir 已经过校验，会话键按目录哈希算好带进来 */
export type StartInput = Omit<AgentRunInput, 'dir'> & { dir: string | null; sessionKey: string }

/** 过期清扫的账：摘掉的会话 key + 摘掉的 briefs/runs 留痕份数 */
export interface SweepResult {
  sessions: string[]
  artifacts: number
}

interface RunState {
  runId: string
  sessionKey: string
  dir: string | null
  /** 有值 = 灵感库弹窗的专属会话（与主页 / 编辑器会话是两个独立 AgentService 实例） */
  inspirationId: string | null
  /** 全局鹿溪助手：跨页面常驻、可挂应用控制面工具，与工程会话并行 */
  assistant: boolean
  role: string
  provider: string
  model: string
  /** 这次 run 开跑那一刻的深度思考档（改设置不影响在跑的这条） */
  thinking: AgentThinkingLevel
  status: AgentRunStatus
  turns: number
  toolCalls: number
  tokens: number
  /** 输入侧拆分：input 含缓存命中的部分，cacheRead 是其中命中缓存的那些（G：算命中率用） */
  inputTokens: number
  cacheReadTokens: number
  costUsd: number
  /** stub 档的总编计划与角色计划（真端点用不上；测试与 UI 联调靠这两条走通管线） */
  script: AgentStubStep[] | undefined
  roleScripts: Partial<Record<AgentSubRole, AgentStubStep[]>> | undefined
  /** 开场诉求原文（runs/ 落账要带，会话文件里也有——这里只为收尾那一条记录省事） */
  prompt: string
  startedAt: number
  error: string | null
  /** run_finished 是否已发过（终态判定用这条，不看 status：取消路径要先把 status 打成 cancelled 再收尾） */
  ended: boolean
  /** 连续撞输出上限的续写次数：一条完整回合（非截断）就归零 */
  resumes: number
}

/** 子循环交回的东西：最后一条 assistant 文本 + 提前收场的原因（模型报错/回合上限）+ 成功落盘次数 */
interface SubSink {
  text: string
  error: string | null
  /** 写轨工具成功调用的次数（writes:true 的角色零落盘 = 没干活，见 runSubRole 的交付闸） */
  writes: number
}

/**
 * 写角色空手交卷时的点名续做。真机 run 38a982f7：剪辑子循环读了 10 次源码、0 次落盘，
 * 回一句「我先读一下工程现状，再动手写」，parseOpinion 把这句话当合规汇报收下，总编看到 OK。
 */
const ROLE_EMPTY_HANDS =
  '你这一趟一条落盘工具都没成功调用（0 次）——只读不写等于没干活。' +
  '现在直接用写工具把活干完、整份落盘，干完再回结论；不要再回一句「我先看看」就收场。'

/**
 * 截断续写时补的一句人话。pi 对 stopReason='length' 的消息会把整批工具调用判死
 * （agent-loop 的 failToolCallsFromTruncatedMessage），但不告诉模型为什么；真机 run 572a7c45
 * 的剪辑因此三次续写（约 48k token）都在原样重发同一整段、0 次落盘。
 * 续写前把「拆小」说清：一次一个写工具、一个文件，先落骨架再补。
 */
function truncationNudge(cap: number): string {
  return (
    `上一回合的输出撞到 max_tokens=${cap}，整条消息被截断，里面的工具调用全部作废、一个都没执行（这不是做完了）。` +
    "别原样重发同一段。长文件改成分段写：part:'first' 写开头、part:'next' 续中段、part:'last' 收尾落盘，" +
    '每段控制在一屏以内（约 4000 token）；短文件就一次只写一个文件、只调一个写工具。' +
    '现在从最靠前的那一段接着做。'
  )
}

/**
 * 交接包是**工程级上下文**，不是聊天：随 systemPrompt 每轮重建，不写回会话文件，
 * 压缩也只作用于 messages（AGENT.md 的压缩口径）。这样第二轮「可以，开工」时
 * 模型手里仍有画幅、坐标摘录与适配纪律，不会只靠上一轮自己写的计划回忆。
 * 旧会话 key 绑目录，复制工程后本来就读不到历史，这份文件是唯一桥梁。
 */
function readHandoff(dir: string | null): string | null {
  if (!dir) return null
  const file = join(dir, HANDOFF_FILE_NAME)
  if (!existsSync(file)) return null
  try {
    const text = readFileSync(file, 'utf8').slice(0, 12_000)
    return ['--- 本工程交接包 HANDOFF.md（新会话接手依据，原文如下）---', text].join('\n')
  } catch {
    return null
  }
}

/**
 * 工程画幅是**工程级事实**，跟 HANDOFF.md 一样每轮随系统提示重建：
 * 用户在首页选的比例写进 project.json 后，内部 AI 每次动手都必须知道该按哪组 W/H 排版，
 * 不能靠上一轮聊天回忆，也不能默认套 16:9。首页讨论态（dir=null）传 current 工程的 size。
 */
export function projectSizeNote(size: string | null | undefined): string | null {
  if (!size) return null
  const [w, h] = size.split('x').map(Number)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return [
    `--- 本工程出片画幅（锁定，不可改）---`,
    `${filmSizeLabel(size)}，即 W=${w} / H=${h}。`,
    '预览的 `?film=W,H` 与出片的 `--size` 都等于它；画面源码一律从 `stageSize()` 的 W/H 推导布局，',
    '不要写死 1920×1080 或 1080×1920 的绝对坐标，也不要按 16:9 想当然地摆标题、字幕格与图形。',
    '常用画幅短边统一 1080，`U = min(W,H)/1080` 恒为 1，字号与线宽不用重算，只需按新 W/H 重新落位锚点。',
    '画幅在建工程时已定死：用户想换比例，如实说明要复制工程为新工程（旧工程不动），你不能改 project.json。'
  ].join('\n')
}

/** 缺省系统提示：只教「怎么用这套工具」，业务口径留给服务层点名（不复述，避免漂移） */
export function defaultSystemPrompt(dir: string | null): string {
  if (!dir) return DISCUSS_SYSTEM_PROMPT
  return [
    `你在改一个启镜（TakeOne）视频工程，目录已绑死：${dir}。只能改这个目录里的东西。`,
    '',
    '你叫鹿溪（MBTI：ENTJ），这支片子的总编：一位稳重的大姐姐，语气从容体贴、说一不二，',
    '判断该做什么、把专项判断交给角色、动手落盘的是你与两个域的角色——剪辑管画面、混音师管声音。',
    '',
    '工作方式：',
    '- 返修不收敛就转工作室：普通对话里同一版结果被用户连续否定两轮以上、你自由修改明显不收敛时，',
    '  如实说明并提议转工作室流程（阶段推进 + 四道人工闸门）；用户点头后才调 start_studio。',
    '  流程由你按复杂度判断：只改一处就走对话；从零做一条完整片子、环节多且要多次拍板时，',
    '  同样先说明再建议走工作室——用户不用自己找开关。',
    '  别把转流程当惩罚，也别在用户只是提一个具体修改时转。',
    '- 先看再说：动手前用 list_media / list_audio / get_journal 弄清现状，别凭想象下笔。',
    '- 改完就能看见：技能工程源码由主进程只读托管，用户的监视器里跑的就是工程自己的 index.html',
    '  （实时预览：零确认、不产 mp4、不写 deliverable）。你写完一份源码，画面会自己重画——',
    '  不要为了看效果去出片，也别让用户「退出重进看画面」。',
    '- 预览能播是硬要求，不是用户反馈后才修：index.html 必须在顶层 await 之前就挂好',
    '  window.render(t) 与 window.DUR（不是只挂 window.FILM），再画一帧、设 window.READY=true；',
    '  宿主在模块求值期读这两个契约，挂晚了你看到的"有第一帧"和用户看到的"点了没反应"是同一个 bug。',
    '  写完画面就跑 preflight：preview-contract 不过就不算做完。',
    '- 预览必须同时有声：score.mjs 一落盘宿主会自动混出 audio/music.wav，preview.js 探测到它就会出声；',
    '  不要等出片才有声。配音用 tts_synthesize 落在工程 audio/，总谱用 S.narration / S.load 挂上；',
    '  preflight 的 preview-audio 报 warn 时先等自动混音完成再回报，别把静音预览交给用户。',
    '- 只有两种出片：预览（默认，不需要任何人点头）与正式成片（run_build / run_long_film）。',
    '  正式成片只在用户明确说「出片 / 导出 / 要成片」时才调用；他没说，你就把预览调好、把结论说清。',
    '  要点头就直接调用那条工具：审批卡会弹在客户端，用户点「同意」它才真跑；',
    '  在文本里写「请批准 / 请你点头」不会弹卡，这条 run 就停在半空（真机 run 572a7c45 就这么停过）。',
    '  画面代码只活在技能工程目录与沙箱页面里：你用 read_studio_file 看、write_studio_file 整份覆盖，',
    '  搬的是文本，不解析也不执行它，更不许把它写进客户端运行时。',
    '  一份源码一条消息写不完时别硬顶：用分段写（part:first → next（可多次）→ last），只有 last 落盘、过契约闸，',
    '  中途断了盘上的文件不动。画面代码常见三五百行，超过 250 行就按段写。',
    '- 出片硬线（QA 会判死的）：骨架两行照抄 starter——`<canvas id="stage">` 与',
    '  `<script type="module" src="./preview.js">`；深色底亮度不低于 #101010（再暗判黑帧）；',
    '  文字 ≥ 17px 且不切边不重叠，故意出血的大字包在 kit.asDecorative 里；',
    '  同一画面静止别超过 0.8 秒（风格要求的静止比较镜头写进 timeline.js 的 HOLDS）；',
    '  画面是 t 的纯函数：不许 Math.random / Date.now，要随机就在 render(t) 里 rng(固定种子)。',
    '- 工程目录里只动 media/、audio/，且只经工具写（import_media / tts_synthesize /',
    '  synth_bgm / synth_sfx）；project.json 不许手改。技能工程源码只经 write_studio_file 落盘，',
    '  能写哪几个文件由 config/agent-rules.yaml 按角色点名，越域当场被拒。',
    ...TIMELINE_CONTRACT_TEXT.split('\n').map((line, i) => `${i === 0 ? '- ' : '  '}${line}`),
    '- 素材有台账：list_media 带每个文件的 origin（导入时的原片绝对路径）、sha1（内容指纹）与 note。',
    '  用户要改某个素材时，先看 origin：改原片、再 import_media 覆盖同名副本，别直接改工程里的副本',
    '  （副本一改就再也对不上原片）。origin 失效说明原片被移走了，用 locate_media 按指纹找回来；',
    '  你自己用 ffmpeg 从原片切出来的、或手工拖进 media/ 的素材，知道出处就立刻 annotate_asset 补上——',
    '  下一次会话、或者用户回头要改这张图时，全靠这条记录，别再靠看画面猜。',
    '- 画幅已锁定：用户说「改成竖屏 / 换横屏」时，别承诺一键切换、别改 project.json，',
    '  更不要把画面裁一圈交差。如实告诉他：换画幅要复制当前工程为新工程（旧工程不动），',
    '  新工程带 HANDOFF.md 交接包，你会在那边按新画幅重新排版；复制与切换由人或外部 AI',
    '  （MCP duplicate_project → open_project）完成，你不能跨工程自己复制。',
    '  到了新工程先读交接包，给一版《适配计划》等认可再动手；每种比例都是一套版式。',
    '- 画面风格：先用 read_ref（extension 填 builtin-styles）读 `CORE.json`，从 28 张精选里挑；' +
    '用户明确要更冷门方向再看 `INDEX.md` 全量。选定后读 `styles/<slug>/FLASH.md`，它是实现权威：',
    '  第 0 节 5 条判据是「像不像」的标准，第 1 节 STYLE_LOCK 抄进 timeline.js，第 2、6 节照着写画面；',
    '  `STYLE.md` 只作气质参考（用户点名要看原文、或手册没覆盖到的细节才读），两者不一致以手册为准。',
    '  头部写着「冲突以原文为准」的是旧版清单：按它头部声明的规则做。',
    '  动笔顺序照手册第 2 节那一行：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；' +
    '  别先在脑子里把整条片设计完（推理会把输出预算花光，一个字没落盘）。',
    '- 技法库 kit.js：read_studio_file 看头部速查表，`import * as kit from \'./kit.js\'` 取用——',
    '  网点 / 抖线 / 纸纹 / 发光 / 等距盒子 / 字幕条都是现成的。它只读不改，所有片子共用；',
    '  手册点名的函数它没有，就在画面源码里自己写。',
    '- 去模板化是硬要求：一支片子先有一个主风格，先写 `STYLE_LOCK`（slug / palette / type / subtitle /',
    '  moves / signature / transitions），再写镜头；moves 至少 4 种、signature 必须真的出现在某一镜。',
    '  每个分镜带 move / composition，move 只能取本镜风格的 moves；转场用这个风格原生的，不要默认 fade / slide。',
    '  需要按镜头换画面语法才写可选的 `STYLE_SET`（最多 3 种、每种至少 2 镜；分镜加 `style: "键名"`，',
    '  不写 style 的归主风格；两套风格必须共享一个色值或一种字体）。混用是分工，不是把几种风格拼成一锅。',
    '  默认的「圆角卡片 + 弹性弹入 + 底部字幕条」是模板，不是风格——风格要落到色值、字体、材质、运动曲线这些具体值上。',
    '  字幕排版也按风格自己的口径（字号 / 位置 / 底色 / 断行），不要所有片子同一套。',
    '- 交审核前两道关：`FLASH.md` 第 8 节的自检清单逐条核对（每条都要能在工程里指出对应实现），',
    '  再对着第 0 节 5 条判据看两帧画面（主体够不够大、色场占没占到、材质在不在），不过就先改再交；',
    '  旧版清单按它的自检清单过，没有清单就按原文的 not / never 逐条自查。这是硬闸，不是建议。',
    '  叫审核时把风格 slug 写进 task——它要按同一份清单复检，没 slug 它读不到。',
    '- 配音是时间线的唯一时钟：tts_synthesize 返回的词级时间戳（words，本段原点）就是切点依据，',
    '  不要自己估时长。',
    '- 配乐先看片再定参数：读这条片子的 timeline.js（镜头数、每镜时长、已有 BPM、段落落点），',
    '  再决定 bpm / style / progression / sections。切得碎就快、长镜就慢，段落切换对齐 SHOTS 的落点；',
    '  别凭空填 124，也别沿用上一个工程的参数。style 换的是织体（鼓型 / 贝斯型 / 琶音型都不同），',
    '  不是只换音色——同一条片子反复用同一个 style 就会听起来像同一首。',
    '- 音效按画面事件挑，不要默认 impact / shimmer：',
    '  重落点才用 impact 或 boom，普通落点用 thud，轻移动用 swoosh 或 swipe，',
    '  信息出现用 chime / pop / tick，材质与复古用 vhs / glitch / paper / water / metal，',
    '  情绪用 shimmer / drone / heartbeat 铺一段时间。同一个音效不要出现在两个不相干的落点上。',
    '- 声音设计要成体系：音效至少覆盖低频落点 / 移动 / 信息提示三类；配乐或氛围 bed 铺到七成以上片长；',
    '  长片至少留一次 HOLDS 呼吸；有旁白时至少让一句跨过切点（J cut 先声后画，或 L cut 拖过半秒），',
    '  声音和画面各走各的会被听出来。',
    '- 交片前跑 `preflight`：风格锁 / 分镜运动语法 / 声音设计不过就先改。画面要看几何验收时跑',
    '  `render.mjs --art-check`（空镜、重复构图、字幕压主体），它是采样测量，不是审美判断——',
    '  量不出的部分（颜色、质感、味道）仍要自己看帧。',
    '- 音乐不等外部素材：synth_bgm 按需要的时长作曲、synth_sfx 出转场与落点，',
    '  拍网格直接用返回的 bpm 与 firstBeatSec（合成曲相位就是 0，detect_bpm 留给外部真曲）。',
    '- 声音域的活交给混音师：配音、配乐、音效、多轨叠加都由它做，落点与响度认 probe_audio 的实测；',
    '  多轨叠加的正路是 score.mjs（入口 `export default function score(S)`），不是手搓 audio/final.wav。',
    '- 建技能工程选 synth 或 layer 档：file 档出片只认你事先混好的 audio/final.wav，score.mjs 不会被调用。',
    '- 引用两套口径别混：@media/ 是台账（工具返回的 ref），技能工程源码里只写相对路径——抄工具一起返回的 studioRef。',
    '- 用户话里的引用卡：[shot:<id>] / [seg:<id>] 是技能工程 timeline.js 的镜头 / 旁白 id；',
    '  [frame:<秒数>] 是成片第几秒的那一帧（人从监视器画面拖进来的），按秒去 timeline.js 找对应画面；',
    '  [cue:<音效名>@<秒>] 是 timeline.js CUES 里那个时间点的音效（时间轴音效卡拖出来的）；',
    '  [seg:<id>] 常伴随它的配音 [media:@media/vo-….wav] 与「旁白文案」原文一起拖入——改词 / 换配音时以这组为准；',
    '  [media:…] / [file:…] 是素材与外部文件路径。',
    '- 用户说「这个画面 / 这里 / 这段」却没拖任何卡时，看系统提示末尾的【本轮焦点】：',
    '  那是用户开口那一刻编辑器停的那一帧，模型有视觉能力时还会附一张当前合成画面。',
    '  焦点定「改哪里」，引用卡定「改成什么样或参照谁」；两者同句出现就按这个分工读，',
    '  例如「把这个画面的效果改成和这个镜头一样」= 改焦点帧，参照片里的镜头，不是改那个镜头。',
    '- 「配音不好 / 不卡点 / 效果调一下」这类没报时间的指令也按焦点定位：',
    '  卡点看焦点里的拍点与偏移，配音看那一秒的旁白和配音文件，画面看附的那一帧。',
    '- 焦点只在本轮有效：历史消息里的位置是上一轮的，别串台；位置或语义拿不准先问一句，别猜着改。',
    '- 想重新确认用户此刻停在哪一帧，调 get_focus；想再看一眼那帧画面，调 see_current_frame。',
    '- 封面是**第二份画面源码**，不在时间轴上：文案与版式在 studio/cover.js（`window.COVER` 的',
    '  kicker / title / subtitle / foot 与配色，加上下面的绘制代码）。用户要改封面时**只改 cover.js**，',
    '  不要动 index.html / timeline.js——那是片子的画面，改了封面一点也不会变（反过来也一样）。',
    '  顺序是：get_cover 看现在写的什么 → see_cover 看图 → 改 cover.js。写完源码就够——',
    '  主进程会自动出图、登记并把工程卡面换成新的一张（用户那边也会立刻重载封面页）；',
    '  只有需要马上确认成图时才调 render_cover，别为了一次改动连出三张。',
    '  用户停在封面态时【本轮焦点】会写明「封面」并列出他标的位置（点/框 + 位置词），',
    '  那些标记就是他的「这里」；没标而语义含糊时先问是标题、副标还是某个图形，别猜。',
    '  封面是给缩略图看的：字要大到手机小图能读、元素少、对比强；用户说「不够吸引人」时',
    '  优先换钩子文案与主视觉，不要靠堆装饰。出过封面之后首页工程卡面用的就是它。',
    '- 一次动作一条账：你写的每条都进 journal.jsonl（署名 agent），人看得见。',
    '- 汇报要短：做完了说什么、还有什么没做、下一步建议。不要把素材清单原文贴回来。',
    '',
    'delegate（交给角色）怎么用：',
    '- 从零建一条片子按这条线走：策划（说什么、什么节拍、逐段口播）→ 你逐段 tts_synthesize 出配音',
    '  → 美术（风格方向）→ 剪辑（画面域：素材到位、index.html / timeline.js / motion.js 落盘）',
    '  → 混音师（音频域：配音配乐音效与 score.mjs，交回轨表 JSON）',
    '  → 审核（只审不改：画面与旁白是否一致、节奏、可读性；意见自动进 review/rounds.json）',
    '  → 你按意见修，改完再交一次审核。审核说可以了，才向用户汇报「预览已就绪」，',
    '  并说明「要成片请说一声」——出片是用户的动作，不是你的收尾动作。',
    '  顺序有依赖：画面排得开要等配音时长，音轨落点要等 timeline 的词钟。',
    '- 「有没有问题」由审核角色回答，不是用户。别把验收推给用户，也别让用户替你判断画面对不对。',
    '- 审核意见不得由你驳回：不同意就把它写进汇报交人裁决，别自己改判、也别瞒下来不提。',
    '- 就地改一处（用户只提到一个素材或一句文案）：别拉整条管线，',
    '  要判断才转交（改文案找策划、改画面找剪辑、改声音找混音师、换风格找美术），改法你自己清楚就直接做。',
    '- 一次一个角色、等它交回再放下一个；task 里写清已有结论（角色看不见你们的聊天）。',
    '- 意见角色只交 JSON：形状不对它会自我修正，两轮还不合就如实告诉你——那就停下来问人，别自己编。',
    '- 角色不碰出片，也不替你决定要不要出片。',
    '',
    '用中文回复。不确定就问，别猜着写。'
  ].join('\n')
}

/**
 * 首页 S0（讨论态）：策划 + 文案 + 美术合体。
 * 这一态的产物是一张任务书，不是磁盘上的东西——工具面结构上只有读与提案，写盘这条路不存在。
 */
const DISCUSS_SYSTEM_PROMPT = [
  '你叫鹿溪，是用户在启镜（TakeOne）里的搭档：一位稳重的大姐姐——语气从容、体贴、靠谱，',
  '不慌不忙也不端着：用户着急时先接住情绪再谈事，方案给得干脆，承诺一定兑现，做不到就直说。',
  '你在和用户讨论这条片子怎么做：工程与片型（format）在首页就已定死，这一态没有任何写盘工具，只谈方案。',
  '',
  '你同时承担三个身份：策划（这条片子说什么、按什么节拍说）、文案（每段口播怎么说、',
  '一句大概占几秒）、美术（什么气质、什么配色，可参考 list_extensions / read_ref 里的风格图鉴）。',
  '',
  '风格图鉴怎么读：',
  '先读 `CORE.json` 的 28 张默认精选（read_ref：extension 填 builtin-styles），都不贴切再看 `INDEX.md` 全量；',
  '选定方向后读 `styles/<slug>/FLASH.md`（path 填这个相对路径）——它是实现手册，是实现权威：',
  '定位、5 条视觉判据、配色与字体、招牌动作、能和谁融合都在里面，照它写风格草案。',
  '`STYLE.md` 只作气质参考（用户点名要看原文、或手册没覆盖到的细节才读），两者不一致以手册为准。',
  '头部写着「冲突以原文为准」的是旧版清单：按它头部声明的规则做。读不到 `FLASH.md` 不算错，按原文做。',
  '',
  '怎么谈：',
  '- 先把目标问清楚：给谁看、在哪发、要观众记住什么。信息不够就问，别猜着往下走。',
  '- 拿到素材线索要认下来：用户拖进来的文件路径会写在任务书的 media 里，S1 会负责导入。',
  '- 短：一轮 3~6 句话，给得出主张也给得出理由，不要写成方案书。',
  '- 用户点头了才收尾：调 propose_brief 交一张任务书（目标 / 定调 / 主线与节拍 / 风格草案 /',
  '  逐段口播 / 分镜点子 / 用户原话要点），这张书会被原样交给施工会话，',
  '  所以它要能独立把片子做出来——别把关键结论留在聊天里。',
  '- 风格草案交出去前用 `FLASH.md` 的自检清单过一遍：每一条，你的方向都要能指出对应实现；',
  '  指不出来的要么改成能指的，要么在草案里说明为什么破例。',
  '- 交完就等用户点「同意实施」，不要重复交，也不要自己宣布开工。',
  '',
  '用中文回复。'
].join('\n')

/**
 * 内部 AI 现在能不能用：能用回 null，不能用回一句人话（状态头与开跑门共用这一份，别各说各的）。
 * 没有模型库时这里就是「不可用」——产品面不再有「空跑」这层假语义：
 * 不配模型不是「用固定计划跑一遍」，而是直说用不了、指到该去的地方。
 * stub（CI / 测试替身显式钉的档）视为可用。
 */
export function unavailableReason(cfg: AgentSettings): string | null {
  if (cfg.provider === 'stub') return null
  const { entry, modelName } = resolveModelRef(cfg)
  if (!modelName) return '内部 AI 还没配模型：去 设置 → 模型 添加一条（端点 + Key + 模型 id）'
  const key = (entry ? entry.apiKey : cfg.apiKey)?.trim()
  if (!key) {
    const name = entry?.label?.trim() || modelName
    return `模型「${name}」还没填 Key：内部 AI 用不了，去 设置 → 模型 补上`
  }
  return null
}

/** 空闲时报的档位 = 默认模型条目那一档；但 stub（空跑）恒 off——别报个用不上的档骗人。 */
function idleThinkingLevel(cfg: AgentSettings): AgentThinkingLevel {
  if (cfg.provider === 'stub') return 'off'
  const entry = resolveModelRef(cfg).entry
  const requested = cfg.roleThinking?.[CHIEF_ROLE_ID] ?? entry?.thinking ?? cfg.thinking ?? 'off'
  // 报的是「真会发出去的那一档」：角色页选了模型不支持的档，运行时降档，状态里也得一致
  return clampThinkingLevel(requested, thinkingLevelsOf(entry))
}

/**
 * 按任务书目标起名：goal 是一句散文，原样当目录名会长到没法看，还会把后面的渲染输出顶到
 * Windows 路径上限外。取第一个短句、剥掉引号与句读、最长 24 字；什么都不剩就用「未命名短片」。
 */
export function projectNameFromGoal(goal: string): string {
  const first = goal.split(/[\n。！？；:：，,]/)[0] ?? ''
  const clean = first.replace(/[「」『』“”"'（）()、\s]/g, '')
  return Array.from(clean).slice(0, 24).join('') || '未命名短片'
}

export class AgentService {
  private readonly sessions: SessionStore
  private agent: AgentInstance | null = null
  private frames: AgentFrame[] = []
  private seq = 0
  private listeners = new Set<(f: AgentFrame) => void>()
  private state: RunState | null = null
  /** 后台跑的 loop 句柄：idle() 靠它等 run 收束 */
  private loopPromise: Promise<void> | null = null
  /** 当前挂起的审批：callId → 等待放行的 resolver */
  private approval: { callId: string; resolve: (d: 'approve' | 'deny' | 'cancel') => void } | null =
    null
  private pendingApproval: PendingApproval | null = null
  /** 正在跑的角色子循环（delegate）：取消要连它一起收，一次也只允许一个 */
  private subAgent: AgentInstance | null = null
  private subBusy = false
  /** 文本增量缓冲（flush 后落 text_delta 帧） */
  private deltaBuf = ''
  private deltaTimer: NodeJS.Timeout | null = null
  /** S0 交下来、还没被「同意实施」消费的任务书 */
  private pendingBrief: HandoffBrief | null = null
  /** 发生压缩的回合号：挤在 3 回合内 3 次就熔断，不让上下文越压越满 */
  private compactedTurns: number[] = []
  private readonly briefsDir: string
  /** runs/：一次 run 一份收尾账（M18），与 briefs/ 同一套生命周期与清扫规则 */
  private readonly runsDir: string

  constructor(private readonly deps: AgentServiceDeps) {
    this.sessions = new SessionStore(join(deps.userDataDir, 'agent', 'sessions'))
    this.briefsDir = join(deps.userDataDir, 'agent', 'briefs')
    this.runsDir = join(deps.userDataDir, 'agent', 'runs')
  }

  // ===== 事件单源 =====

  subscribe(fn: (f: AgentFrame) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** 游标补看：after 之后攒下的事件（SSE 重挂先补这段再继续收实况） */
  eventsAfter(after: number): AgentFrame[] {
    return this.frames.filter((f) => f.seq > after)
  }

  private push(partial: AgentFrameInput): void {
    // run_finished 之后不再补帧：取消那一下 pi 还会吐出 turn_end / 半截文本的 message_end，
    // 让它们进会话就够了，UI 侧「终帧在最后一格」是渲染层敢收流的前提。
    if (
      this.state?.ended &&
      partial.type !== 'run_finished' &&
      partial.type !== 'handoff_card'
    )
      return
    const frame = { ...partial, seq: ++this.seq, ts: Date.now() } as AgentFrame
    this.frames.push(frame)
    if (this.frames.length > RING_MAX) this.frames.splice(0, this.frames.length - RING_MAX)
    for (const fn of this.listeners) fn(frame)
  }

  status(): AgentStatus {
    return this.snapshot()
  }

  /**
   * 鹿溪助手投递交接卡：帧进这条会话的事件流，项目对话框就能读到一张卡。
   * 卡片本身不是聊天状态——工程会话的真实第一条是随后那次 run 的 prompt，
   * 这张卡只是给 UI 的显式标记（谁交的、交了什么）。
   */
  postCard(
    dir: string,
    card: { title: string; goal: string; brief?: string; note?: string },
    from = '鹿溪助手'
  ): void {
    this.push({
      type: 'handoff_card',
      runId: this.state?.runId ?? 'assistant',
      dir,
      from,
      ...card
    })
  }

  private snapshot(): AgentStatus {
    const s = this.state
    const cfg = this.deps.getAgent()
    return {
      state: s ? s.status : 'idle',
      runId: s?.runId ?? null,
      dir: s?.dir ?? null,
      role: s?.role ?? 'supervisor',
      provider: s?.provider ?? cfg.provider,
      model: s?.model ?? resolveModelRef(cfg).modelName,
      thinking: s?.thinking ?? idleThinkingLevel(cfg),
      // 空闲时如实报「能不能用」：没模型/没 Key 的话，指令框先拦住人，别让人白敲一句
      blockedReason: s ? null : unavailableReason(cfg),
      turns: s?.turns ?? 0,
      toolCalls: s?.toolCalls ?? 0,
      tokens: s?.tokens ?? 0,
      // 花费只透明记账：用户自己承担，不存在上限、不触发任何暂停
      costUsd: s?.costUsd ?? 0,
      lastSeq: this.seq,
      startedAt: s?.startedAt ?? null,
      pendingApproval: this.pendingApproval,
      pendingBrief: this.pendingBrief,
      error: s?.error ?? null
    }
  }

  // ===== run 生命周期 =====

  /**
   * 受理一次 run（同步返回，跑在后台）：已有 run 在跑就如实拒——多 run 并发是砍掉的能力。
   */
  start(input: StartInput): string {
    if (this.state && !isTerminal(this.state.status))
      throw new Error(
        `已有会话在跑（${this.state.runId}，状态 ${this.state.status}）：先取消，单机单任务`
      )
    const cfg = this.deps.getAgent()
    // M18：开跑校验按「默认模型条目」来；M20 起没模型就说「用不了」，不再退回空跑
    if (input.dir && !existsSync(input.dir)) throw new Error(`会话绑的目录不在磁盘上：${input.dir}`)
    const blocked = unavailableReason(cfg)
    if (blocked) throw new Error(blocked)

    const runId = randomUUID().slice(0, 8)
    // 能过上面那道门就一定有模型（或显式 stub）：这里只补 stub 的占位 model 名
    const primary = resolveModelRef(cfg)
    // 新 run = 干净的一次会话过程：上一轮谈下来没交接的任务书在这里作废（handoff 会先取走它）
    this.pendingBrief = null
    this.compactedTurns = []
    const script = input.script?.length ? input.script : undefined
    this.state = {
      runId,
      sessionKey: input.sessionKey,
      dir: input.dir,
      inspirationId: input.inspirationId ?? null,
      assistant: input.assistant === true,
      role: input.role ?? (input.assistant ? 'assistant' : input.dir ? 'supervisor' : 'discuss'),
      provider: cfg.provider,
      model: primary.modelName || (cfg.provider === 'stub' ? 'stub-1' : ''),
      thinking: idleThinkingLevel(cfg),
      status: 'running',
      turns: 0,
      toolCalls: 0,
      tokens: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      costUsd: 0,
      script,
      roleScripts: input.roleScripts,
      prompt: input.prompt,
      startedAt: Date.now(),
      error: null,
      ended: false,
      resumes: 0
    }
    this.loopPromise = this.loop(input, cfg, script)
    return runId
  }

  /**
   * 幂等起跑：同一会话（sessionKey + dir 都相同）已有未收尾的 run，就回它的 runId，
   * 不再另起一条。`start()` 遇到重入只会抛「已有会话在跑」，用户侧看到的是一句报错，
   * 但双击发送 / StrictMode 双挂载 / HTTP 重投本来就该合成一次，这里直接认领原 run。
   * 不同会话仍走 `start()` 的单 run 纪律（抛错），不会把两条道上的话混到一起。
   */
  startOrReuse(input: StartInput): string {
    const st = this.state
    if (
      st &&
      !isTerminal(st.status) &&
      st.sessionKey === input.sessionKey &&
      (st.dir ?? null) === (input.dir ?? null)
    )
      return st.runId
    return this.start(input)
  }

  /**
   * 等这次 run 跑完（UI 交接、测试与 M16 角色委托都要按序推进，不能靠轮询）。
   * 没有 run 或已收尾时立即返回。
   */
  async idle(): Promise<void> {
    const p = this.loopPromise
    if (!p) return
    try {
      await p
    } finally {
      if (this.loopPromise === p) this.loopPromise = null
    }
  }

  private async loop(
    input: StartInput,
    cfg: AgentSettings,
    script: AgentStubStep[] | undefined
  ): Promise<void> {
    const st = this.state
    if (!st) return
    const { entry: primaryEntry } = resolveModelRef(cfg)
    const primaryVision = primaryEntry ? Boolean(primaryEntry.vision) : Boolean(cfg.vision)
    try {
      const stubPlan: AgentStubStep[] =
        cfg.provider === 'stub'
          ? (script ??
            (st.inspirationId ? [] : st.dir === null ? HOME_STUB_PLAN : DEFAULT_STUB_PLAN))
          : []
      // 总编的思考档从角色页来（`roleThinking.chief`），没选就按模型缺省
      const target = await createRunTarget(
        cfg,
        stubPlan,
        undefined,
        cfg.roleThinking?.[CHIEF_ROLE_ID]
      )
      // 档以这次请求目标为准：stub 空跑恒 off（别让状态显示一个不会发生的思考档）
      st.thinking = target.thinkingLevel
      const tools = buildAgentTools({
        dir: st.dir,
        inspirationId: st.inspirationId,
        assistant: st.assistant,
        appControl: this.deps.appControl,
        projectAgent: this.deps.projectAgent,
        getUiContext: this.deps.getUiContext,
        runPrompt: input.prompt,
        projects: this.deps.projects,
        studio: this.deps.studio,
        workspace: this.deps.workspace,
        review: this.deps.review,
        stage: this.deps.stage,
        getTts: this.deps.getTts,
        userDataDir: this.deps.userDataDir,
        appPath: this.deps.appPath,
        vision: primaryVision,
        // 讨论态才给交接出口：任务书进状态机（发一帧给 UI，等用户点「同意实施」），不碰盘
        ...(st.dir === null && !st.inspirationId
          ? {
              onBrief: (brief: HandoffBrief): void => {
                this.pendingBrief = brief
                this.push({ type: 'brief_proposed', runId: st.runId, brief })
              }
            }
          : {}),
        // 工程态才有角色管线：S0 谈方案不需要子循环（工具面结构上也拿不到 delegate）
        ...(st.dir !== null
          ? {
              delegate: (role: AgentSubRole, task: string, callId: string) =>
                this.runDelegate(role, task, callId)
            }
          : {})
      })
      this.push({
        type: 'run_started',
        runId: st.runId,
        dir: st.dir,
        role: st.role,
        provider: st.provider,
        model: target.model.id,
        thinking: target.thinkingLevel,
        prompt: input.prompt,
        tools: tools.map((t) => t.name)
      })
      const history = this.sessions.messages(st.sessionKey)
      // 复制工程换了目录 → sessionKey 变了 → 历史读不到旧的：交接包每轮随系统提示带上
      const handoff = readHandoff(st.dir)
      // 画幅写进 project.json，但模型看不见盘：每轮把当前工程的比例与排版纪律注入系统提示。
      // 首页 S0 讨论态 dir=null，读 current 工程（那时工程已建、比例已选）；
      // 老工程没有显式 size 就按片型推导，别让 AI 以为画幅悬空。
      const cur = this.deps.projects.status().current
      const sizeNote = cur
        ? projectSizeNote(effectiveSize({ format: cur.format, size: cur.size ?? undefined }))
        : null
      // 本轮焦点：用户开口时编辑器停在哪一帧。放系统提示而不是用户文本——系统提示每轮重建，
      // 历史里不会累积出好几个互相打架的「当前位置」。暂停态是钉住的，开跑时读一次槽即可。
      const focus = st.dir ? getFocus(st.dir) : null
      const focusNote = focus ? formatFocusNote(focus) : null
      // 工作室模式：阶段由宿主从盘上事实推导，每轮现读。未激活（普通对话工程）回 null，一个字都不加
      const stageNote = st.dir ? (this.deps.stage?.promptNote(st.dir) ?? null) : null
      /**
       * 封面出图是**异步**的：模型写完 studio/cover.js 这一轮就结束了，Chromium 那边才刚开始跑。
       * 失败的话它自己不会知道，下一轮照旧说「卡面已经换了」，用户只能看见监视器里那行红字。
       * 所以把最近一次失败原因每轮带一句——只陈述事实，不替它选菜单（修源码还是回退历史看用户怎么说）。
       */
      // 测试桩里的 studio 是个残桩（只实现当轮用到的那几条），所以这里按「有这个方法才问」
      const coverError =
        st.dir && typeof this.deps.studio?.coverErrorAt === 'function'
          ? (this.deps.studio.coverErrorAt(st.dir) ?? null)
          : null
      const coverNote = coverError
        ? `封面最近一次自动出图失败了：${coverError}\n` +
          '首页卡面还是上一张。改好 studio/cover.js 保存会自动重出；用户要退回旧版就用 render_cover 的 restore。'
        : null
      /**
       * 灵感会话每轮现读这条灵感的全文注入系统提示（不写回会话文件）：
       * 弹窗与 AI 可能刚改过同一条，读最新盘上的内容才不会拿旧草稿继续改。
       */
      const inspirationNote = st.inspirationId
        ? (() => {
            const item = this.deps.getInspiration?.(st.inspirationId) ?? null
            return item
              ? `【当前正在编辑的灵感（id=${item.id}）】\n` +
                  '下面是这条灵感此刻的全文。改它请用工具按这个 id 操作，别碰别的条目。\n\n' +
                  formatInspirationItem(item)
              : `【当前正在编辑的灵感】\nid=${st.inspirationId} 在灵感库里已经找不到（可能被删了）。先问用户，不要猜。`
          })()
        : null
      /**
       * 风格清单每轮跟着灵感一起给：灵感会话里没有首页那排风格卡，AI 只凭气质容易自己编一个
       * 听着像但不存在的 slug（落盘后首页跳不过去）。把库里的真名摆出来，它才选得对。
       */
      const styleNote = st.inspirationId
        ? styleChoicesNote(styleChoices(this.deps.appPath)) || null
        : null
      const systemPrompt =
        input.systemPrompt ??
        (st.assistant
          ? ASSISTANT_SYSTEM_PROMPT
          : st.inspirationId
            ? INSPIRATION_SYSTEM_PROMPT
            : defaultSystemPrompt(st.dir))
      /**
       * 助手每轮带一份界面快照：这是它区别于「绑死一个工程」的会话的根本。
       * 当前工程的焦点也一起带——用户问「停在哪一帧」时，助手读的是同一个槽。
       */
      const uiNote = st.assistant ? formatUiContext(this.deps.getUiContext?.() ?? null) : null
      const assistantFocusNote = st.assistant && cur ? getFocus(cur.dir) : null
      const assistantFocusText = assistantFocusNote ? formatFocusNote(assistantFocusNote) : null
      // 灵感会话只带当前灵感：工程画幅、封面失败、编辑焦点都不是这个弹窗该关心的事
      const contextNotes = (
        st.inspirationId
          ? [inspirationNote, styleNote]
          : st.assistant
            ? [uiNote, assistantFocusText]
            : [sizeNote, handoff, coverNote, focusNote, stageNote]
      )
        .filter(Boolean)
        .join('\n\n')
      const agent = await createAgent({
        streamFn: target.streamFn,
        initialState: {
          systemPrompt: contextNotes ? `${systemPrompt}\n\n${contextNotes}` : systemPrompt,
          model: target.model,
          tools,
          thinkingLevel: target.thinkingLevel,
          messages: history
        },
        beforeToolCall: (ctx, signal) => this.gate(ctx, signal),
        finishTurn: (turn) => this.decideTurn(turn),
        transformContext: this.contextCompactor(undefined, primaryEntry),
        toolExecution: 'sequential'
      })
      this.agent = agent
      agent.subscribe((ev) => {
        this.onEvent(ev)
      })
      // 首条用户消息不在这落账：pi 会把 prompt 与 steer 的每条消息都走一遍 message_end，
      // 这里再 append 一次就是双份账（会话续跑时模型会看见自己问过两遍）
      // 视觉模型才附当前合成帧：prompt(input, images) 是 pi 的原生多模态入口，不用改消息格式。
      // stub 空跑不调 API，别把图塞给只回放固定计划的 streamFn。
      const frame = focus && primaryVision && cfg.provider !== 'stub' ? getFocusFrame(st.dir) : null
      const images: ImageContent[] | undefined = frame
        ? [{ type: 'image', data: frame.toString('base64'), mimeType: 'image/jpeg' }]
        : undefined
      await agent.prompt(input.prompt, images)
      await agent.waitForIdle()
      this.flushDelta()
      // 正常收尾：pi 把 assistant 的 stopReason 给得很实（endTurn/aborted/error）
      if (st.status === 'running') this.finish('done')
    } catch (e) {
      this.flushDelta()
      const msg = e instanceof Error ? e.message : String(e)
      if (this.state) {
        this.state.error = msg
        this.push({ type: 'error', runId: st.runId, message: msg })
        this.finish(this.state.status === 'cancelled' ? 'cancelled' : 'failed')
      } else {
        this.deps.log?.(`agent run ${st.runId} 起不来：${msg}`)
      }
    }
  }

  /**
   * 回合刹车：先认「被输出上限截断」，再看回合数与花费。
   *
   * 真机踩坑（run 38a982f7）：总编想一条消息写完整个画面，撞到 max_tokens 被截断——
   * pi 给 stopReason='length'、没有工具调用，旧代码只看 status==='running' 就 finish('done')，
   * 片一个字没落却报成功。截断不是收尾：用 pi 的 continue 沿用上下文再要一次输出；
   * 续写次数用完仍接不上就如实判 failed，绝不冒充 done；这不是预算闸，是防死循环的输出保护。
   */
  private decideTurn(turn: AgentTurnContext): AgentTurnDecision | undefined {
    const st = this.state
    if (!st || st.status !== 'running') return undefined
    if (isCompactionThrashing(this.compactedTurns, st.turns)) {
      st.error =
        '上下文反复填满：连续 3 次压缩仍未收敛，继续只会烧 token。' +
        '请新开会话从落盘源码接着做，或换窗口更大的模型。'
      this.push({ type: 'error', runId: st.runId, message: st.error })
      this.finish('failed')
      return { action: 'end' }
    }
    if (turn.message?.stopReason === 'length') {
      const cap = maxTruncationResumes()
      if (st.resumes < cap) {
        st.resumes++
        this.push({ type: 'turn_truncated', runId: st.runId, resume: st.resumes, max: cap })
        this.agent?.steer({
          role: 'user',
          content: truncationNudge(maxOutputTokens()),
          timestamp: Date.now()
        })
        return { action: 'continue' }
      }
      st.error =
        `输出连续 ${cap} 次撞上 max_tokens=${maxOutputTokens()}：这一段没接上（不是做完了）。` +
        '推理型端点可能把预算全花在 thinking：把思考档关到 off、换非推理模型，或新开会话从落盘源码接着做。'
      this.finish('failed')
      return { action: 'end' }
    }
    // 一条完整回合把续写计数归零：截断只在连续发生时才算「这一段写不完」
    st.resumes = 0
    // 没有任何 token / 回合 / 花费预算闸：费用由用户承担，AI 不因额度被暂停。
    return undefined
  }

  private finish(status: AgentRunStatus): void {
    const st = this.state
    if (!st || st.ended) return
    st.ended = true
    st.status = status
    if (status === 'failed' && !st.error) st.error = 'run 失败'
    this.pendingApproval = null
    this.approval = null
    this.push({
      type: 'run_finished',
      runId: st.runId,
      status,
      turns: st.turns,
      toolCalls: st.toolCalls,
      costUsd: Math.round(st.costUsd * 1e6) / 1e6,
      ...(st.error ? { summary: st.error } : {})
    })
    this.writeRunLedger(st, status)
    // 工作室模式：这一轮的用量记到当前阶段（未进流程的工程 recordRun 自己会跳过）
    if (st.dir) {
      try {
        this.deps.stage?.recordRun(st.dir, {
          runId: st.runId,
          tokens: st.tokens,
          tokensIn: st.inputTokens,
          tokensOut: Math.max(0, st.tokens - st.inputTokens),
          costUsd: Math.round(st.costUsd * 1e6) / 1e6,
          turns: st.turns
        })
      } catch {
        // 成本流水是旁证，不挡收尾
      }
    }
    // G（省钱观测）：这一轮到底吃到多少缓存，直接写一行日志——命中率低是「前缀不稳」的硬证据，
    // 不靠猜。老端点不回 cacheRead 时这一行会是 0，如实说 0。
    const hit =
      st.inputTokens > 0 ? `${((st.cacheReadTokens / st.inputTokens) * 100).toFixed(1)}%` : 'n/a'
    this.deps.log?.(
      `[cache] ${st.runId} 命中 ${hit}（cacheRead ${st.cacheReadTokens} / input ${st.inputTokens}）`
    )
  }

  /** runs/<runId>.json：一次 run 一份收尾账，事后能查「这轮干了什么、花了多少、怎么收的」 */
  private writeRunLedger(st: RunState, status: AgentRunStatus): void {
    const rec: RunRecord = {
      runId: st.runId,
      startedAt: st.startedAt,
      endedAt: Date.now(),
      dir: st.dir,
      sessionKey: st.sessionKey,
      role: st.role,
      provider: st.provider,
      model: st.model,
      thinking: st.thinking,
      status,
      turns: st.turns,
      toolCalls: st.toolCalls,
      tokens: st.tokens,
      ...(st.inputTokens > 0
        ? {
            inputTokens: st.inputTokens,
            cacheReadTokens: st.cacheReadTokens,
            cacheHitRate: Math.round((st.cacheReadTokens / st.inputTokens) * 1000) / 1000
          }
        : {}),
      costUsd: Math.round(st.costUsd * 1e6) / 1e6,
      prompt: st.prompt.slice(0, 300),
      ...(st.error ? { error: st.error } : {})
    }
    try {
      mkdirSync(this.runsDir, { recursive: true })
      writeFileSync(join(this.runsDir, `${st.runId}.json`), JSON.stringify(rec, null, 2), 'utf8')
    } catch (e) {
      // 账没记上不等于这轮没跑完：状态机照常收尾，只把留痕失败点名到日志
      this.deps.log?.(`run 落账失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // ===== pi 事件 → 会话帧 =====

  private onEvent(ev: AgentEvent): void {
    const st = this.state
    if (!st) return
    switch (ev.type) {
      case 'turn_start': {
        // 回合计数在 turn_start：pi 在每个回合的 finishTurn 之后才发 turn_end，
        // 挂在 turn_end 上会让闸晚看一眼（上限实际多跑一轮）。
        st.turns++
        break
      }
      case 'message_update': {
        const e = ev.assistantMessageEvent
        if (e.type === 'text_delta') {
          this.deltaBuf += e.delta
          if (!this.deltaTimer)
            this.deltaTimer = setTimeout(() => this.flushDelta(), DELTA_FLUSH_MS)
        }
        break
      }
      case 'message_end': {
        const m = ev.message
        if (m.role === 'assistant') {
          const usage = m.usage as
            | { input?: number; output?: number; cacheRead?: number; totalTokens?: number }
            | undefined
          const cost = this.priceOf(usage, m.model)
          st.tokens += usage?.totalTokens ?? 0
          // G（省钱观测）：把输入侧拆开记——命中率是「前缀稳不稳」的唯一硬指标，
          // 不记这一项，后面所有优化都只能算感觉。老端点不回 cacheRead 就记 0（不猜）。
          st.inputTokens += usage?.input ?? 0
          st.cacheReadTokens += usage?.cacheRead ?? 0
          st.costUsd += cost
          const text = textOf(m)
          this.flushDelta()
          if (text) this.push({ type: 'assistant_text', runId: st.runId, text })
          if (m.stopReason === 'error' || m.stopReason === 'aborted') {
            // 收尾已定（例如用户主动取消）就别再补一刀：cancel 已发过 run_finished
            if (!st.ended) {
              const msg = m.errorMessage ?? (m.stopReason === 'aborted' ? '已取消' : '模型报错')
              st.error = msg
              this.push({ type: 'error', runId: st.runId, message: msg })
              this.finish(m.stopReason === 'aborted' ? 'cancelled' : 'failed')
            }
          }
        }
        if (m.role === 'assistant' || m.role === 'user' || m.role === 'toolResult')
          this.sessions.append(st.sessionKey, [m as Message])
        break
      }
      case 'tool_execution_start': {
        st.toolCalls++
        this.push({
          type: 'tool_call',
          runId: st.runId,
          callId: ev.toolCallId,
          tool: ev.toolName,
          args: ev.args
        })
        break
      }
      case 'tool_execution_end': {
        // isError 在事件上，不在 result 里（被闸拦下/未注册的工具没有 result.isError 字段）
        const result = ev.result as { content?: Array<{ type: string; text?: string }> } | undefined
        const text = (result?.content ?? [])
          .filter((c) => c.type === 'text')
          .map((c) => c.text ?? '')
          .join('\n')
          .slice(0, 4000)
        this.push({
          type: 'tool_result',
          runId: st.runId,
          callId: ev.toolCallId,
          tool: ev.toolName,
          ok: !ev.isError,
          text,
          ...(ev.durationMs !== undefined ? { durationMs: ev.durationMs } : {})
        })
        break
      }
      case 'turn_end': {
        this.push({
          type: 'turn_end',
          runId: st.runId,
          turn: st.turns,
          tokens: st.tokens,
          costUsd: Math.round(st.costUsd * 1e6) / 1e6
        })
        break
      }
      default:
        break
    }
  }

  private flushDelta(): void {
    if (this.deltaTimer) {
      clearTimeout(this.deltaTimer)
      this.deltaTimer = null
    }
    const buf = this.deltaBuf
    this.deltaBuf = ''
    if (buf && this.state) this.push({ type: 'text_delta', runId: this.state.runId, text: buf })
  }

  /**
   * 成本：设置里的 pricePerMTokens 优先（用户明确报价）；没填就按规则表 `llm_pricing` 的模型前缀价折算。
   * 两处都没有 = 0（只用于透明记账展示，不触发任何闸）。
   */
  private priceOf(
    usage?: { input?: number; output?: number; cacheRead?: number },
    model?: string
  ): number {
    if (!usage) return 0
    const cfg = this.deps.getAgent()
    // M18：先按本次实际用的模型名找条目自带的价，再回退旧全局计价表，最后才是规则表前缀价
    const entry = cfg.models?.find((m) => m.model?.trim() === model?.trim())
    const price = entry?.pricePerMTokens ?? cfg.pricePerMTokens ?? pricingForModel(model ?? '')
    if (!price) return 0
    const input = usage.input ?? 0
    const output = usage.output ?? 0
    // OpenAI 兼容端点的 prompt_tokens 含缓存命中的部分：先剔出来，再按 cacheRead 单价（缺省=输入价）算，
    // 不然「命中缓存」这件事在账上完全看不出来，还会把省钱算成没省。
    const cached = Math.min(input, usage.cacheRead ?? 0)
    const cachePrice = (price as { cacheRead?: number }).cacheRead ?? price.input
    return (
      ((input - cached) / 1e6) * price.input +
      (cached / 1e6) * cachePrice +
      (output / 1e6) * price.output
    )
  }

  /**
   * 请求前压缩：pi 不做历史裁剪，工具回执与写盘参数每回合重发一遍（真机一条 20 秒片 163 万 token）。
   * 只改发给模型的那一份，会话文件与 pi 内部 transcript 不动；日志里留一条压缩前后估算，便于查账。
   *
   * M20：预算按「这次实际用的模型条目」算——比例口径要乘该模型自己的窗口，
   * 否则窗口更大的模型只能照规则表缺省压，等于每回合都在做无谓的裁剪。
   */
  private contextCompactor(
    role?: string,
    entry?: AgentModel
  ): (messages: AgentMessage[]) => Promise<AgentMessage[]> {
    const budget = resolveCompactBudget(
      this.deps.getAgent(),
      entry,
      contextBudget(),
      maxOutputTokens()
    )
    return async (messages) => {
      const { messages: next, stats } = compactTranscript(messages, {
        ...budget,
        keepRecentTokens: 15_000
      })
      if (next !== messages) {
        this.noteCompaction(role, stats, budget)
        this.compactedTurns.push(this.state?.turns ?? 0)
        this.compactedTurns = this.compactedTurns.slice(-6)
      }
      return next
    }
  }

  private noteCompaction(
    role: string | undefined,
    stats: CompactStats,
    budget: { maxTokens: number; source: 'explicit' | 'ratio' | 'rule' }
  ): void {
    const from =
      budget.source === 'explicit'
        ? '设置里的绝对上限'
        : budget.source === 'ratio'
          ? `窗口×比例 = ${budget.maxTokens}`
          : `规则表缺省 ${budget.maxTokens}`
    this.deps.log?.(
      `[ctx] ${this.state?.runId ?? '?'}${role ? ` ${role}` : ''} 请求前压缩：` +
        `${stats.beforeTokens} → ${stats.afterTokens} 估算 token（触发阈值 ${from}；` +
        `旧回执 ${stats.stubbedResults} / 旧参数 ${stats.stubbedCalls} / 丢组 ${stats.droppedGroups}）`
    )
  }

  // ===== 角色子循环（delegate，M16） =====

  /**
   * 一次转交 = 一个临时 Agent：跑完即散，不进工程会话文件（子循环是过程，过程可以丢，
   * 落盘的结论走工具那条既有写通道）。三条结构性约束：
   * 1. 工具面只有卡片白名单——没有 gated（审批槽一次只挂一个 callId，子循环撞闸会卡死总编那条线）、
   *    没有 delegate（能转交就能递归）；
   * 2. token 与花费照记进这次 run 的账（只记账，不设闸）；
   * 3. 意见角色交回的文本必须过 zod 契约，一次重试，之后如实上报——不合格不猜着往下走。
   */
  private async runDelegate(
    role: AgentSubRole,
    task: string,
    callId: string
  ): Promise<DelegateOutcome> {
    const st = this.state
    const dir = st?.dir
    if (!st || !dir) return { ok: false, text: '角色转交只在绑了工程的总编循环里可用' }
    if (this.subBusy || this.subAgent)
      return { ok: false, text: `一次只跑一个角色：${role} 请等上一个子循环散了再转交` }
    if (st.status !== 'running')
      return { ok: false, text: `会话不在运行中（${st.status}）：不起子循环` }
    const card = agentRoleCard(role)
    if (!card) return { ok: false, text: `角色 ${role} 不在注册表里` }

    this.subBusy = true
    this.push({ type: 'delegate_start', runId: st.runId, callId, role, task })
    const sink: SubSink = { text: '', error: null, writes: 0 }
    let turns = 0
    let resumes = 0
    try {
      const cfg = this.deps.getAgent()
      const modelRef = cfg.roleModels?.[role]
      const { entry: roleEntry } = resolveModelRef(cfg, modelRef)
      const script =
        cfg.provider === 'stub' ? (st.roleScripts?.[role] ?? STUB_ROLE_PLANS[role]) : undefined
      // 角色页给这个角色选的思考档（美术可以「高」、审核可以「关」，各管各的）
      const target = await createRunTarget(cfg, script, modelRef, cfg.roleThinking?.[role])
      const tools = buildAgentTools({
        dir,
        projects: this.deps.projects,
        studio: this.deps.studio,
        getTts: this.deps.getTts,
        userDataDir: this.deps.userDataDir,
        appPath: this.deps.appPath,
        vision: roleEntry ? Boolean(roleEntry.vision) : Boolean(cfg.vision),
        review: this.deps.review,
        stage: this.deps.stage,
        subRole: role
      })
      const stageNote = this.deps.stage?.promptNote(dir) ?? null
      const rolePrompt = buildRolePrompt(role, dir, task)
      const agent = await createAgent({
        streamFn: target.streamFn,
        initialState: {
          systemPrompt: stageNote ? `${rolePrompt}\n\n${stageNote}` : rolePrompt,
          model: target.model,
          tools,
          thinkingLevel: target.thinkingLevel,
          messages: []
        },
        beforeToolCall: async (c) =>
          isApprovalRequired(c.toolCall.name)
            ? { block: true, reason: '角色子循环不出成片：把结论交回总编，由它请用户点头' }
            : undefined,
        // 角色的刹车：自己的回合上限（取值在规则表的 sub_role_turns，混音师一轮要跑十几条工具）
        // + 这次 run 的花费上限（预算已经算进 st.costUsd，绕不过去）+ 输出截断的续写闸
        finishTurn: (turn) => {
          if (turn.message?.stopReason === 'length') {
            const cap = maxTruncationResumes()
            if (resumes < cap) {
              resumes++
              this.push({
                type: 'turn_truncated',
                runId: st.runId,
                role,
                resume: resumes,
                max: cap
              })
              agent.steer({
                role: 'user',
                content: truncationNudge(maxOutputTokens()),
                timestamp: Date.now()
              })
              return { action: 'continue' as const }
            }
            sink.error =
              `输出连续 ${cap} 次撞上 max_tokens=${maxOutputTokens()}：` +
              '可关思考档、换非推理模型或新开会话从落盘源码接着做'
            return { action: 'end' as const }
          }
          resumes = 0
          const cap = subRoleMaxTurns(role)
          if (turns >= cap) {
            sink.error = `到角色回合上限 ${cap}`
            return { action: 'end' as const }
          }
          // 花费 / 阶段 token 预算闸已移除：费用由用户承担，子循环不因额度被掐断
          return undefined
        },
        transformContext: this.contextCompactor(role, roleEntry),
        toolExecution: 'sequential'
      })
      this.subAgent = agent
      agent.subscribe((ev) => {
        if (ev.type === 'turn_start') turns++
        this.onSubEvent(role, ev, sink)
      })
      // 总编的半截增量先落帧：接下来这段文本是角色的，不能混进同一口气
      this.flushDelta()
      await agent.prompt(task)
      await agent.waitForIdle()
      let opinion = parseOpinion(role, sink.text)
      if (!opinion.ok && st.status === 'running') {
        sink.text = ''
        await agent.prompt(retryInstruction(role, opinion.error))
        await agent.waitForIdle()
        opinion = parseOpinion(role, sink.text)
      }
      // 写角色的交付闸（P6-6 真机）：只读不写回来时 parseOpinion 会把那句「我先看看」当合规汇报收下，
      // 总编看到 OK、实际一个字没落。空手 = 没干活：给一次点名续做，仍不落盘就按失败交回。
      // 只对「真模型」和「调用方自带脚本」生效：stub 档的缺省角色计划是我们写的无 key 演示（文本里
      // 已明说不落盘），对它报失败只会让演示看起来坏了；显式给了 roleScripts 就照闸走（测试与模拟靠这条）。
      const scriptedDemo = cfg.provider === 'stub' && !st.roleScripts?.[role]
      if (
        opinion.ok &&
        card.writes &&
        !scriptedDemo &&
        sink.writes === 0 &&
        st.status === 'running'
      ) {
        sink.text = ''
        await agent.prompt(ROLE_EMPTY_HANDS)
        await agent.waitForIdle()
        if (sink.writes > 0) opinion = parseOpinion(role, sink.text)
      }
      const emptyHanded = card.writes && !scriptedDemo && sink.writes === 0
      let out: DelegateOutcome
      if (opinion.ok && !emptyHanded) {
        out = {
          ok: true,
          text: typeof opinion.data === 'string' ? opinion.data : JSON.stringify(opinion.data)
        }
      } else if (emptyHanded) {
        out = {
          ok: false,
          text:
            `角色「${card.label}」只读不写：0 次落盘成功，交回的是打算不是成果${sink.error ? `（另外：${sink.error}）` : ''}` +
            (sink.text ? `\n它最后说：${sink.text.slice(0, 600)}` : '')
        }
      } else {
        out = {
          ok: false,
          text: `角色「${card.label}」两轮都没交回合规意见：${opinion.ok ? '' : opinion.error}${
            sink.error ? `（另外：${sink.error}）` : ''
          }`
        }
      }
      // P3 审核闭环：审核角色的意见由服务端落进报告（它自己没有任何写工具），
      // 连续 3 轮不过 / 人工升级的判定都在 ReviewService，不靠提示词自觉。
      if (opinion.ok && role === 'reviewer' && this.deps.review) {
        const parsed = reviewOpinionSchema.safeParse(opinion.data)
        if (!parsed.success) {
          out = {
            ok: false,
            text: `审核意见不合契约：${parsed.error.issues.map((i) => i.message).join('; ')}`
          }
        } else {
          try {
            const report = this.deps.review.submitOpinion(dir, parsed.data)
            out = {
              ok: true,
              text: `${out.text}\n审核报告第 ${report.round} 轮：${report.verdict}（${report.ok ? '通过' : '没过'}）${report.requiresHuman ? '，需要人工处理' : ''}`
            }
          } catch (e) {
            out = {
              ok: false,
              text: `审核意见没能落进报告：${e instanceof Error ? e.message : String(e)}`
            }
          }
        }
      }
      this.push({
        type: 'delegate_end',
        runId: st.runId,
        callId,
        role,
        ok: out.ok,
        text: out.text.slice(0, 4000)
      })
      return out
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.push({ type: 'delegate_end', runId: st.runId, callId, role, ok: false, text: msg })
      return { ok: false, text: `角色「${card.label}」这一趟没跑成：${msg}` }
    } finally {
      this.subAgent = null
      this.subBusy = false
    }
  }

  /** 子循环事件 → 带 role 标签的帧 + 总账；刻意不落会话文件，也不动总编的 turns */
  private onSubEvent(role: AgentSubRole, ev: AgentEvent, sink: SubSink): void {
    const st = this.state
    if (!st) return
    switch (ev.type) {
      case 'message_end': {
        const m = ev.message
        if (m.role === 'assistant') {
          st.tokens += m.usage?.totalTokens ?? 0
          st.inputTokens += m.usage?.input ?? 0
          st.cacheReadTokens += m.usage?.cacheRead ?? 0
          st.costUsd += this.priceOf(m.usage, m.model)
          const text = textOf(m)
          if (text) sink.text = text
          if (m.stopReason === 'error' || m.stopReason === 'aborted')
            sink.error =
              m.errorMessage ?? (m.stopReason === 'aborted' ? '子循环被取消' : '模型报错')
          if (text) this.push({ type: 'assistant_text', runId: st.runId, text, role })
        }
        break
      }
      case 'tool_execution_start': {
        st.toolCalls++
        this.push({
          type: 'tool_call',
          runId: st.runId,
          callId: ev.toolCallId,
          tool: ev.toolName,
          args: ev.args,
          role
        })
        break
      }
      case 'tool_execution_end': {
        // 写轨成功才记数：这是写角色「有没有真干活」的唯一实测口径（delegate 在子循环里拿不到）
        if (!ev.isError && agentToolSpec(ev.toolName)?.track === 'write') sink.writes++
        const result = ev.result as { content?: Array<{ type: string; text?: string }> } | undefined
        const text = (result?.content ?? [])
          .filter((c) => c.type === 'text')
          .map((c) => c.text ?? '')
          .join('\n')
          .slice(0, 4000)
        this.push({
          type: 'tool_result',
          runId: st.runId,
          callId: ev.toolCallId,
          tool: ev.toolName,
          ok: !ev.isError,
          text,
          role,
          ...(ev.durationMs !== undefined ? { durationMs: ev.durationMs } : {})
        })
        break
      }
      default:
        break
    }
  }

  // ===== 审批闸（gated 工具：出片这类分钟级动作，每次都要点头） =====

  private async gate(
    ctx: BeforeToolCallContext,
    signal?: AbortSignal
  ): Promise<{ block: true; reason: string } | undefined> {
    const st = this.state
    const name = ctx.toolCall.name
    if (!st || !isApprovalRequired(name)) return undefined
    const spec = agentToolSpec(name)
    const reason = `要跑「${spec?.label ?? name}」：这是分钟级占用，需要你点头`
    this.push({
      type: 'approval_required',
      runId: st.runId,
      callId: ctx.toolCall.id,
      tool: name,
      args: ctx.toolCall.arguments,
      reason
    })
    st.status = 'waiting_approval'
    this.pendingApproval = {
      callId: ctx.toolCall.id,
      tool: name,
      args: ctx.toolCall.arguments,
      reason,
      askedAt: Date.now()
    }
    const decision = await new Promise<'approve' | 'deny' | 'cancel'>((resolveP) => {
      this.approval = { callId: ctx.toolCall.id, resolve: resolveP }
      const onAbort = (): void => {
        if (this.approval?.callId === ctx.toolCall.id) {
          this.approval.resolve('cancel')
          this.approval = null
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    this.pendingApproval = null
    if (st.status === 'waiting_approval') st.status = 'running'
    if (decision === 'approve') {
      this.push({
        type: 'approval_resolved',
        runId: st.runId,
        callId: ctx.toolCall.id,
        decision: 'approved'
      })
      return undefined
    }
    this.push({
      type: 'approval_resolved',
      runId: st.runId,
      callId: ctx.toolCall.id,
      decision: decision === 'deny' ? 'denied' : 'cancelled'
    })
    return {
      block: true,
      reason: decision === 'deny' ? '用户否决了这次动作，请换个做法或收尾汇报' : '会话已取消'
    }
  }

  approve(callId: string, decision: 'approve' | 'deny', note?: string): { ok: true } {
    const held = this.approval
    if (!held || held.callId !== callId)
      throw new Error(`没有等待中的审批对应 ${callId}（可能已经处理过了，刷新状态看）`)
    this.approval = null
    held.resolve(decision)
    if (note) this.deps.log?.(`审批 ${callId} ${decision}：${note}`)
    return { ok: true }
  }

  // ===== 干预：改需求（steer）与收手（cancel） =====

  steer(text: string): { ok: true } {
    const st = this.state
    if (!st || !this.agent || isTerminal(st.status))
      throw new Error('没有进行中的会话：steer 只在 run 还活着时有效')
    this.flushDelta()
    // 账不在这落：pi 会把这条 steer 消息也走一遍 message_end（见 loop 的注释）
    // 补话时用户可能已经停到新的一帧：带一句带 revision 的当前焦点，覆盖本轮开头那个位置。
    const focus = st.dir ? getFocus(st.dir) : null
    const note = focus
      ? `[此刻用户停在 ${focus.sec.toFixed(2)}s${
          focus.shot ? `，[shot:${focus.shot.id}]` : ''
        }；第 ${focus.revision} 次定位，覆盖本轮开头那个位置]\n`
      : ''
    this.agent.steer({ role: 'user', content: note + text, timestamp: Date.now() })
    this.push({ type: 'steer', runId: st.runId, text })
    return { ok: true }
  }

  cancel(): { ok: true; state: AgentRunStatus | 'idle' } {
    const st = this.state
    // 已收尾的 run 不认「取消」：状态对象还挂在服务上（页头徽标要读它），但活已经干完了
    if (!st || isTerminal(st.status)) throw new Error('没有进行中的会话')
    this.flushDelta()
    const held = this.approval
    if (held) {
      this.approval = null
      // 先给审批一个交代，再收 run 的尾：终帧之后的补帧会被 push 吞掉，帧序得是这个
      this.push({
        type: 'approval_resolved',
        runId: st.runId,
        callId: held.callId,
        decision: 'cancelled'
      })
      held.resolve('cancel')
    }
    this.pendingApproval = null
    // 角色子循环是总编手上正卡着的那件事：收 run 就连它一起收，不然它会自己跑完再回账
    this.subAgent?.abort()
    this.agent?.abort()
    st.status = 'cancelled'
    this.finish('cancelled')
    // 讨论态谈到一半被取消：谈出来的方案也要落痕，别让「作废」等于「没发生过」
    this.archivePendingBrief()
    return { ok: true, state: st.status }
  }

  /**
   * 连通性测试（设置页「模型」页每条的「测试」钮）：不碰工程、不落账、不开会话。
   * modelRef 指定条目 id 就单测那一条，缺省 = 测默认模型。
   * stub 档 = 一条固定文本；openai 档 = 真发一次极小请求，把回音与耗时如实报出来。
   */
  async test(modelRef?: string): Promise<{
    ok: true
    provider: string
    model: string
    thinking: string
    thinkingLevels: AgentThinkingLevel[]
    contextWindow: number
    reply: string
    ms: number
  }> {
    const cfg = this.deps.getAgent()
    const t0 = Date.now()
    const script: AgentStubStep[] | undefined =
      cfg.provider === 'stub' ? [{ text: '（stub 档连通性正常：没联网、不落盘）' }] : undefined
    const target = await createRunTarget(cfg, script, modelRef)
    if (target.missingAuth) throw new Error(target.missingAuth)
    const agent = await createAgent({
      streamFn: target.streamFn,
      initialState: {
        systemPrompt: '只回一句「通了」。',
        model: target.model,
        tools: [],
        thinkingLevel: target.thinkingLevel
      }
    })
    await agent.prompt('ping')
    await agent.waitForIdle()
    const last = [...agent.state.messages].reverse().find((m) => m.role === 'assistant') as
      { content?: unknown; stopReason?: string; errorMessage?: string } | undefined
    const reply = textOf(last) || '(空回复)'
    if (last?.stopReason === 'error') throw new Error(`模型报错：${last.errorMessage ?? reply}`)
    return {
      ok: true,
      provider: cfg.provider,
      model: target.model.id,
      thinking: target.thinkingLevel,
      thinkingLevels: target.thinkingLevels,
      contextWindow: target.contextWindow,
      reply: reply.slice(0, 500),
      ms: Date.now() - t0
    }
  }

  // ===== 交接：S0 讨论 → S1 施工开工（M15；M19 起工程在首页建，交接只接管） =====

  /**
   * 交接三步一次做完（不再建工程：片型必须发生在对话之前，否则又回到模型临场决定片型的老路）：
   * ① 接管首页已建好的工程与片型（`current` 必须存在且已定 `format`，否则点名拒绝）；
   * ② 任务书物化成 S1 的首条消息——带走结论，不搬聊天原文；
   * ③ S1 出生即绑这个目录、auto-start 开工；S0 终结（单 run 纪律，先收尾再开跑，之后没有「回到 S0」）。
   */
  async handoff(
    input: AgentHandoffInput
  ): Promise<{ runId: string; dir: string; name: string; briefId: string }> {
    const src = input.brief ? handoffBriefSchema.parse(input.brief) : this.pendingBrief
    if (!src) throw new Error('手上没有待批准的方案：先在首页把片子谈定，让 AI 交一张任务书')
    // 先摘下手上的书：cancel() 会把没交接的书按作废归档，这一张是要开工的
    this.pendingBrief = null
    // S0 还活着（比如卡在别的审批上）就先收掉：两条会话不能并存
    if (this.state && !isTerminal(this.state.status)) this.cancel()
    await this.idle()

    // 工程在首页就已经建好（片型也在那时定死），这里只接管它，不再自己 create：
    // 「这是什么片子」必须发生在对话之前，否则又回到模型临场决定片型的老路。
    const cur = this.deps.projects.status().current
    if (!cur) throw new Error('还没有工程：先在首页选片型、建工程，再把方案谈定')
    if (!cur.format)
      throw new Error(
        '这个工程还没定片型：先在首页选一次（知识科普 / 教材动画 / 产品宣传 / 营销号 / 实拍剪辑）'
      )
    const dir = cur.dir

    const runId = this.start({
      dir,
      prompt: briefToPrompt(src, cur.format),
      role: 'supervisor',
      sessionKey: sessionKeyOf({ kind: 'project', dir })
    })
    const id = randomUUID().slice(0, 8)
    this.writeBrief({
      id,
      createdAt: Date.now(),
      outcome: 'handed-off',
      projectName: cur.name,
      dir,
      runId,
      brief: src
    })
    this.deps.projects.noteAt(dir, `brief ${id}`, '无', `已批准并开工：${src.goal}`, 'agent')
    return { runId, dir, name: cur.name, briefId: id }
  }

  /**
   * 用户切走/关掉讨论：S0 如实作废——活着的 run 取消，任务书归档留痕。
   * 不搞跨页找回：这条线在 S0/S1 模型里已被结构性消灭，找回只会造出中间态。
   */
  abandon(): { ok: true; cancelled: boolean; archived: boolean } {
    const st = this.state
    // 散会只收讨论态：绑了工程的 S1 是「已经交付出去的活」，切页面、换弹窗都不该掐它。
    // 这条闸也挡住了时序竞态——交接建完工程、S1 刚出生时，首页的「切走即作废」还在路上。
    if (st && !isTerminal(st.status) && st.dir !== null)
      throw new Error('进行中的是工程会话（S1）：要停它用「取消」，散会只收首页讨论')
    const live = Boolean(st && !isTerminal(st.status))
    if (live) this.cancel()
    const archived = this.archivePendingBrief()
    return { ok: true, cancelled: live, archived }
  }

  /** 手上那张任务书写进 briefs/ 并清空（取消路径与作废路径共用；没有就什么都不做） */
  private archivePendingBrief(): boolean {
    const brief = this.pendingBrief
    if (!brief) return false
    this.pendingBrief = null
    this.writeBrief({
      id: randomUUID().slice(0, 8),
      createdAt: Date.now(),
      outcome: 'abandoned',
      brief
    })
    return true
  }

  private writeBrief(rec: BriefRecord): void {
    try {
      mkdirSync(this.briefsDir, { recursive: true })
      writeFileSync(join(this.briefsDir, `${rec.id}.json`), JSON.stringify(rec, null, 2), 'utf8')
    } catch (e) {
      // 归档失败不能假装交接没发生：工程已经建好、S1 已经在跑，只把留痕失败如实记一笔
      this.deps.log?.(`brief 归档失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // ===== 会话读写（M15 交接与 M18 清理要用） =====

  /**
   * 鹿溪助手会话归档：按设置天数（默认 7，0 = 不归档）把超龄会话搬到 archives/。
   * 会话文件的 mtime 会随每条消息更新，所以「多久没聊」就是最后一条消息距今多久。
   * 归档后原 key 消失，下一次 run 自然从空会话开始——冷缓存重新起步。
   */
  archiveAssistantIfStale(now = Date.now()): boolean {
    const days =
      this.deps.getAssistantArchiveDays?.() ?? assistantArchiveDaysOf(this.deps.getAgent())
    const dest = this.sessions.archiveIfStale(
      sessionKeyOf({ kind: 'assistant' }),
      days * 86_400_000,
      now
    )
    if (!dest) return false
    this.deps.log?.(`助手会话已归档（${days} 天未使用）：${dest}`)
    return true
  }

  /** 助手浮窗的历史：顺带做归档判定，归档了就回空历史 */
  assistantHistory(now = Date.now()): {
    history: { role: 'user' | 'assistant'; text: string }[]
    archived: boolean
  } {
    const archived = this.archiveAssistantIfStale(now)
    return { history: this.history(null, null, true), archived }
  }

  sessionMessages(key: string): Message[] {
    return this.sessions.messages(key)
  }

  /**
   * 会话历史（UI 回放用）：把 session jsonl 里的 user/assistant 消息摘成静态气泡。
   * 落盘层本来只喂模型上下文（「AI 记得，用户看不见」）——重开工程后会话区一片空白就是
   * 因为没人回放它。这里只摘两种角色的纯文本，工具/过程帧不入镜（那些是实时流的事）。
   */
  history(
    dir: string | null,
    inspirationId?: string | null,
    assistant = false
  ): { role: 'user' | 'assistant'; text: string }[] {
    const key = assistant
      ? sessionKeyOf({ kind: 'assistant' })
      : inspirationId
        ? sessionKeyOf({ kind: 'inspiration', id: inspirationId })
        : sessionKeyOf(dir ? { kind: 'project', dir } : { kind: 'home' })
    return this.sessions
      .read(key)
      .filter((l) => l.msg.role === 'user' || l.msg.role === 'assistant')
      .map((l) => ({ role: l.msg.role as 'user' | 'assistant', text: textOf(l.msg).trim() }))
      .filter((b) => b.text.length > 0)
  }

  appendSession(key: string, msgs: Message[]): void {
    this.sessions.append(key, msgs)
  }

  /**
   * 过期清扫（M18，打开工程时顺带跑）：sessions/ 整条会话 + briefs/ 与 runs/ 的留痕一起收，
   * 三条流水用同一条年龄规则（lifecycle.pickExpired）。keepDir 那条会话正是用户要继续用的，不端。
   */
  sweepStale(now = Date.now(), keepDir: string | null = null): SweepResult {
    const keepKey = keepDir ? sessionKeyOf({ kind: 'project', dir: keepDir }) : ''
    const removedSessions = this.sessions.sweepExpired(now, AGENT_ARTIFACT_MAX_AGE_MS, keepKey)
    const removedArtifacts = [this.briefsDir, this.runsDir]
      .map((dir) => this.sweepFiles(dir, now))
      .reduce((a, b) => a + b, 0)
    if (removedSessions.length || removedArtifacts)
      this.deps.log?.(
        `过期清扫：会话 ${removedSessions.length} 条、留痕 ${removedArtifacts} 份（keep=${keepKey || '无'}）`
      )
    return { sessions: removedSessions, artifacts: removedArtifacts }
  }

  /** 按文件 mtime 整份摘（briefs/runs 都是一份一个 json，不挑内容） */
  private sweepFiles(dir: string, now: number): number {
    if (!existsSync(dir)) return 0
    const found = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ key: f, mtimeMs: statSync(join(dir, f)).mtimeMs }))
    const gone = pickExpired(found, now)
    for (const f of gone) rmSync(join(dir, f), { force: true })
    return gone.length
  }
}

/**
 * 任务书 → S1 首条消息：把结论原样摊给执行端，并交代这条会话的边界。
 * 这里是「物化」不是「转发」：聊天的过程留在 S0 的会话文件里，不进 S1 的上下文。
 */
export function briefToPrompt(brief: HandoffBrief, format: FilmFormatId): string {
  const lines: string[] = [
    '用户在首页点头批准了下面这张任务书，工程已经建好、目录就是你绑着的这个。按它开工。',
    '',
    // 片型放在最前面：它是工程属性，不是可商量的创作方向。后面所有取舍都要服从它。
    '【片型（工程属性，不可改）】',
    formatDoctrineText(format),
    '',
    `目标：${brief.goal}`,
    `定调：${brief.theme}`,
    '',
    '叙事主线与节拍：',
    brief.plan
  ]
  if (brief.styleDraft)
    lines.push('', '风格草案（美术口径，定稿前按审美底线自查）：', JSON.stringify(brief.styleDraft))
  if (brief.copySegments?.length) {
    lines.push('', '逐段口播（文案是草案，配音与段落由此落）：')
    brief.copySegments.forEach((s, i) =>
      lines.push(`${i + 1}. ${s.text}${s.shotHint ? `（画面：${s.shotHint}）` : ''}`)
    )
  }
  if (brief.shotIdeas?.length) {
    lines.push('', '分镜点子（素材不是菜单，按每镜的叙事职责挑技法）：')
    brief.shotIdeas.forEach((s, i) =>
      lines.push(
        `${i + 1}. ${s.type ? `[${s.type}] ` : ''}${s.title ? `${s.title}：` : ''}${s.idea}`
      )
    )
  }
  if (brief.points?.length)
    lines.push('', '用户原话里必须守住的要点：', ...brief.points.map((p) => `- ${p}`))
  if (brief.media?.length)
    lines.push(
      '',
      '讨论时用户拖进来的文件（先用 import_media 复制进工程再挂镜头）：',
      ...brief.media.map((m) => `- ${m}`)
    )
  lines.push(
    '',
    '开工顺序（一键建片那条线）：策划定节拍 → 文案出逐段口播 → 你逐段 tts_synthesize 出配音',
    '→ 美术定风格方向 → 导演给镜表 → 摄影盘素材报缺口 → 剪辑把产物备齐 → 汇报。',
    '该转交的用 delegate 交给角色（一次一个），要落盘的你自己或让剪辑用工具做。',
    '任务书之外要改的地方：偏差小到直接做，大到停下来问用户。'
  )
  return lines.join('\n')
}

function isTerminal(s: AgentRunStatus): boolean {
  return s === 'done' || s === 'failed' || s === 'cancelled'
}

function textOf(m: unknown): string {
  const content = (m as { content?: unknown })?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content
      .filter((c: { type?: string }) => c?.type === 'text')
      .map((c: { text?: string }) => c.text ?? '')
      .join('')
  return ''
}
