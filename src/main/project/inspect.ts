/**
 * 工程体检与实测：只留「读素材、量拍」这类与画面数据无关的能力。
 * 时间线冲突、拍网格来源、音频标签峰值这些体检项都依赖 doc，
 * 2026-11-04 随 Remotion 管线一起删除；技能底座下这些归属 `inspect.mjs qa`。
 */
import { readFileSync, statSync } from 'node:fs'
import { bpmFromAudioBuffer, probeToBpmProbe, type BpmProbe } from './bpm.ts'
import type { ProjectService } from './store.ts'

export const MAX_BPM_ANALYZE_BYTES = 64 * 1024 * 1024

/** 量拍：只读素材，不写工程——拿到数之后由调用方自己用，账本里留得清是谁量的 */
export function measureBpmAt(
  projects: ProjectService,
  dir: string,
  name: string
): { ref: string } & BpmProbe {
  const bare = name.replace(/^@media\//, '')
  const file = projects.resolveMediaFileAt(dir, bare)
  const size = statSync(file).size
  if (size > MAX_BPM_ANALYZE_BYTES)
    throw new Error(
      `文件 ${(size / 1048576).toFixed(1)}MB 超出拍分析上限 ${(MAX_BPM_ANALYZE_BYTES / 1048576) | 0}MB：请指给音频素材`
    )
  return {
    ref: `@media/${bare}`,
    ...probeToBpmProbe(bpmFromAudioBuffer(readFileSync(file), projects.binPaths()))
  }
}
