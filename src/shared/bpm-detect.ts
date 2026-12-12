/**
 * BPM 节拍分析（纯函数，node-free）：能量起音包络 -> 自相关 -> 谐波筛 -> 拍相位。
 *
 * 为什么不用库：口径要能单测、要能在渲染进程之外跑，而且这里要的只是「网格的拍长 + 相位」，
 * 不需要 SOTA。三个各自独立、各有理由的步骤：
 * 1) `onsetStrength`：逐帧低档 DFT 的对数能量差半波整流（简化谱通量），只留「变响」的跳变，
 *    低频档限制压掉嘶声/hat 带来的假峰。
 * 2) `estimateBeatSec`：候选拍长上做无偏自相关（重叠区 Pearson），再用谐波筛压掉「整拍/半拍」
 *    陷阱——周期信号的 2 倍 lag 常因衰减尾巴而自相关更高，只靠峰值高低会一路滑到半速。
 * 3) `firstBeatSec`：拍长定了以后扫相位，让吸附点落在真实鼓点上而不是网格原点。
 *
 * 输入约定：单声道 Float32 PCM（量级不影响结果，内部按峰值归一）。
 * 输出：`bpm = 60 / beatSec`；渲染侧真正消费的是 `beatSec` 与 `firstBeatSec`。
 */

/** 分析下限：再慢就不叫拍，叫氛围 */
export const MIN_BPM = 60
/** 分析上限：超过 180 的曲子一般按半拍数听 */
export const MAX_BPM = 180
/** 候选拍之间至少隔这么多秒，避免同一个小峰被数成多个拍 */
export const MIN_BEAT_GAP_SEC = 0.25
/** 起音包络的帧窗；帧移 = 窗/2，44.1k 下约 86 帧/秒 */
export const ONSET_FRAME_SIZE = 1024
/** 参与起音判定的低频档数（约 1.9kHz 以下，kick/snare 主体） */
const LOW_FREQ_BIN = 12
/** 谐波筛：更短的谐波拍自相关达到本峰的这条比例，就把本峰判成「半速陷阱」 */
const HARMONIC_RATIO = 0.85
/** 判成陷阱后的扣分系数（要能盖过陷阱峰那点自相关优势） */
const HARMONIC_PENALTY = 0.7

export interface OnsetOptions {
  /** 起音包络平滑（三点移动平均的次数）；缺省 1 */
  smooth?: number
}

/** 逐帧对数能量差的半波整流和（简化谱通量）：只留「变响」的帧间跳变 */
export function onsetStrength(
  samples: Float32Array,
  sampleRate: number,
  opts: OnsetOptions = {}
): Float32Array {
  const frameSize = ONSET_FRAME_SIZE
  const hop = frameSize >> 1
  if (samples.length < frameSize + hop || !(sampleRate > 0)) return new Float32Array(0)
  const bin = new Float32Array(LOW_FREQ_BIN)
  const prev = new Float32Array(LOW_FREQ_BIN)
  const cos = new Float32Array(frameSize * LOW_FREQ_BIN)
  const sin = new Float32Array(frameSize * LOW_FREQ_BIN)
  const raw: number[] = []
  let havePrev = false
  for (let k = 1; k <= LOW_FREQ_BIN; k++) {
    // 每档一张旋转因子表：整段分析只算一次三角函数
    for (let n = 0; n < frameSize; n++) {
      const ang = (-2 * Math.PI * k * n) / frameSize
      cos[(k - 1) * frameSize + n] = Math.cos(ang)
      sin[(k - 1) * frameSize + n] = Math.sin(ang)
    }
  }
  for (let start = 0; start + frameSize <= samples.length; start += hop) {
    for (let i = 0; i < LOW_FREQ_BIN; i++) bin[i] = 0
    for (let k = 0; k < LOW_FREQ_BIN; k++) {
      const base = k * frameSize
      let re = 0
      let im = 0
      for (let n = 0; n < frameSize; n++) {
        const v = samples[start + n]
        re += v * cos[base + n]
        im += v * sin[base + n]
      }
      bin[k] = Math.log1p(Math.hypot(re, im))
    }
    let flux = 0
    if (havePrev) for (let i = 0; i < LOW_FREQ_BIN; i++) flux += Math.max(0, bin[i] - prev[i])
    raw.push(flux)
    prev.set(bin)
    havePrev = true
  }
  const smooth = opts.smooth ?? 1
  let out = Float32Array.from(raw)
  for (let s = 0; s < smooth && out.length >= 3; s++) {
    const next = new Float32Array(out.length)
    next[0] = out[0]
    for (let i = 1; i < out.length - 1; i++) next[i] = (out[i - 1] + out[i] + out[i + 1]) / 3
    next[out.length - 1] = out[out.length - 1]
    out = next
  }
  // 峰值归一：阈值与置信度都按 0..1 谈
  let peak = 0
  for (const v of out) if (v > peak) peak = v
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] = out[i] / peak
  return out
}

/** 包络换算成每秒帧数（帧移固定为窗/2） */
export function onsetRateHz(sampleRate: number): number {
  return sampleRate / (ONSET_FRAME_SIZE >> 1)
}

interface LagScore {
  lag: number
  /** 重叠区 Pearson 相关（-1..1）：除以本地能量，消除「lag 越长项越少」的长度偏置 */
  r: number
}

/** 候选区间内的自相关曲线 */
function lagProfile(
  envelope: Float32Array,
  rate: number,
  minBpm: number,
  maxBpm: number
): { scores: LagScore[]; lagMin: number; lagMax: number } | undefined {
  const lagMin = Math.max(1, Math.round((60 / maxBpm) * rate))
  const lagMax = Math.min(envelope.length - 1, Math.round((60 / minBpm) * rate))
  if (lagMax <= lagMin + 1) return undefined
  let mean = 0
  for (const v of envelope) mean += v
  mean /= envelope.length
  const scores: LagScore[] = []
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let sum = 0
    let ea = 0
    let eb = 0
    for (let i = 0; i + lag < envelope.length; i++) {
      const a = envelope[i] - mean
      const b = envelope[i + lag] - mean
      sum += a * b
      ea += a * a
      eb += b * b
    }
    const den = Math.sqrt(ea * eb)
    scores.push({ lag, r: den > 0 ? sum / den : 0 })
  }
  return { scores, lagMin, lagMax }
}

/** 抛物线插值：整帧 lag 在高速端量化误差明显（176BPM 会落到 178），补一阶小数 */
function refineLag(scores: LagScore[], lag: number, lagMin: number, lagMax: number): number {
  const at = (l: number): number | undefined => scores[l - lagMin]?.r
  const a = at(lag - 1)
  const b = at(lag)
  const c = at(lag + 1)
  if (a === undefined || b === undefined || c === undefined) return lag
  if (lag <= lagMin || lag >= lagMax) return lag
  const denom = a - 2 * b + c
  if (!(denom < 0)) return lag
  const frac = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom))
  return lag + frac
}

/**
 * 最优拍长（秒）+ 该拍长的自相关强度；包络太短/太平返回 undefined。
 *
 * 谐波筛是这里的关键：理想拍轨在 2 倍 lag 处常因冲击衰减尾巴而自相关更高，
 * 单看峰值会稳定地滑到半速。若某更短 lag（1/2、1/3、1/4）已达到本峰强度的 85%，
 * 说明本峰只是那个拍的整数倍，扣分让位。
 */
export function estimateBeatSecDetail(
  envelope: Float32Array,
  sampleRate: number,
  opts: { minBpm?: number; maxBpm?: number } = {}
): { beatSec: number; strength: number } | undefined {
  if (envelope.length < 8) return undefined
  const rate = onsetRateHz(sampleRate)
  const minBpm = opts.minBpm ?? MIN_BPM
  const maxBpm = opts.maxBpm ?? MAX_BPM
  const profile = lagProfile(envelope, rate, minBpm, maxBpm)
  if (!profile) return undefined
  const { scores, lagMin, lagMax } = profile
  const byLag = new Map(scores.map((s) => [s.lag, s.r]))
  let best: LagScore | undefined
  let bestScore = -Infinity
  for (const s of scores) {
    let score = s.r
    for (const div of [2, 3, 4]) {
      const harmonic = Math.round(s.lag / div)
      if (harmonic >= lagMin && byLag.get(harmonic)! >= HARMONIC_RATIO * s.r) {
        score *= HARMONIC_PENALTY
        break
      }
    }
    if (score > bestScore) {
      bestScore = score
      best = s
    }
  }
  if (!best || best.r <= 0) return undefined
  const lag = refineLag(scores, best.lag, lagMin, lagMax)
  const beatSec = lag / rate
  if (beatSec < MIN_BEAT_GAP_SEC) return undefined
  return { beatSec, strength: best.r }
}

/** 兼容口径：只要拍长 */
export function estimateBeatSec(
  envelope: Float32Array,
  sampleRate: number,
  opts: { minBpm?: number; maxBpm?: number } = {}
): number | undefined {
  return estimateBeatSecDetail(envelope, sampleRate, opts)?.beatSec
}

/** 包络上的起音峰（局部极大 + 阈值 + 最小间隔），供相位与置信度共用 */
function onsetPeaks(envelope: Float32Array, rate: number): number[] {
  const minGap = Math.max(1, Math.round(0.04 * rate))
  const peaks: number[] = []
  for (let i = 1; i + 1 < envelope.length; i++) {
    const v = envelope[i]
    if (v < 0.25 || v < envelope[i - 1] || v < envelope[i + 1]) continue
    if (peaks.length && i - peaks[peaks.length - 1] < minGap) {
      if (v > envelope[peaks[peaks.length - 1]]) peaks[peaks.length - 1] = i
      continue
    }
    peaks.push(i)
  }
  return peaks.map((i) => i / rate)
}

/**
 * 拍网格精修：扫相位 -> 用起音峰反解拍长 -> 再扫相位。
 *
 * 为什么要反解：自相关只能在整帧 lag 上取峰，高速端量化误差明显（176BPM 会落到 178.2）；
 * 而起音峰的时刻是高精度观测量。把峰按「整数拍」归到网格上做一次最小二乘，拍长与相位一起
 * 收敛到真值；离网格太远的峰（hat、装饰音）当离群点丢掉，不污染拟合。
 * 置信度按「起音峰落在网格上的比例」给，减掉随机命中底线（容差越宽，碰上也越多）。
 */
export function refineBeatGrid(
  envelope: Float32Array,
  sampleRate: number,
  coarseBeatSec: number
): { beatSec: number; firstBeatSec: number; confidence: number } | undefined {
  if (envelope.length === 0 || !(coarseBeatSec > 0)) return undefined
  const rate = onsetRateHz(sampleRate)
  const scan = (beatSec: number): number | undefined => {
    let bestAvg = -Infinity
    let bestOffset = 0
    for (let s = 0; s < 32; s++) {
      const offset = (beatSec * s) / 32
      let sum = 0
      let count = 0
      for (let t = offset; t * rate < envelope.length; t += beatSec) {
        sum += envelope[Math.round(t * rate)]
        count++
      }
      if (count < 2) continue
      const avg = sum / count
      if (avg > bestAvg) {
        bestAvg = avg
        bestOffset = offset
      }
    }
    return bestAvg > 0 ? bestOffset : undefined
  }
  let beatSec = coarseBeatSec
  let phase = scan(beatSec)
  if (phase === undefined) return undefined
  const peaks = onsetPeaks(envelope, rate)
  // 两轮归格 + 回归：单轮在粗差较大时容易停在错误格上
  for (let round = 0; round < 2 && peaks.length >= 4; round++) {
    const ks: number[] = []
    const ts: number[] = []
    for (const p of peaks) {
      const k = Math.round((p - phase) / beatSec)
      if (k < 0) continue
      if (Math.abs(p - (phase + k * beatSec)) > beatSec * 0.25) continue
      ks.push(k)
      ts.push(p)
    }
    if (ks.length < 4) break
    const mk = ks.reduce((a, b) => a + b, 0) / ks.length
    const mt = ts.reduce((a, b) => a + b, 0) / ts.length
    let num = 0
    let den = 0
    for (let i = 0; i < ks.length; i++) {
      num += (ks[i] - mk) * (ts[i] - mt)
      den += (ks[i] - mk) * (ks[i] - mk)
    }
    if (den <= 0) break
    const next = num / den
    if (!(next >= coarseBeatSec * 0.7 && next <= coarseBeatSec * 1.4)) break
    beatSec = next
    phase = (((mt - beatSec * mk) % beatSec) + beatSec) % beatSec
  }
  const tol = beatSec * 0.25
  let hit = 0
  for (const p of peaks) {
    const k = Math.round((p - phase) / beatSec)
    if (Math.abs(p - (phase + k * beatSec)) <= tol) hit++
  }
  const chance = Math.min(0.9, (2 * tol) / beatSec)
  const confidence =
    peaks.length === 0 ? 0 : Math.max(0, Math.min(1, (hit / peaks.length - chance) / (1 - chance)))
  return { beatSec, firstBeatSec: phase, confidence }
}

export interface BpmResult {
  /** 实测拍速（浮点，落库/UI 用 roundBpm 取整） */
  bpm: number
  /** 拍长（秒）——卡点网格的周期 */
  beatSec: number
  /** 第一个拍点的绝对时刻（秒），网格相位 */
  firstBeatSec: number
  /** 0..1：起音峰落在网格上的比例（已扣随机命中） */
  confidence: number
  /** 实际参与分析的音频秒数 */
  analyzedSec: number
}

/**
 * 一站式：单声道 PCM -> 拍网格三要素（周期 / 相位 / 置信度）。
 * 纯静音、氛围垫乐、过短输入返回 undefined——调用方回退缺省网格，不硬猜。
 */
export function bpmFromMono(
  samples: Float32Array,
  sampleRate: number,
  opts: { minBpm?: number; maxBpm?: number } = {}
): BpmResult | undefined {
  if (samples.length === 0 || !(sampleRate > 0)) return undefined
  const envelope = onsetStrength(samples, sampleRate)
  const detail = estimateBeatSecDetail(envelope, sampleRate, opts)
  if (!detail) return undefined
  const grid = refineBeatGrid(envelope, sampleRate, detail.beatSec)
  const beatSec = grid?.beatSec ?? detail.beatSec
  const bpm = 60 / beatSec
  const minBpm = opts.minBpm ?? MIN_BPM
  const maxBpm = opts.maxBpm ?? MAX_BPM
  if (bpm < minBpm - 6 || bpm > maxBpm + 6) return undefined
  return {
    bpm,
    beatSec,
    firstBeatSec: grid?.firstBeatSec ?? 0,
    confidence: grid?.confidence ?? 0,
    analyzedSec: samples.length / sampleRate
  }
}

/** 落库/落 UI 的取整口径：拍长用浮点，BPM 给人看就四舍五入到 0.1 */
export function roundBpm(bpm: number): number {
  return Math.round(bpm * 10) / 10
}

/** 置信度下限：低于这条线宁可回退缺省网格，也不把装饰层挂到猜出来的拍上 */
export const MIN_BPM_CONFIDENCE = 0.12
