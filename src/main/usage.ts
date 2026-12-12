/**
 * 使用热力图服务（主进程）：按本地日历天记录「出片成功 + 导入素材」次数，
 * 落盘 <userData>/usage-heatmap.json，登录后与 takeone-auth 云端聚合同步。
 *
 * 云端隔离红线（用户 2026-11-22 定）：同步只打 /api/takeone-auth 的 syncHeatmap、
 * 云端只写 takeone_heatmap 集合；lazyfilm 是 /api/biz + user_heatmap，
 * 两个 app 各写各的集合，代码与数据互不触碰。
 *
 * 同步语义照 lazyfilm HeatmapManager：推本地未同步增量（pendingCounts）→
 * 以云端全量覆盖本地（云端是聚合真值，含其他设备的记录）。
 * 失败静默保留 pending 下次再推——热力图绝不把页面带进报错态。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AUTH_CLOUD_ENDPOINTS, CLOUD_APP_ID } from '../shared/account.ts'
import {
  buildGrid,
  localDateStr,
  usageSyncEnvelopeSchema,
  type UsageHeatmapState
} from '../shared/usage.ts'

const FETCH_TIMEOUT_MS = 10_000
const STORE_FILE = 'usage-heatmap.json'

/** fetch 注入点：测试 stub 云端响应用（照 account/service.ts） */
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

/** usage-heatmap.json 的形状 */
interface UsageStore {
  version: 1
  /** 全量按天计数 { 'yyyy-MM-dd': n }（同步成功后为云端聚合值） */
  dailyCounts: Record<string, number>
  /** 未同步到云端的增量（与 dailyCounts 分开记，同步成功后清空） */
  pendingCounts: Record<string, number>
  lastSyncedAt: number | null
}

export class UsageHeatmapService {
  private counts: Record<string, number> = {}
  private pending: Record<string, number> = {}
  private lastSyncedAt: number | null = null

  constructor(
    private readonly userDataDir: string,
    private readonly fetchImpl: FetchLike = globalThis.fetch,
    /** 数据一变就广播（index.ts 注入：遍历窗口发 'usage:changed'），开着设置页能实时刷新 */
    private readonly onChanged?: () => void
  ) {
    this.load()
  }

  /** 今天 +n（一次出片成功或导入一个素材）；n 只会是 1，参数留活着测试好凑数 */
  increment(n = 1): void {
    const today = localDateStr(new Date())
    this.counts[today] = (this.counts[today] ?? 0) + n
    this.pending[today] = (this.pending[today] ?? 0) + n
    this.save()
    this.onChanged?.()
  }

  /** 当前全量状态（回环 API 出口；网格在这层算好，renderer 不重复实现） */
  state(): UsageHeatmapState {
    const today = localDateStr(new Date())
    const days = this.counts
    return {
      days,
      grid: buildGrid(days, today),
      today,
      todayCount: days[today] ?? 0,
      total: Object.values(days).reduce((a, b) => a + b, 0),
      lastSyncedAt: this.lastSyncedAt
    }
  }

  /**
   * 云端同步：推未同步增量 → 以云端全量覆盖本地。headers = account.authHeaders()，
   * null（未登录）直接跳过。网络失败/业务报错都静默（离线自记，下次登录再推）。
   *
   * 推送窗口语义：云端先累加收到的增量再回全量，所以响应已含快照里的 pending——
   * 推送前先清 pending，await 期间新进来的 increment 会重新落进 pending（保留下次推）；
   * 推送失败则把快照并回 pending，一笔不丢。
   */
  async syncCloud(headers: Record<string, string> | null): Promise<void> {
    if (!headers) return
    const pendingNow = { ...this.pending }
    this.pending = {}
    const env = await this.postSync(headers, pendingNow)
    if (!env || env.errCode !== 0 || !env.days) {
      // 失败：快照原样并回（窗口内若有新增也已在 this.pending，累加即可）
      for (const [date, n] of Object.entries(pendingNow)) {
        this.pending[date] = (this.pending[date] ?? 0) + n
      }
      return
    }
    // 云端为聚合真值（含本次推送与其他设备的记录）。补加推送窗口内的新增量：
    // pending 推送前已清空，此刻它只含 await 期间新进来的 increment——这些量
    // 还没上云但 counts 已被覆盖，得叠回来，否则今天的格子会瞬间暗一格。
    // 窗口增量继续留在 pending，下一轮同步推上去后自然收敛。
    const today = localDateStr(new Date())
    const merged = { ...env.days }
    for (const [date, n] of Object.entries(this.pending)) {
      merged[date] = (merged[date] ?? 0) + n
    }
    this.counts = Object.fromEntries(Object.entries(merged).filter(([d]) => d <= today))
    this.lastSyncedAt = Date.now()
    this.save()
    this.onChanged?.()
  }

  // ── 内部 ──

  private storePath(): string {
    return join(this.userDataDir, STORE_FILE)
  }

  private load(): void {
    const file = this.storePath()
    if (!existsSync(file)) return
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<UsageStore>
      this.counts = raw.dailyCounts ?? {}
      this.pending = raw.pendingCounts ?? {}
      this.lastSyncedAt = raw.lastSyncedAt ?? null
    } catch {
      // 存储损坏从头记：热力图是统计不是资产，不值得为它做恢复
      this.counts = {}
      this.pending = {}
      this.lastSyncedAt = null
    }
  }

  private save(): void {
    const data: UsageStore = {
      version: 1,
      dailyCounts: this.counts,
      pendingCounts: this.pending,
      lastSyncedAt: this.lastSyncedAt
    }
    try {
      mkdirSync(this.userDataDir, { recursive: true })
      writeFileSync(this.storePath(), `${JSON.stringify(data)}\n`, 'utf8')
    } catch (e) {
      console.error('usage: save heatmap failed:', e instanceof Error ? e.message : e)
    }
  }

  /**
   * 打 /api/takeone-auth/syncHeatmap：双域回落只对网络层失败生效（超时/非 2xx/非 JSON），
   * 拿到业务信封直接返回——与 AccountService.cloudPost 同一套口径。
   */
  private async postSync(
    headers: Record<string, string>,
    days: Record<string, number>
  ): Promise<{ errCode: number; days?: Record<string, number> } | null> {
    for (const base of AUTH_CLOUD_ENDPOINTS) {
      try {
        const res = await this.fetchImpl(`${base}/syncHeatmap`, {
          method: 'POST',
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ days })
        })
        if (!res.ok) continue
        const parsed = usageSyncEnvelopeSchema.safeParse(await res.json().catch(() => null))
        if (!parsed.success) continue
        return parsed.data
      } catch {
        continue
      }
    }
    return null
  }
}

/** 云端同步用的请求头三件套（index.ts 从 AccountService.authHeaders() 拿了传进来） */
export function usageCloudHeaders(token: string, deviceId: string): Record<string, string> {
  return { 'X-App-Id': CLOUD_APP_ID, 'device-id': deviceId, 'uni-id-token': token }
}
