/**
 * 压缩触发预算必须跟着模型窗口走。
 *
 * 真机事故：规则表缺省 20 万 > 模型窗口 131072，compactTranscript 的
 * `before <= maxTokens` 直接原样返回，压缩从未触发，会话一路涨到把
 * max_tokens=64000 的输出全烧在推理上。这里钉住新的默认口径：
 * window − max(单次输出预算, 窗口 15%/至少 16k)。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCompactBudget } from '../src/shared/model-catalog.ts'
import type { AgentModel } from '../src/shared/settings-schema.ts'

const entry = (contextWindow: number): AgentModel => ({
  id: 'm1',
  label: 'm1',
  model: 'test-model',
  contextWindow,
  thinkingLevels: ['off', 'low', 'medium', 'high']
})
const fallback = { maxTokens: 200_000, keepRecent: 10 }

test('缺省预算：按模型窗口与输出预算折算，不套规则表的固定 20 万', () => {
  const b = resolveCompactBudget({}, entry(131_072), fallback, 64_000)
  // max(64000, 131072*15%=19660) = 64000
  assert.equal(b.maxTokens, 131_072 - 64_000)
  assert.equal(b.source, 'rule')

  const small = resolveCompactBudget({}, entry(131_072), fallback, 8_192)
  // 输出小于窗口 15% 时留 15%
  assert.equal(small.maxTokens, 131_072 - 19_660)
})

test('显式上限与比例仍然优先，比例按模型自己的窗口折算', () => {
  const explicit = resolveCompactBudget(
    { compact: { maxTokens: 50_000 } },
    entry(131_072),
    fallback,
    64_000
  )
  assert.deepEqual(explicit, { maxTokens: 50_000, keepRecent: 10, source: 'explicit' })
  const ratio = resolveCompactBudget({ compact: { ratio: 0.5 } }, entry(131_072), fallback, 64_000)
  assert.deepEqual(ratio, { maxTokens: 65_536, keepRecent: 10, source: 'ratio' })
})

test('窗口未知时退回规则表值，不让 undefined 把压缩关掉', () => {
  const b = resolveCompactBudget({}, undefined, fallback, 64_000)
  assert.equal(b.maxTokens, 200_000)
  assert.equal(b.source, 'rule')
})
