/**
 * 参考库与运行时页守卫（2026-11-10）：外部参考仓库的可安装拓展已整体移除，
 * 别让它在某次改动里悄悄回来；设置页「运行时」必须给出可点的下载按钮。
 * 与 splash.test.ts 的品牌纯净守卫同款做法：读文件文本点名，不靠运行时行为猜。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LoopbackApi } from '../src/main/http.ts'
import { registerExtensionRoutes, installedCardExtensions } from '../src/main/extensions.ts'
import {
  BUILTIN_STYLES_EXTENSION_ID,
  cardExtensionListSchema
} from '../src/shared/extensions-registry.ts'
import { DEP_REGISTRY } from '../src/main/setup/deps.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')

const PRODUCT_FILES = [
  'AGENT.md',
  'README.md',
  'mcp/index.ts',
  'src/shared/extensions-registry.ts',
  'src/shared/agent-contract.ts',
  'src/shared/prompt-cards.ts',
  'src/main/extensions.ts',
  'src/main/index.ts',
  'src/renderer/src/pages/SettingsPage.tsx',
  'src/renderer/src/lib/projects.ts'
]

test('移除的外部参考仓库拓展：产品文件里不再有名字与仓库地址', () => {
  const banned = /img2threejs|github\.com\/img2threejs/i
  const hits = PRODUCT_FILES.filter((f) => banned.test(read(f)))
  assert.deepEqual(hits, [], `这些文件还残留已移除的拓展：${hits.join('、')}`)
})

test('参考库注册表只剩内置风格图鉴，不再有安装契约', () => {
  const src = read('src/shared/extensions-registry.ts')
  for (const dead of [
    'EXTENSIONS',
    'extensionSpecOf',
    'extensionRecordSchema',
    'extensionListSchema'
  ])
    assert.ok(!src.includes(dead), `安装契约 ${dead} 不该还在`)
  assert.ok(src.includes(BUILTIN_STYLES_EXTENSION_ID))
})

test('参考库路由只保留列与读，不注册克隆/更新入口', () => {
  const api = new LoopbackApi()
  registerExtensionRoutes(api, { userDataDir: ROOT, appPath: ROOT })
  const routes = api.listRoutes().map((r) => r.split(' ')[1])
  assert.ok(routes.includes('/extensions'))
  assert.ok(routes.includes('/extensions/ref'))
  assert.ok(!routes.includes('/extensions/install'))
  assert.ok(!routes.includes('/extensions/update'))
})

test('内置风格图鉴仍能被 list_extensions 列出来（AI 定调的弹药没丢）', async () => {
  const list = await installedCardExtensions(ROOT)
  assert.equal(list.length, 1)
  assert.equal(list[0].id, BUILTIN_STYLES_EXTENSION_ID)
  assert.equal(cardExtensionListSchema.safeParse(list).success, true)
})

test('设置页「运行时」：清单由探针驱动，未下载项才有下载按钮', () => {
  const page = read('src/renderer/src/pages/SettingsPage.tsx')
  assert.ok(page.includes("label: '运行时'"), '导航项要叫「运行时」，不带拓展')
  assert.ok(!page.includes('能力拓展'), '能力拓展区不该还在')
  assert.ok(page.includes('需要下载的运行时'))
  assert.ok(page.includes('setupStatus?.deps.map'), '清单必须由探针结果驱动')
  assert.ok(page.includes('data-testid="runtime-download"'), '未下载项要有下载按钮')
  assert.ok(page.includes('streamInstall'), '下载按钮必须接 SSE 安装器')
  assert.ok(page.includes('!d.present'), '只有未下载项才给按钮')
  assert.ok(DEP_REGISTRY.length > 0, '运行时清单单一真源不能空')
  assert.ok(
    DEP_REGISTRY.every((d) => d.kind === 'browser' || d.binaries.length > 0),
    'binaries 类运行时必须写明要找的可执行文件；浏览器类走两段探测'
  )
})
