/**
 * 只用 MCP 造一条 20 秒的片子 —— 一个真实的「外部 AI 宿主」长什么样。
 *
 * 它不做任何内部调用：源码从 scripts/fixtures/mcp-20s 通过 write_studio_file 推上去，
 * 出片走 run_build，复核走 run_verify / read_qa，看效果走 see_frame（图像直接落盘）。
 *
 * 用法（先 npm start，让应用开着）：
 *   node scripts/mcp-20s.mjs                  # 推源码 → 出片 → 复核 → 抽帧
 *   node scripts/mcp-20s.mjs --write-only     # 只推源码，不出片
 *   node scripts/mcp-20s.mjs --frames 1.5,5.5,9.5,13.5,18   # 指定抽帧秒点
 *
 * 端口自动读 <userData>/loopback-port.txt；也可 TK_BASE / TK_PORT 直指。
 * 工程要事先建好并 scaffold 过（没有就先用 MCP 的 create_project + scaffold_project）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const FIXTURES = join(import.meta.dirname, 'fixtures', 'mcp-20s')
const WRITE_ONLY = process.argv.includes('--write-only')

function arg(name) {
  const i = process.argv.indexOf(`--${name}`)
  if (i >= 0) return process.argv[i + 1]
  const pre = `--${name}=`
  return process.argv.find((a) => a.startsWith(pre))?.slice(pre.length)
}

function discoverApi() {
  const base = process.env.TK_BASE?.trim()
  if (base) return base.replace(/\/+$/, '')
  const port = process.env.TK_PORT?.trim()
  if (port) return `http://127.0.0.1:${port}`
  const dirs = []
  if (process.platform === 'win32' && process.env.APPDATA)
    dirs.push(join(process.env.APPDATA, 'takeone'))
  else if (process.platform === 'darwin')
    dirs.push(join(homedir(), 'Library', 'Application Support', 'takeone'))
  else dirs.push(join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'takeone'))
  for (const d of dirs) {
    try {
      const n = readFileSync(join(d, 'loopback-port.txt'), 'utf8').trim()
      if (/^\d+$/.test(n)) return `http://127.0.0.1:${n}`
    } catch {
      // 下一处
    }
  }
  console.error('找不到回环端口：先 npm start，或用 TK_BASE=http://127.0.0.1:<port> 指定')
  process.exit(1)
}

function say(tag, msg) {
  console.log(`${tag} ${msg}`)
}

async function main() {
  const API = discoverApi()
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, '..', 'mcp', 'index.ts')],
    env: { ...process.env, TAKEONE_API: API },
    stderr: 'inherit'
  })
  const client = new Client({ name: 'takeone-mcp-20s', version: '0.1.0' })
  await client.connect(transport)
  say('[info]', `回环 API ${API}`)

  /** 调一次工具：文本回执解析成 json；图像回执原样返回 */
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args })
    const out = { ok: !r.isError, blocks: r.content ?? [], text: '', json: null, image: null }
    for (const c of out.blocks) {
      if (c.type === 'text') out.text += c.text
      if (c.type === 'image') out.image = c
    }
    try {
      out.json = JSON.parse(out.text)
    } catch {
      // 纯文本回执（read_qa 是）
    }
    if (out.json && out.json.ok === false) out.ok = false
    return out
  }

  // ── 1. 现状：不猜，先问 ──
  const st = await call('get_status')
  const cur = st.json?.project?.current
  if (!cur) throw new Error('没有当前工程：先用 MCP 的 create_project 建一个')
  const dir = cur.dir
  say('[info]', `工程 ${cur.name}（${cur.format}）· ${dir}`)
  if (!st.json?.studio?.scaffolded && !st.json?.scaffolded)
    throw new Error('还没 scaffold：先调 scaffold_project')
  say('[info]', `骨架已就绪 · 技能 ${st.json?.skill?.root ?? '?'}`)

  // ── 2. 推源码（整份覆盖：读得懂才写得对） ──
  for (const file of ['timeline.js', 'score.mjs', 'index.html']) {
    const text = readFileSync(join(FIXTURES, file), 'utf8')
    const r = await call('write_studio_file', { file, text })
    if (!r.ok) throw new Error(`写 ${file} 失败：${r.text.slice(0, 300)}`)
    say('[write]', `${file} · ${text.length} 字`)
  }

  if (WRITE_ONLY) {
    say('[done]', '源码已推上去（没出片）')
    await client.close()
    return
  }

  // ── 3. 出片（唯一会覆盖成片的动作；这里用户已经明说"试一条 20 秒"） ──
  const started = Date.now()
  const build = await call('run_build', { fps: 30, size: '1920x1080' })
  const buildSec = ((Date.now() - started) / 1000).toFixed(1)
  const qa = build.json?.digest?.qa
  if (!build.ok) {
    say('[FAIL]', `出片没过：${build.json?.error ?? build.text.slice(0, 400)}`)
    if (qa) {
      for (const f of qa.fails ?? []) say('   fail', `${f.id}: ${f.detail ?? ''}`)
      for (const w of qa.warns ?? []) say('   warn', `${w.id}: ${w.detail ?? ''}`)
    }
    await client.close()
    process.exit(2)
  }
  say(
    '[build]',
    `成片 ok · ${buildSec}s · pass ${qa?.pass ?? '?'} / fail ${qa?.fail ?? 0} / notChecked ${qa?.notChecked ?? 0}`
  )
  for (const f of qa?.fails ?? []) say('   fail', `${f.id}: ${f.detail ?? ''}`)
  for (const w of qa?.warns ?? []) say('   warn', `${w.id}: ${w.detail ?? ''}`)
  const mp4raw = build.json?.digest?.deliverable?.mp4 ?? join('studio', 'out', 'final.mp4')
  const mp4 = isAbsolute(mp4raw) ? mp4raw : join(dir, mp4raw)
  say('[build]', `产物 ${mp4}`)

  // ── 4. 复核：拿同一份源码再判一遍（--expect-duration 会比对 timeline 的 DUR） ──
  const ver = await call('run_verify')
  const vq = ver.json?.digest?.qa
  say(
    '[verify]',
    `${ver.ok ? 'ok' : 'FAIL'} · pass ${vq?.pass ?? '?'} / fail ${vq?.fail ?? 0} / notChecked ${vq?.notChecked ?? 0}`
  )
  for (const f of vq?.fails ?? []) say('   fail', `${f.id}: ${f.detail ?? ''}`)

  // ── 5. QA 人话（read_qa 回的是给人看的那段） ──
  const rq = await call('read_qa')
  const line = rq.text.trim().split('\n').slice(0, 4).join(' / ')
  say('[qa]', line || '（空）')

  // ── 6. 看帧：先把成片导入 media（抽帧只认 media/ 下的裸文件名），再按秒点取图 ──
  const imp = await call('import_media', { path: String(mp4) })
  if (!imp.ok) {
    say('[warn]', `成片没能导入 media：${imp.text.slice(0, 200)}`)
    await client.close()
    return
  }
  const ref = imp.json?.file ?? 'final.mp4'
  say(
    '[media]',
    `${ref} · ${imp.json?.durationSec ?? '?'}s · ${imp.json?.width ?? '?'}x${imp.json?.height ?? '?'}`
  )

  const seconds = (arg('frames') ?? '1.5,5.5,9.5,13.5,18')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter(Number.isFinite)
  const outDir = join(tmpdir(), 'takeone-20s-frames')
  mkdirSync(outDir, { recursive: true })
  for (const sec of seconds) {
    const fr = await call('see_frame', { ref, timeSec: sec })
    if (!fr.image) {
      say('[warn]', `${sec}s 没拿到图：${fr.text.slice(0, 120)}`)
      continue
    }
    const file = join(outDir, `frame-${String(sec).replace('.', '_')}.jpg`)
    writeFileSync(file, Buffer.from(fr.image.data, 'base64'))
    say('[frame]', `${sec}s → ${file}（${Math.round(fr.image.data.length * 0.75)} B）`)
  }
  say('[done]', `20 秒成片已出：${mp4}`)
  await client.close()
}

await main()
