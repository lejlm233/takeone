/**
 * build 成功后自动落 `studio/audio/final.wav`（2026-11-22 霓虹实战沉淀）：preview.js 的
 * 首选音源是它，而 AI 没有 studio/audio/*.wav 的写域——不落这份预览就没声音。
 * syncPreviewAudio 是私有方法且不依赖任何注入依赖，这里走原型直调验证档位矩阵。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudioService } from '../src/main/skills/project.ts'

const sync = (dir: string | null | undefined): void =>
  (
    StudioService.prototype as unknown as {
      syncPreviewAudio(d: string | null | undefined): void
    }
  ).syncPreviewAudio.call(null, dir)

/** 造一个最小工程：返回工程根（syncPreviewAudio 的入参口径）与 studio 目录 */
function fixture(audio: string): { dir: string; studioDir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-preview-audio-'))
  const studioDir = join(dir, 'studio')
  mkdirSync(join(studioDir, 'audio'), { recursive: true })
  writeFileSync(
    join(studioDir, 'delivery.json'),
    JSON.stringify({ size: '1920x1080', fps: 30, audio, loop: false }),
    'utf8'
  )
  writeFileSync(join(studioDir, 'audio', 'music.wav'), 'MIX', 'utf8')
  return { dir, studioDir }
}

test('synth/tone/layer 档：把混音成品复制成 studio/audio/final.wav（预览与成片同源）', () => {
  for (const audio of ['synth', 'tone', 'layer']) {
    const { dir, studioDir } = fixture(audio)
    sync(dir)
    assert.equal(
      readFileSync(join(studioDir, 'audio', 'final.wav'), 'utf8'),
      'MIX',
      `${audio} 档落盘 final.wav`
    )
  }
})

test('file 档绝不覆盖外部混音；none 档不落；music.wav 缺位静默跳过', () => {
  const file = fixture('file')
  writeFileSync(join(file.studioDir, 'audio', 'final.wav'), 'USER-MIX', 'utf8')
  sync(file.dir)
  assert.equal(
    readFileSync(join(file.studioDir, 'audio', 'final.wav'), 'utf8'),
    'USER-MIX',
    'file 档不动 final.wav'
  )

  const none = fixture('none')
  sync(none.dir)
  assert.ok(!existsSync(join(none.studioDir, 'audio', 'final.wav')), 'none 档没有音频要落')

  const missing = fixture('synth')
  rmSync(join(missing.studioDir, 'audio', 'music.wav'))
  sync(missing.dir)
  assert.ok(!existsSync(join(missing.studioDir, 'audio', 'final.wav')), '混音缺位静默跳过，不带走出片')
})

test('delivery.json 读不到 / dir 为空都不炸（老工程与边界）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-preview-audio-'))
  sync(dir)
  sync(null)
  sync(undefined)
  assert.ok(true, '静默路径不抛错')
})
