/**
 * 合成期音频头部静音测量（主进程侧）：ffmpeg 解码前 2s 成单声道 PCM，
 * 再走 shared/head-silence 的纯函数口径（10ms 帧 RMS 首越 -50 dBFS，封顶 1s）。
 *
 * 为什么在 provider 外面量：provider 只管「文本 → 字节 + 词表」，不碰磁盘/子进程，
 * 单测与替身才能直跑；ffmpeg 路径由工程服务注入（runtime/bin 自愈产物优先）。
 *
 * 播放口径：audioOffsetSec = max(头部静音, 首词在音频内的位置)。
 * 段起点落在 words[0].start，音频从文件的 audioOffsetSec 处起播——两种时间戳口径
 *（语音相对 / 文件相对）都能把首词听觉起点对齐到主时钟。
 */
import { spawnSync } from 'node:child_process'
import { headSilenceFromMono, roundAudioOffsetSec } from '../../shared/head-silence.ts'
import type { BinPaths } from '../../node/ffmpeg-post.ts'

export const DEFAULT_AUDIO_BINS: BinPaths = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }

const SAMPLE_RATE = 16_000
const WINDOW_SEC = 2
/** 与 narrationSegmentSchema.audioOffsetSec 的上限一致：坏文件不许把整段吞掉 */
const MAX_OFFSET_SEC = 1.5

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
      String(WINDOW_SEC),
      '-ac',
      '1',
      '-ar',
      String(SAMPLE_RATE),
      '-f',
      'f32le',
      'pipe:1'
    ],
    { input: buffer, maxBuffer: 16 * 1024 * 1024, timeout: 15_000, windowsHide: true }
  )
  if (r.status !== 0 || !r.stdout || r.stdout.length < 4) return undefined
  const out = new Float32Array(Math.floor(r.stdout.length / 4))
  for (let i = 0; i < out.length; i++) out[i] = r.stdout.readFloatLE(i * 4)
  return out
}

/** 解析失败/无音频返回 undefined（调用方按 0 处理），不抛 */
export function measureHeadSilenceSec(
  buffer: Buffer,
  bins: BinPaths = DEFAULT_AUDIO_BINS
): number | undefined {
  if (buffer.length === 0) return undefined
  try {
    const samples = decodeMono(buffer, bins)
    if (!samples || samples.length === 0) return undefined
    return roundAudioOffsetSec(headSilenceFromMono(samples, SAMPLE_RATE))
  } catch (e) {
    console.warn(`[audio-offset] 头部静音测量失败：${e instanceof Error ? e.message : String(e)}`)
    return undefined
  }
}

export function resolveAudioOffsetSec(headSilenceSec: number, firstWordOffsetSec = 0): number {
  return roundAudioOffsetSec(
    Math.min(MAX_OFFSET_SEC, Math.max(0, headSilenceSec, firstWordOffsetSec))
  )
}

/**
 * 合成期安全测量：任何失败都只警告并返回 undefined（落盘不放 offset = 老行为），
 * 不让一次测量失败把已经花掉的 TTS 结果白扔。
 */
export function safeMeasureAudioOffsetSec(
  buffer: Buffer,
  firstWordOffsetSec = 0,
  bins: BinPaths = DEFAULT_AUDIO_BINS
): number | undefined {
  const head = measureHeadSilenceSec(buffer, bins)
  return head === undefined ? undefined : resolveAudioOffsetSec(head, firstWordOffsetSec)
}
