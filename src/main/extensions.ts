/**
 * 参考库路由：GET /extensions 列可用参考库，GET /extensions/ref 读参考文件。
 * 参考库现在只有随包内置的风格图鉴，不需要下载、不参与出片；外部参考仓库的
 * 克隆/更新链路（本机 git + 镜像兜底）已整体移除，别再往这里加安装入口。
 * 白名单与截断统一在 agent/refs.ts，与内部 AI 的 read_ref 工具是同一份实现。
 */
import { fail, writeJson, type LoopbackApi } from './http.ts'
import { BUILTIN_STYLES_EXTENSION_ID, type CardExtension } from '../shared/extensions-registry.ts'
import { builtinStylesRoot, isBuiltinStylesRoot } from './skills/library.ts'
import { readRefFile } from './agent/refs.ts'

export interface ExtensionsCtx {
  userDataDir: string
  /** 包内路径：内置风格图鉴的白名单根 */
  appPath?: string
}

export function registerExtensionRoutes(api: LoopbackApi, ctx: ExtensionsCtx): void {
  const libs = (): Promise<CardExtension[]> => installedCardExtensions(ctx.appPath)

  api.register('GET', '/extensions', (_req, res) => {
    libs()
      .then((r) => writeJson(res, 200, r))
      .catch((e) => fail(res, e))
  })

  /**
   * 参考文件读：`read_ref` 的 HTTP 面，给 MCP 桥用。
   * 白名单与截断都在 agent/refs.ts，与内部 AI 的那条工具是同一份实现；
   * 这里只是把 query 变成入参，并明确「不把工程根算进白名单」（工程内文件走 /studio/source）。
   */
  api.register('GET', '/extensions/ref', async (req, res) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const installed = await libs().catch(() => [])
      const r = readRefFile({
        installed,
        userDataDir: ctx.userDataDir,
        appPath: ctx.appPath,
        projectDir: null,
        extension: q.get('extension') ?? '',
        path: q.get('path') ?? ''
      })
      if (!r.ok) {
        writeJson(res, 400, { error: r.error })
        return
      }
      writeJson(res, 200, r)
    } catch (e) {
      fail(res, e)
    }
  })
}

/** 任务卡注入 + /extensions 同源：目前只有随包内置的风格图鉴这一项 */
export async function installedCardExtensions(appPath?: string): Promise<CardExtension[]> {
  const list: CardExtension[] = []
  if (appPath) {
    const builtin = builtinStylesRoot(appPath)
    if (isBuiltinStylesRoot(builtin))
      list.push({
        id: BUILTIN_STYLES_EXTENSION_ID,
        name: '内置风格图鉴',
        dir: builtin,
        note:
          '海量风格卡的 style.json 与 STYLE.md 原文（MIT 文本，随应用内置，无需安装；含 99 张上游风格与 1 张自建模板）。' +
          '**先读 CORE.json 的 28 张默认精选**（slug 与中文名）挑方向；用户明确要更冷门/更具体的质感时，再读 INDEX.md 看全量风格表。' +
          '选定后用 read_ref 读 styles/<slug>/FLASH.md（实现手册：5 条视觉判据 + STYLE_LOCK + 分层画法 + 两段范例 + 融合接口 + 自检清单）照着实现；STYLE.md 只作气质参考'
      })
  }
  return list
}
