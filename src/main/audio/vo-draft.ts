/**
 * VO 草稿：把 audio/ 里的口播产物按播放顺序排成 timeline.js 可直接粘贴的 VO 字面量。
 *
 * 为什么存在：真机实战里 AI 每做完一条配音，都要拿计算器把实测时长人肉累加成 start/end
 * 再抄进 timeline.js——又慢又容易错一位，错位就是画面与口播全片漂移。
 * 这层只做**草稿**：顺序排布 + 实测时长；真正的切点仍由 AI 按画面节奏微调后写进 timeline.js
 * （写通道走 write_studio_file，草稿不落盘）。
 */
import type { z } from 'zod'
import type { MediaRecord } from '../../shared/project-schema.ts'
import { isVoFile } from '../../shared/studio-outline.ts'
import type { voDraftArgsSchema } from '../../shared/agent-contract.ts'
import { rootRefPrefixFor } from '../skills/studio-files.ts'

/** 用 z.input：startAt/gapSec 有 schema 缺省，直接调用方可以不传（HTTP 层 zod 会补） */
export type VoDraftArgs = z.input<typeof voDraftArgsSchema>

export interface VoDraftSegment {
  id: string
  file: string
  ref: string
  studioRef: string | null
  durationSec: number
  start: number
  end: number
  text: string
  /** 词数提示：这条口播里有多少个词级时间点（words 本体在 tts_synthesize 的应答里） */
  wordCount: number | null
}

export interface VoDraftResult {
  segments: VoDraftSegment[]
  /** 可直接粘贴进 timeline.js 的 VO 数组字面量（start/end 两位小数） */
  voLiteral: string
  totalEnd: number
  /** 与请求不符的说明：文件不存在 / 不是口播类命名 / 没实测到时长——如实说，不编 */
  warnings: string[]
}

const round2 = (n: number): number => Math.round(n * 100) / 100

export function draftVo(
  records: MediaRecord[],
  a: VoDraftArgs,
  studioDir: string | null
): VoDraftResult {
  const warnings: string[] = []
  // 选文件：显式列表按原顺序；缺省自动收集口播类产物按文件名排序（vo-01 → vo-02 的自然序）
  let picked: MediaRecord[]
  if (a.files?.length) {
    picked = []
    for (const raw of a.files) {
      const name = raw.replace(/^@media\//, '')
      const rec = records.find((r) => r.file === name)
      if (!rec) {
        warnings.push(`audio/ 里没有「${name}」：跳过（list_audio 看现有产物）`)
        continue
      }
      if (!isVoFile(name))
        warnings.push(
          `「${name}」不像口播命名（vo/tts/narration）：仍按你的顺序排，但别把 BGM 排进 VO`
        )
      picked.push(rec)
    }
  } else {
    picked = records
      .filter((r) => isVoFile(r.file))
      .sort((x, y) => x.file.localeCompare(y.file, undefined, { numeric: true }))
    if (picked.length === 0)
      warnings.push('audio/ 里没有口播类产物：先 tts_synthesize 再来（或用 files 显式点名）')
  }

  const texts = a.texts ?? []
  const segments: VoDraftSegment[] = []
  let cursor = a.startAt ?? 2
  const gapSec = a.gapSec ?? 0.8
  picked.forEach((rec, i) => {
    const dur = rec.durationSec
    if (typeof dur !== 'number' || !Number.isFinite(dur) || dur <= 0) {
      warnings.push(
        `「${rec.file}」没有实测时长（探测失败${rec.error ? '：' + rec.error : ''}）：跳过，别给它排位`
      )
      return
    }
    const start = round2(cursor)
    const end = round2(cursor + dur)
    cursor = end + gapSec
    segments.push({
      id: `v${segments.length + 1}`,
      file: rec.file,
      ref: rec.ref,
      studioRef: studioDir ? `${rootRefPrefixFor('audio')}${rec.file}` : null,
      durationSec: round2(dur),
      start,
      end,
      text: texts[i] ?? '',
      wordCount: null
    })
  })

  const lines = segments.map(
    (s) =>
      `  { id: '${s.id}', start: ${s.start.toFixed(2)}, end: ${s.end.toFixed(2)}, text: '${s.text.replace(/'/g, "\\'")}' },`
  )
  const voLiteral =
    segments.length > 0
      ? [
          '// VO 草稿（vo_draft 生成：顺序排布 + 实测时长；切点按画面节奏微调后再定稿）',
          'export const VO = [',
          ...lines,
          ']'
        ].join('\n')
      : ''
  return {
    segments,
    voLiteral,
    totalEnd: segments.length > 0 ? round2(cursor - gapSec) : 0,
    warnings
  }
}
