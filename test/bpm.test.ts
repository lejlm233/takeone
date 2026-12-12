/**
 * 拍实测的契约边界（不起 ffmpeg）：解码后的判定与取整口径在这里锁死，
 * 真机解码链路（ffmpeg 在不在、能不能读出拍）走验收，与 ffmpeg-post 单测同约定。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeToBpmProbe } from '../src/main/project/bpm.ts'
import { MIN_BPM_CONFIDENCE, type BpmResult } from '../src/shared/bpm-detect.ts'

const base: BpmResult = {
  bpm: 123.678,
  beatSec: 0.4851998,
  firstBeatSec: 0.1123456,
  confidence: 0.8,
  analyzedSec: 46.45
}

test('probeToBpmProbe：测出来就回 bpm/拍长/相位，全部按落库口径取整', () => {
  const p = probeToBpmProbe(base)
  assert.equal(p.ok, true)
  assert.equal(p.bpm, 123.7)
  assert.equal(p.beatSec, 0.4852)
  assert.equal(p.firstBeatSec, 0.112)
  assert.equal(p.confidence, 0.8)
  assert.equal(p.analyzedSec, 46.5)
  assert.equal(p.reason, undefined)
})

test('probeToBpmProbe：没测出拍回 ok:false 并点名回退口径', () => {
  for (const p of [probeToBpmProbe(undefined), probeToBpmProbe(undefined)]) {
    assert.equal(p.ok, false)
    assert.ok(p.reason && p.reason.includes('124'))
    assert.equal(p.bpm, undefined)
  }
})

test('probeToBpmProbe：置信度不够不算测出来（数照给，让调用方看得见）', () => {
  const p = probeToBpmProbe({ ...base, confidence: MIN_BPM_CONFIDENCE / 2 })
  assert.equal(p.ok, false)
  assert.equal(p.bpm, 123.7)
  assert.ok(p.reason && p.reason.includes('置信度'))
})
