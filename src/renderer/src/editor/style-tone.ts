/**
 * 混用风格在界面上的颜色（2026-11-18，P2 风格轨）。
 *
 * 只做一件派生：同一个 style key 永远得到同一个色相。色相池固定、按 key 哈希取，
 * 这样不依赖 STYLE_SET 的书写顺序，AI 调换条目顺序时镜头卡的色条不会整体换色。
 * 主风格（空 key）不用这里的颜色——它走中性色，免得和「又一个风格」混淆。
 */
const STYLE_HUES = [262, 196, 32, 330, 152]

export function styleHue(key: string): number {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return STYLE_HUES[h % STYLE_HUES.length]
}

/** `hsl(... / alpha)`：Tailwind 主题色之外的一小组稳定色，深浅都靠 alpha 调 */
export function styleColor(key: string, alpha = 1): string {
  return `hsl(${styleHue(key)} 65% 52% / ${alpha})`
}
