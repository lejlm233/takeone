/**
 * 减少动态效果门禁（设置页外观段的那枚开关）。
 *
 * 用户口径：默认**关**，打开后两件事——撤掉玻璃卡 hover 的卡内发光、背景跟随从 30Hz 降到 15Hz。
 * 三条都要钉住：
 *  1. 偏好读写只认 '1'，没存过 / 空串 / 别的值一律当关（和 cardAlpha 一样挡 Number('') === 0 那类坑）；
 *  2. 开关通过根元素属性生效，CSS 侧必须真的把内发光与描边亮环撤掉；
 *  3. 帧率不能只写在注释里：Monitor 的节流要真吃 ambientFps，StudioPage 要真的把它传下来。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AMBIENT_FPS_FULL,
  AMBIENT_FPS_REDUCED,
  applyReduceMotion,
  DEFAULT_REDUCE_MOTION,
  readReduceMotion,
  writeReduceMotion
} from '../src/renderer/src/theme/themes.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')
const mainCss = read('src/renderer/src/assets/main.css')
const settingsPage = read('src/renderer/src/pages/SettingsPage.tsx')
const monitor = read('src/renderer/src/editor/Monitor.tsx')
const studioPage = read('src/renderer/src/pages/StudioPage.tsx')
const themeProvider = read('src/renderer/src/theme/ThemeProvider.tsx')
const mainTsx = read('src/renderer/src/main.tsx')

/** 只认 getItem / setItem 的假 Storage */
function fakeStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k)
  } as unknown as Storage
}

test('减少动态效果默认关，只有存过 1 才算开', () => {
  assert.equal(DEFAULT_REDUCE_MOTION, false)
  assert.equal(readReduceMotion(undefined), false)
  assert.equal(readReduceMotion(fakeStorage()), false)
  assert.equal(readReduceMotion(fakeStorage({ 'takeone.reduceMotion': '' })), false)
  assert.equal(readReduceMotion(fakeStorage({ 'takeone.reduceMotion': '0' })), false)
  assert.equal(readReduceMotion(fakeStorage({ 'takeone.reduceMotion': '1' })), true)
  assert.equal(readReduceMotion(fakeStorage({ 'takeone.reduceMotion': 'yes' })), false)
})

test('写入用 1 / 0，读回与写入自洽', () => {
  const storage = fakeStorage()
  writeReduceMotion(storage, true)
  assert.equal(storage.getItem('takeone.reduceMotion'), '1')
  assert.equal(readReduceMotion(storage), true)
  writeReduceMotion(storage, false)
  assert.equal(storage.getItem('takeone.reduceMotion'), '0')
  assert.equal(readReduceMotion(storage), false)
})

test('applyReduceMotion 用根元素属性开关，关掉时连属性一起摘掉', () => {
  const attrs = new Map<string, string>()
  const root = {
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    removeAttribute: (k: string) => void attrs.delete(k)
  } as unknown as HTMLElement
  applyReduceMotion(root, true)
  assert.equal(attrs.get('data-reduce-motion'), 'true')
  applyReduceMotion(root, false)
  assert.equal(attrs.has('data-reduce-motion'), false)
})

test('CSS：减少动态时 hover 的内发光与描边亮环整层撤掉', () => {
  const glow = mainCss.match(/html\[data-reduce-motion='true'\] \.card-glass:hover\s*\{([^}]*)\}/)
  assert.ok(glow, 'main.css 缺少 html[data-reduce-motion] .card-glass:hover 规则')
  assert.match(glow[1], /box-shadow\s*:\s*none/, '减少动态时卡内光必须撤成 none')
  const ring = mainCss.match(
    /html\[data-reduce-motion='true'\] \.card-glass:hover::after\s*\{([^}]*)\}/
  )
  assert.ok(ring, '描边亮环也要一起撤，否则 hover 仍在发光')
  assert.match(ring[1], /opacity\s*:\s*0/)
  /* 静态的渐变细描边留着：撤的是 hover 光效，不是面板边界 */
  assert.match(mainCss, /\.card-glass::before\s*\{/, '渐变细描边不能一起删掉')
})

test('设置页：明暗 / 减少动态 / 不透明度各自一行，顺序自上而下', () => {
  const blockAt = settingsPage.indexOf('{/* 外观三项各自一行')
  assert.ok(blockAt > 0, '外观三项这一块的注释在位')
  const block = settingsPage.slice(blockAt, blockAt + 3600)
  const modeAt = block.indexOf('data-testid="mode-toggle"')
  const reduceAt = block.indexOf('label="减少动态效果"')
  const alphaAt = block.indexOf('data-testid="card-alpha-slider"')
  assert.ok(modeAt > 0 && reduceAt > 0 && alphaAt > 0, '三个控件都要在这一块里')
  assert.ok(modeAt < reduceAt, '开关排在明暗切换之后')
  assert.ok(reduceAt < alphaAt, '开关排在不透明度滑条之前')
  /* 各自独立一行：三个控件分别落在三个 h-10 的 flex 行里，不再共用同一行 */
  const rows = block.match(/className="flex h-10 items-center gap-3"/g) ?? []
  assert.equal(rows.length, 3, '明暗 / 减少动态 / 不透明度必须各占一行')
})

test('帧率单源：30 与 15 两个上限，且 Monitor 真按 ambientFps 节流', () => {
  assert.equal(AMBIENT_FPS_FULL, 30)
  assert.equal(AMBIENT_FPS_REDUCED, 15)
  assert.match(monitor, /ambientFps = AMBIENT_FPS_FULL/, '缺省值取单源常量')
  assert.match(monitor, /1000 \/ ambientFps/, '预览与成片两路都要按 ambientFps 算最小间隔')
  assert.equal(/AMBIENT_MIN_MS/.test(monitor), false, '固定间隔常量已废弃，别再回来')
  assert.match(studioPage, /ambientFps=\{reduceMotion \? AMBIENT_FPS_REDUCED : AMBIENT_FPS_FULL\}/)
  assert.match(themeProvider, /applyReduceMotion\(document\.documentElement, reduceMotion\)/)
  assert.match(mainTsx, /applyReduceMotion\(document\.documentElement, readReduceMotion/)
})
