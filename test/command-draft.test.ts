import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addRef,
  draftIsEmpty,
  emptyDraft,
  refLabel,
  refTitle,
  removeRef,
  replaceText,
  serializeDraft,
  type CommandDraft,
  type CommandPart
} from '../src/shared/command-draft.ts'
import { parseCommandText, tokensOf } from '../src/shared/command-tokens.ts'
import {
  migrateProjectPaths,
  withProjectPath,
  withoutProjectPath
} from '../src/shared/settings-schema.ts'

test('serializeDraft：卡片嵌在句子里，token 与相邻文字之间补空格', () => {
  assert.equal(serializeDraft(emptyDraft()), '')
  assert.equal(serializeDraft({ parts: [{ type: 'text', text: '  加个开场  ' }] }), '加个开场')
  // 「把这张素材卡接到片头」的行内混排，序列化后能被 tokensOf 原样读回
  const inline: CommandDraft = {
    parts: [
      { type: 'text', text: '把这张' },
      { type: 'ref', ref: { kind: 'media', value: '@media/a.mp4' } },
      { type: 'text', text: '接到片头' }
    ]
  }
  assert.equal(serializeDraft(inline), '把这张 [media:@media/a.mp4] 接到片头')
  assert.deepEqual(
    tokensOf(serializeDraft(inline)).map((t) => [t.kind, t.value]),
    [['media', '@media/a.mp4']]
  )
  // 卡片在开头/结尾也各留一个空格边界
  const edges = serializeDraft({
    parts: [
      { type: 'ref', ref: { kind: 'file', value: 'D:\\素材\\a.mp4' } },
      { type: 'text', text: '用这个做片头' }
    ]
  })
  assert.equal(edges, '[file:D:\\素材\\a.mp4] 用这个做片头')
})

test('addRef：同引用去重，再次导入同一素材不产生第二张卡', () => {
  let d = addRef(emptyDraft(), { kind: 'media', value: '@media/a.mp4' })
  d = addRef(d, { kind: 'media', value: '@media/a.mp4' })
  const refs = d.parts.filter((p) => p.type === 'ref')
  assert.equal(refs.length, 1)
  d = addRef(d, { kind: 'file', value: 'D:\\素材\\b.mp4' })
  assert.deepEqual(
    d.parts.filter((p) => p.type === 'ref').map((p) => (p.type === 'ref' ? p.ref.value : '')),
    ['@media/a.mp4', 'D:\\素材\\b.mp4']
  )
})

test('removeRef / replaceText：摘卡与整体替换', () => {
  let d = addRef(addRef(emptyDraft(), { kind: 'media', value: '@media/a.mp4' }), {
    kind: 'file',
    value: 'D:\\素材\\b.mp4'
  })
  assert.equal(d.parts.filter((p) => p.type === 'ref').length, 2)
  // 外部草稿注入 = 替换：人话整段换掉，引用卡一并清空
  d = replaceText('换成这张卡')
  assert.equal(serializeDraft(d), '换成这张卡')
  d = addRef(d, { kind: 'media', value: '@media/a.mp4' })
  assert.equal(serializeDraft(d), '换成这张卡 [media:@media/a.mp4]')
  d = removeRef(d, { kind: 'media', value: '@media/a.mp4' })
  assert.equal(serializeDraft(d), '换成这张卡')
  // 外部草稿注入 = 替换：引用卡一并清空
  assert.equal(serializeDraft(replaceText('')), '')
})

test('卡片文案：文件只露文件名（完整路径在 title）', () => {
  assert.equal(refLabel({ kind: 'media', value: '@media/a.mp4' }), '素材 a.mp4')
  assert.equal(refLabel({ kind: 'file', value: 'D:\\素材\\海边.mp4' }), '文件 海边.mp4')
  assert.ok(refTitle({ kind: 'file', value: 'D:\\素材\\海边.mp4' }).includes('D:\\素材\\海边.mp4'))
  assert.equal(refTitle({ kind: 'media', value: '@media/a.mp4' }), '[media:@media/a.mp4]')
})

test('draftIsEmpty：全空 / 纯空白 / 有卡或有人话都算非空', () => {
  assert.equal(draftIsEmpty(emptyDraft()), true)
  assert.equal(draftIsEmpty({ parts: [{ type: 'text', text: '  ' }] }), true)
  assert.equal(draftIsEmpty(addRef(emptyDraft(), { kind: 'media', value: '@media/a.mp4' })), false)
  assert.equal(draftIsEmpty({ parts: [{ type: 'text', text: '做一支视频' }] }), false)
})

test('projectPaths 登记表：去重置顶、摘条目、旧 recentProjects 一次性迁移', () => {
  let s = withProjectPath({}, 'D:\\p\\a')
  s = withProjectPath(s, 'D:\\p\\b')
  s = withProjectPath(s, 'D:\\p\\a')
  assert.deepEqual(s.projectPaths, ['D:\\p\\a', 'D:\\p\\b'])

  s = withoutProjectPath(s, 'D:\\p\\a')
  assert.deepEqual(s.projectPaths, ['D:\\p\\b'])

  const migrated = migrateProjectPaths({
    recentProjects: ['D:\\old\\1', 'D:\\old\\2', 'D:\\old\\1'],
    projectPaths: ['D:\\old\\2']
  })
  assert.deepEqual(migrated.projectPaths, ['D:\\old\\1', 'D:\\old\\2'])
  assert.equal(migrated.recentProjects, undefined)
  // 无旧字段时不动登记表（幂等）
  assert.deepEqual(migrateProjectPaths({ projectPaths: ['x'] }).projectPaths, ['x'])
})

test('旁白卡拖拽三件载荷：[seg:id] + [media:配音] + 「文案」能解析成 ref/text 混排并原样序列化回', () => {
  // 模拟 Timeline.tsx segOwnText 拖出的 text/plain + CommandInput onDrop 的 parseCommandText 分段
  const raw =
    '[seg:v01] [media:@media/vo-01.wav] 「一句话建工程——说清楚拍什么，工程、片型、目录，一次就位。」'
  const parts = parseCommandText(raw)
  // 与 CommandInput onDrop 同口径：token 落卡，非空文本落文字
  const draft: CommandDraft = {
    parts: parts.flatMap((p): CommandPart[] =>
      p.type === 'token'
        ? [{ type: 'ref', ref: { kind: p.kind, value: p.value } }]
        : p.text.trim()
          ? [{ type: 'text', text: p.text.trim() }]
          : []
    )
  }
  // 两张卡 + 一段文案；kind/value 对号
  assert.equal(draft.parts.filter((p) => p.type === 'ref').length, 2)
  const [segRef, mediaRef] = draft.parts.filter((p) => p.type === 'ref').map((p) => p.ref)
  assert.equal(segRef.kind, 'seg')
  assert.equal(segRef.value, 'v01')
  assert.equal(mediaRef.kind, 'media')
  assert.equal(mediaRef.value, '@media/vo-01.wav')
  const textPart = draft.parts.find((p) => p.type === 'text')
  assert.ok(textPart && textPart.type === 'text' && textPart.text.startsWith('「一句话建工程'))
  // 序列化给 AI 的文本可被 tokensOf 原样读回（引用不丢）
  assert.deepEqual(
    tokensOf(serializeDraft(draft)).map((t) => [t.kind, t.value]),
    [
      ['seg', 'v01'],
      ['media', '@media/vo-01.wav']
    ]
  )
  // 纯 token 载荷（组拖）走同一条解析路径不退化
  const groupParts = parseCommandText('[shot:hook] [seg:v01] [cue:pop@12.40]')
  assert.deepEqual(
    groupParts.filter((p) => p.type === 'token').map((p) => [p.kind, p.value]),
    [
      ['shot', 'hook'],
      ['seg', 'v01'],
      ['cue', 'pop@12.40']
    ]
  )
})
