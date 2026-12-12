/**
 * 无词表档位的确定性节奏（silent provider 用）：没有真 TTS 也要能把旁白时长排出来，
 * 否则「词表即时钟」在无 key 机器上寸步难行。
 *
 * 口径：中文约 4 字/秒（与 silent wav 的时长公式同一个数），下限 0.6s、上限 30s；
 * 词边界按「拉丁词整块、汉字逐字、其余非空白逐字」切，标点不单独成词。
 * node-free，单测直跑。
 */

/** 词级时间戳：start/end 是该词在所属音频内的绝对秒（provider 侧已归一化到本段原点） */
export interface WordTS {
  w: string
  start: number
  end: number
}

export interface WordEstimateOptions {
  /** 语速（字/秒） */
  cps?: number
  minSec?: number
  maxSec?: number
  /** 本段在整片旁白坐标系里的起点（追加落位时才非 0） */
  startSec?: number
}

export interface WordEstimate {
  words: WordTS[]
  /** 语音时长（秒），词表最后一个 end 与它对齐 */
  durationSec: number
}

const DEFAULT_CPS = 4
const DEFAULT_MIN_SEC = 0.6
const DEFAULT_MAX_SEC = 30

export function silentDurationSec(text: string, opts: WordEstimateOptions = {}): number {
  const cps = opts.cps ?? DEFAULT_CPS
  const minSec = opts.minSec ?? DEFAULT_MIN_SEC
  const maxSec = opts.maxSec ?? DEFAULT_MAX_SEC
  return Math.min(maxSec, Math.max(minSec, text.trim().length / cps))
}

function tokenize(text: string): string[] {
  const raw = text.trim().match(/[A-Za-z0-9]+|\p{Script=Han}|[^\s]/gu) ?? []
  const kept = raw.filter((t) => /[\p{L}\p{N}]/u.test(t))
  return kept.length > 0 ? kept : [text.trim()].filter(Boolean)
}

export function estimateWordTimings(text: string, opts: WordEstimateOptions = {}): WordEstimate {
  const durationSec = silentDurationSec(text, opts)
  const startSec = opts.startSec ?? 0
  const tokens = tokenize(text)
  if (tokens.length === 0) return { words: [], durationSec }
  const per = durationSec / tokens.length
  const round3 = (n: number): number => Math.round(n * 1000) / 1000
  return {
    durationSec,
    words: tokens.map((w, i) => ({
      w,
      start: round3(startSec + i * per),
      end: round3(startSec + (i + 1) * per)
    }))
  }
}
