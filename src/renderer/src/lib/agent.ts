/**
 * 内部 AI 的渲染层外壳：会话事件单源在主进程，这里只是一面镜子（SSE 订阅 + after 游标补看）。
 *
 * 两条纪律：
 * 1. 不留第二份聊天状态——本地只攒帧流见过的条目，按绑定目录分桶（工程隔离：切工程换镜子），
 *    刷新/重挂按游标回捞，主进程说什么这里显什么；
 * 2. 不做任何时间/顺序计算——帧序由主进程的 seq 决定，UI 只按到达顺序 append。
 */
import { useSyncExternalStore } from 'react'
import {
  agentStatusSchema,
  parseAgentSseFrame,
  type AgentFrame,
  type AgentStatus
} from '../../../shared/agent-contract.ts'
import { thinkingLabelOf } from '../../../shared/settings-schema.ts'
import { backendBase } from './backend'

/** 本地帧窗：再往前的过程已经落进会话文件，页面上翻那么远没有意义 */
const VIEW_MAX_FRAMES = 600
/** 状态轮询：徽标与审批卡在 SSE 断了也能对上账（模式同账本 4s 轮询） */
const STATUS_POLL_MS = 4000

export interface AgentView {
  /** 浮层是否展开（收起不等于散会：会话在主进程照跑） */
  open: boolean
  frames: AgentFrame[]
  status: AgentStatus | null
  error: string
  connected: boolean
  /** 历史会话（session jsonl 的落盘回放，换绑/重开工程时拉一次）：实时帧流之前显示 */
  history: AgentHistoryBubble[]
}

/** 历史气泡：与实时帧的 user/say 同形，但没有 live 态（都是已经说完的话） */
export interface AgentHistoryBubble {
  role: 'user' | 'assistant'
  text: string
}

type Listener = () => void

const LIVE = new Set(['running', 'waiting_approval'])
/** 收尾态：run 已经结束，状态对象还挂在主进程上（徽标要显示最后一次的结果） */
const TERMINAL = new Set(['done', 'cancelled', 'failed'])

class AgentFeed {
  private view: AgentView = {
    open: false,
    frames: [],
    status: null,
    error: '',
    connected: false,
    history: []
  }
  private listeners = new Set<Listener>()
  private controller: AbortController | null = null
  private poll: ReturnType<typeof setInterval> | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  /** 已收到的最后一帧 seq：SSE 重挂就从这个游标往后补看 */
  private cursor = 0
  /** runId → 绑定目录：run_started 报 dir，其余帧沿 runId 认亲 */
  private runDir = new Map<string, string | null>()
  /** 每个绑定目录一面镜子：切工程时各自的帧互不串（首页 = ''） */
  private buckets = new Map<string, AgentFrame[]>()
  private binding: string | null = null
  /** 起跑中的那一次：双击 / StrictMode 双挂载在同一拍里只落到同一个 Promise 上 */
  private starting: Promise<void> | null = null

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = (): AgentView => this.view

  private set(patch: Partial<AgentView>): void {
    this.view = { ...this.view, ...patch }
    for (const fn of this.listeners) fn()
  }

  private get live(): boolean {
    const s = this.view.status?.state
    return s ? LIVE.has(s) : false
  }

  /** 事件通道该不该开着：浮层开着、或者背后有活跑着（徽标要动） */
  private get needsPipe(): boolean {
    return this.view.open || this.live
  }

  // ===== 收发 =====

  private async send<T>(
    method: 'GET' | 'POST',
    path: string,
    parse: (raw: unknown) => T,
    body?: unknown
  ): Promise<T> {
    const res = await fetch(`${backendBase()}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {})
    })
    const raw = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error((raw as { error?: string })?.error ?? `${path} 失败：HTTP ${res.status}`)
    return parse(raw)
  }

  private post<T>(path: string, parse: (raw: unknown) => T, body?: unknown): Promise<T> {
    return this.send('POST', path, parse, body)
  }

  /**
   * 开一次 run：dir=null = 首页讨论态（S0），给了 dir = 绑死那个工程（S1）。
   * keepHistory = 同一条会话里接着谈（浮层里回一句），旧气泡不清窗；
   * 不清窗只影响这一屏的显示，会话文件与主进程的账照常按新 run 走。
   */
  async run(prompt: string, dir: string | null, keepHistory = false): Promise<void> {
    if (this.starting) return this.starting
    const p = this.startRun(prompt, dir, keepHistory)
    this.starting = p
    try {
      await p
    } finally {
      if (this.starting === p) this.starting = null
    }
  }

  private async startRun(prompt: string, dir: string | null, keepHistory: boolean): Promise<void> {
    this.set({ error: '' })
    const body = await this.post(
      '/agent/run',
      (raw) => {
        const b = raw as { runId?: unknown; status?: unknown }
        if (typeof b?.runId !== 'string') throw new Error('/agent/run 响应缺 runId')
        return { runId: b.runId, status: agentStatusSchema.parse(b.status) }
      },
      { prompt, ...(dir ? { dir } : {}) }
    )
    // 新 run 起一屏干净的：游标对齐到服务端的最后一帧，旧帧不再回捞（过程已在会话文件里）
    this.setBinding(dir)
    this.cursor = body.status.lastSeq
    if (!keepHistory) this.buckets.set(dir ?? '', [])
    this.set(
      keepHistory
        ? { open: true, status: body.status }
        : { open: true, frames: [], status: body.status }
    )
    this.syncPipes()
  }

  /**
   * 上一轮收尾后接着谈：沿用这条会话现在绑的目录（首页态 = null）起新一轮。
   * 没有这条路径时，浮层里的输入框在 run 结束后就成了死路——模型在等回答，人却答不了。
   */
  async nextRun(prompt: string): Promise<void> {
    const s = this.view.status
    await this.run(prompt, s && s.dir !== null ? s.dir : null, true)
  }

  async refreshStatus(): Promise<void> {
    try {
      const status = await this.send('GET', '/agent/status', (raw) => agentStatusSchema.parse(raw))
      this.set({ status })
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) })
    }
  }

  steer(text: string): Promise<{ ok: true }> {
    return this.post('/agent/steer', (raw) => raw as { ok: true }, { text })
  }

  approve(callId: string, decision: 'approve' | 'deny'): Promise<{ ok: true }> {
    return this.post('/agent/approve', (raw) => raw as { ok: true }, { callId, decision })
  }

  cancel(): Promise<{ ok: true }> {
    return this.post('/agent/cancel', (raw) => raw as { ok: true })
  }

  /** 同意实施：建工程 + 起 S1（主进程四步原子做完），这里只负责发起与换绑视图 */
  async handoff(projectName?: string): Promise<{ runId: string; dir: string; name: string }> {
    const r = await this.post(
      '/agent/handoff',
      (raw) => {
        const b = raw as { runId?: unknown; dir?: unknown; name?: unknown }
        if (typeof b?.runId !== 'string' || typeof b?.dir !== 'string')
          throw new Error('/agent/handoff 响应缺 runId/dir')
        return { runId: b.runId, dir: b.dir, name: String(b.name ?? '') }
      },
      { ...(projectName?.trim() ? { projectName: projectName.trim() } : {}) }
    )
    // 帧不清窗：S0 的讨论和 S1 的施工连着看——但镜子从这一刻起换成新工程的桶（S0 的留在首页那面）
    this.setBinding(r.dir)
    // S0 的讨论已经折进任务书（工程里有 S1 接着谈），首页那面镜子清干净：
    // 不清的话回主页还能看到上一支片的建片讨论，像「工程的会话跟到了首页」
    this.buckets.set('', [])
    await this.refreshStatus()
    this.syncPipes()
    return r
  }

  /** 散会：S0 的 run 收掉、任务书归档留痕（主进程负责落 briefs/） */
  async abandon(): Promise<void> {
    await this.post('/agent/abandon', (raw) => raw as { ok: true })
    await this.refreshStatus()
    this.syncPipes()
  }

  /**
   * 离开首页：讨论态（dir=null）如实作废——S0/S1 模型里没有「换回来接着谈」这条路径，
   * 留着一条没人看的会话只会造出中间态。绑了工程的 S1 不动（主进程同样设了闸，视图过期也掐不掉）。
   * 首页的帧桶一并清空：进编辑器再回来，首页就是干净的一面镜子，不会挂着进编辑器前的讨论。
   */
  async leaveHome(): Promise<void> {
    await this.refreshStatus()
    const s = this.view.status
    if (!s || s.dir !== null) return
    const held = s.state !== 'idle' && !TERMINAL.has(s.state)
    if (!held && !s.pendingBrief) {
      this.buckets.set('', [])
      return
    }
    await this.abandon().catch(() => undefined)
    this.buckets.set('', [])
  }

  setOpen(open: boolean): void {
    this.set({ open })
    this.syncPipes()
    if (open) void this.refreshStatus()
  }

  /** 页面挂载时声明自己绑哪个工程（首页 = null）：镜子只回放这个桶的帧，切工程即换镜子 */
  setBinding(dir: string | null): void {
    if (this.binding === dir) return
    this.binding = dir
    // 首页不回放历史：S0 是「这一屏的讨论态」，handoff 之后那段讨论属于任务书与工程；
    // 回放它只会让人以为「工程的会话跟到了首页」（真机反馈：编辑器回主页，会话区还挂着工程的会话）
    this.set({ frames: this.buckets.get(dir ?? '') ?? [], history: [] })
    if (dir) void this.loadHistory(dir)
  }

  /**
   * 拉一次会话历史（session jsonl 的落盘回放）：重开工程 / 刷新后会话区不再空白。
   * 只在换绑时拉、拉到的是「当时的快照」——之后的过程由实时帧流负责，两者不会互相覆盖；
   * 慢响应只在绑定没变时落，防止切了工程又被旧目录的响应盖回去。拉不到不挡实时流。
   */
  private async loadHistory(dir: string | null): Promise<void> {
    try {
      const history = await this.send(
        'GET',
        `/agent/history${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`,
        (raw) => {
          const b = raw as { history?: unknown }
          if (!Array.isArray(b?.history)) throw new Error('/agent/history 响应缺 history 数组')
          const out: AgentHistoryBubble[] = []
          for (const h of b.history) {
            const o = h as { role?: unknown; text?: unknown }
            if ((o.role === 'user' || o.role === 'assistant') && typeof o.text === 'string')
              if (o.text.trim()) out.push({ role: o.role, text: o.text })
          }
          return out
        }
      )
      if ((this.binding ?? '') === (dir ?? '')) this.set({ history })
    } catch {
      // 历史只是回放，拿不到就少显示一截，不该变成错误条打断实时会话
    }
  }

  // ===== 管道（SSE + 状态轮询） =====

  private syncPipes(): void {
    if (this.needsPipe) {
      if (!this.controller) {
        const c = new AbortController()
        this.controller = c
        void this.pump(c)
      }
      if (!this.poll)
        this.poll = setInterval(() => {
          void this.refreshStatus()
        }, STATUS_POLL_MS)
      return
    }
    this.controller?.abort()
    this.controller = null
    if (this.retry) {
      clearTimeout(this.retry)
      this.retry = null
    }
    if (this.poll) {
      clearInterval(this.poll)
      this.poll = null
    }
    this.set({ connected: false })
  }

  /** 读一条 SSE：坏帧点名（parseAgentSseFrame 会抛），流自然结束时按游标重挂 */
  private async pump(c: AbortController): Promise<void> {
    let buf = ''
    try {
      const res = await fetch(`${backendBase()}/agent/events?after=${this.cursor}`, {
        signal: c.signal
      })
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? `/agent/events 失败：HTTP ${res.status}`)
      }
      this.set({ connected: true, error: '' })
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let idx = buf.indexOf('\n\n')
        while (idx >= 0) {
          const text = buf.slice(0, idx)
          buf = buf.slice(idx + 2)
          const frame = parseAgentSseFrame(text)
          if (frame) this.onFrame(frame)
          idx = buf.indexOf('\n\n')
        }
      }
    } catch (e) {
      if (!c.signal.aborted)
        this.set({ error: e instanceof Error ? e.message : String(e), connected: false })
    }
    if (this.controller !== c) return
    this.controller = null
    this.set({ connected: false })
    // run 还在但流断了（主进程重启/网络抖动）：稍后按游标重挂，事件不会丢
    if (this.needsPipe)
      this.retry = setTimeout(() => {
        this.retry = null
        this.syncPipes()
      }, 1500)
    else this.syncPipes()
  }

  private onFrame(frame: AgentFrame): void {
    this.cursor = Math.max(this.cursor, frame.seq)
    // 帧按 run 归桶（工程隔离）：run_started 自报 dir，其余帧沿 runId 认亲；
    // 认不到亲的（理论不该有）落进当前绑定的桶，实况不至于失踪
    if (frame.type === 'run_started') this.runDir.set(frame.runId, frame.dir)
    const dir =
      frame.type === 'run_started' ? frame.dir : (this.runDir.get(frame.runId) ?? this.binding)
    const key = dir ?? ''
    const prev = this.buckets.get(key) ?? []
    const frames = [...prev, frame]
    this.buckets.set(key, frames.length > VIEW_MAX_FRAMES ? frames.slice(-VIEW_MAX_FRAMES) : frames)
    if (key === (this.binding ?? '')) this.set({ frames })
    // 终帧要立刻对一次账：徽标从「在跑」变「done/failed」不能等下一轮轮询
    if (frame.type === 'run_finished') void this.refreshStatus().then(() => this.syncPipes())
  }
}

export const agentFeed = new AgentFeed()

/** 页面侧唯一的读法：视图是单源的镜子，页面不持有第二份聊天状态 */
export function useAgentView(): AgentView {
  return useSyncExternalStore(agentFeed.subscribe, agentFeed.getSnapshot, agentFeed.getSnapshot)
}

/** 背后有没有活（含等点头）：页面的「跑」按钮据此收口——单 run 纪律，UI 先把住一道 */
export function isRunLive(s: AgentStatus | null): boolean {
  return Boolean(s && LIVE.has(s.state))
}

/**
 * 指令框的唯一发送语义：跑着 = 注入这一轮（steer）；同一条会话刚收尾 = 接着说（nextRun）；
 * 其余 = 开新一轮。另一个工程的 run 还在跑时停手——单 run 纪律，别把话注错人。
 */
export type ComposerMode = 'run' | 'steer' | 'resume' | 'blocked'

export function composerMode(s: AgentStatus | null, dir: string | null): ComposerMode {
  if (!isRunLive(s)) return s && s.state !== 'idle' && s.dir === dir ? 'resume' : 'run'
  return s && s.dir === dir ? 'steer' : 'blocked'
}

/** run 的进程事实（回合/工具/花费）：徽标与对话框头部共用一份口径 */
export function statusLine(s: AgentStatus | null): string {
  if (!s || s.state === 'idle') return '内部 AI 空闲'
  const bits = [`思考档:${thinkingLabelOf(s.thinking)}`, `${s.turns} 回合`, `${s.toolCalls} 工具`]
  if (s.costUsd > 0) bits.push(`$${s.costUsd.toFixed(4)}`)
  return `${s.role === 'discuss' ? '讨论' : '施工'} · ${s.provider}/${s.model} · ${bits.join(' · ')}`
}
