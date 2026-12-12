/**
 * 大纲块模型的守卫：界面上点按钮换排版，落盘的仍是 markdown 文本。
 * 这里钉三件事——认不出的行不许丢、序列化幂等、序号连续重编号。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  insertParagraphAfter,
  mergeBackward,
  outlineLiNumbers,
  parseOutline,
  serializeOutline
} from '../src/shared/outline-blocks.ts'

const ROOT = join(import.meta.dirname, '..')

test('空大纲给一个空段落，不是空数组（界面上要有地方可写）', () => {
  assert.deepEqual(parseOutline(''), [{ type: 'p', text: '' }])
  assert.deepEqual(parseOutline('   \n  '), [{ type: 'p', text: '' }])
})

test('认得出的四种写法各归其位，认不出的原样当正文', () => {
  const blocks = parseOutline(
    ['# 大标题', '## 小标题', '1. 第一条', '---', '- 短横线列表', '普通一句'].join('\n')
  )
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['h1', 'h2', 'li', 'hr', 'p', 'p']
  )
  assert.equal(blocks[4].text, '- 短横线列表', '认不出的行不许被吞或被改写成别的块')
  assert.equal(blocks[5].text, '普通一句')
})

test('回写 markdown：序号连续重编号，标题与分隔线用标准语法', () => {
  const md = serializeOutline([
    { type: 'h1', text: '开场' },
    { type: 'li', text: '先勾住人' },
    { type: 'li', text: '再交代背景' },
    { type: 'hr', text: '' },
    { type: 'li', text: '换段重新数' },
    { type: 'p', text: '收尾' }
  ])
  assert.equal(md, '# 开场\n1. 先勾住人\n2. 再交代背景\n---\n1. 换段重新数\n收尾')
})

test('来回一趟不漂：parse(serialize(blocks)) 与原块一致', () => {
  const blocks = [
    { type: 'h1' as const, text: '标题' },
    { type: 'p' as const, text: '正文' },
    { type: 'li' as const, text: '一' },
    { type: 'li' as const, text: '二' },
    { type: 'hr' as const, text: '' },
    { type: 'h2' as const, text: '小结' },
    { type: 'p' as const, text: '' }
  ]
  assert.deepEqual(parseOutline(serializeOutline(blocks)), blocks)
  // 再转一次还是同一份文本：没有「越点越乱」的漂移
  assert.equal(serializeOutline(parseOutline(serializeOutline(blocks))), serializeOutline(blocks))
})

test('行内序号只数连续序号块，标题与分隔线都把它归零', () => {
  const blocks = parseOutline(['1. 甲', '2. 乙', '## 中断', '1. 丙', '---', '1. 丁'].join('\n'))
  assert.deepEqual(outlineLiNumbers(blocks), [1, 2, 0, 1, 0, 1])
})

/* ===== 回车加段 / 退格退段：界面上不再有「加一段」按钮，全靠这两下 ===== */

test('回车：在当前段之后插一个空正文段，焦点落到新段开头', () => {
  const blocks = parseOutline(['开头', '第二句'].join('\n'))
  const edit = insertParagraphAfter(blocks, 0)
  assert.deepEqual(
    edit.blocks.map((b) => b.type),
    ['p', 'p', 'p']
  )
  assert.equal(edit.blocks[1].text, '')
  assert.equal(edit.focus, 1, '焦点要跟着新段走')
  assert.equal(edit.caret, 0)
  assert.equal(edit.blocks[2].text, '第二句', '后面的段整体后移，内容不许动')
})

test('退格：空段整段撤掉，焦点回到上一段末尾', () => {
  const blocks = parseOutline(['甲', ''].join('\n'))
  const edit = mergeBackward(blocks, 1)
  assert.ok(edit)
  assert.deepEqual(
    edit.blocks.map((b) => b.text),
    ['甲']
  )
  assert.equal(edit.focus, 0)
  assert.equal(edit.caret, undefined, '回上一段走默认的末尾，不钉光标')
})

test('退格：有字并进上一段，光标停在拼接处', () => {
  const blocks = parseOutline(['甲乙', '丙'].join('\n'))
  const edit = mergeBackward(blocks, 1)
  assert.ok(edit)
  assert.equal(edit.blocks.length, 1)
  assert.equal(edit.blocks[0].text, '甲乙丙')
  assert.equal(edit.focus, 0)
  assert.equal(edit.caret, 2, '光标落在「甲乙」之后、原样接回「丙」')
})

test('退格不该拦的情况：首段、上一段是分隔线', () => {
  assert.equal(mergeBackward(parseOutline('只有一段'), 0), null, '首段没有上一段可并')
  const withRule = parseOutline(['---', '正文'].join('\n'))
  assert.equal(mergeBackward(withRule, 1), null, '分隔线不能吃文字，先让用户自己删线')
})

test('退格：删完只剩一条分隔线时，也留一块能写的地方', () => {
  const blocks = parseOutline(['---', ''].join('\n'))
  const edit = mergeBackward(blocks, 1)
  assert.ok(edit)
  assert.equal(edit.blocks.length, 1)
  assert.equal(edit.blocks[0].type, 'hr')
  assert.equal(edit.focus, -1, '前面只有分隔线、后面也没文本块：这块不落焦点，不猜')
})

test('界面：加一段按钮退役，回车与退格都接上了', () => {
  const modal = readFileSync(join(ROOT, 'src/renderer/src/components/InspirationModal.tsx'), 'utf8')
  /* 看按钮本体，不匹配注释里的说明文字 */
  assert.doesNotMatch(modal, />\s*加一段/, '加一段按钮已去掉，回车换行就够')
  assert.equal(
    /insertBlock\('p', blocks\.length - 1\)/.test(modal),
    false,
    '加一段按钮背后的那次调用也要一起删掉'
  )
  assert.match(modal, /applyEdit\(insertParagraphAfter\(blocks, i\)\)/, '回车要真的插段')
  assert.match(modal, /mergeBackward\(blocks, i\)/, '退格要真的能退回')
  assert.match(modal, /selectionStart === 0/, '只在本段开头才拦退格，句中退格仍是逐字删')
})

test('界面：编辑即保存，底部不再有常驻「保存」按钮', () => {
  const modal = readFileSync(join(ROOT, 'src/renderer/src/components/InspirationModal.tsx'), 'utf8')
  assert.doesNotMatch(modal, />\s*保存\s*</, '保存按钮已去掉：700ms 防抖自动落盘')
  assert.match(modal, /setTimeout\(\(\) => \{\s*void persist\(\)/, '自动保存的防抖仍在')
  assert.match(modal, /重试保存/, '出错后的手动出口保留')
})
