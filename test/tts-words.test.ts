import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateWordTimings, silentDurationSec } from '../src/shared/tts-words.ts'

test('estimateWordTimings：汉字逐字、标点不成词，均匀铺满时长', () => {
  // '你好，世界' 5 个字符 → 时长 5/4 = 1.25s；4 个词各 0.3125s
  const r = estimateWordTimings('你好，世界')
  assert.equal(r.durationSec, 1.25)
  assert.deepEqual(
    r.words.map((w) => w.w),
    ['你', '好', '世', '界']
  )
  assert.equal(r.words[0].start, 0)
  assert.equal(r.words[r.words.length - 1].end, 1.25)
  for (let i = 1; i < r.words.length; i++) assert.equal(r.words[i].start, r.words[i - 1].end)
})

test('estimateWordTimings：拉丁词整块、空格忽略', () => {
  const r = estimateWordTimings('AI 视频')
  assert.deepEqual(
    r.words.map((w) => w.w),
    ['AI', '视', '频']
  )
})

test('estimateWordTimings：startSec 平移（追加落位口径）', () => {
  const r = estimateWordTimings('你好', { startSec: 4 })
  // 2 字 / 4 cps = 0.5s，被 0.6s 下限抬起 → 每词 0.3s
  assert.equal(r.words[0].start, 4)
  assert.equal(r.words[0].end, 4.3)
})

test('estimateWordTimings：纯标点回退成一个词，不产出空词表', () => {
  const r = estimateWordTimings('……')
  assert.equal(r.words.length, 1)
  assert.equal(r.words[0].w, '……')
})

test('silentDurationSec：0.6s 下限、30s 上限', () => {
  assert.equal(silentDurationSec('好'), 0.6)
  assert.equal(silentDurationSec('字'.repeat(400)), 30)
  assert.equal(silentDurationSec('字'.repeat(40)), 10)
})
