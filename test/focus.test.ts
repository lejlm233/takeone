/**
 * 焦点快照回归（指哪打哪）。
 *
 * 守住几条会静默出错的规矩：
 * 1. 秒 -> 镜头 / 旁白 / 音效 / 节拍的命中口径只在主进程算一次，内外 AI 读同一份；
 * 2. 换工程后旧焦点必须立刻失效，绝不能让模型拿别的工程的位置改当前工程；
 * 3. revision 单调递增，外部 AI 才分得清「新的一次暂停」还是上一帧；
 * 4. 焦点过期或没停过就如实返回 null，不许拿旧值编一个位置。
 */
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatFocusNote, focusSchema, type FocusSnapshot } from '../src/shared/focus.ts'
import {
  clearFocus,
  FOCUS_MAX_AGE_MS,
  getFocus,
  getFocusFrame,
  setFocus
} from '../src/main/studio/focus.ts'

const TIMELINE = `export const FPS = 24
export const BPM = 120
export const BAR = BEAT * 4
export const DUR = 8
export const SHOTS = [
  { id: 'a', t0: 0, t1: 3, kind: 'clip', asset: 'x.jpg' },
  { id: 'b', t0: 3, t1: 8, kind: 'clip', asset: 'y.jpg' }
]
export const NARRATION = [
  { id: 'v1', start: 0, end: 3, text: '第一句' },
  { id: 'v2', start: 3, end: 8, text: '第二句' }
]
export const CUES = [ { t: 3.1, sfx: 'impact' } ]
`

function setup(): { dir: string; studio: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-focus-'))
  const studio = join(dir, 'studio')
  mkdirSync(studio, { recursive: true })
  writeFileSync(join(studio, 'timeline.js'), TIMELINE)
  return { dir, studio, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const JPEG = `data:image/jpeg;base64,${Buffer.from('fake-jpeg-bytes').toString('base64')}`

test('停下来那一帧：秒命中镜头 / 旁白 / 音效 / 节拍，帧留在槽内', () => {
  clearFocus()
  const c = setup()
  try {
    const f = setFocus(
      {
        sec: 3.2,
        playing: false,
        source: 'pause',
        selected: { kind: 'shot', id: 'b' },
        frame: JPEG
      },
      c.dir,
      c.studio
    )
    assert.equal(f.revision, 1)
    assert.equal(f.pinned, true)
    assert.equal(f.shot?.id, 'b')
    assert.equal(f.narration?.text, '第二句')
    assert.deepEqual(f.cues, ['impact'])
    assert.equal(f.beat?.bpm, 120)
    assert.equal(f.beat?.index, 6)
    assert.equal(f.selected?.id, 'b')
    assert.equal(f.hasFrame, true)
    assert.equal(getFocusFrame(c.dir)?.toString(), 'fake-jpeg-bytes')
    assert.deepEqual(getFocus(c.dir), f)
    assert.equal(focusSchema.parse(f).dir, c.dir)
  } finally {
    clearFocus()
    c.cleanup()
  }
})

test('同一工程每停一次 revision 加一，换工程归零且旧焦点读不到', () => {
  clearFocus()
  const a = setup()
  const b = setup()
  try {
    const one = setFocus({ sec: 1, source: 'pause', frame: null }, a.dir, a.studio)
    const two = setFocus({ sec: 2, source: 'seek', frame: null }, a.dir, a.studio)
    assert.equal(one.revision, 1)
    assert.equal(two.revision, 2)
    assert.equal(getFocus(b.dir), null, '另一个工程不该读到本工程的焦点')
    const fresh = setFocus({ sec: 0, source: 'open', frame: null }, b.dir, b.studio)
    assert.equal(fresh.revision, 1, '换工程后计数从头开始')
    assert.equal(getFocus(a.dir), null, '切走之后旧焦点必须立刻失效')
  } finally {
    clearFocus()
    a.cleanup()
    b.cleanup()
  }
})

test('抓不到新帧时保留上一张，别让 AI 对着黑屏判断画面', () => {
  clearFocus()
  const c = setup()
  try {
    setFocus({ sec: 1, source: 'pause', frame: JPEG }, c.dir, c.studio)
    const next = setFocus({ sec: 5, source: 'seek', frame: null }, c.dir, c.studio)
    assert.equal(next.hasFrame, true)
    assert.equal(getFocusFrame(c.dir)?.toString(), 'fake-jpeg-bytes')
  } finally {
    clearFocus()
    c.cleanup()
  }
})

test('超时与清空后一律返回 null，不许模型猜位置', () => {
  clearFocus()
  const c = setup()
  const real = Date.now()
  let now = real
  const clock = mock.method(Date, 'now', () => now)
  try {
    setFocus({ sec: 4, source: 'pause', frame: null }, c.dir, c.studio)
    now = real + FOCUS_MAX_AGE_MS + 1000
    assert.equal(getFocus(c.dir), null)
    assert.equal(getFocusFrame(c.dir), null)
    now = real
    setFocus({ sec: 4, source: 'pause', frame: null }, c.dir, c.studio)
    assert.ok(getFocus(c.dir))
    clearFocus()
    assert.equal(getFocus(c.dir), null)
  } finally {
    clock.mock.restore()
    clearFocus()
    c.cleanup()
  }
})

test('没有 timeline.js 时只给位置，语义全空且不抛', () => {
  clearFocus()
  const dir = mkdtempSync(join(tmpdir(), 'takeone-focus-empty-'))
  try {
    const f = setFocus({ sec: 12, source: 'open', frame: null }, dir, join(dir, 'studio'))
    assert.equal(f.sec, 12)
    assert.equal(f.shot, null)
    assert.equal(f.narration, null)
    assert.deepEqual(f.cues, [])
    assert.equal(f.beat, null)
  } finally {
    clearFocus()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('格式化给模型的话：位置、混用规则、本轮有效、防误伤一句都不能少', () => {
  const c = setup()
  try {
    const f = setFocus(
      { sec: 3.2, source: 'pause', selected: null, frame: null },
      c.dir,
      c.studio
    ) as FocusSnapshot
    const note = formatFocusNote(f)
    assert.match(note, /3\.20s/)
    assert.match(note, /\[shot:b\]/)
    assert.match(note, /第二句/)
    assert.match(note, /impact/)
    assert.match(note, /BPM 120/)
    assert.match(note, /本轮有效/)
    assert.match(note, /焦点定「改哪里」，卡片定「改成什么样或参照谁」/)
    assert.match(note, /先用一句话确认再动手改/)
  } finally {
    clearFocus()
    c.cleanup()
  }
})

test('目录口径统一：同一工程换斜杠写法，焦点照样命中同一个槽', () => {
  clearFocus()
  const c = setup()
  try {
    setFocus({ sec: 3.2, source: 'pause', selected: null, frame: JPEG }, c.dir, c.studio)
    // Windows 下 AI/用户随手把 \ 写成 / 是同一个目录，焦点槽不许因此判「别的工程」
    const alt = c.dir.replace(/\\/g, '/')
    const got = getFocus(alt)
    assert.ok(got, '换写法取焦点必须命中')
    assert.equal(got?.sec, 3.2)
    assert.equal(getFocusFrame(alt)?.length, getFocusFrame(c.dir)?.length, '帧也同槽')
  } finally {
    clearFocus()
    c.cleanup()
  }
})
