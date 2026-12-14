/**
 * 内部 AI 的 HTTP 面（挂 LoopbackApi）：UI 与将来的 CLI 都从这一组路由进会话。
 *
 * 口径与其余路由一致：业务失败 = {error} + 4xx，不掀 server；进度类事件走 SSE（模式同 /setup/install：
 * 重挂先补看 after 游标之后的存量事件，再收实况）。
 * 这里的 handler 都不碰网络与模型——真正的 run 在 AgentService 后台跑，受理即回。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  AGENT_ROLE_CARDS,
  agentApproveSchema,
  agentHandoffSchema,
  agentRoleCard,
  agentRunSchema,
  agentSteerSchema,
  type AgentFrame
} from '../../shared/agent-contract.ts'
import { fail, readJsonBody, writeJson, type LoopbackApi } from '../http.ts'
import { sessionKeyOf } from './session.ts'
import type { AgentService } from './service.ts'

/** SSE 心跳间隔：静默期既保活也让客户端能区分「没事件」和「连接死了」 */
const HEARTBEAT_MS = 15_000

const sseHead = (res: ServerResponse): void => {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'access-control-allow-origin': '*'
  })
  // writeHead 只攒头部，第一次 write 才落 socket：一条流都没等的客户端要能立刻拿到响应头
  res.flushHeaders()
}

const sendFrame = (res: ServerResponse, f: AgentFrame): void => {
  res.write(`data: ${JSON.stringify(f)}\n\n`)
}

export function registerAgentRoutes(
  api: LoopbackApi,
  service: AgentService,
  opts: {
    mcpBridgePath: string
    /** 外部起的 run（HTTP / MCP / 助手）也要让渲染层把会话镜子切过去并接上事件流 */
    onRunStarted?: (info: { runId: string; dir: string | null }) => void
  }
): void {
  api.register('POST', '/agent/run', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = agentRunSchema.parse(await readJsonBody(req))
      const dir = body.dir?.trim() || null
      const runId = service.startOrReuse({
        ...body,
        dir,
        // 主会话永远不是灵感会话：请求体里就算带了 inspirationId 也按 home/工程处理，
        // 否则外部调用方能把主实例拽成「只挂五条灵感工具」的工具面。
        inspirationId: undefined,
        sessionKey: sessionKeyOf(dir ? { kind: 'project', dir } : { kind: 'home' })
      })
      opts.onRunStarted?.({ runId, dir })
      writeJson(res, 200, { runId, status: service.status() })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', '/agent/status', (_req: IncomingMessage, res: ServerResponse) => {
    writeJson(res, 200, service.status())
  })

  /**
   * MCP 接入信息（设置页「MCP」页）：给外部 AI 宿主的 stdio 配置原文。
   * 桥路径按安装位置现算；端口不用配——桥自己读主进程写的端口文件。
   */
  api.register('GET', '/agent/mcp', (_req: IncomingMessage, res: ServerResponse) => {
    const config = { mcpServers: { takeone: { command: 'node', args: [opts.mcpBridgePath] } } }
    writeJson(res, 200, {
      bridgePath: opts.mcpBridgePath,
      configJson: JSON.stringify(config, null, 2)
    })
  })

  /**
   * 会话历史（UI 回放）：读 session jsonl 的 user/assistant 消息，重开工程后会话区不再空白。
   * ?dir= 工程目录；不给 = 首页讨论态（home）。这是读盘快照，不是事件流——实时过程照走 SSE。
   */
  api.register('GET', '/agent/history', (req: IncomingMessage, res: ServerResponse) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const dir = q.get('dir')?.trim() || null
      writeJson(res, 200, { history: service.history(dir) })
    } catch (e) {
      fail(res, e)
    }
  })

  /**
   * 角色卡（M21）：给外部 AI 的**读卡**通道。
   *
   * 为什么不是把 `delegate` 挂到 MCP 上：子循环是「让主进程拿另一个模型干一件活」，
   * 它要求内部模型配好 Key、要求有一个在跑的总编 run（`runDelegate` 读 run 状态），
   * 而且账单会变成两份。外部宿主**本身就是模型**——它需要的是「这个角色该用什么口径、
   * 该拿哪几条工具」，而不是再转交给另一个模型。
   *
   * 所以这里只回卡片（人设 / 口径节选 / 工具白名单 / 写域 / 回合预算），由调用方自己扮演。
   * `tools` 里的名字与 MCP 工具名一一对应（同名同义），可以照着摘自己要的那几条。
   */
  api.register('GET', '/agent/roles', (req: IncomingMessage, res: ServerResponse) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const one = q.get('role')
      const cards = (one ? [agentRoleCard(one)] : AGENT_ROLE_CARDS).filter(
        (c): c is NonNullable<typeof c> => Boolean(c)
      )
      if (one && cards.length === 0) {
        writeJson(res, 404, {
          error: `没有这个角色：${one}（可选 ${AGENT_ROLE_CARDS.map((c) => c.id).join(' / ')}）`
        })
        return
      }
      writeJson(res, 200, {
        note:
          '照卡片自己扮演：doctrine 是硬口径，tools 是这次能用的工具（名字与 MCP 工具同名）。' +
          'writes=false 的角色只交结论，不落盘；writes=true 的只能写自己 studioDomain 那一域。',
        roles: cards.map((c) => ({
          id: c.id,
          label: c.label,
          writes: c.writes,
          studioDomain: c.studioDomain ?? null,
          tools: c.tools,
          doctrine: c.doctrine,
          instruction: c.instruction
        }))
      })
    } catch (e) {
      fail(res, e)
    }
  })

  registerEvents(api, '/agent/events', service)

  api.register('POST', '/agent/steer', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const { text } = agentSteerSchema.parse(await readJsonBody(req))
      writeJson(res, 200, service.steer(text))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', '/agent/approve', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = agentApproveSchema.parse(await readJsonBody(req))
      writeJson(res, 200, service.approve(body.callId, body.decision, body.note))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', '/agent/cancel', (_req: IncomingMessage, res: ServerResponse) => {
    try {
      writeJson(res, 200, service.cancel())
    } catch (e) {
      fail(res, e)
    }
  })

  /** 交接：把 S0 谈定的任务书换成一个新工程 + 一条出生即开工的 S1 会话 */
  api.register('POST', '/agent/handoff', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = agentHandoffSchema.parse(await readJsonBody(req))
      writeJson(res, 200, await service.handoff(body))
    } catch (e) {
      fail(res, e)
    }
  })

  /** 作废这次讨论：活着的 run 收掉、任务书归档留痕（关掉对话框/切走都走这条），没东西也不报错 */
  api.register('POST', '/agent/abandon', (_req: IncomingMessage, res: ServerResponse) => {
    try {
      writeJson(res, 200, service.abandon())
    } catch (e) {
      fail(res, e)
    }
  })

  /** 连通性测试（设置页「模型」页；模式对齐 /tts/test，不落盘不开会话）。可指定条目 id 单测一条 */
  api.register('POST', '/agent/test', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const raw = (await readJsonBody(req).catch(() => null)) as { modelId?: unknown } | null
      const modelId = typeof raw?.modelId === 'string' ? raw.modelId : undefined
      writeJson(res, 200, await service.test(modelId))
    } catch (e) {
      fail(res, e)
    }
  })
}

/** 事件流：?after=<seq> 先补看存量，再挂实况；客户端断开即退订（run 照跑，不受影响） */
export function registerEvents(api: LoopbackApi, path: string, service: AgentService): void {
  api.register('GET', path, (req: IncomingMessage, res: ServerResponse) => {
    sseHead(res)
    const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
    const after = Number(q.get('after') ?? '0')
    let closed = false
    const unsubscribe = service.subscribe((f) => {
      if (!closed) sendFrame(res, f)
    })
    for (const f of service.eventsAfter(Number.isFinite(after) ? after : 0)) sendFrame(res, f)
    // 心跳：长工具调用（渲染、批量配音）中间可以几分钟无声，冒号开头的注释行会被自动忽略
    const beat = setInterval(() => {
      if (!closed) res.write(': ping\n\n')
    }, HEARTBEAT_MS)
    // 心跳不能拖住进程退出：测试跑完最后一个请求还挂着定时器就是 node --test 挂死
    beat.unref()
    req.on('close', () => {
      closed = true
      clearInterval(beat)
      unsubscribe()
    })
  })
}

/**
 * 灵感库弹窗专属会话：独立 AgentService 实例 + 独立路径前缀。
 * 主会话与灵感会话能真正同时跑，帧流 / 状态 / 审批闸各一份，物理上不串桶。
 * 只注册这个弹窗用得到的六条：不交接、不读角色卡、不出片、不跑连通性测试。
 */
export function registerInspirationAgentRoutes(api: LoopbackApi, service: AgentService): void {
  const P = '/inspiration/agent'

  api.register('POST', `${P}/run`, async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = agentRunSchema.parse(await readJsonBody(req))
      const inspirationId = body.inspirationId?.trim() || ''
      if (!inspirationId) {
        writeJson(res, 400, { error: '灵感会话要带 inspirationId' })
        return
      }
      const runId = service.start({
        ...body,
        dir: null,
        inspirationId,
        sessionKey: sessionKeyOf({ kind: 'inspiration', id: inspirationId })
      })
      writeJson(res, 200, { runId, status: service.status() })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', `${P}/status`, (_req: IncomingMessage, res: ServerResponse) => {
    writeJson(res, 200, service.status())
  })

  api.register('GET', `${P}/history`, (req: IncomingMessage, res: ServerResponse) => {
    try {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      const inspirationId = q.get('inspirationId')?.trim() || ''
      if (!inspirationId) {
        writeJson(res, 400, { error: '灵感会话历史要带 inspirationId' })
        return
      }
      writeJson(res, 200, { history: service.history(null, inspirationId) })
    } catch (e) {
      fail(res, e)
    }
  })

  registerEvents(api, `${P}/events`, service)

  api.register('POST', `${P}/steer`, async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const { text } = agentSteerSchema.parse(await readJsonBody(req))
      writeJson(res, 200, service.steer(text))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', `${P}/cancel`, (_req: IncomingMessage, res: ServerResponse) => {
    try {
      writeJson(res, 200, service.cancel())
    } catch (e) {
      fail(res, e)
    }
  })
}

/**
 * 鹿溪助手（全局常驻）的 HTTP 面：第三个 AgentService 实例。
 * 与 /agent/* 与 /inspiration/agent/* 物理上不串桶——助手跨页面常驻、可并行指挥工程会话。
 * 只有这一组会把 assistant:true 带进状态机，从而挂上应用控制面工具。
 */
export function registerAssistantRoutes(api: LoopbackApi, service: AgentService): void {
  const P = '/assistant'

  api.register('POST', `${P}/run`, async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = agentRunSchema.parse(await readJsonBody(req))
      // 发消息时先判归档：超龄会话搬走，这一轮就是新会话的第一条
      const archived = service.archiveAssistantIfStale()
      // 同一次双击 / 重投落到同一个 runId：助手会话键恒为 assistant，不必另起一条
      const runId = service.startOrReuse({
        ...body,
        assistant: true,
        dir: null,
        inspirationId: undefined,
        sessionKey: sessionKeyOf({ kind: 'assistant' })
      })
      writeJson(res, 200, { runId, archived, status: service.status() })
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('GET', `${P}/status`, (_req: IncomingMessage, res: ServerResponse) => {
    writeJson(res, 200, service.status())
  })

  api.register('GET', `${P}/history`, (_req: IncomingMessage, res: ServerResponse) => {
    try {
      writeJson(res, 200, service.assistantHistory())
    } catch (e) {
      fail(res, e)
    }
  })

  registerEvents(api, `${P}/events`, service)

  api.register('POST', `${P}/steer`, async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const { text } = agentSteerSchema.parse(await readJsonBody(req))
      writeJson(res, 200, service.steer(text))
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', `${P}/cancel`, (_req: IncomingMessage, res: ServerResponse) => {
    try {
      writeJson(res, 200, service.cancel())
    } catch (e) {
      fail(res, e)
    }
  })

  api.register('POST', `${P}/approve`, async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = agentApproveSchema.parse(await readJsonBody(req))
      writeJson(res, 200, service.approve(body.callId, body.decision, body.note))
    } catch (e) {
      fail(res, e)
    }
  })
}
