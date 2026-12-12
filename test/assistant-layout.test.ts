/**
 * 鹿溪助手悬浮按钮 / 浮窗的几何关系：面板永远与按钮「同角对齐」。
 *
 * 这条测试锁的是用户实测出来的那个 bug：按钮挪到别处，面板还从左上角长出来，
 * 两个位置各记一套坐标，收起后按钮又跳回右下角。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FAB,
  PANEL_W,
  clampFab,
  cornerOfFab,
  cornerOfPanel,
  dragFab,
  dragPanel,
  fabFromPanel,
  panelFromFab,
  panelHeight,
  settleDrag,
  type Pos,
  type Viewport
} from '../src/renderer/src/lib/assistant-layout.ts'

const VP: Viewport = { width: 1440, height: 900 }
const H = panelHeight(VP)

/** 面板右下角与按钮右下角重合 */
function sameCorner(fab: Pos, panel: Pos): void {
  assert.equal(panel.x + PANEL_W, fab.x + FAB, '水平方向共用同一条边')
  assert.equal(panel.y + H, fab.y + FAB, '垂直方向共用同一条边')
}

test('按钮在右下角：面板右下角贴按钮（默认形态）', () => {
  const fab = clampFab({ x: VP.width - FAB - 24, y: VP.height - FAB - 32 }, VP)
  const corner = cornerOfFab(fab, VP)
  assert.deepEqual(corner, { left: false, top: false }, '右下角')
  const panel = panelFromFab(fab, corner, VP, H)
  sameCorner(fab, panel)
  assert.ok(panel.x + PANEL_W <= VP.width, '面板不出右边')
  assert.ok(panel.y >= 0, '面板不出上边')
})

test('按钮挪到右上角：面板右上角贴按钮，不再从左上长出来', () => {
  const fab = clampFab({ x: VP.width - FAB - 24, y: 24 }, VP)
  const corner = cornerOfFab(fab, VP)
  assert.deepEqual(corner, { left: false, top: true }, '右上角')
  const panel = panelFromFab(fab, corner, VP, H)
  assert.equal(panel.x + PANEL_W, fab.x + FAB, '右边对齐')
  assert.equal(panel.y, fab.y, '顶边对齐')
  assert.ok(panel.x >= 0 && panel.y + H <= VP.height, '面板整块在视口内')
})

test('按钮挪到左上角：面板左上角贴按钮', () => {
  const fab = clampFab({ x: 24, y: 24 }, VP)
  const corner = cornerOfFab(fab, VP)
  assert.deepEqual(corner, { left: true, top: true })
  const panel = panelFromFab(fab, corner, VP, H)
  assert.deepEqual(panel, { x: fab.x, y: fab.y })
})

test('面板拖到左下：收起后按钮落在左下角', () => {
  const panel = { x: 24, y: VP.height - H - 24 }
  const corner = cornerOfPanel(panel, VP, H)
  assert.deepEqual(corner, { left: true, top: false })
  const fab = fabFromPanel(panel, corner, VP, H)
  assert.equal(fab.x, panel.x, '按钮贴面板左边')
  assert.equal(fab.y + FAB, panel.y + H, '按钮贴面板底边')
})

test('面板 → 按钮 → 面板 是恒等变换（不贴边时）', () => {
  const panel = { x: 400, y: 200 }
  for (const corner of [
    { left: true, top: true },
    { left: true, top: false },
    { left: false, top: true },
    { left: false, top: false }
  ]) {
    const fab = fabFromPanel(panel, corner, VP, H)
    const back = panelFromFab(fab, corner, VP, H)
    assert.deepEqual(back, panel, `角位 ${JSON.stringify(corner)} 往返一致`)
  }
})

test('窄视口：按钮与面板都夹在视口里，不越界', () => {
  const small: Viewport = { width: 420, height: 520 }
  const h = panelHeight(small)
  assert.equal(h, 390, '面板高度取视口 75%')
  const fab = clampFab({ x: 9999, y: 9999 }, small)
  assert.equal(fab.x, small.width - FAB - 8)
  assert.equal(fab.y, small.height - FAB - 8)
  const panel = panelFromFab(fab, cornerOfFab(fab, small), small, h)
  assert.ok(panel.x >= 8, '面板不出左边')
  assert.ok(panel.y >= 8, '面板不出上边')
  assert.ok(panel.y + h <= small.height, '面板不出下边')
})

test('面板高度随视口收敛：矮窗口不低于 240，高窗口不超过 640', () => {
  assert.equal(panelHeight({ width: 1000, height: 200 }), 240)
  assert.equal(panelHeight({ width: 1000, height: 4000 }), 640)
})

test('拖面板：面板左上角严格跟手（角位冻结，中途不跳）', () => {
  // 从右下角形态抓起，拖到屏幕左上：拖动全程角位都是右下，面板不跨中线跳变
  const start = panelFromFab(
    clampFab({ x: VP.width - FAB - 24, y: VP.height - FAB - 32 }, VP),
    {
      left: false,
      top: false
    },
    VP,
    H
  )
  const grab = { x: 120, y: 16 }
  // 落点都在夹边范围内（面板高 640，顶边最多到 252），所以能逐点核对「左上角 = 指针 - 抓取偏移」
  for (const pointer of [
    { x: 800, y: 200 },
    { x: 400, y: 260 },
    { x: 200, y: 120 }
  ]) {
    const frame = dragPanel(pointer, grab, { left: false, top: false }, VP, H)
    assert.deepEqual(
      frame.panel,
      { x: pointer.x - grab.x, y: pointer.y - grab.y },
      '面板左上角等于指针减去抓取偏移'
    )
  }
  // 抓取偏移就是「指针 - 面板左上角」，所以指针不动时面板也不动
  const still = dragPanel(
    { x: start.x + grab.x, y: start.y + grab.y },
    grab,
    { left: false, top: false },
    VP,
    H
  )
  assert.deepEqual(still.panel, start)
})

test('拖面板到左上后松手：面板原地不动，按钮锚点跟到左上角', () => {
  const grab = { x: 120, y: 16 }
  const pointer = { x: 240, y: 60 }
  const frame = dragPanel(pointer, grab, { left: false, top: false }, VP, H)
  const settled = settleDrag('panel', frame, VP, H)
  assert.deepEqual(settled.corner, { left: true, top: true }, '角位重判为左上')
  assert.deepEqual(settled.fab, { x: frame.panel.x, y: frame.panel.y }, '按钮贴面板左上角')
  // 关键回归：收起后按钮不再回右下角，重新打开面板也从左上长出来
  assert.deepEqual(panelFromFab(settled.fab, settled.corner, VP, H), frame.panel, '面板原地不动')
})

test('拖按钮：按钮跟手，面板按冻结角位贴着按钮长出来', () => {
  const grab = { x: 28, y: 28 }
  // 落点选在「面板整块放得下」的位置，才谈得上贴边关系（贴边会被 clamp 挪开）
  const pointer = { x: 1300, y: 700 }
  const frame = dragFab(pointer, grab, { left: false, top: false }, VP, H)
  assert.deepEqual(frame.fab, { x: pointer.x - grab.x, y: pointer.y - grab.y }, '按钮左上角跟手')
  assert.equal(frame.panel.x + PANEL_W, frame.fab.x + FAB, '面板仍贴按钮右边')
  assert.equal(frame.panel.y + H, frame.fab.y + FAB, '面板仍贴按钮底边')
})

test('拖按钮松手：按钮停在松手处不跳，角位按落点重判', () => {
  const frame = dragFab({ x: 1300, y: 40 }, { x: 28, y: 28 }, { left: false, top: false }, VP, H)
  const settled = settleDrag('fab', frame, VP, H)
  assert.deepEqual(settled.fab, frame.fab, '按钮不回弹')
  assert.deepEqual(settled.corner, { left: false, top: true }, '右上角')
  assert.equal(panelFromFab(settled.fab, settled.corner, VP, H).y, settled.fab.y, '面板顶边贴按钮')
})

test('拖到视口外：按钮与面板都被夹回视口内', () => {
  const frame = dragFab({ x: -500, y: -500 }, { x: 0, y: 0 }, { left: false, top: false }, VP, H)
  assert.deepEqual(frame.fab, { x: 8, y: 8 })
  const settled = settleDrag('fab', frame, VP, H)
  assert.deepEqual(settled.corner, { left: true, top: true })
  const panel = panelFromFab(settled.fab, settled.corner, VP, H)
  assert.ok(panel.x >= 0 && panel.y >= 0, '面板不出左上边')
  const far = dragPanel({ x: 9999, y: 9999 }, { x: 0, y: 0 }, { left: true, top: true }, VP, H)
  assert.ok(far.panel.x + PANEL_W <= VP.width, '面板不出右边')
  assert.ok(far.panel.y + H <= VP.height, '面板不出下边')
  assert.ok(far.fab.x <= VP.width - FAB && far.fab.y <= VP.height - FAB, '按钮不出右下边')
})
