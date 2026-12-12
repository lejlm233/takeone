import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LOCAL_CREATE_WINDOW_MS,
  shouldAutoEnterEditor,
  shouldEnterEditorForDeliverable
} from '../src/shared/auto-enter.ts'

/**
 * 2026-11-06 流程断层的回归锁：首页自己新建工程必须留在首页做 S0 讨论，
 * 外部 AI / MCP 打开工程仍要自动跟到编辑器，两者不能互相吃掉。
 */
const NOW = 1_700_000_000_000

test('首帧只对齐不跳页：冷启动时 lastDir 还是 undefined', () => {
  assert.equal(shouldAutoEnterEditor('/p/a', undefined, null, NOW), false)
  assert.equal(shouldAutoEnterEditor(null, undefined, null, NOW), false)
})

test('没有工程或工程没换，都不该跳', () => {
  assert.equal(shouldAutoEnterEditor(null, '/p/a', null, NOW), false)
  assert.equal(shouldAutoEnterEditor('/p/a', '/p/a', null, NOW), false)
})

test('外部 AI / MCP 打开或新建工程：窗口自动跟到编辑器', () => {
  assert.equal(shouldAutoEnterEditor('/p/a', null, null, NOW), true)
  assert.equal(shouldAutoEnterEditor('/p/b', '/p/a', null, NOW), true)
})

test('首页本地新建工程：抑制窗口内留在首页，会话区才聊得起来', () => {
  assert.equal(shouldAutoEnterEditor('/p/new', null, NOW - 1000, NOW), false)
  assert.equal(shouldAutoEnterEditor('/p/new', '/p/old', NOW - 1000, NOW), false)
})

test('抑制窗口有界：超时自动失效，不会把之后外部打开的工程一起挡住', () => {
  assert.equal(shouldAutoEnterEditor('/p/new', null, NOW - LOCAL_CREATE_WINDOW_MS, NOW), true)
  assert.equal(shouldAutoEnterEditor('/p/new', null, NOW - 1, NOW), false)
  // 未来时间戳（时钟回拨）不该被当成「永远在窗口内」
  assert.equal(shouldAutoEnterEditor('/p/new', null, NOW + 60_000, NOW), true)
})

test('窗口收掉后（done 已调），同一个 dir 后续变化仍按外部打开处理', () => {
  const dir = '/p/new'
  assert.equal(shouldAutoEnterEditor(dir, null, NOW - 1000, NOW), false)
  assert.equal(shouldAutoEnterEditor(dir, dir, null, NOW), false)
  assert.equal(shouldAutoEnterEditor('/p/other', dir, null, NOW), true)
})

/**
 * 2026-11-08 实战教训：AI 拿任务卡把片子从头做到尾，deliverable 全程在变，
 * 但那条闸只认 current.dir「变化」——用户停在首页直到成片都出了还看不见。
 */
test('出片完成：首页等片的人跟进编辑器（deliverable 出现/变化才跳）', () => {
  const mp4 = 'studio/out/final.mp4'
  assert.equal(shouldEnterEditorForDeliverable(mp4, undefined, null, NOW), false, '首帧只对齐')
  assert.equal(shouldEnterEditorForDeliverable(mp4, null, null, NOW), true, '从无到有')
  assert.equal(shouldEnterEditorForDeliverable(mp4, mp4, null, NOW), false, '没变化不跳')
  assert.equal(
    shouldEnterEditorForDeliverable(mp4, 'studio/out/old.mp4', null, NOW),
    true,
    '重出片也跟'
  )
  assert.equal(shouldEnterEditorForDeliverable(null, mp4, null, NOW), false, '成片没了不算事件')
  assert.equal(
    shouldEnterEditorForDeliverable(mp4, null, NOW - 1000, NOW),
    false,
    '本地新建抑制窗口内不跳'
  )
  assert.equal(
    shouldEnterEditorForDeliverable(mp4, null, NOW - LOCAL_CREATE_WINDOW_MS, NOW),
    true,
    '抑制窗口有界，超时放行'
  )
})
