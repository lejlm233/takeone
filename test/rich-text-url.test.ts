/**
 * P0-E：会话富文本 URL 白名单 + /studio/image 只读围栏。
 * 模型输出不可信：javascript: / data: / .. / 绝对路径 / svg / 越界文件都要被如实拒掉。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoopbackApi } from '../src/main/http.ts'
import { registerBuildRoutes } from '../src/main/skills/build-routes.ts'
import type { StudioService } from '../src/main/skills/project.ts'
import { idleBuildStatus } from '../src/shared/skill-protocol.ts'
import { ASSET_URL_RE, imageSrc, safeAssetPath, safeLink } from '../src/shared/rich-text-url.ts'

const backend = 'http://127.0.0.1:12345'

test('safeLink：只放行 http(s) 与回环 /studio/ 只读路由', () => {
  assert.equal(safeLink('https://example.com/a', backend), 'https://example.com/a')
  assert.equal(
    safeLink('/studio/review-file?kind=sheet', backend),
    `${backend}/studio/review-file?kind=sheet`
  )
  assert.equal(safeLink('javascript:alert(1)', backend), null)
  assert.equal(safeLink('data:text/html,<b>x</b>', backend), null)
  assert.equal(safeLink('file:///C:/secret', backend), null)
  assert.equal(safeLink('ftp://example.com', backend), null)
  assert.equal(safeLink('/etc/passwd', backend), null)
})

test('imageSrc：相对图片转 /studio/image，mp4 与危险 scheme 被拒', () => {
  assert.equal(
    imageSrc('qa/strip-01.png', backend),
    `${backend}/studio/image?path=qa%2Fstrip-01.png`
  )
  assert.equal(
    imageSrc('studio/out/sheet.jpg', backend),
    `${backend}/studio/image?path=out%2Fsheet.jpg`
  )
  assert.equal(
    imageSrc('/studio/review-file?kind=wave', backend),
    `${backend}/studio/review-file?kind=wave`
  )
  assert.equal(imageSrc('/studio/file?kind=poster', backend), `${backend}/studio/file?kind=poster`)
  assert.equal(imageSrc('/studio/file?kind=mp4', backend), null, '视频不能塞进 img')
  assert.equal(imageSrc('javascript:alert(1)', backend), null)
  assert.equal(imageSrc('data:image/png;base64,AAAA', backend), null)
  assert.equal(imageSrc('qa/strip.svg', backend), null, 'svg 可内联脚本，后缀不收')
  assert.equal(imageSrc('../../secret.png', backend), null)
  assert.equal(
    [...'{"url":"/studio/review-file?kind=sheet"}'.matchAll(ASSET_URL_RE)].length,
    1,
    '工具回执 JSON 里的审片材料 URL 也能被认出来'
  )
})

test('safeAssetPath：后端第一道形态闸', () => {
  assert.equal(safeAssetPath('qa/strip.png'), true)
  assert.equal(safeAssetPath('out/a/b/frame.webp'), true)
  for (const bad of [
    '',
    '../secret.txt',
    'qa/../secret.txt',
    '/etc/passwd',
    'qa\\strip.png',
    'qa//a.png',
    'qa/./a.png',
    'qa/\u0000.png'
  ]) {
    assert.equal(safeAssetPath(bad), false, `不该放行：${JSON.stringify(bad)}`)
  }
})

let userData = ''
let base = ''
const api = new LoopbackApi()

before(async () => {
  userData = mkdtempSync(join(tmpdir(), 'takeone-asset-'))
  const studioDir = join(userData, 'studio', 'qa')
  mkdirSync(studioDir, { recursive: true })
  writeFileSync(join(studioDir, 'strip.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
  writeFileSync(join(studioDir, 'bad.svg'), '<svg onload="alert(1)"/>', 'utf8')
  writeFileSync(join(userData, 'secret.txt'), '不该被读到', 'utf8')
  const stub = {
    status: () => ({
      skill: { ready: true },
      projectDir: userData,
      studioDir: join(userData, 'studio'),
      scaffolded: true,
      studio: null,
      deliverable: null,
      build: idleBuildStatus()
    }),
    deliverableFile: () => null
  } as unknown as StudioService
  registerBuildRoutes(api, { studio: stub })
  base = `http://127.0.0.1:${await api.listen()}`
})

after(() => {
  api.close()
  if (userData) rmSync(userData, { recursive: true, force: true })
})

test('集成：/studio/image 只读白名单图片，穿越与越界一律拒', async () => {
  const ok = await fetch(`${base}/studio/image?path=qa/strip.png`)
  assert.equal(ok.status, 200, `debug: ${await ok.clone().text()}`)
  assert.equal(ok.headers.get('cache-control'), 'no-store, must-revalidate')
  assert.equal(Buffer.from(await ok.arrayBuffer()).toString('hex'), '89504e470d0a1a0a')

  const cases: Array<[string, number]> = [
    ['qa/../secret.txt', 400],
    ['../secret.txt', 400],
    ['/etc/passwd', 400],
    ['qa%5Cstrip.png', 400],
    ['qa/bad.svg', 404],
    ['qa/missing.png', 404],
    ['', 400]
  ]
  for (const [path, status] of cases) {
    const r = await fetch(`${base}/studio/image?path=${path}`)
    assert.equal(r.status, status, `path=${path} 应回 ${status}`)
  }
  const body = (await (await fetch(`${base}/studio/image?path=../secret.txt`)).json()) as {
    error: string
  }
  assert.ok(!body.error.includes('不该被读到'), '错误信息也不能泄漏文件内容')
})
