/**
 * M1 首启引导的纯逻辑：状态归并 / 安装闸 / 格式化 / SSE 帧解析。
 * 主进程与 renderer 共用；node:test 直跑，所以跨文件导入带 .ts 扩展（红线纪律）。
 */
import {
  installEventSchema,
  type InstallEvent,
  type PreflightFact,
  type SetupDep,
  type SetupStatus
} from './setup-protocol.ts'

/** 闸门语义：ready 只看必装项；可选缺失不锁门（对应能力降级） */
export function foldSetupStatus(deps: SetupDep[]): SetupStatus {
  const requiredMissing = deps.some((d) => d.tier === 'required' && !d.present)
  return { ready: !requiredMissing, deps }
}

/** 需要自愈安装的 = 必装且缺。首启闸门用这条，可选运行时不拦门 */
export function pickInstallJobs(status: SetupStatus): SetupDep[] {
  return status.deps.filter((d) => d.tier === 'required' && !d.present)
}

/** 设置页「运行时」清单的可下载项 = 所有缺失项（含 optional），逐项点按钮下载 */
export function pickDownloadJobs(status: SetupStatus): SetupDep[] {
  return status.deps.filter((d) => !d.present)
}

/** 缺失的可选依赖（UI 展示降级警告用） */
export function optionalDowngrades(status: SetupStatus): SetupDep[] {
  return status.deps.filter((d) => d.tier === 'optional' && !d.present)
}

/**
 * 安装放行判定：磁盘与网络是两个硬闸；
 * OS/内存/GPU 是报告给用户的事实，但不设死门槛（误锁比风险贵）。
 */
export function canInstallFromFacts(facts: PreflightFact[]): boolean {
  const disk = facts.find((f) => f.id === 'disk')
  const network = facts.find((f) => f.id === 'network')
  return Boolean(disk?.ok && network?.ok)
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '-'
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(1)} ${units[i]}`
}

/**
 * 解析一个 SSE 帧（以空行分隔的块）里的 data: 行为 InstallEvent。
 * 坏载荷必须点名抛错（UI 门要变异注入自证的口径），注释帧/心跳返回 null。
 */
export function parseSseFrame(frame: string): InstallEvent | null {
  const dataLines = frame.split(/\r?\n/).filter((l) => l.startsWith('data:'))
  if (dataLines.length === 0) return null
  const raw = dataLines.map((l) => l.slice(5).trimStart()).join('\n')
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error(`SSE 坏帧（非 JSON）：${raw.slice(0, 120)}`)
  }
  const parsed = installEventSchema.safeParse(json)
  if (!parsed.success) {
    throw new Error(
      `SSE 事件不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
    )
  }
  return parsed.data
}
