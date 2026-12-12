/**
 * 推荐入口卡（首页 token plan 位与设置页共用）：黑金「会员卡」视觉（.promo-gold 系列类见 main.css）。
 * 铁律不变：没配源 / 拉取失败 / 返回不合契约 = 不渲染（返回 null），页面布局自己兜住。
 * 激活判定：设置页配了 promoSourceUrl 就以它为唯一源；没配则拉内置云端 listPromoLinks
 * （双域回落）——返回契约内容才出卡。左上角 x = 当天不再显示（settings.promoDismissedAt，
 * 隔天自动回来）。点条目走 window.open——主进程 setWindowOpenHandler 已把它转给系统
 * 浏览器，renderer 不碰 shell。
 */
import { useCallback, useEffect, useState } from 'react'
import { IconCoin, IconExternalLink, IconRefresh, IconX } from '@tabler/icons-react'
import { projectsApi } from '../lib/projects'
import type { PromoState } from '../../../shared/promo.ts'

export function PromoCard({
  className,
  /** 数字一变就强制重拉（手动刷新后用它踢一脚） */
  reloadSignal = 0,
  /** 每次拿到状态都回吐给宿主（设置页要显示失败原因与拉取时间） */
  onState
}: {
  className?: string
  reloadSignal?: number
  onState?: (state: PromoState) => void
}): React.JSX.Element | null {
  const [promo, setPromo] = useState<PromoState | null>(null)
  /** 云端 icon 加载失败的条目：降级成金币徽标，别留破图 */
  const [brokenIcons, setBrokenIcons] = useState<ReadonlySet<string>>(new Set())

  const load = useCallback(
    (force: boolean) => {
      projectsApi
        .getPromo(force)
        .then((s) => {
          setPromo(s)
          setBrokenIcons(new Set())
          onState?.(s)
        })
        .catch(() => {
          // 契约层失败也当没这张卡；onState 不吐，宿主维持自己的「未知」态
        })
    },
    [onState]
  )

  useEffect(() => {
    load(reloadSignal > 0)
    // reloadSignal 变化（含从 0 变正数）会重跑；load 是 useCallback 稳定引用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadSignal])

  if (!promo?.active || promo.entries.length === 0 || promo.dismissedToday) return null

  /** 用户点 x：落 settings（当天不再显示），本地立即收起不等回环 */
  const dismiss = (): void => {
    setPromo((p) => (p ? { ...p, dismissedToday: true } : p))
    void projectsApi.dismissPromo().catch(() => {})
  }

  return (
    <section
      className={`promo-gold shrink-0 rounded-lg p-3.5 ${className ?? ''}`}
      data-testid="promo-card"
    >
      <div aria-hidden className="promo-gold-sweep" />
      <div className="relative flex items-center gap-2.5">
        <span aria-hidden className="promo-gold-iconbox h-9 w-9 shrink-0 rounded-full">
          <IconCoin size={16} stroke={1.7} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="promo-gold-kicker block">Token Plan</span>
          <h2 className="promo-gold-title truncate text-sm font-semibold leading-tight">
            {promo.title}
          </h2>
        </span>
        <button
          type="button"
          aria-label="关闭推荐"
          title="今天不再显示"
          onClick={dismiss}
          className="promo-gold-refresh rounded p-1"
        >
          <IconX size={13} stroke={1.8} />
        </button>
        <button
          type="button"
          aria-label="刷新推荐"
          title="重新拉取推荐内容"
          onClick={() => load(true)}
          className="promo-gold-refresh rounded p-1"
        >
          <IconRefresh size={13} stroke={1.8} />
        </button>
      </div>
      <ul className="relative mt-2.5 flex flex-col gap-1.5">
        {promo.entries.map((e) => (
          <li key={e.url}>
            <button
              type="button"
              onClick={() => window.open(e.url)}
              className="promo-gold-item flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left"
            >
              {e.icon && !brokenIcons.has(e.url) ? (
                <img
                  src={e.icon}
                  alt=""
                  className="h-8 w-8 shrink-0 rounded-md object-cover"
                  onError={() => setBrokenIcons((prev) => new Set(prev).add(e.url))}
                />
              ) : (
                <span aria-hidden className="promo-gold-iconbox h-8 w-8 shrink-0 rounded-md">
                  <IconCoin size={14} stroke={1.7} />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="promo-gold-item-title block truncate text-xs font-medium">
                  {e.title}
                </span>
                {e.description && (
                  <span className="promo-gold-item-desc mt-0.5 block truncate text-[11px] leading-snug">
                    {e.description}
                  </span>
                )}
              </span>
              <IconExternalLink size={13} stroke={1.8} className="promo-gold-arrow shrink-0" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
