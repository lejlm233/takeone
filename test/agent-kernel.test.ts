/**
 * 内部 AI 内核验收测试（M14–M18）：stub 端到端、隔离三断言、交接、审批闸、治理闸、
 * 事件回放、角色管线、模型配置、生命周期收口。
 *
 * 全批不打网：provider 走 stub（pi 的 faux provider 按固定计划回放），
 * 所以这里锁的是「状态机 + 工具面 + 闸」的行为，不是模型智商。
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  AGENT_ROLE_CARDS,
  AGENT_TOOLS,
  DEFAULT_STUB_PLAN,
  INSPIRATION_TOOL_NAMES,
  agentRoleCard,
  agentToolNamesFor,
  isApprovalRequired,
  type AgentFrame,
  type AgentStubStep,
  type RunRecord
} from '../src/shared/agent-contract.ts'
import { pickExpired } from '../src/main/agent/lifecycle.ts'
import { loadAgentRules, resetAgentRulesForTest } from '../src/main/agent-rules.ts'
import type { AgentSettings } from '../src/shared/settings-schema.ts'
import {
  AGENT_THINKING_LABELS,
  AGENT_THINKING_LEVELS,
  agentSettingsSchema,
  thinkingLabelOf
} from '../src/shared/settings-schema.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'
import type { LongOverview } from '../src/shared/skill-protocol.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { SettingsStore } from '../src/main/settings.ts'
import {
  AgentService,
  defaultSystemPrompt,
  projectSizeNote,
  projectNameFromGoal,
  type StartInput
} from '../src/main/agent/service.ts'
import { buildAgentTools } from '../src/main/agent/tools.ts'
import {
  buildRolePrompt,
  extractJsonObject,
  looksLikeSchemaEcho,
  parseOpinion,
  retryInstruction
} from '../src/main/agent/roles.ts'
import { SessionStore, sessionKeyOf } from '../src/main/agent/session.ts'
import { createRunTarget, normalizeCompletionsBaseUrl } from '../src/main/agent/pi.ts'

let userData = ''
let projectsDir = ''
let settings: SettingsStore

/**
 * 造一个能过导入白名单的源文件当「写轨样本」。
 * 内容随便：探测失败也照样复制进 media/（账本如实记「探测失败」），
 * 写轨要验的是「只落绑定那个工程」，不是 ffmpeg 能不能解。
 */
function makeSourceFile(name = 'clip.png'): string {
  const p = join(userData, 'incoming', name)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, 'takeone-kernel-test')
  return p
}

interface Harness {
  svc: AgentService
  frames: AgentFrame[]
  run: (input: Partial<StartInput> & Pick<StartInput, 'dir'>) => string
  setCfg: (patch: Partial<AgentSettings>) => void
}

/** 一套 harness = 一个 AgentService + 它的事件订阅；cfg 可改（闸按设置生效）、studio 可桩（P6 的读写通道） */
function harness(
  projects: ProjectService,
  overrides: Partial<AgentSettings> = {},
  studio?: unknown
): Harness {
  let cfg: AgentSettings = { provider: 'stub', ...overrides }
  const svc = new AgentService({
    projects,
    studio: studio as never,
    getAgent: () => cfg,
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData
  })
  const frames: AgentFrame[] = []
  svc.subscribe((f) => frames.push(f))
  return {
    svc,
    frames,
    setCfg: (patch) => {
      cfg = { ...cfg, ...patch }
    },
    run: (input) =>
      svc.start({
        prompt: '内核自测',
        role: 'supervisor',
        sessionKey: sessionKeyOf(
          input.dir ? { kind: 'project', dir: input.dir } : { kind: 'home' }
        ),
        ...input
      })
  }
}

/** 造一条只跑固定计划的 stub 脚本 */
const plan = (...steps: AgentStubStep[]): AgentStubStep[] => steps

const types = (frames: AgentFrame[]): string[] => frames.map((f) => f.type)
type FrameOf<T extends AgentFrame['type']> = Extract<AgentFrame, { type: T }>
/** 某类型的所有帧：窄化到那个成员，断言字段时不用再写三元 */
const of = <T extends AgentFrame['type']>(frames: AgentFrame[], type: T): FrameOf<T>[] =>
  frames.filter((f): f is FrameOf<T> => f.type === type)
/** 该类型的第一帧 */
const first = <T extends AgentFrame['type']>(
  frames: AgentFrame[],
  type: T
): FrameOf<T> | undefined => of(frames, type)[0]

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'takeone-kernel-'))
  projectsDir = join(userData, 'Projects')
  settings = new SettingsStore(userData)
  settings.save({ projectsDir })
})

afterEach(() => {
  rmSync(userData, { recursive: true, force: true })
})

// ===== 1. stub 端到端 =====

test('stub 端到端：缺省空跑计划 = 两条读工具 + 一句汇报，落盘零变化、会话六条', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('内核空跑', 'explainer').name)
  const docBefore = readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')
  const h = harness(projects, { vision: true })

  const runId = h.run({ dir, prompt: '看看现状' })
  await h.svc.idle()

  assert.equal(runId.length, 8)
  assert.equal(h.svc.status().state, 'done')
  assert.equal(h.frames[0].type, 'run_started')
  assert.equal(h.frames.at(-1)?.type, 'run_finished')
  assert.equal(types(h.frames).filter((t) => t === 'run_finished').length, 1, '收尾只发一次')

  const started = first(h.frames, 'run_started')
  assert.deepEqual(
    started?.tools,
    agentToolNamesFor(dir, true),
    'run_started 声明的工具面 = 契约里的工程态全集'
  )
  assert.deepEqual(
    of(h.frames, 'tool_call').map((f) => f.tool),
    DEFAULT_STUB_PLAN.filter((s) => 'tool' in s).map((s) => ('tool' in s ? s.tool : ''))
  )
  assert.deepEqual(
    of(h.frames, 'tool_result').map((f) => f.ok),
    [true, true],
    '读轨不该报错'
  )
  assert.match(
    of(h.frames, 'assistant_text')
      .map((f) => f.text)
      .join(''),
    /stub 空跑/
  )
  // 回合数按 turn_start 计：两条工具回合 + 一条汇报回合
  assert.equal(of(h.frames, 'turn_end').length, 3)
  assert.equal(h.svc.status().turns, 3)
  assert.equal(h.svc.status().toolCalls, 2)

  // 只读计划不落盘：project.json 逐字节不变，账本里没有 agent 署名
  assert.equal(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8'), docBefore)
  assert.equal(projects.readJournalAt(dir, { limit: 50 }).entries.length, 0)

  // 会话按 message_end 单源落账：user + assistant×3 + toolResult×2，一条不重不漏
  const msgs = h.svc.sessionMessages(sessionKeyOf({ kind: 'project', dir })).map((m) => m.role)
  assert.deepEqual(msgs, [
    'user',
    'assistant',
    'toolResult',
    'assistant',
    'toolResult',
    'assistant'
  ])
})

// ===== 1b. 幂等起跑（同一条消息发两遍的防呆）=====

test('幂等起跑：同一会话连按两次发送只认第一条 run，不另起第二条', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('幂等起跑', 'explainer').name)
  const h = harness(projects)
  const input: Parameters<typeof h.svc.startOrReuse>[0] = {
    prompt: '只发一遍',
    dir,
    role: 'supervisor',
    sessionKey: sessionKeyOf({ kind: 'project', dir })
  }
  const first = h.svc.startOrReuse(input)
  const second = h.svc.startOrReuse(input)
  assert.equal(second, first, '重复发送拿到同一个 runId')
  await h.svc.idle()
  assert.equal(of(h.frames, 'run_started').length, 1, '只起一条 run')
  assert.equal(of(h.frames, 'run_finished').length, 1, '只收尾一次')
})

test('幂等起跑：别的会话在跑时照旧拒——单 run 纪律没被放宽', async () => {
  const projects = new ProjectService(settings, userData)
  const dirA = join(projectsDir, projects.create('幂等A', 'explainer').name)
  const dirB = join(projectsDir, projects.create('幂等B', 'explainer').name)
  const h = harness(projects)
  h.svc.startOrReuse({
    prompt: 'A',
    dir: dirA,
    role: 'supervisor',
    sessionKey: sessionKeyOf({ kind: 'project', dir: dirA })
  })
  assert.throws(
    () =>
      h.svc.startOrReuse({
        prompt: 'B',
        dir: dirB,
        role: 'supervisor',
        sessionKey: sessionKeyOf({ kind: 'project', dir: dirB })
      }),
    /已有会话在跑/,
    '不同会话要起新 run 时仍按单机单任务拦住'
  )
  await h.svc.idle()
})

test('幂等起跑：上一轮收尾后再发才起新 run', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('幂等续跑', 'explainer').name)
  const h = harness(projects)
  const input: Parameters<typeof h.svc.startOrReuse>[0] = {
    prompt: '第一句',
    dir,
    role: 'supervisor',
    sessionKey: sessionKeyOf({ kind: 'project', dir })
  }
  const first = h.svc.startOrReuse(input)
  await h.svc.idle()
  const second = h.svc.startOrReuse({ ...input, prompt: '第二句' })
  assert.notEqual(second, first, '收尾后是新的一条')
  await h.svc.idle()
  assert.equal(of(h.frames, 'run_started').length, 2)
})

// ===== 2. 隔离三断言 =====

test('隔离①：run 绑 A 期间 current 在 B，写轨只落 A 的 media 与账本，B 零字节变化', async () => {
  const projects = new ProjectService(settings, userData)
  const nameA = projects.create('隔离A', 'explainer').name
  const dirA = join(projectsDir, nameA)
  const dirB = join(projectsDir, projects.create('隔离B', 'explainer').name)
  // create 接管 current：此刻 current = B，run 绑 A
  assert.equal(projects.status().current?.dir, dirB)
  const docB = readFileSync(join(dirB, PROJECT_FILE_NAME), 'utf8')
  const src = makeSourceFile()

  const h = harness(projects)
  h.run({
    dir: dirA,
    prompt: '把这段素材导进来',
    script: plan({ tool: 'import_media', args: { path: src } }, { text: '已落一份素材。' })
  })
  await h.svc.idle()

  assert.equal(h.svc.status().state, 'done')
  assert.equal(first(h.frames, 'tool_result')?.ok, true, '写轨应过双闸')

  assert.deepEqual(readdirSync(join(dirA, 'media')), ['clip.png'], '素材落在绑定工程里')
  const journalA = projects.readJournalAt(dirA, { limit: 10 })
  assert.ok(journalA.entries.length > 0 && journalA.entries.every((e) => e.source === 'agent'))
  // B：字节不变、账本不涨、current 没被 run 带跑
  assert.equal(readFileSync(join(dirB, PROJECT_FILE_NAME), 'utf8'), docB)
  assert.equal(projects.readJournalAt(dirB, { limit: 10 }).entries.length, 0)
  assert.equal(existsSync(join(dirB, 'media', 'clip.png')), false, 'B 的 media/ 一个文件都不该多')
  assert.equal(projects.status().current?.dir, dirB)
})

test('隔离②：会话按目录哈希分文件，home 与 A、B 三条互不串话', async () => {
  const projects = new ProjectService(settings, userData)
  const dirA = join(projectsDir, projects.create('会话A', 'explainer').name)
  const dirB = join(projectsDir, projects.create('会话B', 'explainer').name)
  const keyA = sessionKeyOf({ kind: 'project', dir: dirA })
  const keyB = sessionKeyOf({ kind: 'project', dir: dirB })
  assert.notEqual(keyA, keyB)
  // 尾斜杠与大小写不该造出第二条会话（Windows 规范化）
  assert.equal(sessionKeyOf({ kind: 'project', dir: dirA + '\\' }), keyA)

  const h = harness(projects)
  h.run({ dir: dirA, prompt: 'A 的诉求', script: plan({ text: '收到 A。' }) })
  await h.svc.idle()
  h.run({ dir: dirB, prompt: 'B 的诉求', script: plan({ text: '收到 B。' }) })
  await h.svc.idle()
  h.run({ dir: null, prompt: '先聊聊片子', script: plan({ text: '好的，聊。' }) })
  await h.svc.idle()

  const textOf = (key: string): string =>
    h.svc
      .sessionMessages(key)
      .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
      .join('|')
  assert.match(textOf(keyA), /A 的诉求/)
  assert.doesNotMatch(textOf(keyA), /B 的诉求|先聊聊片子/)
  assert.match(textOf(keyB), /B 的诉求/)
  assert.doesNotMatch(textOf(keyB), /A 的诉求/)
  assert.match(textOf('home'), /先聊聊片子/)
  assert.equal(
    readFileSync(join(userData, 'agent', 'sessions', keyA, 'main.jsonl'), 'utf8')
      .trim()
      .split('\n').length,
    2
  )
})

test('隔离③：S0（dir=null）结构上没有写工具——模型点名下写轨也落不了盘', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('越界目标', 'explainer').name)
  const docBefore = readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')

  // 工具面：讨论态只注册 needsProject:false 的读轨（顺序 = 契约声明顺序），工程态不收 homeOnly。
  // 灵感库五条两种态都不给：主页会话的活是把灵感实施成片子，读写灵感归弹窗里的灵感会话。
  const notInspiration = (t: (typeof AGENT_TOOLS)[number]): boolean =>
    !INSPIRATION_TOOL_NAMES.has(t.name)
  const names = buildAgentTools({
    dir: null,
    projects,
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData
  }).map((t) => t.name)
  assert.deepEqual(
    names,
    AGENT_TOOLS.filter((t) => !t.needsProject && notInspiration(t)).map((t) => t.name),
    '讨论态 = 所有不绑工程的工具，但灵感库五条只给灵感会话'
  )
  assert.deepEqual(agentToolNamesFor(null), names)
  assert.deepEqual(
    agentToolNamesFor(dir),
    AGENT_TOOLS.filter(
      (t) =>
        !t.homeOnly &&
        notInspiration(t) &&
        t.name !== 'see_frame' &&
        t.name !== 'see_current_frame' &&
        t.name !== 'see_cover'
    ).map((t) => t.name),
    '工程态工具面 = 契约全集去掉 S0 专用、灵感五条与三条视觉工具（缺省不开视觉）'
  )
  const visionNames = buildAgentTools({
    dir,
    projects,
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData,
    vision: true
  }).map((t) => t.name)
  assert.deepEqual(visionNames, agentToolNamesFor(dir, true), '开视觉 = 全集（含 see_frame）')
  assert.ok(visionNames.includes('see_frame'))

  const h = harness(projects)
  h.run({
    dir: null,
    prompt: '帮我建个工程',
    script: plan(
      // stub 脚本可以「撒谎」点一个没注册的工具：这里要的是它落不了盘
      { tool: 'patch_doc', args: { ops: [{ op: 'replace', path: '/name', value: '谎报' }] } },
      { tool: 'add_narration', args: { text: '谎报' } },
      { text: '这一态我没有写盘工具。' }
    )
  })
  await h.svc.idle()

  const results = of(h.frames, 'tool_result')
  assert.equal(results.length, 2, '两条谎报的工具调用都要有回执')
  assert.deepEqual(
    results.map((f) => f.ok),
    [false, false],
    '未注册工具必须如实报错，不能静默成功'
  )
  for (const f of results) assert.notEqual(f.text, '', '报错要点名原因')
  assert.equal(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8'), docBefore, '一个字节都不该动')
  assert.equal(h.svc.status().dir, null)
  assert.match(defaultSystemPrompt(null), /这一态没有任何写盘工具/)
})

test('工程态总编说清「请点头 = 调用工具弹卡」：真机 run 572a7c45 在文本里问批准，run 停半空', () => {
  const prompt = defaultSystemPrompt(join(userData, 'Projects', 'x'))
  assert.match(prompt, /要点头就直接调用那条工具/)
  assert.match(prompt, /在文本里写「请批准 \/ 请你点头」不会弹卡/)
  // P1-F 三态分离：预览零确认、只有成片才调 run_build
  assert.match(prompt, /改完就能看见/)
  assert.match(prompt, /正式成片只在用户明确说/)
  assert.match(prompt, /不是你的收尾动作/)
  const runBuild = AGENT_TOOLS.find((t) => t.name === 'run_build')
  assert.match(runBuild?.description ?? '', /调用即弹审批卡/)
  assert.match(runBuild?.description ?? '', /只在用户明确说/)
})

test('工程画幅注入：内部 AI 每轮系统提示拿到 W/H 与排版纪律，不默认套 16:9', () => {
  const note = projectSizeNote('1080x1350')
  assert.ok(note)
  assert.match(note, /竖版 4:5（1080x1350）/)
  assert.match(note, /W=1080 \/ H=1350/)
  assert.match(note, /\?film=W,H/)
  assert.match(note, /--size/)
  assert.match(note, /stageSize\(\)/)
  assert.match(note, /不要写死 1920×1080/)
  assert.match(note, /U = min\(W,H\)\/1080/)
  assert.match(note, /你不能改 project\.json/)
  // 首页讨论态 / 老工程没有显式 size 时拿不到注入，别硬编一句错的画幅
  assert.equal(projectSizeNote(null), null)
  assert.equal(projectSizeNote(undefined), null)
  assert.equal(projectSizeNote('bad'), null)
})

// ===== 2.5 交接：S0 任务书 → S1 建工程开工（M15） =====

const BRIEF = {
  goal: '做一条 60 秒的东京之行 vlog，给家人看',
  theme: '轻盈的私人纪念，落在「一起走过的街」',
  plan: '开头一句问候 → 三段街景各配一句 → 收尾一句约下次',
  styleDraft: {
    name: '清晨站台',
    mood: '冷底暖字，像清晨的空站台',
    refs: ['lemo-opuscar / 清晨站台']
  },
  copySegments: [
    { text: '我们到东京了。', shotHint: 'title 镜起手' },
    { text: '清晨的站台只有我们。', shotHint: 'video 镜配素材一' }
  ],
  shotIdeas: [{ type: 'video', idea: '浅景深推近，配环境音' }],
  points: ['不要旁白太快', '素材用拖进来的那两个'],
  media: ['C:/Videos/tokyo-1.mp4', 'C:/Videos/tokyo-2.mp4']
} as const

test('交接：工程已建（片型已定）→ S0 交任务书 → handoff 接管它起 S1 并归档', async () => {
  const projects = new ProjectService(settings, userData)
  // 新流程：片型与目录在「提需求」之前就定了，handoff 只接管、不再建工程
  const created = projects.create('交接片', 'explainer')
  const h = harness(projects)
  h.run({
    dir: null,
    prompt: '先聊聊片子',
    script: plan({ tool: 'propose_brief', args: BRIEF }, { text: '方案交了，等你点头。' })
  })
  await h.svc.idle()

  assert.equal(
    first(h.frames, 'tool_result')?.ok,
    true,
    `任务书要收下：${first(h.frames, 'tool_result')?.text ?? '(没有回执)'}`
  )
  const proposed = first(h.frames, 'brief_proposed')
  assert.ok(proposed, 'UI 靠这一帧亮交接卡')
  assert.equal(proposed?.brief.goal, BRIEF.goal)
  assert.equal(h.svc.status().pendingBrief?.goal, BRIEF.goal)
  assert.equal(projects.status().current?.name, created.name, '工程在讨论之前就已经在了')

  const res = await h.svc.handoff({})
  assert.equal(res.name, '交接片')
  assert.equal(projects.status().current?.dir, res.dir, '接管既有工程：首页轮询据此跳编辑器')
  assert.equal(h.svc.status().pendingBrief, null, '书被消费掉了')
  assert.throws(
    () => h.svc.abandon(),
    /工程会话/,
    'S1 活着时「散会」不收：首页切走时的作废不能掐掉刚开工的活'
  )
  await h.svc.idle()
  assert.equal(h.svc.status().state, 'done')

  // S1 首条消息 = 物化后的任务书（结论进上下文，聊天原文不进），片型口径必须排在前面
  const firstMsg = JSON.stringify(
    h.svc.sessionMessages(sessionKeyOf({ kind: 'project', dir: res.dir }))[0]
  )
  assert.match(firstMsg, /用户在首页点头批准了下面这张任务书/)
  assert.match(firstMsg, /片型（工程属性，不可改）/)
  assert.match(firstMsg, /知识科普/)
  assert.match(firstMsg, /清晨的站台只有我们/)
  assert.match(firstMsg, /tokyo-2\.mp4/)
  assert.doesNotMatch(firstMsg, /先聊聊片子/, '聊天过程不搬进 S1')

  // briefs/ 落痕：这张书最后变成了哪个 run
  const files = readdirSync(join(userData, 'agent', 'briefs'))
  assert.equal(files.length, 1)
  const rec = JSON.parse(readFileSync(join(userData, 'agent', 'briefs', files[0]), 'utf8')) as {
    outcome: string
    runId: string
    dir: string
    brief: { goal: string }
  }
  assert.equal(rec.outcome, 'handed-off')
  assert.equal(rec.runId, res.runId)
  assert.equal(rec.dir, res.dir)
  // 账本上留下一笔：这个工程是批准过的任务书开出来的
  assert.match(
    JSON.stringify(projects.readJournalAt(res.dir, { limit: 50 }).entries),
    /brief /,
    '交接进账本'
  )
})

test('工程名从目标句取：没点名就用goal首句，切在标点、封顶 24 字、不劈代理对', async () => {
  // 首页用户常常不管目录叫什么：整句 goal 当名字会造出一条一百多字的路径，
  // 列表里读不了，还顶 Windows 路径长度——所以名字从 goal 的 first sentence 取
  assert.equal(
    projectNameFromGoal('做一条 60 秒的东京之行 vlog，给家人看'),
    '做一条60秒的东京之行vlog'
  )
  assert.equal(projectNameFromGoal('先定额度、再定品类：最后挑基金'), '先定额度再定品类')
  assert.equal(projectNameFromGoal('「新手怎么买第一只基金」？'), '新手怎么买第一只基金')
  assert.equal(projectNameFromGoal(''), '未命名短片')
  assert.equal(projectNameFromGoal('。。。！！'), '未命名短片')
  // 24 个「字」是码点不是 UTF-16 单元：CJK 扩展 B 的「𠀀」是代理对，slice(0,24) 会切出半个字符
  const wide = projectNameFromGoal('𠀀'.repeat(40))
  assert.equal(wide, '𠀀'.repeat(24))
  assert.equal(Array.from(wide).length, 24)
  assert.equal(wide.length, 48, '代理对占两个 UTF-16 单元——按码点封顶才没劈开它')

  const projects = new ProjectService(settings, userData)
  // 名字仍从 goal 首句取，但消费它的是「建工程」这一步（片型与目录都前移到提需求之前）。
  // 首页把用户诉求喂给 projects.create 时，目录名就是这么来的。
  const created = projects.create(projectNameFromGoal(BRIEF.goal), 'explainer')
  assert.equal(created.name, '做一条60秒的东京之行vlog')
  assert.ok(created.name.length <= 24, `目录名要短：${created.name}`)
  const h = harness(projects)
  h.run({
    dir: null,
    prompt: '先聊聊片子',
    script: plan({ tool: 'propose_brief', args: BRIEF }, { text: '方案交了，等你点头。' })
  })
  await h.svc.idle()
  const res = await h.svc.handoff({})
  assert.equal(res.name, created.name)
  assert.ok(res.dir.endsWith(created.name), `目录名要短：${res.dir}`)
  await h.svc.idle()
})

test('缺省空跑按态分脸：首页态自己把计划收到任务书，工程态才读文档与素材', async () => {
  const projects = new ProjectService(settings, userData)
  const created = projects.create('空跑交接', 'promo')
  const h = harness(projects)
  // 不给 script：dir=null 时缺省计划必须落到 propose_brief，
  // 否则无 key 联调点不出「同意实施」，还会冒出一堆被拒的工程面工具卡（假故障）
  h.run({ dir: null, prompt: '先聊聊片子' })
  await h.svc.idle()

  const proposed = first(h.frames, 'brief_proposed')
  assert.ok(proposed, '首页 stub 空跑要自己交一张书')
  assert.equal(
    of(h.frames, 'tool_result').filter((f) => !f.ok).length,
    0,
    '这一态没注册工程面工具，缺省计划不该点到它们'
  )
  assert.equal(h.svc.status().pendingBrief?.goal, proposed?.brief.goal)
  const res = await h.svc.handoff({})
  assert.equal(res.name, created.name)
  assert.equal(projects.status().current?.dir, res.dir, '无 key 也把「聊 → 批 → 开工」整条走通')
  await h.svc.idle()

  // 换到工程态：缺省计划回到读文档/读素材，不再交书
  const h2 = harness(projects)
  h2.run({ dir: res.dir, prompt: '按任务书开工' })
  await h2.svc.idle()
  const called = of(h2.frames, 'tool_call').map((f) => f.tool)
  assert.ok(
    called.includes('list_media') && called.includes('list_audio'),
    `工程态缺省该读现状：${called.join(',')}`
  )
  assert.equal(first(h2.frames, 'brief_proposed'), undefined, 'propose_brief 是讨论态专属')
})

test('S0 作废：任务书按 abandoned 归档、handoff 再要点名「没有待批准的方案」', async () => {
  const projects = new ProjectService(settings, userData)
  const h = harness(projects)
  h.run({
    dir: null,
    prompt: '再聊聊',
    script: plan({ tool: 'propose_brief', args: BRIEF }, { text: '交了。' })
  })
  await h.svc.idle()

  const out = h.svc.abandon()
  assert.deepEqual(out, { ok: true, cancelled: false, archived: true })
  assert.equal(h.svc.status().pendingBrief, null)
  const files = readdirSync(join(userData, 'agent', 'briefs'))
  const rec = JSON.parse(readFileSync(join(userData, 'agent', 'briefs', files[0]), 'utf8')) as {
    outcome: string
  }
  assert.equal(rec.outcome, 'abandoned')
  assert.equal(projects.status().current, null, '作废不建工程')
  await assert.rejects(() => h.svc.handoff({}), /手上没有待批准的方案/)
  // 再按一次作废：没东西可归，也不该炸
  assert.deepEqual(h.svc.abandon(), { ok: true, cancelled: false, archived: false })
})

// ===== 3. 审批闸（gated）：项目级工具挂 gated 轨，但只有「真出片」两条要人点头 =====

test('审批闸：只有 run_build / run_long_film 要点头；点已删的旧工具名仍拿到未注册回执', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('审批槽', 'explainer').name)
  assert.deepEqual(
    AGENT_TOOLS.filter((t) => t.track === 'gated').map((t) => t.name),
    [
      'scaffold_project',
      'run_build',
      'run_long_film',
      'run_verify',
      'render_preview',
      'render_cover',
      'open_workspace'
    ],
    '项目级工具挂 gated 轨（子循环结构上拿不到）'
  )
  // 只有产交付物的两条要点头。建骨架 / 小样 / 只读验收 / 封面 / 导航都不拦人——
  // 它们不产交付物（open_workspace 只是切页，不起进程），拦了就是白等一次点击
  assert.deepEqual(
    AGENT_TOOLS.filter((t) => isApprovalRequired(t.name)).map((t) => t.name),
    ['run_build', 'run_long_film'],
    '只有正式出片才弹审批卡'
  )
  for (const card of AGENT_ROLE_CARDS)
    for (const tool of card.tools)
      assert.notEqual(
        AGENT_TOOLS.find((t) => t.name === tool)?.track,
        'gated',
        `角色 ${card.id} 不能拿到审批工具`
      )

  const h = harness(projects)
  h.run({
    dir,
    prompt: '出片',
    script: plan({ tool: 'render_video', args: {} }, { text: '这条通道没有了。' })
  })
  await h.svc.idle()

  assert.equal(of(h.frames, 'approval_required').length, 0, '旧工具没触发审批闸')
  assert.equal(h.svc.status().state, 'done', 'run 不该卡在等点头上')
  assert.equal(h.svc.status().pendingApproval, null)
  const told = first(h.frames, 'tool_result')
  assert.equal(told?.ok, false, '已删的出片工具必须如实报错，不能静默成功')
  assert.notEqual(told?.text, '', '报错要点名原因')
  // 没有挂起时点「批准」：如实拒，不静默吞
  assert.throws(() => h.svc.approve('随便一个-callId', 'approve'), /没有等待中的审批/)
})

test('gated 工具真会把 run 挂成 waiting_approval，点头之后才执行', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('审批复活', 'explainer').name)
  let called = 0
  const studio = {
    build: () => {
      called += 1
      return 'job-stub'
    },
    scaffold: () => 'job-stub',
    verify: () => 'job-stub',
    studioDirAt: () => null,
    waitForResult: async () => ({
      ok: true,
      deliverable: { mp4: 'studio/out/final.mp4' },
      qa: { passCount: 3 },
      error: null
    })
  } as never
  const svc = new AgentService({
    projects,
    studio,
    getAgent: () => ({ provider: 'stub' }),
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData
  })
  const frames: AgentFrame[] = []
  svc.subscribe((f) => frames.push(f))
  svc.start({
    prompt: '出片',
    dir,
    role: 'supervisor',
    sessionKey: sessionKeyOf({ kind: 'project', dir }),
    script: plan({ tool: 'run_build', args: {} }, { text: '出片工具已经放行。' })
  })
  const approval = await (async () => {
    for (let i = 0; i < 100; i++) {
      const hit = of(frames, 'approval_required')[0]
      if (hit) return hit
      await new Promise((r) => setTimeout(r, 10))
    }
    return undefined
  })()
  assert.ok(approval, 'gated 工具必须发 approval_required 帧')
  assert.equal(svc.status().state, 'waiting_approval')
  assert.equal(svc.status().pendingApproval?.tool, 'run_build')
  assert.equal(called, 0, '没点头之前不许起出片进程')
  svc.approve(approval.callId, 'approve')
  await svc.idle()
  assert.equal(called, 1, '点头之后才真正调用出片服务')
  assert.equal(svc.status().state, 'done')
  assert.equal(svc.status().pendingApproval, null)
})

/**
 * 长片编排的服务桩：只记「按序调了哪些方法」并让章工程补过就有了。
 * 清单校验与就绪判据本身归 longform / studio 的测试，这里验的是工具那段的编排顺序。
 */
function longFilmStub(seq: string[], skillReady: () => boolean): Record<string, unknown> {
  const made = new Set<string>()
  const ids = ['c1', 'c2']
  const overview = (): LongOverview => ({
    skillReady: skillReady(),
    missingClis: skillReady() ? [] : ['scripts/build-long.mjs'],
    studioDir: 'studio',
    spec: {
      duration: 60,
      size: '1080x1920',
      fps: 30,
      chapters: ids.map((id) => ({ id, duration: 30, start: 0 }))
    },
    chapters: ids.map((id) => ({
      id,
      duration: 30,
      start: 0,
      project: `long/chapters/${id}`,
      scaffolded: made.has(id),
      hasAudio: true
    })),
    errors: ids.filter((id) => !made.has(id)).map((id) => `${id} 还没有技能工程`),
    warnings: [],
    estimate: { frames: 1800, chapters: 2 },
    lastBuild: null,
    out: null
  })
  return {
    longOverview: () => {
      seq.push('overview')
      return overview()
    },
    writeLongSpec: () => {
      seq.push('write-spec')
      return overview()
    },
    scaffoldChapter: (opts: { chapterId: string }) => {
      seq.push(`scaffold:${opts.chapterId}`)
      made.add(opts.chapterId)
      return 'job-stub'
    },
    buildLong: () => {
      seq.push('build-long')
      return 'job-stub'
    },
    waitForResult: async () => ({ ok: true, deliverable: null, qa: { passCount: 4 }, error: null })
  }
}

test('gated 长片工具：点头后补缺的章工程再出片，技能链没齐就点名不硬跑', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('长片编排', 'explainer').name)
  const seq: string[] = []
  let skillReady = true
  const studio = longFilmStub(seq, () => skillReady)
  const svc = new AgentService({
    projects,
    studio: studio as never,
    getAgent: () => ({ provider: 'stub' }),
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData
  })
  const frames: AgentFrame[] = []
  svc.subscribe((f) => frames.push(f))
  svc.start({
    prompt: '出长片',
    dir,
    role: 'supervisor',
    sessionKey: sessionKeyOf({ kind: 'project', dir }),
    script: plan({ tool: 'run_long_film', args: {} }, { text: '长片链走完了。' })
  })
  const approval = await (async () => {
    for (let i = 0; i < 100; i++) {
      const hit = of(frames, 'approval_required')[0]
      if (hit) return hit
      await new Promise((r) => setTimeout(r, 10))
    }
    return undefined
  })()
  assert.ok(approval, '长片工具同样要单独点头')
  assert.equal(approval.tool, 'run_long_film')
  assert.deepEqual(seq, [], '没点头之前一章都不许 scaffold，长片进程更不许起')
  // 技能根缺 build-long.mjs：就绪检查在最前面，编排一步都不迈
  skillReady = false
  svc.approve(approval.callId, 'approve')
  await svc.idle()
  const refused = first(frames, 'tool_result')
  assert.equal(refused?.ok, false, '缺 CLI 要如实报错')
  assert.match(String(refused?.text), /长片链不可用/)
  assert.deepEqual(seq, ['overview'], '缺链时只读快照：一章都不 scaffold')
  seq.length = 0

  const svc2 = new AgentService({
    projects,
    studio: longFilmStub(seq, () => true) as never,
    getAgent: () => ({ provider: 'stub' }),
    getTts: () => ({ provider: 'silent' }),
    userDataDir: userData
  })
  const frames2: AgentFrame[] = []
  svc2.subscribe((f) => frames2.push(f))
  svc2.start({
    prompt: '出长片',
    dir,
    role: 'supervisor',
    sessionKey: sessionKeyOf({ kind: 'project', dir }),
    script: plan({ tool: 'run_long_film', args: {} }, { text: '长片链走完了。' })
  })
  const approval2 = await (async () => {
    for (let i = 0; i < 100; i++) {
      const hit = of(frames2, 'approval_required')[0]
      if (hit) return hit
      await new Promise((r) => setTimeout(r, 10))
    }
    return undefined
  })()
  assert.ok(approval2)
  svc2.approve(approval2.callId, 'approve')
  await svc2.idle()
  assert.deepEqual(
    seq,
    ['overview', 'scaffold:c1', 'scaffold:c2', 'overview', 'build-long', 'overview'],
    '编排顺序：读快照 → 逐章补工程 → 重读确认就绪 → 起长片 → 回读产物'
  )
  const told = first(frames2, 'tool_result')
  assert.equal(told?.ok, true, '长片 stub 全程该报成功')
  assert.match(String(told?.text), /长片完成/)
})

// ===== 4. steer + 治理闸 =====

test('steer 注入的改口在下一个回合送达：落会话、发帧，run 照常收尾', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('改口工程', 'explainer').name)
  const h = harness(projects)
  // 在第一条工具回合里塞改口：那一刻 run 一定活着（agent 已挂上），
  // 比在 `start()` 之后抢时机稳——等 run 自己跑完再 steer 本来就应该被拒
  let steered = false
  h.svc.subscribe((f) => {
    if (steered) return
    if (f.type === 'tool_call' && !f.role) {
      steered = true
      assert.deepEqual(h.svc.steer('改成 9:16'), { ok: true })
    }
  })
  h.run({
    dir,
    prompt: '出一版',
    script: plan({ tool: 'list_media' }, { text: '收到，改竖屏。' })
  })
  await h.svc.idle()

  assert.equal(steered, true, '改口要真的在跑的时候塞进去')
  assert.equal(of(h.frames, 'steer').length, 1)
  assert.equal(first(h.frames, 'steer')?.text, '改成 9:16')

  const msgs = h.svc.sessionMessages(sessionKeyOf({ kind: 'project', dir }))
  assert.deepEqual(
    msgs.map((m) => m.role),
    ['user', 'assistant', 'toolResult', 'user', 'assistant'],
    'steer 那条必须真进上下文（单源：pi 的 message_end 落账，不重复）'
  )
  assert.equal(msgs.filter((m) => m.role === 'user').length, 2, '两条用户消息：原始诉求 + 改口')
  assert.equal(h.svc.status().state, 'done')
  // 收尾之后改口就过期了：不认
  assert.throws(() => h.svc.steer('迟到的改口'), /没有进行中的会话/)
})

test('没有回合上限：连跑多回合照常收束，状态与设置里都不再有回合/花费上限字段', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('无回合闸', 'explainer').name)
  const h = harness(projects)
  h.run({
    dir,
    prompt: '一直查',
    script: plan(
      { tool: 'list_media' },
      { tool: 'list_audio' },
      { tool: 'get_journal' },
      { tool: 'list_extensions' },
      { text: '五步都跑完了' }
    )
  })
  await h.svc.idle()

  assert.equal(h.svc.status().state, 'done', '没有回合闸，不会因「跑太多轮」被暂停')
  assert.equal(h.svc.status().turns, 5)
  assert.equal(h.svc.status().toolCalls, 4)
  assert.equal(first(h.frames, 'run_finished')?.status, 'done')

  // 治理字段整层移除：运行时状态与设置契约里都不该再出现「上限 / 挂起原因」
  const status = h.svc.status() as unknown as Record<string, unknown>
  for (const key of ['maxTurns', 'maxRunCostUsd', 'holdReason'])
    assert.equal(key in status, false, `运行时状态里不该再有 ${key}`)
  const parsed = agentSettingsSchema.parse({ provider: 'stub', maxTurns: 2, maxRunCostUsd: 1 })
  for (const key of ['maxTurns', 'maxRunCostUsd', 'studioBudget'])
    assert.equal(key in parsed, false, `设置契约里不该再有 ${key}`)
})

test('计价表只做透明记账：填了也不因花费暂停，costUsd 如实累计', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('只记账', 'explainer').name)
  const script = plan({ text: '这是一段会算出 token 的汇报文本' }, { text: '继续' })

  const h = harness(projects, { pricePerMTokens: { input: 3, output: 15 } })
  h.run({ dir, prompt: '汇报', script })
  await h.svc.idle()

  assert.equal(h.svc.status().state, 'done', '费用只记账，不设闸、不挂起')
  assert.equal(h.svc.status().costUsd > 0, true, 'faux 也报 output token，计价表生效')
  assert.equal(first(h.frames, 'run_finished')?.status, 'done')
})

// ===== 5. 事件回放 + 配置校验 =====

test('事件单源：seq 从 1 单调、eventsAfter 游标补看不重不漏', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('回放', 'explainer').name)
  const h = harness(projects)
  h.run({ dir, prompt: '看现状' })
  await h.svc.idle()

  const seqs = h.frames.map((f) => f.seq)
  assert.deepEqual(
    seqs,
    seqs.map((_, i) => i + 1),
    'seq 连续且从 1 起'
  )
  const mid = h.frames.length - 4
  const tail = h.svc.eventsAfter(mid)
  assert.equal(tail.length, 4)
  assert.equal(tail[0]?.seq, mid + 1)
  assert.equal(h.svc.status().lastSeq, h.frames.length)
  assert.equal(h.svc.eventsAfter(h.frames.length).length, 0)
})

test('开跑前的门：目录不在盘上、没配模型与没填 Key 都如实拒，一条事件都不发', () => {
  const projects = new ProjectService(settings, userData)
  const h = harness(projects)
  assert.throws(() => h.run({ dir: join(projectsDir, '没这个工程') }), /会话绑的目录不在磁盘上/)

  // 没模型 = 用不了（不再有「空跑」那层假语义）；状态里也带同一句话，页面据此先拦住人
  h.setCfg({ provider: 'openai' })
  assert.throws(() => h.run({ dir: null }), /还没配模型/)
  assert.match(String(h.svc.status().blockedReason), /还没配模型/)
  h.setCfg({ provider: 'openai', model: 'gpt-x' })
  // baseUrl 留空不再是死路：按官方基址走，拦下来的是缺 Key（不是缺 baseUrl）
  assert.throws(() => h.run({ dir: null }), /还没填 Key/)
  assert.match(String(h.svc.status().blockedReason), /还没填 Key/)
  h.setCfg({ provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'gpt-x' })
  assert.throws(() => h.run({ dir: null }), /还没填 Key/)
  assert.equal(h.frames.length, 0, '被拒的 run 不该留下任何帧')
  assert.equal(h.svc.status().state, 'idle')
  // 配齐了就报可用（null），stub 档也恒可用（CI 与测试替身靠它）
  h.setCfg({ provider: 'openai', model: 'gpt-x', apiKey: 'sk-x' })
  assert.equal(h.svc.status().blockedReason, null)
  h.setCfg({ provider: 'stub' })
  assert.equal(h.svc.status().blockedReason, null)
})

test('baseUrl 归一：文档里粘来的完整接口地址不会拼成双份 chat/completions', () => {
  // 形态各异的输入都要落到「SDK 能直接拼 /chat/completions 的基址」
  assert.equal(
    normalizeCompletionsBaseUrl('https://api.deepseek.com/chat/completions'),
    'https://api.deepseek.com'
  )
  assert.equal(
    normalizeCompletionsBaseUrl('https://api.deepseek.com/v1/chat/completions'),
    'https://api.deepseek.com/v1'
  )
  assert.equal(
    normalizeCompletionsBaseUrl('https://gw.example.com/v1/'),
    'https://gw.example.com/v1'
  )
  assert.equal(
    normalizeCompletionsBaseUrl('  https://api.deepseek.com  '),
    'https://api.deepseek.com'
  )
  // 不该误伤的：连字符结尾的段名、以及本来就正确的基址原样通过
  assert.equal(
    normalizeCompletionsBaseUrl('https://x.example/bar-completions'),
    'https://x.example/bar-completions'
  )
  assert.equal(
    normalizeCompletionsBaseUrl('https://api.openai.com/v1'),
    'https://api.openai.com/v1'
  )
  // 全被剥空时退回原值，不产出空基址
  assert.equal(normalizeCompletionsBaseUrl('/chat/completions'), '/chat/completions')
})

// ===== 5.6 深度思考等级（reasoning effort） =====

test('思考档契约：五档都有中文脸，空串与没暴露的档名一律拒', () => {
  for (const lv of AGENT_THINKING_LEVELS) {
    assert.equal(agentSettingsSchema.parse({ provider: 'openai', thinking: lv }).thinking, lv)
    assert.ok(AGENT_THINKING_LABELS[lv], `${lv} 缺中文标签`)
    assert.notEqual(thinkingLabelOf(lv), lv, `${lv} 该显示中文而不是档名`)
  }
  // 省 = 没选过：落到 undefined，由 service 按「关」缺省
  assert.equal(agentSettingsSchema.parse({ provider: 'stub' }).thinking, undefined)
  assert.equal(thinkingLabelOf(undefined), '关', '老配置/老帧没有这一格 = 那一时代就是关')
  // 自建网关自报的陌生档名照原样显示，不崩也不假装认识
  assert.equal(thinkingLabelOf('xhigh'), 'xhigh')
  for (const bad of ['', 'off ', 'xhigh', 'max', null, 3]) {
    assert.throws(
      () => agentSettingsSchema.parse({ provider: 'openai', thinking: bad }),
      () => true,
      `${JSON.stringify(bad)} 不该被当成一档`
    )
  }
})

test('思考档到线：openai 把它交给 pi 且模型自报支持思考，空跑恒 off', async () => {
  const cfg: AgentSettings = {
    provider: 'openai',
    model: 'gpt-x',
    apiKey: 'sk-not-used',
    thinking: 'high'
  }
  const t = await createRunTarget(cfg)
  assert.equal(t.thinkingLevel, 'high')
  // model.reasoning=false 时 pi 的 getSupportedThinkingLevels 会把任何档 clamp 成 off——
  // 这条自报是真端点能思考的前提，不是装饰
  assert.equal(t.model.reasoning, true)
  assert.equal((await createRunTarget({ ...cfg, thinking: undefined })).thinkingLevel, 'off')
  // 角色覆盖只换模型 id：档跟着这次 run 的设置走
  const sub = await createRunTarget(cfg, undefined, 'gpt-lite')
  assert.equal(sub.model.id, 'gpt-lite')
  assert.equal(sub.thinkingLevel, 'high')
  // 空跑（stub）的 faux 模型面没有思考一说，设了 high 也照实报 off
  assert.equal((await createRunTarget({ provider: 'stub', thinking: 'high' })).thinkingLevel, 'off')
})

test('状态与开跑帧报的是实档：空跑设置了 high 也只报 off，不骗 UI', async () => {
  const projects = new ProjectService(settings, userData)
  const h = harness(projects, { thinking: 'high' })
  assert.equal(h.svc.status().thinking, 'off', '空闲时的档要按 provider 说话')
  h.run({ dir: null, script: [{ text: '收到' }] })
  await h.svc.idle()
  assert.equal(first(h.frames, 'run_started')?.thinking, 'off')
  assert.equal(first(h.frames, 'run_finished')?.status, 'done')
})

test('连通性测试：stub 档回一句固定话、不开会话不落盘', async () => {
  const projects = new ProjectService(settings, userData)
  const h = harness(projects)
  const r = await h.svc.test()
  assert.equal(r.ok, true)
  assert.equal(r.provider, 'stub')
  assert.equal(r.thinking, 'off', '测试回音也要报实档')
  assert.match(r.reply, /stub 档连通性正常/)
  assert.equal(h.frames.length, 0)
  assert.equal(h.svc.status().state, 'idle')
  assert.equal(readFileSync(join(userData, 'settings.json'), 'utf8').includes('apiKey'), false)
})

// ===== 6. 角色管线（M16） =====

/** 工程态工具面里有 delegate，子循环里没有：能转交就能递归 */
test('角色工具面：卡片白名单，结构上拿不到 delegate 与 gated', () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('角色面', 'explainer').name)
  const face = (subRole: 'planner' | 'editor' | 'mixer'): string[] =>
    buildAgentTools({
      dir,
      projects,
      getTts: () => ({ provider: 'silent' }),
      userDataDir: userData,
      vision: true,
      subRole
    })
      .map((t) => t.name)
      .sort()

  assert.deepEqual(face('planner'), [...(agentRoleCard('planner')?.tools ?? [])].sort())
  assert.deepEqual(face('editor'), [...(agentRoleCard('editor')?.tools ?? [])].sort())
  assert.deepEqual(face('mixer'), [...(agentRoleCard('mixer')?.tools ?? [])].sort())
  assert.ok(agentToolNamesFor(dir).includes('delegate'), '总编的工程态才有转交')
  for (const names of [face('planner'), face('editor'), face('mixer')]) {
    assert.ok(!names.includes('delegate'), '子循环不能再转交')
    assert.ok(!names.includes('render_video'), '子循环不出片（撞审批槽会卡死总编）')
    assert.ok(!names.includes('propose_brief'), '任务书是 S0 的产物，不进子循环')
  }
  const writeTools = AGENT_TOOLS.filter((t) => t.track === 'write').map((t) => t.name)
  for (const t of writeTools) assert.ok(!face('planner').includes(t), `意见角色拿不到写轨 ${t}`)
  assert.ok(face('editor').includes('import_media'), '素材导入归剪辑（画面域）')
  assert.ok(!face('mixer').includes('import_media'), '混音师不引外部素材：音轨只从 audio/ 起')
  for (const t of ['tts_synthesize', 'synth_bgm', 'synth_sfx', 'probe_audio'])
    assert.ok(
      face('mixer').includes(t) && !face('editor').includes(t),
      `音频那条 ${t} 只在混音师面上`
    )
  for (const r of ['editor', 'mixer'] as const)
    assert.ok(
      face(r).includes('write_studio_file') && face(r).includes('read_studio_file'),
      `${r} 是动手落盘的角色，源码读写两条都要在面上（能写哪几个文件由围栏按域收窄，见 studio-files.test.ts）`
    )
  assert.ok(
    face('editor').includes('see_frame') && !face('planner').includes('see_frame'),
    '看画面进白名单的才有（视觉开关之外的第二道闸）'
  )
  assert.deepEqual(
    AGENT_ROLE_CARDS.filter((c) => c.tools.includes('see_frame')).map((c) => c.id),
    ['editor'],
    '五角色：能看画面的只有剪辑'
  )
})

test('子循环拿得到技能编排层，写域按角色从规则表展开（P6 那条通道不是话术）', async () => {
  loadAgentRules(join(import.meta.dirname, '..'), null)
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('通道接线', 'explainer').name)
  const seen: { tool: string; file: string; allow: string[] }[] = []
  const studio = {
    studioDirAt: () => join(dir, 'studio'),
    readStudioSourceAt: (
      _d: string,
      file: string,
      fence: { allow: readonly string[] }
    ): unknown => {
      seen.push({ tool: 'read_studio_file', file, allow: [...fence.allow] })
      return {
        file,
        text: 'export const DUR = 20',
        bytes: 21,
        lines: 1,
        fromLine: 1,
        toLine: 1,
        truncated: false
      }
    },
    writeStudioSourceAt: (_d: string, o: { file: string; fence: { allow: readonly string[] } }) => {
      seen.push({ tool: 'write_studio_file', file: o.file, allow: [...o.fence.allow] })
      return { file: o.file, bytes: 12, lines: 1, previousBytes: null }
    }
  }
  const h = harness(projects, {}, studio)
  h.run({
    dir,
    prompt: '把片长改成 20 秒',
    roleScripts: {
      editor: [
        { tool: 'read_studio_file', args: { file: 'timeline.js' } },
        { tool: 'write_studio_file', args: { file: 'timeline.js', text: 'export const DUR = 20' } }
      ]
    },
    script: plan({ tool: 'delegate', args: { role: 'editor', task: '改片长' } }, { text: '改完。' })
  })
  await h.svc.idle()

  const results = of(h.frames, 'tool_result').filter((f) => f.tool.endsWith('_studio_file'))
  assert.equal(
    results.length,
    2,
    '读写两条都要被真的调到（子循环没接 studio 就会回「编排层没接线」）'
  )
  for (const r of results) assert.ok(r.ok, `${r.tool} 失败：${r.text}`)
  assert.deepEqual(
    seen.map((s) => s.tool),
    ['read_studio_file', 'write_studio_file']
  )
  assert.deepEqual(
    seen[0]?.allow,
    ['index.html', 'timeline.js', 'motion.js', 'cover.html', 'cover.js'],
    '剪辑的写域 = 规则表里的画面域'
  )
  assert.equal(
    of(h.frames, 'delegate_end')[0]?.ok,
    true,
    `角色整条要通：${of(h.frames, 'delegate_end')[0]?.text ?? ''}`
  )
})

test('delegate 端到端：意见 JSON 原样回到总编、账进这次 run、子循环不进会话文件、零落盘', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('一条角色', 'explainer').name)
  const docBefore = readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')
  const h = harness(projects)
  h.run({
    dir,
    prompt: '先定节拍',
    script: plan(
      { tool: 'delegate', args: { role: 'planner', task: '按任务书切节拍' } },
      { text: '收到。' }
    )
  })
  await h.svc.idle()

  assert.equal(h.svc.status().state, 'done')
  const start = first(h.frames, 'delegate_start')
  assert.equal(start?.role, 'planner')
  assert.equal(start?.task, '按任务书切节拍')
  const end = first(h.frames, 'delegate_end')
  assert.equal(end?.ok, true, `角色该交回合规意见：${end?.text ?? '(没有 delegate_end)'}`)
  assert.equal(start?.callId, end?.callId, '一次转按 callId 归组')
  const beats = JSON.parse(end?.text ?? '{}') as { beats: unknown[]; thesis: string }
  assert.ok(beats.beats.length >= 1, '缺省角色计划要给得出节拍')

  // 总编看见的是 delegate 这条工具的回执（失败才是 isError）
  const told = of(h.frames, 'tool_result').find((f) => f.tool === 'delegate')
  assert.equal(told?.ok, true)
  assert.match(told?.text ?? '', /"beats"/)

  // 子循环的动静带 role 标签，且它是先读后答
  assert.deepEqual(
    of(h.frames, 'tool_call').map((f) => [f.tool, f.role ?? '']),
    [
      ['delegate', ''],
      ['list_media', 'planner']
    ],
    '角色在读它自己那份工具，总编那条线只有一笔 delegate'
  )
  assert.equal(of(h.frames, 'assistant_text').filter((f) => f.role === 'planner').length, 1)
  const deltas = of(h.frames, 'text_delta')
  assert.deepEqual(
    deltas.map((f) => f.text),
    ['收到。'],
    '角色不占流式增量通道：总编自己的那句才落 delta，子循环的半截字不能混进同一口气'
  )

  // 账：转交不另立账户——角色的 token 与工具调用都记进这次 run
  assert.equal(h.svc.status().toolCalls, 2)
  assert.equal(h.svc.status().tokens > 0, true)

  // 会话文件只有总编那条线：子循环是过程，过程可以丢
  assert.deepEqual(
    h.svc.sessionMessages(sessionKeyOf({ kind: 'project', dir })).map((m) => m.role),
    ['user', 'assistant', 'toolResult', 'assistant']
  )
  assert.equal(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8'), docBefore)
  assert.equal(projects.readJournalAt(dir, { limit: 50 }).entries.length, 0)
})

test('坏意见：只重试一次，两轮都不合契约就如实上报「没交回」，不猜着往下走', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('坏意见', 'explainer').name)
  const h = harness(projects)
  h.run({
    dir,
    prompt: '交一份散文',
    script: plan(
      { tool: 'delegate', args: { role: 'planner', task: '切节拍写口播' } },
      { text: '知道了。' }
    ),
    roleScripts: { planner: [{ text: '这段口播很有感觉。' }, { text: '换种说法还是没 JSON。' }] }
  })
  await h.svc.idle()

  const end = first(h.frames, 'delegate_end')
  assert.equal(end?.ok, false)
  assert.match(end?.text ?? '', /两轮都没交回合规意见/)
  assert.match(end?.text ?? '', /没在回复里找到 JSON 对象/)
  const told = of(h.frames, 'tool_result').find((f) => f.tool === 'delegate')
  assert.equal(told?.ok, false, '失败要作为 isError 回到总编眼前，而不是伪装成意见')
  // 两轮 = 两条带 role 的 assistant 文本（第二次带的是返工指令，模型自己看见自己上次说了什么）
  assert.equal(of(h.frames, 'assistant_text').filter((f) => f.role === 'planner').length, 2)
  assert.equal(h.svc.status().state, 'done', '角色失败不掀整条 run：总编拿着点名自己决定')
})

test('输出被截断不发 done：续写接上之后才收尾，事件里点名续写次数', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('截断续写', 'explainer').name)
  const h = harness(projects)
  h.run({
    dir,
    prompt: '写画面',
    script: plan(
      { text: '我要写 timeline……（在输出上限处被截断）', stopReason: 'length' },
      { tool: 'list_media', args: {} },
      { text: '写完了。' }
    )
  })
  await h.svc.idle()

  const cut = first(h.frames, 'turn_truncated')
  assert.ok(cut, '截断必须单独发一帧，不能静默当收尾')
  assert.equal(cut?.resume, 1)
  assert.equal(cut?.max, 3)
  assert.equal(h.svc.status().state, 'done', '续写接上之后正常收尾')
  assert.equal(h.svc.status().toolCalls, 1, '续写之后照常干活')
  assert.equal(of(h.frames, 'assistant_text').at(-1)?.text, '写完了。')
  // 续写前必须把「为什么被截断、怎么拆小」递回给模型：pi 会把截断消息里的工具调用整批作废
  const msgs = new SessionStore(join(userData, 'agent', 'sessions')).messages(
    sessionKeyOf({ kind: 'project', dir })
  )
  const nudges = msgs.filter(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('max_tokens=')
  )
  assert.equal(nudges.length, 1, '每次续写递一条点名截断的提示')
  assert.match(JSON.stringify(nudges[0]?.content), /一次只写一个文件/)
  // 长文件的出路必须是分段写：过去这句说的是「先写骨架落盘、后续回合补」，而整份覆盖根本没得补
  assert.match(JSON.stringify(nudges[0]?.content), /part:'first'/)
})

test('续写次数用完仍是截断：如实 failed 并带 error，绝不冒充 done', async () => {
  const repoRoot = join(import.meta.dirname, '..')
  resetAgentRulesForTest({
    version: 1,
    studio: {
      maxBytes: 1024,
      readDefaultLines: 10,
      domains: { picture: ['a.js'], audio: ['b.js'], docs: [] },
      deniedNames: [],
      deniedDirs: [],
      writableNames: ['a.js', 'b.js'],
      readOnlyNames: []
    },
    roleStudioWrites: {},
    turns: { default: null, perRole: {} },
    output: { maxTokens: 2048, maxResumes: 1 },
    context: { maxTokens: 60_000, keepRecent: 10 },
    pricing: []
  })
  try {
    const projects = new ProjectService(settings, userData)
    const dir = join(projectsDir, projects.create('截断到顶', 'explainer').name)
    const h = harness(projects)
    h.run({
      dir,
      prompt: '写画面',
      script: plan(
        { text: '第一段被截断', stopReason: 'length' },
        { text: '第二段还是被截断', stopReason: 'length' }
      )
    })
    await h.svc.idle()

    assert.equal(of(h.frames, 'turn_truncated').length, 1, '只续一次（表里 max_resumes=1）')
    assert.equal(h.svc.status().state, 'failed', '截断到顶按失败收尾，不是预算挂起')
    assert.match(h.svc.status().error ?? '', /输出连续.*撞上 max_tokens/, '失败要点名原因')
    assert.match(
      h.svc.status().error ?? '',
      /思考档|推理|新开会话/,
      '撞到顶要点名下一步：关思考档 / 换非推理模型 / 新开会话'
    )
    assert.match(first(h.frames, 'run_finished')?.summary ?? '', /max_tokens/)
  } finally {
    loadAgentRules(repoRoot, null)
  }
})

test('写角色空手交卷不再报 OK：点名续做一轮后仍零落盘，就按失败交回总编', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('空手剪辑', 'explainer').name)
  const studio = {
    studioDirAt: () => join(dir, 'studio'),
    readStudioSourceAt: (_d: string, file: string): unknown => ({
      file,
      text: 'export const DUR = 8',
      bytes: 20,
      lines: 1,
      fromLine: 1,
      toLine: 1,
      truncated: false
    })
  }
  const h = harness(projects, {}, studio)
  h.run({
    dir,
    prompt: '写画面',
    roleScripts: {
      editor: [
        { tool: 'read_studio_file', args: { file: 'timeline.js' } },
        { text: '我先读一下工程现状，再动手写。' },
        { text: '好，那我接着再看看。' }
      ]
    },
    script: plan({ tool: 'delegate', args: { role: 'editor', task: '写画面' } }, { text: '收到。' })
  })
  await h.svc.idle()

  const end = first(h.frames, 'delegate_end')
  assert.equal(end?.ok, false, '零落盘的角色不能报成功')
  assert.match(end?.text ?? '', /只读不写/)
  assert.match(
    end?.text ?? '',
    /它最后说：好，那我接着再看看。/,
    '交回时带上它最后一句话，总编看得见它没干活'
  )
  const told = of(h.frames, 'tool_result').find((f) => f.tool === 'delegate')
  assert.equal(told?.ok, false, '失败要以 isError 回到总编眼前，而不是伪装成意见')
  assert.deepEqual(
    of(h.frames, 'assistant_text')
      .filter((f) => f.role === 'editor')
      .map((f) => f.text),
    ['我先读一下工程现状，再动手写。', '好，那我接着再看看。'],
    '第一句空手交卷之后要点名催过一轮，再判失败'
  )
})

test('点名续做真的把活干了：落盘一次之后照常交回成功', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('续做落盘', 'explainer').name)
  const wrote: string[] = []
  const studio = {
    studioDirAt: () => join(dir, 'studio'),
    readStudioSourceAt: (_d: string, file: string): unknown => ({
      file,
      text: 'export const DUR = 8',
      bytes: 20,
      lines: 1,
      fromLine: 1,
      toLine: 1,
      truncated: false
    }),
    writeStudioSourceAt: (_d: string, o: { file: string }): unknown => {
      wrote.push(o.file)
      return { file: o.file, bytes: 20, lines: 1, previousBytes: 20 }
    }
  }
  const h = harness(projects, {}, studio)
  h.run({
    dir,
    prompt: '改片长',
    roleScripts: {
      editor: [
        { tool: 'read_studio_file', args: { file: 'timeline.js' } },
        { text: '我先读一下工程现状，再动手写。' },
        { tool: 'write_studio_file', args: { file: 'timeline.js', text: 'export const DUR = 20' } },
        { text: 'DUR 已经改成 20 秒。' }
      ]
    },
    script: plan({ tool: 'delegate', args: { role: 'editor', task: '改片长' } }, { text: '收到。' })
  })
  await h.svc.idle()

  assert.deepEqual(wrote, ['timeline.js'], '点名续做之后确实落了盘')
  assert.equal(first(h.frames, 'delegate_end')?.ok, true)
  assert.equal(first(h.frames, 'delegate_end')?.text, 'DUR 已经改成 20 秒。')
})

test('五个角色按缺省计划走一遍：形状全合规、审核只审不改、总编回合数照实', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('整条线', 'explainer').name)
  const docBefore = readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')
  const h = harness(projects)
  const roles = ['planner', 'artist', 'editor', 'mixer', 'reviewer'] as const
  h.run({
    dir,
    prompt: '一键建片这条线走一遍',
    script: plan(
      ...roles.map((role) => ({ tool: 'delegate', args: { role, task: `按缺省口径做${role}` } })),
      { text: '管线通了。' }
    )
  })
  await h.svc.idle()

  const ends = of(h.frames, 'delegate_end')
  assert.deepEqual(
    ends.map((f) => [f.role, f.ok]),
    roles.map((r) => [r, true])
  )
  // 策划把文案并了进来：同一份意见里既有 beats 也有 segments
  const planned = JSON.parse(ends[0]?.text ?? '{}') as { beats: unknown[]; segments: unknown[] }
  assert.equal(planned.beats.length, 3)
  assert.equal(planned.segments.length, 1)
  const style = JSON.parse(ends[1]?.text ?? '{}') as { style: { name: string; mood: string } }
  assert.equal(style.style.name, 'stub 深蓝')
  assert.match(style.style.mood, /stub/)
  const mixed = JSON.parse(ends[3]?.text ?? '{}') as {
    tracks: { ref: string; studioRef: string }[]
  }
  assert.equal(mixed.tracks[0]?.ref, '@media/bgm-124bpm-4bars.wav', '轨表里的 ref 是台账口径')
  assert.equal(
    mixed.tracks[0]?.studioRef,
    '../audio/bgm-124bpm-4bars.wav',
    'score.mjs 里要写的是 studioRef'
  )
  assert.match(ends[4]?.text ?? '', /"verdict":"pass"/, '审核意见过契约：只审不改，不落盘')
  assert.equal(of(h.frames, 'tool_result').filter((f) => f.tool === 'delegate' && !f.ok).length, 0)
  assert.equal(h.svc.status().state, 'done')
  assert.equal(h.svc.status().turns, roles.length + 1)
  assert.equal(
    readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8'),
    docBefore,
    '缺省角色计划一个字都不落盘'
  )
})

test('转交角色不因钱暂停：填了计价表也只是记账，多角色照常跑完', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('转交不设闸', 'explainer').name)
  const h = harness(projects, { pricePerMTokens: { input: 3, output: 15 } })
  h.run({
    dir,
    prompt: '交给美术',
    script: plan(
      { tool: 'delegate', args: { role: 'artist', task: '定风格' } },
      { tool: 'delegate', args: { role: 'editor', task: '装配素材' } },
      { text: '两个角色都回来了' }
    )
  })
  await h.svc.idle()

  assert.equal(h.svc.status().state, 'done', '角色账再大也不该因为钱被挂起')
  assert.equal(h.svc.status().costUsd > 0, true, '角色的 token 要并进这次 run 的账')
  assert.equal(of(h.frames, 'delegate_start').length, 2, '没有花费闸，第二个角色照常起')
  assert.equal(first(h.frames, 'delegate_end')?.ok, true)
  assert.equal(first(h.frames, 'run_finished')?.status, 'done')
})

test('取消连带子循环：abort 同时收总编与手上那个角色，run 干净收尾不挂死', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('取消子循环', 'explainer').name)
  const h = harness(projects)
  let fired = false
  h.svc.subscribe((f) => {
    if (fired) return
    if (f.type === 'tool_call' && f.role === 'planner') {
      fired = true
      h.svc.cancel()
    }
  })
  h.run({
    dir,
    prompt: '读到一半收手',
    script: plan(
      { tool: 'delegate', args: { role: 'planner', task: '定节拍' } },
      { text: '别跑到了这' }
    )
  })
  await h.svc.idle()
  assert.equal(fired, true, '子循环的工具帧要真的来过')
  assert.equal(h.svc.status().state, 'cancelled')
  assert.deepEqual(types(h.frames).slice(-1), ['run_finished'])
  assert.equal(first(h.frames, 'run_finished')?.status, 'cancelled')
  assert.equal(of(h.frames, 'error').length, 0, '用户主动取消不该报成错误')
})

// ===== 7. 角色的提示拼装与意见收口（roles.ts 纯函数） =====

test('buildRolePrompt：卡片口径 + 输出契约 + 边界，缺一个就是提示在骗模型', () => {
  const p = buildRolePrompt('artist', 'D:/proj/一条片', '定风格，参考科技蓝')
  const card = agentRoleCard('artist')
  assert.ok(card)
  assert.match(p, /美术/)
  assert.match(p, new RegExp(card.doctrine[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(p, /没有落盘工具/)
  assert.match(p, /不出成片、也不再转交别的角色/)
  assert.match(p, /定风格，参考科技蓝/)
  // 输出契约从 zod 现生成，不手抄
  assert.match(p, /"mood"/)
  const e = buildRolePrompt('editor', 'D:/proj/一条片', '装配')
  assert.match(e, /你写的每一条都走既有写通道/)
  assert.match(e, /一段短汇报/)
  assert.ok(!/"mood"/.test(e), '剪辑不交 JSON，提示里不该有意见契约')
  assert.throws(() => buildRolePrompt('nope' as 'planner', 'D:/x', 'y'), /不在注册表里/)
})

test('extractJsonObject：代码块优先、字符串里的大括号不数、配不平就是没有', () => {
  assert.equal(extractJsonObject('{"a":1}'), '{"a":1}')
  assert.equal(
    extractJsonObject('前面不说\n```json\n{"a":{"b":2}}\n```\n后面不说'),
    '{"a":{"b":2}}'
  )
  assert.equal(extractJsonObject('{"a":"} 不在对象外 {"b":2}"}'), '{"a":"} 不在对象外 {"b":2}"}')
  assert.equal(
    extractJsonObject('前缀 {"a":"他说\\"走\\"","b":{"c":1}} 后缀'),
    '{"a":"他说\\"走\\"","b":{"c":1}}',
    '转义引号不算串结束，嵌套大括号要数对'
  )
  assert.equal(extractJsonObject('{"a":"配不平的尾巴 {"b":1'), null)
  assert.equal(extractJsonObject('{"a":1'), null, '配不平不许编一个尾巴出来')
  assert.equal(extractJsonObject('全是散文'), null)
})

test('parseOpinion：多个代码块逐个试，坏块不连坐（美术交回老被拒的实况）', () => {
  // 第一块是说明性的坏 JSON，第二块才是真意见——旧逻辑抓第一块就全盘放弃
  const twoBlocks =
    '我读了图鉴：\n```json\n{"refs":["这里我多写了一段，结果结构不对"|||]}\n```\n\n正式意见：\n```json\n{"refs":["lemo-opuscar / Caption News：字幕即图形"],"style":{"name":"深夜报价屏","mood":"深墨手机屏，字比画面硬","refs":["lemo-opuscar/styles/caption-news"]},"reason":"按内容推导"}\n```'
  const r = parseOpinion('artist', twoBlocks)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  // 尾随逗号宽容：模型最爱的手滑不该让整轮作废
  const comma = parseOpinion(
    'planner',
    '{"goal":"g","audience":"a","thesis":"t","beats":[{"intent":"i","secHint":4}],}'
  )
  assert.equal(comma.ok, true)
  // 坏块在代码块外、好块在代码块里：整篇裸扫兜底接得住
  const stray =
    '结论如下 {"bad": trailing} 正式：\n```json\n{"verdict":"pass","summary":"ok","issues":[]}\n```'
  const s = parseOpinion('reviewer', stray)
  assert.equal(s.ok, true)
})

test('parseOpinion：剪辑交文字、审核交形状；坏形状点名到字段，不猜', () => {
  assert.deepEqual(parseOpinion('editor', '落了三段两镜，conflicts 清零。'), {
    ok: true,
    data: '落了三段两镜，conflicts 清零。'
  })
  const good = parseOpinion('reviewer', '{"verdict":"pass","summary":"ok","issues":[]}')
  assert.equal(good.ok, true)
  const bad = parseOpinion('planner', '{"goal":"g"}')
  assert.equal(bad.ok, false)
  assert.match(bad.ok === false ? bad.error : '', /audience/)
  const none = parseOpinion('artist', '我写了三段，都在下面：第一段…')
  assert.equal(none.ok, false)
  assert.match(none.ok === false ? none.error : '', /没在回复里找到 JSON 对象/)
  assert.match(retryInstruction('reviewer', '缺 verdict'), /"verdict"/)
  assert.match(retryInstruction('editor', '再说一次'), /重新交一次/)
})

test('抄模板这一种失败单独点名：交回 Schema 那棵树时说要的是实例，光发 zod 的下游错它会再抄一遍', () => {
  const tree = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: { goal: { type: 'string' } },
    required: ['goal']
  }
  const echoed = parseOpinion('planner', '按形状交回：\n```json\n' + JSON.stringify(tree) + '\n```')
  assert.equal(echoed.ok, false)
  assert.match(echoed.ok === false ? echoed.error : '', /JSON Schema 本身/)
  assert.match(echoed.ok === false ? echoed.error : '', /properties/, '要点名到那棵树的键')
  const retry = retryInstruction('planner', echoed.ok === false ? echoed.error : '')
  assert.match(retry, /要的是\*\*实例\*\*/, '返工指令要说清「键名照抄、值自己填」')
  // 认形的三条入口 + 别把正常意见误判成抄模板
  assert.equal(looksLikeSchemaEcho(tree), true)
  assert.equal(looksLikeSchemaEcho({ type: 'object', required: ['a'] }), true)
  assert.equal(looksLikeSchemaEcho({ properties: { a: { type: 'string' } } }), true)
  assert.equal(looksLikeSchemaEcho({ verdict: 'pass', summary: 'ok', issues: [] }), false)
  assert.equal(looksLikeSchemaEcho([1, 2]), false)
  assert.equal(parseOpinion('reviewer', '{"verdict":"pass","summary":"ok","issues":[]}').ok, true)
  // 提示里那句防呆说明也得在，否则模型没有理由不原样送回
  assert.match(buildRolePrompt('planner', 'Z:/p', '定个方案'), /要你填的形状/)
})

// ===== 8. 模型配置与治理（M17） =====
test('换 model 不炸会话：主模型进状态、角色覆盖只换模型 id，子循环照常交回', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('换模型', 'explainer').name)
  const h = harness(projects, { model: '主模型X', roleModels: { planner: '策划快档' } })
  h.run({
    dir,
    prompt: '要一份策划意见',
    script: plan(
      { tool: 'delegate', args: { role: 'planner', task: '开头怎么抛' } },
      { text: '收到。' }
    )
  })
  await h.svc.idle()

  assert.equal(h.svc.status().state, 'done')
  assert.equal(h.svc.status().model, '主模型X', '徽标与状态报的是真在用的模型 id')
  const end = first(h.frames, 'delegate_end')
  assert.equal(end?.ok, true, `带覆盖表照样跑得通：${end?.text ?? '(没有 end 帧)'}`)
  assert.equal(h.svc.status().toolCalls >= 2, true, '角色的读工具也记在这条 run 的账上')
})

test('key 的流通范围：只在闭包里——事件帧、会话文件、任务书归档都不该出现它', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('漏密钥', 'explainer').name)
  const h = harness(projects, { apiKey: 'sk-绝不外泄-123456' })
  h.run({ dir, prompt: '看看现状', script: plan({ tool: 'list_media' }, { text: '收到。' }) })
  await h.svc.idle()

  const SECRET = 'sk-绝不外泄-123456'
  const wire = JSON.stringify(h.frames)
  assert.ok(!wire.includes(SECRET), `事件流里不能有 key：${wire.slice(0, 200)}`)
  assert.ok(!JSON.stringify(h.svc.status()).includes(SECRET), '状态回显也不能有')
  const sessions = join(userData, 'agent', 'sessions')
  const leaked = readdirSync(sessions)
    .map((k) =>
      readdirSync(join(sessions, k)).map((f) => readFileSync(join(sessions, k, f), 'utf8'))
    )
    .flat()
    .join('\n')
  assert.ok(leaked.length > 0, '会话文件得真写了东西，这条断言才算数')
  assert.ok(!leaked.includes(SECRET), '会话账本里不能有 key')
})

// ===== 9. 生命周期收口（M18：runs/ 落账、过期清扫、删会话不丢片） =====

test('run 收尾落 runs/<runId>.json：过程事实齐，但不带 key 也不带聊天原文', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('落账', 'explainer').name)
  const h = harness(projects)
  const runId = h.run({
    dir,
    prompt: '看看现状',
    script: plan({ tool: 'list_media' }, { text: '收到。' })
  })
  await h.svc.idle()

  const raw = readFileSync(join(userData, 'agent', 'runs', `${runId}.json`), 'utf8')
  const rec = JSON.parse(raw) as RunRecord
  assert.equal(rec.runId, runId)
  assert.equal(rec.dir, dir)
  assert.equal(rec.sessionKey, sessionKeyOf({ kind: 'project', dir }))
  assert.equal(rec.status, 'done')
  assert.equal(rec.turns, 2, '一条工具回合 + 一条汇报回合')
  assert.equal(rec.toolCalls, 1)
  assert.equal(rec.thinking, 'off', '思考档是过程事实：查账要能看到这轮有没有开思考')
  assert.equal(rec.prompt, '看看现状', '开场诉求节选要能对上账')
  assert.ok(rec.endedAt >= rec.startedAt)
  assert.ok(!raw.includes('apiKey'), '台账里不许出现凭证')
  assert.ok(!raw.includes('收到。'), '原文住 sessions/，台账只记事实')

  // 首页讨论态也落账，dir=null 一眼能分开
  const homeId = h.run({ dir: null, prompt: '聊聊片子', script: plan({ text: '好。' }) })
  await h.svc.idle()
  assert.equal(
    (
      JSON.parse(
        readFileSync(join(userData, 'agent', 'runs', `${homeId}.json`), 'utf8')
      ) as RunRecord
    ).dir,
    null
  )
})

test('过期清扫：整条会话按龄摘、刚打开这条不动、briefs 与 runs 的留痕一起收', async () => {
  const projects = new ProjectService(settings, userData)
  const dirA = join(projectsDir, projects.create('清扫A', 'explainer').name)
  const dirB = join(projectsDir, projects.create('清扫B', 'explainer').name)
  const keyA = sessionKeyOf({ kind: 'project', dir: dirA })
  const keyB = sessionKeyOf({ kind: 'project', dir: dirB })
  const h = harness(projects)
  h.run({ dir: dirA, prompt: 'A 的活', script: plan({ text: '收到 A。' }) })
  await h.svc.idle()
  h.run({ dir: dirB, prompt: 'B 的活', script: plan({ text: '收到 B。' }) })
  await h.svc.idle()

  // 都还新：一次清扫该什么都不动（宁少删）
  assert.deepEqual(h.svc.sweepStale(), { sessions: [], artifacts: 0 })

  const fileOf = (k: string): string => join(userData, 'agent', 'sessions', k, 'main.jsonl')
  const old = new Date(Date.now() - 40 * 86_400_000)
  utimesSync(fileOf(keyA), old, old)
  // 这份 run 账也倒回 40 天前
  const runsDir = join(userData, 'agent', 'runs')
  const staleRun = readdirSync(runsDir)[0] ?? ''
  utimesSync(join(runsDir, staleRun), old, old)

  const out = h.svc.sweepStale(Date.now(), dirB)
  assert.deepEqual(out.sessions, [keyA], '只摘过期那条，且点名是哪条')
  assert.equal(out.artifacts, 1, '过期的 run 账一起收')
  assert.equal(existsSync(fileOf(keyA)), false, '过期会话整条没了')
  assert.equal(existsSync(fileOf(keyB)), true, '没过期的还在')
  assert.equal(readdirSync(runsDir).length, 1, '新那份 run 账留着')

  // keepDir 是硬保护：哪怕那条已经超龄，正在打开的这条也不能被端掉
  utimesSync(fileOf(keyB), old, old)
  assert.deepEqual(h.svc.sweepStale(Date.now(), dirB).sessions, [], '刚打开这条永不摘')
  assert.deepEqual(h.svc.sweepStale(Date.now()).sessions, [keyB], '不点名保留就按龄摘')
})

test('删会话不丢片：会话文件没了，工程照开、新会话从盘上现状起（工程目录是唯一事实）', async () => {
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('重建上下文', 'explainer').name)
  const src = makeSourceFile()
  const h = harness(projects)
  h.run({
    dir,
    prompt: '把素材导进来',
    script: plan({ tool: 'import_media', args: { path: src } }, { text: '已落一份素材。' })
  })
  await h.svc.idle()

  const key = sessionKeyOf({ kind: 'project', dir })
  rmSync(join(userData, 'agent', 'sessions', key), { recursive: true, force: true })
  assert.deepEqual(h.svc.sessionMessages(key), [])

  // 重开工程：落过的素材还在原处，账本也还认这笔
  projects.open(dir)
  assert.deepEqual(readdirSync(join(dir, 'media')), ['clip.png'])
  assert.ok(projects.readJournalAt(dir, { limit: 50 }).entries.length > 0)

  const h2 = harness(projects)
  h2.run({ dir, prompt: '再看一眼现状', script: plan({ tool: 'list_media' }, { text: '还在。' }) })
  await h2.svc.idle()
  assert.equal(h2.svc.status().state, 'done')
  assert.equal(first(h2.frames, 'tool_result')?.ok, true, '读的是盘上的 media，不是记忆')
  assert.match(first(h2.frames, 'tool_result')?.text ?? '', /clip\.png/)
  assert.deepEqual(
    h2.svc.sessionMessages(key).map((m) => m.role),
    ['user', 'assistant', 'toolResult', 'assistant'],
    '新会话一条不背着上一轮的聊天'
  )
})

test('坏时间戳一律留着：清扫宁可少删，也不把读不准的整条端掉', () => {
  const now = 2_000_000_000_000
  const found = [
    { key: '新条', mtimeMs: now - 1000 },
    { key: '老条', mtimeMs: now - 40 * 86_400_000 },
    { key: '读不准', mtimeMs: Number.NaN }
  ]
  assert.deepEqual(pickExpired(found, now), ['老条'], '30 天之外的整条摘，NaN 永远留着')
  assert.deepEqual(pickExpired(found, now, 30 * 86_400_000, '老条'), [], 'keepKey 认的是 key')
  assert.deepEqual(
    pickExpired(found, now, 100),
    ['新条', '老条'],
    '上限收到 100ms = 连新条也算过期'
  )
})
