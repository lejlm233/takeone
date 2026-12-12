/**
 * 审核服务单测：假 spawn 造真形态的 qa 日志与导出材料，验「build 终态自动记一轮」、
 * 连续不过升级人工、审核意见署名、材料白名单与人工升级。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { ReviewService, reviewDigest } from '../src/main/skills/verify.ts'
import { SHOWREEL_CLI_FILES, cliPath } from '../src/main/skills/locate.ts'
import type { SpawnFn } from '../src/main/skills/runner.ts'
import { buildResultSchema, parseQaText, type BuildResult } from '../src/shared/skill-protocol.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

function fixture(): {
  base: string
  dir: string
  skillRoot: string
  projects: ProjectService
  cleanup: () => void
} {
  const base = mkdtempSync(join(tmpdir(), 'takeone-review-'))
  const userData = join(base, 'userData')
  const projectsDir = join(base, 'projects')
  const skillRoot = join(base, 'motion-showreel')
  mkdirSync(userData, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  for (const cli of SHOWREEL_CLI_FILES) {
    const file = cliPath(skillRoot, cli)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '#!/bin/sh\n', 'utf8')
  }
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, userData)
  projects.create('审核测试', 'feed')
  return {
    base,
    dir: projects.currentDir(),
    skillRoot,
    projects,
    cleanup: () => rmSync(base, { recursive: true, force: true })
  }
}

const fakeSpawn: SpawnFn = (_command, args, options) => {
  const child = new EventEmitter() as EventEmitter & {
    pid: number
    stdout: EventEmitter
    stderr: EventEmitter
  }
  child.pid = 99999999
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  setImmediate(() => {
    const lines: string[] = []
    if (/scaffold\.sh$/.test(args[0])) {
      const dest = args[1]
      mkdirSync(dest, { recursive: true })
      writeFileSync(join(dest, 'index.html'), '<html></html>', 'utf8')
      writeFileSync(join(dest, 'build.sh'), '#!/bin/sh\n', 'utf8')
      lines.push(`project at ${dest}  (audio: synth)`)
    } else if (args[0] === 'build.sh') {
      const cwd = String(options.cwd)
      mkdirSync(join(cwd, 'out'), { recursive: true })
      mkdirSync(join(cwd, 'qa'), { recursive: true })
      writeFileSync(join(cwd, 'out', 'final.mp4'), 'fake-mp4-bytes', 'utf8')
      writeFileSync(join(cwd, 'qa', 'final-sheet.png'), 'fake-png', 'utf8')
      writeFileSync(join(cwd, 'qa', 'text.json'), '{"checks":[]}', 'utf8')
      lines.push('PASS  size — 1080x1920', 'PASS  fps — 30.00 fps', 'All technical checks passed.')
    }
    for (const line of lines) child.stdout.emit('data', Buffer.from(line + '\n'))
    child.emit('close', 0)
  })
  return child as never
}

function setup(): { f: ReturnType<typeof fixture>; studio: StudioService; review: ReviewService } {
  const f = fixture()
  // 互引（studio 的终态回调要写报告，报告服务又要拿 studio）按 index.ts 的口径延迟赋值解开
  let review: ReviewService | null = null
  const studio = new StudioService(
    f.projects,
    () => f.skillRoot,
    fakeSpawn,
    (dir, result) => review?.recordBuild(dir, result)
  )
  review = new ReviewService(f.projects, studio, join(f.base, 'ledger'))
  return { f, studio, review }
}

function failedResult(): BuildResult {
  return buildResultSchema.parse({
    ok: false,
    exitCode: 1,
    cancelled: false,
    timedOut: false,
    phase: 'failed',
    durationMs: 1200,
    logPath: 'studio/qa/runner-1.log',
    qa: parseQaText('FAIL  size — 1920x1080\n1 technical check(s) FAILED'),
    deliverable: null,
    framesDone: null,
    framesTotal: null,
    error: '技术验收未通过'
  })
}

test('build 终态自动记一轮机器验收：全 PASS 判 pass，报告不进 project.json', async () => {
  const { f, studio, review } = setup()
  try {
    studio.scaffold({ source: 'ui' })
    await studio.waitForResult()
    studio.build({ source: 'ui' })
    await studio.waitForResult()

    const report = review.report(f.dir)
    assert.ok(report, '出片后应该有一份审核报告')
    assert.equal(report.origin, 'machine')
    assert.equal(report.verdict, 'pass')
    assert.equal(report.ok, true)
    assert.equal(report.issues.length, 0)
    assert.equal(report.qa?.passCount, 2)
    assert.equal(report.materials.mp4, 'studio/out/final.mp4')
    assert.equal(report.materials.sheet, 'studio/qa/final-sheet.png')
    assert.ok(report.materials.qaLog, 'qa 日志是审核证据')
    assert.equal(review.history(f.dir).length, 1)
    assert.ok(existsSync(join(f.dir, 'review', 'latest.json')))
    assert.ok(existsSync(join(f.dir, 'review', 'rounds.json')))
    const meta = JSON.parse(readFileSync(join(f.dir, PROJECT_FILE_NAME), 'utf8')) as Record<
      string,
      unknown
    >
    assert.equal('review' in meta, false, '审核报告是过程材料，不写 project.json')
    assert.equal('issues' in meta, false)
    assert.match(reviewDigest(review.overview(f.dir), f.dir), /审核轮次 1/)
  } finally {
    f.cleanup()
  }
})

test('连续 3 轮不过自动升级人工；取消不算一轮；审核意见按 agent 署名', async () => {
  const { f, studio, review } = setup()
  try {
    studio.scaffold({ source: 'ui' })
    await studio.waitForResult()
    studio.build({ source: 'ui' })
    await studio.waitForResult()

    const first = review.recordBuild(f.dir, failedResult())
    assert.equal(first?.verdict, 'revise')
    assert.equal(first?.consecutiveFailures, 1)
    const second = review.recordBuild(f.dir, failedResult())
    assert.equal(second?.verdict, 'revise')
    const third = review.recordBuild(f.dir, failedResult())
    assert.equal(third?.verdict, 'escalate', '连续 3 轮不过必须升级人工')
    assert.equal(third?.requiresHuman, true)
    assert.match(third?.reason ?? '', /3 轮/)

    const round = third?.round ?? 0
    const cancelled = review.recordBuild(f.dir, {
      ...failedResult(),
      cancelled: true
    })
    assert.equal(cancelled?.round, round, '取消不消耗审核轮次')

    const opinion = review.submitOpinion(f.dir, {
      verdict: 'revise',
      summary: '第 3 秒字压边',
      issues: [{ severity: 'major', label: '框景', detail: '字幕被裁', evidence: 'text-t3.00.png' }]
    })
    assert.equal(opinion.origin, 'agent')
    assert.ok(opinion.issues.some((i) => i.source === 'agent' && i.label === '框景'))
    assert.equal(opinion.requiresHuman, true, '已升级人工后不再自动放行')

    const human = review.escalate(f.dir, '等导演看拼图')
    assert.equal(human.origin, 'human')
    assert.equal(human.verdict, 'escalate')
    assert.equal(review.history(f.dir).length, 6)
  } finally {
    f.cleanup()
  }
})

test('审片材料只认 kind 白名单：越界路径与不存在的材料都拒', async () => {
  const { f, studio, review } = setup()
  try {
    studio.scaffold({ source: 'ui' })
    await studio.waitForResult()
    studio.build({ source: 'ui' })
    await studio.waitForResult()

    assert.ok(review.reviewFile('sheet', f.dir)?.endsWith('final-sheet.png'))
    assert.ok(review.reviewFile('text', f.dir)?.endsWith('text.json'))
    assert.equal(review.reviewFile('../../project.json', f.dir), null)
    assert.equal(review.reviewFile('textframe', f.dir, 99), null)
    assert.equal(review.reviewFile('spectrum', f.dir), null, '没生成的材料不假装存在')
    assert.equal(review.qaFromLogs(f.dir)?.ok, true, '刷新后仍能从日志复原 qa')
  } finally {
    f.cleanup()
  }
})
