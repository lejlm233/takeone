/**
 * 字幕导出叶函数（纯函数）
 *
 * 搬运自镜语 lenscript e727116 src/delivery.ts，只搬时间/颜色格式化三个叶子；
 * buildAss/buildSrt 依赖工程 schema，等 TakeOne 工程 schema 定稿后再以新口径重写。
 */

/** ASS 时间：H:MM:SS.cc（厘秒） */
export function assTime(sec: number): string {
  const t = Math.max(0, sec)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = Math.floor(t % 60)
  const cs = Math.round((t - Math.floor(t)) * 100)
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs === 100 ? 99 : cs)}`
}

/** SRT 时间：HH:MM:SS,mmm */
export function srtTime(sec: number): string {
  const t = Math.max(0, sec)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = Math.floor(t % 60)
  const ms = Math.round((t - Math.floor(t)) * 1000)
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${String(Math.min(999, ms)).padStart(3, '0')}`
}

/** #RRGGBB → ASS &HAABBGGRR（默认不透明） */
export function assColor(hex: string, alpha = 0): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '&H00FFFFFF'
  const v = m[1]
  return `&H${pad2(alpha).slice(0, 2)}${v.slice(4, 6)}${v.slice(2, 4)}${v.slice(0, 2)}`.toUpperCase()
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}
