/**
 * MCP 桥的工具面契约：**内部 AI 有的工具，外部 AI 也必须有**（除两条结构上不该出去的）。
 *
 * 为什么需要这条门禁：M5 时 MCP 只有 9 条（建工程 / 素材 / 配音 / 账本 / 任务卡），
 * 而内部工具面一路长到 24 条——外部 AI 从「能建工程」变成「能建工程但做不出片子」，
 * 却没有任何测试会红。这里把「缺口」变成失败用例。
 *
 * 用 InMemoryTransport 真的跑一次 MCP 握手（不连回环 HTTP、不需要开着应用）：
 * 工具的注册与 schema 形状都按宿主看到的那样校验。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../mcp/index.ts'
import { AGENT_TOOLS } from '../src/shared/agent-contract.ts'

/**
 * 结构性不外露的两条：
 * - `propose_brief` 是首页讨论态（S0）的交接出口，只在没有工程的会话里存在；
 * - `delegate` 是「让主进程用另一个模型跑子循环」，要有一个在跑的总编 run 与配好的内部 Key，
 *   外部宿主本身就是模型，要的是角色卡（list_roles）而不是再转交一次。
 */
/**
 * 只在应用内鹿溪助手存在的工具：它们是「界面控制 / 跨工程调度」面，
 * 外置 AI 通过 MCP 已有 create_project / open_project 等对应能力，不需要也不该从 stdio 切窗口。
 */
const INTERNAL_ONLY = new Set([
  'propose_brief',
  'delegate',
  'get_ui_context',
  'list_projects',
  'navigate',
  'close_project',
  'handoff_to_project',
  'direct_project_agent'
])

/** MCP 独有（内部 AI 结构上不需要） */
const MCP_ONLY = new Set([
  'get_status',
  'list_roles',
  'create_card',
  'create_project',
  'open_project',
  'duplicate_project'
])

async function connect(): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = createServer()
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'takeone-test', version: '0.0.0' })
  await client.connect(clientSide)
  return {
    client,
    close: async () => {
      await client.close()
      await server.close()
    }
  }
}

test('MCP 工具面覆盖内部工具面：只有任务书 / 委托 / 助手专属控制面不外露', async () => {
  const { client, close } = await connect()
  try {
    const { tools } = await client.listTools()
    const names = new Set(tools.map((t) => t.name))
    const missing = AGENT_TOOLS.filter((t) => !INTERNAL_ONLY.has(t.name) && !names.has(t.name)).map(
      (t) => t.name
    )
    assert.deepEqual(
      missing,
      [],
      `这些内部工具在 MCP 面上没有对应项（外部 AI 会做不出片子）：${missing.join('、')}`
    )
    for (const n of MCP_ONLY) assert.ok(names.has(n), `MCP 独有工具 ${n} 丢了`)
  } finally {
    await close()
  }
})

test('MCP 的写轨与出片工具一个不少（全流程的关键那几个）', async () => {
  const { client, close } = await connect()
  try {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    // 少任何一条，「外部 AI 能不能做出一条片子」的答案就是不能
    for (const n of [
      'scaffold_project',
      'read_studio_file',
      'write_studio_file',
      'synth_bgm',
      'synth_sfx',
      'probe_audio',
      'run_build',
      'run_verify',
      'render_preview',
      'see_frame',
      'read_qa'
    ])
      assert.ok(names.includes(n), `全流程缺了 ${n}`)
    assert.equal(tools.length, names.length, '工具名不许重复')
  } finally {
    await close()
  }
})

test('MCP 的工具描述与入参都是可读的：每条都有 description 与非空 inputSchema', async () => {
  const { client, close } = await connect()
  try {
    const { tools } = await client.listTools()
    for (const t of tools) {
      assert.ok((t.description ?? '').length > 10, `${t.name} 缺 description`)
      assert.ok(t.inputSchema, `${t.name} 缺 inputSchema`)
      // 无参工具也要是对象（宿主才不会塞 null）
      assert.equal(t.inputSchema.type, 'object', `${t.name} 的 inputSchema 不是对象`)
    }
  } finally {
    await close()
  }
})

test('写类工具的入参与内部契约同源：关键字段名不许两边各叫一套', async () => {
  const { client, close } = await connect()
  try {
    const { tools } = await client.listTools()
    const props = (name: string): string[] => {
      const t = tools.find((x) => x.name === name)
      assert.ok(t, `没有工具 ${name}`)
      return Object.keys((t.inputSchema.properties ?? {}) as Record<string, unknown>).sort()
    }
    assert.deepEqual(props('write_studio_file'), ['file', 'part', 'text'])
    assert.deepEqual(props('read_studio_file'), ['file', 'fromLine', 'full', 'maxLines'])
    assert.deepEqual(props('probe_audio'), ['file'])
    assert.deepEqual(props('see_frame'), ['ref', 'timeSec'])
    assert.deepEqual(props('render_preview'), ['durationSec', 'fps', 'startSec'])
    assert.deepEqual(props('run_verify'), [])
    assert.deepEqual(props('run_build'), [
      'audio',
      'determinism',
      'fps',
      'scale',
      'size',
      'textcheck'
    ])
    assert.deepEqual(props('duplicate_project'), ['name', 'size', 'sourceDir'])
    assert.deepEqual(props('create_project'), ['format', 'name', 'size'])
  } finally {
    await close()
  }
})
