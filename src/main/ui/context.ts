/**
 * UI 上下文槽：渲染进程上报的即时状态，主进程内存单例。
 * 只留最后一份，不落盘、不广播；读的人（助手工具 / GET /ui/context）自己判过期。
 */
import { UI_CONTEXT_TTL_MS, uiContextSchema, type UiContext } from '../../shared/ui-context.ts'

export class UiContextStore {
  private latest: UiContext | null = null

  set(input: Omit<UiContext, 'reportedAt'>): UiContext {
    const parsed = uiContextSchema.parse({ ...input, reportedAt: Date.now() })
    this.latest = parsed
    return parsed
  }

  /** 过期一律当不知道：AI 拿着旧状态行动比明说不知道更糟 */
  get(now = Date.now()): UiContext | null {
    if (!this.latest) return null
    if (now - this.latest.reportedAt > UI_CONTEXT_TTL_MS) return null
    return this.latest
  }

  clear(): void {
    this.latest = null
  }
}
