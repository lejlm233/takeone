/**
 * 音频实测（主进程侧，P6）：一条音轨的真实时长与响度。
 *
 * 为什么要单独一层：混音师的落点与增益全靠这两个数——`synth_bgm` 返回的 durationSec 是设计值，
 * 编码到 wav 会有 padding，TTS 实际读出来的秒数更和 estSec 无关。2026-11-05 真机那条 20 秒片就是
 * 按估计排时间轴，结果音画对不齐。响度更要实测：技能侧的正路是总线收到 −14 LUFS 量级，
 * 「听起来差不多」在这条链上没有任何验收位。
 *
 * 口径：ebur128（ITU-R BS.1770 的 ffmpeg 实现）出 Integrated / True Peak / LRA；时长走工程现成的
 * ffprobe 探测，和台账里那个数同一个来源，不给两套真相。
 *
 * `run` 是注入点（照 skills/runner.ts 的 SpawnFn 先例）：单测喂录好的 ffmpeg stderr 验解析，
 * 真 ffmpeg 只在真机验收里跑。仓里的测试没有 skip 机制，绑死真 ffmpeg 就是长期抖动源。
 *
 * 这条通道是**探针**，不是技能命令：它跟 `measureBpmAt`（project/inspect.ts）同级，
 * 只在主进程读工程 audio/ 里的一个文件，不进 `runner.ts` 的进程白名单。
 */
import { spawnSync } from 'node:child_process'
import type { RunResult } from '../../node/ffmpeg-post.ts'
import type { ProjectService } from '../project/store.ts'

/** 注入点：跑一条命令拿 stdout/stderr（默认真 spawnSync，测试给假的） */
export type RunBin = (cmd: string, args: string[]) => RunResult

/** 最长分析秒数：一条片子的音轨用不完，超长只费解码；截到这儿会在结果里点名 */
export const MAX_ANALYZE_SEC = 600

function defaultRun(cmd: string, args: string[]): RunResult {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000
  })
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

export interface LoudnessSummary {
  /** 集成响度 LUFS；BS.1770 的 -inf（纯静音）解析成 null */
  integratedLufs: number | null
  truePeakDb: number | null
  lraLu: number | null
}

/**
 * 一行里找第一个数：值可能是 `-inf`（BS.1770 的纯静音），认标签不认位置。
 */
function numberAfter(text: string, label: RegExp, value: RegExp): number | null {
  const m = label.exec(text)
  if (!m) return null
  const rest = text.slice(m.index + m[0].length)
  const v = value.exec(rest)
  if (!v) return null
  const raw = v[1]
  if (/^-?inf$/i.test(raw)) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/**
 * 纯函数：ffmpeg 的 ebur128 Summary 文本 → 三个数。
 *
 * 形态是实测出来的（2026-11-05 本机 ffmpeg）：标签与值在**相邻两行**，
 * `Integrated loudness:` 后面才是 `I:  -21.8 LUFS`——按「同一行找数」去解析会恒失败。
 * 只吃最后一个 `Summary:` 之后的块：每帧一行的进度文本里也有 `I:` / `LRA:`，
 * 那是运行中的瞬时值，拿它当集成响度就是读错账。
 * True peak 只有 `-af ebur128=peak=true` 才打印，所以下面那条命令带着这个参数。
 *
 * 解析不出 Integrated 就整份算失败（宁缺毋滥：拿半截数字排时间轴比没有更坏）。
 */
export function parseEbur128Summary(stderr: string): LoudnessSummary {
  const at = stderr.lastIndexOf('Summary:')
  const block = at >= 0 ? stderr.slice(at) : stderr
  const num = String.raw`(-?\d+(?:\.\d+)?|-inf)`
  return {
    integratedLufs: numberAfter(
      block,
      /Integrated loudness:/,
      new RegExp(`^\\s*I:\\s*${num}`, 'mi')
    ),
    truePeakDb: numberAfter(block, /True peak:/, new RegExp(`^\\s*Peak:\\s*${num}`, 'mi')),
    lraLu: numberAfter(block, /Loudness range:/, new RegExp(`^\\s*LRA:\\s*${num}`, 'mi'))
  }
}

export interface AudioShape {
  ok: boolean
  /** 工程 audio/ 里的裸文件名 */
  file: string
  /** 应用侧引用（@media/ 口径，跟台账一致） */
  ref: string
  durationSec?: number
  /** 集成响度 LUFS：混音的目标量级是 −14 上下 */
  lufs?: number
  truePeakDb?: number
  lraLu?: number
  /** 分析窗口截断（文件比 MAX_ANALYZE_SEC 长）时给真实秒数 */
  analyzedSec?: number
  /** ok:false 时点名原因（文件不在 / 解码失败 / 没解析出响度），不抛 */
  reason?: string
}

/** 一条音频的真实形状：时长（工程现成的 ffprobe 口径）+ 响度（ebur128） */
export function measureAudioShape(
  projects: ProjectService,
  dir: string,
  name: string,
  run: RunBin = defaultRun
): AudioShape {
  const bins = projects.binPaths()
  const bare = name.replace(/^@media\//, '')
  const base: AudioShape = { ok: false, file: bare, ref: `@media/${bare}` }
  let abs: string
  let durationSec: number | undefined
  try {
    abs = projects.resolveMediaFileAt(dir, bare)
    const info = projects.mediaInfoAt(dir, bare)
    if (info.error) return { ...base, reason: `时长探测失败：${info.error}` }
    durationSec = info.durationSec
  } catch (e) {
    return { ...base, reason: e instanceof Error ? e.message : String(e) }
  }
  // 只在真的超长时加 -t：短文件喂完整解码，省得给 ffmpeg 一个多余的答案去截自己
  const analyzedSec =
    durationSec !== undefined && durationSec > MAX_ANALYZE_SEC ? MAX_ANALYZE_SEC : undefined
  const r = run(bins.ffmpeg, [
    '-hide_banner',
    '-nostats',
    '-loglevel',
    'info',
    '-i',
    abs,
    ...(analyzedSec === undefined ? [] : ['-t', String(analyzedSec)]),
    '-af',
    'ebur128=peak=true',
    '-f',
    'null',
    '-'
  ])
  if (r.status !== 0)
    return {
      ...base,
      reason: `解码失败（ffmpeg 退出 ${r.status}）：${r.stderr.trim().slice(-400)}`
    }
  const s = parseEbur128Summary(r.stderr)
  if (s.integratedLufs === null)
    return {
      ...base,
      reason: '没解析出 ebur128 的 Integrated：这条文件可能是纯静音或 ffmpeg 版本换了字段'
    }
  return {
    ok: true,
    file: bare,
    ref: base.ref,
    ...(durationSec === undefined ? {} : { durationSec }),
    lufs: s.integratedLufs,
    ...(s.truePeakDb === null ? {} : { truePeakDb: s.truePeakDb }),
    ...(s.lraLu === null ? {} : { lraLu: s.lraLu }),
    ...(analyzedSec === undefined ? {} : { analyzedSec })
  }
}
