/**
 * Edge TTS v2 令牌金标测试（搬运自镜语 C3）。
 *
 * 期望值由 python edge-tts 7.3.1 `generate_sec_ms_gec_v2(固定时间戳)` 生成——
 * 该算法是微软反爬硬化的定制摘要，任何常数/结构改动都会立刻在这里暴露。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateSecMsGecV2 } from '../src/main/tts/edge-drm.ts'

test('Sec-MS-GEC v2 金标（1700000000）', () => {
  assert.equal(
    generateSecMsGecV2(1700000000),
    '2CD23A2CA0B2595A-F3C846C370E05F9CC83ACC5F995C5F5D87A4D0F14CE8936A0F902E64099E38A2'
  )
})

test('Sec-MS-GEC v2 金标（1735689600）', () => {
  assert.equal(
    generateSecMsGecV2(1735689600),
    '54404AFE67C9B44A-E72E51D8B4F5F75E9A96B7E20D7877227455BC310433BD30C817CD54A1D9313E'
  )
})
