/**
 * 工作室模式路由 + run_build 前置闸（PLAN-STUDIO-MODE §10）。
 * 用真 LoopbackApi，阶段服务用桩：这里只锁「路由把请求转对、非法参数被拒、没过 G3 不出片」。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { LoopbackApi } from '../src/main/http.ts'
import { registerBuildRoutes } from '../src/main/skills/build-routes.ts'
import { buildAgentTools } from '../src/main/agent/tools.ts'
import type { StudioService } from '../src/main/skills/project.ts'
import type { StageService } from '../src/main/skills/stage.ts'
import type { ProjectService } from '../src/main/project/store.ts'
import type { StudioStageSnapshot } from '../src/shared/studio-stage.ts'

const DIR = '/tmp/takeone-stage-routes'

function snap(stage: StudioStageSnapshot['stage'], nextGate: StudioStageSnapshot['nextGate']): StudioStageSnapshot {
  return {
    version: 1,
    dir: DIR,
    stage,
    label: '测试',
    aim: '测试',
    engaged: true,
    fast: false,
    nextGate,
    gates: [],
    blockers: [],
    products: {
      timeline: true,
      treatment: true,
      styleLock: true,
      styleframes: 0,
      preview: false,
      deliverable: false,
      reviewRounds: 0
    },
    styleframes: [],
    styleframeSheet: null,
    treatmentText: null,
    budget: { tier: 'standard', label: '标准', frames: 3, tokensUsed: 0, tokenCap: 800_000 },
    timeout: { minutes: 20, ageMinutes: 0, timedOut: false, action: null, at: null, note: '' },
    totalSec: 20,
    shots: 1,
    review: null,
    demoting: false,
    updatedAt: new Date().toISOString()
  }
}

const gateCalls: unknown[] = []
const pauseCalls: unknown[] = []
const stage = {
  snapshot: () => snap('S5', 'preview'),
  setGate: (_dir: string, input: unknown) => {
    gateCalls.push(input)
    return snap('S6', 'final')
  },
  setPause: (_dir: string, action: unknown) => {
    pauseCalls.push(action)
    return snap('S5', 'preview')
  },
  engage: () => snap('S1', 'brief'),
  budgetTierAt: () => 'standard',
  buildGateProblem: () => '工作室模式还没到可以出片：当前 S5 审片'
} as unknown as StageService

let built = 0
const studio = {
  status: () => ({ projectDir: DIR }),
  build: () => {
    built++
  },
  waitForResult: async () => ({ ok: true, error: null, qa: null, deliverable: null })
} as unknown as StudioService

let port = 0
const api = new LoopbackApi()

before(async () => {
  registerBuildRoutes(api, { studio, stage })
  port = await api.listen()
})

after(() => api.close())

const get = (path: string): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`http://127.0.0.1:${port}${path}`).then(async (r) => ({
    status: r.status,
    body: (await r.json()) as Record<string, unknown>
  }))

const post = (
  path: string,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

test('GET /studio/stage 回阶段快照', async () => {
  const r = await get('/studio/stage')
  assert.equal(r.status, 200)
  assert.equal(r.body.stage, 'S5')
  assert.equal(r.body.nextGate, 'preview')
})

test('POST /studio/gate：合法请求转给 setGate，非法闸门键 400', async () => {
  gateCalls.length = 0
  const ok = await post('/studio/gate', { gate: 'preview', ok: true })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.equal(ok.body.stage, 'S6')
  assert.deepEqual(gateCalls, [{ gate: 'preview', ok: true }])

  const bad = await post('/studio/gate', { gate: 'nope', ok: true })
  assert.equal(bad.status, 400)
  assert.match(String(bad.body.error), /gate/)
})

test('POST /studio/stage/engage 把工程拉进流程', async () => {
  const r = await post('/studio/stage/engage', {})
  assert.equal(r.status, 200)
  assert.equal(r.body.stage, 'S1')
})

test('POST /studio/stage/pause：三选一转给 setPause，非法动作 400', async () => {
  pauseCalls.length = 0
  const ok = await post('/studio/stage/pause', { action: 'lean' })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.deepEqual(pauseCalls, ['lean'])

  const bad = await post('/studio/stage/pause', { action: 'keep-burning' })
  assert.equal(bad.status, 400)
})

test('工作室模式没过 G3：run_build 直接回 isError，不碰出片服务', async () => {
  const tools = buildAgentTools({
    dir: DIR,
    projects: { currentDir: () => DIR } as unknown as ProjectService,
    studio,
    stage,
    getTts: () => ({ provider: 'silent' }),
    userDataDir: '/tmp/takeone-stage-routes-user'
  })
  const build = tools.find((t) => t.name === 'run_build')
  assert.ok(build, '工程态工具面里要有 run_build')
  built = 0
  const r = await build.execute('call-1', {})
  assert.equal(r.isError, true)
  assert.match(String(r.content?.[0]?.type === 'text' ? r.content[0].text : ''), /还没到可以出片/)
  assert.equal(built, 0, '被闸门挡下时不能出片')
})
