/**
 * TTS provider 分派（主进程侧）：silent / edge / doubao / http 四档。
 * - silent：无 key 也能走通全链路——产出精确时长的静音 wav + 确定性词表，
 *   字节是真的、探针是真的，只是嗓子是安静的；
 * - edge：微软晓晓快档（免费，WordBoundary 词级时间戳），缺省档；
 * - doubao：火山 v3 单向流式（enable_subtitle 字级时间戳），key 只住 settings.json；
 * - http：通用外置合成（自托管/内网），POST {text, voice} 期望音频字节流；
 *   外置服务不给词级时间戳，所以它不能用来落旁白段（路由会点名拒绝）。
 *
 * 本文件只做「文本 → 字节 + 相对本段的词表」；头部静音实测（audio-offset）与落盘
 * 由路由负责，provider 不碰磁盘、不起子进程。
 */
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { TtsSettings } from '../../shared/settings-schema.ts'
import { estimateWordTimings, silentDurationSec } from '../../shared/tts-words.ts'
import { EDGE_DEFAULT_VOICE, synthesizeEdge } from './edge.ts'
import { synthesizeDoubao } from './doubao.ts'
import type { TtsResult } from './types.ts'

export type { TtsResult } from './types.ts'
export type { TtsSettings } from '../../shared/settings-schema.ts'

export interface TtsRequest {
  text: string
  voice?: string
}

export async function synthSpeech(req: TtsRequest, settings: TtsSettings): Promise<TtsResult> {
  if (!req.text.trim()) throw new Error('TTS 文本为空')
  const provider = settings.provider ?? 'silent'
  if (provider === 'http') return synthViaHttp(req, settings)
  if (provider === 'edge')
    return synthesizeEdge(req.text, {
      voice: req.voice || settings.edgeVoice || settings.voice || EDGE_DEFAULT_VOICE
    })
  if (provider === 'doubao')
    return synthesizeDoubao(req.text, {
      apiKey: (settings.doubaoApiKey ?? '').trim(),
      resourceId: settings.doubaoResourceId,
      speaker: req.voice || settings.doubaoSpeaker,
      model: settings.doubaoModel,
      speechRate: settings.speechRate
    })
  return silentWavWithWords(req.text)
}

/** 静音档：时长与词表同源（中文约 4 字/秒，下限 0.6s 上限 30s），offset 恒 0（没有字头可吃） */
function silentWavWithWords(text: string): TtsResult {
  const sec = silentDurationSec(text)
  const { words } = estimateWordTimings(text)
  return { buffer: encodeSilentWav(sec), ext: 'wav', words, audioOffsetSec: 0 }
}

function encodeSilentWav(sec: number): Buffer {
  const rate = 22050
  const samples = Math.round(rate * sec)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples * 2, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples * 2, 40)
  return Buffer.concat([header, Buffer.alloc(samples * 2)])
}

function synthViaHttp(req: TtsRequest, settings: TtsSettings): Promise<TtsResult> {
  if (!settings.url) return Promise.reject(new Error('tts.url 未配置（设置页或 settings.json）'))
  if (!/^https?:\/\//.test(settings.url))
    return Promise.reject(new Error(`tts.url 必须是 http(s)：${settings.url}`))
  return new Promise((resolveP, rejectP) => {
    const target = new URL(settings.url as string)
    const transport = target.protocol === 'http:' ? httpRequest : httpsRequest
    const body = JSON.stringify({ text: req.text, voice: req.voice || settings.voice || 'default' })
    const r = transport(
      target,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          ...(settings.authHeader ? { authorization: settings.authHeader } : {})
        },
        timeout: 30_000
      },
      (res) => {
        if ((res.statusCode ?? 0) >= 400) {
          res.resume()
          rejectP(new Error(`TTS 服务返回 HTTP ${res.statusCode}`))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > 32 * 1024 * 1024) {
            res.destroy()
            rejectP(new Error('TTS 响应超过 32MB'))
          } else chunks.push(c)
        })
        res.once('end', () => {
          const type = String(res.headers['content-type'] ?? '')
          resolveP({ buffer: Buffer.concat(chunks), ext: type.includes('wav') ? 'wav' : 'mp3' })
        })
        res.once('error', rejectP)
      }
    )
    r.on('timeout', () => {
      r.destroy()
      rejectP(new Error('TTS 请求超时（30s）'))
    })
    r.on('error', (e) => rejectP(new Error(`TTS 请求失败：${e.message}`)))
    r.end(body)
  })
}
