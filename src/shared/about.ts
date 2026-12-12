/**
 * 「关于」页的单源数据（纯数据 + 契约，node-free）：应用版本、仓库地址、第三方组件引用。
 * 版本号有两类：应用版本与运行时来自主进程 `app.getVersion()` / `process.versions`；
 * 第三方的版本在路由里现读（内置技能读 manifest.json，npm 包读 node_modules 的 package.json），
 * 读不到就缺省——这里只定结构与静态兜底值。
 */
import { z } from 'zod'

/** 关于页展示的项目仓库地址（版本检查走 /system/update-check，不再靠人工对主页版本号） */
export const TAKEONE_REPO_URL = 'https://github.com/lejlm233/takeone'

/** 开发者署名（启动页右下角与「关于」页共用，单源） */
export const TAKEONE_DEVELOPER = 'LUXI'

export interface ThirdPartyItem {
  name: string
  version?: string
  url: string
  license: string
  note: string
}

/**
 * 内置/关键第三方清单（关于页展示）。版本缺省 = 路由运行时补，读不到就空。
 * 许可口径与 resources/lemo-styles/ATTRIBUTION.md 同源：lemo-opuscar 文本 = MIT，
 * 海报 = CC BY 4.0（上游明文允许分发，此处即署名）；随包海报缩放到 960×540 并转 WebP。
 */
export const THIRDPARTY_ITEMS: ThirdPartyItem[] = [
  {
    name: 'motion-showreel',
    version: '0.2.0',
    url: 'https://github.com/ConardLi/garden-skills',
    license: 'MIT',
    note: '内置出片引擎：代码渲染视频技能（garden-skills 项目），完整随包分发，无外置安装'
  },
  {
    name: 'lemo-opuscar',
    url: 'https://github.com/lemomo-ai/lemo-opuscar',
    license: 'MIT · CC BY 4.0',
    note: '内置风格图鉴：海量风格卡文本（MIT；含 99 张上游风格与 1 张自建模板）+ 28 张默认精选 + 99 张 960×540 WebP 海报（CC BY 4.0，署名 LemoLab），见 resources/lemo-styles/ATTRIBUTION.md'
  },
  {
    name: 'pi-agent-core / pi-ai',
    version: '1.5.0',
    url: 'https://github.com/earendil-works/pi',
    license: 'MIT',
    note: '内部 AI（鹿溪）的底层 agent 运行时与模型调用'
  },
  {
    name: 'Electron',
    url: 'https://www.electronjs.org/',
    license: 'MIT',
    note: '桌面应用框架'
  },
  {
    name: 'React',
    url: 'https://react.dev/',
    license: 'MIT',
    note: '界面框架'
  }
]

export const aboutSchema = z.object({
  appName: z.string(),
  developer: z.string(),
  version: z.string(),
  repoUrl: z.string(),
  runtime: z.object({
    electron: z.string(),
    node: z.string(),
    chrome: z.string(),
    platform: z.string()
  }),
  thirdParty: z.array(
    z.object({
      name: z.string(),
      version: z.string().optional(),
      url: z.string(),
      license: z.string(),
      note: z.string()
    })
  )
})
export type AboutInfo = z.infer<typeof aboutSchema>
