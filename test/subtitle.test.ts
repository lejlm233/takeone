import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildAss, buildSrt, collectCues } from '../src/shared/subtitle.ts'
import type { WordTS } from '../src/shared/tts-words.ts'

function words(...pairs: Array<[string, number, number]>): WordTS[] {
  return pairs.map(([w, start, end]) => ({ w, start, end }))
}

/** 字幕行完全从词表现算，词表就是绝对秒，没有场景偏移换算 */
test('collectCues：只在词边界断行，多段词表天然分行', () => {
  const cues = collectCues(
    [
      words(
        ['一', 0, 0.3],
        ['二', 0.3, 0.6],
        ['三', 0.6, 0.9],
        ['四', 0.9, 1.2],
        ['五', 1.2, 1.5],
        ['六', 1.5, 1.8],
        ['七', 1.8, 2.1],
        ['八', 2.1, 2.4],
        ['九', 2.4, 2.7],
        ['十', 2.7, 3.0]
      ),
      words(['尾', 4, 4.4], ['句', 4.4, 4.8])
    ],
    { maxChars: 7 }
  )
  assert.deepEqual(cues, [
    { startSec: 0, endSec: 2.1, text: '一二三四五六七' },
    { startSec: 2.1, endSec: 3.0, text: '八九十' },
    { startSec: 4, endSec: 4.8, text: '尾句' }
  ])
})

test('collectCues：行跨度超 maxSec 即断，绝不切词', () => {
  const one = [words(['慢', 0, 2], ['慢', 2, 4], ['说', 4, 6])]
  // 词与词无法再分：3s 上限下每个词自成一行的最远出口仍 > 3 → 逐词断
  assert.deepEqual(collectCues(one, { maxSec: 3 }), [
    { startSec: 0, endSec: 2, text: '慢' },
    { startSec: 2, endSec: 4, text: '慢' },
    { startSec: 4, endSec: 6, text: '说' }
  ])
  // 放到 5s：前两词合并，第三词跨度过限另起
  assert.deepEqual(collectCues(one, { maxSec: 5 }), [
    { startSec: 0, endSec: 4, text: '慢慢' },
    { startSec: 4, endSec: 6, text: '说' }
  ])
})

test('collectCues：乱序词表按 start 归位', () => {
  assert.deepEqual(collectCues([words(['b', 1, 2], ['a', 0, 1])]), [
    { startSec: 0, endSec: 2, text: 'ab' }
  ])
})

test('buildSrt：序号+时间轴+文本', () => {
  const cues = [
    { startSec: 0, endSec: 3, text: '头' },
    { startSec: 65.5, endSec: 66.25, text: '尾' }
  ]
  const blocks = buildSrt(cues).trim().split('\n\n')
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].split('\n')[0], '1')
  assert.ok(blocks[0].includes('00:00:00,000 --> 00:00:03,000'))
  assert.ok(blocks[1].includes('00:01:05,500 --> 00:01:06,250'))
})

test('buildAss：头完整、颜色走叶子、坏字符转义', () => {
  const ass = buildAss([{ startSec: 0, endSec: 3, text: '旁白{加花括号}和\\反斜杠' }], {
    color: '#3c1053'
  })
  assert.ok(ass.includes('[V4+ Styles]'))
  assert.ok(ass.includes('&H0053103C')) // assColor('#3c1053') = BB GG RR = 53 10 3C
  const line = ass.split('\r\n').find((l) => l.startsWith('Dialogue:')) ?? ''
  assert.ok(line.includes('Dialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,'))
  // 花括号被替换、反斜杠加倍（ASS 注入防护）
  assert.ok(line.includes('旁白(加花括号)和\\\\反斜杠'))
})

test('字幕函数吃空输入不炸', () => {
  assert.equal(buildSrt([]), '')
  assert.ok(buildAss([]).includes('[Events]'))
  assert.equal(collectCues([]).length, 0)
})
