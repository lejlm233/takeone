/**
 * MCP 桥冒烟：真的起一个 stdio 子进程、真的走 MCP 握手，列出全部工具，再把**只读**工具逐个调一次。
 *
 * 用法：node mcp/smoke.ts [http://127.0.0.1:<port>]
 * （只读：不动工程、不写源码、不出片。要验写通道与出片请用 scripts/film-smoke.mjs 或应用内的会话。）
 *
 * 2026-11-06 重写：旧版还在调 `get_doc` / `solve_timeline`（Remotion 时代的工具，早就删了），
 * 而且覆盖端口用的是改名前的旧环境变量（现为 `TAKEONE_API`）——两条都让这条冒烟
 * 除了「桥起得来」以外什么都没验到。
 */
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { AGENT_TOOLS } from '../src/shared/agent-contract.ts'

/** 结构性不外露的两条（与 test/mcp-bridge.test.ts 同一口径） */
const INTERNAL_ONLY = new Set(['propose_brief', 'delegate'])

function envFor(api: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  if (api) out.TAKEONE_API = api
  return out
}

function oneLine(v: unknown, max = 160): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return (s ?? '').replace(/\s+/g, ' ').slice(0, max)
}

/** 只读、无副作用、没开工程也能给出一句人话的那些 */
const READ_ONLY: Array<{ name: string; args: Record<string, unknown> }> = [
  { name: 'get_status', args: {} },
  { name: 'list_media', args: {} },
  { name: 'list_audio', args: {} },
  { name: 'list_extensions', args: {} },
  { name: 'list_roles', args: {} },
  { name: 'get_journal', args: { limit: 5 } },
  { name: 'read_qa', args: {} },
  { name: 'render_strip', args: {} },
  { name: 'read_studio_file', args: { file: 'timeline.js', maxLines: 5 } },
  { name: 'vo_draft', args: {} }
]

/** 没开工程 / 没 scaffold / 没出过片时，ERR 本来就是正当答复的那几条：不算冒烟失败 */
const SOFT_OK = new Set([
  'list_media',
  'list_audio',
  'get_journal',
  'render_strip',
  'read_studio_file',
  'read_qa',
  'vo_draft'
])

async function main(): Promise<void> {
  const api = process.argv[2]
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, 'index.ts')],
    env: envFor(api),
    stderr: 'inherit'
  })
  const client = new Client({ name: 'takeone-smoke', version: '0.1.0' })
  await client.connect(transport)

  const { tools } = await client.listTools()
  const names = new Set(tools.map((t) => t.name))
  console.log(`[smoke] 工具 ${tools.length} 个：${tools.map((t) => t.name).join(', ')}`)

  // 一、契约完备性：内部工具面除两条之外都得在
  const missing = AGENT_TOOLS.filter((t) => !INTERNAL_ONLY.has(t.name) && !names.has(t.name))
  console.log(
    `[smoke] 内部工具 ${AGENT_TOOLS.length} 条 / 不含 ${[...INTERNAL_ONLY].join('、')}；` +
      (missing.length ? `缺 ${missing.map((t) => t.name).join('、')}` : '无缺口')
  )

  // 二、只读工具逐个真调一次
  let ok = 0
  let bad = 0
  for (const { name, args } of READ_ONLY) {
    const r = await client.callTool({ name, arguments: args })
    const first = Array.isArray(r.content) ? r.content[0] : null
    const body = first && first.type === 'text' ? first.text : '(非文本)'
    const softOk = SOFT_OK.has(name)
    if (r.isError && !softOk) bad += 1
    else ok += 1
    console.log(`[smoke] ${name} → ${r.isError ? 'ERR ' : 'OK '}${oneLine(body)}`)
  }

  // 三、任务卡（纯计算，不落盘）
  const card = await client.callTool({
    name: 'create_card',
    arguments: { kind: 'command', instruction: '冒烟测试：只看不动' }
  })
  const cardBody =
    Array.isArray(card.content) && card.content[0]?.type === 'text' ? card.content[0].text : ''
  console.log(`[smoke] create_card → ${card.isError ? 'ERR ' : 'OK '}${oneLine(cardBody, 120)}`)

  await client.close()
  if (missing.length) {
    console.error('[smoke] 失败：工具面有缺口（见上）')
    process.exit(1)
  }
  if (bad > 0) {
    console.error(`[smoke] 失败：${bad} 条只读工具报错（真正的只读工具不该失败）`)
    process.exit(1)
  }
  console.log(
    `[smoke] 通过：${ok} 条只读工具 + 任务卡都答得上话（工程相关的那几条没开工程时会如实说没工程）`
  )
}

main().catch((e) => {
  console.error('[smoke] 失败：', e instanceof Error ? e.message : e)
  process.exit(1)
})
