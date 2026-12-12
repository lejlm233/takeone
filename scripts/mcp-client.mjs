/**
 * MCP 桥的命令行客户端：作为外部 AI 干活 / 冒烟调试用（stdio 起桥，转发一个工具调用后退出）。
 * 用法：node scripts/mcp-client.mjs <tool> '<json-args>'
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const tool = process.argv[2]
const args = process.argv[3] ? JSON.parse(process.argv[3]) : {}
if (!tool) {
  console.error('usage: node scripts/mcp-client.mjs <tool> [json-args]')
  process.exit(1)
}
const transport = new StdioClientTransport({ command: 'node', args: ['mcp/index.ts'] })
const client = new Client({ name: 'luya-agent', version: '1.0.0' })
await client.connect(transport)
try {
  const r = await client.callTool({ name: tool, arguments: args })
  for (const c of r.content ?? []) process.stdout.write(c.text)
  if (r.isError) process.exit(2)
} finally {
  await client.close()
}
