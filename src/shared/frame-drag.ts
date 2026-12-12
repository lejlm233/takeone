/**
 * 「把监视器这一帧拖进指令框」的载荷单源（界面回归二次修订，2026-11-05）。
 *
 * 拖动端 `Monitor.tsx` 与接收端 `CommandInput.tsx` 共读这一份，避免两边各写一套 JSON 形状：
 * - 自定义 MIME `application/x-takeone-frame` 带 `{sec, shotId}`，用来在卡片上写出镜头名；
 * - `text/plain` 兜底必须是**合法 token** `[frame:6.3]`。早先兜底写的是「镜头 wave @ 6.3s」
 *   这句人话，一旦 Electron 把自定义 MIME 过滤掉，指令框的 TOKEN_ONLY_RE 不认，整次拖拽静默失败。
 * - 落卡是 `[frame:秒数]` 时间引用，秒数直接进复制给 AI 的文本；`shotId` 只做卡片显示，
 *   不进 token——AI 有技能源码，给它精确的秒比给它镜头 id 更有用。
 *
 * node-free，单测直跑。
 */
import type { CommandRef } from './command-draft.ts'
import { serializeToken } from './command-tokens.ts'

export const FRAME_DRAG_MIME = 'application/x-takeone-frame'

export interface FrameDragPayload {
  /** 播放头所在秒数（两位小数） */
  sec: number
  /** 这一秒落在哪个镜头里；没解析出时间轴/落在间隙时为 null */
  shotId: string | null
}

/** 坏载荷一律回 null：不把 NaN / 负数 / 控制字符送进指令框 */
export function normalizeFrameDrag(raw: unknown): FrameDragPayload | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (typeof o.sec !== 'number' || !Number.isFinite(o.sec) || o.sec < 0) return null
  const sec = Number(o.sec.toFixed(2))
  const shotId =
    typeof o.shotId === 'string' &&
    o.shotId.trim() !== '' &&
    [...o.shotId].every((ch) => ch.charCodeAt(0) >= 0x20)
      ? o.shotId
      : null
  return { sec, shotId }
}

/** text/plain 兜底：即使自定义 MIME 被过滤，指令框也能按 token 落卡 */
export function frameDragText(payload: FrameDragPayload): string {
  return serializeToken('frame', String(payload.sec))
}

/** 拖帧落成的行内引用卡 */
export function frameDragRef(payload: FrameDragPayload): CommandRef {
  return {
    kind: 'frame',
    value: String(payload.sec),
    label: payload.shotId
      ? `镜头 ${payload.shotId} · 第 ${payload.sec.toFixed(1)}s`
      : `第 ${payload.sec.toFixed(1)}s 这一帧`,
    atSec: payload.sec
  }
}
