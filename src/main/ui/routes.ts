/**
 * UI 上下文的 HTTP 面：渲染进程上报，助手 / 外置 AI 读同一份。
 * 只经回环、不碰磁盘、不写任何业务数据。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { uiContextInputSchema } from '../../shared/ui-context.ts'
import { fail, readJsonBody, writeJson, type LoopbackApi } from '../http.ts'
import type { UiContextStore } from './context.ts'

export function registerUiRoutes(api: LoopbackApi, store: UiContextStore): void {
  api.register('POST', '/ui/context', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const input = uiContextInputSchema.parse(await readJsonBody(req))
      writeJson(res, 200, { ok: true, context: store.set(input) })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/ui/context', (_req: IncomingMessage, res: ServerResponse) => {
    writeJson(res, 200, { context: store.get() })
  })
}
