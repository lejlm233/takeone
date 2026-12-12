/**
 * 闸门卡（PLAN-STUDIO-MODE §5）：轮到人做决定时只出现一张。
 *
 * 每道闸门只问一个决定，按钮直接写 `studio/gates.json`（POST /studio/gate）；
 * 正文永远来自 snapshot（宿主读盘推导），这里不自己判断阶段或检查结果。
 */
import { useState } from 'react'
import { IconAlertTriangle, IconCheck, IconPhoto } from '@tabler/icons-react'
import {
  STUDIO_GATE_META,
  type StudioGateKey,
  type StudioStageSnapshot
} from '../../../shared/studio-stage.ts'
import { fetchStudioStage, postGate, postPause, postStyleframes, styleframeUrl, type GateInput } from '../lib/studio'

function fmtSec(sec: number): string {
  return sec >= 60
    ? `${Math.floor(sec / 60)}:${(sec % 60).toFixed(0).padStart(2, '0')}`
    : `${sec.toFixed(1)}s`
}

const NUDGE: Record<StudioGateKey, string> = {
  brief: '任务书先改一版：',
  style: '这三张风格帧都不对，换一组方向：',
  preview: '这版先别出片，继续改：',
  final: '这版还要返修：'
}

export function GateCard({
  snapshot,
  onSnapshot,
  onNudge
}: {
  snapshot: StudioStageSnapshot
  /** 闸门写入后宿主回的新快照：直接替换，不再多轮一次 */
  onSnapshot: (next: StudioStageSnapshot) => void
  /** 把一句话放进指令框（人再自己补完），不替用户发出去 */
  onNudge: (text: string) => void
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fast, setFast] = useState(false)
  const gate = snapshot.nextGate
  const view = gate ? snapshot.gates.find((g) => g.key === gate) : null

  /**
   * G2 选帧（1–2 张）：点击只改本地选择，点「定」才落盘。
   * 与已保存的选择按 savedKey 对齐——4 秒轮询换了快照对象也不会冲掉人正在选的第二张；
   * 一旦宿主保存了新选择，savedKey 变化，本地编辑自然让位给新事实。
   */
  const savedPicks =
    gate === 'style' ? (view?.picks.length ? view.picks : view?.pick ? [view.pick] : []) : []
  const savedKey = savedPicks.join('|')
  const [pickEdit, setPickEdit] = useState<{ key: string; picks: string[] } | null>(null)
  const stylePicks = pickEdit?.key === savedKey ? pickEdit.picks : savedPicks
  const setStylePicks = (picks: string[]): void => setPickEdit({ key: savedKey, picks })
  const toggleStylePick = (path: string): void => {
    if (stylePicks.includes(path)) setStylePicks(stylePicks.filter((p) => p !== path))
    else if (stylePicks.length < 2) setStylePicks([...stylePicks, path])
  }
  const pickedNames = [
    ...new Set(
      snapshot.styleframes.filter((f) => stylePicks.includes(f.path)).map((f) => f.name)
    )
  ]

  const act = async (input: GateInput): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      onSnapshot(await postGate(input))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const makeFrames = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await postStyleframes()
      onSnapshot(await fetchStudioStage())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  /** 阶段超时三选一：继续 / 降档 / 停（选择落盘，AI 下一回合会看到） */
  const pauseAct = async (action: 'continue' | 'lean' | 'stop'): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      onSnapshot(await postPause(action))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const budgetLine = (
    <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
      {snapshot.timeout.minutes > 0 && (
        <span>
          {Math.floor(snapshot.timeout.ageMinutes)} / {snapshot.timeout.minutes} min
        </span>
      )}
      <span>{snapshot.budget.frames} 张风格帧</span>
    </div>
  )

  const timeoutBanner = snapshot.timeout.timedOut ? (
    <div
      className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px]"
      data-testid="studio-timeout"
    >
      <div className="font-medium text-amber-600 dark:text-amber-400">
        {snapshot.stage} 已跑 {Math.floor(snapshot.timeout.ageMinutes)} 分钟（上限{' '}
        {snapshot.timeout.minutes}）
      </div>
      <div className="text-muted-foreground">{snapshot.timeout.note}</div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void pauseAct('continue')}
          className="rounded-md bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-40"
        >
          继续
        </button>
        <button
          type="button"
          disabled={busy || snapshot.budget.tier === 'lean'}
          onClick={() => void pauseAct('lean')}
          className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-40"
        >
          降档到省
        </button>
        <button
          type="button"
          disabled={busy || snapshot.timeout.action === 'stop'}
          onClick={() => void pauseAct('stop')}
          className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:border-destructive hover:text-destructive disabled:opacity-40"
        >
          停
        </button>
      </div>
    </div>
  ) : null

  /** 已通过的闸门可以撤销：阶段与 AI 上下文立即跟着退回去（§11.3） */
  const passedGates = snapshot.gates.filter((g) => g.passed)
  const revokeChips =
    passedGates.length > 0 ? (
      <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
        <span>已通过</span>
        {passedGates.map((g) => (
          <button
            key={g.key}
            type="button"
            disabled={busy}
            title={`撤销「${g.title}」：阶段会退回去，旧产物保留`}
            onClick={() => void act({ gate: g.key, ok: false, reason: '人工撤销' })}
            className="rounded border px-1.5 py-0.5 transition-colors hover:border-destructive hover:text-destructive disabled:opacity-40"
          >
            {g.title} ×
          </button>
        ))}
      </div>
    ) : null

  if (!gate) {
    const lines = snapshot.blockers.slice(0, 4)
    return (
      <section className="shrink-0 rounded-lg card-glass px-3 py-2 text-[11px]" data-testid="studio-gate-card">
        <div className="flex items-center gap-2 text-muted-foreground">
          <span className="font-medium text-foreground">
            {snapshot.stage} {snapshot.label}
          </span>
          <span className="min-w-0 truncate">{snapshot.aim}</span>
        </div>
        {timeoutBanner}
        {lines.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {lines.map((b) => (
              <li key={`${b.kind}:${b.id}`} className="flex items-baseline gap-1 text-destructive">
                <IconAlertTriangle size={10} stroke={1.8} className="shrink-0" />
                <span className="min-w-0 break-all">
                  {b.label}
                  {b.detail ? `：${b.detail}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        {budgetLine}
        {revokeChips && <div className="mt-1">{revokeChips}</div>}
        {error && <p className="mt-1 break-all text-destructive">{error}</p>}
      </section>
    )
  }

  const meta = STUDIO_GATE_META[gate]
  const label = gate === 'brief' ? (view?.fast || fast ? '快速通道' : meta.title) : meta.title

  return (
    <section
      className="flex max-h-[42%] shrink-0 flex-col gap-2 overflow-auto rounded-lg border border-primary/40 bg-card px-3 py-2"
      data-testid="studio-gate-card"
      data-gate={gate}
    >
      <div className="flex items-center gap-2 text-[11px]">
        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <IconCheck size={11} stroke={2} />
        </span>
        <span className="font-medium">{label}</span>
        <span className="min-w-0 truncate text-muted-foreground">{meta.question}</span>
        {view?.stale && <span className="shrink-0 text-destructive">已失效</span>}
        {view?.detail && !view.passed && (
          <span className="ml-auto shrink-0 text-muted-foreground">{view.detail}</span>
        )}
      </div>

      {timeoutBanner}

      {gate === 'brief' && (
        <>
          {snapshot.treatmentText ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background/50 p-2 text-[11px] leading-relaxed text-muted-foreground">
              {snapshot.treatmentText}
            </pre>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              还没有 <code>studio/treatment.md</code>。先让 AI 把受众、时长、节拍、逐镜意图、签名镜头、声音与字幕
              策略写进盘；演出时间短、只想先看草稿也可以走快速通道。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || (!fast && !snapshot.treatmentText)}
              onClick={() => void act({ gate: 'brief', ok: true, fast })}
              className="rounded-md bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-40"
            >
              认可任务书
            </button>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                checked={fast}
                onChange={(e) => setFast(e.target.checked)}
                className="h-3 w-3"
              />
              快速通道（跳过导演案与风格帧，仍过 STYLE_LOCK 与 art-check）
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => onNudge(NUDGE.brief)}
              className="ml-auto rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              先改改
            </button>
          </div>
        </>
      )}

      {gate === 'style' && (
        <>
          {snapshot.styleframeSheet && (
            <a
              href={styleframeUrl(snapshot.styleframeSheet)}
              target="_blank"
              rel="noreferrer"
              className="block shrink-0 overflow-hidden rounded border"
              title="打开拼图原图"
            >
              <img
                src={styleframeUrl(snapshot.styleframeSheet)}
                alt="三张风格帧拼图"
                className="max-h-40 w-full object-contain"
              />
            </a>
          )}
          {snapshot.styleframes.length > 0 ? (
            <div className="grid grid-cols-3 gap-1.5">
              {snapshot.styleframes.slice(0, 3).map((f) => {
                const picked = stylePicks.includes(f.path)
                const order = stylePicks.indexOf(f.path) + 1
                return (
                  <button
                    key={f.path}
                    type="button"
                    disabled={busy || (!picked && stylePicks.length >= 2)}
                    aria-pressed={picked}
                    onClick={() => toggleStylePick(f.path)}
                    className={`group relative overflow-hidden rounded border text-left transition-colors hover:border-primary disabled:opacity-50 ${
                      picked ? 'border-primary ring-1 ring-primary' : ''
                    }`}
                    title={picked ? `取消这张（${f.name}）` : `选这张（${f.name}）`}
                  >
                    <img
                      src={styleframeUrl(f.path)}
                      alt={f.name}
                      className="aspect-video w-full object-cover"
                    />
                    {picked && (
                      <span className="absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-medium text-primary-foreground">
                        {order}
                      </span>
                    )}
                    <span className="flex items-center justify-between px-1 py-0.5 text-[10px] text-muted-foreground">
                      <span className="truncate">{f.name}</span>
                      <IconCheck
                        size={10}
                        stroke={2}
                        className={picked ? 'text-primary' : 'opacity-0 group-hover:opacity-100'}
                      />
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              还没出风格帧。先让 AI 把页面改成支持 <code>?dir=</code> 方向参数，再由宿主渲三张。
            </p>
          )}
          {snapshot.styleframes.length > 0 && (
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {stylePicks.length < 2
                ? '选一张 = 全片一个风格；最多可再选一张，按镜头混用。'
                : pickedNames.length === 1
                  ? '同一方向的两帧会合成一套风格。'
                  : '第一张作主风格，第二张进 STYLE_SET 按镜头混用。'}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || stylePicks.length === 0}
              onClick={() => void act({ gate: 'style', ok: true, picks: stylePicks })}
              className="rounded-md bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-40"
            >
              {stylePicks.length === 2
                ? '按这两张定'
                : stylePicks.length === 1
                  ? '就这张'
                  : '先选一张'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void makeFrames()}
              className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-40"
            >
              <IconPhoto size={11} stroke={1.8} /> 固定三张
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onNudge(NUDGE.style)}
              className="ml-auto rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              都不对
            </button>
          </div>
        </>
      )}

      {gate === 'preview' && (
        <>
          <p className="text-[11px] text-muted-foreground">
            {fmtSec(snapshot.totalSec)} · {snapshot.shots} 个镜头 ·{' '}
            {snapshot.review
              ? `审核 ${snapshot.review.rounds} 轮${snapshot.review.verdict === 'pass' ? '已收敛' : '未收敛'}`
              : '审核还没跑'}
            。认可后 AI 才能跑 <code>run_build</code> 出正式成片。
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void act({ gate: 'preview', ok: true })}
              className="rounded-md bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-40"
            >
              可以出片
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onNudge(NUDGE.preview)}
              className="ml-auto rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              再改改
            </button>
          </div>
        </>
      )}

      {gate === 'final' && (
        <>
          <p className="text-[11px] text-muted-foreground">
            成片已经出了：先在监视器里完整看一遍，再决定验收还是返修。验收前不会覆盖这一版。
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !snapshot.products.deliverable}
              onClick={() => void act({ gate: 'final', ok: true })}
              className="rounded-md bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-40"
            >
              验收这一版
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onNudge(NUDGE.final)}
              className="ml-auto rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              返修
            </button>
          </div>
        </>
      )}

      {revokeChips}
      {budgetLine}
      {error && <p className="break-all text-[11px] text-destructive">{error}</p>}
    </section>
  )
}
