/**
 * 长片阻塞档（POST /studio/run action=long）：写清单 / 补章 / build-long 一次编排到底。
 * 面板时代的 /studio/long、/studio/asset、/studio/audio-tier、/studio/long-file 已删，
 * 这里锁住仅剩的 HTTP 面——长片能力仍在，但不再有第二套接口。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { LoopbackApi } from '../src/main/http.ts'
import { registerBuildRoutes } from '../src/main/skills/build-routes.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { SHOWREEL_CLI_FILES, SHOWREEL_LONG_CLI_FILES, cliPath } from '../src/main/skills/locate.ts'
import type { SpawnFn } from '../src/main/skills/runner.ts'
import { PROJECT_FILE_NAME, parseProjectJson } from '../src/shared/project-schema.ts'
import { longOverviewSchema, type ChaptersSpec } from '../src/shared/skill-protocol.ts'

type FakeChild = EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter }

/** 假 spawn：分章 scaffold 造章工程，build-long 造 last-build 与成片（长片链在单测里从不真渲片） */
const fakeSpawn: SpawnFn = (_command, args, options) => {
  const studioDir = String(options.cwd)
  const child = new EventEmitter() as FakeChild
  child.pid = 99999999
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  setImmediate(() => {
    if (/scaffold\.sh$/.test(args[0])) {
      const dest = args[1]
      mkdirSync(dest, { recursive: true })
      writeFileSync(join(dest, 'index.html'), '<html></html>', 'utf8')
      writeFileSync(join(dest, 'build.sh'), '#!/bin/sh\n', 'utf8')
    } else if (/build-long\.mjs$/.test(args[0])) {
      mkdirSync(join(studioDir, 'long', 'out'), { recursive: true })
      mkdirSync(join(studioDir, 'long', '.showreel-cache'), { recursive: true })
      writeFileSync(join(studioDir, 'long', 'out', 'final.mp4'), 'fake-final-bytes', 'utf8')
      writeFileSync(
        join(studioDir, 'long', '.showreel-cache', 'last-build.json'),
        JSON.stringify({
          version: 1,
          engine: 'motion-showreel',
          rendered: ['a1', 'a2'],
          reused: [],
          output: 'long/out/final.mp4',
          accepted: true,
          duration: 6,
          chapters: [
            { id: 'a1', t0: 0, t1: 3 },
            { id: 'a2', t0: 3, t1: 6 }
          ]
        }),
        'utf8'
      )
    }
    child.stdout.emit('data', Buffer.from('PASS  size — 640x360\nAll technical checks passed.\n'))
    child.emit('close', 0)
  })
  return child as never
}

async function fixture(): Promise<{
  dir: string
  studioDir: string
  studio: StudioService
  post: (path: string, body: unknown) => Promise<{ status: number; body: Record<string, unknown> }>
  cleanup: () => void
}> {
  const tmpBase = mkdtempSync(join(tmpdir(), 'takeone-longroutes-'))
  const userData = join(tmpBase, 'userData')
  const projectsDir = join(tmpBase, 'projects')
  const skillRoot = join(tmpBase, 'motion-showreel')
  mkdirSync(userData, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  for (const cli of [...SHOWREEL_CLI_FILES, ...SHOWREEL_LONG_CLI_FILES]) {
    const file = cliPath(skillRoot, cli)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '#!/bin/sh\n', 'utf8')
  }
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, userData)
  projects.create('长片路由测试', 'explainer')
  const dir = projects.currentDir()
  const studio = new StudioService(projects, () => skillRoot, fakeSpawn)

  const api = new LoopbackApi()
  registerBuildRoutes(api, { studio })
  const port = await api.listen()
  const origin = `http://127.0.0.1:${port}`
  return {
    dir,
    studioDir: join(dir, 'studio'),
    studio,
    post: async (path, body) => {
      const r = await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
      const json = (await r.json()) as Record<string, unknown>
      return { status: r.status, body: json }
    },
    cleanup: () => {
      api.close()
      studio.dispose()
      rmSync(tmpBase, { recursive: true, force: true })
    }
  }
}

function specOf(chapters: Array<{ id: string; duration: number }>): ChaptersSpec {
  return {
    duration: chapters.reduce((a, c) => a + c.duration, 0),
    size: '640x360',
    fps: 24,
    chapters: chapters.map((c) => ({ id: c.id, duration: c.duration, start: 0 }))
  }
}

test('长片阻塞档：写清单 → 补章 → 出片，全程一条 HTTP 且长片不写索引', async () => {
  const f = await fixture()
  try {
    // 清单填错：本地中文校验的原文必须回 body，界面/模型直接看得到
    const bad = await f.post('/studio/run', {
      action: 'long',
      chapters: { ...specOf([{ id: 'a1', duration: 3 }]), duration: 6 }
    })
    assert.equal(bad.status, 200)
    assert.equal(bad.body.ok, false)
    assert.match(String(bad.body.error), /与整片时长/)
    assert.equal(existsSync(join(f.studioDir, 'long', 'chapters.json')), false, '校验没过不落盘')

    const run = await f.post('/studio/run', {
      action: 'long',
      chapters: specOf([
        { id: 'a1', duration: 3 },
        { id: 'a2', duration: 3 }
      ]),
      audio: 'synth'
    })
    assert.equal(run.status, 200)
    assert.equal(run.body.ok, true, String(run.body.error ?? ''))
    const overview = longOverviewSchema.parse(run.body.overview)
    assert.equal(overview.out?.mp4, 'long/out/final.mp4')
    assert.equal(overview.lastBuild?.accepted, true)
    assert.deepEqual(
      overview.chapters.map((c) => c.id),
      ['a1', 'a2']
    )
    assert.equal(
      overview.chapters.every((c) => c.project.startsWith('long/chapters/')),
      true
    )
    assert.equal(
      readFileSync(join(f.studioDir, 'long', 'out', 'final.mp4'), 'utf8'),
      'fake-final-bytes'
    )

    // 裁定 4：长片不写 project.json —— 主链成片位与 studio.dir 都保持空
    const parsed = parseProjectJson(
      JSON.parse(readFileSync(join(f.dir, PROJECT_FILE_NAME), 'utf8'))
    )
    assert.equal(parsed.ok, true, JSON.stringify(parsed))
    if (!parsed.ok) return
    assert.equal(parsed.project.deliverable, undefined, '出完长片 project.json 里不许出现 deliverable')
    assert.equal(parsed.project.studio, undefined, '分章 scaffold 是长片的内部结构，不占 studio.dir')

    // 省略 chapters = 复用磁盘清单：章已齐就不该再 scaffold，直接重出
    const again = await f.post('/studio/run', { action: 'long', retries: 1 })
    assert.equal(again.status, 200)
    assert.equal(again.body.ok, true, String(again.body.error ?? ''))
    assert.equal(longOverviewSchema.parse(again.body.overview).out?.mp4, 'long/out/final.mp4')
  } finally {
    f.cleanup()
  }
})
