/**
 * 使用热力图（设置·账号页的创作热力）：锁三层——shared 纯函数（网格几何/等级分档/
 * 本地日期）、UsageHeatmapService（计数累加/落盘 roundtrip/云端同步的推送窗口语义）、
 * 路由集成（真 LoopbackApi + node fetch 全链路）。
 * 云端不联网：syncHeatmap 响应 stub；隔离口径见 shared/usage.ts 头注（只写 takeone_heatmap）。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  HEATMAP_DAYS_PER_WEEK,
  HEATMAP_WEEKS,
  buildGrid,
  countToLevel,
  gridDates,
  localDateStr,
  usageHeatmapStateSchema
} from '../src/shared/usage.ts'
import { UsageHeatmapService } from '../src/main/usage.ts'
import { registerUsageRoutes } from '../src/main/usage-routes.ts'
import { LoopbackApi } from '../src/main/http.ts'

// ── shared 纯函数 ──

test('countToLevel：五档分档边界（0/1/2-3/4-7/8+）', () => {
  assert.equal(countToLevel(0), 0)
  assert.equal(countToLevel(1), 1)
  assert.equal(countToLevel(2), 2)
  assert.equal(countToLevel(3), 2)
  assert.equal(countToLevel(4), 3)
  assert.equal(countToLevel(7), 3)
  assert.equal(countToLevel(8), 4)
  assert.equal(countToLevel(99), 4)
})

test('localDateStr：本地时区 yyyy-MM-dd，个位月/日补零', () => {
  assert.equal(localDateStr(new Date(2026, 0, 5)), '2026-01-05')
  assert.equal(localDateStr(new Date(2026, 10, 22)), '2026-11-22')
})

test('buildGrid：52×7、最右列含今天、周一对齐、未来格恒 0', () => {
  // today 用固定周五：周六/周日格就是「未来格」，断言不随真实测试日期漂移
  const today = '2026-11-20' // 周五
  const days = { [today]: 9 }
  const grid = buildGrid(days, today)
  assert.equal(grid.length, HEATMAP_WEEKS)
  assert.ok(grid.every((row) => row.length === HEATMAP_DAYS_PER_WEEK))
  // 今天在网格里的行位 = 它在一周中的位置（行序周一=0…周日=6），周五=列 4
  const todayCol = (new Date(`${today}T00:00:00`).getDay() + 6) % 7
  assert.equal(todayCol, 4)
  assert.equal(grid[HEATMAP_WEEKS - 1][todayCol], 4, '今天 9 次落在最右列自己的星期行')
  // 行首（列 0）永远是周一：JS getDay 周一=1
  const dates = gridDates(today)
  for (const row of dates) assert.equal(new Date(`${row[0]}T00:00:00`).getDay(), 1, '行首恒周一')
  assert.equal(dates[HEATMAP_WEEKS - 1][todayCol], today, '日期网格里今天的位置与计数网格同几何')
  // 未来格（本周今天之后：周六、周日）恒 0
  assert.equal(grid[HEATMAP_WEEKS - 1][5], 0)
  assert.equal(grid[HEATMAP_WEEKS - 1][6], 0)
})

test('gridDates 与 buildGrid 同几何：日期逐格 +1 不跳不重', () => {
  const today = '2026-11-22'
  const dates = gridDates(today)
  assert.equal(dates.length, HEATMAP_WEEKS)
  for (let w = 0; w < HEATMAP_WEEKS; w++) {
    assert.equal(dates[w].length, HEATMAP_DAYS_PER_WEEK)
  }
  // 相邻行首连续 7 天
  for (let w = 1; w < HEATMAP_WEEKS; w++) {
    const prev = new Date(dates[w - 1][0])
    const cur = new Date(dates[w][0])
    assert.equal((cur.getTime() - prev.getTime()) / 86400000, 7)
  }
})

test('usageHeatmapStateSchema：合法状态过、缺网格/日期坏格式拒', () => {
  const good = usageHeatmapStateSchema.safeParse({
    days: { '2026-11-22': 3 },
    grid: Array.from({ length: HEATMAP_WEEKS }, () => new Array(HEATMAP_DAYS_PER_WEEK).fill(0)),
    today: '2026-11-22',
    todayCount: 3,
    total: 3,
    lastSyncedAt: null
  })
  assert.ok(good.success)
  const bad = usageHeatmapStateSchema.safeParse({
    days: { '2026/11/22': 3 },
    grid: [],
    today: '2026-11-22',
    todayCount: 3,
    total: 3
  })
  assert.ok(!bad.success)
})

// ── UsageHeatmapService（stub 云端 fetch）──

interface SyncCall {
  url: string
  headers: Record<string, string>
  body: { days?: Record<string, number> }
}

function makeCloud(handler: (call: SyncCall) => unknown): { fetchImpl: typeof fetch; calls: SyncCall[] } {
  const calls: SyncCall[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const call: SyncCall = {
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body ? (JSON.parse(String(init.body)) as { days?: Record<string, number> }) : {}
    }
    calls.push(call)
    return new Response(JSON.stringify(handler(call)), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const HEADERS = { 'X-App-Id': 'takeone', 'device-id': 'dev-1', 'uni-id-token': 'tok-1' }

function svc(
  handler: (call: SyncCall) => unknown,
  onChanged?: () => void
): { service: UsageHeatmapService; cloud: ReturnType<typeof makeCloud>; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-usage-'))
  const cloud = makeCloud(handler)
  const service = new UsageHeatmapService(dir, cloud.fetchImpl, onChanged)
  return { service, cloud, dir }
}

test('increment：当日累加 + pending 同步进账 + 落盘 roundtrip', () => {
  const { service, dir } = svc(() => ({}))
  service.increment()
  service.increment()
  service.increment(2)
  const s = service.state()
  assert.equal(s.todayCount, 4)
  assert.equal(s.total, 4)
  assert.equal(s.days[s.today], 4)
  assert.equal(countToLevel(4), 3)
  // 落盘 roundtrip：重建服务从盘上读回
  assert.ok(existsSync(join(dir, 'usage-heatmap.json')))
  const reborn = new UsageHeatmapService(dir)
  assert.equal(reborn.state().todayCount, 4)
})

test('state()：schema 自洽、lastSyncedAt 缺省 null（纯本地）', () => {
  const { service } = svc(() => ({}))
  const s = service.state()
  assert.ok(usageHeatmapStateSchema.safeParse(s).success)
  assert.equal(s.lastSyncedAt, null)
})

test('syncCloud 成功：推 pending（云端已并入）→ 全量覆盖 + 清 pending + 记 lastSyncedAt', async () => {
  let dir = ''
  try {
    const s = svc((call) => {
      assert.equal(call.url.split('/').pop(), 'syncHeatmap')
      return { errCode: 0, errMsg: '', days: { [localDateStr(new Date())]: 4, '2026-01-01': 2 } }
    })
    dir = s.dir
    const before = s.service.state().today
    s.service.increment(2)
    s.service.increment(2)
    await s.service.syncCloud(HEADERS)
    const after = s.service.state()
    // 云端全量覆盖：本地 4 次在云端聚合后仍是 4（云端已含推送的增量，不再翻倍）
    assert.equal(after.days[before], 4)
    assert.equal(after.days['2026-01-01'], 2, '其他设备的记录随全量覆盖进来')
    assert.equal(after.total, 6)
    assert.ok(after.lastSyncedAt !== null)
    // 落盘：pending 已清、lastSyncedAt 记账
    const stored = JSON.parse(readFileSync(join(dir, 'usage-heatmap.json'), 'utf8')) as {
      pendingCounts?: Record<string, number>
      lastSyncedAt?: number | null
    }
    assert.deepEqual(stored.pendingCounts ?? {}, {})
    assert.ok(stored.lastSyncedAt !== null)
    // 头三件套全带（X-App-Id/device-id/uni-id-token——与 account 同一约定）
    const call = s.cloud.calls[0]
    assert.equal(call.headers['x-app-id'], 'takeone')
    assert.equal(call.headers['device-id'], 'dev-1')
    assert.equal(call.headers['uni-id-token'], 'tok-1')
    assert.deepEqual(call.body.days, { [before]: 4 }, '推的是未同步增量快照')
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

test('syncCloud 推送窗口语义：await 期间新增量保留为下一轮 pending，不丢不重', async () => {
  const { service } = svc(() => {
    // stub 在响应前再挤一次计数：模拟同步窗口内用户导入了素材
    service.increment(1)
    return { errCode: 0, errMsg: '', days: { [localDateStr(new Date())]: 2 } }
  })
  service.increment(2)
  await service.syncCloud(HEADERS)
  // 云端覆盖为 2（已含推送的增量），窗口内新增的 1 留在 pending——总可见值 3，一笔不丢
  const s = service.state()
  assert.equal(s.todayCount, 3)
  assert.ok(s.lastSyncedAt !== null)
})

test('syncCloud 失败（网络层 null）：pending 原样保留，下次再推', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-usage-'))
  const fetchFail = (async (): Promise<Response> => {
    throw new Error('离线')
  }) as unknown as typeof fetch
  const service = new UsageHeatmapService(dir, fetchFail)
  service.increment(3)
  await service.syncCloud(HEADERS)
  const s = service.state()
  assert.equal(s.todayCount, 3, '本地计数不受同步失败影响')
  const stored = JSON.parse(readFileSync(join(dir, 'usage-heatmap.json'), 'utf8')) as {
    pendingCounts?: Record<string, number>
  }
  assert.equal(stored.pendingCounts?.[s.today], 3, 'pending 保留待下次推送')
  rmSync(dir, { recursive: true, force: true })
})

test('syncCloud 业务报错（errCode!=0）：同样静默保 pending', async () => {
  const { service } = svc(() => ({ errCode: 30204, errMsg: '登录状态失效' }))
  service.increment(1)
  await service.syncCloud(HEADERS)
  const s = service.state()
  assert.equal(s.todayCount, 1)
  assert.equal(s.lastSyncedAt, null, '业务失败不算同步成功')
})

test('未登录（headers null）：不打云端，直接跳过', async () => {
  const { service, cloud } = svc(() => ({}))
  service.increment(1)
  await service.syncCloud(null)
  assert.equal(cloud.calls.length, 0)
})

test('onChanged 广播：increment 与同步覆盖都会通知（设置页实时刷新）', async () => {
  let bumps = 0
  const { service } = svc(() => ({ errCode: 0, days: {} }), () => {
    bumps++
  })
  service.increment()
  assert.equal(bumps, 1)
  await service.syncCloud(HEADERS)
  assert.equal(bumps, 2, '同步覆盖后再广播一次')
})

// ── 路由集成（真 LoopbackApi + node fetch）──

let api: LoopbackApi | null = null
let baseUrl = ''
let serviceDir = ''
let usage: UsageHeatmapService | null = null

before(async () => {
  api = new LoopbackApi()
  serviceDir = mkdtempSync(join(tmpdir(), 'takeone-usage-route-'))
  usage = new UsageHeatmapService(serviceDir)
  registerUsageRoutes(api, usage)
  baseUrl = `http://127.0.0.1:${await api.listen()}`
})

after(() => {
  api?.close()
  if (serviceDir) rmSync(serviceDir, { recursive: true, force: true })
})

test('GET /usage/heatmap：信封 + state 形状，计数后值跟随', async () => {
  const first = (await (await fetch(`${baseUrl}/usage/heatmap`)).json()) as {
    errCode: number
    state: { todayCount: number; total: number; days: Record<string, number> }
  }
  assert.equal(first.errCode, 0)
  assert.equal(first.state.todayCount, 0)
  assert.ok(usageHeatmapStateSchema.safeParse(first.state).success)

  // 同一个服务实例再计数：路由出的就是新值（无缓存层，increment 立即可见）
  usage?.increment(5)
  const second = (await (await fetch(`${baseUrl}/usage/heatmap`)).json()) as typeof first
  assert.equal(second.state.todayCount, 5)
})
