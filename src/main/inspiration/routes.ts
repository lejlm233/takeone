/**
 * 灵感库路由：全局清单（落 <userData>/inspirations.json），独立成组、不塞进 project/routes.ts。
 * 工程名称标签是纯展示：用这条灵感真建了工程才追加一个名字，不读工程目录、不改 project.json。
 *
 * 写一律按条目（create / add / update / patch / delete / addProjectLabel / removeProjectLabel），
 * 服务端每次先读最新库再只改那一条：灵感库弹窗与内外部 AI 可能同时在改，
 * 整份替换会让后保存的一方抹掉对方刚写的内容。
 * patch 是给 AI 的部分字段更新，id 找不到就如实报错让它重读，不静默新建。
 *
 * /inspirations/current 是当前灵感槽（主进程内存态）：弹窗选中条目时上报、关闭时清掉，
 * 外部 AI 用 MCP 读它才知道「改这条」是哪条。
 */
import type { LoopbackApi } from '../http.ts'
import { fail, readJsonBody, writeJson } from '../http.ts'
import {
  applyInspirationWrite,
  inspirationCurrentResultSchema,
  inspirationItemResultSchema,
  inspirationWriteSchema,
  type InspirationCurrentResult,
  type InspirationWrite
} from '../../shared/inspirations.ts'
import type { InspirationStore } from './store.ts'
import { clearCurrentInspiration, getCurrentInspiration, setCurrentInspiration } from './current.ts'
import { styleChoices, styleSlugProblem } from './style-guard.ts'

/** 这次写会落一个什么风格 slug（不碰标签的 action 回 null） */
function incomingStyleSlug(write: InspirationWrite): string | null {
  switch (write.action) {
    case 'create':
    case 'update':
      return write.item.tags?.styleSlug ?? null
    case 'patch':
      return write.patch.tags?.styleSlug ?? null
    default:
      return null
  }
}

/** 槽里的 id 已被删 / 槽过期 / 没槽，一律如实回空，不许外部 AI 拿一个悬空 id 去改 */
function currentResult(store: InspirationStore): InspirationCurrentResult {
  const cur = getCurrentInspiration()
  if (!cur) return { current: null, item: null }
  const item = store.load().items.find((i) => i.id === cur.id) ?? null
  if (!item) return { current: null, item: null }
  return inspirationCurrentResultSchema.parse({
    current: {
      id: cur.id,
      title: item.title,
      capturedAt: cur.capturedAt,
      ageMs: cur.ageMs
    },
    item
  })
}

export function registerInspirationRoutes(
  api: LoopbackApi,
  store: InspirationStore,
  opts: {
    /** 包内路径：风格 slug 白名单要读内置风格库；测试桩不传就跳过这道校验 */
    appPath?: string
    /**
     * 写盘成功后的广播（主进程推 `inspirations:changed` 给窗口）。
     * 不传就是纯 HTTP（测试与无窗口场景）；传了才推，路由本身不认识 electron。
     */
    onChanged?: () => void
  } = {}
): void {
  api.register('GET', '/inspirations', (_req, res) => {
    writeJson(res, 200, store.load())
  })

  api.register('GET', '/inspirations/item', (req, res) => {
    const id = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('id') ?? ''
    const item = store.load().items.find((i) => i.id === id) ?? null
    writeJson(res, 200, inspirationItemResultSchema.parse({ item }))
  })

  api.register('GET', '/inspirations/current', (_req, res) => {
    writeJson(res, 200, currentResult(store))
  })

  api.register('POST', '/inspirations/current', async (req, res) => {
    try {
      setCurrentInspiration(await readJsonBody(req))
      writeJson(res, 200, currentResult(store))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('DELETE', '/inspirations/current', (_req, res) => {
    clearCurrentInspiration()
    writeJson(res, 200, { ok: true })
  })

  api.register('POST', '/inspirations', async (req, res) => {
    const parsed = inspirationWriteSchema.safeParse(await readJsonBody(req))
    if (!parsed.success) {
      fail(res, parsed.error)
      return
    }
    // 风格 slug 必须真在库里：AI 自己编一个听着像的名字，首页风格卡会跳不过去、建工程也引用不到
    const badSlug = styleSlugProblem(styleChoices(opts.appPath), incomingStyleSlug(parsed.data))
    if (badSlug) {
      fail(res, new Error(badSlug))
      return
    }
    try {
      const next = applyInspirationWrite(store.load(), parsed.data)
      const saved = store.save(next)
      // 落盘即广播：弹窗（或另一个窗口）不必等下一次交互才发现 AI 已经写进来了
      opts.onChanged?.()
      writeJson(res, 200, saved)
    } catch (e) {
      fail(res, e)
    }
  })
}
