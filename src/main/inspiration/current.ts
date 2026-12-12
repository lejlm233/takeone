/**
 * 当前灵感槽：用户此刻在灵感库弹窗里选中了哪一条。
 *
 * 仿 studio/focus.ts 的口径：纯内存、不落盘、30 分钟过期，应用一关自然消失。
 * 外部 AI 说「把这条的大纲改三段」时，靠 MCP 的 get_current_inspiration 读这个槽才知道
 * 改的是哪条；没槽或槽过期就要求先问，绝不让它猜 id。
 * 灵感被删掉也算失效：GET 时会连带校验库里还有没有这一条。
 */
import { inspirationCurrentInputSchema } from '../../shared/inspirations.ts'

export const CURRENT_INSPIRATION_MAX_AGE_MS = 30 * 60_000

interface Slot {
  id: string
  title: string
  capturedAt: number
}

let slot: Slot | null = null

export function setCurrentInspiration(raw: unknown): Slot {
  const input = inspirationCurrentInputSchema.parse(raw)
  slot = { id: input.id, title: input.title, capturedAt: Date.now() }
  return slot
}

export function getCurrentInspiration(): (Slot & { ageMs: number }) | null {
  if (!slot) return null
  const ageMs = Date.now() - slot.capturedAt
  if (ageMs > CURRENT_INSPIRATION_MAX_AGE_MS) {
    slot = null
    return null
  }
  return { ...slot, ageMs }
}

export function clearCurrentInspiration(): void {
  slot = null
}
