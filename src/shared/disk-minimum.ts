/**
 * 磁盘下限常量单一来源：M1 preflight 报告与 M4 开渲水位闸共用这里，
 * 两处各写各的数字必然漂移（镜语教训）。
 */

/** 安装/自愈落盘要求的最低空闲（GB）：包体 + 解包临时副本 + 留底的合并下限 */
export const MIN_FREE_GB_FOR_INSTALL = 2

/**
 * 开渲前水位闸（GB）：成片 + 分段中间产物 + Chrome 磁盘缓存都落盘，
 * 低于它直接拒渲（fail-closed）——渲染到一半盘满比不渲更糟。
 */
export const MIN_FREE_GB_FOR_RENDER = 3

export function bytesToGb(bytes: number): number {
  return Math.round((bytes / 1024 ** 3) * 100) / 100
}

export interface DiskFloorVerdict {
  ok: boolean
  freeGb: number
  floorGb: number
}

export function evaluateDiskFloor(
  freeBytes: number,
  floorGb = MIN_FREE_GB_FOR_INSTALL
): DiskFloorVerdict {
  // ok 用原始字节比：freeGb 是为展示取整的，别让四舍五入把贴边样本放进闸
  return { ok: freeBytes >= floorGb * 1024 ** 3, freeGb: bytesToGb(freeBytes), floorGb }
}
