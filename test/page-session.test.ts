/**
 * 「进设置不算退工程」的会话保持门禁。
 *
 * 以前设置页是条件渲染把来源页整个摘掉，回来等于重新进工程：播放头回 0、预览 iframe
 * 重跑一遍首帧加载、时间轴选中和首页草稿全丢。这里钉住四层结构，防止哪次重构又退回去：
 * App 常驻挂载 + 覆盖层不透明、隐藏用 visibility 不用 display:none、编辑器不接后台快捷键、
 * 监视器在覆盖期间停播但不重置播放头、桥看门狗在覆盖期间歇着。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')

const app = read('src/renderer/src/App.tsx')
const studio = read('src/renderer/src/pages/StudioPage.tsx')
const monitor = read('src/renderer/src/editor/Monitor.tsx')
const css = read('src/renderer/src/assets/main.css')

test('设置页是覆盖层，来源页按 settingsFrom 常驻挂载', () => {
  assert.match(app, /const inSettings = page === 'settings'/, '要有覆盖态判定')
  assert.match(
    app,
    /page === 'editor' \|\| \(inSettings && settingsFrom === 'editor'\)/,
    '从编辑器进设置，编辑器必须继续挂着'
  )
  assert.match(
    app,
    /page === 'home' \|\| \(inSettings && settingsFrom === 'home'\)/,
    '从首页进设置，首页草稿也必须留着'
  )
  assert.match(app, /active=\{!inSettings\}/, '编辑器要知道自己被盖住了')
  assert.match(app, /<main className="relative min-h-0 flex-1">/, '覆盖层要有定位父级')
  assert.match(app, /page-overlay absolute inset-0 z-20/, '设置页盖在来源页之上')
  assert.match(
    css,
    /\.page-overlay \{[^}]*background-color: hsl\(var\(--background\)\)/s,
    '覆盖层背景要不透明，否则编辑器会从设置页空隙透出来'
  )
})

test('隐藏用 visibility：display:none 会把 iframe 舞台量成 0 尺寸，回来就是黑屏', () => {
  assert.match(app, /invisible pointer-events-none/, '隐藏态要保留布局尺寸')
  assert.match(app, /const hiddenUnder = /, '两个来源页共用同一份隐藏类名')
  assert.ok(!/display-none|\['display'\]:\s*'none'/.test(app), '不许用 display:none 藏预览')
  // visibility:hidden 本身就摘掉整棵无障碍子树；再挂 aria-hidden 会和刚点过的按钮抢焦点、报控制台警告
  assert.ok(!app.includes('aria-hidden={inSettings}'), '不要给藏起来的页重复挂 aria-hidden')
})

test('编辑器被盖住时不接全局快捷键，监视器停播但不重置播放头', () => {
  assert.match(studio, /if \(!active\) return/, '设置页按空格不许播起背后的片子')
  assert.match(
    studio,
    /\[active, nowSec, videoDuration, outline\.totalSec, seekTo\]/,
    '快捷键监听要随 active 重挂'
  )
  assert.match(studio, /suspended=\{!active\}/, '覆盖态要传给监视器')
  const suspendEffect = monitor.slice(
    monitor.indexOf('盖设置页 = 把片子停在那一帧'),
    monitor.indexOf('背景跟随取样（预览态）')
  )
  assert.match(suspendEffect, /if \(suspended\)/, '要有覆盖分支')
  assert.match(suspendEffect, /post\(\{ cmd: 'pause' \}\)/, '盖住时停掉预览播放')
  assert.match(suspendEffect, /videoRef\.current\?\.pause\(\)/, '盖住时停掉成片播放')
  assert.match(suspendEffect, /post\(\{ cmd: 'seek', t: lastTime\.current \}\)/, '回来补一次重画')
  assert.match(
    suspendEffect,
    /lastBridgeAt\.current = performance\.now\(\)/,
    '回来给桥看门狗一段宽限期'
  )
  assert.match(
    monitor,
    /if \(suspended \|\| !isPreview \|\| !frameMounted \|\| !previewReady\) return/,
    '覆盖期间看门狗必须歇着，隐藏 iframe 的定时器被节流不代表失联'
  )
  assert.match(monitor, /if \(!isPreview \|\| suspended\) return/, '覆盖期间不许后台回报抢播放头')
})
