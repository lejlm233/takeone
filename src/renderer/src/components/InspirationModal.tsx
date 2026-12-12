/**
 * 灵感库弹窗：左清单 / 中编辑，两栏并排（右侧对话栏已移除，对话交给全局鹿溪助手）。
 *
 * 一条 = 一句话（唯一必填）+ 可选大纲 + 可选简版分镜表 + 可选标签（片型 / 风格 / 画幅）
 * + 工程名称标签（纯展示：用这条真建了工程才追加，可重复、可删）。
 *
 * 这是「还没想好怎么做」的暂存区，不是工作台：不看板、不做景别下拉、不做场记。
 * 编辑即本地改，700ms 防抖自动落主进程；离开、切条目、带出、跟 AI 说话前强制 flush，
 * 写失败不许静默丢改动（给「放弃改动并关闭」的明确出口）。自动保存带 revision 号：
 * 旧请求回来时若已有新编辑，绝不用旧响应覆盖用户刚敲的字。写一律按条提交（不整份替换）：
 * 内外部 AI 可能同时在改灵感库，服务端每次先读最新库只改那一条。
 *
 * 大纲是「所见即所得」的块编辑器：点序号就出现编号、点标题字号就变大、点分隔线就插一条线，
 * 用户不需要看见 markdown 标记；底层仍以 markdown 文本存在 outline 字段里，AI 读写与
 * 「带入指令框」都不受影响。
 *
 * 不再自带会话：右侧对话栏已移除，灵感相关对话交给全局鹿溪助手（它用灵感五条工具读写当前这条）。
 * 外部 AI / MCP 从主进程广播写回时，这里靠 useInspirationChat 的帧流重读盘（只读钩子保留）。
 *
 * 两个出口：①「交给鹿溪助手」把 goal 文本（只含一句话 / 大纲 / 分镜，一个参数字样都不带）+
 * 三个标签的预选值交给助手，由它建工程并投交接卡；②「复制给外部 AI」用同一份 goal 生成任务卡
 * 写剪贴板。预选不是锁定，画幅仍是建工程那一刻才定死。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  IconArrowsExchange,
  IconBulb,
  IconClipboard,
  IconGripVertical,
  IconHeading,
  IconListNumbers,
  IconPlus,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import { projectsApi, skillsApi } from '../lib/projects'
import { inspirationChat, useInspirationChat } from '../lib/inspiration-agent'
import { TaskCardModal } from './TaskCardModal'
import { FILM_FORMAT_LIST } from '../../../shared/film-format.ts'
import { FILM_SIZE_PRESETS } from '../../../shared/project-schema.ts'
import type { PromptCard } from '../../../shared/prompt-cards.ts'
import type { SkillCatalog } from '../../../shared/skill-catalog.ts'
import {
  emptyInspirationTags,
  inspirationHomePreset,
  inspirationSummary,
  inspirationToGoal,
  newInspiration,
  newShot,
  type Inspiration,
  type InspirationHomePreset,
  type InspirationLibrary,
  type InspirationShot,
  type InspirationTags
} from '../../../shared/inspirations.ts'
import {
  outlineLiNumbers,
  parseOutline,
  serializeOutline,
  insertParagraphAfter,
  mergeBackward,
  type OutlineBlock,
  type OutlineBlockType,
  type OutlineEdit
} from '../../../shared/outline-blocks.ts'

type SaveState = 'saved' | 'pending' | 'saving' | 'error'

const fieldClass =
  'min-w-0 w-full rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary'
const shotGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '18px 26px minmax(0,1.2fr) minmax(0,1fr) 52px minmax(0,0.7fr) 24px',
  gap: '5px',
  alignItems: 'center'
}

const blockInputClass: Record<OutlineBlockType, string> = {
  p: 'text-xs leading-relaxed',
  h1: 'text-[15px] font-semibold leading-snug',
  h2: 'text-[13px] font-medium leading-snug',
  li: 'text-xs leading-relaxed',
  hr: ''
}

/**
 * 灵感库的轻量指纹：只比 id + updatedAt。轮询回读时用它判断「盘上真变了没有」，
 * 没变就不 setState，免得一次会话里为了同一份数据反复重渲染整屏输入框。
 */
function libSignature(lib: InspirationLibrary): string {
  return lib.items.map((i) => `${i.id}:${i.updatedAt}`).join('|')
}

export function InspirationModal({
  onClose,
  onBring
}: {
  onClose: () => void
  /** goal 进指令框，title 只在名称框为空时预填，preset 预设首页三个选择，id 供建完工程回写标签 */
  onBring: (goal: string, title: string, preset: InspirationHomePreset, id: string) => void
}): React.JSX.Element {
  const [library, setLibrary] = useState<InspirationLibrary | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [catalog, setCatalog] = useState<SkillCatalog | null>(null)
  /** 外接 AI 在主进程广播里写进来了（手上还有未保存改动时只提示，不抢刷） */
  const [outsideWrite, setOutsideWrite] = useState(false)
  /** 外部 AI 出口：生成任务卡期间禁用按钮；剪贴板被挡时用弹窗兜底 */
  const [externalBusy, setExternalBusy] = useState(false)
  const [externalCard, setExternalCard] = useState<PromptCard | null>(null)
  const [externalCopied, setExternalCopied] = useState(false)

  /** 同步镜像：setState 批处理下，同一事件里读 ref 也能拿到刚改的那份 */
  const libraryRef = useRef<InspirationLibrary | null>(null)
  /** 上一次落屏的那份库的指纹（见 libSignature）：轮询用它挡掉没必要的重渲染 */
  const libSigRef = useRef('')
  const revisionRef = useRef(0)
  /** persist 是稳定回调，靠这个 ref 拿「当前正在编辑的那一条」，切条目时先 flush 旧条再换 */
  const selectedIdRef = useRef<string | null>(null)

  useEffect(() => {
    let alive = true
    projectsApi
      .inspirations()
      .then((lib) => {
        if (!alive) return
        libraryRef.current = lib
        libSigRef.current = libSignature(lib)
        setLibrary(lib)
        selectedIdRef.current = lib.items[0]?.id ?? null
        setSelectedId(selectedIdRef.current)
        setLoading(false)
      })
      .catch((e: unknown) => {
        if (!alive) return
        setError(`读不到灵感库：${e instanceof Error ? e.message : String(e)}`)
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    void skillsApi
      .catalog()
      .then((cat) => {
        if (alive) setCatalog(cat)
      })
      .catch(() => {
        // 风格下拉少几个选项不该挡住记灵感：留空即可，已存的 slug 仍以选项外条目显示
      })
    return () => {
      alive = false
    }
  }, [])

  /**
   * 按条保存：只提交当前编辑的这一条，服务端返回整份最新库。
   * 这样 AI 同时改了别的条目时，这里不会把对方的改动覆盖掉；
   * 反过来，返回的库也让我们看见 AI 刚写的内容（没有新编辑时才回写，防旧响应盖掉刚敲的字）。
   */
  const persist = useCallback(async (): Promise<boolean> => {
    const item = libraryRef.current?.items.find((i) => i.id === selectedIdRef.current)
    if (!item) {
      setDirty(false)
      setSaveState('saved')
      return true
    }
    if (!item.title.trim()) {
      setSaveState('error')
      setError('一句话不能为空，补上才能保存')
      return false
    }
    const rev = revisionRef.current
    setSaveState('saving')
    try {
      const saved = await projectsApi.writeInspiration({ action: 'update', item })
      if (revisionRef.current !== rev) return true
      libraryRef.current = saved
      libSigRef.current = libSignature(saved)
      setLibrary(saved)
      setDirty(false)
      setOutsideWrite(false)
      setSaveState('saved')
      setError('')
      return true
    } catch (e) {
      if (revisionRef.current !== rev) return true
      setSaveState('error')
      setError(`保存失败：${e instanceof Error ? e.message : String(e)}`)
      return false
    }
  }, [])

  useEffect(() => {
    if (!dirty || !library) return
    const t = setTimeout(() => {
      void persist()
    }, 700)
    return () => clearTimeout(t)
  }, [dirty, library, persist])

  const mutate = useCallback((fn: (lib: InspirationLibrary) => InspirationLibrary): void => {
    const cur = libraryRef.current
    if (!cur) return
    const next = fn(cur)
    libraryRef.current = next
    revisionRef.current += 1
    setLibrary(next)
    setDirty(true)
    setSaveState('pending')
    setError('')
    setDiscardOpen(false)
  }, [])

  const requestClose = useCallback((): void => {
    void (async () => {
      inspirationChat.bind(null)
      void projectsApi.clearCurrentInspiration().catch(() => undefined)
      if (dirty && !(await persist())) {
        setDiscardOpen(true)
        return
      }
      onClose()
    })()
  }, [dirty, persist, onClose])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const selected = library?.items.find((i) => i.id === selectedId) ?? null

  /**
   * 选中即上报「当前灵感」：外部 AI 靠这个槽知道「改这条」是哪条。
   * 会话也随之换绑：每条灵感一份独立会话，切走就换镜子，绝不串台。
   * 只在换条目时上报——标题每敲一个字都 POST 一次没有意义（槽里那个标题只是给人看的）。
   */
  useEffect(() => {
    inspirationChat.bind(selectedId)
    if (!selectedId) return
    const title = libraryRef.current?.items.find((i) => i.id === selectedId)?.title ?? ''
    void projectsApi.setCurrentInspiration(selectedId, title).catch(() => undefined)
  }, [selectedId])

  // 弹窗关掉时槽要清掉：不然外部 AI 会以为用户还停在某条灵感上
  useEffect(() => {
    return () => {
      inspirationChat.bind(null)
      void projectsApi.clearCurrentInspiration().catch(() => undefined)
    }
  }, [])

  const patchItem = (patch: Partial<Omit<Inspiration, 'id' | 'createdAt'>>): void => {
    if (!selectedId) return
    mutate((lib) => ({
      ...lib,
      items: lib.items.map((i) =>
        i.id === selectedId ? { ...i, ...patch, updatedAt: new Date().toISOString() } : i
      )
    }))
  }

  const patchShot = (shotId: string, patch: Partial<InspirationShot>): void => {
    if (!selected) return
    patchItem({ shots: selected.shots.map((s) => (s.id === shotId ? { ...s, ...patch } : s)) })
  }

  const patchTags = (patch: Partial<InspirationTags>): void => {
    if (!selected) return
    patchItem({ tags: { ...selected.tags, ...patch } })
  }

  // ===== 大纲块编辑器 =====

  const [blocks, setBlocks] = useState<OutlineBlock[]>([{ type: 'p', text: '' }])
  const [activeBlock, setActiveBlock] = useState(0)
  /** 上一次写进 outline 的文本：用来区分「自己改的」与「AI 从外面改的」 */
  const outlineRef = useRef<{ id: string; text: string }>({ id: '', text: '' })
  const blockRefs = useRef<(HTMLInputElement | null)[]>([])
  const pendingFocus = useRef<{ index: number; caret?: number } | null>(null)

  useEffect(() => {
    if (!selected) return
    if (outlineRef.current.id === selected.id && outlineRef.current.text === selected.outline)
      return
    outlineRef.current = { id: selected.id, text: selected.outline }
    setBlocks(parseOutline(selected.outline))
    setActiveBlock(0)
  }, [selected])

  useEffect(() => {
    const target = pendingFocus.current
    if (target === null) return
    pendingFocus.current = null
    const el = blockRefs.current[target.index]
    if (el) {
      el.focus()
      const caret = target.caret ?? el.value.length
      el.setSelectionRange(caret, caret)
    }
  })

  const commitBlocks = (next: OutlineBlock[]): void => {
    setBlocks(next)
    if (!selected) return
    const md = serializeOutline(next)
    outlineRef.current = { id: selected.id, text: md }
    patchItem({ outline: md })
  }

  const editBlockText = (index: number, text: string): void => {
    commitBlocks(blocks.map((b, i) => (i === index ? { ...b, text } : b)))
  }

  const setBlockType = (index: number, type: OutlineBlockType): void => {
    commitBlocks(blocks.map((b, i) => (i === index ? { ...b, type } : b)))
    setActiveBlock(index)
  }

  /** 在当前位置之后插一块：分隔线是空块，其余带一个可输入的空文本 */
  const insertBlock = (type: OutlineBlockType, after = activeBlock): void => {
    const at = Math.min(Math.max(after + 1, 0), blocks.length)
    /* 分隔线插在末尾时要补一个空段：线本身没有输入框，不补的话线下面就是写不进去的死角
     * （剩下唯一的入口「加一段」已经按用户要求去掉了） */
    const tail: OutlineBlock[] =
      type === 'hr' && at === blocks.length ? [{ type: 'p', text: '' }] : []
    const next = [...blocks.slice(0, at), { type, text: '' }, ...tail, ...blocks.slice(at)]
    const focus = tail.length ? at + 1 : at
    pendingFocus.current = type === 'hr' && !tail.length ? null : { index: focus }
    commitBlocks(next)
    setActiveBlock(focus)
  }

  /** 回车 / 退格这种「块级编辑」统一走这里：一次落盘，顺便把焦点与光标安置好 */
  const applyEdit = (edit: OutlineEdit | null): void => {
    if (!edit) return
    pendingFocus.current = edit.focus >= 0 ? { index: edit.focus, caret: edit.caret } : null
    commitBlocks(edit.blocks)
    if (edit.focus >= 0) setActiveBlock(edit.focus)
  }

  const toggleBlockType = (type: OutlineBlockType): void => {
    const cur = blocks[activeBlock]
    if (!cur) return
    // 点同一个按钮再点一次就退回正文：所见即所得，别让人找不到撤销
    setBlockType(activeBlock, cur.type === type ? 'p' : type)
  }

  // ===== 分镜表拖拽 =====

  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)

  const reorderShots = (fromId: string, toId: string): void => {
    if (!selected || fromId === toId) return
    const list = [...selected.shots]
    const from = list.findIndex((s) => s.id === fromId)
    const to = list.findIndex((s) => s.id === toId)
    if (from < 0 || to < 0) return
    const [moved] = list.splice(from, 1)
    list.splice(to, 0, moved)
    patchItem({ shots: list })
  }

  // ===== 会话（只读钩子保留：AI 从外置通道写回时我们跟着重读；对话栏已交给全局鹿溪助手） =====

  const chat = useInspirationChat()
  const chatBusy = chat.status
    ? chat.status.state === 'running' || chat.status.state === 'waiting_approval'
    : false

  const dirtyRef = useRef(false)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])

  /**
   * 从盘上重读灵感库。AI 改的是盘上的真数据，界面得自己跟上去。
   * 手上有未保存改动时一律不刷（宁可晚一点，也不静默覆盖用户刚敲的字），
   * 等用户的 700ms 防抖落盘时，persist 的返回值本来就会带最新库回来。
   */
  const refreshLibrary = useCallback(async (): Promise<void> => {
    if (dirtyRef.current) return
    try {
      const lib = await projectsApi.inspirations()
      if (dirtyRef.current) return
      const sig = libSignature(lib)
      if (sig === libSigRef.current) return
      libSigRef.current = sig
      libraryRef.current = lib
      setLibrary(lib)
      // AI 可能把当前这条删了：别让人对着一个不存在的条目继续编辑
      const id = selectedIdRef.current
      if (id && !lib.items.some((i) => i.id === id)) {
        selectedIdRef.current = lib.items[0]?.id ?? null
        setSelectedId(selectedIdRef.current)
      }
    } catch {
      // 刷新失败不该打断会话：下一帧工具回执或下一轮轮询还会再试
    }
  }, [])

  /**
   * 触发一：帧流里出现过「成功的灵感写回」就刷新。
   * 不能只看最后一帧——一个网络包常带好几帧，React 批处理后 last 往往已是后面的 text_delta，
   * 只盯尾部会漏掉回执，表现就是「AI 说改好了，界面没动，重开弹窗才看见」。
   */
  const scanRef = useRef<{ id: string | null; seq: number }>({ id: null, seq: 0 })
  useEffect(() => {
    if (scanRef.current.id !== selectedId) scanRef.current = { id: selectedId, seq: 0 }
    let wrote = false
    let finished = false
    for (const f of chat.frames) {
      if (f.seq <= scanRef.current.seq) continue
      scanRef.current.seq = f.seq
      if (f.type === 'run_finished') finished = true
      if (f.type === 'tool_result' && f.ok && /inspiration/.test(f.tool)) wrote = true
    }
    // 放进微任务：刷新是异步读盘，不该在 effect 体内同步触发一次 setState（会级联重渲染）
    if (wrote || finished) queueMicrotask(() => void refreshLibrary())
  }, [chat.frames, selectedId, refreshLibrary])

  /** 触发二：跑着的时候慢轮询兜底（工具写盘与帧序都可能慢半拍，别让用户等下一次交互才发现） */
  useEffect(() => {
    if (!chatBusy) return
    const t = setInterval(() => void refreshLibrary(), 1500)
    return () => clearInterval(t)
  }, [chatBusy, refreshLibrary])

  /**
   * 触发三：主进程广播（2026-11-16）。外接 AI 走 MCP 写灵感库时，界面既没有会话帧流、
   * 也没有 chatBusy 可依——过去只能重开弹窗才看见。现在主进程写完就推 `inspirations:changed`，
   * 弹窗收到即重读。手上还有没保存的改动时只提示不抢刷（与帧流那条同一口径）。
   */
  useEffect(() => {
    return window.api?.onInspirationsChanged(() => {
      if (dirtyRef.current) {
        setOutsideWrite(true)
        return
      }
      void refreshLibrary()
    })
  }, [refreshLibrary])

  /** 手上还有未保存改动时 AI 刚写回过来：只提示，不抢着刷新（渲染期算，不进 effect） */
  const aiWroteWhileDirty = useMemo(() => {
    if (!dirty) return false
    if (outsideWrite) return true
    return chat.frames.some((f) => f.type === 'tool_result' && f.ok && /inspiration/.test(f.tool))
  }, [chat.frames, dirty, outsideWrite])

  // ===== 条目增删与出口 =====

  const addItem = (): void => {
    void (async () => {
      if (dirty && !(await persist())) return
      const item = newInspiration('未命名灵感')
      const rev = revisionRef.current
      setSaveState('saving')
      try {
        const saved = await projectsApi.writeInspiration({ action: 'create', item })
        if (revisionRef.current === rev) {
          libraryRef.current = saved
          setLibrary(saved)
        } else {
          const cur = libraryRef.current
          if (cur) {
            const next = {
              version: 1 as const,
              items: [item, ...cur.items.filter((i) => i.id !== item.id)]
            }
            libraryRef.current = next
            setLibrary(next)
          }
        }
        selectedIdRef.current = item.id
        setSelectedId(item.id)
        setConfirmDelete(false)
        setSaveState('saved')
        setError('')
      } catch (e) {
        setSaveState('error')
        setError(`新建失败：${e instanceof Error ? e.message : String(e)}`)
      }
    })()
  }

  const removeItem = (): void => {
    const id = selectedIdRef.current
    if (!id) return
    void (async () => {
      const rev = revisionRef.current
      setSaveState('saving')
      try {
        const saved = await projectsApi.writeInspiration({ action: 'delete', id })
        if (revisionRef.current === rev) {
          libraryRef.current = saved
          setLibrary(saved)
        } else {
          const cur = libraryRef.current
          if (cur) {
            const next = { version: 1 as const, items: cur.items.filter((i) => i.id !== id) }
            libraryRef.current = next
            setLibrary(next)
          }
        }
        selectedIdRef.current = libraryRef.current?.items[0]?.id ?? null
        setSelectedId(selectedIdRef.current)
        setConfirmDelete(false)
        setDirty(false)
        setSaveState('saved')
        setError('')
      } catch (e) {
        setSaveState('error')
        setError(`删除失败：${e instanceof Error ? e.message : String(e)}`)
      }
    })()
  }

  const removeProjectLabel = (labelId: string): void => {
    if (!selected) return
    void (async () => {
      if (dirty && !(await persist())) return
      try {
        const saved = await projectsApi.writeInspiration({
          action: 'removeProjectLabel',
          id: selected.id,
          labelId
        })
        libraryRef.current = saved
        setLibrary(saved)
        setDirty(false)
        setSaveState('saved')
      } catch (e) {
        setError(`删标签失败：${e instanceof Error ? e.message : String(e)}`)
      }
    })()
  }

  const bring = (): void => {
    void (async () => {
      const item = libraryRef.current?.items.find((i) => i.id === selectedId)
      if (!item || !item.title.trim()) {
        setError('先写一句话再带入指令框')
        return
      }
      if (dirty && !(await persist())) return
      onBring(inspirationToGoal(item), item.title.trim(), inspirationHomePreset(item), item.id)
    })()
  }

  /**
   * 外部 AI 出口：同一条灵感生成任务卡（含现状 + 契约 + 通道规则）写进剪贴板，
   * 粘给任意外部 AI 就能直接开工。剪贴板被挡时弹任务卡让用户全选兜底。
   * 卡里的片型 / 画幅用这条灵感的标签预填，用户没打标签就交给 AI 问。
   */
  const copyForExternal = (): void => {
    void (async () => {
      const item = libraryRef.current?.items.find((i) => i.id === selectedId)
      if (!item || !item.title.trim()) {
        setError('先写一句话再复制任务卡')
        return
      }
      if (dirty && !(await persist())) return
      setExternalBusy(true)
      try {
        const preset = inspirationHomePreset(item)
        // inspirationToGoal 自带「目标：」行，而 buildCreateCard 也会加一条目标行——去掉前者免得「目标：目标：」
        const goal = inspirationToGoal(item).replace(/^目标：/, '')
        const card = await projectsApi.createCard(goal, item.title.trim(), preset.size ?? undefined)
        setExternalCard(card)
        try {
          await navigator.clipboard.writeText(card.markdown)
          setExternalCopied(true)
          setError('')
        } catch {
          setExternalCopied(false)
        }
      } catch (e) {
        setError(`生成任务卡失败：${e instanceof Error ? e.message : String(e)}`)
      } finally {
        setExternalBusy(false)
      }
    })()
  }

  const saveLabel =
    saveState === 'saving'
      ? '保存中'
      : saveState === 'error'
        ? '保存失败'
        : saveState === 'pending'
          ? aiWroteWhileDirty
            ? 'AI 刚改过这条：你手上还没保存的改动会覆盖它'
            : '有改动，即将保存'
          : '已保存到本机'

  /** 序号块的显示序号：连续 li 从 1 数起，与 serializeOutline 的重编号口径一致 */
  const liNumbers = useMemo(() => outlineLiNumbers(blocks), [blocks])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={requestClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="灵感库"
        data-testid="inspiration-dialog"
        className="flex h-[82vh] w-full max-w-[1280px] flex-col rounded-lg border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
          <h2 className="mr-auto flex items-center gap-1.5 text-sm font-medium">
            <IconBulb size={15} stroke={1.8} /> 灵感库
          </h2>
          <span className="text-xs text-muted-foreground">{library?.items.length ?? 0} 条</span>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={requestClose}
            className="rounded border p-1 text-muted-foreground transition-colors hover:border-destructive hover:text-destructive"
          >
            <IconX size={13} stroke={1.8} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-52 shrink-0 flex-col border-r">
            <div className="shrink-0 p-2">
              <button
                type="button"
                onClick={addItem}
                className="flex w-full items-center justify-center gap-1 rounded-md border border-primary px-2 py-1.5 text-xs text-primary transition-colors hover:bg-accent"
              >
                <IconPlus size={13} stroke={1.8} /> 记一条
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {loading && <p className="px-1 py-2 text-xs text-muted-foreground">读取中</p>}
              {!loading && !library?.items.length && (
                <p className="px-1 py-2 text-xs leading-relaxed text-muted-foreground">
                  还没有灵感。先写一句话就行，大纲和分镜以后想细化再补。
                </p>
              )}
              {library?.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    void (async () => {
                      // 切走之前先把这一条存了：persist 读的是 selectedIdRef，此时还是旧条目
                      if (dirty) await persist()
                      selectedIdRef.current = item.id
                      setSelectedId(item.id)
                      setConfirmDelete(false)
                    })()
                  }}
                  className={`mb-1 w-full rounded-md px-2.5 py-2 text-left transition-colors ${
                    item.id === selectedId
                      ? 'border border-primary bg-accent'
                      : 'border border-transparent hover:bg-accent/60'
                  }`}
                >
                  <span className="block truncate text-xs font-medium">{item.title}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                    {inspirationSummary(item)}
                    {item.projectLabels.length ? ` · 工程 ${item.projectLabels.length}` : ''}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            {!selected ? (
              <div className="flex flex-1 items-center justify-center px-6 text-center text-xs leading-relaxed text-muted-foreground">
                点左边「记一条」开始。一句话就能存，不用先想清楚怎么拍。
              </div>
            ) : (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="mr-auto text-xs text-muted-foreground">
                      编辑灵感 · 只有一句话是必填
                    </span>
                    {confirmDelete ? (
                      <span className="flex items-center gap-1.5">
                        <span className="text-[11px] text-destructive">确认删除？</span>
                        <button
                          type="button"
                          onClick={removeItem}
                          className="rounded border border-destructive px-2 py-0.5 text-[11px] text-destructive hover:bg-destructive/10"
                        >
                          删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="rounded border px-2 py-0.5 text-[11px] text-muted-foreground"
                        >
                          取消
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        title="删除这条灵感"
                        className="rounded border p-1 text-muted-foreground transition-colors hover:border-destructive hover:text-destructive"
                      >
                        <IconTrash size={13} stroke={1.8} />
                      </button>
                    )}
                  </div>

                  <label className="mb-1 block text-xs text-muted-foreground">一句话</label>
                  <input
                    className={`${fieldClass} mb-3 text-sm`}
                    value={selected.title}
                    onChange={(e) => patchItem({ title: e.target.value })}
                    placeholder="想做什么片子，一句话说清"
                  />

                  <div className="mb-3 rounded-md border px-2.5 py-2">
                    <div className="mb-2 flex items-center gap-2">
                      <span className="mr-auto text-xs text-muted-foreground">
                        标签（可选，带入指令框时预选新建工程）
                      </span>
                      {(selected.tags.format || selected.tags.styleSlug || selected.tags.size) && (
                        <button
                          type="button"
                          onClick={() => patchItem({ tags: emptyInspirationTags() })}
                          className="text-[11px] text-muted-foreground transition-colors hover:text-destructive"
                        >
                          清空
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="min-w-0 text-[11px] text-muted-foreground">
                        片型
                        <select
                          className={`${fieldClass} mt-1`}
                          value={selected.tags.format ?? ''}
                          onChange={(e) =>
                            patchTags({
                              format: (e.target.value || null) as InspirationTags['format']
                            })
                          }
                        >
                          <option value="">未定</option>
                          {FILM_FORMAT_LIST.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="min-w-0 text-[11px] text-muted-foreground">
                        画面风格
                        <select
                          className={`${fieldClass} mt-1`}
                          value={selected.tags.styleSlug ?? ''}
                          onChange={(e) => patchTags({ styleSlug: e.target.value || null })}
                        >
                          <option value="">未定</option>
                          {catalog?.categories.flatMap((c) =>
                            c.items.map((i) => (
                              <option key={i.slug} value={i.slug}>
                                {i.cn}
                              </option>
                            ))
                          )}
                          {selected.tags.styleSlug &&
                            !catalog?.categories.some((c) =>
                              c.items.some((i) => i.slug === selected.tags.styleSlug)
                            ) && (
                              <option value={selected.tags.styleSlug}>
                                {selected.tags.styleSlug}（库里已无此风格）
                              </option>
                            )}
                        </select>
                      </label>
                      <label className="min-w-0 text-[11px] text-muted-foreground">
                        画幅
                        <select
                          className={`${fieldClass} mt-1`}
                          value={selected.tags.size ?? ''}
                          onChange={(e) => patchTags({ size: e.target.value || null })}
                        >
                          <option value="">按片型推荐</option>
                          {FILM_SIZE_PRESETS.map((p) => (
                            <option key={p.size} value={p.size}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>

                  {/* 工程标签：用这条灵感建过工程才出现，纯展示，可删不可编 */}
                  <div className="mb-3 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-muted-foreground">建过的工程</span>
                    {selected.projectLabels.length === 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        还没有。带入指令框后真建了工程会自动记一个名字
                      </span>
                    )}
                    {selected.projectLabels.map((label) => (
                      <span
                        key={label.id}
                        className="flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-[11px]"
                      >
                        {label.name}
                        <button
                          type="button"
                          title="从这条灵感上摘掉这个工程名（不影响工程本身）"
                          onClick={() => removeProjectLabel(label.id)}
                          className="text-muted-foreground transition-colors hover:text-destructive"
                        >
                          <IconX size={10} stroke={2} />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="mb-1 flex items-center gap-1.5">
                    <span className="mr-auto text-xs text-muted-foreground">
                      大纲（可选，点按钮直接排版）
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleBlockType('li')}
                      title="当前这一段变成序号条目"
                      className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors hover:border-primary hover:text-primary ${
                        blocks[activeBlock]?.type === 'li'
                          ? 'border-primary text-primary'
                          : 'text-muted-foreground'
                      }`}
                    >
                      <IconListNumbers size={12} stroke={1.8} /> 序号
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleBlockType('h1')}
                      title="当前这一段变成大标题"
                      className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors hover:border-primary hover:text-primary ${
                        blocks[activeBlock]?.type === 'h1'
                          ? 'border-primary text-primary'
                          : 'text-muted-foreground'
                      }`}
                    >
                      <IconHeading size={12} stroke={1.8} /> 大
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleBlockType('h2')}
                      title="当前这一段变成小标题"
                      className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors hover:border-primary hover:text-primary ${
                        blocks[activeBlock]?.type === 'h2'
                          ? 'border-primary text-primary'
                          : 'text-muted-foreground'
                      }`}
                    >
                      <IconHeading size={10} stroke={1.8} /> 小
                    </button>
                    <button
                      type="button"
                      onClick={() => insertBlock('hr')}
                      title="在下面插一条分隔线"
                      className="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-primary"
                    >
                      <IconArrowsExchange size={12} stroke={1.8} /> 分隔线
                    </button>
                  </div>
                  <div className="mb-3 rounded-md border px-2.5 py-2">
                    <div className="space-y-1">
                      {blocks.map((b, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          {b.type === 'li' && (
                            <span className="mt-1 w-4 shrink-0 text-right text-[11px] text-muted-foreground">
                              {liNumbers[i]}.
                            </span>
                          )}
                          {b.type === 'hr' ? (
                            <div className="flex flex-1 items-center gap-1.5 py-1">
                              <hr className="flex-1 border-dashed" />
                              <button
                                type="button"
                                title="删掉这条分隔线"
                                onClick={() => {
                                  const next = blocks.filter((_, k) => k !== i)
                                  pendingFocus.current = null
                                  commitBlocks(next.length ? next : [{ type: 'p', text: '' }])
                                }}
                                className="text-muted-foreground transition-colors hover:text-destructive"
                              >
                                <IconX size={10} stroke={2} />
                              </button>
                            </div>
                          ) : (
                            <input
                              ref={(el) => {
                                blockRefs.current[i] = el
                              }}
                              className={`min-w-0 flex-1 border-0 bg-transparent px-0.5 py-0.5 outline-none placeholder:text-muted-foreground/70 ${blockInputClass[b.type]}`}
                              value={b.text}
                              onFocus={() => setActiveBlock(i)}
                              onChange={(e) => editBlockText(i, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  applyEdit(insertParagraphAfter(blocks, i))
                                  return
                                }
                                /* 光标顶在本段开头时退格：空段整段撤掉、有字并进上一段。
                                 * 没有这一半，「回车加出来的段」就退不回去了 */
                                if (
                                  e.key === 'Backspace' &&
                                  e.currentTarget.selectionStart === 0 &&
                                  e.currentTarget.selectionEnd === 0
                                ) {
                                  const edit = mergeBackward(blocks, i)
                                  if (edit) {
                                    e.preventDefault()
                                    applyEdit(edit)
                                  }
                                }
                              }}
                              placeholder={i === 0 ? '1. 开头怎么起 · 回车换行' : '接着写'}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      分镜表（可选，拖左侧把手调顺序）
                    </span>
                    <button
                      type="button"
                      onClick={() => patchItem({ shots: [...selected.shots, newShot()] })}
                      className="ml-auto flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-primary"
                    >
                      <IconPlus size={11} stroke={1.8} /> 加一镜
                    </button>
                  </div>
                  <div style={shotGrid} className="mb-1 px-0.5 text-[11px] text-muted-foreground">
                    <span />
                    <span>镜</span>
                    <span>画面</span>
                    <span>旁白或字幕</span>
                    <span className="text-right">秒（估）</span>
                    <span>备注</span>
                    <span />
                  </div>
                  {selected.shots.length === 0 && (
                    <p className="rounded-md border border-dashed px-2.5 py-3 text-center text-[11px] text-muted-foreground">
                      还没列分镜。也可以先不列，带入指令框让 AI 帮你拆。
                    </p>
                  )}
                  {selected.shots.map((s, i) => (
                    <div
                      key={s.id}
                      style={shotGrid}
                      draggable
                      onDragStart={(e) => {
                        setDragId(s.id)
                        e.dataTransfer.effectAllowed = 'move'
                        // Firefox 不设 data 就不给拖，随便塞一个能走的字符串
                        e.dataTransfer.setData('text/plain', s.id)
                      }}
                      onDragEnd={() => {
                        setDragId(null)
                        setOverId(null)
                      }}
                      onDragOver={(e) => {
                        if (!dragId || dragId === s.id) return
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (overId !== s.id) setOverId(s.id)
                      }}
                      onDragLeave={() => {
                        if (overId === s.id) setOverId(null)
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        if (dragId) reorderShots(dragId, s.id)
                        setDragId(null)
                        setOverId(null)
                      }}
                      className={`mb-1 rounded-md transition-colors ${
                        dragId === s.id
                          ? 'opacity-40'
                          : overId === s.id
                            ? 'bg-accent ring-1 ring-primary'
                            : ''
                      }`}
                    >
                      <span
                        title="按住拖动，调整这一镜的位置"
                        className="flex cursor-grab items-center justify-center text-muted-foreground active:cursor-grabbing"
                      >
                        <IconGripVertical size={13} stroke={1.6} />
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <input
                        className={fieldClass}
                        value={s.visual}
                        onChange={(e) => patchShot(s.id, { visual: e.target.value })}
                        placeholder="远景，空街"
                      />
                      <input
                        className={fieldClass}
                        value={s.vo}
                        onChange={(e) => patchShot(s.id, { vo: e.target.value })}
                        placeholder="白天不属于我"
                      />
                      <input
                        className={`${fieldClass} text-right`}
                        inputMode="numeric"
                        value={s.estSec === null ? '' : String(s.estSec)}
                        onChange={(e) => {
                          const raw = e.target.value.trim()
                          const n = raw === '' ? null : Number(raw)
                          patchShot(s.id, {
                            estSec: n === null || !Number.isFinite(n) || n < 0 ? null : n
                          })
                        }}
                        placeholder="4"
                      />
                      <input
                        className={fieldClass}
                        value={s.note}
                        onChange={(e) => patchShot(s.id, { note: e.target.value })}
                        placeholder="留白"
                      />
                      <button
                        type="button"
                        title="删掉这一镜"
                        onClick={() =>
                          patchItem({ shots: selected.shots.filter((x) => x.id !== s.id) })
                        }
                        className="rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <IconX size={12} stroke={1.8} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="shrink-0 border-t px-4 py-2.5">
                  {error && <p className="mb-1.5 text-[11px] text-destructive">{error}</p>}
                  {discardOpen && (
                    <div className="mb-2 flex items-center gap-2 rounded-md border border-destructive/60 px-2.5 py-1.5">
                      <span className="mr-auto text-[11px] text-destructive">
                        改动还没写入本机，关闭会丢失。
                      </span>
                      <button
                        type="button"
                        onClick={onClose}
                        className="rounded border border-destructive px-2 py-0.5 text-[11px] text-destructive hover:bg-destructive/10"
                      >
                        放弃改动并关闭
                      </button>
                      <button
                        type="button"
                        onClick={() => void persist().then((ok) => ok && onClose())}
                        className="rounded border px-2 py-0.5 text-[11px] text-muted-foreground"
                      >
                        重试保存
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {/* 没有「保存」按钮：编辑即改，700ms 防抖自动落盘，状态只在左边这一行说清楚。
                        真正需要手动的地方只有出错后的「重试保存」与「放弃改动并关闭」 */}
                    <span className="mr-auto text-[11px] text-muted-foreground">{saveLabel}</span>
                    <button
                      type="button"
                      onClick={copyForExternal}
                      disabled={saveState === 'saving' || externalBusy || !selected.title.trim()}
                      title="把这条灵感打包成任务卡（含工程目录、契约与通道规则）复制到剪贴板，粘给任意外部 AI 即可开工"
                      className="flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
                    >
                      <IconClipboard size={13} stroke={1.8} /> 复制给外部 AI
                    </button>
                    <button
                      type="button"
                      onClick={bring}
                      disabled={saveState === 'saving' || !selected.title.trim()}
                      title="把这条灵感交给鹿溪助手（它会建工程并把交接卡投进项目会话），同时预选标签对应的片型 / 风格 / 画幅"
                      className="btn-grad-primary flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                    >
                      <IconBulb size={13} stroke={1.8} /> 交给鹿溪助手
                    </button>
                  </div>
                </div>
              </>
            )}
          </main>

          {/* 对话栏已移除：灵感的事统一交给右下角鹿溪助手（它用灵感工具读写这条，并负责建工程交接） */}
        </div>
      </div>

      {/* 外部 AI 出口：任务卡已生成；剪贴板被挡时靠这里全选复制兜底 */}
      {externalCard && (
        <TaskCardModal
          card={externalCard}
          copied={externalCopied}
          onCopy={() => {
            void navigator.clipboard
              .writeText(externalCard.markdown)
              .then(() => setExternalCopied(true))
              .catch(() => setExternalCopied(false))
          }}
          onClose={() => {
            setExternalCard(null)
            setExternalCopied(false)
          }}
        />
      )}
    </div>
  )
}
