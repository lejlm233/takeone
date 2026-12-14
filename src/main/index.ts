import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { writeFileSync } from 'fs'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { LoopbackApi } from './http.ts'
import { registerSetupRoutes } from './setup/routes.ts'
import { findChromeForTesting } from './setup/deps.ts'
import { SettingsStore } from './settings.ts'
import { ProjectService } from './project/store.ts'
import { registerProjectRoutes } from './project/routes.ts'
import { PromoService } from './promo.ts'
import { isSameDay } from '../shared/promo.ts'
import { AccountService } from './account/service.ts'
import { registerAccountRoutes } from './account/routes.ts'
import type { TokenCrypto } from './account/service.ts'
import { UsageHeatmapService } from './usage.ts'
import { registerUsageRoutes } from './usage-routes.ts'
import { safeStorage } from 'electron'
import { AgentService } from './agent/service.ts'
import { migrateSessionKeys, sessionKeyOf } from './agent/session.ts'
import { loadAgentRules } from './agent-rules.ts'
import {
  registerAgentRoutes,
  registerInspirationAgentRoutes,
  registerAssistantRoutes
} from './agent/routes.ts'
import { UiContextStore } from './ui/context.ts'
import { registerUiRoutes } from './ui/routes.ts'
import { registerExtensionRoutes, installedCardExtensions } from './extensions.ts'
import { registerAboutRoute } from './about.ts'
import { registerUpdateRoute } from './update.ts'
import { InspirationStore } from './inspiration/store.ts'
import { registerInspirationRoutes } from './inspiration/routes.ts'
import { registerSkillRoutes } from './skills/routes.ts'
import { builtinStylesRoot, resolvePosterRoot } from './skills/library.ts'
import { registerBuildRoutes } from './skills/build-routes.ts'
import { StudioService } from './skills/project.ts'
import { setShowreelBundledRoot } from './skills/locate.ts'
import { SHOWREEL_SAMPLES_ENV, appSamplesRoot } from './skills/audio-tier.ts'
import { ReviewService } from './skills/verify.ts'
import { StageService } from './skills/stage.ts'
import { WorkspaceManager } from './preview/workspace.ts'
import { assistantArchiveDaysOf, resumeTargetOf } from '../shared/settings-schema.ts'

let backend: LoopbackApi | null = null
let backendPort = 0
let studio: StudioService | null = null
let workspace: WorkspaceManager | null = null

/** GPU 事实给 preflight 用；查询失败如实降级成文案，不抛（软件渲染也能跑，只是慢） */
function describeGpu(): string {
  try {
    // getGPUFeatureStatus 的枚举只有 enabled/software/unavailable/blocklisted 等，
    // 没有 'accel' 开头的值——软件渲染时会出现 software / software_active
    const vals = Object.values(app.getGPUFeatureStatus()).map(String)
    if (vals.some((v) => v.startsWith('software') || v === 'unavailable'))
      return '软件渲染（预览与渲染会偏慢）'
    if (vals.some((v) => v.startsWith('enabled'))) return '硬件加速可用'
    return 'GPU 加速状态未知（不影响使用，仅影响性能）'
  } catch {
    return 'GPU 状态查询失败（不影响使用，仅影响性能）'
  }
}

function createWindow(): void {
  // Create the browser window
  const mainWindow = new BrowserWindow({
    // useContentSize：给定的是网页内容尺寸（页面布局按视口算，这样 min 尺寸才能精确兜住 lg 断点）
    useContentSize: true,
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 720,
    center: true,
    // 标题栏自绘（VS Code 在 Windows 上的同款方案）：hidden 去掉系统标题栏但保留原生
    // 缩放边框/贴边分屏/Win11 圆角，最小化/最大化/关闭由渲染层自绘按钮走 IPC（win: 前缀）
    titleBarStyle: 'hidden',
    show: false,
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      additionalArguments: [`--takeone-port=${backendPort}`]
    }
  })

  // 最大化状态推给渲染层：自绘的「最大化/还原」按钮要跟着切图标
  mainWindow.on('maximize', () => mainWindow.webContents.send('win:maximize-state', true))
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('win:maximize-state', false))

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.takeone.app')

  // M1：回环 HTTP API 先于窗口起（renderer 一挂载就能打 /setup/status）
  // P6：内部 AI 的规则表先装载——名单/上限读不到就锁死读写通道并点名原因，绝不回一份宽表
  {
    const r = loadAgentRules(app.getAppPath(), app.getPath('userData'))
    if (r.error) console.error(`[takeone] 规则表装载失败，源码读写通道已关闭：${r.error}`)
  }
  backend = new LoopbackApi()
  registerSetupRoutes(backend, {
    userDataDir: app.getPath('userData'),
    gpuSummaryProvider: describeGpu,
    getTts: () => ({ provider: 'edge', ...settings.load().tts })
  })
  // 关于页（GET /system/about）：版本、运行时与第三方引用清单（清单单源在 shared/about.ts）
  registerAboutRoute(backend, app)
  // 检查更新（GET /system/update-check）：云端版本检查，双域回落；只比版本不自动装
  registerUpdateRoute(backend, app)

  // M2：工程与设置（文件系统即数据库；契约走同一 HTTP 入口）
  const settings = new SettingsStore(app.getPath('userData'))
  const projects = new ProjectService(settings, app.getPath('userData'))
  // 灵感库：全局清单落 <userData>/inspirations.json；工程名称标签只是展示，不读登记表也不碰工程侧契约
  const inspirationStore = new InspirationStore(app.getPath('userData'))
  registerInspirationRoutes(backend, inspirationStore, {
    appPath: app.getAppPath(),
    // 灵感库是全局长寿数据，外接 AI 走 MCP 也会写：落盘就推一次，弹窗不必重开才看见
    onChanged: () => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('inspirations:changed')
      }
    }
  })
  // 目录键统一口径后，把登记表里各工程的存量会话目录搬到新键下（幂等，改名失败下次再试）。
  // 放在启动恢复之前：resume 打开工程第一件事就是按 key 读会话。
  migrateSessionKeys(
    join(app.getPath('userData'), 'agent', 'sessions'),
    [...(settings.load().projectPaths ?? []), settings.lastProjectDir].filter(Boolean)
  )
  /**
   * M22 启动恢复：上次在做哪条片子，打开应用就在哪（设置页「启动」页可关）。
   * 放在 listen 之前——窗口一加载读到的 status 就有 current，renderer 首帧直接进编辑器；
   * MCP 宿主一接手也能立刻拿到工程，不用先等人在界面上点一下。
   */
  const resumeDir = resumeTargetOf(settings.load())
  if (resumeDir) {
    try {
      projects.open(resumeDir)
      console.log(`[takeone] 已恢复上次的工程：${resumeDir}`)
    } catch (e) {
      // 目录被删、移动盘没插、project.json 坏了——启动不是报错的时机，安静退回首页。
      // lastProjectDir 不清：盘插回来下次还能恢复，让人为此重新点一次没有意义。
      console.warn(
        `[takeone] 上次的工程打不开，停在首页：${e instanceof Error ? e.message : String(e)}`
      )
    }
  }
  // P2：技能出片链（进程编排 + 工程索引）与工作区子视图沙箱
  // P3：build/verify 终态自动喂给 ReviewService 记一轮机器验收；两者互相引用，用延迟赋值解开
  let reviewService: ReviewService | null = null
  // 技能完全内置（2026-11-06）：motion-showreel 随包分发，启动时把包内根注入定位器。
  // 打包态 resources/** 已 asarUnpack，指到 app.asar.unpacked 下的真文件路径；
  // 开发态 app.getAppPath() 就是仓库根。
  setShowreelBundledRoot(
    app.isPackaged
      ? join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'motion-showreel')
      : join(app.getAppPath(), 'resources', 'motion-showreel')
  )
  // P5-5：Tone 采样包放应用自有目录。技能侧读的是 `SHOWREEL_SAMPLES ?? <技能>/scripts/samples`，
  // 而 runner 用 `{...process.env, ...cmd.env}` 起子进程，所以这里设一次，主链与长片的 tone 档都跟着走。
  if (!process.env[SHOWREEL_SAMPLES_ENV])
    process.env[SHOWREEL_SAMPLES_ENV] = appSamplesRoot(app.getPath('userData'))
  // 渲染浏览器同理：运行时下载的 Chrome for Testing 落在 <userData>/runtime/chrome，
  // 技能侧 launch() 只认 CHROME_PATH。Playwright 自带的 Chromium 没有 H.264/H.265，
  // 不把这个路径递下去，含视频素材的镜头就会静默渲染成黑帧。
  // 用户自己设过 CHROME_PATH 就不动——那是他明确指定的浏览器。
  if (!process.env.CHROME_PATH) {
    const cft = findChromeForTesting(app.getPath('userData'))
    if (cft) process.env.CHROME_PATH = cft
  }
  const studioService = new StudioService(
    projects,
    // 技能已内置：不再从设置读技能根；这个参数只剩测试注入用
    () => undefined,
    undefined,
    (dir, result) => {
      try {
        reviewService?.recordBuild(dir, result)
      } catch (e) {
        console.warn(`[takeone] 审核报告落盘失败：${e instanceof Error ? e.message : String(e)}`)
      }
    },
    // 热力图「出片成功 +1」：build() 的 qa 过 + final.mp4 落地、buildLong() 的 accepted + 成片在
    () => usageService.increment()
  )
  reviewService = new ReviewService(projects, studioService, app.getPath('userData'))
  // 工作室模式：阶段只从磁盘事实推导，闸门落 studio/gates.json（宿主写，AI 只读）
  const stageService = new StageService({
    projects,
    studio: studioService,
    review: reviewService
  })
  // 工作区只负责把主窗口导到 StudioPage，不再启动 editor.mjs 或任何导出后端
  const workspaceManager = new WorkspaceManager()
  studio = studioService
  workspace = workspaceManager
  // 参考库（随包内置的风格图鉴）：list_extensions / read_ref 只读通道
  registerExtensionRoutes(backend, {
    userDataDir: app.getPath('userData'),
    appPath: app.getAppPath()
  })
  // M14：内部 AI（pi harness）——单 run 状态机在进程内，UI 只走 /agent/* 这一组路由
  const agentService = new AgentService({
    projects,
    studio: studioService,
    review: reviewService,
    stage: stageService,
    getAgent: () => ({ provider: 'openai', ...settings.load().agent }),
    getTts: () => ({ provider: 'edge', ...settings.load().tts }),
    userDataDir: app.getPath('userData'),
    appPath: app.getAppPath(),
    log: (m) => console.log(`[takeone-agent] ${m}`)
  })
  // 推荐入口：云端 listPromoLinks 返回契约内容才激活（双域回落、失败/空列表一律隐藏）；
  // settings.promoSourceUrl 配了则以它为唯一源，没配走内置云端双域（promo.ts 里全是兜底，不抛）
  const promoService = new PromoService(() => settings.promoSourceUrl, app.getPath('userData'))
  // 使用热力图（设置·账号页的创作热力）：出片成功 + 导入素材按本地日历天 +1，
  // 落盘 usage-heatmap.json；登录后与 takeone-auth 聚合同步（独立集合 takeone_heatmap，
  // 与 lazyfilm 的 user_heatmap 物理隔离——红线见 shared/usage.ts 头注）
  const usageService = new UsageHeatmapService(app.getPath('userData'), globalThis.fetch, () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('usage:changed')
    }
  })
  // 账号登录（支付宝扫码 + 邮箱）：token 只住主进程，safeStorage（Windows DPAPI）加密优先，
  // 不可用降级明文落 account.json 并标注 encrypted:false——全仓第一个加密存储先例
  const encAvailable = safeStorage.isEncryptionAvailable()
  const accountCrypto: TokenCrypto = {
    isEncrypted: encAvailable,
    encrypt: encAvailable
      ? (s) => safeStorage.encryptString(s).toString('base64')
      : (s) => s,
    decrypt: encAvailable
      ? (s) => {
          try {
            return safeStorage.decryptString(Buffer.from(s, 'base64'))
          } catch {
            return s // 降级明文存的串不是合法密文，原样返回（坏 token 云端自会拒）
          }
        }
      : (s) => s
  }
  const accountService = new AccountService(app.getPath('userData'), accountCrypto, globalThis.fetch, (state) => {
    // 登录态是全窗口事实：设置页登出/登录/换号后，不卸载的首页立刻跟上
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('account:changed', state)
    }
    // 登录边沿（false→true）触发热力图云端同步：register/alipay/password 三条
    // 路径都汇到 saveSession → 这里，一处覆盖全部；登出不反向清云端数据
    const loggedIn = accountService.authHeaders() !== null
    if (loggedIn && !lastLoggedIn) {
      void usageService.syncCloud(accountService.authHeaders())
    }
    lastLoggedIn = loggedIn
  })
  // 边沿检测的初值：构造里 loadSession 恢复的登录态不走 onChanged，启动即登录也要补同步
  let lastLoggedIn = accountService.authHeaders() !== null
  if (lastLoggedIn) void usageService.syncCloud(accountService.authHeaders())
  // 支付宝扫码 = 浏览器授权流：系统浏览器打开官方授权页（不弹应用内新窗口），
  // 回调经云端 takeone-auth-callback 中转，轮询收敛成登录态
  registerAccountRoutes(backend, accountService, {
    openExternal: (url) => void shell.openExternal(url),
    appPath: app.getAppPath()
  })
  registerUsageRoutes(backend, usageService)
  registerProjectRoutes(backend, projects, {
    getProjectsDir: () => settings.projectsDir,
    saveProjectsDir: (dir) => settings.save({ projectsDir: dir }),
    // M22 启动恢复：开关与「上次打开的工程」；关掉开关不删记录，下次打开还能立刻回到原处
    getResumeLastProject: () => settings.resumeLastProject,
    saveResumeLastProject: (on) => settings.save({ resumeLastProject: on }),
    getLastProjectDir: () => settings.lastProjectDir,
    // M23 推荐入口：链接配在设置页「通用」，拉到契约内容首页与设置页的推荐卡才出现
    getPromoSourceUrl: () => settings.promoSourceUrl,
    savePromoSourceUrl: (url) => settings.savePromoSourceUrl(url),
    // 推荐卡「当天关闭」：源状态（service 5 分钟缓存）之上现算 dismissedToday——
    // dismiss 落 settings 后下一次拉取立即生效，不用等缓存过期
    promoState: (refresh) =>
      promoService.state(refresh).then((s) => ({
        ...s,
        dismissedToday: isSameDay(settings.promoDismissedAt, Date.now())
      })),
    dismissPromo: () => settings.dismissPromo(),
    // 配音缺省档：Edge 晓晓快档（免费、带词级时间戳）；设置页可切 silent/doubao/http
    getTts: () => ({ provider: 'edge', ...settings.load().tts }),
    saveTts: (tts) => settings.save({ tts }),
    // 内部 AI 缺省档：stub（无 key 空跑固定计划，同 TTS 的 silent）；key 只在主进程流通
    getAgent: () => ({ provider: 'openai', ...settings.load().agent }),
    saveAgent: (agent) => settings.save({ agent }),
    // 卡片里列内置风格图鉴的本地路径，让 AI 读参考而不是自己造轮子
    listExtensions: () => installedCardExtensions(app.getAppPath()),
    // 最近落过的片风格：create-card 定调避重（cap 5，settings.json 内部字段）
    recentStyles: () => settings.load().recentStyles ?? [],
    noteStyle: (project, style) => {
      const cur = settings.load()
      const rest = (cur.recentStyles ?? []).filter((r) => r.project !== project)
      settings.save({
        recentStyles: [{ project, name: style.name, mood: style.mood }, ...rest].slice(0, 5)
      })
    },
    // M18：打开工程顺带清扫过期的内部 AI 过程记录（会话/任务书/run 账），刚打开这条不动；
    // 2026-11-08 实战：MCP open_project 后窗口停在别的页没跟过来——nav:editor 直接推，别全押轮询
    onProjectOpened: (dir) => {
      agentService.sweepStale(Date.now(), dir)
      workspaceManager.open({ studioDir: studioService.studioDirAt(dir) ?? dir })
    },
    // 回主页 = 退出工程：工作区状态先清，在跑的出片也停，
    // 免得旧工程目录还被进程占着、用户切了工程它还在写（Windows 上会直接 EPERM）
    onProjectClosed: () => {
      workspaceManager.close()
      try {
        studioService.cancel()
      } catch (e) {
        console.warn(
          `[takeone] 退出工程时取消出片失败：${e instanceof Error ? e.message : String(e)}`
        )
      }
    },
    // 复制工程要拷 studio/ 源码：出片正在写这个目录时先拒，避免新工程拿到半截产物
    isBuildRunning: () => studioService.status().build.state === 'running',
    // 热力图「导入素材 +1」：文件落进工程台账即算（record.error 只代表探测失败）
    onMediaImported: () => usageService.increment()
  })
  /** 广播给所有窗口：外部起的 run 要让渲染层把会话镜子切过去并接上事件流 */
  const notify = (channel: string, payload?: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    }
  }
  registerAgentRoutes(backend, agentService, {
    // MCP 桥脚本随应用走：设置页「MCP」页把它拼进宿主配置原文（桥自己找端口文件）
    mcpBridgePath: join(app.getAppPath(), 'mcp', 'index.ts'),
    onRunStarted: (info) => notify('agent:run-started', info)
  })
  // 灵感库弹窗的专属会话：另起一个 AgentService 实例，主会话与它能真正同时跑。
  // 不复用上面的实例是因为它是单 run 状态机；拆成 per-session Map 会动到已稳定的出片与审批链路。
  const inspirationAgentService = new AgentService({
    projects,
    studio: studioService,
    review: reviewService,
    getAgent: () => ({ provider: 'openai', ...settings.load().agent }),
    getTts: () => ({ provider: 'edge', ...settings.load().tts }),
    userDataDir: app.getPath('userData'),
    appPath: app.getAppPath(),
    getInspiration: (id) => inspirationStore.load().items.find((i) => i.id === id) ?? null,
    log: (m) => console.log(`[takeone-inspiration-agent] ${m}`)
  })
  registerInspirationAgentRoutes(backend, inspirationAgentService)

  // ===== 鹿溪助手（全局常驻）=====
  // 第三个 AgentService 实例：不绑工程、跨页面常驻、可与工程会话并行。
  // UI 上下文槽由渲染层上报，GET/POST /ui/context 与助手工具读同一份。
  const uiContext = new UiContextStore()
  registerUiRoutes(backend, uiContext)
  const appControl = {
    navigate: (target: 'home' | 'editor' | 'settings' | 'inspiration'): void => {
      if (target === 'editor') {
        const dir = projects.status().current?.dir
        workspaceManager.open({ studioDir: dir ? studioService.studioDirAt(dir) ?? dir : '' })
        return
      }
      notify('nav:page', target)
    },
    createProject: (args: {
      name?: string
      format: string
      size?: string
      styleSlug?: string
    }): { dir: string; name: string } => {
      const created = projects.create(
        args.name ?? '',
        args.format as Parameters<typeof projects.create>[1],
        args.styleSlug ? { slug: args.styleSlug } : undefined,
        args.size
      )
      const dir = projects.status().current?.dir ?? ''
      // create() 已 adopt 为 current；显式 open 一次让 onProjectOpened 把窗口导进编辑器
      projects.open(dir)
      return { dir, name: created.name }
    },
    openProject: (dir: string): { dir: string; name: string } => {
      const opened = projects.open(dir)
      return { dir, name: opened.name }
    },
    closeProject: (): void => {
      projects.close()
      notify('nav:page', 'home')
    },
    listProjects: (): unknown => projects.status()
  }
  const projectAgent = {
    handoff: (
      dir: string,
      card: { title: string; goal: string; brief?: string; note?: string },
      from: string
    ): void => {
      const prompt = [
        card.title,
        card.goal,
        card.brief ? `要点：\n${card.brief}` : '',
        card.note ? `提醒：${card.note}` : ''
      ]
        .filter(Boolean)
        .join('\n\n')
      agentService.postCard(dir, card, from)
      notify('assistant:handoff')
      const s = agentService.status()
      // 同工程已有活跑着：卡已进事件流，这句话注入当前轮，不再另起一条（重复交接的防呆）
      if ((s.state === 'running' || s.state === 'waiting_approval') && s.dir === dir) {
        agentService.steer(prompt)
        return
      }
      agentService.start({
        prompt,
        dir,
        role: 'supervisor',
        sessionKey: sessionKeyOf({ kind: 'project', dir })
      })
    },
    direct: (dir: string, text: string): 'steered' | 'started' | 'busy' => {
      const s = agentService.status()
      if (s.state === 'running' || s.state === 'waiting_approval') {
        // 只注入同一个工程：别的工程的 run 在跑时 steer 会把这句话送错人
        return s.dir === dir && agentService.steer(text).ok ? 'steered' : 'busy'
      }
      agentService.start({
        prompt: text,
        dir,
        role: 'supervisor',
        sessionKey: sessionKeyOf({ kind: 'project', dir })
      })
      notify('assistant:handoff')
      return 'started'
    },
    status: (dir: string): { state: string; hasRun: boolean } => {
      const s = agentService.status()
      return { state: s.state, hasRun: s.dir === dir }
    }
  }
  const assistantService = new AgentService({
    projects,
    studio: studioService,
    review: reviewService,
    stage: stageService,
    getAgent: () => ({ provider: 'openai', ...settings.load().agent }),
    getTts: () => ({ provider: 'edge', ...settings.load().tts }),
    userDataDir: app.getPath('userData'),
    appPath: app.getAppPath(),
    getInspiration: (id) => inspirationStore.load().items.find((i) => i.id === id) ?? null,
    getUiContext: () => uiContext.get(),
    getAssistantArchiveDays: () =>
      assistantArchiveDaysOf(settings.load().agent ?? { provider: 'stub' }),
    appControl,
    projectAgent,
    log: (m) => console.log(`[takeone-assistant] ${m}`)
  })
  registerAssistantRoutes(backend, assistantService)
  // P2 出片链 + P3 审核 / 确定性：写侧与 SSE 独立成组，不塞进只读的 skills/routes.ts
  registerBuildRoutes(backend, {
    studio: studioService,
    projects,
    workspace: workspaceManager,
    review: reviewService,
    stage: stageService
  })
  // 风格底座：海量风格卡文本 + 99 张海报全部内置随包（海报 CC BY 4.0 已署名）。
  // 海报根只认随包目录：别的用户没有 lemo 库，本机旧库还会盖掉随包新图，一律不扫
  registerSkillRoutes(backend, {
    stylesRoot: builtinStylesRoot(app.getAppPath()),
    posterRoot: resolvePosterRoot(app.getAppPath())
  })
  // 文件夹选择是窗口能力，走 IPC（不属业务契约，见 project/routes.ts 头注）
  ipcMain.handle('dialog:select-directory', async () => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = {
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  // 打开输出文件夹（账本左侧图标）：shell.openPath 成功回空串，失败回错误串。
  // 只收 renderer 给的路径；目录是否存在由 shell 反馈，IPC 本身不读盘。
  ipcMain.handle('shell:open-folder', async (_e, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || !folderPath) return '没有可打开的文件夹'
    try {
      return await shell.openPath(folderPath)
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  })

  backendPort = await backend.listen()
  console.log(`[takeone] loopback api on http://127.0.0.1:${backendPort}`)
  // MCP 桥靠端口文件找到后端（stdio 进程拿不到 Electron 的内存状态）；端口每次都变，启动即覆盖
  try {
    writeFileSync(join(app.getPath('userData'), 'loopback-port.txt'), String(backendPort), 'utf8')
  } catch (e) {
    console.warn(
      `[takeone] 端口文件写不了（MCP 桥要手配 TAKEONE_API=http://127.0.0.1:${backendPort}）：${e}`
    )
  }

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  // 自绘标题栏的窗口控制（fire-and-forget；窗口取自事件来源，多窗口时各归各）
  ipcMain.on('win:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.on('win:toggle-maximize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

/** 应用退出：工作区服务与出片进程树必须跟着收，不留孤儿 node/ffmpeg（A6 的运行时兜底） */
app.on('will-quit', () => {
  workspace?.close()
  studio?.dispose()
  backend?.close()
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
