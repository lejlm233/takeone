/**
 * 画幅适配交接包：复制工程时落一份 HANDOFF.md 到新工程根，并随 duplicate 返回值带回。
 *
 * 为什么要它：AI 会话 key = 工程目录哈希（agent/session.ts），复制工程 = 新目录 = 新会话，
 * 旧对话的结论一条都读不到；外部 AI 更是没有读应用内会话的工具。工程事实在盘上（project.json
 * 与 studio/ 源码），但「上一轮为什么这么排、哪些坐标写死了、审核过了没」不在盘上。
 * 这份文件把这些信息压成一份自包含 markdown，任何新会话拿它当第一条上下文就能接手。
 *
 * 纯函数、node-free：主进程负责收集文本，这里只负责拼装与口径，方便单测。
 */
import { buildCommandCard, cardContext } from './prompt-cards.ts'
import { filmSizeLabel, filmSizePresetOf, type MediaRecord } from './project-schema.ts'

export interface HandoffContext {
  sourceDir: string
  sourceName: string
  destDir: string
  destName: string
  fromSize: string
  toSize: string
  format: string
  style: { slug?: string; ownStyleDir?: string } | null
  studioDir: string | null
  media: MediaRecord[]
  audio: MediaRecord[]
  /** studio/timeline.js 开头若干行：段落、时长、词钟 */
  timelineExcerpt: string
  /** studio/index.html 里与 W/H/U 及绝对坐标相关的行：换画幅最先要改的地方 */
  pictureExcerpt: string
  /** 源工程最近几条账本的人话摘要 */
  journalDigest: string[]
  /** 旧会话最后几条 assistant 结论（只摘结论，不搬聊天） */
  sessionConclusions: string[]
  /** 审核结论的落盘情况与获取指引 */
  qaNote: string
}

/** 人话标签统一取预设表，别在这里手写「9:16 / 16:9」 */
export const sizeLabel = filmSizeLabel

/** 给任务卡的「原话」：新会话看到的就是一条明确的适配指令 */
export function handoffInstruction(ctx: HandoffContext): string {
  const to = filmSizePresetOf(ctx.toSize)
  return [
    `把「${ctx.sourceName}」从 ${sizeLabel(ctx.fromSize)} 适配到 ${sizeLabel(ctx.toSize)}。`,
    '这不是裁切：不同比例是不同版式，按 stageSize() 的 W/H 推导所有布局，',
    '把写死的 1080p 绝对坐标换成相对 W/H 或从画幅推导的锚点；片型、风格、旁白、段落节拍与音频轨保持不变。',
    '先给一版《适配计划》并等明确认可，再动手改 studio/ 源码；',
    `最后按 ${ctx.toSize} 跑 run_build 与 run_verify 验收。`,
    to ? `目标比例 ${to.ratio}：${to.hint}。` : ''
  ]
    .filter(Boolean)
    .join('')
}

/**
 * 拼接 HANDOFF.md。末尾附一张就地改任务卡原文（复用 create_card 的 cardBody，
 * 工程现状 / 数据契约 / 执行通道规则与首页那张卡同源，不维护第二套口径）。
 */
export function buildHandoff(ctx: HandoffContext): string {
  const styleText = ctx.style
    ? ctx.style.slug
      ? `库里风格 \`${ctx.style.slug}\``
      : `自有风格目录 \`${ctx.style.ownStyleDir ?? ''}\``
    : '（未定，沿用源工程）'
  const card = buildCommandCard(
    cardContext(
      {
        current: {
          name: ctx.destName,
          dir: ctx.destDir,
          format: ctx.format,
          style: ctx.style,
          studio: ctx.studioDir ? { dir: ctx.studioDir } : null,
          deliverable: null
        }
      },
      ctx.media,
      ctx.audio
    ),
    handoffInstruction(ctx)
  )

  return [
    '# 画幅适配交接包',
    '',
    '> 本文件由「复制工程」自动生成，是新会话接手这个工程的**唯一交接依据**。',
    '> 旧工程的 AI 会话没有迁移（会话 key 绑工程目录，复制即断链），不要去找上一轮聊天；',
    '> 也不要改 project.json——目标画幅已写死在里面，AI 只改 studio/ 里的画面源码。',
    '',
    '## 1. 这次要做什么',
    '',
    `- 源工程：「${ctx.sourceName}」｜\`${ctx.sourceDir}\`（不删、不改、不出片）`,
    `- 源画幅：${sizeLabel(ctx.fromSize)}`,
    `- 目标画幅：${sizeLabel(ctx.toSize)}，已写入新工程 \`project.json.size\``,
    `- 新工程：「${ctx.destName}」｜\`${ctx.destDir}\``,
    `- 片型：${ctx.format}（建工程时定死，不可改）｜风格：${styleText}`,
    `- 技能工程：\`${ctx.studioDir ?? '（还没 scaffold）'}\`（相对新工程根）`,
    '- 成片 / qa / preview 产物**没有复制**：新工程从「还没出片」开始。',
    '',
    '## 2. 不是裁切：必须重排版的画面',
    '',
    '- 预览的 `?film=W,H` 与 build 的 `--size` 必须都等于目标画幅，逻辑舞台不能减半。',
    '- 所有布局从 `stageSize()` 的 W/H 推导；常用画幅短边统一 1080，`U = min(W,H)/1080` 恒为 1，',
    '  所以字号与线宽不用重算，但凡是写成 1080p 绝对值的锚点都要按新 W/H 重新落位',
    '  ——这正是旧画幅预览与成片分家的原因。',
    '',
    '### studio/timeline.js 开头（段落、时长、词钟）',
    '',
    '```js',
    ctx.timelineExcerpt,
    '```',
    '',
    '### studio/index.html 里与 W/H/U 及绝对坐标相关的行（按行号）',
    '',
    '```js',
    ctx.pictureExcerpt,
    '```',
    '',
    '## 3. 上一轮结论（只摘结论，不搬聊天）',
    '',
    '### 源工程账本最近条目',
    '',
    ...(ctx.journalDigest.length ? ctx.journalDigest : ['- （账本为空）']),
    '',
    '### 旧会话最后几条结论',
    '',
    ...(ctx.sessionConclusions.length
      ? ctx.sessionConclusions
      : ['- （没有可迁移的旧会话结论：以本文件与 studio/ 源码为准）']),
    '',
    '### 审核',
    '',
    `- ${ctx.qaNote}`,
    '',
    '## 4. 适配纪律',
    '',
    '1. **计划先行**：先给《适配计划》（版式怎么改、哪些锚点要重算、验收口径）并等明确认可，再动手。',
    '2. 每种比例都是一套版式，不是把宽画幅裁一圈交差；安全区、标题栏、字幕格、图形比例都要分别调。',
    '3. 片型、风格、旁白文本、段落节拍、配音与配乐落点保持不变；只动画面源码。',
    `4. 改完用 render_preview / see_frame 看关键帧，再按 ${ctx.toSize} 跑 run_build 与 run_verify 验收。`,
    '5. 新旧工程互不引用：不要从源工程目录读文件，也不要把源工程成片写进新工程。',
    '6. 交接包留在工程根目录，后续新一轮会话仍可自行重读；不要删它。',
    '',
    '## 5. 工程现状（任务卡原文）',
    '',
    card.markdown,
    ''
  ].join('\n')
}
