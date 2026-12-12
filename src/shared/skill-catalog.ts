/**
 * 技能底座契约：拿掉自研渲染后，"拍什么、长什么样"不再来自我们的 doc/style 枚举，
 * 而来自内置 `resources/lemo-styles/` 的 `styles/<slug>/style.json`（海量，随包分发）。
 *
 * 三条红线：
 * 1. 不在代码里硬编码任何风格名——内置卡更新、用户自建风格都自动生效；
 * 2. 本文件只做"形状 + 纯解析"，不碰 fs（可在测试里直接喂 JSON）；
 * 3. 风格是**只读**的：我们只读 STYLE.md 给 agent 当提示，绝不改内置文本或本机库文件。
 *
 * 「用途」（片型）不在这儿定义：单源是 `film-format.ts` 的 5 型（工程属性，进 project.json）。
 * 这里曾抄过一份 showreel 的 6 型 formats，那是第二真相（PLAN-SKILL-BASE.md §14.3），已删。
 */
import { z } from 'zod'
import { FILM_FORMAT_LIST, filmFormatSchema, type FilmFormatId } from './film-format.ts'

/**
 * 目录里的「用途」选项：从片型单源派生，首页与 GET /skills/catalog 共用同一条映射，
 * 免得版面字段（label→cn、tagline→hint）在两处各翻译一遍就漂了。
 */
export function formatCards(): { id: FilmFormatId; cn: string; hint: string }[] {
  return FILM_FORMAT_LIST.map((f) => ({ id: f.id, cn: f.label, hint: f.tagline }))
}

/** 风格卡：字段名按 lemo 的 snake_case 归一化成 camelCase，渲染层不必再记两套 */
export const styleEntrySchema = z.object({
  slug: z.string().min(1),
  /** 库内编号（"04"），用于分类内排序；上游改了也不会崩 */
  num: z.string().default(''),
  en: z.string().min(1),
  cn: z.string().min(1),
  categoryEn: z.string().min(1),
  categoryCn: z.string().min(1),
  /** 该风格的官方样片名（"The Colour of Rain"），卡面上当副标题 */
  film: z.string().default(''),
  line: z.string().default(''),
  lineCn: z.string().default(''),
  /** 适合的题材标签（"Music videos" 等），英文原样，前端按需翻译 */
  uses: z.array(z.string()).default([]),
  /** 代表作的关键帧秒数与时长，用来预告"这条片子有多长" */
  frameSec: z.number().default(0),
  dur: z.number().default(0),
  /** 库里只有 setup.sh demo <slug> 拉过的风格才有海报 */
  hasPoster: z.boolean().default(false),
  /** 默认精选（CORE.json）：UI 先展示这一小撮，AI 也先从这里挑；全量清单仍可查 */
  core: z.boolean().default(false)
})
export type StyleEntry = z.infer<typeof styleEntrySchema>

export const styleCategorySchema = z.object({
  categoryEn: z.string().min(1),
  categoryCn: z.string().min(1),
  items: z.array(styleEntrySchema)
})
export type StyleCategory = z.infer<typeof styleCategorySchema>

/**
 * 风格卡现状。文本内置后 ready 恒 true、root 就是内置根；
 * setupCommand 是历史字段（缺库装库链已删），保留空串只为不破响应契约。
 */
export const skillLibraryStatusSchema = z.object({
  ready: z.boolean(),
  root: z.string(),
  styleCount: z.number().int().min(0),
  /** 历史字段：内置后恒为空串，保留只为不破响应契约 */
  setupCommand: z.string()
})
export type SkillLibraryStatus = z.infer<typeof skillLibraryStatusSchema>

/** 目录里的用途选项：形状与 film-format 的单源一致，见 formatCards() */
export const skillCatalogSchema = z.object({
  library: skillLibraryStatusSchema,
  formats: z.array(z.object({ id: filmFormatSchema, cn: z.string(), hint: z.string() })),
  categories: z.array(styleCategorySchema)
})
export type SkillCatalog = z.infer<typeof skillCatalogSchema>

/**
 * 单张风格卡的解析。库里的 style.json 有的缺 line_cn、有的 uses 为空，
 * 一律降级而不是丢掉整张卡——宁可少一行副标题，也不要让列表缺项。
 */
export function styleEntryFromJson(raw: unknown, hasPoster = false, core = false): StyleEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const parsed = styleEntrySchema.safeParse({
    slug: str(r.slug),
    num: str(r.num),
    en: str(r.en),
    cn: str(r.cn),
    categoryEn: str(r.category_en),
    categoryCn: str(r.category_cn),
    film: str(r.film),
    line: str(r.line),
    lineCn: str(r.line_cn),
    uses: Array.isArray(r.uses) ? r.uses.filter((u): u is string => typeof u === 'string') : [],
    frameSec: num(r.frame_sec),
    dur: num(r.dur),
    hasPoster,
    core
  })
  return parsed.success ? parsed.data : null
}

/**
 * 按分类分组，保持库里首次出现的分类顺序（库的 README 就是这个序，用户看着一致）。
 * 分类内按 num 升序；num 缺失的排在末尾而不是开头。
 */
export function groupByCategory(entries: readonly StyleEntry[]): StyleCategory[] {
  const order: string[] = []
  const buckets = new Map<string, StyleCategory>()
  for (const e of entries) {
    let bucket = buckets.get(e.categoryEn)
    if (!bucket) {
      bucket = { categoryEn: e.categoryEn, categoryCn: e.categoryCn, items: [] }
      buckets.set(e.categoryEn, bucket)
      order.push(e.categoryEn)
    }
    bucket.items.push(e)
  }
  for (const key of order) {
    const bucket = buckets.get(key)
    if (!bucket) continue
    bucket.items.sort((a, b) => (a.num || 'zz').localeCompare(b.num || 'zz'))
  }
  return order.map((k) => buckets.get(k)).filter((b): b is StyleCategory => Boolean(b))
}
