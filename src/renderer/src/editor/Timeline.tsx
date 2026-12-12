/**
 * 只读时间轴（界面回归，2026-11-05）：恢复重构前那条「标尺 + 旁白轨 + 镜头轨」的形状，
 * 但数据源换成技能工程 `studio/timeline.js` 的静态解析结果（GET /studio/outline）。
 *
 * 不变的三条：零换位、零拉边；条块只生成引用 token，不改任何文件；区间来自技能源码这一份事实，
 * 界面不自己推算时间。要改画面就对 AI 说，或把条块拖进指令框点名它。
 *
 * 卡片粒度（2026-11-08）：四条轨（旁白 / 镜头 / 音效 / BGM）全部逐条成卡、允许重叠显示——
 * 重叠是混音层（分段配乐交叉、连发音效）的事实，显示层不再把重叠合并成一条；
 * 每张卡单独拖出引用，从轨道空白拖框可以多选几张一起拖。合并显示的日子结束了：
 * 「垫底合并」把拆段事实压进一个 title，拖进指令框只能拿到一整坨。
 *
 * 混用风格（2026-11-18，可选）：有 STYLE_SET 时镜头轨下面多一条「风格」轨，
 * 连续同风格的镜头合并成段、和镜头卡左侧色条同一色映射；没有 STYLE_SET 时整条不渲染。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { IconAlertTriangle, IconCrosshair, IconMinus, IconPlus } from '@tabler/icons-react'
import { serializeToken } from '../../../shared/command-tokens.ts'
import type { StudioOutline } from '../../../shared/studio-outline.ts'
import { groupStyleRuns } from '../../../shared/style-runs.ts'
import { styleColor } from './style-tone.ts'

const LABEL_W = 'w-16 pr-1'
const LABEL_W_PX = 64

export interface TimelineSelection {
  kind: 'shot' | 'seg'
  id: string
}

interface TimelineProps {
  outline: StudioOutline
  /** 成片实际时长优先；没有成片时用解析出的 totalSec */
  totalSec: number
  /** 10Hz 节流的显示值：只驱动节流重渲染，不驱动播放头本身 */
  nowSec: number
  /** 播放头实时值（~50Hz）：rAF 直写 transform，不经过 React——桥每帧推 time 时
   *  setState 会让 136 条节拍线 + 全部音效点跟着重渲染，播放必掉帧。 */
  nowRef?: React.RefObject<number>
  onSeek: (sec: number) => void
  selected?: TimelineSelection | null
  onSelect?: (sel: TimelineSelection) => void
}

/** 多选集合里的卡 key：`<轨>/<id>`，轨 ∈ shot|seg|cue|bgm */
type CardKey = string

interface CardToken {
  key: CardKey
  /** 时间轴上的起点，用于组拖时按时间排序 */
  abs: number
  /** 拖进指令框的 token 文本；null = 引用不到（程序化合成 BGM） */
  text: string | null
}

/** 框选矩形：相对 lanes 容器（内容坐标系，不随滚动换算） */
interface Marquee {
  x0: number
  y0: number
  x1: number
  y1: number
}

function dragTokens(e: React.DragEvent, texts: string[]): void {
  e.dataTransfer.setData('text/plain', texts.join(' '))
  e.dataTransfer.effectAllowed = 'copy'
}

export function Timeline({
  outline,
  totalSec,
  nowSec,
  nowRef,
  onSeek,
  selected,
  onSelect
}: TimelineProps): React.JSX.Element {
  const [pxPerSec, setPxPerSec] = useState(60)
  const [follow, setFollow] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scanning = useRef(false)
  const progLeft = useRef(0)

  // 多选与框选：框选矩形画在 lanes 容器上，结算时按矩形相交收集 [data-dragkey] 卡
  const lanesRef = useRef<HTMLDivElement>(null)
  const marqueeRef = useRef<(Marquee & { moved: boolean }) | null>(null)
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const [selSet, setSelSet] = useState<Set<CardKey>>(new Set())

  const total = Math.max(0.5, totalSec || outline.totalSec || 1)
  const model = useMemo(() => {
    // 混用风格（可选）：key → 定义。没有 STYLE_SET 时映射与 slug 都为空，
    // 镜头卡不加色条、风格轨整条不渲染——老工程界面上一个像素都不变。
    const variants = new Map(outline.styleSet.map((v) => [v.key, v]))
    const mainSlug = outline.styleLock?.slug ?? ''
    const shots = outline.shots.map((s) => {
      const variant = s.style ? variants.get(s.style) : undefined
      const slug = variant?.slug ?? (s.style || mainSlug)
      const styleNote = s.style
        ? `｜风格 ${s.style}${slug && slug !== s.style ? `（${slug}）` : ''}`
        : mainSlug
          ? `｜主风格 ${mainSlug}`
          : ''
      return {
        key: `shot/${s.id}`,
        abs: s.t0,
        dur: Math.max(0, s.t1 - s.t0),
        label: s.label,
        style: s.style,
        slug,
        title: `镜头 ${s.id}｜${s.t0.toFixed(2)}s → ${s.t1.toFixed(2)}s${styleNote}｜单击选中定位，可拖到指令框生成引用`
      }
    })
    // 风格轨：把连续采用同一风格的镜头合并成段（空 style = 主风格）。
    // 只在 STYLE_SET 存在时才建——单风格片没有任何可展示的切换，别多一条空轨。
    const styleRuns = groupStyleRuns(outline)

    const narration = outline.narration.map((n) => ({
      key: `seg/${n.id}`,
      abs: n.start,
      dur: Math.max(0, n.end - n.start),
      label: n.text || n.id,
      audio: n.audio,
      title: `旁白 ${n.id}｜${n.text || '（这段没写 text，只有词钟）'}｜${n.start.toFixed(2)}s → ${n.end.toFixed(2)}s｜${n.audio ? `配音 ${n.audio}；` : ''}拖到指令框会带上配音文件与这句文案`
    }))
    const cues = outline.cues.map((c, i) => ({
      key: `cue/${c.sfx}@${c.t.toFixed(2)}`,
      id: `${c.sfx}@${c.t.toFixed(2)}`,
      abs: c.t,
      tie: i,
      label: c.sfx,
      title: `音效 ${c.sfx} @ ${c.t.toFixed(2)}s｜单击定位，可拖到指令框生成引用`
    }))
    const bgm = outline.bgmTracks.map((t) => ({
      track: t,
      key: `bgm/${t.id}`,
      abs: t.start,
      procedural: t.id === 'procedural-bgm',
      title: `BGM ${t.label}｜${t.start.toFixed(2)}s → ${t.end.toFixed(2)}s（来自 score.mjs）${
        t.id === 'procedural-bgm'
          ? '\n合成 / 记谱配乐是渲染时由 score.mjs 实时合成并预混进 audio/music.wav 的，不是文件片段：没有文件可引用，想改配乐就对 AI 说或改 score.mjs'
          : '\n可拖到指令框生成引用'
      }`
    }))
    // 组拖的 token 表：多选一起拖时按时间顺序连成空格分隔的多 token 文本
    const tokens: CardToken[] = [
      ...shots.map((s) => ({
        key: s.key,
        abs: s.abs,
        text: serializeToken('shot', s.key.slice(5))
      })),
      ...narration.map((n) => ({
        key: n.key,
        abs: n.abs,
        text: serializeToken('seg', n.key.slice(4))
      })),
      ...cues.map((c) => ({ key: c.key, abs: c.abs, text: serializeToken('cue', c.id) })),
      ...bgm.map((b) => ({
        key: b.key,
        abs: b.abs,
        text: b.procedural ? null : serializeToken('media', `@media/${b.track.label}`)
      }))
    ]
    // 拍网格：BPM 写在 timeline.js 里才画；每 4 拍（或源码写的小节拍数）一条小节线
    const beats: number[] = []
    if (outline.beat && outline.beat.beatSec > 0) {
      const step = outline.beat.beatSec
      for (let t = 0; t <= total + 1e-6; t += step) beats.push(Number(t.toFixed(4)))
    }
    return { shots, narration, cues, bgm, tokens, beats, styleRuns }
  }, [outline, total])

  /** 单张卡的拖拽文本：卡在多选里且多选>1 时，整组按时间排序连起来拖 */
  const groupDragText = (key: CardKey, own: string | null): string[] | null => {
    if (!own) return null
    if (!selSet.has(key) || selSet.size <= 1) return [own]
    const picked = model.tokens
      .filter((t) => selSet.has(t.key) && t.text)
      .sort((a, b) => a.abs - b.abs)
      .map((t) => t.text as string)
    return picked.length > 1 ? picked : [own]
  }

  const dragCard = (e: React.DragEvent, key: CardKey, own: string | null): void => {
    const texts = groupDragText(key, own)
    if (!texts) return
    dragTokens(e, texts)
  }

  /**
   * 旁白卡的拖拽载荷（2026-11-08）：单拖带上三件事——句引用、配音文件（score.mjs 静态关联）、
   * 这句的文案原文。改词 / 换配音不用再让 AI 去源码里查是哪句、哪个文件。
   * 组拖（框选多张一起拖）仍走 tokens 表的纯 token——点名一批实体时详情让 AI 查源码。
   */
  const segOwnText = (seg: (typeof model.narration)[number]): string => {
    let s = serializeToken('seg', seg.key.slice(4))
    if (seg.audio) s += ` ${serializeToken('media', `@media/${seg.audio}`)}`
    if (seg.label && seg.label !== seg.key.slice(4)) s += ` 「${seg.label}」`
    return s
  }

  /** 多选高亮：外部单选定位（selected）与框选多选（selSet）共用 ring，互不冲突 */
  const selCls = (kind: 'shot' | 'seg', id: string, key: CardKey): string =>
    (selected?.kind === kind && selected.id === id) || selSet.has(key)
      ? 'border-primary ring-1 ring-primary'
      : 'border-border'
  // 播放头与跟随滚动：rAF 直写 DOM（transform + scrollLeft），不经过 React。
  // nowRef 是桥推的实时值（~50Hz）；没传时退回 nowSec 的镜像（低频，但同样不走 setState）。
  const headRef = useRef<HTMLDivElement>(null)
  const nowSecMirror = useRef(nowSec)
  // 镜像值在提交后同步（渲染期写 ref 会触发 react-hooks/refs）：rAF 循环读到的是上一帧镜像，
  // 只在没接 nowRef 时兜底，滞后一帧不影响观感。
  useEffect(() => {
    nowSecMirror.current = nowSec
  }, [nowSec])
  useEffect(() => {
    let raf = 0
    const loop = (): void => {
      const t = nowRef?.current ?? nowSecMirror.current
      if (headRef.current) headRef.current.style.transform = `translateX(${t * pxPerSec}px)`
      const el = scrollRef.current
      // 框选拖动中暂停跟随滚动：内容滚走会让 marquee 坐标与卡片矩形错位
      if (el && follow && !marqueeRef.current?.moved) {
        const target = Math.max(0, t * pxPerSec - el.clientWidth * 0.35)
        if (Math.abs(el.scrollLeft - target) > 1) {
          el.scrollLeft = target
          progLeft.current = el.scrollLeft
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [nowRef, pxPerSec, follow])

  if (!outline.available)
    return (
      <p className="text-xs leading-relaxed text-muted-foreground">
        {outline.reason ?? '还没有时间轴'}。这里不摆按钮——直接对 AI
        说要做什么，它会写好技能工程的画面结构，时间轴自己长出来。
      </p>
    )

  const width = Math.max(240, total * pxPerSec)
  const majorStep = pxPerSec >= 90 ? 1 : pxPerSec >= 45 ? 2 : 5
  const ticks: number[] = []
  for (let t = 0; t <= Math.ceil(total); t += majorStep) ticks.push(t)

  const seekFromLane = (
    e: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>
  ): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    onSeek(Math.max(0, Math.min(total, (e.clientX - rect.left) / pxPerSec)))
  }
  const seekFromRuler = (e: React.PointerEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    onSeek(Math.max(0, Math.min(total, (e.clientX - rect.left) / pxPerSec)))
  }
  const pick = (sel: TimelineSelection, abs: number): void => {
    onSelect?.(sel)
    onSeek(abs)
  }

  // 框选三件套：挂在每条轨道的空白背景上。移动 ≥5px 才算框选，否则是点击定位（原行为）。
  const lanePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const host = lanesRef.current
    if (!host) return
    const hb = host.getBoundingClientRect()
    const x0 = e.clientX - hb.left
    const y0 = e.clientY - hb.top
    marqueeRef.current = { x0, y0, x1: x0, y1: y0, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const lanePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const m = marqueeRef.current
    const host = lanesRef.current
    if (!m || !host) return
    const x1 = e.clientX - host.getBoundingClientRect().left
    const y1 = e.clientY - host.getBoundingClientRect().top
    if (!m.moved && Math.hypot(x1 - m.x0, y1 - m.y0) < 5) return
    m.x1 = x1
    m.y1 = y1
    m.moved = true
    setMarquee({ x0: m.x0, y0: m.y0, x1, y1 })
  }
  const lanePointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    const m = marqueeRef.current
    marqueeRef.current = null
    setMarquee(null)
    if (!m) return
    if (!m.moved) {
      // 没拖出框 = 点击定位（轨道空白），顺带清掉多选
      seekFromLane(e)
      setSelSet(new Set())
      return
    }
    const host = lanesRef.current
    if (!host) return
    const hb = host.getBoundingClientRect()
    const rx0 = Math.min(m.x0, m.x1)
    const rx1 = Math.max(m.x0, m.x1)
    const ry0 = Math.min(m.y0, m.y1)
    const ry1 = Math.max(m.y0, m.y1)
    const picked = new Set<CardKey>()
    host.querySelectorAll<HTMLElement>('[data-dragkey]').forEach((el) => {
      const b = el.getBoundingClientRect()
      const x = b.left - hb.left
      const y = b.top - hb.top
      if (x < rx1 && x + b.width > rx0 && y < ry1 && y + b.height > ry0)
        picked.add(el.dataset.dragkey as CardKey)
    })
    setSelSet(picked)
  }

  // 轨道空白背景的公共 class：框选热区 + 点击定位
  const laneBg = 'relative select-none rounded bg-muted/40'

  /** 卡上按下不冒泡给轨道（框选只从空白发起；卡保留点选 / 拖引用的原语义） */
  const cardPointerDown = (e: React.PointerEvent): void => {
    e.stopPropagation()
  }

  /** 单击卡的选中切换：普通单击收拢成这张，Ctrl/Shift 单击在多选里加/减这张 */
  const clickCard = (key: CardKey): void => {
    setSelSet(new Set([key]))
  }
  const toggleCard = (key: CardKey, additive: boolean): void => {
    if (!additive) {
      clickCard(key)
      return
    }
    setSelSet((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          时间轴（只读：条块可点选、可拖进指令框；空白处拖框可多选一起拖；要改就对 AI 说）
          {outline.totalSource === 'fallback' && (
            <span
              className="flex items-center gap-1 text-amber-600"
              title="没读到总时长，按成片实际时长显示"
            >
              <IconAlertTriangle size={13} stroke={1.8} /> 时长按成片
            </span>
          )}
          {outline.cueNote && (
            <span className="flex items-center gap-1 text-amber-600" title={outline.cueNote}>
              <IconAlertTriangle size={13} stroke={1.8} /> 音效轨不全（混音全响，轨上少显）
            </span>
          )}
          {outline.bgmNote && (
            <span className="flex items-center gap-1 text-amber-600" title={outline.bgmNote}>
              <IconAlertTriangle size={13} stroke={1.8} /> BGM 轨读不出
            </span>
          )}
          {outline.narrationNote && (
            <span className="flex items-center gap-1 text-amber-600" title={outline.narrationNote}>
              <IconAlertTriangle size={13} stroke={1.8} /> 旁白轨不全（混音有声，轨上少显）
            </span>
          )}
        </span>
        <span className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="跟随播放"
            title={follow ? '跟随播放：开' : '跟随播放：关'}
            onClick={() => setFollow((v) => !v)}
            className={`rounded p-1 transition-colors hover:text-primary ${follow ? 'text-primary' : ''}`}
          >
            <IconCrosshair size={14} stroke={1.8} />
          </button>
          <button
            type="button"
            aria-label="缩小时间轴"
            onClick={() => setPxPerSec((v) => Math.max(12, v / 1.5))}
            className="rounded p-1 transition-colors hover:text-primary"
          >
            <IconMinus size={14} stroke={1.8} />
          </button>
          <span className="font-display tabular-nums">{Math.round(pxPerSec)}px/s</span>
          <button
            type="button"
            aria-label="放大时间轴"
            onClick={() => setPxPerSec((v) => Math.min(240, v * 1.5))}
            className="rounded p-1 transition-colors hover:text-primary"
          >
            <IconPlus size={14} stroke={1.8} />
          </button>
          <span className="tabular-nums">
            <span className="font-display">{total.toFixed(1)}s</span> · {model.shots.length} 镜头
            {outline.styleSet.length > 0 && <> · 混用 {outline.styleSet.length} 种</>}
          </span>
          {outline.beat && (
            <span
              className="tabular-nums"
              title={`BPM ${outline.beat.bpm}：每拍 ${outline.beat.beatSec.toFixed(2)}s，每 ${outline.beat.beatsPerBar} 拍一小节`}
            >
              · {outline.beat.bpm} BPM · {model.beats.length} 拍 /{' '}
              {Math.ceil(model.beats.length / outline.beat.beatsPerBar)} 小节
            </span>
          )}
        </span>
      </div>

      <div
        ref={scrollRef}
        className="overflow-x-auto"
        onScroll={(e) => {
          if (Math.abs(e.currentTarget.scrollLeft - progLeft.current) > 24) setFollow(false)
        }}
      >
        <div ref={lanesRef} className="relative" style={{ width: width + LABEL_W_PX }}>
          {/* 标尺：点击或按住拖扫定位 */}
          <div className="flex items-stretch gap-1">
            <div data-lane-label className={`${LABEL_W} sticky left-0 z-30 shrink-0 bg-card`} />
            <div
              className="relative h-6 cursor-crosshair rounded bg-muted/30"
              style={{ width }}
              onPointerDown={(e) => {
                scanning.current = true
                e.currentTarget.setPointerCapture(e.pointerId)
                seekFromRuler(e)
              }}
              onPointerMove={(e) => {
                if (scanning.current) seekFromRuler(e)
              }}
              onPointerUp={() => {
                scanning.current = false
              }}
              onClick={seekFromLane}
            >
              {ticks.map((t) => (
                <span
                  key={t}
                  className="absolute top-0 h-full border-l border-border/60 pl-0.5 text-[9px] leading-6 text-muted-foreground"
                  style={{ left: t * pxPerSec }}
                >
                  {t}s
                </span>
              ))}
              {/* 节拍网格：CSS 渐变一次画完（每拍一条短刻线、一小节一条全高线）。
                  之前是每拍一个 span（66s @124bpm = 136 个带 title 的绝对定位 div），
                  滚动的命中检测与合成成本全在它们身上——渐变零 DOM，滚动零成本。 */}
              {outline.beat && outline.beat.beatSec > 0 && (
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundImage: [
                      `repeating-linear-gradient(to right, hsl(var(--primary) / 0.7) 0 1px, transparent 1px ${(outline.beat.beatSec * outline.beat.beatsPerBar * pxPerSec).toFixed(3)}px)`,
                      `repeating-linear-gradient(to right, hsl(var(--muted-foreground) / 0.4) 0 1px, transparent 1px ${(outline.beat.beatSec * pxPerSec).toFixed(3)}px)`
                    ].join(', '),
                    backgroundSize: `auto 100%, auto 8px`,
                    backgroundRepeat: 'repeat-x',
                    backgroundPosition: '0 0, left bottom'
                  }}
                />
              )}
            </div>
          </div>

          {/* 旁白轨：块 = 段 */}
          <div className="flex items-stretch gap-1 py-0.5">
            <div
              data-lane-label
              className={`${LABEL_W} sticky left-0 z-30 flex shrink-0 items-center bg-card text-[10px] text-muted-foreground`}
            >
              旁白
            </div>
            <div
              className={laneBg}
              style={{ width, height: 36 }}
              onPointerDown={lanePointerDown}
              onPointerMove={lanePointerMove}
              onPointerUp={lanePointerUp}
            >
              {model.narration.map((seg) => (
                <button
                  key={seg.key}
                  type="button"
                  data-dragkey={seg.key}
                  title={`${seg.title}\n单击选中并定位；Ctrl/Shift 单击加入多选；可拖到指令框生成引用`}
                  draggable
                  onPointerDown={cardPointerDown}
                  onDragStart={(e) => dragCard(e, seg.key, segOwnText(seg))}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleCard(seg.key, e.ctrlKey || e.metaKey || e.shiftKey)
                    pick({ kind: 'seg', id: seg.key.slice(4) }, seg.abs)
                  }}
                  className={`absolute top-1 flex h-7 cursor-grab items-center overflow-hidden rounded border bg-background px-1.5 text-[10px] transition-colors hover:border-primary active:cursor-grabbing ${selCls('seg', seg.key.slice(4), seg.key)}`}
                  style={{ left: seg.abs * pxPerSec, width: Math.max(36, seg.dur * pxPerSec - 2) }}
                >
                  <span className="truncate">{seg.label}</span>
                </button>
              ))}
              {model.narration.length === 0 && (
                <span className="absolute top-1 flex h-7 items-center px-2 text-[9px] text-muted-foreground/70">
                  {outline.narrationNote ? '旁白写法读不出来（见标题旁提示）' : '未检测到旁白'}
                </span>
              )}
            </div>
          </div>

          {/* 镜头轨：SHOTS 的 t0/t1 */}
          <div className="flex items-stretch gap-1 py-0.5">
            <div
              data-lane-label
              className={`${LABEL_W} sticky left-0 z-30 flex shrink-0 items-center bg-card text-[10px] text-muted-foreground`}
            >
              镜头
            </div>
            <div
              className={laneBg}
              style={{ width, height: 36 }}
              onPointerDown={lanePointerDown}
              onPointerMove={lanePointerMove}
              onPointerUp={lanePointerUp}
            >
              {model.shots.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  data-dragkey={it.key}
                  title={`${it.title}\n单击选中并定位；Ctrl/Shift 单击加入多选；可拖到指令框生成引用`}
                  draggable
                  onPointerDown={cardPointerDown}
                  onDragStart={(e) => dragCard(e, it.key, serializeToken('shot', it.key.slice(5)))}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleCard(it.key, e.ctrlKey || e.metaKey || e.shiftKey)
                    pick({ kind: 'shot', id: it.key.slice(5) }, it.abs)
                  }}
                  className={`absolute top-1 flex h-7 cursor-grab items-center overflow-hidden rounded border bg-primary/10 px-1.5 text-[10px] transition-colors hover:border-primary active:cursor-grabbing ${selCls('shot', it.key.slice(5), it.key)}`}
                  style={{ left: it.abs * pxPerSec, width: Math.max(26, it.dur * pxPerSec) }}
                >
                  {it.style && (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 left-0 w-[3px]"
                      style={{ background: styleColor(it.style) }}
                    />
                  )}
                  <span className="truncate leading-none">{it.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 风格轨（可选，2026-11-18）：只有 STYLE_SET 存在时才出现。
              连续采用同一风格的镜头合并成一段，色条与镜头卡左侧色条同一映射。
              段落不参与拖引用——风格是声明，不是可点名的实体；空白仍可框选。 */}
          {model.styleRuns.length > 0 && (
            <div className="flex items-stretch gap-1 py-0.5">
              <div
                data-lane-label
                className={`${LABEL_W} sticky left-0 z-30 flex shrink-0 items-center bg-card text-[10px] text-muted-foreground`}
              >
                风格
              </div>
              <div
                className={laneBg}
                style={{ width, height: 24 }}
                onPointerDown={lanePointerDown}
                onPointerMove={lanePointerMove}
                onPointerUp={lanePointerUp}
              >
                {model.styleRuns.map((run) => (
                  <span
                    key={run.key}
                    title={`风格 ${run.slug}｜${
                      run.style ? `STYLE_SET.${run.style}` : '主风格（STYLE_LOCK）'
                    }｜${run.count} 镜｜${run.from.toFixed(2)} → ${run.to.toFixed(2)}s${
                      run.signature ? `\n签名动作：${run.signature}` : ''
                    }${run.moves.length > 0 ? `\n合法 move：${run.moves.join(' / ')}` : ''}`}
                    className="pointer-events-none absolute top-1 flex h-4 items-center gap-1 overflow-hidden rounded border px-1 text-[9px]"
                    style={{
                      left: run.from * pxPerSec,
                      width: Math.max(8, (run.to - run.from) * pxPerSec - 2),
                      background: run.style
                        ? styleColor(run.style, 0.16)
                        : 'hsl(var(--muted-foreground) / 0.1)',
                      borderColor: run.style ? styleColor(run.style, 0.6) : 'hsl(var(--border))',
                      borderStyle: run.style ? 'solid' : 'dashed'
                    }}
                  >
                    {run.style && (
                      <span
                        aria-hidden
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: styleColor(run.style) }}
                      />
                    )}
                    <span className="truncate">{run.slug}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 音效轨：CUES 的 {t, sfx}。逐条成卡（允许连发重叠），每条拖出 [cue:<名>@<秒>] 引用。
              常驻显示（2026-11-16）：过去 CUES 一条都没解析出来时整条轨连标签一起消失，
              混音里明明有落点，界面上却像「这片没做音效」。给占位，让人看见轨道在、只是空的。 */}
          <div className="flex items-stretch gap-1 py-0.5">
            <div
              data-lane-label
              className={`${LABEL_W} sticky left-0 z-30 flex shrink-0 items-center bg-card text-[10px] text-muted-foreground`}
            >
              音效
            </div>
            <div
              className={laneBg}
              style={{ width, height: 28 }}
              onPointerDown={lanePointerDown}
              onPointerMove={lanePointerMove}
              onPointerUp={lanePointerUp}
            >
              {model.cues.map((cue) => (
                <button
                  key={`${cue.key}/${cue.tie}`}
                  type="button"
                  data-dragkey={cue.key}
                  title={`${cue.title}\nCtrl/Shift 单击加入多选`}
                  draggable
                  onPointerDown={cardPointerDown}
                  onDragStart={(e) => dragCard(e, cue.key, serializeToken('cue', cue.id))}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleCard(cue.key, e.ctrlKey || e.metaKey || e.shiftKey)
                    onSeek(cue.abs)
                  }}
                  className={`absolute top-1 flex h-5 cursor-grab items-center rounded border px-1 text-[9px] text-primary transition-colors active:cursor-grabbing ${
                    selSet.has(cue.key)
                      ? 'border-primary bg-primary/25 ring-1 ring-primary'
                      : 'border-primary/50 bg-primary/15 hover:border-primary'
                  }`}
                  style={{
                    left: cue.abs * pxPerSec,
                    width: Math.max(30, cue.label.length * 6.5 + 12)
                  }}
                >
                  <span className="truncate">{cue.label}</span>
                </button>
              ))}
              {model.cues.length === 0 && (
                <span className="absolute top-1 flex h-5 items-center px-2 text-[9px] text-muted-foreground/70">
                  {outline.cueNote
                    ? '音效写法读不出来（见标题旁提示）'
                    : '未检测到音效（CUES 为空）'}
                </span>
              )}
            </div>
          </div>

          {/* BGM 轨：score.mjs 的底乐逐条成卡（重叠交叉原样显示，各拖各的）+ timeline.js 的 HOLDS 留白 / DROPS 落点。
              常驻显示：没有 BGM 也给占位，让人知道这条轨存在、而不是「时间轴没做 BGM」。 */}
          <div className="flex items-stretch gap-1 py-0.5">
            <div
              data-lane-label
              className={`${LABEL_W} sticky left-0 z-30 flex shrink-0 items-center bg-card text-[10px] text-muted-foreground`}
            >
              BGM
            </div>
            <div
              className={laneBg}
              style={{ width, height: 32 }}
              onPointerDown={lanePointerDown}
              onPointerMove={lanePointerMove}
              onPointerUp={lanePointerUp}
            >
              {outline.holds.map((h, i) => (
                <span
                  key={`hold-${i}`}
                  title={`留白 ${h.start.toFixed(2)}–${h.end.toFixed(2)}s（画面故意不动）`}
                  className="pointer-events-none absolute top-1 h-6 rounded border border-dashed border-border bg-foreground/5"
                  style={{
                    left: h.start * pxPerSec,
                    width: Math.max(2, (h.end - h.start) * pxPerSec - 2)
                  }}
                />
              ))}
              {model.bgm.map((it) => {
                const own = it.procedural
                  ? null
                  : serializeToken('media', `@media/${it.track.label}`)
                return (
                  <button
                    key={it.key}
                    type="button"
                    data-dragkey={it.key}
                    draggable={Boolean(own)}
                    onPointerDown={cardPointerDown}
                    onDragStart={(e) => dragCard(e, it.key, own)}
                    title={`${it.title}\nCtrl/Shift 单击加入多选`}
                    onClick={(e) => {
                      // 点色块 = 定位到 BGM 起点；不冒泡给轨道的点击寻址
                      e.stopPropagation()
                      toggleCard(it.key, e.ctrlKey || e.metaKey || e.shiftKey)
                      onSeek(it.abs)
                    }}
                    className={`absolute top-1 flex h-6 items-center overflow-hidden rounded border px-1 text-[9px] ${
                      it.procedural ? '' : 'cursor-grab active:cursor-grabbing'
                    } ${
                      selSet.has(it.key)
                        ? 'border-primary bg-emerald-500/30 ring-1 ring-primary'
                        : 'border-emerald-500/50 bg-emerald-500/15 hover:border-emerald-400'
                    }`}
                    style={{
                      left: it.track.start * pxPerSec,
                      width: Math.max(24, (it.track.end - it.track.start) * pxPerSec - 2)
                    }}
                  >
                    <span className="truncate">{it.track.label}</span>
                  </button>
                )
              })}
              {outline.drops.map((d, i) => (
                <span
                  key={`drop-${i}`}
                  title={`音乐落点 ${d.t.toFixed(2)}s`}
                  className="pointer-events-none absolute top-0 h-full w-px bg-destructive/70"
                  style={{ left: d.t * pxPerSec }}
                />
              ))}
              {outline.bgmTracks.length === 0 &&
                outline.holds.length === 0 &&
                outline.drops.length === 0 && (
                  <span className="absolute top-1 flex h-6 items-center px-2 text-[9px] text-muted-foreground/70">
                    未检测到 BGM（score.mjs 里没有底乐）
                  </span>
                )}
            </div>
          </div>

          {/* 框选矩形：松手结算与卡片矩形相交的卡进多选 */}
          {marquee && (
            <div
              className="pointer-events-none absolute z-40 rounded border border-primary bg-primary/15"
              style={{
                left: Math.min(marquee.x0, marquee.x1),
                top: Math.min(marquee.y0, marquee.y1),
                width: Math.abs(marquee.x1 - marquee.x0),
                height: Math.abs(marquee.y1 - marquee.y0)
              }}
            />
          )}

          {/* 播放头：跨所有轨道的一条红线（transform 由 rAF 直写，left 只定基点） */}
          <div
            ref={headRef}
            className="pointer-events-none absolute top-0 z-20 w-px bg-destructive"
            style={{
              left: LABEL_W_PX,
              height: '100%',
              transform: `translateX(${nowSec * pxPerSec}px)`,
              willChange: 'transform'
            }}
          >
            <span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-destructive" />
          </div>
        </div>
      </div>
    </div>
  )
}
