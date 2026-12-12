/**
 * 账号登录契约（支付宝扫码 + 邮箱两条路径，M-账号）。
 * 云端是 lazyfilm-auth 云对象（URL 化 /api/auth，与 /api/biz 同一双域平台），合同见
 * lazyfilm 仓库 docs/新App接入指南.md。TakeOne 只做客户端：主进程代调云端并保管 token，
 * renderer 只碰本文件的契约与回环 API，不直连云端。
 *
 * 判定口径：errCode=0 成功；30202/30204 = 登录态失效/未登录，客户端清会话重新登录。
 */
import { z } from 'zod'
import { PROMO_CLOUD_APP_ID, PROMO_CLOUD_ENDPOINTS } from './promo.ts'

/** 云端平台统一 app_id（X-App-Id 头）；promo 契约里已定义为 'takeone'，同一平台同一值 */
export const CLOUD_APP_ID = PROMO_CLOUD_APP_ID

/** auth 云对象双域（base，不带尾斜杠）：主域网络层失败当次回落备用域，业务报错（errCode!=0）不回落。
 * TakeOne 专属云对象（云端 lazyfilm-cloud/cloudfunctions/takeone-auth，与 lazyfilm-auth 代码零共享、
 * 互不牵连），从 promo 双域派生域名（单一来源），换方法段为 /api/takeone-auth */
export const AUTH_CLOUD_ENDPOINTS = PROMO_CLOUD_ENDPOINTS.map((u) =>
  u.replace(/\/api\/biz\/.*$/, '/api/takeone-auth')
)

/** 登录态失效 / 未登录：云端约定码，见到即清本地会话 */
export const ACCOUNT_ERR_TOKEN_INVALID = 30202
export const ACCOUNT_ERR_NOT_LOGGED_IN = 30204

/** 支付宝开放平台应用公开标识（与 lazyfilm 共用同一应用，AccountRepository.ALIPAY_APP_ID 同源） */
export const ALIPAY_APP_ID = '2021007109654398'
/**
 * 扫码授权回调落点（takeone-auth-callback 云函数，URL 化 /api/takeone-callback）：
 * 手机确认授权后支付宝 GET 302 到这里，云函数把 auth_code 暂存 alipay_scan_states，
 * 桌面端轮询取走。必须与支付宝开放平台登记的「授权回调地址」逐字一致。
 */
export const ALIPAY_REDIRECT_URI = 'https://api.takeoneai.cn/api/takeone-callback'

/** PC 扫码授权页（官方固定入口，页面自带二维码 + 账密登录） */
export function buildAlipayAuthUrl(state: string): string {
  const q = new URLSearchParams({
    app_id: ALIPAY_APP_ID,
    scope: 'auth_user',
    redirect_uri: ALIPAY_REDIRECT_URI,
    state
  })
  return `https://openauth.alipay.com/oauth2/publicAppAuthorize.htm?${q.toString()}`
}

/**
 * 授权回跳拦截：授权完成后支付宝 302 到 redirect_uri?auth_code=…&state=…。
 * 只认 takeoneai.cn 源 + state 精确匹配（防 CSRF），不匹配一律返回 null 当没看见。
 */
export function extractAuthCodeFromUrl(url: string, expectedState: string): string | null {
  try {
    const u = new URL(url)
    if (u.origin !== 'https://takeoneai.cn') return null
    const code = u.searchParams.get('auth_code')
    const state = u.searchParams.get('state')
    if (!code || !state || state !== expectedState) return null
    return code
  } catch {
    return null
  }
}

// ── 云端响应（auth 云对象信封，各方法字段可选声明）──

export const cloudUserInfoSchema = z.object({
  _id: z.string(),
  nickname: z.string().max(80),
  avatar: z.string().max(2000).catch(''),
  email: z.string().max(200).catch(''),
  hasPassword: z.boolean().catch(false)
})
export type CloudUserInfo = z.infer<typeof cloudUserInfoSchema>

/** auth 云对象统一信封：只声明 TakeOne 关心的字段，多余字段 zod 默认剔除 */
export const cloudEnvelopeSchema = z.object({
  errCode: z.number(),
  errMsg: z.string().max(300).catch(''),
  token: z.string().optional(),
  tokenExpired: z.number().optional(),
  userInfo: cloudUserInfoSchema.optional(),
  newToken: z.string().optional(),
  uid: z.string().optional(),
  isValid: z.boolean().optional(),
  pendingDeletion: z.boolean().optional(),
  deleteAt: z.number().optional(),
  resumeTicket: z.string().optional(),
  email: z.string().max(200).optional(),
  expiresIn: z.number().optional(),
  /** alipayPollScan 中转回传的一次性授权码 */
  authCode: z.string().optional()
})
export type CloudEnvelope = z.infer<typeof cloudEnvelopeSchema>

/**
 * 云端响应 → 信封。null = 网关层就不对（HTML 错误页 / 结构完全不符），
 * 调用方按网络层失败处理走备用域；非 null 按 errCode 判业务结果。
 */
export function parseCloudEnvelope(raw: unknown): CloudEnvelope | null {
  const parsed = cloudEnvelopeSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

// ── 回环 API 契约（renderer 只认这些）──

/** 登录态（renderer 视角）：token 本体只在主进程，永不出回环 */
export const accountStateSchema = z.object({
  loggedIn: z.boolean(),
  uid: z.string().max(64).optional(),
  nickname: z.string().max(80).optional(),
  avatar: z.string().max(2000).optional(),
  email: z.string().max(200).optional(),
  hasPassword: z.boolean().optional(),
  /** token 过期毫秒时间戳；null = 不明（云端没给），仅用于展示「x 天后需重新登录」 */
  tokenExpiredAt: z.number().nullable().optional()
})
export type AccountState = z.infer<typeof accountStateSchema>

/** 扫码会话状态机：waiting 授权中 / done 已登录 / cancelled 用户关窗 / error 失败 / pending-deletion 恢复期账号 */
export const alipayPollStatusSchema = z.enum([
  'waiting',
  'done',
  'cancelled',
  'error',
  'pending-deletion'
])
export type AlipayPollStatus = z.infer<typeof alipayPollStatusSchema>

/**
 * /account/* 统一响应信封：errCode=0 成功 + payload 字段；非 0 = 业务失败（errMsg 人话直通）。
 * 请求体不合契约走 HTTP 400（fail() 人话格式），与业务失败（200 信封）分层。
 */
export const accountOpSchema = z.object({
  errCode: z.number(),
  errMsg: z.string().max(300).optional(),
  state: accountStateSchema.optional(),
  status: alipayPollStatusSchema.optional(),
  error: z.string().max(300).optional(),
  expiresIn: z.number().optional(),
  deleteAt: z.number().optional()
})
export type AccountOp = z.infer<typeof accountOpSchema>

/** 未登录兜底态（主进程/renderer 共用，别在两处各拼一份） */
export function loggedOutState(): AccountState {
  return { loggedIn: false, tokenExpiredAt: null }
}

// ── 头像约定：云端 randomAvatar() 发编号（'a01'..'a20'，lazyfilm 同源资源池），
// 支付宝侧拿到真头像时才是 https URL。编号在 TakeOne 走随包 resources/avatars 映射
// （回环 GET /account/avatar?code=a01 出图），URL 直接用。 ──

/** 头像编号形态（与云端 random-profile.js 的 randomAvatar 输出一致） */
export const AVATAR_CODE_PATTERN = /^a(?:0[1-9]|1[0-9]|20)$/

export function isAvatarCode(avatar: string | undefined): boolean {
  return !!avatar && AVATAR_CODE_PATTERN.test(avatar)
}

/** 登录成功（或 checkToken 续期后）由云端 userInfo 折叠成 renderer 视角 */
export function toAccountState(userInfo: CloudUserInfo, tokenExpired?: number): AccountState {
  return {
    loggedIn: true,
    uid: userInfo._id,
    nickname: userInfo.nickname,
    ...(userInfo.avatar ? { avatar: userInfo.avatar } : {}),
    ...(userInfo.email ? { email: userInfo.email } : {}),
    ...(userInfo.hasPassword ? { hasPassword: true } : {}),
    tokenExpiredAt: typeof tokenExpired === 'number' ? tokenExpired : null
  }
}
