/**
 * 指令框底部的会话动作：浮层开关、审批、同意实施、取消、散会都收在这一行。
 * 浮层只留流式内容（只读镜像），输入与决策只有指令框一处——两套输入面到此收口。
 * 编辑器把会话列表改成常驻内嵌后，浮层开关是死按钮，用 `sessionToggle={false}` 隐藏。
 */
import { useState } from 'react'
import { IconAlertTriangle, IconRobot } from '@tabler/icons-react'
import { agentFeed, isRunLive, useAgentView } from '../lib/agent'

export function AgentComposeActions({
  variant,
  sessionToggle = true,
  onHandoff
}: {
  /** home = 首页讨论态；project = 编辑器里的工程会话 */
  variant: 'home' | 'project'
  /** 会话列表已常驻在旁边时隐藏「会话」浮层开关（默认显示） */
  sessionToggle?: boolean
  /** 首页「同意实施」成功后切进编辑器：S1 已绑工程，界面要跟着过去 */
  onHandoff?: () => void
  /** 首页「工程文件名称」输入框（新建工程时消费；交接不再改名，故此处不再需要） */
  projectName?: string
  onProjectNameChange?: (name: string) => void
}): React.JSX.Element {
  const view = useAgentView()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = isRunLive(view.status)
  const pendingCall = view.status?.pendingApproval ?? null
  const pendingBrief = view.status?.pendingBrief ?? null
  // 散会只收首页讨论（S0）：绑了工程的 S1 由「取消」停，主进程那边同样有闸
  const canDismiss =
    variant === 'home' &&
    view.status !== null &&
    view.status.dir === null &&
    view.status.state !== 'idle'

  const fire = (fn: () => Promise<unknown>): void => {
    setBusy(true)
    setError('')
    void fn()
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }

  return (
    <>
      {sessionToggle && (
        <button
          type="button"
          aria-pressed={view.open}
          aria-label={view.open ? '收起鹿溪会话浮层' : '展开鹿溪会话浮层'}
          title="会话浮层只读：过程在那边看，指令在这里发"
          onClick={() => agentFeed.setOpen(!view.open)}
          className={`flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors hover:border-primary ${
            view.open ? 'border-primary text-primary' : 'text-muted-foreground'
          }`}
        >
          <IconRobot size={12} stroke={1.8} />
          会话
        </button>
      )}
      {pendingCall && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => fire(() => agentFeed.approve(pendingCall.callId, 'approve'))}
            className="btn-grad-primary shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium disabled:opacity-40"
          >
            同意
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => fire(() => agentFeed.approve(pendingCall.callId, 'deny'))}
            className="shrink-0 rounded-md border px-2.5 py-1 text-[11px] transition-colors hover:border-destructive hover:text-destructive disabled:opacity-40"
          >
            否决
          </button>
        </>
      )}
      {variant === 'home' && pendingBrief && (
        <button
          type="button"
          disabled={busy}
          title="按这张任务书在当前工程里开工并进入编辑器（片型已定，不会再改）"
          onClick={() =>
            fire(async () => {
              await agentFeed.handoff()
              onHandoff?.()
            })
          }
          className="btn-grad-primary shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium disabled:opacity-40"
        >
          同意实施
        </button>
      )}
      {live && (
        <button
          type="button"
          disabled={busy}
          onClick={() => fire(() => agentFeed.cancel())}
          className="shrink-0 rounded-md border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-destructive hover:text-destructive disabled:opacity-40"
        >
          取消
        </button>
      )}
      {canDismiss && (
        <button
          type="button"
          disabled={busy}
          title="收掉这条讨论：正在跑的会话取消，手上的任务书按作废归档"
          onClick={() =>
            fire(async () => {
              agentFeed.setOpen(false)
              await agentFeed.leaveHome()
            })
          }
          className="shrink-0 rounded-md border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-destructive hover:text-destructive disabled:opacity-40"
        >
          散会
        </button>
      )}
      {error && (
        <span className="flex min-w-0 items-start gap-1 text-[11px] text-destructive">
          <IconAlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span className="break-all">{error}</span>
        </span>
      )}
    </>
  )
}
