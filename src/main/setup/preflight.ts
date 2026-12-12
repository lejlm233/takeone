/**
 * M1 preflight：只报用户事实（OS / 内存 / 磁盘 / GPU / 网络）。
 * ffmpeg 缺失是内部自愈项，经 /setup/status 走闸门，不进本报告。
 */
import { statfs } from 'node:fs/promises'
import { release, totalmem } from 'node:os'
import { download } from '../../node/download.ts'
import { bytesToGb, evaluateDiskFloor } from '../../shared/disk-minimum.ts'
import { canInstallFromFacts } from '../../shared/setup-logic.ts'
import type { PreflightFact, PreflightReport } from '../../shared/setup-protocol.ts'

export interface PreflightCtx {
  userDataDir: string
  platform?: NodeJS.Platform
  /** GPU 状态由主进程侧提供（electron app 查询有平台差异，失败如实降级成文案） */
  gpuSummaryProvider?: () => Promise<string> | string
}

const OS_LABEL: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux'
}

export async function gatherPreflight(ctx: PreflightCtx): Promise<PreflightReport> {
  const platform = ctx.platform ?? process.platform
  const facts: PreflightFact[] = []

  facts.push({
    id: 'os',
    label: '系统',
    ok: true,
    summary: `${OS_LABEL[platform] ?? platform} ${release()}`
  })

  const memGb = bytesToGb(totalmem())
  facts.push({
    id: 'memory',
    label: '物理内存',
    ok: memGb >= 8,
    summary: `本机共 ${memGb.toFixed(1)} GB`,
    remedy: memGb >= 8 ? undefined : '低于 8 GB：预览与渲染会明显吃力，建议关闭其他大型程序'
  })

  try {
    const s = await statfs(ctx.userDataDir)
    const verdict = evaluateDiskFloor(Number(s.bavail) * Number(s.bsize))
    facts.push({
      id: 'disk',
      label: '磁盘空闲',
      ok: verdict.ok,
      summary: `工程所在盘剩余 ${verdict.freeGb} GB（安装至少需要 ${verdict.floorGb} GB）`,
      remedy: verdict.ok ? undefined : '请先清理磁盘空间，再点安装'
    })
  } catch (e) {
    facts.push({
      id: 'disk',
      label: '磁盘空闲',
      ok: false,
      summary: `读不到磁盘信息：${e instanceof Error ? e.message : String(e)}`,
      remedy: '确认工程目录所在盘可访问后重试'
    })
  }

  let gpuSummary = '未提供 GPU 信息'
  let gpuOk = true
  try {
    gpuSummary = ctx.gpuSummaryProvider ? await ctx.gpuSummaryProvider() : gpuSummary
  } catch (e) {
    gpuOk = false
    gpuSummary = `GPU 状态查询失败：${e instanceof Error ? e.message : String(e)}`
  }
  facts.push({ id: 'gpu', label: '图形能力', ok: gpuOk, summary: gpuSummary })

  let networkOk: boolean
  try {
    const r = await download('https://example.com', () => {}, undefined, 8000)
    networkOk = (r.status ?? 0) >= 200 && (r.status ?? 0) < 400
  } catch {
    networkOk = false
  }
  facts.push({
    id: 'network',
    label: '外网连通',
    ok: networkOk,
    summary: networkOk ? '可访问外网，能下载缺失组件' : '连不上外网，下载无法完成',
    remedy: networkOk ? undefined : '检查网络或代理后重试；安装失败可再次点击，任务不会卡死'
  })

  return { facts, canInstall: canInstallFromFacts(facts) }
}
