/**
 * 真机成片冒烟（P6-7 入库版）：只做「人」的那三件事——点跑、给点头、看事件。
 * 内容一个字都不替内部 AI 做：画面、配音、音轨、出片全由 run 里的角色自己走。
 *
 * 用法（另开一窗 npm start 之后）：
 *   node scripts/film-smoke.mjs --prompt "做一条 20 秒的短片，内容你定"
 *   node scripts/film-smoke.mjs --prompt "…" --name "验收片" --minutes 30
 *
 * 端口不用手填：主进程每次启动会把端口覆盖写到 <userData>/loopback-port.txt，这里按平台找；
 * 也接受 TK_BASE（形如 http://127.0.0.1:60466）或 TK_PORT 直指。
 * 事件流写临时 jsonl（TK_LOG 可指定），默认不落仓库——冒烟日志不该进提交。
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

function arg(name) {
  const i = process.argv.indexOf(`--${name}`)
  if (i >= 0) return process.argv[i + 1]
  const pre = `--${name}=`
  return process.argv.find((a) => a.startsWith(pre))?.slice(pre.length)
}

function portCandidates() {
  const userDirs = []
  if (process.platform === 'win32' && process.env.APPDATA) {
    userDirs.push(join(process.env.APPDATA, 'takeone'))
  } else if (process.platform === 'darwin') {
    userDirs.push(join(homedir(), 'Library', 'Application Support', 'takeone'))
  } else {
    const config = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
    userDirs.push(join(config, 'takeone'))
  }
  return userDirs.map((d) => join(d, 'loopback-port.txt'))
}

function discoverBase() {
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

const BASE = discoverBase()
const NAME = arg('name') ?? process.env.TK_NAME ?? '成片冒烟'
const PROMPT = (arg('prompt') ?? process.env.TK_PROMPT ?? '做一条 20 秒的短片，内容你定').trim()
const MINUTES = Number(arg('minutes') ?? process.env.TK_MINUTES ?? 50)
const LOG =
  arg('log') ?? process.env.TK_LOG ?? join(tmpdir(), `takeone-film-smoke-${Date.now()}.jsonl`)

async function api(path, body) {
  const r = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${path} → ${r.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

const ts = () => new Date().toISOString().slice(11, 19)
const brief = (f) => {
  const one = (s) =>
    String(s ?? '')
      .replace(/\s+/g, ' ')
      .slice(0, 220)
  switch (f.type) {
    case 'run_started':
      return `${f.provider}/${f.model} · 工具 ${f.tools.length} 条 · 思考 ${f.thinking}`
    case 'tool_call':
      return `${f.role ? `[${f.role}] ` : ''}${f.tool} ${one(JSON.stringify(f.args ?? {}))}`
    case 'tool_result':
      return `${f.role ? `[${f.role}] ` : ''}${f.tool} ${f.ok ? 'OK' : 'ERR'} ${one(f.text)}`
    case 'assistant_text':
      return `${f.role ? `[${f.role}] ` : ''}${one(f.text)}`
    case 'delegate_start':
      return `→ ${f.role}：${one(f.task)}`
    case 'delegate_end':
      return `← ${f.role} ${f.ok ? '交回' : '没交回'}：${one(f.text)}`
    case 'approval_required':
      return `要点头：${f.tool} ${one(JSON.stringify(f.args ?? {}))}`
    case 'approval_resolved':
      return `${f.tool} → ${f.decision}${f.note ? `（${one(f.note)}）` : ''}`
    case 'turn_end':
      return `回合 ${f.turn} · 累计工具 ${f.toolCalls}`
    case 'error':
      return `错误：${one(f.message ?? f.text)}`
    case 'run_finished':
      return `${f.status} · 回合 ${f.turns} · 工具 ${f.toolCalls} · tokens ${f.tokens} · $${f.costUsd}`
    default:
      return ''
  }
}

const controller = new AbortController()
let finished = null
const approvals = []

function appendLine(f) {
  appendFileSync(LOG, JSON.stringify(f) + '\n')
}

;(async () => {
  const res = await fetch(`${BASE}/agent/events?after=0`, { signal: controller.signal })
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, nl)
      buf = buf.slice(nl + 2)
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue
        let f
        try {
          f = JSON.parse(line.slice(5).trim())
        } catch {
          continue
        }
        appendLine(f)
        console.log(`${ts()} #${String(f.seq).padStart(4)} ${f.type.padEnd(17)} ${brief(f)}`)
        if (f.type === 'approval_required') {
          approvals.push({ tool: f.tool, args: f.args })
          try {
            await api('/agent/approve', {
              callId: f.callId,
              decision: 'approve',
              note: '真机成片冒烟放行'
            })
          } catch (e) {
            console.log(`${ts()} !! 放行失败：${e.message}`)
          }
        }
        if (f.type === 'run_finished') finished = f
      }
    }
  }
})().catch((e) => {
  if (e.name !== 'AbortError') console.log(`${ts()} !! 事件流断了：${e.message}`)
})

console.log(`${ts()} 后端 ${BASE} · 事件日志 ${LOG}`)

// 建工程 + 打开（工程名与片型是人定的，内容归内部 AI）
const created = await api('/projects', { name: NAME, format: 'explainer' })
const dir = created.current?.dir
if (!dir) throw new Error('建完工程没拿到 current.dir')
console.log(`${ts()} 工程 ${dir}`)
await api('/projects/open', { dir })

const started = await api('/agent/run', { prompt: PROMPT, dir, role: 'supervisor' })
console.log(
  `${ts()} run ${started.runId} 起跑（${started.status.provider}/${started.status.model}）`
)

const DEADLINE = Date.now() + MINUTES * 60_000
const LIVE = new Set(['running', 'waiting_approval'])
let lastBeat = 0
while (!finished && Date.now() < DEADLINE) {
  await new Promise((r) => setTimeout(r, 4000))
  // 事件流万一断了，状态机也能收口：状态离开 LIVE 就是这条 run 落地了
  const st = await api('/agent/status')
  if (!LIVE.has(st.state) && st.state !== 'idle') finished = { status: st.state, ...st }
  if (Date.now() - lastBeat > 60_000) {
    lastBeat = Date.now()
    console.log(`${ts()} … 还在跑：${st.state} · 回合 ${st.turns} · 工具 ${st.toolCalls}`)
  }
}
console.log(`${ts()} 收尾：${finished ? finished.status : '没等到 run_finished（还在跑或已断流）'}`)

const finalStatus = await api('/agent/status')
console.log(JSON.stringify(finalStatus, null, 1))
const studio = await api('/studio/status')
console.log(
  JSON.stringify(
    {
      scaffolded: studio.scaffolded,
      studioDir: studio.studioDir,
      deliverable: studio.deliverable,
      build: {
        state: studio.build.state,
        phase: studio.build.phase,
        tail: studio.build.tail.slice(-6),
        result: studio.build.result
      }
    },
    null,
    1
  )
)
console.log(`放行记录：${approvals.map((a) => a.tool).join(' / ') || '（无）'}`)
controller.abort()

if (finished?.status !== 'done') process.exitCode = 1
