import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  brief,
  journalEntry,
  journalEntrySchema,
  markConsumed,
  newJournalId,
  parseJournalLines,
  pickNewer,
  splitArchivable,
  toJournalLine,
  type JournalEntry
} from '../src/shared/journal-schema.ts'

test('journal 条目：缺省补齐、非法署名被拒', () => {
  const e = journalEntry({ source: 'agent', target: '/title', old: '甲', new: '乙' })
  assert.equal(e.consumedBy.length, 0)
  assert.ok(e.id.length > 0)
  assert.ok(!Number.isNaN(Date.parse(e.ts)))
  assert.equal(journalEntrySchema.safeParse({ ...e, source: 'ghost' }).success, false)
  assert.equal(journalEntrySchema.safeParse({ ...e, target: '' }).success, false)
})

test('id 单调：同毫秒也严格递增，可直接字典序比新旧', () => {
  const now = 1_780_000_000_000
  const first = newJournalId(now)
  const second = newJournalId(now)
  const third = newJournalId(now + 1)
  assert.ok(first < second)
  assert.ok(second < third)
})

test('宽容读：脏行跳过并点名，好行照常进账', () => {
  const a = journalEntry({ source: 'human', target: '/title', new: '甲' })
  const b = journalEntry({ source: 'agent', target: '/shots/0/text', new: '乙' })
  const raw = [toJournalLine(a), '{半截 json', toJournalLine(b), '{"id":"x"}', ''].join('\n')
  const { entries, errors } = parseJournalLines(raw)
  assert.deepEqual(
    entries.map((e) => e.id),
    [a.id, b.id]
  )
  assert.equal(errors.length, 2)
  assert.ok(errors[0]!.includes('第 2 行'))
  assert.ok(errors[1]!.includes('第 4 行'))
})

test('afterId 只给更新的；consumedBy 划账幂等', () => {
  const now = 1_780_000_000_000
  const e1 = journalEntry({ id: newJournalId(now), source: 'human', target: 'a' })
  const e2 = journalEntry({ id: newJournalId(now + 10), source: 'agent', target: 'b' })
  const e3 = journalEntry({ id: newJournalId(now + 20), source: 'agent', target: 'c' })
  assert.deepEqual(
    pickNewer([e1, e2, e3], e1.id).map((e) => e.target),
    ['b', 'c']
  )
  assert.equal(pickNewer([e1, e2, e3], null).length, 3)

  const first = markConsumed([e1, e2], [e1.id, e2.id], 'ui')
  assert.equal(first.changed, 2)
  assert.deepEqual(first.entries[0]!.consumedBy, ['ui'])
  const again = markConsumed(first.entries, [e1.id, e2.id], 'ui')
  assert.equal(again.changed, 0)
  const other = markConsumed(first.entries, [e1.id], 'mcp')
  assert.equal(other.changed, 1)
  assert.deepEqual(other.entries[0]!.consumedBy, ['ui', 'mcp'])
})

test('brief：账本里的 old/new 只留人话对照，超长截断', () => {
  assert.equal(brief(undefined), '无')
  assert.equal(brief('短句'), '短句')
  assert.equal(brief(3.5), '3.5')
  const words = Array.from({ length: 60 }, (_, i) => ({ w: `词${i}`, start: i, end: i + 1 }))
  const long = brief({ words })
  assert.ok(long.length <= 121)
  assert.ok(long.endsWith('…'))
})

test('splitArchivable：已消费且超龄进归档，未消费/未超龄/坏时间戳留主账本', () => {
  const now = 1_800_000_000_000
  const old = new Date(now - 8 * 24 * 3600 * 1000).toISOString()
  const recent = new Date(now - 1 * 24 * 3600 * 1000).toISOString()
  const mk = (id: string, ts: string, consumedBy: string[]): JournalEntry => ({
    id,
    ts,
    source: 'agent' as const,
    target: '/title',
    old: '',
    new: '',
    consumedBy
  })
  const { keep, archive } = splitArchivable(
    [
      mk('a', old, ['ui']),
      mk('b', old, []),
      mk('c', recent, ['ui']),
      mk('d', 'not-a-date', ['ui'])
    ],
    now
  )
  assert.deepEqual(
    keep.map((e) => e.id),
    ['b', 'c', 'd']
  )
  assert.deepEqual(
    archive.map((e) => e.id),
    ['a']
  )
})
