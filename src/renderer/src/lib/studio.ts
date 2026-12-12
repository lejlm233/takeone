/**
 * 出片链的前端 API 客户端：所有响应过 zod（契约单源在 shared/skill-protocol.ts）。
 */
import { z } from 'zod'
import { backendBase } from './backend.ts'
import {
  deliverableStampsSchema,
  studioOverviewSchema
} from '../../../shared/skill-protocol.ts'
import { studioOutlineSchema, type StudioOutline } from '../../../shared/studio-outline.ts'
import {
  studioStageSnapshotSchema,
  type StudioGateKey,
  type StudioStageSnapshot
} from '../../../shared/studio-stage.ts'

/* ── 工作室模式：阶段快照 / 闸门 / 风格帧 ────────────────────────────────────
 * 阶段由后端从磁盘产物推导，前端不存第二份；4 秒轮询一次，写操作后立刻再问。
 */

export async function fetchStudioStage(): Promise<StudioStageSnapshot> {
  return parsed(
    '/studio/stage',
    await getJson('/studio/stage', (x) => x),
    studioStageSnapshotSchema
  )
}

export interface GateInput {
  gate: StudioGateKey
  ok: boolean
  pick?: string
  /** G2 选 1–2 张风格帧：第一张作主风格 */
  picks?: string[]
  slug?: string
  fast?: boolean
  reason?: string
}

export async function postGate(input: GateInput): Promise<StudioStageSnapshot> {
  return parsed('/studio/gate', await postStudio('/studio/gate', input), studioStageSnapshotSchema)
}

/** 阶段超时三选一：继续 / 降档 / 停（选择落 gates.json，下一回合 AI 会看到） */
export async function postPause(
  action: 'continue' | 'lean' | 'stop'
): Promise<StudioStageSnapshot> {
  return parsed(
    '/studio/stage/pause',
    await postStudio('/studio/stage/pause', { action }),
    studioStageSnapshotSchema
  )
}

export async function postStyleframes(
  names?: string[],
  at?: number[]
): Promise<Record<string, unknown>> {
  return postStudio('/studio/stage/styleframes', {
    ...(names ? { names } : {}),
    ...(at ? { at } : {})
  })
}

/** 风格帧 / 拼图：path 是相对技能工程的路径（如 qa/styleframes/contact/a_t3.png） */
export function styleframeUrl(path: string): string {
  return `${backendBase()}/studio/image?path=${encodeURIComponent(path)}`
}

/** 只读时间轴：响应过 zod，坏契约点名而不是让界面画 NaN */
export function fetchStudioOutline(): Promise<StudioOutline> {
  return getJson('/studio/outline', (raw) => {
    const parsed = studioOutlineSchema.safeParse(raw)
    if (!parsed.success)
      throw new Error(
        `/studio/outline 响应不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
      )
    return parsed.data
  })
}

const studioStatusSchema = studioOverviewSchema.extend({
  /** 老桩可能不带这个字段：缺省 = 还没探到成片，前端退回旧的固定 URL 口径 */
  stamps: deliverableStampsSchema.default({ mp4: null, poster: null, cover: null }),
  /** 输出目录（studio 目录）绝对路径；给「打开输出文件夹」用 */
  outputDir: z.string().nullable().optional().default(null)
})
type StudioStatusResponse = z.infer<typeof studioStatusSchema>

async function getJson<T>(path: string, parse: (raw: unknown) => T): Promise<T> {
  const res = await fetch(`${backendBase()}${path}`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(`${path} 失败：${body?.error ?? `HTTP ${res.status}`}`)
  }
  return parse(await res.json())
}

export function fetchStudioStatus(): Promise<StudioStatusResponse> {
  return getJson('/studio/status', (raw) => {
    const parsed = studioStatusSchema.safeParse(raw)
    if (!parsed.success)
      throw new Error(
        `/studio/status 响应不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
      )
    return parsed.data
  })
}

async function postStudio(
  path: string,
  body: unknown = {}
): Promise<Record<string, unknown>> {
  const res = await fetch(`${backendBase()}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) throw new Error(String(parsed?.error ?? `HTTP ${res.status}`))
  return parsed ?? {}
}

/** 响应过契约，坏形状点名而不是白屏 */
function parsed<T>(path: string, raw: unknown, schema: z.ZodType<T>): T {
  const r = schema.safeParse(raw)
  if (!r.success)
    throw new Error(
      `${path} 响应不符契约：${r.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
    )
  return r.data
}
