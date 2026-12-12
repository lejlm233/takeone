/**
 * GET /system/about：「关于」页的后端单点。版本号与运行时信息在这里现采，
 * 第三方清单的单源数据在 shared/about.ts（本文件只补真实版本，读不到就落回静态值）。
 * node:test 不覆盖（依赖 Electron app 形状）；纯读无副作用。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJson, type LoopbackApi } from './http.ts'
import { TAKEONE_DEVELOPER, TAKEONE_REPO_URL, THIRDPARTY_ITEMS } from '../shared/about.ts'
import { defaultShowreelRoot } from './skills/locate.ts'

/** 从包目录读 version 字段；读不到返回 undefined（asar 内文件 Electron 主进程可直读） */
function pkgVersion(base: string, ...seg: string[]): string | undefined {
  try {
    return String(
      (JSON.parse(readFileSync(join(base, ...seg, 'package.json'), 'utf8')) as { version?: string })
        .version
    )
  } catch {
    return undefined
  }
}

/** 内置技能的 manifest.json 版本 */
function skillVersion(root: string): string | undefined {
  try {
    return String(
      (JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { version?: string })
        .version
    )
  } catch {
    return undefined
  }
}

export function registerAboutRoute(
  api: LoopbackApi,
  app: { getVersion(): string; isPackaged: boolean; getAppPath(): string }
): void {
  api.register('GET', '/system/about', (_req, res) => {
    const appPath = app.getAppPath()
    const third = THIRDPARTY_ITEMS.map((item) => {
      const next = { ...item }
      if (item.name === 'motion-showreel') {
        const v = skillVersion(defaultShowreelRoot())
        if (v) next.version = v
      } else if (item.name === 'pi-agent-core / pi-ai') {
        const v = pkgVersion(appPath, 'node_modules', '@earendil-works', 'pi-agent-core')
        if (v) next.version = v
      } else if (item.name === 'Electron') {
        next.version = process.versions.electron
      } else if (item.name === 'React') {
        const v = pkgVersion(appPath, 'node_modules', 'react')
        if (v) next.version = v
      }
      return next
    })
    writeJson(res, 200, {
      appName: 'TakeOne 启镜',
      developer: TAKEONE_DEVELOPER,
      version: app.getVersion(),
      repoUrl: TAKEONE_REPO_URL,
      runtime: {
        electron: process.versions.electron ?? '',
        node: process.versions.node ?? '',
        chrome: process.versions.chrome ?? '',
        platform: `${process.platform}-${process.arch}`
      },
      thirdParty: third
    })
  })
}
