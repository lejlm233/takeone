/**
 * zod 错误 → 人话（400 的最后一环）：坏请求不再吐原始 issues JSON dump，
 * 而是逐字段点名「哪里坏了、期望什么、收到了什么」。node-free 可单测。
 */
import { ZodError, type ZodIssue } from 'zod'

function pathLabel(path: PropertyKey[]): string {
  if (path.length === 0) return '请求体'
  return path.map((p) => (typeof p === 'number' ? `[${p}]` : String(p))).join('.')
}

function humanizeIssue(issue: ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type': {
      // zod v4 的 issue 带 input（收到的原始值）：undefined 即缺失，其余按类型人话
      const input = (issue as { input?: unknown }).input
      if (input === undefined) return `缺失（期望 ${issue.expected}）`
      const got =
        typeof input === 'string'
          ? `'${input}'`
          : Array.isArray(input)
            ? '数组'
            : input === null
              ? 'null'
              : typeof input
      return `期望 ${issue.expected}，收到 ${got}`
    }
    case 'invalid_value':
      return `必须是 ${(issue as { values: PropertyKey[] }).values.map((v) => `'${String(v)}'`).join(' | ')} 之一`
    case 'too_big':
      return `不能大于 ${String(issue.maximum)}${issue.inclusive ? '（可等于）' : ''}`
    case 'too_small':
      return `不能小于 ${String(issue.minimum)}${issue.inclusive ? '（可等于）' : ''}`
    default:
      return issue.message
  }
}

/** 多条问题用「；」连接，逐条「字段：原因」，一眼知道改哪 */
export function zodIssuesToText(e: ZodError): string {
  const parts = e.issues.slice(0, 5).map((i) => `${pathLabel(i.path)}：${humanizeIssue(i)}`)
  const rest = e.issues.length - parts.length
  return parts.join('；') + (rest > 0 ? `（另有 ${rest} 处问题）` : '')
}

/** 请求校验失败的统一文案前缀，fail() 用它把 ZodError 变人话 */
export function friendlyParseError(e: unknown): string | null {
  if (e instanceof ZodError) return `请求参数不合法：${zodIssuesToText(e)}`
  return null
}
