/**
 * 鹿溪助手悬浮按钮 / 浮窗的定位几何（纯函数，便于单测）。
 *
 * 只维护一个锚点：按钮左上角。面板位置由「按钮 + 角位」推导，两者共用同一个角点，
 * 所以按钮在右下 → 面板右下角贴按钮；按钮在右上 → 面板右上角贴按钮，永远不会跑到对角。
 */

export interface Pos {
  x: number
  y: number
}
/** 贴屏幕哪一角：默认右下（left=false, top=false） */
export interface Corner {
  left: boolean
  top: boolean
}
export interface Box {
  width: number
  height: number
}
/** 视口尺寸：测试里传假值，运行时传 window.innerWidth / innerHeight */
export interface Viewport {
  width: number
  height: number
}

/** 悬浮按钮边长（与 h-14 / w-14 对齐） */
export const FAB = 56
/** 面板宽度（与 w-[360px] 对齐） */
export const PANEL_W = 360
/** 贴边留白 */
export const MARGIN = 8

/** 面板高度：最多 640，最多占视口 75%，最少 240 */
export function panelHeight(vp: Viewport): number {
  return Math.max(240, Math.min(640, vp.height * 0.75))
}

export function clampFab(p: Pos, vp: Viewport): Pos {
  return {
    x: Math.min(Math.max(MARGIN, p.x), Math.max(MARGIN, vp.width - FAB - MARGIN)),
    y: Math.min(Math.max(MARGIN, p.y), Math.max(MARGIN, vp.height - FAB - MARGIN))
  }
}

export function clampPanel(p: Pos, vp: Viewport, height: number): Pos {
  return {
    x: Math.min(Math.max(MARGIN, p.x), Math.max(MARGIN, vp.width - PANEL_W - MARGIN)),
    y: Math.min(Math.max(MARGIN, p.y), Math.max(MARGIN, vp.height - height - MARGIN))
  }
}

/** 按钮落在屏幕哪半边：松手后据此定角位 */
export function cornerOfFab(fab: Pos, vp: Viewport): Corner {
  return {
    left: fab.x + FAB / 2 < vp.width / 2,
    top: fab.y + FAB / 2 < vp.height / 2
  }
}

/** 面板落在屏幕哪半边：拖面板松手后据此定角位（面板拖到右上，按钮就跟着去右上） */
export function cornerOfPanel(panel: Pos, vp: Viewport, height: number): Corner {
  return {
    left: panel.x + PANEL_W / 2 < vp.width / 2,
    top: panel.y + height / 2 < vp.height / 2
  }
}

/** 按钮位置 → 面板左上角：面板从按钮这一侧长出来，角对角对齐 */
export function panelFromFab(fab: Pos, corner: Corner, vp: Viewport, height: number): Pos {
  return clampPanel(
    {
      x: corner.left ? fab.x : fab.x + FAB - PANEL_W,
      y: corner.top ? fab.y : fab.y + FAB - height
    },
    vp,
    height
  )
}

/** 面板左上角 → 按钮位置：按钮贴在面板靠近屏幕那一侧的角上 */
export function fabFromPanel(panel: Pos, corner: Corner, vp: Viewport, height: number): Pos {
  return clampFab(
    {
      x: corner.left ? panel.x : panel.x + PANEL_W - FAB,
      y: corner.top ? panel.y : panel.y + height - FAB
    },
    vp
  )
}

/** 拖动过程中的一组位置：面板与按钮一起给出，避免两者各算一遍算岔 */
export interface DragFrame {
  fab: Pos
  panel: Pos
}

/** 拖按钮：按钮跟手，面板由新锚点按冻结的角位推导（拖动中角位不变，面板不会跳到对角） */
export function dragFab(
  pointer: Pos,
  grab: Pos,
  corner: Corner,
  vp: Viewport,
  height: number
): DragFrame {
  const fab = clampFab({ x: pointer.x - grab.x, y: pointer.y - grab.y }, vp)
  return { fab, panel: panelFromFab(fab, corner, vp, height) }
}

/** 拖面板：面板左上角跟手，锚点反算；角位冻结，所以跨中线时面板不会跳 */
export function dragPanel(
  pointer: Pos,
  grab: Pos,
  corner: Corner,
  vp: Viewport,
  height: number
): DragFrame {
  const panel = clampPanel({ x: pointer.x - grab.x, y: pointer.y - grab.y }, vp, height)
  return { panel, fab: fabFromPanel(panel, corner, vp, height) }
}

/**
 * 松手后重判角位，并给出最终的按钮锚点。
 *
 * - 拖面板：面板原地不动，只把锚点换算到新角位（下次打开就从面板那一角长出来）。
 * - 拖按钮：按钮停在用户松手处，不为了「回角」再跳一下。
 */
export function settleDrag(
  target: 'fab' | 'panel',
  frame: DragFrame,
  vp: Viewport,
  height: number
): { corner: Corner; fab: Pos } {
  const corner =
    target === 'panel' ? cornerOfPanel(frame.panel, vp, height) : cornerOfFab(frame.fab, vp)
  const fab = target === 'panel' ? fabFromPanel(frame.panel, corner, vp, height) : frame.fab
  return { corner, fab }
}
