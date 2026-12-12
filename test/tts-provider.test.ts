import { test } from 'node:test'
import assert from 'node:assert/strict'
import { synthSpeech } from '../src/main/tts/provider.ts'
import type { TtsSettings } from '../src/shared/settings-schema.ts'

const silent: TtsSettings = { provider: 'silent' }

test('silent 档：真 RIFF wav + 确定性词表 + offset 恒 0', async () => {
  const r = await synthSpeech({ text: '这是影片的旁白' }, silent)
  assert.equal(r.ext, 'wav')
  assert.equal(r.buffer.subarray(0, 4).toString(), 'RIFF')
  assert.equal(r.buffer.subarray(8, 12).toString(), 'WAVE')
  // 16 位单声道 22050Hz：data 段字节数 = 采样数 * 2
  const dataBytes = r.buffer.readUInt32LE(40)
  const sec = dataBytes / 2 / 22050
  // 7 字 / 4 cps = 1.75s（采样数取整，容差 1ms）
  assert.ok(Math.abs(sec - 1.75) < 1e-3)
  assert.equal(r.words?.length, 7)
  assert.equal(r.words?.[0].start, 0)
  assert.equal(r.audioOffsetSec, 0)
})

test('silent 档：标点不进词表，短句走 0.6s 下限', async () => {
  const r = await synthSpeech({ text: '好！' }, silent)
  assert.deepEqual(
    r.words?.map((w) => w.w),
    ['好']
  )
  const dataBytes = r.buffer.readUInt32LE(40)
  assert.equal(dataBytes / 2 / 22050, 0.6)
})

test('空文本被拒（点名，不产出空字节）', async () => {
  await assert.rejects(() => synthSpeech({ text: '   ' }, silent), /TTS 文本为空/)
})

test('http 档缺 url 被拒；非 http(s) 也拒', async () => {
  await assert.rejects(() => synthSpeech({ text: '甲' }, { provider: 'http' }), /tts\.url 未配置/)
  await assert.rejects(
    () => synthSpeech({ text: '甲' }, { provider: 'http', url: 'ftp://x/y' }),
    /必须是 http\(s\)/
  )
})
