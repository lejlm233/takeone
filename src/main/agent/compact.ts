/**
 * 请求前上下文压缩（P6-7）：只改**发给模型的那一份**，pi 的内部 transcript 与会话文件保持完整。
 *
 * 为什么需要：真机 run 86682706 一条 20 秒片烧了 163 万 token，15 回合平均每回合上下文接近 11 万。
 * pi 不做历史裁剪，而工具回执（整份源码、qa 原文、写盘参数）每回合都要重发一遍。这里做三件事：
 * 1. 旧的工具回执压成一行（图片块直接换成占位，base64 不配反复占窗口）；
 * 2. 旧 assistant 的大块工具参数（write_studio_file 的整份 text）压成 `{compressed:true}`——工具调用
 *    仍然成对保留，消息结构合法；
 * 3. 压完还超预算，就整组丢最旧的消息（user / assistant+它的 toolResult 为一组，绝不拆散），
 *    并在开头留一条「已压缩 N 组」的说明。尾部 `keepRecent` 条原样不动：正在做的那几步不能被压。
 *
 * 估 token 的口径：中日韩字符按 1、其余按 4 字符 1（偏保守），图片按每张 1k 估。
 * 纯函数、无 IO：同一条消息数组每次得到同一结果，测试可直接钉。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'

type AnyBlock = Record<string, unknown>
type AnyMessage = { role: string; content?: unknown; [key: string]: unknown }

/** 中日韩字符 + 全角标点：这些字符在多数分词器里接近 1 token 一个 */
const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/g
/** 尾部原样保留的缺省条数（正在做的那几步） */
export const DEFAULT_KEEP_RECENT = 10

export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjk = text.match(CJK_RE)?.length ?? 0
  return Math.ceil(cjk + (text.length - cjk) / 4)
}

function blockTokens(block: unknown): number {
  if (!block || typeof block !== 'object') return 0
  const b = block as AnyBlock
  switch (b.type) {
    case 'text':
      return estimateTokens(String(b.text ?? ''))
    case 'thinking':
      return estimateTokens(String(b.thinking ?? ''))
    case 'image':
      // 视觉 token 与 base64 长度无关，一张缩到 768 宽的图按 1k 估足够了
      return 1000
    case 'toolCall':
      return estimateTokens(JSON.stringify(b.arguments ?? {})) + 8
    default:
      return estimateTokens(JSON.stringify(b))
  }
}

function contentTokens(content: unknown): number {
  if (typeof content === 'string') return estimateTokens(content)
  if (Array.isArray(content)) return content.reduce((n: number, b) => n + blockTokens(b), 0)
  return 0
}

function messageTokens(m: AgentMessage): number {
  return contentTokens((m as AnyMessage).content) + 8
}

export function transcriptTokens(messages: readonly AgentMessage[]): number {
  return messages.reduce((n, m) => n + messageTokens(m), 0)
}

function stubText(label: string, tokens: number): string {
  return `[旧工具结果已压缩：${label}，原约 ${tokens} token；需要时再调用一次工具，会话文件里仍有全文]`
}

/** 压一份 toolResult：保留 toolCallId / toolName / isError 这些结构字段，只换内容 */
function stubToolResult(m: AgentMessage): AgentMessage {
  const mm = m as AnyMessage
  const label = String(mm.toolName ?? '工具')
  const tokens = contentTokens(mm.content)
  return {
    ...mm,
    content: [{ type: 'text', text: stubText(label, tokens) }]
  } as unknown as AgentMessage
}

/** 压一条 assistant：旧思考换占位，旧的大块工具参数换 `{compressed:true}` */
function stubAssistant(m: AgentMessage): AgentMessage {
  const mm = m as AnyMessage
  if (!Array.isArray(mm.content)) return m
  let changed = false
  const content = mm.content.map((raw) => {
    const b = raw as AnyBlock
    if (b.type === 'thinking') {
      changed = true
      return { type: 'text', text: '（旧思考过程已省略）' }
    }
    if (b.type === 'toolCall' && estimateTokens(JSON.stringify(b.arguments ?? {})) > 400) {
      changed = true
      return { ...b, arguments: { compressed: true } }
    }
    return raw
  })
  return changed ? ({ ...mm, content } as unknown as AgentMessage) : m
}

/** 压一条 user：图片换占位，超长文本留头尾（用户原话通常很短，这条主要防粘贴大段素材清单） */
function stubUser(m: AgentMessage, maxTokens: number): AgentMessage {
  const mm = m as AnyMessage
  if (!Array.isArray(mm.content)) {
    if (typeof mm.content !== 'string' || estimateTokens(mm.content) <= maxTokens) return m
    return {
      ...mm,
      content: `${mm.content.slice(0, maxTokens * 2)}…（用户消息已截断）`
    } as unknown as AgentMessage
  }
  let changed = false
  const content = mm.content.map((raw) => {
    const b = raw as AnyBlock
    if (b.type === 'image') {
      changed = true
      return { type: 'text', text: '（旧图片已省略）' }
    }
    return raw
  })
  return changed ? ({ ...mm, content } as unknown as AgentMessage) : m
}

interface Group {
  messages: AgentMessage[]
  /** 以 assistant 开头、后面挂着 toolResult：丢的时候必须整组丢，否则 toolResult 成了孤儿 */
  assistantLed: boolean
}

function groupMessages(messages: readonly AgentMessage[]): Group[] {
  const groups: Group[] = []
  let cur: Group | null = null
  for (const m of messages) {
    const role = (m as AnyMessage).role
    if (role === 'system' || role === 'user' || role === 'assistant') {
      cur = { messages: [m], assistantLed: role === 'assistant' }
      groups.push(cur)
    } else if (cur?.assistantLed) {
      cur.messages.push(m)
    } else {
      cur = { messages: [m], assistantLed: false }
      groups.push(cur)
    }
  }
  return groups
}

export interface CompactOptions {
  /** 提示词预算（估算 token） */
  maxTokens: number
  /** 尾部原样保留的消息条数 */
  keepRecent: number
}

export interface CompactStats {
  beforeTokens: number
  afterTokens: number
  stubbedResults: number
  stubbedCalls: number
  droppedGroups: number
}

/**
 * 返回压缩后的消息数组；没超预算就原样返回**同一个数组**（调用方可用 `!==` 判断有没有压）。
 * 压缩只发生在发给模型的那一份，调用方不要把它写回会话文件。
 */
export function compactTranscript(
  messages: AgentMessage[],
  opts: CompactOptions
): { messages: AgentMessage[]; stats: CompactStats } {
  const before = transcriptTokens(messages)
  const stats: CompactStats = {
    beforeTokens: before,
    afterTokens: before,
    stubbedResults: 0,
    stubbedCalls: 0,
    droppedGroups: 0
  }
  if (before <= opts.maxTokens) return { messages, stats }

  // 第一轮：旧的工具回执 / 大块工具参数 / 旧图片——尾部 keepRecent 条不动
  const cutoff = Math.max(0, messages.length - opts.keepRecent)
  const stubbed = messages.map((m, i) => {
    if (i >= cutoff) return m
    const role = (m as AnyMessage).role
    if (role === 'toolResult') {
      if (contentTokens((m as AnyMessage).content) < 200) return m
      stats.stubbedResults++
      return stubToolResult(m)
    }
    if (role === 'assistant') {
      const next = stubAssistant(m)
      if (next !== m) stats.stubbedCalls++
      return next
    }
    if (role === 'user') return stubUser(m, 4000)
    return m
  })

  let after = transcriptTokens(stubbed)
  if (after <= opts.maxTokens) {
    stats.afterTokens = after
    return { messages: stubbed, stats }
  }

  // 第二轮：整组丢最旧的消息，保留开头的 system + 第一条 user（原始诉求）与尾部几组
  const groups = groupMessages(stubbed)
  const head: Group[] = []
  let hi = 0
  while (hi < groups.length && (groups[hi].messages[0] as AnyMessage).role === 'system') {
    head.push(groups[hi])
    hi++
  }
  if (hi < groups.length && (groups[hi].messages[0] as AnyMessage).role === 'user') {
    head.push(groups[hi])
    hi++
  }
  const headTokens = head.reduce(
    (n, g) => n + g.messages.reduce((x, m) => x + messageTokens(m), 0),
    0
  )
  const tail: Group[] = []
  let ti = groups.length
  let tailTokens = 0
  // 至少保留最后两组（一轮用户/工具交互），再按预算往前收
  while (ti > hi) {
    const g = groups[ti - 1]
    const gTokens = g.messages.reduce((x, m) => x + messageTokens(m), 0)
    if (tail.length >= 2 && headTokens + tailTokens + gTokens > opts.maxTokens) break
    tail.unshift(g)
    tailTokens += gTokens
    ti--
  }
  const dropped = groups.slice(hi, ti).length
  stats.droppedGroups = dropped
  if (dropped === 0) {
    stats.afterTokens = after
    return { messages: stubbed, stats }
  }
  const note: AgentMessage = {
    role: 'user',
    content: [
      {
        type: 'text',
        text: `（更早的对话已压缩：省略了 ${dropped} 组旧消息。结论以下面最近几轮的文本与工具回执为准；需要旧细节就重新调用工具查。）`
      }
    ],
    timestamp: Date.now()
  } as unknown as AgentMessage
  const out = [...head.flatMap((g) => g.messages), note, ...tail.flatMap((g) => g.messages)]
  after = transcriptTokens(out)
  stats.afterTokens = after
  return { messages: out, stats }
}
