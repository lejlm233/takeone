/**
 * 拍网格实测（主进程侧）：ffmpeg 解码成单声道 PCM，再走 shared/bpm-detect 的纯函数口径。
 *
 * 为什么和 head-silence 分开放：audio-offset 只测「开头几秒有多静」，一次解码 2s 就够；
 * 拍分析要看整段（几十秒），解码窗口、采样率、超时都得单独定，硬凑一个文件会两边互相将就。
 *
 * 口径：44.1k 单声道、最长分析 ANALYZE_SEC 秒（长曲取前段足够稳）；测不出来就回
 * `ok:false` 而不是抛——挂配乐是常态动作，一次分析失败不该把调用方（AI / UI）卡住。
 */
import { spawnSync } from 'node:child_process'
import {
  MIN_BPM_CONFIDENCE,
  bpmFromMono,
  roundBpm,
  type BpmResult
} from '../../shared/bpm-detect.ts'
import type { BinPaths } from '../../node/ffmpeg-post.ts'
import { DEFAULT_AUDIO_BINS } from '../tts/audio-offset.ts'

/** 分析采样率：拍分析要覆盖到 2kHz 左右的起音，44.1k 够且不必更高 */
const SAMPLE_RATE = 44_100
/** 最长分析秒数：再长对拍网格没增益，只费解码 */
const ANALYZE_SEC = 90

export interface BpmProbe {
  ok: boolean
  bpm?: number
  beatSec?: number
  firstBeatSec?: number
  confidence?: number
  analyzedSec?: number
  /** ok:false 时点名原因（没测出来 / 置信度不够） */
  reason?: string
}

function decodeMono(buffer: Buffer, bins: BinPaths): Float32Array | undefined {
  const r = spawnSync(
    bins.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      'pipe:0',
      '-t',
      String(ANALYZE_SEC),
      '-ac',
      '1',
      '-ar',
      String(SAMPLE_RATE),
      '-f',
      'f32le',
      'pipe:1'
    ],
    { input: buffer, maxBuffer: 64 * 1024 * 1024, timeout: 60_000, windowsHide: true }
  )
  if (r.status !== 0 || !r.stdout || r.stdout.length < 4) return undefined
  const out = new Float32Array(Math.floor(r.stdout.length / 4))
  for (let i = 0; i < out.length; i++) out[i] = r.stdout.readFloatLE(i * 4)
  return out
}

/** 字节 -> 拍网格（纯计算，不碰磁盘）；测不出返回 undefined */
export function bpmFromAudioBuffer(
  buffer: Buffer,
  bins: BinPaths = DEFAULT_AUDIO_BINS
): BpmResult | undefined {
  if (buffer.length === 0) return undefined
  try {
    const samples = decodeMono(buffer, bins)
    if (!samples || samples.length < SAMPLE_RATE * 4) return undefined
    return bpmFromMono(samples, SAMPLE_RATE)
  } catch (e) {
    console.warn(`[bpm] 拍分析失败：${e instanceof Error ? e.message : String(e)}`)
    return undefined
  }
}

/** 置信度不够就不算测出来：宁可让调用方回退缺省网格，也不挂一条猜出来的拍 */
export function probeToBpmProbe(result: BpmResult | undefined): BpmProbe {
  if (!result)
    return { ok: false, reason: '没测出稳定拍（纯氛围垫乐、过短或解码失败），建议按缺省 124BPM 走' }
  if (result.confidence < MIN_BPM_CONFIDENCE)
    return {
      ok: false,
      bpm: roundBpm(result.bpm),
      confidence: Math.round(result.confidence * 1000) / 1000,
      reason: `置信度 ${Math.round(result.confidence * 100) / 100} 低于门槛 ${MIN_BPM_CONFIDENCE}，这条拍不建议用`
    }
  return {
    ok: true,
    bpm: roundBpm(result.bpm),
    beatSec: Math.round(result.beatSec * 1e6) / 1e6,
    firstBeatSec: Math.round(result.firstBeatSec * 1000) / 1000,
    confidence: Math.round(result.confidence * 1000) / 1000,
    analyzedSec: Math.round(result.analyzedSec * 10) / 10
  }
}
