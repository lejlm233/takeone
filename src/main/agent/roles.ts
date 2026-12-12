/**
 * 角色子循环的提示与产出契约（M16）。
 *
 * 角色是数据卡（`shared/agent-contract.ts` 的 AGENT_ROLE_CARDS），不是类也不是框架：这一文件只做两件事——
 * 把卡片拼成一次子循环的系统提示，把子循环交回的文本收成意见 JSON。
 * 业务规则不在这重述：口径从 AGENT.md 逐条原文抄进卡里，由 docs-consistency 门禁盯着别漂。
 */
import { z } from 'zod'
import {
  agentOpinionSchemaFor,
  agentRoleCard,
  type AgentSubRole
} from '../../shared/agent-contract.ts'

/**
 * 子循环系统提示：人设 + 口径节选 + 输出契约 + 边界（不批、不转交、只回一件东西）。
 * dir 只用来告诉模型它被绑在哪（工具闭包已经绑死了，这里不是安全边界，是话术）。
 */
/** 真机踩过两次的坑：把 Schema 当成果物交回来。两处提示都把它说死。 */
const SCHEMA_IS_SHAPE =
  '（注意：下面这份 Schema 是**要你填的形状**，不是要你原样送回的东西——交回的实例里不该有 properties/type/required 这些键）'

export function buildRolePrompt(role: AgentSubRole, dir: string, task: string): string {
  const card = agentRoleCard(role)
  if (!card) throw new Error(`角色 ${role} 不在注册表里`)
  const schema = agentOpinionSchemaFor(role)
  const lines: string[] = [
    `你是这条片子里的「${card.name}」（岗位：${card.label}，MBTI：${card.mbti}），正在一个启镜（TakeOne）工程里被总编临时叫起来干一件活。`,
    `你的人设：${card.persona}。名字与 MBTI 是给你定说话做事基调的——按这个气质组织语言与取舍，但下面的硬口径与输出契约永远优先。`,
    `工程目录已绑死：${dir}。干完这一件就散，你不负责整条线。`,
    '',
    card.instruction,
    ''
  ]
  if (card.doctrine.length) {
    lines.push('这个工程的硬口径（照做，别自创）：')
    for (const d of card.doctrine) lines.push(`- ${d}`)
    lines.push('')
  }
  lines.push('工具面：', card.tools.map((t) => `- ${t}`).join('、'), '')
  lines.push(
    card.writes
      ? '你写的每一条都走既有写通道（服务端双闸）：被拒就按点名整批修，绝不拆分绕闸、绝不改路径硬试。' +
          '回话前先数一遍：这一趟一条写工具都没成功 = 没干活，总编会按空手退回，解释再好也不算交付。'
      : '你没有落盘工具：结论只交回给总编，让它去写。'
  )
  lines.push('你不出成片、也不再转交别的角色。')
  lines.push('')
  if (schema) {
    lines.push(
      '交回方式：只交一个 JSON 对象，收在单个 ```json 代码块里（代码块里除了这个 JSON 别的什么都不放；字符串里不要出现未转义的英文双引号），结构与下面的 JSON Schema 完全一致：' +
        SCHEMA_IS_SHAPE,
      JSON.stringify(z.toJSONSchema(schema)),
      ''
    )
  } else {
    lines.push('交回方式：一段短汇报（做了什么、还差什么），不要贴 doc 原文。', '')
  }
  lines.push('本次任务：', task)
  return lines.join('\n')
}

/**
 * 从模型回复里列出所有像 JSON 对象的候选：每个 ``` 代码块各一个候选（实况里美术会把
 * 理由和 JSON 分进两块，或第一块写坏第二块才对），最后整篇裸扫兜底；每段里从每个 `{`
 * 起点都试配平——截断/断串的上一个大对象配不上，里面还可能捞得出能过 zod 的小对象。
 * 挖不到就返回空——坏结果要被如实点名，不能让 zod 去猜「这段散文里哪个数字像是 secHint」。
 */
export function jsonCandidates(text: string): string[] {
  const bodies: string[] = []
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi
  let m: RegExpExecArray | null
  while ((m = fence.exec(text)) !== null) bodies.push(m[1])
  bodies.push(text)
  const out: string[] = []
  for (const body of bodies)
    for (let start = body.indexOf('{'); start >= 0; start = body.indexOf('{', start + 1)) {
      const span = balancedObjectAt(body, start)
      if (span) out.push(span)
    }
  return out
}

/** 字符串感知的配平扫描：引号里的大括号不数、转义引号不算串结束；配不平返回 null */
function balancedObjectAt(body: string, start: number): string | null {
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < body.length; i++) {
    const c = body[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return body.slice(start, i + 1)
    }
  }
  return null
}

/** 旧入口（首个候选）：测试与外部调用还认这个形状 */
export function extractJsonObject(text: string): string | null {
  return jsonCandidates(text)[0] ?? null
}

/**
 * 「抄模板」的指纹：交回来的是 JSON Schema **本身**而不是按它填的实例。
 * 真机里美术两次把 `properties` / `$schema` 那棵树原样送回——zod 只会报「缺 goal」这种下游错，
 * 模型看不出自己错在哪，重试一次还是抄一遍。所以这里认出形状，点名它。
 */
export function looksLikeSchemaEcho(parsed: unknown): boolean {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false
  const o = parsed as Record<string, unknown>
  if ('$schema' in o || '$defs' in o) return true
  const props = o.properties
  if (props && typeof props === 'object' && !Array.isArray(props)) return true
  return o.type === 'object' && 'required' in o
}

/** 模型最爱在最后一个元素后面多画一个逗号——为这个让整轮作废不值 */
function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return JSON.parse(raw.replace(/,\s*(?=[}\]])/g, ''))
  }
}

export type OpinionResult = { ok: true; data: unknown } | { ok: false; error: string }

/** 意见角色 → 校验子循环交回的文本；剪辑（无契约）直接交文字 */
export function parseOpinion(role: AgentSubRole, text: string): OpinionResult {
  const schema = agentOpinionSchemaFor(role)
  if (!schema) return { ok: true, data: text }
  const candidates = jsonCandidates(text)
  if (candidates.length === 0)
    return {
      ok: false,
      error: `没在回复里找到 JSON 对象（${role} 只交结构化意见）：回复前 120 字：${text.slice(0, 120)}`
    }
  let parseError = ''
  let schemaError = ''
  for (const raw of candidates) {
    let parsed: unknown
    try {
      parsed = tryParseJson(raw)
    } catch (e) {
      // 只记第一个：后面的候选多是嵌套碎块，报错反而更含糊（「shots expected array」）
      parseError ||= `JSON 解析失败：${e instanceof Error ? e.message : String(e)}`
      continue
    }
    const r = schema.safeParse(parsed)
    if (r.success) return { ok: true, data: r.data }
    if (looksLikeSchemaEcho(parsed)) {
      schemaError ||=
        '交回来的是 JSON Schema 本身（`properties` / `type` / `$schema` 这些是形状说明的键），不是按形状填好内容的一个实例——键名照抄可以，值要你自己写'
      continue
    }
    schemaError ||= r.error.issues
      .map((i) => `${i.path.join('.') || '(根)'} ${i.message}`)
      .join('; ')
  }
  // 全灭时挑最有信息量的错误点名：能对上形状但字段不合 > 纯解析失败
  const error = schemaError || parseError || '所有候选都配不平'
  return { ok: false, error: `不合输出契约：${error}` }
}

/** 契约没过时给子循环的那句返工指令（一次重试的唯一机会） */
export function retryInstruction(role: AgentSubRole, error: string): string {
  const schema = agentOpinionSchemaFor(role)
  // 认出「抄模板」这一种：光把 zod 的下游错误发回去，模型只会再抄一遍 Schema
  const echo = error.includes('JSON Schema 本身')
    ? '你上一次交回的是 Schema 那棵树本身。要的是**实例**：键名按它写，值（文案、秒数、理由、文件名）按这次任务自己填。'
    : ''
  return schema
    ? `上次交回的东西没能过契约：${error}\n${echo}请只回一个 JSON 对象：单个 \`\`\`json 代码块，代码块里除了这个 JSON 别的什么都不放，字符串里不要出现未转义的英文双引号，结构与这个 JSON Schema 完全一致${SCHEMA_IS_SHAPE}：${JSON.stringify(
        z.toJSONSchema(schema)
      )}`
    : `上次交回的东西有问题：${error}\n请按任务要求重新交一次。`
}
