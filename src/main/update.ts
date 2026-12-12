/**
 * GET /system/update-check：桌面端的版本检查后端单点。
 *
 * 源是 web 后台那侧的 lazyfilm-biz/checkUpdate（免登录），按 X-App-Id: takeone
 * 取桌面端版本线；主域网络失败才回落云空间默认域，业务报错不回落（同 promo 口径）。
 * 只比版本、只回执结果——不下载、不替换安装包、不自动装，点「前往更新」才开系统浏览器。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fail, writeJson, type LoopbackApi } from './http.ts'
import {
  cloudUpdateResponseSchema,
  isNewerVersion,
  normalizeHttpUrl,
  UPDATE_APP_ID,
  UPDATE_CLOUD_ENDPOINTS,
  type UpdateState
} from '../shared/update.ts'

const FETCH_TIMEOUT_MS = 8_000
/** 成功结果（含「已是最新」）缓存 1 小时；失败不缓存，网络恢复后下一次立刻重试 */
const UPDATE_CACHE_MS = 60 * 60_000

function quietState(currentVersion: string, error?: string): UpdateState {
  return {
    checkedAt: null,
    currentVersion,
    latestVersion: '',
    hasUpdate: false,
    notes: '',
    downloadUrl: '',
    downloadUrlBackup: '',
    force: false,
    ...(error ? { error: error.slice(0, 300) } : {})
  }
}

type FetchResult = { kind: 'network'; error: string } | { kind: 'biz'; state: UpdateState }

export class UpdateService {
  private cache: { state: UpdateState; at: number } | null = null

  constructor(private readonly currentVersion: string) {}

  /** force = 设置页手动检查：绕过缓存立即拉一次 */
  async check(force = false): Promise<UpdateState> {
    if (!force && this.cache && Date.now() - this.cache.at < UPDATE_CACHE_MS)
      return this.cache.state
    let lastError = ''
    for (const url of UPDATE_CLOUD_ENDPOINTS) {
      const res = await this.fetchOne(url)
      if (res.kind === 'network') {
        lastError = res.error
        continue
      }
      this.cache = { state: res.state, at: Date.now() }
      return res.state
    }
    // 双域都网络不通：静默回执错误，UI 不弹框也不显示更新图标
    return quietState(this.currentVersion, lastError || '检查更新失败')
  }

  private async fetchOne(url: string): Promise<FetchResult> {
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'X-App-Id': UPDATE_APP_ID
        },
        body: '{}'
      })
      if (!res.ok) return { kind: 'network', error: `HTTP ${res.status}` }
      let raw: unknown
      try {
        raw = JSON.parse(await res.text())
      } catch {
        return { kind: 'network', error: '返回内容不是 JSON' }
      }
      const parsed = cloudUpdateResponseSchema.safeParse(raw)
      if (!parsed.success) return { kind: 'network', error: '返回内容不合契约' }
      const { errCode, errMsg, latest } = parsed.data
      if (errCode !== 0)
        return {
          kind: 'biz',
          state: quietState(this.currentVersion, errMsg || `errCode ${errCode}`)
        }
      if (!latest) return { kind: 'biz', state: quietState(this.currentVersion) }

      const versionName = latest.versionName.trim()
      const hasUpdate = isNewerVersion(versionName, this.currentVersion)
      return {
        kind: 'biz',
        state: {
          checkedAt: Date.now(),
          currentVersion: this.currentVersion,
          latestVersion: versionName,
          hasUpdate,
          notes: (latest.notes ?? '').trim(),
          // 没新版本就别留下载链，免得「已是最新」的界面还挂着旧包按钮
          downloadUrl: hasUpdate ? normalizeHttpUrl(latest.downloadUrl) : '',
          downloadUrlBackup: hasUpdate ? normalizeHttpUrl(latest.downloadUrlBackup) : '',
          force: latest.force === true
        }
      }
    } catch (e) {
      return { kind: 'network', error: e instanceof Error ? e.message : String(e) }
    }
  }
}

export function registerUpdateRoute(api: LoopbackApi, app: { getVersion(): string }): void {
  const service = new UpdateService(app.getVersion())
  api.register('GET', '/system/update-check', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const force = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('force') === '1'
      writeJson(res, 200, await service.check(force))
    } catch (e) {
      fail(res, e)
    }
  })
}
