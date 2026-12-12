/**
 * 全局不变量 5：后端不上框架——主进程内 node:http 手写路由。
 * 只绑 127.0.0.1、临时端口（多开不打架）；renderer / MCP / CLI 打同一入口。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { friendlyParseError } from '../shared/zod-friendly.ts'

export type RouteHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void

export function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'content-length': Buffer.byteLength(text)
  })
  res.end(text)
}

/** 业务失败的统一出口：错误信息原样给 UI（人话报错的最后一环）；zod 校验失败转成逐字段人话 */
export function fail(res: ServerResponse, e: unknown): void {
  const friendly = friendlyParseError(e)
  if (friendly) {
    writeJson(res, 400, { error: friendly })
    return
  }
  writeJson(res, 400, { error: e instanceof Error ? e.message : String(e) })
}

/** 读 JSON 请求体（上限 1MB，坏体点名） */
export function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveP, rejectP) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > 1024 * 1024) {
        req.destroy()
        rejectP(new Error('请求体超过 1MB'))
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolveP(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        rejectP(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', rejectP)
  })
}

export class LoopbackApi {
  private routes = new Map<string, RouteHandler>()
  /** 前缀路由：静态目录（/studio/preview/…）这种路径不定的只读面走这里，精确表优先 */
  private prefixes: Array<{ method: string; prefix: string; handler: RouteHandler }> = []
  private server: Server | null = null

  register(method: 'GET' | 'POST' | 'HEAD' | 'DELETE', path: string, handler: RouteHandler): void {
    this.routes.set(`${method} ${path}`, handler)
  }

  /** 注册前缀路由：`method + prefix` 命中即交给 handler（handler 自己解剩余路径） */
  registerPrefix(
    method: 'GET' | 'POST' | 'HEAD' | 'DELETE',
    prefix: string,
    handler: RouteHandler
  ): void {
    this.prefixes.push({ method, prefix, handler })
  }

  /** 已注册路由清单（文档一致性门禁用：加路由忘更 AGENT.md/README 会被测试点名） */
  listRoutes(): string[] {
    return [...this.routes.keys(), ...this.prefixes.map((p) => `${p.method} ${p.prefix}*`)].sort()
  }

  /** 起服务并返回实际端口（listen(0) 由系统挑） */
  listen(): Promise<number> {
    if (this.server) return Promise.reject(new Error('LoopbackApi 已启动'))
    const server = createServer((req, res) => this.dispatch(req, res))
    // 成片渲染是分钟级同步 POST：默认 300s 的 requestTimeout 会把长请求掐成 408
    server.requestTimeout = 0
    this.server = server
    return new Promise((resolveP, rejectP) => {
      server.once('error', rejectP)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo
        resolveP(addr.port)
      })
    })
  }

  close(): void {
    this.server?.close()
    this.server = null
  }

  private dispatch(req: IncomingMessage, res: ServerResponse): void {
    // dev 态 renderer 源是 http://localhost:5173，打 127.0.0.1 属跨源；
    // 仅回环可达的端口上放开 CORS 不构成攻击面扩大。
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type'
      })
      res.end()
      return
    }
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const exact = this.routes.get(`${req.method} ${path}`)
    const handler =
      exact ??
      this.prefixes.find((p) => p.method === req.method && path.startsWith(p.prefix))?.handler
    if (!handler) {
      writeJson(res, 404, { error: `无此路由：${req.method} ${path}` })
      return
    }
    Promise.resolve(handler(req, res)).catch((e) => {
      // 路由内异常必须变成如实的 5xx 应答，不能掀掉 server 进程（fs-safe 同条铁律）
      writeJson(res, 500, { error: String(e instanceof Error ? e.message : e) })
    })
  }
}
