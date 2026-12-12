/**
 * 风格轨分段（2026-11-18，P2）：界面能不能如实画出「哪几镜用了哪套风格」。
 * 关键边界：没有 STYLE_SET 的老工程一条风格轨都不该有。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyOutline, studioOutlineSchema } from '../src/shared/studio-outline.ts'
import { groupStyleRuns } from '../src/shared/style-runs.ts'

function outlineOf(input: {
  shots: Array<{ id: string; t0: number; t1: number; style?: string }>
  styleSet?: Array<{ key: string; slug: string; moves?: string[]; signature?: string }>
}): ReturnType<typeof studioOutlineSchema.parse> {
  const base = emptyOutline(null)
  return studioOutlineSchema.parse({
    ...base,
    available: true,
    shots: input.shots.map((s) => ({
      id: s.id,
      t0: s.t0,
      t1: s.t1,
      label: s.id,
      style: s.style ?? ''
    })),
    styleLock: {
      slug: 'main',
      palette: ['#111111', '#222222', '#333333'],
      type: ['Main Sans'],
      subtitle: '',
      moves: ['fade-in'],
      signature: 'main-signature',
      transitions: []
    },
    styleSet: (input.styleSet ?? []).map((v) => ({
      key: v.key,
      slug: v.slug,
      palette: ['#111111', '#222222', '#333333'],
      type: ['Variant Serif'],
      subtitle: '',
      moves: v.moves ?? [],
      signature: v.signature ?? '',
      transitions: []
    }))
  })
}

test('没有 STYLE_SET：一条风格轨都不建（老工程界面不长新轨）', () => {
  const outline = outlineOf({
    shots: [
      { id: 's1', t0: 0, t1: 2 },
      { id: 's2', t0: 2, t1: 4 }
    ]
  })
  assert.deepEqual(groupStyleRuns(outline), [])
})

test('连续同风格合并成段：主风格兜底 slug / moves 取 STYLE_LOCK', () => {
  const outline = outlineOf({
    shots: [
      { id: 's1', t0: 0, t1: 2, style: 'scene' },
      { id: 's2', t0: 2, t1: 4, style: 'scene' },
      { id: 's3', t0: 4, t1: 6 },
      { id: 's4', t0: 6, t1: 8, style: 'grid' },
      { id: 's5', t0: 8, t1: 10, style: 'grid' },
      { id: 's6', t0: 10, t1: 12, style: 'grid' }
    ],
    styleSet: [
      { key: 'scene', slug: '场景再现', moves: ['pan'], signature: 'scene-sig' },
      { key: 'grid', slug: '网格图版', moves: ['snap'], signature: 'grid-sig' }
    ]
  })
  const runs = groupStyleRuns(outline)
  assert.deepEqual(
    runs.map((r) => ({ style: r.style, slug: r.slug, from: r.from, to: r.to, count: r.count })),
    [
      { style: 'scene', slug: '场景再现', from: 0, to: 4, count: 2 },
      { style: '', slug: 'main', from: 4, to: 6, count: 1 },
      { style: 'grid', slug: '网格图版', from: 6, to: 12, count: 3 }
    ]
  )
  assert.deepEqual(runs[0].moves, ['pan'])
  assert.equal(runs[0].signature, 'scene-sig')
  assert.deepEqual(runs[1].moves, ['fade-in'])
  assert.equal(runs[1].signature, 'main-signature')
})

test('引用了不存在的 STYLE_SET 键：段照样画，slug 退回键名，不编 moves', () => {
  const outline = outlineOf({
    shots: [
      { id: 's1', t0: 0, t1: 2, style: 'ghost' },
      { id: 's2', t0: 2, t1: 4, style: 'ghost' }
    ],
    styleSet: [{ key: 'scene', slug: '场景再现', moves: ['pan'] }]
  })
  const runs = groupStyleRuns(outline)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].slug, 'ghost')
  assert.deepEqual(runs[0].moves, [])
  assert.equal(runs[0].signature, '')
  assert.equal(runs[0].count, 2)
})
