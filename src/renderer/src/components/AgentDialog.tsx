/**
 * 内部 AI「鹿溪」的会话浮层（M15）：主进程事件流的一面只读镜子。
 * 聊天气泡、工具卡、任务书卡全部由帧约减出来——页面不存第二份聊天状态，
 * 所以换页、收起、重挂都靠同一条帧流回放（游标在 lib/agent.ts 里）。
 * 输入与决策（审批/交接/取消/散会）都在指令框；这里只展示过程，收起不等于散会。
 *
 * 两种形态：默认是可收起的绝对定位浮层（首页与展开态用）；`inline` 是编辑器右侧会话区的
 * 常驻内嵌形态——忽略 view.open、不量可用高度、没有关闭按钮，父容器给多少就占多少。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  IconAlertTriangle,
  IconArrowDown,
  IconBan,
  IconClipboard,
  IconCheck,
  IconRobot,
  IconTool,
  IconUsers,
  IconX
} from '@tabler/icons-react'
import { agentFeed, statusLine, useAgentView } from '../lib/agent'
import { backendBase } from '../lib/backend'
import { EmptySessionArt } from './empty-art'
import { AnimatedEllipsis, BounceDots, ThinkingBubble } from './chat-bits'
import {
  agentRoleCard,
  agentToolSpec,
  type AgentFrame,
  type AgentSubRole,
  type HandoffBrief
} from '../../../shared/agent-contract.ts'
import { thinkingLabelOf } from '../../../shared/settings-schema.ts'
import { ASSET_URL_RE, imageSrc, safeLink } from '../../../shared/rich-text-url.ts'

interface ToolResult {
  ok: boolean
  text: string
  durationMs?: number
}

type Item =
  | { kind: 'user'; key: string; text: string }
  | { kind: 'say'; key: string; text: string; live: boolean }
  | { kind: 'tool'; key: string; callId: string; tool: string; args: unknown; result?: ToolResult }
  | {
      kind: 'ask'
      key: string
      callId: string
      tool: string
      reason: string
      decided?: 'approved' | 'denied' | 'cancelled'
    }
  | {
      /** 一次角色转交：delegate_start…delegate_end 之间的动静都收进这张卡（子循环不再转交，一层为顶） */
      kind: 'role'
      key: string
      callId: string
      role: AgentSubRole
      task: string
      items: Item[]
      result?: { ok: boolean; text: string }
    }
  | { kind: 'brief'; key: string; brief: HandoffBrief }
  | {
      kind: 'handoff'
      key: string
      from: string
      title: string
      goal: string
      brief?: string
      note?: string
    }
  | { kind: 'note'; key: string; text: string; tone: 'meta' | 'warn' | 'final' }

/** 一条帧流的落点：总编那条线 + 当前开着的角色卡（各自的 sayAt/索引都独立） */
interface Lane {
  items: Item[]
  sayAt: number
  toolAt: Map<string, number>
  askAt: Map<string, number>
}

const lane = (items: Item[]): Lane => ({ items, sayAt: -1, toolAt: new Map(), askAt: new Map() })

/**
 * 帧流 → 可读条目 + 「思考中」派生态：模型开口（text_delta/assistant_text）前、
 * 工具回执/角色交回/回合收尾之后的空档就是要等它说话的时候——这时挂一个动态思考气泡。
 */
function reduce(frames: AgentFrame[]): { items: Item[]; awaiting: boolean } {
  const root: Lane = lane([])
  let cur: Lane = root
  let card: Extract<Item, { kind: 'role' }> | null = null
  let awaiting = false
  frames.forEach((f, i) => {
    const key = `${f.type}:${i}`
    const say = (text: string): void => {
      if (cur.sayAt < 0) {
        cur.items.push({ kind: 'say', key, text, live: false })
        cur.sayAt = cur.items.length - 1
      } else {
        const at = cur.sayAt
        const s = cur.items[at] as Extract<Item, { kind: 'say' }>
        s.text = text
        s.live = false
      }
    }
    switch (f.type) {
      case 'run_started': {
        awaiting = true
        cur.sayAt = -1
        cur.items.push({
          kind: 'note',
          key,
          tone: 'meta',
          text: `开工：${f.role === 'discuss' ? '首页讨论' : '工程施工'} · ${f.provider}/${f.model} · 思考档:${thinkingLabelOf(f.thinking)} · ${f.tools.length} 条工具`
        })
        cur.items.push({ kind: 'user', key: `u${i}`, text: f.prompt })
        break
      }
      case 'text_delta': {
        awaiting = false
        if (cur.sayAt < 0) {
          cur.items.push({ kind: 'say', key, text: f.text, live: true })
          cur.sayAt = cur.items.length - 1
        } else {
          const at = cur.sayAt
          const s = cur.items[at] as Extract<Item, { kind: 'say' }>
          s.text += f.text
          s.live = true
        }
        break
      }
      case 'assistant_text': {
        awaiting = false
        say(f.text)
        cur.sayAt = -1
        break
      }
      case 'tool_call': {
        // 工具执行期保持活动指示：run_build / 长片子循环常是 1~12 分钟，
        // 以前这里把 awaiting 关掉，界面就只剩一张静态「进行中」卡，看着像死机。
        awaiting = true
        cur.sayAt = -1
        cur.toolAt.set(f.callId, cur.items.length)
        cur.items.push({ kind: 'tool', key, callId: f.callId, tool: f.tool, args: f.args })
        break
      }
      case 'tool_result': {
        awaiting = true
        cur.sayAt = -1
        const res: ToolResult = {
          ok: f.ok,
          text: f.text,
          ...(f.durationMs !== undefined ? { durationMs: f.durationMs } : {})
        }
        const at = cur.toolAt.get(f.callId)
        if (at === undefined) {
          cur.items.push({
            kind: 'tool',
            key,
            callId: f.callId,
            tool: f.tool,
            args: null,
            result: res
          })
          break
        }
        ;(cur.items[at] as Extract<Item, { kind: 'tool' }>).result = res
        break
      }
      case 'delegate_start': {
        awaiting = true
        cur.sayAt = -1
        card = { kind: 'role', key, callId: f.callId, role: f.role, task: f.task, items: [] }
        cur.items.push(card)
        cur = lane(card.items)
        break
      }
      case 'delegate_end': {
        awaiting = true
        if (card && card.callId === f.callId) {
          card.result = { ok: f.ok, text: f.text }
          card = null
          cur = root
        }
        cur.sayAt = -1
        break
      }
      case 'approval_required': {
        awaiting = false
        cur.sayAt = -1
        cur.askAt.set(f.callId, cur.items.length)
        cur.items.push({ kind: 'ask', key, callId: f.callId, tool: f.tool, reason: f.reason })
        break
      }
      case 'approval_resolved': {
        awaiting = true
        const at = cur.askAt.get(f.callId)
        if (at !== undefined) (cur.items[at] as Extract<Item, { kind: 'ask' }>).decided = f.decision
        break
      }
      case 'turn_end': {
        awaiting = true
        cur.sayAt = -1
        cur.items.push({
          kind: 'note',
          key,
          tone: 'meta',
          text: `第 ${f.turn} 回合 · 累计 ${f.tokens} token${f.costUsd > 0 ? ` · $${f.costUsd.toFixed(4)}` : ''}`
        })
        break
      }
      case 'turn_truncated':
        awaiting = true
        cur.sayAt = -1
        cur.items.push({
          kind: 'note',
          key,
          tone: 'warn',
          text: `输出撞到上限，续写第 ${f.resume}/${f.max} 次${f.role ? `（${f.role}）` : ''}——这一回合没做完，不算收尾`
        })
        break
      case 'steer':
        awaiting = true
        cur.sayAt = -1
        cur.items.push({ kind: 'user', key, text: `改需求：${f.text}` })
        break
      case 'brief_proposed':
        awaiting = false
        cur.sayAt = -1
        cur.items.push({ kind: 'brief', key, brief: f.brief })
        break
      case 'handoff_card':
        awaiting = true
        cur.sayAt = -1
        cur.items.push({
          kind: 'handoff',
          key,
          from: f.from,
          title: f.title,
          goal: f.goal,
          ...(f.brief ? { brief: f.brief } : {}),
          ...(f.note ? { note: f.note } : {})
        })
        break
      case 'error':
        awaiting = true
        cur.sayAt = -1
        cur.items.push({ kind: 'note', key, tone: 'warn', text: f.message })
        break
      case 'run_finished': {
        awaiting = false
        cur.sayAt = -1
        cur.items.push({
          kind: 'note',
          key,
          tone: f.status === 'failed' ? 'warn' : 'final',
          text: `收尾：${f.status} · ${f.turns} 回合 · ${f.toolCalls} 工具${f.costUsd > 0 ? ` · $${f.costUsd.toFixed(4)}` : ''}${f.summary ? ` — ${f.summary}` : ''}`
        })
        break
      }
    }
  })
  return { items: root.items, awaiting }
}

function argBrief(args: unknown): string {
  if (args === null || args === undefined) return '(无参数)'
  const s = JSON.stringify(args)
  return s.length > 360 ? `${s.slice(0, 360)}…（截断）` : s
}

/** 长任务的活指示：三点动画 + 逐字省略号 + 从卡片挂载起算的秒表。
 * 帧里没有工具开始时间戳，卡片只在新帧到达时创建，用挂载时刻计时已足够说明「没卡住」。
 */
function BusyLabel({ text }: { text: string }): React.JSX.Element {
  const [sec, setSec] = useState(0)
  useEffect(() => {
    const t0 = Date.now()
    const timer = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      {text}
      <AnimatedEllipsis />
      <BounceDots />
      <span className="ml-0.5 font-mono text-[10px] tabular-nums">{sec}s</span>
    </span>
  )
}

/** 等模型开口的动态占位：模型开口前的空档，以及工具/子任务在跑的漫长等待都站在这里 */
/** 图片元素：来源已过 shared/rich-text-url.ts 白名单，加载失败时如实说，不摆破图 */

function SafeImage({ src, alt }: { src: string; alt: string }): React.JSX.Element {
  const [broken, setBroken] = useState(false)
  if (broken) return <span className="text-[11px] text-muted-foreground">图片打不开：{alt}</span>
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setBroken(true)}
      className="max-h-48 max-w-full rounded border bg-background object-contain"
    />
  )
}

/** 行内格式：`code`、**加粗**、`[文字](链接)`；不 innerHTML，逐段拼 React 元素，天然免注入 */
function renderInline(text: string, keyBase: string): React.ReactNode[] {
  const parts: React.ReactNode[] = []
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    if (m[1] !== undefined)
      parts.push(
        <code key={`${keyBase}c${m.index}`} className="rounded bg-muted px-1 font-mono text-[10px]">
          {m[1]}
        </code>
      )
    else if (m[2] !== undefined) parts.push(<b key={`${keyBase}b${m.index}`}>{m[2]}</b>)
    else {
      const href = safeLink(m[4], backendBase())
      parts.push(
        href ? (
          <a
            key={`${keyBase}a${m.index}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-primary/60 underline-offset-2"
          >
            {m[3]}
          </a>
        ) : (
          <span key={`${keyBase}a${m.index}`}>{m[3]}（链接已拦）</span>
        )
      )
    }
    last = re.lastIndex
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

/** JSON 折叠树：对象/数组逐级 <details> 展开，深度与节点数都有上限，避免大回执拖垮会话区 */
function JsonNode({
  label,
  value,
  depth
}: {
  label: string
  value: unknown
  depth: number
}): React.JSX.Element {
  const composite = value !== null && typeof value === 'object'
  if (!composite || depth >= 6)
    return (
      <div className="truncate">
        <span className="text-muted-foreground">{label}: </span>
        <span>{JSON.stringify(value)}</span>
      </div>
    )
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((v, i) => [String(i), v])
    : Object.entries(value as Record<string, unknown>)
  return (
    <details open={depth < 1} className="min-w-0">
      <summary className="cursor-pointer list-none text-muted-foreground">
        {label}: {Array.isArray(value) ? '[' : '{'}
        {entries.length}
        {Array.isArray(value) ? ']' : '}'}
      </summary>
      <div className="ml-2 border-l border-border pl-2">
        {entries.slice(0, 100).map(([k, v]) => (
          <JsonNode key={k} label={k} value={v} depth={depth + 1} />
        ))}
        {entries.length > 100 && (
          <div className="text-muted-foreground">…还有 {entries.length - 100} 项</div>
        )}
      </div>
    </details>
  )
}

/** 解析 JSON：不是 JSON 就回 null（调用方按原文摆）——JSX 不能写在 try 里 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 代码块：纯 JSON 走折叠树，其余按原文摆；超长滚动、长串折行 */
function CodeBlock({ seg }: { seg: string }): React.JSX.Element {
  const m = /^([a-zA-Z0-9]+)\n([\s\S]*)$/.exec(seg)
  const lang = m?.[1]?.toLowerCase()
  const body = (m ? m[2] : seg).replace(/\n$/, '')
  const value = !lang || lang === 'json' ? parseJson(body) : null
  if (value !== null)
    return (
      <div className="max-h-64 overflow-auto rounded-md border bg-background px-2 py-1.5 font-mono text-[10px] leading-relaxed">
        <JsonNode label="root" value={value} depth={0} />
      </div>
    )
  return (
    <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded-md border bg-background px-2 py-1.5 font-mono text-[10px] leading-relaxed">
      {body}
    </pre>
  )
}

function splitTableRow(ln: string): string[] {
  return ln
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())
}

/** 单行渲染：图片 / 引用 / 标题 / 列表 / 回环审片材料 / 普通段落 */
function renderLine(ln: string, key: string): React.ReactNode {
  const imgMd = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(ln)
  if (imgMd) {
    const src = imageSrc(imgMd[2], backendBase())
    return src ? (
      <SafeImage key={key} src={src} alt={imgMd[1] || '图片'} />
    ) : (
      <p key={key} className="text-[11px] text-muted-foreground">
        {imgMd[1] || '图片'}（来源被拦：只放行 http(s) 与回环只读资源）
      </p>
    )
  }
  const bare = imageSrc(ln, backendBase())
  if (bare) return <SafeImage key={key} src={bare} alt={ln.trim()} />

  // 工具回执里常把审片材料的 URL 直接写成一长串 JSON：把里面的图片单独提出来显示
  const assets = [...ln.matchAll(ASSET_URL_RE)]
    .map((m) => imageSrc(m[0], backendBase()))
    .filter((s): s is string => s !== null)
  if (assets.length > 0)
    return (
      <div key={key} className="flex min-w-0 flex-col gap-1">
        <p className="whitespace-pre-wrap break-words">{renderInline(ln, key)}</p>
        <div className="flex flex-wrap gap-1.5">
          {assets.map((src, i) => (
            <SafeImage key={`${key}-img${i}`} src={src} alt={`审片材料 ${i + 1}`} />
          ))}
        </div>
      </div>
    )

  const h = /^(#{1,4})\s+(.*)$/.exec(ln)
  if (h)
    return (
      <p key={key} className={h[1].length <= 2 ? 'font-semibold' : 'text-[11px] font-semibold'}>
        {renderInline(h[2], key)}
      </p>
    )
  const quote = /^\s*>\s?(.*)$/.exec(ln)
  if (quote)
    return (
      <blockquote key={key} className="border-l-2 border-primary/50 pl-2 text-muted-foreground">
        {renderInline(quote[1], key)}
      </blockquote>
    )
  const li = /^\s*[-*]\s+(.*)$/.exec(ln)
  if (li)
    return (
      <p key={key} className="flex gap-1">
        <span className="text-muted-foreground">•</span>
        <span className="min-w-0 flex-1 break-words">{renderInline(li[1], key)}</span>
      </p>
    )
  const ol = /^\s*(\d+)[.、)]\s+(.*)$/.exec(ln)
  if (ol)
    return (
      <p key={key} className="flex gap-1">
        <span className="shrink-0 text-muted-foreground">{ol[1]}.</span>
        <span className="min-w-0 flex-1 break-words">{renderInline(ol[2], key)}</span>
      </p>
    )
  if (!ln.trim()) return <div key={key} className="h-1" />
  return (
    <p key={key} className="whitespace-pre-wrap break-words">
      {renderInline(ln, key)}
    </p>
  )
}

/** 连续两行 `| a | b |` + `| --- | --- |` 才是一张表，其余按行渲染 */
function renderLines(lines: string[], keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  const isRow = (s: string): boolean => /^\s*\|.*\|\s*$/.test(s)
  const isDivider = (s: string): boolean => isRow(s) && s.includes('-') && !/[^\s|:-]/.test(s)
  let i = 0
  while (i < lines.length) {
    if (isRow(lines[i]) && isDivider(lines[i + 1] ?? '')) {
      const header = splitTableRow(lines[i])
      const at = i
      i += 2
      const rows: string[][] = []
      while (i < lines.length && isRow(lines[i])) rows.push(splitTableRow(lines[i++]))
      out.push(
        <div key={`${keyBase}-tbl${at}`} className="max-w-full overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr>
                {header.map((c, j) => (
                  <th key={j} className="border px-1.5 py-1 text-left font-medium">
                    {renderInline(c, `${keyBase}-th${at}-${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, j) => (
                <tr key={j}>
                  {header.map((_, k) => (
                    <td key={k} className="border px-1.5 py-1 align-top">
                      {renderInline(r[k] ?? '', `${keyBase}-td${at}-${j}-${k}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }
    out.push(renderLine(lines[i], `${keyBase}-${i}`))
    i++
  }
  return out
}

/** 会话区富文本：代码块 / JSON 折叠树 / 表格 / 链接 / 图片 / 引用 / 标题 / 列表，白名单免注入 */
export function RichText({ text }: { text: string }): React.JSX.Element {
  const segs = text.split('```')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {segs.map((seg, i) =>
        i % 2 === 1 ? (
          <CodeBlock key={i} seg={seg} />
        ) : seg.trim() ? (
          <div key={i} className="flex min-w-0 flex-col">
            {renderLines(seg.split('\n'), `${i}`)}
          </div>
        ) : null
      )}
    </div>
  )
}

/** 工具卡：总编的一条与角色的一条同形，回执并回同 callId 的卡再看开合 */
function ToolCard({
  tool,
  args,
  result
}: {
  tool: string
  args: unknown
  result?: ToolResult
}): React.JSX.Element {
  const spec = agentToolSpec(tool)
  return (
    <details className="mr-4 rounded-lg border bg-background px-2.5 py-1.5 text-[11px]">
      <summary className="flex cursor-pointer list-none items-center gap-1.5">
        <IconTool size={12} stroke={1.8} className="shrink-0 text-muted-foreground" />
        <b className="font-medium">{spec?.label ?? tool}</b>
        <span className="text-muted-foreground">{tool}</span>
        <span className="ml-auto shrink-0">
          {result === undefined ? (
            <BusyLabel text="进行中" />
          ) : result.ok ? (
            <span className="flex items-center gap-0.5 text-primary">
              <IconCheck size={11} stroke={2} />
              {result.durationMs !== undefined ? `${result.durationMs}ms` : 'ok'}
            </span>
          ) : (
            <span className="flex items-center gap-0.5 text-destructive">
              <IconBan size={11} stroke={2} />
              被拒
            </span>
          )}
        </span>
      </summary>
      <pre className="mt-1 whitespace-pre-wrap break-all text-muted-foreground">
        {argBrief(args)}
      </pre>
      {result && (
        <div className="mt-1">
          <RichText text={result.text || '(空回执)'} />
        </div>
      )}
    </details>
  )
}

export function AgentDialog({
  placement = 'above',
  inline = false
}: {
  /** 挂在指令框上方还是下方：按指令框在页面里的位置挑，总在家里那块空地方展开 */
  placement?: 'above' | 'below'
  /** 常驻内嵌：不再受 view.open 控制、不绝对定位，直接占满父容器（编辑器右侧会话区用） */
  inline?: boolean
} = {}): React.JSX.Element | null {
  const view = useAgentView()
  const { items, awaiting } = useMemo(() => reduce(view.frames), [view.frames])
  /**
   * 历史会话排在实时帧之前（session jsonl 的落盘回放）：重开工程 / 刷新后「AI 之前说过什么」
   * 也能看见，而不是一片空白。分隔线以下是本次打开后的实时过程——两段来源不同，不混算。
   */
  const withHistory = useMemo<Item[]>(() => {
    if (view.history.length === 0) return items
    const hist: Item[] = view.history.map((h, i) =>
      h.role === 'user'
        ? ({ kind: 'user', key: `hist-u-${i}`, text: h.text } as Item)
        : ({ kind: 'say', key: `hist-a-${i}`, text: h.text, live: false } as Item)
    )
    return [...hist, ...items]
  }, [items, view.history])
  const scroller = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined)
  /** 贴底才跟随：用户上滚展开子代理折叠内容时，不允许新帧把他拽回底部 */
  const [stick, setStick] = useState(true)
  const stickRef = useRef(true)
  const pendingCallId = view.status?.pendingApproval?.callId ?? null
  const lastBriefAt = items.reduce((acc, it, i) => (it.kind === 'brief' ? i : acc), -1)

  useEffect(() => {
    if (!view.open || inline) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') agentFeed.setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view.open, inline])

  /** 滚动事件维护「是否贴底」：24px 容差，避免浮点误差让刚好在底部的用户被判成上滚 */
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onScroll = (): void => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      stickRef.current = atBottom
      setStick(atBottom)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [view.open, inline])

  useEffect(() => {
    if (!view.open) return
    stickRef.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 浮层重新展开时复位到贴底：用户动作后的视图复位
    setStick(true)
  }, [view.open])

  useEffect(() => {
    const el = scroller.current
    if (!el || !stickRef.current) return
    el.scrollTop = el.scrollHeight
    // 依赖帧数而不是条目数：角色卡里的动静不会让外层条目变长，但用户在等它。
    // 历史长度也要盯：进工程时历史是异步加载的，加载完（0 → N）必须再贴一次底，
    // 否则会话默认停在顶部的旧消息上——用户要的是进来就看到最新。
  }, [view.frames.length, view.history.length, view.open, inline])

  const jumpToLatest = (): void => {
    const el = scroller.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    stickRef.current = true
    setStick(true)
  }

  useLayoutEffect(() => {
    // 内嵌形态没有「可用高度」要量：父容器给多少就占多少
    if (!view.open || inline) return
    const measure = (): void => {
      const host = root.current?.parentElement
      if (!host) return
      const r = host.getBoundingClientRect()
      const titleBar = document.querySelector('main')?.getBoundingClientRect().top ?? 0
      const room = placement === 'below' ? window.innerHeight - r.bottom : r.top - titleBar
      setMaxHeight(Math.max(180, Math.min(480, Math.floor(room - 8))))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [view.open, placement, inline])

  if (!inline && !view.open) return null

  return (
    <div
      ref={root}
      className={
        inline
          ? 'relative flex min-h-0 w-full flex-1 flex-col'
          : `absolute right-0 z-50 flex w-[27rem] max-w-full flex-col rounded-lg card-glass shadow-2xl ${
              placement === 'below' ? 'top-full mt-2' : 'bottom-full mb-2'
            }`
      }
      style={!inline && maxHeight !== undefined ? { maxHeight } : undefined}
    >
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <IconRobot size={15} stroke={1.8} className="shrink-0 text-primary" />
        <span
          className="mr-auto min-w-0 truncate text-xs text-muted-foreground"
          title={statusLine(view.status)}
        >
          {inline ? '会话 · ' : ''}
          {view.status?.state === 'idle' ? '鹿溪空闲' : statusLine(view.status)}
          {' · 只读'}
          {view.connected ? '' : ' · 未连'}
        </span>
        {!inline && (
          <button
            type="button"
            onClick={() => agentFeed.setOpen(false)}
            aria-label="收起会话浮层（会话本身继续）"
            title="收起（会话在主进程继续）"
            className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <IconX size={14} stroke={1.8} />
          </button>
        )}
      </div>

      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2">
        {withHistory.length === 0 && (
          <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
            <EmptySessionArt className="mx-auto mb-2 h-14 w-auto text-primary/50" />
            <span className="font-display mb-1 block text-base tracking-wide opacity-70">
              STANDBY
            </span>
            {inline ? '暂无会话' : '还没有会话：在指令框里写下诉求，点「跑」就开始谈。'}
          </p>
        )}
        {withHistory.map((it, i) => {
          if (it.kind === 'user')
            return (
              <div
                key={it.key}
                className="ml-8 flex max-w-[85%] min-w-0 flex-col items-end gap-0.5 self-end"
              >
                <span className="text-[10px] text-muted-foreground">你</span>
                <p className="whitespace-pre-wrap break-words rounded-lg rounded-tr-sm bg-primary/20 px-2.5 py-1.5 text-xs leading-relaxed ring-1 ring-primary/30">
                  {it.text}
                </p>
              </div>
            )
          if (it.kind === 'say')
            return (
              <div key={it.key} className="mr-4 flex max-w-[92%] min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-1 text-[10px] text-primary">
                  <IconRobot size={11} stroke={1.8} />
                  鹿溪
                </span>
                <div className="rounded-lg rounded-tl-sm border bg-background px-2.5 py-1.5 text-xs leading-relaxed">
                  <RichText text={it.text} />
                  {it.live && (
                    <span className="ml-1 inline-block h-3 w-1.5 animate-pulse bg-primary align-middle" />
                  )}
                </div>
              </div>
            )
          if (it.kind === 'note')
            return (
              <p
                key={it.key}
                className={
                  it.tone === 'warn'
                    ? 'flex items-start gap-1.5 text-[11px] text-destructive'
                    : it.tone === 'final'
                      ? 'text-[11px] text-primary'
                      : 'text-[11px] text-muted-foreground'
                }
              >
                {it.tone === 'warn' && (
                  <IconAlertTriangle size={12} className="mt-0.5 shrink-0" stroke={1.8} />
                )}
                <span className="min-w-0 break-all">{it.text}</span>
              </p>
            )
          if (it.kind === 'tool')
            return <ToolCard key={it.key} tool={it.tool} args={it.args} result={it.result} />
          if (it.kind === 'role') {
            const card = agentRoleCard(it.role)
            return (
              <details
                key={it.key}
                className="mr-2 rounded-lg border border-primary/60 bg-background px-2.5 py-1.5 text-[11px]"
              >
                <summary className="flex cursor-pointer list-none items-center gap-1.5">
                  <IconUsers size={12} stroke={1.8} className="shrink-0 text-primary" />
                  <b className="font-medium">
                    角色 · {card ? `${card.name}（${card.label}）` : it.role}
                  </b>
                  <span className="truncate text-muted-foreground">{it.role}</span>
                  <span className="ml-auto shrink-0">
                    {it.result === undefined ? (
                      <BusyLabel text="干活中" />
                    ) : it.result.ok ? (
                      <span className="flex items-center gap-0.5 text-primary">
                        <IconCheck size={11} stroke={2} />
                        已交回
                      </span>
                    ) : (
                      <span className="flex items-center gap-0.5 text-destructive">
                        <IconBan size={11} stroke={2} />
                        没交回
                      </span>
                    )}
                  </span>
                </summary>
                <pre className="mt-1 whitespace-pre-wrap break-all text-muted-foreground">
                  {it.task}
                </pre>
                <div className="mt-1.5 flex flex-col gap-1.5 border-l border-primary/30 pl-2">
                  {it.items.length === 0 && (
                    <p className="text-muted-foreground">
                      {it.result ? '这一趟没调工具。' : '（刚交出去，还没动静）'}
                    </p>
                  )}
                  {it.items.map((n) =>
                    n.kind === 'tool' ? (
                      <ToolCard key={n.key} tool={n.tool} args={n.args} result={n.result} />
                    ) : n.kind === 'say' ? (
                      <p
                        key={n.key}
                        className="mr-4 whitespace-pre-wrap rounded-md border bg-card px-2 py-1 leading-relaxed"
                      >
                        {n.text}
                      </p>
                    ) : n.kind === 'note' ? (
                      <p key={n.key} className="text-muted-foreground">
                        {n.text}
                      </p>
                    ) : null
                  )}
                </div>
                {it.result && (
                  <div className="mt-1.5 border-t pt-1.5">
                    <RichText text={it.result.text || '(空回执)'} />
                  </div>
                )}
              </details>
            )
          }
          if (it.kind === 'ask') {
            const actionable = it.decided === undefined && pendingCallId === it.callId
            return (
              <div
                key={it.key}
                className="mr-4 flex flex-col gap-1.5 rounded-lg border border-primary/60 bg-primary/5 px-2.5 py-2 text-[11px]"
              >
                <span className="font-medium">
                  等你点头：{agentToolSpec(it.tool)?.label ?? it.tool}
                </span>
                <span className="text-muted-foreground">{it.reason}</span>
                <span className="text-muted-foreground">
                  {actionable
                    ? '在指令框里点「同意」或「否决」'
                    : it.decided
                      ? `已处理：${it.decided}`
                      : '这条审批已经过期（会话已收尾或换到别处）'}
                </span>
              </div>
            )
          }
          if (it.kind === 'handoff')
            return (
              <div
                key={it.key}
                className="mr-4 flex max-w-full min-w-0 flex-col gap-1.5 rounded-lg border border-primary bg-primary/5 px-2.5 py-2 text-[11px]"
              >
                <span className="flex items-center gap-1.5 font-medium text-primary">
                  <IconClipboard size={13} stroke={1.8} />
                  {it.title}
                </span>
                <span className="text-muted-foreground">来自 {it.from} · 交接给本工程的会话</span>
                <div className="min-w-0 break-words rounded-md border bg-background px-2 py-1.5">
                  <RichText text={it.goal} />
                </div>
                {it.brief && (
                  <div className="min-w-0 break-words">
                    <RichText text={it.brief} />
                  </div>
                )}
                {it.note && <span className="text-muted-foreground">提醒：{it.note}</span>}
              </div>
            )
          const handoffable = i === lastBriefAt && Boolean(view.status?.pendingBrief)
          return (
            <div
              key={it.key}
              className="mr-4 flex max-w-full min-w-0 flex-col gap-1.5 rounded-lg border border-primary bg-background px-2.5 py-2 text-[11px]"
            >
              <span className="text-sm font-medium">任务书：{it.brief.goal}</span>
              <span className="text-muted-foreground">定调：{it.brief.theme}</span>
              <div className="min-w-0 break-words">
                <RichText text={it.brief.plan} />
              </div>
              {it.brief.styleDraft?.name && (
                <span>
                  风格草案：{it.brief.styleDraft.name}
                  {it.brief.styleDraft.mood ? ` · ${it.brief.styleDraft.mood}` : ''}
                </span>
              )}
              <span className="text-muted-foreground">
                口播 {it.brief.copySegments?.length ?? 0} 段 · 分镜点子{' '}
                {it.brief.shotIdeas?.length ?? 0} 条 · 要点 {it.brief.points?.length ?? 0} 条 · 素材{' '}
                {it.brief.media?.length ?? 0} 个
              </span>
              {handoffable ? (
                <span className="text-primary">在指令框里点「同意实施」建工程开工</span>
              ) : (
                <span className="text-muted-foreground">
                  这张书已交接或已作废（新一轮讨论会再交一张）
                </span>
              )}
            </div>
          )
        })}
        {awaiting && <ThinkingBubble />}
        {view.error && (
          <p className="flex items-start gap-1.5 text-[11px] text-destructive">
            <IconAlertTriangle size={12} className="mt-0.5 shrink-0" stroke={1.8} />
            <span className="min-w-0 break-all">{view.error}</span>
          </p>
        )}
      </div>
      {!stick && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-3 right-4 z-10 flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-[11px] text-muted-foreground shadow-lg transition-colors hover:border-primary hover:text-foreground"
          title="回到最新（之后继续跟随新消息）"
        >
          <IconArrowDown size={12} stroke={1.8} />
          回到最新
        </button>
      )}
    </div>
  )
}
