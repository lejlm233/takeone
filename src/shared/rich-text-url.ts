/**
 * 会话区富文本的 URL / 路径白名单（node-free：renderer 与主进程共用，node:test 直吃）。
 *
 * 会话文本来自模型输出，不是可信来源。这里只放行 http(s) 与本机回环只读资源，
 * 绝不接受 javascript: / data: / file: / 反斜杠 / `..` 穿越；渲染层不用 innerHTML，
 * 链接只交给 React 的 href，图片只交给 <img src>。
 */
/** 技能工程内可当图片看的相对路径：限定只读子目录与白名单后缀 */
export const ASSET_LINE_RE =
  /^(?:studio\/)?(?:qa|out|assets|preview|audio)\/[\w./-]+\.(?:png|jpe?g|webp|gif)$/i

/** 回环只读资源 URL：审片材料 / 会话图片 / 海报 */
export const ASSET_URL_RE = /\/studio\/(?:image|review-file|file)\?[^\s"'`,)\]]+/g

/**
 * 后端 /studio/image 的形态检查：只收相对路径。
 * 这只是第一道闸，解析成绝对路径后还必须过 studioDir 前缀与 isWithinProject 双围栏。
 */
export function safeAssetPath(rel: string): boolean {
  return (
    Boolean(rel) &&
    !rel.includes('\\') &&
    !rel.includes('\0') &&
    !rel.startsWith('/') &&
    !rel.split('/').some((p) => p === '' || p === '.' || p === '..')
  )
}

/** 链接：http/https 与本机 /studio/ 只读路由放行，其余一律 null */
export function safeLink(raw: string, backend = ''): string | null {
  const u = raw.trim()
  if (/^https?:\/\//i.test(u)) {
    try {
      const p = new URL(u)
      return p.protocol === 'http:' || p.protocol === 'https:' ? p.href : null
    } catch {
      return null
    }
  }
  if (/^\/studio\//.test(u)) return `${backend}${u}`
  return null
}

/**
 * 图片来源：在 safeLink 的基础上，额外接受技能工程内相对图片路径（转成 /studio/image）；
 * /studio/file?kind=mp4 是视频，不能塞进 <img>。
 */
export function imageSrc(raw: string, backend = ''): string | null {
  const u = raw.trim()
  if (/^(?:javascript|data|file|vbscript):/i.test(u)) return null
  if (/^\/studio\//.test(u)) {
    if (u.startsWith('/studio/file?') && !/kind=poster/.test(u)) return null
    return `${backend}${u}`
  }
  if (/^https?:\/\//i.test(u)) {
    try {
      const p = new URL(u)
      return p.protocol === 'http:' || p.protocol === 'https:' ? p.href : null
    } catch {
      return null
    }
  }
  if (ASSET_LINE_RE.test(u))
    return `${backend}/studio/image?path=${encodeURIComponent(u.replace(/^studio\//i, ''))}`
  return null
}
