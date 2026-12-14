import { useEffect, useRef, useState } from 'react'
import { HomePage } from './pages/HomePage'
import { StudioPage } from './pages/StudioPage'
import { SettingsPage } from './pages/SettingsPage'
import { SetupPage } from './pages/SetupPage'
import { TitleBar } from './components/TitleBar'
import { LuxiAssistant } from './components/LuxiAssistant'
import { ThemeProvider } from './theme/ThemeProvider'
import { agentFeed } from './lib/agent'
import { reportUi } from './lib/ui-context'
import { projectsApi } from './lib/projects'
import { fetchStudioStatus } from './lib/studio'
import { shouldAutoEnterEditor, shouldEnterEditorForDeliverable } from '../../shared/auto-enter.ts'

/**
 * 应用壳：M1 首启闸门在 SetupPage（自检 ready 才放行）。
 * 无顶栏导航：编辑器只能从主页建/开工程进入；设置是主页与编辑器上的按钮，整页 + 返回。
 * 最上方是自绘标题栏（窗口无系统标题栏），下面才是页面内容。
 */
function App(): React.JSX.Element {
  const [setupDone, setSetupDone] = useState(false)
  const [page, setPage] = useState<'home' | 'editor' | 'settings'>('home')
  /** 设置页返回目标：从哪进就回哪 */
  const [settingsFrom, setSettingsFrom] = useState<'home' | 'editor'>('home')
  /** 鹿溪助手要求打开灵感库时递增，HomePage 收到就弹窗（助手可跨页面指挥） */
  const [inspirationSignal, setInspirationSignal] = useState(0)
  /**
   * 当前工程目录（3s 轮询）：**外部** AI 建/开工程后，窗口自动进编辑器，用户全程看得见。
   * 首页自己新建工程不在此列——那一步之后要留在首页做 S0 讨论，见 auto-enter.ts。
   */
  const [currentDir, setCurrentDir] = useState<string | null>(null)
  const lastDirRef = useRef<string | null | undefined>(undefined)
  /** 上一帧的 deliverable.mp4：同工程出片完成把停在首页的人带进编辑器（见 auto-enter.ts） */
  const lastDeliverableRef = useRef<string | null | undefined>(undefined)
  /**
   * 上一帧的成片指纹（mtime-size）：deliverable 只有路径，同工程**原地重出片**路径不变，
   * 光比路径会漏掉「重出片也要跳」——所以再比一层 /studio/status 的 stamps。
   */
  const lastStampRef = useRef<string | null | undefined>(undefined)
  /** 首页本地新建工程的窗口：这段时间的 current 变化不许把人带进编辑器 */
  const localCreateAtRef = useRef<number | null>(null)
  /** 轮询体里判断「当前在哪个页」用（轮询 effect 不随 page 重挂） */
  const pageRef = useRef(page)
  useEffect(() => {
    pageRef.current = page
  }, [page])

  useEffect(() => {
    /**
     * 轮询体：先立即跑一次，再进 3s 循环。
     * 启动恢复的工程不该等 3 秒才进编辑器——首帧就要把页面定下来。
     */
    const poll = async (): Promise<void> => {
      try {
        const st = await projectsApi.status()
        const dir = st.current?.dir ?? null
        const mp4 = st.current?.deliverable?.mp4 ?? null
        setCurrentDir(dir)
        if (lastDirRef.current === undefined && dir) {
          // 首帧就有工程 = 启动恢复出来的（本次会话用户还没点过任何东西）。
          // auto-enter 那条闸只认「变化」、明确不管首帧（首页新建工程要留在首页做 S0 讨论），
          // 所以恢复这条单独放行：恢复的意思就是「直接回到上次的地方」。
          setPage('editor')
        } else if (
          shouldAutoEnterEditor(dir, lastDirRef.current, localCreateAtRef.current, Date.now())
        )
          setPage('editor')
        // 同工程出片完成：首页等片的人直接跟过去；studio/settings 里本就有 stamps 轮询，不打断
        // ① deliverable 路径出现/变化（首次出片、换了输出名）
        if (
          pageRef.current === 'home' &&
          shouldEnterEditorForDeliverable(
            mp4,
            lastDeliverableRef.current,
            localCreateAtRef.current,
            Date.now()
          )
        )
          setPage('editor')
        lastDirRef.current = dir
        lastDeliverableRef.current = mp4
        // ② 成片指纹变化（原地重出片，路径不变只有 mtime 变）——有工程时才探，没接上就静默
        if (pageRef.current === 'home' && dir) {
          try {
            const s = await fetchStudioStatus()
            const stamp = s.stamps?.mp4 ?? null
            if (
              shouldEnterEditorForDeliverable(
                stamp,
                lastStampRef.current,
                localCreateAtRef.current,
                Date.now()
              )
            )
              setPage('editor')
            lastStampRef.current = stamp
          } catch {
            /* 没绑工程 / 还没 scaffold：静默 */
          }
        }
      } catch {
        /* 回环未起（还没到 M1）：静默 */
      }
    }
    void poll()
    const t = setInterval(() => void poll(), 3000)
    return () => clearInterval(t)
  }, [])

  /**
   * 首页「新建工程」前后通知：begin 开窗口，done 按真实 dir 对齐上一帧并收掉窗口。
   * 没有这对钩子，3s 轮询可能在 HTTP 往返中间先看到 current 变化，把刚建好的工程
   * 直接带进编辑器，首页会话区就永远用不上（2026-11-06 的流程断层）。
   */
  const onLocalCreateBegin = (): void => {
    localCreateAtRef.current = Date.now()
  }
  const onLocalCreateDone = (dir: string | null): void => {
    localCreateAtRef.current = null
    if (dir) lastDirRef.current = dir
  }

  /**
   * 主进程导航（MCP / 内部 AI 的 open_workspace）：外部能力要求进工作台，直接切页——
   * 不走 3s 轮询的 auto-enter 闸（那条闸只认工程「变化」，同工程的重复 open 靠这条事件）。
   */
  useEffect(() => {
    if (!setupDone) return
    return window.api?.onForceEditor(() => setPage('editor'))
  }, [setupDone])

  /** 鹿溪助手的导航：切页 / 打开灵感库（灵感库弹窗归 HomePage 所有，这里只递增信号） */
  useEffect(() => {
    if (!setupDone) return
    return window.api?.onNavigate((target) => {
      if (target === 'inspiration') {
        setPage('home')
        setInspirationSignal((n) => n + 1)
      } else if (target === 'editor' || target === 'home' || target === 'settings') {
        setPage(target)
      }
    })
  }, [setupDone])

  /**
   * 助手往工程会话投了交接卡：编辑器先打开事件镜子再接这一帧。
   * 主会话的 feed 只有 open / 在跑 时才挂 SSE，外部起的 run 不推就会静默丢帧。
   */
  useEffect(() => {
    if (!setupDone) return
    return window.api?.onAssistantHandoff(() => {
      agentFeed.setOpen(true)
      void agentFeed.refreshStatus()
    })
  }, [setupDone])

  /**
   * 外部（HTTP / MCP / 助手直接调主进程）起的 run：把会话镜子切到那个工程并挂上事件流。
   * 以前只有助手交接有广播，普通 /agent/run 的帧只落盘，用户要重进工程才看得见。
   */
  useEffect(() => {
    if (!setupDone) return
    return window.api?.onAgentRunStarted((info) => {
      if (!info.dir || info.dir !== currentDir) return
      agentFeed.setBinding(info.dir)
      agentFeed.setOpen(true)
      void agentFeed.refreshStatus()
    })
  }, [setupDone, currentDir])

  /** 把当前页面报给主进程：助手靠 get_ui_context 回答「你现在在哪」 */
  useEffect(() => {
    if (!setupDone) return
    reportUi({
      page: page === 'settings' ? 'settings' : page,
      dialog: page === 'settings' ? '设置' : null,
      projectDir: currentDir
    })
  }, [setupDone, page, currentDir])

  const openSettings = (from: 'home' | 'editor'): void => {
    setSettingsFrom(from)
    setPage('settings')
  }

  /**
   * S0 的规矩：从首页进了编辑器，这条讨论就如实作废（任务书归档，不做跨页找回）。
   * 挂在页面切换上而不是组件卸载上：StrictMode 双挂载会把刚开的会话当场掐掉。
   * 去设置页不算切走——中途配个 key 回来还能接着谈；交接跳编辑器时状态已绑工程，这里自动放行。
   */
  const prevPage = useRef(page)
  useEffect(() => {
    const from = prevPage.current
    prevPage.current = page
    if (from === 'home' && page === 'editor') void agentFeed.leaveHome()
  }, [page])

  /**
   * 设置页是盖在来源页上的覆盖层，**来源页不卸载**。
   *
   * 以前 `page === 'settings'` 时编辑器整个从 DOM 摘掉，回来等于重新进工程：播放头回 0、
   * 预览 iframe 重跑一遍 8 秒加载、时间轴选中与对话草稿全丢。可「去配个 key / 换个主题」
   * 不是退出工程，这些状态都该原样留着。隐藏用 visibility（不是 display:none）：
   * iframe 的舞台尺寸在加载那一刻就定死，display:none 会把它量成 0×0，回来就是黑屏。
   */
  const inSettings = page === 'settings'
  const showEditor = page === 'editor' || (inSettings && settingsFrom === 'editor')
  const showHome = page === 'home' || (inSettings && settingsFrom === 'home')
  const hiddenUnder = inSettings ? ' invisible pointer-events-none' : ''

  return (
    <ThemeProvider>
      <div className="flex h-full flex-col">
        <TitleBar />
        {!setupDone ? (
          <div className="min-h-0 flex-1">
            <SetupPage onReady={() => setSetupDone(true)} />
          </div>
        ) : (
          <main className="relative min-h-0 flex-1">
            {showHome && (
              <div className={`h-full${hiddenUnder}`}>
                <HomePage
                  onEnterEditor={() => setPage('editor')}
                  onSettings={() => openSettings('home')}
                  onLocalCreateBegin={onLocalCreateBegin}
                  onLocalCreateDone={onLocalCreateDone}
                  inspirationSignal={inspirationSignal}
                />
              </div>
            )}
            {showEditor && (
              <div className={`h-full${hiddenUnder}`}>
                <StudioPage
                  key={currentDir ?? 'none'}
                  active={!inSettings}
                  onHome={() => setPage('home')}
                  onSettings={() => openSettings('editor')}
                />
              </div>
            )}
            {inSettings && (
              <div className="page-overlay absolute inset-0 z-20">
                <SettingsPage onBack={() => setPage(settingsFrom)} />
              </div>
            )}
          </main>
        )}
        {/* 鹿溪助手常在：挂在页面切换之外，首页/编辑器/设置/灵感库都能看见并指挥 */}
        {setupDone && <LuxiAssistant />}
      </div>
    </ThemeProvider>
  )
}

export default App
