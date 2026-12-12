/**
 * 风格卡契约测试：库是外部资产，字段随时可能缺（上游改 style.json / 用户自建风格没写 line_cn），
 * 所以这里锁的是「降级不失败」——少一行副标题可以，整张卡消失不行。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatCards,
  groupByCategory,
  skillCatalogSchema,
  styleEntryFromJson
} from '../src/shared/skill-catalog.ts'
import { FILM_FORMAT_LIST } from '../src/shared/film-format.ts'
import { isSafeSlug, posterFile } from '../src/main/skills/library.ts'
import { join } from 'node:path'

const IMPASTO = {
  slug: 'impasto',
  num: '04',
  en: 'Impasto Oil Painting',
  cn: '油画厚涂',
  category_en: 'Hand-drawn & Painting',
  category_cn: '手绘与绘画',
  film: 'The Colour of Rain',
  line: 'A red umbrella opens in a grey square.',
  line_cn: '灰色雨中广场，第一把红伞撑开。',
  uses: ['Music videos', 'Emotional ads'],
  frame_sec: 28.58,
  dur: 39.7
}

test('style.json 正常样本：snake_case 归一成 camelCase，并带精选标', () => {
  const e = styleEntryFromJson(IMPASTO, true, true)
  assert.ok(e)
  assert.equal(e.slug, 'impasto')
  assert.equal(e.cn, '油画厚涂')
  assert.equal(e.categoryCn, '手绘与绘画')
  assert.equal(e.frameSec, 28.58)
  assert.equal(e.uses.length, 2)
  assert.equal(e.hasPoster, true)
  assert.equal(e.core, true)
})

test('缺字段降级：少了 line_cn / uses / dur 仍然出卡，不返回 null', () => {
  const e = styleEntryFromJson({
    slug: 'x',
    en: 'X',
    cn: '叉',
    category_en: 'C',
    category_cn: '类'
  })
  assert.ok(e, '缺可选字段不该丢整张卡')
  assert.equal(e.lineCn, '')
  assert.deepEqual(e.uses, [])
  assert.equal(e.dur, 0)
  assert.equal(e.hasPoster, false)
})

test('缺必需字段才算废卡：没有 cn 就返回 null（不能让空标题过）', () => {
  assert.equal(
    styleEntryFromJson({ slug: 'x', en: 'X', category_en: 'C', category_cn: '类' }),
    null
  )
  assert.equal(styleEntryFromJson(null), null)
  assert.equal(styleEntryFromJson('不是对象'), null)
})

test('分组保持库里首次出现的顺序，分类内按 num 升序', () => {
  const a = styleEntryFromJson({
    ...IMPASTO,
    slug: 'a',
    num: '09',
    category_en: 'G1',
    category_cn: '组一'
  })
  const b = styleEntryFromJson({
    ...IMPASTO,
    slug: 'b',
    num: '02',
    category_en: 'G2',
    category_cn: '组二'
  })
  const c = styleEntryFromJson({
    ...IMPASTO,
    slug: 'c',
    num: '01',
    category_en: 'G1',
    category_cn: '组一'
  })
  const groups = groupByCategory([a!, b!, c!])
  assert.deepEqual(
    groups.map((g) => g.categoryEn),
    ['G1', 'G2'],
    '分类顺序按首次出现，不按字母排'
  )
  assert.deepEqual(
    groups[0]!.items.map((i) => i.slug),
    ['c', 'a'],
    '分类内按 num 升序（01 在 09 前）'
  )
})

test('slug 是路径围栏：挡掉穿越与大小写异常', () => {
  assert.equal(isSafeSlug('impasto'), true)
  assert.equal(isSafeSlug('art-deco'), true)
  assert.equal(isSafeSlug('../AGENTS'), false)
  assert.equal(isSafeSlug('a/b'), false)
  assert.equal(isSafeSlug('Impasto'), false)
  assert.equal(isSafeSlug(''), false)
  assert.equal(isSafeSlug('.'), false)
})

test('目录响应契约自检 + 用途选项单源来自 film-format（不再有第二套枚举）', () => {
  const parsed = skillCatalogSchema.parse({
    library: { ready: false, root: '/nowhere', styleCount: 0, setupCommand: 'sh setup.sh' },
    formats: formatCards(),
    categories: []
  })
  assert.equal(parsed.library.ready, false)
  assert.deepEqual(
    parsed.formats.map((f) => f.id),
    FILM_FORMAT_LIST.map((f) => f.id),
    '用途必须与片型单源逐一对应，防 §14.3 那套 6 型枚举回流'
  )
})

test('海报路径同样吃 slug 围栏；外部库 styles/<slug>/poster.* 与内置平铺 <slug>.webp 两种落位都认', () => {
  // 不存在的根目录：合法 slug 也拿不到文件（没有就 null，前端降级纯文字卡）
  assert.equal(posterFile('/nowhere', 'impasto'), null)
  // 穿越与大小写异常一律 null，不去拼库外路径
  assert.equal(posterFile('/nowhere', '../AGENTS'), null)
  assert.equal(posterFile('/nowhere', 'Impasto'), null)
  // 内置海报根的平铺落位（resources/lemo-styles/posters/<slug>.webp）
  const flat = join(import.meta.dirname, '..', 'resources', 'lemo-styles', 'posters')
  assert.ok(posterFile(flat, 'art-deco')?.endsWith(join('posters', 'art-deco.webp')))
  assert.equal(posterFile(flat, 'my-style'), null, '模板没有海报')
})
