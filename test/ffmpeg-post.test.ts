import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeMedia } from '../src/node/ffmpeg-post.ts'

/**
 * ffmpeg 探测的纯逻辑边界测试（不需要装 ffmpeg）：
 * 分段拼接已随渲染管线删除，真实编解码路径也不在单测里模拟。
 */
test('probeMedia：文件不存在 → ok:false 带原因，不抛异常', () => {
  const r = probeMedia('Z:/definitely/not/exist.mp4')
  assert.equal(r.ok, false)
  assert.ok(r.error && r.error.includes('不存在'))
})
