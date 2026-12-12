/**
 * 长片的一次完整编排（写清单 → 补齐缺的章工程 → build-long.mjs → 等终态）。
 *
 * 为什么单独成一个文件：这段编排有两个消费者——内部 AI 的 `run_long_film` 工具与 MCP 桥走
 * `POST /studio/run {action:'long'}`。抄两份的下场很具体：一边记得「缺章要先 scaffold」，
 * 另一边忘了，于是长片在拼接前报「章工程不存在」，而模型看不出是编排漏了一步。
 *
 * 逐章 scaffold 是唯一能自己补的缺口：不覆盖已有画面代码，只补缺（StudioService 的围栏管这件事）。
 */
import { buildDigest } from '../../shared/skill-digest.ts'
import type { ChaptersSpec, LongOverview, ShowreelAudioMode } from '../../shared/skill-protocol.ts'
import type { StudioService } from './project.ts'

/** 长片是几十分钟级的活儿：build.sh 那套 30 分钟缺省闸会在拼接前把等待掐断 */
export const LONG_FILM_WAIT_MS = 90 * 60_000

export interface LongFilmRunInput {
  dir: string
  /** 省略 = 用磁盘上已有的 long/chapters.json */
  spec?: ChaptersSpec
  audio?: ShowreelAudioMode | undefined
  retries?: number | undefined
  waitMs?: number
}

export type LongFilmRunResult =
  /** 成功：digest 是减量后的终态，overview 是事后重读的清单（带出片大小与章复用情况） */
  | { ok: true; digest: unknown; overview: LongOverview }
  /** 失败：error 是那句人话，overview 只在「清单不齐」时给，方便模型自己修 */
  | { ok: false; error: string; digest?: unknown; overview?: LongOverview }

export async function runLongFilm(
  studio: StudioService,
  input: LongFilmRunInput
): Promise<LongFilmRunResult> {
  const { dir } = input
  try {
    if (input.spec) studio.writeLongSpec({ spec: input.spec, source: 'agent', dir })
    let ov = studio.longOverview({ dir })
    if (!ov.skillReady)
      return {
        ok: false,
        error: `长片链不可用：技能根缺 ${ov.missingClis.join('、')}（要 build-long.mjs 与 audio.mjs）`
      }
    for (const c of ov.chapters.filter((x) => !x.scaffolded)) {
      studio.scaffoldChapter({ chapterId: c.id, audio: input.audio, source: 'agent', dir })
      const made = await studio.waitForResult()
      if (!made.ok)
        return {
          ok: false,
          error: `章节工程 ${c.id} 没生成：${made.error ?? '看 runner 日志'}`,
          digest: made
        }
    }
    ov = studio.longOverview({ dir })
    if (ov.errors.length)
      return { ok: false, error: `长片还没就绪：${ov.errors.join('；')}`, overview: ov }
    studio.buildLong({ retries: input.retries, source: 'agent', dir })
    const result = await studio.waitForResult(input.waitMs ?? LONG_FILM_WAIT_MS)
    if (!result.ok)
      return {
        ok: false,
        error: `长片没过：${result.error ?? '看 runner 日志'}`,
        digest: buildDigest(result)
      }
    return { ok: true, digest: buildDigest(result), overview: studio.longOverview({ dir }) }
  } catch (e) {
    return { ok: false, error: `长片失败：${e instanceof Error ? e.message : String(e)}` }
  }
}
