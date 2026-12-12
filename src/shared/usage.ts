/**
 * 使用热力图契约单源（设置·账号页的创作热力格子）。
 *
 * 口径（用户 2026-11-22 定）：产出导向，出片成功（build/long）+ 导入素材 各 +1，
 * 对齐 lazyfilm「快门+导入」。preview / verify / scaffold 不计。
 *
 * 云端隔离红线：同步只走 takeone-auth 云对象、只写 takeone_heatmap 集合；
 * lazyfilm 用的是 /api/biz + user_heatmap，两边代码互不触碰（见 main/usage.ts 头注）。
 *
 * 纯函数（buildGrid / countToLevel / localDateStr）shared 化：主进程出网格、
 * renderer 不重复实现，测试直接打这层。
 */
import { z } from 'zod'

/**
 * 热力图网格：52 周 × 7 天（整整一年，GitHub 标准）。
 * 初版 39 周（lazyfilm 尺寸）右侧留白明显（2026-11-22 用户反馈），加宽到 52 周；
 * 云端全量回 400 天（约 57 周）仍够覆盖，宽度自适应交给横向滚动兜底。
 */
export const HEATMAP_WEEKS = 52
export const HEATMAP_DAYS_PER_WEEK = 7

/** 单日计数 → 0-4 五档色阶：0 / 1 / 2-3 / 4-7 / 8+（lazyfilm 同分档） */
export function countToLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0
  if (count === 1) return 1
  if (count <= 3) return 2
  if (count <= 7) return 3
  return 4
}

/** 本地时区 yyyy-MM-dd（热力图按用户本地日历天计数，不用 UTC——跨午夜误差半小时也算今天的） */
export function localDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 本地日期加减天数（用 Date(y, m, d) 三参构造，自动规避 DST/UTC 偏移坑） */
function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d + delta)
  return localDateStr(dt)
}

/** 星期几：周一=0 … 周日=6（热力图行序按中文习惯周一开始） */
function mondayIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  return (new Date(y, m - 1, d).getDay() + 6) % 7
}

/**
 * 计数 map → 52 周×7 天（HEATMAP_WEEKS=52）等级网格。列=周（最右列=今天所在周），行=周一…周日。
 * 网格覆盖的日期从「today 所在周的周一」往前推 38 周——未来格（本周的后几天）恒为 0。
 */
export function buildGrid(days: Record<string, number>, today: string): number[][] {
  const start = addDays(today, -(mondayIndex(today) + (HEATMAP_WEEKS - 1) * HEATMAP_DAYS_PER_WEEK))
  const grid: number[][] = []
  let cursor = start
  for (let w = 0; w < HEATMAP_WEEKS; w++) {
    const row: number[] = []
    for (let d = 0; d < HEATMAP_DAYS_PER_WEEK; d++) {
      row.push(countToLevel(days[cursor] ?? 0))
      cursor = addDays(cursor, 1)
    }
    grid.push(row)
  }
  return grid
}

/** 网格覆盖区间的起始日期（UsageHeatmapCard 的月标签按它推月份分组） */
export function gridStart(today: string): string {
  return addDays(today, -(mondayIndex(today) + (HEATMAP_WEEKS - 1) * HEATMAP_DAYS_PER_WEEK))
}

/**
 * 网格每个格子的日期（52 周×7 天字符串，与 buildGrid 同几何）——renderer 的格子
 * tooltip「yyyy-MM-dd · N 次」反查用。shared 化避免组件里再手写一遍日期算术。
 */
export function gridDates(today: string): string[][] {
  const start = gridStart(today)
  const out: string[][] = []
  let cursor = start
  for (let w = 0; w < HEATMAP_WEEKS; w++) {
    const row: string[] = []
    for (let d = 0; d < HEATMAP_DAYS_PER_WEEK; d++) {
      row.push(cursor)
      cursor = addDays(cursor, 1)
    }
    out.push(row)
  }
  return out
}

export const usageHeatmapStateSchema = z.object({
  /** 全量按天计数（近 400 天，登录后为云端聚合值含其他设备） */
  days: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.number().int().nonnegative()),
  /** 52×7 等级网格，renderer 直接渲染不再自己算 */
  grid: z.array(z.array(z.number().int().min(0).max(4)).length(HEATMAP_DAYS_PER_WEEK)).length(HEATMAP_WEEKS),
  /** 服务端当天的本地日期（renderer 拿它标「今天」） */
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  todayCount: z.number().int().nonnegative(),
  /** 覆盖区间内总次数（卡片副标题用） */
  total: z.number().int().nonnegative(),
  /** 最近一次云端同步成功时间（epoch ms；null=从未同步过，纯本地） */
  lastSyncedAt: z.number().int().nullable().optional()
})

export type UsageHeatmapState = z.infer<typeof usageHeatmapStateSchema>

/** GET /usage/heatmap 的响应信封（照 accountState 的 {errCode, state} 口径） */
export const usageHeatmapEnvelopeSchema = z.object({
  errCode: z.number(),
  errMsg: z.string().optional(),
  state: usageHeatmapStateSchema.optional()
})

/**
 * 云端 syncHeatmap 的响应形状（takeone-auth 云对象）：成功回近 400 天聚合全量。
 * 与 shared/account.ts 的 cloudEnvelopeSchema 同族，多一个 days 载荷。
 */
export const usageSyncEnvelopeSchema = z.object({
  errCode: z.number(),
  errMsg: z.string().optional(),
  days: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.number().int().nonnegative()).optional()
})
