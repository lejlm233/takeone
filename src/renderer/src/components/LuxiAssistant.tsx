/**
 * 鹿溪助手（全局常驻）：右下角悬浮按钮 + 可拖拽的对话浮窗。
 *
 * 它挂在 App 壳上，不随页面切换卸载——首页 / 编辑器 / 设置 / 灵感库都在。
 * 自己一面独立的事件镜子（lib/assistant.ts），与主会话与灵感会话物理不串；
 * 靠工具指挥工程里的会话 AI，而不是把工程源码搬到全局来写。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  IconAlertTriangle,
  IconBan,
  IconCheck,
  IconChevronDown,
  IconGripVertical,
  IconRobot,
  IconSend,
  IconSparkles
} from '@tabler/icons-react'
import { assistantFeed, useAssistantView } from '../lib/assistant'
import {
  FAB,
  clampFab,
  cornerOfFab,
  dragFab,
  dragPanel,
  panelFromFab,
  panelHeight,
  settleDrag,
  type Corner,
  type Pos,
  type Viewport
} from '../lib/assistant-layout'
import { RichText } from './AgentDialog'
import { ThinkingBubble } from './chat-bits'
import type { AgentFrame } from '../../../shared/agent-contract.ts'

const OPEN_KEY = 'takeone.luxi-assistant.open'
/** 唯一锚点：按钮位置。面板永远由它 + 角位推导，所以两者不会各记一套坐标 */
const FAB_POS_KEY = 'takeone.luxi-assistant.fab-pos'

interface Bubble {
  key: string
  role: 'user' | 'assistant'
  text: string
  live?: boolean
  tool?: string
}

/** 视口：几何函数要它，测试里也能换成假值 */
function viewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight }
}

function loadFabPos(): Pos {
  try {
    const raw = window.localStorage.getItem(FAB_POS_KEY)
    if (raw) {
      const p = JSON.parse(raw) as Pos
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) return clampFab(p, viewport())
    }
  } catch {
    /* 坏值忽略 */
  }
  // 首次：右下角
  return clampFab({ x: window.innerWidth - FAB - 24, y: window.innerHeight - FAB - 32 }, viewport())
}

/** 帧流 → 气泡：与主会话同一套约减口径，只是这里只保留用户/AI 的话与一条工具提示 */
function reduce(
  frames: AgentFrame[],
  history: { role: 'user' | 'assistant'; text: string }[]
): {
  bubbles: Bubble[]
  awaiting: boolean
} {
  const out: Bubble[] = history.map((h, i) => ({ key: `h${i}`, role: h.role, text: h.text }))
  let awaiting = false
  let sayAt = -1
  const say = (text: string, live: boolean, key: string): void => {
    if (sayAt < 0) {
      out.push({ key, role: 'assistant', text, live })
      sayAt = out.length - 1
    } else {
      out[sayAt].text = text
      out[sayAt].live = live
    }
  }
  frames.forEach((f, i) => {
    const key = `${f.type}-${i}`
    switch (f.type) {
      case 'run_started':
        awaiting = true
        sayAt = -1
        out.push({ key: `u${i}`, role: 'user', text: f.prompt })
        break
      case 'steer':
        awaiting = true
        sayAt = -1
        out.push({ key, role: 'user', text: `改需求：${f.text}` })
        break
      case 'text_delta':
        awaiting = false
        say(sayAt < 0 ? f.text : `${out[sayAt].text}${f.text}`, true, key)
        break
      case 'assistant_text':
        awaiting = false
        say(f.text, false, key)
        sayAt = -1
        break
      case 'tool_call':
        awaiting = true
        sayAt = -1
        out.push({ key, role: 'assistant', text: '', tool: f.tool })
        break
      case 'tool_result':
        awaiting = true
        sayAt = -1
        break
      case 'error':
        awaiting = true
        sayAt = -1
        out.push({ key, role: 'assistant', text: `出错：${f.message}` })
        break
      case 'run_finished':
        awaiting = false
        sayAt = -1
        break
      case 'brief_proposed':
        awaiting = false
        sayAt = -1
        break
      case 'approval_required':
        awaiting = false
        sayAt = -1
        break
      default:
        break
    }
  })
  return { bubbles: out, awaiting }
}

export function LuxiAssistant(): React.JSX.Element {
  const view = useAssistantView()
  const [wantOpen, setWantOpen] = useState(() => window.localStorage.getItem(OPEN_KEY) === '1')
  /** 展开条件：用户自己点开，或别处起了一轮（灵感库「交给鹿溪助手」）把浮窗顶开 */
  const open = wantOpen || view.open
  /** 唯一锚点：按钮位置。面板位置由它 + 角位推导，两者永远共用同一个角点 */
  const [fabPos, setFabPos] = useState<Pos>(loadFabPos)
  /** 角位只在「松开鼠标」时重算：拖动中途冻结，面板才不会跨屏幕中线时突然跳一格 */
  const [corner, setCorner] = useState<Corner>(() => cornerOfFab(loadFabPos(), viewport()))
  /** 面板高度：拖拽与定位共用（窗口 resize 后重算，避免贴边算错） */
  const [panelH, setPanelH] = useState<number>(() => panelHeight(viewport()))
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  /** 真锁：state 要等下一次渲染才生效，同一拍里 Enter + 按钮会双双通过 sending 检查 */
  const sendingRef = useRef(false)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{
    target: 'fab' | 'panel'
    dx: number
    dy: number
    moved: boolean
    /** 拖动过程中最新的「面板左上角」与「按钮左上角」：松手时要用，不能读闭包里的旧值 */
    panel: Pos
    fab: Pos
  } | null>(null)
  /** pointerup 会清掉 drag.current，但紧随其后的 click 仍要被吞掉 */
  const suppressClick = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  /** resize 监听是空依赖注册的，靠这个 ref 读最新锚点，不能读闭包里的旧值 */
  const fabRef = useRef<Pos>(fabPos)
  useEffect(() => {
    fabRef.current = fabPos
  }, [fabPos])

  const { bubbles, awaiting } = useMemo(
    () => reduce(view.frames, view.history),
    [view.frames, view.history]
  )
  const panelAt = panelFromFab(fabPos, corner, viewport(), panelH)

  useEffect(() => {
    window.localStorage.setItem(OPEN_KEY, wantOpen ? '1' : '0')
  }, [wantOpen])
  useEffect(() => {
    window.localStorage.setItem(FAB_POS_KEY, JSON.stringify(fabPos))
  }, [fabPos])
  useEffect(() => {
    if (open) void assistantFeed.loadHistory()
  }, [open])
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [bubbles.length, awaiting, open])

  /** 窗口尺寸变了：面板高度重算，锚点夹回视口内，角位按新视口重判 */
  useEffect(() => {
    const onResize = (): void => {
      const vp = viewport()
      setPanelH(panelHeight(vp))
      const next = clampFab(fabRef.current, vp)
      setFabPos(next)
      setCorner(cornerOfFab(next, vp))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 按钮与面板都能拖：拖哪个就把「共用角点」挪到哪，角位在松手时才重判。
  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent): void => {
      const d = drag.current
      if (!d) return
      d.moved = true
      suppressClick.current = true
      const vp = viewport()
      const pointer: Pos = { x: e.clientX, y: e.clientY }
      const frame =
        d.target === 'fab'
          ? dragFab(pointer, { x: d.dx, y: d.dy }, corner, vp, panelH)
          : dragPanel(pointer, { x: d.dx, y: d.dy }, corner, vp, panelH)
      d.panel = frame.panel
      d.fab = frame.fab
      setFabPos(frame.fab)
    }
    const up = (): void => {
      const d = drag.current
      drag.current = null
      setDragging(false)
      if (!d?.moved) return
      // 松手后重判角位：拖到右上角，收起后的按钮/再打开的面板都落在右上角
      const next = settleDrag(d.target, { fab: d.fab, panel: d.panel }, viewport(), panelH)
      setCorner(next.corner)
      setFabPos(next.fab)
      // 拖拽结束时浏览器未必把 click 派发到按钮上（按下/松开位置不同），
      // 若只在 onClick 里清标记，标记会一直留着把下一次真点击吞掉——这里兜底清掉。
      window.setTimeout(() => {
        suppressClick.current = false
      }, 0)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [dragging, corner, panelH])

  const busy = view.status ? ['running', 'waiting_approval'].includes(view.status.state) : false
  const terminal = view.status ? ['done', 'cancelled', 'failed'].includes(view.status.state) : false
  const label = busy ? '注入' : terminal ? '接着说' : '发送'

  const send = async (): Promise<void> => {
    const text = input.trim()
    if (!text || sendingRef.current) return
    sendingRef.current = true
    setInput('')
    setSending(true)
    setError('')
    try {
      if (busy) await assistantFeed.steer(text)
      else if (terminal) await assistantFeed.nextRun(text)
      else await assistantFeed.run(text)
      setWantOpen(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const toggle = (): void => {
    const next = !open
    setWantOpen(next)
    assistantFeed.setOpen(next)
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            drag.current = {
              target: 'fab',
              dx: e.clientX - fabPos.x,
              dy: e.clientY - fabPos.y,
              moved: false,
              fab: fabPos,
              panel: panelAt
            }
            setDragging(true)
          }}
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false
              return
            }
            toggle()
          }}
          title="鹿溪助手：可拖动；跨页面常驻，能建工程、记灵感、指挥工程里的会话 AI"
          aria-label="打开鹿溪助手"
          data-testid="luxi-assistant-fab"
          className="fixed z-[100] flex h-14 w-14 cursor-grab items-center justify-center rounded-full border border-primary/60 bg-card text-primary shadow-xl transition-transform hover:scale-105 active:cursor-grabbing"
          style={{ left: fabPos.x, top: fabPos.y }}
        >
          <IconSparkles size={24} stroke={1.7} />
          {busy && (
            <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-card bg-primary" />
          )}
        </button>
      )}

      {open && (
        <div
          data-testid="luxi-assistant-panel"
          className="fixed z-[100] flex w-[360px] flex-col overflow-hidden rounded-xl border bg-card shadow-2xl"
          style={{ left: panelAt.x, top: panelAt.y, height: panelH }}
        >
          <div
            className="flex shrink-0 cursor-grab items-center gap-2 border-b bg-muted/30 px-3 py-2 active:cursor-grabbing"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              drag.current = {
                target: 'panel',
                dx: e.clientX - panelAt.x,
                dy: e.clientY - panelAt.y,
                moved: false,
                fab: fabPos,
                panel: panelAt
              }
              setDragging(true)
            }}
          >
            <IconGripVertical size={14} stroke={1.7} className="shrink-0 text-muted-foreground" />
            <IconRobot size={16} stroke={1.8} className="shrink-0 text-primary" />
            <span className="mr-auto min-w-0 truncate text-sm font-medium">鹿溪助手</span>
            <span
              className="flex items-center gap-1 text-[10px] text-muted-foreground"
              title={view.connected ? '事件流已连上' : '没有在跑'}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${busy ? 'bg-primary' : 'bg-muted-foreground/40'}`}
              />
              {busy ? '工作中' : '常驻'}
            </span>
            <button
              type="button"
              onClick={() => {
                setWantOpen(false)
                assistantFeed.setOpen(false)
              }}
              aria-label="收起（助手与主进程会话继续）"
              title="收起浮窗（会话继续）"
              className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
            >
              <IconChevronDown size={15} stroke={1.8} />
            </button>
          </div>

          <div
            ref={scroller}
            className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5"
          >
            {bubbles.length === 0 && (
              <p className="my-auto text-center text-xs leading-relaxed text-muted-foreground">
                <IconSparkles size={28} stroke={1.4} className="mx-auto mb-2 text-primary/50" />
                我一直在。可以让我建工程、记灵感、切页面，
                <br />
                也能吩咐工程里的会话接着干活。
              </p>
            )}
            {bubbles.map((b) =>
              b.tool ? (
                <div
                  key={b.key}
                  className="mr-6 flex items-center gap-1.5 self-start rounded-md border bg-background px-2 py-1 text-[11px] text-muted-foreground"
                >
                  <IconCheck size={11} stroke={2} className="text-primary" />
                  用了工具 {b.tool}
                </div>
              ) : b.role === 'user' ? (
                <div key={b.key} className="ml-8 flex max-w-[88%] flex-col items-end self-end">
                  <span className="text-[10px] text-muted-foreground">你</span>
                  <p className="whitespace-pre-wrap break-words rounded-lg rounded-tr-sm bg-primary/20 px-2.5 py-1.5 text-xs leading-relaxed ring-1 ring-primary/30">
                    {b.text}
                  </p>
                </div>
              ) : (
                <div key={b.key} className="mr-4 flex max-w-[92%] flex-col gap-0.5">
                  <span className="flex items-center gap-1 text-[10px] text-primary">
                    <IconRobot size={11} stroke={1.8} /> 鹿溪助手
                  </span>
                  <div className="rounded-lg rounded-tl-sm border bg-background px-2.5 py-1.5 text-xs leading-relaxed">
                    <RichText text={b.text} />
                    {b.live && (
                      <span className="ml-1 inline-block h-3 w-1.5 animate-pulse bg-primary align-middle" />
                    )}
                  </div>
                </div>
              )
            )}
            {awaiting && <ThinkingBubble />}
            {error && (
              <p className="flex items-start gap-1.5 text-[11px] text-destructive">
                <IconAlertTriangle size={12} className="mt-0.5 shrink-0" /> {error}
              </p>
            )}
            {view.error && (
              <p className="flex items-start gap-1.5 text-[11px] text-destructive">
                <IconAlertTriangle size={12} className="mt-0.5 shrink-0" /> {view.error}
              </p>
            )}
            {view.status?.pendingApproval && (
              <div className="flex flex-col gap-1 rounded-lg border border-primary/60 bg-primary/5 px-2.5 py-2 text-[11px]">
                <span className="font-medium">等你点头：{view.status.pendingApproval.tool}</span>
                <span className="text-muted-foreground">{view.status.pendingApproval.reason}</span>
                <span className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void assistantFeed
                        .approve(view.status!.pendingApproval!.callId, 'approve')
                        .catch(() => undefined)
                    }
                    className="rounded border border-primary px-2 py-0.5 text-primary hover:bg-primary/10"
                  >
                    同意
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void assistantFeed
                        .approve(view.status!.pendingApproval!.callId, 'deny')
                        .catch(() => undefined)
                    }
                    className="rounded border px-2 py-0.5 text-muted-foreground hover:border-destructive hover:text-destructive"
                  >
                    否决
                  </button>
                </span>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t px-2.5 py-2">
            {busy && (
              <button
                type="button"
                onClick={() => void assistantFeed.cancel().catch(() => undefined)}
                className="mb-1.5 flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
              >
                <IconBan size={11} /> 停
              </button>
            )}
            <div className="flex items-end gap-1.5">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void send()
                  }
                }}
                rows={2}
                placeholder="让我建工程、记灵感、或吩咐工程里的会话"
                className="min-w-0 flex-1 resize-none rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => void send()}
                disabled={!input.trim() || sending}
                title={label}
                className="btn-grad-primary flex h-9 shrink-0 items-center gap-1 rounded-md px-2.5 text-xs font-medium disabled:opacity-40"
              >
                <IconSend size={14} stroke={1.8} />
                {label}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
