import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconAlertTriangle,
  IconBolt,
  IconCircleCheck,
  IconDatabase,
  IconDeviceDesktop,
  IconDownload,
  IconLoader2,
  IconMemory,
  IconRefresh,
  IconSparkles,
  IconWifi
} from '@tabler/icons-react'
import { cn } from '../lib/utils'
import { fetchPreflight, fetchSetupStatus, streamInstall } from '../lib/backend'
import { formatBytes, optionalDowngrades, pickInstallJobs } from '../../../shared/setup-logic.ts'
import type {
  InstallEvent,
  PreflightFact,
  PreflightReport,
  SetupStatus
} from '../../../shared/setup-protocol.ts'

const FACT_ICONS: Record<PreflightFact['id'], typeof IconWifi> = {
  os: IconDeviceDesktop,
  memory: IconMemory,
  disk: IconDatabase,
  gpu: IconBolt,
  network: IconWifi
}

type Phase = 'loading' | 'idle' | 'installing' | 'failed'

/** M1 首启闸门：preflight 用户事实 + 缺失依赖安装（SSE 实况），装齐后 onReady 进壳 */
export function SetupPage({ onReady }: { onReady: () => void }): React.JSX.Element {
  const [report, setReport] = useState<PreflightReport | null>(null)
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [failReason, setFailReason] = useState('')
  const [progress, setProgress] = useState<InstallEvent | null>(null)
  const [logs, setLogs] = useState<string[]>([])
  const abortRef = useRef<AbortController | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const [st, pf] = await Promise.all([fetchSetupStatus(), fetchPreflight()])
      setStatus(st)
      setReport(pf)
      if (st.ready) {
        onReady()
        return
      }
      setPhase('idle')
    } catch (e) {
      setFailReason(e instanceof Error ? e.message : String(e))
      setPhase('failed')
    }
  }, [onReady])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时拉本地回环 API：setState 全在 await 之后，非同步级联
    void load()
    return () => abortRef.current?.abort()
  }, [load])

  const install = useCallback(async (): Promise<void> => {
    setPhase('installing')
    setLogs([])
    setProgress(null)
    setFailReason('')
    const controller = new AbortController()
    abortRef.current = controller
    try {
      await streamInstall((ev) => {
        if (ev.kind === 'progress') setProgress(ev)
        else if (ev.kind === 'log') setLogs((prev) => [...prev, ev.line])
        else if (ev.kind === 'done') {
          void fetchSetupStatus()
            .then((st) => {
              setStatus(st)
              if (st.ready) onReady()
              else {
                setFailReason(
                  `安装后自检仍缺：${pickInstallJobs(st)
                    .map((d) => d.label)
                    .join('、')}`
                )
                setPhase('failed')
              }
            })
            .catch((e) => {
              setFailReason(e instanceof Error ? e.message : String(e))
              setPhase('failed')
            })
        } else {
          setFailReason(ev.reason)
          setPhase('failed')
        }
      }, controller.signal)
    } catch (e) {
      if (controller.signal.aborted) return
      setFailReason(e instanceof Error ? e.message : String(e))
      setPhase('failed')
    }
  }, [onReady])

  if (phase === 'loading') {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted-foreground">
        <IconLoader2 size={20} className="animate-spin" stroke={1.8} />
        正在检查运行环境
      </div>
    )
  }

  const missing = status ? pickInstallJobs(status) : []
  const downgrades = status ? optionalDowngrades(status) : []
  const installing = phase === 'installing'

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col gap-5 overflow-hidden p-8">
      <div
        className="flex items-center gap-2 text-2xl font-bold"
        style={{
          backgroundImage: 'var(--primary-grad)',
          WebkitBackgroundClip: 'text',
          color: 'transparent'
        }}
      >
        <IconSparkles size={26} stroke={1.8} />
        首次运行：环境准备
      </div>

      {report && (
        <section className="rounded-lg border bg-card p-4">
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">本机情况</h2>
          <ul className="flex flex-col gap-2">
            {report.facts.map((fact) => {
              const Icon = FACT_ICONS[fact.id]
              return (
                <li key={fact.id} className="flex items-start gap-2 text-sm">
                  <Icon size={17} className="mt-0.5 shrink-0" stroke={1.8} />
                  <span className="w-20 shrink-0 font-medium">{fact.label}</span>
                  <span className="min-w-0 flex-1">
                    {fact.summary}
                    {!fact.ok && fact.remedy && (
                      <span className="block text-xs text-destructive">{fact.remedy}</span>
                    )}
                  </span>
                  {fact.ok ? (
                    <IconCircleCheck size={17} className="shrink-0 text-primary" stroke={1.8} />
                  ) : (
                    <IconAlertTriangle
                      size={17}
                      className="shrink-0 text-destructive"
                      stroke={1.8}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {missing.length > 0 && (
        <section className="rounded-lg border bg-card p-4">
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">
            缺失组件（点安装自动补齐）
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {missing.map((dep) => (
              <li key={dep.id} className="flex items-center gap-2">
                <IconAlertTriangle size={16} className="shrink-0 text-destructive" stroke={1.8} />
                {dep.label}
              </li>
            ))}
          </ul>
        </section>
      )}

      {downgrades.length > 0 && (
        <section className="rounded-lg border border-dashed bg-card p-4 text-sm">
          <h2 className="mb-2 flex items-center gap-1.5 font-medium text-muted-foreground">
            <IconAlertTriangle size={15} stroke={1.8} />
            可选能力缺失（不阻塞使用，对应功能降级）
          </h2>
          <ul className="flex flex-col gap-1">
            {downgrades.map((dep) => (
              <li key={dep.id}>{dep.downgradeNote ?? dep.label}</li>
            ))}
          </ul>
        </section>
      )}

      {installing && (
        <section className="rounded-lg border bg-card p-4">
          <div className="mb-2 flex items-center gap-2 text-sm">
            <IconLoader2 size={16} className="animate-spin" stroke={1.8} />
            {progress?.kind === 'progress'
              ? `下载中，已收 ${formatBytes(progress.receivedBytes)}`
              : '准备中'}
          </div>
          <div className="h-2 overflow-hidden rounded bg-muted">
            <div
              className={cn('h-full', progress ? 'w-2/3' : 'w-1/4', 'animate-pulse')}
              style={{ backgroundImage: 'var(--primary-grad)' }}
            />
          </div>
          <ul className="mt-3 flex max-h-32 flex-col gap-1 overflow-y-auto font-mono text-xs text-muted-foreground">
            {logs.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      {phase === 'failed' && (
        <section className="rounded-lg border border-destructive bg-card p-4 text-sm text-destructive">
          <div className="mb-1 flex items-center gap-2 font-medium">
            <IconAlertTriangle size={16} stroke={1.8} />
            未能完成
          </div>
          <p>{failReason}</p>
        </section>
      )}

      <div className="flex items-center gap-3 pb-4">
        <button
          type="button"
          className="btn-grad-primary flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
          disabled={installing || !report?.canInstall}
          onClick={() => void install()}
        >
          {installing ? (
            <IconLoader2 size={17} className="animate-spin" stroke={1.8} />
          ) : (
            <IconDownload size={17} stroke={1.8} />
          )}
          {phase === 'failed' ? '重试安装' : '安装缺失组件'}
        </button>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-lg border bg-card px-4 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent/60"
          disabled={installing}
          onClick={() => {
            setPhase('loading')
            void load()
          }}
        >
          <IconRefresh size={15} stroke={1.8} />
          重新检查
        </button>
        {!report?.canInstall && phase !== 'installing' && (
          <span className="text-xs text-muted-foreground">磁盘或网络未达标，先处理上方红字项</span>
        )}
      </div>
    </div>
  )
}
