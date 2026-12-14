/**
 * HTTP 层集成测试：真 LoopbackApi + 真路由注册 + 临时 userData 目录，node fetch 打全链路。
 * 单测锁纯函数，这里锁「路由存在、参数名、状态码、错误格式」——路由改名/坏契约在 CI 就点名，
 * 不再等真机才发现（历史上 /projects/open 的 dir、/prompt/command-card 的 instruction 都踩过）。
 * 渲染路由用 stub（真 RenderService 拖 Remotion，另有真机验收）；narration 全链路依赖 ffmpeg，
 * 也归真机验收，这里不测。内部 AI 用真 AgentService + stub 档（不联网、不落任何 key）。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoopbackApi } from '../src/main/http.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { registerProjectRoutes } from '../src/main/project/routes.ts'
import { registerSetupRoutes } from '../src/main/setup/routes.ts'
import { registerSkillRoutes } from '../src/main/skills/routes.ts'
import { registerAgentRoutes } from '../src/main/agent/routes.ts'
import { AgentService } from '../src/main/agent/service.ts'
import { sessionKeyOf } from '../src/main/agent/session.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

let userData = ''
let base = ''
/** 1x1 JPEG：海报路由的 Range/Content-Type 用真字节验，不拿文本冒充图片 */
const JPEG_FIXTURE = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64'
)
const api = new LoopbackApi()
/** 打开工程时顺带清扫被调了几次、每次哪个目录（M18 接线自证） */
const openedDirs: string[] = []
let sweepCalls = 0
/** 退出工程时资源释放回调被调了几次（回主页真的释放了，不是只换了个页面） */
let closeCalls = 0
/** 外部起 run 时主进程广播给渲染层的通知（验证「重进工程才刷新」这条已修） */
let lastRunStarted: { runId: string; dir: string | null } | null = null

const get = (path: string): Promise<Response> => fetch(`${base}${path}`)
const post = (
  path: string,
  body?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {})
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

before(async () => {
  userData = mkdtempSync(join(tmpdir(), 'takeone-it-'))
  const settings = new SettingsStore(userData)
  // 关键：先把 projectsDir 指进临时目录——ProjectService.create 读 settings.load().projectsDir，
  // 缺省回退会落到用户真实的 Documents，测试就污染真机目录了
  settings.save({ projectsDir: join(userData, 'Projects') })
  const projects = new ProjectService(settings, userData)
  // 内部 AI 先立起来：工程路由要在「打开工程」后顺带叫它清扫一次（M18 的接线）
  const agentService = new AgentService({
    projects,
    getAgent: () => ({ provider: 'stub', ...settings.load().agent }),
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData
  })
  registerSetupRoutes(api, {
    userDataDir: userData,
    gpuSummaryProvider: () => '集成测试桩',
    getTts: () => ({ provider: 'silent' })
  })
  registerProjectRoutes(api, projects, {
    getProjectsDir: () => join(userData, 'Projects'),
    saveProjectsDir: (dir) => settings.save({ projectsDir: dir }),
    // tts 与 agent 都照主进程 index.ts 的接法回读 settings：
    // 若给成常量桩，key 写入后 GET 永远读不到，「key 不落回显」这条门禁就成了自证的空话
    getTts: () => ({ provider: 'edge', ...settings.load().tts }),
    saveTts: (tts) => settings.save({ tts }),
    getAgent: () => ({ provider: 'stub', ...settings.load().agent }),
    saveAgent: (agent) => settings.save({ agent }),
    onProjectOpened: (dir) => {
      sweepCalls++
      openedDirs.push(dir)
      agentService.sweepStale(Date.now(), dir)
    },
    onProjectClosed: () => {
      closeCalls++
    }
  })
  registerAgentRoutes(api, agentService, {
    mcpBridgePath: join(userData, 'mcp', 'index.ts'),
    onRunStarted: (info) => {
      lastRunStarted = info
    }
  })
  // 假风格库：只要够 isLibrary() 与 listStyles() 的形态，不依赖真库装没装
  const lemoRoot = join(userData, 'fake-lemo')
  mkdirSync(join(lemoRoot, 'core', 'render'), { recursive: true })
  mkdirSync(join(lemoRoot, 'styles', 'typed-grid'), { recursive: true })
  mkdirSync(join(lemoRoot, 'styles', 'bare-style'), { recursive: true })
  writeFileSync(join(lemoRoot, 'AGENTS.md'), '# fake lemo\n', 'utf8')
  writeFileSync(join(lemoRoot, 'core', 'render', 'placeholder.txt'), '', 'utf8')
  const card = (slug: string, cn: string): string =>
    JSON.stringify({
      slug,
      num: '1',
      en: slug,
      cn,
      category_en: 'Graphic & Type',
      category_cn: '图形与排版',
      film: 'f',
      line: 'l',
      line_cn: 'l',
      uses: [],
      frame_sec: 31.68,
      dur: 44
    })
  writeFileSync(
    join(lemoRoot, 'styles', 'typed-grid', 'style.json'),
    card('typed-grid', '网格卡'),
    'utf8'
  )
  writeFileSync(
    join(lemoRoot, 'styles', 'bare-style', 'style.json'),
    card('bare-style', '无海报卡'),
    'utf8'
  )
  writeFileSync(join(lemoRoot, 'styles', 'typed-grid', 'poster.jpg'), JPEG_FIXTURE)
  registerSkillRoutes(api, { stylesRoot: lemoRoot, posterRoot: lemoRoot })
  const port = await api.listen()
  base = `http://127.0.0.1:${port}`
})

after(() => {
  api.close()
  rmSync(userData, { recursive: true, force: true })
})

test('集成：建工程 → 状态回读 → 契约形状', async () => {
  const created = await post('/projects', { name: '集成测试', format: 'explainer' })
  assert.equal(created.status, 200)
  assert.equal((created.body.current as { name: string }).name, '集成测试')
  const st = await get('/projects/status')
  assert.equal(st.status, 200)
  const page = (await st.json()) as { current: { name: string } | null }
  assert.equal(page.current?.name, '集成测试')
})

test('建工程带画幅：size 落进 project.json，非法档当场拒绝', async () => {
  const ok = await post('/projects', { name: '画幅测试', format: 'explainer', size: '1080x1080' })
  assert.equal(ok.status, 200)
  const dir = (ok.body.current as { dir: string }).dir
  const meta = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as Record<
    string,
    unknown
  >
  assert.equal(meta.size, '1080x1080')
  const st = (await (await get('/projects/status')).json()) as {
    current: { size: string } | null
  }
  assert.equal(st.current?.size, '1080x1080')

  const bad = await post('/projects', { name: '坏画幅', format: 'explainer', size: '1280x720' })
  assert.equal(bad.status, 400)
  // 没带 size 的老调用仍按片型推导，不落字段（缺席语义不变）
  const plain = await post('/projects', { name: '无画幅', format: 'vlog' })
  assert.equal(plain.status, 200)
  const plainDir = (plain.body.current as { dir: string }).dir
  const plainMeta = JSON.parse(readFileSync(join(plainDir, 'project.json'), 'utf8')) as Record<
    string,
    unknown
  >
  assert.equal(plainMeta.size, undefined)
})

test('退出工程：/projects/close 清 current 并触发资源释放，盘上文件与登记表都保留', async () => {
  const created = await post('/projects', { name: '退出工程测试', format: 'vlog' })
  assert.equal(created.status, 200)
  const cur = created.body.current as { dir: string; name: string }
  assert.equal(cur.name, '退出工程测试')
  assert.ok(existsSync(join(cur.dir, PROJECT_FILE_NAME)))

  const before = closeCalls
  const closed = await post('/projects/close')
  assert.equal(closed.status, 200)
  assert.equal(closed.body.current, null, '退出后响应里不该再有 current')
  assert.equal(closeCalls, before + 1, '资源释放回调必须真的被调用')

  const st = await get('/projects/status')
  assert.equal(st.status, 200)
  const page = (await st.json()) as { current: unknown; projects: { dir: string }[] }
  assert.equal(page.current, null, '回主页后不该残留「当前：xxx（已定，不可改）」')
  assert.ok(
    page.projects.some((p) => p.dir === cur.dir),
    '登记表不能被清掉，工程要能再次打开'
  )
  assert.ok(existsSync(join(cur.dir, PROJECT_FILE_NAME)), '退出工程不删任何盘上文件')

  const reopened = await post('/projects/open', { dir: cur.dir })
  assert.equal(reopened.status, 200)
  assert.equal((reopened.body.current as { name: string }).name, '退出工程测试')
})

test('P1 契约：建工程带风格引用——project.json 只存引用，状态与磁盘一致', async () => {
  const created = await post('/projects', {
    name: '风格引用',
    format: 'explainer',
    style: { slug: 'typed-grid' }
  })
  assert.equal(created.status, 200)
  const current = created.body.current as { dir: string; style?: { slug?: string } }
  assert.deepEqual(current.style, { slug: 'typed-grid' })
  // 引用不是副本：落盘的就是 {slug}，库里改了跟着变
  const onDisk = JSON.parse(readFileSync(join(current.dir, PROJECT_FILE_NAME), 'utf8')) as Record<
    string,
    unknown
  >
  assert.deepEqual(onDisk.style, { slug: 'typed-grid' })
  assert.equal(onDisk.format, 'explainer')

  // 不挑风格 = 字段缺席，而不是拿某个缺省风格顶上
  const skipped = await post('/projects', { name: '没挑风格', format: 'promo' })
  assert.equal(skipped.status, 200)
  const skippedDisk = JSON.parse(
    readFileSync(join((skipped.body.current as { dir: string }).dir, PROJECT_FILE_NAME), 'utf8')
  ) as Record<string, unknown>
  assert.equal('style' in skippedDisk, false)

  // slug 在建工程入口就过围栏：留给 P2 拼路径等于留个穿越入口
  const traversal = await post('/projects', {
    name: '穿越',
    format: 'explainer',
    style: { slug: '../AGENTS' }
  })
  assert.equal(traversal.status, 400)
})

test('P1 契约：风格库路由——分类卡、海报字节与缺海报降级', async () => {
  const catalog = (await (await get('/skills/catalog')).json()) as {
    library: { ready: boolean; styleCount: number }
    formats: { id: string }[]
    categories: { cn: string; items: { slug: string; hasPoster: boolean }[] }[]
  }
  assert.equal(catalog.library.ready, true)
  assert.equal(catalog.library.styleCount, 2)
  // 用途选项单源：film-format.ts 的 5 型，不是库里另造的一套
  assert.equal(catalog.formats.length, 5)
  assert.deepEqual(
    catalog.categories[0]?.items.map((s) => [s.slug, s.hasPoster]),
    [
      ['bare-style', false],
      ['typed-grid', true]
    ]
  )

  const poster = await get('/skills/poster?slug=typed-grid')
  assert.equal(poster.status, 200)
  assert.equal(poster.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await poster.arrayBuffer()), JPEG_FIXTURE)

  const ranged = await fetch(`${base}/skills/poster?slug=typed-grid`, {
    headers: { range: 'bytes=0-1' }
  })
  assert.equal(ranged.status, 206)
  assert.equal((await ranged.arrayBuffer()).byteLength, 2)

  // 库里没海报 → 404，由首页降级成纯文字卡（不摆占位图）
  const missing = await get('/skills/poster?slug=bare-style')
  assert.equal(missing.status, 404)
  const bad = await get('/skills/poster?slug=..%2FAGENTS')
  assert.equal(bad.status, 404)
})

test('集成：doc 契约通道已删除——旧端点一律 404，不再有第二条真相', async () => {
  // 2026-11-04：doc/patch/solve 随 Remotion 管线删除。这条用例是「删干净了」的机器判据：
  // 谁把旧端点加回来（或留了个兼容分支），这里立刻红。
  for (const [method, path] of [
    ['GET', '/projects/doc'],
    ['POST', '/projects/doc/patch'],
    ['POST', '/projects/narration'],
    ['POST', '/projects/subtitles'],
    ['GET', '/projects/doctor'],
    ['POST', '/render'],
    ['GET', '/render/status']
  ] as const) {
    const r =
      method === 'GET'
        ? await get(path)
        : await fetch(`${base}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}'
          }).then(async (x) => ({
            status: x.status,
            body: (await x.json()) as Record<string, unknown>
          }))
    assert.equal(r.status, 404, `${method} ${path} 该已删除`)
  }
  // 补选片型通道也一起关了
  assert.equal((await post('/projects/format', { format: 'promo' })).status, 404)
})

test('集成：豆包音色走内置清单，联网拉取那两条路由已删除', async () => {
  // 2026-11-10：一度做过 AK/SK 签名调 ListSpeakers 拉全量，代价是让用户再配一套
  // IAM 密钥，太重。改回内置常用清单后，这两条路由必须彻底消失，不能留兼容分支。
  assert.equal((await get('/tts/voices')).status, 404)
  assert.equal((await post('/tts/voices/refresh', {})).status, 404)
})

test('集成：坏请求返回人话错误——不再吐 zod 原始 issues', async () => {
  // /projects/open 的 body 需要 dir：缺字段曾经吐 zod dump（["expected":"string"...]）
  const r = await post('/projects/open', {})
  assert.equal(r.status, 400)
  const msg = String(r.body.error)
  assert.ok(msg.includes('dir'), `人话错误要点名字段：${msg}`)
  assert.ok(msg.includes('缺失'), `人话错误要说「缺失」：${msg}`)
  assert.ok(!msg.includes('"code"'), `不该再出现 zod 原始 dump：${msg}`)
})

test('集成：复制建片卡的长指令不撞 goal 上限（草稿含引用卡可超 600 字）', async () => {
  // 首页「复制任务卡」把 serializeDraft(draft) 整段当 goal 传给 /prompt/create-card：
  // 人话 + [shot/…]/[media:…] 引用卡很容易超过早期 600 字的上限，
  // 曾经让按钮直接 400（goal：不能大于 600）。两条建卡路由现在同一档。
  const longGoal = `做一条片子：${'把这件事讲清楚，画面要有节奏，配音用晓晓；'.repeat(35)}[shot:s1] [media:@media/a.mp4]`
  assert.ok(longGoal.length > 600, `这条用例要真的越旧上限：${longGoal.length}`)
  const r = await post('/prompt/create-card', { goal: longGoal })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(String(r.body.markdown).includes(longGoal), '卡片目标行要完整带上用户指令，不许截断')
})

test('集成：/tts/test silent 档回音频与词表；非法 provider 人话点名', async () => {
  const ok = await post('/tts/test', { provider: 'silent' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.ok, true)
  assert.ok(typeof ok.body.audioBase64 === 'string' && (ok.body.audioBase64 as string).length > 0)
  assert.ok((ok.body.words as number) > 0)

  const bad = await post('/tts/test', { provider: 'no-such' })
  assert.equal(bad.status, 400)
  const msg = String(bad.body.error)
  assert.ok(msg.includes('provider'), `点名坏字段：${msg}`)
  assert.ok(!msg.includes('"code"'), `不吐 zod dump：${msg}`)
})

test('集成：未知路由 404 人话；GET 参数查询不影响路由匹配', async () => {
  const nf = await get('/no/such/route')
  assert.equal(nf.status, 404)
  const body = (await nf.json()) as { error: string }
  assert.ok(body.error.includes('/no/such/route'))
  const q = await get('/projects/status?fresh=1')
  assert.equal(q.status, 200)
})

test('集成：账本随写入落账并可消费（journal+consume 闭环）', async () => {
  const wav = join(userData, 'note.wav')
  writeFileSync(wav, Buffer.alloc(64))
  const imported = await post('/projects/media/import', { path: wav })
  assert.equal(imported.status, 200)
  const j = await get('/projects/journal')
  assert.equal(j.status, 200)
  const page = (await j.json()) as { entries: { id: string; source: string }[] }
  assert.ok(page.entries.length > 0, '写过就有账')
  assert.ok(page.entries.every((e) => e.source === 'human'))
  const ids = page.entries.map((e) => e.id)
  const c = await post('/projects/journal/consume', { ids, by: 'ui' })
  assert.equal(c.status, 200)
  const j2 = await get('/projects/journal')
  const page2 = (await j2.json()) as { entries: { consumedBy: string[] }[] }
  assert.ok(
    page2.entries.every((e) => e.consumedBy.includes('ui')),
    '消费后划账'
  )
})

test('集成：设置读写闭环（tts 节 + projectsDir），key 永不出现在 GET 响应', async () => {
  const saved = await post('/settings', {
    tts: { provider: 'silent', doubaoApiKey: 'sk-secret' },
    agent: {
      provider: 'openai',
      baseUrl: 'https://example.invalid/v1',
      model: 'gpt-x',
      apiKey: 'sk-agent'
    }
  })
  assert.equal(saved.status, 200)
  const got = await get('/settings')
  const raw = await got.text()
  const s = JSON.parse(raw) as {
    tts: Record<string, unknown>
    doubaoKeySet?: boolean
    agent: Record<string, unknown>
    agentKeySet?: boolean
  }
  assert.ok(!raw.includes('sk-secret'), '配音 key 绝不回显')
  assert.ok(!raw.includes('sk-agent'), '内部 AI key 绝不回显')
  assert.equal(s.tts.provider, 'silent')
  assert.equal(s.doubaoKeySet, true)
  assert.equal(s.agent.provider, 'openai')
  assert.equal(s.agentKeySet, true)
  assert.equal(s.agent.apiKey, undefined, '摘掉的字段是缺席，不是空串')
  // 空串 = 清空（与 tts 同口径），清完 keySet 回落 false
  const cleared = await post('/settings', { agent: { apiKey: '' } })
  assert.equal(cleared.status, 200)
  const s2 = (await (await get('/settings')).json()) as {
    agentKeySet: boolean
    agent: { provider: string }
  }
  assert.equal(s2.agentKeySet, false)
  // 切回 stub 档：无 key 也能跑（后面几条 agent 用例的前提）
  assert.equal((await post('/settings', { agent: { provider: 'stub' } })).status, 200)
})

test('集成：内部 AI 设置的合并口径——逐角色覆盖、null 复位、计价只做透明记账', async () => {
  const first = await post('/settings', {
    agent: {
      model: '主模型',
      roleModels: { planner: '策划快档', editor: '剪辑好档' },
      pricePerMTokens: { input: 3, output: 15 }
    }
  })
  assert.equal(first.status, 200, JSON.stringify(first.body))
  let a = first.body.agent as Record<string, unknown>
  assert.deepEqual(a.roleModels, { planner: '策划快档', editor: '剪辑好档' })
  assert.deepEqual(a.pricePerMTokens, { input: 3, output: 15 })
  // 治理字段整层移除：即便提交时带着，也不该在回显里出现（只留透明记账用的计价表）
  for (const key of ['maxTurns', 'maxRunCostUsd', 'studioBudget', 'holdReason'])
    assert.equal(key in a, false, `回显里不该再有 ${key}`)

  // 只发 planner 与 reviewer：editor 那条不该被挤掉；空串 = 摘掉这一条（回到主模型）；值带空格要 trim
  const second = await post('/settings', {
    agent: { roleModels: { planner: '', reviewer: ' 审核档 ' } }
  })
  a = second.body.agent as Record<string, unknown>
  assert.deepEqual(a.roleModels, { editor: '剪辑好档', reviewer: '审核档' }, '覆盖表按角色增量合并')

  // null = 明确清掉：设置页留空保存要把上一次的数值清掉，而不是留着（计价表也照这个口径）
  const third = await post('/settings', { agent: { pricePerMTokens: null } })
  a = third.body.agent as Record<string, unknown>
  assert.equal(a.pricePerMTokens, undefined)
  assert.equal(a.model, '主模型', '没发的字段不动')

  // 落盘文件里也不该留着被移除的治理键（null 绝不能写进 settings.json：schema 只认对象或缺席）
  const onDisk = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as {
    agent: Record<string, unknown>
  }
  for (const key of ['maxTurns', 'maxRunCostUsd', 'studioBudget'])
    assert.equal(key in onDisk.agent, false, `settings.json 里不该再有 ${key}`)
  assert.equal('pricePerMTokens' in onDisk.agent, false)

  // 坏值点名：负的计价、超长模型名都不收（没有「上限」这类字段可校验了）
  const bad = await post('/settings', { agent: { pricePerMTokens: { input: -1, output: 15 } } })
  assert.equal(bad.status, 400)
  const longName = await post('/settings', { agent: { model: 'x'.repeat(121) } })
  assert.equal(longName.status, 400)

  // 复位给后面的用例：stub 档 + 空覆盖表（缺 key 也不影响 stub 空跑）
  const reset = await post('/settings', {
    agent: { provider: 'stub', model: '', roleModels: { editor: '', reviewer: '' } }
  })
  assert.equal(reset.status, 200, JSON.stringify(reset.body))
  assert.equal((reset.body.agent as Record<string, unknown>).roleModels, undefined)
  assert.equal(reset.body.agentKeySet, false, '这一路没写过 key，回显就该是 false')
})

test('集成：角色思考档与上下文压缩——增量合并、非法档点名、null 复位', async () => {
  const first = await post('/settings', {
    agent: {
      roleThinking: { chief: 'medium', artist: 'high' },
      compact: { ratio: 0.5 }
    }
  })
  assert.equal(first.status, 200, JSON.stringify(first.body))
  let a = first.body.agent as Record<string, unknown>
  assert.deepEqual(a.roleThinking, { chief: 'medium', artist: 'high' })
  assert.deepEqual(a.compact, { ratio: 0.5 })

  // 增量：artist 空串 = 摘掉，chief 保留；compact 只补 keepRecent，已有 ratio 不被挤掉
  const second = await post('/settings', {
    agent: { roleThinking: { artist: '' }, compact: { keepRecent: 14 } }
  })
  assert.equal(second.status, 200, JSON.stringify(second.body))
  a = second.body.agent as Record<string, unknown>
  assert.deepEqual(a.roleThinking, { chief: 'medium' })
  assert.deepEqual(a.compact, { ratio: 0.5, keepRecent: 14 })

  // 不认识的档当场 400，且不落盘（不能把错值写进 settings.json）
  const bad = await post('/settings', { agent: { roleThinking: { mixer: 'ultra' } } })
  assert.equal(bad.status, 400)
  assert.match(String(bad.body.error ?? ''), /不认识/)

  // null = 整块恢复规则表缺省；空串角色也摘掉
  const third = await post('/settings', { agent: { compact: null, roleThinking: { chief: '' } } })
  assert.equal(third.status, 200, JSON.stringify(third.body))
  a = third.body.agent as Record<string, unknown>
  assert.equal(a.compact, undefined)
  assert.equal(a.roleThinking, undefined)
  const onDisk = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as {
    agent: Record<string, unknown>
  }
  assert.equal('compact' in onDisk.agent, false, '缺省绝不写成 null/空对象')
  assert.equal('roleThinking' in onDisk.agent, false)
})

// ===== 内部 AI（M14）：路由面 + SSE + 审批 =====

test('集成：GET /agent/status 空闲形状', async () => {
  const r = await get('/agent/status')
  assert.equal(r.status, 200)
  const st = (await r.json()) as Record<string, unknown>
  assert.equal(st.state, 'idle')
  assert.equal(st.runId, null)
  assert.equal(st.pendingApproval, null)
  assert.equal(typeof st.lastSeq, 'number')
})

test('集成：POST /agent/run（stub）→ SSE 放到 run_finished → 状态回读 done', async () => {
  // 自己建工程：不靠用例顺序，单跑这一条也该过
  const created = await post('/projects', { name: 'AI 空跑', format: 'explainer' })
  assert.equal(created.status, 200)
  const current = created.body.current as { dir: string }
  assert.ok(current?.dir, 'run 要绑一个真目录')

  const res = await fetch(`${base}/agent/events?after=0`)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const reader = res.body?.getReader()
  assert.ok(reader, 'SSE 有流可读')
  const decoder = new TextDecoder()
  let buf = ''
  const frames: string[] = []

  const run = await post('/agent/run', {
    dir: current.dir,
    prompt: '空跑一遍',
    script: [{ tool: 'list_media' }, { text: '收到。' }]
  })
  assert.equal(run.status, 200)
  assert.equal(typeof run.body.runId, 'string')

  const t0 = Date.now()
  let streamEnded = false
  while (!frames.some((f) => f.includes('"run_finished"'))) {
    if (Date.now() - t0 > 20_000) throw new Error('SSE 超时没等到 run_finished')
    const { value, done } = await reader.read()
    if (done) {
      streamEnded = true
      break
    }
    buf += decoder.decode(value, { stream: true })
    const parts = buf.split('\n\n')
    buf = parts.pop() ?? ''
    frames.push(...parts.filter((p) => p.startsWith('data: ')))
  }
  void reader.cancel()

  const kinds = frames.map((f) => (JSON.parse(f.slice(6)) as { type: string }).type)
  assert.ok(
    frames.length >= 4 && !streamEnded,
    `事件流该有的帧都到了（流断=${streamEnded}）：${kinds.join('>')}`
  )
  const seqs = frames.map((f) => (JSON.parse(f.slice(6)) as { seq: number }).seq)
  assert.deepEqual(
    seqs,
    seqs.map((_, i) => i + 1),
    'seq 从 1 连续，游标可用'
  )
  const status = await get('/agent/status')
  assert.equal((await status.json()).state, 'done')

  // 游标补看：after=2 之后重挂，只拿到第 3 帧起的存量
  const replay = await fetch(`${base}/agent/events?after=2`)
  const rr = replay.body?.getReader()
  assert.ok(rr)
  const chunk = await rr.read()
  void rr.cancel()
  const firstReplay = new TextDecoder().decode(chunk.value).split('\n\n')[0] ?? ''
  assert.equal((JSON.parse(firstReplay.slice(6)) as { seq: number }).seq, 3)
})

test('集成：外部 POST /agent/run 会广播 runId 与目录，渲染层不必重进工程才接上', async () => {
  await waitTerminal()
  lastRunStarted = null
  const created = await post('/projects', { name: '外部起跑通知', format: 'explainer' })
  const dir = (created.body.current as { dir: string }).dir
  const res = await post('/agent/run', {
    dir,
    prompt: '外部发起的一条 run',
    script: [{ text: '收到。' }]
  })
  assert.equal(res.status, 200)
  assert.deepEqual(lastRunStarted, { runId: res.body.runId, dir })
  await waitTerminal()
})

test('集成：delegate 的角色帧穿过 SSE 线——start/带 role 的调用/end 一帧不少', async () => {
  // 单 run 纪律：上一条收尾才轮得到这一条
  await waitTerminal()
  const created = await post('/projects', { name: 'AI 角色线', format: 'explainer' })
  const dir = (created.body.current as { dir: string }).dir

  // 游标从当前 lastSeq 起：seq 是全局单调的，不该再期望它从 1 数起
  const lastSeq = Number(
    ((await (await get('/agent/status')).json()) as { lastSeq: number }).lastSeq
  )
  const res = await fetch(`${base}/agent/events?after=${lastSeq}`)
  const reader = res.body?.getReader()
  assert.ok(reader)
  const decoder = new TextDecoder()
  let buf = ''
  const frames: Array<Record<string, unknown>> = []

  const run = await post('/agent/run', {
    dir,
    prompt: '先要一份策划意见',
    script: [
      { tool: 'delegate', args: { role: 'planner', task: '这条片子怎么开头' } },
      { text: '收到意见。' }
    ]
  })
  assert.equal(run.status, 200, JSON.stringify(run.body))

  const t0 = Date.now()
  while (!frames.some((f) => f.type === 'run_finished')) {
    if (Date.now() - t0 > 20_000) throw new Error('SSE 超时没等到 run_finished')
    const { value, done } = await reader.read()
    if (done) throw new Error('SSE 提前断开')
    buf += decoder.decode(value, { stream: true })
    const parts = buf.split('\n\n')
    buf = parts.pop() ?? ''
    frames.push(...parts.filter((p) => p.startsWith('data: ')).map((p) => JSON.parse(p.slice(6))))
  }
  void reader.cancel()

  const start = frames.find((f) => f.type === 'delegate_start')
  const end = frames.find((f) => f.type === 'delegate_end')
  assert.ok(start && end, '转交的两端都要有线上帧')
  assert.equal(start.role, 'planner')
  assert.equal(end.role, 'planner')
  assert.equal(end.ok, true, `角色该交回合规意见：${String(end.text)}`)
  assert.equal(start.callId, end.callId, 'UI 靠 callId 把子循环框回同一张卡')
  // 意见角色回 JSON：线上是一串文本，解析得动才算契约成立
  const opinion = JSON.parse(String(end.text)) as { goal?: string; beats?: unknown[] }
  assert.equal(typeof opinion.goal, 'string')
  assert.ok(Array.isArray(opinion.beats) && opinion.beats.length >= 1, '策划意见按契约带节拍')
  assert.ok(
    frames.some((f) => f.type === 'tool_call' && f.role === 'planner'),
    '子循环的工具调用带 role 标记，不然总编和角色的活儿在 UI 上分不清'
  )
  assert.ok(
    frames.every((f) => typeof f.seq === 'number' && f.seq > lastSeq),
    '游标之后的帧 seq 全在线'
  )
  assert.ok(
    frames.map((f) => f.seq as number).every((s, i, all) => i === 0 || s > all[i - 1]),
    'seq 单调递增'
  )
  await waitTerminal()
})

test('集成：agent 路由的坏请求都回人话 400', async () => {
  const empty = await post('/agent/run', { prompt: '' })
  assert.equal(empty.status, 400)
  assert.match(JSON.stringify(empty.body), /prompt/)
  const noApproval = await post('/agent/approve', { callId: 'ghost', decision: 'approve' })
  assert.equal(noApproval.status, 400)
  assert.match(JSON.stringify(noApproval.body), /没有等待中的审批/)
  const noSteer = await post('/agent/steer', { text: '迟到' })
  assert.equal(noSteer.status, 400)
  const noCancel = await post('/agent/cancel')
  assert.equal(noCancel.status, 400)
})

/** 等这条 run 收尾：状态机是唯一口径，轮到底再往下走（单 run 纪律，用例之间不能叠着跑） */
async function waitTerminal(): Promise<Record<string, unknown>> {
  for (let i = 0; i < 200; i++) {
    const s = (await (await get('/agent/status')).json()) as Record<string, unknown>
    if (['done', 'failed', 'cancelled'].includes(String(s.state))) return s
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('run 迟迟没收尾')
}

const IT_BRIEF = {
  goal: '做一条 30 秒的集成自证片，给团队看',
  theme: '把交接这条路走一遍',
  plan: '开头一句 → 中间一句 → 收尾一句',
  copySegments: [{ text: '交接成了。', shotHint: 'title 镜' }]
}

test('集成：S0 交任务书 → /agent/handoff 换工程起 S1 → 那张书已被消费掉', async () => {
  const run = await post('/agent/run', {
    prompt: '先聊聊这条片',
    script: [{ tool: 'propose_brief', args: IT_BRIEF }, { text: '方案交了。' }]
  })
  assert.equal(run.status, 200, JSON.stringify(run.body))
  const st = await waitTerminal()
  assert.equal((st.pendingBrief as { goal?: string } | null)?.goal, IT_BRIEF.goal, '书要挂在状态上')

  const bad = await post('/agent/handoff', { brief: { goal: '', theme: '', plan: '' } })
  assert.equal(bad.status, 400, '不合契约的任务书点名拒绝')
  assert.match(JSON.stringify(bad.body), /goal/)

  // 新流程：工程与片型在提需求之前就定了，缺 format 建不了工程
  const noFormat = await post('/projects', { name: '缺片型' })
  assert.equal(noFormat.status, 400, '建工程必须带片型')
  assert.match(JSON.stringify(noFormat.body), /format/)

  const cr = await post('/projects', { name: '交接自证', format: 'explainer' })
  assert.equal(cr.status, 200, JSON.stringify(cr.body))
  assert.equal(
    (cr.body as { current?: { format?: string } }).current?.format,
    'explainer',
    '片型随工程一起落盘'
  )

  const h = await post('/agent/handoff', {})
  assert.equal(h.status, 200, JSON.stringify(h.body))
  assert.equal(typeof h.body.runId, 'string')
  assert.equal(h.body.name, '交接自证')
  assert.equal(typeof h.body.dir, 'string')
  const listed = (await (await get('/projects/status')).json()) as { current?: { dir?: string } }
  assert.equal(listed.current?.dir, h.body.dir, '接管既有工程：首页轮询据此跳编辑器')

  // 片型定了就是定了：补选通道整条删除（不是「拒绝改」，是根本没有这条路由）
  const reselect = await post('/projects/format', { format: 'feed' })
  assert.equal(reselect.status, 404, JSON.stringify(reselect.body))

  // 书只有一张：交接成功即消费掉，再要点名「没有待批准的方案」（S1 收尾前后都成立，不抢时序）
  const again = await post('/agent/handoff', {})
  assert.equal(again.status, 400, JSON.stringify(again.body))
  assert.match(String(again.body.error), /没有待批准的方案/)

  await waitTerminal()
  const after = await post('/agent/abandon')
  assert.equal(after.status, 200, JSON.stringify(after.body))
  assert.deepEqual(
    after.body,
    { ok: true, cancelled: false, archived: false },
    '收尾后散会不炸，也没书可归'
  )
  // 「散会不收工程会话」这条闸在 test/agent-kernel.test.ts 里定点验（S1 还活着的那一刻）
})

test('集成：POST /agent/test 用 stub 档点头（模式对齐 /tts/test）', async () => {
  const r = await post('/agent/test')
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.provider, 'stub')
  assert.match(String(r.body.reply), /stub 档连通性正常/)
  assert.equal(typeof r.body.ms, 'number')
})

test('集成：打开工程顺带清扫内部 AI 的过期过程记录（刚打开这条不动）', async () => {
  await waitTerminal()
  const a = await post('/projects', { name: '清扫A', format: 'explainer' })
  const dirA = (a.body.current as { dir: string }).dir
  const runA = await post('/agent/run', {
    dir: dirA,
    prompt: 'A 的活',
    script: [{ text: '收到 A。' }]
  })
  assert.equal(runA.status, 200, JSON.stringify(runA.body))
  await waitTerminal()

  const fileA = join(
    userData,
    'agent',
    'sessions',
    sessionKeyOf({ kind: 'project', dir: dirA }),
    'main.jsonl'
  )
  assert.equal(existsSync(fileA), true, '跑过就该有会话文件')
  const old = new Date(Date.now() - 40 * 86_400_000)
  utimesSync(fileA, old, old)

  const b = await post('/projects', { name: '清扫B', format: 'explainer' })
  const dirB = (b.body.current as { dir: string }).dir
  const before = { sweeps: sweepCalls, dirs: openedDirs.length }
  const opened = await post('/projects/open', { dir: dirB })
  assert.equal(opened.status, 200, JSON.stringify(opened.body))

  assert.equal(sweepCalls, before.sweeps + 1, '打开工程这一步要叫到清扫')
  assert.deepEqual(openedDirs.slice(before.dirs), [dirB], '保留的就是这次打开的目录')
  assert.equal(existsSync(fileA), false, 'A 的会话超龄且没被点名保留 → 整条摘掉')
  // 工程本身一个字节没少：摘的是过程记录，不是片子
  assert.equal(existsSync(join(dirA, PROJECT_FILE_NAME)), true)
})
