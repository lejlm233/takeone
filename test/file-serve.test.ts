/**
 * 回环文件代理的回归门禁（P3-4 实测踩坑）：媒体元素只读取开头就暂停是常态，
 * 老实现 createReadStream().pipe(res) 会让 fd 一直开着；Windows 上 build.sh 的
 * renameSync(joined.mp4 -> out/final.mp4) 遇到目标文件被持有会直接 EPERM，
 * 于是「一键复现两次」的第二次 build 必挂。
 *
 * 这里真起 LoopbackApi、只收响应头不消费响应体，模拟 Chromium 的媒体请求，
 * 再立刻改文件名：能改名 = 服务端已经把 fd 还回去了。
 * POSIX 允许覆盖打开中的文件，所以这条用例主要在 Windows 上生效；Range / HEAD /
 * 416 的形状则跨平台都锁。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoopbackApi } from '../src/main/http.ts'
import { serveFileWithRange } from '../src/main/project/routes.ts'

let dir = ''
let file = ''
let port = 0
const payload = Buffer.from('takeone-file-serve-regression-'.repeat(400), 'utf8')
const api = new LoopbackApi()

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'takeone-file-serve-'))
  file = join(dir, 'final.mp4')
  writeFileSync(file, payload)
  api.register('GET', '/serve', (req, res) => {
    serveFileWithRange(res, file, req.headers.range)
  })
  api.register('HEAD', '/serve', (req, res) => {
    serveFileWithRange(res, file, req.headers.range)
  })
  port = await api.listen()
})

after(() => {
  api.close()
  rmSync(dir, { recursive: true, force: true })
})

/** 只拿响应头、不消费 body，模拟媒体元素暂停读取时的状态 */
function unconsumed(headers: Record<string, string> = {}): Promise<{
  status: number
  contentLength: string | undefined
  contentRange: string | undefined
  destroy: () => void
}> {
  return new Promise((resolveP, rejectP) => {
    const req = request(
      { host: '127.0.0.1', port, method: 'GET', path: '/serve', headers },
      (res) => {
        resolveP({
          status: res.statusCode ?? 0,
          contentLength: res.headers['content-length'] as string | undefined,
          contentRange: res.headers['content-range'] as string | undefined,
          destroy: () => req.destroy()
        })
      }
    )
    req.on('error', rejectP)
    req.end()
  })
}

test('文件代理：媒体请求只读头不读体，服务端也不持有 fd（Windows 可改名覆盖）', async () => {
  const r = await unconsumed({ range: 'bytes=0-' })
  assert.equal(r.status, 206)
  assert.equal(r.contentLength, String(payload.length))
  assert.equal(r.contentRange, `bytes 0-${payload.length - 1}/${payload.length}`)
  // 等一小会儿，让响应真正写出而不是压根没开始
  await new Promise((res) => setTimeout(res, 250))
  const moved = join(dir, 'final-moved.mp4')
  assert.doesNotThrow(() => renameSync(file, moved), '不能因为播放器还挂着就锁住成片文件')
  renameSync(moved, file)
  r.destroy()
})

test('文件代理：Range 单段、完整 GET、HEAD 与越界 416 的形状', async () => {
  const ranged = await fetch(`http://127.0.0.1:${port}/serve`, {
    headers: { range: 'bytes=8-31' }
  })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.headers.get('content-range'), `bytes 8-31/${payload.length}`)
  assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), payload.subarray(8, 32))

  const full = await fetch(`http://127.0.0.1:${port}/serve`)
  assert.equal(full.status, 200)
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), payload)

  const head = await fetch(`http://127.0.0.1:${port}/serve`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), String(payload.length))
  assert.equal((await head.arrayBuffer()).byteLength, 0)

  const bad = await fetch(`http://127.0.0.1:${port}/serve`, {
    headers: { range: `bytes=${payload.length}-` }
  })
  assert.equal(bad.status, 416)
  assert.equal(bad.headers.get('content-range'), `bytes */${payload.length}`)
})
