import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDigest } from '../src/main/agent/tools.ts'

test('出片结果减量：qa.raw 换成尾段，结构与计数不动', () => {
  const raw = 'x'.repeat(20_000) + 'TAIL'
  const result = {
    ok: true,
    logPath: 'build.log',
    qa: {
      ok: true,
      checks: [{ id: 'duration', status: 'pass' }],
      passCount: 1,
      raw
    },
    deliverable: { mp4: 'out/final.mp4' }
  }
  const d = buildDigest(result) as typeof result & {
    qa: { raw?: string; rawTail: string; rawChars: number; rawOmitted: boolean }
  }
  assert.equal(d.qa.raw, undefined)
  assert.equal(d.qa.rawChars, 20_004)
  assert.equal(d.qa.rawOmitted, true)
  assert.equal(d.qa.rawTail.length, 2400)
  assert.ok(d.qa.rawTail.endsWith('TAIL'))
  assert.deepEqual(d.qa.checks, result.qa.checks)
  assert.equal(d.deliverable.mp4, 'out/final.mp4')
})

test('短 raw 留全文；没有 raw 的对象原样返回', () => {
  const short = buildDigest({ qa: { raw: 'short', passCount: 0 } }) as unknown as {
    qa: { raw?: string; rawTail: string; rawOmitted: boolean }
  }
  assert.equal(short.qa.raw, undefined)
  assert.equal(short.qa.rawTail, 'short')
  assert.equal(short.qa.rawOmitted, false)

  const plain = { ok: true }
  assert.equal(buildDigest(plain), plain)
  assert.equal(buildDigest('x'), 'x')
})
