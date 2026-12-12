/**
 * 风格轨的分段（2026-11-18，P2）：把「连续采用同一风格」的镜头合并成一段。
 *
 * 这是纯投影，不改任何文件、不推时间：
 * - 空 `style` = 主风格（STYLE_LOCK），slug 从风格锁取；
 * - 没有 STYLE_SET 时返回空数组——单风格片不该多出一条没有切换的风格轨；
 * - 引用了不存在的 STYLE_SET 键时 slug 退回键名本身，让界面能如实显示断掉的引用。
 */
import type { StudioOutline } from './studio-outline.ts'

export interface StyleRun {
  /** 段 key：`<style|main>@<起点>`，只用于 React 列表 */
  key: string
  /** 这一段的 STYLE_SET 键；空串 = 主风格 */
  style: string
  /** 展示用的风格名 */
  slug: string
  from: number
  to: number
  /** 这一段连续覆盖了几个镜头 */
  count: number
  /** 这一段风格的合法 move；主风格取 STYLE_LOCK */
  moves: string[]
  signature: string
}

export function groupStyleRuns(
  outline: Pick<StudioOutline, 'shots' | 'styleSet' | 'styleLock'>
): StyleRun[] {
  if (outline.styleSet.length === 0) return []
  const variants = new Map(outline.styleSet.map((v) => [v.key, v]))
  const mainSlug = outline.styleLock?.slug ?? ''
  const runs: StyleRun[] = []
  for (const s of outline.shots) {
    const last = runs[runs.length - 1]
    if (last && last.style === s.style) {
      last.to = Math.max(last.to, s.t1)
      last.count += 1
      continue
    }
    const variant = s.style ? variants.get(s.style) : undefined
    // 空 style 才是主风格；写了键却找不到定义，就如实空着（界面上 inspector 会点名断引用），
    // 绝不拿主风格的 move 表替它撑场面——那会把「引用断了」伪装成「这镜合规」。
    const isMain = !s.style
    runs.push({
      key: `${s.style || 'main'}@${s.t0}`,
      style: s.style,
      slug: variant?.slug ?? (s.style || mainSlug || '主风格'),
      from: s.t0,
      to: s.t1,
      count: 1,
      moves: isMain ? outline.styleLock?.moves ?? [] : variant?.moves ?? [],
      signature: isMain ? outline.styleLock?.signature ?? '' : variant?.signature ?? ''
    })
  }
  return runs
}
