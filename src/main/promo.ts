/**
 * 推荐入口拉取服务（主进程侧）。
 * 源两级：settings.json 的 promoSourceUrl（设置页/AI 可配）优先；
 * 没配时回落内置云端源——lazyfilm-cloud 云对象 listPromoLinks（免登录，双域回落）。
 * 卡片显示判定 = 源返回契约内容；没配 / 网络不通 / 业务报错 / 返回不合契约都折叠成 inactive，
 * 推荐位是锦上添花，绝不能把首页或设置页带进报错态。
 */
import { readOrCreateDeviceId } from './device-id.ts'
import {
  parseCloudPromoLinks,
  parsePromoPayload,
  inactivePromoState,
  PROMO_CLOUD_APP_ID,
  PROMO_CLOUD_ENDPOINTS,
  PROMO_DEFAULT_TITLE,
  PROMO_TTL_MS,
  type PromoState
} from '../shared/promo.ts'

const FETCH_TIMEOUT_MS = 8_000

/** 单次拉取结果：network = 网络层失败（超时/非 2xx/非 JSON）可试下一域；biz = 业务层结果（成功或明确不激活）直接终止 */
type CloudFetch =
  | { kind: 'network'; error: string }
  | { kind: 'biz'; state: PromoState }

export class PromoService {
  private cache: { state: PromoState; at: number; key: string } | null = null
  private readonly deviceId: string

  constructor(
    private readonly getUrl: () => string,
    userDataDir?: string
  ) {
    this.deviceId = userDataDir ? readOrCreateDeviceId(userDataDir) : 'takeone-desktop'
  }

  /**
   * 当前推荐状态。force = 绕过缓存强制拉一次（设置页改完链接、手动点刷新用）。
   * 源 = 用户配置的 promoSourceUrl（配了就单源自管）；没配 = 内置云端双域（判定看云端返回）。
   */
  async state(force = false): Promise<PromoState> {
    const url = this.getUrl().trim()
    const sources: { url: string; cloud: boolean }[] = url
      ? [{ url, cloud: false }]
      : PROMO_CLOUD_ENDPOINTS.map((u) => ({ url: u, cloud: true }))
    const key = sources.map((s) => s.url).join('|')
    if (!force && this.cache && this.cache.key === key) {
      if (Date.now() - this.cache.at < PROMO_TTL_MS) return this.cache.state
    }
    const state = await this.fetchFromSources(sources)
    // 只有成功激活才进缓存：失败的结果不缓存，网络恢复后下一次立刻重试
    if (state.active) this.cache = { state, at: Date.now(), key }
    else if (this.cache?.key === key) this.cache = null
    return state
  }

  private async fetchFromSources(
    sources: { url: string; cloud: boolean }[]
  ): Promise<PromoState> {
    let lastSourceUrl = ''
    let lastError = ''
    for (const source of sources) {
      lastSourceUrl = source.url
      const res = source.cloud
        ? await this.fetchCloud(source.url)
        : await this.fetchCustom(source.url)
      if (res.kind === 'network') {
        lastError = res.error
        continue // 网络层失败 → 试下一个域
      }
      return res.state // 业务层结果（成功激活或云端明确不激活）→ 终止
    }
    return inactivePromoState(lastSourceUrl, lastError)
  }

  /** 内置云端源：POST 空 JSON + device-id / X-App-Id 头；业务报错不回落 */
  private async fetchCloud(url: string): Promise<CloudFetch> {
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'device-id': this.deviceId,
          'X-App-Id': PROMO_CLOUD_APP_ID
        },
        body: '{}'
      })
      if (!res.ok) return { kind: 'network', error: `HTTP ${res.status}` }
      const text = await res.text()
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        return { kind: 'network', error: '返回内容不是 JSON' }
      }
      const envelope = raw as { errCode?: unknown; errMsg?: unknown }
      if (typeof envelope.errCode === 'number' && envelope.errCode !== 0) {
        // 业务报错：网关通了、云端明确拒绝——不回落，直接终止
        const msg = typeof envelope.errMsg === 'string' ? envelope.errMsg : `errCode ${envelope.errCode}`
        return { kind: 'biz', state: inactivePromoState(url, msg.slice(0, 200)) }
      }
      const payload = parseCloudPromoLinks(raw)
      if (!payload) {
        // errCode === 0 但条目不合契约 / 为空：云端关了推广位，终止
        return { kind: 'biz', state: inactivePromoState(url, '云端未返回可用推广条目') }
      }
      return {
        kind: 'biz',
        state: {
          active: true,
          sourceUrl: url,
          title: PROMO_DEFAULT_TITLE,
          entries: payload.entries,
          fetchedAt: Date.now()
        }
      }
    } catch (e) {
      return { kind: 'network', error: e instanceof Error ? e.message : String(e) }
    }
  }

  /** 用户自配源：原 GET + 契约解析逻辑，行为不变 */
  private async fetchCustom(url: string): Promise<CloudFetch> {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: 'application/json' }
      })
      if (!res.ok) return { kind: 'network', error: `HTTP ${res.status}` }
      const text = await res.text()
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        return { kind: 'network', error: '返回内容不是 JSON' }
      }
      const payload = parsePromoPayload(raw)
      if (!payload) return { kind: 'biz', state: inactivePromoState(url, '返回内容不符契约') }
      return {
        kind: 'biz',
        state: {
          active: true,
          sourceUrl: url,
          title: payload.title?.trim() || PROMO_DEFAULT_TITLE,
          entries: payload.entries,
          fetchedAt: Date.now()
        }
      }
    } catch (e) {
      return { kind: 'network', error: e instanceof Error ? e.message : String(e) }
    }
  }
}
