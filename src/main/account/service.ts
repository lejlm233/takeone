/**
 * 账号服务（主进程）：登录态保管 + 云端 auth 代调（lazyfilm-auth 云对象，双域回落）。
 * token 只住主进程（<userData>/account.json，safeStorage 加密优先），
 * 回环 API 只回 AccountState——token 与密码永不出境。
 *
 * 状态口径：checkToken 网络失败不清会话（离线可用，lazyfilm 同款）；
 * 只有云端明确 30202/30204 才清。业务 errCode 一律直通给 renderer（errMsg 人话）。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  ACCOUNT_ERR_NOT_LOGGED_IN,
  ACCOUNT_ERR_TOKEN_INVALID,
  AUTH_CLOUD_ENDPOINTS,
  CLOUD_APP_ID,
  buildAlipayAuthUrl,
  loggedOutState,
  parseCloudEnvelope,
  toAccountState,
  type AccountState,
  type AlipayPollStatus,
  type CloudEnvelope,
  type CloudUserInfo
} from '../../shared/account.ts'
import { readOrCreateDeviceId } from '../device-id.ts'

const FETCH_TIMEOUT_MS = 10_000
/** state() 结果缓存：登录态不必每次进页面都打云端 checkToken */
const STATE_TTL_MS = 5 * 60_000
const STORE_FILE = 'account.json'

/** 加密依赖：真机由 index.ts 用 Electron safeStorage 组装；测试注入恒等函数 */
export interface TokenCrypto {
  /** true = encrypt 产出的是密文（写入存储文件做诊断标注） */
  readonly isEncrypted: boolean
  encrypt(plain: string): string
  decrypt(stored: string): string
}

/** fetch 注入点：测试 stub 云端响应用 */
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export type AccountResult =
  | { ok: true; state: AccountState; expiresIn?: number }
  | { ok: false; errCode: number; errMsg: string }

/** 支付宝扫码会话：一次 start 到 done/cancelled/error/pending-deletion 之间 */
interface AlipayScan {
  state: string
  status: AlipayPollStatus
  error?: string
  deleteAt?: number
  resumeTicket?: string
}

/** 持久化会话（account.json 的形状；decrypt 后的内存态复用同一结构） */
interface StoredSession {
  version: 1
  encrypted: boolean
  token: string
  tokenExpired: number | null
  userInfo: CloudUserInfo
}

export class AccountService {
  private readonly deviceId: string
  private session: StoredSession | null = null
  private stateCache: { state: AccountState; at: number } | null = null
  private scan: AlipayScan | null = null

  constructor(
    private readonly userDataDir: string,
    private readonly crypto: TokenCrypto,
    private readonly fetchImpl: FetchLike = globalThis.fetch,
    /** 登录态一变就广播（index.ts 注入：遍历窗口发 'account:changed'）——
     * 设置页登出后主页要立刻回到未登录，两页 state 不能各自为政 */
    private readonly onChanged?: (state: AccountState) => void
  ) {
    this.deviceId = readOrCreateDeviceId(userDataDir)
    this.session = this.loadSession()
  }

  // ── 登录态 ──

  /**
   * 云端请求头三件套（X-App-Id / device-id / uni-id-token）：给主进程内其他
   * 需登录云端调用的服务用（热力图同步等）。未登录返回 null。
   * token 仍不出主进程——只往自己的 cloudPost / usage.postSync 请求头里放。
   */
  authHeaders(): Record<string, string> | null {
    if (!this.session) return null
    return {
      'X-App-Id': CLOUD_APP_ID,
      'device-id': this.deviceId,
      'uni-id-token': this.session.token
    }
  }

  /** 当前登录态。force = 绕过缓存；有 token 就问云端 checkToken（顺带临近过期换发） */
  async state(force = false): Promise<AccountState> {
    if (!this.session) return loggedOutState()
    if (!force && this.stateCache && Date.now() - this.stateCache.at < STATE_TTL_MS) {
      return this.stateCache.state
    }
    const env = await this.cloudPost('checkToken', {}, this.session.token)
    if (!env) {
      // 双域都网络失败：离线，保持本地登录态（不清会话），缓存免得每页都撞超时
      const state = this.toState(this.session)
      this.stateCache = { state, at: Date.now() }
      return state
    }
    if (env.errCode !== 0) {
      // 明确失效（30202/30204）→ 清会话；其它业务码保守不清（云端抖动不登出用户）
      if (env.errCode === ACCOUNT_ERR_TOKEN_INVALID || env.errCode === ACCOUNT_ERR_NOT_LOGGED_IN) {
        this.clearSession()
        return loggedOutState()
      }
      const state = this.toState(this.session)
      this.stateCache = { state, at: Date.now() }
      return state
    }
    if (env.newToken && env.tokenExpired) {
      this.session = { ...this.session, token: env.newToken, tokenExpired: env.tokenExpired }
      this.saveSession(this.session)
    }
    const state = this.toState(this.session)
    this.stateCache = { state, at: Date.now() }
    return state
  }

  /** 邮箱（或用户名）+ 密码登录：云端 accountLogin，成功即存 token */
  async loginByPassword(username: string, password: string): Promise<AccountResult> {
    const env = await this.cloudPost('accountLogin', {
      username,
      password,
      deviceName: 'TakeOne Desktop'
    })
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0 || !env.token || !env.userInfo) {
      return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '登录失败' }
    }
    const session: StoredSession = {
      version: 1,
      encrypted: this.crypto.isEncrypted,
      token: env.token,
      tokenExpired: env.tokenExpired ?? null,
      userInfo: env.userInfo
    }
    this.saveSession(session)
    return { ok: true, state: this.toState(session) }
  }

  /** 登出：云端尽力而为（失败也照样清本地——真正登出靠客户端丢弃 token） */
  async logout(): Promise<AccountResult> {
    const token = this.session?.token
    this.clearSession()
    if (token) await this.cloudPost('logout', {}, token)
    return { ok: true, state: loggedOutState() }
  }

  /** 邮箱验证码注册（TakeOne 云端专属；注册即登录，云端直接签发 token） */
  async registerByEmail(email: string, code: string, password: string): Promise<AccountResult> {
    const env = await this.cloudPost('emailRegister', {
      email,
      code,
      password,
      deviceName: 'TakeOne Desktop'
    })
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0 || !env.token || !env.userInfo) {
      return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '注册失败' }
    }
    const session: StoredSession = {
      version: 1,
      encrypted: this.crypto.isEncrypted,
      token: env.token,
      tokenExpired: env.tokenExpired ?? null,
      userInfo: env.userInfo
    }
    this.saveSession(session)
    return { ok: true, state: this.toState(session) }
  }

  // ── 邮箱验证码族（云端透传：限流文案 / 防枚举行为全部单源在云端）──

  async sendEmailCode(
    email: string,
    scene: 'register' | 'bindEmail' | 'resetPassword'
  ): Promise<AccountResult> {
    const env = await this.cloudPost('sendEmailCode', { email, scene }, this.session?.token)
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0) return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '发送失败' }
    return {
      ok: true,
      state: this.session ? this.toState(this.session) : loggedOutState(),
      // 云端给的是码有效期（600s），UI 倒计时自己定节奏，这里只透传展示
      ...(typeof env.expiresIn === 'number' ? { expiresIn: env.expiresIn } : {})
    }
  }

  async bindEmail(email: string, code: string): Promise<AccountResult> {
    // 需登录的方法本地先拦（无 token 打云端也只会拿 30204，省一次 RTT）
    if (!this.session) {
      return { ok: false, errCode: ACCOUNT_ERR_NOT_LOGGED_IN, errMsg: '登录状态失效，请重新登录' }
    }
    const env = await this.cloudPost('bindEmail', { email, code }, this.session?.token)
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0) return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '绑定失败' }
    if (this.session) {
      // 云端成功必回 email；本地 userInfo 同步，state 展示立即生效
      this.session = { ...this.session, userInfo: { ...this.session.userInfo, email } }
      this.saveSession(this.session)
      return { ok: true, state: this.toState(this.session) }
    }
    return { ok: false, errCode: ACCOUNT_ERR_NOT_LOGGED_IN, errMsg: '登录状态失效，请重新登录' }
  }

  async setPassword(password: string, oldPassword?: string): Promise<AccountResult> {
    // 同 bindEmail：需登录的方法本地先拦
    if (!this.session) {
      return { ok: false, errCode: ACCOUNT_ERR_NOT_LOGGED_IN, errMsg: '登录状态失效，请重新登录' }
    }
    const env = await this.cloudPost(
      'setPassword',
      oldPassword ? { password, oldPassword } : { password },
      this.session?.token
    )
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0) return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '设置失败' }
    if (this.session) {
      this.session = { ...this.session, userInfo: { ...this.session.userInfo, hasPassword: true } }
      this.saveSession(this.session)
      return { ok: true, state: this.toState(this.session) }
    }
    return { ok: false, errCode: ACCOUNT_ERR_NOT_LOGGED_IN, errMsg: '登录状态失效，请重新登录' }
  }

  /** 忘记密码重置（免登录）。云端成功会清 token[]，本地会话一并清掉重新登录 */
  async resetPassword(email: string, code: string, password: string): Promise<AccountResult> {
    const env = await this.cloudPost('resetPassword', { email, code, password })
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0) return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '重置失败' }
    this.clearSession()
    return { ok: true, state: loggedOutState() }
  }

  // ── 支付宝扫码（浏览器授权流）：点登录 → 系统浏览器打开官方授权页 → 手机扫码确认 →
  // 支付宝 GET 回调 takeone-auth-callback 落库 authCode → 这里轮询取走换 token → done ──

  /** 生成 state 进入 waiting，返回授权页地址（调用方用系统浏览器打开） */
  alipayBeginScan(): { state: string; authUrl: string } {
    const state = randomBytes(16).toString('hex')
    this.scan = { state, status: 'waiting' }
    this.stateCache = null
    return { state, authUrl: buildAlipayAuthUrl(state) }
  }

  /** 用户在弹窗里点了「取消等待」：只有 waiting 才改成 cancelled（终态不覆盖） */
  alipayScanCancel(): void {
    if (this.scan && this.scan.status === 'waiting') this.scan = { ...this.scan, status: 'cancelled' }
  }

  /**
   * 轮询一次并推进状态机：问云端 alipayPollScan（回调云函数落库的一次性 authCode），
   * 拿到就换 token。errCode 1（尚未完成授权）/ 网络抖动都保持 waiting，下一轮再问。
   */
  private async alipayPollAdvance(): Promise<void> {
    const scan = this.scan
    if (!scan || scan.status !== 'waiting') return
    const env = await this.cloudPost('alipayPollScan', { state: scan.state })
    if (!env || env.errCode !== 0 || !env.authCode) return
    await this.alipayHandleAuthCode(env.authCode)
  }

  /** authCode → 云端 alipayLogin → 存 token / 恢复期挂起 / 报错收敛 */
  private async alipayHandleAuthCode(code: string): Promise<void> {
    const scan = this.scan
    if (!scan || scan.status !== 'waiting') return
    const env = await this.cloudPost('alipayLogin', {
      authCode: code,
      deviceName: 'TakeOne Desktop'
    })
    if (!env) {
      this.scan = { ...scan, status: 'error', error: '网络不通，请稍后再试' }
      return
    }
    if (env.pendingDeletion === true) {
      this.scan = {
        ...scan,
        status: 'pending-deletion',
        deleteAt: env.deleteAt,
        resumeTicket: env.resumeTicket
      }
      return
    }
    if (env.errCode !== 0 || !env.token || !env.userInfo) {
      this.scan = { ...scan, status: 'error', error: env.errMsg || '支付宝登录失败' }
      return
    }
    const session: StoredSession = {
      version: 1,
      encrypted: this.crypto.isEncrypted,
      token: env.token,
      tokenExpired: env.tokenExpired ?? null,
      userInfo: env.userInfo
    }
    this.saveSession(session)
    this.stateCache = { state: this.toState(session), at: Date.now() }
    this.scan = { ...scan, status: 'done' }
  }

  /** renderer 轮询入口：先推进一次（问云端中转）再回报状态；done 附登录态并收敛会话 */
  async alipayPollOnce(): Promise<{
    errCode: number
    errMsg?: string
    status?: AlipayPollStatus
    state?: AccountState
    error?: string
    deleteAt?: number
  }> {
    await this.alipayPollAdvance()
    const scan = this.scan
    if (!scan) return { errCode: 0, status: 'error', error: '没有进行中的扫码会话' }
    if (scan.status === 'done' && this.session) {
      const payload = { errCode: 0, status: scan.status, state: this.toState(this.session) }
      this.scan = null // 会话收敛，轮询侧取走结果后结束
      return payload
    }
    return {
      errCode: 0,
      status: scan.status,
      ...(scan.error ? { error: scan.error } : {}),
      ...(scan.deleteAt ? { deleteAt: scan.deleteAt } : {})
    }
  }

  /** 恢复期账号确认恢复：resumeTicket 只在主进程内存里，renderer 只发意图 */
  async alipayResume(): Promise<AccountResult> {
    const ticket = this.scan?.resumeTicket
    if (!ticket) return { ok: false, errCode: 1, errMsg: '没有待恢复的账号' }
    const env = await this.cloudPost('cancelDeletion', { ticket })
    if (!env) return { ok: false, errCode: -1, errMsg: '网络不通，请稍后再试' }
    if (env.errCode !== 0 || !env.token || !env.userInfo) {
      return { ok: false, errCode: env.errCode, errMsg: env.errMsg || '恢复失败，请重新登录' }
    }
    const session: StoredSession = {
      version: 1,
      encrypted: this.crypto.isEncrypted,
      token: env.token,
      tokenExpired: env.tokenExpired ?? null,
      userInfo: env.userInfo
    }
    this.saveSession(session)
    this.scan = null
    return { ok: true, state: this.toState(session) }
  }

  // ── 内部 ──

  private toState(session: StoredSession): AccountState {
    return toAccountState(session.userInfo, session.tokenExpired ?? undefined)
  }

  private storePath(): string {
    return join(this.userDataDir, STORE_FILE)
  }

  private loadSession(): StoredSession | null {
    const file = this.storePath()
    if (!existsSync(file)) return null
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as {
        version?: number
        encrypted?: boolean
        token?: string
        tokenExpired?: number | null
        userInfo?: CloudUserInfo
      }
      if (!raw.token || !raw.userInfo) return null
      return {
        version: 1,
        encrypted: raw.encrypted === true,
        token: this.crypto.decrypt(raw.token),
        tokenExpired: raw.tokenExpired ?? null,
        userInfo: raw.userInfo
      }
    } catch {
      // 存储损坏视作未登录（下次登录重写），不抛——账号位不能把页面带崩
      return null
    }
  }

  private saveSession(session: StoredSession): void {
    this.session = session
    try {
      mkdirSync(this.userDataDir, { recursive: true })
      writeFileSync(
        this.storePath(),
        `${JSON.stringify({ ...session, token: this.crypto.encrypt(session.token) }, null, 2)}\n`,
        'utf8'
      )
    } catch (e) {
      // 落盘失败只影响下次启动的免登录，本次内存态照常工作
      console.error('account: save session failed:', e instanceof Error ? e.message : e)
    }
    this.onChanged?.(this.toState(session))
  }

  private clearSession(): void {
    this.session = null
    this.stateCache = null
    try {
      rmSync(this.storePath(), { force: true })
    } catch {
      // 删不掉也无所谓：内存态已清，下次启动按损坏存储处理
    }
    this.onChanged?.(loggedOutState())
  }

  /**
   * 云端 auth 调用：双域回落只对网络层失败（超时/非 2xx/非 JSON）生效，
   * 拿到业务信封（含 errCode!=0）直接返回——与 PromoService 同一套口径。
   */
  private async cloudPost(
    method: string,
    body: Record<string, unknown>,
    token?: string
  ): Promise<CloudEnvelope | null> {
    for (const base of AUTH_CLOUD_ENDPOINTS) {
      try {
        const res = await this.fetchImpl(`${base}/${method}`, {
          method: 'POST',
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            'device-id': this.deviceId,
            'X-App-Id': CLOUD_APP_ID,
            ...(token ? { 'uni-id-token': token } : {})
          },
          body: JSON.stringify(body)
        })
        if (!res.ok) continue
        const parsed = parseCloudEnvelope(await res.json().catch(() => null))
        if (!parsed) continue
        return parsed
      } catch {
        continue
      }
    }
    return null
  }
}
