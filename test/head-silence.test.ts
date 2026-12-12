import { test } from 'node:test'
import assert from 'node:assert/strict'
import { headSilenceFromMono, roundAudioOffsetSec } from '../src/shared/head-silence.ts'

const RATE = 16_000

function silence(sec: number): Float32Array {
  return new Float32Array(Math.round(sec * RATE))
}

function tone(sec: number, amp = 0.5): Float32Array {
  return new Float32Array(Math.round(sec * RATE)).fill(amp)
}

function concat(...parts: Float32Array[]): Float32Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Float32Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

test('headSilence：10ms 帧首次越过 -50 dBFS 即人声起点', () => {
  const samples = concat(silence(0.2), tone(0.4))
  assert.equal(headSilenceFromMono(samples, RATE), 0.2)
})

test('headSilence：全静音按 1s 封顶（坏文件不吞整段）', () => {
  assert.equal(headSilenceFromMono(silence(3), RATE), 1)
})

test('headSilence：短于封顶的全静音按实际长度返回', () => {
  assert.equal(headSilenceFromMono(silence(0.5), RATE), 0.5)
})

test('headSilence：阈值以下的底噪不算人声', () => {
  const noise = new Float32Array(RATE).fill(0.001) // 约 -60 dBFS
  assert.equal(headSilenceFromMono(noise, RATE), 1)
})

test('headSilence：空输入/非法采样率回 0，帧长可调', () => {
  assert.equal(headSilenceFromMono([], RATE), 0)
  assert.equal(headSilenceFromMono(tone(0.1), 0), 0)
  // 20ms 帧：0.19s 静音 + 声音 → 向下取整到 0.18
  const samples = concat(silence(0.19), tone(0.2))
  assert.equal(headSilenceFromMono(samples, RATE, { frameMs: 20 }), 0.18)
})

test('roundAudioOffsetSec：非负、3 位小数', () => {
  assert.equal(roundAudioOffsetSec(0.18300000000000002), 0.183)
  assert.equal(roundAudioOffsetSec(-0.4), 0)
})
