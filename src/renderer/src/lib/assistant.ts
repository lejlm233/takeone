/**
 * 鹿溪助手的渲染层镜子：与内部 AI 同一套「事件单源」纪律，但独立实例、独立路径。
 *
 * 助手跨页面常驻，所以这一面镜子由 App.tsx 挂在页面切换之外；
 * 它和主会话（agentFeed）与灵感会话（inspirationChat）物理上不串桶。
 * 本地只攒帧，不存第二份聊天状态；重挂按 seq 游标补看。
 */
import { useSyncExternalStore } from 'react'
import {
  agentStatusSchema,
  parseAgentSseFrame,
  type AgentFrame,
  type AgentStatus
} from '../../../shared/agent-contract.ts'
import { backendBase } from './backend'

const VIEW_MAX_FRAMES = 600
const STATUS_POLL_MS = 4000
const LIVE = new Set(['running', 'waiting_approval'])

export interface AssistantView {
  open: boolean
  frames: AgentFrame[]
  status: AgentStatus | null
  error: string
  connected: boolean
  history: { role: 'user' | 'assistant'; text: string }[]
}

type Listener = () => void

class AssistantFeed {
  private view: AssistantView = {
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
  private cursor = 0
  private historyLoaded = false
  /** 起跑中的那一次：双击 / 双挂载 / 重投只认同一个 Promise，不另起 run */
  private starting: Promise<void> | null = null

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = (): AssistantView => this.view

  private set(patch: Partial<AssistantView>): void {
    this.view = { ...this.view, ...patch }
    for (const fn of this.listeners) fn()
  }

  private get live(): boolean {
    const s = this.view.status?.state
    return s ? LIVE.has(s) : false
  }
  private get needsPipe(): boolean {
    return this.view.open || this.live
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

  /** 挂载时拉一次全局会话历史：重开应用也能看见助手之前说过什么 */
  async loadHistory(): Promise<void> {
    if (this.historyLoaded) return
    this.historyLoaded = true
    try {
      const { history, archived } = await this.send('GET', '/assistant/history', (raw) => {
        const b = raw as { history?: unknown; archived?: unknown }
        const list = Array.isArray(b?.history) ? b.history : []
        return {
          archived: b?.archived === true,
          history: list
            .map((h) => {
              const o = h as { role?: unknown; text?: unknown }
              return o.role === 'user' || o.role === 'assistant'
                ? { role: o.role, text: String(o.text ?? '') }
                : null
            })
            .filter(
              (h): h is { role: 'user' | 'assistant'; text: string } =>
                h !== null && h.text.trim().length > 0
            )
        }
      })
      // 旧会话已归档：界面镜像也清空，别挂着一段用户再也接不上的历史
      this.set({ history, ...(archived ? { frames: [] } : {}) })
    } catch {
      // 历史只是回放，拿不到不挡实时会话
    }
  }

  async refreshStatus(): Promise<void> {
    try {
      const status = await this.send('GET', '/assistant/status', (raw) =>
        agentStatusSchema.parse(raw)
      )
      this.set({ status })
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** 起一轮助手会话：清空实时帧（历史仍在），游标对齐服务端最后一帧 */
  async run(prompt: string, keepHistory = false): Promise<void> {
    if (this.starting) return this.starting
    const p = this.startRun(prompt, keepHistory)
    this.starting = p
    try {
      await p
    } finally {
      if (this.starting === p) this.starting = null
    }
  }

  private async startRun(prompt: string, keepHistory: boolean): Promise<void> {
    this.set({ error: '' })
    const body = await this.send(
      'POST',
      '/assistant/run',
      (raw) => {
        const b = raw as { runId?: unknown; status?: unknown; archived?: unknown }
        if (typeof b?.runId !== 'string') throw new Error('/assistant/run 响应缺 runId')
        return {
          runId: b.runId,
          archived: b.archived === true,
          status: agentStatusSchema.parse(b.status)
        }
      },
      { prompt }
    )
    this.cursor = body.status.lastSeq
    this.set({
      open: true,
      // 归档了就当新会话：历史与帧都清掉；否则按调用方决定要不要保留历史
      ...(body.archived || !keepHistory ? { frames: [], history: [] } : {}),
      status: body.status
    })
    this.syncPipes()
  }

  async nextRun(prompt: string): Promise<void> {
    await this.run(prompt, true)
  }

  steer(text: string): Promise<{ ok: true }> {
    return this.send('POST', '/assistant/steer', (raw) => raw as { ok: true }, { text })
  }
  cancel(): Promise<{ ok: true }> {
    return this.send('POST', '/assistant/cancel', (raw) => raw as { ok: true })
  }
  approve(callId: string, decision: 'approve' | 'deny'): Promise<{ ok: true }> {
    return this.send('POST', '/assistant/approve', (raw) => raw as { ok: true }, {
      callId,
      decision
    })
  }

  setOpen(open: boolean): void {
    this.set({ open })
    this.syncPipes()
    if (open) {
      void this.refreshStatus()
      void this.loadHistory()
    }
  }

  private syncPipes(): void {
    if (this.needsPipe) {
      if (!this.controller) {
        const c = new AbortController()
        this.controller = c
        void this.pump(c)
      }
      if (!this.poll) this.poll = setInterval(() => void this.refreshStatus(), STATUS_POLL_MS)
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

  private async pump(c: AbortController): Promise<void> {
    let buf = ''
    try {
      const res = await fetch(`${backendBase()}/assistant/events?after=${this.cursor}`, {
        signal: c.signal
      })
      if (!res.ok || !res.body) throw new Error(`/assistant/events 失败：HTTP ${res.status}`)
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
    this.cursor = Math.max(this.cursor, frame.seq)
    const frames = [...this.view.frames, frame]
    this.set({ frames: frames.length > VIEW_MAX_FRAMES ? frames.slice(-VIEW_MAX_FRAMES) : frames })
    if (frame.type === 'run_finished') void this.refreshStatus().then(() => this.syncPipes())
  }
}

export const assistantFeed = new AssistantFeed()

export function useAssistantView(): AssistantView {
  return useSyncExternalStore(
    assistantFeed.subscribe,
    assistantFeed.getSnapshot,
    assistantFeed.getSnapshot
  )
}
