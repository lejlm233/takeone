/**
 * 首页（助手改造后）：左列三卡竖排——「工程列表」吃掉剩余高度（列表内滚）、
 * 「token plan 推荐卡」（占位）、「用户卡」（头像 + 用户名占位 + 设置图标入口）；右列
 * 「新建工程（含内置风格卡）」。窗口总高不变。
 *
 * 页面内不再有对话栏、指令框、预制卡与「复制任务卡」：对话统一交给右下角全局鹿溪助手，
 * 预制卡那套快捷指令随指令框一起退场；要交给外部 AI 的任务卡收进灵感库弹窗，跟着一条
 * 灵感一起带走（见 InspirationModal）。
 *
 * 工程入口只有「导入目录」（缺 project.json 时不再登记为工程）；工程路径登记表
 * （settings.projectPaths 的投影，只记路径，删除条目不动目录）；名称输入框只喂新工程目录名
 * （留空 = 按类型自动编号）。
 *
 * 回主页 = 退出当前工程：编辑器返回按钮二次确认后先打 POST /projects/close，主进程清掉
 * current 与工作区资源，所以这一页不会残留「当前：xxx（已定，不可改）」，
 * 用户回来就是准备新建工程或从列表切到另一个工程。
 *
 * 2026-11-06 流程断层修复：**首页自己新建工程不再自动跳编辑器**。建工程只是把片型定死，
 * 接下来必须留在这一页做 S0 讨论（主进程 handoff 要求 current 存在且已定 format），
 * 聊定点「同意实施」才进编辑器。App.tsx 的 3s 轮询只对**外部** AI / MCP 打开工程生效，
 * 本地新建由 onLocalCreateBegin/Done 抑制。想跳过讨论可以直接点「进入编辑器」。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconAlertTriangle,
  IconBulb,
  IconFolderOpen,
  IconEraser,
  IconFolderPlus,
  IconLogin,
  IconPhoto,
  IconSettings,
  IconTimeline,
  IconTrash
} from '@tabler/icons-react'
import { AvatarBubble } from '../components/AvatarBubble'
import { EmptyProjectsArt } from '../components/empty-art'
import { InspirationModal } from '../components/InspirationModal'
import { LoginModal } from '../components/LoginModal'
import { StylePicker } from '../components/StylePicker'
import { PromoCard } from '../components/PromoCard'
import { UpdateButton, UpdateModal } from '../components/UpdateNotice'
import { useUpdateCheck } from '../lib/update'
import { assistantFeed } from '../lib/assistant'
import { backendBase } from '../lib/backend'
import { projectsApi, skillsApi } from '../lib/projects'
import type { AccountState } from '../../../shared/account.ts'
import {
  defaultSizeForFormat,
  FILM_SIZE_PRESETS,
  filmSizeLabel,
  isFilmSize,
  type ProjectEntry,
  type ProjectStatus
} from '../../../shared/project-schema.ts'
import {
  FILM_FORMAT_IDS,
  FILM_FORMAT_LIST,
  formatSpecOf,
  type FilmFormatId
} from '../../../shared/film-format.ts'
import type { SkillCatalog } from '../../../shared/skill-catalog.ts'
import type { InspirationHomePreset } from '../../../shared/inspirations.ts'

/** 风格 slug → 库里的中文名（卡面与徽章共用一份读法，别在渲染处各写一遍查找） */
function styleNameOf(catalog: SkillCatalog, slug: string): string | null {
  for (const c of catalog.categories) {
    const hit = c.items.find((i) => i.slug === slug)
    if (hit) return hit.cn
  }
  return null
}

/**
 * 工程卡片缩略图：主进程 /projects/thumb 按「封面 → 成片抽帧 → 登记海报 → qa 拼图 → 最新预览小样抽帧」给图，
 * 拿不到（新工程一步都没渲过 / 目录缺失）才降级成占位图标。404 会触发 onError，不重试。
 *
 * `stamp` 是主进程算的卡面指纹（/projects/status 的 thumb）：封面、成片、qa 拼图都是**原地覆盖**，
 * URL 不变浏览器就不会重新取图，首页会一直停在打开那一刻的卡面。拼进 `?v=` 才跟得上。
 *
 * 竖屏（9:16、1:1、4:5）封面在 16:9 的卡框里 object-cover 会把主体裁掉大半，
 * 所以非宽幅的图改成「完整居中 + 两侧高斯模糊铺底」（信息流平台的通行做法）；
 * 16:9 与更宽的图仍走原来的铺满裁切，老工程的卡面一个像素都不变。
 */
function ProjectThumb({ dir, stamp }: { dir: string; stamp?: string | null }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  /** 加载完才知道真比例：非宽幅 = 竖屏/方形，需要模糊底 + 完整居中 */
  const [tall, setTall] = useState(false)
  const src = `${backendBase()}/projects/thumb?dir=${encodeURIComponent(dir)}${
    stamp ? `&v=${stamp}` : ''
  }`
  if (failed)
    return (
      <span
        title="还没有画面：出过片或渲过一小段后，这里会显示缩略图"
        className="flex aspect-video w-28 shrink-0 items-center justify-center rounded border border-dashed text-muted-foreground"
      >
        <IconPhoto size={18} stroke={1.5} />
      </span>
    )
  return (
    <span className="relative flex aspect-video w-28 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted/40">
      {tall && (
        <img
          src={src}
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-[8px]"
        />
      )}
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        onLoad={(e) => {
          // 阈值 0.8（w/h < 1.25）：1:1 与竖屏都算「非宽幅」，4:3 及以上仍铺满裁切
          const el = e.currentTarget
          setTall(el.naturalHeight > el.naturalWidth * 0.8)
        }}
        className={`relative h-full w-full ${tall ? 'object-contain' : 'object-cover'}`}
      />
    </span>
  )
}

/**
 * 首页（M10 重排 → 2026-11-06 三列）：建/开工程与给 AI 的第一句话都在这一页；
 * 一切结构编辑留给编辑器 + AI。
 */
export function HomePage({
  onEnterEditor,
  onSettings,
  onLocalCreateBegin,
  onLocalCreateDone,
  inspirationSignal
}: {
  onEnterEditor: () => void
  onSettings: () => void
  /** 本地新建工程：发起前开抑制窗口，落定后按真实 dir 收口（见 App.tsx 的 3s 轮询） */
  onLocalCreateBegin: () => void
  onLocalCreateDone: (dir: string | null) => void
  /** 鹿溪助手要求打开灵感库时递增（助手跨页面指挥） */
  inspirationSignal: number
}): React.JSX.Element {
  const [status, setStatus] = useState<ProjectStatus | null>(null)
  /** 账号登录态：进页拉一次（token 在主进程，这里只有展示字段）；登录弹窗回填；
   * 主进程广播 account:changed（设置页登出/换号等）时整体替换，两页不各自为政 */
  const [account, setAccount] = useState<AccountState | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  useEffect(() => {
    projectsApi
      .accountState()
      .then((r) => setAccount(r.state))
      .catch(() => {
        // 账号位拉不到就维持未知态，不拦首页
      })
    return window.api?.onAccountChanged((state) => setAccount(state as AccountState))
  }, [])
  /** 工程文件名称：新建工程时当目录名；留空按类型自动编号 */
  const [nameInput, setNameInput] = useState('')
  /** 新建工程要选的创作类型：没选就不给建——片型是工程属性，不留给 AI 临场决定 */
  const [format, setFormat] = useState<FilmFormatId | null>(null)
  /**
   * 画面比例：null = 按片型推荐（feed/vlog 竖屏，其余横屏），点过卡片才是用户显式选的档。
   * 与片型一样是工程属性，建工程时写进 project.json.size，之后锁定。
   */
  const [filmSize, setFilmSize] = useState<string | null>(null)
  /**
   * 风格：从内置风格卡挑，存进工程的是**引用**（slug）不是副本。
   * 可以不定（null）——「还没定」是合法状态，不许拿缺省风格顶上（PLAN-SKILL-BASE.md §5.1 规矩 3）。
   */
  const [styleSlug, setStyleSlug] = useState<string | null>(null)
  /** 每次从灵感库带入都递增：连着带入同一个 slug 也要重新跳分类、重新滚到那张卡 */
  const [styleRevealKey, setStyleRevealKey] = useState(0)
  /** 风格目录（库现状 + 分类卡）；null = 还没拉到，选择器先不占版面 */
  const [catalog, setCatalog] = useState<SkillCatalog | null>(null)
  /** 风格目录拉取失败（与主错误分开：库读不到不该挡住建工程与提需求） */
  const [styleError, setStyleError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** 进主页就静默查一次版本；有新版本才在设置按钮左边露图标（网络失败不打扰） */
  const update = useUpdateCheck()
  /** 灵感库：全局清单弹窗，工程标签只是展示（用这条灵感建过工程才追加） */
  const [inspirationOpen, setInspirationOpen] = useState(false)
  /**
   * 鹿溪助手打开灵感库：助手在任意页面都能把这条弹窗叫起来。
   * 信号比「见过的那次」新就展开——纯派生，不在 effect 里补 setState（会多一帧闪）。
   */
  const [seenSignal, setSeenSignal] = useState(inspirationSignal)
  const openInspiration = inspirationOpen || inspirationSignal !== seenSignal
  const closeInspiration = (): void => {
    setInspirationOpen(false)
    setSeenSignal(inspirationSignal)
  }
  /**
   * 刚从灵感库带进来、还没落过工程的灵感 id。
   * 建工程成功后按条回写一个工程名标签（纯展示），回写失败不挡建工程；建成后即清空，
   * 免得用户之后手动建的工程也被算到这条灵感头上。
   */
  const pendingInspirationRef = useRef<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setStatus(await projectsApi.status())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时拉本地回环 API：setState 全在 await 之后
    void refresh()
  }, [refresh])

  // 周期刷新：工程缩略图/交付物是服务端按 mtime 实时读盘的，主页不轮询就停在挂载那帧——
  // 外部 AI 出片后主页看不到成片更新（2026-11-08 实战教训）。
  useEffect(() => {
    const t = setInterval(() => void refresh(), 5000)
    return () => clearInterval(t)
  }, [refresh])

  /** 风格目录只在挂载时拉一次：内置文本本会话内不会变，拉取失败也不挡建工程 */
  useEffect(() => {
    let alive = true
    skillsApi
      .catalog()
      .then((c) => {
        if (!alive) return
        setCatalog(c)
        setStyleError('')
      })
      .catch((e: unknown) => {
        if (alive) setStyleError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      alive = false
    }
  }, [])

  const run = useCallback(async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [])

  const openProject = (dir: string): Promise<void> =>
    run(async () => {
      await projectsApi.open(dir)
      await refresh()
      onEnterEditor()
    })

  /** 主动退出当前工程：与编辑器「回首页」同一个释放动作，留在这一页重新选片型 / 切工程 */
  const exitProject = (): Promise<void> =>
    run(async () => {
      await projectsApi.close()
      await refresh()
    })

  /** 删除确认框：目标工程 + 是否连目录一起删（勾选才删盘上文件） */
  const [deleteTarget, setDeleteTarget] = useState<ProjectEntry | null>(null)
  const [deleteWithDir, setDeleteWithDir] = useState(false)
  const confirmDelete = (): Promise<void> =>
    run(async () => {
      if (!deleteTarget) return
      const r = await projectsApi.deleteProject(deleteTarget.dir, deleteWithDir)
      setDeleteTarget(null)
      setDeleteWithDir(false)
      await refresh()
      // 部分成功：工程已从列表摘除，只剩被系统占用的目录壳（延迟补删接着清）。提示但不回滚。
      if (r.deleteWarning) setError(r.deleteWarning)
    })

  /** 创建时间：ISO 串 → `YYYY-MM-DD HH:mm`（精确到分）；读不到就不显示这一栏 */
  const fmtDate = (iso: string | null): string => {
    if (!iso) return ''
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const p = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  /**
   * 新建工程 = 把片型落到盘上。这是本次流程改造的关键一步：
   * 过去工程是在「同意实施」那一刻由 handoff 顺手建的，类型全凭 AI 在对话里定，
   * 于是每支片都长成同一套；现在目录一落地片型就定了，AI 只能在这个口径内工作。
   */
  const createProject = (): Promise<void> =>
    run(async () => {
      if (!format) throw new Error('先选一个创作类型，再建工程')
      // 发起前就开抑制窗口：3s 轮询可能在 HTTP 往返中间先看到 current 变化，
      // 那样会把刚建好的工程直接带进编辑器，S0 讨论这一步就没了。
      onLocalCreateBegin()
      let dir: string | null = null
      try {
        const st = await projectsApi.create(
          nameInput.trim(),
          format,
          styleSlug ? { slug: styleSlug } : undefined,
          // 没点比例卡就落片型推荐档：project.json.size 永远明确，内外 AI 都读得到
          filmSize ?? defaultSizeForFormat(format)
        )
        dir = st.current?.dir ?? null
        // 这条是刚从灵感库带进来的：给那条灵感追加一个工程名标签（只记名字与时间，纯展示）。
        // 回写是本地 HTTP、不挡建工程也不弹错——它只是清单上的一行字；成败都不影响片子。
        const fromInspiration = pendingInspirationRef.current
        pendingInspirationRef.current = null
        if (fromInspiration && st.current?.name)
          void projectsApi
            .writeInspiration({
              action: 'addProjectLabel',
              id: fromInspiration,
              name: st.current.name
            })
            .catch(() => undefined)
      } finally {
        onLocalCreateDone(dir)
      }
      await refresh()
      setNameInput('')
      setFormat(null)
      setStyleSlug(null)
      setFilmSize(null)
    })

  const pickAndOpen = (): Promise<void> =>
    run(async () => {
      const dir = await window.api?.selectDirectory?.()
      if (dir) {
        await projectsApi.open(dir)
        await refresh()
        onEnterEditor()
      }
    })

  /** 当前工程片型：建工程时必填，所以有工程就一定有片型 */
  const currentFormat = status?.current?.format ?? null
  /** 首页本地新建的工程留在这里；退出工程后变 null */
  const currentDir = status?.current?.dir ?? null

  /**
   * 灵感库出口：内容交给全局鹿溪助手（首页不再有对话栏），名称框为空才预填。
   * 标签反向下发：把片型 / 风格 / 画幅预设成首页三个选择，但只是预选、用户仍可改；
   * 画幅依旧是建工程那一刻才写进 project.json 并锁定，这里不建工程、不替用户定死。
   * 记下 id：真把这支片建起来之后，回这条灵感追加一个工程名标签。
   */
  const bringInspiration = (
    goal: string,
    title: string,
    preset: InspirationHomePreset,
    id: string
  ): void => {
    pendingInspirationRef.current = id
    if (!nameInput.trim()) setNameInput(title.slice(0, 40))
    if (preset.format && FILM_FORMAT_IDS.includes(preset.format)) {
      setFormat(preset.format)
    }
    // 风格目录还没拉到时信任已存的值；拉到了就校验 slug 还在库里，别把失效引用塞进选择器
    if (
      preset.styleSlug &&
      (!catalog || catalog.categories.some((c) => c.items.some((i) => i.slug === preset.styleSlug)))
    ) {
      setStyleSlug(preset.styleSlug)
      // 让风格卡自动跳到该 slug 所属分类并滚到那张卡，不再要用户自己翻「信息与发布」
      setStyleRevealKey((k) => k + 1)
    }
    // 非法画幅会被 POST /projects 拒 400，这里先挡掉
    if (preset.size && isFilmSize(preset.size)) setFilmSize(preset.size)
    closeInspiration()
    // 首页没有对话栏了：把这条灵感的诉求直接交给全局鹿溪助手，由它建工程并交接
    void assistantFeed.run(goal).catch(() => undefined)
  }

  return (
    <div className="fade-in mx-auto flex h-full w-full max-w-[1600px] flex-col gap-3 overflow-hidden px-6 py-4">
      {error && (
        <div className="flex shrink-0 items-start gap-2 rounded-lg border border-destructive bg-card px-3 py-2 text-xs text-destructive">
          <IconAlertTriangle size={16} className="mt-0.5 shrink-0" stroke={1.8} />
          <span className="min-w-0 flex-1 break-all">{error}</span>
        </div>
      )}

      {/* 两列：左 工程列表 | 右 新建工程。对话统一交给全局鹿溪助手（右下角） */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-12">
        {/* 左列三卡竖排：工程列表（吃掉剩余高度，列表内滚）| token plan 推荐卡（占位）| 用户卡 */}
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-3" data-testid="home-project-list">
          <section className="flex min-h-0 flex-1 flex-col gap-2 rounded-lg card-glass p-3">
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <h2 className="mr-auto flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                <IconTimeline size={15} stroke={1.8} /> 工程列表
              </h2>
              {typeof window.api?.selectDirectory === 'function' && (
                <button
                  type="button"
                  onClick={() => void pickAndOpen()}
                  disabled={busy}
                  title="打开一个已有工程目录（目录里必须有 project.json）"
                  className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-50"
                >
                  <IconFolderOpen size={13} stroke={1.8} /> 导入目录
                </button>
              )}
            </div>
            {(!status || status.projects.length === 0) && (
              <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                <EmptyProjectsArt className="mx-auto mb-2 h-12 w-auto text-primary/50" />
                <span className="font-display mb-1 block text-lg tracking-wide opacity-70">
                  NO PROJECTS
                </span>
                还没有登记过工程——点「导入目录」（选中或新建一个文件夹即可）
              </p>
            )}
            <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
              {status?.projects.map((p) => {
                const isCurrent = status.current?.dir === p.dir
                /** 整卡可点 = 打开工程；目录缺失/非工程点了也白点，直接不给手型 */
                const openable = p.exists && p.isProject && !busy
                return (
                  <li
                    key={p.dir}
                    role={openable ? 'button' : undefined}
                    tabIndex={openable ? 0 : undefined}
                    onClick={openable ? () => void openProject(p.dir) : undefined}
                    onKeyDown={
                      openable
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              void openProject(p.dir)
                            }
                          }
                        : undefined
                    }
                    className={`flex flex-col gap-1.5 rounded-md border bg-background p-2 text-xs transition-colors ${
                      isCurrent ? 'selected-ring' : ''
                    } ${
                      openable
                        ? 'cursor-pointer hover:border-primary hover:bg-accent/30'
                        : 'opacity-80'
                    }`}
                    title={openable ? `打开「${p.name}」` : undefined}
                  >
                    <div className="flex gap-2">
                      {/* 缩略图：固定 16:9 比例框；宽幅铺满裁切，竖屏/方形完整居中 + 模糊底撑满两侧 */}
                      {p.exists && p.isProject ? (
                        <ProjectThumb dir={p.dir} stamp={p.thumb} />
                      ) : (
                        <span className="flex aspect-video w-28 shrink-0 items-center justify-center rounded border border-dashed text-muted-foreground">
                          <IconAlertTriangle size={18} stroke={1.5} />
                        </span>
                      )}
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex min-w-0 items-center gap-1">
                          <b className="truncate font-medium">{p.name}</b>
                          {isCurrent && <span className="shrink-0 text-primary">（当前）</span>}
                        </span>
                        {p.exists && !p.isProject ? (
                          <span className="text-muted-foreground">不是工程（缺 project.json）</span>
                        ) : (
                          <>
                            <span className="w-fit rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              {p.format ? (formatSpecOf(p.format)?.label ?? p.format) : '—'}
                            </span>
                            <span
                              className="w-fit rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground"
                              title="工程创建时间（project.json 的 createdAt）"
                            >
                              {fmtDate(p.createdAt) || '时间未知'}
                            </span>
                          </>
                        )}
                        {!p.exists && (
                          <span className="flex items-center gap-1 text-destructive">
                            <IconAlertTriangle size={12} stroke={1.8} /> 目录缺失
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground"
                        title={p.dir}
                      >
                        {p.dir}
                      </span>
                      <button
                        type="button"
                        aria-label={`删除 ${p.name}`}
                        title="删除工程：默认只从列表移除；确认框里勾选可连目录一起删"
                        onClick={(e) => {
                          e.stopPropagation()
                          setDeleteWithDir(false)
                          setDeleteTarget(p)
                        }}
                        disabled={busy}
                        className="shrink-0 rounded border p-1 text-muted-foreground transition-colors hover:border-destructive hover:text-destructive disabled:opacity-40"
                      >
                        <IconTrash size={13} stroke={1.8} />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>

          {/* 推荐入口（原 token plan 位）：云端激活制——默认拉内置 listPromoLinks 云端源
              （双域回落），返回契约内容才出现；设置页配了 promoSourceUrl 则以它为唯一源。
              没配且拉不到 = 整卡不渲染，左列就是「工程列表 + 用户卡」两卡 */}
          <PromoCard />

          {/* 用户卡：登录态（支付宝扫码/邮箱两路径）——未登录给「登录」入口，登录后显示头像昵称；
              登出 / 绑邮箱 / 改密码在设置页「账号」里。头像编号/URL 两种形态由 AvatarBubble 统一消化 */}
          <section
            className="flex shrink-0 items-center gap-2.5 rounded-lg card-glass p-3"
            data-testid="home-user-card"
          >
            <AvatarBubble avatar={account?.loggedIn ? account.avatar : undefined} />
            <span
              className="min-w-0 flex-1 truncate text-sm font-medium"
              title={account?.loggedIn ? account.nickname : '登录后同步云端账号'}
            >
              {account?.loggedIn ? account.nickname : '未登录'}
            </span>
            {!account?.loggedIn && (
              <button
                type="button"
                onClick={() => setLoginOpen(true)}
                aria-label="登录"
                title="登录"
                className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
              >
                <IconLogin size={17} stroke={1.7} />
              </button>
            )}
            {update.state?.hasUpdate && <UpdateButton onClick={() => update.setOpen(true)} />}
            <button
              type="button"
              onClick={onSettings}
              aria-label="设置"
              title="设置"
              className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
            >
              <IconSettings size={17} stroke={1.7} />
            </button>
          </section>
        </div>

        {/* 登录弹窗：支付宝扫码 + 邮箱两条路径 */}
        {loginOpen && (
          <LoginModal
            onClose={() => setLoginOpen(false)}
            onLoggedIn={(state) => setAccount(state)}
          />
        )}

        {/* 右列：新建工程（含片型 / 画幅 / 风格卡），吃掉整列高度 */}
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-9" data-testid="home-center">
          <section
            className="flex min-h-0 flex-1 flex-col gap-2 rounded-lg card-glass p-3"
            data-testid="home-create"
          >
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <h2 className="mr-auto text-sm font-medium text-muted-foreground">新建工程</h2>
              {currentFormat && (
                <span className="rounded border border-primary px-2 py-0.5 text-[11px] text-primary">
                  当前：{formatSpecOf(currentFormat)?.label ?? currentFormat}
                </span>
              )}
              {status?.current?.style && 'slug' in status.current.style && (
                <span className="rounded border px-2 py-0.5 text-[11px] text-muted-foreground">
                  风格：
                  {catalog
                    ? (styleNameOf(catalog, status.current.style.slug) ?? status.current.style.slug)
                    : status.current.style.slug}
                </span>
              )}
              {currentDir && (
                <>
                  <button
                    type="button"
                    onClick={() => void openProject(currentDir)}
                    disabled={busy}
                    title="跳过讨论，直接打开这个工程进编辑器"
                    className="flex items-center gap-1 rounded-md border border-primary px-2 py-0.5 text-[11px] text-primary transition-colors hover:bg-accent disabled:opacity-50"
                  >
                    进入编辑器
                  </button>
                  <button
                    type="button"
                    onClick={() => void exitProject()}
                    disabled={busy}
                    title="释放当前工程（不删文件），重新选片型或切到别的工程"
                    className="rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-destructive hover:text-destructive disabled:opacity-50"
                  >
                    退出工程
                  </button>
                </>
              )}
              <button
                type="button"
                data-testid="home-inspiration-open"
                onClick={() => setInspirationOpen(true)}
                title="灵感库：先记下还没想好怎么做的点子，挑一条交给鹿溪助手建工程"
                className="inspiration-cta flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
              >
                <IconBulb size={14} stroke={2} />
                <span>灵感库</span>
                <span className="inspiration-cta-spark" aria-hidden="true" />
              </button>
            </div>
            {/* 片型是工程的属性，不是对话里可商量的方向：选定才建目录，建完没有改的入口 */}
            <div className="hero-head shrink-0 text-[11px] text-muted-foreground">
              <span className="font-display hero-no">01</span>
              <span className="font-medium text-foreground">选片型</span>
            </div>
            <div className="flex shrink-0 flex-wrap gap-1.5">
              {FILM_FORMAT_LIST.map((f) => {
                const active = format === f.id
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setFormat(f.id)
                    }}
                    title={f.detail}
                    aria-pressed={active}
                    className={`pick-card flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs ${
                      active
                        ? 'selected-ring bg-accent font-medium text-accent-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span className="text-[13px]">{f.glyph}</span>
                    {f.label}
                  </button>
                )
              })}
            </div>
            {/*
              画面比例是第三个工程属性：与片型一样建工程时定死，预览的 ?film=W,H 与出片
              --size 都跟着它。没显式点卡就落片型推荐档，不让比例悬空——内外 AI 读
              get_status / 任务卡时永远拿得到确定的 W/H，不会各自默认成 16:9。
            */}
            <div className="shrink-0">
              <div className="hero-head flex-wrap text-[11px] text-muted-foreground">
                <span className="font-display hero-no">02</span>
                <span
                  className="font-medium text-foreground"
                  title="可选：不选就按创作类型自动推荐（feed / vlog 竖屏 9:16，其余横屏 16:9）；建工程时定死，换比例需复制为新工程"
                >
                  定画幅（可选）
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                {FILM_SIZE_PRESETS.map((p) => {
                  const active = filmSize === p.size
                  const [pw, ph] = p.size.split('x').map(Number)
                  const glyphW = Math.min(
                    18,
                    Math.max(7, Math.round(((pw || 16) / (ph || 9)) * 11))
                  )
                  return (
                    <button
                      key={p.size}
                      type="button"
                      onClick={() => setFilmSize(p.size)}
                      aria-pressed={active}
                      title={`${p.label} · ${p.size}｜${p.hint}`}
                      data-testid={`home-size-${p.ratio.replace(':', '-')}`}
                      className={`pick-card flex min-w-0 items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] ${
                        active
                          ? 'selected-ring bg-accent text-accent-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {/* 比例形状示意：横竖方一眼分得清，纯 CSS 不引资源 */}
                      <span
                        aria-hidden
                        className="shrink-0 rounded-[1px] border border-current"
                        style={{ width: glyphW, height: 11 }}
                      />
                      <span className="min-w-0">
                        <span className="font-display">{p.ratio}</span>
                        <span className="font-display ml-1 text-[10px] opacity-70">{p.size}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {!filmSize && format && (
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  未选择 · 按创作类型推荐：{filmSizeLabel(defaultSizeForFormat(format))}
                </p>
              )}
            </div>
            {/*
              风格是第二格：用途决定叙事骨架，风格决定画面语法（内置海量风格卡）。
              可以跳过——「还没定」是合法状态，跳过的工程由 AI 在讨论里提议、用户点头后落 style。
              这一块吃掉中列剩余高度，卡列表多列网格、其余风格上下滚动查看。
            */}
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 rounded-md border border-dashed p-2">
              <div className="hero-head shrink-0 text-[11px] text-muted-foreground">
                <span className="font-display hero-no">03</span>
                <span className="font-medium text-foreground">挑风格（可选）</span>
                {styleSlug && (
                  <button
                    type="button"
                    onClick={() => setStyleSlug(null)}
                    className="ml-auto flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:border-primary"
                    title="清成「还没定」"
                  >
                    <IconEraser size={12} />
                    清空
                  </button>
                )}
              </div>
              {styleError && (
                <p className="shrink-0 text-[11px] text-destructive">
                  风格目录拉取失败：{styleError}（不影响建工程与提需求）
                </p>
              )}
              {catalog && (
                <div className="min-h-0 flex-1">
                  <StylePicker
                    fill
                    catalog={catalog}
                    slug={styleSlug}
                    onPick={setStyleSlug}
                    revealKey={styleRevealKey}
                  />
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <input
                className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                placeholder="请输入工程名称"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
              />
              <button
                type="button"
                onClick={() => void createProject()}
                disabled={busy || !format || Boolean(currentDir)}
                title={
                  currentDir
                    ? '已有工程：点上方「进入编辑器」让项目会话接着干；要重选片型先「退出工程」'
                    : format
                      ? '按选中的类型建目录，建好后交给右下角鹿溪助手接着谈'
                      : '先选一个创作类型'
                }
                className="btn-grad-primary flex shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium disabled:opacity-40"
              >
                <IconFolderPlus size={15} stroke={1.8} />
                新建工程
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* 灵感库：全局清单，挑一条交给鹿溪助手去建工程，不在弹窗里锁画幅 */}
      {openInspiration && (
        <InspirationModal onClose={closeInspiration} onBring={bringInspiration} />
      )}
      {/* 检查更新：进主页静默查，有新版本设置按钮旁才出现入口 */}
      <UpdateModal
        state={update.state}
        open={update.open}
        onClose={() => update.setOpen(false)}
        onRefresh={() => void update.check(true)}
        checking={update.checking}
      />

      {/* 删除工程二次确认：默认只摘列表条目；勾选才连盘上目录一起删（不可恢复） */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!busy) setDeleteTarget(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-project-title"
            data-testid="delete-project-dialog"
            className="w-full max-w-sm rounded-lg border bg-card p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-project-title" className="text-base font-semibold">
              删除工程「{deleteTarget.name}」？
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              不勾选下面的选项：只把这个工程从列表里移除，目录与工程文件原样保留，
              随时可以重新导入。工程文件不会删除。
            </p>
            <p
              className="mt-2 truncate rounded-md border bg-background px-2 py-1.5 text-xs"
              title={deleteTarget.dir}
            >
              {deleteTarget.dir}
            </p>
            <label
              className="mt-3 flex cursor-pointer items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs leading-relaxed"
              data-testid="delete-with-directory-row"
            >
              <input
                type="checkbox"
                checked={deleteWithDir}
                onChange={(e) => setDeleteWithDir(e.target.checked)}
                className="mt-0.5 accent-destructive"
                data-testid="delete-with-directory"
              />
              <span>
                <b className="font-medium text-destructive">同时删除工程目录</b>
                （含成片、素材、技能工程全部文件，<b>不可恢复</b>——请确认已不需要这支片）
              </span>
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                data-testid="delete-project-cancel"
                className="rounded-md border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmDelete()}
                data-testid="delete-project-confirm"
                className={`rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
                  deleteWithDir
                    ? 'bg-destructive text-white hover:bg-destructive/90'
                    : 'border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'
                }`}
              >
                {busy ? '删除中…' : deleteWithDir ? '删除工程与目录' : '从列表移除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
