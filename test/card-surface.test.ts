/**
 * 玻璃卡外观门禁：hover 只许卡内边缘发光，不许放大、也不许外发光。
 *
 * 用户先否掉了 hover 放大：卡底带 backdrop-filter，scale 会让背后的背景重新采样，
 * 半透明边缘发虚，过渡中看起来抖一下。
 * 外发光也被否掉：卡片常贴着滚动容器或窗口的上沿、下沿，光画在卡外就会被祖先的
 * overflow 硬切一刀（贴顶的卡上沿平、贴底的卡下沿平）。所以发光必须是 inset。
 *
 * 卡片不透明度滑块的下限从 70 放开到 0（用户要求 0 到 100 全段）。放开下限带来一个
 * 隐蔽退化：readCardAlpha 原来靠「夹到 70 到 100」把 Number(null) === 0 兜住，下限变 0 后
 * 没存过偏好也会被当成 0，首次启动整片卡片透明。这里把缺省、空串与非法值的回落逐条钉死。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  applyCardAlpha,
  CARD_ALPHA_MAX,
  CARD_ALPHA_MIN,
  DEFAULT_CARD_ALPHA,
  readCardAlpha
} from '../src/renderer/src/theme/themes.ts'

const ROOT = join(import.meta.dirname, '..')
const mainCss = readFileSync(join(ROOT, 'src/renderer/src/assets/main.css'), 'utf8')

/** 只认 getItem 的假 Storage：themes.ts 读偏好只用到这一个方法 */
function storageWith(value: string | null): Storage {
  return { getItem: () => value } as unknown as Storage
}

/** 取出某条选择器的声明块（首条匹配） */
function ruleBody(selector: string): string {
  const pattern = new RegExp(
    `${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`,
    'm'
  )
  const hit = mainCss.match(pattern)
  assert.ok(hit, `main.css 里找不到 ${selector}`)
  return hit[1]
}

/** 取出声明块里某条属性的值（到分号为止，支持多行多层阴影） */
function declValue(body: string, prop: string): string {
  const hit = body.match(new RegExp(`${prop}\\s*:([\\s\\S]*?);`))
  assert.ok(hit, `该规则里找不到 ${prop}`)
  return hit[1].trim()
}

/** 按顶层逗号切分多层阴影（值里没有嵌套逗号，hsl 用空格分隔参数） */
function shadowLayers(value: string): string[] {
  return value
    .split(',')
    .map((layer) => layer.trim())
    .filter(Boolean)
}

test('卡片 hover 不再放大，改成边缘发光', () => {
  const hover = ruleBody('.card-glass:hover')
  assert.equal(/transform\s*:/.test(hover), false, 'hover 不许再有 transform（放大已废弃）')
  assert.ok(
    shadowLayers(declValue(hover, 'box-shadow')).length >= 1,
    'hover 必须由 box-shadow 出边缘发光'
  )
  /* 全文件仍有滑杆圆钮与打板动画用 scale，这里只禁止 .card-glass 家族再出现放大 */
  const glassBlocks = mainCss.match(/\.card-glass[^{]*\{[^}]*\}/g) ?? []
  assert.ok(glassBlocks.length > 0, 'main.css 里应该有 .card-glass 规则')
  assert.equal(
    glassBlocks.some((block) => /scale\(/.test(block)),
    false,
    'card-glass 家族不许再出现 scale'
  )
})

test('发光必须全部 inset：外发光会被祖先 overflow 裁出硬切口', () => {
  for (const selector of ['.card-glass', '.card-glass:hover']) {
    const layers = shadowLayers(declValue(ruleBody(selector), 'box-shadow'))
    assert.ok(layers.length > 0, `${selector} 缺 box-shadow`)
    assert.deepEqual(
      layers.filter((layer) => !layer.startsWith('inset')),
      [],
      `${selector} 出现了外发光：贴着窗口或滚动容器边缘的卡会被裁平`
    )
  }
})

test('卡底预留同结构的透明 box-shadow，hover 才能平滑过渡', () => {
  const base = ruleBody('.card-glass')
  assert.match(declValue(base, 'box-shadow'), /^inset 0 0 0 0/, '基线要写同结构全透明阴影')
  assert.match(base, /transition\s*:\s*box-shadow/, '过渡属性必须是 box-shadow')
  assert.equal(/transition\s*:\s*transform/.test(base), false, '不许再过渡 transform')
})

test('不透明度范围是 0 到 100，默认仍取可读的 70', () => {
  assert.equal(CARD_ALPHA_MIN, 0)
  assert.equal(CARD_ALPHA_MAX, 100)
  assert.equal(DEFAULT_CARD_ALPHA, 70)
})

test('没存过偏好时回落到默认值，不能变成 0', () => {
  /* Number(null) 与 Number('') 都是 0：下限放开后必须显式挡住，否则首次启动卡片全透明 */
  assert.equal(readCardAlpha(storageWith(null)), DEFAULT_CARD_ALPHA)
  assert.equal(readCardAlpha(storageWith('')), DEFAULT_CARD_ALPHA)
  assert.equal(readCardAlpha(undefined), DEFAULT_CARD_ALPHA)
})

test('存量值按 0 到 100 解析与夹取', () => {
  assert.equal(readCardAlpha(storageWith('0')), 0)
  assert.equal(readCardAlpha(storageWith('55')), 55)
  assert.equal(readCardAlpha(storageWith('100')), 100)
  assert.equal(readCardAlpha(storageWith('140')), 100)
  assert.equal(readCardAlpha(storageWith('-20')), 0)
  assert.equal(readCardAlpha(storageWith('42.6')), 43)
  assert.equal(readCardAlpha(storageWith('abc')), DEFAULT_CARD_ALPHA)
})

test('applyCardAlpha 只写 --card-alpha，0 也要能写进去', () => {
  const written: Record<string, string> = {}
  const root = {
    style: { setProperty: (name: string, value: string) => (written[name] = value) }
  } as unknown as HTMLElement
  applyCardAlpha(root, 0)
  assert.equal(written['--card-alpha'], '0')
  applyCardAlpha(root, 100)
  assert.equal(written['--card-alpha'], '1')
})
