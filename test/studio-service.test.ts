/**
 * 出片链端到端（不真渲片）：假 spawn 模拟 scaffold.sh / build.sh 的产物与输出，
 * 验 A10 的落盘纪律——project.json 只写 studio.dir 与 deliverable，账本留痕，qa 结构化。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { SHOWREEL_CLI_FILES, cliPath } from '../src/main/skills/locate.ts'
import type { SpawnFn } from '../src/main/skills/runner.ts'
import {
  parseProjectJson,
  PROJECT_FILE_NAME,
  type ProjectJson
} from '../src/shared/project-schema.ts'
import { parseJournalLines, JOURNAL_FILE_NAME } from '../src/shared/journal-schema.ts'
import type { BuildEvent } from '../src/shared/skill-protocol.ts'

function fixture(): {
  base: string
  dir: string
  skillRoot: string
  projects: ProjectService
  cleanup: () => void
} {
  const base = mkdtempSync(join(tmpdir(), 'takeone-studio-'))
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
  projects.create('出片链测试', 'feed')
  return {
    base,
    dir: projects.currentDir(),
    skillRoot,
    projects,
    cleanup: () => rmSync(base, { recursive: true, force: true })
  }
}

/** 假 spawn：按白名单动作造出技能工程与成片，再喂真实形态的 stdout */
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
      lines.push(
        'rendering 900 frames × 1 sample(s) @ 1080x1920 30fps',
        '  450/900 frames  12s',
        '  900/900 frames  22s',
        'PASS  size — 1080x1920',
        'PASS  fps — 30.00 fps',
        'PASS  audio — music.wav present',
        'All technical checks passed.'
      )
    }
    for (const line of lines) child.stdout.emit('data', Buffer.from(line + '\n'))
    child.emit('close', 0)
  })
  return child as never
}

function metaOf(dir: string): ProjectJson {
  const parsed = parseProjectJson(
    JSON.parse(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')) as unknown
  )
  if (!parsed.ok) throw new Error(parsed.errors.join('; '))
  assert.equal(parsed.ok, true)
  return parsed.project
}

test('scaffold → build：project.json 只长索引、qa 全 PASS、成片可定位，账本留痕', async () => {
  const f = fixture()
  try {
    const studio = new StudioService(f.projects, () => f.skillRoot, fakeSpawn)
    const events: BuildEvent[] = []
    studio.subscribe((e) => events.push(e))

    studio.scaffold({ source: 'ui' })
    const scaffoldResult = await studio.waitForResult()
    assert.equal(scaffoldResult.ok, true, `scaffold 失败：${scaffoldResult.error ?? ''}`)
    const afterScaffold = metaOf(f.dir)
    assert.deepEqual(afterScaffold.studio, { engine: 'motion-showreel', dir: 'studio' })
    assert.equal(afterScaffold.deliverable, undefined)
    assert.equal(
      JSON.stringify(afterScaffold).includes('scenes'),
      false,
      '画面状态不进 project.json'
    )
    assert.equal(JSON.stringify(afterScaffold).includes('timeline'), false)

    studio.build({ source: 'ui' })
    const buildResult = await studio.waitForResult()
    assert.equal(buildResult.ok, true, `出片失败：${buildResult.error ?? ''}`)
    assert.equal(buildResult.qa?.ok, true)
    assert.equal(buildResult.qa?.passCount, 3)
    assert.equal(buildResult.qa?.notCheckedCount, 0)
    assert.equal(buildResult.deliverable?.mp4, 'studio/out/final.mp4', '相对路径恒用正斜杠')
    assert.equal(buildResult.deliverable?.poster, 'studio/qa/final-sheet.png')
    assert.equal(buildResult.framesDone, 900)
    assert.equal(buildResult.framesTotal, 900)

    const afterBuild = metaOf(f.dir)
    assert.deepEqual(afterBuild.studio, { engine: 'motion-showreel', dir: 'studio' })
    assert.deepEqual(afterBuild.deliverable, buildResult.deliverable)
    assert.equal(
      Object.keys(afterBuild).sort().join(','),
      'createdAt,deliverable,format,name,studio,version'
    )

    const journal = parseJournalLines(readFileSync(join(f.dir, JOURNAL_FILE_NAME), 'utf8'))
    assert.equal(journal.errors.length, 0)
    assert.ok(journal.entries.some((e) => e.target === 'studio scaffold' && e.source === 'human'))
    assert.ok(journal.entries.some((e) => e.target === 'studio build' && e.source === 'human'))

    assert.ok(events.some((e) => e.kind === 'start'))
    assert.ok(
      events.some((e) => e.kind === 'progress' && e.framesDone === 900 && e.framesTotal === 900),
      'SSE 要带帧数进度'
    )
    assert.equal(events.at(-1)?.kind, 'done')
    assert.deepEqual(
      studio
        .snapshot()
        .map((e) => e.kind)
        .slice(-1),
      ['done']
    )
    assert.equal(studio.buildStatus().state, 'done')
    assert.ok(studio.deliverableFile('mp4')?.endsWith(join('out', 'final.mp4')))
    assert.ok(studio.deliverableFile('poster')?.endsWith('final-sheet.png'))
    assert.equal(studio.summary().qaOk, true)
  } finally {
    f.cleanup()
  }
})

test('没 scaffold 就出片会被点名拒绝；qa 有 FAIL 不算成功', async () => {
  const f = fixture()
  try {
    const badQaSpawn: SpawnFn = (_command, args, options) => {
      const child = new EventEmitter() as EventEmitter & {
        pid: number
        stdout: EventEmitter
        stderr: EventEmitter
      }
      child.pid = 99999999
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      setImmediate(() => {
        if (/scaffold\.sh$/.test(args[0])) {
          const dest = args[1]
          mkdirSync(dest, { recursive: true })
          writeFileSync(join(dest, 'index.html'), '<html></html>', 'utf8')
          writeFileSync(join(dest, 'build.sh'), '#!/bin/sh\n', 'utf8')
          child.emit('close', 0)
        } else if (args[0] === 'build.sh') {
          const cwd = String(options.cwd)
          mkdirSync(join(cwd, 'out'), { recursive: true })
          writeFileSync(join(cwd, 'out', 'final.mp4'), 'fake', 'utf8')
          for (const line of [
            'PASS  size — ok',
            'FAIL  duration — 29s',
            '1 technical check(s) FAILED'
          ])
            child.stdout.emit('data', Buffer.from(line + '\n'))
          child.emit('close', 1)
        } else child.emit('close', 0)
      })
      return child as never
    }
    const studio = new StudioService(f.projects, () => f.skillRoot, fakeSpawn)
    assert.throws(() => studio.build(), /还没生成技能工程/)

    const failing = new StudioService(f.projects, () => f.skillRoot, badQaSpawn)
    failing.scaffold()
    await failing.waitForResult()
    failing.build()
    const result = await failing.waitForResult()
    assert.equal(result.ok, false)
    assert.equal(result.qa?.failCount, 1)
    assert.equal(metaOf(f.dir).deliverable, undefined, 'qa 没过不许写成片索引')
    assert.equal(failing.deliverableFile('mp4'), null)
  } finally {
    f.cleanup()
  }
})

test('4K 出片：倍率只走 env 与交付索引，独立复核按成片真实像素验', async () => {
  const f = fixture()
  try {
    const calls: { args: string[]; env: Record<string, string> }[] = []
    const captureSpawn: SpawnFn = (command, args, options) => {
      calls.push({ args: [...args], env: { ...((options.env ?? {}) as Record<string, string>) } })
      return fakeSpawn(command, args, options)
    }
    const studio = new StudioService(f.projects, () => f.skillRoot, captureSpawn)
    studio.scaffold({ source: 'ui' })
    await studio.waitForResult()

    studio.build({ spec: { scale: 2 }, source: 'ui' })
    const built = await studio.waitForResult()
    assert.equal(built.ok, true, `出片失败：${built.error ?? ''}`)
    const buildCall = calls.find((c) => c.args[0] === 'build.sh')
    assert.ok(buildCall)
    assert.equal(buildCall.env.SIZE, '1080x1920', '逻辑舞台仍是工程的竖屏画幅')
    assert.equal(buildCall.env.TAKEONE_SCALE, '2')
    assert.equal(built.deliverable?.resolution, '2160x3840')
    const meta = metaOf(f.dir)
    assert.notEqual(meta.size, '2160x3840', '画幅字段没被写脏，锁死的 size 与清晰度无关')
    assert.equal(meta.deliverable?.resolution, '2160x3840')

    studio.verify({ source: 'ui' })
    await studio.waitForResult()
    const inspectCall = calls.find((c) => c.args.includes('--expect-size'))
    assert.ok(inspectCall)
    assert.equal(
      inspectCall.args[inspectCall.args.indexOf('--expect-size') + 1],
      '2160x3840',
      '独立复核不注入倍率，直接拿交付索引里的成片像素当期望值'
    )
  } finally {
    f.cleanup()
  }
})
