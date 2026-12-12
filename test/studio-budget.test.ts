/**
 * 预算治理已移除：内部工具面、MCP 走的 HTTP 面都不得再因「没定档 / token 额度」拦住真开工。
 * 费用只透明记账，由用户承担；这里用桩盯住「闸确实不存在」。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { buildAgentTools } from '../src/main/agent/tools.ts'
import { loadAgentRules } from '../src/main/agent-rules.ts'
import { LoopbackApi } from '../src/main/http.ts'
import { registerBuildRoutes } from '../src/main/skills/build-routes.ts'
import { AGENT_TOOLS } from '../src/shared/agent-contract.ts'
import type { StageService } from '../src/main/skills/stage.ts'
import type { StudioService } from '../src/main/skills/project.ts'
import type { ProjectService } from '../src/main/project/store.ts'
import type { AgentTool } from '../src/main/agent/pi.ts'

const DIR = '/tmp/takeone-budget-test'
loadAgentRules(join(import.meta.dirname, '..'), null)

function fakeStage(): { stage: StageService; engaged: () => boolean } {
  let engaged = false
  const snap = (): Record<string, unknown> => ({
    stage: 'S1',
    engaged,
    nextGate: engaged ? 'brief' : null
  })
  const stage = {
    snapshot: () => snap(),
    engage: () => {
      engaged = true
      return snap()
    }
  } as unknown as StageService
  return { stage, engaged: () => engaged }
}

function tools(stage: StageService, onWrite: () => void): AgentTool[] {
  const studio = {
    studioDirAt: () => `${DIR}/studio`,
    writeStudioSourceAt: (): unknown => {
      onWrite()
      return { file: 'timeline.js', bytes: 1, lines: 1, previousBytes: null, parts: 1 }
    }
  } as unknown as StudioService
  return buildAgentTools({
    dir: DIR,
    projects: {} as ProjectService,
    getTts: () => ({ provider: 'silent' }),
    userDataDir: DIR,
    studio,
    stage
  })
}

function toolOf(list: AgentTool[], name: string): AgentTool {
  const t = list.find((x) => x.name === name)
  assert.ok(t, `${name} 必须在工具面里`)
  return t
}

test('内部工具面没有 set_studio_budget，写源码不需要任何预算档位', async () => {
  assert.ok(!AGENT_TOOLS.some((t) => t.name === 'set_studio_budget'))
  const f = fakeStage()
  let wrote = 0
  const list = tools(f.stage, () => {
    wrote++
  })
  assert.ok(!list.some((t) => t.name === 'set_studio_budget'))
  const r = await toolOf(list, 'write_studio_file').execute('c1', {
    file: 'timeline.js',
    text: 'export const DUR = 20'
  })
  assert.ok(!r.isError, r.content[0]?.type === 'text' ? r.content[0].text : '')
  assert.equal(wrote, 1, '没有预算闸，源码通道照常落盘')
})

test('start_studio 不收 tier，也不写任何预算文件', async () => {
  const f = fakeStage()
  const list = tools(f.stage, () => undefined)
  assert.ok(!('tier' in toolOf(list, 'start_studio').parameters))
  const r = await toolOf(list, 'start_studio').execute('c2', { reason: '同一版被否了三轮' })
  const text = r.content[0]?.type === 'text' ? r.content[0].text : ''
  assert.ok(!r.isError, text)
  assert.match(text, /已转进工作室流程/)
  assert.equal(f.engaged(), true)
})

let port = 0
const api = new LoopbackApi()
let wrote = 0

before(async () => {
  const studio = {
    status: () => ({ projectDir: DIR, studioDir: `${DIR}/studio` }),
    currentStudioDir: () => `${DIR}/studio`,
    writeStudioSourceAt: (): unknown => {
      wrote++
      return { file: 'timeline.js', bytes: 1, lines: 1 }
    }
  } as unknown as StudioService
  registerBuildRoutes(api, { studio })
  port = await api.listen()
})

after(() => api.close())

const post = (path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

test('HTTP 面：写源码不再因预算回 409', async () => {
  const source = await post('/studio/source', {
    file: 'timeline.js',
    text: 'export const DUR = 20'
  })
  assert.equal(source.status, 200, JSON.stringify(source.body))
  assert.equal(wrote, 1)
})

test('HTTP 面：预算路由已不存在（404），没有清零按钮的后端', async () => {
  for (const path of ['/studio/stage/budget', '/studio/stage/budget/reset']) {
    const r = await post(path, { tier: 'standard' })
    assert.equal(r.status, 404, `${path} 应已移除`)
    assert.match(String(r.body.error), /无此路由/)
  }
})
