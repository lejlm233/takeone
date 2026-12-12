/**
 * 账号头像气泡（HomePage 用户卡与设置页账号页共用）。
 * 云端 avatar 字段两种形态（shared/account.ts 的约定）：
 * - 编号 'a01'..'a20'：云端 randomAvatar() 发的池编号 → 走回环 GET /account/avatar 出随包图
 * - https URL：支付宝侧真头像 → 直接加载（CSP 已放行 https: img）
 * 两者加载失败都降级成 IconUser 占位，不留破图。
 */
import { useEffect, useState } from 'react'
import { IconUser } from '@tabler/icons-react'
import { backendBase } from '../lib/backend'
import { isAvatarCode } from '../../../shared/account.ts'

export function AvatarBubble({
  avatar,
  size = 36,
  iconSize = 18
}: {
  avatar?: string
  /** 直径 px（HomePage 用户卡 36，设置页账号页 40） */
  size?: number
  iconSize?: number
}): React.JSX.Element {
  const src = isAvatarCode(avatar)
    ? `${backendBase()}/account/avatar?code=${encodeURIComponent(avatar ?? '')}`
    : avatar && avatar.startsWith('https://')
      ? avatar
      : null
  // 换号 / 换头像时重置破图降级
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [avatar])

  if (!src || broken) {
    return (
      <span
        aria-hidden
        style={{ width: size, height: size }}
        className="flex shrink-0 items-center justify-center rounded-full border bg-accent/40 text-muted-foreground"
      >
        <IconUser size={iconSize} stroke={1.6} />
      </span>
    )
  }
  return (
    <img
      src={src}
      alt=""
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full border object-cover"
      onError={() => setBroken(true)}
    />
  )
}
