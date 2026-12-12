/**
 * 外部 AI（MCP）全流程自检：**只当一个 MCP 宿主**，不用任何内部通道，
 * 从「看现状」一路走到「出成片 + 复核」，逐条打印每步拿到了什么。
 *
 * 为什么要有这条：内部 AI 有 film-smoke.mjs（点跑、给点头、看事件），
 * 外部 AI 那条路之前只有 mcp/smoke.ts（只读 + 工具清单）——「读得到」不等于「做得出片子」。
 * 这条脚本跑通，说明 MCP 面的工具面是**真的能交付**的，而不只是列得出来。
 *
 * 用法（先 npm start，让应用开着）：
 *   node scripts/mcp-flow.mjs                 # 全套：建工程 → 骨架 → 写源码 → 配乐 → 小样 → 出片 → 复核
 *   node scripts/mcp-flow.mjs --skip-build    # 跳过最慢的出片两步
 *   node scripts/mcp-flow.mjs --name "我的验收片"
 *
 * 端口自动读 <userData>/loopback-port.txt；也可 TK_BASE / TK_PORT 直指。
 * 工程默认留在磁盘上（不删），路径会打印出来——要清就自己在首页「退出工程」后在文件管理器里删。
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

function arg(name) {
  const i = process.argv.indexOf(`--${name}`)
  if (i >= 0) return process.argv[i + 1]
  const pre = `--${name}=`
  return process.argv.find((a) => a.startsWith(pre))?.slice(pre.length)
}

function portCandidates() {
  const dirs = []
  if (process.platform === 'win32' && process.env.APPDATA)
    dirs.push(join(process.env.APPDATA, 'takeone'))
  else if (process.platform === 'darwin')
    dirs.push(join(homedir(), 'Library', 'Application Support', 'takeone'))
  else dirs.push(join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'takeone'))
  return dirs.map((d) => join(d, 'loopback-port.txt'))
}

function discoverApi() {
  const base = process.env.TK_BASE?.trim()
  if (base) return base.replace(/\/+$/, '')
  const port = process.env.TK_PORT?.trim()
  if (port) return `http://127.0.0.1:${port}`
  for (const file of portCandidates()) {
    try {
      const n = readFileSync(file, 'utf8').trim()
      if (/^\d+$/.test(n)) return `http://127.0.0.1:${n}`
    } catch {
      // 下一处
    }
  }
  console.error('找不到回环端口：先 npm start，或用 TK_BASE=http://127.0.0.1:<port> 指定')
  process.exit(1)
}

const NAME =
  arg('name') ?? `MCP 全流程自检 ${new Date().toISOString().slice(5, 16).replace('T', ' ')}`
const SKIP_BUILD = process.argv.includes('--skip-build')
const API = discoverApi()

let failures = 0
let softs = 0

function line(tag, msg) {
  console.log(`${tag} ${msg}`)
}

/**
 * 调一次工具：回 {ok, text, json}。
 * ok 同时看两层：MCP 的 isError（工具层失败）+ 回执里的 ok:false（出片没过 qa 这类业务失败）。
 * 两层的语义不同——但「这一步有没有成」对脚本来说是同一件事。
 */
async function call(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args })
  const first = Array.isArray(r.content) ? r.content[0] : null
  const text = first && first.type === 'text' ? first.text : ''
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    // 纯文本回执（read_qa 是），留着 text 就够
  }
  const businessFail = json && typeof json === 'object' && json.ok === false
  return { ok: !r.isError && !businessFail, text, json }
}

/** 硬步骤：失败就记账并继续（好让后面的步骤也给出信息），最后统一非零退出 */
async function step(client, name, args, describe) {
  const started = Date.now()
  const r = await call(client, name, args)
  const ms = Date.now() - started
  if (!r.ok) {
    failures += 1
    line('[FAIL]', `${name}（${ms}ms）：${r.text.replace(/\s+/g, ' ').slice(0, 300)}`)
    return r
  }
  line('[ ok ]', `${name}（${ms}ms）：${describe(r)}`)
  return r
}

/** 软步骤：环境相关（网络配音 / 需要素材），失败只提示不算缺口 */
async function soft(client, name, args, describe) {
  const r = await call(client, name, args)
  if (!r.ok) {
    softs += 1
    line('[soft]', `${name} 跳过：${r.text.replace(/\s+/g, ' ').slice(0, 200)}`)
    return r
  }
  line('[ ok ]', `${name}：${describe(r)}`)
  return r
}

const clip = (s, n = 120) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .slice(0, n)

async function main() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, '..', 'mcp', 'index.ts')],
    env: { ...process.env, TAKEONE_API: API },
    stderr: 'inherit'
  })
  const client = new Client({ name: 'takeone-mcp-flow', version: '0.1.0' })
  await client.connect(transport)
  line('[info]', `回环 API ${API}`)

  const { tools } = await client.listTools()
  line('[info]', `工具 ${tools.length} 条`)

  // 1) 先看现状：没工程也要能答（这是「第一步」能不能走通的关键）
  await step(client, 'get_status', {}, (r) => {
    const cur = r.json?.project?.current
    return `current=${cur ? cur.name : '(无)'} / scaffolded=${r.json?.studio?.scaffolded}`
  })

  // 2) 建工程
  const made = await step(client, 'create_project', { format: 'explainer', name: NAME }, (r) => {
    const cur = r.json?.current
    return `${cur?.name ?? '?'} → ${cur?.dir ?? '?'}（片型 ${cur?.format ?? '?'}）`
  })
  const dir = made.json?.current?.dir ?? '(未知)'

  // 3) 技能工程骨架
  await step(
    client,
    'scaffold_project',
    {},
    (r) => `ok=${r.json?.ok} ${clip(r.json?.error ?? '', 80)}`
  )

  // 4) 读源码（行窗 + 头部说明）
  const read = await step(client, 'read_studio_file', { file: 'timeline.js' }, (r) =>
    clip(r.json?.head ?? r.text, 120)
  )
  // 结构化回执：正文在 .text 里（路由回的是 {file,lines,text,head,…}，不是 markdown）
  const timelineSrc = read.json?.text ?? ''

  // 5) 写源码：**原样写回**（等价改写）。这一步验的是围栏与整份覆盖通道，
  //    不验「AI 会不会写画面代码」——那是模型的事，脚本不该替它创作。
  if (timelineSrc.trim()) {
    await step(
      client,
      'write_studio_file',
      { file: 'timeline.js', text: timelineSrc },
      (r) => `${r.json?.file} ${r.json?.bytes}B / ${r.json?.lines} 行`
    )
  } else {
    line('[FAIL]', 'read_studio_file 拿到的正文是空的，写回一步没法验')
    failures += 1
  }

  // 6) 配乐（12 秒足够盖一条 8 秒的自检片）
  const bgm = await step(
    client,
    'synth_bgm',
    { bpm: 92, durationSec: 12, progression: 'am-f-c-g', seed: 7 },
    (r) => `${r.json?.file} ${r.json?.durationSec}s / ${r.json?.bars} 小节 / ${r.json?.bpm}BPM`
  )

  // 7) 音频实测（落点只认这个数）
  if (bgm.json?.ref) {
    await step(client, 'probe_audio', { file: bgm.json.ref }, (r) =>
      r.json?.ok
        ? `${r.json.durationSec}s / ${r.json.lufs} LUFS`
        : `量不到：${clip(r.json?.reason)}`
    )
  }

  // 8) 配音（要联网；不成就跳过其余音频面的判断）
  await soft(
    client,
    'tts_synthesize',
    { text: '这是一次外部 AI 的全流程自检。' },
    (r) => `${r.json?.file} ${r.json?.durationSec}s / ${r.json?.words?.length ?? 0} 词`
  )

  // 9) 音效 + 音效实测
  const sfx = await soft(
    client,
    'synth_sfx',
    { kind: 'impact' },
    (r) => `${r.json?.file} ${r.json?.durationSec}s`
  )
  if (sfx.json?.ref)
    await soft(client, 'probe_audio', { file: sfx.json.ref }, (r) => `${r.json?.durationSec}s`)

  // 10) 小样（0–1 秒）：只落 studio/preview/，不是成片
  await step(
    client,
    'render_preview',
    { startSec: 0, durationSec: 1 },
    (r) => `ok=${r.json?.ok} ${clip(r.json?.error ?? '', 80)}`
  )

  // 11) 正式出片 + 复核
  if (!SKIP_BUILD) {
    const build = await step(client, 'run_build', {}, (r) => {
      const d = r.json?.digest ?? {}
      return `ok=${r.json?.ok} mp4=${d.deliverable?.mp4 ?? '(无)'} qa=${d.qa?.passCount ?? 0}PASS/${d.qa?.failCount ?? 0}FAIL ${clip(r.json?.error ?? '', 80)}`
    })
    if (!build.json?.ok) line('[warn]', '出片没过：上面那条就是 qa 的原话，脚本不替它修')
    await step(client, 'run_verify', {}, (r) => `ok=${r.json?.ok} ${clip(r.json?.error ?? '', 80)}`)
    await step(client, 'read_qa', {}, (r) => clip(r.text, 140))
    await step(
      client,
      'render_strip',
      {},
      (r) =>
        `材料 ${(r.json?.items ?? []).filter((i) => i.present).length} 项，缺 ${(r.json?.missing ?? []).length} 项`
    )
  } else {
    line('[info]', '--skip-build：跳过 run_build / run_verify / read_qa / render_strip')
  }

  // 12) 角色卡与账本（外部 AI 靠前者决定「用什么口径」，靠后者查「谁改了什么」）
  await step(
    client,
    'list_roles',
    {},
    (r) => `${(r.json?.roles ?? []).map((x) => x.label).join(' / ')}`
  )
  await step(
    client,
    'get_journal',
    { limit: 5 },
    (r) => `${r.json?.entries?.length ?? 0} 条（新在前）`
  )

  await client.close()

  line('', '')
  line('[done]', `工程留在：${dir}`)
  if (failures) {
    line('[done]', `失败 ${failures} 步${softs ? `，跳过 ${softs} 步` : ''}`)
    process.exit(1)
  }
  line('[done]', `全流程通过${softs ? `（${softs} 步因环境跳过）` : ''}`)
}

main().catch((e) => {
  console.error('[mcp-flow] 崩了：', e instanceof Error ? e.message : e)
  process.exit(1)
})
