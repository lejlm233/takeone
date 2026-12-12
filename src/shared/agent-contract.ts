/**
 * 内部 AI（pi harness）的对外契约：纯数据 + 参数校验，主进程与渲染层共读一份。
 *
 * 红线：这里不放业务流程——工具怎么执行在主进程 `agent/tools.ts`，会话状态机在 `agent/service.ts`，
 * pi 的全部类型面只在 `agent/pi.ts`。这里只回答两个问题：模型能看见哪些工具、UI 能听见哪些事件。
 *
 * 2026-11-04：doc 写通道（patch_doc / add_narration / get_doc / solve_timeline）随 Remotion 管线删除。
 * P2 起出片工具挂在 **gated 轨**：gated 只表示「总编专属、角色子循环拿不到」；
 * 其中只有正式出片（run_build / run_long_film）每次都要用户单独点头，
 * scaffold / preview / verify / cover / open_workspace 不产交付物，不拦人。
 * P3：六角色收敛成四子（策划/美术/剪辑/审核），审核只读导出材料、只审不改；
 * P6 加混音师成 **1 主 + 5 子**（策划/美术/剪辑/混音师/审核），角色名是拟人动物名（见 AGENT_ROLE_CARDS）。
 */
import { z } from 'zod'
import { FILM_SIZE_PRESETS, PROJECT_FILM_SIZES, outputScaleSchema } from './project-schema.ts'
import { STUDIO_DOMAIN_KEYS } from './agent-rules.ts'
import { AGENT_THINKING_LEVELS } from './settings-schema.ts'
import {
  SYNTH_ARP_LAYERS,
  SYNTH_BGM_STYLES,
  SYNTH_DRUM_LAYERS,
  SYNTH_ONOFF,
  SYNTH_PROGRESSION_IDS,
  SYNTH_SFX_KINDS
} from './synth-spec.ts'
import { SHOWREEL_AUDIO_MODES, chaptersSpecSchema } from './skill-protocol.ts'
import { reviewOpinionSchema } from './review-protocol.ts'
import {
  inspirationAddDraftSchema,
  inspirationShotDraftSchema,
  inspirationTagsPatchSchema
} from './inspirations.ts'

/** 工具三分轨：read 随便调；write 走同一条双闸写通道（用户点「跑」= 一次性授权）；gated 每次都要点头 */
export const AGENT_TOOL_TRACKS = ['read', 'write', 'gated'] as const
export type AgentToolTrack = (typeof AGENT_TOOL_TRACKS)[number]

/**
 * 技能工程源码的读写通道（P6）分两域：剪辑只写画面域、混音师只写音频域，两个域互不相交。
 * 这里只留**域键**——具体文件名、上限与保护名单是策略数据，住 `config/agent-rules.yaml`
 * （形状与纪律闸在 `shared/agent-rules.ts`，装载在 `main/agent-rules.ts`）。
 *
 * 为什么要切开：真机那条 20 秒片里，音频由不懂混音的剪辑动手，在 synth/tone/layer/file 之间反复撞墙；
 * 而懂音频的角色当时没有落盘通道。谁懂谁写、各写各域，越域在围栏里就被拒，不靠提示词自觉。
 */
export type StudioDomainKey = (typeof STUDIO_DOMAIN_KEYS)[number]

export interface AgentToolSpec {
  name: string
  label: string
  track: AgentToolTrack
  /** false = 不绑工程也能用；首页 S0 的工具面 = needsProject:false 的那几条 */
  needsProject: boolean
  /** 只在首页讨论态存在（S1 里再交提案没有意义：工程已经建好了） */
  homeOnly?: boolean
  /** 是否需要审批卡：gated 轨缺省要点头；`false` = 项目级但不产交付物（scaffold / verify / 工作区） */
  approval?: boolean
  description: string
}

/**
 * 工具面（47 条）：读轨 23 条、写轨 17 条（含 delegate 与转工作室，及 8 条助手专属应用控制面）、gated 轨 7 条（P2 技能出片 + P5 长片 + P1-F 小样 + 封面出图）。
 * 刻意不含 create_project / open_project：建工程属于交接时序（M15），不属于模型自由发挥的工具面。
 * 灵感库五条（list / read / update / create / delete_inspirations）只挂在**灵感库弹窗的专属会话**里：
 * 主会话（首页 S0 与编辑器 S1）一律不挂——主会话是「把灵感真正实施」或「一句话做视频」的地方，
 * 不该读写灵感库；外部 MCP 仍保留这五条。tools.ts 的 add() 按 INSPIRATION_TOOL_NAMES 裁剪，
 * agentToolNamesFor() 同口径。五条都不进任何 AGENT_ROLE_CARDS[].tools。
 * gated 七条**不进任何 AGENT_ROLE_CARDS[].tools**：审批槽一次只挂一个 callId，子循环撞闸会卡死总编。
 * P6 三条（`read_studio_file` / `write_studio_file` / `probe_audio`）补的是真机测出来的缺口：
 * 没有源码通道，内部 AI 只能停在 starter 的示例片上（见 skills/studio-files.ts 的文件头）。
 */
export const AGENT_TOOLS: AgentToolSpec[] = [
  // 顺序 = tools.ts 的注册顺序（run_started 帧与文档清单都按这条读，两边不错位）
  {
    name: 'list_extensions',
    label: '列参考库',
    track: 'read',
    needsProject: false,
    description:
      '随应用内置的参考库清单（名字、本地目录、能教会什么）。画面定调先列再读，不自己造轮子。'
  },
  {
    name: 'read_ref',
    label: '读技法参考',
    track: 'read',
    needsProject: false,
    description:
      '读参考库（内置风格图鉴）里的文本文件：path 用 list_extensions 给的相对路径。' +
      '只读、越界即拒、单文件 64KB 截断。素材不是菜单：拿它当技法参考，别整段抄。'
  },
  {
    name: 'propose_brief',
    label: '交实施提案',
    track: 'read',
    needsProject: false,
    homeOnly: true,
    description:
      '讨论定稿后交的一张任务书（目标/叙事主线/主题/风格草案/逐段口播/分镜点子/用户原话要点）。' +
      '不落盘、不建工程：工程与片型在首页就已定死，用户点「同意实施」后这张书会变成施工会话的第一条消息。方案没定别交，交了也会被退回。'
  },
  {
    name: 'list_media',
    label: '列素材',
    track: 'read',
    needsProject: true,
    description:
      '工程 media/ 素材清单（含 @media 引用、时长、分辨率、有无音轨），并带台账：' +
      'origin 是导入时的源文件绝对路径（originAlive 说明它还在不在）、sha1 是内容指纹、' +
      'note 是备注。**要改某个素材，先看这里的 origin：改原片再 import_media 覆盖同名文件**，' +
      '别在工程里直接改副本——副本改了就再也对不上原片了。'
  },
  {
    name: 'locate_media',
    label: '找回素材原片',
    track: 'read',
    needsProject: true,
    description:
      '素材的来源反查：给工程内文件名，返回源文件在哪。origin 还在就直接给；' +
      '源被移动/改名了就按台账指纹（体积先筛、sha1 比对）在 searchDirs 里找回来。' +
      'searchDirs 缺省用台账里 origin 所在目录。找不到时如实说找不到，不要拿"看起来像"的文件冒充。'
  },
  {
    name: 'annotate_asset',
    label: '补素材来源与备注',
    track: 'write',
    needsProject: true,
    description:
      '往素材台账里补 note（这是哪一场、拍的谁、为什么选它）或 origin（手工素材的真实来源）。' +
      '用户口头给过线索、或你自己从工程上下文推断出来时立刻落账——下次换会话就靠它认人。'
  },
  {
    name: 'see_frame',
    label: '抽帧看画面',
    track: 'read',
    needsProject: true,
    description:
      '从素材里抽一帧画面直接看（视频/图片都行）：ref 用 list_media 给的 @media 引用，' +
      'timeSec 是要看的秒点（缺省 0）。核画面与旁白是否一致、审素材够不够用，先看再说，别凭文件名猜。' +
      '只有视觉模型能用（设置里开了视觉才有这条）。'
  },
  {
    name: 'get_focus',
    label: '读当前焦点',
    track: 'read',
    needsProject: true,
    description:
      '读用户此刻在编辑器里停在哪一帧（指哪打哪的「哪」）：时间轴秒数、命中的镜头 / 旁白 / 音效提示点、' +
      '节拍偏移、在响的 BGM 轨、选中的条目，以及这是第几次定位。' +
      '用户说「这个画面 / 这里 / 这段 / 这里不卡点」却没报时间、也没拖引用卡时，先读它再动手。' +
      '没有有效焦点会如实说没有，这时先问一句「这里」是哪一段，别自己猜。只读。'
  },
  {
    name: 'see_current_frame',
    label: '看当前画面',
    track: 'read',
    needsProject: true,
    description:
      '把用户此刻停着的那一帧合成画面当图片返回（不是素材原片，也不是可能过期的小样）。' +
      '配合 get_focus 用：先知道改哪儿，再看一眼那帧到底长什么样。只有视觉模型能用。'
  },
  {
    name: 'get_cover',
    label: '读封面现状',
    track: 'read',
    needsProject: true,
    description:
      '读封面此刻的文案与状态：studio/cover.js 里 window.COVER 的 kicker / title / subtitle / foot 与配色、' +
      '有没有登记过出图、上次出图失败的原因、用户最近在监视器上标的那些位置、历史里留着的几版旧图。' +
      '**改封面文案前先读它**，别凭上一轮的记忆写——封面是第二份画面源码，跟片子里的文字没有任何同步关系。'
  },
  {
    name: 'see_cover',
    label: '看封面',
    track: 'read',
    needsProject: true,
    description:
      '把封面当图片返回：用户停在封面态时给的是**带标记圈的实时那张**，否则给上次出图的 PNG。' +
      '用户说「封面这里不对」时先看它——封面没有时间轴，只看文字描述猜不出画面长什么样。只有视觉模型能用。'
  },
  {
    name: 'preflight',
    label: '出片前体检',
    track: 'read',
    needsProject: true,
    description:
      '出片前一次性检查：时间轴有没有空洞或重叠、每个 clip 镜头的帧数够不够铺满时长、' +
      '时间轴引用的素材是否都在、视频的比例标记（SAR / rotation）会不会让画面变形、帧序列方向与画幅是否打架。' +
      '只读不写。ok:false 时先修 fail 项再出片——这些错在成片里都是黑帧、冻帧或人被压扁，肉眼很容易漏过去。'
  },
  {
    name: 'list_audio',
    label: '列配音产物',
    track: 'read',
    needsProject: true,
    description: '工程 audio/ 清单（TTS 与配乐产物），带时长与音轨信息。'
  },
  {
    name: 'get_journal',
    label: '读改动账本',
    track: 'read',
    needsProject: true,
    description:
      'journal.jsonl 最近条目（新在前）：谁（human/agent/system）改了什么、前后值。' +
      'limit 缺省 50（上限 500），afterId 只取比它新的。'
  },
  {
    name: 'detect_bpm',
    label: '量配乐拍网格',
    track: 'read',
    needsProject: true,
    description:
      '给素材量拍：{ok, bpm, beatSec, firstBeatSec, confidence}。ok:false 就别按 bpm 切点，按整秒估。' +
      '只指配乐，别把配音当配乐量（人声会量出假拍）。'
  },
  {
    name: 'read_qa',
    label: '读验收报告',
    track: 'read',
    needsProject: true,
    description:
      '只读最新一轮审核报告：qa 明细（PASS/FAIL/NOT CHECKED）、机器与审核角色点名的问题、' +
      '连续没过轮次、导出材料索引。看不到技能工程源码，也改不了任何东西——审核先看证据再说。'
  },
  {
    name: 'render_strip',
    label: '列审片拼图',
    track: 'read',
    needsProject: true,
    description:
      '列这次出片导出的审片材料：验收拼图、手机竖屏预览、文字框景图、波形图与它们的可读索引。' +
      '只给导出材料，不给画面源码；要用 read_qa 的结论对着这些材料挑问题。'
  },
  {
    name: 'read_studio_file',
    label: '读技能工程源码',
    track: 'read',
    needsProject: true,
    description:
      '读技能工程里的画面与乐谱源码（当不透明文本读，按行窗给）：能读的名字由规则表点名，' +
      '长片带 long/chapters/<id>/ 前缀。改哪一处就先读哪一处：DUR、词钟、切点、S.load 的轨表都在这里，别凭记忆猜。' +
      'out/ 与 qa/ 是产物与验收结果，读不到也不许写。名单读不出来就是规则表没装载，如实报通道关闭。'
  },
  {
    name: 'probe_audio',
    label: '量音频产物',
    track: 'read',
    needsProject: true,
    description:
      '量工程 audio/ 里一条音频的真实形状：{durationSec, lufs, truePeakDb, sampleRate, channels}。' +
      '落点与响度以实测为准——估出来的 durSec 会把整条时间轴带歪，混音不认估计。' +
      '量不到就回 ok:false 加原因（文件不在、解码失败），不抛。'
  },
  {
    name: 'vo_draft',
    label: '生成 VO 草稿',
    track: 'read',
    needsProject: true,
    description:
      '把 audio/ 里的口播产物按播放顺序排成一段可直接粘贴进 timeline.js 的 VO 草稿' +
      '（start/end 按实测时长顺序排布，附 voLiteral 与每段的 words 提示）。' +
      '免人肉拿计算器填 start/end：草稿只是起点，落笔前按画面节奏微调，别把它当最终切点。'
  },
  {
    name: 'tts_synthesize',
    label: '合成配音',
    track: 'write',
    needsProject: true,
    description:
      '把文本合成成工程音频（写 audio/），返回 {file, ref, durationSec, words}。' +
      '词级时间戳是口播驱动的对齐基准：把返回的 words 交给技能工程的 timeline 用。'
  },
  {
    name: 'synth_bgm',
    label: '合成配乐',
    track: 'write',
    needsProject: true,
    description:
      '按参数程序化作曲并把 wav 落进工程 audio/（不依赖外部曲库）：' +
      '{durationSec|bars, bpm, progression, style, sections[], seed} → {ref, durationSec, bpm, beatSec, barSec, bars, firstBeatSec}。' +
      'sections 按小节分段落配器（drums/bass/pad/arp + gapBefore 交界留白），一段一写就是起伏。' +
      '**先读这条片子的 timeline.js 再定参数**：SHOTS 的镜数与每镜时长决定 bpm（切得碎就快，长镜就慢）、' +
      '已有 BPM 要与画面同值、段落切换对齐 SHOTS 的落点、片型与情绪决定 style。' +
      '返回的 bpm 与 firstBeatSec 就是拍网格（合成曲第一拍在 0s，不用再 detect_bpm）。'
  },
  {
    name: 'synth_sfx',
    label: '合成音效',
    track: 'write',
    needsProject: true,
    description:
      '程序化合成一条音效 wav 落进工程 audio/：kind 取 ' +
      SYNTH_SFX_KINDS.join('/') +
      '，返回 {ref, kind, durationSec}。' +
      '选音效先问「画面上发生了什么」再挑对应那一类，不要因为常见就默认 impact / shimmer：' +
      '重落点才用 impact / boom，普通落点用 thud，轻移动用 swoosh / swipe，信息出现用 chime / pop / tick。' +
      'durationSec 是这条音效的固有长度；同一种 kind 要几处不同声就换 seed，一条 wav 也可以被多处引用。'
  },
  {
    name: 'import_media',
    label: '导入素材',
    track: 'write',
    needsProject: true,
    description:
      '把用户给的绝对路径文件复制进工程 media/（重名自动编号），返回 {file, ref, durationSec, width, height}。' +
      '复制成功后用返回的 @media/ 引用在技能工程里指它。'
  },
  {
    name: 'write_studio_file',
    label: '写技能工程源码',
    track: 'write',
    needsProject: true,
    description:
      '整份覆盖技能工程里的一份源码（不是补丁、不是片段）：能写的名字按角色分域——' +
      '剪辑=画面域、混音师=音频域、总编=三域全（画面 / 声音 / 文档），具体名单在 config/agent-rules.yaml。' +
      '长片写 long/chapters/<id>/ 下的同名文件。' +
      '一份源码一条消息写不完时用分段写：part:first → next（可多次）→ last，只有 last 真落盘；' +
      '落盘前会查断口（HTML 缺 </html>、JS 括号/字符串/注释没收口都拒写），缺东西就补完再发 last。' +
      'build.sh / out/ / qa/ / project.json 在保护名单外结构上写不了；' +
      '改完监视器里的实时预览会自己重画（零确认、不产 mp4）；正式成片只在用户明确要求时才用 run_build。'
  },
  {
    name: 'delegate',
    label: '交给角色',
    track: 'write',
    needsProject: true,
    description:
      '把一个具体任务交给一个专家角色的一次性子循环（策划/美术/剪辑/混音/审核）。' +
      '同步等到它交回结果：意见角色（策划/美术/审核）回 JSON，动手角色（剪辑/混音）回落盘结果——混音也交 JSON。' +
      '审核只审不改，它的意见会自动落进审核报告；一次一个角色、别并行；task 要写清已有结论（它看不见你的聊天）。'
  },
  // ===== 工程与成片（P2 技能出片）：项目级动作，角色子循环结构上拿不到，只有总编能调 =====
  {
    name: 'start_studio',
    label: '转工作室流程',
    track: 'write',
    needsProject: true,
    description:
      '把当前工程转进工作室流程（阶段 + 四道人工闸门）。' +
      '**只在普通对话里同一版结果被用户连续否定两轮以上、自由修改明显不收敛，且用户同意转流程时调用**；' +
      '转流程后按当前阶段推进，闸门到点会出现在对话区。'
  },
  {
    name: 'scaffold_project',
    label: '初始化技能工程',
    track: 'gated',
    needsProject: true,
    approval: false,
    description:
      '在工程里生成 motion-showreel 技能工程（starter 的 index.html / motion.js / timeline.js / build.sh）。' +
      'audio 五档 synth|tone|layer|file|none，缺省 synth：synth=score.mjs 多轨合成（混音师走这档）、' +
      'layer=score.tone.js+score.mjs、file=只认你事先混好的 audio/final.wav（score.mjs 不参与出片）、none=无声。' +
      '已存在时不覆盖画面代码。' +
      '只写 project.json 的 studio.dir 索引，不解析也不生成画面状态。'
  },
  {
    name: 'run_build',
    label: '出片并验收',
    track: 'gated',
    needsProject: true,
    description:
      '跑技能工程的 build.sh（确定性检查 → 逐帧渲染 → 文字框景 → inspect.mjs qa）。' +
      '可给 fps/size/audio/determinism/textcheck 覆盖缺省规格（audio 就是 scaffold 的档位，选错了在这里改）。同步等到出片终态，' +
      '回 {ok, qa 明细, deliverable.mp4, 日志路径}；qa 有 FAIL 或 NOT CHECKED 就不算成功。' +
      '**只在用户明确说「出片 / 导出 / 要成片」时调用**：预览不需要它（监视器里的实时预览零确认）。' +
      '调用即弹审批卡：这是「请用户点头出片」的唯一通道，在文本里问不会弹卡。'
  },
  {
    name: 'run_long_film',
    label: '出长片（多章）',
    track: 'gated',
    needsProject: true,
    description:
      '多章长片的一条完整链：写章节清单（省了就用磁盘上已有的 chapters.json）→ 逐章补齐还没生成的技能工程 → ' +
      '跑技能 build-long.mjs（分章渲染 + 拼接 + 全片验收）并同步等到终态。' +
      '回 {每章状态, 上轮 rendered/reused, 成片路径与字节}；清单有结构性错误或缺章工程会点名并停，不会硬起进程。' +
      '长片不写 project.json，成片在 studio/long/out/final.mp4。'
  },
  {
    name: 'run_verify',
    label: '单独验收成片',
    track: 'gated',
    needsProject: true,
    approval: false,
    description:
      '只跑 inspect.mjs qa 复核已有成片（不改 project.json）。出片已含同一套验收，' +
      '这条用于改了音轨或想重看结论时单独复核。'
  },
  {
    name: 'render_preview',
    label: '按需渲染一小段',
    track: 'gated',
    needsProject: true,
    approval: false,
    description:
      '把技能工程的一段（startSec 起、durationSec 秒，最多 15 秒）真渲成小样，产物落 studio/preview/，' +
      '**不覆盖 out/final.mp4、不写 project.json、不进审核轮次**。' +
      '只在 Web 预览表现不出来时才用：音画同步、真实编码边缘、想抽帧核对画面。' +
      '平时看画面靠监视器的实时预览（零确认），不要用这条代替预览。'
  },
  {
    name: 'render_cover',
    label: '重新出封面图',
    track: 'gated',
    needsProject: true,
    approval: false,
    description:
      '把 studio/cover.html 渲成一张 PNG（studio/cover/cover.png）并登记到 project.json.cover，' +
      '**不碰成片、不写 deliverable、不进审核轮次**。改完封面文案或版式之后用它看一眼真实结果——' +
      '预览是浏览器里的一张画布，出图是同一份源码按成片画幅渲出来的，两者应当一致。' +
      '传 restore（0 = 上一版）则不出图，直接把历史里那一版换回来——用户说「还是上一版好看」时用它。' +
      '首页的工程卡面会在出图后自动换成这张。'
  },
  {
    name: 'open_workspace',
    label: '打开工作区',
    track: 'gated',
    needsProject: true,
    approval: false,
    description:
      '把主窗口导进应用自己的工作台：画面落在 StudioPage 监视器里实时预览，不启动任何第三方页面或服务。' +
      '这是给人看的窗口能力，AI 拿不到里面的内容；出片仍走 run_build。'
  },
  {
    name: 'list_inspirations',
    label: '列灵感库',
    track: 'read',
    needsProject: false,
    description:
      '列用户的灵感库清单（id、一句话、写到了哪一层）。灵感库是首页「有想法但还没想好怎么做」的暂存区，' +
      '条目带片型 / 风格 / 画幅标签，也会记下用这条建过的工程名称（纯展示）。' +
      '用户提到「我之前记过一条」「灵感库那条」「把我想法细化一下」时先列清单，' +
      '再用 read_inspiration 按 id 读全文，别凭印象编内容。'
  },
  {
    name: 'read_inspiration',
    label: '读一条灵感',
    track: 'read',
    needsProject: false,
    description:
      '按 id 读一条灵感的全文：一句话、大纲、简版分镜表（画面 / 旁白或字幕 / 预估秒 / 备注）。' +
      '分镜的秒数是预估而不是精确时间轴。改之前先读最新内容，别拿旧版本覆盖用户或别的会话刚改的。'
  },
  {
    name: 'update_inspiration',
    label: '改灵感',
    track: 'write',
    needsProject: false,
    description:
      '改灵感库里某一条的大纲、分镜编排或一句话：只传要改的字段，不传的保持原样。' +
      '传 shots 就是整体替换那一条的分镜表，按你给的顺序重排，也能增删镜头；' +
      '每镜给画面、旁白或字幕、预估秒（可空）、备注。' +
      '**这条还没有分镜时顺手补上**（用户没明说不要就补 3-8 镜）：只有一句话和大纲的灵感，进工程还得从头想画面。' +
      'tags 可改片型 / 风格 / 画幅标签；' +
      '工程名称标签由「带入指令框后真建了工程」自动追加，AI 不用改。标签只是意向，不是替用户建工程或定死画幅。' +
      '**先 read_inspiration 拿最新内容再改**，改完如实说明改了什么。' +
      '这条只动灵感库，不建工程、不碰 project.json。'
  },
  {
    name: 'create_inspiration',
    label: '记一条灵感',
    track: 'write',
    needsProject: false,
    description:
      '往灵感库新记一条：用户聊着聊着冒出点子、说「先记下来」「以后再说」「还没想好怎么做」时用。' +
      '一句话必填；**大纲与简版分镜表默认一起写**——分镜是这条灵感唯一的「拍出来长什么样」，' +
      '除非用户明确说只记一句话，否则给 3-8 镜：每镜画面 + 旁白或字幕，预估秒与备注可空。' +
      'id 与时间戳由服务端生成，别自己编。' +
      '这条只写 <userData>/inspirations.json，不建工程、不碰 project.json。'
  },
  {
    name: 'delete_inspiration',
    label: '删一条灵感',
    track: 'write',
    needsProject: false,
    description:
      '按 id 删掉灵感库里的一条。**先用 list_inspirations 确认 id 与内容**，用户明确说删才删；' +
      '删了不可恢复，别拿它当「清空重来」的快捷方式。'
  },
  // ===== 鹿溪助手专属：应用控制面（只有 /assistant/* 的独立实例挂得到，工程内会话结构上没有） =====
  {
    name: 'get_ui_context',
    label: '感知此刻的界面',
    track: 'read',
    needsProject: false,
    description:
      '读用户此刻的软件状态：在哪个页面（首页/编辑器/设置/灵感库）、当前工程、编辑器播放头停在第几秒、' +
      '这一帧属于哪个镜头与旁白、页面上开了什么弹窗、选中了什么。回答「你现在在哪」「停在哪一帧」' +
      '「页面上有什么」之前先调它，别猜。焦点有时效，读不到就如实说不知道。'
  },
  {
    name: 'list_projects',
    label: '列工程',
    track: 'read',
    needsProject: false,
    description:
      '列已登记的工程（名字、目录、片型、创建时间、缩略图指纹、是否存在）。' +
      '建/开/切工程之前先看一眼，别凭记忆编目录。'
  },
  {
    name: 'navigate',
    label: '切换页面',
    track: 'write',
    needsProject: false,
    description:
      '把主窗口切到指定页面：home / editor / settings / inspiration。' +
      '这只是导航，不建工程也不退出工程；要退出当前工程用 close_project。'
  },
  {
    name: 'create_project',
    label: '新建工程',
    track: 'write',
    needsProject: false,
    description:
      '按片型与画幅新建一个工程并打开它（窗口切到编辑器）：format 必填，size 可选（不填按片型推荐），' +
      'name 可空（自动命名），styleSlug 可选。建完立刻往这个工程的会话区投一张交接卡，' +
      '让项目里的会话 AI 接着干——这是助手与工程会话的分工：你在全局指挥，它在工程里动手。' +
      '片型与画幅是工程属性，建完锁定，事后没有改的入口。'
  },
  {
    name: 'open_project',
    label: '打开工程',
    track: 'write',
    needsProject: false,
    description:
      '按目录打开一个已存在的工程，窗口切到编辑器。目录里必须有 project.json，不存在就如实报错。' +
      '打开前先用 list_projects 拿准确目录，别猜路径。'
  },
  {
    name: 'close_project',
    label: '退出工程',
    track: 'write',
    needsProject: false,
    description:
      '退出当前工程、窗口回首页：只清当前绑定与工作区，不删任何文件。' +
      '在跑的出片会停，工程登记表保留，下次还能打开。'
  },
  {
    name: 'handoff_to_project',
    label: '给工程会话投交接卡',
    track: 'write',
    needsProject: false,
    description:
      '往指定工程（省略 = 当前工程）的会话区投一张交接卡：标题、目标、要点、提醒。' +
      '卡片以工程会话的第一条消息出现，并让那个会话 AI 开跑接着做。' +
      '这是助手指挥项目会话的正路——不要自己在全局会话里改工程源码，把活交给绑好目录的工程会话。'
  },
  {
    name: 'direct_project_agent',
    label: '指挥工程会话 AI',
    track: 'write',
    needsProject: false,
    description:
      '对指定工程（省略 = 当前工程）的会话 AI 下一条指令：它正跑就把这句作为中途补充（steer）注入，' +
      '没跑就以这句起一轮新会话。用来追加需求、改方向、催进度，不写工程文件本身。'
  }
]

export function agentToolSpec(name: string): AgentToolSpec | undefined {
  return AGENT_TOOLS.find((t) => t.name === name)
}

/** 批准豁免：read/write 由「点跑」一次性授权；只有正式出片（run_build / run_long_film）每次都要单独点头。
 *  scaffold_project 只建骨架、run_verify 只读已有成片、open_workspace 只导航——都不产交付物，不值得拦人。 */
export function isApprovalRequired(name: string): boolean {
  const spec = agentToolSpec(name)
  return spec?.track === 'gated' && spec.approval !== false
}

/**
 * 灵感库五条只属于弹窗里的专属会话：主会话（首页讨论态 / 编辑器工程态）一律不挂，
 * 灵感会话反过来只挂这五条。名单是单源，tools.ts 的 add() 与这里的裁剪共用。
 */
export const INSPIRATION_TOOL_NAMES = new Set([
  'list_inspirations',
  'read_inspiration',
  'update_inspiration',
  'create_inspiration',
  'delete_inspiration'
])

export function inspirationToolNames(): string[] {
  return AGENT_TOOLS.filter((t) => INSPIRATION_TOOL_NAMES.has(t.name)).map((t) => t.name)
}

/** 主会话可用的工具名：绑工程 = 工程面，首页讨论态 = 不绑工程的那几条；灵感五条永远不进主会话 */
export function agentToolNamesFor(dir: string | null, vision = false): string[] {
  return AGENT_TOOLS.filter(
    (t) =>
      !INSPIRATION_TOOL_NAMES.has(t.name) &&
      (dir ? !t.homeOnly : !t.needsProject) &&
      (vision ||
        (t.name !== 'see_frame' && t.name !== 'see_current_frame' && t.name !== 'see_cover'))
  ).map((t) => t.name)
}

// ===== 工具参数（边界在这里校验，业务规则留给服务层） =====

/** gated 出片档：参数只描述规格，目录一律取自 run 绑定的 ctx.dir，模型不能指定写盘位置 */
export const scaffoldProjectArgsSchema = z.object({
  audio: z.enum(SHOWREEL_AUDIO_MODES).optional()
})

/** 转工作室流程：普通对话里返修不收敛时才用 */
export const startStudioArgsSchema = z.object({
  reason: z
    .string()
    .max(300)
    .optional()
    .describe('为什么转流程：哪一版被连续否了几轮、哪里不收敛')
})

export const runBuildArgsSchema = z.object({
  fps: z.number().int().min(1).max(120).optional(),
  size: z
    .string()
    .regex(/^\d{2,4}x\d{2,4}$/)
    .optional()
    .describe(
      '出片画幅，必须等于工程建好时锁定的那档；换画幅走 duplicate_project。不要拿它当分辨率用，要 4K 传 scale'
    ),
  scale: outputScaleSchema
    .optional()
    .describe(
      '出片分辨率倍率：1 = 1080p，2 = 2160 短边（16:9 即 3840×2160）。只改像素数，不改比例与版式；缺省 1'
    ),
  audio: z.enum(SHOWREEL_AUDIO_MODES).optional(),
  determinism: z.boolean().optional(),
  textcheck: z.boolean().optional()
})
export const runVerifyArgsSchema = z.object({})
/**
 * 按需渲染一小段（P1-F 的第二态）：只渲 Web 预览表现不出来的部分（音画同步、真实编码、抽帧核对），
 * 产物落 `studio/preview/`，**不覆盖 out/final.mp4、不写 project.json、不触发审核轮次**。
 * 上限 15 秒：这是「看一小段」，不是出片；要整片就走 run_build（用户点头）。
 */
export const renderPreviewArgsSchema = z.object({
  startSec: z.number().min(0).max(3600),
  durationSec: z.number().min(0.5).max(15),
  fps: z.number().int().min(1).max(120).optional()
})
/**
 * 长片工具：清单形状直接复用契约里的 chaptersSpecSchema（同一份校验，不另写边界）。
 * 目录仍取 run 绑定的 ctx.dir；audio 只用于「补齐缺的章工程」那一步。
 */
export const runLongFilmArgsSchema = z.object({
  spec: chaptersSpecSchema.optional().describe('省略则用磁盘上已有的 long/chapters.json'),
  audio: z.enum(SHOWREEL_AUDIO_MODES).optional().describe('只为还没生成工程的章 scaffold'),
  retries: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe('单章渲染失败重试次数（技能 --retries），缺省 1')
})
/** 审核只读两条：目录一律取 run 绑定的 ctx.dir，模型不能指定路径 */
export const readQaArgsSchema = z.object({})
export const renderStripArgsSchema = z.object({})
export const openWorkspaceArgsSchema = z.object({})

// ===== 鹿溪助手的应用控制面参数（只有 /assistant/* 的独立实例挂得到） =====
export const getUiContextArgsSchema = z.object({})
export const listProjectsArgsSchema = z.object({})
export const navigateArgsSchema = z.object({
  target: z.enum(['home', 'editor', 'settings', 'inspiration'])
})
export const assistantCreateProjectArgsSchema = z.object({
  name: z.string().max(80).optional(),
  format: z.string().min(1).describe('片型 id：explainer / textbook / promo / feed / vlog'),
  size: z.string().max(20).optional().describe('画幅 WxH，省略按片型推荐'),
  styleSlug: z.string().max(120).optional(),
  goal: z.string().max(4000).optional().describe('交给新工程会话的开场诉求'),
  brief: z.string().max(8000).optional().describe('交接卡里的要点')
})
export const openProjectArgsSchema = z.object({ dir: z.string().min(1).max(1000) })
export const closeProjectArgsSchema = z.object({})
export const handoffToProjectArgsSchema = z.object({
  dir: z.string().max(1000).optional().describe('省略 = 当前工程'),
  title: z.string().max(120).optional(),
  goal: z.string().min(1).max(8000),
  brief: z.string().max(8000).optional(),
  note: z.string().max(2000).optional()
})
export const directProjectAgentArgsSchema = z.object({
  dir: z.string().max(1000).optional().describe('省略 = 当前工程'),
  text: z.string().min(1).max(12000)
})

/**
 * 全局助手专属工具：应用控制面 + 灵感五条。主会话（S0/S1）一条都拿不到——
 * 它们绑死一个工程，不能跨工程建/开/切，也不能把窗口导到别的页面。
 */
export const ASSISTANT_TOOL_NAMES = new Set([
  'get_ui_context',
  'list_projects',
  'navigate',
  'create_project',
  'open_project',
  'close_project',
  'handoff_to_project',
  'direct_project_agent',
  'list_inspirations',
  'read_inspiration',
  'update_inspiration',
  'create_inspiration',
  'delete_inspiration'
])

/** 常用画幅的机器可读枚举说明：MCP 工具描述与参数校验共用，别在文案里手抄第二份 */
export const FILM_SIZE_CHOICES_TEXT = FILM_SIZE_PRESETS.map(
  (p) => `${p.size}（${p.label} · ${p.ratio}）`
).join(' / ')

/**
 * 建工程：外部 AI（MCP）创建工程时按用户选定的画幅传 size。
 * 片型与画幅都是工程属性，建完就锁死——别替用户猜，用户没说就先问。
 * 只有 MCP 面有这条：内部 AI 的 dir 出生时绑死，建工程属于交接时序，不在模型工具面。
 */
export const createProjectArgsSchema = z.object({
  name: z.string().max(80).optional().describe('工程文件名称；留空自动起名'),
  format: z
    .enum(['explainer', 'textbook', 'promo', 'feed', 'vlog'])
    .describe(
      '片型：explainer 知识科普 / textbook 教材动画 / promo 产品宣传 / feed 营销号 / vlog 实拍剪辑'
    ),
  size: z
    .enum(PROJECT_FILM_SIZES as [string, ...string[]])
    .optional()
    .describe(
      `出片画幅，用户在新建工程里选的比例：${FILM_SIZE_CHOICES_TEXT}。用户已选定就照传，别改成片型缺省；未指定才留空按片型推导`
    )
})

/**
 * 换画幅专用：复制当前（或 sourceDir 指定的）工程成一个新工程，写入目标画幅。
 * 只有 MCP 面有这条——内部 AI 的 dir 出生时绑死，不能跨工程复制，也不许改 project.json。
 */
export const duplicateProjectArgsSchema = z.object({
  name: z
    .string()
    .max(80)
    .optional()
    .describe('新工程名；留空按「<原名>（目标比例）」自动命名，重名自动加序号'),
  size: z
    .enum(PROJECT_FILM_SIZES as [string, ...string[]])
    .describe(`目标画幅：${FILM_SIZE_CHOICES_TEXT}。必须与源工程当前画幅不同`),
  sourceDir: z.string().min(1).max(1000).optional().describe('源工程目录绝对路径；留空 = 当前工程')
})

export const ttsSynthesizeArgsSchema = z.object({
  text: z.string().min(1).max(2000),
  voice: z.string().max(120).optional(),
  fileName: z.string().max(80).optional()
})

export const importMediaArgsSchema = z.object({ path: z.string().min(1).max(1000) })

/**
 * 反查原片：origin 失效时按台账指纹在候选目录里找回来。
 * searchDirs 收上限 5：这是会真去遍历磁盘的操作，放开了就是一次全盘扫描。
 */
export const locateMediaArgsSchema = z.object({
  file: z.string().min(1).max(260),
  searchDirs: z.array(z.string().min(1).max(1000)).max(5).optional()
})

/** 补台账：note 与 origin 至少给一个，两个都不给就是一次空写 */
export const annotateAssetArgsSchema = z
  .object({
    file: z.string().min(1).max(260),
    note: z.string().max(500).optional(),
    origin: z.string().max(1000).nullable().optional()
  })
  .refine((v) => v.note !== undefined || v.origin !== undefined, {
    message: 'note 与 origin 至少给一个'
  })

/**
 * 合成配乐：参数只描述「曲子要多长、什么拍速、什么走向、每段开哪些声部」，
 * 词表与和弦表单源在 shared/synth-spec.ts（引擎吃同一份）。
 */
export const synthBgmArgsSchema = z.object({
  durationSec: z
    .number()
    .min(1)
    .max(900)
    .optional()
    .describe('要盖过的总时长（秒），向上取整到整小节；与 bars 二选一，bars 优先'),
  bars: z
    .number()
    .int()
    .min(1)
    .max(256)
    .optional()
    .describe('直接给小节数（4/4，给了就按它算时长）'),
  bpm: z
    .number()
    .int()
    .min(40)
    .max(220)
    .default(124)
    .describe(
      '拍速：卡点网格 = 60/bpm 秒。先看 timeline.js 已有的 BPM 和镜头节奏，别凭空填 124：' +
        '镜头切得碎（平均 1-2s）用 110-130，长镜（4s 以上）用 70-95，纯铺底解说用 60-80'
    ),
  progression: z
    .enum(SYNTH_PROGRESSION_IDS)
    .default('am-f-c-g')
    .describe(
      '和弦走向（每两小节换一格）：am-f-c-g 小调明亮推进 / c-g-am-f 大调正向 / am-g-f-e 叙事张力 / f-c-g-am 轻松铺底 / c-am-f-g 温暖抒情 / dm-bb-f-c 庄重史诗 / em-c-g-d 后摇升扬 / cm-ab-eb-bb 电影庄重 / d-a-bm-g 希望明亮 / am-dm-g-em 忧郁内敛 / gm-eb-bb-f 沉稳推进 / c-f-am-g 上扬收束'
    ),
  style: z
    .enum(SYNTH_BGM_STYLES)
    .default('uplift')
    .describe(
      '配乐风格：换风格不只换音色，换的是**结构**——和声节奏（1/2/4 小节换一次和弦）、' +
        '和声语言（三音改写 / 色彩音 / 转位 / 低音改写，同一走向在不同风格里读起来是不同和声）、' +
        'pad 行为（长音 / 反拍短和弦 / 每拍脉冲 / 渐入）、和弦排列（三音 / 加九 / 纯五度 / 跨八度）、' +
        '琶音走向（上行 / 下行 / 踏音 / 跳八度 / 干脆不用）、军鼓位声部、鼓在哪几小节响、有没有旋律主题。' +
        'uplift 明亮推进（原位三和弦、根音低音、四拍底鼓 + 8/16 分 pluck 琶音，产品与企业片）；' +
        'cinematic 电影铺底（大七 + 九度、五音进低音、没有鼓组律动，vox 宽和声渐入 + 钟琴主题，4 小节才换一次和弦）；' +
        'warm 温暖（sus2 + 六度、三音进低音，刷子感的 rim + organ 和弦 + 马林巴跳进）；' +
        'tense 紧绷（降九、三音进低音、每拍短和弦脉冲 + glide 贝斯 + 下行 16 分，1 小节换一次和弦）；' +
        'ambient 解说铺底（sus2 + 九度、全曲一个持续低音，无鼓无琶音，高频薄和声 + 低频 drone）；' +
        'lofi 低保真（大七、三音进低音，boom-bap + 反拍短和弦 + 黑胶噪 + 懒散主题）；' +
        'epic 史诗品牌片（纯五度 + 四度与八度叠、低八度、tom 过门、号角式长音）；' +
        'playful 轻快（sus4 + 六度、五音进低音，反拍短和弦 + 弹跳马林巴 + 反拍贝斯，产品与教程）'
    ),
  sections: z
    .array(
      z.object({
        atBar: z.number().int().min(0).max(255).describe('从第几小节起生效（0 基）'),
        drums: z
          .enum(SYNTH_DRUM_LAYERS)
          .optional()
          .describe(
            '鼓层：off 无鼓 / kick 四分底鼓 / kick-snare 加军鼓 / full 加十六分踩镲与开镲。' +
              '不传 = 沿用上一段（首段缺省 kick-snare）——想收静的段落才需要显式写 off'
          ),
        bass: z.enum(SYNTH_ONOFF).default('on').describe('贝斯层开关'),
        pad: z.enum(SYNTH_ONOFF).default('on').describe('和弦铺底层开关（一直开着就不空）'),
        arp: z
          .enum(SYNTH_ARP_LAYERS)
          .default('off')
          .describe('琶音层：off 不要 / mid 主八度 / high 高八度（越亮越紧）'),
        gapBefore: z
          .boolean()
          .default(false)
          .describe('true = 进这一段前撤半拍律动（鼓/贝斯/琶音停，pad 延续），用来做段落交界的呼吸')
      })
    )
    .min(1)
    .max(8)
    .optional()
    .describe(
      '配器分段：按小节区间开关四个声部。想起伏就分段写（如 0 起铺底、4 起进鼓、8 起加琶音）；缺省整曲一段'
    ),
  seed: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000)
    .default(1)
    .describe('噪声种子：同参数同种子逐字节可复现（重挂同一条配乐不会变声）'),
  fileName: z.string().max(80).optional().describe('缺省自动命名 bgm-<bpm>bpm-<小节数>bars.wav'),
  continueFrom: z
    .object({
      barIndex: z
        .number()
        .int()
        .min(0)
        .max(255)
        .describe('全局和弦格序号（0 基，每两小节一格）：上一段返回的 chordGrid.nextBarIndex')
    })
    .optional()
    .describe(
      '分段配乐拼接：本段从全局第几格起铺和弦。镜头分段各产一段 BGM 时，' +
        '把上一段返回 chordGrid.nextBarIndex 传进来，段间和声就连续（下一格恰是终止式解决）'
    )
})

export const synthSfxArgsSchema = z.object({
  kind: z
    .enum(SYNTH_SFX_KINDS)
    .describe(
      '音效种类。按**画面发生了什么**挑，不要见转场就用 whoosh、见落点就用 impact：\n' +
        '转场移动：whoosh 硬扫（切镜）/ swoosh 柔空气扫（轻元素飞入）/ swipe 快速滑音 / reverse 反转镲（进大段落）/ riser 渐强铺垫 / downlifter 下坠\n' +
        '落点强调：thud 木质闷击（有重量但不轰，多数落点用它）/ impact 低频重落点（只给全片最重要的一两个重音）/ boom 闷响（更长更沉）/ stab 短弦乐重音（反转、揭示）/ chime 干净铃音（正向确认）/ pop 短促数字音\n' +
        '细节质感：click 机械咔哒 / tick 滴答（数字滚动）/ blip 电子短音 / glitch 毛刺 / vhs 磁带失真 / paper 纸页 / water 水滴 / metal 金属撞击\n' +
        '氛围情绪：shimmer 高频点缀（铺一段，不当转场用）/ drone 低频持续铺底（解说）/ heartbeat 心跳（紧张）'
    ),
  seed: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000)
    .default(1)
    .describe('种子：同 seed 逐字节复现；换 seed 出变体——同一 kind 要几版不同声就换 seed'),
  durationSec: z
    .number()
    .min(0.1)
    .max(8)
    .optional()
    .describe(
      '时长（秒）：whoosh/riser/shimmer/downlifter/swipe/glitch/impact/boom 有效；缺省走该 kind 的内置长度'
    ),
  fileName: z.string().max(80).optional()
})

export const detectBpmArgsSchema = z.object({ name: z.string().min(1).max(200) })

export const seeFrameArgsSchema = z.object({
  /** 素材引用（@media/xxx 或裸文件名，list_media 给的口径） */
  ref: z.string().min(1).max(300),
  /** 要看的秒点：缺省 0（开头）；超过素材时长由 ffmpeg 按实际位置取 */
  timeSec: z.number().min(0).max(3600).optional()
})

export const readRefArgsSchema = z.object({
  extension: z.string().min(1).max(120),
  path: z.string().min(1).max(500)
})

// ===== 灵感库（不绑工程的内外部 AI 共用参数面） =====

export const listInspirationsArgsSchema = z.object({})
export const readInspirationArgsSchema = z.object({ id: z.string().min(1).max(200) })
/** 新建只给内容：id / 时间戳 / 默认标签由服务端造（add action 的 draft 形状） */
export const createInspirationArgsSchema = inspirationAddDraftSchema
export const deleteInspirationArgsSchema = z.object({
  id: z.string().min(1).max(200).describe('list_inspirations 里拿到的 id；删前先确认内容')
})
/** patch 语义：只传要改的字段；shots 一传就是整体替换分镜表，主进程按新顺序重建镜号 */
export const updateInspirationArgsSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(200).optional().describe('一句话梗概；不传 = 不改'),
  outline: z.string().max(20000).optional().describe('大纲全文；不传 = 不改'),
  shots: z
    .array(inspirationShotDraftSchema)
    .max(200)
    .optional()
    .describe(
      '整体替换分镜表，按给的顺序重排；不传 = 不动分镜。这条还没有分镜时顺手补 3-8 镜（用户没明说不要就补）'
    ),
  tags: inspirationTagsPatchSchema
    .optional()
    .describe(
      '只改给出来的标签字段：format 片型 / styleSlug 画面风格 / size 画幅（宽x高）；某项传 null 即清掉。' +
        'styleSlug 必须是内置风格库里真实存在的 slug（系统提示每轮给出清单；优先选 CORE.json 里的精选），自编的名字会被拒'
    )
})

export const journalArgsSchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
  afterId: z.string().max(64).optional()
})

// ===== P6 技能工程源码通道与音频实测（路径围栏在 skills/studio-files.ts，这里只校参数形状） =====

/** 读源码：行窗是必需的——整份 index.html 会比工具的回文上限长，不给窗就等于让它盲改 */
export const readStudioFileArgsSchema = z.object({
  file: z
    .string()
    .min(1)
    .max(200)
    .describe(
      '技能工程里的相对名（可读写哪些由 config/agent-rules.yaml 点名）；长片带 long/chapters/<id>/ 前缀'
    ),
  fromLine: z.number().int().min(1).max(20000).optional().describe('从第几行读起（1 基），缺省 1'),
  maxLines: z
    .number()
    .int()
    .min(1)
    .max(4000)
    .optional()
    .describe('一次最多读多少行，缺省取规则表的 read_default_lines'),
  full: z
    .boolean()
    .optional()
    .describe('一次返回整份源码（最多 4000 行）：要整份覆盖前用它，别拿默认行窗的半截去写回')
})

export const writeStudioFileArgsSchema = z.object({
  file: z
    .string()
    .min(1)
    .max(200)
    .describe('整份覆盖哪个源码文件（名字同上；能写的域按角色收窄，越域点名拒）'),
  text: z
    .string()
    .max(240_000)
    .describe(
      '这一段的内容：part 缺省时是全文（不许空），分段写时是这一段正文；' +
        'part:last 可以给空串，表示「把已暂存的内容直接落盘、不再追加」'
    ),
  part: z
    .enum(['only', 'first', 'next', 'last'])
    .optional()
    .describe(
      '分段写（长文件一条消息写不完、会被输出上限截断时用）：first 开一份新暂存并写开头，' +
        'next 续中段（可多次），last 写结尾并落盘。只有 last（或缺省）会真写文件、过契约闸；' +
        'first/next 只进内存，中途断了盘上的文件不动。缺省 = 整份覆盖一次写完'
    )
})

export const probeAudioArgsSchema = z.object({
  file: z
    .string()
    .min(1)
    .max(300)
    .describe(
      '工程 audio/ 里的一条音频：裸文件名或 @media/ 引用（list_audio 给的口径），量它的实测时长与响度'
    )
})

export const voDraftArgsSchema = z.object({
  files: z
    .array(z.string().min(1).max(300))
    .max(40)
    .optional()
    .describe(
      '口播文件列表（按播放顺序）：裸文件名或 @media/ 引用。缺省自动收集 audio/ 里的口播类产物（vo/tts/narration 命名）按文件名排序'
    ),
  texts: z
    .array(z.string().max(2000))
    .max(40)
    .optional()
    .describe('与 files 平行的文案：给了就写进 VO 草稿的 text 字段；缺省留空串由 AI 自己补'),
  startAt: z
    .number()
    .min(0)
    .max(600)
    .default(2)
    .describe('第一条口播的 start（秒）：给画面留出开场，别从 0 硬贴'),
  gapSec: z
    .number()
    .min(0)
    .max(30)
    .default(0.8)
    .describe('相邻两条口播的间隔（秒）：呼吸感；要紧排就给 0')
})

// ===== 交接任务书（S0 → S1，M15） =====

/**
 * 风格草案：技能底座下风格是「引用库里的风格卡（FLASH.md 实现手册）+ 一句自己的定调」，不是结构化枚举。
 * 字段全部可缺省——只给气质也行，美术角色负责落成实际方向。
 */
export const styleBriefSchema = z.object({
  name: z.string().max(60).optional().describe('风格名（照库里风格卡的叫法）'),
  mood: z.string().max(200).optional().describe('一句定调：情绪、质感、节奏'),
  refs: z
    .array(z.string().max(200))
    .max(4)
    .optional()
    .describe('参考的风格 slug 或参考库里 FLASH.md 的相对路径')
})

/**
 * S0 讨论态的产物：一张给 S1 开工的任务书。刻意不搬聊天原文——聊天是过程，这张书是结论，
 * 过程可以丢（S0 终结归档），结论必须能独立把片子做出来。
 */
export const handoffBriefSchema = z.object({
  goal: z.string().min(1).max(600).describe('一句话目标：这条片子要给谁看、说清什么'),
  theme: z.string().min(1).max(400).describe('定调：为什么这么做、抓住哪一种情绪'),
  plan: z
    .string()
    .min(1)
    .max(3000)
    .describe('叙事主线与节拍结构（开头怎么起、中间怎么推、收尾怎么落）'),
  styleDraft: styleBriefSchema
    .optional()
    .describe('风格草案（可只给气质与参考方向），S1 的美术角色会按它落具体风格'),
  copySegments: z
    .array(
      z.object({
        text: z.string().min(1).max(2000).describe('这一段的口播原文'),
        shotHint: z.string().max(300).optional().describe('这段画面大致怎么处理（点子，不是定稿）')
      })
    )
    .max(40)
    .optional(),
  shotIdeas: z
    .array(
      z.object({
        title: z.string().max(60).optional(),
        type: z.string().max(30).optional(),
        idea: z.string().min(1).max(500)
      })
    )
    .max(40)
    .optional(),
  points: z.array(z.string().max(300)).max(30).optional().describe('用户原话里必须守住的要点'),
  media: z
    .array(z.string().max(1000))
    .max(40)
    .optional()
    .describe('讨论时拖进指令框的文件绝对路径（S1 用 import_media 复制进工程）')
})
export type HandoffBrief = z.infer<typeof handoffBriefSchema>

/** POST /agent/handoff：省略即用会话里存着的那张书；projectName 来自首页「工程文件名称」输入框 */
export const agentHandoffSchema = z.object({
  projectName: z.string().max(80).optional(),
  brief: handoffBriefSchema.optional()
})
export type AgentHandoffInput = z.infer<typeof agentHandoffSchema>

/** briefs/ 归档的一条：交接成功与作废都落痕，事后能查「这张书最后怎么样了」 */
export interface BriefRecord {
  id: string
  createdAt: number
  outcome: 'handed-off' | 'abandoned'
  projectName?: string
  dir?: string
  runId?: string
  brief: HandoffBrief
}

/**
 * runs/ 归档的一条（一次 run 一份，M18）：收尾时落账，事后能查「这轮跑了什么、花了多少、怎么收的」。
 * 只记过程事实，不记聊天原文（原文在会话文件里），也绝不记 key。
 */
export interface RunRecord {
  runId: string
  startedAt: number
  endedAt: number
  /** 绑定的工程目录；null = 首页讨论态 */
  dir: string | null
  sessionKey: string
  role: string
  provider: string
  model: string
  /** 这次 run 实际用的深度思考等级（空跑恒 off，与 provider/model 同一口径记实档） */
  thinking: string
  status: AgentRunStatus
  turns: number
  toolCalls: number
  tokens: number
  /** 输入侧：input 含命中缓存的部分，cacheRead 是其中命中缓存的 token（老端点不回就记 0） */
  inputTokens?: number
  cacheReadTokens?: number
  /** 命中率 0–1（cacheReadTokens / inputTokens）；inputTokens=0 时缺省 */
  cacheHitRate?: number
  costUsd: number
  /** 开场诉求的节选（查账够用就行，全文在会话文件里） */
  prompt: string
  error?: string
}

/**
 * 角色（数据卡注册表：非子类、非框架，M16；P3 收敛成 1 主 + 4 子；P6 加混音师成 1 主 + 5 子）
 */

/**
 * 五子角色 = 总编（supervisor）下面的一次性子循环。
 * 文案并入策划、导演/摄影的活归总编与技能工程，新增只审不改的审核（P3）。
 * 纪律写在卡里，P6 起改成**按域切分的落盘**：剪辑（画面域）与混音师（音频域）各带 writes 真落盘，
 * 且各自只能写 `studioDomain` 那一域里的文件（名单在 `config/agent-rules.yaml`）——意见不落盘的旧纪律没被废，
 * 是被拆成了「谁懂谁写、写自己那一域」。
 * 为什么非改不可：真机那条 20 秒片里，音频由不懂混音的剪辑动手，在档位之间反复撞墙。
 */
export const AGENT_SUB_ROLES = ['planner', 'artist', 'editor', 'mixer', 'reviewer'] as const
export type AgentSubRole = (typeof AGENT_SUB_ROLES)[number]

export interface AgentRoleCard {
  id: AgentSubRole
  label: string
  /**
   * 角色名：名字里藏着一只陆地兽（与总编「鹿溪」同一路数——鹿溪不是鹿，狼屿不是狼；
   * 不用鸟类与水生——角色卡将来要画形象，陆地兽最好落笔），
   * 好记、有性子、像个人。进 buildRolePrompt 的开场自我介绍，
   * 也显示在设置页「角色」分配表与编辑器角色卡上。
   */
  name: string
  /** 一句话人设：设置页悬浮提示与 buildRolePrompt 共用同一份画像，别在渲染处另写 */
  persona: string
  /** 动手落盘的角色；`writes:false` 的子循环里，写轨工具在结构上压根不注册（tools.ts 的 add()） */
  writes: boolean
  /** 子循环的工具白名单（按名字点，越界即不注册） */
  tools: string[]
  /**
   * 这个角色的技能工程源码写域（P6 域切分）；缺省 = 一个字都不许写。
   * 只点域键，不点文件名：文件名是策略数据，住 `config/agent-rules.yaml`，
   * 由主进程 `agent-rules.ts` 的 `studioFenceFor()` 展开成围栏的 `allow`。
   * 读域不收窄：混音师要读 timeline.js 才知道 DUR 与切点，剪辑要读 score.mjs 才知道轨表。
   */
  studioDomain?: StudioDomainKey
  /** AGENT.md 里的口径节选，逐条原文（docs-consistency 门禁比对，节选不许漂成方言） */
  doctrine: string[]
  /**
   * MBTI 人格：不是给模型贴标签算命，而是给「这个角色该有什么说话做事的倾向」一个
   * 可记忆的抓手——策划共情表达、美术意象优先、剪辑动手干脆、混音按表办事、审核独立挑剔。
   * 进 buildRolePrompt 的人设行，也显示在设置页「角色」分配表里。
   */
  mbti: string
  /** 人设与产出契约：buildRolePrompt 的地基 */
  instruction: string
}

/** 子循环回合上限（pi 没有 maxSteps，这是「跑完即散」的唯一刹车） */
export const SUB_ROLE_MAX_TURNS = 25
/** 总编（工程态）回合上限 */
export const SUPERVISOR_MAX_TURNS = 80

export const AGENT_ROLE_CARDS: AgentRoleCard[] = [
  {
    id: 'planner',
    label: '策划',
    name: '狐汐',
    persona: '点子像晚潮一样来得又快又密，总能把观众心里那句话先一步说出来',
    mbti: 'ENFJ（主人公）',
    writes: false,
    tools: ['list_media', 'list_audio', 'get_journal', 'get_focus', 'list_extensions', 'read_ref'],
    doctrine: ['旁白词级时间戳（全片绝对秒）是唯一直时钟', '一段一到三句，说人话、能读出来'],
    instruction:
      '你定这条片子说什么、按什么节拍说：目标、给谁看、要观众记住哪一句，再切成节拍（每拍给意图与大致秒数）。' +
      '文案也归你：逐段口播一段一到三句、说人话能读出来，每段给 estSec 预期秒数。' +
      '节拍是骨架不是分镜，estSec 只是让画面排得开的预期（真实时长由配音词钟算）；画面怎么演交给总编。'
  },
  {
    id: 'artist',
    label: '美术',
    name: '兔禾',
    persona: '安静温软，心里种着一片月光下的禾田，聊起色彩光影眼睛会发亮',
    mbti: 'INFP（调停者）',
    writes: false,
    tools: [
      'list_media',
      'locate_media',
      'get_focus',
      'see_current_frame',
      'get_cover',
      'see_cover',
      'list_extensions',
      'read_ref'
    ],
    doctrine: [
      '**没有风格枚举**——风格从库里挑、按内容定调',
      '美术动手前先 `list_extensions` / `read_ref` 读内置风格图鉴：**先从 CORE.json 的 28 张精选挑方向**，都不贴切再看 INDEX.md 全量风格表；选定后读 `styles/<slug>/FLASH.md`（实现手册）并照它实现，`STYLE.md` 只作气质参考，两者不一致以手册为准；挑技法可融合可改编（第 7 节融合接口写明能和谁搭），库里没有解决方案才自己实现；缺口要在意见里点名（缺什么素材/什么技法），不许默默造轮子',
      '手册头部写着「冲突以原文为准」的是旧版清单：按它头部声明的规则做'
    ],
    instruction:
      '定这条片子的视觉方向：先 list_extensions / read_ref 读内置风格图鉴（先看 CORE.json 的 28 张精选，都不贴切再看 INDEX.md 全量，然后读 `styles/<slug>/FLASH.md`——实现手册，照它实现；STYLE.md 只作气质参考）' +
      '挑 1~2 个方向写明理由，再给 name / mood / 参考目录；库里没有合适的方向才自己推导，' +
      '缺口在意见里点名（缺什么参考）。方向要能被写成一段能执行的画面描述，不是形容词堆叠。' +
      '把手册第 0 节的 5 条判据与第 1 节的 STYLE_LOCK 原样带进意见，剪辑照它落盘；' +
      '交回前用手册第 8 节的自检清单逐条过一遍，指不出对应实现的条目要么改掉、要么在意见里说明破例理由。'
  },
  {
    id: 'editor',
    label: '剪辑',
    name: '狼屿',
    persona: '话少眼利，像孤狼盯着猎物一样盯节奏，出手又快又准',
    mbti: 'ISTP（鉴赏家）',
    writes: true,
    tools: [
      'list_media',
      'locate_media',
      'annotate_asset',
      'see_frame',
      'get_focus',
      'see_current_frame',
      'get_cover',
      'see_cover',
      'list_audio',
      'get_journal',
      'detect_bpm',
      'list_extensions',
      'read_ref',
      'import_media',
      'read_studio_file',
      'write_studio_file'
    ],
    studioDomain: 'picture',
    doctrine: [
      '写盘只有一条通道：素材走 import_media、画面源码走 write_studio_file，不碰 project.json 与产物目录',
      '封面也是你的域（studio/cover.html + cover.js）：改封面先 get_cover 看文案、see_cover 看图，改完只改 cover.js',
      '封面与片子是两份画面源码、共享同一套主色与字体：改了片子主色/字体，记得把 COVER 的配色一起改，别让两张脸漂开',
      '技法库 studio/kit.js 只读不改（网点 / 抖线 / 纸纹 / 发光这些画法都在里面）：要用的函数它没有，就在 index.html / timeline.js 里自己写',
      '任一步坏整批拒'
    ],
    instruction:
      '你是画面域的动手角色：素材用 import_media 复制进工程，画面代码先 read_studio_file 看清现状、再 write_studio_file 整份覆盖。' +
      '风格手册 FLASH.md 是实现权威：第 2 节的分层与第 6 节的两段范例照着写，第 0 节 5 条判据是像不像的标准。' +
      '动笔顺序照手册第 2 节那一行：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改，别先在脑子里设计完整条片。' +
      '风格手册点名的技法先 read_studio_file kit.js 看头部速查表，从 ./kit.js 取用；它是只读的公共依赖，缺的函数在画面源码里自己写，不改它。' +
      '片长与节拍全在 timeline.js（`export const DUR` 与词钟切点），配音返回的 words 是唯一真时钟，别自己估秒。' +
      '音频不归你：配音、配乐、音效、score.mjs 都是混音师的域，你只把「需要几条轨、各落在哪一秒」写进汇报，让总编去叫混音师。' +
      '你不碰 build.sh、不碰 out/ 与 qa/、不改 project.json。最后回一段短汇报：改了什么、现在的 DUR 是多少、还差什么。'
  },
  {
    id: 'mixer',
    label: '混音师',
    name: '狸晚',
    persona: '不动声色却把每一轨都安排得妥妥帖帖，差 0.5dB 都要连夜返工',
    mbti: 'ISTJ（物流师）',
    writes: true,
    tools: [
      'list_media',
      'list_audio',
      'detect_bpm',
      'get_focus',
      'get_journal',
      'read_studio_file',
      'write_studio_file',
      'probe_audio',
      'tts_synthesize',
      'synth_bgm',
      'synth_sfx'
    ],
    studioDomain: 'audio',
    doctrine: [
      '落点与响度只认 probe_audio 的实测，不认估',
      '多轨叠加写 score.mjs（入口必须是 `export default function score(S)`），不手搓 audio/final.wav',
      '音轨只从 audio/ 起：配音、配乐、音效都自己产，不等外部素材'
    ],
    instruction:
      '你是音频域的动手角色：先 read_studio_file 读 timeline.js 弄清片长 DUR、词钟与切点，再按内容设计音轨——' +
      '口播逐段 tts_synthesize（一条一段，别并发）、底乐 synth_bgm（想起伏就按小节分段配器）、落点音效 synth_sfx。' +
      '每产一条就 probe_audio 量实测时长与响度，落点按实测给；外部真曲才需要 detect_bpm，合成曲的拍网格直接用返回的 firstBeatSec。' +
      '多轨叠加的正路是把轨表写进 score.mjs：入口必须是 `export default function score(S)`（技能侧调 `mod.default || mod.score`），' +
      '先 read_studio_file 读现有的 score.mjs 照它的写法。S 的 API：S.tempo(bpm) / S.bar(n) / S.load(file) 取回 clip / ' +
      'S.bus(name, {gain, reverb, pan, duck}).add(clip, atSec, {gain, pan}) / S.pop(note) / S.tick() / S.whoosh(sec) / ' +
      'S.impact() / S.shimmer(sec) / S.riser(sec) / S.duck(t, depth, holdSec) / S.duckRange(t0, t1, depth)；总线响度收到 −14 LUFS 量级。' +
      '写成 buildScore 或别的具名入口不会被调用（真机 run 572a7c45 就这么空转了一次）。' +
      '技能侧没有多轨 mixdown 命令，手搓 audio/final.wav 是死路（真机实测：`file` 档对时长卡 ±1 帧，搓不出就别搓）。' +
      '两套引用别混：@media/ 是给应用台账看的（list_audio / probe_audio 认它），score.mjs 里只能写工具一起返回的 studioRef（../audio/…；长片章在 studio/long/chapters/<id>/ 下，前缀再多两层），' +
      '把 @media/ 抄进源码只会在出片时报文件找不到。' +
      '你只写音频域那几个文件，画面代码一个字都不许动。交回 JSON：档位、轨表（ref/studioRef/atSec/durSec/gain）、这次落了哪些文件、还缺什么。'
  },
  {
    id: 'reviewer',
    label: '审核',
    name: '猫弦',
    persona: '安静蹲在高处，耳朵贴着每一根弦，音不准、帧不对就竖起尾巴点名',
    mbti: 'INTJ（建筑师）',
    writes: false,
    tools: [
      'read_qa',
      'render_strip',
      'list_media',
      'get_journal',
      'get_focus',
      'see_current_frame',
      'list_extensions',
      'read_ref'
    ],
    doctrine: [
      '审核只看导出材料，不改画面源码',
      '连续 3 轮不过升级人工，绝不自动放行',
      '审核连续 10 条片 0 issue → 判定走过场',
      '风格自检清单逐条核对，指不出对应实现就算不合格'
    ],
    instruction:
      '你是只审不改的审核：先用 read_qa 读最新审核报告与 qa 明细，再用 render_strip 列审片材料，' +
      '对着我给你的导出材料挑问题，别去猜技能工程源码里写了什么。' +
      '风格那一关按清单过：用 read_ref 读该风格同目录的 FLASH.md——第 8 节自检清单逐条核对，' +
      '再对着第 0 节 5 条视觉判据看导出帧（主体尺度、色场占比、材质在不在）；' +
      '头部写着「冲突以原文为准」的旧版清单按它的自检清单；都没有就按 STYLE.md 的 not / never。' +
      '逐条对照导出材料给结论——合格的条目不写，不合格的每条给 severity / label / detail / evidence，' +
      'evidence 指向具体帧或具体读数，不许写「感觉不对」。' +
      '每条问题给 severity / label / detail / evidence；没有阻断级问题就给 pass，有就给 revise 并点名。' +
      '你不落盘、不转交、不复审：结论交回总编，由服务端记进审核报告；连续不过会升级人工。'
  }
]

export function agentRoleCard(id: string): AgentRoleCard | undefined {
  return AGENT_ROLE_CARDS.find((c) => c.id === id)
}

// ===== 意见的输出契约（zod 单源：提示里的 schema 说明与校验都从这一份生成） =====

export const plannerOpinionSchema = z.object({
  goal: z.string().min(1).max(300).describe('这条片子要办成的事'),
  audience: z.string().min(1).max(200),
  thesis: z.string().min(1).max(300).describe('观众看完要记住的那一句'),
  beats: z
    .array(
      z.object({
        intent: z.string().min(1).max(200),
        secHint: z.number().min(0.5).max(600),
        lines: z.number().int().min(1).max(12).optional()
      })
    )
    .min(1)
    .max(30),
  /** P3：文案并入策划，逐段口播作为可选字段挂在同一个意见里（不另起一个子循环） */
  segments: z
    .array(
      z.object({
        text: z.string().min(1).max(2000),
        estSec: z.number().min(0.5).max(120),
        shotHint: z.string().max(300).optional()
      })
    )
    .max(40)
    .optional()
})

export const artistOpinionSchema = z.object({
  refs: z
    .array(z.string().max(400))
    .max(4)
    .optional()
    .describe('读来的图鉴方向与理由，每条一句到两句'),
  style: styleBriefSchema,
  reason: z.string().min(1).max(400)
})

/**
 * 混音师交回的轨表：它既落盘也交结构化结果——总编要靠这张表把切点写进 timeline.js，
 * 只交一段散文就得让总编猜「每一秒上有几条轨」（真机 20 秒那次正是这么猜歪的）。
 */
export const mixerOpinionSchema = z.object({
  tier: z
    .enum(SHOWREEL_AUDIO_MODES)
    .describe('这条片最终落哪一档：scaffold_project / run_build 的 audio 就填它'),
  durSec: z.number().min(0.04).max(3600).describe('音频盖到的总秒数，要和 timeline.js 的 DUR 对上'),
  tracks: z
    .array(
      z.object({
        ref: z
          .string()
          .min(1)
          .max(300)
          .describe('应用侧引用：@media/xxx.wav（工具返回的 ref，跟工程台账一个口径）'),
        studioRef: z
          .string()
          .min(1)
          .max(300)
          .describe(
            '写进 score.mjs 的相对引用：../audio/xxx.wav（长片章在 studio/long/chapters/<id>/ 下，前缀更长），技能工程里不认 @media/'
          ),
        role: z
          .enum(['narration', 'bgm', 'sfx', 'pad'])
          .describe('这条轨的身份：口播 / 底乐 / 音效 / 铺底'),
        atSec: z.number().min(0).max(3600).describe('落点：全片绝对秒（对着 timeline 的词钟给）'),
        durSec: z.number().min(0.02).max(1800).describe('probe_audio 量出来的实测秒数，不是估的'),
        gainDb: z
          .number()
          .min(-60)
          .max(12)
          .optional()
          .describe('相对增益 dB：口播盖过底乐是常识，缺省按 0')
      })
    )
    .max(80),
  files: z
    .array(z.string().max(200))
    .max(12)
    .describe('这次真落进技能工程音频域的相对名（没落就交空数组，别报没写过的文件）'),
  gaps: z.array(z.string().max(300)).max(12).describe('还缺什么：要总编改哪一处、缺什么素材或技法')
})

/** 意见角色 → 输出契约；剪辑交文字汇报（null），混音既落盘也交轨表 JSON */
export function agentOpinionSchemaFor(role: AgentSubRole): z.ZodType<unknown> | null {
  switch (role) {
    case 'planner':
      return plannerOpinionSchema
    case 'artist':
      return artistOpinionSchema
    case 'mixer':
      return mixerOpinionSchema
    case 'reviewer':
      return reviewOpinionSchema
    case 'editor':
      return null
  }
}

export const delegateArgsSchema = z.object({
  role: z.enum(AGENT_SUB_ROLES),
  task: z.string().min(1).max(4000).describe('给这个角色的一次性任务：要它做什么、已有哪些结论')
})
export type DelegateArgs = z.infer<typeof delegateArgsSchema>

// ===== 事件帧（GET /agent/events 单源；渲染层零聊天状态，一切从这里回放） =====

export const AGENT_RUN_STATUSES = [
  'running',
  'waiting_approval',
  'done',
  'cancelled',
  'failed'
] as const
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number]

export type AgentFrame =
  | {
      seq: number
      ts: number
      type: 'run_started'
      runId: string
      dir: string | null
      role: string
      provider: string
      model: string
      /** 这次 run 用的深度思考档（UI 的「开工」行要照实报，别看当前设置猜） */
      thinking: string
      /** 这次 run 的开场诉求：回放（换页/重挂）时也要能还原用户说了什么 */
      prompt: string
      tools: string[]
    }
  | { seq: number; ts: number; type: 'text_delta'; runId: string; text: string }
  | { seq: number; ts: number; type: 'assistant_text'; runId: string; text: string; role?: string }
  | {
      seq: number
      ts: number
      type: 'tool_call'
      runId: string
      callId: string
      tool: string
      args: unknown
      role?: string
    }
  | {
      seq: number
      ts: number
      type: 'tool_result'
      runId: string
      callId: string
      tool: string
      ok: boolean
      text: string
      durationMs?: number
      role?: string
    }
  | {
      seq: number
      ts: number
      type: 'delegate_start'
      runId: string
      callId: string
      role: AgentSubRole
      task: string
    }
  | {
      seq: number
      ts: number
      type: 'delegate_end'
      runId: string
      callId: string
      role: AgentSubRole
      ok: boolean
      text: string
    }
  | {
      seq: number
      ts: number
      type: 'approval_required'
      runId: string
      callId: string
      tool: string
      args: unknown
      reason: string
    }
  | {
      seq: number
      ts: number
      type: 'approval_resolved'
      runId: string
      callId: string
      decision: 'approved' | 'denied' | 'cancelled'
    }
  | {
      seq: number
      ts: number
      type: 'turn_end'
      runId: string
      turn: number
      tokens: number
      costUsd: number
    }
  | {
      /** 模型输出撞到上限、这一回合没做完：随后会续写（resume/max），到顶如实报错 */
      seq: number
      ts: number
      type: 'turn_truncated'
      runId: string
      role?: string
      resume: number
      max: number
    }
  | { seq: number; ts: number; type: 'steer'; runId: string; text: string }
  | { seq: number; ts: number; type: 'brief_proposed'; runId: string; brief: HandoffBrief }
  | {
      /** 鹿溪助手投给工程会话的交接卡：项目对话框里以一张卡出现，随后那条会话接着跑 */
      seq: number
      ts: number
      type: 'handoff_card'
      runId: string
      dir: string
      from: string
      title: string
      goal: string
      brief?: string
      note?: string
    }
  | { seq: number; ts: number; type: 'error'; runId: string; message: string }
  | {
      seq: number
      ts: number
      type: 'run_finished'
      runId: string
      status: AgentRunStatus
      turns: number
      toolCalls: number
      costUsd: number
      summary?: string
    }

/** 发事件时的入参形状（seq/ts 由状态机盖；union 必须按成员分发 Omit，否则只剩公共键） */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type AgentFrameInput = DistributiveOmit<AgentFrame, 'seq' | 'ts'>

export const AGENT_FRAME_TYPES = [
  'run_started',
  'text_delta',
  'assistant_text',
  'tool_call',
  'tool_result',
  'delegate_start',
  'delegate_end',
  'approval_required',
  'approval_resolved',
  'turn_end',
  'turn_truncated',
  'steer',
  'brief_proposed',
  'handoff_card',
  'error',
  'run_finished'
] as const

/**
 * 事件帧的线上校验：只锁信封（seq/ts/runId/type 都得在清单里），载荷按 TS 类型读。
 * 帧由本进程自己生成，逐字段复述 zod 只会和类型定义漂；坏帧宁可点名也不静默丢。
 */
const agentFrameEnvelopeSchema = z
  .object({
    seq: z.number().int(),
    ts: z.number(),
    runId: z.string(),
    type: z.enum(AGENT_FRAME_TYPES)
  })
  .passthrough()

/** 解析一帧 SSE 文本（与 setup-logic 的 parseSseFrame 同口径）：`: ping` 心跳与注释行返回 null */
export function parseAgentSseFrame(frame: string): AgentFrame | null {
  const dataLines = frame.split(/\r?\n/).filter((l) => l.startsWith('data:'))
  if (dataLines.length === 0) return null
  const raw = dataLines.map((l) => l.slice(5).trimStart()).join('\n')
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error(`agent SSE 坏帧（非 JSON）：${raw.slice(0, 120)}`)
  }
  const parsed = agentFrameEnvelopeSchema.safeParse(json)
  if (!parsed.success)
    throw new Error(
      `agent 事件帧不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
    )
  return json as AgentFrame
}

export const pendingApprovalSchema = z.object({
  callId: z.string(),
  tool: z.string(),
  args: z.unknown(),
  reason: z.string(),
  askedAt: z.number()
})
export type PendingApproval = z.infer<typeof pendingApprovalSchema>

/** GET /agent/status：页头徽标 + SSE 重挂时的快照（渲染层照例过 zod，坏契约点名） */
export const agentStatusSchema = z.object({
  state: z.enum([...AGENT_RUN_STATUSES, 'idle']),
  runId: z.string().nullable(),
  dir: z.string().nullable(),
  role: z.string(),
  provider: z.string(),
  model: z.string(),
  /** 这次 run（空闲时 = 设置里那档）的深度思考等级 */
  thinking: z.enum(AGENT_THINKING_LEVELS),
  /**
   * 内部 AI 现在用不了的原因（null = 可用）。没配模型或没填 Key 时就直接是这句话：
   * 页面据此禁用发送并原样提示，不再有「空跑」那层假语义。
   */
  blockedReason: z.string().nullable(),
  turns: z.number(),
  toolCalls: z.number(),
  tokens: z.number(),
  /** 实际花费只作透明记账（用户承担），不再当任何闸；没有上限字段 */
  costUsd: z.number(),
  lastSeq: z.number(),
  startedAt: z.number().nullable(),
  pendingApproval: pendingApprovalSchema.nullable(),
  pendingBrief: handoffBriefSchema.nullable(),
  error: z.string().nullable()
})
export type AgentStatus = z.infer<typeof agentStatusSchema>

// ===== stub 档位（无 key 空跑：CI 与 UI 联调用，仿 TTS 的 silent） =====

export const agentStubStepSchema = z.union([
  // stopReason 是「输出被截断」这条路径的脚本口（P6-6 真机踩过 stopReason=length）
  z.object({ text: z.string().max(4000), stopReason: z.literal('length').optional() }),
  z.object({ tool: z.string().min(1).max(60), args: z.record(z.string(), z.unknown()).optional() })
])
export type AgentStubStep = z.infer<typeof agentStubStepSchema>

export const agentStubScriptSchema = z.array(agentStubStepSchema).max(40)

/** 缺省空跑计划：只读、不落盘——UI 联调看到「工具卡 + 汇报」，但不污染工程 */
export const DEFAULT_STUB_PLAN: AgentStubStep[] = [
  { tool: 'list_media' },
  { tool: 'list_audio' },
  {
    text: '（stub 空跑）已读到当前工程现状：素材与配音清单如上。这是无 key 的固定计划，不产生任何写入。'
  }
]

/**
 * 首页讨论态（S0，dir=null）的缺省空跑计划。
 * 为什么单开一张：这一态压根没注册工程面工具，套用 DEFAULT_STUB_PLAN 会让存根去点
 * list_media / list_audio 而被逐条拒（满屏红色工具卡，却掩掉了真正要看的东西——交接卡片）。
 * 收到 propose_brief 为止，无 key 也能把「选片型建工程 → 聊 → 任务书 → 同意实施 → 开工」整条走通。
 *
 * 步序有讲究：存根按计划逐条回放，一条纯文本就终结这次回合循环（没有工具调用就没有下一步），
 * 所以工具在前、汇报文本收尾——和 DEFAULT_STUB_PLAN 同一形状。
 */
export const HOME_STUB_PLAN: AgentStubStep[] = [
  {
    tool: 'propose_brief',
    args: {
      goal: '（stub）用一分钟把一件概念讲给非专业的同事听',
      theme: '（stub）不铺背景，直接抛结论，再用两个理由撑住它',
      plan: '（stub）开场 4s 抛结论 → 中段 10s 给两条理由（一段一个点子）→ 收尾 5s 给一个行动',
      copySegments: [
        { text: '（stub）第一段口播：先把结论说出来。', shotHint: 'title 镜抛结论' },
        { text: '（stub）第二段口播：给两条理由。', shotHint: 'keyword 镜列要点' },
        { text: '（stub）第三段口播：收在一个行动上。', shotHint: 'plain 镜落款' }
      ],
      shotIdeas: [{ idea: '（stub）结论当门面，理由逐个亮，落款收干净' }],
      points: ['（stub）固定计划的样品：要点照抄用户原话']
    }
  },
  {
    text: '（stub 空跑）任务书已交，点「同意实施」就接管当前工程开工。这一档不联网、一个字不落盘。'
  }
]

/**
 * stub 档的角色缺省计划：只证管线接线（意见过得了契约、总编收得下），不产出真内容。
 * 和 DEFAULT_STUB_PLAN 同一口径——全只读工具 + 一段固定文本，一个字都不落盘。
 * 意见角色交回的 JSON 是「形状合规的样品」，换成别的文本就会撞上输出契约并被如实点名。
 */
export const STUB_ROLE_PLANS: Record<AgentSubRole, AgentStubStep[]> = {
  planner: [
    { tool: 'list_media' },
    {
      text: '{"goal":"（stub）用一条短片把一件事说清楚","audience":"（stub）看得懂术语的同事","thesis":"（stub）一句话结论","beats":[{"intent":"开场抛结论","secHint":4,"lines":1},{"intent":"中段给两条理由","secHint":10,"lines":2},{"intent":"收尾给行动","secHint":5,"lines":1}],"segments":[{"text":"（stub）第一段口播","estSec":4}]}'
    }
  ],
  artist: [
    { tool: 'list_extensions' },
    {
      text: '{"refs":["（stub）没读图鉴：无 key 空跑"],"style":{"name":"stub 深蓝","mood":"（stub）固定气质，只证意见形状能过契约","refs":[]},"reason":"（stub）固定风格，只证明意见形状能过契约"}'
    }
  ],
  editor: [
    { tool: 'list_audio' },
    {
      text: '（stub 剪辑）自检跑完，这一档不落盘：上面收到的意见形状都合规，装配留给你接真模型来做。'
    }
  ],
  mixer: [
    { tool: 'list_audio' },
    {
      text: '{"tier":"synth","durSec":8,"tracks":[{"ref":"@media/bgm-124bpm-4bars.wav","studioRef":"../audio/bgm-124bpm-4bars.wav","role":"bgm","atSec":0,"durSec":8}],"files":[],"gaps":["（stub）这一档一个字不落盘：只证混音轨表的形状能过契约"]}'
    }
  ],
  reviewer: [
    { tool: 'read_qa' },
    {
      text: '{"verdict":"pass","summary":"（stub）只证审核意见形状能过契约：没读到真导出材料，不给真结论。","issues":[]}'
    }
  ]
}

/**
 * 会话角色：discuss = 首页 S0 讨论态（只谈不写）；
 * supervisor = 工程绑定的总编循环（五子角色自 M16 起用 delegate 挂到它下面）。
 */
export const AGENT_ROLES = ['supervisor', 'discuss'] as const
export type AgentRole = (typeof AGENT_ROLES)[number]

/** POST /agent/run 的请求体：dir = 会话绑死的工程目录（省略 = 首页讨论态，结构上没有写工具） */
export const agentRunSchema = z.object({
  prompt: z.string().min(1).max(20000),
  dir: z.string().max(1000).optional(),
  role: z
    .enum(AGENT_ROLES)
    .optional()
    .describe('省略 = 按会话态挑：绑工程 supervisor，首页讨论 / 灵感会话 discuss'),
  /** 灵感库弹窗专属会话：按这条灵感 id 隔离历史、注入全文、只挂灵感五条工具 */
  inspirationId: z.string().min(1).max(200).optional(),
  /** 全局助手（鹿溪助手）：独立实例、跨页面常驻、可挂应用控制面工具 */
  assistant: z.boolean().optional(),
  /** 覆盖系统提示（角色提示注入与内核自测用） */
  systemPrompt: z.string().max(20000).optional(),
  /** 仅 stub 档生效：固定计划脚本，缺省用 DEFAULT_STUB_PLAN */
  script: agentStubScriptSchema.optional(),
  /**
   * 仅 stub 档生效：角色 id → 该角色子循环的固定计划（M16 自测用）。
   * 没给的角色回落到 STUB_ROLE_PLANS；两者都没有 = 子循环交不回意见，如实报错。
   */
  roleScripts: z.partialRecord(z.enum(AGENT_SUB_ROLES), agentStubScriptSchema).optional()
})
export type AgentRunInput = z.infer<typeof agentRunSchema>

export const agentApproveSchema = z.object({
  callId: z.string().min(1).max(64),
  decision: z.enum(['approve', 'deny']),
  note: z.string().max(500).optional()
})

export const agentSteerSchema = z.object({ text: z.string().min(1).max(4000) })
