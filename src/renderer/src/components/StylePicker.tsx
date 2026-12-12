/**
 * 风格选择器（首页「用途 + 风格」双选的第二格）。
 *
 * 卡面全部来自内置 resources/lemo-styles/ 的 styles/<slug>/style.json，一个风格名都不硬编码：
 * 内置卡更新、改了中文名，这里自动跟着变（红线见 shared/skill-catalog.ts 头注）。
 *
 * 卡片是满幅海报：图片铺满整卡，名称压在底部一条半透明黑条上（白字 + 文字阴影），
 * 亮暗主题、亮图暗图上都读得清。海报走 /skills/poster：只找随包内置的 99 张 WebP，
 * 缺图或加载失败就降级成纯文字卡，不摆占位图——占位图会被读成「这个风格长这样」。
 *
 * 卡列表是「多列网格 + 上下滚动」（用户 2026-11-21 改版）：横向滚动改成常规的多列网格，
 * 列宽自适应、行高固定，同一分类的卡从上往下排，滚动条在右。切分类滚回顶部。
 */
import { useEffect, useRef, useState } from 'react'
import { skillsApi } from '../lib/projects'
import type { StyleEntry, SkillCatalog } from '../../../shared/skill-catalog.ts'

/** 反查一个风格属于哪个分类：外部带进来的 slug 不该让用户手动去翻分类 tab */
function categoryOfSlug(catalog: SkillCatalog, slug: string | null): string | null {
  if (!slug) return null
  return catalog.categories.find((c) => c.items.some((i) => i.slug === slug))?.categoryEn ?? null
}

export function StylePicker({
  catalog,
  slug,
  onPick,
  fill = false,
  revealKey = 0
}: {
  catalog: SkillCatalog
  /** 选中的风格 slug；null = 还没定（工程允许带着 null 建起来） */
  slug: string | null
  onPick: (slug: string | null) => void
  /** 父容器给了确定高度时（首页三列改版）让两行卡铺满剩余高度 */
  fill?: boolean
  /** 外部重复带入同一个 slug 时递增，强制再跳一次 tab 与滚动（React 不会因同值触发 effect） */
  revealKey?: number
}): React.JSX.Element {
  /**
   * 当前分类：不用 effect 追（那样会多一次级联渲染），直接按「用户点过的分类属于哪个 slug」派生。
   * 外部把 slug 换成另一个（灵感库带入标签）时，forSlug 与当前 slug 不等，就退回 slug 所属分类；
   * 用户在同一 slug 下自己点别的分类时以他点的为准——所以「预选不是锁定」这条在风格卡上也成立。
   */
  const [picked, setPicked] = useState<{ tab: string; forSlug: string | null }>(() => ({
    tab: categoryOfSlug(catalog, slug) ?? catalog.categories[0]?.categoryEn ?? '',
    forSlug: slug
  }))
  /** 海报加载失败的 slug：降级成文字卡，不再重试第二次（浏览器会记住 404，但这里连 <img> 都不挂） */
  const [posterFailed, setPosterFailed] = useState<Record<string, boolean>>({})
  const listRef = useRef<HTMLDivElement>(null)
  /** 默认只看 CORE.json 的精选；外部带入非精选 slug 时自动展开全部 */
  const [scope, setScope] = useState<'core' | 'all'>('core')
  const categories = catalog.categories
  const allItems = categories.flatMap((c) => c.items)
  const coreSlugs = new Set(allItems.filter((i) => i.core).map((i) => i.slug))
  const coreCount = coreSlugs.size
  const forcedAll = Boolean(slug && !coreSlugs.has(slug))
  const effectiveScope = !coreCount || forcedAll ? 'all' : scope
  const shownCategories =
    effectiveScope === 'core'
      ? categories
          .map((c) => ({ ...c, items: c.items.filter((i) => i.core) }))
          .filter((c) => c.items.length > 0)
      : categories
  const forced = categoryOfSlug(catalog, slug)
  const tab = picked.forSlug === slug ? picked.tab : (forced ?? picked.tab)
  const active = shownCategories.find((c) => c.categoryEn === tab) ?? shownCategories[0]

  // 分类底下可能几十张卡：外部带入 / 切 tab 后选中卡不在可视区时才滚到中间——
  // 用户点的是眼前的卡，强制滚会把列表拽到底部。用 rect 相对差值算，不依赖 offsetTop
  // （多列网格里 offsetParent 链不可靠）
  useEffect(() => {
    const list = listRef.current
    if (!list || !slug) return
    const card = Array.from(list.querySelectorAll<HTMLElement>('[data-slug]')).find(
      (n) => n.dataset.slug === slug
    )
    if (!card) return
    const listRect = list.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    if (cardRect.top < listRect.top || cardRect.bottom > listRect.bottom) {
      list.scrollTop += cardRect.top - listRect.top - (list.clientHeight - card.offsetHeight) / 2
    }
  }, [tab, slug, revealKey, active?.categoryEn])

  if (categories.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground">
        内置风格目录暂时读不出来——重启应用再试；不影响建工程与提需求。
      </p>
    )
  }

  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col gap-1.5' : 'flex flex-col gap-1.5'}>
      {/* 精选 / 全部：默认只摆 CORE.json 的二十几张，降低选择面；全量不删，随时可展开 */}
      <div className="flex shrink-0 items-center justify-end gap-1">
        <div className="flex shrink-0 gap-1">
          {(
            [
              ['core', `精选 ${coreCount}`],
              ['all', `全部 ${allItems.length}`]
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              disabled={!coreCount && key === 'core'}
              onClick={() => {
                setScope(key)
                // 切回精选时清掉非精选选择，避免「选中了却看不见」
                if (key === 'core' && slug && !coreSlugs.has(slug)) onPick(null)
              }}
              aria-pressed={effectiveScope === key}
              className={`rounded-md border px-2 py-0.5 text-[10px] transition-colors disabled:opacity-40 ${
                effectiveScope === key
                  ? 'selected-ring bg-accent font-medium text-accent-foreground'
                  : 'text-muted-foreground hover:border-primary hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* 分类 tabs 换行铺开（约两行），不做横向滚动：分类数固定在十来个，滚动条反而藏住一半 */}
      <div className="flex shrink-0 flex-wrap gap-1">
        {shownCategories.map((c) => (
          <button
            key={c.categoryEn}
            type="button"
            onClick={() => {
              // 记下「同一条 slug 下用户自己点的分类」：外部不换 slug 就按他点的显示
              setPicked({ tab: c.categoryEn, forSlug: slug })
              // 滚动位置不跟着分类走：切完一律从这一类的第一张开始看
              if (listRef.current) listRef.current.scrollTop = 0
            }}
            aria-pressed={active?.categoryEn === c.categoryEn}
            className={`shrink-0 rounded-md border px-2 py-1 text-[11px] transition-colors ${
              active?.categoryEn === c.categoryEn
                ? 'selected-ring bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:border-primary hover:text-foreground'
            }`}
          >
            {c.categoryCn}
            <span className="ml-1 opacity-60">{c.items.length}</span>
          </button>
        ))}
      </div>
      {/*
        多列网格 + 纵向滚动：列宽按容器自适应（auto-fill + minmax），行高固定 150px
        （海报 16:9 比例下名称条压底最清楚）。fill 时网格吃掉剩余高度滚动，非 fill 给固定高度。
      */}
      <div
        ref={listRef}
        className={
          fill
            ? 'grid min-h-0 flex-1 auto-rows-[150px] grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-1.5 overflow-y-auto pr-1'
            : 'grid h-[312px] auto-rows-[150px] grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-1.5 overflow-y-auto pr-1'
        }
      >
        {(active?.items ?? []).map((s) => (
          <StyleCard
            key={s.slug}
            entry={s}
            active={slug === s.slug}
            posterBroken={Boolean(posterFailed[s.slug])}
            onPosterError={() => setPosterFailed((p) => ({ ...p, [s.slug]: true }))}
            onPick={() => onPick(slug === s.slug ? null : s.slug)}
          />
        ))}
      </div>
      <p className="shrink-0 text-[10px] text-muted-foreground">
        上下滚动查看「{active?.categoryCn}」
        {effectiveScope === 'core' ? '精选' : '全部'} {active?.items.length ?? 0} 个风格
      </p>
    </div>
  )
}

function StyleCard({
  entry,
  active,
  posterBroken,
  onPosterError,
  onPick
}: {
  entry: StyleEntry
  active: boolean
  posterBroken: boolean
  onPosterError: () => void
  onPick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-slug={entry.slug}
      onClick={onPick}
      aria-pressed={active}
      className={`relative block h-full w-full overflow-hidden rounded-md border text-left text-[11px] transition-colors ${
        active ? 'selected-ring-inset' : 'border-border hover:border-primary'
      }`}
    >
      {
        /* 行高由 grid 的 1fr 给定，图片铺满卡片不再靠 aspect-video 撑高；
           列宽固定而行高随窗口变，object-cover 保证海报不拉伸、不溢出 */
        entry.hasPoster && !posterBroken ? (
          <img
            src={skillsApi.posterUrl(entry.slug)}
            alt={entry.cn}
            loading="lazy"
            onError={onPosterError}
            className="block h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-muted px-2 text-center leading-tight text-muted-foreground">
            {entry.lineCn || entry.line || entry.cn}
          </div>
        )
      }
      {/* 名称条压在图上：半透明黑底 + 白字 + 文字阴影，海报再亮也读得清 */}
      <span className="absolute inset-x-0 bottom-0 truncate border-t border-white/15 bg-black/55 px-1.5 py-1 font-medium text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
        {entry.cn}
      </span>
    </button>
  )
}
