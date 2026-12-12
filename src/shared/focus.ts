/**
 * 焦点快照（指哪打哪，2026-11-12）。
 *
 * 用户说「这个画面要换」「这里的配音不好」「这里不卡点」时，往往不拖任何引用卡、也不报时间码。
 * 焦点 = 用户开口那一刻编辑器停在哪一帧，以及那一帧在时间轴 / 音频 / 节拍上的语义命中。
 *
 * 真源只有一份：主进程内存里的焦点槽（src/main/studio/focus.ts）。内部 AI 在系统提示里读它，
 * 外部 AI 通过 MCP 的 get_focus 读同一个槽；两者看到的位置永远一致。
 *
 * 设计前提（用户实测定稿）：跟 AI 对话时画面一定是暂停的，所以焦点是「钉住」的、不会漂移。
 * 因此不需要在 /agent/run 的请求体里塞一份冻结快照，服务端开跑时读一次槽即可。
 *
 * node-free：主进程、renderer、node:test 直吃，不碰 fs。
 */
import { z } from 'zod'

/**
 * 焦点是怎么产生的。`cover` = 用户把监视器切到了封面态（或改了封面上的标记）——
 * 封面没有播放头，用它自己的来源名，提示词里才说得清「这一轮看的是封面」。
 */
export const focusSourceSchema = z.enum(['pause', 'seek', 'selection', 'open', 'cover'])
export type FocusSource = z.infer<typeof focusSourceSchema>

/**
 * 焦点落在哪张画面上（2026-11-12 封面功能）。
 *
 * `video` = 片子（时间轴上的一帧），`cover` = 封面（一张静态图）。
 * **这不是可选项而是必答题**：用户说「这个画面」时，AI 必须先知道指的是片子里的画面还是封面，
 * 否则会把改封面的指令拿去改 timeline.js（或者反过来，把改画面的指令写进 cover.js）。
 */
export const focusSurfaceSchema = z.enum(['video', 'cover'])
export type FocusSurface = z.infer<typeof focusSurfaceSchema>

/**
 * 用户在封面上打的标记（点或框），坐标**归一化到成片画面框**（0-1，不含黑边）。
 *
 * 为什么不让 AI 自己看坐标：模型对「左上角 12% 处」这种描述没有稳定空间感，
 * 但对「标题右边那只手」「第三个圆」有。所以标记只是给人一个可指的东西，
 * 真正让 AI 定位的是附带的标注图（圈 + 序号）+ 这里的位置词与序号对应。
 * 序号不单独存：数组顺序就是序号，和标注图上的红圈一一对应。
 */
export const coverMarkSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** 框选才有：宽高（同样归一化）；只有 x/y 的是点 */
  w: z.number().min(0).max(1).optional(),
  h: z.number().min(0).max(1).optional()
})
export type CoverMarkAt = z.infer<typeof coverMarkSchema>

export const focusShotSchema = z.object({
  id: z.string().min(1),
  t0: z.number().min(0),
  t1: z.number().min(0),
  label: z.string()
})

/** 渲染进程上报：只给「看见了什么位置」，语义解析全在主进程做，避免两份口径 */
export const focusInputSchema = z.object({
  sec: z.number().min(0).max(86400),
  playing: z.boolean().default(false),
  source: focusSourceSchema.default('pause'),
  /** 缺省 video：老渲染层不传这一条时行为与封面功能上线前完全一致 */
  surface: focusSurfaceSchema.default('video'),
  /** 封面态才有意义：用户在封面上点/框出来的位置，按序号与标注图对应 */
  marks: z.array(coverMarkSchema).max(24).default([]),
  selected: z
    .object({ kind: z.enum(['shot', 'seg']), id: z.string().min(1) })
    .nullable()
    .default(null),
  /** 当前合成画面（JPEG dataURL）；null = 这一刻没抓到，保留上一张，别让 AI 看黑屏 */
  frame: z.string().max(4_000_000).nullable().default(null)
})
export type FocusInput = z.infer<typeof focusInputSchema>

export const focusSchema = z.object({
  /** 所属工程目录：切工程后旧焦点立刻失效，绝不让模型拿别的工程的位置改当前工程 */
  dir: z.string().min(1),
  /** 本工程内单调递增：每停下一次 +1。外部 AI 靠它分辨「这是新的一次暂停」还是上一帧 */
  revision: z.number().int().min(1),
  capturedAt: z.number(),
  sec: z.number().min(0),
  playing: z.boolean(),
  /** 停下来的帧恒为 true；保留字段是为了将来若允许播放中上报，提示词能区别对待 */
  pinned: z.boolean(),
  source: focusSourceSchema,
  /** 这一轮焦点是片子里的某一帧，还是封面那张静态图 */
  surface: focusSurfaceSchema,
  /** 封面态的标记（片子态恒为空数组）：序号与附带标注图上的红圈序号一一对应 */
  marks: z.array(coverMarkSchema),
  shot: focusShotSchema.nullable(),
  selected: z.object({ kind: z.enum(['shot', 'seg']), id: z.string().min(1) }).nullable(),
  narration: z
    .object({
      text: z.string(),
      audio: z.string().nullable(),
      start: z.number(),
      end: z.number()
    })
    .nullable(),
  cues: z.array(z.string()),
  beat: z
    .object({
      bpm: z.number(),
      beatSec: z.number(),
      barSec: z.number(),
      index: z.number().int(),
      offsetSec: z.number()
    })
    .nullable(),
  bgm: z.array(z.string()),
  hasFrame: z.boolean()
})
export type FocusSnapshot = z.infer<typeof focusSchema>

export const focusGetSchema = z.object({
  dir: z.string().nullable(),
  focus: focusSchema.nullable()
})
export type FocusGet = z.infer<typeof focusGetSchema>

const SOURCE_LABEL: Record<FocusSource, string> = {
  pause: '暂停在这一帧',
  seek: '拖进度条停在这一帧',
  selection: '选中时间轴条目',
  open: '刚进入工程',
  cover: '切到封面态'
}

/** 归一化坐标 → 人话位置（AI 对「右上」的理解远比「x=0.83」稳） */
function whereWord(x: number, y: number): string {
  const col = x < 0.34 ? '左' : x > 0.66 ? '右' : '中'
  const row = y < 0.34 ? '上' : y > 0.66 ? '下' : '中'
  if (col === '中' && row === '中') return '正中间'
  if (col === '中') return row === '上' ? '上部居中' : '下部居中'
  if (row === '中') return col === '左' ? '左侧居中' : '右侧居中'
  return `${col}${row}角`
}

const pct = (v: number): string => `${Math.round(v * 100)}%`

/**
 * 封面态的那一段说明。和片子态完全分开写：
 * 封面没有时间轴、没有镜头/旁白/节拍，硬套那一套（「命中镜头」「距下一拍」）只会误导模型。
 */
function formatCoverNote(f: FocusSnapshot): string {
  const lines: string[] = []
  lines.push('【本轮焦点：封面（不是片子里的某一帧）】')
  lines.push(
    `用户把监视器切到了「封面」态（第 ${f.revision} 次定位，取自 ` +
      `${new Date(f.capturedAt).toLocaleTimeString('zh-CN', { hour12: false })}）。`
  )
  lines.push(
    '要改的东西在 **studio/cover.js**（`window.COVER` 的文案与配色，以及下面的绘制代码），' +
      '不是 index.html / timeline.js——那些是片子的画面，改它们不会改变封面。' +
      '写完源码就够：主进程会自动出图并同步工程卡面，用户也能立刻在监视器里看到；' +
      '只有需要马上确认成图（比如改了素材引用）才调 render_cover。'
  )
  if (!f.marks.length) {
    lines.push(
      '用户这次没在封面上打标记。若他说「这里 / 这块 / 这个字」却没说明白，' +
        '先问一句指的是标题、副标、还是某个图形，别猜。'
    )
  } else {
    lines.push(`用户打了 ${f.marks.length} 处标记，序号与附图上的红圈序号一一对应：`)
    f.marks.forEach((m, i) => {
      if (m.w !== undefined && m.h !== undefined) {
        lines.push(
          `- 标记 ${i + 1}：框选，从 ${whereWord(m.x, m.y)}（${pct(m.x)}, ${pct(m.y)}）` +
            ` 到 ${whereWord(m.x + m.w, m.y + m.h)}（${pct(m.x + m.w)}, ${pct(m.y + m.h)}），` +
            `约占画面 ${pct(m.w)} 宽 x ${pct(m.h)} 高。`
        )
      } else {
        lines.push(
          `- 标记 ${i + 1}：一个点，在 ${whereWord(m.x, m.y)}（${pct(m.x)}, ${pct(m.y)}）。`
        )
      }
    })
    lines.push(
      '附图就是此刻的封面，标记画在图上。先按「标记 1/2/3」把它们在图上认出来是什么元素' +
        '（标题？副标？某个图形？留白？），再动手改——不要靠坐标直接猜元素。'
    )
  }
  lines.push(
    '封面是给缩略图看的：字要大到手机小图也能读，元素少、对比强。' +
      '用户说「不够吸引人」时，优先调钩子文案与主视觉，而不是加更多装饰。'
  )
  return lines.join('\n')
}

/**
 * 折成给模型看的一段话。放在系统提示而不是用户文本里：系统提示每轮重建，
 * 历史里不会累积出好几个互相打架的「当前位置」。
 */
export function formatFocusNote(f: FocusSnapshot): string {
  if (f.surface === 'cover') return formatCoverNote(f)
  const lines: string[] = []
  lines.push('【本轮焦点：用户开口时编辑器停在哪一帧】')
  lines.push(
    `时间轴 ${f.sec.toFixed(2)}s（第 ${f.revision} 次定位，${SOURCE_LABEL[f.source]}），` +
      `取自 ${new Date(f.capturedAt).toLocaleTimeString('zh-CN', { hour12: false })}。`
  )
  if (f.shot) {
    lines.push(
      `命中镜头 [shot:${f.shot.id}]（${f.shot.label || f.shot.id}），` +
        `区间 ${f.shot.t0.toFixed(2)}s 到 ${f.shot.t1.toFixed(2)}s，` +
        `镜头内第 ${(f.sec - f.shot.t0).toFixed(2)}s。`
    )
  } else {
    lines.push('这一秒没命中任何镜头，可能落在留白、转场或时间轴之外。')
  }
  if (f.selected) lines.push(`时间轴上选中的是 [${f.selected.kind}:${f.selected.id}]。`)
  if (f.narration) {
    lines.push(
      `这一秒的旁白：「${f.narration.text}」` +
        (f.narration.audio ? `，配音文件 ${f.narration.audio}` : '（未对上配音文件）')
    )
  }
  if (f.cues.length) lines.push(`附近的音效提示点：${f.cues.join('、')}。`)
  if (f.beat && f.beat.beatSec > 0) {
    const late = f.beat.offsetSec
    const early = f.beat.beatSec - late
    lines.push(
      `节拍：BPM ${f.beat.bpm}，每拍 ${f.beat.beatSec.toFixed(3)}s，` +
        `第 ${f.beat.index} 拍，距上一拍 ${late.toFixed(3)}s、` +
        `距下一拍 ${early.toFixed(3)}s。用户说「不卡点」时按这个数判断改画面还是改音频落点。`
    )
  }
  if (f.bgm.length) lines.push(`这一秒在响的 BGM 轨：${f.bgm.join('、')}。`)
  lines.push('焦点只在本轮有效：历史消息里出现过的其它时间点是上一轮的，不要拿来当这一轮的目标。')
  lines.push(
    '用户说「这个画面 / 这里 / 这段」又没给更明确的定位时，指的就是上面的位置。' +
      '若同一句里还拖了引用卡，焦点定「改哪里」，卡片定「改成什么样或参照谁」；' +
      '例如「把这个画面的效果改成和这个镜头一样」，前者是焦点帧，后者是卡片里的镜头。'
  )
  lines.push('焦点是线索不是授权：一秒跨了多个轨、或语义仍含糊时，先用一句话确认再动手改。')
  return lines.join('\n')
}
