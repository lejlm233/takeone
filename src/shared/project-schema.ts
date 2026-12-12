/**
 * 工程契约单源：project.json schema + @media 引用 + 光标插入 + 重名编号。
 * 本文件必须保持 node-free（不 import node:path/fs）：renderer 与 node:test 都直接吃它，
 * 路径拼接归主进程侧。跨文件导入带 .ts 扩展（node:test 直跑口径）。
 *
 * 2026-11-04：doc（分镜/时间轴/调色）整层随 Remotion 管线一起删除。
 * 画面状态从此不落 project.json——它活在技能工程源码里（studio.dir），
 * 本文件只存「这支片是什么」的元数据与交付物索引，否则就是第二份真相。
 */
import { z } from 'zod'
import { filmFormatSchema, type FilmFormatId } from './film-format.ts'

export const PROJECT_FILE_NAME = 'project.json'
export const PROJECT_SUBDIRS = ['media', 'audio'] as const

/** 单版本：不再有 v1 兼容分支（未发布，不做向后兼容） */
export const PROJECT_VERSION_CURRENT = 2

/** 画幅与交付尺寸都写成「宽x高」：deliverable.resolution 也用这一形状，故定义前置 */
export const PROJECT_SIZE_RE = /^\d{2,4}x\d{2,4}$/

/** 风格是引用不是副本：库里改了就跟着变；要固化就另存自有风格 */
export const styleRefSchema = z.union([
  z.object({ slug: z.string().min(1) }),
  z.object({ ownStyleDir: z.string().min(1) })
])
export type StyleRef = z.infer<typeof styleRefSchema>

/** 技能工程根（相对工程目录）：技能在这下面长自己的文件，takeone 不解析它 */
export const studioSchema = z.object({
  engine: z.literal('motion-showreel'),
  dir: z.string().min(1)
})
export type Studio = z.infer<typeof studioSchema>

/** 交付物索引：UI 直接读，不去翻技能目录 */
export const deliverableSchema = z.object({
  mp4: z.string().min(1),
  poster: z.string().optional(),
  srt: z.string().optional(),
  credits: z.string().optional(),
  /**
   * 成片实际像素尺寸（含输出倍率，如 3840x2160）。独立于 project.json.size：
   * size 是锁死的逻辑画幅，resolution 只是这次导出光栅化得更密。独立复核靠它给
   * inspect --expect-size，否则 4K 成片会被按 1080p 误判；老成片没有这个字段时回落到画幅。
   */
  resolution: z.string().regex(PROJECT_SIZE_RE).optional()
})
export type Deliverable = z.infer<typeof deliverableSchema>

/** 出片画幅的两种标准档：竖屏 9:16 与横屏 16:9（1080p 档） */
export const SIZE_PORTRAIT = '1080x1920'
export const SIZE_LANDSCAPE = '1920x1080'

/**
 * 常用画幅预设：**唯一真源**（新建工程 UI、HTTP/MCP 参数校验、交接包文案、监视器标签都取这里）。
 * 全部短边 = 1080，于是画面源码里的 `U = min(W,H)/1080` 恒等于 1：换画幅只改 W/H 的相对布局，
 * 不会连字号与线宽一起缩放——这既是 P0「film 必须等于 --size」之后的另一条稳定性口径，
 * 也让 AI 换比例时只需重排版、不必重算整套坐标。
 * 前两档是片型缺省（feed/vlog 竖屏，其余横屏），顺序即 UI 展示顺序。
 */
export interface FilmSizePreset {
  size: string
  ratio: string
  label: string
  hint: string
  portrait: boolean
}
export const FILM_SIZE_PRESETS: readonly FilmSizePreset[] = [
  {
    size: SIZE_LANDSCAPE,
    ratio: '16:9',
    label: '横屏 16:9',
    hint: '主流长视频 · B 站 / YouTube',
    portrait: false
  },
  {
    size: SIZE_PORTRAIT,
    ratio: '9:16',
    label: '竖屏 9:16',
    hint: '短视频 · 抖音 / 小红书',
    portrait: true
  },
  {
    size: '1080x1080',
    ratio: '1:1',
    label: '方形 1:1',
    hint: '信息流方图 · 朋友圈',
    portrait: false
  },
  {
    size: '1080x1350',
    ratio: '4:5',
    label: '竖版 4:5',
    hint: '社交图文 · Instagram / 小红书',
    portrait: true
  },
  {
    size: '1440x1080',
    ratio: '4:3',
    label: '横屏 4:3',
    hint: '课件 / 演示 / 访谈',
    portrait: false
  },
  {
    size: '2520x1080',
    ratio: '21:9',
    label: '宽银幕 21:9',
    hint: '电影感横幅 · 片头',
    portrait: false
  }
]
export const PROJECT_FILM_SIZES: readonly string[] = FILM_SIZE_PRESETS.map((p) => p.size)

/**
 * 出片分辨率倍率：与画幅**正交**。逻辑舞台永远是预设里的 1080 短边（U = 1，版式坐标系不变），
 * scale 只决定每帧光栅化密度与 mp4 的像素数——换清晰度不用复制工程、不用 AI 重排版。
 * 只给 1 / 2（2 = 2160 短边，16:9 即 3840×2160 UHD）：1.5 会把 4:5 档的短边
 * 1350×1.5 算成 2025 这种奇数边，yuv420p 编不了；更高倍率留到确有需求再开。
 */
export const OUTPUT_SCALES = [1, 2] as const
export type OutputScale = (typeof OUTPUT_SCALES)[number]
export const outputScaleSchema = z.union([z.literal(1), z.literal(2)])
export function isOutputScale(value: number): value is OutputScale {
  return (OUTPUT_SCALES as readonly number[]).includes(value)
}
/** 逻辑画幅 → 实际交付尺寸：1920x1080 × 2 = 3840x2160；坏值原样退回，交给上层围栏点名 */
export function outputSizeOf(size: string, scale: OutputScale = 1): string {
  const [w, h] = size.split('x').map(Number)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return size
  return `${w * scale}x${h * scale}`
}

/** 建工程 / 换画幅只认预设：非标尺寸会让预览 film、build --size 与 AI 的版式口径分家 */
export function isFilmSize(value: string): boolean {
  return PROJECT_FILM_SIZES.includes(value)
}

export function filmSizePresetOf(size: string): FilmSizePreset | null {
  return FILM_SIZE_PRESETS.find((p) => p.size === size) ?? null
}

/** 人话标签：交接包、账本、监视器共用，不在各渲染处手写「9:16 / 16:9」 */
export function filmSizeLabel(size: string): string {
  const p = filmSizePresetOf(size)
  return p ? `${p.label}（${p.size}）` : `自定义画幅（${size}）`
}

/** 复制工程时落在新工程根的交接包：新会话接手的唯一依据（旧会话不迁移） */
export const HANDOFF_FILE_NAME = 'HANDOFF.md'

/**
 * 画幅锁定：工程建好后 size 没有自由改的入口（原 /projects/size 已删）。
 * 想换横竖屏只能复制出一个新工程——新工程在这里写死目标 size，
 * 再由 AI 按新画幅重排版画面源码；旧工程一个字节都不动。
 */
export const duplicateProjectBodySchema = z.object({
  name: z.string().max(80).optional(),
  size: z.string().refine(isFilmSize, `画幅只能是 ${PROJECT_FILM_SIZES.join(' 或 ')}`),
  sourceDir: z.string().min(1).max(1000).optional()
})
export type DuplicateProjectBody = z.infer<typeof duplicateProjectBodySchema>

/** 复制结果里直接带回交接包全文：外部 AI 换新会话也能自包含地接手 */
export const duplicateProjectResultSchema = z.object({
  ok: z.literal(true),
  dir: z.string().min(1),
  name: z.string().min(1),
  size: z.string().min(1),
  handoff: z.string().min(1),
  handoffPath: z.string().min(1)
})
export type DuplicateProjectResult = z.infer<typeof duplicateProjectResultSchema>

/**
 * 素材台账条目：`media/` 里每个文件「从哪来、是不是原样」的唯一凭据。
 *
 * 导入那一刻就把源绝对路径与内容指纹记下来。以前 `importMediaAt` 只做一次 copyFileSync，
 * 来源在复制瞬间就丢了——事后想改某张图，只能拿像素去几万张原片里做视觉匹配反查。
 * origin 会失效（源文件被移动、改名、删掉），所以再加 sha1 兜底：导入是原样复制、不做重编码，
 * 指纹与源文件字节一致，可以先按体积筛一遍再比对，精确找回。
 *
 * 手工复制/由 ffmpeg 切出来的文件没有 origin（补登时留 null），但指纹照算，
 * 至少还能靠它反查。
 */
export const assetLedgerEntrySchema = z.object({
  file: z.string().min(1),
  /** 导入时的源绝对路径；补登的手工文件为 null */
  origin: z.string().max(1000).nullable(),
  /** 内容指纹（sha1 前 16 位十六进制） */
  sha1: z.string().min(8),
  bytes: z.number().int().nonnegative(),
  importedAt: z.string().min(1),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSec: z.number().nonnegative().optional(),
  /** 人与 AI 补的语义备注：文件名说明不了「这是哪一场、拍的谁」，改素材全靠它 */
  note: z.string().max(500).optional()
})
export type AssetLedgerEntry = z.infer<typeof assetLedgerEntrySchema>

export const projectJsonSchema = z.object({
  version: z.literal(PROJECT_VERSION_CURRENT),
  name: z.string().min(1),
  createdAt: z.string().min(1),
  /** 建工程时必填——「这支片是什么」不允许悬空 */
  format: filmFormatSchema,
  /**
   * 出片画幅，如 '1080x1920' / '1920x1080' / '1080x1080'。缺席 = 跟片型走（feed/vlog 竖屏，其余横屏）。
   * 画幅锁定：**建工程时一次选定**（用户在首页选，或外部 AI 传 create_project 的 size），
   * 建好后没有改它的入口；换画幅只能复制工程（duplicate）写入目标 size，旧工程零写入。
   * 显式值优先于片型推导，所以横做的片也能复制成竖屏而不被 format 拉回去。
   * 只管出片规格与预览舞台的形状，不碰画面源码——排版归技能工程，换画幅必须由 AI 重排。
   */
  size: z.string().regex(PROJECT_SIZE_RE, '画幅写成 宽x高（如 1080x1920）').optional(),
  style: styleRefSchema.optional(),
  studio: studioSchema.optional(),
  deliverable: deliverableSchema.optional(),
  /**
   * 封面（视频封面功能）：**和成片并列的第二份交付物**，由 `studio/cover.html` 渲染出来。
   *
   * 为什么不塞进 deliverable：那里 `mp4` 是必填（一次交付以成片为准），而封面完全可以
   * 先于成片存在——用户常常先把封面做出来看感觉，再决定整片怎么剪。所以封面单独一个字段，
   * 两者互不覆盖：出片不会清掉封面，出封面也不会碰 deliverable。
   *
   * 语义边界：这不是 poster（poster 是验收拼图 / 抽帧），也不是缩略图缓存。
   * 相对工程目录，斜杠分隔；读的时候一律过 isWithinProject，防穿越。
   */
  cover: z.string().min(1).optional(),
  /**
   * 素材台账。可选字段：旧工程没有它，读的时候按空数组处理，不做迁移——
   * 台账是「知道多少记多少」的增量信息，缺了只影响反查效率，不影响出片。
   */
  assets: z.array(assetLedgerEntrySchema).optional()
})
export type ProjectJson = z.infer<typeof projectJsonSchema>

/** 片型缺省画幅：feed/vlog 是竖屏内容，其余横屏（与 skills/project.ts 的片型推导同一口径） */
export function defaultSizeForFormat(format: FilmFormatId): string {
  return format === 'feed' || format === 'vlog' ? SIZE_PORTRAIT : SIZE_LANDSCAPE
}

/** 工程生效的出片画幅：用户显式选过的优先，否则按片型 */
export function effectiveSize(meta: { format: FilmFormatId; size?: string }): string {
  const s = meta.size?.trim()
  return s && PROJECT_SIZE_RE.test(s) ? s : defaultSizeForFormat(meta.format)
}

export function isPortraitSize(size: string): boolean {
  const [w, h] = size.split('x').map(Number)
  return Number.isFinite(w) && Number.isFinite(h) ? h >= w : true
}

/**
 * 预览逻辑舞台 = 成片画幅，**不减半**。
 * `?film=W,H` 是 motion.js 的逻辑坐标系：画面代码拿它算 W/H/U 与所有绝对坐标锚点；
 * 出片时 stageSize() 读的是 build 的 --size（同一组 1920×1080）。两边只要差一个数，
 * 混用 U 的元素与 1080p 绝对坐标就会分家：实测 film=960,540 时机身被挤出框、编号气球消失。
 * 「预览不吃 1080p 算力」由导演视图的 contain 缩放天然解决——物理画布仍是监视器 viewport
 * 大小（layoutDirectorCanvas 只看 innerWidth/innerHeight），逻辑数字变大不增加绘制像素数。
 */
export function previewStageSize(size: string): { w: number; h: number } {
  const [w, h] = size.split('x').map(Number)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { w: 1080, h: 1920 }
  return { w: Math.round(w), h: Math.round(h) }
}

/**
 * 预览导演视图：物理画布铺满监视器，成片框按 contain 缩放居中，框外的世界留给导演视野，
 * 虚线成片框由 preview.js 画在画布上（与成片框像素级对齐）。
 * 逻辑坐标就是成片尺寸（motion.js 的 ?film= 分支），画面代码的 HUD 锚点因此与成片一致。
 * w/h 只是非导演视图与兜底路径的物理尺寸参考；导演视图下画布尺寸由 iframe viewport 决定。
 */
export const DIRECTOR_VIEW_K = 1.25

export function previewDirectorStage(stage: { w: number; h: number }): { w: number; h: number } {
  return { w: Math.round(stage.w * DIRECTOR_VIEW_K), h: Math.round(stage.h * DIRECTOR_VIEW_K) }
}

/** 坏 json 点名原因（UI 直接展示 issues 人话） */
export function parseProjectJson(
  raw: unknown
): { ok: true; project: ProjectJson } | { ok: false; errors: string[] } {
  const parsed = projectJsonSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || '(根)'}：${i.message}`)
    }
  }
  return { ok: true, project: parsed.data }
}

/** 新工程元数据：片型是必需参数，没有「先建了再说」这条路；size 缺席 = 由片型推导 */
export function newProjectJson(
  name: string,
  opts: { format: FilmFormatId; style?: StyleRef; size?: string; nowIso?: string }
): ProjectJson {
  const createdAt = opts.nowIso ?? new Date().toISOString()
  return {
    version: PROJECT_VERSION_CURRENT,
    name,
    createdAt,
    format: opts.format,
    ...(opts.size ? { size: opts.size } : {}),
    ...(opts.style ? { style: opts.style } : {})
  }
}

/** 工程目录名清洗：Windows/Linux 文件名禁字符与首尾点空格，坏字符换下划线 */
export function sanitizeProjectName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex -- 剥控制字符正是这个正则的存在理由
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim()
  return cleaned || '未命名工程'
}

/** AI 消费媒体就认这一个语法 */
export function mediaRefOf(fileName: string): string {
  return `@media/${fileName}`
}

export function parseMediaRef(token: string): string | null {
  return token.startsWith('@media/') && token.length > 7 ? token.slice(7) : null
}

/** 导入白名单：视频/音频/图片（工程素材的现实集合） */
const MEDIA_EXT_OK = new Set([
  'mp4',
  'mov',
  'mkv',
  'webm',
  'avi',
  'm4v',
  'mpg',
  'mpeg',
  'mp3',
  'wav',
  'm4a',
  'aac',
  'flac',
  'ogg',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp'
])

export function isSupportedMedia(fileName: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  return MEDIA_EXT_OK.has(ext)
}

/** 重名编号：a.mp4 → a (1).mp4 → a (2).mp4（与资源管理器口径一致，用户看得懂） */
export function uniqueMediaName(existing: string[], wanted: string): string {
  if (!existing.includes(wanted)) return wanted
  const dot = wanted.lastIndexOf('.')
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted
  const ext = dot > 0 ? wanted.slice(dot) : ''
  for (let i = 1; ; i++) {
    const candidate = `${stem} (${i})${ext}`
    if (!existing.includes(candidate)) return candidate
  }
}

/**
 * 文本注入的唯一入口：在选区处替换为 insert（光标落到插入文本末尾）。
 * 纯函数进单测——「点击只把文本注入光标处，零结构」这条验收靠它自证。
 */
export function insertAtCursor(
  text: string,
  selStart: number,
  selEnd: number,
  insert: string
): { text: string; caret: number } {
  const s = Math.max(0, Math.min(selStart, text.length))
  const e = Math.max(s, Math.min(selEnd, text.length))
  return { text: text.slice(0, s) + insert + text.slice(e), caret: s + insert.length }
}

/** ===== 以下为 HTTP 响应契约（renderer 侧 safeParse，坏契约点名） ===== */

export const mediaRecordSchema = z.object({
  file: z.string(),
  ref: z.string(),
  durationSec: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  hasAudio: z.boolean().optional(),
  error: z.string().optional(),
  /** 配音产物的人类可读台词（文件名对人没意义） */
  line: z.string().optional(),
  /** 配音来源（资源区标注「Edge｜晓晓」） */
  voice: z.object({ provider: z.string(), speaker: z.string().optional() }).optional()
})
export type MediaRecord = z.infer<typeof mediaRecordSchema>

/** 登记表条目：只描述路径现状，删除条目（UI 侧 forget）不动目录 */
export const projectEntrySchema = z.object({
  dir: z.string(),
  /** project.json 里的名字；非工程/读不到时回退目录名 */
  name: z.string(),
  /** 目录还在吗 */
  exists: z.boolean(),
  /** 目录里有合法 project.json 吗 */
  isProject: z.boolean(),
  /** 片型；非工程目录为 null */
  format: filmFormatSchema.nullable(),
  /** 创建时间（project.json 的 createdAt，ISO 串）；非工程/读不到为 null——列表展示用 */
  createdAt: z.string().nullable(),
  /**
   * 卡面指纹（2026-11-12）：`/projects/thumb` 给的图会被封面、成片、qa 拼图**原地覆盖**，
   * 而 `<img src>` 不变浏览器就不会重新取图——首页因此一直停在打开那一刻的卡面。
   * 这里拼一串「会影响选图的那几个文件的 mtime」，前端加进 `?v=` 才跟得上。
   * null = 一条能当卡面的文件都还没有（前端本来就会 404 走占位）。
   */
  thumb: z.string().nullable().default(null)
})
export type ProjectEntry = z.infer<typeof projectEntrySchema>

export const projectStatusSchema = z.object({
  current: z
    .object({
      dir: z.string(),
      name: z.string(),
      createdAt: z.string(),
      format: filmFormatSchema,
      /** 出片画幅：null = 跟片型走；显式值 = 用户在编辑器里选过 */
      size: z.string().nullable(),
      style: styleRefSchema.nullable(),
      studio: studioSchema.nullable(),
      deliverable: deliverableSchema.nullable()
    })
    .nullable(),
  projectsDir: z.string(),
  /** 工程路径登记表（settings.projectPaths 的现状投影，新→旧） */
  projects: z.array(projectEntrySchema),
  /**
   * 删除接口的部分成功提示：目录被系统占用（预览音频句柄滞留等）删不净时，
   * 工程已摘出列表、剩余壳由主进程延迟补删；UI 展示这条即可，不要当失败回滚。
   */
  deleteWarning: z.string().optional()
})
export type ProjectStatus = z.infer<typeof projectStatusSchema>
