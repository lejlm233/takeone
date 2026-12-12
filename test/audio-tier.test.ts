/**
 * Tone 档就绪探测（P5-5）：判据来自技能源码的 `findTone()` 搜索基座与 `SAMPLES_DIR`，
 * 这里验的是「缺件时点得出名、给得出照抄命令」，以及下载动作被白名单包住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { SHOWREEL_CLI_FILES, SHOWREEL_LONG_CLI_FILES, cliPath } from '../src/main/skills/locate.ts'
import {
  SHOWREEL_PACKS,
  SHOWREEL_SAMPLES_ENV,
  appSamplesRoot,
  audioTierStatus,
  isShowreelPack,
  packState,
  resolveTone,
  samplesDirOf,
  toneBlockedReasons,
  toneCandidates
} from '../src/main/skills/audio-tier.ts'
import type { SpawnFn } from '../src/main/skills/runner.ts'

const TONE_REL = ['node_modules', 'tone', 'build', 'Tone.js']

function withSamples<T>(dir: string, fn: () => T): T {
  const prev = process.env[SHOWREEL_SAMPLES_ENV]
  process.env[SHOWREEL_SAMPLES_ENV] = dir
  try {
    return fn()
  } finally {
    if (prev === undefined) delete process.env[SHOWREEL_SAMPLES_ENV]
    else process.env[SHOWREEL_SAMPLES_ENV] = prev
  }
}

test('采样目录跟着 SHOWREEL_SAMPLES 走；没设才回技能默认（技能目录一个字都不写）', () => {
  const base = mkdtempSync(join(tmpdir(), 'takeone-tone-'))
  try {
    const root = join(base, 'motion-showreel')
    assert.equal(samplesDirOf(root), join(root, 'scripts', 'samples'))
    assert.equal(
      withSamples(join(base, 'mine'), () => samplesDirOf(root)),
      join(base, 'mine')
    )
    assert.equal(appSamplesRoot(join(base, 'userData')), join(base, 'userData', 'showreel-samples'))
    assert.equal(isShowreelPack('salamander'), true)
    assert.equal(isShowreelPack('../../etc'), false)
    assert.deepEqual([...SHOWREEL_PACKS], ['salamander'])
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('findTone 的搜索基座：技能 scripts 与 score 所在目录，不拿应用的 cwd 冒充', () => {
  const base = mkdtempSync(join(tmpdir(), 'takeone-tone2-'))
  try {
    const root = join(base, 'motion-showreel')
    const scoreDir = join(base, 'project', 'studio')
    mkdirSync(scoreDir, { recursive: true })
    assert.deepEqual(
      toneCandidates(root, null),
      [join(root, 'scripts', 'node_modules', 'tone', 'build', 'Tone.js')],
      '没给 score 目录就只查技能那一级'
    )
    assert.equal(resolveTone(root, scoreDir), null, '没装就是 null，不猜')

    const inScoreDir = join(scoreDir, ...TONE_REL)
    mkdirSync(join(inScoreDir, '..'), { recursive: true })
    writeFileSync(inScoreDir, '// tone', 'utf8')
    assert.equal(
      resolveTone(root, scoreDir),
      inScoreDir,
      '装进 studio/ 才算命中：主链 score 在这，长片靠 cwd'
    )

    const inSkill = join(root, 'scripts', ...TONE_REL)
    mkdirSync(join(inSkill, '..'), { recursive: true })
    writeFileSync(inSkill, '// tone', 'utf8')
    assert.equal(resolveTone(root, scoreDir), inSkill, '第一级优先：技能自带就用技能的')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('采样包只数非空音频文件；缺件各给一条能照抄的命令', () => {
  const base = mkdtempSync(join(tmpdir(), 'takeone-tone3-'))
  try {
    const root = join(base, 'motion-showreel')
    const samples = join(base, 'samples')
    const packDir = join(samples, 'salamander')
    mkdirSync(packDir, { recursive: true })
    writeFileSync(join(packDir, 'A0.mp3'), 'bytes', 'utf8')
    writeFileSync(join(packDir, 'C1.mp3'), 'bytes2', 'utf8')
    writeFileSync(join(packDir, 'EMPTY.mp3'), '', 'utf8')
    writeFileSync(join(packDir, 'notes.txt'), 'x', 'utf8')
    const state = packState(samples, 'salamander')
    assert.deepEqual(
      { files: state.files, bytes: state.bytes > 0, present: state.present },
      { files: 2, bytes: true, present: true },
      '空文件与杂项不算'
    )
    assert.deepEqual(packState(samples, 'nope'), {
      name: 'nope',
      files: 0,
      bytes: 0,
      present: false,
      dir: join(samples, 'nope')
    })

    const status = withSamples(samples, () => audioTierStatus(root, null))
    assert.equal(status.needsTone, true)
    assert.equal(status.toneReady, false)
    assert.equal(status.samplesRoot, samples)
    assert.equal(status.samplesWritable, true)
    assert.equal(status.packs.length, 1)
    assert.equal(status.setupCommands.length, 1, '包已经在，只剩缺 tone 这一条')
    assert.match(status.setupCommands[0], /npm install tone/)
    assert.match(
      status.setupCommands[0],
      /<工程>\/studio/,
      '没开工程也要点名装到技能工程目录，不是工程根'
    )
    const withStudio = withSamples(samples, () =>
      audioTierStatus(root, join(base, 'proj', 'studio'))
    )
    assert.match(
      withStudio.setupCommands[0],
      /cd ".*proj.studio.*" && npm install tone/,
      '照抄命令的 cd 目标是 studio/'
    )
    const blocked = toneBlockedReasons(status)
    assert.equal(blocked.length, 1, '包在就不该再报缺包')
    assert.match(blocked[0], /找不到 tone/)

    const empty = withSamples(join(base, 'gone'), () => audioTierStatus(root, null))
    assert.equal(empty.samplesWritable, true, '父目录可写 → 可以建')
    assert.equal(toneBlockedReasons(empty).length, 2)
    assert.match(empty.setupCommands[1], /audio\.mjs" samples salamander/)
    assert.match(empty.setupCommands[1], /CC BY/, '许可证要署名，提示里就得带上')
    const nowhere = withSamples(join(root, 'scripts', 'samples'), () => audioTierStatus(root, null))
    assert.equal(nowhere.samplesRoot, join(root, 'scripts', 'samples'))
    assert.equal(existsSync(nowhere.samplesRoot), false, '探测只在原地点评，不替技能建目录')
    assert.ok(toneBlockedReasons(nowhere).some((r) => r.includes('一个包都没有')))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

const samplesSpawn: SpawnFn = (_command, args, options) => {
  const child = new EventEmitter() as EventEmitter & {
    pid: number
    stdout: EventEmitter
    stderr: EventEmitter
  }
  child.pid = 99999999
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  setImmediate(() => {
    const env = (options.env ?? {}) as Record<string, string>
    const dir = join(env[SHOWREEL_SAMPLES_ENV] ?? '', args[2])
    if (dir) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'A0.mp3'), 'bytes', 'utf8')
    }
    child.stdout.emit('data', Buffer.from('fetched 30 files\n'))
    child.emit('close', 0)
  })
  return child as never
}

test('服务层：audioTier 报状态，fetchSamples 拒野包名并把下载结果落到账本', async () => {
  const base = mkdtempSync(join(tmpdir(), 'takeone-tone4-'))
  const prev = process.env[SHOWREEL_SAMPLES_ENV]
  try {
    const userData = join(base, 'userData')
    const projectsDir = join(base, 'projects')
    const skillRoot = join(base, 'motion-showreel')
    mkdirSync(userData, { recursive: true })
    for (const cli of [...SHOWREEL_CLI_FILES, ...SHOWREEL_LONG_CLI_FILES]) {
      const file = cliPath(skillRoot, cli)
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, '#!/bin/sh\n', 'utf8')
    }
    const settings = new SettingsStore(userData)
    settings.save({ projectsDir })
    const projects = new ProjectService(settings, userData)
    projects.create('采样测试', 'explainer')
    process.env[SHOWREEL_SAMPLES_ENV] = appSamplesRoot(userData)

    const studio = new StudioService(projects, () => skillRoot, samplesSpawn)
    assert.equal(studio.audioTier().samplesRoot, appSamplesRoot(userData))
    assert.equal(studio.audioTier().packs[0].present, false)
    assert.throws(() => studio.fetchSamples({ pack: 'worm' }), /采样包只能是/)

    studio.fetchSamples({ pack: 'salamander', source: 'ui' })
    const result = await studio.waitForResult()
    assert.equal(result.ok, true, `下载失败：${result.error ?? ''}`)
    assert.equal(result.deliverable, null, '采样包不写出片索引')
    const after = studio.audioTier()
    assert.equal(after.packs[0].present, true)
    assert.equal(after.packs[0].files, 1)
    assert.equal(
      after.setupCommands.some((c) => c.includes('salamander')),
      false,
      '包在了就不该再让下载'
    )
    const journal = readFileSync(join(projects.currentDir(), 'journal.jsonl'), 'utf8')
    assert.ok(journal.includes('samples fetch'))
  } finally {
    if (prev === undefined) delete process.env[SHOWREEL_SAMPLES_ENV]
    else process.env[SHOWREEL_SAMPLES_ENV] = prev
    rmSync(base, { recursive: true, force: true })
  }
})
