/**
 * 内部 AI 内核冒烟：不起 Electron、不联网，用 stub 档真跑一次 run，把事件流原样打到终端。
 * CI 之外想一眼看清「工具面 + 双闸 + 账本 + 会话落盘」怎么串起来，跑这条。
 *
 * 用法：node --experimental-transform-types scripts/agent-smoke.mjs [工程目录]
 * 不给目录 = 临时造一个工程，跑完连写带删地自检（含一次真落盘：silent 配音）；
 * 给目录 = 只读体检（脚本里没有写轨工具），并且绝不碰你的 userData——会话落在临时目录。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectService } from '../src/main/project/store.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { AgentService } from '../src/main/agent/service.ts'
import { sessionKeyOf } from '../src/main/agent/session.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

const target = process.argv[2]
const scratch = mkdtempSync(join(tmpdir(), 'takeone-agent-smoke-'))
const userData = join(scratch, 'userdata')

try {
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir: join(userData, 'Projects') })
  const projects = new ProjectService(settings, userData)
  const dir = target ?? join(userData, 'Projects', projects.create('冒烟片', 'explainer').name)
  const docFile = join(dir, PROJECT_FILE_NAME)
  const before = readFileSync(docFile, 'utf8')
  // 给了真工程就只跑读轨：冒烟脚本不该在用户的盘上留痕
  const script = target
    ? [
        { tool: 'list_media' },
        { tool: 'list_audio' },
        { tool: 'get_journal' },
        { text: '只读体检完成。' }
      ]
    : [
        { tool: 'tts_synthesize', args: { text: '内核冒烟一句话。', fileName: 'smoke-1.wav' } },
        { tool: 'list_audio' },
        { tool: 'get_journal' },
        { text: '已落一条配音并体检。' }
      ]

  const svc = new AgentService({
    projects,
    getAgent: () => ({ provider: 'stub' }),
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData,
    log: (m) => console.log(`[agent-smoke] ${m}`)
  })
  svc.subscribe((f) => {
    const detail =
      f.type === 'run_started'
        ? `${f.provider}/${f.model} · 工具 ${f.tools.length} 条`
        : f.type === 'tool_call'
          ? `${f.tool} ${JSON.stringify(f.args ?? {}).slice(0, 60)}`
          : f.type === 'tool_result'
            ? `${f.ok ? 'OK' : 'ERR'} ${f.text.replace(/\s+/g, ' ').slice(0, 90)}`
            : f.type === 'assistant_text'
              ? f.text.replace(/\s+/g, ' ').slice(0, 90)
              : f.type === 'turn_truncated'
                ? `输出被截断，续写 ${f.resume}/${f.max}`
                : f.type === 'run_finished'
                  ? `${f.status} · 回合 ${f.turns} · 工具 ${f.toolCalls}`
                  : ''
    console.log(`#${String(f.seq).padStart(3)} ${f.type.padEnd(18)} ${detail}`)
  })

  const sessionKey = sessionKeyOf({ kind: 'project', dir })
  const runId = svc.start({
    prompt: target ? '冒烟：只读地看一遍现状。' : '冒烟：落一条配音、读清单、看账本。',
    role: 'supervisor',
    dir,
    sessionKey,
    script
  })
  await svc.idle()

  const st = svc.status()
  const after = readFileSync(docFile, 'utf8')
  const journal = projects.readJournalAt(dir, { limit: 20 })
  const checks = target
    ? [
        ['run 正常收尾', st.state === 'done'],
        ['三条读工具都跑过', st.toolCalls === 3],
        ['只读：project.json 一字未动', after === before],
        ['会话落在临时 userData', svc.sessionMessages(sessionKey).length > 0]
      ]
    : [
        ['run 正常收尾', st.state === 'done'],
        ['三条工具都跑过（含一次落盘）', st.toolCalls === 3],
        ['配音落在 audio/smoke-1.wav', existsSync(join(dir, 'audio', 'smoke-1.wav'))],
        ['账本署名 agent', journal.entries.some((e) => e.source === 'agent')],
        ['project.json 一字未动', after === before],
        ['会话按目录键落了文件', svc.sessionMessages(sessionKey).length > 0]
      ]
  console.log(`\n[agent-smoke] run ${runId} 绑 ${dir}`)
  for (const [name, pass] of checks) console.log(`${pass ? '[ok]' : '[!!]'} ${name}`)
  if (checks.some(([, pass]) => !pass)) process.exitCode = 1
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
