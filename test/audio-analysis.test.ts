/**
 * 音频实测（P6 的 probe_audio 底座）。
 *
 * 两条各自独立：`parseEbur128Summary` 是纯函数，喂本机 ffmpeg 的原样输出验解析；
 * `measureAudioShape` 的命令形状与失败口径靠注入的 `run` 验（照 skills/runner.ts 的 SpawnFn 先例）。
 * 单测不绑真 ffmpeg——装了也会变成长期抖动源；真跑一次在真机验收里。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_ANALYZE_SEC,
  measureAudioShape,
  parseEbur128Summary,
  type RunBin
} from '../src/main/audio/analysis.ts'
import type { ProjectService } from '../src/main/project/store.ts'
import type { MediaRecord } from '../src/shared/project-schema.ts'

/** mediaInfoAt 的回货形状（去掉台账里那两个名字字段） */
type MediaInfo = Omit<MediaRecord, 'file' | 'ref'>

/** 2026-11-05 本机 ffmpeg（`-af ebur128=peak=true -f null -`）的原样形态：进度行与 Summary 块并存 */
const FFMPEG_LOG = [
  '[Parsed_ebur128_0 @ 00000256d166fc00] Parsed_ebur128 settings: audio_log=0 video_win=0 size_win=0 peak=true',
  '[Parsed_ebur128_0 @ 00000256d166fc00] t: 1.39998    TARGET:-23 LUFS    M: -19.9 S:-120.7     I: -19.9 LUFS       LRA:   3.3 LU',
  '[Parsed_ebur128_0 @ 00000256d166fc00] t: 1.99998    TARGET:-23 LUFS    M: -19.9 S:-120.7     I: -19.9 LUFS       LRA:   3.3 LU',
  '[out#0/null @ 00000256d166fc00] video:0kB audio:172kB subtitle:0kB other streams:0kB global headers:0kB muxing overhead: unknown',
  'size=N/A time=00:00:01.99 bitrate=N/A speed= 345x',
  '[Parsed_ebur128_0 @ 00000256d166fc00] Summary:',
  '',
  '  Integrated loudness:',
  '    I:         -21.8 LUFS',
  '    Threshold: -31.8 LUFS',
  '',
  '  Loudness range:',
  '    LRA:         8.4 LU',
  '    Threshold:   0.0 LUFS',
  '    LRA low:     0.0 LUFS',
  '    LRA high:    0.0 LUFS',
  '',
  '  True peak:',
  '    Peak:      -18.1 dBFS',
  ''
].join('\n')

interface ProbeStub {
  projects: ProjectService
  abs: string
  /** 探针向存储要过什么：只该是（这个工程目录，裸文件名） */
  asked: { dir: string; name: string }[]
  calls: { cmd: string; args: string[] }[]
}

/** 只带 measureAudioShape 用到的那三个方法：探针要验的是命令形状，不是工程存储 */
function stubProjects(opts: {
  durationSec?: number
  probeError?: string
  missing?: boolean
}): ProbeStub {
  const abs = 'Z:/proj/audio/bgm.wav'
  const calls: ProbeStub['calls'] = []
  const asked: ProbeStub['asked'] = []
  const projects = {
    binPaths: () => ({ ffmpeg: 'Z:/bins/ffmpeg.exe', ffprobe: 'Z:/bins/ffprobe.exe' }),
    resolveMediaFileAt: (dir: string, name: string) => {
      asked.push({ dir, name })
      if (opts.missing) throw new Error(`工程素材里没有这个文件：${name}`)
      return abs
    },
    mediaInfoAt: (dir: string, name: string): MediaInfo => {
      asked.push({ dir, name })
      return opts.probeError
        ? { error: opts.probeError }
        : { durationSec: opts.durationSec, hasAudio: true }
    }
  }
  return { projects: projects as unknown as ProjectService, abs, asked, calls }
}

function recorder(stderr: string, status = 0): { run: RunBin; calls: ProbeStub['calls'] } {
  const calls: ProbeStub['calls'] = []
  return {
    calls,
    run: (cmd, args) => {
      calls.push({ cmd, args })
      return { status, stdout: '', stderr }
    }
  }
}

// ===== 1. 解析：吃真实形态 =====

test('ebur128 解析读的是 Summary 块，不是每帧进度行（两者数值不同）', () => {
  const s = parseEbur128Summary(FFMPEG_LOG)
  assert.deepEqual(s, { integratedLufs: -21.8, truePeakDb: -18.1, lraLu: 8.4 })
})

test('纯静音的 -inf 解析成 null（不是一个数）', () => {
  const s = parseEbur128Summary(
    'Summary:\n\n  Integrated loudness:\n    I:         -inf LUFS\n    Threshold: -inf LUFS\n'
  )
  assert.equal(s.integratedLufs, null)
})

test('没开 peak 时 True peak 缺席：字段没有就是没有，不编一个数', () => {
  const s = parseEbur128Summary(
    'Summary:\n\n  Integrated loudness:\n    I:  -14.2 LUFS\n\n  Loudness range:\n    LRA:  5.5 LU\n'
  )
  assert.deepEqual(s, { integratedLufs: -14.2, truePeakDb: null, lraLu: 5.5 })
})

test('空文本与陌生格式都回全 null，不抛', () => {
  assert.deepEqual(parseEbur128Summary(''), {
    integratedLufs: null,
    truePeakDb: null,
    lraLu: null
  })
  assert.equal(parseEbur128Summary('ffmpeg: unrecognized option').integratedLufs, null)
})

// ===== 2. 命令形状与口径 =====

test('时长与响度并排回：ref 走台账口径，命令带 peak=true', () => {
  const p = stubProjects({ durationSec: 8 })
  const r = recorder(FFMPEG_LOG)
  const out = measureAudioShape(p.projects, 'Z:/proj', 'bgm.wav', r.run)
  assert.deepEqual(
    {
      ok: out.ok,
      file: out.file,
      ref: out.ref,
      durationSec: out.durationSec,
      lufs: out.lufs,
      truePeakDb: out.truePeakDb
    },
    {
      ok: true,
      file: 'bgm.wav',
      ref: '@media/bgm.wav',
      durationSec: 8,
      lufs: -21.8,
      truePeakDb: -18.1
    }
  )
  assert.equal(out.analyzedSec, undefined, '短于闸值不该出现截断标注')
  assert.equal(r.calls.length, 1)
  const args = r.calls[0].args
  assert.equal(r.calls[0].cmd, 'Z:/bins/ffmpeg.exe')
  assert.ok(
    args.includes('-i') && args[args.indexOf('-i') + 1] === p.abs,
    '喂的是解析出来的绝对路径'
  )
  const af = args.indexOf('-af')
  assert.deepEqual(
    [args[af], args[af + 1]],
    ['-af', 'ebur128=peak=true'],
    '不开 peak 就没有 True peak 可报'
  )
  assert.ok(!args.includes('-t'), '没超上限不该截断')
})

test('@media/ 前缀进来也认：裸名才是 resolveMediaFileAt 的口径', () => {
  const p = stubProjects({ durationSec: 2 })
  const out = measureAudioShape(p.projects, 'Z:/proj', '@media/bgm.wav', recorder(FFMPEG_LOG).run)
  assert.equal(out.ok, true)
  assert.equal(out.file, 'bgm.wav')
  assert.deepEqual(
    p.asked,
    [
      { dir: 'Z:/proj', name: 'bgm.wav' },
      { dir: 'Z:/proj', name: 'bgm.wav' }
    ],
    '要盘上路径与探时长都用裸名：@media/ 是回货口径，不是入货口径'
  )
})

test('超长只量前 600 秒并在结果里点名：分析窗口不等于成片时长', () => {
  const p = stubProjects({ durationSec: 900 })
  const r = recorder(FFMPEG_LOG)
  const out = measureAudioShape(p.projects, 'Z:/proj', 'long.wav', r.run)
  assert.equal(out.analyzedSec, MAX_ANALYZE_SEC)
  assert.equal(out.durationSec, 900)
  const args = r.calls[0].args
  const t = args.indexOf('-t')
  assert.deepEqual([args[t], args[t + 1]], ['-t', String(MAX_ANALYZE_SEC)])
})

test('量不到就 ok:false 加原因，一次都不抛：探针失败不该掐断角色那一轮', () => {
  const missing = stubProjects({ missing: true })
  const r1 = recorder(FFMPEG_LOG)
  const out1 = measureAudioShape(missing.projects, 'Z:/proj', 'gone.wav', r1.run)
  assert.equal(out1.ok, false)
  assert.match(out1.reason ?? '', /工程素材里没有这个文件/)
  assert.equal(r1.calls.length, 0, '文件都不在就别起进程')

  const probed = stubProjects({ probeError: 'ffprobe 退 1' })
  const out2 = measureAudioShape(probed.projects, 'Z:/proj', 'bgm.wav', recorder(FFMPEG_LOG).run)
  assert.equal(out2.ok, false)
  assert.match(out2.reason ?? '', /时长探测失败/)

  const boom = stubProjects({ durationSec: 8 })
  const out3 = measureAudioShape(boom.projects, 'Z:/proj', 'bgm.wav', recorder('解码破了', 1).run)
  assert.equal(out3.ok, false)
  assert.match(out3.reason ?? '', /解码失败（ffmpeg 退出 1）/)

  const silent = stubProjects({ durationSec: 8 })
  const out4 = measureAudioShape(
    silent.projects,
    'Z:/proj',
    'bgm.wav',
    recorder('Summary:\n  Integrated loudness:\n    I:  -inf LUFS\n').run
  )
  assert.equal(out4.ok, false)
  assert.match(out4.reason ?? '', /没解析出 ebur128 的 Integrated/)
})
