/**
 * 推荐入口（token plan 卡激活）契约。
 * 产品形态：首页与设置页各有一张「推荐」卡，平时完全隐藏；
 * 用户在设置页配一个激活链接（promoSourceUrl），主进程请求它——
 * 返回内容符合下面契约时卡片激活，展示里面的推荐条目（阿里云 AI 大使那类推广位）。
 * 链接不配 / 请求失败 / 返回不合契约 = 不激活 = 两处都不出卡片。
 */
import { z } from 'zod'

/** 单条推荐：点开走系统浏览器（main 里 setWindowOpenHandler 已把 window.open 转给 openExternal） */
export const promoEntrySchema = z.object({
  title: z.string().min(1).max(80),
  url: z
    .string()
    .max(2000)
    .refine(
      (s) => {
        try {
          const u = new URL(s)
          return u.protocol === 'http:' || u.protocol === 'https:'
        } catch {
          return false
        }
      },
      { message: 'url 必须是 http/https 链接' }
    ),
  description: z.string().max(200).optional(),
  /** 云端条目可带 icon（有值展示小图）；用户自配源多半没有 */
  icon: z.string().max(500).optional()
})
export type PromoEntry = z.infer<typeof promoEntrySchema>

/** 激活链接允许返回的形状：{enabled,title?,entries:[...]} 或直接一个条目数组 */
export const promoPayloadSchema = z.union([
  z.object({
    enabled: z.boolean().optional(),
    title: z.string().max(80).optional(),
    entries: z.array(promoEntrySchema).min(1).max(20)
  }),
  promoEntrySchema.array().min(1).max(20)
])

/** GET /promo 回显：UI 只认它，不直接碰远端 */
export const promoStateSchema = z.object({
  active: z.boolean(),
  /** 设置里配的激活链接（原样回显，空串 = 没配） */
  sourceUrl: z.string().max(500),
  title: z.string().max(80),
  entries: z.array(promoEntrySchema).max(20),
  /** 上次成功拉取的时间戳；null = 从未成功 */
  fetchedAt: z.number().nullable(),
  /** 最近一次失败原因（只在失败时有，UI 可选择性显示） */
  error: z.string().max(200).optional(),
  /** 用户当天点掉过卡片（主进程按 promoDismissedAt 现算合并进来）：UI 见到即不渲染 */
  dismissedToday: z.boolean().optional()
})
export type PromoState = z.infer<typeof promoStateSchema>

/** 「当天不再显示」的口径：两个时间戳落在本地时区同一个自然日（隔天自动回来） */
export function isSameDay(ts: number | null | undefined, now: number): boolean {
  if (typeof ts !== 'number' || ts <= 0) return false
  const a = new Date(ts)
  const b = new Date(now)
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export const PROMO_DEFAULT_TITLE = '推荐'

/** 缓存有效期：5 分钟内重复进首页/设置页不再打远端 */
export const PROMO_TTL_MS = 5 * 60_000

/** 远端返回 → 激活内容。enabled=false / 不合契约 / 空数组都算「不激活」，返回 null */
export function parsePromoPayload(raw: unknown): { title?: string; entries: PromoEntry[] } | null {
  const parsed = promoPayloadSchema.safeParse(raw)
  if (!parsed.success) return null
  if (Array.isArray(parsed.data)) return { entries: [...parsed.data] }
  if (parsed.data.enabled === false) return null
  return { title: parsed.data.title, entries: parsed.data.entries }
}

/** 未激活时的兜底状态（源与 UI 共用，别在两处各拼一份） */
export function inactivePromoState(sourceUrl = '', error?: string): PromoState {
  return {
    active: false,
    sourceUrl,
    title: PROMO_DEFAULT_TITLE,
    entries: [],
    fetchedAt: null,
    ...(error ? { error } : {})
  }
}

// ── 内置云端源（lazyfilm-cloud 云对象 listPromoLinks，免登录）──
// 判定口径：设置页没配 promoSourceUrl 时，卡片显示与否就看这组端点返回内容。
// 双域回落只对网络层失败（超时/非 2xx/非 JSON）生效；业务报错 errCode != 0 直接终止不回落。
export const PROMO_CLOUD_ENDPOINTS = [
  'https://api.takeoneai.cn/api/biz/listPromoLinks',
  'https://env-00jy6tbeqscv.dev-hz.cloudbasefunction.cn/api/biz/listPromoLinks'
] as const
/** 云端按 app 分组返回链接；TakeOne 只认自己名下的 */
export const PROMO_CLOUD_APP_ID = 'takeone'

const cloudPromoLinkSchema = z.object({
  title: z.string().min(1).max(80),
  url: z.string().min(1),
  icon: z.string().max(500).optional(),
  remark: z.string().max(200).optional()
})

const cloudPromoResponseSchema = z.object({
  errCode: z.number(),
  errMsg: z.string().max(200).optional(),
  list: z.array(cloudPromoLinkSchema).max(50).optional()
})

/**
 * listPromoLinks 响应 → 契约 payload。errCode 非 0 / list 缺失或为空 / 条目不合契约都返回 null
 * （null = 不激活 = 卡片不渲染）。remark 落到展示层 description，icon 原样透传。
 */
export function parseCloudPromoLinks(raw: unknown): { entries: PromoEntry[] } | null {
  const parsed = cloudPromoResponseSchema.safeParse(raw)
  if (!parsed.success || parsed.data.errCode !== 0) return null
  const list = parsed.data.list ?? []
  const entries: PromoEntry[] = []
  for (const item of list) {
    const one = promoEntrySchema.safeParse({
      title: item.title,
      url: item.url,
      ...(item.remark ? { description: item.remark } : {}),
      ...(item.icon ? { icon: item.icon } : {})
    })
    if (one.success) entries.push(one.data)
  }
  if (entries.length === 0) return null
  return { entries }
}
