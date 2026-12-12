/**
 * renderer 侧回环 API 客户端：所有响应过 zod（契约单源，坏契约点名）。
 * 端口来自 preload 注入（主进程 additionalArguments）。
 */
import { parseSseFrame } from '../../../shared/setup-logic.ts'
import { aboutSchema, type AboutInfo } from '../../../shared/about.ts'
import { updateStateSchema, type UpdateState } from '../../../shared/update.ts'
import {
  preflightReportSchema,
  setupStatusSchema,
  type InstallEvent,
  type PreflightReport,
  type SetupStatus
} from '../../../shared/setup-protocol.ts'

export function backendBase(): string {
  // Electron 态走 preload 注入端口（直连回环）；浏览器调试台走 vite 同源代理 /loopback
  //（electron.vite.config.ts 的 loopbackProxy 插件转发，主进程重启不用换 URL）
  if (window.api?.backendPort) return `http://127.0.0.1:${window.api.backendPort}`
  return `${window.location.origin}/loopback`
}

async function getJson<T>(path: string, parse: (raw: unknown) => T): Promise<T> {
  const res = await fetch(`${backendBase()}${path}`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(`${path} 失败：${body?.error ?? `HTTP ${res.status}`}`)
  }
  return parse(await res.json())
}

export function fetchSetupStatus(): Promise<SetupStatus> {
  return getJson('/setup/status', (raw) => {
    const parsed = setupStatusSchema.safeParse(raw)
    if (!parsed.success) {
      throw new Error(
        `/setup/status 响应不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
      )
    }
    return parsed.data
  })
}

export function fetchPreflight(): Promise<PreflightReport> {
  return getJson('/setup/preflight', (raw) => {
    const parsed = preflightReportSchema.safeParse(raw)
    if (!parsed.success) {
      throw new Error(
        `/setup/preflight 响应不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
      )
    }
    return parsed.data
  })
}

/** 磁盘占用（设置页「通用」卡）：主进程对目录所在盘 statfs，dirBytes 是工程目录整树占用 */
export interface DiskInfo {
  dir: string
  totalBytes: number
  freeBytes: number
  usedBytes: number
  /** 工程目录自身的占用（整树求和）；老后端没有就为 null */
  dirBytes: number | null
}

export function fetchDiskInfo(dir?: string): Promise<DiskInfo> {
  const q = dir ? `?dir=${encodeURIComponent(dir)}` : ''
  return getJson(`/system/disk${q}`, (raw) => {
    const b = (raw ?? {}) as Record<string, unknown>
    if (
      typeof b.dir !== 'string' ||
      typeof b.totalBytes !== 'number' ||
      typeof b.freeBytes !== 'number'
    )
      throw new Error('/system/disk 响应缺 dir/totalBytes/freeBytes')
    return {
      dir: b.dir,
      totalBytes: b.totalBytes,
      freeBytes: b.freeBytes,
      usedBytes:
        typeof b.usedBytes === 'number' ? b.usedBytes : Math.max(0, b.totalBytes - b.freeBytes),
      dirBytes: typeof b.dirBytes === 'number' ? b.dirBytes : null
    }
  })
}

/** 关于页（GET /system/about）：应用版本、运行时与第三方引用（契约单源在 shared/about.ts） */
export function fetchAbout(): Promise<AboutInfo> {
  return getJson('/system/about', (raw) => {
    const parsed = aboutSchema.safeParse(raw)
    if (!parsed.success) throw new Error('/system/about 响应不符契约')
    return parsed.data
  })
}

/** 检查更新（首页进入时静默查、设置页手动查）：渲染层只认主进程判定结果 */
export function fetchUpdate(force = false): Promise<UpdateState> {
  return getJson(`/system/update-check${force ? '?force=1' : ''}`, (raw) => {
    const parsed = updateStateSchema.safeParse(raw)
    if (!parsed.success) throw new Error('/system/update-check 响应不符契约')
    return parsed.data
  })
}

/** MCP 接入信息（设置页「MCP」页）：宿主配置原文由主进程按安装路径现算 */
export interface McpInfo {
  bridgePath: string
  configJson: string
}

export function fetchMcpInfo(): Promise<McpInfo> {
  return getJson('/agent/mcp', (raw) => {
    const b = (raw ?? {}) as Record<string, unknown>
    if (typeof b.bridgePath !== 'string' || typeof b.configJson !== 'string')
      throw new Error('/agent/mcp 响应缺 bridgePath/configJson')
    return { bridgePath: b.bridgePath, configJson: b.configJson }
  })
}

/** 配音连通性测试（设置页「测试」按钮）：POST /tts/test，不落盘不进工程；audioBase64 供前端当场播放 */
export interface VoiceTestResult {
  provider: 'silent' | 'edge' | 'doubao' | 'http'
  bytes: number
  words: number
  audioBase64?: string
  mime?: string
  speechSec?: number
  voice?: string
}

export function testVoice(provider: VoiceTestResult['provider']): Promise<VoiceTestResult> {
  return (async () => {
    const res = await fetch(`${backendBase()}/tts/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider })
    })
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`)
    // 契约点名：字段缺了/类型不对直接报，不让坏数据混进 UI
    if (body === null || typeof body !== 'object') throw new Error('/tts/test 响应不是 JSON 对象')
    const b = body as Record<string, unknown>
    if (b.ok !== true) throw new Error('/tts/test 响应缺 ok=true')
    if (typeof b.bytes !== 'number' || typeof b.words !== 'number')
      throw new Error('/tts/test 响应缺 bytes/words 数字')
    return {
      provider: b.provider as VoiceTestResult['provider'],
      bytes: b.bytes,
      words: b.words,
      ...(typeof b.audioBase64 === 'string' && b.audioBase64 ? { audioBase64: b.audioBase64 } : {}),
      ...(typeof b.mime === 'string' && b.mime ? { mime: b.mime } : {}),
      ...(typeof b.speechSec === 'number' ? { speechSec: b.speechSec } : {}),
      ...(typeof b.voice === 'string' && b.voice ? { voice: b.voice } : {})
    }
  })()
}

/** 内部 AI 连通性测试（设置页「测试」钮）：POST /agent/test，stub 档不联网、openai 档真打一次 */
export interface AgentTestResult {
  provider: string
  model: string
  thinking: string
  /** 该模型支持的思考档（后端按目录/条目算出来的，测试回执用来提示「这家只支持到这几档」） */
  thinkingLevels: string[]
  /** 这次用的上下文窗口（token） */
  contextWindow: number
  reply: string
  ms: number
}

export async function testAgent(modelId?: string): Promise<AgentTestResult> {
  const res = await fetch(`${backendBase()}/agent/test`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(modelId ? { modelId } : {})
  })
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) throw new Error(String(body?.error ?? `HTTP ${res.status}`))
  if (body === null || typeof body !== 'object') throw new Error('/agent/test 响应不是 JSON 对象')
  if (typeof body.provider !== 'string' || typeof body.model !== 'string')
    throw new Error('/agent/test 响应缺 provider/model')
  return {
    provider: body.provider,
    model: body.model,
    thinking: typeof body.thinking === 'string' ? body.thinking : 'off',
    thinkingLevels: Array.isArray(body.thinkingLevels)
      ? body.thinkingLevels.filter((v): v is string => typeof v === 'string')
      : [],
    contextWindow: typeof body.contextWindow === 'number' ? body.contextWindow : 0,
    reply: typeof body.reply === 'string' ? body.reply : '(空回复)',
    ms: typeof body.ms === 'number' ? body.ms : 0
  }
}

/** POST + SSE：手解 data: 帧（EventSource 不支持 POST）。收到 done/failed 后流自然结束 */
export async function streamInstall(
  onEvent: (e: InstallEvent) => void,
  signal: AbortSignal,
  depId?: string
): Promise<void> {
  const init: RequestInit = { method: 'POST', signal }
  // 设置页逐项下载带 depId；首启闸门不传，服务端按「只补 required」处理
  if (depId) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify({ depId })
  }
  const res = await fetch(`${backendBase()}/setup/install`, init)
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(`/setup/install 失败：${body?.error ?? `HTTP ${res.status}`}`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx = buf.indexOf('\n\n')
    while (idx >= 0) {
      const frame = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      const ev = parseSseFrame(frame)
      if (ev) onEvent(ev)
      idx = buf.indexOf('\n\n')
    }
  }
}
