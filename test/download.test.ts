import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { download } from '../src/node/download.ts'

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((res) =>
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      res(typeof addr === 'object' && addr ? addr.port : 0)
    })
  )
}

test('download：进度回调、内存态返回、跟重定向', async () => {
  let targetPort = 0
  const target = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('hello-takeone')
  })
  const redirector = createServer((_req, res) => {
    res.writeHead(302, { location: `http://127.0.0.1:${targetPort}` })
    res.end()
  })
  const rp = await listen(redirector)
  targetPort = await listen(target)
  try {
    let bytes = 0
    const r = await download(`http://127.0.0.1:${rp}/a`, (n) => (bytes += n))
    assert.equal(r.status, 200)
    assert.equal(r.body?.toString('utf8'), 'hello-takeone')
    assert.equal(r.size, 'hello-takeone'.length)
    assert.equal(bytes, r.size)
  } finally {
    redirector.close()
    target.close()
  }
})

test('download：dest 落盘（目录自动创建）', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200)
    res.end('abc')
  })
  const port = await listen(server)
  const dir = mkdtempSync(join(tmpdir(), 'takeone-dl-'))
  try {
    const dest = join(dir, 'sub', 'out.bin')
    const r = await download(`http://127.0.0.1:${port}/`, () => {}, dest)
    assert.equal(r.status, 200)
    assert.equal(r.size, 3)
    assert.equal(readFileSync(dest, 'utf8'), 'abc')
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('download：连接失败如实 reject（不吞错误）', async () => {
  // 保留端口未监听：应当 reject 而不是挂死或 resolve
  await assert.rejects(
    download('http://127.0.0.1:1/', () => {}, undefined, 2000),
    (e: unknown) => e instanceof Error
  )
})
