/**
 * pi 适配层：本机 OpenAI 兼容代理（Magpie / OpenCode 网关）必须收到 OpenCode 方言的推理控制。
 * 真机踩坑：发 `reasoning_effort:'off'` 代理不认 → 默认高推理吞掉全部输出，正文为空；
 * OpenCode 同一个 key 连跑两小时，因为它发的是 `reasoning:{effort:'low'}`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRunTarget } from '../src/main/agent/pi.ts'
import type { AgentSettings } from '../src/shared/settings-schema.ts'

function cfg(baseUrl: string, thinking: 'off' | 'low' = 'off'): AgentSettings {
  return {
    provider: 'openai' as const,
    models: [
      {
        id: 'm1',
        label: 'm1',
        model: 'trae-cn/deepseek-v4.1-flash',
        baseUrl,
        apiKey: 'x',
        thinking,
        thinkingLevels: ['off', 'low', 'medium', 'high']
      }
    ],
    defaultModelId: 'm1'
  }
}

async function capture(
  baseUrl: string,
  thinking: 'off' | 'low' = 'off'
): Promise<Record<string, unknown>> {
  const bodies: string[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      bodies.push(body)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(
        'data: {"id":"x","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n'
      )
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const port = (server.address() as { port: number }).port
    const target = await createRunTarget(cfg(baseUrl.replace('__PORT__', String(port)), thinking))
    const stream = target.streamFn(target.model, {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      systemPrompt: '',
      tools: []
    } as never)
    await (stream as unknown as AsyncIterable<unknown>)[Symbol.asyncIterator]().next()
    return JSON.parse(bodies[0] ?? '{}') as Record<string, unknown>
  } finally {
    server.close()
  }
}

test('本机代理 + thinking=off：真关推理，不发 reasoning 字段', async () => {
  const body = await capture('http://127.0.0.1:__PORT__/v1')
  assert.equal(
    body.reasoning,
    undefined,
    'off 不能映射成 low，否则推理型模型会把输出预算全烧在思考上'
  )
  assert.equal(body.reasoning_effort, undefined, '这个字段代理不认，发了等于没发')
})

test('本机代理 + thinking=low：仍走 OpenCode 方言 reasoning:{effort:low}', async () => {
  const body = await capture('http://127.0.0.1:__PORT__/v1', 'low')
  assert.deepEqual(body.reasoning, { effort: 'low' })
  assert.equal(body.reasoning_effort, undefined)
})
