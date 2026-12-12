/**
 * 任务卡：把「当前工程现状 + 执行通道规则」压成一段可粘贴给外部 AI 的 markdown。
 * 纯函数、node-free：主进程路由与 renderer 复制按钮共用同一份文本（所见即所发）。
 * 卡片不是指令——它是上下文；真正干活的是 MCP 工具或技能 CLI。
 *
 * 2026-11-04：doc 契约节整段删除。画面住在技能工程（studio.dir）的源码里，
 * 卡片只描述「工程是什么、素材有什么、能用哪些工具」，不再假装复述一套分镜 schema。
 */
import { z } from 'zod'
import { filmSizeLabel, type MediaRecord } from './project-schema.ts'
import type { CardExtension } from './extensions-registry.ts'
import { VOICE_TOOLS } from './voice-catalog.ts'

/** 引用便签：卡片里列出，人话描述与机器锚点同行，AI 回话时原样带回来即可对号入座 */
export const refTokenSchema = z.object({
  label: z.string(),
  token: z.string(),
  hint: z.string()
})
export type RefToken = z.infer<typeof refTokenSchema>

export interface CardContext {
  projectName: string
  /** 工程目录（打开时才有）：AI 换会话/重开后可用 open_project 精确回到这个工程 */
  projectDir?: string
  /** 片型（建工程时就定死） */
  format?: string
  /** 出片画幅（建工程时选定，project.json.size；缺席 = 按片型推导） */
  size?: string | null
  /** 风格引用：库里 slug 或自有风格目录 */
  style?: { slug?: string; ownStyleDir?: string } | null
  /** 技能工程目录（相对工程目录）：画面代码住这里 */
  studioDir?: string | null
  /** 交付物索引（出过片才有） */
  deliverable?: { mp4?: string; poster?: string; srt?: string; credits?: string } | null
  media: MediaRecord[]
  /** TTS 与配乐产物 */
  audio?: MediaRecord[]
  /** 可用参考库（随包内置的风格图鉴）：AI 的技法灵感来源，有就进卡 */
  extensions?: CardExtension[]
  /** 最近工程落过的片风格（名字+定调一句话）：AI 定调时避重，别让每支片长一个样 */
  recentStyles?: { project: string; name: string; mood: string }[]
  /** 用户在名称框输入的意向工程名（还没同名工程时，命名场合用它） */
  intendedName?: string
  /** 用户在首页「画面比例」选中的档；工程还没建时任务卡靠它把 size 交给 create_project */
  intendedSize?: string
  /** 配音缺省行文案（按当前 TTS 设置动态生成；不填回退 Edge 晓晓） */
  ttsDefault?: string
}

/** 卡片 id：人一眼看出是哪一刻生成的，账本 target 里也用它对账 */
export function newCardId(now = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  const rand = Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, '0')
  return `card-${stamp}-${rand}`
}

const CHANNEL_RULES = [
  '计划先行是硬闸，不是建议：动手之前，先把「要做什么、做成什么样」讲给用户听并得到认可——没有确认就闷头开做是被明确禁止的行为。',
  '你是「操作客户端」的一方：工程没建就调 MCP create_project（名称按「工程文件名称」行；卡里没有那行就按内容起名；用户已选定画幅就按卡里「出片画幅」行把对应 size 传给 create_project，别改成片型缺省），工程没开就 open_project——窗口会自动跳进工作室页，用户全程看得见。',
  '工程目录里只有 media/、audio/ 归你（且只经 import_media / tts_synthesize / synth_bgm / synth_sfx 这类工具写）；studio/ 源码只经 write_studio_file 落盘。project.json 不许手改。',
  '画面代码不在本仓：它在技能工程（studio.dir，motion-showreel 工程）里，只经 write_studio_file 落盘；出片用 run_build / run_long_film，小样用 render_preview，单独复核用 run_verify。不要自己直接调技能脚本，不要自己写渲染代码，也不要往客户端运行时里塞可执行模块。',
  '配音与素材有组合通道：tts_synthesize（文案 → 真配音 + 词级时间戳）、import_media（把用户 [file:…] 卡指向的外部文件复制进工程 media/）。',
  '每一步都在工程 journal.jsonl 留痕（source=agent，卡片号进 target）。别静默改，改完发一段人话摘要说明动了哪些文件。',
  '素材有两种引用别混：工具参数与台账用 @media/<文件名>（素材已由人在软件里导入或 TTS 产物），写进技能源码（timeline.js / score.mjs）时只能用工具返回的 studioRef（../media/… / ../audio/…）；把 @media 抄进源码会直接找不到文件。',
  '配色、字体、音乐、采样库的出处必须能写进 CREDITS——拿不准就换成可商用的，别留下授权不明的素材。',
  '人声优先是混音硬规则：music/foley 必须在整句配音期间持续压低——用 S.duck(n.start, 1, n.end - n.start) 覆盖整句（只压句首等于没压）；有 voice bus 时引擎会自动 sidechain，但别依赖它来弥补「句首压一下」的写法。配音期间 BGM 至少比人声低 12 dB。',
  '画幅是硬边界：坐标从 stageSize() 的 W/H/U 推导，要读的字必须完整落在画幅内并避开平台安全区；长句先换行或缩字号，不许让字被边缘裁掉。',
  '一镜一个主张：同一时刻只留一个主视觉 + 一层文字，不要叠卡片/标签/数据条。出片前 build.sh 的 text-check 必须零 cut/overlap/bleed（确属艺术留白写进 timeline.js ACK_TEXT），再逐镜检查 qa/final-sheet 与 still，画面看不懂就重做。',
  '一条片子一个主风格：先在 timeline.js 写 STYLE_LOCK（slug / palette / type / subtitle / moves / signature / transitions），每个镜头带 move / composition；至少 4 种 move、签名动作必须真的用上。确实需要按镜头换画面语法时，再写可选的 STYLE_SET（最多 3 种、每种至少 2 镜；镜头 move 只能取它自己那套的 moves；两套之间必须共享一个色值或一种字体）——混用是两套语法分工，不是把几种风格拼在一起。默认的「圆角卡片 + 弹性弹入 + 通用 fade」是模板，不是风格。'
].map((s) => `- ${s}`)

const CONTRACT_NOTES = [
  'project.json（v2，单版本）：`{version:2, name, createdAt, format, size?, style?, studio?, deliverable?}`。',
  'format 五型：explainer 知识科普 / textbook 教材动画 / promo 产品宣传 / feed 营销号 / vlog 实拍剪辑。建工程时定死，不能改。',
  'size 是出片画幅（1920x1080 等常用档），建工程时一次选定、之后锁定；换画幅只能 duplicate_project 复制成新工程，不许手改 project.json。',
  'style 是引用不是副本：`{slug}` 指内置风格卡（`builtin-styles/styles/<slug>/`，其中 FLASH.md 是实现手册、STYLE.md 是气质原文），`{ownStyleDir}` 指本工程自建风格目录。',
  'studio：`{engine:"motion-showreel", dir}`——技能工程相对路径。画面状态（场景/时间轴/调色）全在那份源码里，takeone 只存索引。',
  'deliverable：`{mp4, poster?, srt?, credits?}`——出片后由技能产出，UI 直接读，不去解析技能目录。',
  '素材引用统一 `@media/<文件名>`，与 audio/ 里的产物同一语法。',
  '用户指令里的引用卡：`[shot:<id>]` / `[seg:<id>]` 指技能工程 timeline.js 的镜头 / 旁白 id；`[frame:<秒数>]` 指成片里第几秒的那一帧（人从监视器画面拖进来的），按秒去技能源码里找对应画面；`[cue:<音效名>@<秒>]` 指 timeline.js CUES 里那个时间点的音效；`[seg:<id>]` 常伴随它的配音 `[media:@media/vo-….wav]` 与「旁白文案」原文一起拖入——改词 / 换配音以这组为准；`[media:…]` / `[file:…]` 是素材与外部文件路径。'
].map((s) => `- ${s}`)

function mediaLines(items: MediaRecord[], emptyHint: string): string[] {
  if (items.length === 0) return [`- （${emptyHint}）`]
  return items.map(
    (m) =>
      `- \`media:${m.file}\`｜${m.ref}｜${m.durationSec ? `${m.durationSec.toFixed(1)}s` : ''}${m.width ? ` ${m.width}x${m.height}` : ''}${m.hasAudio ? ' 有声' : ''}${m.error ? ` 探测失败：${m.error}` : ''}`
  )
}

/** 配音音色表：俗称 → voice id，外加「换配音」的操作口径 */
function voiceLines(): string[] {
  const tools = VOICE_TOOLS.map((t) => {
    if (t.voices.length === 0) return `- ${t.name}：无固定音色表（${t.note}）`
    const list = t.voices.map((v) => `${v.label}=${v.id}`).join('｜')
    return `- ${t.name}：${list}${t.voicesNote ? `（${t.voicesNote}）` : ''}`
  })
  return [
    '',
    '### 配音音色表（俗称 → voice id）',
    '',
    '用户说「用 Edge 的慧慧」这类俗称时按表解析；表里没有就如实问用户，不要瞎猜。',
    ...tools,
    '- 换配音（用户说「把所有/某段配音换成 XX 的 YY」）：逐句调 tts_synthesize（text + voice），一段一调别并发；新音频的时长与原句不同，画面切点要跟着改。'
  ]
}

/** 参考库 → 卡片一节：告诉 AI 包内有风格图鉴可读，别闭门造车 */
function extensionLines(ctx: CardContext): string[] {
  const ext = ctx.extensions ?? []
  if (ext.length === 0) return []
  return [
    '',
    '## 参考库',
    '',
    '定调与画面手法先从内置风格图鉴里挑方向（先看 CORE.json 的 28 张精选，用户明确要更冷门方向再看 INDEX.md 全量；选定后读 styles/<slug>/FLASH.md 实现手册照着做，STYLE.md 只作气质参考）：',
    ...ext.map((e) => `- \`${e.name}\`｜${e.note}｜本地目录 ${e.dir}`)
  ]
}

function refTokens(ctx: CardContext): RefToken[] {
  return [
    ...ctx.media.map((m) => ({
      label: `素材：${clip(m.file, 18)}`,
      token: `media:${m.file}`,
      hint: m.durationSec ? `${m.durationSec.toFixed(1)}s` : (m.error ?? '素材')
    })),
    ...(ctx.audio ?? []).map((m) => ({
      label: `配音：${clip(m.file, 18)}`,
      token: `media:${m.file}`,
      hint: m.durationSec ? `${m.durationSec.toFixed(1)}s` : '音频'
    }))
  ]
}

/** 卡片正文：人看到的 == AI 收到的 == 单测校验的 */
function cardBody(ctx: CardContext, cardId: string, task: string[]): string {
  const styleText = ctx.style
    ? ctx.style.slug
      ? `库里风格 ${ctx.style.slug}`
      : `自有风格目录 ${ctx.style.ownStyleDir}`
    : '（未定）'
  const size = ctx.size ?? ctx.intendedSize ?? null
  const sizeText = size
    ? `${filmSizeLabel(size)}${!ctx.size && ctx.intendedSize ? '（用户在首页选定，尚未建工程）' : ''}`
    : '（按片型推导：feed / vlog 竖屏 9:16，其余横屏 16:9）'
  const lines = [
    `# 启镜任务卡 ${cardId}`,
    '',
    '> 通道要求：本卡的执行方需已接入启镜 takeone 的 MCP 工具（create_project / open_project / import_media / tts_synthesize / synth_bgm / synth_sfx / write_studio_file / run_build 等）；目标对话没接入就先让用户配置好 MCP 再继续，不要脱离通道凭空干活。',
    '',
    '## 你要做的事',
    '',
    ...task,
    '',
    '## 工程现状',
    '',
    `- 工程：${ctx.projectName ? `「${ctx.projectName}」` : '（还没有——按执行通道第 2 条先 create_project，窗口会自动进工作室页）'}${ctx.projectDir ? `｜目录 ${ctx.projectDir}` : ''}`,
    ...(ctx.intendedName && ctx.intendedName !== ctx.projectName
      ? [`- 工程文件名称（用户指定）：「${ctx.intendedName}」——出片文件名也用它（工程目录名不变）`]
      : []),
    `- 片型：${ctx.format ?? '（未定）'}｜风格：${styleText}`,
    `- 出片画幅：${sizeText}——画幅建工程时锁定，画面源码必须按它的 W/H 排版，预览 \`?film=W,H\` 与 build \`--size\` 都要等于它`,
    `- 技能工程：${ctx.studioDir ?? '（还没 scaffold）'}`,
    `- 交付物：${ctx.deliverable?.mp4 ? ctx.deliverable.mp4 : '（还没出片）'}`,
    '- 出片口径：画幅以本卡「出片画幅」行与 `get_status` 返回的 size 为准（工程属性，已锁定），不要另选分辨率、不要传别的 `--size`；资源档、时长、帧率跟技能工程的 build.sh 走，用户原话另有指定的以原话为准。',
    `- 配音缺省：${ctx.ttsDefault ?? 'Edge 晓晓（zh-CN-XiaoxiaoNeural）'}；用户原话指定了配音工具或音色的以原话为准——俗称对照下面「配音音色表」解析成 id，解析不出就如实问用户，不要瞎猜。`,
    '',
    '### 素材库',
    '',
    ...mediaLines(
      ctx.media,
      '素材库为空：用户给了 [file:路径] 就用 import_media 拷进工程，或请人在软件里拖入'
    ),
    '',
    '### 配音与配乐产物',
    '',
    ...mediaLines(ctx.audio ?? [], 'audio/ 为空：需要在软件里合成配音或配乐'),
    ...voiceLines(),
    ...extensionLines(ctx),
    '',
    '## 引用便签（提到某个素材时，把便签原样带回，便于对账）',
    '',
    ...refTokens(ctx).map((r) => `- \`[${r.label}|${r.token}]\` — ${r.hint}`),
    '',
    '## 数据契约要点',
    '',
    ...CONTRACT_NOTES,
    '',
    '## 执行通道规则（不可协商）',
    '',
    ...CHANNEL_RULES,
    '',
    '## 建议流程',
    '',
    '1. 读工程现状与参考库，缺素材先 `import_media`（路径来自用户 [file:…] 卡）。',
    '2. 定风格（库里挑 slug 或自建目录），把 `style` 写进工程元数据。',
    '3. 用 `scaffold_project` 起技能工程，再经 `write_studio_file` 写 timeline.js 的段表/旁白与画面源码，用 `render_preview` 或 still 抽帧定调。',
    '4. 文案定稿后逐句 `tts_synthesize` 拿词级时间戳，配乐走 `synth_bgm` 或技能自带 `score.mjs`。',
    '5. 出片走 `run_build`（内部已含 `inspect.mjs qa`）；单独复核用 `run_verify`。text-check 的 cut/overlap/bleed 必须清零，`--art-check` 不许有空镜与整片重复构图，再逐镜看 final-sheet 与 still，确认配音听得清、画面没有重叠错乱；`get_journal` 看账本，别跟人的手工改动打架。'
  ]
  return lines.join('\n')
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export const promptCardSchema = z.object({
  cardId: z.string().min(1),
  markdown: z.string().min(1),
  refs: z.array(refTokenSchema)
})
export type PromptCard = z.infer<typeof promptCardSchema>

/** 从零建片：给一句目标，卡片带上空工程现状 + 执行通道 */
export function buildCreateCard(ctx: CardContext, goal = ''): PromptCard {
  const cardId = newCardId()
  const c: CardContext = { ...ctx }
  const task = [
    goal.trim()
      ? `目标：${goal.trim()}`
      : '目标：从零把这条片子搭起来——先问清楚主题、时长、素材够不够，再动手。',
    // 计划先行（实战教训：AI 拿卡直接开做，首板简陋且偏离需求）
    '动手前先给用户过一版《制作计划》并等明确认可（「可以/照做」级别才算）：主题理解（一句话）、总时长/画幅/帧率、配音工具与音色、风格基调、分镜大纲（逐段一句话 + 预估时长）、素材缺口与来路。' +
      (c.projectDir
        ? '工程已建好，认可后直接在这个工程里开工。'
        : '用户认可后才走 create_project。') +
      '有修改意见就先改计划再执行——首板粗制滥造、和需求偏差大，多数是因为跳过了这一步。',
    // 命名行只在「没有工程也没有意向名」时出现——有工程时名字已定，再教起名就是自相矛盾
    !c.projectDir && !c.intendedName
      ? '工程文件名称用户没填：你按内容起一个贴切的名字（create_project 用它建目录，出片文件名也用它）。'
      : '',
    c.projectDir
      ? `工程已建好：「${c.projectName}」｜目录 ${c.projectDir}——先 open_project 打开它（详情见「工程现状」节），计划认可后直接开工，不要重复 create_project。`
      : `当前没有打开的工程：先 create_project 建工程（format 必填：explainer 科普 / textbook 教材 / promo 宣传 / feed 营销号 / vlog 实拍；片型建完就锁死，别替用户猜${(c.size ?? c.intendedSize) ? `；画幅按用户在首页选的 ${c.size ?? c.intendedSize} 原样传 size，别改` : '；用户没选画幅就先问，别套片型缺省'}），等窗口自动进工作室页再开始。`,
    // 定调：从内容推导、参考图鉴，不套预设——流水线感的根因就是「所有片共用一套壳」
    '定调：先读内容定气质，再读内置风格图鉴（list_extensions 里的 builtin-styles：**先看 CORE.json 的 28 张精选**，都不贴切再看 INDEX.md 全量；读 `styles/<slug>/STYLE.md` 选 1~2 个参考方向并写一句理由），据此给出本片自己的风格方向（可以融合参考也可以自创），把它记成 style 引用。' +
      (c.recentStyles?.length
        ? `最近工程用过的风格（避重，别再做同样的气质）：${c.recentStyles.map((r) => `${r.project}→${r.name}（${r.mood}）`).join('；')}。`
        : ''),
    '定下方向后读同目录 `styles/<slug>/FLASH.md`：那是实现手册（5 条视觉判据 + STYLE_LOCK + 分层画法 + 两段范例 + 融合接口 + 自检清单），画面照它实现，STYLE.md 只作气质参考。',
    '画面手法同理：按每镜的叙事职责从内置风格图鉴里挑技法推导参数，可以融合与改编——参考是素材不是菜单，别整卡照抄，也别每片都用同一几张卡。技能工程里的 kit.js 是共享技法库（网点 / 抖线 / 纸纹 / 发光 / 等距 / 字幕条），read_studio_file 看头部速查表，只读不改，缺的函数在画面源码里自己写。'
  ].filter(Boolean)
  return { cardId, markdown: cardBody(c, cardId, task), refs: refTokens(c) }
}

/** 就地改：把人在输入框里的话原样嵌进卡，上下文由软件补全 */
export function buildCommandCard(ctx: CardContext, instruction: string): PromptCard {
  const cardId = newCardId()
  const c: CardContext = { ...ctx }
  const text = instruction.trim()
  const task = text
    ? [
        `原话：「${text}」`,
        '',
        '请按原话定位到对应的素材/音频/技能工程文件，只动这件事相关的部分，改完给摘要。',
        // 轻量确认闸：大改先对方向，小修别反问（两头都别极端）
        '改动范围较大（新增/删除段、整体换配音、时长结构变化）时，先一句话给用户确认方向再动手；小修直接做，不要事事反问。'
      ]
    : ['（这条卡没有具体指令——请在输入框里写清要改什么，再复制给 AI。）']
  return { cardId, markdown: cardBody(c, cardId, task), refs: refTokens(c) }
}

/** 从 HTTP 响应拼卡片上下文：UI 不做时间数学 */
export function cardContext(
  status: {
    current: {
      name: string
      dir: string
      format?: string
      size?: string | null
      style?: { slug?: string; ownStyleDir?: string } | null
      studio?: { dir?: string } | null
      deliverable?: { mp4?: string; poster?: string; srt?: string; credits?: string } | null
    } | null
  } | null,
  media: MediaRecord[],
  audio: MediaRecord[] = []
): CardContext {
  const cur = status?.current ?? null
  return {
    projectName: cur?.name ?? '',
    ...(cur?.dir ? { projectDir: cur.dir } : {}),
    ...(cur?.format ? { format: cur.format } : {}),
    size: cur?.size ?? null,
    style: cur?.style ?? null,
    studioDir: cur?.studio?.dir ?? null,
    deliverable: cur?.deliverable ?? null,
    media,
    audio
  }
}
