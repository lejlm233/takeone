import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  insertTokenAt,
  parseCommandText,
  removeTokenAt,
  serializeToken,
  TOKEN_ONLY_RE,
  tokenLabel,
  tokensOf
} from '../src/shared/command-tokens.ts'

test('解析：文本与 token 交错，位置与原文准确', () => {
  const text = '把 [media:@media/a.mp4] 接进来，源文件 [file:D:\\素材\\b.mp4] 也留一份'
  const parts = parseCommandText(text)
  assert.deepEqual(
    parts.map((p) => p.type),
    ['text', 'token', 'text', 'token', 'text']
  )
  const t = tokensOf(text)
  assert.deepEqual(
    t.map((x) => [x.kind, x.value]),
    [
      ['media', '@media/a.mp4'],
      ['file', 'D:\\素材\\b.mp4']
    ]
  )
  assert.equal(text.slice(t[0].start, t[0].end), '[media:@media/a.mp4]')
})

test('解析宽容：未知种类/坏值/未闭合方括号原样留在文本里；render 已删不再认', () => {
  // 界面回归后又认 shot / seg（指向技能工程 timeline.js 的真实 id），但 render 与旧 /render 一起删了
  const text = '[foo:bar] [media:没有@前缀] [render:1080p] [file:'
  assert.equal(tokensOf(text).length, 0)
  const parts = parseCommandText(text)
  assert.equal(parts.length, 1)
  assert.equal(parts[0].type, 'text')
})

test('时间轴拖出来的镜头 / 旁白卡片：能解析、能序列化、能回读', () => {
  const text = '把 [shot:type] 换成 [seg:n2] 的节奏'
  assert.deepEqual(
    tokensOf(text).map((x) => [x.kind, x.value]),
    [
      ['shot', 'type'],
      ['seg', 'n2']
    ]
  )
  assert.equal(serializeToken('shot', 'type'), '[shot:type]')
  assert.equal(tokenLabel('shot', 'type'), '镜头 type')
  assert.equal(tokenLabel('seg', 'n2'), '旁白 n2')
  // 坏 id（换行 / 控制字符）仍原样留文本，不让一条脏 token 混进指令
  assert.equal(tokensOf('[shot:bad\nid]').length, 0)
})

test('media 只认 @media/ 引用；file 只挡换行', () => {
  const t = tokensOf(
    '挂 [media:@media/a.mp4] [media:a.mp4] 源 [file:D:\\x\\c.mov] [file:D:\\x\\d\n.mov]'
  )
  assert.deepEqual(
    t.map((x) => [x.kind, x.value]),
    [
      ['media', '@media/a.mp4'],
      ['file', 'D:\\x\\c.mov']
    ]
  )
})

test('序列化与标签', () => {
  assert.equal(serializeToken('media', '@media/a.mp4'), '[media:@media/a.mp4]')
  assert.equal(tokenLabel('media', '@media/a.mp4'), '素材 a.mp4')
  assert.equal(tokenLabel('file', 'D:\\素材\\海边.mp4'), '文件 海边.mp4')
})

test('光标插入：两侧补空格、光标落在 token 末尾', () => {
  const r = insertTokenAt('把接进来', 1, 'media', '@media/a.mp4')
  assert.equal(r.text, '把 [media:@media/a.mp4] 接进来')
  assert.equal(r.caret, '把 [media:@media/a.mp4]'.length)
  const edge = insertTokenAt('', 0, 'file', 'D:\\x\\c.mov')
  assert.equal(edge.text, '[file:D:\\x\\c.mov]')
  assert.equal(edge.caret, edge.text.length)
})

test('按位置摘除 token 并收拢空格', () => {
  const text = '把 [media:@media/a.mp4] 接进来'
  const t = tokensOf(text)[0]
  assert.equal(removeTokenAt(text, t.start, t.end), '把 接进来')
})

test('监视器拖出来的帧卡 [frame:秒数]：秒数能解析、能序列化、能回读', () => {
  const text = '把 [frame:6.3] 这一帧换成夜景，再看看 [shot:type]'
  assert.deepEqual(
    tokensOf(text).map((x) => [x.kind, x.value]),
    [
      ['frame', '6.3'],
      ['shot', 'type']
    ]
  )
  assert.equal(serializeToken('frame', '0'), '[frame:0]')
  assert.equal(tokenLabel('frame', '6.3'), '第 6.3s 这一帧')
  // 0 秒也能拖：刚打开工程、播放头还在起点时不该禁用
  assert.equal(tokensOf('[frame:0]')[0].value, '0')
  // 数字规范化 6.30 → 6.3
  assert.equal(tokensOf('[frame:6.30]')[0].value, '6.3')
})

test('帧 token 只认非负十进制秒数：负数 / NaN / 表达式 / 控制字符都不进指令', () => {
  const bad = '[frame:-1] [frame:NaN] [frame:Infinity] [frame:1e3] [frame:DUR] [frame:6+1] [frame:]'
  assert.equal(tokensOf(bad).length, 0)
  assert.equal(tokensOf('[frame:6.3\nx]').length, 0)
})

test('时间轴音效卡拖出来的 [cue:<名>@<秒>]：能解析、能序列化、能回读', () => {
  const text = '把 [cue:impact@53.80] 这个音效减轻一点'
  assert.deepEqual(
    tokensOf(text).map((x) => [x.kind, x.value]),
    [['cue', 'impact@53.80']]
  )
  assert.equal(serializeToken('cue', 'pop@12.40'), '[cue:pop@12.40]')
  assert.equal(tokenLabel('cue', 'impact@53.80'), '音效 impact @ 53.8s')
  // 名字与秒数缺一不可：空名 / 缺秒 / 负秒 / 表达式 / 带空格的名字都不进指令
  const bad =
    '[cue:@53.8] [cue:impact@] [cue:impact@-1] [cue:impact@1e2] [cue:impact@x] [cue:impact pop@1] [cue:]'
  assert.equal(tokensOf(bad).length, 0)
})

test('TOKEN_ONLY_RE 与 TOKEN_KINDS 同源：cue 卡现在能过指令框的准入', () => {
  assert.ok(TOKEN_ONLY_RE.test('[cue:impact@53.80]'))
  assert.ok(TOKEN_ONLY_RE.test('[shot:type] [seg:v01] [cue:pop@12.40]'))
  assert.ok(!TOKEN_ONLY_RE.test('[nonsense:x] [cue:pop@12.40]'))
})
