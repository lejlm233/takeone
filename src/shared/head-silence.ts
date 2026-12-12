/**
 * 音频头部静音测量（纯函数，搬自镜语 audio-offset 的实测口径）。
 *
 * 为什么需要：Edge TTS 的 WordBoundary 把首词记在 0，但 MP3 开头有编码器预滚静音；
 * 豆包的字级时间也可能落在含静音的音频坐标上。播放层若把音频原样贴在 words[0].start，
 * 人声就整体晚于字幕/镜头约 0.2s。口径：10ms 帧 RMS 首次越过 -50 dBFS = 人声起点，
 * 全静音封顶 1s（坏文件不许把整段吞掉）。
 */
export interface HeadSilenceOptions {
  /** 静音阈值（dBFS），默认 -50：低到能抓住气声，又不吃编码底噪 */
  thresholdDb?: number
  /** 分析帧长（毫秒），默认 10ms */
  frameMs?: number
  /** 全静音封顶（秒），默认 1s */
  maxSec?: number
}

const DEFAULT_THRESHOLD_DB = -50
const DEFAULT_FRAME_MS = 10
const DEFAULT_MAX_SEC = 1

/** offset 只留 3 位小数，避免 0.18300000000000002 这类噪音 */
export function roundAudioOffsetSec(sec: number): number {
  return Math.round(Math.max(0, sec) * 1000) / 1000
}

/** 返回帧边界时刻（向下取整到帧长）：宁少切不多切，留一点静音比吃掉字头安全 */
export function headSilenceFromMono(
  samples: ArrayLike<number>,
  sampleRate: number,
  opts: HeadSilenceOptions = {}
): number {
  const thresholdDb = opts.thresholdDb ?? DEFAULT_THRESHOLD_DB
  const frameMs = opts.frameMs ?? DEFAULT_FRAME_MS
  const maxSec = opts.maxSec ?? DEFAULT_MAX_SEC
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length === 0) return 0

  const frame = Math.max(1, Math.round((sampleRate * frameMs) / 1000))
  const threshold = Math.pow(10, thresholdDb / 20)
  const limit = Math.min(samples.length, Math.round(maxSec * sampleRate))

  for (let off = 0; off + frame <= limit; off += frame) {
    let energy = 0
    for (let i = 0; i < frame; i++) {
      const s = samples[off + i] ?? 0
      energy += s * s
    }
    if (Math.sqrt(energy / frame) >= threshold) return off / sampleRate
  }
  return limit / sampleRate
}
