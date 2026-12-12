/**
 * 静默删文件（服务端）
 *
 * 搬运自镜语 lenscript e727116 node/fs-safe.ts（逐字保留——它的存在理由来自真机事故）。
 */
import { existsSync, rmSync } from 'node:fs'

/**
 * Windows 上刚被 chromium/ffmpeg 写过的产物常常还带着句柄，`rmSync` 会直接抛
 * EPERM/EBUSY。这里用原生重试（EPERM/EBUSY 在重试集合内），仍删不掉就返回
 * false 让调用方记账。
 *
 * 存在的唯一理由：**清理失败绝不能把 server 进程带走**。真机踩过——单遍渲染
 * 取消时输出文件仍被占用，`rmSync` 抛 EPERM 未被捕获，整个 server 退出，UI 全线
 * 失联；「随时停得下来」这条能力反而变成了停服。
 */
export function dropQuietly(p: string | undefined): boolean {
  if (!p) return true
  try {
    rmSync(p, { force: true, maxRetries: 8, retryDelay: 250 })
    return !existsSync(p)
  } catch {
    return false
  }
}
