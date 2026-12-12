/**
 * 文档一致性门禁：AGENT.md / README.md 是给 AI 与人看的事实清单，手改必然漂移
 * （实测踩过：转场枚举、预览口径、路由表都落后过代码）。这里把「可验证的事实」锁进测试：
 * 加路由 / 加 MCP 工具忘了更文档 → 门禁红，点名差在哪。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { LoopbackApi } from '../src/main/http.ts'
import { registerProjectRoutes } from '../src/main/project/routes.ts'
import { registerSetupRoutes } from '../src/main/setup/routes.ts'
import { registerExtensionRoutes } from '../src/main/extensions.ts'
import {
  registerAgentRoutes,
  registerInspirationAgentRoutes,
  registerAssistantRoutes
} from '../src/main/agent/routes.ts'
import { UiContextStore } from '../src/main/ui/context.ts'
import { registerUiRoutes } from '../src/main/ui/routes.ts'
import { registerSkillRoutes } from '../src/main/skills/routes.ts'
import { registerBuildRoutes } from '../src/main/skills/build-routes.ts'
import { registerInspirationRoutes } from '../src/main/inspiration/routes.ts'
import { InspirationStore } from '../src/main/inspiration/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { AgentService } from '../src/main/agent/service.ts'
import { AccountService } from '../src/main/account/service.ts'
import { registerAccountRoutes } from '../src/main/account/routes.ts'
import { UsageHeatmapService } from '../src/main/usage.ts'
import { registerUsageRoutes } from '../src/main/usage-routes.ts'
import {
  AGENT_FRAME_TYPES,
  AGENT_ROLE_CARDS,
  AGENT_TOOLS,
  agentRoleCard,
  agentToolSpec
} from '../src/shared/agent-contract.ts'
import { STUDIO_DOMAIN_KEYS } from '../src/shared/agent-rules.ts'
import { loadAgentRules, studioFenceFor } from '../src/main/agent-rules.ts'
import { AGENT_ARTIFACT_MAX_AGE_MS } from '../src/main/agent/lifecycle.ts'

const ROOT = join(import.meta.dirname, '..')
const agentMd = readFileSync(join(ROOT, 'AGENT.md'), 'utf8')
const readmeMd = readFileSync(join(ROOT, 'README.md'), 'utf8')

/** 空环境注册全部六组路由（render 与 agent 都用桩），收集真实路由表 */
function allRoutes(): string[] {
  const api = new LoopbackApi()
  registerSetupRoutes(api, {
    userDataDir: ROOT,
    gpuSummaryProvider: () => '文档门禁桩',
    getTts: () => ({ provider: 'silent' })
  })
  registerProjectRoutes(
    api,
    { status: () => ({}) } as unknown as Parameters<typeof registerProjectRoutes>[1],
    {
      getProjectsDir: () => ROOT,
      saveProjectsDir: () => {},
      getTts: () => ({ provider: 'silent' }),
      saveTts: () => {},
      getAgent: () => ({ provider: 'stub' }),
      saveAgent: () => {}
    }
  )
  registerExtensionRoutes(api, { userDataDir: ROOT })
  // 灵感库：全局清单；门禁只收路径名，store 指到仓库根也不会写盘
  registerInspirationRoutes(api, new InspirationStore(ROOT))
  // 灵感库弹窗的专属会话：独立实例 + 独立前缀，路由同样要进文档
  registerInspirationAgentRoutes(
    api,
    new AgentService({
      projects: { status: () => ({}) } as never,
      getAgent: () => ({ provider: 'stub' }),
      getTts: () => ({ provider: 'silent' }),
      userDataDir: ROOT
    })
  )
  // agent 桩：不 start，只为了路由表进门禁；SessionStore 只在建会话时才碰盘
  registerAgentRoutes(
    api,
    new AgentService({
      projects: { status: () => ({}) } as never,
      getAgent: () => ({ provider: 'stub' }),
      getTts: () => ({ provider: 'silent' }),
      userDataDir: ROOT
    }),
    { mcpBridgePath: join(ROOT, 'mcp', 'index.ts') }
  )
  // 全局鹿溪助手（第三个实例）与 UI 上下文：两组路径也要进 AGENT.md
  registerAssistantRoutes(
    api,
    new AgentService({
      projects: { status: () => ({}) } as never,
      getAgent: () => ({ provider: 'stub' }),
      getTts: () => ({ provider: 'silent' }),
      userDataDir: ROOT
    })
  )
  registerUiRoutes(api, new UiContextStore())
  // 风格底座：只读路由，桩的两条根指向不存在的路径也没关系（门禁只要路径名）
  registerSkillRoutes(api, { stylesRoot: ROOT, posterRoot: ROOT })
  // P2 出片链：写侧路由组。StudioService 构造不碰盘；门禁只收集注册的路径名
  registerBuildRoutes(api, { studio: new StudioService({} as never, () => ROOT) })
  // 账号路由：纯 node service（恒等加密 + 临时 userData，不碰仓库根）；openExternal 桩不真开浏览器
  registerAccountRoutes(
    api,
    new AccountService(mkdtempSync(join(tmpdir(), 'takeone-gate-account-')), {
      isEncrypted: false,
      encrypt: (s) => s,
      decrypt: (s) => s
    }),
    { openExternal: () => {}, appPath: ROOT }
  )
  // 使用热力图：只读路由，服务落盘指到临时目录（构造即读盘，不碰仓库根）
  registerUsageRoutes(api, new UsageHeatmapService(mkdtempSync(join(tmpdir(), 'takeone-gate-usage-'))))
  return api.listRoutes()
}

test('每条注册路由的路径都必须出现在 AGENT.md（加路由忘更文档就红）', () => {
  const missing: string[] = []
  for (const route of allRoutes()) {
    const path = route.split(' ')[1]
    if (!agentMd.includes(path)) missing.push(route)
  }
  assert.deepEqual(missing, [], `这些路由没进 AGENT.md：${missing.join('、')}`)
})

test('每个 MCP 工具都必须出现在 AGENT.md 与 README.md', () => {
  const src = readFileSync(join(ROOT, 'mcp', 'index.ts'), 'utf8')
  const names = [...src.matchAll(/registerTool\(\s*\n?\s*'([a-z_]+)'/g)].map((m) => m[1])
  assert.ok(names.length >= 8, `MCP 工具抽取异常（只抽到 ${names.length} 个）`)
  for (const doc of [agentMd, readmeMd]) {
    for (const n of names) assert.ok(doc.includes(`\`${n}\``), `MCP 工具 ${n} 没进文档`)
    // 加工具时两处文档写的「N 条」也要跟着改，别只补名字让总数悄悄漂移
    assert.ok(
      doc.includes(`${names.length} 条`),
      `文档里的 MCP 工具总数要和实现一致（实现 ${names.length} 条）`
    )
  }
})

test('每条 agent 工具都必须出现在 AGENT.md（加工具忘更文档就红）', () => {
  for (const t of AGENT_TOOLS)
    assert.ok(agentMd.includes(`\`${t.name}\``), `agent 工具 ${t.name} 没进 AGENT.md`)
  assert.ok(
    agentMd.includes(`${AGENT_TOOLS.length} 条`),
    `AGENT.md 里的 agent 工具总数要和契约一致（契约 ${AGENT_TOOLS.length} 条）`
  )
})

test('agent 事件帧类型全进 AGENT.md（加帧忘更文档就红）', () => {
  assert.ok(
    agentMd.includes(`事件单源（${AGENT_FRAME_TYPES.length} 类）`),
    `AGENT.md 里的事件类型总数要和契约一致（契约 ${AGENT_FRAME_TYPES.length} 类）`
  )
  for (const t of AGENT_FRAME_TYPES) assert.ok(agentMd.includes(t), `事件帧 ${t} 没进 AGENT.md`)
})

test('角色卡的口径节选必须是 AGENT.md 原文（节选不许漂成方言）', () => {
  const writing = AGENT_ROLE_CARDS.filter((c) => c.writes)
  assert.deepEqual(
    writing.map((c) => c.id).sort(),
    ['editor', 'mixer'],
    '落盘的角色恰好是剪辑（画面域）与混音师（音频域）——多一个少一个都要重新审「谁懂谁写、写自己那一域」这条纪律'
  )
  assert.equal(
    writing.filter((c) => c.studioDomain).length,
    writing.length,
    '动手落盘的角色必须点名自己的写域，否则围栏无从收窄'
  )
  const domains = writing.map((c) => c.studioDomain)
  assert.equal(new Set(domains).size, domains.length, '两个写角色不能落在同一个域（域切分是地基）')
  for (const card of AGENT_ROLE_CARDS) {
    assert.ok(card.doctrine.length > 0, `角色 ${card.id} 没带口径节选`)
    for (const d of card.doctrine)
      assert.ok(agentMd.includes(d), `角色 ${card.id} 的口径「${d}」不在 AGENT.md 里`)
    for (const t of card.tools) {
      const spec = agentToolSpec(t)
      assert.ok(spec, `角色 ${card.id} 点了契约外的工具 ${t}`)
      // gated 与 delegate 结构上进不了子循环（tools.ts 的 add() 会摘掉），卡片白名单里也不该写
      assert.notEqual(spec.track, 'gated', `角色 ${card.id} 不该拿到 gated 工具 ${t}`)
      assert.notEqual(t, 'delegate', `角色 ${card.id} 不该能转交角色（递归）`)
      assert.ok(!spec.homeOnly, `角色 ${card.id} 不该拿到讨论态专属的 ${t}`)
      if (!card.writes)
        assert.notEqual(spec.track, 'write', `不写盘的角色 ${card.id} 拿到了写轨工具 ${t}`)
    }
  }
  // 域切分在结构上也成立：音频产工具只在混音卡，素材导入只在剪辑卡
  const mixer = agentRoleCard('mixer')
  const editor = agentRoleCard('editor')
  for (const t of ['tts_synthesize', 'synth_bgm', 'synth_sfx', 'probe_audio']) {
    assert.ok(mixer?.tools.includes(t), `音频工具 ${t} 要在混音师卡里`)
    assert.ok(
      !editor?.tools.includes(t),
      `音频工具 ${t} 不该出现在剪辑卡（越域就是这次要修的缺陷）`
    )
  }
  assert.ok(editor?.tools.includes('import_media'), '素材导入归剪辑（画面域）')
  assert.ok(!mixer?.tools.includes('import_media'), '混音师不引外部素材：音轨只从 audio/ 起')
  assert.ok(
    agentMd.includes('角色管线（M16'),
    'AGENT.md 要有角色管线这一节（角色注册表的口径落文档）'
  )
})

test('规则表 YAML 是名单的唯一事实：装载结果与 AGENT.md、卡片三者对得上', () => {
  const loaded = loadAgentRules(join(ROOT, '.'), null)
  assert.equal(loaded.error, null, `规则表装载失败：${loaded.error}`)
  const s = loaded.rules.studio
  assert.deepEqual(s.domains.picture, [
    'index.html',
    'timeline.js',
    'motion.js',
    'cover.html',
    'cover.js'
  ])
  assert.deepEqual(s.domains.audio, ['score.mjs', 'score.tone.js', 'audio/narration.json'])
  // 技法库只读：读得到、写不了；只读名单与骨架拷贝清单要对得上（scaffold 不拷它，只读名单读的就是空气）
  assert.deepEqual(s.readOnlyNames, ['kit.js'])
  const scaffold = readFileSync(
    join(ROOT, 'resources', 'motion-showreel', 'scripts', 'scaffold.sh'),
    'utf8'
  )
  for (const name of s.readOnlyNames) {
    assert.ok(!s.writableNames.includes(name), `${name} 是只读的，不该出现在任何写域`)
    assert.ok(
      existsSync(join(ROOT, 'resources', 'motion-showreel', 'assets', 'starter', name)),
      `starter 里要有只读名单点名的 ${name}`
    )
    assert.ok(scaffold.includes(`"$ST/${name}"`), `scaffold.sh 要把 ${name} 拷进工程`)
  }
  assert.deepEqual(
    studioFenceFor('editor').readAllow,
    [...s.domains.picture, ...s.domains.audio, ...s.domains.docs, ...s.readOnlyNames],
    '只读名单进所有角色的读域'
  )
  assert.ok(
    agentMd.includes('studio/kit.js 只读不改') && agentMd.includes('技法库 `kit.js` 只读'),
    'AGENT.md 要写明技法库只读、缺的函数自己写（卡片口径与读写通道两处都要有）'
  )
  // 域互斥与保护名单的纪律闸由 agent-rules.test.ts 验；这里验「文档说的是同一套机制」
  for (const doc of [agentMd, readmeMd])
    assert.ok(
      doc.includes('config/agent-rules.yaml'),
      '规则表的位置要在文档里点名——名单的外实在哪，人和 AI 都得能查到'
    )
  assert.ok(agentMd.includes('不透明文本'), 'AGENT.md 要写明红线裁定：主进程搬文本不解析画面代码')
  // 卡片只点域键，不点文件名：文件名漂了不用改代码，这是外置的全部意义
  for (const c of AGENT_ROLE_CARDS) {
    if (c.studioDomain)
      assert.ok(
        (STUDIO_DOMAIN_KEYS as readonly string[]).includes(c.studioDomain),
        `角色 ${c.id} 的写域 ${c.studioDomain} 不是规则表里的域键`
      )
    const keys = Object.keys(loaded.rules.roleStudioWrites)
    assert.ok(
      keys.includes(c.id) === Boolean(c.studioDomain),
      `角色 ${c.id} 的写域与规则表 agent_roles 不一致（表里点名 ${keys.join('/')}）`
    )
  }
  assert.deepEqual(loaded.rules.roleStudioWrites.editor, s.domains.picture)
  assert.deepEqual(loaded.rules.roleStudioWrites.mixer, s.domains.audio)
  assert.equal(loaded.rules.turns.perRole.mixer, 45, '混音师的回合预算要在规则表里，不在代码常量里')
})

test('内部 AI 的配置面与生命周期：常量改了文档就得跟着红', () => {
  const days = Math.round(AGENT_ARTIFACT_MAX_AGE_MS / 86_400_000)
  assert.ok(
    agentMd.includes(`${days} 天`) && agentMd.includes('目录规范与生命周期（M18'),
    `AGENT.md 要写明过程记录的过期上限（当前常量 ${days} 天）`
  )
  for (const d of ['sessions/', 'briefs/', 'runs/'])
    assert.ok(agentMd.includes(d), `AGENT.md 的 <userData>/agent 目录规范缺 ${d}`)
  // 凭证只有一条流通路径：设置接口回"有没有设"，不回 key 本身
  assert.ok(
    agentMd.includes('agentKeySet') && agentMd.includes('凭证与配置面（M17'),
    'AGENT.md 要有配置面与凭证口径这一节（M17 的合并语义别只活在代码里）'
  )
  assert.ok(readmeMd.includes('## 内部 AI'), 'README 要有用户向的「内部 AI」一节')
  assert.ok(
    readmeMd.includes('唯一事实'),
    'README 的「内部 AI」段要讲清会话只是过程记录、project.json 才是唯一事实'
  )
})
