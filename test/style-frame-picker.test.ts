/**
 * G2 风格帧多选（P3）的界面静态守卫：
 * 点卡只改本地选择，点「定」才落盘；上限两张，且保存的是 picks 数组（第一张主风格）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const src = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

test('风格帧卡：点选进本地集合，确认按钮才把 1–2 张写进闸门', () => {
  const card = src('../src/renderer/src/editor/GateCard.tsx')
  assert.match(card, /aria-pressed=\{picked\}/, '选中状态要能被辅助技术与回归脚本认出')
  assert.match(card, /toggleStylePick\(f\.path\)/, '点卡只切本地选择')
  assert.match(card, /stylePicks\.length < 2/, '本地选择也拦第三张，别让人白点')
  assert.match(card, /act\(\{ gate: 'style', ok: true, picks: stylePicks \}\)/, '落盘写 picks 数组')
  assert.ok(
    !card.includes("act({ gate: 'style', ok: true, pick: f.path })"),
    '不许回到「点一张就立刻决定」的旧交互，那没法选第二张'
  )
})

test('HTTP 面：gate 请求只收 1–2 张风格帧', () => {
  const routes = src('../src/main/skills/build-routes.ts')
  assert.match(
    routes,
    /picks: z\.array\(z\.string\(\)\.min\(1\)\.max\(300\)\)\.min\(1\)\.max\(2\)\.optional\(\)/,
    '三张以上要在拆包处就被拒，不进阶段机'
  )
  const shared = src('../src/shared/studio-stage.ts')
  assert.match(shared, /picks: z\.array\(z\.string\(\)\.min\(1\)\.max\(300\)\)\.max\(2\)\.default\(\[\]\)/)
})
