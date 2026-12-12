/**
 * renderer 侧工程/设置客户端：所有响应过 zod（契约单源），坏契约点名。
 *
 * 2026-11-04：doc / patch / render / narration 四组调用随 Remotion 管线删除。
 * 现在 UI 能做的写操作只剩「建工程、开工程、导入素材、合成配音、读账本」。
 */
import { z } from 'zod'
import { backendBase } from './backend'
import {
  journalPageSchema,
  type JournalEntry,
  type JournalPage
} from '../../../shared/journal-schema.ts'
import { promptCardSchema, type PromptCard } from '../../../shared/prompt-cards.ts'
import {
  publicSettingsSchema,
  type AgentModelPatch,
  type AgentSettings,
  type PublicSettings,
  type TtsSettings
} from '../../../shared/settings-schema.ts'
import {
  duplicateProjectResultSchema,
  mediaRecordSchema,
  projectStatusSchema,
  type DuplicateProjectResult,
  type MediaRecord,
  type ProjectStatus,
  type StyleRef
} from '../../../shared/project-schema.ts'
import type { FilmFormatId } from '../../../shared/film-format.ts'
import { promoStateSchema, type PromoState } from '../../../shared/promo.ts'
import { usageHeatmapStateSchema, type UsageHeatmapState } from '../../../shared/usage.ts'
import {
  accountOpSchema,
  accountStateSchema,
  type AccountOp,
  type AccountState
} from '../../../shared/account.ts'
import { skillCatalogSchema, type SkillCatalog } from '../../../shared/skill-catalog.ts'
import {
  inspirationLibrarySchema,
  type InspirationLibrary,
  type InspirationWrite
} from '../../../shared/inspirations.ts'

async function request<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  parse: (raw: unknown) => T,
  body?: unknown
): Promise<T> {
  const res = await fetch(`${backendBase()}${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  const raw = await res.json().catch(() => null)
  if (!res.ok)
    throw new Error(`${path} 失败：${(raw as { error?: string })?.error ?? `HTTP ${res.status}`}`)
  return parse(raw)
}

function strict<T>(schema: z.ZodType<T>, path: string) {
  return (raw: unknown): T => {
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      throw new Error(
        `${path} 响应不符契约：${parsed.error.issues.map((i) => `${i.path.join('.')}=${i.message}`).join('; ')}`
      )
    }
    return parsed.data
  }
}

/**
 * agent 片段补丁：与路由 agentPatchSchema 同形。
 * undefined = 不动，空串 = 清空（撤销 key 靠这条），null = 明确「恢复规则表缺省」。
 * 没有回合/花费上限字段：费用只透明记账，不做任何闸。
 */
export type AgentPatch = Partial<
  Omit<
    AgentSettings,
    'pricePerMTokens' | 'assistantArchiveDays' | 'models' | 'compact' | 'roleThinking'
  >
> & {
  pricePerMTokens?: AgentSettings['pricePerMTokens'] | null
  /** 助手会话归档天数：null = 恢复默认 7 天 */
  assistantArchiveDays?: number | null
  /** 上下文压缩：null = 整块恢复规则表缺省；字段给 null = 摘掉这一项 */
  compact?: AgentSettings['compact'] | null
  roleModels?: Record<string, string>
  /** 空串 = 摘掉这个角色的覆盖（回到该模型的缺省档） */
  roleThinking?: Record<string, string>
  /** 模型库整表替换：apiKey 留空沿用旧值，clearKey 明确清除 */
  models?: AgentModelPatch[]
}

/** 配音产物：POST /tts 的应答（音频已落 audio/，words 是词级时间戳） */
const ttsResultSchema = mediaRecordSchema.extend({
  provider: z.string(),
  words: z.number(),
  audioOffsetSec: z.number().optional()
})
export type TtsResult = z.infer<typeof ttsResultSchema>

export const projectsApi = {
  status: (): Promise<ProjectStatus> =>
    request(
      'GET',
      '/projects/status',
      strict<ProjectStatus>(projectStatusSchema, '/projects/status')
    ),
  /**
   * 建工程必须带片型：目录一落地，「这支片是什么」就定了。
   * style 可省 = 「还没定」（不许拿缺省风格顶上）；给了就按引用存进 project.json，库里改了跟着变。
   * size 是首页选的常用画幅：写进 project.json 一次锁定，预览与出片都跟它走。
   */
  create: (name: string, format: FilmFormatId, style?: StyleRef, size?: string) =>
    request('POST', '/projects', strict<ProjectStatus>(projectStatusSchema, '/projects'), {
      name,
      format,
      ...(style ? { style } : {}),
      ...(size ? { size } : {})
    }),
  open: (dir: string) =>
    request(
      'POST',
      '/projects/open',
      strict<ProjectStatus>(projectStatusSchema, '/projects/open'),
      { dir }
    ),
  /**
   * 退出当前工程：编辑器「回首页」确认后才调。主进程清掉 current、关工作区、停在跑的出片，
   * 盘上文件与登记表都不动——回到主页就能新建或打开另一个工程，不会残留「当前：xxx（已定，不可改）」。
   */
  close: (): Promise<ProjectStatus> =>
    request(
      'POST',
      '/projects/close',
      strict<ProjectStatus>(projectStatusSchema, '/projects/close'),
      {}
    ),
  /** 只摘登记条目：目录与工程文件原样保留 */
  forget: (dir: string) =>
    request(
      'POST',
      '/projects/forget',
      strict<ProjectStatus>(projectStatusSchema, '/projects/forget'),
      { dir }
    ),
  /**
   * 换画幅：复制当前工程为新工程（旧工程不动），返回新目录与 HANDOFF.md 全文。
   * 不自动切换 current——UI 拿到 dir 后再调 open()，与 MCP 的 open_project 同一口径。
   */
  duplicate: (size: string): Promise<DuplicateProjectResult> =>
    request(
      'POST',
      '/projects/duplicate',
      strict<DuplicateProjectResult>(duplicateProjectResultSchema, '/projects/duplicate'),
      { size }
    ),
  /**
   * 删除工程：withDirectory = 连盘上目录整删（不可恢复）。
   * UI 必须先过二次确认对话框：没勾选 = 只摘登记条目（目录原样保留）。
   */
  deleteProject: (dir: string, withDirectory: boolean) =>
    request(
      'POST',
      '/projects/delete',
      strict<ProjectStatus>(projectStatusSchema, '/projects/delete'),
      { dir, withDirectory }
    ),
  media: (): Promise<MediaRecord[]> =>
    request(
      'GET',
      '/projects/media',
      strict<MediaRecord[]>(mediaRecordSchema.array(), '/projects/media')
    ),
  audio: (): Promise<MediaRecord[]> =>
    request(
      'GET',
      '/projects/audio',
      strict<MediaRecord[]>(mediaRecordSchema.array(), '/projects/audio')
    ),
  importMedia: (path: string): Promise<MediaRecord> =>
    request(
      'POST',
      '/projects/media/import',
      strict<MediaRecord>(mediaRecordSchema, '/projects/media/import'),
      { path }
    ),
  /** 合成配音：写 audio/，返回词级时间戳条数（切点依据在 agent 工具侧拿全量） */
  tts: (text: string, voice?: string): Promise<TtsResult> =>
    request('POST', '/tts', strict<TtsResult>(ttsResultSchema, '/tts'), {
      text,
      ...(voice ? { voice } : {})
    }),
  getSettings: (): Promise<PublicSettings> =>
    request('GET', '/settings', strict<PublicSettings>(publicSettingsSchema, '/settings')),
  saveSettings: (patch: {
    projectsDir?: string
    /** 启动时恢复上次打开的工程（M22） */
    resumeLastProject?: boolean
    /** 推荐入口激活链接：空串 = 清掉 */
    promoSourceUrl?: string
    tts?: Partial<TtsSettings>
    agent?: AgentPatch
  }): Promise<PublicSettings> =>
    request('POST', '/settings', strict<PublicSettings>(publicSettingsSchema, '/settings'), patch),
  /** 推荐入口状态：refresh=1 绕过缓存强拉（设置页改完链接/手动刷新用）；失败回 inactive，不抛 */
  getPromo: (refresh = false): Promise<PromoState> =>
    request(
      'GET',
      `/promo${refresh ? '?refresh=1' : ''}`,
      strict<PromoState>(promoStateSchema, '/promo')
    ),
  /** 点掉推荐卡：主进程落 promoDismissedAt（当天不再显示，隔天自动回来） */
  dismissPromo: (): Promise<{ ok: boolean }> =>
    request('POST', '/promo/dismiss', strict<{ ok: boolean }>(z.object({ ok: z.boolean() }), '/promo/dismiss')),
  /** 登录态：refresh=1 强问云端 checkToken（登出/换号后用）；token 本体不出主进程 */
  accountState: (
    refresh = false
  ): Promise<{ errCode: number; errMsg?: string; state: AccountState }> =>
    request(
      'GET',
      `/account/state${refresh ? '?refresh=1' : ''}`,
      strict<{ errCode: number; errMsg?: string; state: AccountState }>(
        z.object({
          errCode: z.number(),
          errMsg: z.string().max(300).optional(),
          state: accountStateSchema
        }),
        '/account/state'
      )
    ),
  /** 账号操作通用信封：errCode!=0 = 业务失败（errMsg 是云端人话文案，直接展示） */
  accountOp: (path: string, body?: unknown): Promise<AccountOp> =>
    request('POST', path, strict<AccountOp>(accountOpSchema, path), body),
  /** 使用热力图（设置·账号页创作热力）：按天计数 + 52×7 网格，主进程算好直接渲染 */
  usageHeatmap: (): Promise<{ errCode: number; state: UsageHeatmapState }> =>
    request(
      'GET',
      '/usage/heatmap',
      strict<{ errCode: number; state: UsageHeatmapState }>(
        z.object({ errCode: z.number(), state: usageHeatmapStateSchema }),
        '/usage/heatmap'
      )
    ),
  /** 支付宝扫码轮询（GET，1s 一次） */
  alipayPoll: (): Promise<AccountOp> =>
    request('GET', '/account/login/alipay/poll', strict<AccountOp>(accountOpSchema, '/account/login/alipay/poll')),
  /** 素材文件 URL（预览与技能工程取素材共用同一路由）；proxy=要 540p 代理（无代理服务端回退原片） */
  mediaFileUrl: (name: string, proxy = false): string =>
    `${backendBase()}/media/file?name=${encodeURIComponent(name)}${proxy ? '&proxy=1' : ''}`,
  /** 账本轮询：afterId 只拉比它新的（UI 存 lastId） */
  journal: (afterId: string | null): Promise<JournalPage> =>
    request(
      'GET',
      `/projects/journal?limit=50${afterId ? `&afterId=${encodeURIComponent(afterId)}` : ''}`,
      strict<JournalPage>(journalPageSchema, '/projects/journal')
    ),
  consumeJournal: (ids: string[], by: string): Promise<{ changed: number }> =>
    request(
      'POST',
      '/projects/journal/consume',
      (raw) => {
        const v = raw as { changed?: unknown }
        if (typeof v?.changed !== 'number') throw new Error('/journal/consume 响应不符契约')
        return { changed: v.changed }
      },
      { ids, by }
    ),
  /** 任务卡：文本由主进程共享纯函数生成，UI 只负责复制；projectName 是名称框里的意向工程名（可选） */
  createCard: (goal: string, projectName?: string, size?: string): Promise<PromptCard> =>
    request(
      'POST',
      '/prompt/create-card',
      strict<PromptCard>(promptCardSchema, '/prompt/create-card'),
      {
        goal,
        ...(projectName ? { projectName } : {}),
        ...(size ? { size } : {})
      }
    ),
  commandCard: (instruction: string, projectName?: string): Promise<PromptCard> =>
    request(
      'POST',
      '/prompt/command-card',
      strict<PromptCard>(promptCardSchema, '/prompt/command-card'),
      projectName ? { instruction, projectName } : { instruction }
    ),
  /** 灵感库：全局清单，读一份 / 按条写回；工程名称标签只是展示，不读工程目录 */
  inspirations: (): Promise<InspirationLibrary> =>
    request(
      'GET',
      '/inspirations',
      strict<InspirationLibrary>(inspirationLibrarySchema, '/inspirations')
    ),
  /** 按条写：服务端先读最新库只改那一条，返回整份最新库 */
  writeInspiration: (write: InspirationWrite): Promise<InspirationLibrary> =>
    request(
      'POST',
      '/inspirations',
      strict<InspirationLibrary>(inspirationLibrarySchema, '/inspirations'),
      write
    ),
  /**
   * 当前灵感槽：弹窗选中条目时上报，外部 AI 靠它知道「改这条」是哪条。
   * 主进程纯内存、30 分钟过期，不落盘；失败不影响编辑，所以调用方可以吞掉错误。
   */
  setCurrentInspiration: (id: string, title: string): Promise<{ ok: true }> =>
    request('POST', '/inspirations/current', (raw) => raw as { ok: true }, { id, title }),
  clearCurrentInspiration: (): Promise<{ ok: true }> =>
    request('DELETE', '/inspirations/current', (raw) => raw as { ok: true })
}

/** 账本里「还没被某个读者认领」的条目 */
export function unconsumedBy(entries: JournalEntry[], by: string): JournalEntry[] {
  return entries.filter((e) => !e.consumedBy.includes(by))
}

/** ===== 风格底座（内置文本 + 可选本机海报）：首页「用途 + 风格」双选消费 ===== */
export const skillsApi = {
  catalog: (): Promise<SkillCatalog> =>
    request('GET', '/skills/catalog', strict<SkillCatalog>(skillCatalogSchema, '/skills/catalog')),
  /**
   * 风格海报的直链（卡面缩略图）。只找随包内置海报，没有这张图时 URL 会 404，
   * 由卡面自己降级成纯文字——不是在这里预判 hasPoster，省一次契约分叉。
   */
  posterUrl: (slug: string): string =>
    `${backendBase()}/skills/poster?slug=${encodeURIComponent(slug)}`
}
