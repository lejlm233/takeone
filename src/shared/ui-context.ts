/**
 * UI 上下文契约：渲染层把「用户此刻在哪个界面、停在哪一帧、开着什么」上报给主进程。
 *
 * 这是主进程内存里的一份即时快照，不落盘、不是第二份业务真相：
 * - 工程事实仍以 project.json 为准；
 * - 焦点事实仍以 main/studio/focus.ts 的槽为准（这里只带它的目录键）；
 * - 超过 TTL 就当不知道，AI 必须先问用户而不是猜。
 *
 * 助手与外置 AI 读的是同一份（get_ui_context 工具 / GET /ui/context），
 * 这样「你现在在哪、停在什么帧」两边口径一致。
 */
import { z } from 'zod'

export const UI_PAGES = ['setup', 'home', 'editor', 'settings', 'inspiration'] as const
export type UiPage = (typeof UI_PAGES)[number]

export const uiContextSchema = z.object({
  /** 当前页面；设置页from 也单独带，便于助手知道返回后会去哪 */
  page: z.enum(UI_PAGES),
  /** 打开着的弹窗（灵感库 / 登录 / 任务卡 / 删除确认…），没有就 null */
  dialog: z.string().nullable(),
  /** 当前工程目录（首页讨论态可能为 null） */
  projectDir: z.string().nullable(),
  /** 编辑器播放头：秒数、是否播放、选中的条块描述 */
  focus: z
    .object({
      sec: z.number(),
      playing: z.boolean(),
      selected: z.string().nullable()
    })
    .nullable(),
  /** 页面上值得点名的东西（选中的工程名、正在编辑的灵感标题等） */
  subject: z.string().nullable(),
  /** 渲染层上报时刻 */
  reportedAt: z.number()
})

export type UiContext = z.infer<typeof uiContextSchema>

/** 超过这个时长就当上下文过期：AI 读到旧的页面状态比读到「不知道」更糟 */
export const UI_CONTEXT_TTL_MS = 60_000

export const uiContextInputSchema = uiContextSchema.omit({ reportedAt: true })

/**
 * 人话版：注入系统提示与工具回执共用一份排法，别在两处各写一遍。
 */
export function formatUiContext(ctx: UiContext | null, now = Date.now()): string {
  if (!ctx) return '【界面状态】暂时不知道用户停在哪：先问一句，不要猜。'
  if (now - ctx.reportedAt > UI_CONTEXT_TTL_MS)
    return '【界面状态】上次上报已过期：先问用户现在在哪，不要照旧状态行动。'
  const pageName: Record<UiPage, string> = {
    setup: '首次设置',
    home: '首页',
    editor: '工程编辑器',
    settings: '设置页',
    inspiration: '灵感库弹窗'
  }
  const lines = [`【用户此刻的界面】${pageName[ctx.page]}`]
  if (ctx.dialog) lines.push(`打开的弹窗：${ctx.dialog}`)
  if (ctx.subject) lines.push(`正在看：${ctx.subject}`)
  if (ctx.projectDir) lines.push(`当前工程目录：${ctx.projectDir}`)
  if (ctx.focus) {
    lines.push(
      `编辑器播放头：第 ${ctx.focus.sec.toFixed(2)} 秒，${
        ctx.focus.playing ? '正在播放' : '已暂停'
      }${ctx.focus.selected ? `，选中 ${ctx.focus.selected}` : ''}`
    )
  } else if (ctx.page === 'editor') {
    lines.push('编辑器焦点暂时读不到（可能还没 scaffold 或没上报），先问用户要哪一段。')
  }
  return lines.join('\n')
}
