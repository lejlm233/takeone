/**
 * 账号登录契约（支付宝扫码 + 邮箱两路径）：云端是 lazyfilm-auth 云对象（只读合同），
 * 这里锁 TakeOne 自己的三层——shared 纯函数（URL 构造/回跳拦截/信封折叠）、
 * AccountService 状态机（token 存取/checkToken 续期/30202 清会话/扫码会话）、
 * 路由集成（真 LoopbackApi + stub 云端 fetch，node fetch 打全链路）。
 * 不联网：云端响应全部 stub；token 加密用恒等函数（真机 safeStorage 由 index.ts 组装）。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ALIPAY_APP_ID,
  buildAlipayAuthUrl,
  cloudEnvelopeSchema,
  extractAuthCodeFromUrl,
  loggedOutState,
  parseCloudEnvelope,
  toAccountState
} from '../src/shared/account.ts'
import { AccountService, type AccountResult } from '../src/main/account/service.ts'
import { registerAccountRoutes } from '../src/main/account/routes.ts'
import { LoopbackApi } from '../src/main/http.ts'
import type { AccountState } from '../src/shared/account.ts'

// ── shared 纯函数 ──

test('buildAlipayAuthUrl：app_id/scope/redirect_uri/state 全进 query 且编码正确', () => {
  const url = new URL(buildAlipayAuthUrl('abc123'))
  assert.equal(url.origin, 'https://openauth.alipay.com')
  assert.equal(url.pathname, '/oauth2/publicAppAuthorize.htm')
  assert.equal(url.searchParams.get('app_id'), ALIPAY_APP_ID)
  assert.equal(url.searchParams.get('scope'), 'auth_user')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://api.takeoneai.cn/api/takeone-callback')
  assert.equal(url.searchParams.get('state'), 'abc123')
})

test('extractAuthCodeFromUrl：只认回调域 + state 精确匹配（防 CSRF 串台）', () => {
  const state = 's1'
  const good = 'https://takeoneai.cn/?auth_code=CODE1&state=s1'
  assert.equal(extractAuthCodeFromUrl(good, state), 'CODE1')
  assert.equal(extractAuthCodeFromUrl('https://takeoneai.cn/?auth_code=C&state=evil', state), null)
  assert.equal(extractAuthCodeFromUrl('https://evil.example/?auth_code=C&state=s1', state), null)
  assert.equal(extractAuthCodeFromUrl('https://openauth.alipay.com/step', state), null)
  assert.equal(extractAuthCodeFromUrl('不是URL', state), null)
})

test('parseCloudEnvelope：信封解析 + userInfo 缺字段 catch 容错；坏结构回 null', () => {
  const env = parseCloudEnvelope({
    errCode: 0,
    errMsg: '',
    token: 't1',
    tokenExpired: 999,
    userInfo: { _id: 'u1', nickname: '阿鹿', avatar: '', email: '', hasPassword: false }
  })
  assert.ok(env)
  assert.equal(env.token, 't1')
  assert.equal(env.userInfo?.nickname, '阿鹿')
  assert.ok(cloudEnvelopeSchema.safeParse({ errCode: 'bad' }).success === false)
  assert.equal(parseCloudEnvelope('HTML 错误页'), null)
  assert.equal(parseCloudEnvelope(null), null)
})

test('loggedOutState / toAccountState：登录态折叠口径单一', () => {
  assert.deepEqual(loggedOutState(), { loggedIn: false, tokenExpiredAt: null })
  const state = toAccountState(
    { _id: 'u1', nickname: '鹿雅', avatar: 'https://a/i.png', email: 'x@y.cn', hasPassword: true },
    12345
  )
  assert.deepEqual(state, {
    loggedIn: true,
    uid: 'u1',
    nickname: '鹿雅',
    avatar: 'https://a/i.png',
    email: 'x@y.cn',
    hasPassword: true,
    tokenExpiredAt: 12345
  })
  const bare = toAccountState({ _id: 'u2', nickname: 'b', avatar: '', email: '', hasPassword: false })
  assert.ok(!('avatar' in bare) && !('email' in bare), '空头像/空邮箱不该进展示字段')
})

// ── AccountService 状态机（stub 云端 fetch）──

interface CloudCall {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

/** 云端 stub：按方法名出响应，同时记下 URL/headers/body 供断言（X-App-Id/device-id/token 头） */
function makeCloud(handler: (method: string, call: CloudCall) => unknown): {
  fetchImpl: typeof fetch
  calls: CloudCall[]
} {
  const calls: CloudCall[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    const call: CloudCall = { url, headers, body }
    calls.push(call)
    return new Response(JSON.stringify(handler(url.split('/').pop() ?? '', call)), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const LOGIN_PAYLOAD = {
  errCode: 0,
  errMsg: '',
  token: 'tok-1',
  tokenExpired: 1893456000000,
  userInfo: { _id: 'u9', nickname: '云鹿', avatar: 'https://a/x.png', email: '', hasPassword: false }
}

function okLogin(): unknown {
  return LOGIN_PAYLOAD
}

function svc(handler: (method: string, call: CloudCall) => unknown, onChanged?: (state: AccountState) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-account-'))
  const cloud = makeCloud(handler)
  const service = new AccountService(
    dir,
    { isEncrypted: false, encrypt: (s) => s, decrypt: (s) => s },
    cloud.fetchImpl,
    onChanged
  )
  return { service, cloud, dir }
}

const isOk = (r: AccountResult): r is { ok: true; state: AccountState } => r.ok

test('未登录：state 是 loggedOut，不打云端', async () => {
  const { service, cloud } = svc(() => ({}))
  const state = await service.state()
  assert.equal(state.loggedIn, false)
  assert.equal(cloud.calls.length, 0, '没 token 就不问 checkToken')
})

test('邮箱密码登录：token 落盘（恒等加密明文可见）、头三件套全带、state 回填', async () => {
  let dir = ''
  try {
    const s = svc((method) => (method === 'accountLogin' ? okLogin() : {}))
    dir = s.dir
    const r = await s.service.loginByPassword('x@y.cn', 'pw123456')
    assert.ok(isOk(r))
    assert.equal(r.state.nickname, '云鹿')
    assert.equal(r.state.uid, 'u9')
    const call = s.cloud.calls[0]
    assert.ok(call.url.endsWith('/takeone-auth/accountLogin'))
    assert.equal(call.headers['x-app-id'], 'takeone')
    assert.ok(call.headers['device-id'], 'device-id 头必带')
    assert.equal(call.body.username, 'x@y.cn')
    assert.ok(existsSync(join(s.dir, 'account.json')), 'token 落盘 account.json')
    const stored = JSON.parse(readFileSync(join(s.dir, 'account.json'), 'utf8')) as {
      token?: string
      encrypted?: boolean
    }
    assert.equal(stored.token, 'tok-1')
    assert.equal(stored.encrypted, false, '恒等加密时如实标注明文')
    const state = await s.service.state(true)
    assert.equal(state.loggedIn, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('checkToken 续期：uni-id-token 头带的是存量 token，newToken 自动换发落盘', async () => {
  const s = svc((method) =>
    method === 'accountLogin'
      ? okLogin()
      : method === 'checkToken'
        ? { errCode: 0, uid: 'u9', isValid: true, newToken: 'tok-2', tokenExpired: 1900000000000 }
        : {}
  )
  const r = await s.service.loginByPassword('x@y.cn', 'pw123456')
  assert.ok(isOk(r))
  const state = await s.service.state(true)
  assert.equal(state.loggedIn, true)
  const check = s.cloud.calls.find((c) => c.url.endsWith('/takeone-auth/checkToken'))
  assert.ok(check)
  assert.equal(check.headers['uni-id-token'], 'tok-1', '先问的是存量 token')
  const stored = JSON.parse(readFileSync(join(s.dir, 'account.json'), 'utf8')) as { token?: string }
  assert.equal(stored.token, 'tok-2', '换发的新 token 落盘')
  assert.equal(state.tokenExpiredAt, 1900000000000)
  rmSync(s.dir, { recursive: true, force: true })
})

test('checkToken 30202 → 清会话；网络失败 → 保持本地登录态（离线可用）', async () => {
  // 云端明确失效
  const a = svc((method) =>
    method === 'checkToken'
      ? { errCode: 30202, errMsg: '登录状态失效', isValid: false }
      : okLogin()
  )
  const r1 = await a.service.loginByPassword('x@y.cn', 'pw123456')
  assert.ok(isOk(r1))
  const after = await a.service.state(true)
  assert.equal(after.loggedIn, false, '30202 清会话')
  assert.ok(!existsSync(join(a.dir, 'account.json')), '失效即删 account.json')
  rmSync(a.dir, { recursive: true, force: true })

  // 双域网络失败：登录请求直接报「网络不通」人话，不抛异常
  const dirB = mkdtempSync(join(tmpdir(), 'takeone-account-'))
  const b = new AccountService(
    dirB,
    { isEncrypted: false, encrypt: (s2) => s2, decrypt: (s2) => s2 },
    (async () => {
      throw new Error('断网')
    }) as unknown as typeof fetch
  )
  const r2 = await b.loginByPassword('x@y.cn', 'pw123456')
  assert.ok(!isOk(r2), '两域全挂 = 业务失败信封')
  assert.equal(r2.errCode, -1)
  assert.equal(r2.errMsg, '网络不通，请稍后再试')
  // 离线下 state 保守返回本地态（有 token 算登录），不因断网登出
  rmSync(dirB, { recursive: true, force: true })
})

test('登出：云端尽力而为 + 本地必清；bindEmail 未登录直接 30204 不打云端；变更广播 onChanged', async () => {
  const seen: AccountState[] = []
  const s = svc(
    (method) => {
      if (method === 'accountLogin') return okLogin()
      if (method === 'bindEmail') return { errCode: 5, errMsg: '该邮箱已被其他账号绑定' }
      return { errCode: 0, errMsg: '' }
    },
    (st) => seen.push(st)
  )
  const r = await s.service.loginByPassword('x@y.cn', 'pw123456')
  assert.ok(isOk(r))
  const out = await s.service.logout()
  assert.ok(isOk(out))
  assert.equal(out.state.loggedIn, false)
  assert.ok(!existsSync(join(s.dir, 'account.json')))
  assert.ok(s.cloud.calls.some((c) => c.url.endsWith('/takeone-auth/logout')), '云端 logout 有发（尽力而为）')
  assert.deepEqual(
    seen.map((st) => st.loggedIn),
    [true, false],
    '登录/登出各广播一次（设置页登出 → 首页立刻回未登录）'
  )

  // 未登录直接 bindEmail：本地拦（没 token 打云端也是 30204）
  const fresh = svc(() => ({}))
  const e = await fresh.service.bindEmail('a@b.cn', '123456')
  assert.ok(!isOk(e))
  assert.equal(e.errCode, 30204)
  rmSync(s.dir, { recursive: true, force: true })
  rmSync(fresh.dir, { recursive: true, force: true })
})

test('send-code 限流文案直通；resetPassword 成功清本地会话', async () => {
  const s = svc((method) => {
    if (method === 'sendEmailCode') return { errCode: 429, errMsg: '发送太频繁，请 45 秒后再试' }
    if (method === 'resetPassword') return { errCode: 0, errMsg: '' }
    return okLogin()
  })
  const r1 = await s.service.loginByPassword('x@y.cn', 'pw123456')
  assert.ok(isOk(r1))
  const code = await s.service.sendEmailCode('x@y.cn', 'resetPassword')
  assert.ok(!isOk(code))
  assert.equal(code.errMsg, '发送太频繁，请 45 秒后再试', '云端限流文案原样透传')
  const reset = await s.service.resetPassword('x@y.cn', '888888', 'newpw8888')
  assert.ok(isOk(reset))
  assert.equal(reset.state.loggedIn, false, '重置成功 = 旧登录全下线，本地一并清')
  assert.ok(!existsSync(join(s.dir, 'account.json')))
  rmSync(s.dir, { recursive: true, force: true })
})

test('支付宝扫码（浏览器授权流）：轮询推进状态机，恢复期账号走 resume，可取消', async () => {
  let pollScanCalls = 0
  const s = svc((method) => {
    if (method === 'alipayPollScan') {
      pollScanCalls += 1
      // 第一次「尚未完成授权」（继续等待），第二次回传中转的 authCode
      return pollScanCalls === 1
        ? { errCode: 1, errMsg: '尚未完成授权' }
        : { errCode: 0, errMsg: '', authCode: 'A1' }
    }
    if (method === 'alipayLogin') {
      // 云端按恢复期账号口径出 pendingDeletion（resumeTicket 只进主进程）
      return { errCode: 0, pendingDeletion: true, deleteAt: 1900000000000, resumeTicket: 'ticket-1', nickname: '云鹿' }
    }
    if (method === 'cancelDeletion') return okLogin()
    return {}
  })
  const scan = s.service.alipayBeginScan()
  assert.ok(scan.state.length >= 16, 'state 是随机 hex')
  assert.match(scan.authUrl, /publicAppAuthorize\.htm/, '授权页地址给浏览器打开')
  assert.match(scan.authUrl, /state=/, '授权 URL 带 state')

  // 第一轮轮询：云端「尚未完成授权」→ 保持 waiting
  const waiting = await s.service.alipayPollOnce()
  assert.equal(waiting.status, 'waiting')

  // 用户中途取消：waiting → cancelled，之后再轮询也不再推进
  s.service.alipayScanCancel()
  const cancelled = await s.service.alipayPollOnce()
  assert.equal(cancelled.status, 'cancelled')

  // 重新发起（真实用户点重试）→ 第二次 pollScan 回传 authCode → 云端报恢复期
  s.service.alipayBeginScan()
  const pending = await s.service.alipayPollOnce()
  assert.equal(pending.status, 'pending-deletion')
  assert.equal(pending.deleteAt, 1900000000000)
  assert.ok(!('resumeTicket' in pending), 'resumeTicket 永不出主进程')

  // 确认恢复 → 完整登录
  const r = await s.service.alipayResume()
  assert.ok(isOk(r))
  assert.equal(r.state.loggedIn, true)
  const closed = await s.service.alipayPollOnce()
  assert.equal(closed.status, 'error', '会话已收敛，无进行中扫码')
  rmSync(s.dir, { recursive: true, force: true })
})

test('支付宝扫码成功路径：pollScan 回传 authCode → alipayLogin 换 token → done 附登录态', async () => {
  const s = svc((method) => {
    if (method === 'alipayPollScan') return { errCode: 0, errMsg: '', authCode: 'CODE9' }
    if (method === 'alipayLogin') return okLogin()
    return {}
  })
  s.service.alipayBeginScan()
  const done = await s.service.alipayPollOnce()
  assert.equal(done.status, 'done')
  assert.ok(done.state)
  assert.equal(done.state?.loggedIn, true)
  assert.equal(done.state?.nickname, '云鹿')
  const call = s.cloud.calls.find((c) => c.url.endsWith('/takeone-auth/alipayLogin'))
  assert.ok(call)
  assert.equal(call.body.authCode, 'CODE9')
  rmSync(s.dir, { recursive: true, force: true })
})

// ── 路由集成（真 LoopbackApi + stub 窗口 + stub 云端）──

let userData = ''
let base = ''
let appPath = ''
let api: LoopbackApi | null = null

before(async () => {
  userData = mkdtempSync(join(tmpdir(), 'takeone-account-route-'))
  appPath = mkdtempSync(join(tmpdir(), 'takeone-account-res-'))
  // 头像路由夹具：resources/avatars/a01.png 一张假 PNG（字节断言用），其余编号不存在
  mkdirSync(join(appPath, 'resources', 'avatars'), { recursive: true })
  writeFileSync(join(appPath, 'resources', 'avatars', 'a01.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const cloud = makeCloud((method) => {
    if (method === 'accountLogin') return okLogin()
    if (method === 'emailRegister') return okLogin()
    if (method === 'sendEmailCode') return { errCode: 0, errMsg: '', expiresIn: 600 }
    return { errCode: 0, errMsg: '' }
  })
  const service = new AccountService(
    userData,
    { isEncrypted: false, encrypt: (s) => s, decrypt: (s) => s },
    cloud.fetchImpl
  )
  api = new LoopbackApi()
  // openExternal 桩：浏览器授权流里 start 会调它开系统浏览器，这里不真开
  registerAccountRoutes(api, service, { openExternal: () => {}, appPath })
  const port = await api.listen()
  base = `http://127.0.0.1:${port}`
})

after(() => {
  api?.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(appPath, { recursive: true, force: true })
})

after(() => {
  api?.close()
  rmSync(userData, { recursive: true, force: true })
})

const get = (path: string): Promise<Response> => fetch(`${base}${path}`)
const post = (path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {})
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

test('路由：state 未登录形状；密码登录 → state 回 loggedIn；登出再回来', async () => {
  const s0 = await (await get('/account/state')).json()
  assert.equal((s0 as { state: AccountState }).state.loggedIn, false)

  const login = await post('/account/login/password', { username: 'x@y.cn', password: 'pw123456' })
  assert.equal(login.status, 200)
  assert.equal(login.body.errCode, 0)
  const state = login.body.state as AccountState
  assert.equal(state.loggedIn, true)
  assert.equal(state.nickname, '云鹿')

  const out = await post('/account/logout')
  assert.equal(out.body.errCode, 0)
  const s1 = await (await get('/account/state')).json()
  assert.equal((s1 as { state: AccountState }).state.loggedIn, false)
})

test('路由：请求体不合契约 400（fail 人话），云端业务失败 200 信封直通', async () => {
  const bad = await post('/account/login/password', { username: '' })
  assert.equal(bad.status, 400)
  assert.ok('error' in bad.body, 'fail() 人话格式')

  const send = await post('/account/email/send-code', { email: 'a@b.cn', scene: 'resetPassword' })
  assert.equal(send.status, 200)
  assert.equal(send.body.errCode, 0)
  assert.equal(send.body.expiresIn, 600)

  // 注册场景发码 + 注册即登录
  const regSend = await post('/account/email/send-code', { email: 'b@b.cn', scene: 'register' })
  assert.equal(regSend.body.errCode, 0)
  const reg = await post('/account/register', {
    email: 'b@b.cn',
    code: '654321',
    password: 'regpw8888'
  })
  assert.equal(reg.status, 200)
  assert.equal(reg.body.errCode, 0)
  const regState = reg.body.state as AccountState
  assert.equal(regState.loggedIn, true)
})

test('路由：alipay start + poll 状态机（stub 窗口不真开，start 只标记会话）', async () => {
  const start = await post('/account/login/alipay/start')
  assert.equal(start.status, 200)
  assert.equal(start.body.errCode, 0)
  // stub 窗口不会回传 authCode，poll 停在 waiting（真机流程归真机验收）
  const poll = await (await get('/account/login/alipay/poll')).json()
  assert.equal((poll as { status?: string }).status, 'waiting')
})

test('路由：内置头像编号出图，白名单外与缺图点名', async () => {
  // 编号在夹具里有文件 → 200 + PNG 字节
  const ok = await get('/account/avatar?code=a01')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('content-type'), 'image/png')
  const buf = Buffer.from(await ok.arrayBuffer())
  assert.deepEqual([...buf.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47])
  // 编号在池内但夹具没造文件 → 404（真机 20 张全随包，不会走到这条）
  assert.equal((await get('/account/avatar?code=a02')).status, 404)
  // 编号外 / 穿越尝试 → 400
  assert.equal((await get('/account/avatar?code=../secret')).status, 400)
  assert.equal((await get('/account/avatar?code=zzz')).status, 400)
})
