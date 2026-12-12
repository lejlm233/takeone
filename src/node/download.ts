/**
 * 手写 HTTP(S) 下载器（服务端）
 *
 * 搬运自镜语 lenscript e727116 server/runtime.ts 的 download()，改为导出并带
 * UA 参数化（M1 首启引导装运行时要用：要进度回调、要跟重定向、要在超时后如实失败；
 * undici 的 fetch 在本机偶发连不上，退回 node:https 更可控）。
 */
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createWriteStream } from 'node:fs'
import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'

export interface DownloadResult {
  status: number
  body?: Buffer
  size: number
}

export function download(
  url: string,
  onBytes: (n: number) => void,
  dest?: string,
  timeoutMs = 30000,
  userAgent = 'takeone-runtime/1.0'
): Promise<DownloadResult> {
  return new Promise((resolveP, rejectP) => {
    const go = (u: string, depth: number): void => {
      const parsed = new URL(u)
      const mod = parsed.protocol === 'http:' ? httpRequest : httpsRequest
      const req = mod(
        u,
        { method: 'GET', headers: { 'user-agent': userAgent, accept: '*/*' }, timeout: timeoutMs },
        (r) => {
          const loc = r.headers.location
          if (r.statusCode && r.statusCode >= 300 && r.statusCode < 400 && loc && depth < 5) {
            r.resume()
            go(new URL(loc, parsed).toString(), depth + 1)
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          if (dest) mkdirSync(dirname(dest), { recursive: true })
          const file = dest ? createWriteStream(dest) : null
          // 落盘失败（目录不存在 / 磁盘满 / 被杀进程删了临时目录）必须变成一次可重试的失败，
          // 而不是 WriteStream 的未处理 error 事件——那会直接掀掉整个 server 进程
          file?.on('error', (e) => {
            r.destroy()
            rejectP(e)
          })
          r.on('data', (c: Buffer) => {
            size += c.length
            onBytes(c.length)
            if (file) file.write(c)
            else chunks.push(c)
          })
          r.on('end', () => {
            if (file) file.end(() => resolveP({ status: r.statusCode ?? 0, size }))
            else resolveP({ status: r.statusCode ?? 0, body: Buffer.concat(chunks), size })
          })
          r.on('error', (e) => {
            if (file) file.destroy()
            rejectP(e)
          })
        }
      )
      req.on('timeout', () => req.destroy(new Error(`超时 ${timeoutMs / 1000}s`)))
      req.on('error', rejectP)
      req.end()
    }
    go(url, 0)
  })
}
