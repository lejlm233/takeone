/**
 * studio watcher 单测：过滤、防抖记账、与近期账本去重。
 * 不碰真实 fs.watch（feed() 直接投递相对路径），账本是内存假账。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StudioWatcher, type StudioWatchLedger } from '../src/main/skills/studio-watch.ts'

function fakeLedger(recentTargets: { ts: string; target: string }[] = []): {
  ledger: StudioWatchLedger
  notes: { target: string; source: string }[]
} {
  const notes: { target: string; source: string }[] = []
  const ledger: StudioWatchLedger = {
    readJournalAt: () => ({ entries: recentTargets }),
    noteAt: (_dir, target, _old, _new, source) => {
      notes.push({ target, source })
    }
  }
  return { ledger, notes }
}

test('只记源码后缀，产物目录与素材目录全部忽略', async () => {
  const { ledger, notes } = fakeLedger()
  const w = new StudioWatcher(ledger)
  const project = 'D:/proj'
  const dir = 'D:/proj/studio'
  w.feed(project, dir, 'timeline.js')
  w.feed(project, dir, 'index.html')
  w.feed(project, dir, 'out\\final.mp4')
  w.feed(project, dir, 'preview\\clip-0.00-12.00.mp4')
  w.feed(project, dir, 'qa\\final-sheet.png')
  w.feed(project, dir, 'audio\\music.wav')
  w.feed(project, dir, 'assets\\foo.webp')
  w.feed(project, dir, 'package.json')
  w.feed(project, dir, 'fonts\\anton.woff2')
  await new Promise((r) => setTimeout(r, 1400))
  assert.deepEqual(notes.map((n) => n.target).sort(), ['studio index.html', 'studio timeline.js'])
  assert.ok(notes.every((n) => n.source === 'system'))
})

test('同 target 15s 内已有账（MCP 刚写过）就不再补一条', async () => {
  const { ledger, notes } = fakeLedger([
    { ts: new Date().toISOString(), target: 'studio timeline.js' }
  ])
  const w = new StudioWatcher(ledger)
  w.feed('D:/proj', 'D:/proj/studio', 'timeline.js')
  await new Promise((r) => setTimeout(r, 1400))
  assert.equal(notes.length, 0)
})

test('连续变更防抖后合并成一次记账', async () => {
  const { ledger, notes } = fakeLedger()
  const w = new StudioWatcher(ledger)
  w.feed('D:/proj', 'D:/proj/studio', 'score.mjs')
  w.feed('D:/proj', 'D:/proj/studio', 'score.mjs')
  w.feed('D:/proj', 'D:/proj/studio', 'score.mjs')
  await new Promise((r) => setTimeout(r, 1400))
  assert.equal(notes.length, 1)
  assert.equal(notes[0]?.target, 'studio score.mjs')
})

test('封面源码一变就通知出图——即使这笔账刚被 MCP 记过', async () => {
  // MCP 的 write_studio_file 会自己记一条 agent 账，watcher 因去重不再补记，
  // 但「记账了」不等于「出过图」：自动出图的通知必须照发，否则改完封面卡面不更新。
  const { ledger, notes } = fakeLedger([
    { ts: new Date().toISOString(), target: 'studio cover.js' }
  ])
  const touched: string[] = []
  const w = new StudioWatcher(ledger, (dir) => touched.push(dir))
  w.feed('D:/proj', 'D:/proj/studio', 'cover.js')
  await new Promise((r) => setTimeout(r, 1400))
  assert.deepEqual(touched, ['D:/proj'], '去重只该压掉记账，不该压掉出图')
  assert.equal(notes.length, 0, '账本里已有同 target，不该再补一条')
})

test('非封面源码不触发出图（改片子不该顺手重出封面）', async () => {
  const { ledger } = fakeLedger()
  const touched: string[] = []
  const w = new StudioWatcher(ledger, (dir) => touched.push(dir))
  w.feed('D:/proj', 'D:/proj/studio', 'index.html')
  w.feed('D:/proj', 'D:/proj/studio', 'timeline.js')
  w.feed('D:/proj', 'D:/proj/studio', 'cover\\cover.png')
  await new Promise((r) => setTimeout(r, 1400))
  assert.deepEqual(touched, [])
})

test('cover.html 与 cover.js 一起改，只该排一次出图（上层还会再防抖一次）', async () => {
  const { ledger } = fakeLedger()
  const touched: string[] = []
  const w = new StudioWatcher(ledger, (dir) => touched.push(dir))
  w.feed('D:/proj', 'D:/proj/studio', 'cover.html')
  w.feed('D:/proj', 'D:/proj/studio', 'cover.js')
  await new Promise((r) => setTimeout(r, 1400))
  assert.equal(touched.length, 2, '两个文件各通知一次，由 scheduleCover 的防抖合并成一次出图')
})

test('总谱一落盘就通知自动混音：预览由此出声，不必等成片', async () => {
  const { ledger } = fakeLedger([
    { ts: new Date().toISOString(), target: 'studio score.mjs' }
  ])
  const touched: string[] = []
  const w = new StudioWatcher(ledger, undefined, (dir) => touched.push(dir))
  w.feed('D:/proj', 'D:/proj/studio', 'score.mjs')
  w.feed('D:/proj', 'D:/proj/studio', 'score.tone.js')
  await new Promise((r) => setTimeout(r, 1400))
  assert.deepEqual(touched, ['D:/proj', 'D:/proj'], '账本去重只压记账，不压自动混音通知')
})
