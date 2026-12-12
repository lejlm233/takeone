/**
 * 灵感标签里「风格」的白名单：内置风格库是唯一真源。
 *
 * 为什么要这道闸：风格 slug 是个自由字符串，内部 AI 很容易照着气质自己编一个
 * （比如 `moody-night`），听起来对、库里没有——带到首页就是风格卡跳不过去、
 * 建工程时引用失效，用户只看到「标签没生效」。这里做两件事：
 * 1. 每轮系统提示带一份「只能从这些 slug 里选」的清单（见 styleChoicesNote）；
 * 2. 任何写入（内部工具 / MCP / 弹窗）都过一遍校验，编错的直接挡回并回一份候选，
 *    让 AI 当轮就能改对，而不是把错值落进盘里等人发现。
 *
 * 风格库是只读资产（红线见 skills/library.ts 头注），这里只读不写；目录读不到时
 * 一律放行——宁可少一道校验，也不要让一个坏目录把所有带标签的写入全拒掉。
 */
import { builtinStylesRoot, listStyles } from '../skills/library.ts'

export interface StyleChoice {
  slug: string
  cn: string
  categoryCn: string
  core: boolean
}

/** 按根缓存：100 个 style.json 每轮都重读没必要，库随包分发、进程内不会变 */
const cache = new Map<string, StyleChoice[]>()

/** 可选风格清单；appPath 缺失（测试桩）或目录不存在时给空表，调用方据此跳过校验 */
export function styleChoices(appPath: string | undefined): StyleChoice[] {
  if (!appPath) return []
  const root = builtinStylesRoot(appPath)
  const hit = cache.get(root)
  if (hit) return hit
  let list: StyleChoice[]
  try {
    list = listStyles(root).map((s) => ({
      slug: s.slug,
      cn: s.cn,
      categoryCn: s.categoryCn,
      core: s.core
    }))
  } catch {
    list = []
  }
  cache.set(root, list)
  return list
}

/** 给 AI 看的清单：按分类分行，`slug（中文名）` 连着写，省得它自己去翻图鉴 */
export function styleChoicesNote(choices: StyleChoice[]): string {
  if (!choices.length) return ''
  const byCategory = new Map<string, string[]>()
  for (const c of choices) {
    const line = `${c.slug}（${c.cn}）`
    const arr = byCategory.get(c.categoryCn)
    if (arr) arr.push(line)
    else byCategory.set(c.categoryCn, [line])
  }
  const body = [...byCategory.entries()]
    .map(([cat, items]) => `- ${cat}：${items.join(' / ')}`)
    .join('\n')
  const core = choices.filter((c) => c.core)
  const coreLine = core.length
    ? `优先从这 ${core.length} 张默认精选里挑：${core.map((c) => `${c.slug}（${c.cn}）`).join(' / ')}。\n`
    : ''
  return (
    '【可选的画面风格】tags.styleSlug 只能取下面这些**库里真实存在**的 slug，' +
    '一个字都不能自己编（写成气质描述或英文谚语都会被拒）。挑语义最接近的那一个；' +
    '拿不准或用户没提风格，就传 null 留空，别硬凑。\n' +
    coreLine +
    body
  )
}

/** 把一个 slug 切成词：`art-deco` → ['art','deco'] */
function slugTokens(slug: string): string[] {
  return slug
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * 近似匹配按「共有词」打分：`dawn-city-documentary` 能命中 `city-symphony`。
 * 一个共有词都没有就返回空表，让调用方改口说「库里现有的比如」——
 * 早先这里回落到清单前五个，等于按字母表瞎报，AI 照着挑就挑了个完全不对的风格。
 */
function suggestSlugs(choices: StyleChoice[], slug: string): StyleChoice[] {
  const needle = slug.toLowerCase()
  const want = slugTokens(needle)
  return choices
    .map((c) => {
      let score = slugTokens(c.slug).filter((t) => want.includes(t)).length
      if (!score && (c.slug.includes(needle) || needle.includes(c.slug))) score = 1
      if (!score && c.cn && slug.includes(c.cn)) score = 1
      return { c, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.c)
}

/**
 * 校验一个 slug。返回 null = 通过；返回字符串 = 给调用方直接回给 AI/用户的错误说明。
 * 空表（库读不到）与 null（没选风格）都放行。
 */
export function styleSlugProblem(
  choices: StyleChoice[],
  slug: string | null | undefined
): string | null {
  if (!slug || !choices.length) return null
  if (choices.some((c) => c.slug === slug)) return null
  const near = suggestSlugs(choices, slug)
  /* 真找到近似的才说「最接近」，否则老实说「库里现有的」——把字母表前五个当近似是在骗 AI */
  const pool = near.length ? near : choices.slice(0, 5)
  const hint = pool.map((c) => `${c.slug}（${c.cn}）`).join(' / ')
  return (
    `风格库里没有「${slug}」这个 slug，不要自己编。` +
    `${near.length ? '最接近的是' : '库里现有的比如'}：${hint}。请从中挑一个重传；不想指定风格就传 null。`
  )
}
