/**
 * 创作热力卡（设置·账号页）：52 周 × 7 天的使用热力格子，GitHub 风格。
 *
 * 口径与数据（shared/usage.ts 是单源）：出片成功 + 导入素材按本地日历天 +1；
 * 未登录 = 纯本地自记，登录后云端聚合同步（独立集合 takeone_heatmap，与
 * lazyfilm 的 user_heatmap 物理隔离）。数据自管：挂载拉一次 /usage/heatmap，
 * 主进程广播 usage:changed（计数或同步覆盖）时重拉——SettingsPage 只插一行。
 *
 * 视觉对齐 lazyfilm SettingsScreen：10px 格子 2px 缝、行标签「一 三 五」、
 * 月标签从网格起始月往右 9 段（当前月段贴最右）、横向滚动默认滚到最右端。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { gridDates } from '../../../shared/usage.ts'
import type { UsageHeatmapState } from '../../../shared/usage.ts'
import { projectsApi } from '../lib/projects'

const MONTH_NAMES = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
/** 五档色阶：0 档底色，1-4 档主题色渐进（亮暗主题都随 --primary 走） */
const LEVEL_BG = [
  'bg-muted',
  'bg-[hsl(var(--primary)/0.3)]',
  'bg-[hsl(var(--primary)/0.5)]',
  'bg-[hsl(var(--primary)/0.72)]',
  'bg-[hsl(var(--primary))]'
]

export function UsageHeatmapCard(): React.JSX.Element {
  const [state, setState] = useState<UsageHeatmapState | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const refresh = (): void => {
    projectsApi
      .usageHeatmap()
      .then((r) => setState(r.state))
      .catch(() => {
        /* 后端没起/超时：卡片保持空白态，不打断设置页 */
      })
  }

  useEffect(() => {
    refresh()
    const offUsage = window.api?.onUsageChanged?.(() => refresh())
    // 登录态变化会触发云端同步覆盖本地数据：跟着重拉一次（无 payload，靠拉取对齐）
    const offAccount = window.api?.onAccountChanged?.(() => refresh())
    return () => {
      offUsage?.()
      offAccount?.()
    }
  }, [])

  // 新数据一到就滚到最右端（当前周），照 lazyfilm 的 rememberScrollState.scrollTo(max)
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [state])

  /** 每个格子的日期（与 grid 同几何），tooltip 反查计数用 */
  const dates = useMemo(() => (state ? gridDates(state.today) : null), [state])

  /** 月标签：从网格起始月连排 12 段（52 周 ≈ 12 个月，段宽按周均摊，近似对齐月边界） */
  const monthSpans = useMemo(() => {
    if (!dates) return []
    const startMonth = Number(dates[0][0].slice(5, 7)) - 1
    const weeks = dates.length
    const totalMonths = 12
    const base = Math.floor(weeks / totalMonths)
    const extra = weeks % totalMonths
    const out: { name: string; cols: number }[] = []
    for (let i = 0; i < totalMonths; i++) {
      out.push({
        name: MONTH_NAMES[(startMonth + i) % 12],
        cols: base + (i < extra ? 1 : 0)
      })
    }
    return out
  }, [dates])

  if (!state || !dates) {
    return (
      <div className="rounded-md border bg-background px-4 py-3 text-[11px] text-muted-foreground">
        创作热力加载中…
      </div>
    )
  }

  const cellPx = 10
  const gapPx = 2
  const step = cellPx + gapPx

  return (
    <div className="flex flex-col gap-2 rounded-md border bg-background px-4 py-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">创作热力</h3>
        <p className="text-[11px] text-muted-foreground">
          今天 {state.todayCount} 次 · 共 {state.total} 次
          {state.lastSyncedAt ? ' · 已云端同步' : ''}
        </p>
      </div>
      <div ref={scrollRef} className="overflow-x-auto pb-1">
        <div className="flex flex-col gap-0.5" style={{ width: 'max-content' }}>
          {/* 月标签行：每段宽 = 段内周列数 × 步进 */}
          <div className="flex gap-0.5 text-[9px] leading-none text-muted-foreground">
            {monthSpans.map((m, i) => (
              <span key={i} style={{ width: m.cols * step }} className="truncate">
                {m.name}
              </span>
            ))}
          </div>
          <div className="flex">
            {/* 行标签列（一/三/五），右侧留 2px 与格子对齐 */}
            <div className="mr-1 flex flex-col gap-0.5 text-[9px] leading-none text-muted-foreground">
              {['一', '', '三', '', '五', '', ''].map((label, d) => (
                <span key={d} style={{ height: cellPx, lineHeight: `${cellPx}px` }}>
                  {label}
                </span>
              ))}
            </div>
            {/* 39 列周 × 7 行日 */}
            <div className="flex" style={{ gap: gapPx }}>
              {state.grid.map((week, w) => (
                <div key={w} className="flex flex-col" style={{ gap: gapPx }}>
                  {week.map((level, d) => (
                    <span
                      key={d}
                      title={`${dates[w][d]} · ${state.days[dates[w][d]] ?? 0} 次`}
                      className={`block rounded-[2px] ${LEVEL_BG[level] ?? LEVEL_BG[0]}`}
                      style={{ width: cellPx, height: cellPx }}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      {/* 图例 + 口径说明 */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] text-muted-foreground">出片成功或导入素材一次记一格</p>
        <div className="flex items-center gap-1">
          <span className="text-[10px] text-muted-foreground">少</span>
          {LEVEL_BG.map((bg, i) => (
            <span key={i} className={`block h-2.5 w-2.5 rounded-[2px] ${bg}`} />
          ))}
          <span className="text-[10px] text-muted-foreground">多</span>
        </div>
      </div>
    </div>
  )
}
