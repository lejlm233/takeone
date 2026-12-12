/**
 * M1 首启引导契约单源：主进程路由、renderer、未来 MCP/CLI 共用同一套 zod schema。
 * renderer 侧对响应体必须 safeParse——坏契约要能被 UI 点名原因，而不是静默崩溃。
 */
import { z } from 'zod'

/** 依赖档位：required = 首屏闸门（缺了不放行）；optional = 缺失只降级能力、不死锁 */
export const depTierSchema = z.enum(['required', 'optional'])
export type DepTier = z.infer<typeof depTierSchema>

/**
 * 渲染浏览器的编解码能力。'full' = 带 H.264 / H.265（Chrome、Edge、Chrome for Testing）；
 * 'open-only' = 只有 VP8 / VP9 / AV1（Playwright 自带 Chromium、发行版的 chromium 包）。
 * 后者照样能逐帧出片，但页面里的 H.264 mp4 会渲染成黑帧，所以 UI 要给出补装入口。
 */
export const browserCodecsSchema = z.enum(['full', 'open-only'])
export type BrowserCodecs = z.infer<typeof browserCodecsSchema>

export const setupDepSchema = z.object({
  id: z.string(),
  label: z.string(),
  tier: depTierSchema,
  present: z.boolean(),
  /** 探针命中位置：runtime = <userData>/runtime 自愈产物；path = 系统 PATH */
  origin: z.enum(['runtime', 'path']).nullable(),
  /** 仅浏览器项：能不能解 H.264 / H.265。非浏览器项不出现 */
  codecs: browserCodecsSchema.optional(),
  downgradeNote: z.string().optional()
})
export type SetupDep = z.infer<typeof setupDepSchema>

export const setupStatusSchema = z.object({
  ready: z.boolean(),
  deps: z.array(setupDepSchema)
})
export type SetupStatus = z.infer<typeof setupStatusSchema>

/** preflight 只报用户事实（OS/内存/磁盘/GPU/网络）；ffmpeg 是内部自愈项，不进本报告 */
export const preflightFactIdSchema = z.enum(['os', 'memory', 'disk', 'gpu', 'network'])
export const preflightFactSchema = z.object({
  id: preflightFactIdSchema,
  label: z.string(),
  ok: z.boolean(),
  summary: z.string(),
  remedy: z.string().optional()
})
export type PreflightFact = z.infer<typeof preflightFactSchema>

export const preflightReportSchema = z.object({
  facts: z.array(preflightFactSchema),
  canInstall: z.boolean()
})
export type PreflightReport = z.infer<typeof preflightReportSchema>

/** POST /setup/install 的 SSE 事件载荷（每条 data: 行一个 JSON） */
export const installEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('progress'),
    depId: z.string(),
    phase: z.string(),
    receivedBytes: z.number().int().nonnegative(),
    totalBytes: z.number().int().nullable()
  }),
  z.object({ kind: z.literal('log'), line: z.string() }),
  z.object({ kind: z.literal('done') }),
  z.object({ kind: z.literal('failed'), reason: z.string() })
])
export type InstallEvent = z.infer<typeof installEventSchema>
