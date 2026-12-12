/**
 * M5 AI 回路的账本：每工程一份 journal.jsonl（追加式，一行一条 JSON）。
 * 写入方（人 patch / 外部 AI patch / 重配 / 渲染）都记账，读取方（编辑器 4s 轮询、MCP get_journal）
 * 对账后用 consumedBy 划账——同一条被 UI 消费过就不再重复触发刷新。
 * 本文件 node-free：主进程与 renderer 与 node:test 都直接吃；跨文件导入带 .ts 扩展。
 */
import { z } from 'zod'

export const JOURNAL_FILE_NAME = 'journal.jsonl'
/**
 * `host` = 宿主自己判定的阶段迁移（工作室模式）：不是 AI 说的，也不是人改的文档，
 * 而是磁盘事实验出来的「从哪一阶段退到哪一阶段」。
 */
export const JOURNAL_SOURCES = ['human', 'agent', 'system', 'host'] as const

/** 归档文件：已消费且足够老的行挪到这里（主账本只留活跃历史，轮询不读归档） */
export const JOURNAL_ARCHIVE_FILE_NAME = 'journal-archive.jsonl'
/** 归档门槛：已被全部读者消费且落账超过 7 天 */
export const JOURNAL_ARCHIVE_AFTER_MS = 7 * 24 * 3600 * 1000

export const journalEntrySchema = z.object({
  /** 批次内单调 id：UI 轮询按它去重，consumedBy 按它划账 */
  id: z.string().min(1).max(64),
  /** ISO 时间戳 */
  ts: z.string().min(1),
  source: z.enum(JOURNAL_SOURCES),
  /** 改了什么：doc 路径 / 段 id / 'tts seg=n1' 这类人话靶子 */
  target: z.string().min(1).max(200),
  /** 变更前（截断后的短文本，账本不是第二份 doc） */
  old: z.string().max(200).default(''),
  /** 变更后 */
  new: z.string().max(200).default(''),
  /** 已被哪些读者消费掉（'ui' / 'mcp'），空 = 还没人认领 */
  consumedBy: z.array(z.string().min(1).max(32)).default([])
})
export type JournalEntry = z.infer<typeof journalEntrySchema>

export const journalPageSchema = z.object({
  entries: z.array(journalEntrySchema),
  /** 本页最后一条 id；轮询方存下来做「比这个新」的查询 */
  latestId: z.string().nullable()
})
export type JournalPage = z.infer<typeof journalPageSchema>

let seq = 0
/** id 既要单调又要可排序：时间戳 36 进制 + 进程内自增 */
export function newJournalId(now = Date.now()): string {
  seq = (seq + 1) % 1296
  return `${now.toString(36)}-${seq.toString(36)}`
}

export function journalEntry(input: {
  id?: string
  ts?: string
  source: JournalEntry['source']
  target: string
  old?: string
  new?: string
  consumedBy?: string[]
}): JournalEntry {
  return journalEntrySchema.parse({
    id: input.id ?? newJournalId(),
    ts: input.ts ?? new Date().toISOString(),
    source: input.source,
    target: input.target,
    old: input.old ?? '',
    new: input.new ?? '',
    consumedBy: input.consumedBy ?? []
  })
}

/** 账本行序列化：一行一条，追加写 */
export function toJournalLine(entry: JournalEntry): string {
  return JSON.stringify(entry)
}

/**
 * 宽容读：坏行（半截 json / 不合契约）跳过并点名，绝不让一条脏行把整个账本读废。
 */
export function parseJournalLines(raw: string): {
  entries: JournalEntry[]
  errors: string[]
} {
  const entries: JournalEntry[] = []
  const errors: string[] = []
  raw.split(/\r?\n/).forEach((line, i) => {
    const text = line.trim()
    if (!text) return
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      errors.push(`第 ${i + 1} 行不是合法 json（已跳过）`)
      return
    }
    const checked = journalEntrySchema.safeParse(parsed)
    if (!checked.success) {
      errors.push(
        `第 ${i + 1} 行不合 journal 契约（已跳过）：${checked.error.issues[0]?.message ?? ''}`
      )
      return
    }
    entries.push(checked.data)
  })
  return { entries, errors }
}

/** id 可排序（时间戳前缀），「比 afterId 新」就是字典序更大 */
export function pickNewer(entries: JournalEntry[], afterId: string | null): JournalEntry[] {
  if (!afterId) return entries
  return entries.filter((e) => e.id > afterId)
}

/** 划账：把 by 加进这些 id 的 consumedBy（已含则幂等） */
export function markConsumed(
  entries: JournalEntry[],
  ids: string[],
  by: string
): { entries: JournalEntry[]; changed: number } {
  const set = new Set(ids)
  let changed = 0
  const next = entries.map((e) => {
    if (!set.has(e.id) || e.consumedBy.includes(by)) return e
    changed++
    return { ...e, consumedBy: [...e.consumedBy, by] }
  })
  return { entries: next, changed }
}

/**
 * 归档切分：已被全部读者消费（consumedBy 非空）且落账超过 maxAgeMs 的行挪进 archive，
 * 其余留在主账本。纯函数可单测；调用方负责落盘（主文件原子重写 + 归档文件追加）。
 */
export function splitArchivable(
  entries: JournalEntry[],
  now = Date.now(),
  maxAgeMs = JOURNAL_ARCHIVE_AFTER_MS
): { keep: JournalEntry[]; archive: JournalEntry[] } {
  const cutoff = now - maxAgeMs
  const keep: JournalEntry[] = []
  const archive: JournalEntry[] = []
  for (const e of entries) {
    const old = Date.parse(e.ts)
    ;(Number.isFinite(old) && old < cutoff && e.consumedBy.length > 0 ? archive : keep).push(e)
  }
  return { keep, archive }
}

/** 短文本口径：账本里的 old/new 只做人话对照，超长截断 */ export function brief(
  value: unknown,
  max = 120
): string {
  if (value === undefined) return '无'
  if (typeof value === 'string') return clip(value, max)
  try {
    return clip(JSON.stringify(value) ?? String(value), max)
  } catch {
    return clip(String(value), max)
  }
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}
