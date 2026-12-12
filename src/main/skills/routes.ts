/**
 * 风格库路由（挂 LoopbackApi）：首页风格卡与读风格原文 STYLE.md 共用同一条通道
 * （内部 AI 写片读的是同目录的 FLASH.md 实现手册，走 read_ref，不经过这里）。
 *
 * 2026-11-05 起两条根分开，别混：
 * - `stylesRoot` 是**内置**的 海量风格卡文本（style.json / STYLE.md / FLASH.md，MIT，随包分发），
 *   catalog 与 style 永远从这里读，换一台机器零设置也能列出卡、读到原文；
 * - `posterRoot` 只用来读海报：2026-11-07 起随包内置 99 张 960×540 WebP（CC BY 4.0，
 *   署名见 ATTRIBUTION.md 与设置「关于」页），2026-11-21 起不再扫本机外部库。
 *   某张风格缺图仍 404，前端降级纯文字卡。`CORE.json` 的 28 张精选随 catalog 的
 *   `core` 标记一起下发，前端与 AI 默认只面对这一层。
 *
 * 全程只读：用户要改风格走的是「读出来 → 在工程目录里另存」，不是改库。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { LoopbackApi } from '../http.ts'
import { writeJson } from '../http.ts'
import { serveFileWithRange } from '../project/routes.ts'
import { formatCards, skillCatalogSchema } from '../../shared/skill-catalog.ts'
import { categories, posterFile, readStyleDoc, status, styleSample } from './library.ts'

export interface SkillRouteOpts {
  /** 风格卡文本根：生产 = 内置目录；测试可注入假库 */
  stylesRoot: string
  /** 海报根：生产 = 随包内置目录；测试可注入假库 */
  posterRoot: string | null
}

export function registerSkillRoutes(api: LoopbackApi, opts: SkillRouteOpts): void {
  api.register('GET', '/skills/catalog', (_req, res) => {
    writeJson(
      res,
      200,
      skillCatalogSchema.parse({
        library: status(opts.stylesRoot),
        formats: formatCards(),
        categories: categories(opts.stylesRoot, opts.posterRoot)
      })
    )
  })

  api.register('GET', '/skills/style', (req, res) => {
    const slug = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('slug') ?? ''
    const markdown = readStyleDoc(opts.stylesRoot, slug)
    if (!markdown) {
      writeJson(res, 404, { error: slug ? `库里没有这个风格：${slug}` : '缺参数 slug' })
      return
    }
    writeJson(res, 200, { slug, markdown, sample: styleSample(opts.stylesRoot, slug) })
  })

  /**
   * 风格海报（首页卡面）。slug 走围栏，只在注入的海报根里找：
   * 该风格没有图就回 404，前端降级成纯文字卡而不是摆占位图。
   */
  const poster = (req: IncomingMessage, res: ServerResponse): void => {
    const slug = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('slug') ?? ''
    const file = opts.posterRoot ? posterFile(opts.posterRoot, slug) : null
    if (!file) {
      writeJson(res, 404, { error: slug ? `包内没有这个风格的海报：${slug}` : '缺参数 slug' })
      return
    }
    serveFileWithRange(res, file, req.headers.range)
  }
  api.register('GET', '/skills/poster', poster)
  api.register('HEAD', '/skills/poster', poster)
}
