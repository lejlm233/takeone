import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  compactTranscript,
  estimateTokens,
  isCompactionThrashing,
  transcriptTokens
} from '../src/main/agent/compact.ts'
import type { AgentMessage } from '@earendil-works/pi-agent-core'

/** 测试只关心结构，字段齐到 pi 能读即可 */
const user = (text: string): AgentMessage =>
  ({ role: 'user', content: text, timestamp: 1 }) as unknown as AgentMessage
const assistant = (text: string, calls: unknown[] = []): AgentMessage =>
  ({
    role: 'assistant',
    content: [{ type: 'text', text }, ...calls],
    api: 'openai-completions',
    provider: 'test',
    model: 'test-model',
    usage: { input: 0, output: 0, totalTokens: 0 },
    stopReason: 'endTurn',
    timestamp: 1
  }) as unknown as AgentMessage
const call = (id: string, name: string, args: unknown): unknown => ({
  type: 'toolCall',
  id,
  name,
  arguments: args
})
const result = (id: string, name: string, text: string, image?: boolean): AgentMessage =>
  ({
    role: 'toolResult',
    toolCallId: id,
    toolName: name,
    content: image
      ? [
          { type: 'text', text: '一帧画面' },
          { type: 'image', data: 'A'.repeat(40_000), mimeType: 'image/jpeg' }
        ]
      : [{ type: 'text', text }],
    isError: false,
    timestamp: 1
  }) as unknown as AgentMessage

const long = '源码行'.repeat(4000)

test('没超预算：原样返回同一个数组，不制造副本', () => {
  const msgs = [user('你好'), assistant('好'), result('c1', 'read_studio_file', '短文本')]
  const r = compactTranscript(msgs, { maxTokens: 10_000, keepRecent: 4 })
  assert.equal(r.messages, msgs)
  assert.equal(r.stats.stubbedResults, 0)
  assert.equal(r.stats.droppedGroups, 0)
})

test('超预算：旧工具回执压成一行，尾部 keepRecent 条原样不动', () => {
  const msgs: AgentMessage[] = [user('做一条片')]
  for (let i = 0; i < 8; i++) {
    msgs.push(assistant(`第 ${i} 步`, [call(`c${i}`, 'read_studio_file', { file: 'index.html' })]))
    msgs.push(result(`c${i}`, 'read_studio_file', long))
  }
  const keepRecent = 4
  // 只压回执就够（约 24k 估算 token），不触发整组丢弃——这条用例钉的是第一轮
  const r = compactTranscript(msgs, { maxTokens: 40_000, keepRecent })
  assert.ok(r.messages !== msgs, '超预算必须换一份给模型')
  assert.ok(r.stats.stubbedResults > 0, '旧回执要被压缩')
  assert.equal(r.stats.droppedGroups, 0, '压完已在预算内，不该再丢组')
  assert.ok(r.stats.afterTokens < r.stats.beforeTokens, '压缩后估算 token 必须下降')
  // 尾部四条保持原对象：正在做的那几步不能被压
  const tailBefore = msgs.slice(-keepRecent)
  const tailAfter = r.messages.slice(-keepRecent)
  assert.deepEqual(tailAfter, tailBefore)
  // 旧回执里那行说明在；长文本只剩尾部保留的那两条，不再有八条
  const flat = JSON.stringify(r.messages)
  assert.match(flat, /旧工具结果已压缩/)
  const survived = flat.split(long).length - 1
  assert.ok(survived <= keepRecent / 2, `旧的长文本只该留在尾部保留的回执里（实际 ${survived} 条）`)
})

test('旧 assistant 的大块工具参数压成 compressed，工具调用仍与回执成对', () => {
  const msgs: AgentMessage[] = [
    user('写画面'),
    assistant('写 index.html', [
      call('c1', 'write_studio_file', { file: 'index.html', text: long })
    ]),
    result('c1', 'write_studio_file', '已整份覆盖 index.html'),
    assistant('写 timeline.js', [
      call('c2', 'write_studio_file', { file: 'timeline.js', text: long })
    ]),
    result('c2', 'write_studio_file', '已整份覆盖 timeline.js')
  ]
  const r = compactTranscript(msgs, { maxTokens: 2_000, keepRecent: 2 })
  assert.ok(r.stats.stubbedCalls >= 1, '旧的大块写盘参数要被压')
  const oldAssistant = r.messages.find(
    (m) =>
      m.role === 'assistant' &&
      (
        m as unknown as { content: Array<{ type: string; name?: string; arguments?: unknown }> }
      ).content.some((b) => b.type === 'toolCall' && b.name === 'write_studio_file')
  ) as unknown as { content: Array<{ type: string; id?: string; arguments?: unknown }> }
  const oldCall = oldAssistant.content.find((b) => b.type === 'toolCall')
  assert.deepEqual(oldCall?.arguments, { compressed: true })
  // 回执还在（id 没丢）：结构合法，不会出现孤儿 toolResult
  const ids = r.messages
    .filter((m) => m.role === 'toolResult')
    .map((m) => (m as unknown as { toolCallId: string }).toolCallId)
  assert.deepEqual(ids.sort(), ['c1', 'c2'])
})

test('旧结果里的图片换成占位：base64 不再反复占窗口', () => {
  const msgs: AgentMessage[] = []
  for (let i = 0; i < 6; i++) {
    msgs.push(assistant(`看帧 ${i}`, [call(`c${i}`, 'see_frame', { ref: '@media/a.mp4' })]))
    msgs.push(result(`c${i}`, 'see_frame', '', true))
  }
  const r = compactTranscript(msgs, { maxTokens: 2_000, keepRecent: 2 })
  const flat = JSON.stringify(r.messages)
  assert.match(flat, /旧图片已省略|旧工具结果已压缩/)
  // 只有尾部最新那一条能带图；旧图的 base64 不能留在请求里
  const images = flat.split('"type":"image"').length - 1
  assert.ok(images <= 1, `旧图片应被压掉（还剩 ${images} 张）`)
})

test('压完仍超预算：丢掉最旧的消息组，但保留 system、第一条用户诉求与最近两组', () => {
  const system = { role: 'system', content: '系统提示', timestamp: 0 } as unknown as AgentMessage
  const msgs: AgentMessage[] = [system, user('原始诉求：做一条 20 秒片')]
  for (let i = 0; i < 12; i++) {
    msgs.push(assistant(`回合 ${i}`, [call(`c${i}`, 'read_studio_file', {})]))
    msgs.push(result(`c${i}`, 'read_studio_file', long))
  }
  const r = compactTranscript(msgs, { maxTokens: 3_000, keepRecent: 2 })
  assert.ok(r.stats.droppedGroups > 0, '只压内容不够时必须整组丢')
  const roles = r.messages.map((m) => m.role)
  assert.equal(roles[0], 'system')
  assert.equal(r.messages[1]?.role, 'user')
  assert.match(JSON.stringify(r.messages[1]?.content), /原始诉求/)
  assert.match(JSON.stringify(r.messages), /更早的对话已压缩/)
  assert.ok(transcriptTokens(r.messages) <= r.stats.beforeTokens)
})

test('集成式摘要：保留目标/已完成/下一步/相关文件/阻塞，不再只丢一句占位', () => {
  const system = { role: 'system', content: '系统提示', timestamp: 0 } as unknown as AgentMessage
  const msgs: AgentMessage[] = [
    system,
    user('原始诉求：做一条 45 秒宣传片，近黑舞台，焦点在角色分工')
  ]
  for (let i = 0; i < 3; i++) {
    msgs.push(
      assistant(`第 ${i} 步：决定用 dark-keynote；下一步写 timeline.js`, [
        call(`c${i}`, 'write_studio_file', { file: 'studio/timeline.js', text: '内容' })
      ])
    )
    msgs.push(result(`c${i}`, 'write_studio_file', '写失败：磁盘已满', undefined))
  }
  const r = compactTranscript(msgs, { maxTokens: 20, keepRecent: 1 })
  const flat = JSON.stringify(r.messages)
  assert.match(flat, /更早的对话已压缩/, '旧提示仍在，既有断言与 UI 口径不破')
  for (const section of ['目标', '已完成', '下一步', '相关文件', '阻塞'])
    assert.match(flat, new RegExp(section), `摘要必须含 ${section} 节`)
  assert.match(flat, /45 秒宣传片/, '原始诉求进了目标节')
  assert.match(flat, /timeline\.js/, '相关文件留下可重读的路径')
  assert.match(flat, /磁盘已满/, '阻塞原因不能被丢掉')
})

test('工具输出压缩保留头尾，不把错误和溢出文件路径一起丢掉', () => {
  const head = '错误出现在开头：'.repeat(200)
  const tail = 'FAILED: 最后一行才是根因'.repeat(200)
  const m = result('c1', 'run_build', head + 'X'.repeat(4000) + tail) as unknown as {
    content: Array<{ text: string }>
  }
  const compacted = compactTranscript(
    [
      user('做片'),
      assistant('跑一次', [call('c0', 'run_build', {})]),
      m as unknown as AgentMessage,
      assistant('再跑一次', [call('c1', 'run_build', {})]),
      result('c1', 'run_build', '短结果')
    ],
    { maxTokens: 10, keepRecent: 2 }
  )
  const stub = compacted.messages.find((x) => x.role === 'toolResult') as unknown as {
    content: Array<{ text: string }>
  }
  assert.match(stub.content[0]?.text ?? '', /错误出现在开头|失败/)
  assert.match(stub.content[0]?.text ?? '', /FAILED|末尾/)
  assert.ok((stub.content[0]?.text.length ?? 0) < 4000, '中段被裁掉，不再整份占窗口')
})

test('keepRecentTokens：按 token 保留近期上下文，不只按条数', () => {
  const msgs: AgentMessage[] = [user('做片')]
  for (let i = 0; i < 12; i++) {
    msgs.push(assistant(`第 ${i} 步`, [call(`c${i}`, 'read_studio_file', {})]))
    msgs.push(result(`c${i}`, 'read_studio_file', long))
  }
  const countOnly = compactTranscript(msgs, { maxTokens: 40_000, keepRecent: 2 })
  const byTokens = compactTranscript(msgs, {
    maxTokens: 40_000,
    keepRecent: 2,
    keepRecentTokens: 20_000
  })
  const survived = (r: typeof countOnly): number =>
    JSON.stringify(r.messages).split(long).length - 1
  assert.ok(survived(byTokens) > survived(countOnly), '按 token 保留应让更多近期工具回执保持原样')
})

test('压缩抖动熔断：3 次压缩挤在 3 回合内判 true，拉开则 false', () => {
  assert.equal(isCompactionThrashing([1, 2, 3], 4), true)
  assert.equal(isCompactionThrashing([1, 2, 3], 8), false)
  assert.equal(isCompactionThrashing([1, 2], 3), false)
})

test('估算口径：中文按字、英文按四字符，图片按张', () => {
  assert.equal(estimateTokens('中文十个字中文十个字'), 10)
  assert.equal(estimateTokens('abcd'), 1)
  assert.equal(estimateTokens(''), 0)
})
