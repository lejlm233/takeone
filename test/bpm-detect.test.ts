/**
 * BPM 分析单测：合成节拍轨是唯一起点——真曲没有 ground truth，测不了相位与倍频。
 * 口径：`clickTrack` 造理想拍（严格 BPM、可选起拍偏移、可选底噪），断言回收的
 * 拍长/相位/置信度。倍频歧义与纯静音是两条最容易被「看起来能跑」糊过去的坑，单列。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MIN_BPM,
  MAX_BPM,
  bpmFromMono,
  estimateBeatSec,
  onsetStrength,
  roundBpm
} from '../src/shared/bpm-detect.ts'

const SR = 44_100

/** 理想拍轨：每拍一个 60Hz 低频冲击（指数衰减），可选持续白噪声垫底 */
function clickTrack(bpm: number, seconds: number, firstBeatSec = 0, noise = 0): Float32Array {
  const n = Math.round(SR * seconds)
  const out = new Float32Array(n)
  const beat = 60 / bpm
  const decay = Math.exp(-1 / (0.02 * SR))
  for (let k = 0; SR * (firstBeatSec + k * beat) < n; k++) {
    const at = Math.round((firstBeatSec + k * beat) * SR)
    let amp = 0.9
    for (let i = at; i < n && amp > 1e-3; i++) {
      // 60Hz 正弦 + 指数衰减 ≈ kick
      out[i] += amp * Math.sin((2 * Math.PI * 60 * (i - at)) / SR)
      amp *= decay
    }
  }
  if (noise > 0) {
    let seed = 12345
    for (let i = 0; i < n; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      out[i] += ((seed / 0x7fffffff) * 2 - 1) * noise
    }
  }
  return out
}

test('理想拍轨：124 BPM 的拍长被原样回收', () => {
  const r = bpmFromMono(clickTrack(124, 20), SR)
  assert.ok(r, '不该返回 undefined')
  assert.ok(Math.abs(r.bpm - 124) < 1, `实测 ${r.bpm.toFixed(2)}`)
  assert.ok(Math.abs(r.beatSec - 60 / 124) < 0.02)
  assert.ok(r.confidence > 0.3, `置信度偏低：${r.confidence}`)
})

test('慢速与快速：区间端点内各测一次', () => {
  for (const bpm of [MIN_BPM + 4, 90, 150, MAX_BPM - 4]) {
    const r = bpmFromMono(clickTrack(bpm, 20), SR)
    assert.ok(r, `${bpm} BPM 测不出来`)
    assert.ok(Math.abs(r.bpm - bpm) <= 2, `期望 ${bpm}，实测 ${r.bpm.toFixed(2)}`)
  }
})

test('相位：起拍不在 0 秒时 firstBeatSec 跟上偏移', () => {
  const r = bpmFromMono(clickTrack(120, 20, 0.45), SR)
  assert.ok(r)
  const beat = 60 / r.bpm
  const err = Math.abs((((r.firstBeatSec - 0.45) % beat) + beat) % beat)
  assert.ok(Math.min(err, beat - err) < 0.08, `相位偏了：${r.firstBeatSec.toFixed(3)}`)
})

test('倍频歧义：2 分拍 + 4 分拍叠加仍按主拍走', () => {
  // 主拍 100，另在每拍中点放一个弱 hit（能量 0.4）——网格该落在 100 而不是 200
  const n = Math.round(SR * 20)
  const out = clickTrack(100, 20)
  const beat = 60 / 100
  const decay = Math.exp(-1 / (0.015 * SR))
  for (let k = 0; SR * ((k + 0.5) * beat) < n; k++) {
    const at = Math.round((k + 0.5) * beat * SR)
    let amp = 0.35
    for (let i = at; i < n && amp > 1e-3; i++) {
      out[i] += amp * Math.sin((2 * Math.PI * 90 * (i - at)) / SR)
      amp *= decay
    }
  }
  const r = bpmFromMono(out, SR)
  assert.ok(r)
  assert.ok(Math.abs(r.bpm - 100) <= 2, `落进倍频陷阱：${r.bpm.toFixed(2)}`)
})

test('纯静音 / 过短输入返回 undefined，不抛', () => {
  assert.equal(bpmFromMono(new Float32Array(SR * 5), SR), undefined)
  assert.equal(bpmFromMono(new Float32Array(0), SR), undefined)
  assert.equal(bpmFromMono(clickTrack(120, 0.2), SR), undefined)
})

test('底噪容忍：中等噪声垫底仍认出 120', () => {
  const r = bpmFromMono(clickTrack(120, 20, 0, 0.08), SR)
  assert.ok(r, '带噪输入不该直接放弃')
  assert.ok(Math.abs(r.bpm - 120) <= 3, `实测 ${r.bpm.toFixed(2)}`)
})

test('拍长下限：候选区间外的拍长不会被返回', () => {
  const env = onsetStrength(clickTrack(150, 15), SR)
  assert.ok(env.length >= 8)
  const beat = estimateBeatSec(env, SR, { minBpm: 60, maxBpm: 180 })
  assert.ok(beat !== undefined)
  assert.ok(beat >= 60 / 180 - 1e-9 && beat <= 60 / 60 + 1e-9)
})

test('高速端不缩水：整帧量化的 176 靠峰时回归修回真值', () => {
  // 自相关只能取整帧 lag，176BPM 会量化到 178.2；精修后应贴回真值
  const r = bpmFromMono(clickTrack(176, 20), SR)
  assert.ok(r)
  assert.ok(Math.abs(r.bpm - 176) < 0.5, `精修没起作用：${r.bpm.toFixed(2)}`)
  assert.ok(Math.abs(r.beatSec - 60 / 176) < 0.002)
})

test('roundBpm 到 0.1，供 doc 与 UI 展示', () => {
  assert.equal(roundBpm(123.678), 123.7)
  assert.equal(roundBpm(124), 124)
})
