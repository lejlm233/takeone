/**
 * 出片路由的回归门禁：工作区只剩「导航」语义。
 * 曾经这里锁的是 128px 占位区能起 editor.mjs 沙箱视图；那条支线已删，
 * 现在锁的是 open 只把 studioDir 交给窗口层、不再收 size/fps/bounds，也不启动进程。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { LoopbackApi } from '../src/main/http.ts'
import { registerBuildRoutes, type WorkspaceApi } from '../src/main/skills/build-routes.ts'
import type { StudioService } from '../src/main/skills/project.ts'

const seen: Array<{ action: string; studioDir?: string }> = []

const workspace: WorkspaceApi = {
  open(input) {
    seen.push({ action: 'open', studioDir: input.studioDir })
    return { url: null }
  },
  close() {
    seen.push({ action: 'close' })
  },
  status() {
    return { open: true, url: null }
  }
}

const studio = {
  status: () => ({ projectDir: '/tmp/takeone-build-routes' }),
  currentStudioDir: () => '/tmp/takeone-build-routes/studio'
} as unknown as StudioService

let port = 0
const api = new LoopbackApi()

before(async () => {
  registerBuildRoutes(api, { studio, workspace })
  port = await api.listen()
})

after(() => api.close())

const post = (
  path: string,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

test('工作区 open 只导航：把当前 studioDir 交给窗口层，不再收尺寸/bounds', async () => {
  seen.length = 0
  const opened = await post('/studio/workspace', { action: 'open' })
  assert.equal(opened.status, 200, JSON.stringify(opened.body))
  assert.deepEqual(seen, [{ action: 'open', studioDir: '/tmp/takeone-build-routes/studio' }])
  assert.equal(opened.body.open, true)
})

test('工作区 close 只清状态；不接受的旧 bounds 动作会被契约拒掉', async () => {
  seen.length = 0
  const closed = await post('/studio/workspace', { action: 'close' })
  assert.equal(closed.status, 200, JSON.stringify(closed.body))
  assert.deepEqual(seen, [{ action: 'close' }])

  const bad = await post('/studio/workspace', { action: 'bounds' })
  assert.equal(bad.status, 400)
  assert.match(String(bad.body.error), /action/)
})
