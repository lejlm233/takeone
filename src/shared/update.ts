/**
 * 桌面端「检查更新」契约（node-free，主进程与渲染层共用）。
 *
 * 真源是 web 后台那一侧的 uniCloud 云对象 lazyfilm-biz/checkUpdate（免登录），
 * 按 X-App-Id: takeone 隔离出桌面端的版本线；主进程双域回落拉它，再把这一份
 * 判定结果交给 UI——渲染层不直连云端，也不自己比版本。
 *
 * 这是「版本检查 + 跳下载」，不是 electron-updater 的自动安装：没有 publish 段，
 * 不替换安装包，用户点「前往更新」由系统浏览器打开云端配置的下载直链。
 */
import { z } from 'zod'

/** 桌面端在应用注册表里的户口（与 takeone-auth / promo 同口径，勿改成 takeone-app） */
export const UPDATE_APP_ID = 'takeone'

/** 主域失败（网络层）才回落云空间默认域；业务报错不回落 */
export const UPDATE_CLOUD_ENDPOINTS = [
  'https://api.takeoneai.cn/api/biz/checkUpdate',
  'https://env-00jy6tbeqscv.dev-hz.cloudbasefunction.cn/api/biz/checkUpdate'
] as const

/** 主页进入后的静默检查节流：主进程另有 1 小时缓存，这里只挡反复切页的抖动 */
export const UPDATE_CHECK_THROTTLE_MS = 6 * 60 * 60_000
/** localStorage 键：上次静默检查的时间戳 */
export const UPDATE_LAST_CHECK_KEY = 'takeone.update.lastCheck'

/** 云端 latest：字段与 App 端 ApiModels.kt / 云函数 app_update 记录对齐 */
export const cloudUpdateLatestSchema = z.object({
  versionCode: z.number().int().optional(),
  versionName: z.string().min(1).max(40),
  downloadUrl: z.string().max(2000).optional(),
  downloadUrlBackup: z.string().max(2000).optional(),
  notes: z.string().max(8000).optional(),
  force: z.boolean().optional()
})
export type CloudUpdateLatest = z.infer<typeof cloudUpdateLatestSchema>

export const cloudUpdateResponseSchema = z.object({
  errCode: z.number(),
  errMsg: z.string().max(300).optional(),
  latest: cloudUpdateLatestSchema.nullable().optional()
})

/** GET /system/update-check 的回执：UI 只认这份，不直接碰远端 */
export const updateStateSchema = z.object({
  /** 最近一次成功拉取的时间戳；null = 还没查到 */
  checkedAt: z.number().nullable(),
  currentVersion: z.string(),
  /** 云端版本名；没查到为空串 */
  latestVersion: z.string(),
  hasUpdate: z.boolean(),
  /** 更新说明原文（云端 notes），UI 按行展示 */
  notes: z.string(),
  /** 主下载直链；没有时 UI 回落项目主页 */
  downloadUrl: z.string(),
  downloadUrlBackup: z.string(),
  force: z.boolean(),
  /** 失败原因（静默展示，不弹错误框） */
  error: z.string().max(300).optional()
})
export type UpdateState = z.infer<typeof updateStateSchema>

/**
 * 版本比较：忽略前导 v，按 `.` / `-` / `_` 分段，数字段按数值比，缺段当 0。
 * 返回 1 / 0 / -1（a 大于 / 等于 / 小于 b）。`1.0-beta` 排在 `1.0` 之前。
 */
export function compareVersion(a: string, b: string): number {
  const parts = (s: string): Array<number | string> =>
    s
      .trim()
      .replace(/^v/i, '')
      .split(/[.\-_]/)
      .filter(Boolean)
      .map((p) => (/^\d+$/.test(p) ? Number(p) : p.toLowerCase()))
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? 0
    const q = y[i] ?? 0
    if (p === q) continue
    if (typeof p === 'number' && typeof q === 'number') return p > q ? 1 : -1
    if (typeof p === 'number') return 1
    if (typeof q === 'number') return -1
    return String(p) > String(q) ? 1 : -1
  }
  return 0
}

/** 云端 latest 是否比本地版本新 */
export function isNewerVersion(latest: string, current: string): boolean {
  return compareVersion(latest, current) > 0
}

/** 只认 http(s) 直链；空 / 坏链一律折成空串，不把 file: 之类的东西交给系统浏览器 */
export function normalizeHttpUrl(raw: string | undefined): string {
  const url = raw?.trim()
  if (!url) return ''
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? url : ''
  } catch {
    return ''
  }
}

/** 云端返回 → 可下载直链：主链没有就用备用链，两个都没有返回空串 */
export function updateDownloadUrl(latest: CloudUpdateLatest): string {
  return normalizeHttpUrl(latest.downloadUrl) || normalizeHttpUrl(latest.downloadUrlBackup)
}
