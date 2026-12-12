/**
 * M20 模型识别与压缩预算门禁：
 * 各家窗口/思考档不同，识别结果决定「角色页给哪些档」「按窗口的几成压缩」。
 * 这里钉的是**纯函数**（表里数值是示例报价，改动表时要一起改期望值）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clampThinkingLevel,
  contextWindowOf,
  detectModelPreset,
  FALLBACK_CONTEXT_WINDOW,
  normalizeModelKey,
  resolveCompactBudget,
  thinkingLevelsOf
} from '../src/shared/model-catalog.ts'
import type { AgentModel } from '../src/shared/settings-schema.ts'

const entry = (patch: Partial<AgentModel>): AgentModel => ({ id: 'm1', label: 'x', ...patch })

test('识别：展示名 / 模型 id / 服务地址任一命中都能认出系列', () => {
  // 用户原话里的写法：DeepSeek v4.1 Flash
  const deepseek = detectModelPreset('DeepSeek v4.1 Flash')
  assert.equal(deepseek?.key, 'deepseek')
  assert.equal(deepseek?.contextWindow, 131_072)
  assert.deepEqual(deepseek?.thinkingLevels, ['off', 'low', 'medium', 'high'])

  assert.equal(detectModelPreset('deepseek-reasoner')?.key, 'deepseek')
  assert.equal(detectModelPreset('gpt-5-mini')?.key, 'openai-gpt-5')
  assert.equal(detectModelPreset('gpt-4o-mini')?.key, 'openai-gpt-4')
  assert.equal(detectModelPreset('claude-sonnet-4-5')?.key, 'anthropic')
  assert.equal(detectModelPreset('gemini-2.5-pro')?.key, 'google')
  assert.equal(detectModelPreset('qwen3-max')?.key, 'qwen')
  assert.equal(detectModelPreset('kimi-k2')?.key, 'kimi')
  assert.equal(detectModelPreset('glm-4.6')?.key, 'glm')
  assert.equal(detectModelPreset('doubao-seed-1.6')?.key, 'doubao')

  // 只有地址也能认：自建网关域名里带厂商名很常见
  assert.equal(detectModelPreset('', 'https://api.deepseek.com/v1')?.key, 'deepseek')
  // 认不出就老实回 null（调用方按 128k / 全档兜底，界面上明说）
  assert.equal(detectModelPreset('my-local-llm'), null)
  assert.equal(detectModelPreset(''), null)
})

test('识别：归一与词边界，别让短 token 抢长 token 的命中', () => {
  assert.equal(normalizeModelKey('DeepSeek V4.1 Flash'), 'deepseek-v4-1-flash')
  assert.equal(normalizeModelKey('  GPT-4o / mini  '), 'gpt-4o-mini')
  // gpt-4o 与 gpt-4o-mini 同系列：更长的那条不该误认成别的系列
  assert.equal(detectModelPreset('gpt-4o-mini')?.key, detectModelPreset('gpt-4o')?.key)
  // 词边界：o3 不能把 grok-3 之类吃掉（表里没有 o3 命中就该是别的系列或 null）
  assert.notEqual(detectModelPreset('grok-3')?.key, 'openai-o')
})

test('思考档范围：条目显式 > 识别目录 > 全档；窗口同口径', () => {
  // 老条目没填新字段：按 model 识别出 1M 的 Gemini
  const gemini = entry({ model: 'gemini-2.5-pro' })
  assert.equal(contextWindowOf(gemini), 1_048_576)
  assert.deepEqual(thinkingLevelsOf(gemini), ['off', 'low', 'medium', 'high'])

  // GPT-4o 这类非推理模型只有「关」：角色页不会摆出高/中/低骗人
  assert.deepEqual(thinkingLevelsOf(entry({ model: 'gpt-4o' })), ['off'])

  // 用户手填的值永远优先（自建端点可能和目录对不上）
  const custom = entry({
    model: 'gemini-2.5-pro',
    contextWindow: 32_000,
    thinkingLevels: ['off', 'high']
  })
  assert.equal(contextWindowOf(custom), 32_000)
  assert.deepEqual(thinkingLevelsOf(custom), ['off', 'high'])

  // 什么都没有：128k + 全档
  assert.equal(contextWindowOf(undefined), FALLBACK_CONTEXT_WINDOW)
  assert.equal(thinkingLevelsOf(undefined).length, 5)
})

test('降档：超范围往低找，找不到就关（不往高抬，别偷偷变贵）', () => {
  assert.equal(clampThinkingLevel('high', ['off', 'low', 'medium']), 'medium')
  // 「极简」的下一档是「关」而不是「低」：低比极简更费，不能借降档偷偷加钱
  assert.equal(clampThinkingLevel('minimal', ['off', 'low', 'high']), 'off')
  assert.equal(clampThinkingLevel('medium', ['off', 'minimal']), 'minimal')
  assert.equal(clampThinkingLevel('high', ['off']), 'off')
  assert.equal(clampThinkingLevel('medium', ['off', 'low', 'medium', 'high']), 'medium')
  assert.equal(clampThinkingLevel(undefined, ['off', 'high']), 'off')
})

test('压缩预算：绝对上限 > 窗口×比例 > 规则表；比例按该模型自己的窗口折算', () => {
  const rule = { maxTokens: 60_000, keepRecent: 10 }
  // 没配 = 规则表
  assert.deepEqual(resolveCompactBudget({}, undefined, rule), {
    maxTokens: 60_000,
    keepRecent: 10,
    source: 'rule'
  })
  // 50% × 128k = 64k（不是把 1M 模型也按 60k 压）
  const half = resolveCompactBudget({ compact: { ratio: 0.5 } }, entry({ model: 'gpt-4o' }), rule)
  assert.equal(half.maxTokens, 64_000)
  assert.equal(half.source, 'ratio')
  // 同一比例套 1M 窗口：512k
  const big = resolveCompactBudget(
    { compact: { ratio: 0.5 } },
    entry({ model: 'gemini-2.5-pro' }),
    rule
  )
  assert.equal(big.maxTokens, 524_288)
  // 绝对上限盖过比例；keepRecent 单独覆盖
  const explicit = resolveCompactBudget(
    { compact: { ratio: 0.5, maxTokens: 30_000, keepRecent: 4 } },
    entry({ model: 'gemini-2.5-pro' }),
    rule
  )
  assert.deepEqual(explicit, { maxTokens: 30_000, keepRecent: 4, source: 'explicit' })
})
