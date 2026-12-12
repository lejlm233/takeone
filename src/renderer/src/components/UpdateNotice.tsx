/**
 * 检查更新的 UI：入口图标 + 弹窗（状态钩子在 lib/update.ts，这里只放组件供 fast refresh）。
 *
 * 网络只走主进程 /system/update-check（云端 checkUpdate 双域回落都在那边），
 * 这里只呈现回执；拉取失败静默。点下载走 window.open，主进程已把它转给系统浏览器。
 */
import { IconDownload, IconExternalLink, IconRefresh, IconX } from '@tabler/icons-react'
import type { UpdateState } from '../../../shared/update.ts'
import { TAKEONE_REPO_URL } from '../../../shared/about.ts'

/** 设置按钮左边的小图标：只有确认有新版本才出现 */
export function UpdateButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="发现新版本"
      title="发现新版本，点击查看更新内容"
      data-testid="home-update-open"
      className="update-entry relative shrink-0 rounded-md p-1 text-primary transition-colors hover:bg-primary/10"
    >
      <IconDownload size={17} stroke={1.9} />
      <span
        aria-hidden
        className="absolute right-0 top-0 h-1.5 w-1.5 animate-pulse rounded-full bg-primary"
      />
    </button>
  )
}

export function UpdateModal({
  state,
  open,
  onClose,
  onRefresh,
  checking
}: {
  state: UpdateState | null
  open: boolean
  onClose: () => void
  onRefresh: () => void
  checking: boolean
}): React.JSX.Element | null {
  if (!open || !state) return null
  const hasUpdate = state.hasUpdate
  /** 云端还没配下载链时（首版预留记录）回落项目主页，按钮文案也跟着换 */
  const target = state.downloadUrl || state.downloadUrlBackup || TAKEONE_REPO_URL
  const go = (): void => {
    window.open(target, '_blank', 'noopener,noreferrer')
  }
  const notes = state.notes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="检查更新"
      onClick={onClose}
    >
      <div
        className="card-glass flex max-h-[80vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-lg p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <IconDownload size={18} stroke={1.9} className="text-primary" />
          <h2 className="text-sm font-semibold">{hasUpdate ? '发现新版本' : '已是最新版本'}</h2>
          <span className="ml-auto rounded border border-primary/40 px-1.5 py-0.5 font-display text-[10px] text-primary">
            v{hasUpdate ? state.latestVersion : state.currentVersion}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            title="关闭"
            className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <IconX size={15} stroke={1.8} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>当前版本 v{state.currentVersion}</span>
          {hasUpdate && (
            <>
              <IconExternalLink size={12} stroke={1.8} />
              <span>云端版本 v{state.latestVersion}</span>
            </>
          )}
          {state.checkedAt && (
            <span className="ml-auto">检查于 {new Date(state.checkedAt).toLocaleString()}</span>
          )}
        </div>

        {hasUpdate && (
          <section className="rounded-md border bg-background/50 p-3">
            <h3 className="mb-1.5 text-xs font-medium">更新内容</h3>
            {notes.length > 0 ? (
              <ul className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
                {notes.map((line, i) => (
                  <li key={i} className="flex gap-1.5">
                    <span aria-hidden className="mt-1 h-1 w-1 shrink-0 rounded-full bg-primary" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">云端未提供更新说明，前往下载页查看。</p>
            )}
          </section>
        )}

        {state.error && <p className="text-xs text-muted-foreground">检查未成功：{state.error}</p>}

        <div className="flex items-center gap-2 border-t pt-3">
          <button
            type="button"
            onClick={onRefresh}
            disabled={checking}
            title="重新检查"
            aria-label="重新检查"
            className="rounded-md border px-2 py-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            <IconRefresh size={14} stroke={1.8} className={checking ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-md border px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {hasUpdate ? '稍后' : '知道了'}
          </button>
          {hasUpdate && (
            <button
              type="button"
              onClick={go}
              className="btn-grad-primary rounded-md px-3 py-1 text-xs font-medium"
            >
              {state.downloadUrl || state.downloadUrlBackup ? '前往更新' : '前往项目主页'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
