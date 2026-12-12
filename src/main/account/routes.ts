/**
 * 账号路由（回环 HTTP）：renderer / MCP / CLI 同一入口（全局不变量 5），不新开 ipcMain。
 * 分层：请求体不合契约 → 400 fail()（人话逐字段）；云端业务失败 → 200 + {errCode, errMsg}
 * 信封直通（errMsg 已是云端人话文案，renderer 只负责展示）。
 * token 与密码只进主进程；响应里永远只有 AccountState 与扫码状态机，凭证不出境。
 * 支付宝扫码 = 浏览器授权流：start 用 openExternal 开系统浏览器（官方授权页），
 * renderer 轮询 poll（主进程代问云端中转），用户手机确认后自动收敛成登录态。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { fail, readJsonBody, writeJson, type LoopbackApi } from '../http.ts'
import { accountOpSchema, isAvatarCode } from '../../shared/account.ts'
import type { AccountResult, AccountService } from './service.ts'

const loginBodySchema = z.object({
  username: z.string().min(1).max(120),
  password: z.string().min(1).max(128)
})

const sendCodeBodySchema = z.object({
  email: z.string().min(3).max(200),
  scene: z.enum(['register', 'bindEmail', 'resetPassword'])
})

const registerBodySchema = z.object({
  email: z.string().min(3).max(200),
  code: z.string().min(4).max(8),
  password: z.string().min(8).max(64)
})

const bindEmailBodySchema = z.object({
  email: z.string().min(3).max(200),
  code: z.string().min(4).max(8)
})

const setPasswordBodySchema = z.object({
  password: z.string().min(8).max(64),
  oldPassword: z.string().max(64).optional()
})

const resetPasswordBodySchema = z.object({
  email: z.string().min(3).max(200),
  code: z.string().min(4).max(8),
  password: z.string().min(8).max(64)
})

/** AccountResult → 统一信封（errCode 0 附 state（与可选 expiresIn）；业务失败直通 errCode/errMsg） */
function opOf(result: AccountResult): unknown {
  return result.ok
    ? {
        errCode: 0,
        errMsg: '',
        state: result.state,
        ...(result.expiresIn ? { expiresIn: result.expiresIn } : {})
      }
    : { errCode: result.errCode, errMsg: result.errMsg }
}

export function registerAccountRoutes(
  api: LoopbackApi,
  service: AccountService,
  deps: {
    /** 系统浏览器打开授权页（index.ts 注入 shell.openExternal；测试注入空函数） */
    openExternal: (url: string) => void
    /** 随包资源根（resources/ 的父目录），头像映射用；测试指到临时目录 */
    appPath: string
  }
): void {
  const { openExternal, appPath } = deps

  /**
   * 内置头像（resources/avatars/a01..a20.png，与 lazyfilm 同源资源池）：
   * 云端 randomAvatar() 发编号，renderer 拿不到文件系统路径，统一走这里出图。
   * code 白名单（编号正则）挡穿越，编号外的头像值不会进这条路由。
   */
  api.register('GET', '/account/avatar', (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const code = q.get('code') ?? ''
      if (!isAvatarCode(code)) {
        writeJson(res, 400, { error: '头像编号不合法' })
        return
      }
      const file = join(appPath, 'resources', 'avatars', `${code}.png`)
      if (!existsSync(file)) {
        writeJson(res, 404, { error: '没有这张内置头像' })
        return
      }
      const buf = readFileSync(file)
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': buf.length,
        // 头像编号池是静态内置资源，缓存到盘不伤任何更新语义
        'cache-control': 'public, max-age=86400'
      })
      res.end(buf)
    } catch (e) {
      fail(res, e)
    }
  })

  /** 登录态（?refresh=1 绕过缓存强问一次云端 checkToken，登出/换号后用它） */
  api.register('GET', '/account/state', async (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const state = await service.state(q.get('refresh') === '1')
      writeJson(res, 200, { errCode: 0, errMsg: '', state })
    } catch (e) {
      fail(res, e)
    }
  })

  /** 邮箱（或用户名）+ 密码登录 */
  api.register('POST', '/account/login/password', async (req, res) => {
    try {
      const body = loginBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, opOf(await service.loginByPassword(body.username, body.password)))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 邮箱验证码注册（注册即登录） */
  api.register('POST', '/account/register', async (req, res) => {
    try {
      const body = registerBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, opOf(await service.registerByEmail(body.email, body.code, body.password)))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 支付宝扫码：生成 state + 系统浏览器打开官方授权页（不弹应用内新窗口） */
  api.register('POST', '/account/login/alipay/start', async (_req, res) => {
    try {
      const { authUrl } = service.alipayBeginScan()
      openExternal(authUrl)
      writeJson(res, 200, { errCode: 0, errMsg: '' })
    } catch (e) {
      fail(res, e)
    }
  })

  /** 支付宝扫码：轮询并推进状态机（renderer 1.5s 一次；done 附登录态，pending-deletion 附注销截止时间） */
  api.register('GET', '/account/login/alipay/poll', async (_req, res) => {
    try {
      const poll = await service.alipayPollOnce()
      const parsed = accountOpSchema.safeParse(poll)
      writeJson(res, 200, parsed.success ? parsed.data : { errCode: 1, errMsg: '扫码会话状态异常' })
    } catch (e) {
      fail(res, e)
    }
  })

  /** 用户在弹窗里取消等待（waiting → cancelled） */
  api.register('POST', '/account/login/alipay/cancel', async (_req, res) => {
    try {
      service.alipayScanCancel()
      writeJson(res, 200, { errCode: 0, errMsg: '' })
    } catch (e) {
      fail(res, e)
    }
  })

  /** 恢复期账号确认恢复（pending-deletion 后由确认框触发；resumeTicket 只在主进程内存里） */
  api.register('POST', '/account/login/alipay/resume', async (_req, res) => {
    try {
      writeJson(res, 200, opOf(await service.alipayResume()))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 登出（云端尽力而为 + 必清本地） */
  api.register('POST', '/account/logout', async (_req, res) => {
    try {
      writeJson(res, 200, opOf(await service.logout()))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 发邮箱验证码（scene=register 免登录 / bindEmail 需登录 / resetPassword 免登录；限流文案云端直通） */
  api.register('POST', '/account/email/send-code', async (req, res) => {
    try {
      const body = sendCodeBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, opOf(await service.sendEmailCode(body.email, body.scene)))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 绑定/换绑邮箱（需登录） */
  api.register('POST', '/account/email/bind', async (req, res) => {
    try {
      const body = bindEmailBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, opOf(await service.bindEmail(body.email, body.code)))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 设置/修改密码（需登录；已有密码必须带 oldPassword，云端校验） */
  api.register('POST', '/account/password/set', async (req, res) => {
    try {
      const body = setPasswordBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, opOf(await service.setPassword(body.password, body.oldPassword)))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 忘记密码重置（免登录；成功后本地会话一并清掉重新登录） */
  api.register('POST', '/account/password/reset', async (req, res) => {
    try {
      const body = resetPasswordBodySchema.parse(await readJsonBody(req))
      writeJson(res, 200, opOf(await service.resetPassword(body.email, body.code, body.password)))
    } catch (e) {
      fail(res, e)
    }
  })
}
