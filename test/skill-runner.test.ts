/** 进程编排的白名单与围栏：不真跑 sh/node，用假 spawn 验参数、进度、互斥、超时与取消 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import {
  SHOWREEL_CLI_FILES,
  SHOWREEL_ENV_DIR,
  cliPath,
  isSafeAudio,
  resolveShowreelRoot
} from '../src/main/skills/locate.ts'
import { SHOWREEL_SAMPLES_ENV } from '../src/main/skills/audio-tier.ts'
import { resolveLibraryRoot } from '../src/main/skills/library.ts'
import {
  SkillRunner,
  ffmpegBin,
  isSafeArg,
  isWhitelistedInvocation,
  nodeBin,
  resolveCommand,
  selfNodeCommand,
  shBin,
  type AudioBuildAction,
  type FramesAction,
  type LongAction,
  type SamplesAction,
  type RunOutcome,
  type SpawnFn
} from '../src/main/skills/runner.ts'

function fakeSkillRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'takeone-runner-skill-'))
  for (const cli of SHOWREEL_CLI_FILES) {
    const file = cliPath(root, cli)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '#!/bin/sh\n', 'utf8')
  }
  return root
}

function fixture(): { projectDir: string; studioDir: string; root: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'takeone-runner-'))
  const projectDir = join(base, 'project')
  const studioDir = join(projectDir, 'studio')
  const root = fakeSkillRoot()
  mkdirSync(studioDir, { recursive: true })
  return {
    projectDir,
    studioDir,
    root,
    cleanup: () => {
      rmSync(base, { recursive: true, force: true })
      rmSync(root, { recursive: true, force: true })
    }
  }
}

interface BuildActionInput {
  kind: 'build'
  root: string
  projectDir: string
  studioDir: string
  fps: number
  size: string
  scale?: 1 | 2
  audio: 'synth'
  determinism: boolean
  textcheck: boolean
  logDir: string
}

const buildAction = (f: ReturnType<typeof fixture>): BuildActionInput => ({
  kind: 'build' as const,
  root: f.root,
  projectDir: f.projectDir,
  studioDir: f.studioDir,
  fps: 30,
  size: '1080x1920',
  scale: 1,
  audio: 'synth' as const,
  determinism: true,
  textcheck: true,
  logDir: f.studioDir
})

test('resolveCommand：build.sh 的 cwd 固定、SKILL 必注入、规格走环境变量', () => {
  const f = fixture()
  try {
    const cmd = resolveCommand(buildAction(f), 123456)
    assert.equal(cmd.command, shBin())
    assert.deepEqual(cmd.args, ['build.sh'])
    assert.equal(cmd.cwd, f.studioDir)
    assert.equal(cmd.env.SKILL, f.root, '覆盖 scaffold.sh 写死的技能路径')
    assert.equal(cmd.env.FPS, '30')
    assert.equal(cmd.env.SIZE, '1080x1920')
    assert.equal(cmd.env.TAKEONE_SCALE, '1')
    assert.equal(cmd.env.AUDIO, 'synth')
    assert.equal(cmd.env.DETERMINISM, '1')
    assert.equal(cmd.env.TEXTCHECK, '1')
    assert.ok(cmd.timeoutMs > 60_000, '出片是分钟级，超时不能按秒算')
    assert.ok(cmd.logPath.includes(join('qa', 'runner-123456.log')))
    assert.equal(isWhitelistedInvocation(cmd.command, cmd.args), true)
  } finally {
    f.cleanup()
  }
})

test('resolveCommand：scaffold 把工程锁定的画幅/帧率写进 delivery.json', () => {
  const f = fixture()
  try {
    const cmd = resolveCommand({
      kind: 'scaffold',
      root: f.root,
      projectDir: f.projectDir,
      dest: f.studioDir,
      audio: 'synth',
      size: '1080x1920',
      fps: 30,
      logDir: f.projectDir
    })
    assert.deepEqual(cmd.args.slice(-4), ['--size', '1080x1920', '--fps', '30'])
    assert.equal(isWhitelistedInvocation(cmd.command, cmd.args), true)
  } finally {
    f.cleanup()
  }
})

test('resolveCommand：围栏逐条拒绝越界 dest、非法规格与假技能根', () => {
  const f = fixture()
  try {
    assert.throws(
      () =>
        resolveCommand({
          kind: 'scaffold',
          root: f.root,
          projectDir: f.projectDir,
          dest: join(f.projectDir, '..', 'escape'),
          audio: 'synth',
          size: '1080x1920',
          fps: 30,
          logDir: f.projectDir
        }),
      /必须落在工程目录内/
    )
    assert.throws(() => resolveCommand({ ...buildAction(f), fps: 0 }), /FPS\/SIZE 不合法/)
    assert.throws(
      () => resolveCommand({ ...buildAction(f), size: '1920x1080; echo pwn' }),
      /FPS\/SIZE 不合法/
    )
    assert.throws(
      () => resolveCommand({ ...buildAction(f), audio: 'evil' as 'synth' }),
      /AUDIO 不合法/
    )
    assert.throws(
      () => resolveCommand({ ...buildAction(f), root: join(f.projectDir, 'not-a-skill') }),
      /技能根目录不是可用的/
    )
    assert.equal(isSafeAudio('evil'), false)
  } finally {
    f.cleanup()
  }
})

test('白名单：sh build.sh / sh scaffold.sh / 具名技能 CLI / 固定形态 ffmpeg，其余一律拒', () => {
  assert.equal(isWhitelistedInvocation(shBin(), ['build.sh']), true)
  assert.equal(
    isWhitelistedInvocation(shBin(), [
      cliPath('/skill', 'scripts/scaffold.sh'),
      '/tmp/p',
      '--audio',
      'synth'
    ]),
    true
  )
  assert.equal(
    isWhitelistedInvocation(nodeBin(), ['/skill/scripts/inspect.mjs', 'qa', 'out/final.mp4']),
    true
  )
  assert.equal(
    isWhitelistedInvocation(nodeBin(), ['/skill/scripts/build-long.mjs', '/p/long/chapters.json']),
    true
  )
  assert.equal(
    isWhitelistedInvocation(nodeBin(), ['/skill/scripts/audio.mjs', 'samples', 'salamander']),
    true
  )
  assert.equal(isWhitelistedInvocation(shBin(), ['-c', 'rm -rf /']), false)
  assert.equal(isWhitelistedInvocation('rm', ['-rf', '/']), false)
  assert.equal(isWhitelistedInvocation(shBin(), ['build.sh', '; echo pwn']), false)
  // 旧规则放过任意 .mjs：现在只认技能自带的这几个
  assert.equal(isWhitelistedInvocation(nodeBin(), ['/skill/scripts/evil.mjs', 'x']), false)
  assert.equal(isWhitelistedInvocation(nodeBin(), ['/skill/scripts/render.mjs', '/p']), true)
  assert.equal(isWhitelistedInvocation(ffmpegBin(), ['-v', 'error', '-y', '-i', '/m/a.mp4']), true)
  assert.equal(isWhitelistedInvocation(ffmpegBin(), ['-i', '/m/a.mp4', 'out.mp4']), false)
  assert.equal(isSafeArg('1080x1920'), true)
  assert.equal(isSafeArg('$(whoami)'), false)
  assert.equal(isSafeArg('a\nsh -c evil'), false)
})

test('resolveCommand：long 只吃相对 studioDir 的三个路径，绝对/越界/坏 retries 全拒', () => {
  const f = fixture()
  const longAction = (over: Partial<LongAction> = {}): LongAction => ({
    kind: 'long',
    root: f.root,
    projectDir: f.projectDir,
    studioDir: f.studioDir,
    manifest: join('long', 'chapters.json'),
    out: join('long', 'out', 'final.mp4'),
    cache: join('long', '.showreel-cache'),
    retries: 1,
    logDir: f.projectDir,
    ...over
  })
  try {
    const cmd = resolveCommand(longAction(), 1)
    assert.equal(cmd.command, selfNodeCommand())
    assert.deepEqual(cmd.args, [
      cliPath(f.root, 'scripts/build-long.mjs'),
      join(f.studioDir, 'long', 'chapters.json'),
      '--out',
      join(f.studioDir, 'long', 'out', 'final.mp4'),
      '--cache',
      join(f.studioDir, 'long', '.showreel-cache'),
      '--retries',
      '1'
    ])
    assert.equal(cmd.cwd, f.studioDir)
    assert.equal(cmd.env.SKILL, f.root)
    assert.equal(cmd.timeoutMs, 0, '长片不设挂钟上限')
    assert.ok(cmd.idleMs > 0, '改用空闲计时判卡死')
    assert.equal(isWhitelistedInvocation(cmd.command, cmd.args), true)
    assert.throws(() => resolveCommand(longAction({ manifest: '..\\chapters.json' })), /相对路径/)
    assert.throws(() => resolveCommand(longAction({ out: 'C:\\Windows\\x.mp4' })), /相对路径/)
    assert.throws(() => resolveCommand(longAction({ retries: 9 })), /--retries/)
    assert.throws(
      () => resolveCommand(longAction({ studioDir: join(f.projectDir, '..', 'elsewhere') })),
      /不在当前工程内/
    )
  } finally {
    f.cleanup()
  }
})

test('resolveCommand：frames 的 ffmpeg 参数由应用拼死，只放行 fps/scale 两个滤镜', () => {
  const f = fixture()
  const framesAction = (over: Partial<FramesAction> = {}): FramesAction => ({
    kind: 'frames',
    root: f.root,
    projectDir: f.projectDir,
    studioDir: f.studioDir,
    source: join(f.projectDir, 'media', 'clip.mp4'),
    dest: join('assets', 'clip'),
    fps: 24,
    maxFrames: 900,
    width: 1280,
    logDir: f.projectDir,
    ...over
  })
  try {
    const cmd = resolveCommand(framesAction(), 2)
    assert.equal(cmd.command, ffmpegBin())
    assert.deepEqual(cmd.args, [
      '-v',
      'error',
      '-y',
      '-i',
      join(f.projectDir, 'media', 'clip.mp4'),
      '-vf',
      'fps=24,scale=1280:-2',
      '-start_number',
      '0',
      '-frames:v',
      '900',
      '-q:v',
      '3',
      join(f.studioDir, 'assets', 'clip', 'f%04d.jpg')
    ])
    assert.equal(resolveCommand(framesAction({ width: undefined })).args[6], 'fps=24')
    assert.throws(() => resolveCommand(framesAction({ maxFrames: 100_000 })), /帧数上限/)
    assert.throws(() => resolveCommand(framesAction({ dest: '..\\evil' })), /安全的相对路径/)
    assert.throws(() => resolveCommand(framesAction({ source: 'media/clip.mp4' })), /绝对路径/)
    assert.throws(() => resolveCommand(framesAction({ width: 8 })), /抽帧宽度/)
    assert.equal(isWhitelistedInvocation(cmd.command, cmd.args), true)
  } finally {
    f.cleanup()
  }
})

test('resolveCommand：samples 只认白名单包名，并把存放目录注入 SHOWREEL_SAMPLES', () => {
  const f = fixture()
  const samplesDir = join(f.projectDir, 'samples')
  const samplesAction = (over: Partial<SamplesAction> = {}): SamplesAction => ({
    kind: 'samples',
    root: f.root,
    projectDir: f.projectDir,
    pack: 'salamander',
    samplesDir,
    logDir: f.projectDir,
    ...over
  })
  try {
    const cmd = resolveCommand(samplesAction(), 3)
    assert.deepEqual(cmd.args, [cliPath(f.root, 'scripts/audio.mjs'), 'samples', 'salamander'])
    assert.equal(cmd.cwd, f.projectDir)
    assert.equal(cmd.env[SHOWREEL_SAMPLES_ENV], samplesDir, '技能侧 SAMPLES_DIR 跟着这个键走')
    assert.equal(cmd.env.SKILL, f.root)
    assert.equal(cmd.timeoutMs, 5 * 60_000, '下载有挂钟上限：它不该出现长片那种无声期')
    assert.equal(isWhitelistedInvocation(cmd.command, cmd.args), true)
    assert.throws(() => resolveCommand(samplesAction({ pack: '../../evil' })), /采样包只能是/)
    assert.throws(() => resolveCommand(samplesAction({ pack: 'anything' })), /采样包只能是/)
    assert.throws(() => resolveCommand(samplesAction({ samplesDir: 'relative/dir' })), /绝对路径/)
  } finally {
    f.cleanup()
  }
})

interface FakeChild {
  child: EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter }
  spawn: SpawnFn
}

function fakeSpawn(lines: string[], exitCode = 0, hold = false): FakeChild {
  const child = new EventEmitter() as FakeChild['child']
  child.pid = 99999999 // 不存在的 pid：cancel 的 taskkill 无副作用
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  const spawn: SpawnFn = () => {
    if (!hold)
      setImmediate(() => {
        for (const line of lines) child.stdout.emit('data', Buffer.from(line + '\n'))
        child.emit('close', exitCode)
      })
    return child as never
  }
  return { child, spawn }
}

test('SkillRunner：帧进度解析、日志落盘、单任务互斥', async () => {
  const f = fixture()
  const fake = fakeSpawn([
    'rendering 900 frames × 1 sample(s) @ 1080x1920 30fps',
    '  90/900 frames  2s',
    'PASS  size — 1080x1920'
  ])
  try {
    const cmd = resolveCommand(buildAction(f))
    const seen: string[] = []
    const runner = new SkillRunner(fake.spawn)
    const outcome = await new Promise<RunOutcome>((resolveP) => {
      runner.start(cmd, {
        onLine: (line) => seen.push(line),
        onFinish: resolveP
      })
      assert.throws(() => runner.start(cmd, { onFinish: resolveP }), /已有出片任务/)
    })
    assert.equal(outcome.exitCode, 0)
    assert.equal(outcome.framesDone, 90)
    assert.equal(outcome.framesTotal, 900)
    assert.equal(outcome.phase, 'done')
    assert.equal(seen.length, 3)
    const log = readFileSync(cmd.logPath, 'utf8')
    assert.ok(log.includes('sh build.sh'))
    assert.ok(log.includes('90/900 frames'))
    assert.ok(log.includes('PASS  size'))
    assert.equal(runner.isRunning(), false)
  } finally {
    f.cleanup()
  }
})

test('SkillRunner：超时与取消如实进 outcome，不误报成功', async () => {
  const f = fixture()
  const fake = fakeSpawn([], 0, true)
  try {
    const cmd = { ...resolveCommand(buildAction(f)), timeoutMs: 25 }
    const runner = new SkillRunner(fake.spawn)
    const waited = new Promise<RunOutcome>((resolveP) => {
      runner.start(cmd, { onFinish: resolveP })
    })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(runner.cancel('测试取消'), true)
    fake.child.emit('close', 1)
    const outcome = await waited
    assert.equal(outcome.timedOut, true)
    assert.equal(outcome.cancelled, true)
    assert.equal(outcome.phase, 'cancelled')
    assert.equal(outcome.reason, '测试取消')
  } finally {
    f.cleanup()
  }
})

test('两条定位链互不串：showreel 的环境变量不改变 lemo 风格库解析', () => {
  const before = process.env[SHOWREEL_ENV_DIR]
  const lemoHome = process.env.LEMO_OPUSCAR_HOME
  try {
    process.env[SHOWREEL_ENV_DIR] = '/tmp/showreel'
    process.env.LEMO_OPUSCAR_HOME = '/tmp/lemo-lib'
    assert.equal(resolveShowreelRoot(), '/tmp/showreel')
    assert.equal(resolveLibraryRoot(), '/tmp/lemo-lib')
    assert.equal(resolveLibraryRoot('/tmp/lemo-override'), '/tmp/lemo-override')
  } finally {
    if (before === undefined) delete process.env[SHOWREEL_ENV_DIR]
    else process.env[SHOWREEL_ENV_DIR] = before
    if (lemoHome === undefined) delete process.env.LEMO_OPUSCAR_HOME
    else process.env.LEMO_OPUSCAR_HOME = lemoHome
  }
})

test('SkillRunner：长片不设挂钟上限，改用空闲计时判卡死', async () => {
  const f = fixture()
  const { child, spawn } = fakeSpawn([], 0, true)
  const long: LongAction = {
    kind: 'long',
    root: f.root,
    projectDir: f.projectDir,
    studioDir: f.studioDir,
    manifest: 'long/chapters.json',
    out: 'long/out/final.mp4',
    cache: 'long/.showreel-cache',
    retries: 0,
    logDir: f.projectDir
  }
  try {
    const cmd = { ...resolveCommand(long), idleMs: 40 }
    assert.equal(cmd.timeoutMs, 0)
    const runner = new SkillRunner(spawn)
    const waited = new Promise<RunOutcome>((resolveP) => {
      runner.start(cmd, { onFinish: resolveP })
    })
    child.stdout.emit('data', Buffer.from('chapter a1: render attempt 1/1\n'))
    await new Promise((r) => setTimeout(r, 20))
    // 第二行把计时器往后推：有输出就续命，这是长片能跑几十分钟的前提
    child.stdout.emit('data', Buffer.from('  30/90 frames  2s\n'))
    await new Promise((r) => setTimeout(r, 70))
    child.emit('close', 1)
    const outcome = await waited
    assert.equal(outcome.timedOut, true)
    assert.equal(outcome.cancelled, true)
    assert.match(outcome.reason ?? '', /没有任何输出/)
    assert.equal(outcome.chapterId, 'a1')
    assert.equal(outcome.chapterIndex, 1)
    assert.equal(outcome.framesDone, 30)
  } finally {
    f.cleanup()
  }
})

// ===== P1-F 按需渲染：小样只能落 preview/，参数围栏与出片同级 =====

test('resolveCommand：render 小样的 argv / 目录围栏与「不许碰 out/」', () => {
  const f = fixture()
  try {
    const cmd = resolveCommand({
      kind: 'render',
      root: f.root,
      projectDir: f.projectDir,
      studioDir: f.studioDir,
      startSec: 3.5,
      durationSec: 2,
      fps: 30,
      size: '1080x1920',
      out: 'preview/clip-3.50-2.00.mp4',
      logDir: f.studioDir
    })
    assert.deepEqual(cmd.args.slice(1), [
      '.',
      '--start',
      '3.5',
      '--duration',
      '2',
      '--fps',
      '30',
      '--size',
      '1080x1920',
      '--out',
      'preview/clip-3.50-2.00.mp4'
    ])
    assert.equal(cmd.cwd, f.studioDir)
    assert.equal(isWhitelistedInvocation(cmd.command, cmd.args), true)

    const bad = (patch: Record<string, unknown>): string => {
      try {
        resolveCommand({
          kind: 'render',
          root: f.root,
          projectDir: f.projectDir,
          studioDir: f.studioDir,
          startSec: 0,
          durationSec: 2,
          fps: 30,
          size: '1080x1920',
          out: 'preview/a.mp4',
          logDir: f.studioDir,
          ...patch
        } as never)
        return ''
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    }
    assert.match(bad({ out: 'out/final.mp4' }), /studio\/preview\//, '小样永远碰不到成片')
    assert.match(bad({ out: '../escape.mp4' }), /相对路径/)
    assert.match(bad({ durationSec: 60 }), /0\.5–15 秒/)
    assert.match(bad({ startSec: -1 }), /0–3600 秒/)
    assert.match(bad({ fps: 0 }), /FPS\/SIZE/)
  } finally {
    f.cleanup()
  }
})

test('resolveCommand：4K 倍率走 env，逻辑舞台不动，独立复核按成片真实像素验', () => {
  const f = fixture()
  try {
    const cmd = resolveCommand({ ...buildAction(f), scale: 2 }, 123456)
    assert.equal(cmd.env.TAKEONE_SCALE, '2')
    assert.equal(cmd.env.SIZE, '1080x1920', 'SIZE 永远是逻辑画幅，绝不能塞 3840x2160')
    assert.match(cmd.label, /SCALE=2/)
    assert.throws(() => resolveCommand({ ...buildAction(f), scale: 3 } as never), /SCALE 不合法/)
    const inspect = resolveCommand(
      {
        kind: 'inspect',
        root: f.root,
        projectDir: f.projectDir,
        studioDir: f.studioDir,
        mp4: 'out/final.mp4',
        fps: 30,
        size: '3840x2160',
        audioRequired: true,
        logDir: f.studioDir
      },
      123456
    )
    const at = inspect.args.indexOf('--expect-size')
    assert.ok(at >= 0)
    assert.equal(inspect.args[at + 1], '3840x2160', '独立复核不注入倍率，期望尺寸就是成片像素')
  } finally {
    f.cleanup()
  }
})

test('自动混音：受控只跑 audio.mjs build，产物锁在 studio/audio/', () => {
  const f = fixture()
  try {
    const action: AudioBuildAction = {
      kind: 'audio',
      root: f.root,
      projectDir: f.projectDir,
      studioDir: f.studioDir,
      score: 'score.mjs',
      out: 'audio/music.wav',
      logDir: f.studioDir
    }
    const cmd = resolveCommand(action)
    assert.ok(isWhitelistedInvocation(cmd.command, cmd.args), 'audio.mjs 在 CLI 白名单里')
    assert.ok(cmd.args.some((a) => /audio\.mjs$/.test(a)))
    assert.equal(cmd.args[cmd.args.indexOf('build') + 1], 'score.mjs')
    assert.equal(cmd.args[cmd.args.indexOf('--out') + 1], 'audio/music.wav')
    assert.equal(cmd.cwd, f.studioDir)

    assert.throws(() => resolveCommand({ ...action, score: '../evil.mjs' }), /score\.mjs/)
    assert.throws(() => resolveCommand({ ...action, out: 'out/final.mp4' }), /studio\/audio/)
  } finally {
    f.cleanup()
  }
})
