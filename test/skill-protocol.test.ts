/** 技能出片链契约的纯函数测试：阶段/帧数解析、qa 文本结构化、事件帧校验 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILD_PHASES,
  buildEventSchema,
  buildResultSchema,
  idleBuildStatus,
  parseBuildLine,
  parseQaText,
  tailLines,
  type BuildResult
} from '../src/shared/skill-protocol.ts'

const NONE = {
  phase: null,
  framesDone: null,
  framesTotal: null,
  chapterId: null,
  chapterAttempt: null
}

test('parseBuildLine 只认真实输出：阶段 + 帧数两级，不编全局百分比', () => {
  assert.deepEqual(parseBuildLine('rendering 900 frames × 1 sample(s) @ 1080x1920 30fps'), {
    ...NONE,
    phase: 'render',
    framesDone: 0,
    framesTotal: 900
  })
  assert.deepEqual(parseBuildLine('  270/900 frames  7s'), {
    ...NONE,
    phase: 'render',
    framesDone: 270,
    framesTotal: 900
  })
  assert.equal(
    parseBuildLine('node "$SKILL/scripts/render.mjs" . --determinism')?.phase,
    'determinism'
  )
  assert.equal(parseBuildLine('node ... --text-check --out qa/text')?.phase, 'textcheck')
  assert.equal(parseBuildLine('PASS  fps — 30.00 fps')?.phase, 'qa')
  assert.equal(parseBuildLine('All technical checks passed.')?.phase, 'qa')
  assert.equal(parseBuildLine('project at D:/p/studio')?.phase, 'scaffold')
  assert.deepEqual(parseBuildLine('  30.00s, -14.0 LUFS, sample peak -1.5 dBFS'), NONE)
  assert.ok(BUILD_PHASES.includes('determinism'))
})

/** 行样来自 §17.1 探针实测日志（probe1/probe5 的 run*.log），不是构出来的话 */
test('parseBuildLine 认长片的逐章行：章 id、尝试次数与缓存复用', () => {
  assert.deepEqual(parseBuildLine('chapter ch1: cached'), {
    ...NONE,
    chapterId: 'ch1'
  })
  assert.deepEqual(parseBuildLine('chapter a1: render attempt 1/2'), {
    ...NONE,
    phase: 'determinism',
    chapterId: 'a1',
    chapterAttempt: 1
  })
  assert.deepEqual(parseBuildLine('chapter a1: retry after renderer produced a wrong spec'), {
    ...NONE,
    chapterId: null
  })
  assert.equal(
    parseBuildLine('deterministic: 6 frames match across render orders (0.33, 1.11 s)')?.phase,
    'determinism'
  )
  assert.deepEqual(
    parseBuildLine('  2 chapter(s) rendered, 0 reused; technical acceptance passed'),
    NONE
  )
  assert.equal(parseBuildLine('chapter bad id: cached').chapterId, null)
})

test('parseQaText：FAIL 或 NOT CHECKED 都判不通过，原文完整留痕', () => {
  const raw = [
    'PASS  size — 1080x1920',
    'PASS  fps — 30.00 fps',
    'FAIL  duration — 28.0s vs 30.0s',
    'NOT CHECKED  audio — no track',
    '3 technical check(s) FAILED'
  ].join('\n')
  const report = parseQaText(raw)
  assert.equal(report.passCount, 2)
  assert.equal(report.failCount, 1)
  assert.equal(report.notCheckedCount, 1)
  assert.equal(report.ok, false)
  assert.equal(report.summary, '3 technical check(s) FAILED')
  assert.equal(report.raw, raw)
  assert.deepEqual(
    report.checks.map((c) => c.status),
    ['pass', 'pass', 'fail', 'not_checked']
  )
  assert.equal(report.checks[0].label, 'size')
  assert.equal(report.checks[0].detail, '1080x1920')
})

test('parseQaText：全 PASS + 汇总通过才算 ok；空文本不算过', () => {
  const okReport = parseQaText('PASS  black frames — none\nAll technical checks passed.')
  assert.equal(okReport.ok, true)
  assert.equal(okReport.notCheckedCount, 0)
  const notChecked = parseQaText('PASS  size — ok\nNOT CHECKED  loop\nAll technical checks passed.')
  assert.equal(notChecked.ok, false, 'A1 要求零 NOT CHECKED')
  assert.equal(parseQaText('').ok, false)
  assert.equal(parseQaText('').checks.length, 0)
})

test('SSE 帧与 BuildResult 契约：坏帧被拒，空闲状态可序列化', () => {
  const start = buildEventSchema.parse({
    kind: 'start',
    jobId: 'j1',
    action: 'build',
    command: 'sh build.sh',
    phase: 'preparing',
    at: new Date().toISOString()
  })
  assert.equal(start.kind, 'start')
  assert.equal(buildEventSchema.safeParse({ kind: 'unknown' }).success, false)
  const idle = idleBuildStatus()
  assert.equal(idle.state, 'idle')
  assert.deepEqual(idle.tail, [])
  assert.equal(idle.result, null)

  const result: BuildResult = {
    ok: true,
    exitCode: 0,
    cancelled: false,
    timedOut: false,
    phase: 'done',
    durationMs: 123,
    logPath: 'qa/runner-1.log',
    qa: parseQaText('PASS  size — ok\nAll technical checks passed.'),
    deliverable: { mp4: 'studio/out/final.mp4' },
    framesDone: 900,
    framesTotal: 900,
    error: null
  }
  assert.equal(buildResultSchema.parse(result).ok, true)
  assert.equal(tailLines(['a', 'b', 'c'], 2).join(','), 'b,c')
})
