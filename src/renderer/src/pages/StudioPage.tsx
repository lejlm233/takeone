/**
 * 工作台（2026-11-05 三列改版）：上半排三列——左「资源区 + 检查器」上下叠、中「预览区」独占整排高度、
 * 右「会话区」（流式对话列表常驻 + 指令框）；下半排是全宽一行只读时间轴。
 * 窗口总高不变：底部那块独立指令框整块去掉，腾出来的高度回到上半排。
 *
 * 与重构前的差别都是基底换 skills 之后必须的「细微改动」：
 * 1. 监视器不再用 @remotion/player 实时合成，改自绘预览播技能出的成片 `/studio/file?kind=mp4`，画面整块可拖成帧卡；
 * 2. 时间轴区间不再来自 doc/solver，改由 `GET /studio/outline` 静态解析技能工程 `timeline.js` 得到；
 * 3. 会话列表由可收起浮层改为右列常驻内嵌（`AgentDialog inline`），输入与过程在同一栏。
 *
 * 产品定位：这页是**人和 AI 沟通的地方**。出片、长片、验收、导出这些能力全在后端与 AI 工具通道里，
 * 由内部 AI 或外部 MCP 驱动，不摆成按钮给用户看。人只需要看得懂画面、点得中条块、说得出想改什么。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowUpRight,
  IconBlur,
  IconCopy,
  IconFolderOpen,
  IconMovie,
  IconNotebook,
  IconRobot,
  IconSettings
} from '@tabler/icons-react'
import { AgentComposeActions } from '../components/AgentComposeActions'
import { AgentDialog } from '../components/AgentDialog'
import { CommandInput } from '../components/CommandInput'
import { AmbientBackdrop, type AmbientHandle } from '../editor/AmbientBackdrop'
import { JournalModal } from '../editor/JournalModal'
import { Inspector } from '../editor/Inspector'
import { Monitor, type CoverMark, type FrameDrag, type MonitorApi } from '../editor/Monitor'
import { ResourcePanel } from '../editor/ResourcePanel'
import { GateCard } from '../editor/GateCard'
import { Timeline, type TimelineSelection } from '../editor/Timeline'
import { agentFeed, composerMode, useAgentView } from '../lib/agent'
import { reportUi } from '../lib/ui-context'
import { AMBIENT_FPS_FULL, AMBIENT_FPS_REDUCED } from '../theme/themes'
import { useTheme } from '../theme/ThemeProvider'
import { backendBase } from '../lib/backend'
import { projectsApi, unconsumedBy } from '../lib/projects'
import { fetchStudioOutline, fetchStudioStage, fetchStudioStatus } from '../lib/studio'
import type { DeliverableStamps } from '../../../shared/skill-protocol.ts'
import type { StudioOutline } from '../../../shared/studio-outline.ts'
import type { StudioStageSnapshot } from '../../../shared/studio-stage.ts'
import { emptyOutline } from '../../../shared/studio-outline.ts'
import { focusSchema, type FocusSnapshot, type FocusSource } from '../../../shared/focus.ts'
import {
  FILM_SIZE_PRESETS,
  SIZE_LANDSCAPE,
  SIZE_PORTRAIT,
  effectiveSize,
  filmSizeLabel,
  filmSizePresetOf,
  isPortraitSize,
  previewDirectorStage,
  previewStageSize
} from '../../../shared/project-schema.ts'
import type { JournalEntry } from '../../../shared/journal-schema.ts'
import {
  addRef,
  draftIsEmpty,
  emptyDraft,
  serializeDraft,
  type CommandDraft,
  type CommandRef
} from '../../../shared/command-draft.ts'
import type { MediaRecord, ProjectStatus } from '../../../shared/project-schema.ts'

/** 片型人话（与 film-format.ts 的 5 型单源，这里只做展示映射） */
const FORMAT_LABEL: Record<string, string> = {
  explainer: '知识科普',
  textbook: '教材动画',
  promo: '产品宣传',
  feed: '营销号',
  vlog: '实拍剪辑'
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.0s'
  return sec >= 60
    ? `${Math.floor(sec / 60)}:${(sec % 60).toFixed(0).padStart(2, '0')}`
    : `${sec.toFixed(1)}s`
}

export function StudioPage({
  onHome,
  onSettings,
  active = true
}: {
  onHome: () => void
  onSettings: () => void
  /** 设置页盖在上面时编辑器仍挂载（播放头 / iframe 不重建），只是不接全局快捷键 */
  active?: boolean
}): React.JSX.Element {
  /** 减少动态效果（设置页开关）：开着时背景跟随降到 15Hz，省一半抓帧与 JPEG 编码 */
  const { reduceMotion } = useTheme()
  const [status, setStatus] = useState<ProjectStatus | null>(null)
  const [media, setMedia] = useState<MediaRecord[]>([])
  const [audio, setAudio] = useState<MediaRecord[]>([])
  const [outline, setOutline] = useState<StudioOutline>(emptyOutline(null))
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<CommandDraft>(emptyDraft)
  const agentView = useAgentView()
  const [journalOpen, setJournalOpen] = useState(false)
  const [journalEpoch, setJournalEpoch] = useState(0)
  /** 回首页 = 退出当前工程：先二次确认，确认后才真释放 current、工作区与在跑的出片 */
  const [exitOpen, setExitOpen] = useState(false)
  const [exiting, setExiting] = useState(false)
  const [agentEdits, setAgentEdits] = useState<JournalEntry[]>([])
  /** 时间轴 / 检查器 / 拖帧的共享状态 */
  const [nowSec, setNowSec] = useState(0)
  /** 播放头的实时值走 ref（桥 ~50Hz 推帧，rAF 直写 DOM）；state 只留 10Hz 给文字显示——
   *  50Hz setState 会让 136 条节拍线 + 56 个音效点的时间轴跟着全量重渲染，播放必掉帧。 */
  const nowRef = useRef(0)
  /** 焦点调度的间接引用：seekTo 定义在焦点逻辑之前，靠 ref 绕开声明顺序，不必挪动大段代码 */
  const focusScheduleRef = useRef<((source: FocusSource, sec?: number) => void) | null>(null)
  /** 节流时钟也走 ref：闭包变量在渲染完成后被改写会被 react-hooks/immutability 拦下 */
  const lastPushRef = useRef(0)
  const pushNow = useCallback((t: number): void => {
    nowRef.current = t
    const n = performance.now()
    if (n - lastPushRef.current >= 100) {
      lastPushRef.current = n
      setNowSec(t)
    }
  }, [])
  const [videoDuration, setVideoDuration] = useState<number | null>(null)
  /** 成片指纹：出片原地覆盖 final.mp4 后靠它换 ?v=，不必退出工程重进 */
  const [stamps, setStamps] = useState<DeliverableStamps>({ mp4: null, poster: null, cover: null })
  /** 封面标记：监视器上抛，与封面抓帧一起上报焦点（AI 靠序号在标注图上认元素） */
  const [coverMarks, setCoverMarks] = useState<CoverMark[]>([])
  /**
   * 标记的 ref 镜像：`publishNow` 是 useCallback，直接依赖 coverMarks 会让它每次都重建、
   * 连带把焦点调度链全冲掉（React Compiler 也会判成不稳定的依赖）。
   */
  const coverMarksRef = useRef<CoverMark[]>([])
  /** 打板庆祝代数：只在「本工程新出片」时 +1（首次载入 / 换工程不算），Monitor 拿它放一次动效 */
  const [celebrateKey, setCelebrateKey] = useState(0)
  const polledDir = useRef<string | null>(null)
  const polledMp4 = useRef<string | null>(null)
  /** 背景跟随画面：整页背景 = 当前帧铺满（偏好持久化）。帧走画布直写，不进 state —— 见 AmbientBackdrop */
  const [bgFollow, setBgFollow] = useState(() => {
    try {
      return window.localStorage.getItem('takeone.bgFollow') === '1'
    } catch {
      return false
    }
  })
  const ambientSink = useRef<AmbientHandle | null>(null)
  /** 技能工程是否已生成（预览页要它）＋预览重载代数（AI 每写一次源码就换 URL） */
  const [scaffolded, setScaffolded] = useState(false)
  const [previewEpoch, setPreviewEpoch] = useState(0)
  /** 封面页自己的重载纪元：与 previewEpoch 分开，改封面不该把片子预览也重跑一遍 */
  const [coverEpoch, setCoverEpoch] = useState(0)
  /** 上次自动出封面的失败原因（主进程内存态）：监视器底部那行红字读它 */
  const [coverError, setCoverError] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  /** 输出目录（studio）：账本行的「打开输出文件夹」按钮用。 */
  const [outputDir, setOutputDir] = useState<string | null>(null)
  /** 画幅说明卡：只读标签点开；复制新工程在途时按钮禁用，防连点建出两个工程 */
  const [sizeInfoOpen, setSizeInfoOpen] = useState(false)
  const [duplicating, setDuplicating] = useState(false)
  const [sizeHintCopied, setSizeHintCopied] = useState(false)
  /** 换画幅的目标档：默认给用户推「相反方向」的常用档，也可在说明卡里改选任一常用比例 */
  const [targetSize, setTargetSize] = useState<string | null>(null)
  const [selected, setSelected] = useState<TimelineSelection | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  const projectRef = useRef<string | null>(null)
  const journalCursor = useRef<string | null>(null)
  const journalSeeded = useRef(false)
  /** 真锁：连点两次发送时，第二次在 state 生效前就会被挡住（steer 也只注入一次） */
  const sendingRef = useRef(false)
  const projectDir = status?.current?.dir ?? null
  /**
   * 阶段快照：4s 轮询（阶段由后端读盘推导，前端不存第二份）。
   * 没进工作室流程的工程 engaged=false，闸门卡不出现；转流程由 AI 调 start_studio 完成。
   */
  const [stageSnap, setStageSnap] = useState<StudioStageSnapshot | null>(null)

  /** 只读时间轴：AI 改了 timeline.js 之后 5s 内自己长出来，不需要人点刷新 */
  const refreshOutline = useCallback(async (): Promise<void> => {
    try {
      setOutline(await fetchStudioOutline())
    } catch (e) {
      setOutline(emptyOutline(e instanceof Error ? e.message : String(e)))
    }
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const st = await projectsApi.status()
      setStatus(st)
      if (st.current) {
        const [m, a] = await Promise.all([projectsApi.media(), projectsApi.audio()])
        setMedia(m)
        setAudio(a)
      } else {
        setMedia([])
        setAudio([])
        setAgentEdits([])
      }
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时拉本地回环 API：setState 全在 await 之后
    void refresh()
  }, [refresh])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 同上，outline 是 await 回来的
    void refreshOutline()
    const timer = setInterval(() => void refreshOutline(), 5000)
    return () => clearInterval(timer)
  }, [refreshOutline])

  /**
   * 成片指纹轮询（2s）：build.sh 覆盖 out/final.mp4 时 URL 不变、字节全变。
   * 只认 mtime+size 的变化，新片一落地就把带 ?v= 的新 src 交给 Monitor 重新加载。
   * 这条不依赖 journal，出片进程没记账本也能刷新。
   */
  useEffect(() => {
    let alive = true
    const poll = async (): Promise<void> => {
      try {
        const s = await fetchStudioStatus()
        if (!alive) return
        // 打板只庆祝「盯着它出片」：换工程后的第一轮指纹只是种子，不算新出片
        const firstForDir = polledDir.current !== projectDir
        polledDir.current = projectDir
        const freshMp4 = !firstForDir && Boolean(s.stamps.mp4) && s.stamps.mp4 !== polledMp4.current
        polledMp4.current = s.stamps.mp4
        if (freshMp4) setCelebrateKey((k) => k + 1)
        setStamps((prev) =>
          prev.mp4 === s.stamps.mp4 &&
          prev.poster === s.stamps.poster &&
          prev.cover === s.stamps.cover
            ? prev
            : s.stamps
        )
        setScaffolded(Boolean(s.scaffolded))
        // 自动出图挂了要看得见：没有这条，用户只看到「卡面还是旧那张」，不知道是出图失败
        setCoverError(s.coverError ?? null)
        setAudioError(s.audioError ?? null)
        setOutputDir(s.outputDir ?? null)
      } catch {
        // 后端还没起 / 没绑工程：静默等下一轮，别拿一个探不到的指纹刷错误
      }
    }
    void poll()
    const timer = setInterval(() => void poll(), 2000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [projectDir])

  /* eslint-disable react-hooks/set-state-in-effect -- 换工程时清空上一家的选中/播放头/时长：这是「外部工程切换」触发的一次性视图重置，不是渲染期派生状态 */
  useEffect(() => {
    projectRef.current = projectDir
    journalCursor.current = null
    journalSeeded.current = false
    agentFeed.setBinding(projectDir)
    reportUi({
      page: 'editor',
      projectDir,
      focus: null,
      dialog: null
    })
    setSelected(null)
    nowRef.current = 0
    setNowSec(0)
    setVideoDuration(null)
    setStamps({ mp4: null, poster: null, cover: null })
    setScaffolded(false)
    setPreviewEpoch(0)
    setCoverEpoch(0)
    setCoverError(null)
    setAudioError(null)
    ambientSink.current?.clear()
  }, [projectDir])
  /* eslint-enable react-hooks/set-state-in-effect */

  /** 播放头与选中项上报给主进程：助手的 get_ui_context 由此回答「停在哪一帧」 */
  useEffect(() => {
    if (!projectDir) return
    reportUi({
      page: 'editor',
      projectDir,
      focus: {
        sec: nowSec,
        playing: false,
        selected: selected ? `${selected.kind}:${selected.id}` : null
      }
    })
  }, [projectDir, nowSec, selected])

  /** 4s 轮询账本：外部 AI / 技能进程写进来的改动，UI 不靠手点刷新 */
  const pollJournal = useCallback(async (): Promise<void> => {
    if (!projectRef.current) return
    let page: Awaited<ReturnType<typeof projectsApi.journal>>
    try {
      page = await projectsApi.journal(journalCursor.current)
    } catch {
      return
    }
    const first = !journalSeeded.current
    journalSeeded.current = true
    if (page.latestId) journalCursor.current = page.latestId
    const fresh = unconsumedBy(page.entries, 'ui')
    const agent = fresh.filter((e) => e.source === 'agent')
    if (agent.length > 0) {
      setAgentEdits((prev) =>
        [...agent, ...prev]
          .filter((e, i, arr) => arr.findIndex((x) => x.id === e.id) === i)
          .slice(0, 8)
      )
    }
    if (!first && fresh.length > 0) {
      await refresh()
      await refreshOutline()
    }
    /**
     * 画面源码变了 → 对应那一路重载。**两路分开纪元**：
     * - `cover.js` / `cover.html` 只让封面页重载（用户正看着封面时，预览页的时间轴与播放头不该
     *   被顺手按回 0；反过来改片子也不该让封面重跑一遍）；
     * - 产物类账（`studio cover` 出图、build、scaffold、verify）一律不重载画面——出图不改变源码。
     */
    const isCoverSrc = (t: string): boolean => /^studio cover\.(js|html)$/i.test(t)
    const isCode = (t: string): boolean =>
      t.startsWith('studio ') && !/^studio (build|scaffold|verify|cover(\/|$))/.test(t)
    if (fresh.some((e) => isCoverSrc(e.target))) setCoverEpoch((n) => n + 1)
    if (fresh.some((e) => isCode(e.target) && !isCoverSrc(e.target))) setPreviewEpoch((n) => n + 1)
    if (fresh.length > 0)
      await projectsApi
        .consumeJournal(
          fresh.map((e) => e.id),
          'ui'
        )
        .catch(() => undefined)
  }, [refresh, refreshOutline])

  useEffect(() => {
    const timer = setInterval(() => void pollJournal(), 4000)
    return () => clearInterval(timer)
  }, [pollJournal])

  /**
   * 阶段快照常驻轮询：闸门只在进流程后、且到点时才出现在对话区。
   * 换工程先清空上一位工程的快照，避免闸门卡串工程。
   */
  /* eslint-disable react-hooks/set-state-in-effect -- 换工程时清空上一位工程的快照，是视图重置 */
  useEffect(() => {
    if (!projectDir) {
      setStageSnap(null)
      return
    }
    let alive = true
    const poll = async (): Promise<void> => {
      try {
        const s = await fetchStudioStage()
        if (alive) setStageSnap(s)
      } catch {
        // 后端还没起 / 工程没接上：静默等下一轮
      }
    }
    void poll()
    const timer = setInterval(() => void poll(), 4000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [projectDir])
  /* eslint-enable react-hooks/set-state-in-effect */

  const addRefToDraft = useCallback((ref: CommandRef): void => {
    setDraft((prev) => addRef(prev, ref))
  }, [])

  /** 闸门卡的「先改改 / 都不对 / 返修」：把一句话塞进指令框，发不发仍由人决定 */
  const nudgeDraft = useCallback((text: string): void => {
    setDraft((prev) => ({
      parts: [...prev.parts, { type: 'text' as const, text: (prev.parts.length ? '\n' : '') + text }]
    }))
  }, [])

  const seekTo = useCallback((sec: number): void => {
    nowRef.current = sec
    setNowSec(sec)
    const v = videoRef.current
    if (v && Number.isFinite(sec)) v.currentTime = sec
    focusScheduleRef.current?.('seek', sec)
  }, [])

  /** 卡片点击 = 定位：镜头 / 旁白按 id 找区间，素材不假装知道它在哪一秒 */
  const locateRef = useCallback(
    (ref: CommandRef): void => {
      // 帧卡 = 精确秒数：定位到那一秒，顺便选中它所在的镜头（没解析出镜头也能定位）
      if (ref.kind === 'frame') {
        const sec = Number(ref.value)
        if (Number.isFinite(sec) && sec >= 0) {
          const hit = outline.shots.find((s) => sec >= s.t0 && sec < s.t1)
          if (hit) setSelected({ kind: 'shot', id: hit.id })
          seekTo(sec)
        }
        return
      }
      if (ref.kind === 'shot') {
        const s = outline.shots.find((x) => x.id === ref.value)
        if (s) {
          setSelected({ kind: 'shot', id: s.id })
          seekTo(ref.atSec ?? s.t0)
        }
        return
      }
      if (ref.kind === 'seg') {
        const n = outline.narration.find((x) => x.id === ref.value)
        if (n) {
          setSelected({ kind: 'seg', id: n.id })
          seekTo(n.start)
        }
        return
      }
      setSelected(null)
    },
    [outline, seekTo]
  )

  const totalSec = videoDuration ?? outline.totalSec
  /**
   * 只要有画面就能拖成帧卡：预览态（技能工程已生成）与成片态都算，镜头名只是附加信息。
   * 预览是最常见的态——用户本来就没出片，不能因为没出片就把拖帧禁用掉。
   */
  const hasMp4 = Boolean(status?.current?.deliverable?.mp4)
  const canFrameDrag = scaffolded || hasMp4
  const frameDrag: FrameDrag | null = useMemo(() => {
    if (!canFrameDrag) return null
    const hit = outline.shots.find((s) => nowSec >= s.t0 && nowSec < s.t1)
    return { shotId: hit?.id ?? null, sec: nowSec }
  }, [canFrameDrag, outline, nowSec])

  /** 监视器的命令面：播放/暂停与逐帧的实现细节（预览桥 or video 元素）都收在 Monitor 里 */
  const monitorApiRef = useRef<MonitorApi | null>(null)

  /**
   * 焦点快照（指哪打哪）：用户停在哪一帧，内外 AI 就改哪一帧。
   * 真源是主进程那份内存槽；这里只管「停下来时抓合成帧并上报」，不解析时间轴。
   * 上报时机：播放变暂停、拖进度条落点、改选中、换工程 / 预览重载，以及点发送那一瞬间。
   */
  const [focusView, setFocusView] = useState<FocusSnapshot | null>(null)
  const [focusEnabled, setFocusEnabled] = useState(true)
  const focusEnabledRef = useRef(true)
  const selectedRef = useRef<TimelineSelection | null>(null)
  const wasPlayingRef = useRef(false)
  const publishTimerRef = useRef<number | null>(null)

  useEffect(() => {
    focusEnabledRef.current = focusEnabled
    selectedRef.current = selected
  }, [focusEnabled, selected])

  /** 真上报：抓当前画面 + 当前位置写进主进程槽；返回后槽里就是这一轮该用的焦点 */
  const publishNow = useCallback(
    async (source: FocusSource, secArg?: number): Promise<void> => {
      if (!projectDir || !focusEnabledRef.current) return
      /**
       * 先问监视器「现在停在哪个面」：封面态要抓的是封面（带标记圈的那张），
       * 片子态才是当前帧。这一问决定 AI 之后去改 cover.js 还是 timeline.js，不能靠猜。
       */
      const surface = monitorApiRef.current?.surfaceNow() ?? 'video'
      const onCover = surface === 'cover'
      const sec = onCover ? 0 : (secArg ?? nowRef.current)
      let frame: string | null
      try {
        const captured = onCover
          ? ((await monitorApiRef.current?.captureCover()) ?? null)
          : ((await monitorApiRef.current?.captureFrame()) ?? null)
        // 主进程 readJsonBody 限 1MB：base64 太大的帧宁可丢掉只报位置，别让整条上报失败
        frame = captured && captured.length <= 700_000 ? captured : null
      } catch {
        frame = null
      }
      try {
        const r = await fetch(`${backendBase()}/studio/focus`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sec,
            playing: false,
            source,
            surface,
            // 封面态把标记一起送：主进程折成「标记 1 在右上角…」，与标注图上的序号对齐
            marks: onCover
              ? coverMarksRef.current.map((m) => ({
                  x: m.x,
                  y: m.y,
                  ...(m.w !== undefined && m.h !== undefined ? { w: m.w, h: m.h } : {})
                }))
              : [],
            selected: onCover ? null : selectedRef.current,
            frame
          })
        })
        if (!r.ok) return
        const raw = (await r.json()) as { focus?: unknown }
        setFocusView(focusSchema.parse(raw.focus))
      } catch {
        // 上报失败不挡用户说话：焦点是便利，不是发指令的前置条件
      }
    },
    [projectDir]
  )

  /** 拖进度条会连发几十次：250ms 内只留最后一次，seek 的异步渲染也刚好落定 */
  const schedulePublish = useCallback(
    (source: FocusSource, secArg?: number): void => {
      if (publishTimerRef.current !== null) window.clearTimeout(publishTimerRef.current)
      publishTimerRef.current = window.setTimeout(() => {
        publishTimerRef.current = null
        void publishNow(source, secArg)
      }, 250)
    },
    [publishNow]
  )

  useEffect(() => {
    focusScheduleRef.current = schedulePublish
  }, [schedulePublish])

  /** 播放变暂停 = 用户要开口了：这一刻钉一次，别等 AI 反过来问「你说的是哪儿」 */
  const onPlayState = useCallback(
    (playingNow: boolean): void => {
      const was = wasPlayingRef.current
      wasPlayingRef.current = playingNow
      if (was && !playingNow) schedulePublish('pause')
    },
    [schedulePublish]
  )

  /** 选中时间轴条目也是一次明确的位置声明 */
  useEffect(() => {
    if (selected) focusScheduleRef.current?.('selection')
  }, [selected])

  /** 换工程 / AI 改了画面源码重载预览：旧焦点立刻作废，再补一条当前位置的。
   *  徽标用下面的派生值按 dir 过滤，不在 effect 里同步 setState，避免连锁重渲染。 */
  useEffect(() => {
    void fetch(`${backendBase()}/studio/focus`, { method: 'DELETE' }).catch(() => {})
    focusScheduleRef.current?.('open')
  }, [projectDir, previewEpoch])

  /** 切工程后旧 focusView 还没被新上报覆盖的那一小会儿，宁可显示「等待」也不显示别处的位置 */
  const shownFocus = focusView?.dir === projectDir ? focusView : null

  /** 徽标可点掉：关掉就删槽，AI 不再自动带位置与画面；再点一下恢复 */
  const toggleFocus = useCallback((): void => {
    const next = !focusEnabledRef.current
    focusEnabledRef.current = next
    setFocusEnabled(next)
    if (next) {
      void publishNow('pause')
      return
    }
    void fetch(`${backendBase()}/studio/focus`, { method: 'DELETE' }).catch(() => {})
    setFocusView(null)
  }, [publishNow])

  useEffect(
    () => () => {
      if (publishTimerRef.current !== null) window.clearTimeout(publishTimerRef.current)
    },
    []
  )

  /**
   * 编辑器快捷键：空格 = 播放/暂停，左右方向键 = 播放头走一秒，shift+左右 = 逐帧。
   * 焦点在输入框 / 下拉 / 会话指令框（contentEditable）时不劫持——那儿的空格是打字。
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // 设置页盖着时编辑器还挂载着：不摘监听的话，在设置页按空格会把背后的片子播起来
      if (!active) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const t = e.target as HTMLElement | null
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return
      if (e.key === ' ') {
        e.preventDefault()
        monitorApiRef.current?.togglePlay()
        return
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      const dir = e.key === 'ArrowLeft' ? -1 : 1
      if (e.shiftKey) {
        monitorApiRef.current?.stepFrame(dir)
        return
      }
      const total = videoDuration ?? outline.totalSec
      const next = total > 0 ? Math.min(total, nowSec + dir) : nowSec + dir
      seekTo(Math.max(0, next))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, nowSec, videoDuration, outline.totalSec, seekTo])

  /**
   * 背景帧回填：直接交给画布，不 setState。
   * 监视器按画面帧率往回推（最高 30Hz），一次 setState 就是整页重渲染——时间轴那 136 条
   * 节拍线会跟着全量重算，背景倒是跟上了、播放先卡了。所以这条路径只碰 DOM。
   */
  const handleAmbient = useCallback((dataUrl: string | null): void => {
    ambientSink.current?.push(dataUrl)
  }, [])

  /** 背景跟随开关：关掉即卸掉整层（画布一起没了，不留一堆像素在内存里），偏好写 localStorage */
  const toggleBgFollow = (): void => {
    const next = !bgFollow
    setBgFollow(next)
    try {
      window.localStorage.setItem('takeone.bgFollow', next ? '1' : '0')
    } catch {
      // 存储不可用：本次会话仍生效，只是不持久化
    }
  }

  const cmdActions = (
    <button
      type="button"
      onClick={() => selected && addRefToDraft({ kind: selected.kind, value: selected.id })}
      disabled={!selected}
      className="rounded-md border px-2 py-1 text-[11px] transition-colors hover:border-primary disabled:opacity-40"
    >
      + {selected ? (selected.kind === 'shot' ? '选中镜头' : '选中旁白') : '选中实体'}
    </button>
  )

  if (!status?.current)
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        <span className="flex items-center gap-2">
          <IconMovie size={16} stroke={1.8} /> 先回首页新建或打开一个工程
        </span>
      </div>
    )

  const cur = status.current
  /** 指令框 = 唯一的对话入口：空闲开一条 S1；跑着就 steer 注入；刚收尾就接着说 */
  const mode = composerMode(agentView.status, projectDir)
  /** 没模型 / 没 Key 时后端给的那句人话：直接摆在发送钮旁边，按钮也按住 */
  const aiBlocked = agentView.status?.blockedReason ?? ''
  const startRun = async (): Promise<void> => {
    const text = serializeDraft(draft).trim()
    const dir = cur.dir
    if (!text || !dir || mode === 'blocked' || aiBlocked || sendingRef.current) return
    sendingRef.current = true
    setDraft(emptyDraft)
    setError('')
    try {
      // 点发送这一刻再钉一次：用户可能刚拖过进度条，槽里还是 250ms 防抖前的旧位置。
      // 主进程 run 开头读槽，等这一条落定再发，内部 AI 拿到的必定是本轮这一帧。
      await publishNow('pause')
      const send =
        mode === 'steer'
          ? () => agentFeed.steer(text)
          : mode === 'resume'
            ? () => agentFeed.nextRun(text)
            : () => agentFeed.run(text, dir)
      await send()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      sendingRef.current = false
    }
  }
  const runLabel = mode === 'steer' ? '说给这一轮' : mode === 'resume' ? '接着说' : '跑'
  const runTitle = aiBlocked
    ? aiBlocked
    : mode === 'steer'
      ? '把这句话注入正在跑的这一轮'
      : mode === 'resume'
        ? '沿用这条会话起新一轮（上一轮的结论它看得见）'
        : '交给鹿溪：让它动这个工程'
  const runHint = aiBlocked
    ? aiBlocked
    : mode === 'steer'
      ? '这一轮还在跑：这句话会作为中途补充（steer）注入'
      : mode === 'resume'
        ? '上一轮已收尾：接着说会沿用同一条会话'
        : mode === 'blocked'
          ? '另一个工程的会话还在跑：等它收尾或先去取消'
          : ''
  const fileUrl = (kind: 'mp4' | 'poster', stamp: string | null): string =>
    `${backendBase()}/studio/file?kind=${kind}&v=${encodeURIComponent(stamp ?? '0')}`
  const mp4Src = cur.deliverable?.mp4 ? fileUrl('mp4', stamps.mp4) : null
  const posterSrc = cur.deliverable?.poster ? fileUrl('poster', stamps.poster) : null
  /**
   * 出片画幅：用户显式选过的优先，否则按片型。预览逻辑舞台与成片用同一组数字（不能减半），
   * 成片规格（/studio/run 的缺省 size）也照它——预览与出片从此说同一种坐标系。
   */
  const size = effectiveSize({ format: cur.format, size: cur.size ?? undefined })
  const stage = previewStageSize(size)
  /** 画幅已锁定：只显示当前画幅与「换比例」的说明，不再提供直接切换 */
  const portrait = isPortraitSize(size)
  const otherSizes = FILM_SIZE_PRESETS.filter((p) => p.size !== size)
  const fallbackSize = portrait ? SIZE_LANDSCAPE : SIZE_PORTRAIT
  const otherSize =
    targetSize && otherSizes.some((p) => p.size === targetSize) ? targetSize : fallbackSize
  const otherSizeLabel = filmSizePresetOf(otherSize)?.label ?? `自定义 ${otherSize}`
  /**
   * 换画幅 = 复制成新工程 + 切过去。旧工程一个字节不动；
   * 复制与切换分开两步，和 MCP 的 duplicate_project → open_project 同一口径。
   */
  const duplicateForOtherSize = async (): Promise<void> => {
    if (duplicating) return
    setDuplicating(true)
    setError('')
    try {
      const made = await projectsApi.duplicate(otherSize)
      await projectsApi.open(made.dir)
      await refresh()
      setSizeInfoOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDuplicating(false)
    }
  }
  const copySizeHint = async (): Promise<void> => {
    const hint = `请用启镜 MCP 把当前工程复制成 ${filmSizeLabel(otherSize)} 的新工程：先 get_status 确认现状，再 duplicate_project（size=${otherSize}），然后 open_project 切到返回的 dir，读返回的 handoff 按新画幅出《适配计划》等我确认。旧工程不要动。`
    try {
      await navigator.clipboard.writeText(hint)
      setSizeHintCopied(true)
      window.setTimeout(() => setSizeHintCopied(false), 2000)
    } catch {
      setError('剪贴板不可用：请手动把说明卡里的话发给已接入启镜 MCP 的 AI')
    }
  }
  /**
   * 预览页：技能工程自己的 index.html，由主进程只读托管。`host=takeone` 让主进程注入预览桥
   * （父窗口才能 seek 与收播放头），`v` 是重载代数——AI 改了源码就换一次 URL，页面重跑。
   * `w`/`h` 是兜底的物理画布尺寸（导演视图下实际由 iframe viewport 决定），`film` 是成片逻辑舞台——
   * 必须与 build 的 --size 完全一致：motion.js 拿它把 W/H/U 与所有绝对坐标锚点钉在成片上，
   * preview.js 在框外画导演视野并叠虚线成片框；监视器面板多出来的部分照旧留黑边、画面永远完整。
   */
  const director = previewDirectorStage(stage)
  const previewUrl = scaffolded
    ? `${backendBase()}/studio/preview/index.html?host=takeone&preview=1&w=${director.w}&h=${director.h}&film=${stage.w},${stage.h}&v=${previewEpoch}`
    : null
  /**
   * 封面页：同一技能工程的 cover.html，走同一套只读静态托管。
   * **不传 w/h**——封面页按 iframe 的实际尺寸铺画布（`film` 只负责画面在容器里的 contain），
   * 出图时才是 cover.mjs 把 viewport 定成画幅尺寸。传了反而会和容器尺寸打架。
   *
   * 版本号用**封面自己的纪元**：改 cover.js 只让封面页重载，预览页的时间轴与播放头原地不动。
   */
  const coverUrl = scaffolded
    ? `${backendBase()}/studio/preview/cover.html?host=takeone&film=${stage.w},${stage.h}&v=${coverEpoch}`
    : null

  /**
   * 封面出图**没有手动入口**：AI 写完 `studio/cover.js` / `cover.html`，主进程 watcher 会自动
   * 跑一次 cover.mjs、登记 `project.json.cover`、把首页卡面换成新图；出完账本会多一条
   * `studio cover`，4s 轮询刷新 stamps，监视器工具条右侧显示「已同步到工程卡面」。
   *
   * 为什么不给按钮：封面是画面的延伸，用户改完就该看见结果，不该为了看自己的封面点两下；
   * 「重载预览」同理，源码一变封面页自己带新纪元重载。手动按钮只会掩盖自动链路没接好的问题。
   */

  /**
   * 退出工程：必须先让主进程把 current 清干净再回主页。
   * 顺序反了（先换页面）就会留下旧工程状态，首页会挂出「当前：xxx（已定，不可改）」，
   * 用户明明是想新建 / 切换工程，却被一个已经离开的工程锁住。释放失败就留在编辑器里说清原因。
   */
  const confirmExit = (): void => {
    setExiting(true)
    setError('')
    void (async () => {
      try {
        await projectsApi.close()
        onHome()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        setExiting(false)
        setExitOpen(false)
      }
    })()
  }

  return (
    <div className="fade-in relative isolate mx-auto flex h-full w-full max-w-[1600px] flex-col gap-3 overflow-hidden px-6 py-4">
      {/* 背景跟随：fixed + 负 z 铺满整窗，父级 isolate 把它压在内容之下；没帧时整层透明，回落内置背景 */}
      {bgFollow && <AmbientBackdrop ref={ambientSink} />}
      <div className="flex shrink-0 items-center justify-between">
        <div className="flex items-center gap-2 text-lg font-bold">
          <button
            type="button"
            onClick={() => setExitOpen(true)}
            aria-label="回首页"
            title="退出当前工程，回到主页（会先确认一次）"
            data-testid="studio-back-home"
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <IconArrowLeft size={18} stroke={1.8} />
          </button>
          <IconMovie size={20} stroke={1.8} aria-label="编辑器" title="编辑器" />
          <span className="text-xs font-normal text-muted-foreground">
            {cur.name} · {FORMAT_LABEL[cur.format] ?? cur.format} ·{' '}
            <span className="font-display">{fmtSec(totalSec)}</span>
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">
            当前 <span className="font-display">{fmtSec(nowSec)}</span>
          </span>
          {/* 输出文件夹：账本左侧，一键打开 studio 目录（含 out 成片 + cover 封面）。 */}
          <button
            type="button"
            onClick={() => {
              if (!outputDir) {
                setError('还没有输出目录：先建技能工程并出一次片/封面')
                return
              }
              void window.api?.openFolder?.(outputDir).then((err) => {
                if (err) setError(`打开输出文件夹失败：${err}`)
              })
            }}
            aria-label="打开输出文件夹"
            title="打开输出文件夹（studio：含 out 成片 / cover 封面）"
            data-testid="studio-open-output"
            className="rounded-md border p-1.5 text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
          >
            <IconFolderOpen size={14} stroke={1.8} />
          </button>
          <button
            type="button"
            onClick={() => {
              setJournalOpen(true)
              setJournalEpoch((n) => n + 1)
            }}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
          >
            <IconNotebook size={12} stroke={1.8} /> 账本
            {agentEdits.length > 0 && (
              <span className="rounded-full bg-primary/15 px-1 text-[10px] text-primary">
                {agentEdits.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={toggleBgFollow}
            aria-pressed={bgFollow}
            aria-label="背景跟随画面"
            title="背景跟随画面：把当前帧铺满整底当氛围光（逐帧跟随，不影响播放）"
            data-testid="studio-bg-follow"
            className={`rounded-md border p-1.5 transition-colors ${
              bgFollow
                ? 'selected-ring bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:border-primary hover:text-foreground'
            }`}
          >
            <IconBlur size={14} stroke={1.8} />
          </button>
          <button
            type="button"
            onClick={onSettings}
            aria-label="设置"
            title="设置"
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <IconSettings size={15} stroke={1.8} />
          </button>
        </div>
      </div>

      {/* 外部 AI / MCP 落进来的改动：轮询到就提示，详情看账本弹窗 */}
      {agentEdits.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-primary/40 bg-card px-3 py-1.5 text-[11px]">
          <IconRobot size={13} stroke={1.8} className="shrink-0 text-primary" />
          <span className="mr-auto min-w-0 truncate text-muted-foreground">
            外部 AI 改了 {agentEdits.length} 处，已自动同步：
            <b className="ml-1 font-medium text-foreground">{agentEdits[0].target}</b>
            {agentEdits[0].new ? ` → ${agentEdits[0].new}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setJournalOpen(true)}
            className="flex shrink-0 items-center gap-0.5 text-primary hover:underline"
          >
            <IconArrowUpRight size={11} stroke={1.8} /> 看账本
          </button>
        </div>
      )}

      {/* 上排三列（20 格栅）：左 资源区+检查器 25% | 中 预览区 45% | 右 会话区 30%（比旧 12 格栅的 25% 宽了两成） */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-[repeat(20,minmax(0,1fr))]">
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-5">
          <div className="flex min-h-[120px] flex-col" style={{ flex: '5 1 0%' }}>
            <ResourcePanel
              media={media}
              audio={audio}
              onInsertToken={addRefToDraft}
              onImport={() => void refresh()}
            />
          </div>
          <div className="flex min-h-[120px] flex-col" style={{ flex: '4 1 0%' }}>
            <Inspector
              outline={outline}
              selected={selected}
              onInsertToken={(sel) => addRefToDraft({ kind: sel.kind, value: sel.id })}
            />
          </div>
        </div>

        <div className="flex min-h-[180px] flex-col gap-2 lg:col-span-9">
          <div className="min-h-0 flex-1">
            <Monitor
            videoRef={videoRef}
            src={mp4Src}
            poster={posterSrc}
            previewUrl={previewUrl}
            coverUrl={coverUrl}
            filmSize={stage}
            onCoverMarks={(next) => {
              coverMarksRef.current = next
              setCoverMarks(next)
              // 打完标记就重钉一次焦点：AI 只认槽里那一份，标记晚到一步它就看不到
              focusScheduleRef.current?.('cover')
            }}
            onSurfaceChange={(surface) => {
              // 进出封面各钉一次：封面态没有播放动作，没人会替它报位置
              focusScheduleRef.current?.(surface === 'cover' ? 'cover' : 'pause')
            }}
            coverStamp={stamps.cover}
            coverError={coverError}
            audioError={audioError}
            previewRatio={stage.w / stage.h}
            filmSizeLabel={filmSizePresetOf(size)?.label ?? `画幅 ${size}`}
            onSizeInfo={() => {
              setError('')
              setSizeInfoOpen(true)
            }}
            nowSec={nowSec}
            duration={videoDuration}
            frameDrag={frameDrag}
            onTimeChange={pushNow}
            onDuration={setVideoDuration}
            onSeek={seekTo}
            apiRef={monitorApiRef}
            celebrateKey={celebrateKey}
            ambientEnabled={bgFollow}
            ambientFps={reduceMotion ? AMBIENT_FPS_REDUCED : AMBIENT_FPS_FULL}
            onAmbient={handleAmbient}
            onPlayState={onPlayState}
            suspended={!active}
            />
          </div>
        </div>

        {/* 会话区：对话列表常驻，指令框就在它下面——底部那块独立指令框已整块去掉 */}
        <div className="flex min-h-[240px] flex-col lg:col-span-6">
          <section className="flex h-full min-h-0 flex-col gap-2 rounded-lg card-glass p-2">
            {stageSnap?.engaged && stageSnap.nextGate && (
              <GateCard
                snapshot={stageSnap}
                onSnapshot={(next) => {
                  setStageSnap(next)
                  void refreshOutline()
                }}
                onNudge={nudgeDraft}
              />
            )}
            <div className="flex min-h-0 flex-1 flex-col">
              <AgentDialog inline />
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">{cmdActions}</div>
            <button
              type="button"
              onClick={toggleFocus}
              aria-pressed={focusEnabled}
              title={
                focusEnabled
                  ? '自动定位已开：AI 会知道你停在哪一帧，并看到那一帧的画面。点一下关闭'
                  : '自动定位已关，点一下恢复'
              }
              className={`flex shrink-0 items-center gap-1.5 self-start rounded px-1 py-0.5 text-[11px] transition-colors hover:bg-accent/60 ${
                focusEnabled ? 'text-muted-foreground' : 'text-muted-foreground/60 line-through'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  focusEnabled && shownFocus ? 'bg-primary' : 'bg-muted-foreground/50'
                }`}
              />
              {!focusEnabled
                ? '自动定位已关闭，点此恢复'
                : shownFocus?.surface === 'cover'
                  ? `AI 将参考封面${shownFocus.marks.length ? ` · ${shownFocus.marks.length} 个标记` : ''}${
                      shownFocus.hasFrame ? ' · 附标注图' : ''
                    }`
                  : shownFocus
                    ? `AI 将参考 ${shownFocus.sec.toFixed(1)}s${
                        shownFocus.shot ? ` · [shot:${shownFocus.shot.id}]` : ''
                      }${shownFocus.hasFrame ? ' · 附当前画面' : ''}`
                    : '等待画面停稳…'}
            </button>
            {/* 封面标记：监视器上抛后在这里留一个可视线索。标记已随封面抓帧进提示词
                （点 = 位置，框 = 区域，坐标归一化 + 序号与图上红圈对齐），这里只报数量。 */}
            {coverMarks.length > 0 && (
              <span
                className="flex shrink-0 items-center gap-1.5 self-start rounded px-1 py-0.5 text-[11px] text-muted-foreground"
                data-testid="studio-cover-marks"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                封面 · {coverMarks.length} 个标记
              </span>
            )}
            <CommandInput
              draft={draft}
              onChange={setDraft}
              onLocate={locateRef}
              rows={3}
              /* 与首页同口径：长诉求在框内滚，别把整页顶高 */
              maxRows={8}
              onRun={startRun}
              runDisabled={draftIsEmpty(draft) || mode === 'blocked' || Boolean(aiBlocked)}
              runLabel={mode === 'blocked' ? '占用中' : runLabel}
              runTitle={runTitle}
              runHint={runHint}
              runHintTone={aiBlocked ? 'warn' : 'muted'}
              actions={<AgentComposeActions variant="project" sessionToggle={false} />}
              placeholder="把镜头 / 旁白 / 素材 / 画面这一帧拖进来，再说人话：例如「把 type 这段换成新素材」"
            />
          </section>
        </div>
      </div>

      {/* 时间轴：全宽一行，只读，区间来自技能工程 timeline.js 的静态解析 */}
      <section className="shrink-0 rounded-lg card-glass p-3">
        <Timeline
          outline={outline}
          totalSec={totalSec}
          nowSec={nowSec}
          nowRef={nowRef}
          onSeek={seekTo}
          selected={selected}
          onSelect={setSelected}
        />
      </section>

      {error && (
        <section className="shrink-0 rounded-lg border bg-card p-3">
          <p className="flex items-start gap-1.5 text-xs text-destructive">
            <IconAlertTriangle size={12} className="mt-0.5 shrink-0" stroke={1.8} />
            <span className="min-w-0 break-all">{error}</span>
          </p>
        </section>
      )}

      {/* 画幅说明卡：画幅已锁定，换比例只能复制新工程再让 AI 重新排版 */}
      {sizeInfoOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!duplicating) setSizeInfoOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="size-info-title"
            data-testid="size-info-dialog"
            className="w-full max-w-md rounded-lg border bg-card p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="size-info-title" className="text-base font-semibold">
              换画幅要重新排版
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              当前是 {filmSizeLabel(size)}。不同比例不是简单裁切：标题、字幕格、图形比例、安全区
              都要按新画幅单独排版，所以画幅建好后锁定，不能在预览里一键切换。
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="目标画幅">
              {otherSizes.map((p) => (
                <button
                  key={p.size}
                  type="button"
                  disabled={duplicating}
                  onClick={() => setTargetSize(p.size)}
                  aria-pressed={otherSize === p.size}
                  data-testid={`size-info-target-${p.ratio.replace(':', '-')}`}
                  title={`${p.label} · ${p.size}｜${p.hint}`}
                  className={`rounded border px-2 py-1 text-[11px] transition-colors disabled:opacity-50 ${
                    otherSize === p.size
                      ? 'border-primary bg-accent font-medium text-accent-foreground'
                      : 'text-muted-foreground hover:border-primary hover:text-foreground'
                  }`}
                >
                  {p.ratio}
                </button>
              ))}
            </div>
            <div className="mt-2 rounded-md border bg-background px-2.5 py-2 text-xs leading-relaxed">
              <p>
                要改成 <b className="text-foreground">{filmSizeLabel(otherSize)}</b>，需要把「
                {cur.name}」<b className="text-foreground">复制成一个新工程</b>：
              </p>
              <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                <li>素材、配音、画面源码与风格都带过去，成片与 qa 不带</li>
                <li>旧工程不删、不改、不出片，随时能回来</li>
                <li>新工程生成 HANDOFF.md 交接包，AI 或新会话照它按新画幅重新排版</li>
              </ul>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              也可以交给已接入启镜 MCP 的 AI：它会复制工程、切过去、读交接包，
              先给一版《适配计划》等你认可再动手。
            </p>
            {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={duplicating}
                onClick={() => void copySizeHint()}
                data-testid="size-info-copy-hint"
                className="mr-auto flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
              >
                <IconCopy size={12} stroke={1.8} />
                {sizeHintCopied ? '已复制' : '复制给 AI 的指令'}
              </button>
              <button
                type="button"
                disabled={duplicating}
                onClick={() => setSizeInfoOpen(false)}
                data-testid="size-info-close"
                className="rounded-md border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
              >
                知道了
              </button>
              <button
                type="button"
                disabled={duplicating}
                onClick={() => void duplicateForOtherSize()}
                data-testid="size-info-duplicate"
                className="btn-grad-primary rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                {duplicating ? '正在复制…' : `复制为 ${otherSizeLabel} 新工程`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 退出工程二次确认：回主页就是准备新建 / 切换工程，别让用户误点丢掉手上的会话状态 */}
      {exitOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!exiting) setExitOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="exit-project-title"
            data-testid="exit-project-dialog"
            className="w-full max-w-sm rounded-lg border bg-card p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="exit-project-title" className="text-base font-semibold">
              退出当前工程？
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              退出后会释放这个工程的预览、素材与会话状态，回到主页就能新建工程或打开另一个工程。
              工程文件不会删除，随时可以从工程列表再打开。
            </p>
            <p
              className="mt-2 truncate rounded-md border bg-background px-2 py-1.5 text-xs"
              title={cur.dir}
            >
              当前工程：{cur.name}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={exiting}
                onClick={() => setExitOpen(false)}
                data-testid="exit-project-stay"
                className="rounded-md border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
              >
                继续编辑
              </button>
              <button
                type="button"
                disabled={exiting}
                onClick={confirmExit}
                data-testid="exit-project-confirm"
                className="btn-grad-primary rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                {exiting ? '正在退出…' : '退出工程'}
              </button>
            </div>
          </div>
        </div>
      )}

      <JournalModal open={journalOpen} onClose={() => setJournalOpen(false)} epoch={journalEpoch} />
    </div>
  )
}
