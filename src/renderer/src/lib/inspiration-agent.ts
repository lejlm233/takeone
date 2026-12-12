/**
 * 灵感会话的渲染层外壳：跟 lib/agent.ts 同一套纪律，但走另一条实例与另一组路由。
 *
 * 为什么不复用 agentFeed：主会话是单 run 状态机 + 按绑定目录分桶的帧流，灵感会话要能在
 * 出片的同时聊大纲，两边的状态、帧、审批闸必须物理分开。主进程那边给的是独立的
 * AgentService 实例（/inspiration/agent/*），这里就对应一面独立的镜子。
 *
 * 三条纪律与主会话一致：
 * 1. 不留第二份聊天状态——只攒帧流见过的条目，历史来自 session jsonl 的回放；
 * 2. 不做时间/顺序计算——帧序由主进程 seq 决定，UI 按到达顺序 append；
 * 3. 换条目即换镜子：每条灵感按 id 算独立 sessionKey，切走就清空当前帧窗。
 *
 * 同一时刻只展示一条灵感的会话（弹窗是单选），所以这里只需要一个绑定，不做分桶。
 */
import { useSyncExternalStore } from 'react'
import {
  agentStatusSchema,
  parseAgentSseFrame,
  type AgentFrame,
  type AgentStatus
} from '../../../shared/agent-contract.ts'
import { backendBase } from './backend'

/** 帧窗上限：弹窗里的会话是短对话，留太多只让 DOM 变重 */
const VIEW_MAX_FRAMES = 240
const STATUS_POLL_MS = 4000
const LIVE = new Set(['running', 'waiting_approval'])

export interface InspirationChatView {
  /** 当前绑定的灵感 id：null = 还没有条目（空库 / 未选中） */
  inspirationId: string | null
  frames: AgentFrame[]
  status: AgentStatus | null
  /** 落盘历史（session jsonl 回放）：实时帧流之前显示 */
  history: { role: 'user' | 'assistant'; text: string }[]
  error: string
  connected: boolean
}

type Listener = () => void

class InspirationChatFeed {
  private view: InspirationChatView = {
    inspirationId: null,
    frames: [],
    status: null,
    history: [],
    error: '',
    connected: false
  }
  private listeners = new Set<Listener>()
  private controller: AbortController | null = null
  private poll: ReturnType<typeof setInterval> | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private cursor = 0
  /**
   * 收不收帧：切条目时先关上，等这一条自己起了 run 再打开。
   * 否则上一条还在跑的 run 的帧会飘进这一条的窗口——「不串台」就被破了。
   */
  private acceptFrames = false

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = (): InspirationChatView => this.view

  private set(patch: Partial<InspirationChatView>): void {
    this.view = { ...this.view, ...patch }
    for (const fn of this.listeners) fn()
  }

  private get live(): boolean {
    const s = this.view.status?.state
    return s ? LIVE.has(s) : false
  }

  private get needsPipe(): boolean {
    return this.view.inspirationId !== null && this.live
  }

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

  /**
   * 换绑定：切到另一条灵感（或 null 收起）。
   * 帧窗清空、游标归零、历史重新回放——绝不让上一条的聊天漏进这一条的屏。
   */
  bind(inspirationId: string | null): void {
    if (this.view.inspirationId === inspirationId) return
    // 正在跑的那一轮属于上一条灵感：切走就撤掉，它的输出这一屏也没地方显示
    if (this.live) void this.cancel().catch(() => undefined)
    this.acceptFrames = false
    this.set({ inspirationId, frames: [], history: [], error: '', status: null, connected: false })
    this.stopPipes()
    if (inspirationId) {
      void this.refreshStatus()
      void this.loadHistory(inspirationId)
    }
  }

  async run(prompt: string): Promise<void> {
    const id = this.view.inspirationId
    if (!id) throw new Error('还没选中灵感，先点左边一条再聊')
    this.set({ error: '' })
    // 先开闸再发：run_started 可能比 HTTP 响应更早到
    this.acceptFrames = true
    const body = await this.send(
      'POST',
      '/inspiration/agent/run',
      (raw) => {
        const b = raw as { runId?: unknown; status?: unknown }
        if (typeof b?.runId !== 'string') throw new Error('/inspiration/agent/run 响应缺 runId')
        return { runId: b.runId, status: agentStatusSchema.parse(b.status) }
      },
      { prompt, inspirationId: id }
    )
    this.cursor = body.status.lastSeq
    this.set({ frames: [], status: body.status })
    this.syncPipes()
  }

  steer(text: string): Promise<{ ok: true }> {
    return this.send('POST', '/inspiration/agent/steer', (raw) => raw as { ok: true }, { text })
  }

  cancel(): Promise<{ ok: true }> {
    return this.send('POST', '/inspiration/agent/cancel', (raw) => raw as { ok: true })
  }

  async refreshStatus(): Promise<void> {
    try {
      const status = await this.send('GET', '/inspiration/agent/status', (raw) =>
        agentStatusSchema.parse(raw)
      )
      this.set({ status })
      this.syncPipes()
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** 历史回放：慢响应只在绑定没变时落，防止切了条目又被旧 id 的响应盖回去 */
  private async loadHistory(inspirationId: string): Promise<void> {
    try {
      const history = await this.send(
        'GET',
        `/inspiration/agent/history?inspirationId=${encodeURIComponent(inspirationId)}`,
        (raw) => {
          const b = raw as { history?: unknown }
          if (!Array.isArray(b?.history)) throw new Error('历史响应缺 history 数组')
          const out: { role: 'user' | 'assistant'; text: string }[] = []
          for (const h of b.history) {
            const o = h as { role?: unknown; text?: unknown }
            if ((o.role === 'user' || o.role === 'assistant') && typeof o.text === 'string')
              if (o.text.trim()) out.push({ role: o.role, text: o.text })
          }
          return out
        }
      )
      if (this.view.inspirationId === inspirationId) this.set({ history })
    } catch {
      // 历史只是回放，拿不到就少显示一截，不该变成错误条打断实时会话
    }
  }

  // ===== 管道 =====

  private stopPipes(): void {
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
  }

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
    this.stopPipes()
    this.set({ connected: false })
  }

  private async pump(c: AbortController): Promise<void> {
    let buf = ''
    try {
      const res = await fetch(`${backendBase()}/inspiration/agent/events?after=${this.cursor}`, {
        signal: c.signal
      })
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? `/inspiration/agent/events 失败：HTTP ${res.status}`)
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
    if (this.needsPipe)
      this.retry = setTimeout(() => {
        this.retry = null
        this.syncPipes()
      }, 1500)
    else this.syncPipes()
  }

  private onFrame(frame: AgentFrame): void {
    // 游标照走（免得重连时把旧 run 的帧重新捞回来），但不往这一条的窗口里塞
    this.cursor = Math.max(this.cursor, frame.seq)
    if (!this.acceptFrames) return
    const frames = [...this.view.frames, frame]
    this.set({ frames: frames.length > VIEW_MAX_FRAMES ? frames.slice(-VIEW_MAX_FRAMES) : frames })
    if (frame.type === 'run_finished') void this.refreshStatus()
  }
}

export const inspirationChat = new InspirationChatFeed()

export function useInspirationChat(): InspirationChatView {
  return useSyncExternalStore(
    inspirationChat.subscribe,
    inspirationChat.getSnapshot,
    inspirationChat.getSnapshot
  )
}

/** 背后有没有活：弹窗据此把「发送」切成「插一句」，与主会话同一口径 */
export function isInspirationRunLive(s: AgentStatus | null): boolean {
  return Boolean(s && LIVE.has(s.state))
}
