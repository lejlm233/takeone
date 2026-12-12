/**
 * vite dev 专用中间件：把 /loopback/* 同源转发到主进程回环 API。
 *
 * 为什么：浏览器直开 vite 调试台时没有 preload 注入的端口，原先靠 ?backendPort= 手带
 * ——端口每次重启都变，旧 tab 直接坏。现在统一走同源 /loopback 前缀，中间件每次请求
 * 现读 <userData>/loopback-port.txt（mtime 缓存），主进程重启后无需换 URL。
 * 仅 dev 链路存在；Electron 打包态走 preload 注入端口，不经过这里。
 *
 * SSE（/setup/install）也是普通 HTTP 流，request 管道转发天然支持。
 */
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { request as httpRequest } from 'node:http'

// 主进程写的是 app.getPath('userData')（appName=takeone），端口文件只认这一处
const PORT_FILES = [join(process.env.APPDATA ?? '', 'takeone', 'loopback-port.txt')]

/** 端口缓存：mtime 变了才重读文件（主进程每次启动覆盖写，mtime 必变） */
let cachedPort = 0
let cachedMtimeMs = -1

function loopbackPort(): number {
  for (const file of PORT_FILES) {
    try {
      const mtime = statSync(file).mtimeMs
      if (mtime !== cachedMtimeMs || cachedPort === 0) {
        cachedPort = Number(readFileSync(file, 'utf8').trim())
        cachedMtimeMs = mtime
      }
      if (cachedPort > 0) return cachedPort
    } catch {
      // 该候选不存在：试下一个；全都没有则 503，刷新即好
    }
  }
  return 0
}

export function loopbackProxy(): import('vite').Plugin {
  return {
    name: 'takeone-loopback-proxy',
    configureServer(server) {
      server.middlewares.use('/loopback', (req, res) => {
        const port = loopbackPort()
        if (!Number.isInteger(port) || port <= 0) {
          res.statusCode = 503
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: '回环 API 端口未就绪：主进程可能还在启动，稍后刷新' }))
          return
        }
        const upstream = httpRequest(
          {
            host: '127.0.0.1',
            port,
            path: req.url,
            method: req.method,
            headers: { ...req.headers, host: `127.0.0.1:${port}` }
          },
          (up) => {
            res.writeHead(up.statusCode ?? 502, up.headers)
            up.pipe(res)
          }
        )
        upstream.on('error', (e) => {
          if (!res.headersSent) {
            res.statusCode = 502
            res.setHeader('content-type', 'application/json; charset=utf-8')
          }
          res.end(JSON.stringify({ error: `回环 API 转发失败：${e.message}` }))
        })
        req.pipe(upstream)
      })
    }
  }
}
