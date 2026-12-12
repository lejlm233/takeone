/**
 * 登录弹窗（与云端 takeone-auth 云对象对接，token 只住主进程）。
 * 布局与大部分软件登录窗一致：邮箱账号密码为主体，第三方登录（支付宝）是小按钮放底部。
 * 支付宝 = 浏览器授权流：点按钮 → 系统浏览器打开官方授权页 → 手机扫码确认 →
 * 这里 1.5s 轮询自动收敛成登录态（不弹应用内新窗口，没有完整支付宝页面）。
 * 子视图：注册（邮箱验证码，注册即登录）、忘记密码（验证码 + 新密码）。
 * 恢复期账号（pending-deletion）弹确认框走 resume——resumeTicket 不进 renderer，只发意图。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconAlertTriangle, IconBrandAlipay, IconX } from '@tabler/icons-react'
import { projectsApi } from '../lib/projects'
import type { AccountState } from '../../../shared/account.ts'

type View = 'menu' | 'register' | 'reset' | 'resume'
type AlipayPhase = 'idle' | 'waiting' | 'cancelled' | 'error' | 'pending-deletion'

/** 1.5s 一次 × 120 = 3 分钟封顶（云端中转记录本身 5 分钟 TTL） */
const POLL_MAX_TIMES = 120
const POLL_INTERVAL_MS = 1500

const fieldCls =
  'w-full rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary'

export function LoginModal({
  onClose,
  onLoggedIn
}: {
  onClose: () => void
  onLoggedIn: (state: AccountState) => void
}): React.JSX.Element {
  const [view, setView] = useState<View>('menu')
  // 邮箱登录表单
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  // 支付宝扫码会话
  const [alipayPhase, setAlipayPhase] = useState<AlipayPhase>('idle')
  const [alipayError, setAlipayError] = useState('')
  const [resumeDeleteAt, setResumeDeleteAt] = useState(0)
  // 注册表单
  const [regEmail, setRegEmail] = useState('')
  const [regCode, setRegCode] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [regPassword2, setRegPassword2] = useState('')
  const [regCountdown, setRegCountdown] = useState(0)
  // 忘记密码表单
  const [resetEmail, setResetEmail] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetPassword, setResetPassword] = useState('')
  const [resetCountdown, setResetCountdown] = useState(0)
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearInterval(pollTimer.current)
      pollTimer.current = null
    }
  }, [])

  useEffect(() => stopPolling, [stopPolling])
  // 验证码倒计时（注册 / 重置密码各自一档）
  useEffect(() => {
    if (regCountdown <= 0 && resetCountdown <= 0) return
    const t = setTimeout(() => {
      if (regCountdown > 0) setRegCountdown((c) => c - 1)
      if (resetCountdown > 0) setResetCountdown((c) => c - 1)
    }, 1000)
    return () => clearTimeout(t)
  }, [regCountdown, resetCountdown])

  /** 发验证码（scene 决定云端预检口径；60s UI 倒计时） */
  const sendCode = useCallback(
    (email: string, scene: 'register' | 'resetPassword', onOk: () => void) => {
      if (!email.trim()) {
        setFormError('请先填邮箱')
        return
      }
      setFormError('')
      projectsApi
        .accountOp('/account/email/send-code', { email: email.trim(), scene })
        .then((op) => {
          if (op.errCode !== 0) {
            setFormError(op.errMsg || '发送失败')
            return
          }
          onOk()
        })
        .catch((e: unknown) => setFormError(e instanceof Error ? e.message : String(e)))
    },
    []
  )

  /** 支付宝扫码：系统浏览器打开官方授权页 + 轮询到终态 */
  const startAlipay = useCallback(() => {
    setFormError('')
    setAlipayError('')
    setAlipayPhase('waiting')
    projectsApi
      .accountOp('/account/login/alipay/start')
      .then(() => {
        let times = 0
        stopPolling()
        pollTimer.current = setInterval(() => {
          times += 1
          if (times > POLL_MAX_TIMES) {
            stopPolling()
            setAlipayPhase('error')
            setAlipayError('等待超时，请重试')
            return
          }
          void projectsApi.alipayPoll().then((op) => {
            if (op.errCode !== 0) return // 会话异常帧忽略，下轮再取
            switch (op.status) {
              case 'done':
                stopPolling()
                if (op.state) onLoggedIn(op.state)
                onClose()
                break
              case 'pending-deletion':
                stopPolling()
                setResumeDeleteAt(op.deleteAt ?? 0)
                setAlipayPhase('pending-deletion')
                setView('resume')
                break
              case 'cancelled':
                stopPolling()
                setAlipayPhase('cancelled')
                break
              case 'error':
                stopPolling()
                setAlipayPhase('error')
                setAlipayError(op.error || '授权失败，请重试')
                break
              case 'waiting':
              default:
                break
            }
          })
        }, POLL_INTERVAL_MS)
      })
      .catch((e: unknown) => {
        setAlipayPhase('error')
        setAlipayError(e instanceof Error ? e.message : String(e))
      })
  }, [onClose, onLoggedIn, stopPolling])

  /** 取消等待（waiting → cancelled；云端会话作废） */
  const cancelAlipay = useCallback(() => {
    stopPolling()
    void projectsApi.accountOp('/account/login/alipay/cancel').catch(() => {})
    setAlipayPhase('cancelled')
  }, [stopPolling])

  /** 恢复期账号确认恢复 */
  const resumeAccount = useCallback(() => {
    setBusy(true)
    projectsApi
      .accountOp('/account/login/alipay/resume')
      .then((op) => {
        if (op.errCode !== 0) {
          setAlipayError(op.errMsg || '恢复失败，请重新扫码')
          setAlipayPhase('error')
          return
        }
        if (op.state) onLoggedIn(op.state)
        onClose()
      })
      .catch((e: unknown) => {
        setAlipayError(e instanceof Error ? e.message : String(e))
        setAlipayPhase('error')
      })
      .finally(() => setBusy(false))
  }, [onClose, onLoggedIn])

  const loginByPassword = useCallback(() => {
    if (!username.trim() || !password) {
      setFormError('请输入账号和密码')
      return
    }
    setBusy(true)
    setFormError('')
    projectsApi
      .accountOp('/account/login/password', { username: username.trim(), password })
      .then((op) => {
        if (op.errCode !== 0) {
          setFormError(op.errMsg || '登录失败')
          return
        }
        if (op.state) onLoggedIn(op.state)
        onClose()
      })
      .catch((e: unknown) => setFormError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [onClose, onLoggedIn, password, username])

  const submitRegister = useCallback(() => {
    if (!regEmail.trim() || !regCode.trim() || !regPassword) {
      setFormError('请填齐邮箱、验证码与密码')
      return
    }
    if (regPassword !== regPassword2) {
      setFormError('两次输入的密码不一致')
      return
    }
    setBusy(true)
    setFormError('')
    projectsApi
      .accountOp('/account/register', {
        email: regEmail.trim(),
        code: regCode.trim(),
        password: regPassword
      })
      .then((op) => {
        if (op.errCode !== 0) {
          setFormError(op.errMsg || '注册失败')
          return
        }
        if (op.state) onLoggedIn(op.state)
        onClose()
      })
      .catch((e: unknown) => setFormError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [onClose, onLoggedIn, regCode, regEmail, regPassword, regPassword2])

  const submitReset = useCallback(() => {
    if (!resetEmail.trim() || !resetCode.trim() || !resetPassword) {
      setFormError('请填齐邮箱、验证码与新密码')
      return
    }
    setBusy(true)
    setFormError('')
    projectsApi
      .accountOp('/account/password/reset', {
        email: resetEmail.trim(),
        code: resetCode.trim(),
        password: resetPassword
      })
      .then((op) => {
        if (op.errCode !== 0) {
          setFormError(op.errMsg || '重置失败')
          return
        }
        // 成功回登录视图（本地会话已清），用户拿新密码登录
        setView('menu')
        setUsername(resetEmail.trim())
        setResetPassword('')
        setResetCode('')
        setFormError('已重置，请用新密码登录')
      })
      .catch((e: unknown) => setFormError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [resetCode, resetEmail, resetPassword])

  const backToMenu = useCallback(() => {
    stopPolling()
    setFormError('')
    setView('menu')
  }, [stopPolling])

  const title = view === 'reset' ? '忘记密码' : view === 'register' ? '注册账号' : view === 'resume' ? '恢复账号' : '登录'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onClick={() => {
        if (alipayPhase !== 'waiting') onClose()
      }}
    >
      <div
        role="dialog"
        aria-label="登录"
        className="w-full max-w-sm rounded-lg border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <h2 className="mr-auto text-sm font-bold">{title}</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => {
              stopPolling()
              onClose()
            }}
            className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <IconX size={14} stroke={1.8} />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-4">
          {view === 'menu' && (
            <>
              {alipayPhase === 'waiting' ? (
                /* 等待授权态：浏览器里扫码，这里只显示进度与取消 */
                <div className="flex flex-col items-center gap-2.5 rounded-md border border-dashed bg-background/60 px-4 py-5">
                  <span className="text-sm font-medium">等待授权中…</span>
                  <span className="text-center text-xs leading-relaxed text-muted-foreground">
                    已在浏览器打开支付宝授权页，
                    <br />
                    请用手机支付宝扫码并确认
                  </span>
                  <button
                    type="button"
                    onClick={cancelAlipay}
                    className="mt-1 rounded-md border px-3 py-1 text-xs transition-colors hover:border-primary"
                  >
                    取消等待
                  </button>
                </div>
              ) : (
                <>
                  {/* 邮箱登录为主体 */}
                  <input
                    className={fieldCls}
                    placeholder="邮箱或用户名"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                  />
                  <input
                    className={fieldCls}
                    type="password"
                    placeholder="密码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') loginByPassword()
                    }}
                  />
                  {formError && <p className="text-xs text-destructive">{formError}</p>}
                  <button
                    type="button"
                    onClick={loginByPassword}
                    disabled={busy}
                    className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    登录
                  </button>
                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setFormError('')
                        setView('register')
                      }}
                      className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    >
                      注册账号
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormError('')
                        setView('reset')
                      }}
                      className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    >
                      忘记密码？
                    </button>
                  </div>
                  {/* 第三方登录：小按钮放底部，与大部分软件登录窗一致 */}
                  <div className="mt-1 flex items-center gap-2">
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-[11px] text-muted-foreground">其他方式</span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  <button
                    type="button"
                    onClick={startAlipay}
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:border-[#1677FF] hover:text-[#1677FF] disabled:opacity-50"
                  >
                    <IconBrandAlipay size={14} stroke={1.8} /> 支付宝登录
                  </button>
                  {(alipayPhase === 'error' || alipayPhase === 'cancelled') && (
                    <p className="flex items-start gap-1.5 text-xs text-destructive">
                      <IconAlertTriangle size={13} stroke={1.8} className="mt-0.5 shrink-0" />
                      <span>
                        {alipayError || '授权未完成'}
                        <button
                          type="button"
                          onClick={startAlipay}
                          className="ml-1 underline underline-offset-2"
                        >
                          重试
                        </button>
                      </span>
                    </p>
                  )}
                </>
              )}
            </>
          )}

          {view === 'register' && (
            <>
              <input
                className={fieldCls}
                placeholder="邮箱地址"
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                autoComplete="email"
              />
              <div className="flex gap-2">
                <input
                  className={`min-w-0 flex-1 ${fieldCls}`}
                  placeholder="邮箱验证码"
                  value={regCode}
                  onChange={(e) => setRegCode(e.target.value)}
                  inputMode="numeric"
                />
                <button
                  type="button"
                  onClick={() => sendCode(regEmail, 'register', () => setRegCountdown(60))}
                  disabled={regCountdown > 0 || !regEmail.trim()}
                  className="shrink-0 rounded-md border px-3 py-1.5 text-xs transition-colors hover:border-primary disabled:opacity-50"
                >
                  {regCountdown > 0 ? `${regCountdown}s` : '获取验证码'}
                </button>
              </div>
              <input
                className={fieldCls}
                type="password"
                placeholder="密码（8-64 位，需含字母和数字）"
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                autoComplete="new-password"
              />
              <input
                className={fieldCls}
                type="password"
                placeholder="确认密码"
                value={regPassword2}
                onChange={(e) => setRegPassword2(e.target.value)}
                autoComplete="new-password"
              />
              {formError && <p className="text-xs text-destructive">{formError}</p>}
              <button
                type="button"
                onClick={submitRegister}
                disabled={busy}
                className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                注册并登录
              </button>
              <button
                type="button"
                onClick={backToMenu}
                className="self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                返回登录
              </button>
            </>
          )}

          {view === 'reset' && (
            <>
              <input
                className={fieldCls}
                placeholder="绑定邮箱"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                autoComplete="email"
              />
              <div className="flex gap-2">
                <input
                  className={`min-w-0 flex-1 ${fieldCls}`}
                  placeholder="邮箱验证码"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  inputMode="numeric"
                />
                <button
                  type="button"
                  onClick={() => sendCode(resetEmail, 'resetPassword', () => setResetCountdown(60))}
                  disabled={resetCountdown > 0 || !resetEmail.trim()}
                  className="shrink-0 rounded-md border px-3 py-1.5 text-xs transition-colors hover:border-primary disabled:opacity-50"
                >
                  {resetCountdown > 0 ? `${resetCountdown}s` : '获取验证码'}
                </button>
              </div>
              <input
                className={fieldCls}
                type="password"
                placeholder="新密码（8-64 位，需含字母和数字）"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                autoComplete="new-password"
              />
              {formError && <p className="text-xs text-destructive">{formError}</p>}
              <button
                type="button"
                onClick={submitReset}
                disabled={busy}
                className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                重置密码
              </button>
              <button type="button" onClick={backToMenu} className="self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
                返回登录
              </button>
            </>
          )}

          {view === 'resume' && (
            <>
              <p className="text-xs leading-relaxed text-foreground/80">
                该账号已申请注销，现处于 30 天恢复期
                {resumeDeleteAt > 0 &&
                  `（${new Date(resumeDeleteAt).toLocaleDateString()} 自动清算）`}。
                要恢复使用吗？
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={resumeAccount}
                  disabled={busy}
                  className="flex-1 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                >
                  恢复账号
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAlipayPhase('cancelled')
                    setView('menu')
                  }}
                  className="flex-1 rounded-md border px-3 py-2 text-sm transition-colors hover:bg-accent/60"
                >
                  暂不恢复
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
