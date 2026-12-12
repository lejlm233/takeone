/**
 * 行内卡片式指令输入（编辑器与主页共用）：
 * 人话与引用卡按顺序混排（contenteditable）——"我想把（镜头 p4 · 3.2s）改一下画面"；
 * 拖时间轴/资源区/预览帧/系统文件都在光标处落卡，同引用只留一张；
 * 复制时由 serializeDraft 拼成 [shot:x] … 加人话给外部 AI——界面上始终不是裸 token。
 * DOM 所有权在本组件：草稿从外部变来（选中实体/摘卡/带入灵感）时整棵重绘；打字只读 DOM 不重绘，光标不跳。
 */
import { useEffect, useRef, useState } from 'react'
import { IconArrowUp } from '@tabler/icons-react'
import { cn } from '../lib/utils'
import {
  TOKEN_ONLY_RE as TOKEN_ONLY_SOURCE,
  parseCommandText,
  tokensOf,
  type TokenKind
} from '../../../shared/command-tokens.ts'
import {
  refLabel,
  refTitle,
  removeRef,
  type CommandDraft,
  type CommandPart,
  type CommandRef
} from '../../../shared/command-draft.ts'
import { FRAME_DRAG_MIME, frameDragRef, normalizeFrameDrag } from '../../../shared/frame-drag.ts'

interface CommandInputProps {
  draft: CommandDraft
  onChange: (draft: CommandDraft) => void
  onLocate?: (ref: CommandRef) => void
  placeholder?: string
  rows?: number
  /** 超过这个行数就内滚动（首页长文场景）；不传 = 高度不封顶 */
  maxRows?: number
  disabled?: boolean
  /** 内部 AI 的发送钮：给了就在框底右侧长出来（草稿序列化与起 run 由页面负责） */
  onRun?: () => void
  runDisabled?: boolean
  /** 发送钮是无障碍读法（界面上只留箭头图标）：跑 / 说给这一轮 / 接着说 */
  runLabel?: string
  runTitle?: string
  /** 发送钮左边的状态动作（会话浮层开关、审批、交接、取消、散会） */
  actions?: React.ReactNode
  /** 发送钮左边的一句实话：告诉用户点下去会发生什么（S0 谈片子 / S1 改工程，口径不同） */
  runHint?: string
  /** 这句实话的分量：默认 muted；内部 AI 不可用（没模型/没 Key）时用 warn 标红 */
  runHintTone?: 'muted' | 'warn'
}

/** 时间轴/资源区/预览帧拖来的载荷就是 token 原文（kind 清单与 command-tokens 同源，加 kind 只改一处） */
const TOKEN_ONLY_RE = TOKEN_ONLY_SOURCE

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

function parseDom(el: HTMLElement): CommandDraft {
  const parts: CommandPart[] = []
  const pushText = (t: string): void => {
    // 剔除落卡哨兵（零宽空格），不进草稿
    const clean = t.replace(/\u200B/g, '')
    if (!clean) return
    const last = parts[parts.length - 1]
    if (last && last.type === 'text') last.text += clean
    else parts.push({ type: 'text', text: clean })
  }
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(node.textContent ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const elx = node as HTMLElement
    if (elx.dataset.takeoneRef === '1') {
      const kind = elx.dataset.kind as TokenKind | undefined
      const value = elx.dataset.value
      if (kind && value) {
        parts.push({
          type: 'ref',
          ref: {
            kind,
            value,
            ...(elx.dataset.label ? { label: elx.dataset.label } : {})
          }
        })
      }
      return
    }
    if (elx.tagName === 'BR') {
      pushText('\n')
      return
    }
    elx.childNodes.forEach(walk)
  }
  el.childNodes.forEach(walk)
  return { parts }
}

function placeCaretEnd(el: HTMLElement): void {
  el.focus()
  const sel = window.getSelection()
  if (!sel) return
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  sel.removeAllRanges()
  sel.addRange(range)
}

/** 卡是 contentEditable=false 的行内元素：紧贴它打字/输入法合成，Chromium 需要一个可锚定的文本节点 */
function ensureTextSentinelAfter(chip: Element): void {
  const p = chip.parentNode
  if (!p) return
  const nx = chip.nextSibling
  if (nx && nx.nodeType === Node.TEXT_NODE && (nx.textContent ?? '').includes('\u200B')) return
  if (nx && nx.nodeType === Node.TEXT_NODE && nx.textContent !== '') return
  if (nx && nx.nodeType !== Node.TEXT_NODE && nx.nodeName === 'BR') return
  p.insertBefore(document.createTextNode('\u200B'), nx)
}

export function CommandInput({
  draft,
  onChange,
  onLocate,
  placeholder,
  rows = 2,
  maxRows,
  disabled,
  onRun,
  runDisabled,
  runLabel,
  runTitle,
  actions,
  runHint,
  runHintTone = 'muted'
}: CommandInputProps): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  /** 已渲染进 DOM 的草稿：打字/落卡后同步它，外部改草稿（选中实体/带入灵感）才整棵重绘 */
  const renderedRef = useRef<CommandDraft | null>(null)
  const [dropError, setDropError] = useState('')
  /** 拖上边沿调出来的高度（px）：null = 没拖过，按 rows/maxRows 的缺省走 */
  const [dragH, setDragH] = useState<number | null>(null)
  const resizeRef = useRef<{ startY: number; startH: number } | null>(null)
  const minH = rows * 26.4
  // 回调走 ref，命令式 DOM 里的按钮永远拿到最新 props（effect 里更新，渲染期不碰 ref）
  const propsRef = useRef({ draft, onChange, onLocate })
  useEffect(() => {
    propsRef.current = { draft, onChange, onLocate }
  })

  function buildChip(ref: CommandRef): HTMLSpanElement {
    const chip = document.createElement('span')
    chip.dataset.takeoneRef = '1'
    chip.dataset.kind = ref.kind
    chip.dataset.value = ref.value
    if (ref.label) chip.dataset.label = ref.label
    chip.contentEditable = 'false'
    chip.className =
      'mx-0.5 inline-flex max-w-56 items-center overflow-hidden rounded-md border border-primary/40 bg-accent/50 align-middle text-[11px]'
    const label = document.createElement('button')
    label.type = 'button'
    label.textContent = refLabel(ref)
    label.title = refTitle(ref)
    label.className =
      'max-w-48 truncate px-1.5 py-0.5 text-left transition-colors hover:text-primary'
    label.onclick = () => propsRef.current.onLocate?.(ref)
    const x = document.createElement('button')
    x.type = 'button'
    x.textContent = '×'
    x.title = '移除该引用'
    x.setAttribute('aria-label', `移除 ${refLabel(ref)}`)
    x.className = 'px-1 py-0.5 text-muted-foreground transition-colors hover:text-destructive'
    x.onclick = (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      propsRef.current.onChange(removeRef(propsRef.current.draft, ref))
    }
    chip.append(label, x)
    return chip
  }

  useEffect(() => {
    if (renderedRef.current === draft) return
    renderedRef.current = draft
    const el = hostRef.current
    if (!el) return
    const frag = document.createDocumentFragment()
    for (const part of draft.parts) {
      if (part.type === 'text') {
        frag.appendChild(document.createTextNode(part.text))
        continue
      }
      frag.appendChild(buildChip(part.ref))
    }
    el.replaceChildren(frag)
    // 每张卡后补零宽哨兵：外部改草稿重绘后，紧贴卡打字/合成同样有处可锚
    el.querySelectorAll('[data-takeone-ref="1"]').forEach(ensureTextSentinelAfter)
    if (document.activeElement === el) placeCaretEnd(el)
  }, [draft])

  /** DOM 是事实源：读回草稿并交给父级，同时记为已渲染（不触发整棵重绘，光标不跳） */
  const syncFromDom = (): void => {
    const el = hostRef.current
    if (!el) return
    const parsed = parseDom(el)
    renderedRef.current = parsed
    propsRef.current.onChange(parsed)
  }

  /** 光标处落一张卡（同引用先摘旧卡）；没有光标就落末尾 */
  const insertChipAtCaret = (ref: CommandRef): void => {
    const el = hostRef.current
    if (!el) return
    el.querySelectorAll<HTMLElement>('[data-takeone-ref="1"]').forEach((n) => {
      if (n.dataset.kind === ref.kind && n.dataset.value === ref.value) n.remove()
    })
    const sel = window.getSelection()
    const range =
      sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : null
    const chip = buildChip(ref)
    if (range) {
      range.deleteContents()
      range.insertNode(chip)
      range.setStartAfter(chip)
      range.collapse(true)
      sel?.removeAllRanges()
      sel?.addRange(range)
    } else {
      el.appendChild(chip)
    }
    ensureTextSentinelAfter(chip)
    syncFromDom()
  }

  /** 光标处落一段普通文字（旁白卡拖来的文案原文）；没有光标就落末尾 */
  const insertTextAtCaret = (text: string): void => {
    const el = hostRef.current
    if (!el) return
    const sel = window.getSelection()
    const range =
      sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : null
    const node = document.createTextNode(text)
    if (range) {
      range.deleteContents()
      range.insertNode(node)
      range.setStartAfter(node)
      range.collapse(true)
      sel?.removeAllRanges()
      sel?.addRange(range)
    } else {
      el.appendChild(node)
    }
    syncFromDom()
  }

  const focusHost = (): void => {
    hostRef.current?.focus()
  }

  const onDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    // 监视器画面拖来的「这一帧」：落成 [frame:秒数] 时间卡，点卡片把播放头定位回那一秒。
    // 自定义 MIME 坏了不直接报错，继续往下看 text/plain —— 那边是同一枚合法 token。
    const frame = e.dataTransfer.getData(FRAME_DRAG_MIME)
    if (frame) {
      try {
        const payload = normalizeFrameDrag(JSON.parse(frame))
        if (payload) {
          e.preventDefault()
          focusHost()
          insertChipAtCaret(frameDragRef(payload))
          setDropError('')
          return
        }
      } catch {
        setDropError('')
      }
    }

    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) {
      e.preventDefault()
      const getPath = window.api?.getPathForFile
      if (!getPath) {
        setDropError('浏览器调试态拿不到文件路径：请在 Electron 窗口内拖入')
        return
      }
      const paths = files.map((f) => getPath(f)).filter((p): p is string => Boolean(p))
      if (paths.length === 0) {
        setDropError('没拿到文件路径，换一个文件试试')
        return
      }
      focusHost()
      for (const p of paths)
        insertChipAtCaret({ kind: 'file', value: p, label: `文件 ${basename(p)}` })
      setDropError('')
      return
    }

    // 时间轴/资源区拖来的 token 文本：光标处转卡片，随行的普通文字（旁白卡的文案原文）落成文本。
    // 2026-11-08 起载荷不再要求整段纯 token：旁白卡拖出的是 [seg:id] + [media:配音] + 「文案」三件，
    // 只要里面解析得出 token 就接管——引用落卡、文案按原文插进句子。
    const raw = e.dataTransfer.getData('text/plain')
    if (raw && tokensOf(raw).length > 0) {
      e.preventDefault()
      focusHost()
      for (const part of parseCommandText(raw)) {
        if (part.type === 'token') {
          insertChipAtCaret({
            kind: part.kind,
            value: part.value,
            ...(part.kind === 'file' ? { label: `文件 ${basename(part.value)}` } : {})
          })
        } else {
          const t = part.text.trim()
          if (t) insertTextAtCaret(t)
        }
      }
      setDropError('')
    }
  }

  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>): void => {
    const text = e.clipboardData.getData('text/plain')
    e.preventDefault()
    if (!text) return
    if (TOKEN_ONLY_RE.test(text)) {
      focusHost()
      for (const t of tokensOf(text))
        insertChipAtCaret({
          kind: t.kind,
          value: t.value,
          ...(t.kind === 'file' ? { label: `文件 ${basename(t.value)}` } : {})
        })
      return
    }
    document.execCommand('insertText', false, text)
    syncFromDom()
  }

  /** 上边沿拖拽调高：向上拖 = 变高（内容保留），松手定形；范围 [rows 行, 420px] */
  const onResizeStart = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (disabled) return
    e.preventDefault()
    const startH = hostRef.current?.getBoundingClientRect().height ?? minH
    resizeRef.current = { startY: e.clientY, startH }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onResizeMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const st = resizeRef.current
    if (!st) return
    setDragH(Math.max(minH, Math.min(420, Math.round(st.startH - (e.clientY - st.startY)))))
  }
  const onResizeEnd = (): void => {
    resizeRef.current = null
  }

  return (
    <div
      className="shrink-0 rounded-md border bg-background transition-colors focus-within:border-primary"
      onDragOver={(e) => {
        if (!disabled) e.preventDefault()
      }}
      onDrop={disabled ? undefined : onDrop}
    >
      {!disabled && (
        <div
          role="separator"
          aria-label="拖动调整输入框高度"
          title="拖动调整输入框高度"
          onPointerDown={onResizeStart}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          onPointerCancel={onResizeEnd}
          className="h-1.5 cursor-row-resize rounded-t-md transition-colors hover:bg-primary/30"
          data-testid="command-input-resize"
        />
      )}
      <div
        ref={hostRef}
        role="textbox"
        aria-multiline="true"
        aria-label="指令输入"
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        spellCheck={false}
        onInput={(e) => {
          // 输入法合成中的 input（拼音/候选中）不回写：合成期间 setState 重渲染会和 IME 抢 DOM
          if (!(e.nativeEvent as InputEvent).isComposing) syncFromDom()
        }}
        onCompositionEnd={syncFromDom}
        onPaste={disabled ? undefined : onPaste}
        onKeyDown={(e) => {
          // 回车换成软换行（<br>）；但合成中的 Enter 是 IME 的「确认上屏」，绝不能拦
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            document.execCommand('insertLineBreak')
            syncFromDom()
          }
        }}
        style={{
          minHeight: `${rows * 1.65}rem`,
          ...(dragH !== null
            ? { height: `${dragH}px` }
            : maxRows
              ? { maxHeight: `${maxRows * 1.65}rem`, overflowY: 'auto' as const }
              : {})
        }}
        className="w-full whitespace-pre-wrap px-2.5 py-2 text-xs leading-relaxed outline-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"
      />
      {dropError && (
        <p className="border-t px-2.5 py-1 text-[11px] text-destructive">{dropError}</p>
      )}
      {onRun && (
        <div className="flex flex-wrap items-center gap-1.5 border-t px-2.5 py-1.5">
          {runHint && (
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-[11px]',
                runHintTone === 'warn' ? 'text-destructive' : 'text-muted-foreground'
              )}
            >
              {runHint}
            </span>
          )}
          {/* 动作与发送钮永远贴右：提示是空串时也不能让它俩跑到左边去 */}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {actions}
            <button
              type="button"
              onClick={onRun}
              disabled={disabled || runDisabled}
              title={runTitle ?? '交给鹿溪：这一句就是这次会话的开场诉求'}
              aria-label={runLabel ?? '跑'}
              className="btn-grad-primary flex h-7 w-7 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
            >
              <IconArrowUp size={15} stroke={2.2} aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
