/**
 * M18 模型库门禁：旧单模型配置迁移、引用解析、密钥回显与 /settings 整表替换。
 * 只测设置契约与路由，不联网、不碰 pi、不落任何真 key 到用户目录（全在临时 userData）。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoopbackApi } from '../src/main/http.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { registerProjectRoutes } from '../src/main/project/routes.ts'
import {
  LEGACY_MODEL_ID,
  migrateAgentModels,
  normalizeAgentProvider,
  resolveModelRef,
  publicSettingsSchema,
  resumeLastProjectOf,
  resumeTargetOf,
  type AgentSettings,
  type AppSettings
} from '../src/shared/settings-schema.ts'

test('纯函数：旧单模型配置迁移成模型库，角色覆盖改存条目 id，幂等', () => {
  const old: AppSettings = {
    agent: {
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-legacy',
      model: 'deepseek-chat',
      vision: true,
      thinking: 'low',
      pricePerMTokens: { input: 1, output: 2 },
      roleModels: { planner: 'deepseek-chat', editor: 'gpt-4o-mini', mixer: '  ' }
    }
  }
  const next = migrateAgentModels(old)
  const a = next.agent!
  assert.equal(a.models?.length, 2, '主模型一条 + 裸名覆盖一条')
  assert.equal(a.defaultModelId, LEGACY_MODEL_ID)
  assert.equal(a.models?.[0].apiKey, 'sk-legacy')
  assert.equal(a.models?.[0].baseUrl, 'https://api.example.com/v1')
  assert.equal(a.models?.[0].vision, true)
  assert.equal(a.models?.[0].thinking, 'low')
  assert.deepEqual(a.models?.[0].pricePerMTokens, { input: 1, output: 2 })
  assert.equal(a.roleModels?.planner, LEGACY_MODEL_ID, '同名的覆盖回到 legacy 条目')
  assert.ok(a.roleModels?.editor.startsWith('legacy-'), '不同名覆盖另建条目并存 id')
  assert.equal(a.models?.[1].model, 'gpt-4o-mini')
  assert.equal(a.models?.[1].apiKey, 'sk-legacy', '另建条目沿用老端点与老 key')
  assert.equal(a.roleModels?.mixer, undefined, '空串覆盖被丢掉')
  assert.equal(migrateAgentModels(next), next, '第二次迁移不动已有 models')
})

test('纯函数：resolveModelRef 认条目 id、兼容旧裸模型名、无模型库时回退旧字段', () => {
  const cfg = {
    provider: 'openai',
    model: 'old-model',
    apiKey: 'old-key',
    defaultModelId: 'b',
    models: [
      {
        id: 'a',
        label: 'A',
        model: 'model-a',
        apiKey: 'k1',
        baseUrl: 'https://a/v1',
        thinking: 'low'
      },
      { id: 'b', label: 'B', model: 'model-b', apiKey: 'k2' }
    ]
  } as AgentSettings
  assert.equal(resolveModelRef(cfg).modelName, 'model-b', 'ref 缺省走 defaultModelId')
  assert.equal(resolveModelRef(cfg).entry?.apiKey, 'k2')
  assert.equal(resolveModelRef(cfg, 'a').modelName, 'model-a')
  assert.equal(resolveModelRef(cfg, 'a').entry?.baseUrl, 'https://a/v1')
  assert.equal(resolveModelRef(cfg, 'a').entry?.thinking, 'low')
  assert.equal(resolveModelRef(cfg, 'model-a').entry?.id, 'a', '按模型名也能命中条目')
  const loose = resolveModelRef(cfg, 'some-legacy-name')
  assert.equal(loose.modelName, 'some-legacy-name', '旧式裸名当模型名用')
  assert.equal(loose.entry?.apiKey, 'k2', '但凭证借默认条目，和 M16 口径一致')
  const legacy = { provider: 'openai', model: 'old-model', apiKey: 'old-key' } as AgentSettings
  assert.equal(resolveModelRef(legacy).modelName, 'old-model')
  assert.equal(resolveModelRef(legacy, 'other').modelName, 'other')
  assert.equal(resolveModelRef(legacy).entry, undefined)
})

test('纯函数：回显契约的模型条目不带 apiKey 字段，必须有 keySet', () => {
  const ok = publicSettingsSchema.safeParse({
    projectsDir: '',
    resumeLastProject: true,
    lastProjectDir: '',
    tts: { provider: 'silent' },
    doubaoKeySet: false,
    promoSourceUrl: '',
    agentKeySet: true,
    agent: {
      provider: 'openai',
      defaultModelId: 'a',
      models: [{ id: 'a', label: 'A', model: 'model-a', keySet: true }]
    }
  })
  assert.equal(ok.success, true, JSON.stringify(ok.success ? '' : ok.error.issues))
  if (ok.success) assert.equal(ok.data.agent.models?.[0].keySet, true)
  const missing = publicSettingsSchema.safeParse({
    projectsDir: '',
    tts: { provider: 'silent' },
    doubaoKeySet: false,
    agentKeySet: false,
    agent: { provider: 'stub', models: [{ id: 'a', label: 'A' }] }
  })
  assert.equal(missing.success, false, '少 keySet 的回显不符契约')
})

test('纯函数：启动恢复只认「开关开着 + 记着上次那个」，空路径一律不恢复', () => {
  // 缺省开：不写这个字段的人也应该「打开就在上次的地方」
  assert.equal(resumeLastProjectOf({}), true)
  assert.equal(resumeLastProjectOf({ resumeLastProject: false }), false)
  assert.equal(resumeTargetOf({}), null, '没记上次的就不恢复')
  assert.equal(resumeTargetOf({ lastProjectDir: '   ' }), null, '空白路径当没有')
  assert.equal(resumeTargetOf({ lastProjectDir: '/p/a' }), '/p/a')
  assert.equal(
    resumeTargetOf({ lastProjectDir: '/p/a', resumeLastProject: false }),
    null,
    '关掉开关就连记录一起不认（但记录本身留着）'
  )
})

let userData = ''
let base = ''
let store: SettingsStore
const api = new LoopbackApi()

const get = (path: string): Promise<Response> => fetch(`${base}${path}`)
const post = (
  path: string,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

before(async () => {
  userData = mkdtempSync(join(tmpdir(), 'takeone-models-'))
  store = new SettingsStore(userData)
  // 先放一份老配置，验证 load() 的迁移在真实 HTTP 链路上生效
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify(
      {
        projectsDir: join(userData, 'Projects'),
        agent: {
          provider: 'openai',
          baseUrl: 'https://old.example.com/v1',
          apiKey: 'sk-old',
          model: 'old-model',
          roleModels: { editor: 'old-model' }
        }
      },
      null,
      2
    ),
    'utf8'
  )
  const projects = new ProjectService(store, userData)
  registerProjectRoutes(api, projects, {
    getProjectsDir: () => join(userData, 'Projects'),
    saveProjectsDir: (dir) => store.save({ projectsDir: dir }),
    getTts: () => ({ provider: 'silent' }),
    saveTts: (tts) => store.save({ tts }),
    getAgent: () => ({ provider: 'stub', ...store.load().agent }),
    saveAgent: (agent) => store.save({ agent })
  })
  base = `http://127.0.0.1:${await api.listen()}`
})

after(() => {
  api.close()
  if (userData) rmSync(userData, { recursive: true, force: true })
})

test('集成：老配置自动迁移，GET /settings 只回 keySet 不回任何一把 key', async () => {
  const r = await get('/settings')
  assert.equal(r.status, 200)
  const raw = await r.text()
  assert.ok(!raw.includes('sk-old'), '迁移出来的 key 也绝不回显')
  const s = JSON.parse(raw) as {
    agentKeySet: boolean
    agent: {
      models?: Array<{ id: string; keySet: boolean; model?: string }>
      roleModels?: Record<string, string>
    }
  }
  assert.equal(s.agent.models?.length, 1)
  assert.equal(s.agent.models?.[0].id, LEGACY_MODEL_ID)
  assert.equal(s.agent.models?.[0].keySet, true)
  assert.equal(s.agentKeySet, true)
  assert.equal(s.agent.roleModels?.editor, LEGACY_MODEL_ID)
})

test('集成：模型库整表替换——key 留空沿用、clearKey 清除、删条目清死引用、默认 id 修正', async () => {
  const shape = (
    id: string,
    label: string,
    model: string,
    extra: object = {}
  ): Record<string, unknown> => ({
    id,
    label,
    model,
    baseUrl: `https://${id}.example.com/v1`,
    vision: false,
    thinking: 'off',
    ...extra
  })
  const first = await post('/settings', {
    agent: {
      provider: 'openai',
      models: [
        shape('a', '甲', 'model-a', { apiKey: 'sk-a' }),
        shape('b', '乙', 'model-b', { apiKey: 'sk-b' })
      ],
      defaultModelId: 'b',
      roleModels: { planner: 'a', editor: 'b' }
    }
  })
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.ok(!JSON.stringify(first.body).includes('sk-a'), 'POST 应答也不回显 key')
  assert.ok(!JSON.stringify(first.body).includes('sk-b'))
  let disk = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as {
    agent: { models: Array<{ id: string; apiKey?: string }>; defaultModelId?: string }
  }
  assert.equal(disk.agent.models[0].apiKey, 'sk-a')
  assert.equal(disk.agent.models[1].apiKey, 'sk-b')
  assert.equal(disk.agent.defaultModelId, 'b')

  // 只改 label、不传 apiKey：两把 key 都得还在
  const second = await post('/settings', {
    agent: { models: [shape('a', '甲改', 'model-a'), shape('b', '乙改', 'model-b')] }
  })
  assert.equal(second.status, 200)
  assert.equal((second.body.agent as { models: Array<{ keySet: boolean }> }).models[0].keySet, true)
  disk = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as typeof disk
  assert.equal(disk.agent.models[0].apiKey, 'sk-a', '留空 = 沿用旧 key')
  assert.equal(disk.agent.models[1].apiKey, 'sk-b')

  // clearKey = 明确清除；同一条也顺手换个新 key
  const third = await post('/settings', {
    agent: {
      models: [
        shape('a', '甲改', 'model-a', { clearKey: true }),
        shape('b', '乙改', 'model-b', { apiKey: 'sk-b2' })
      ]
    }
  })
  assert.equal(third.status, 200)
  const echo = third.body.agent as { models: Array<{ id: string; keySet: boolean }> }
  assert.equal(echo.models[0].keySet, false)
  assert.equal(echo.models[1].keySet, true)
  disk = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as typeof disk
  assert.equal(disk.agent.models[0].apiKey, undefined)
  assert.equal(disk.agent.models[1].apiKey, 'sk-b2')
  assert.ok(!JSON.stringify(third.body).includes('sk-b2'), '新 key 也不回显')

  // 删掉 planner 引用的 a：死引用要摘掉；defaultModelId 指向 b 仍有效
  const fourth = await post('/settings', {
    agent: { models: [shape('b', '乙改', 'model-b')], defaultModelId: 'a' }
  })
  assert.equal(fourth.status, 200)
  const a4 = fourth.body.agent as {
    models: Array<{ id: string; keySet: boolean }>
    defaultModelId?: string
    roleModels?: Record<string, string>
  }
  assert.equal(a4.models.length, 1)
  assert.equal(a4.models[0].keySet, true, '删表不丢 key')
  assert.equal(a4.defaultModelId, 'b', '指到已删条目就落到现存第一条')
  assert.equal(a4.roleModels?.planner, undefined, 'planner 的死引用被清掉')
  assert.equal(a4.roleModels?.editor, 'b', '仍活着的引用保留')

  // 坏契约：没有 id 的条目 / 超过 24 条都要 400
  assert.equal((await post('/settings', { agent: { models: [{ label: '无 id' }] } })).status, 400)
  const tooMany = Array.from({ length: 25 }, (_, i) => shape(`m${i}`, `M${i}`, `model-${i}`))
  assert.equal((await post('/settings', { agent: { models: tooMany } })).status, 400)
})

test('集成：模型页不再有「全局档位」——保存模型就是真实端点，删空也不假装在跑', async () => {
  const shape = { id: 'c', label: '丙', model: 'model-c', baseUrl: 'https://c.example.com/v1' }
  const diskProvider = (): string | undefined =>
    (
      JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as {
        agent: { provider?: string }
      }
    ).agent.provider
  const echoProvider = (body: Record<string, unknown>): string | undefined =>
    (body.agent as { provider?: string }).provider

  // 先清空表并钉回 stub（不配模型时 CI 用的就是这个形态），再只送模型、不送 provider：
  // 新 UI 的常态就是这个形状，后端自己推到 openai
  const ciShape = await post('/settings', { agent: { provider: 'stub', models: [] } })
  assert.equal(echoProvider(ciShape.body), 'stub', '没模型时 stub 仍成立（CI 空跑）')
  const add = await post('/settings', { agent: { models: [shape] } })
  assert.equal(add.status, 200)
  assert.equal(echoProvider(add.body), 'openai', '有模型就该打真实端点，不用人再切档')
  assert.equal(diskProvider(), 'openai')

  // 模型表清空：不当成「空跑」，仍然是真实端点档——没模型 = 用不了，由 status.blockedReason 说原因
  const clear = await post('/settings', { agent: { models: [] } })
  assert.equal(clear.status, 200)
  assert.equal(echoProvider(clear.body), 'openai', '没模型不是「切回空跑」，是「不可用」')
  const disk = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as {
    agent: { models?: unknown[] }
  }
  assert.equal(disk.agent.models?.length, 0)

  // 显式 stub + 有模型：仍归一到真实端点（stub 只在不配模型时才成立，见 normalizeAgentProvider）。
  // CI 要钉空跑就不配模型，或直接给 getAgent 一个 stub 覆盖。
  const pinned = await post('/settings', { agent: { provider: 'stub', models: [shape] } })
  assert.equal(pinned.status, 200)
  assert.equal(echoProvider(pinned.body), 'openai', '有模型的人不该被留在假跑上')
  assert.equal(diskProvider(), 'openai')
})

test('纯函数：normalizeAgentProvider——stub 只在不配模型时成立，幂等', () => {
  const base = { provider: 'stub' as const }
  assert.equal(normalizeAgentProvider(base).provider, 'stub', '没模型：stub 是 CI 的空跑档，留着')
  assert.equal(normalizeAgentProvider({ ...base, models: [] }).provider, 'stub', '空表也算没模型')
  const healed = normalizeAgentProvider({
    ...base,
    models: [{ id: 'a', label: 'A', model: 'model-a' }]
  })
  assert.equal(healed.provider, 'openai', '有模型 = 真实端点')
  assert.equal(normalizeAgentProvider(healed), healed, '幂等')
  const already = { provider: 'openai' as const }
  assert.equal(normalizeAgentProvider(already), already)
})

test('设置页：弹窗保存不能提前清掉 apiKeyInput（否则新增模型 key 永远落不了盘）', () => {
  const page = readFileSync(
    join(import.meta.dirname, '..', 'src', 'renderer', 'src', 'pages', 'SettingsPage.tsx'),
    'utf8'
  )
  const start = page.indexOf('const applyDraft = async (): Promise<void> =>')
  assert.ok(start >= 0, '找到弹窗保存入口')
  const end = page.indexOf('const removeModel = async', start)
  assert.ok(end > start)
  const body = page.slice(start, end)
  assert.doesNotMatch(body, /apiKeyInput:\s*''/, '提交前清空 key 草稿 = 用户填的 key 丢失')
  assert.match(body, /commitModels\(next\)/, '草稿要带着 key 原样进整表提交')
  const testStart = page.indexOf('const testModel = async (id: string)')
  assert.ok(testStart >= 0)
  const testBody = page.slice(testStart, testStart + 700)
  assert.match(testBody, /commitModels\(modelsWithDraft\(\)\)/, '测试按钮也要先落刚填的 key')
})
