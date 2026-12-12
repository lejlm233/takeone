/**
 * 模型端点超时自动重试：10 秒一次、10 轮重试、仍失败才停。
 * 这里只验策略（常量 + 重试次数 + 哪些错误值得重试），不真连任何端点。
 */
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  API_MAX_RETRIES,
  API_TIMEOUT_MS,
  createResilientFetch
} from '../src/main/agent/resilient-fetch.ts'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

function stubFetch(handler: (n: number) => Promise<Response>): { calls: () => number } {
  let calls = 0
  globalThis.fetch = (async () => {
    calls++
    return handler(calls)
  }) as typeof globalThis.fetch
  return { calls: () => calls }
}

test('常量：10 秒超时、10 轮重试', () => {
  assert.equal(API_TIMEOUT_MS, 10_000)
  assert.equal(API_MAX_RETRIES, 10)
})

test('网络失败先重试，恢复后就返回，不再多打', async () => {
  const f = stubFetch(async (n) => {
    if (n < 3) throw new Error('ECONNRESET')
    return new Response('ok', { status: 200 })
  })
  const res = await createResilientFetch()('https://example.test/v1/chat/completions')
  assert.equal(res.status, 200)
  assert.equal(f.calls(), 3)
})

test('10 轮都失败才停：错误点名重试轮数', async () => {
  const f = stubFetch(async () => {
    throw new Error('连不上')
  })
  await assert.rejects(
    createResilientFetch()('https://example.test/v1/chat/completions'),
    (e: unknown) => {
      assert.match(String(e), /重试 10 轮后停止/)
      assert.match(String(e), /连不上/)
      return true
    }
  )
  assert.equal(f.calls(), API_MAX_RETRIES + 1)
})

test('429 与 5xx 重试，4xx 原样返回', async () => {
  const flaky = stubFetch(async (n) =>
    n === 1 ? new Response('busy', { status: 429 }) : new Response('ok', { status: 200 })
  )
  assert.equal((await createResilientFetch()('https://example.test/x')).status, 200)
  assert.equal(flaky.calls(), 2)

  const client = stubFetch(async () => new Response('bad', { status: 401 }))
  assert.equal((await createResilientFetch()('https://example.test/x')).status, 401)
  assert.equal(client.calls(), 1, '鉴权失败不是临时故障，不重试')
})

test('用户取消立即透传，不重试', async () => {
  const f = stubFetch(async () => {
    throw new Error('do not call')
  })
  const controller = new AbortController()
  controller.abort(new Error('用户取消'))
  await assert.rejects(
    createResilientFetch()('https://example.test/x', { signal: controller.signal }),
    /用户取消/
  )
  assert.equal(f.calls(), 0)
})
