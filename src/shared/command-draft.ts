/**
 * 指令草稿（行内卡片式引用）：人话与引用卡按顺序混排（"把这张卡（素材卡）换成这张"），
 * 界面上卡片嵌在句子里，复制给 AI 时序列化为 [media:x] / [file:x] token 文本。
 * node-free，单测直跑。
 */
import { serializeToken, tokenLabel, type TokenKind } from './command-tokens.ts'

export interface CommandRef {
  kind: TokenKind
  value: string
  /** 卡片显示名（文件路径只显示文件名） */
  label?: string
  /** 帧卡：拖的这一帧落在第几秒；点卡片时用来把播放头定位回那一秒 */
  atSec?: number
}

export type CommandPart = { type: 'text'; text: string } | { type: 'ref'; ref: CommandRef }

export interface CommandDraft {
  parts: CommandPart[]
}

export function emptyDraft(): CommandDraft {
  return { parts: [] }
}

export function draftIsEmpty(draft: CommandDraft): boolean {
  return draft.parts.every((p) => p.type === 'text' && p.text.trim() === '')
}

function sameRef(a: CommandRef, b: CommandRef): boolean {
  return a.kind === b.kind && a.value === b.value
}

/** 追加一张引用卡：同一引用只留一张，再次拖入时刷新卡片上的时间 */
export function addRef(draft: CommandDraft, ref: CommandRef): CommandDraft {
  const parts: CommandPart[] = draft.parts.filter((p) => !(p.type === 'ref' && sameRef(p.ref, ref)))
  parts.push({ type: 'ref', ref })
  return { parts }
}

/** 摘掉一张引用卡 */
export function removeRef(draft: CommandDraft, ref: CommandRef): CommandDraft {
  return { parts: draft.parts.filter((p) => !(p.type === 'ref' && sameRef(p.ref, ref))) }
}

/** 整段替换人话（外部草稿注入 = 替换不是追加）；引用卡一并清空 */
export function replaceText(text: string): CommandDraft {
  return { parts: text === '' ? [] : [{ type: 'text', text }] }
}

/** 卡片文案：文件路径只露文件名（完整路径进 title 提示） */
export function refLabel(ref: CommandRef): string {
  if (ref.label) return ref.label
  if (ref.kind === 'shot' && ref.atSec !== undefined)
    return `镜头 ${ref.value} @ ${ref.atSec.toFixed(1)}s`
  return tokenLabel(ref.kind, ref.value)
}

export function refTitle(ref: CommandRef): string {
  if (ref.kind === 'file') return `${ref.value}（AI 会复制进工程 media/）`
  const token = serializeToken(ref.kind, ref.value)
  return ref.atSec === undefined ? token : `${token}（第 ${ref.atSec.toFixed(2)} 秒）`
}

/**
 * 复制给 AI 的唯一形式：引用卡变 token，人话原样；token 与相邻内容之间补空格，
 * 保证序列化结果能被 tokensOf 原样读回。
 */
export function serializeDraft(draft: CommandDraft): string {
  let out = ''
  let prevWasRef = false
  for (const part of draft.parts) {
    if (part.type === 'text') {
      const t = part.text
      if (prevWasRef && t !== '' && !/^\s/.test(t)) out += ' '
      out += t
      prevWasRef = false
    } else {
      const token = serializeToken(part.ref.kind, part.ref.value)
      if (out !== '' && !/\s$/.test(out)) out += ' '
      out += token
      prevWasRef = true
    }
  }
  return out.trim()
}
