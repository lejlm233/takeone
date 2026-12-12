/**
 * 标题栏平台分支守卫：macOS 的 titleBarStyle:'hidden' 会保留系统交通灯在左上角，
 * 网页又是全尺寸内容窗口，所以 darwin 分支必须让出左侧、撤掉自绘窗口按钮，
 * 否则同一扇窗会有两套关闭按钮，品牌图标还会被红黄绿压住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const titleBar = readFileSync(join(ROOT, 'src/renderer/src/components/TitleBar.tsx'), 'utf8')
const preload = readFileSync(join(ROOT, 'src/preload/index.ts'), 'utf8')
const preloadDts = readFileSync(join(ROOT, 'src/preload/index.d.ts'), 'utf8')
const mainIndex = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8')

/** 两个 isMac 三元分支：第一个管左侧，第二个管右侧 */
function macBranches(): [string, string] {
  const starts: number[] = []
  let from = 0
  while (true) {
    const at = titleBar.indexOf('{isMac ? (', from)
    if (at < 0) break
    starts.push(at)
    from = at + 1
  }
  assert.equal(starts.length, 2, '标题栏应有左右两处 darwin 分支')
  const [left, right] = starts
  const leftEnd = titleBar.indexOf(') : (', left)
  const rightEnd = titleBar.indexOf(') : (', right)
  assert.ok(leftEnd > left && rightEnd > right, '两个分支都要有非 mac 的 else')
  return [titleBar.slice(left, leftEnd), titleBar.slice(right, rightEnd)]
}

test('preload 暴露主进程平台且 renderer 有对应类型', () => {
  assert.match(preload, /platform: process\.platform/)
  assert.match(preloadDts, /platform: string/)
})

test('主窗口仍是 hidden 标题栏，mac 才会保留系统交通灯', () => {
  assert.match(mainIndex, /titleBarStyle: 'hidden'/)
  assert.match(titleBar, /const isMac = window\.api\?\.platform === 'darwin'/)
})

test('mac 左侧只留安全区，品牌图标不在那里', () => {
  const [left] = macBranches()
  assert.match(left, /w-20 shrink-0/)
  assert.doesNotMatch(left, /BrandMark/)
})

test('mac 右端放品牌图标且不再有自绘窗口按钮', () => {
  const [, right] = macBranches()
  assert.match(right, /pr-3/)
  assert.match(right, /<BrandMark/)
  assert.doesNotMatch(right, /aria-label|ctl\?\./)
  // 三个自绘按钮仍留在非 mac 的 else 分支里
  const elseStart = titleBar.indexOf(') : (', titleBar.lastIndexOf('{isMac ? ('))
  const elseBlock = titleBar.slice(elseStart)
  assert.match(elseBlock, /aria-label="最小化"/)
  assert.match(elseBlock, /aria-label="关闭"/)
  assert.match(elseBlock, /toggleMaximize/)
})
