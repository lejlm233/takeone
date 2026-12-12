import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftVo } from '../src/main/audio/vo-draft.ts'
import type { MediaRecord } from '../src/shared/project-schema.ts'

/**
 * 2026-11-08 实战教训的回归锁：AI 每做完一条配音都要人肉把实测时长累加成 start/end
 * 再抄进 timeline.js——又慢又容易错位。vo_draft 把这件事自动化成「顺序排布的草稿」，
 * 但只做草稿：缺时长如实跳过、错命名如实提醒，绝不编一个时间。
 */
const rec = (file: string, durationSec: number | undefined, error?: string): MediaRecord => ({
  file,
  ref: `@media/${file}`,
  ...(durationSec !== undefined ? { durationSec } : {}),
  ...(error !== undefined ? { error } : {})
})

test('自动收集：口播类产物按文件名自然序排布，start/gap 数学要对', () => {
  const r = draftVo(
    [rec('vo-02.wav', 14.63), rec('vo-1.wav', 4.78), rec('bgm-orbit-80s.wav', 80)],
    { startAt: 2, gapSec: 0.8 },
    'studio'
  )
  // vo-1 在 vo-02 前面（自然序），BGM 不进 VO
  assert.deepEqual(
    r.segments.map((s) => s.file),
    ['vo-1.wav', 'vo-02.wav']
  )
  assert.equal(r.segments[0].start, 2)
  assert.equal(r.segments[0].end, 6.78)
  assert.equal(r.segments[1].start, 7.58)
  assert.equal(r.segments[1].end, 22.21)
  assert.equal(r.totalEnd, 22.21)
  assert.equal(r.segments[1].id, 'v2')
  // studioRef 与字面量
  assert.equal(r.segments[0].studioRef, '../audio/vo-1.wav')
  assert.match(r.voLiteral, /export const VO = \[/)
  assert.match(r.voLiteral, /\{ id: 'v1', start: 2\.00, end: 6\.78, text: '' \},/)
})

test('显式 files：按给出的顺序排；缺文件与非口播命名都如实提醒', () => {
  const r = draftVo(
    [rec('vo-1.wav', 4.78), rec('vo-02.wav', 14.63)],
    {
      files: ['vo-02.wav', '@media/vo-1.wav', 'vo-99.wav'],
      startAt: 0,
      gapSec: 0,
      texts: ['开场', '正文']
    },
    null
  )
  assert.deepEqual(
    r.segments.map((s) => s.file),
    ['vo-02.wav', 'vo-1.wav']
  )
  assert.equal(r.segments[0].start, 0)
  assert.equal(r.segments[1].start, 14.63)
  assert.equal(r.segments[1].studioRef, null, '没 scaffold 就没有 studioRef')
  assert.ok(
    r.warnings.some((w) => w.includes('vo-99.wav')),
    '缺的文件要提醒'
  )
  assert.equal(r.segments[0].text, '开场')
  assert.equal(r.segments[1].text, '正文')
})

test('没有实测时长的产物跳过并提醒，不编时间', () => {
  const r = draftVo([rec('vo-1.wav', undefined, '解码失败'), rec('vo-2.wav', 3)], {}, null)
  assert.deepEqual(
    r.segments.map((s) => s.file),
    ['vo-2.wav']
  )
  assert.ok(r.warnings.some((w) => w.includes('vo-1.wav') && w.includes('实测时长')))
})

test('audio/ 为空或没有口播：空草稿 + 人话提醒，不抛', () => {
  const r = draftVo([], {}, null)
  assert.equal(r.segments.length, 0)
  assert.equal(r.voLiteral, '')
  assert.equal(r.totalEnd, 0)
  assert.ok(r.warnings.some((w) => w.includes('先 tts_synthesize')))
})

test('VO 字面量里的单引号要转义，别把 timeline.js 搞出语法错', () => {
  const r = draftVo([rec('vo-1.wav', 2)], { startAt: 0, gapSec: 0, texts: ["太阳's 旋转"] }, null)
  assert.match(r.voLiteral, /太阳\\'s 旋转/)
})
