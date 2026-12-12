import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FRAME_DRAG_MIME,
  frameDragRef,
  frameDragText,
  normalizeFrameDrag
} from '../src/shared/frame-drag.ts'
import { refLabel, serializeDraft } from '../src/shared/command-draft.ts'
import { tokensOf } from '../src/shared/command-tokens.ts'

test('拖帧载荷：秒数保留两位，镜头名只做显示不进 token', () => {
  const p = normalizeFrameDrag({ sec: 6.3459, shotId: 'wave' })
  assert.deepEqual(p, { sec: 6.35, shotId: 'wave' })
  assert.equal(FRAME_DRAG_MIME, 'application/x-takeone-frame')
  // 关键：text/plain 兜底必须是合法 token，不能是「镜头 wave @ 6.3s」这种人话
  assert.equal(frameDragText(p!), '[frame:6.35]')
  assert.equal(tokensOf(frameDragText(p!))[0].value, '6.35')
})

test('没有时间轴数据 / 播放头落在镜头间隙：shotId 为 null 也能拖', () => {
  const p = normalizeFrameDrag({ sec: 0, shotId: null })
  assert.deepEqual(p, { sec: 0, shotId: null })
  const ref = frameDragRef(p!)
  assert.equal(ref.kind, 'frame')
  assert.equal(ref.value, '0')
  assert.equal(refLabel(ref), '第 0.0s 这一帧')
  assert.equal(frameDragText(p!), '[frame:0]')
})

test('帧卡序列化后秒数真的进了发给 AI 的文本（旧实现只留 [shot:id]）', () => {
  const ref = frameDragRef(normalizeFrameDrag({ sec: 6.3, shotId: 'wave' })!)
  const text = serializeDraft({
    parts: [
      { type: 'text', text: '把' },
      { type: 'ref', ref },
      { type: 'text', text: '换成夜景' }
    ]
  })
  assert.equal(text, '把 [frame:6.3] 换成夜景')
  assert.deepEqual(
    tokensOf(text).map((t) => [t.kind, t.value]),
    [['frame', '6.3']]
  )
  assert.match(refLabel(ref), /镜头 wave/)
})

test('坏载荷一律不落卡：NaN / 负数 / 字符串秒数 / 控制字符镜头名', () => {
  assert.equal(normalizeFrameDrag(null), null)
  assert.equal(normalizeFrameDrag('x'), null)
  assert.equal(normalizeFrameDrag({ sec: NaN }), null)
  assert.equal(normalizeFrameDrag({ sec: -1 }), null)
  assert.equal(normalizeFrameDrag({ sec: Infinity }), null)
  assert.equal(normalizeFrameDrag({ sec: '6.3' }), null)
  assert.deepEqual(normalizeFrameDrag({ sec: 3, shotId: 'bad\nid' }), {
    sec: 3,
    shotId: null
  })
})
