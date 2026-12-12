/**
 * 灵感库契约（node-free，node:test 直接 import）。
 *
 * 一条灵感 = 一句话 + 可选大纲 + 可选简版分镜表 + 可选标签 + 工程名称标签。
 * 这是「还没想好怎么做」的暂存区，不是工程、不是时间线：分镜的时长叫 estSec（预估），
 * 绝不叫 t0/t1——精确时间轴要等 AI 执行时按素材与配音落定，别把两套数据混起来。
 *
 * 只覆盖电影前期的前四步（一句话梗概、大纲、分场、分镜表）。分镜画面草图与场记单是
 * 实拍剧组的环节，AI 直接出画面，不做。字段一律可省，唯一必填是 title。
 *
 * 标签（片型 / 风格 / 画幅）与工程名称标签都是后来加的，全部带 default：旧 inspirations.json
 * 逐条 safeParse 时自动补空，不迁移、不升 version。三个标签是灵感自己的意向，不是工程属性：
 * 点「带入指令框」时只反向下发成首页三个选择的预选值，指令文本一个字都不带（用户不希望 AI
 * 被参数字样带偏）。工程名称标签是纯展示：用这条灵感真建了工程才追加一个名字，可重复、可删，
 * 不存目录、不跳转、不写 project.json。
 *
 * 写入口径：按条目（create / add / update / patch / delete / addProjectLabel / removeProjectLabel），
 * 不收整份替换——弹窗与内外部 AI 可能同时在改，整份替换会让后保存的一方抹掉对方刚写的内容。
 * 坏数据逐条丢弃而不是毁掉整库。
 */
import { z } from 'zod'
import { FILM_FORMAT_LIST, filmFormatSchema, type FilmFormatId } from './film-format.ts'

export const inspirationShotSchema = z.object({
  id: z.string().min(1),
  /** 画面内容，景别与运镜自由写在里面，不做下拉框 */
  visual: z.string().max(2000).default(''),
  /** 这一镜的旁白或字幕 */
  vo: z.string().max(2000).default(''),
  /** 预估秒数，null = 还没想好 */
  estSec: z.number().min(0).max(3600).nullable().default(null),
  note: z.string().max(2000).default('')
})
export type InspirationShot = z.infer<typeof inspirationShotSchema>

/**
 * 标签字段单独拆一份不带 default 的形状：patch 用 partial，若直接对带 default 的 schema
 * 调 .partial()，空对象也会被补成三个 null，反而把用户已选的标签清光。
 */
const tagFields = {
  /** 片型：五个内置片型之一；null = 还没定 */
  format: filmFormatSchema.nullable(),
  /** 画面风格：风格图鉴里的 slug（引用，不是副本）；null = 还没定 */
  styleSlug: z.string().min(1).max(120).nullable(),
  /** 出片画幅：'1920x1080' 这样的宽x高；null = 按片型推荐 */
  size: z.string().max(20).nullable()
}

export const inspirationTagsSchema = z.object({
  format: tagFields.format.default(null),
  styleSlug: tagFields.styleSlug.default(null),
  size: tagFields.size.default(null)
})
export type InspirationTags = z.infer<typeof inspirationTagsSchema>

/** patch 语义：只收给出来的那几个标签字段，不传的一律不动 */
export const inspirationTagsPatchSchema = z.object({
  format: tagFields.format.optional(),
  styleSlug: tagFields.styleSlug.optional(),
  size: tagFields.size.optional()
})
export type InspirationTagsPatch = z.infer<typeof inspirationTagsPatchSchema>

export function emptyInspirationTags(): InspirationTags {
  return { format: null, styleSlug: null, size: null }
}

/** 反向下发到首页新建工程的三个预选值（合法性由 HomePage 再验一遍） */
export type InspirationHomePreset = {
  format: FilmFormatId | null
  styleSlug: string | null
  size: string | null
}

export function inspirationHomePreset(item: Inspiration): InspirationHomePreset {
  return {
    format: item.tags?.format ?? null,
    styleSlug: item.tags?.styleSlug ?? null,
    size: item.tags?.size ?? null
  }
}

/**
 * 用这条灵感建过的工程（纯展示）：只记名字与时间，不存目录、不反向关联。
 * 允许同名重复——一条灵感本来就能拿去建好几个工程；带 id 是为了删除时精确定位。
 */
export const inspirationProjectLabelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  createdAt: z.string().min(1)
})
export type InspirationProjectLabel = z.infer<typeof inspirationProjectLabelSchema>

export const inspirationSchema = z.object({
  id: z.string().min(1),
  /** 一句话梗概：唯一必填 */
  title: z.string().min(1).max(200),
  outline: z.string().max(20000).default(''),
  shots: z.array(inspirationShotSchema).max(200).default([]),
  /** 标签与工程名称标签：后来加的，全部带 default 兼容旧盘 */
  tags: inspirationTagsSchema.default(emptyInspirationTags()),
  projectLabels: z.array(inspirationProjectLabelSchema).max(100).default([]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1)
})
export type Inspiration = z.infer<typeof inspirationSchema>

export const inspirationLibrarySchema = z.object({
  version: z.literal(1),
  items: z.array(inspirationSchema).max(500)
})
export type InspirationLibrary = z.infer<typeof inspirationLibrarySchema>

export function emptyLibrary(): InspirationLibrary {
  return { version: 1, items: [] }
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
}

export function newShot(): InspirationShot {
  return { id: uid(), visual: '', vo: '', estSec: null, note: '' }
}

export function newInspiration(title: string): Inspiration {
  const now = new Date().toISOString()
  return {
    id: uid(),
    title: title.trim().slice(0, 200) || '未命名灵感',
    outline: '',
    shots: [],
    tags: emptyInspirationTags(),
    projectLabels: [],
    createdAt: now,
    updatedAt: now
  }
}

/**
 * 读盘兜底：整份坏掉回空库；单条坏掉只丢那一条，不牵连其余条目。
 * 文件由用户或旧版本写坏时不许把 app 带进沟里（与 settings.ts 同条铁律）。
 * 旧条目没有 tags，zod 的 default 可能是共享引用，这里显式 clone 一份，避免后续编辑串到别的条目。
 */
export function parseInspirationLibrary(raw: unknown): InspirationLibrary {
  if (typeof raw !== 'object' || raw === null) return emptyLibrary()
  const items = (raw as { items?: unknown }).items
  if (!Array.isArray(items)) return emptyLibrary()
  const kept: Inspiration[] = []
  for (const it of items) {
    const parsed = inspirationSchema.safeParse(it)
    if (!parsed.success) continue
    const item: Inspiration = { ...parsed.data, tags: { ...parsed.data.tags } }
    // 旧版单值「关联工程」不再作为关联用，但别把用户记过的工程名弄丢：转成一条纯展示标签。
    // id 必须确定（按 createdAt 派生），否则每次读盘都换一个，删除时服务端对不上号。
    const legacy = it as { projectName?: unknown; createdAt?: unknown }
    if (
      typeof legacy.projectName === 'string' &&
      legacy.projectName.trim() &&
      !item.projectLabels.length
    ) {
      const stamp = typeof legacy.createdAt === 'string' ? legacy.createdAt : '0'
      item.projectLabels = [
        {
          id: `legacy-${stamp}`,
          name: legacy.projectName.trim().slice(0, 200),
          createdAt: stamp === '0' ? new Date().toISOString() : stamp
        }
      ]
    }
    kept.push(item)
  }
  return { version: 1, items: kept }
}

/** 清单副标题：如实说这条写到了哪一层，不编状态 */
export function inspirationSummary(item: Inspiration): string {
  const shots = item.shots.filter(
    (s) => s.visual.trim() || s.vo.trim() || s.note.trim() || s.estSec !== null
  ).length
  if (shots > 0) return `分镜 ${shots} 镜${item.outline.trim() ? ' · 有大纲' : ''}`
  if (item.outline.trim()) return '仅大纲'
  return '一句话'
}

/** 给 AI 读的标签摘要：片型翻成中文，风格与画幅如实给 slug / 尺寸 */
export function inspirationTagsText(item: Inspiration): string {
  const tags = item.tags ?? emptyInspirationTags()
  const bits: string[] = []
  if (tags.format) {
    const spec = FILM_FORMAT_LIST.find((f) => f.id === tags.format)
    bits.push(`片型 ${spec ? spec.label : tags.format}`)
  }
  if (tags.styleSlug) bits.push(`风格 ${tags.styleSlug}`)
  if (tags.size) bits.push(`画幅 ${tags.size}`)
  if (item.projectLabels.length) bits.push(`已建工程 ${item.projectLabels.length} 个`)
  return bits.join('｜')
}

/**
 * 唯一的出口：把整条灵感序列化成一段能直接进首页指令框的人话。
 * 文案要让 AI 明白这是草案而不是定稿——分镜的预估秒数不许被当成时间轴照抄。
 * 标签刻意不进来：参数只通过首页三个选择控件下发，别让 AI 在诉求文本里读到规格字样。
 */
export function inspirationToGoal(item: Inspiration): string {
  const lines: string[] = [`目标：${item.title.trim()}`]
  const outline = item.outline.trim()
  if (outline) lines.push('', '大纲：', outline)
  const shots = item.shots.filter(
    (s) => s.visual.trim() || s.vo.trim() || s.note.trim() || s.estSec !== null
  )
  if (shots.length) {
    lines.push('', '分镜草案（预估秒数只作节奏参考，按实际素材与配音调整）：')
    for (const [i, s] of shots.entries()) {
      const bits: string[] = []
      if (s.visual.trim()) bits.push(`画面 ${s.visual.trim()}`)
      if (s.vo.trim()) bits.push(`旁白或字幕 ${s.vo.trim()}`)
      if (s.estSec !== null) bits.push(`约 ${s.estSec} 秒`)
      if (s.note.trim()) bits.push(`备注 ${s.note.trim()}`)
      lines.push(`${String(i + 1).padStart(2, '0')}. ${bits.join('，')}`)
    }
  }
  lines.push('', '先按上面给一版制作计划，等我认可再动手。')
  return lines.join('\n')
}

// ===== 按条写入（UI 与内外部 AI 共用同一条通道） =====

/**
 * AI 写分镜时给的是「内容草案」：不带 id，主进程按新顺序重建镜号与 id。
 * 所以传 shots 就是整体替换这条的分镜表，重排 / 增删镜头都靠它。
 */
export const inspirationShotDraftSchema = z.object({
  visual: z.string().max(2000).default(''),
  vo: z.string().max(2000).default(''),
  estSec: z.number().min(0).max(3600).nullable().default(null),
  note: z.string().max(2000).default('')
})
export type InspirationShotDraft = z.infer<typeof inspirationShotDraftSchema>

/** AI 新建一条时只给内容，id / 时间戳 / 默认标签一律由服务端造，不许客户端伪造 */
export const inspirationAddDraftSchema = z.object({
  title: z.string().min(1).max(200).describe('一句话梗概，唯一必填'),
  outline: z.string().max(20000).default('').describe('大纲全文；可以不写'),
  shots: z
    .array(inspirationShotDraftSchema)
    .max(200)
    .default([])
    .describe(
      '简版分镜表，默认一起写（用户明说只记一句话时才留空）：3-8 镜，每镜给画面 visual、旁白或字幕 vo，' +
        '预估秒 estSec（可空）、备注 note'
    )
})

/**
 * 写操作一律按条目，不收整份清单：灵感库弹窗与 AI 可能同时在改，
 * 整份替换会让任意一边保存时把对方刚写的内容抹掉。
 * create / update / delete 给弹窗，add / patch（只带要改的字段）给 AI；
 * addProjectLabel / removeProjectLabel 是追加式写，建工程回写与删标签都走它们，
 * 免得为了加一个名字把整条灵感（AI 可能刚改过）整份替换掉。
 */
export const inspirationWriteSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), item: inspirationSchema }),
  z.object({ action: z.literal('add'), draft: inspirationAddDraftSchema }),
  z.object({ action: z.literal('update'), item: inspirationSchema }),
  z.object({
    action: z.literal('patch'),
    id: z.string().min(1),
    patch: z.object({
      title: z.string().min(1).max(200).optional(),
      outline: z.string().max(20000).optional(),
      shots: z.array(inspirationShotDraftSchema).max(200).optional(),
      tags: inspirationTagsPatchSchema.optional()
    })
  }),
  z.object({ action: z.literal('delete'), id: z.string().min(1) }),
  z.object({
    action: z.literal('addProjectLabel'),
    id: z.string().min(1),
    name: z.string().min(1).max(200)
  }),
  z.object({
    action: z.literal('removeProjectLabel'),
    id: z.string().min(1),
    labelId: z.string().min(1)
  })
])
export type InspirationWrite = z.infer<typeof inspirationWriteSchema>

export const inspirationItemResultSchema = z.object({
  item: inspirationSchema.nullable()
})

/** 当前灵感槽：外部 AI 靠它知道用户此刻在弹窗里看哪一条（主进程内存态，不落盘） */
export const inspirationCurrentInputSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().max(200).default('')
})
export const inspirationCurrentResultSchema = z.object({
  current: z
    .object({
      id: z.string().min(1),
      title: z.string(),
      capturedAt: z.number().int(),
      ageMs: z.number().int().min(0)
    })
    .nullable(),
  item: inspirationSchema.nullable()
})
export type InspirationCurrentResult = z.infer<typeof inspirationCurrentResultSchema>

/**
 * 应用一次按条写。找不到目标时抛错让调用方重读，绝不静默新建或吞掉。
 * createdAt 只认库里那份，updatedAt 由服务端刷新，不接受客户端伪造。
 */
export function applyInspirationWrite(
  lib: InspirationLibrary,
  write: InspirationWrite
): InspirationLibrary {
  const now = new Date().toISOString()
  switch (write.action) {
    case 'create':
      if (lib.items.some((i) => i.id === write.item.id))
        throw new Error('这条灵感已存在，别重复新建')
      return { version: 1, items: [write.item, ...lib.items] }
    case 'add': {
      const base = newInspiration(write.draft.title)
      const item: Inspiration = {
        ...base,
        outline: write.draft.outline,
        shots: write.draft.shots.map((s) => ({ ...newShot(), ...s }))
      }
      if (lib.items.some((i) => i.id === item.id)) throw new Error('新建灵感撞了 id，请重试一次')
      return { version: 1, items: [item, ...lib.items] }
    }
    case 'update': {
      if (!lib.items.some((i) => i.id === write.item.id))
        throw new Error('找不到这条灵感，可能刚被别处删掉，请重读灵感库')
      return {
        version: 1,
        items: lib.items.map((i) =>
          i.id === write.item.id ? { ...write.item, createdAt: i.createdAt, updatedAt: now } : i
        )
      }
    }
    case 'patch': {
      const cur = lib.items.find((i) => i.id === write.id)
      if (!cur) throw new Error(`找不到灵感 ${write.id}，先用 list_inspirations 重读`)
      const p = write.patch
      if (
        p.title === undefined &&
        p.outline === undefined &&
        p.shots === undefined &&
        p.tags === undefined
      )
        throw new Error('一个字段都没给：至少传 title / outline / shots / tags 之一')
      const shots = p.shots === undefined ? cur.shots : p.shots.map((s) => ({ ...newShot(), ...s }))
      return {
        version: 1,
        items: lib.items.map((i) =>
          i.id === write.id
            ? {
                ...i,
                ...(p.title !== undefined ? { title: p.title } : {}),
                ...(p.outline !== undefined ? { outline: p.outline } : {}),
                ...(p.shots !== undefined ? { shots } : {}),
                ...(p.tags !== undefined
                  ? { tags: { ...(i.tags ?? emptyInspirationTags()), ...p.tags } }
                  : {}),
                updatedAt: now
              }
            : i
        )
      }
    }
    case 'delete':
      // 内外部 AI 都按 id 删：静默成功会让模型以为删掉了其实不存在的条目
      if (!lib.items.some((i) => i.id === write.id))
        throw new Error(`找不到灵感 ${write.id}，可能刚被别处删掉，请重读灵感库`)
      return { version: 1, items: lib.items.filter((i) => i.id !== write.id) }
    case 'addProjectLabel': {
      const name = write.name.trim()
      if (!name) throw new Error('工程名不能是空白')
      if (!lib.items.some((i) => i.id === write.id))
        throw new Error(`找不到灵感 ${write.id}，可能刚被别处删掉，请重读灵感库`)
      return {
        version: 1,
        items: lib.items.map((i) =>
          i.id === write.id
            ? {
                ...i,
                projectLabels: [
                  ...(i.projectLabels ?? []),
                  { id: uid(), name: name.slice(0, 200), createdAt: now }
                ].slice(-100),
                updatedAt: now
              }
            : i
        )
      }
    }
    case 'removeProjectLabel': {
      const cur = lib.items.find((i) => i.id === write.id)
      if (!cur) throw new Error(`找不到灵感 ${write.id}，可能刚被别处删掉，请重读灵感库`)
      if (!(cur.projectLabels ?? []).some((l) => l.id === write.labelId))
        throw new Error('找不到这个工程标签，请重新打开灵感库再删')
      return {
        version: 1,
        items: lib.items.map((i) =>
          i.id === write.id
            ? {
                ...i,
                projectLabels: i.projectLabels.filter((l) => l.id !== write.labelId),
                updatedAt: now
              }
            : i
        )
      }
    }
  }
}

// ===== 给 AI 读的文本（内外部 AI 共用一份口径，别两边各拼一套） =====

export function formatInspirationList(items: Inspiration[]): string {
  if (!items.length) return '灵感库还是空的。请让用户在首页「灵感库」里先记一句话，再来谈怎么细化。'
  const lines = [
    `灵感库共 ${items.length} 条。要改某一条，先用 read_inspiration 按 id 读全文：`,
    ''
  ]
  for (const [i, item] of items.entries()) {
    const tags = inspirationTagsText(item)
    lines.push(
      `${String(i + 1).padStart(2, '0')}. id=${item.id}｜${item.title}｜${inspirationSummary(item)}${
        tags ? `｜${tags}` : ''
      }`
    )
  }
  return lines.join('\n')
}

export function formatInspirationItem(item: Inspiration): string {
  const lines = [`id: ${item.id}`, `一句话: ${item.title}`, '']
  lines.push(`标签: ${inspirationTagsText(item) || '（还没定）'}`)
  lines.push(
    `用这条建过的工程: ${item.projectLabels.length ? item.projectLabels.map((p) => p.name).join('、') : '（还没有）'}`,
    ''
  )
  lines.push('大纲:', item.outline.trim() || '（还没写）', '')
  const shots = item.shots.filter(
    (s) => s.visual.trim() || s.vo.trim() || s.note.trim() || s.estSec !== null
  )
  lines.push(`分镜表（${shots.length} 镜）:`)
  if (!shots.length) lines.push('（还没列）')
  for (const [i, s] of shots.entries()) {
    const bits: string[] = []
    if (s.visual.trim()) bits.push(`画面 ${s.visual.trim()}`)
    if (s.vo.trim()) bits.push(`旁白 ${s.vo.trim()}`)
    if (s.estSec !== null) bits.push(`约 ${s.estSec} 秒（预估）`)
    if (s.note.trim()) bits.push(`备注 ${s.note.trim()}`)
    lines.push(`${String(i + 1).padStart(2, '0')}. ${bits.join('，')}`)
  }
  lines.push(
    '',
    '要改这条用 update_inspiration：只传要改的字段，不传的字段保持原样。',
    '传 shots 就是整体替换分镜表，按你给的顺序重排；预估秒数只是节奏参考，不是精确时间轴。',
    'tags 可改片型 format / 风格 styleSlug / 画幅 size（传 null 清掉某一项）。',
    '工程名称标签由「带入指令框后真建了工程」自动追加，纯展示，AI 不用改也不该改。',
    '要新建一条用 create_inspiration，删一条用 delete_inspiration。'
  )
  return lines.join('\n')
}
