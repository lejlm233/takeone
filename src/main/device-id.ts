/**
 * 设备标识（promo 与 account 云端接口共用）：首启生成 UUID 持久化到 <userData>/promo-device.json。
 * 云端只要求任何非空串（防御口径），持久化是为了同一台机器稳定同一 ID——
 * 会员/设备表按它记录，两处接口必须同源，不能各发各的。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export function readOrCreateDeviceId(userDataDir: string): string {
  const file = join(userDataDir, 'promo-device.json')
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { deviceId?: string }
    if (raw.deviceId) return raw.deviceId
  } catch {
    // 首启或读坏，重新发一枚
  }
  const deviceId = randomUUID()
  try {
    mkdirSync(userDataDir, { recursive: true })
    writeFileSync(file, `${JSON.stringify({ deviceId }, null, 2)}\n`, 'utf8')
  } catch {
    // 写盘失败不影响本次请求
  }
  return deviceId
}
