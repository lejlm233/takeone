import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MIN_FREE_GB_FOR_INSTALL,
  MIN_FREE_GB_FOR_RENDER,
  bytesToGb,
  evaluateDiskFloor
} from '../src/shared/disk-minimum.ts'
import {
  installEventSchema,
  preflightReportSchema,
  setupStatusSchema
} from '../src/shared/setup-protocol.ts'

test('bytesToGb：两位小数取整', () => {
  assert.equal(bytesToGb(2 * 1024 ** 3), 2)
  assert.equal(bytesToGb(1024 ** 3 + 10 * 1024 ** 2), 1.01)
})

test('evaluateDiskFloor：下限单一来源，恰等于下限放行', () => {
  const gb = 1024 ** 3
  const atFloor = evaluateDiskFloor(MIN_FREE_GB_FOR_INSTALL * gb)
  assert.equal(atFloor.ok, true)
  assert.equal(atFloor.floorGb, MIN_FREE_GB_FOR_INSTALL)
  assert.equal(evaluateDiskFloor(MIN_FREE_GB_FOR_INSTALL * gb - 1).ok, false)
})

test('evaluateDiskFloor：开渲水位闸同口径（3GB，贴边放行、少一字节拒渲）', () => {
  const gb = 1024 ** 3
  const atFloor = evaluateDiskFloor(MIN_FREE_GB_FOR_RENDER * gb, MIN_FREE_GB_FOR_RENDER)
  assert.equal(atFloor.ok, true)
  assert.equal(atFloor.floorGb, MIN_FREE_GB_FOR_RENDER)
  assert.equal(atFloor.freeGb, MIN_FREE_GB_FOR_RENDER)
  const below = evaluateDiskFloor(MIN_FREE_GB_FOR_RENDER * gb - 1, MIN_FREE_GB_FOR_RENDER)
  assert.equal(below.ok, false)
  // 满足安装下限但不到渲染下限的样本必须被拒（两处闸门不可混用）
  const betweenFloors = evaluateDiskFloor(
    ((MIN_FREE_GB_FOR_INSTALL + MIN_FREE_GB_FOR_RENDER) / 2) * gb,
    MIN_FREE_GB_FOR_RENDER
  )
  assert.equal(betweenFloors.ok, false)
})

test('setupStatusSchema：坏样片被拒（契约单源要咬得住变异）', () => {
  assert.equal(
    setupStatusSchema.safeParse({
      ready: true,
      deps: [{ id: 'a', label: 'A', tier: 'must', present: true, origin: null }]
    }).success,
    false
  )
  assert.equal(setupStatusSchema.safeParse({ ready: 'yes', deps: [] }).success, false)
  assert.equal(setupStatusSchema.safeParse({ ready: false, deps: [] }).success, true)
})

test('installEventSchema：progress 字段约束', () => {
  assert.equal(
    installEventSchema.safeParse({
      kind: 'progress',
      depId: 'ffmpeg',
      phase: 'downloading',
      receivedBytes: 12,
      totalBytes: null
    }).success,
    true
  )
  assert.equal(installEventSchema.safeParse({ kind: 'done' }).success, true)
  assert.equal(installEventSchema.safeParse({ kind: 'failed', reason: 'x' }).success, true)
  assert.equal(installEventSchema.safeParse({ kind: 'failed' }).success, false)
})

test('preflightReportSchema：facts 项必须是已知 id', () => {
  assert.equal(
    preflightReportSchema.safeParse({
      facts: [{ id: 'disk', label: 'D', ok: true, summary: 's' }],
      canInstall: true
    }).success,
    true
  )
  assert.equal(
    preflightReportSchema.safeParse({
      facts: [{ id: 'firewall', label: 'F', ok: true, summary: 's' }],
      canInstall: true
    }).success,
    false
  )
})
