/**
 * 指令框 token 语法（M7）：用户点/拖实体得到精准引用，再对 AI 说人话。
 *
 * 规范形式 `[kind:value]`，kind ∈ shot|seg|frame|media|file|cue：
 * - shot：技能工程 `timeline.js` 里 `SHOTS` 的镜头 id（时间轴条块拖出来）
 * - seg：同一份文件里 `NARRATION` 的旁白段 id（时间轴条块拖出来）
 * - frame：成片里第几秒的那一帧，value 是非负秒数（监视器画面拖出来）
 * - media：引用原文 `@media/<文件名>`（与工程里的素材引用同字面）
 * - file：工程外的源文件绝对路径（用户拖进指令框的媒体；AI 用 import_media 复制进工程）
 * - cue：`<音效名>@<秒>`，timeline.js `CUES` 里那个时间点的音效（时间轴音效卡拖出来）
 *
 * 界面回归（2026-11-05）：shot / seg 随只读时间轴一起回来，但它们**不再指向旧的 doc 镜头**，
 * 而是指向技能源码里真实存在的 id——界面只读 `GET /studio/outline` 的解析结果，不自己造 id。
 * `render`（指向出片预设）与旧 `/render` 一起删掉，不再恢复：没有预设就没有可指的东西。
 *
 * 监视器拖帧（2026-11-05 二次修订）：帧是**时间引用**，不是镜头引用。早先把帧硬塞进 `[shot:id]`，
 * `atSec` 只留在界面上，复制给 AI 时秒数丢了，等于白拖；现在单独有 `[frame:6.3]`，秒数直接进指令文本。
 *
 * 解析宽容：不认识/写坏的方括号原样留在文本里（AI 至少还能读到原文），
 * 不因一个坏 token 丢掉整段指令。node-free，单测直跑。
 */
export const TOKEN_KINDS = ['shot', 'seg', 'frame', 'media', 'file', 'cue'] as const
export type TokenKind = (typeof TOKEN_KINDS)[number]

export interface CommandToken {
  kind: TokenKind
  value: string
  /** 原文片段（含方括号） */
  raw: string
  /** 在整段文本中的位置 [start, end) */
  start: number
  end: number
}

export type CommandPart = { type: 'text'; text: string } | ({ type: 'token' } & CommandToken)

const TOKEN_RE = /\[(shot|seg|frame|media|file|cue):([^[\]]+)\]/g

function validValue(kind: TokenKind, raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (kind === 'media' && !/^@media\/\S+$/.test(value)) return null
  // 镜头 / 旁白 id 来自技能源码的字面量，宽松认，但不允许换行与控制字符混进指令
  // （不写控制字符正则：ESLint no-control-regex 会红，逐码点判断更直白）
  if ((kind === 'shot' || kind === 'seg') && [...value].some((ch) => ch.charCodeAt(0) < 0x20))
    return null
  // 帧只认非负有限秒数的十进制字面量：不把 NaN / Infinity / 负数 / 表达式放进指令
  if (kind === 'frame') {
    if (!/^\d+(?:\.\d+)?$/.test(value)) return null
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? String(n) : null
  }
  if (kind === 'file' && /[\r\n]/.test(value)) return null
  // 音效点 <名字>@<秒>：名字不带空白/@/方括号，秒为非负十进制——AI 靠它对上 CUES 的 {t, sfx}
  if (kind === 'cue' && !/^[^\s@[\]<>]{1,40}@\d+(?:\.\d+)?$/.test(value)) return null
  return value
}

export function parseCommandText(text: string): CommandPart[] {
  const parts: CommandPart[] = []
  let cursor = 0
  TOKEN_RE.lastIndex = 0
  for (let m = TOKEN_RE.exec(text); m; m = TOKEN_RE.exec(text)) {
    const kind = m[1] as TokenKind
    const value = validValue(kind, m[2])
    if (!value) continue
    const start = m.index
    if (start > cursor) parts.push({ type: 'text', text: text.slice(cursor, start) })
    parts.push({ type: 'token', kind, value, raw: m[0], start, end: start + m[0].length })
    cursor = start + m[0].length
  }
  if (cursor < text.length) parts.push({ type: 'text', text: text.slice(cursor) })
  return parts
}

export function tokensOf(text: string): CommandToken[] {
  return parseCommandText(text).filter(
    (p): p is { type: 'token' } & CommandToken => p.type === 'token'
  )
}

/**
 * 指令框 drop / 粘贴的准入正则：整段文本只由合法 kind 的 token 组成（空白分隔）。
 * kind 清单从 TOKEN_KINDS 生成——曾经硬编码两份（这里少一个 cue），音效卡拖进指令框被静默拒收；
 * 加 kind 从此只改 TOKEN_KINDS 一处。
 */
export const TOKEN_ONLY_RE = new RegExp(
  `^\\s*(?:\\[(?:${TOKEN_KINDS.join('|')}):[^\\[\\]]+\\]\\s*)+$`
)

export function serializeToken(kind: TokenKind, value: string): string {
  return `[${kind}:${value}]`
}

/** 芯片上的中文标签；value 原文仍保留在 token 里给 AI 消费 */
export function tokenLabel(kind: TokenKind, value: string): string {
  if (kind === 'shot') return `镜头 ${value}`
  if (kind === 'seg') return `旁白 ${value}`
  if (kind === 'frame') return `第 ${value}s 这一帧`
  if (kind === 'media') return `素材 ${value.replace('@media/', '')}`
  if (kind === 'cue') {
    const at = value.lastIndexOf('@')
    return `音效 ${value.slice(0, at)} @ ${Number(value.slice(at + 1))}s`
  }
  return `文件 ${value.split(/[\\/]/).pop() ?? value}`
}

/** 在光标处插入 token，两侧按需补一个空格，避免与相邻文字粘连 */
export function insertTokenAt(
  text: string,
  caret: number,
  kind: TokenKind,
  value: string
): { text: string; caret: number } {
  const at = Math.max(0, Math.min(text.length, caret))
  const before = text.slice(0, at)
  const after = text.slice(at)
  const padL = before && !/\s$/.test(before) ? ' ' : ''
  const padR = after && !/^\s/.test(after) ? ' ' : ''
  const raw = serializeToken(kind, value)
  const next = before + padL + raw + padR + after
  return { text: next, caret: before.length + padL.length + raw.length }
}

/** 从文本里摘掉某一次出现的 token（按解析位置），并收拢多余空格 */
export function removeTokenAt(text: string, start: number, end: number): string {
  return (text.slice(0, start) + text.slice(end)).replace(/[ \t]{2,}/g, ' ').trim()
}
