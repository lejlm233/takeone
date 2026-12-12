/**
 * 灵感标签的风格白名单 + 弹窗会话显示：
 * 内部 AI 最容易犯的错是「照着气质自己编一个 slug」，落盘后首页风格卡跳不过去。
 * 这里钉住三件事：清单从库里读、写入时挡回并给候选、弹窗会话真的按左右气泡 + 思考中渲染。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LoopbackApi } from '../src/main/http.ts'
import { InspirationStore } from '../src/main/inspiration/store.ts'
import { registerInspirationRoutes } from '../src/main/inspiration/routes.ts'
import {
  styleChoices,
  styleChoicesNote,
  styleSlugProblem
} from '../src/main/inspiration/style-guard.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('风格清单从内置库里读：真 slug 能列出来，且带中文名与分类', () => {
  const choices = styleChoices(ROOT)
  assert.ok(choices.length >= 60, `内置库应有几十张卡，实际 ${choices.length}`)
  const artDeco = choices.find((c) => c.slug === 'art-deco')
  assert.ok(artDeco, 'art-deco 应在清单里')
  assert.ok(artDeco.cn.length > 0, '中文名要读出来，AI 靠它判断选哪个')
  assert.ok(artDeco.categoryCn.length > 0)
})

test('清单文本按分类分组，并明确写「只能取下面这些」', () => {
  const note = styleChoicesNote(styleChoices(ROOT))
  assert.match(note, /只能取下面这些/)
  assert.match(note, /art-deco（/)
  assert.match(note, /传 null 留空/)
})

test('校验：库里的 slug 放行，自编的挡回并给出最接近的几个', () => {
  const choices = styleChoices(ROOT)
  assert.equal(styleSlugProblem(choices, 'art-deco'), null)
  assert.equal(styleSlugProblem(choices, null), null, '没选风格不算错')
  assert.equal(styleSlugProblem(choices, undefined), null)

  const bad = styleSlugProblem(choices, 'moody-night-city')
  assert.ok(bad, '库里没有的 slug 必须被挡')
  assert.match(bad!, /moody-night-city/)
  assert.match(bad!, /不要自己编/)
  assert.match(bad!, /传 null/, '要告诉它不想指定风格时怎么退')
  assert.match(bad!, /city-symphony/, '共有词 city 的才是真近似，别按字母表报 art-deco')
})

test('候选按共有词排序：编得越像，越能一眼找到该换成哪个', () => {
  const choices = styleChoices(ROOT)
  const dawn = styleSlugProblem(choices, 'dawn-city-documentary')
  assert.ok(dawn)
  assert.match(dawn!, /最接近的是/)
  assert.match(dawn!, /city-symphony/, '清晨城市 -> 城市交响，真近似的要排进来')

  /* 一个共有词都没有时不许硬说「最接近」，改口说「库里现有的」 */
  const nada = styleSlugProblem(choices, 'zzz')
  assert.ok(nada)
  assert.match(nada!, /库里现有的比如/)
  assert.equal(/最接近的是/.test(nada!), false, '没有近似项就别声称近似')
})

test('库读不到时一律放行：不能因为一个坏目录把带标签的写入全拒掉', () => {
  assert.equal(styleSlugProblem([], 'whatever-slug'), null)
  assert.equal(styleChoicesNote([]), '')
  assert.deepEqual(styleChoices(undefined), [])
})

test('写路由：编出来的风格 slug 回 400 并点名候选，库里的照常写进去', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-insp-style-'))
  const api = new LoopbackApi()
  registerInspirationRoutes(api, new InspirationStore(dir), { appPath: ROOT })
  const port = await api.listen()
  const post = (body: unknown): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/inspirations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  try {
    const created = await post({
      action: 'add',
      draft: { title: '海边夜跑', outline: '', shots: [] }
    })
    assert.equal(created.status, 200)
    const lib = (await created.json()) as { items: { id: string }[] }
    const id = lib.items[0].id

    const rejected = await post({
      action: 'patch',
      id,
      patch: { tags: { styleSlug: 'moody-night-city' } }
    })
    assert.equal(rejected.status, 400)
    const body = (await rejected.json()) as { error?: string }
    assert.match(body.error ?? '', /没有.*moody-night-city/)
    assert.match(
      body.error ?? '',
      /art-deco|ascii-crt|city-symphony/,
      '错误里要带候选，AI 当轮就能改对'
    )

    const accepted = await post({
      action: 'patch',
      id,
      patch: { tags: { styleSlug: 'art-deco' } }
    })
    assert.equal(accepted.status, 200)
    const okLib = (await accepted.json()) as { items: { tags: { styleSlug: string } }[] }
    assert.equal(okLib.items[0].tags.styleSlug, 'art-deco')
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('灵感弹窗不再有对话栏：读写统一交给全局鹿溪助手', () => {
  const modal = readFileSync(join(ROOT, 'src/renderer/src/components/InspirationModal.tsx'), 'utf8')
  assert.doesNotMatch(modal, /灵感会话\{/, '弹窗右侧会话栏已移除')
  assert.match(modal, /交给鹿溪助手/, '出口改成把这条灵感交给全局助手')
  // 只看最后一帧会漏掉回执（一个网络包常带好几帧），界面就「不动」
  assert.match(modal, /f\.type === 'tool_result' && f\.ok && \/inspiration\//)
  assert.match(modal, /setInterval\(\(\) => void refreshLibrary\(\), 1500\)/, '跑着时要慢轮询兜底')
})

test('首页没有对话栏；编辑器指令框仍封最大行数，长诉求在框内滚', () => {
  const home = readFileSync(join(ROOT, 'src/renderer/src/pages/HomePage.tsx'), 'utf8')
  const studio = readFileSync(join(ROOT, 'src/renderer/src/pages/StudioPage.tsx'), 'utf8')
  const app = readFileSync(join(ROOT, 'src/renderer/src/App.tsx'), 'utf8')
  const fab = readFileSync(join(ROOT, 'src/renderer/src/components/LuxiAssistant.tsx'), 'utf8')
  assert.doesNotMatch(home, /<CommandInput/, '首页对话面板已去掉')
  assert.match(home, /assistantFeed/, '灵感带入改交给全局助手')
  assert.match(app, /<LuxiAssistant \/>/, '助手挂在页面切换之外，所有页面常驻')
  assert.match(fab, /dragging/, '助手浮窗可拖拽')
  assert.match(fab, /FAB_POS_KEY/, '悬浮按钮位置独立持久化')
  assert.match(fab, /target: 'fab'/, '按钮本身也能拖')
  assert.match(fab, /target: 'panel'/, '面板仍各自记位置')
  assert.match(studio, /maxRows=\{8\}/, '编辑器指令框仍封顶，长诉求在框内滚')
})
