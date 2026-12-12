/**
 * ffmpeg 探测（服务端）：只保留 probeMedia——素材时长/分辨率/有无音轨。
 *
 * 2026-11-04：分段拼接（decode 级 concat + 帧数对账）、响度实测、黑帧/静音检测随
 * Remotion 渲染管线一起删除。那些是「自己拼成片」的账，现在归技能工程的
 * build.sh 与 inspect.mjs qa；这里只剩「这个文件是什么」。
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

export interface BinPaths {
  ffmpeg: string
  ffprobe: string
}

const DEFAULT_BINS: BinPaths = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }

export interface RunResult {
  status: number
  stdout: string
  stderr: string
}

function run(cmd: string, args: string[]): RunResult {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024
  })
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

export interface ProbeResult {
  ok: boolean
  durationSec?: number
  width?: number
  height?: number
  hasAudio?: boolean
  /** 容器头里的视频包数（约等于帧数）：只做展示与粗校验 */
  videoFrames?: number
  error?: string
}

export function probeMedia(file: string, bins: BinPaths = DEFAULT_BINS): ProbeResult {
  if (!existsSync(file)) return { ok: false, error: `文件不存在：${file}` }
  const r = run(bins.ffprobe, [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    file
  ])
  if (r.status !== 0) return { ok: false, error: r.stderr.trim() || `ffprobe 退出 ${r.status}` }
  try {
    const data = JSON.parse(r.stdout) as {
      format?: { duration?: string }
      streams?: { codec_type?: string; width?: number; height?: number; nb_frames?: string }[]
    }
    const streams = data.streams ?? []
    const video = streams.find((s) => s.codec_type === 'video')
    return {
      ok: true,
      durationSec: Number(data.format?.duration) || undefined,
      width: video?.width,
      height: video?.height,
      videoFrames:
        video?.nb_frames !== undefined ? Number(video.nb_frames) || undefined : undefined,
      hasAudio: streams.some((s) => s.codec_type === 'audio')
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
