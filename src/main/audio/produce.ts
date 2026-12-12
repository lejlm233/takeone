/**
 * 自合成音频的落盘（配乐 / 音效）：优先走技能大引擎（session-builder 编排，
 * 多样性来自 12 条走向 × 鼓/贝斯/琶音变体 × seed 驱动的 fill/humanize × style），
 * 引擎不可用（技能目录缺失/损坏）回退内置小引擎（audio/synth.ts，保底能出声）。
 * 产物走 `ProjectService.importGeneratedAudioAt` 落 `audio/`，账本记一笔。
 *
 * 为什么单独一个文件：同一件事有两个入口——内部 AI 的 `synth_bgm` / `synth_sfx` 工具与
 * MCP 桥的 `POST /studio/audio/synth`。合成参数、默认文件名、`studioRef` 的算法抄两份，
 * 迟早会出现「同一条命令，内外部生成的文件名不一样」这种只有比对账本才发现的漂移。
 */
import { barsForDuration, synthMusicWav, synthSfxWav } from './synth.ts'
import { loadBigEngine, renderBgmWav, renderSfxWav } from './session-builder.ts'
import type { z } from 'zod'
import type { synthBgmArgsSchema, synthSfxArgsSchema } from '../../shared/agent-contract.ts'
import type { MusicSpec } from '../../shared/synth-spec.ts'
import type { ProjectService } from '../project/store.ts'
import { rootRefPrefixFor } from '../skills/studio-files.ts'

export type BgmArgs = z.infer<typeof synthBgmArgsSchema>
export type SfxArgs = z.infer<typeof synthSfxArgsSchema>

export interface AudioProduceCtx {
  projects: ProjectService
  dir: string
  /** 技能工程目录：有它才写得出 `studioRef`（相对路径口径），没 scaffold 就是 null */
  studioDir: string | null
}

/** `@media/` 是应用台账口径；技能工程源码里只认相对路径，所以并排给一个 studioRef */
function studioRefOf(ctx: AudioProduceCtx, file: string): string | null {
  return ctx.studioDir ? `${rootRefPrefixFor('audio')}${file}` : null
}

export type ProduceBgmResult =
  | { ok: false; error: string }
  | {
      ok: true
      file: string
      ref: string
      studioRef: string | null
      durationSec: number
      bars: number
      bpm: number
      beatSec: number
      barSec: number
      firstBeatSec: number
      progression: string
      style: string
      sections: unknown
      /** 全局和弦格：分段配乐拼接时下一段的 continueFrom.barIndex 用它 */
      chordGrid: { startBarIndex: number; endBarIndex: number; nextBarIndex: number }
    }

export async function produceBgm(ctx: AudioProduceCtx, a: BgmArgs): Promise<ProduceBgmResult> {
  if (a.durationSec === undefined && a.bars === undefined)
    return { ok: false, error: 'durationSec 与 bars 至少给一个：曲子必须盖过全片' }
  const spec: MusicSpec = {
    bpm: a.bpm,
    bars: a.bars ?? barsForDuration(a.durationSec ?? 0, a.bpm),
    progression: a.progression,
    sections: a.sections ?? [
      { atBar: 0, drums: 'kick-snare', bass: 'on', pad: 'on', arp: 'mid', gapBefore: false }
    ],
    seed: a.seed,
    style: a.style,
    ...(a.continueFrom ? { continueFrom: a.continueFrom } : {})
  }
  // 大引擎优先（多样性）；技能目录不可用才回小引擎（保底能出声，风格维度少）
  const engine = await loadBigEngine()
  const r = engine ? renderBgmWav(engine, spec) : synthMusicWav(spec)
  const name = a.fileName ?? `bgm-${r.bpm}bpm-${r.bars}bars.wav`
  const record = ctx.projects.importGeneratedAudioAt(ctx.dir, name, r.wav)
  ctx.projects.noteAt(
    ctx.dir,
    `bgm ${record.file}`,
    '无',
    `${r.bpm}BPM / ${r.bars}小节 / ${r.durationSec}s / ${r.appliedSections.length}段配器 / ${spec.progression} / ${spec.style ?? 'uplift'} / seed ${spec.seed}${engine ? '' : '（小引擎回退）'}`,
    'agent'
  )
  return {
    ok: true,
    file: record.file,
    ref: record.ref,
    studioRef: studioRefOf(ctx, record.file),
    durationSec: r.durationSec,
    bars: r.bars,
    bpm: r.bpm,
    beatSec: r.beatSec,
    barSec: r.barSec,
    firstBeatSec: r.firstBeatSec,
    progression: spec.progression,
    style: spec.style ?? 'uplift',
    sections: r.appliedSections,
    chordGrid: r.chordGrid
  }
}

export type ProduceSfxResult =
  | { ok: false; error: string }
  | {
      ok: true
      file: string
      ref: string
      studioRef: string | null
      kind: string
      durationSec: number
      seed: number
    }

export async function produceSfx(ctx: AudioProduceCtx, a: SfxArgs): Promise<ProduceSfxResult> {
  const engine = await loadBigEngine()
  // 大引擎：seed 驱动变体（同 kind 不再逐字节相同）；回退小引擎的固定合成
  const r = engine
    ? renderSfxWav(engine, a.kind, { seed: a.seed, durationSec: a.durationSec })
    : synthSfxWav(a.kind)
  const name = a.fileName ?? `sfx-${a.kind}.wav`
  const record = ctx.projects.importGeneratedAudioAt(ctx.dir, name, r.wav)
  ctx.projects.noteAt(
    ctx.dir,
    `sfx ${record.file}`,
    '无',
    `${a.kind} / ${r.durationSec}s / seed ${a.seed}${engine ? '' : '（小引擎回退）'}`,
    'agent'
  )
  return {
    ok: true,
    file: record.file,
    ref: record.ref,
    studioRef: studioRefOf(ctx, record.file),
    kind: r.kind,
    durationSec: r.durationSec,
    seed: a.seed
  }
}
