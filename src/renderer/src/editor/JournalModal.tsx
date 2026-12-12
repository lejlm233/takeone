/**
 * 账本弹窗（M7）：看变更流（human/agent/system 三来源），加载最近 50 条。
 * 编辑器页的 4s 轮询负责「自动同步」；这里只是把账本原文摊开给人看。
 */
import { useEffect, useState } from 'react'
import { IconRefresh, IconX } from '@tabler/icons-react'
import { projectsApi } from '../lib/projects'
import type { JournalEntry } from '../../../shared/journal-schema.ts'

interface JournalModalProps {
  open: boolean
  onClose: () => void
  /** 每次打开换一个数，触发重新拉取 */
  epoch: number
}

function fmtTime(ts: string): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ts
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

const SOURCE_LABEL: Record<JournalEntry['source'], string> = {
  human: '人',
  agent: 'AI',
  system: '系统',
  host: '宿主'
}

export function JournalModal({
  open,
  onClose,
  epoch
}: JournalModalProps): React.JSX.Element | null {
  const [entries, setEntries] = useState<JournalEntry[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!open) return
    let alive = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开即进入加载态，数据在 await 之后才回来
    setLoading(true)
    void projectsApi
      .journal(null)
      .then((page) => {
        if (!alive) return
        // readJournal 已按「最新在前」返回（slice(-limit).reverse()），这里直接摊开
        setEntries(page.entries)
        setError('')
      })
      .catch((e: unknown) => {
        if (!alive) return
        setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open, epoch, nonce])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="变更账本"
        className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-lg border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <h2 className="mr-auto text-sm font-bold">变更账本（最近 {entries.length} 条）</h2>
          <button
            type="button"
            onClick={() => setNonce((n) => n + 1)}
            className="flex items-center gap-1 rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
          >
            <IconRefresh size={12} stroke={1.8} /> 刷新
          </button>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="rounded border p-1 text-muted-foreground transition-colors hover:border-destructive hover:text-destructive"
          >
            <IconX size={13} stroke={1.8} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {loading && <p className="py-2 text-xs text-muted-foreground">读取中…</p>}
          {error && <p className="py-2 text-xs text-destructive">{error}</p>}
          {!loading && !error && entries.length === 0 && (
            <p className="py-2 text-xs text-muted-foreground">还没有变更记录</p>
          )}
          <ul className="flex flex-col gap-1.5">
            {entries.map((e) => (
              <li
                key={e.id}
                className="flex items-start gap-2 border-b border-border/60 pb-1.5 text-[11px]"
              >
                <span className="w-14 shrink-0 tabular-nums text-muted-foreground">
                  {fmtTime(e.ts)}
                </span>
                <span
                  className={`w-8 shrink-0 rounded px-1 text-center text-[10px] ${
                    e.source === 'agent'
                      ? 'bg-primary/15 text-primary'
                      : 'bg-accent text-muted-foreground'
                  }`}
                >
                  {SOURCE_LABEL[e.source]}
                </span>
                <span className="min-w-0 flex-1 break-all">
                  <b className="font-medium">{e.target}</b>
                  <span className="text-muted-foreground">
                    {' '}
                    {e.old || '无'} → {e.new || '无'}
                  </span>
                  {e.consumedBy.length > 0 && (
                    <span className="ml-1 text-[10px] text-muted-foreground">
                      （已被 {e.consumedBy.join('/')} 认领）
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
