/**
 * Edge TTS（晓晓快档）：Node 直连微软 readaloud WSS，v2 Sec-MS-GEC 令牌，WordBoundary 词级时间戳。
 *
 * 协议细节搬自镜语 e727116 的同名实现（真机 A/B 钉死，改动前先重测）：
 *  - 握手头必须带 Edge 扩展的 Origin/UA；令牌走 edge-drm 的 v2 算法（v1 已全面 403）；
 *  - speech.config 里 wordBoundaryEnabled=true、outputFormat=audio-24khz-48kbitrate-mono-mp3；
 *  - 二进制帧 = 2 字节 BE 头长 + 头 + 音频体；元数据帧 Path:audio.metadata 带 WordBoundary
 *    （Offset/Duration 单位 100ns）；Path:turn.end 才算收完；
 *  - 微软侧会偶发「握手超时 / open 后不出帧 / 中途断流」：网络类错误重试 3 次，鉴权被拒不重试。
 *
 * 与镜语的差异：不写文件、不认全局 startSec——只返回音频字节 + **相对本段**的词表；
 * 落盘与入段分别由路由和 narration-edit 负责（同一套口径，主进程不再有第二写路径）。
 */
import { randomBytes } from 'node:crypto'
import WebSocket from 'ws'
import type { WordTS } from '../../shared/tts-words.ts'
import { generateSecMsGecV2 } from './edge-drm.ts'
import type { TtsResult } from './types.ts'

export const EDGE_DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural'

const EDGE_WSS =
  'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const EDGE_HEADERS = {
  Pragma: 'no-cache',
  'Cache-Control': 'no-cache',
  Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  'Accept-Encoding': 'gzip, deflate, br, zstd',
  'Accept-Language': 'en-US,en;q=0.9'
}

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&([a-z]+);/g, (m, name: string) => HTML_ENTITIES[name] ?? m)
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 微软端点要求的 UTC 时间串（与 python edge-tts date_to_string 同构） */
function edgeDate(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return (
    `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`
  )
}

function connect(): WebSocket {
  const connId = randomBytes(16).toString('hex')
  const url = `${EDGE_WSS}&Sec-MS-GEC=${generateSecMsGecV2()}&Sec-MS-GEC-Version=2-143.0.3650.75&ConnectionId=${connId}`
  return new WebSocket(url, {
    headers: { ...EDGE_HEADERS, Cookie: `muid=${randomBytes(16).toString('hex').toUpperCase()};` },
    handshakeTimeout: 10_000
  })
}

export interface EdgeOptions {
  voice?: string
  /** 语速百分比，0 = 原速 */
  ratePct?: number
}

function escapeXml(text: string): string {
  return text.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] ?? c)
}

function runOnce(
  text: string,
  voice: string,
  ratePct: number
): Promise<{ buffer: Buffer; words: WordTS[] }> {
  const ws = connect()
  const audio: Buffer[] = []
  const words: WordTS[] = []
  return new Promise((resolveP, rejectP) => {
    let settled = false
    let stallTimer: NodeJS.Timeout | undefined

    const finish = (): void => {
      settled = true
      clearTimeout(totalTimer)
      clearTimeout(stallTimer)
    }
    const fail = (msg: string): void => {
      if (settled) return
      finish()
      try {
        ws.terminate()
      } catch {
        // 已断开
      }
      rejectP(new Error(msg))
    }
    // 流停滞看门狗：正常首帧约 1s、音频帧连续到达；20s 无新帧 = 连接被静默丢弃
    const touch = (): void => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => fail('Edge TTS 流停滞（20s 无新数据）'), 20_000)
    }
    const totalTimer = setTimeout(() => fail('Edge TTS 合成超时（60s）'), 60_000)
    touch()

    ws.once('open', () => {
      ws.send(
        `X-Timestamp:${edgeDate()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
          `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"true"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`
      )
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${voice}'>` +
        `<prosody pitch='+0Hz' rate='${ratePct >= 0 ? '+' : ''}${ratePct}%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`
      ws.send(
        `X-RequestId:${randomBytes(16).toString('hex')}\r\nContent-Type:application/ssml+xml\r\n` +
          `X-Timestamp:${edgeDate()}Z\r\nPath:ssml\r\n\r\n${ssml}`
      )
    })

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      touch()
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
      if (isBinary) {
        // 二进制帧：前 2 字节 BE 头长 + 头 + 音频体
        if (buf.length < 2) return
        const headerLen = buf.readUInt16BE(0)
        if (
          buf
            .subarray(2, headerLen + 2)
            .toString()
            .includes('Path:audio')
        )
          audio.push(Buffer.from(buf.subarray(headerLen + 2)))
        return
      }
      const msg = buf.toString()
      if (msg.includes('Path:audio.metadata')) {
        try {
          const payload = JSON.parse(msg.slice(msg.indexOf('\r\n\r\n') + 4)) as {
            Metadata?: {
              Type: string
              Data: { Offset: number; Duration: number; text?: { Text?: string; Value?: string } }
            }[]
          }
          for (const m of payload.Metadata ?? []) {
            if (m.Type !== 'WordBoundary') continue
            const start = m.Data.Offset / 1e7 // 100ns ticks → 秒（相对本段音频原点）
            const w = unescapeHtml(String(m.Data.text?.Text ?? m.Data.text?.Value ?? '')).trim()
            if (!w) continue
            words.push({
              w,
              start: Math.max(0, start),
              end: Math.max(0, start + m.Data.Duration / 1e7)
            })
          }
        } catch {
          // 元数据帧不是合法 JSON：忽略，不让整段合成白跑（词表为空会另行点名）
        }
      } else if (msg.includes('Path:turn.end')) {
        if (settled) return
        finish()
        try {
          ws.close()
        } catch {
          // 忽略
        }
        resolveP({ buffer: Buffer.concat(audio), words })
      }
    })

    ws.once('error', (err: Error) => fail(`Edge TTS 合成失败: ${err.message}`))
    ws.once('unexpected-response', (_req, res) =>
      fail(`Edge TTS 握手被拒（HTTP ${res?.statusCode ?? '?'}）`)
    )
    ws.once('close', () => {
      if (!settled) fail('Edge TTS 连接提前关闭（未收到 turn.end）')
    })
  })
}

/**
 * 合成一段旁白。词表 start/end 相对本段音频原点；`audioOffsetSec` 由调用方用 ffmpeg
 * 实测头部静音后补（这里不碰磁盘/子进程，保持 provider 可被单测替身直跑）。
 */
export async function synthesizeEdge(text: string, opts: EdgeOptions = {}): Promise<TtsResult> {
  const voice = opts.voice || EDGE_DEFAULT_VOICE
  const ratePct = Math.round(opts.ratePct ?? 0)
  const RETRY_DELAYS = [800, 1500, 2500] // 最多 4 次尝试（1 + 3 次重试）
  let out: { buffer: Buffer; words: WordTS[] } | null = null
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      out = await runOnce(text, voice, ratePct)
      break
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const retryable =
        /timed out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|无响应|停滞|提前关闭/i.test(msg)
      if (!retryable || attempt === RETRY_DELAYS.length) throw e
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]))
    }
  }
  if (!out) throw new Error('Edge TTS 合成失败：重试耗尽')
  if (out.words.length === 0) throw new Error('Edge TTS 未返回词级时间戳（WordBoundary 为空）')
  if (out.buffer.length === 0) throw new Error('Edge TTS 未返回音频数据')
  return {
    buffer: out.buffer,
    ext: 'mp3',
    words: normalizeWords(out.words),
    firstWordOffsetSec: round3(out.words[0]?.start ?? 0)
  }
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000

/**
 * 词表归一化到本段原点（首词 start = 0），首词原始位置单独带回：
 * 落段时「段起点 = 首词主时钟」，播放偏移再取 max(头部静音, 首词原始位置)，
 * 两种时间戳口径（语音相对 / 文件相对）都能对齐到首词听觉起点。
 */
function normalizeWords(words: WordTS[]): WordTS[] {
  const base = words[0]?.start ?? 0
  return words.map((w) => ({
    w: w.w,
    start: round3(Math.max(0, w.start - base)),
    end: round3(Math.max(0, w.end - base))
  }))
}
