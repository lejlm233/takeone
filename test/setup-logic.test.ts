import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canInstallFromFacts,
  foldSetupStatus,
  formatBytes,
  optionalDowngrades,
  parseSseFrame,
  pickInstallJobs
} from '../src/shared/setup-logic.ts'
import type { PreflightFact, SetupDep } from '../src/shared/setup-protocol.ts'

const dep = (over: Partial<SetupDep>): SetupDep => ({
  id: 'ffmpeg',
  label: 'FFmpeg',
  tier: 'required',
  present: false,
  origin: null,
  ...over
})

test('foldSetupStatus：必装齐才 ready；可选缺失不锁门', () => {
  const s1 = foldSetupStatus([dep({}), dep({ id: 'gpu', tier: 'optional', present: false })])
  assert.equal(s1.ready, false)
  const s2 = foldSetupStatus([
    dep({ present: true, origin: 'path' }),
    dep({ id: 'gpu', tier: 'optional', present: false })
  ])
  assert.equal(s2.ready, true)
  assert.deepEqual(
    pickInstallJobs(s2).map((d) => d.id),
    []
  )
  assert.deepEqual(
    optionalDowngrades(s2).map((d) => d.id),
    ['gpu']
  )
  const s3 = foldSetupStatus([dep({})])
  assert.deepEqual(
    pickInstallJobs(s3).map((d) => d.id),
    ['ffmpeg']
  )
})

const fact = (id: PreflightFact['id'], ok: boolean): PreflightFact => ({
  id,
  label: id,
  ok,
  summary: ''
})

test('canInstallFromFacts：磁盘/网络是硬闸，OS/内存/GPU 不设死门槛', () => {
  const allOk = [
    fact('os', true),
    fact('memory', true),
    fact('disk', true),
    fact('gpu', true),
    fact('network', true)
  ]
  assert.equal(canInstallFromFacts(allOk), true)
  assert.equal(canInstallFromFacts([...allOk, fact('gpu', false)]), true)
  assert.equal(
    canInstallFromFacts(allOk.map((f) => (f.id === 'disk' ? fact('disk', false) : f))),
    false
  )
  assert.equal(
    canInstallFromFacts(allOk.map((f) => (f.id === 'network' ? fact('network', false) : f))),
    false
  )
  assert.equal(canInstallFromFacts([fact('os', true)]), false) // 磁盘/网络缺报告项 = 不放行
})

test('formatBytes：边界与单位推进', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(1023), '1023 B')
  assert.equal(formatBytes(1024), '1.0 KB')
  assert.equal(formatBytes(5 * 1024 ** 2), '5.0 MB')
  assert.equal(formatBytes(3 * 1024 ** 3), '3.0 GB')
  assert.equal(formatBytes(-1), '-')
})

test('parseSseFrame：合法事件 / 心跳与注释返回 null', () => {
  assert.deepEqual(parseSseFrame('data: {"kind":"done"}'), { kind: 'done' })
  assert.deepEqual(parseSseFrame('event: install\ndata: {"kind":"failed","reason":"断网"}'), {
    kind: 'failed',
    reason: '断网'
  })
  assert.equal(parseSseFrame(': keep-alive'), null)
  assert.equal(parseSseFrame(''), null)
  // 多行 data 按 SSE 规范以换行拼接后仍是合法 JSON
  assert.deepEqual(parseSseFrame('data: {"kind":"log",\ndata: "line":"装上 ffmpeg"}'), {
    kind: 'log',
    line: '装上 ffmpeg'
  })
})

test('parseSseFrame：坏载荷点名抛错（变异注入自证）', () => {
  assert.throws(() => parseSseFrame('data: {oops'), /SSE 坏帧/)
  assert.throws(
    () =>
      parseSseFrame(
        'data: {"kind":"progress","depId":"ffmpeg","phase":"downloading","receivedBytes":-5,"totalBytes":null}'
      ),
    /不符契约/
  )
  assert.throws(() => parseSseFrame('data: {"kind":"teleport"}'), /不符契约/)
})
