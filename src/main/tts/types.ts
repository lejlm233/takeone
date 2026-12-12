import type { WordTS } from '../../shared/tts-words.ts'

export interface TtsResult {
  buffer: Buffer
  ext: 'mp3' | 'wav'
  /**
   * 词级时间戳，**已归一化到本段原点**（首词 start = 0）；外置 http provider 不给词
   *（旁白落段会点名拒绝）。
   */
  words?: WordTS[]
  /** provider 原始口径下首词在音频内的位置（秒）；测头部静音时取 max，别丢 */
  firstWordOffsetSec?: number
  /** 播放偏移（秒）；silent 档恒 0，其余由路由实测头部静音后补 */
  audioOffsetSec?: number
}
