import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  IconArrowLeft,
  IconCircleCheck,
  IconCircleX,
  IconCopy,
  IconCpu,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconFolderCog,
  IconInfoCircle,
  IconLoader2,
  IconLogout,
  IconMicrophone,
  IconMoon,
  IconPalette,
  IconPencil,
  IconPlayerPlay,
  IconPlugConnected,
  IconPlus,
  IconPuzzle,
  IconRefresh,
  IconRobot,
  IconSparkles,
  IconSun,
  IconTrash,
  IconUser,
  IconX
} from '@tabler/icons-react'
import { useTheme } from '../theme/ThemeProvider'
import { CARD_ALPHA_MAX, CARD_ALPHA_MIN, THEMES } from '../theme/themes'
import { BACKGROUNDS } from '../theme/backgrounds'
import { cn } from '../lib/utils'
import {
  fetchAbout,
  fetchDiskInfo,
  fetchMcpInfo,
  fetchPreflight,
  type DiskInfo,
  fetchSetupStatus,
  streamInstall,
  testAgent,
  testVoice,
  type McpInfo,
  type VoiceTestResult
} from '../lib/backend'
import { projectsApi } from '../lib/projects'
import { agentFeed } from '../lib/agent'
import type {
  AgentModelPatch,
  AgentThinkingLevel,
  PublicAgentModel,
  PublicSettings,
  TtsSettings
} from '../../../shared/settings-schema.ts'
import {
  AGENT_THINKING_LEVELS,
  AGENT_THINKING_LABELS,
  CHIEF_ROLE_ID,
  thinkingLabelOf
} from '../../../shared/settings-schema.ts'
import {
  contextWindowOf,
  detectModelPreset,
  thinkingLevelsOf,
  type ModelCatalogEntry
} from '../../../shared/model-catalog.ts'
import { AGENT_ROLE_CARDS } from '../../../shared/agent-contract.ts'
import { CrewCards } from '../components/CrewCards'
import { AvatarBubble } from '../components/AvatarBubble'
import { LoginModal } from '../components/LoginModal'
import { PromoCard } from '../components/PromoCard'
import { UpdateModal } from '../components/UpdateNotice'
import { useUpdateCheck } from '../lib/update'
import { UsageHeatmapCard } from '../components/UsageHeatmapCard'
import { crewCard, type CrewRoleId } from './crew-cards'
import type { AboutInfo } from '../../../shared/about.ts'
import type { AccountState } from '../../../shared/account.ts'
import type { InstallEvent, PreflightReport, SetupStatus } from '../../../shared/setup-protocol.ts'
import { formatBytes } from '../../../shared/setup-logic.ts'
import { VOICE_TOOLS } from '../../../shared/voice-catalog.ts'

const inputCls =
  'min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-primary'

/** 左栏导航项：以后可设置的内容变多就往这里加一条，内容区自动跟上 */
const SECTIONS = [
  { id: 'theme', label: '外观', icon: IconPalette },
  { id: 'general', label: '通用', icon: IconFolderCog },
  { id: 'account', label: '账号', icon: IconUser },
  { id: 'models', label: '模型', icon: IconCpu },
  { id: 'agent', label: '角色', icon: IconRobot },
  { id: 'tts', label: '配音', icon: IconMicrophone },
  { id: 'mcp', label: 'MCP', icon: IconPlugConnected },
  { id: 'runtime', label: '运行时', icon: IconPuzzle },
  { id: 'about', label: '关于', icon: IconInfoCircle }
] as const
type SectionId = (typeof SECTIONS)[number]['id']

/** Switch 开关（通用页的启动恢复等布尔项）：轨道 + 滑块，比开/关两只按钮省地方 */
function Switch({
  checked,
  disabled,
  label,
  onChange
}: {
  checked: boolean
  disabled?: boolean
  label: string
  onChange: (next: boolean) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-primary' : 'bg-muted-foreground/30'
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
          checked ? 'left-[22px]' : 'left-0.5'
        }`}
      />
    </button>
  )
}

/** 字节人话：设置页磁盘卡只显示 B/KB/MB/GB/TB，别让人数零 */
function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

/** 设置页回显的 agent 形状（apiKey 已被后端摘成 keySet） */
type AgentView = PublicSettings['agent']

/** 模型页的编辑草稿：回显体 + 一个只进不出的 key 输入框与清除标记 */
type ModelDraft = PublicAgentModel & {
  apiKeyInput: string
  clearKey: boolean
  priceIn: string
  priceOut: string
}

const emptyDraft = (id: string): ModelDraft => ({
  id,
  label: '',
  model: '',
  baseUrl: '',
  vision: false,
  thinking: 'off',
  keySet: false,
  apiKeyInput: '',
  clearKey: false,
  priceIn: '',
  priceOut: ''
})

const draftOf = (m: PublicAgentModel): ModelDraft => ({
  ...m,
  apiKeyInput: '',
  clearKey: false,
  priceIn: m.pricePerMTokens ? String(m.pricePerMTokens.input) : '',
  priceOut: m.pricePerMTokens ? String(m.pricePerMTokens.output) : ''
})

/** 窗口的人话（128K / 1M）：设置页只显示这个，别让人去数个十百千万 */
function formatWindow(tokens: number): string {
  if (!tokens) return '未设'
  if (tokens >= 1_000_000)
    return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`
  return String(tokens)
}

/**
 * 识别结果落进草稿（M20）：只在「换了系列」或用户点「用识别值」时整组重填。
 * 同系列内改模型名不重填——不然刚手改的窗口/价格会被打回去。
 */
function applyPreset(d: ModelDraft, preset: ModelCatalogEntry): ModelDraft {
  return {
    ...d,
    catalogKey: preset.key,
    baseUrl: preset.baseUrl ?? d.baseUrl,
    contextWindow: preset.contextWindow,
    thinkingLevels: [...preset.thinkingLevels],
    vision: Boolean(preset.vision),
    ...(preset.pricing
      ? { priceIn: String(preset.pricing.input), priceOut: String(preset.pricing.output) }
      : {})
  }
}

/** 草稿 → 提交体：key 留空 = 沿用旧值，clearKey = 明确清除；多余回显字段在这里丢掉 */
function patchOf(d: ModelDraft): AgentModelPatch {
  const priceIn = Number(d.priceIn)
  const priceOut = Number(d.priceOut)
  const priced =
    d.priceIn.trim() !== '' &&
    d.priceOut.trim() !== '' &&
    Number.isFinite(priceIn) &&
    Number.isFinite(priceOut)
  return {
    id: d.id,
    label: d.label.trim() || d.model?.trim() || '未命名模型',
    ...(d.baseUrl?.trim() ? { baseUrl: d.baseUrl.trim() } : {}),
    ...(d.model?.trim() ? { model: d.model.trim() } : {}),
    vision: Boolean(d.vision),
    ...(d.thinking ? { thinking: d.thinking } : {}),
    ...(d.contextWindow && d.contextWindow >= 1000
      ? { contextWindow: Math.round(d.contextWindow) }
      : {}),
    ...(d.thinkingLevels?.length ? { thinkingLevels: d.thinkingLevels } : {}),
    ...(d.catalogKey ? { catalogKey: d.catalogKey } : {}),
    ...(priced ? { pricePerMTokens: { input: priceIn, output: priceOut } } : {}),
    ...(d.apiKeyInput.trim() ? { apiKey: d.apiKeyInput.trim() } : {}),
    ...(d.clearKey ? { clearKey: true } : {})
  }
}

const newModelId = (): string =>
  `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

/** 设置页（整页）：左栏分类 + 内容区（ZCode 同款骨架）；返回按钮回到来源页 */
export function SettingsPage({ onBack }: { onBack: () => void }): React.JSX.Element {
  const {
    themeId,
    mode,
    setThemeId,
    setMode,
    bgId,
    setBackgroundId,
    cardAlpha,
    setCardAlpha,
    reduceMotion,
    setReduceMotion
  } = useTheme()
  const themes = Object.values(THEMES)
  // ===== 通用：工程默认目录 + 启动恢复 =====
  const [projectsDir, setProjectsDir] = useState('')
  /** 启动时恢复上次打开的工程（默认开）：关了就停在首页 */
  const [resumeLast, setResumeLast] = useState(true)
  const [resumeBusy, setResumeBusy] = useState(false)
  /** 工程目录所在盘的占用（通用页磁盘卡）：设置目录变化后跟着重取 */
  const [disk, setDisk] = useState<DiskInfo | null>(null)
  const [diskErr, setDiskErr] = useState('')
  // ===== 账号（支付宝扫码 + 邮箱两路径）：token 在主进程，这里只持展示字段 =====
  const [account, setAccount] = useState<AccountState | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [accountBusy, setAccountBusy] = useState(false)
  const [accountMsg, setAccountMsg] = useState('')
  /** 绑定邮箱表单：send-code 60s 倒计时 */
  const [bindEmail, setBindEmail] = useState('')
  const [bindCode, setBindCode] = useState('')
  const [bindCountdown, setBindCountdown] = useState(0)
  /** 设置/修改密码表单：hasPassword 的账号必须带旧密码 */
  const [newPassword, setNewPassword] = useState('')
  const [oldPassword, setOldPassword] = useState('')
  const [tts, setTts] = useState<TtsSettings>({ provider: 'edge' })
  const [doubaoKey, setDoubaoKey] = useState('')
  const [doubaoKeySet, setDoubaoKeySet] = useState(false)
  /** 缺省音色切到「自定义」：复刻音色 / 清单外音色还得能手填 voice_type */
  const [doubaoSelfVoice, setDoubaoSelfVoice] = useState(false)
  /** Key 输入框的小眼睛：默认密文，点一下明文核对（只影响回显，不影响存储） */
  const [showModelKey, setShowModelKey] = useState(false)
  const [showDoubaoKey, setShowDoubaoKey] = useState(false)
  const [savedTip, setSavedTip] = useState('')
  // ===== 模型（M18）：模型库 / 默认模型 / 透明计价；「角色」页只做分配 =====
  const [, setAgent] = useState<AgentView>({ provider: 'openai' })
  const [models, setModels] = useState<ModelDraft[]>([])
  const [defaultModelId, setDefaultModelId] = useState('')
  const [editing, setEditing] = useState<ModelDraft | null>(null)
  const [priceIn, setPriceIn] = useState('')
  const [priceOut, setPriceOut] = useState('')
  /** 助手会话归档天数：空串 = 用默认 7 天 */
  const [archiveDays, setArchiveDays] = useState('')
  const [modelTestBusy, setModelTestBusy] = useState('')
  const [modelTest, setModelTest] = useState<Record<string, string>>({})
  const [roleModels, setRoleModels] = useState<Record<string, string>>({})
  /** 角色×思考档（M20）：空串 = 跟随该模型的缺省档 */
  const [roleThinking, setRoleThinking] = useState<Record<string, string>>({})
  /** 角色页街机选人：非 null = 配置弹窗开着且这张卡高亮；关弹窗置 null 释放选中 */
  const [selectedCrew, setSelectedCrew] = useState<CrewRoleId | null>(null)
  /** 上下文压缩：触发比例（%）/ 绝对上限 / 尾部保留条数；空 = 用规则表缺省 */
  const [compactRatio, setCompactRatio] = useState('')
  const [compactMaxTokens, setCompactMaxTokens] = useState('')
  const [compactKeepRecent, setCompactKeepRecent] = useState('')
  // ===== 配音工具卡「测试」按钮 =====
  const [testBusyId, setTestBusyId] = useState('')
  /** 每个工具卡一条结果行；「失败：」开头的显示为错误色 */
  const [testResult, setTestResult] = useState<Record<string, string>>({})
  const [active, setActive] = useState<SectionId>('theme')
  // ===== 运行时：依赖清单 + 用户自己点下载 =====
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null)
  const [preflight, setPreflight] = useState<PreflightReport | null>(null)
  const [installBusy, setInstallBusy] = useState(false)
  const [installProgress, setInstallProgress] = useState<InstallEvent | null>(null)
  const [installLogs, setInstallLogs] = useState<string[]>([])
  const [installErr, setInstallErr] = useState('')
  const installAbortRef = useRef<AbortController | null>(null)
  // ===== MCP：宿主配置原文由主进程按安装路径现算，复制即用 =====
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null)
  const [mcpCopied, setMcpCopied] = useState(false)
  const [runtimeErr, setRuntimeErr] = useState('')
  // ===== 关于：版本 / 运行时 / 第三方引用（进页才拉一次） =====
  const [about, setAbout] = useState<AboutInfo | null>(null)
  const [aboutErr, setAboutErr] = useState('')
  /** 检查更新：挂设置页也静默查一次，「检查更新」按钮手动强制查 */
  const update = useUpdateCheck()

  /** 模型弹窗：Esc 关闭（点遮罩关闭由遮罩自己接）。只在弹窗开着时挂监听，关掉就摘。 */
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setEditing(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing])

  /** 角色配置弹窗：Esc = 关闭并释放选中（卡片全部退回灰度未选态） */
  useEffect(() => {
    if (!selectedCrew) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setSelectedCrew(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedCrew])

  const closeCrewConfig = (): void => setSelectedCrew(null)

  /** 再点一次已选中的卡 = 取消选中，dock 回到引导态（函数式更新，连续点击不读旧值） */
  const toggleCrew = (id: CrewRoleId): void => setSelectedCrew((cur) => (cur === id ? null : id))

  const loadRuntime = (): void => {
    // 不在这里同步清错误态：setState 全部走异步回调（react-hooks/set-state-in-effect）
    fetchSetupStatus()
      .then(setSetupStatus)
      .catch((e) => setRuntimeErr(e instanceof Error ? e.message : String(e)))
    fetchPreflight()
      .then(setPreflight)
      .catch((e) => setRuntimeErr(e instanceof Error ? e.message : String(e)))
  }

  useEffect(() => {
    loadRuntime()
    return () => installAbortRef.current?.abort()
  }, [])

  /** 缺失项由用户自己点下载：只装点的那一项，走首启同款 SSE，装完立刻重新检测 */
  const downloadRuntime = async (depId: string): Promise<void> => {
    setInstallBusy(true)
    setInstallProgress(null)
    setInstallLogs([])
    setInstallErr('')
    const controller = new AbortController()
    installAbortRef.current = controller
    try {
      await streamInstall(
        (ev) => {
          if (ev.kind === 'progress') setInstallProgress(ev)
          else if (ev.kind === 'log') setInstallLogs((prev) => [...prev, ev.line])
          else if (ev.kind === 'done') loadRuntime()
          else setInstallErr(ev.reason)
        },
        controller.signal,
        depId
      )
    } catch (e) {
      if (!controller.signal.aborted) setInstallErr(e instanceof Error ? e.message : String(e))
    } finally {
      installAbortRef.current = null
      setInstallBusy(false)
      setInstallProgress(null)
    }
  }

  useEffect(() => {
    void projectsApi
      .getSettings()
      .then((s) => {
        setProjectsDir(s.projectsDir)
        setResumeLast(s.resumeLastProject)
        setTts(s.tts)
        setDoubaoKeySet(s.doubaoKeySet)
        setAgent(s.agent)
        setModels((s.agent.models ?? []).map(draftOf))
        setDefaultModelId(s.agent.defaultModelId ?? s.agent.models?.[0]?.id ?? '')
        setRoleModels(s.agent.roleModels ?? {})
        setRoleThinking(s.agent.roleThinking ?? {})
        setCompactRatio(
          s.agent.compact?.ratio ? String(Math.round(s.agent.compact.ratio * 100)) : ''
        )
        setCompactMaxTokens(s.agent.compact?.maxTokens ? String(s.agent.compact.maxTokens) : '')
        setCompactKeepRecent(s.agent.compact?.keepRecent ? String(s.agent.compact.keepRecent) : '')
        setPriceIn(s.agent.pricePerMTokens ? String(s.agent.pricePerMTokens.input) : '')
        setPriceOut(s.agent.pricePerMTokens ? String(s.agent.pricePerMTokens.output) : '')
        fetchDiskInfo(s.projectsDir)
          .then(setDisk)
          .catch((e: unknown) => setDiskErr(e instanceof Error ? e.message : String(e)))
      })
      .catch(() => setProjectsDir(''))
  }, [])

  // MCP 配置原文进页即取：桥路径随安装位置变，不缓存
  useEffect(() => {
    fetchMcpInfo()
      .then(setMcpInfo)
      .catch(() => setMcpInfo(null))
  }, [])

  // 账号登录态：进页拉一次；之后的登出/绑定直接本地回填，不再反复打云端；
  // 主进程广播 account:changed（首页登录/别的途径变更）时整体替换
  useEffect(() => {
    projectsApi
      .accountState()
      .then((r) => setAccount(r.state))
      .catch(() => {
        // 账号位拉不到维持未知态，不拦设置页
      })
    return window.api?.onAccountChanged((state) => setAccount(state as AccountState))
  }, [])

  // 绑定邮箱验证码 60s 倒计时
  useEffect(() => {
    if (bindCountdown <= 0) return
    const t = setTimeout(() => setBindCountdown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [bindCountdown])

  /** 统一处理账号操作信封：errCode!=0 直接把云端人话文案亮出来 */
  function applyAccountOp(op: { errCode: number; errMsg?: string; state?: AccountState }): boolean {
    if (op.errCode !== 0) {
      setAccountMsg(op.errMsg || '操作失败，请稍后再试')
      return false
    }
    if (op.state) setAccount(op.state)
    return true
  }

  async function sendBindCode(): Promise<void> {
    if (!bindEmail.trim() || bindCountdown > 0) return
    setAccountMsg('')
    try {
      const op = await projectsApi.accountOp('/account/email/send-code', {
        email: bindEmail.trim(),
        scene: 'bindEmail'
      })
      if (op.errCode === 0) setBindCountdown(60)
      else setAccountMsg(op.errMsg || '发送失败')
    } catch (e) {
      setAccountMsg(e instanceof Error ? e.message : String(e))
    }
  }

  async function submitBindEmail(): Promise<void> {
    if (!bindEmail.trim() || !bindCode.trim()) {
      setAccountMsg('请填齐邮箱与验证码')
      return
    }
    setAccountBusy(true)
    setAccountMsg('')
    try {
      const ok = applyAccountOp(
        await projectsApi.accountOp('/account/email/bind', {
          email: bindEmail.trim(),
          code: bindCode.trim()
        })
      )
      if (ok) {
        setBindCode('')
        setBindCountdown(0)
        setAccountMsg('邮箱已绑定')
      }
    } catch (e) {
      setAccountMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setAccountBusy(false)
    }
  }

  async function submitSetPassword(): Promise<void> {
    if (!newPassword) {
      setAccountMsg('请输入新密码')
      return
    }
    if (account?.hasPassword && !oldPassword) {
      setAccountMsg('请输入当前密码')
      return
    }
    setAccountBusy(true)
    setAccountMsg('')
    try {
      const op = await projectsApi.accountOp('/account/password/set', {
        password: newPassword,
        ...(account?.hasPassword && oldPassword ? { oldPassword } : {})
      })
      if (applyAccountOp(op)) {
        setNewPassword('')
        setOldPassword('')
        setAccountMsg('密码已更新')
      }
    } catch (e) {
      setAccountMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setAccountBusy(false)
    }
  }

  async function doLogout(): Promise<void> {
    setAccountBusy(true)
    setAccountMsg('')
    try {
      const ok = applyAccountOp(await projectsApi.accountOp('/account/logout'))
      if (ok) {
        setBindEmail('')
        setBindCode('')
        setNewPassword('')
        setOldPassword('')
        setAccountMsg('')
      }
    } catch (e) {
      setAccountMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setAccountBusy(false)
    }
  }

  // 关于页信息：切到「关于」才拉一次（版本与运行时基本不变）
  useEffect(() => {
    if (active !== 'about' || about) return
    fetchAbout()
      .then(setAbout)
      .catch((e) => setAboutErr(e instanceof Error ? e.message : String(e)))
  }, [active, about])

  /** 工程默认目录即时保存：失焦或选完就落盘，不设单独的保存按钮 */
  const saveProjectsDir = async (dir: string): Promise<void> => {
    try {
      const s = await projectsApi.saveSettings({ projectsDir: dir.trim() })
      setProjectsDir(s.projectsDir)
      fetchDiskInfo(s.projectsDir)
        .then(setDisk)
        .catch((e: unknown) => setDiskErr(e instanceof Error ? e.message : String(e)))
      flash('已保存')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  const pickDir = async (): Promise<void> => {
    const dir = await window.api?.selectDirectory?.()
    if (dir) {
      setProjectsDir(dir)
      await saveProjectsDir(dir)
    }
  }

  const flash = (msg: string): void => {
    setSavedTip(msg)
    setTimeout(() => setSavedTip(''), 2500)
  }

  /** 配音参数即时保存：输入失焦就落盘（没有保存按钮，忘了点也不丢） */
  const saveTts = async (): Promise<void> => {
    try {
      const s = await projectsApi.saveSettings({
        tts: { ...tts, ...(doubaoKey ? { doubaoApiKey: doubaoKey } : {}) }
      })
      setTts(s.tts)
      setDoubaoKeySet(s.doubaoKeySet)
      setDoubaoKey('')
      flash('已保存')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  /**
   * 启动恢复开关：即时落盘，没有「保存」按钮。
   * 这类「下次启动才生效」的默认项，让人再点一次保存只会多一次忘点的机会。
   */
  const saveResume = async (on: boolean): Promise<void> => {
    setResumeBusy(true)
    setResumeLast(on) // 乐观：按钮当场响应，失败用后端回显回滚
    try {
      const s = await projectsApi.saveSettings({ resumeLastProject: on })
      setResumeLast(s.resumeLastProject)
      flash(on ? '已开启：下次启动直接回到上次的工程' : '已关闭：启动停在首页')
    } catch (e) {
      setResumeLast(!on)
      flash(e instanceof Error ? e.message : String(e))
    } finally {
      setResumeBusy(false)
    }
  }

  const setField = <K extends keyof TtsSettings>(key: K, value: TtsSettings[K]): void =>
    setTts((prev) => ({ ...prev, [key]: value }))

  /** 模型页回显统一入口：任何一次提交后都拿后端的回显重置草稿，避免本地与盘上漂移 */
  const applyEcho = (s: PublicSettings): void => {
    setAgent(s.agent)
    setModels((s.agent.models ?? []).map(draftOf))
    setDefaultModelId(s.agent.defaultModelId ?? s.agent.models?.[0]?.id ?? '')
    setRoleModels(s.agent.roleModels ?? {})
    setRoleThinking(s.agent.roleThinking ?? {})
    setCompactRatio(s.agent.compact?.ratio ? String(Math.round(s.agent.compact.ratio * 100)) : '')
    setCompactMaxTokens(s.agent.compact?.maxTokens ? String(s.agent.compact.maxTokens) : '')
    setCompactKeepRecent(s.agent.compact?.keepRecent ? String(s.agent.compact.keepRecent) : '')
    setPriceIn(s.agent.pricePerMTokens ? String(s.agent.pricePerMTokens.input) : '')
    setPriceOut(s.agent.pricePerMTokens ? String(s.agent.pricePerMTokens.output) : '')
    setArchiveDays(
      typeof s.agent.assistantArchiveDays === 'number' ? String(s.agent.assistantArchiveDays) : ''
    )
  }

  /**
   * 整表提交模型库 + 治理闸；roleModels / roleThinking 不在 patch 里，后端保持不动。
   * 不再送 provider：保存模型就是真实端点；没模型时后端直接把内部 AI 标成不可用（status.blockedReason）。
   */
  const commitModels = async (
    list: ModelDraft[] = models,
    def: string = defaultModelId
  ): Promise<PublicSettings> => {
    const price = { input: Number(priceIn), output: Number(priceOut) }
    const ratio = Number(compactRatio)
    const maxTokens = Number(compactMaxTokens)
    const keepRecent = Number(compactKeepRecent)
    const compactEmpty =
      compactRatio.trim() === '' &&
      compactMaxTokens.trim() === '' &&
      compactKeepRecent.trim() === ''
    const s = await projectsApi.saveSettings({
      agent: {
        models: list.map(patchOf),
        defaultModelId: def || list[0]?.id || '',
        // 空 = 恢复规则表缺省（null 明确表达「不覆盖」，不是「零」）
        compact: compactEmpty
          ? null
          : {
              ...(compactRatio.trim() !== '' && Number.isFinite(ratio)
                ? { ratio: ratio / 100 }
                : {}),
              ...(compactMaxTokens.trim() !== '' && Number.isFinite(maxTokens)
                ? { maxTokens }
                : {}),
              ...(compactKeepRecent.trim() !== '' && Number.isFinite(keepRecent)
                ? { keepRecent }
                : {})
            },
        pricePerMTokens:
          priceIn.trim() !== '' &&
          priceOut.trim() !== '' &&
          Number.isFinite(price.input) &&
          Number.isFinite(price.output)
            ? price
            : null,
        // 空串 = 恢复默认 7 天；0 = 永不归档
        assistantArchiveDays:
          archiveDays.trim() === '' ? null : Number.isFinite(Number(archiveDays)) ? Number(archiveDays) : null
      }
    })
    applyEcho(s)
    // 模型/Key 变了，「内部 AI 能不能用」也跟着变：刷一次状态，回首页时提示与发送钮立刻对上
    void agentFeed.refreshStatus()
    return s
  }

  /** 把正在编辑的草稿（含 key 输入框）并进整表：落盘与连通性测试都要测刚填的值 */
  const modelsWithDraft = (): ModelDraft[] => {
    if (!editing) return models
    return models.some((m) => m.id === editing.id)
      ? models.map((m) => (m.id === editing.id ? editing : m))
      : [...models, editing]
  }

  const saveModels = async (): Promise<void> => {
    try {
      await commitModels(modelsWithDraft())
      flash('模型已保存')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  const beginAdd = (): void => setEditing(emptyDraft(newModelId()))
  const beginEdit = (m: ModelDraft): void => setEditing({ ...m })

  const setDraft = <K extends keyof ModelDraft>(key: K, value: ModelDraft[K]): void =>
    setEditing((prev) => (prev ? { ...prev, [key]: value } : prev))

  /**
   * 模型 ID 变了就先识别（M20）：认到的系列与上次不同 → 整组重填
   * （端点 / 窗口 / 思考档 / 视觉 / 计价）。同系列内改 id 不重填，免得刚手改的值被打回。
   */
  const onModelIdChange = (value: string): void => {
    setEditing((prev) => {
      if (!prev) return prev
      const next: ModelDraft = { ...prev, model: value }
      const preset = detectModelPreset(value)
      if (!preset || preset.key === prev.catalogKey) return next
      return applyPreset(next, preset)
    })
  }

  /** 「用识别值」：把目录里的窗口/档位/端点/价格重新盖一遍（手改坏了有退路） */
  const applyDetected = (): void => {
    if (!editing) return
    const preset = detectModelPreset(editing.model, editing.baseUrl)
    if (preset) setEditing(applyPreset(editing, preset))
  }

  /** 勾/取消一档；至少要留「关」，否则等于把思考开关藏起来（关不掉也没得选） */
  const toggleDraftLevel = (lv: AgentThinkingLevel): void => {
    setEditing((prev) => {
      if (!prev) return prev
      const set = new Set(prev.thinkingLevels ?? [])
      if (set.has(lv)) set.delete(lv)
      else set.add(lv)
      const next = AGENT_THINKING_LEVELS.filter((x) => set.has(x))
      return { ...prev, thinkingLevels: next.length ? next : ['off'] }
    })
  }

  /** 弹窗「保存」：并进整表立刻落盘。key 输入框由后端回显复位，这里绝不提前清掉 */
  const applyDraft = async (): Promise<void> => {
    const d = editing
    if (!d) return
    const exists = models.some((m) => m.id === d.id)
    // patchOf() 只从 apiKeyInput 取 key：在这里清空 = 用户填的 key 永远不落盘（真机踩过）。
    // keySet 只用于列表上的「已保存」标记，提交后 applyEcho() 会按后端回显重算。
    const clean: ModelDraft = {
      ...d,
      keySet: exists
        ? d.clearKey
          ? false
          : d.keySet || Boolean(d.apiKeyInput.trim())
        : Boolean(d.apiKeyInput.trim())
    }
    const next = exists ? models.map((m) => (m.id === d.id ? clean : m)) : [...models, clean]
    try {
      await commitModels(next)
      setEditing(null)
      flash('模型已保存')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  const removeModel = async (id: string): Promise<void> => {
    const next = models.filter((m) => m.id !== id)
    const def = defaultModelId === id ? (next[0]?.id ?? '') : defaultModelId
    try {
      await commitModels(next, def)
      flash('已删除')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  const makeDefault = async (id: string): Promise<void> => {
    try {
      await commitModels(models, id)
      flash('已设为默认模型')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  /** 单条连通性测试：先落盘（测刚填的 key/端点，不测旧配置），再让后端真打一次 */
  const testModel = async (id: string): Promise<void> => {
    setModelTestBusy(id)
    setModelTest((prev) => ({ ...prev, [id]: '' }))
    try {
      await commitModels(modelsWithDraft())
      const r = await testAgent(id)
      setModelTest((prev) => ({
        ...prev,
        [id]: `通了 · ${r.provider}/${r.model} · 窗口 ${formatWindow(r.contextWindow)} · 思考 ${thinkingLabelOf(r.thinking)}（支持 ${r.thinkingLevels.map((lv) => thinkingLabelOf(lv)).join('/') || '—'}） · ${r.reply} · ${r.ms}ms`
      }))
    } catch (e) {
      setModelTest((prev) => ({
        ...prev,
        [id]: `失败：${e instanceof Error ? e.message : String(e)}`
      }))
    } finally {
      setModelTestBusy('')
    }
  }

  /**
   * 角色页：只存「总编默认模型 + 各角色覆盖 + 各角色思考档」，模型与凭证一律不在这里碰。
   * 下拉一改就存（patch 带刚选的值——setState 是异步的，不能等状态再读）。
   */
  const commitRoles = async (
    patch: {
      defaultModelId?: string
      roleModels?: Record<string, string>
      roleThinking?: Record<string, string>
    } = {}
  ): Promise<void> => {
    const defModel = patch.defaultModelId ?? defaultModelId
    const rModels = patch.roleModels ?? roleModels
    const rThinking = patch.roleThinking ?? roleThinking
    try {
      const s = await projectsApi.saveSettings({
        agent: {
          defaultModelId: defModel || models[0]?.id || '',
          roleModels: Object.fromEntries(
            AGENT_ROLE_CARDS.map((c) => [c.id, rModels[c.id]?.trim() ?? ''])
          ),
          roleThinking: Object.fromEntries(
            [CHIEF_ROLE_ID, ...AGENT_ROLE_CARDS.map((c) => c.id)].map((id) => [
              id,
              rThinking[id] ?? ''
            ])
          )
        }
      })
      applyEcho(s)
      flash('角色分配已保存')
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  const setRoleModel = (roleId: string, modelId: string): void =>
    setRoleModels((prev) => ({ ...prev, [roleId]: modelId }))

  const setRoleThinkingFor = (roleId: string, level: string): void =>
    setRoleThinking((prev) => ({ ...prev, [roleId]: level }))

  /** 这个角色实际会用哪条模型（空 = 跟随总编 = 默认条目） */
  const modelForRole = (roleId: string): ModelDraft | undefined => {
    const id = roleModels[roleId]?.trim() || defaultModelId
    return models.find((m) => m.id === id) ?? models[0]
  }

  /** 该角色模型的可用思考档（识别范围 + 条目里的显式范围）；没模型 = 全档 */
  const levelsForRole = (roleId: string): AgentThinkingLevel[] =>
    thinkingLevelsOf(modelForRole(roleId))

  /** 配音连通性测试：后端按该档真实合成一小段（不落盘不进工程），结果原样亮出来 */
  const runVoiceTest = async (id: VoiceTestResult['provider']): Promise<void> => {
    setTestBusyId(id)
    setTestResult((prev) => ({ ...prev, [id]: '' }))
    try {
      // 豆包输入框里刚填的 key 还没失焦保存时先落盘——否则测的是旧 key，结果会骗人
      if (id === 'doubao' && doubaoKey) await saveTts()
      const r = await testVoice(id)
      // 「测试」要听得见：后端带回的音频当场播（点击触发，不受 autoplay 限制）
      let playTip = ''
      if (r.audioBase64) {
        try {
          await new Audio(`data:${r.mime ?? 'audio/mpeg'};base64,${r.audioBase64}`).play()
        } catch {
          playTip = ' · 播放失败（检查音频设备）'
        }
      }
      const secs = r.speechSec !== undefined ? ` · ${r.speechSec}s` : ''
      setTestResult((prev) => ({
        ...prev,
        [id]: `测试通过 · ${r.words} 词${secs} · ${(r.bytes / 1024).toFixed(0)}KB${playTip}`
      }))
    } catch (e) {
      setTestResult((prev) => ({
        ...prev,
        [id]: `失败：${e instanceof Error ? e.message : String(e)}`
      }))
    } finally {
      setTestBusyId('')
    }
  }

  /** 弹窗里实时识别（模型 id 与服务地址任一命中都算） */
  const editPreset = editing ? detectModelPreset(editing.model, editing.baseUrl) : null
  /** 角色页：总编那一格用的模型与可选档（子角色按各自分配的模型算） */
  const chiefModel = models.find((m) => m.id === defaultModelId) ?? models[0]
  const chiefLevels = thinkingLevelsOf(chiefModel)
  /** 选中卡派生出的配置值；弹窗关着时按总编算，只是为了让这些值有稳定的形状 */
  const configId = selectedCrew ?? CHIEF_ROLE_ID
  const selectedCard = crewCard(configId)
  const isChiefSelected = configId === CHIEF_ROLE_ID
  const crewLevels = isChiefSelected ? chiefLevels : levelsForRole(configId)
  const crewThinking = roleThinking[configId] ?? ''
  const crewThinkingDefault = thinkingLabelOf(
    (isChiefSelected ? chiefModel : modelForRole(configId))?.thinking
  )
  const crewModelBadge = (id: CrewRoleId): string => {
    if (id === CHIEF_ROLE_ID) return `MODEL / ${chiefModel?.label || '未设置默认模型'}`
    const override = roleModels[id]?.trim()
    if (!override) return 'MODEL / 跟随总编'
    return `MODEL / ${models.find((m) => m.id === override)?.label ?? '模型已移除'}`
  }

  /** 豆包内置清单按性别/语种分组（下拉 optgroup），挑音色不用记那串 voice_type */
  const doubaoVoiceList = VOICE_TOOLS.find((t) => t.id === 'doubao')?.voices ?? []
  const doubaoVoiceGroups = [
    {
      label: '中文女声',
      items: doubaoVoiceList.filter((v) => v.gender === 'female' && v.lang === 'zh')
    },
    {
      label: '中文男声',
      items: doubaoVoiceList.filter((v) => v.gender === 'male' && v.lang === 'zh')
    },
    { label: '多语种', items: doubaoVoiceList.filter((v) => v.lang !== 'zh') }
  ].filter((g) => g.items.length > 0)
  /** 已存的 voice_type 不在清单里（复刻音色 / 早期手填）：直接进自定义，别让下拉显示成空白 */
  const doubaoSelfMode =
    doubaoSelfVoice ||
    (Boolean(tts.doubaoSpeaker) && !doubaoVoiceList.some((v) => v.id === tts.doubaoSpeaker))

  return (
    <div
      className={cn(
        'fade-in mx-auto flex h-full w-full max-w-7xl flex-col gap-4 overflow-visible py-5',
        // 角色卡破框要能压到左栏上：这层不能 overflow-hidden；右侧多留一点给最右那张立绘
        active === 'agent' ? 'pl-6 pr-12' : 'overflow-hidden px-6'
      )}
    >
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          title="返回"
          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <IconArrowLeft size={18} stroke={1.8} />
        </button>
        <h1 className="text-xl font-bold">设置</h1>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        {/* 左栏：分类导航 */}
        <nav className="flex w-40 shrink-0 flex-col gap-1 rounded-lg card-glass p-2">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setActive(s.id)
                if (s.id !== 'agent') setSelectedCrew(null)
              }}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
                active === s.id
                  ? 'nav-active border font-medium text-accent-foreground'
                  : 'border border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              )}
            >
              <s.icon size={15} stroke={1.8} />
              {s.label}
            </button>
          ))}
        </nav>

        {/* 内容区：表单页是六成宽内容 + 单一滚动面；角色页去掉这层面板，
            让深色 crew-stage 自己撑满整块内容区（它本身就是面板，不必套两层）。
            角色页也不能有任何 overflow 裁切——立绘要能探出去压到左栏上。 */}
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            active === 'agent'
              ? 'relative z-10 overflow-visible'
              : // 内容区不再套一层 card-glass：否则滚动到底会看到「内层卡片底 + 外层页面底」两条收边
                'overflow-y-auto px-1'
          )}
        >
          <div
            key={active}
            className={cn(
              'fade-in flex flex-col gap-4',
              active === 'agent' ? 'min-h-0 w-full flex-1' : 'mx-auto w-[60%] min-w-[360px]'
            )}
          >
            {active === 'theme' && (
              <section className="flex flex-col gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <IconPalette size={18} stroke={1.8} />
                  外观
                </h2>
                <div className="flex flex-col gap-2">
                  {themes.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setThemeId(t.id)}
                      className={cn(
                        'flex items-center justify-between rounded-md border px-4 py-2.5 text-sm transition-colors',
                        themeId === t.id
                          ? 'border-primary bg-accent font-medium text-accent-foreground'
                          : 'text-muted-foreground hover:bg-accent/60'
                      )}
                    >
                      <span>{t.name}</span>
                      {/* 主题预览：主渐变小样 + 亮暗双色点 */}
                      <span className="flex items-center gap-2">
                        <span
                          className="h-4 w-10 rounded-sm"
                          style={{ backgroundImage: t.light.primaryGrad }}
                        />
                        <span
                          className="h-4 w-10 rounded-sm border border-border"
                          style={{ backgroundImage: t.dark.primaryGrad }}
                        />
                      </span>
                    </button>
                  ))}
                </div>

                {/* 外观三项各自一行，统一「左边标签、右边控件」的设置项排版：
                    明暗一枚圆形按钮（图标即当前模式，悬停/读屏提示写的是将要切过去的方向）、
                    减少动态效果开关（默认关）、卡片不透明度滑条（标签与百分比在左，滑条吃剩余宽度） */}
                <div className="flex flex-col gap-1">
                  <div className="flex h-10 items-center gap-3">
                    <span className="w-24 shrink-0 text-xs text-muted-foreground">明暗模式</span>
                    <button
                      type="button"
                      onClick={() => setMode(mode === 'light' ? 'dark' : 'light')}
                      aria-pressed={mode === 'dark'}
                      aria-label={mode === 'light' ? '切换到暗色' : '切换到亮色'}
                      title={mode === 'light' ? '切换到暗色' : '切换到亮色'}
                      data-testid="mode-toggle"
                      className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-primary bg-accent text-accent-foreground transition-colors hover:bg-accent/60"
                    >
                      {mode === 'light' ? (
                        <IconSun size={16} stroke={1.8} />
                      ) : (
                        <IconMoon size={16} stroke={1.8} />
                      )}
                    </button>
                  </div>
                  {/* 减少动态效果（默认关）：打开后撤掉玻璃卡的卡内发光，背景跟随降到 15Hz */}
                  <div
                    className="flex h-10 items-center gap-3"
                    title="减少动态效果：关掉面板悬停的卡内发光，背景跟随降到 15 帧"
                  >
                    <span className="w-24 shrink-0 text-xs text-muted-foreground">
                      减少动态效果
                    </span>
                    <div className="ml-auto">
                      <Switch
                        checked={reduceMotion}
                        label="减少动态效果"
                        onChange={setReduceMotion}
                      />
                    </div>
                  </div>
                  <div className="flex h-10 items-center gap-3">
                    <span className="w-24 shrink-0 text-xs text-muted-foreground">
                      卡片不透明度
                    </span>
                    <span className="w-9 shrink-0 text-right font-display text-xs tabular-nums text-foreground">
                      {cardAlpha}%
                    </span>
                    <input
                      type="range"
                      min={CARD_ALPHA_MIN}
                      max={CARD_ALPHA_MAX}
                      step={1}
                      value={cardAlpha}
                      onChange={(e) => setCardAlpha(Number(e.target.value))}
                      aria-label="卡片不透明度"
                      data-testid="card-alpha-slider"
                      className="range-slider min-w-0 flex-1"
                      /* 填充按轨道内的相对进度算：下限不是 0 时不能拿绝对值当百分比（当前下限是 0，公式仍按相对算） */
                      style={
                        {
                          '--range-fill': `${((cardAlpha - CARD_ALPHA_MIN) / (CARD_ALPHA_MAX - CARD_ALPHA_MIN)) * 100}%`
                        } as CSSProperties
                      }
                    />
                  </div>
                </div>

                {/* 背景：与主题独立的一条偏好；预览块就是背景本体（令牌色 + 当前亮暗） */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted-foreground">背景</span>
                  <div className="grid grid-cols-5 gap-2">
                    {Object.values(BACKGROUNDS).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setBackgroundId(b.id)}
                        aria-pressed={bgId === b.id}
                        title={`${b.name}（随主题令牌着色）`}
                        data-testid={`bg-pick-${b.id}`}
                        className={cn(
                          'flex flex-col gap-1 rounded-md border p-1 text-[11px] transition-colors',
                          bgId === b.id
                            ? 'selected-ring text-accent-foreground'
                            : 'text-muted-foreground hover:border-primary hover:text-foreground'
                        )}
                      >
                        <span
                          aria-hidden
                          className="h-12 w-full rounded-sm border border-border"
                          style={{
                            backgroundColor: 'hsl(var(--background))',
                            backgroundImage: b[mode]
                          }}
                        />
                        {b.name}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {active === 'general' && (
              <section className="flex flex-col gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <IconFolderCog size={18} stroke={1.8} />
                  通用
                </h2>
                <div className="flex flex-col gap-3 rounded-md border bg-background px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium">启动时恢复上次打开的工程</span>
                      <span className="text-xs text-muted-foreground">
                        默认打开上一次工程，如工程已被删除则打开首页
                      </span>
                    </div>
                    <Switch
                      checked={resumeLast}
                      disabled={resumeBusy}
                      label="启动时恢复上次打开的工程"
                      onChange={(on) => void saveResume(on)}
                    />
                  </div>
                </div>
                <h3 className="mt-2 text-sm font-semibold">工程默认目录</h3>
                <div className="flex gap-2">
                  <input
                    className={inputCls}
                    placeholder="新建工程落在哪个目录下"
                    value={projectsDir}
                    onChange={(e) => setProjectsDir(e.target.value)}
                    onBlur={() => void saveProjectsDir(projectsDir)}
                  />
                  {typeof window.api?.selectDirectory === 'function' && (
                    <button
                      type="button"
                      onClick={() => void pickDir()}
                      className="rounded-md border px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/60"
                    >
                      浏览
                    </button>
                  )}
                </div>
                {/* 推荐入口：与首页同一张 PromoCard；默认拉内置云端源，promoSourceUrl 配了
                    则以它为唯一源——由 AI 直接写 settings.json，设置页只负责展示结果 */}
                <PromoCard />
                <h3 className="mt-2 text-sm font-semibold">磁盘占用情况</h3>
                <div className="flex flex-col gap-2 rounded-md border bg-background px-4 py-3">
                  {disk ? (
                    <>
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="min-w-0 break-all text-foreground/80">{disk.dir}</span>
                        <span>总 {fmtBytes(disk.totalBytes)}</span>
                        <span>
                          已用 {fmtBytes(disk.usedBytes)}（
                          {disk.totalBytes > 0
                            ? Math.round((disk.usedBytes / disk.totalBytes) * 100)
                            : 0}
                          %）
                        </span>
                        {disk.dirBytes !== null && (
                          <span className="text-amber-600 dark:text-amber-400">
                            TakeOneProjects 已用 {fmtBytes(disk.dirBytes)}
                          </span>
                        )}
                        <span>可用 {fmtBytes(disk.freeBytes)}</span>
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full bg-primary/70"
                          style={{
                            width: `${
                              disk.totalBytes > 0
                                ? Math.min(
                                    100,
                                    Math.round((disk.usedBytes / disk.totalBytes) * 100)
                                  )
                                : 0
                            }%`
                          }}
                        />
                        {disk.dirBytes !== null && disk.totalBytes > 0 && (
                          <div
                            className="h-full bg-amber-500/80"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round((disk.dirBytes / disk.totalBytes) * 100)
                              )}%`
                            }}
                          />
                        )}
                      </div>
                    </>
                  ) : diskErr ? (
                    <span className="text-xs text-destructive" role="alert">
                      磁盘占用读不出来：{diskErr}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">读取中…</span>
                  )}
                </div>
              </section>
            )}

            {active === 'account' && (
              <section className="flex flex-col gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <IconUser size={18} stroke={1.8} />
                  账号
                </h2>
                {!account?.loggedIn ? (
                  <>
                    {/* 创作热力置顶：未登录也自记（纯本地），登录后云端聚合同步 */}
                    <UsageHeatmapCard />
                    <div className="flex flex-col gap-2 rounded-md border bg-background px-4 py-3">
                      <span className="text-sm">未登录</span>
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        登录后同一账号跨设备同步。支付宝扫码登录会自动创建账号（新用户有 3 天体验）；
                        建号后在这里绑定邮箱并设置密码，即可用账号密码登录。
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLoginOpen(true)}
                      className="self-start rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                    >
                      登录
                    </button>
                  </>
                ) : (
                  <>
                    {/* 创作热力置顶：出片/导入计数与云端同步后 usage:changed 跟着重拉 */}
                    <UsageHeatmapCard />
                    <div className="flex items-center gap-2.5 rounded-md border bg-background px-4 py-3">
                      <AvatarBubble avatar={account.avatar} size={40} iconSize={20} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{account.nickname}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {account.email ? `邮箱 ${account.email}` : '未绑定邮箱'}
                          {typeof account.tokenExpiredAt === 'number' && account.tokenExpiredAt > 0
                            ? ` · ${new Date(account.tokenExpiredAt).toLocaleDateString()} 后需重新登录`
                            : ''}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void doLogout()}
                        disabled={accountBusy}
                        className="flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs transition-colors hover:border-destructive hover:text-destructive disabled:opacity-50"
                      >
                        <IconLogout size={13} stroke={1.8} /> 退出登录
                      </button>
                    </div>

                    {/* 绑定/换绑邮箱：bindEmail 后即可用邮箱 + 密码登录（备用登录标识） */}
                    <h3 className="mt-2 text-sm font-semibold">
                      {account.email ? '换绑邮箱' : '绑定邮箱'}
                    </h3>
                    <div className="flex flex-col gap-2 rounded-md border bg-background px-4 py-3">
                      <div className="flex gap-2">
                        <input
                          className={inputCls}
                          placeholder="邮箱地址"
                          value={bindEmail}
                          onChange={(e) => setBindEmail(e.target.value)}
                          autoComplete="email"
                        />
                        <button
                          type="button"
                          onClick={() => void sendBindCode()}
                          disabled={bindCountdown > 0 || !bindEmail.trim() || accountBusy}
                          className="shrink-0 rounded-md border px-3 py-2 text-sm transition-colors hover:border-primary disabled:opacity-50"
                        >
                          {bindCountdown > 0 ? `${bindCountdown}s` : '获取验证码'}
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <input
                          className={inputCls}
                          placeholder="邮箱验证码"
                          value={bindCode}
                          onChange={(e) => setBindCode(e.target.value)}
                          inputMode="numeric"
                        />
                        <button
                          type="button"
                          onClick={() => void submitBindEmail()}
                          disabled={accountBusy}
                          className="shrink-0 rounded-md border px-3 py-2 text-sm transition-colors hover:border-primary disabled:opacity-50"
                        >
                          绑定
                        </button>
                      </div>
                    </div>

                    {/* 设置/修改密码：有密码的账号必须先验旧密码（云端校验） */}
                    <h3 className="mt-2 text-sm font-semibold">
                      {account.hasPassword ? '修改密码' : '设置密码'}
                    </h3>
                    <div className="flex flex-col gap-2 rounded-md border bg-background px-4 py-3">
                      {account.hasPassword && (
                        <input
                          className={inputCls}
                          type="password"
                          placeholder="当前密码"
                          value={oldPassword}
                          onChange={(e) => setOldPassword(e.target.value)}
                          autoComplete="current-password"
                        />
                      )}
                      <input
                        className={inputCls}
                        type="password"
                        placeholder="新密码（8-64 位，需同时包含字母和数字）"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        onClick={() => void submitSetPassword()}
                        disabled={accountBusy}
                        className="self-start rounded-md border px-3 py-2 text-sm transition-colors hover:border-primary disabled:opacity-50"
                      >
                        {account.hasPassword ? '更新密码' : '设置密码'}
                      </button>
                      {!account.hasPassword && (
                        <span className="text-xs text-muted-foreground">
                          设置密码并绑定邮箱后，就能用邮箱 + 密码登录
                        </span>
                      )}
                    </div>
                    {accountMsg && (
                      <p className="text-xs" role="status">
                        {accountMsg}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {active === 'tts' && (
              <section className="flex flex-col gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <IconMicrophone size={18} stroke={1.8} />
                  配音工具与音色
                </h2>
                <p className="text-xs text-muted-foreground">
                  配音由你对 AI 说来定：例如「配音用 Edge 的慧慧」「把所有配音换成豆包的 uranus
                  女声」。未指定时缺省 Edge 晓晓；这里只列出可用工具与音色，并配置各自的参数（如豆包
                  Key）。
                </p>

                {VOICE_TOOLS.filter((tool) => tool.id !== 'silent').map((tool) => (
                  <div
                    key={tool.id}
                    className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium">{tool.name}</span>
                      <span className="text-[11px] text-muted-foreground">{tool.note}</span>
                    </div>

                    {(tool.id === 'edge' || tool.id === 'doubao') && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void runVoiceTest(tool.id)}
                          disabled={testBusyId === tool.id}
                          className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-50"
                        >
                          <IconPlayerPlay size={12} stroke={1.8} />
                          {testBusyId === tool.id ? '测试中…' : '测试'}
                        </button>
                        {testResult[tool.id] && (
                          <span
                            className={cn(
                              'text-xs',
                              testResult[tool.id].startsWith('失败')
                                ? 'text-destructive'
                                : 'text-primary'
                            )}
                            role="alert"
                          >
                            {testResult[tool.id]}
                          </span>
                        )}
                      </div>
                    )}

                    {tool.voices.length > 0 &&
                      (tool.id === 'doubao' ? (
                        <p className="text-[10px] text-muted-foreground">
                          内置 {tool.voices.length} 个常用音色，在下面「缺省音色」
                          里挑即可；清单外的（复刻音色等）选「自定义」手填 voice_type。
                        </p>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1">
                          {tool.voices.map((v) => (
                            <span
                              key={v.id}
                              title={`${v.id}｜对 AI 说「用${tool.name.split('（')[0]}的${v.label}」即可选用`}
                              className="rounded border px-2 py-0.5 text-[11px] text-muted-foreground"
                            >
                              {v.label}
                            </span>
                          ))}
                          {tool.voicesNote && (
                            <span className="text-[10px] text-muted-foreground">
                              {tool.voicesNote}
                            </span>
                          )}
                        </div>
                      ))}

                    {tool.id === 'doubao' && (
                      <div className="flex flex-col gap-2 border-t pt-2">
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-20 shrink-0 text-right">API Key</span>
                          <input
                            type={showDoubaoKey ? 'text' : 'password'}
                            className={inputCls}
                            placeholder={
                              doubaoKeySet ? '已保存（留空 = 不修改）' : '火山控制台 > API Key 管理'
                            }
                            value={doubaoKey}
                            onChange={(e) => setDoubaoKey(e.target.value)}
                            onBlur={() => {
                              if (doubaoKey.trim()) void saveTts()
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => setShowDoubaoKey((v) => !v)}
                            aria-label={showDoubaoKey ? '隐藏 API Key' : '显示 API Key'}
                            title={showDoubaoKey ? '隐藏' : '显示'}
                            className="shrink-0 rounded-md border p-1.5 text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                          >
                            {showDoubaoKey ? (
                              <IconEyeOff size={14} stroke={1.8} />
                            ) : (
                              <IconEye size={14} stroke={1.8} />
                            )}
                          </button>
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-20 shrink-0 text-right">资源 ID</span>
                          <input
                            className={inputCls}
                            placeholder="seed-tts-2.0"
                            value={tts.doubaoResourceId ?? ''}
                            onChange={(e) =>
                              setField('doubaoResourceId', e.target.value || undefined)
                            }
                            onBlur={() => void saveTts()}
                          />
                        </label>
                        <div className="flex flex-col gap-1.5">
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="w-20 shrink-0 text-right">缺省音色</span>
                            <select
                              className={inputCls}
                              value={doubaoSelfMode ? '__custom__' : (tts.doubaoSpeaker ?? '')}
                              onChange={(e) => {
                                if (e.target.value === '__custom__') {
                                  setDoubaoSelfVoice(true)
                                  return
                                }
                                setDoubaoSelfVoice(false)
                                setField('doubaoSpeaker', e.target.value || undefined)
                              }}
                              onBlur={() => void saveTts()}
                            >
                              <option value="">跟合成接口默认（zh_female_vv_uranus_bigtts）</option>
                              {doubaoVoiceGroups.map((g) => (
                                <optgroup key={g.label} label={g.label}>
                                  {g.items.map((v) => (
                                    <option key={v.id} value={v.id}>
                                      {v.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                              <option value="__custom__">自定义 voice_type…</option>
                            </select>
                          </label>
                          {doubaoSelfMode && (
                            <label className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span className="w-20 shrink-0 text-right">voice_type</span>
                              <input
                                className={inputCls}
                                placeholder="zh_female_vv_uranus_bigtts"
                                value={tts.doubaoSpeaker ?? ''}
                                onChange={(e) =>
                                  setField('doubaoSpeaker', e.target.value || undefined)
                                }
                                onBlur={() => void saveTts()}
                              />
                            </label>
                          )}
                          <p className="pl-[88px] text-[11px] text-muted-foreground">
                            {tts.doubaoSpeaker
                              ? `voice_type：${tts.doubaoSpeaker}`
                              : '不选就用资源 ID 对应的默认音色'}
                          </p>
                        </div>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-20 shrink-0 text-right">语速</span>
                          <input
                            type="number"
                            min={-50}
                            max={100}
                            className={inputCls}
                            placeholder="0（原速）"
                            value={tts.speechRate ?? ''}
                            onChange={(e) =>
                              setField(
                                'speechRate',
                                e.target.value === '' ? undefined : Number(e.target.value)
                              )
                            }
                            onBlur={() => void saveTts()}
                          />
                        </label>
                      </div>
                    )}

                    {tool.id === 'http' && (
                      <div className="flex flex-col gap-2 border-t pt-2">
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-20 shrink-0 text-right">服务地址</span>
                          <input
                            className={inputCls}
                            placeholder="http://127.0.0.1:9000/tts"
                            value={tts.url ?? ''}
                            onChange={(e) => setField('url', e.target.value || undefined)}
                            onBlur={() => void saveTts()}
                          />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-20 shrink-0 text-right">鉴权头</span>
                          <input
                            className={inputCls}
                            placeholder="Bearer xxx（可空）"
                            value={tts.authHeader ?? ''}
                            onChange={(e) => setField('authHeader', e.target.value || undefined)}
                            onBlur={() => void saveTts()}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                ))}

                {savedTip && <span className="text-xs text-muted-foreground">{savedTip}</span>}
              </section>
            )}

            {active === 'mcp' && (
              <section className="flex flex-col gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <IconPlugConnected size={18} stroke={1.8} />
                  MCP
                </h2>
                <p className="text-xs text-muted-foreground">
                  MCP 是「让外部 AI 操作启镜」的桥：WorkBuddy、DeepSeek、各类 harness 等支持 MCP 的
                  AI 工具，接上之后就能直接建工程、写镜头、配音配乐、出片验收 ——用的和鹿溪（内部
                  AI） 同一套工具与契约。
                </p>
                <p className="text-xs text-muted-foreground">
                  复制下面这段配置，发给你的 AI 工具，和它说「照这个把 TakeOne 的 MCP
                  装上」就行，不用自己改文件：
                </p>
                <div className="relative rounded-md border bg-background">
                  <button
                    type="button"
                    onClick={() => {
                      if (!mcpInfo) return
                      void navigator.clipboard
                        .writeText(mcpInfo.configJson)
                        .then(() => {
                          setMcpCopied(true)
                          setTimeout(() => setMcpCopied(false), 2000)
                        })
                        .catch(() => flash('复制失败：手动全选下面的配置复制'))
                    }}
                    disabled={!mcpInfo}
                    className="absolute right-2 top-2 flex items-center gap-1 rounded-md border bg-card px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-50"
                  >
                    <IconCopy size={13} stroke={1.8} />
                    {mcpCopied ? '已复制' : '复制'}
                  </button>
                  <pre className="max-h-72 overflow-auto px-3 py-3 pr-20 font-mono text-[11px] leading-relaxed">
                    {mcpInfo?.configJson ?? '（应用还在启动，配置马上就好…）'}
                  </pre>
                </div>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-xs text-muted-foreground">
                  <li>
                    桥会自动找到本应用的回环端口（主进程启动时落盘的端口文件），不需要在配置里写端口。
                  </li>
                  <li>
                    用之前先把启镜开着——桥的每一次工具调用都是打到本应用的 HTTP
                    入口上，应用没开时外部 AI 会收到「后端不在」的回复。
                  </li>
                  <li>
                    出片类工具是阻塞语义（一次调用等到终态），适合让外部 AI 一条龙跑完「建工程 →
                    造画面 → 出片 → 验收」。
                  </li>
                </ul>
              </section>
            )}

            {active === 'models' && (
              <section className="flex flex-col gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <IconCpu size={18} stroke={1.8} />
                  模型
                </h2>
                <p className="text-xs text-muted-foreground">如需使用鹿溪（内部 AI）需要添加模型</p>

                <div className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium">已添加的模型（{models.length}）</span>
                    <button
                      type="button"
                      onClick={beginAdd}
                      className="ml-auto flex items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                    >
                      <IconPlus size={12} stroke={1.8} />
                      添加模型
                    </button>
                  </div>
                  {models.length === 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      还没有模型，鹿溪（内部 AI）现在用不了。点「添加模型」填一条（端点 + Key + 模型
                      id）就能开聊。
                    </p>
                  )}
                  {models.map((m) => (
                    <div key={m.id} className="flex flex-col gap-1.5 rounded-md border px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium">{m.label}</span>
                        <span className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {m.model || '未填模型 id'}
                        </span>
                        {m.id === defaultModelId && (
                          <span className="rounded border border-primary/40 px-1.5 py-0.5 text-[10px] text-primary">
                            默认
                          </span>
                        )}
                        {m.vision && (
                          <span className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            视觉
                          </span>
                        )}
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground"
                          title="上下文窗口（按模型条目 → 识别目录 → 128k 兜底）"
                        >
                          {formatWindow(contextWindowOf(m))}
                        </span>
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground"
                          title={`支持 ${thinkingLevelsOf(m)
                            .map((lv) => AGENT_THINKING_LABELS[lv])
                            .join(' / ')}`}
                        >
                          思考 {thinkingLevelsOf(m).length} 档
                        </span>
                        <span className="ml-auto flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void testModel(m.id)}
                            disabled={modelTestBusy === m.id}
                            className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:border-primary hover:text-foreground disabled:opacity-50"
                          >
                            <IconPlayerPlay size={11} stroke={1.8} />
                            {modelTestBusy === m.id ? '测试中…' : '测试'}
                          </button>
                          <button
                            type="button"
                            onClick={() => beginEdit(m)}
                            title="编辑"
                            className="rounded-md border p-1.5 text-muted-foreground hover:border-primary hover:text-foreground"
                          >
                            <IconPencil size={12} stroke={1.8} />
                          </button>
                          {m.id !== defaultModelId && (
                            <button
                              type="button"
                              onClick={() => void makeDefault(m.id)}
                              className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:border-primary hover:text-foreground"
                            >
                              设为默认
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void removeModel(m.id)}
                            title="删除"
                            className="rounded-md border p-1.5 text-muted-foreground hover:border-destructive hover:text-destructive"
                          >
                            <IconTrash size={12} stroke={1.8} />
                          </button>
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="max-w-full truncate">
                          {m.baseUrl || '官方 api.openai.com/v1'}
                        </span>
                        <span>
                          · Key {m.keySet ? '已保存' : '未设置'} · 缺省思考档{' '}
                          {thinkingLabelOf(m.thinking)}
                          {m.catalogKey ? ' · 已识别' : ' · 未识别（按 128k / 全档）'}
                        </span>
                      </div>
                      {modelTest[m.id] && (
                        <span
                          className={cn(
                            'text-[11px]',
                            modelTest[m.id].startsWith('失败') ? 'text-destructive' : 'text-primary'
                          )}
                          role="alert"
                        >
                          {modelTest[m.id]}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {editing && (
                  /* 弹窗：整表很长，内联会把下方的治理区推得太远；点遮罩或 Esc 关闭 */
                  <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                    onMouseDown={() => setEditing(null)}
                  >
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label={models.some((m) => m.id === editing.id) ? '编辑模型' : '添加模型'}
                      className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border bg-card shadow-2xl"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-2 border-b px-4 py-3">
                        <span className="text-sm font-semibold">
                          {models.some((m) => m.id === editing.id) ? '编辑模型' : '添加模型'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditing(null)}
                          aria-label="关闭"
                          className="ml-auto rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <IconX size={16} stroke={1.8} />
                        </button>
                      </div>
                      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-3">
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">名称</span>
                          <input
                            className={inputCls}
                            placeholder="自己认得就行，如 DeepSeek V4.1 Flash"
                            value={editing.label}
                            onChange={(e) => setDraft('label', e.target.value)}
                          />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">模型 ID</span>
                          <input
                            className={inputCls}
                            placeholder="如 deepseek-chat / gpt-5-mini（填写后自动识别该家的窗口与思考档）"
                            value={editing.model ?? ''}
                            onChange={(e) => onModelIdChange(e.target.value)}
                          />
                        </label>

                        {editPreset ? (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-primary/30 bg-accent/40 px-3 py-2 text-[11px]">
                            <IconSparkles
                              size={13}
                              stroke={1.8}
                              className="shrink-0 text-primary"
                            />
                            <span className="font-medium">
                              认成 {editPreset.label}（{editPreset.vendor}）
                            </span>
                            <span className="text-muted-foreground">
                              窗口 {formatWindow(editPreset.contextWindow)} · 思考{' '}
                              {editPreset.thinkingLevels
                                .map((lv) => AGENT_THINKING_LABELS[lv])
                                .join(' / ')}
                            </span>
                            <button
                              type="button"
                              onClick={applyDetected}
                              className="ml-auto rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground hover:border-primary hover:text-foreground"
                            >
                              用识别值
                            </button>
                            {editPreset.thinkingNote && (
                              <span className="w-full text-muted-foreground">
                                {editPreset.thinkingNote}
                              </span>
                            )}
                          </div>
                        ) : (
                          <p className="pl-1 text-[11px] text-muted-foreground">
                            没认出这个模型：先按 128k
                            窗口与全档思考处理，下面的窗口与思考档可以手改。
                            认得出的常见系列（DeepSeek / GPT / Claude / Gemini / Qwen / Kimi / GLM /
                            豆包 …）会自动带出真实范围。
                          </p>
                        )}
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">服务地址</span>
                          <input
                            className={inputCls}
                            placeholder="https://…/v1（留空 = 官方；尾巴的 /chat/completions 会自动剥掉）"
                            value={editing.baseUrl ?? ''}
                            onChange={(e) => setDraft('baseUrl', e.target.value)}
                          />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">API Key</span>
                          <input
                            type={showModelKey ? 'text' : 'password'}
                            className={inputCls}
                            placeholder={editing.keySet ? '已保存（留空 = 不修改）' : 'sk-…'}
                            value={editing.apiKeyInput}
                            onChange={(e) => {
                              setDraft('apiKeyInput', e.target.value)
                              setDraft('clearKey', false)
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => setShowModelKey((v) => !v)}
                            aria-label={showModelKey ? '隐藏 API Key' : '显示 API Key'}
                            title={showModelKey ? '隐藏' : '显示'}
                            className="shrink-0 rounded-md border p-1.5 text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                          >
                            {showModelKey ? (
                              <IconEyeOff size={14} stroke={1.8} />
                            ) : (
                              <IconEye size={14} stroke={1.8} />
                            )}
                          </button>
                        </label>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">上下文窗口</span>
                          <input
                            type="number"
                            min={1000}
                            step={1000}
                            className={inputCls}
                            placeholder={`留空 = 按识别（${formatWindow(editPreset?.contextWindow ?? 128000)}）`}
                            value={editing.contextWindow ?? ''}
                            onChange={(e) =>
                              setDraft(
                                'contextWindow',
                                e.target.value === '' ? undefined : Number(e.target.value)
                              )
                            }
                          />
                          <span className="w-12 shrink-0 text-right tabular-nums">
                            {formatWindow(editing.contextWindow ?? editPreset?.contextWindow ?? 0)}
                          </span>
                        </div>
                        <p className="pl-32 text-[11px] text-muted-foreground">
                          进模型的 contextWindow，也是「用到几成就压缩」的分母：填小了会频繁压缩，
                          填大了可能被端点直接截断。
                        </p>
                        <div className="flex items-start gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 pt-1 text-right">支持思考档</span>
                          <div className="flex flex-wrap gap-1.5">
                            {AGENT_THINKING_LEVELS.map((lv) => {
                              const on = (editing.thinkingLevels ?? []).includes(lv)
                              return (
                                <button
                                  key={lv}
                                  type="button"
                                  onClick={() => toggleDraftLevel(lv)}
                                  className={cn(
                                    'rounded-md border px-2.5 py-1 transition-colors',
                                    on
                                      ? 'border-primary bg-accent font-medium text-accent-foreground'
                                      : 'text-muted-foreground hover:bg-accent/60'
                                  )}
                                >
                                  {AGENT_THINKING_LABELS[lv]}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                        <p className="pl-32 text-[11px] text-muted-foreground">
                          各家范围不同（有的只有开/关，有的到「高」）：识别会自动勾好，也能手改。
                          角色页只在这个范围里给选项；超范围的档运行时会往低降一档，不会硬发。
                          {editPreset?.thinkingNote
                            ? ` 这一家的发法：${editPreset.thinkingNote}。`
                            : ''}
                        </p>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">视觉</span>
                          <div className="flex gap-1.5">
                            {[true, false].map((v) => (
                              <button
                                key={String(v)}
                                type="button"
                                onClick={() => setDraft('vision', v)}
                                className={cn(
                                  'rounded-md border px-2.5 py-1 transition-colors',
                                  Boolean(editing.vision) === v
                                    ? 'border-primary bg-accent font-medium text-accent-foreground'
                                    : 'text-muted-foreground hover:bg-accent/60'
                                )}
                              >
                                {v ? '开' : '关'}
                              </button>
                            ))}
                          </div>
                        </div>
                        <p className="pl-32 text-[11px] text-muted-foreground">
                          只有端点能收图（视觉模型）才开；开了才给鹿溪注册「抽帧看画面」。
                        </p>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="w-28 shrink-0 text-right">本模型计价 $/百万</span>
                          <input
                            type="number"
                            min={0}
                            step={0.01}
                            className={inputCls}
                            placeholder="输入（留空 = 用全局计价）"
                            value={editing.priceIn}
                            onChange={(e) => setDraft('priceIn', e.target.value)}
                          />
                          <input
                            type="number"
                            min={0}
                            step={0.01}
                            className={inputCls}
                            placeholder="输出"
                            value={editing.priceOut}
                            onChange={(e) => setDraft('priceOut', e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setEditing(null)}
                          className="rounded-md border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void applyDraft()}
                          className="btn-grad-primary flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium"
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2.5">
                  <div className="text-xs font-medium">透明计价（只记账，不设任何上限）</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="w-28 shrink-0 text-right">全局计价 $/百万</span>
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      className={inputCls}
                      placeholder="输入"
                      value={priceIn}
                      onChange={(e) => setPriceIn(e.target.value)}
                      onBlur={() => void saveModels()}
                    />
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      className={inputCls}
                      placeholder="输出"
                      value={priceOut}
                      onChange={(e) => setPriceOut(e.target.value)}
                      onBlur={() => void saveModels()}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    模型条目的计价优先；都没填才按规则表前缀价折算，仍算不出就记 0。
                    费用只是账目，由用户自己承担：不设回合上限、不设花费上限、不因 token 额度暂停 AI。
                  </p>
                </div>

                <div className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2.5">
                  <div className="text-xs font-medium">鹿溪助手会话归档</div>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="w-28 shrink-0 text-right">闲置天数</span>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      className={inputCls}
                      placeholder="默认 7"
                      value={archiveDays}
                      onChange={(e) => setArchiveDays(e.target.value)}
                      onBlur={() => void saveModels()}
                    />
                    <span>天</span>
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    超过这个天数没和鹿溪助手聊天，下次打开或发消息时旧会话归档到
                    `agent/archives/`（留痕不删除），并新开一条会话。0 = 永不归档。
                    原因：太久的会话重新加载会降低缓存命中率，冷缓存重新起步更划算。
                  </p>
                </div>

                <div className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2.5">
                  <div className="text-xs font-medium">压缩上下文</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="w-28 shrink-0 text-right">触发比例</span>
                    <input
                      type="number"
                      min={10}
                      max={95}
                      step={5}
                      className={inputCls}
                      placeholder="留空 = 规则表缺省（60k）"
                      value={compactRatio}
                      onChange={(e) => setCompactRatio(e.target.value)}
                      onBlur={() => void saveModels()}
                    />
                    <span className="w-10 shrink-0 text-right">%</span>
                  </div>
                  <p className="pl-32 text-[11px] text-muted-foreground">
                    按每个模型自己的窗口折算：128K×50% = 64K，1M×50% = 512K。 拿全局 60K 去套 1M
                    窗口的模型，等于每回合都在白裁。
                  </p>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="w-28 shrink-0 text-right">绝对上限 token</span>
                    <input
                      type="number"
                      min={2000}
                      step={1000}
                      className={inputCls}
                      placeholder="留空 = 不用绝对上限（填了就盖过上面的比例）"
                      value={compactMaxTokens}
                      onChange={(e) => setCompactMaxTokens(e.target.value)}
                      onBlur={() => void saveModels()}
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="w-28 shrink-0 text-right">尾部保留条数</span>
                    <input
                      type="number"
                      min={2}
                      max={60}
                      className={inputCls}
                      placeholder="留空 = 规则表缺省 10"
                      value={compactKeepRecent}
                      onChange={(e) => setCompactKeepRecent(e.target.value)}
                      onBlur={() => void saveModels()}
                    />
                  </label>
                </div>

                {savedTip && <span className="text-xs text-muted-foreground">{savedTip}</span>}
              </section>
            )}

            {active === 'agent' && (
              <div className="crew-stage">
                <p className="crew-index">角色配置</p>
                <div className="crew-head">
                  <h2>
                    一位总编，
                    <br />
                    <em>五位专家。</em>
                  </h2>
                  <p className="crew-lead">
                    一支片由「1 主 + 5
                    子」的角色流水线完成，点击角色卡可配置指定模型和思考档，默认跟随总编
                  </p>
                </div>

                <CrewCards
                  selected={selectedCrew}
                  onSelect={toggleCrew}
                  modelBadge={crewModelBadge}
                />

                {/* 底部常驻配置 dock：占住卡组下方留白；点卡切换配置对象，X / Esc 释放选中 */}
                <div className="crew-dock" role="region" aria-label="角色模型与思考档配置">
                  {selectedCrew && selectedCard ? (
                    <>
                      <div className="crew-dock-head">
                        <span className="crew-dock-kicker">{'// ROLE SETUP'}</span>
                        <span className="crew-dock-title">
                          {selectedCard.name} · {selectedCard.label} ·{' '}
                          {selectedCard.mbti.slice(0, 4)}
                        </span>
                        <span className="crew-dock-persona">{selectedCard.note}</span>
                        <button
                          type="button"
                          className="crew-dock-close"
                          onClick={closeCrewConfig}
                          aria-label="关闭配置"
                          title="关闭配置（释放选中）"
                        >
                          <IconX size={14} stroke={1.8} />
                        </button>
                      </div>
                      <div className="crew-config-grid">
                        <label className="crew-field">
                          <span>MODEL / 模型</span>
                          {isChiefSelected ? (
                            <select
                              value={defaultModelId}
                              onChange={(e) => {
                                setDefaultModelId(e.target.value)
                                void commitRoles({ defaultModelId: e.target.value })
                              }}
                              title="总编的默认模型；子角色不单独指定时一律跟随它"
                            >
                              {models.length === 0 && (
                                <option value="">（还没有模型，先去「模型」页添加）</option>
                              )}
                              {models.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label}（{m.model || '未填模型 id'}）
                                </option>
                              ))}
                            </select>
                          ) : (
                            <select
                              value={roleModels[configId] ?? ''}
                              onChange={(e) => {
                                setRoleModel(configId, e.target.value)
                                void commitRoles({
                                  roleModels: { ...roleModels, [configId]: e.target.value }
                                })
                              }}
                              title="空 = 跟随总编的默认模型"
                            >
                              <option value="">跟随总编（默认模型）</option>
                              {models.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label}（{m.model || '未填模型 id'}）
                                </option>
                              ))}
                            </select>
                          )}
                        </label>
                        <label className="crew-field">
                          <span>THINKING / 思考档</span>
                          <select
                            value={crewThinking}
                            onChange={(e) => {
                              setRoleThinkingFor(configId, e.target.value)
                              void commitRoles({
                                roleThinking: { ...roleThinking, [configId]: e.target.value }
                              })
                            }}
                            title="选项按这个角色实际模型的思考范围给（美术建议「高」，审核可以「关」）"
                          >
                            <option value="">跟随模型（{crewThinkingDefault}）</option>
                            {crewLevels.map((lv) => (
                              <option key={lv} value={lv}>
                                {AGENT_THINKING_LABELS[lv]}
                              </option>
                            ))}
                            {crewThinking &&
                              !crewLevels.includes(crewThinking as AgentThinkingLevel) && (
                                <option value={crewThinking}>
                                  {thinkingLabelOf(crewThinking)}（不支持，会降档）
                                </option>
                              )}
                          </select>
                        </label>
                      </div>
                    </>
                  ) : (
                    <div className="crew-dock-idle">
                      <span className="crew-dock-kicker">{'// ROLE SETUP'}</span>
                      <span>
                        点击上方任意角色卡，即可为它指定模型与思考档；不单独指定就跟随总编，改动即存。再次点击已选中的卡可取消选中。
                      </span>
                    </div>
                  )}
                  {/* 保存/报错提示绝对定位，不进文档流：否则「已保存」会临时撑高 dock、卡组上跳 */}
                  {savedTip && <span className="crew-dock-toast">{savedTip}</span>}
                </div>
              </div>
            )}

            {active === 'runtime' && (
              <>
                <section className="flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <h2 className="flex items-center gap-2 text-sm font-semibold">
                      需要下载的运行时
                    </h2>
                    <button
                      type="button"
                      onClick={loadRuntime}
                      className="ml-auto flex items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                    >
                      <IconRefresh size={13} stroke={1.8} /> 重新检测
                    </button>
                  </div>
                  <div className="flex flex-col gap-2">
                    {setupStatus?.deps.map((d) => (
                      <div
                        key={d.id}
                        className="flex flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            {d.present ? (
                              <IconCircleCheck
                                size={15}
                                stroke={1.8}
                                className="shrink-0 text-primary"
                              />
                            ) : (
                              <IconCircleX
                                size={15}
                                stroke={1.8}
                                className="shrink-0 text-destructive"
                              />
                            )}
                            {d.label}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {d.present
                              ? d.codecs === 'open-only'
                                ? '已就绪 · 开源浏览器，不含 H.264 / H.265（含视频素材的镜头会出黑帧）'
                                : d.origin === 'runtime'
                                  ? '已下载 · 本机运行时'
                                  : d.id === 'chromium'
                                    ? '已就绪 · 系统浏览器'
                                    : '已就绪 · 系统 PATH'
                              : '未下载'}
                            {!d.present && d.downgradeNote ? ` · ${d.downgradeNote}` : ''}
                          </div>
                        </div>
                        {(!d.present || d.codecs === 'open-only') && (
                          <button
                            type="button"
                            onClick={() => void downloadRuntime(d.id)}
                            disabled={installBusy}
                            className="btn-grad-primary flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
                            data-testid="runtime-download"
                          >
                            {installBusy ? (
                              <IconLoader2 size={14} stroke={1.8} className="animate-spin" />
                            ) : (
                              <IconDownload size={14} stroke={1.8} />
                            )}
                            {installBusy
                              ? '下载中'
                              : d.codecs === 'open-only'
                                ? '补装完整版'
                                : '下载'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {installBusy && installProgress?.kind === 'progress' && (
                    <p className="text-xs text-muted-foreground">
                      已下载 {formatBytes(installProgress.receivedBytes)}
                    </p>
                  )}
                  {installLogs.length > 0 && (
                    <ul className="flex max-h-24 flex-col gap-0.5 overflow-y-auto rounded-md border bg-background px-3 py-2 font-mono text-[11px] text-muted-foreground">
                      {installLogs.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                  {(installErr || runtimeErr) && (
                    <p className="text-xs text-destructive" role="alert">
                      {installErr || runtimeErr}
                    </p>
                  )}
                </section>

                <section className="flex flex-col gap-3">
                  <h2 className="text-sm font-semibold">本机情况</h2>
                  {preflight && (
                    <div className="flex flex-col gap-1">
                      {preflight.facts.map((f) => (
                        <div key={f.id} className="flex items-baseline gap-2 text-xs">
                          <span className="w-16 shrink-0 text-right text-muted-foreground">
                            {f.label}
                          </span>
                          <span className={f.ok ? 'text-foreground' : 'text-destructive'}>
                            {f.summary}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            {active === 'about' && (
              <>
                <section className="flex flex-col gap-3">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <IconInfoCircle size={18} stroke={1.8} />
                    关于 {about?.appName ?? 'TakeOne 启镜'}
                  </h2>
                  {aboutErr && (
                    <p className="text-xs text-destructive" role="alert">
                      {aboutErr}
                    </p>
                  )}
                  {about && (
                    <>
                      <div className="flex flex-wrap items-center gap-3 rounded-md border bg-background px-3 py-2.5">
                        <span className="text-sm font-semibold">{about.appName}</span>
                        <span className="font-display rounded border border-primary/40 px-1.5 py-0.5 text-[10px] text-primary">
                          v{about.version}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void update.check(true).then(() => update.setOpen(true))
                          }}
                          className="ml-auto rounded-md border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                          title="向云端版本服务检查是否有新版本（不受静默检查节流限制）"
                        >
                          检查更新
                        </button>
                      </div>
                      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                        <span>
                          开发者：{about.developer} · 本地优先，工程数据只落在自己的磁盘。
                        </span>
                        <span>
                          运行时：Electron {about.runtime.electron} · Node {about.runtime.node} ·
                          Chromium {about.runtime.chrome} · {about.runtime.platform}
                        </span>
                        <span>
                          检查更新走云端版本服务：有新版本时首页设置按钮旁会出现更新图标；
                          这里点「检查更新」立即重查。只检查并跳转下载，不自动替换安装包。
                        </span>
                      </div>
                    </>
                  )}
                </section>

                <section className="flex flex-col gap-3">
                  <h2 className="text-sm font-semibold">内置与引用的第三方项目</h2>
                  <p className="text-xs text-muted-foreground">
                    这些项目随应用内置分发或作为关键依赖使用；点名称可查看上游仓库与许可原文。
                  </p>
                  <div className="flex flex-col gap-2">
                    {(about?.thirdParty ?? []).map((t) => (
                      <div
                        key={t.name}
                        className="flex flex-col gap-1 rounded-md border bg-background px-3 py-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={t.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium underline-offset-2 hover:text-primary hover:underline"
                            title={t.url}
                          >
                            {t.name}
                          </a>
                          {t.version && (
                            <span className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              v{t.version}
                            </span>
                          )}
                          <span className="rounded border border-primary/40 px-1.5 py-0.5 text-[10px] text-primary">
                            {t.license}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <UpdateModal
                  state={update.state}
                  open={update.open}
                  onClose={() => update.setOpen(false)}
                  onRefresh={() => void update.check(true)}
                  checking={update.checking}
                />
              </>
            )}
          </div>
        </div>

        {/* 登录弹窗：账号页「登录」按钮触发；登出 / 换号后本地 state 即时回填 */}
        {loginOpen && (
          <LoginModal
            onClose={() => setLoginOpen(false)}
            onLoggedIn={(state) => {
              setAccount(state)
              setLoginOpen(false)
            }}
          />
        )}
      </div>
    </div>
  )
}
