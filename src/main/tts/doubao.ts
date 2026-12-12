/**
 * 豆包云 TTS（正式档）：火山引擎「单向流式合成」HTTP 接口，搬自镜语 e727116 的 DoubaoProvider。
 *
 * 口径（2026-10 用户接入指南 + 真机核实）：
 *  - POST https://openspeech.bytedance.com/api/v3/tts/unidirectional
 *  - 鉴权：X-Api-Key + X-Api-Resource-Id（seed-tts-2.0 / seed-icl-2.0）+ X-Api-Request-Id
 *  - audio_params.enable_subtitle=true → sentence.words[].startTime/endTime（秒，中英可用），
 *    免 ASR 对齐，词表直接当主时钟；
 *  - 响应是 chunked JSON 行流：每行一个 JSON，data 是 base64 音频分片；
 *  - 成功码实测为 0 **或** 20000000（文档只写 0），两者都放行，其余点名 code/message；
 *  - 网络抖动/429/5xx 重试 [1000, 2500]；鉴权与参数错误直接抛，不重试。
 *
 * 与镜语的差异：不在 provider 里写文件、不认 startSec；只给音频字节 + 相对本段的词表。
 */
import { randomUUID } from 'node:crypto'
import type { WordTS } from '../../shared/tts-words.ts'
import type { TtsResult } from './types.ts'

export const DOUBAO_DEFAULT_SPEAKER = 'zh_female_vv_uranus_bigtts'
export const DOUBAO_TTS_URL = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional'

export interface DoubaoOptions {
  apiKey: string
  resourceId?: string
  speaker?: string
  model?: string
  /** 语速 -50..100，0 = 原速 */
  speechRate?: number
  /** 测试可注入本地 stub；生产缺省走官方 URL */
  endpoint?: string
}

const SUCCESS_CODES = new Set([0, 20000000])

interface StreamChunk {
  code?: number
  message?: string
  data?: string
  sentence?: { words?: { word: string; startTime: number; endTime: number }[] }
}

export async function synthesizeDoubao(text: string, opts: DoubaoOptions): Promise<TtsResult> {
  if (!opts.apiKey) throw new Error('豆包 API Key 未配置：设置页填入并保存后重试')
  const endpoint = opts.endpoint || DOUBAO_TTS_URL
  const delays = [1000, 2500]
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestOnce(text, opts, endpoint)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const retryable =
        /网络|timeout|timed out|aborted|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up|HTTP 429|HTTP 5\d\d/i.test(
          msg
        )
      if (!retryable || attempt >= delays.length) throw e
      await new Promise((r) => setTimeout(r, delays[attempt]))
    }
  }
}

async function requestOnce(
  text: string,
  opts: DoubaoOptions,
  endpoint: string
): Promise<TtsResult> {
  const speaker = opts.speaker || DOUBAO_DEFAULT_SPEAKER
  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Api-Key': opts.apiKey,
        'X-Api-Resource-Id': opts.resourceId || 'seed-tts-2.0',
        'X-Api-Request-Id': randomUUID()
      },
      body: JSON.stringify({
        user: { uid: 'takeone' },
        req_params: {
          text,
          speaker,
          ...(opts.model ? { model: opts.model } : {}),
          audio_params: {
            format: 'wav',
            sample_rate: 24000,
            enable_subtitle: true,
            speech_rate: typeof opts.speechRate === 'number' ? opts.speechRate : 0
          }
        }
      }),
      signal: AbortSignal.timeout(120_000)
    })
  } catch (e) {
    throw new Error(`豆包 TTS 请求失败（网络）：${e instanceof Error ? e.message : e}`, {
      cause: e
    })
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    // ark- 前缀 = 方舟大模型平台 Key；豆包配音（openspeech）只认语音技术控制台的 Key，实测两者不通用
    const hint = opts.apiKey.startsWith('ark-')
      ? '；这是方舟（Ark）平台的 Key——豆包配音需要语音技术控制台（console.volcengine.com/speech）发出的 API Key'
      : '（检查 API Key 是否有效）'
    throw new Error(`豆包 TTS HTTP ${res.status}: ${body.slice(0, 300)}${hint}`)
  }

  const raw = await res.text()
  const chunks: Buffer[] = []
  const words: WordTS[] = []
  for (const line of raw.split('\n')) {
    const s = line.trim()
    if (!s) continue
    let chunk: StreamChunk
    try {
      chunk = JSON.parse(s) as StreamChunk
    } catch {
      continue // 容错：忽略夹在流里的非 JSON 行
    }
    if (typeof chunk.code === 'number' && !SUCCESS_CODES.has(chunk.code))
      throw new Error(`豆包 TTS 合成失败 code=${chunk.code}: ${chunk.message ?? '未知错误'}`)
    if (chunk.data) chunks.push(Buffer.from(chunk.data, 'base64'))
    for (const w of chunk.sentence?.words ?? []) {
      if (typeof w.startTime !== 'number' || typeof w.endTime !== 'number') continue
      const word = String(w.word ?? '').trim()
      if (!word) continue
      words.push({
        w: word,
        start: Math.max(0, w.startTime),
        end: Math.max(0, w.endTime)
      })
    }
  }
  const buffer = Buffer.concat(chunks)
  if (buffer.length === 0) throw new Error('豆包 TTS 未返回音频数据')
  if (words.length === 0)
    throw new Error('豆包 TTS 未返回字级时间戳（enable_subtitle 为空；该能力仅支持中英语种）')
  const base = words[0].start
  return {
    buffer,
    ext: 'wav',
    words: words.map((w) => ({
      w: w.w,
      start: round3(Math.max(0, w.start - base)),
      end: round3(Math.max(0, w.end - base))
    })),
    firstWordOffsetSec: round3(base)
  }
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000
