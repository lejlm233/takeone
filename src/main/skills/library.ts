/**
 * lemo-opuscar 风格库的磁盘侧：只读。
 *
 * 2026-11-05 起分两条根，别混：
 * 1. **文本根内置**：海量风格卡的 style.json + STYLE.md（MIT 文档）+ 本项目写的 FLASH.md
 *    （实现手册，内部 AI 照它出片）随包放在 `resources/lemo-styles/`，catalog 与风格文本永远从这里读，换机零设置即可用；
 * 2. **海报随包内置（2026-11-07 起，2026-11-17 转 WebP）**：99 张 960×540 WebP
 *    （CC BY 4.0，署名见 `resources/lemo-styles/ATTRIBUTION.md` 与设置「关于」页）平铺在
 *    `resources/lemo-styles/posters/<slug>.webp`，打包后也有卡面。
 *    2026-11-21 起海报根**只认这一处**：别的用户的机器上没有 lemo 库，扫了也没用；
 *    更麻烦的是本机旧库（66 张）会盖过随包新图（99 张），让 33 张卡退化成纯文字。
 *
 * 为什么只读：库是 git 托管的共享资产（`setup.sh` 会 reset --hard 同步上游），
 * 我们往里写任何东西都会在下次 `setup.sh` 时被冲掉，还会污染用户的 git 状态。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  groupByCategory,
  styleEntryFromJson,
  type SkillLibraryStatus,
  type StyleCategory,
  type StyleEntry
} from '../../shared/skill-catalog.ts'

/** 内置文本根相对 appPath 的位置（dev = 仓库根，打包 = app.asar） */
const BUILTIN_STYLES_REL = ['resources', 'lemo-styles'] as const

export function builtinStylesRoot(appPath: string): string {
  return join(appPath, ...BUILTIN_STYLES_REL)
}

/** 内置海报根（平铺 <slug>.webp），2026-11-07 起随包分发 */
export function bundledPostersRoot(appPath: string): string {
  return join(builtinStylesRoot(appPath), 'posters')
}

/** 内置根的判定：自带 BUILTIN.json 清单 + styles/ 目录，不伪装成上游完整库 */
export function isBuiltinStylesRoot(root: string): boolean {
  return existsSync(join(root, 'BUILTIN.json')) && existsSync(join(root, 'styles'))
}

/** 外部完整库的形态判定（status() 用）：与 lemo setup.sh 的 is_lib() 同款 */
export function isLibrary(root: string): boolean {
  return existsSync(join(root, 'AGENTS.md')) && existsSync(join(root, 'core', 'render'))
}

export function defaultLibraryRoot(): string {
  return join(homedir(), 'lemo-opuscar')
}

/**
 * 外部库定位（保留：技能定位单测用；海报不再走这里）。
 * 优先级：显式 override → 环境变量 LEMO_OPUSCAR_HOME → ~/lemo-opuscar。
 */
export function resolveLibraryRoot(override?: string): string {
  const explicit = override?.trim()
  if (explicit) return explicit
  const env = process.env.LEMO_OPUSCAR_HOME?.trim()
  if (env) return env
  return defaultLibraryRoot()
}

/**
 * 海报根：永远返回随包内置的 posters 目录，不扫本机外部库。
 *
 * 2026-11-21 前这里会让「本机完整 lemo 库」盖过随包海报，理由是它的图可能更新；
 * 真机上恰好相反——别的 AI 工具装的老库只有 66 张，盖住随包 99 张后，
 * 33 张风格卡退化成纯文字（其中 6 张还在默认精选里）。别的用户根本没有这些库，
 * 扫描对他们毫无意义。海报是随包资产，就该只有一个来源。
 */
export function resolvePosterRoot(appPath: string): string {
  return bundledPostersRoot(appPath)
}

/** 缺库时给用户照抄的命令：内置之后已不再需要，只留着给外部库的诊断口径 */
export function setupCommandFor(skillDir?: string): string {
  return skillDir
    ? `sh "${join(skillDir, 'scripts', 'setup.sh')}"`
    : 'sh <lemo-opuscar skill>/scripts/setup.sh'
}

/**
 * 风格海报的落位：随包根里平铺的 `<slug>.*`。扩展名按 WebP 优先，再兼容 jpg/png
 * （测试会注入假海报根，别把格式写死）。
 */
export function posterPath(root: string, slug: string): string | null {
  for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
    for (const file of [
      join(root, 'styles', slug, `poster.${ext}`),
      join(root, `${slug}.${ext}`)
    ]) {
      if (existsSync(file) && statSync(file).isFile()) return file
    }
  }
  return null
}

/** 精选集：CORE.json 里的 slug 名单；文件缺失/读坏就当没有精选，全量仍可用 */
function coreStyleSlugs(root: string): Set<string> {
  try {
    const raw = JSON.parse(readFileSync(join(root, 'CORE.json'), 'utf8')) as { slugs?: unknown }
    return new Set(
      Array.isArray(raw.slugs)
        ? raw.slugs.filter((s): s is string => typeof s === 'string')
        : []
    )
  } catch {
    return new Set()
  }
}

/**
 * 列风格。任何单个风格读坏（JSON 语法错、字段缺失）都跳过，
 * 不让一个坏文件把整张风格表打空——用户要的是"少一个"不是"全没了"。
 */
export function listStyles(root: string, posterRoot: string | null = null): StyleEntry[] {
  const stylesDir = join(root, 'styles')
  if (!existsSync(stylesDir)) return []
  const slugs = readdirSync(stylesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
  const coreSlugs = coreStyleSlugs(root)
  const out: StyleEntry[] = []
  for (const slug of slugs) {
    // my-style 是自建风格的模板（上游 _template），不是可选风格：不进 catalog/UI，
    // 否则它没有卡面，风格列表里就是一个空卡条目（INDEX.md 同口径）。磁盘保留它当克隆模板。
    if (slug === 'my-style') continue
    const dir = join(stylesDir, slug)
    const jsonPath = join(dir, 'style.json')
    if (!existsSync(jsonPath)) continue
    try {
      // 卡面有没有图，看的是**海报根**（生产恒为随包根），别在文本根里找图
      const hasPoster = posterRoot ? posterPath(posterRoot, slug) !== null : false
      const entry = styleEntryFromJson(
        JSON.parse(readFileSync(jsonPath, 'utf8')),
        hasPoster,
        coreSlugs.has(slug)
      )
      if (entry) out.push(entry)
    } catch {
      // 单个坏文件跳过
    }
  }
  return out
}

export function status(root: string): SkillLibraryStatus {
  const builtin = isBuiltinStylesRoot(root)
  const ready = builtin || isLibrary(root)
  return {
    ready,
    root,
    styleCount: ready ? listStyles(root).length : 0,
    // 内置根不需要装库；字段留着只为不破契约，首页也已不摆「装库命令」那块
    setupCommand: builtin ? '' : setupCommandFor()
  }
}

export function categories(root: string, posterRoot: string | null = null): StyleCategory[] {
  return groupByCategory(listStyles(root, posterRoot))
}

/**
 * slug 白名单：只允许库里真实的目录名形态。
 * 这是路径围栏——agent 能通过工具传 slug，不能让它拼出 `../../` 去读任意文件。
 */
export function isSafeSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)
}

/**
 * 读风格原文（STYLE.md）：给人与外部 AI 看的气质宪法，必须原文给，不做摘要——摘要会丢不变量。
 * 内部 AI 写片不走这条：它经 read_ref 读同目录的 FLASH.md（实现手册，v2 起是实现权威）。
 */
export function readStyleDoc(root: string, slug: string): string | null {
  if (!isSafeSlug(slug)) return null
  const file = join(root, 'styles', slug, 'STYLE.md')
  if (!existsSync(file) || !statSync(file).isFile()) return null
  return readFileSync(file, 'utf8')
}

/**
 * 风格海报路径（首页卡面用，走海报根）。同样吃 slug 围栏：
 * 该风格没有图就返回 null 让路由回 404，由前端降级成纯文字卡。
 */
export function posterFile(root: string, slug: string): string | null {
  if (!isSafeSlug(slug)) return null
  return posterPath(root, slug)
}

/** 片长预告：库里记的是官方样片的帧秒，用来给用户"这条大概多长"的参照 */
export function styleSample(root: string, slug: string): { frameSec: number; dur: number } | null {
  if (!isSafeSlug(slug)) return null
  const file = join(root, 'styles', slug, 'style.json')
  if (!existsSync(file)) return null
  try {
    const entry = styleEntryFromJson(JSON.parse(readFileSync(file, 'utf8')))
    return entry ? { frameSec: entry.frameSec, dur: entry.dur } : null
  } catch {
    return null
  }
}
