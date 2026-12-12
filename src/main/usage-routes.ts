/**
 * 使用热力图路由：GET /usage/heatmap（只读）。
 *
 * 数据始终在主进程 UsageHeatmapService（usage-heatmap.json）——回环 API 只回
 * 聚合状态（按天计数 + 52×7 网格），不暴露任何工程内容；未登录时就是纯本地自记。
 */
import { writeJson, type LoopbackApi } from './http.ts'
import type { UsageHeatmapService } from './usage.ts'

export function registerUsageRoutes(api: LoopbackApi, usage: UsageHeatmapService): void {
  api.register('GET', '/usage/heatmap', (_req, res) => {
    res.setHeader('cache-control', 'no-store')
    writeJson(res, 200, { errCode: 0, state: usage.state() })
  })
}
