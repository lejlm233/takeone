/**
 * 任务卡弹窗：卡片文本（markdown）就地预览 + 复制。纯展示——内容由主进程共享纯函数生成，
 * 这里不拼一个字（所见即所发）。剪贴板被挡时靠 textarea 全选兜底。
 */
import { useState } from 'react'
import { IconClipboard, IconRobot, IconX } from '@tabler/icons-react'
import type { PromptCard } from '../../../shared/prompt-cards.ts'
import { RichText } from './AgentDialog'

export function TaskCardModal({
  card,
  copied,
  onCopy,
  onClose
}: {
  card: PromptCard
  copied: boolean
  onCopy: () => void
  onClose: () => void
}): React.JSX.Element {
  const [raw, setRaw] = useState(false)
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="任务卡"
        className="flex h-[70vh] w-full max-w-2xl flex-col rounded-lg border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <h2 className="mr-auto flex items-center gap-1.5 text-sm font-bold">
            <IconRobot size={15} stroke={1.8} /> 任务卡 {card.cardId}
          </h2>
          <span className={copied ? 'text-xs text-primary' : 'text-xs text-muted-foreground'}>
            {copied ? '已复制到剪贴板' : '剪贴板未授权时全选下面文本复制'}
          </span>
          <button
            type="button"
            onClick={onCopy}
            className="flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:border-primary"
          >
            <IconClipboard size={13} stroke={1.8} /> 再复制一次
          </button>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
            className="rounded border p-1 text-muted-foreground transition-colors hover:border-destructive hover:text-destructive"
          >
            <IconX size={13} stroke={1.8} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setRaw((v) => !v)}
              className="rounded-md border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
            >
              {raw ? '看排版' : '看原文'}
            </button>
            <span className="text-[11px] text-muted-foreground">
              {raw
                ? '原文可全选复制，内容与点「复制」完全一致'
                : '任务卡按 Markdown / JSON 排版显示'}
            </span>
          </div>
          {raw ? (
            <textarea
              readOnly
              value={card.markdown}
              onFocus={(e) => e.currentTarget.select()}
              className="min-h-0 w-full flex-1 resize-none rounded-md border bg-background p-3 font-mono text-[11px] leading-relaxed outline-none"
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto rounded-md border bg-background p-3 text-xs leading-relaxed">
              <RichText text={card.markdown} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
