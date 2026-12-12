/**
 * 配音落盘（主进程内，目录显式）：HTTP 路由与内部 AI 工具面共用同一条链
 * （合成 → 落 audio/ → 实测头部静音 → 记账），差别只在靶子目录。
 *
 * 2026-11-04：旁白落段（往时间线里贴段/重配段）随 doc 一起删除——
 * 段与镜现在住在技能工程源码里，这里只产「一段能用的音频 + 词级时间戳」。
 */
import type { MediaRecord } from '../../shared/project-schema.ts'
import type { TtsSettings } from '../../shared/settings-schema.ts'
import { safeMeasureAudioOffsetSec } from '../tts/audio-offset.ts'
import { synthSpeech } from '../tts/provider.ts'
import type { ProjectService } from './store.ts'

/** 合成 → 落 audio/ → 实测头部静音（HTTP /tts/voice 与工具 tts_synthesize 同口径） */
export async function synthesizeIntoProject(params: {
  projects: ProjectService
  dir: string
  text: string
  voice?: string
  fileName?: string
  providerOverride?: TtsSettings['provider']
  getTts: () => TtsSettings
}): Promise<{
  provider: TtsSettings['provider']
  speaker?: string
  record: MediaRecord
  audio: Awaited<ReturnType<typeof synthSpeech>>
  audioOffsetSec?: number
}> {
  const { projects, dir, text, voice, fileName, providerOverride, getTts } = params
  const base = getTts()
  const ttsSettings = providerOverride ? { ...base, provider: providerOverride } : base
  const audio = await synthSpeech({ text, voice }, ttsSettings)
  // 配音记录上的音色：请求里的 voice 优先（provider 分派同口径），否则档位缺省音色
  const speaker =
    voice ??
    (ttsSettings.provider === 'edge'
      ? (ttsSettings.edgeVoice ?? ttsSettings.voice)
      : ttsSettings.voice)
  const name = fileName ?? `tts-${ttsSettings.provider}-${Date.now()}.${audio.ext}`
  // 词表由 provider 归一化到本段原点；首词原始位置与头部静音取 max 才是播放偏移
  const audioOffsetSec =
    audio.audioOffsetSec ??
    safeMeasureAudioOffsetSec(audio.buffer, audio.firstWordOffsetSec ?? 0, projects.binPaths())
  const record = projects.importGeneratedAudioAt(dir, name, audio.buffer)
  return {
    provider: ttsSettings.provider,
    ...(speaker ? { speaker } : {}),
    record,
    audio,
    ...(audioOffsetSec !== undefined ? { audioOffsetSec } : {})
  }
}
