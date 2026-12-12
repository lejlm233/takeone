/**
 * 长片编排（P5-3）：清单校验与生成、章工程/章音轨探测、last-build 回读，
 * 以及服务层的落盘纪律——长片不写 project.json、账本留痕、进度带章。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { SHOWREEL_CLI_FILES, SHOWREEL_LONG_CLI_FILES, cliPath } from '../src/main/skills/locate.ts'
import type { SpawnFn } from '../src/main/skills/runner.ts'
import { parseProjectJson, PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'
import { JOURNAL_FILE_NAME, parseJournalLines } from '../src/shared/journal-schema.ts'
import { checkChaptersSpec, type ChaptersSpec } from '../src/shared/skill-protocol.ts'
import {
  assetSlugOf,
  ensureChapterAssetDir,
  finalizeFrameManifest,
  planAssetFrames,
  readAssetManifest
} from '../src/main/skills/assets.ts'
import {
  CHAPTER_AUDIO_FILE_REL,
  LONG_MANIFEST_REL,
  LONG_REPORT_REL,
  chapterScaffolded,
  describeLong,
  longEstimate,
  longOutRef,
  longReadiness,
  readLastBuild,
  readSpec,
  toSkillManifest,
  writeManifest
} from '../src/main/skills/longform.ts'

function studioFixture(): { base: string; studioDir: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'takeone-longform-'))
  const studioDir = join(base, 'studio')
  mkdirSync(studioDir, { recursive: true })
  return { base, studioDir, cleanup: () => rmSync(base, { recursive: true, force: true }) }
}

/** 造一个「已有技能工程」的章目录；withAudio 决定要不要落 audio/final.wav */
function mkChapter(studioDir: string, id: string, withAudio = false): string {
  const dir = join(studioDir, 'long', 'chapters', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<html></html>', 'utf8')
  if (withAudio) {
    mkdirSync(join(dir, 'audio'), { recursive: true })
    writeFileSync(join(dir, 'audio', 'final.wav'), 'fake-wav', 'utf8')
  }
  return dir
}

function specOf(
  chapters: Array<{ id: string; duration: number; start?: number }>,
  extra: Partial<ChaptersSpec> = {}
): ChaptersSpec {
  return {
    duration: chapters.reduce((a, c) => a + c.duration, 0),
    size: '640x360',
    fps: 24,
    chapters: chapters.map((c) => ({ id: c.id, duration: c.duration, start: c.start ?? 0 })),
    ...extra
  }
}

test('checkChaptersSpec：帧对齐、时长和、id 与技能硬上限在写清单前就拦住', () => {
  const aligned = specOf([
    { id: 'a1', duration: 3 },
    { id: 'a2', duration: 3 }
  ])
  assert.deepEqual(checkChaptersSpec(aligned).errors, [])

  const halfFrame = specOf([{ id: 'a1', duration: 3.0416666 }])
  assert.ok(
    checkChaptersSpec(halfFrame).errors.some((e) => e.includes('不落在帧边界上')),
    '技能侧同一条闸，这里提前给中文'
  )

  const sumWrong = specOf([{ id: 'a1', duration: 3 }], { duration: 6 })
  assert.ok(checkChaptersSpec(sumWrong).errors.some((e) => e.includes('与整片时长')))

  const dup = specOf([
    { id: 'a1', duration: 3 },
    { id: 'a1', duration: 3 }
  ])
  assert.ok(checkChaptersSpec(dup).errors.some((e) => e.includes('重复')))

  const tooLong = specOf([{ id: 'a1', duration: 1201 }])
  assert.ok(
    checkChaptersSpec(tooLong).errors.some((e) => e.includes('1200')),
    '超上限不会自动裁，必须点名'
  )

  const odd = specOf([{ id: 'a1', duration: 3 }], { size: '641x360' })
  assert.ok(checkChaptersSpec(odd).errors.some((e) => e.includes('偶数')))

  const short90 = specOf([{ id: 'a1', duration: 10 }])
  assert.equal(checkChaptersSpec(short90).errors.length, 0)
  assert.equal(checkChaptersSpec(short90).warnings.length, 1, '超出 30–90 秒建议区间只提醒，不当闸')
})

test('toSkillManifest：章工程缺件点名、章音轨按文件探测、顶层音轨与章音轨互斥', () => {
  const f = studioFixture()
  try {
    const spec = specOf([
      { id: 'a1', duration: 3 },
      { id: 'a2', duration: 3 }
    ])
    const empty = toSkillManifest(f.studioDir, spec)
    assert.deepEqual(empty.errors, [], '章工程没生成不是清单写坏')
    assert.equal(empty.notReady.length, 2, '每章各报一条未就绪，不合并成一句')
    assert.ok(empty.notReady.some((e) => e.includes('long/chapters/a1 还没有技能工程')))
    assert.equal(empty.manifest.chapters.length, 2)
    writeManifest(f.studioDir, spec)
    assert.equal(
      existsSync(join(f.studioDir, 'long', 'chapters.json')),
      true,
      '未就绪也允许存盘：先记下要三章，别逼人生成完才准保存'
    )

    mkChapter(f.studioDir, 'a1')
    mkChapter(f.studioDir, 'a2', true)
    const built = toSkillManifest(f.studioDir, spec)
    assert.deepEqual(built.errors, [])
    assert.deepEqual(built.notReady, [], '章工程齐了，未就绪名单要跟着清空')
    assert.equal(built.manifest.version, 1)
    assert.equal(
      built.manifest.chapters[0].project,
      'chapters/a1',
      '清单里的 project 相对清单目录（技能 resolve(dirname(chapters.json), project)），不是相对 studioDir'
    )
    assert.equal(
      built.manifest.chapters[0].audio,
      undefined,
      '无 audio/final.wav 就不声明，技能补等长静音'
    )
    assert.equal(
      built.manifest.chapters[1].audio,
      `chapters/a2/${CHAPTER_AUDIO_FILE_REL}`,
      '相对清单文件的路径，斜杠分隔'
    )
    assert.equal(JSON.stringify(built.manifest).includes('inputs'), false, '裁定 3：不写 inputs')
    assert.equal(
      JSON.stringify(built.manifest).includes('\\'),
      false,
      '产物里不出现 Windows 分隔符'
    )

    assert.throws(() => writeManifest(f.studioDir, specOf([{ id: 'A_1', duration: 3 }])), /章节 id/)

    mkChapter(f.studioDir, 'b1', true)
    mkdirSync(join(f.studioDir, 'long'), { recursive: true })
    writeFileSync(join(f.studioDir, 'long', 'mixed.wav'), 'fake', 'utf8')
    const both = toSkillManifest(
      f.studioDir,
      specOf([{ id: 'b1', duration: 3 }], { audio: 'mixed.wav' })
    )
    assert.ok(both.errors.some((e) => e.includes('二选一')))
    const noFile = toSkillManifest(
      f.studioDir,
      specOf([{ id: 'b1', duration: 3 }], { audio: 'gone.wav' })
    )
    assert.ok(noFile.errors.some((e) => e.includes('整片音轨不存在')))
  } finally {
    f.cleanup()
  }
})

test('清单与结果只认磁盘：writeManifest 原子上锁，readSpec/readLastBuild/longOutRef 坏了就回 null', () => {
  const f = studioFixture()
  try {
    assert.equal(readSpec(f.studioDir), null)
    assert.equal(readLastBuild(f.studioDir), null)
    assert.equal(longOutRef(f.studioDir), null)
    assert.equal(chapterScaffolded(f.studioDir, 'a1'), false)

    mkChapter(f.studioDir, 'a1')
    mkChapter(f.studioDir, 'a2')
    const manifest = writeManifest(
      f.studioDir,
      specOf([
        { id: 'a1', duration: 3 },
        { id: 'a2', duration: 3 }
      ])
    )
    assert.equal(existsSync(join(f.studioDir, LONG_MANIFEST_REL)), true)
    assert.equal(existsSync(join(f.studioDir, `${LONG_MANIFEST_REL}.123.tmp`)), false)
    assert.deepEqual(
      readSpec(f.studioDir)?.chapters.map((c) => c.id),
      ['a1', 'a2']
    )
    assert.equal(readSpec(f.studioDir)?.duration, manifest.duration)

    const est = longEstimate(specOf([{ id: 'a1', duration: 3 }]))
    assert.deepEqual(est, { frames: 72, chapters: 1 })

    mkdirSync(join(f.studioDir, 'long', '.showreel-cache'), { recursive: true })
    mkdirSync(join(f.studioDir, 'long', 'out'), { recursive: true })
    writeFileSync(join(f.studioDir, LONG_REPORT_REL), '{ broken json', 'utf8')
    assert.equal(readLastBuild(f.studioDir), null, '坏文件如实回 null，不猜')
    writeFileSync(
      join(f.studioDir, LONG_REPORT_REL),
      JSON.stringify({
        rendered: ['a1'],
        reused: ['a2'],
        output: 'C:/x/out/final.mp4',
        accepted: true,
        duration: 6,
        chapters: [
          { id: 'a1', t0: 0, t1: 3 },
          { id: 'a2', t0: 3, t1: 6 }
        ]
      }),
      'utf8'
    )
    assert.deepEqual(readLastBuild(f.studioDir)?.reused, ['a2'])
    assert.equal(longOutRef(f.studioDir), null, '0 字节不算成片')
    writeFileSync(join(f.studioDir, 'long', 'out', 'final.mp4'), 'fake-mp4', 'utf8')
    assert.equal(longOutRef(f.studioDir)?.mp4, 'long/out/final.mp4')

    const view = describeLong(f.studioDir)
    assert.equal(view.chapters.length, 2)
    assert.deepEqual(view.errors, [])
    assert.equal(view.lastBuild?.accepted, true)
    assert.notEqual(view.out, null)
  } finally {
    f.cleanup()
  }
})

test('长片就绪：主链四个 CLI 之外缺 build-long/audio 时只关长片', () => {
  const base = mkdtempSync(join(tmpdir(), 'takeone-longroot-'))
  try {
    const root = join(base, 'motion-showreel')
    for (const cli of [...SHOWREEL_CLI_FILES, ...SHOWREEL_LONG_CLI_FILES]) {
      const file = cliPath(root, cli)
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, '#!/bin/sh\n', 'utf8')
    }
    assert.deepEqual(longReadiness(root), { ready: true, missing: [] })
    rmSync(cliPath(root, 'scripts/build-long.mjs'), { force: true })
    assert.deepEqual(longReadiness(root), { ready: false, missing: ['scripts/build-long.mjs'] })
    assert.equal(existsSync(cliPath(root, 'scripts/render.mjs')), true, '主链没被牵连')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

/** 假 spawn：scaffold.sh 造章工程；build-long.mjs 造产物 + last-build.json 并喂真实形态的 stdout */
const longSpawn: SpawnFn = (_command, args, options) => {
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
    } else if (/build-long\.mjs$/.test(args[0])) {
      const studioDir = String(options.cwd)
      const cache = join(studioDir, 'long', '.showreel-cache')
      mkdirSync(join(studioDir, 'long', 'out'), { recursive: true })
      mkdirSync(cache, { recursive: true })
      writeFileSync(join(studioDir, 'long', 'out', 'final.mp4'), 'fake-long-mp4', 'utf8')
      writeFileSync(
        join(cache, 'last-build.json'),
        JSON.stringify({
          rendered: ['a1', 'a2'],
          reused: [],
          output: join(studioDir, 'long', 'out', 'final.mp4'),
          accepted: true,
          duration: 6,
          chapters: [
            { id: 'a1', t0: 0, t1: 3 },
            { id: 'a2', t0: 3, t1: 6 }
          ]
        }),
        'utf8'
      )
      lines.push(
        'chapter a1: render attempt 1/2',
        'rendering 72 frames × 1 sample(s) @ 640x360 24fps',
        '  72/72 frames  2s',
        'deterministic: 6 frames match across render orders (0.33, 1.11 s)',
        'chapter a2: render attempt 1/2',
        'rendering 72 frames × 1 sample(s) @ 640x360 24fps',
        '  72/72 frames  3s',
        '2 chapter(s) rendered, 0 reused; technical acceptance passed',
        'PASS  size — 640x360',
        'PASS  fps — 24.00 fps',
        'PASS  loudness — -14.0 LUFS',
        'All technical checks passed.'
      )
    }
    for (const line of lines) child.stdout.emit('data', Buffer.from(line + '\n'))
    child.emit('close', 0)
  })
  return child as never
}

function projectFixture(): {
  base: string
  dir: string
  skillRoot: string
  projects: ProjectService
  cleanup: () => void
} {
  const base = mkdtempSync(join(tmpdir(), 'takeone-longsvc-'))
  const userData = join(base, 'userData')
  const projectsDir = join(base, 'projects')
  const skillRoot = join(base, 'motion-showreel')
  mkdirSync(userData, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  for (const cli of [...SHOWREEL_CLI_FILES, ...SHOWREEL_LONG_CLI_FILES]) {
    const file = cliPath(skillRoot, cli)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '#!/bin/sh\n', 'utf8')
  }
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, userData)
  projects.create('长片测试', 'explainer')
  return {
    base,
    dir: projects.currentDir(),
    skillRoot,
    projects,
    cleanup: () => rmSync(base, { recursive: true, force: true })
  }
}

/** 静帧导入不需要 ffprobe，可以在假 spawn 下走服务；抽帧必须真探测，单测只验它被闸住的那一面 */
const assetSpawn: SpawnFn = (_command, args) => {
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
    }
    child.emit('close', 0)
  })
  return child as never
}

test('素材进章：帧数与体积双闸、静帧落该章自己的 assets、同名不覆盖', async () => {
  const f = projectFixture()
  const studioDir = (): string => join(f.dir, 'studio')
  try {
    const over = planAssetFrames({ durationSec: 60, fps: 24, width: 640, height: 360 })
    assert.equal(over.frames, 1440)
    assert.ok(
      over.errors.some((e) => e.includes('超过上限 900 帧')),
      '先给闸值，再给可执行的降档建议'
    )
    const big = planAssetFrames({ durationSec: 30, fps: 24, width: 1920, height: 1080 })
    assert.ok(
      big.errors.some((e) => e.includes('MB')),
      '帧数没超但体积超了也要拦'
    )
    const tiny = planAssetFrames({ durationSec: 0.01, fps: 24, width: 640, height: 360 })
    assert.ok(tiny.errors.some((e) => e.includes('连一帧')))
    const probeless = planAssetFrames({ durationSec: NaN, fps: 24, width: 640, height: 360 })
    assert.ok(probeless.errors.some((e) => e.includes('探测不到')))
    const ok = planAssetFrames({ durationSec: 4, fps: 24, width: 640, height: 360 })
    assert.deepEqual(ok.errors, [])
    assert.equal(ok.frames, 96)
    assert.equal(ok.estBytes, Math.round(96 * 640 * 360 * 0.1))
    const scaled = planAssetFrames({
      durationSec: 4,
      fps: 24,
      width: 1920,
      height: 1080,
      targetWidth: 640
    })
    const unscaled = planAssetFrames({ durationSec: 4, fps: 24, width: 1920, height: 1080 })
    assert.ok(scaled.estBytes < unscaled.estBytes / 4, '缩宽必须真的把估算拉下来')
    assert.equal(assetSlugOf('My Clip 01.MOV'), 'my-clip-01')

    const studio = new StudioService(f.projects, () => f.skillRoot, assetSpawn)
    assert.throws(
      () => studio.importStill({ chapterId: 'a1', mediaNames: ['still.png'] }),
      /章节工程还不存在/
    )
    studio.scaffoldChapter({ chapterId: 'a1' })
    await studio.waitForResult()

    // 素材先进工程 media/，再由 assets 进章
    const mediaDir = join(f.dir, 'media')
    mkdirSync(mediaDir, { recursive: true })
    writeFileSync(join(mediaDir, 'still.png'), 'fake-png-bytes', 'utf8')
    assert.throws(
      () => studio.importFrames({ chapterId: 'a1', mediaName: 'still.png' }),
      /探测不到|探测失败/,
      '探测不出时长就不允许开抽帧'
    )

    writeFileSync(join(mediaDir, 'not-a-video.mp4'), 'definitely not h264', 'utf8')
    assert.throws(
      () => studio.importFrames({ chapterId: 'a1', mediaName: 'not-a-video.mp4' }),
      /探测不到|探测失败/,
      '探测不出时长就不允许开抽帧'
    )

    const first = studio.importStill({ chapterId: 'a1', mediaNames: ['still.png'] })
    assert.equal(first.kind, 'still')
    assert.equal(
      first.dir,
      'assets/still',
      '页面引用的是相对章目录的路径（serve() 的根就是章目录）'
    )
    assert.deepEqual(first.files, ['still.png'])
    assert.equal(first.frames, 1)
    assert.ok(first.bytes > 0)
    assert.equal(
      existsSync(
        join(f.dir, 'studio', 'long', 'chapters', 'a1', 'assets', 'still', 'manifest.json')
      ),
      true
    )
    assert.equal(
      existsSync(join(f.dir, 'studio', 'assets')),
      false,
      '不建全局 assets：章页面引用不到'
    )

    const second = studio.importStill({ chapterId: 'a1', mediaNames: ['still.png'] })
    assert.equal(second.slug, 'still-2', '同名素材追加序号，不覆盖章页面正在引用的文件')
    assert.deepEqual(
      studio.chapterAssets({ chapterId: 'a1' }).map((a) => a.slug),
      ['still', 'still-2']
    )

    const journal = parseJournalLines(readFileSync(join(f.dir, JOURNAL_FILE_NAME), 'utf8'))
    assert.ok(journal.entries.some((e) => e.target === 'long asset still'))

    // 序列清单以目录里的真实文件为准
    const seqDir = ensureChapterAssetDir(studioDir(), 'a1', 'clip')
    writeFileSync(join(seqDir, 'f0000.jpg'), 'a', 'utf8')
    writeFileSync(join(seqDir, 'f0001.jpg'), 'bb', 'utf8')
    const seq = finalizeFrameManifest(studioDir(), {
      chapterId: 'a1',
      slug: 'clip',
      fps: 24,
      sourceAbs: 'C:/x/media/clip.mp4'
    })
    assert.deepEqual(
      { kind: seq.kind, frames: seq.frames, files: seq.files, source: seq.source },
      { kind: 'sequence', frames: 2, files: ['f0000.jpg', 'f0001.jpg'], source: 'clip.mp4' }
    )
    assert.deepEqual(readAssetManifest(seqDir)?.dir, 'assets/clip')
    assert.equal(readAssetManifest(join(seqDir, 'nope')), null)
    assert.throws(
      () =>
        finalizeFrameManifest(studioDir(), {
          chapterId: 'a1',
          slug: 'empty',
          fps: 24,
          sourceAbs: 'C:/x/a.mp4'
        }),
      /没有图片/
    )
  } finally {
    f.cleanup()
  }
})

test('长片链：分章 scaffold → 写清单 → build-long，进度带章且 project.json 一根手指都不动', async () => {
  const f = projectFixture()
  try {
    const studio = new StudioService(f.projects, () => f.skillRoot, longSpawn)
    const events: ReturnType<StudioService['snapshot']> = []
    studio.subscribe((e) => events.push(e))

    assert.equal(studio.longOverview().spec, null)
    assert.throws(() => studio.buildLong(), /还没有长片清单/)

    studio.scaffoldChapter({ chapterId: 'a1', source: 'ui' })
    assert.equal((await studio.waitForResult()).ok, true)
    assert.equal(
      JSON.parse(readFileSync(join(f.dir, PROJECT_FILE_NAME), 'utf8')).studio,
      undefined,
      '章工程不写 studio'
    )

    const manifest = specOf([
      { id: 'a1', duration: 3 },
      { id: 'a2', duration: 3 }
    ])
    const partial = studio.writeLongSpec({ spec: manifest })
    assert.deepEqual(
      partial.errors,
      ['long/chapters/a2 还没有技能工程：先生成章节工程再出片'],
      '章工程没齐也允许存清单：先记下意图，刷新不丢'
    )
    assert.equal(partial.spec?.chapters.length, 2)
    assert.throws(() => studio.buildLong(), /还没有技能工程/, '出片这一步才拦未就绪')

    studio.scaffoldChapter({ chapterId: 'a2', source: 'agent' })
    assert.equal((await studio.waitForResult()).ok, true)

    const overview = studio.writeLongSpec({ spec: manifest, source: 'agent' })
    assert.deepEqual(overview.errors, [])
    assert.equal(overview.chapters.length, 2)
    assert.equal(overview.estimate?.frames, 144)

    studio.buildLong({ source: 'ui' })
    const result = await studio.waitForResult()
    assert.equal(result.ok, true, `长片失败：${result.error ?? ''}`)
    assert.equal(result.qa?.passCount, 3)
    assert.equal(result.qa?.notCheckedCount, 0)
    assert.equal(result.deliverable, null, '裁定 4：长片产物不进 project.json 的 deliverable')
    assert.equal(result.framesDone, 72)
    assert.equal(result.framesTotal, 72)

    const after = parseProjectJson(JSON.parse(readFileSync(join(f.dir, PROJECT_FILE_NAME), 'utf8')))
    assert.equal(after.ok, true)
    if (after.ok) {
      assert.equal(after.project.studio, undefined)
      assert.equal(after.project.deliverable, undefined)
      assert.deepEqual(Object.keys(after.project).sort(), [
        'createdAt',
        'format',
        'name',
        'version'
      ])
    }
    assert.equal(studio.deliverableFile('mp4'), null)

    const final = studio.longOverview()
    assert.equal(final.skillReady, true)
    assert.equal(final.studioDir, join(f.dir, 'studio'))
    assert.equal(final.lastBuild?.accepted, true)
    assert.deepEqual(final.lastBuild?.rendered, ['a1', 'a2'])
    assert.notEqual(final.out, null)
    assert.deepEqual(final.errors, [])
    assert.equal(
      final.chapters.every((c) => c.scaffolded),
      true
    )

    const progress = events.filter((e) => e.kind === 'progress')
    assert.ok(progress.some((e) => e.kind === 'progress' && e.chaptersTotal === 2))
    assert.ok(
      progress.some((e) => e.kind === 'progress' && e.chapterId === 'a1' && e.chapterIndex === 1)
    )
    assert.ok(
      progress.some((e) => e.kind === 'progress' && e.chapterId === 'a2' && e.chapterIndex === 2),
      '章号按 stdout 出现顺序数，不是按清单猜'
    )
    assert.equal(
      Math.max(0, ...progress.map((e) => (e.kind === 'progress' ? (e.framesTotal ?? 0) : 0))),
      72,
      '帧总数按章走，两章不累加成整片 144'
    )
    assert.equal(studio.buildStatus().action, 'long')
    assert.equal(events.at(-1)?.kind, 'done')

    const journal = parseJournalLines(readFileSync(join(f.dir, JOURNAL_FILE_NAME), 'utf8'))
    assert.deepEqual(journal.errors, [])
    const targets = journal.entries.map((e) => e.target)
    assert.ok(targets.includes('long chapter scaffold'))
    assert.ok(targets.includes('long manifest'))
    assert.ok(targets.includes('long build'))
    assert.ok(journal.entries.some((e) => e.target === 'long manifest' && e.source === 'agent'))
    assert.equal(
      journal.entries.some((e) => e.target === 'studio scaffold' || e.target === 'studio build'),
      false,
      '长片链不该冒用主链的账本条目'
    )
    assert.equal(
      readFileSync(result.logPath, 'utf8').includes('build-long.mjs'),
      true,
      '长片日志落在 long/qa 下且记的是真实命令'
    )
    assert.ok(
      result.logPath.includes(join('studio', 'long', 'qa')),
      `日志目录不对：${result.logPath}`
    )
  } finally {
    f.cleanup()
  }
})
