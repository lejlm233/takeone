/**
 * 规则表的两层：`shared/agent-rules.ts` 的形状与纪律闸（吃文本），
 * `main/agent-rules.ts` 的取径与「坏了怎么办」（吃文件）。
 *
 * 这里锁的是纪律不是取值：取值改了不算坏（名单本来就是为了改名单而存在），
 * 但「一份写坏的 YAML 把产物目录变成可写」必须是坏不了的。
 */
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_CONTEXT_BUDGET,
  MIN_DENIED_DIRS,
  MIN_DENIED_NAMES,
  parseAgentRules,
  priceForModel
} from '../src/shared/agent-rules.ts'
import {
  AGENT_RULES_ENV,
  agentRules,
  agentRulesProblem,
  contextBudget,
  loadAgentRules,
  maxOutputTokens,
  maxTruncationResumes,
  pricingForModel,
  resetAgentRulesForTest,
  studioDomainOf,
  studioFenceFor,
  subRoleMaxTurns
} from '../src/main/agent-rules.ts'
import { SUB_ROLE_MAX_TURNS } from '../src/shared/agent-contract.ts'

const repoRoot = join(import.meta.dirname, '..')

/** 一份形状完全合法的表：单个断言只想改一处时在此基础上打补丁 */
function yaml(overrides: string = ''): string {
  return `version: 1
studio_source:
  max_bytes: 245760
  read_default_lines: 400
  domains:
    picture:
      - index.html
      - timeline.js
    audio:
      - score.mjs
  denied_names:
    - package.json
  denied_dirs:
    - node_modules
agent_roles:
  editor: picture
  mixer: audio
${overrides}`
}

const tmpDirs: string[] = []
function tmpFile(name: string, text: string): string {
  const base = mkdtempSync(join(tmpdir(), 'takeone-rules-'))
  tmpDirs.push(base)
  const p = join(base, name)
  writeFileSync(p, text, 'utf8')
  return p
}

afterEach(() => {
  delete process.env[AGENT_RULES_ENV]
  resetAgentRulesForTest()
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

// ===== 1. 形状与纪律闸（纯文本层） =====

test('合法表过闸：域展开成角色写名单，回合按角色覆盖', () => {
  const r = parseAgentRules(yaml('sub_role_turns:\n  default: 25\n  per_role:\n    mixer: 45\n'))
  assert.ok(r.ok, r.ok ? '' : r.error)
  assert.deepEqual(r.rules.studio.domains.picture, ['index.html', 'timeline.js'])
  assert.deepEqual(r.rules.roleStudioWrites.mixer, ['score.mjs'])
  assert.deepEqual(r.rules.studio.writableNames, ['index.html', 'timeline.js', 'score.mjs'])
  assert.equal(r.rules.turns.default, 25)
  assert.equal(r.rules.turns.perRole.mixer, 45)
})

test('保护底线摘不掉：YAML 里不写 build.sh / out / qa 也会被并回名单', () => {
  const r = parseAgentRules(yaml())
  assert.ok(r.ok, r.ok ? '' : r.error)
  for (const n of MIN_DENIED_NAMES)
    assert.ok(r.rules.studio.deniedNames.includes(n), `${n} 被摘掉了`)
  for (const d of MIN_DENIED_DIRS)
    assert.ok(r.rules.studio.deniedDirs.includes(d), `${d}/ 被摘掉了`)
})

test('两域必须互不相交：撞名当场拒（剪辑/混音的切分是纪律不是偏好）', () => {
  const r = parseAgentRules(
    yaml().replace('      - score.mjs', '      - score.mjs\n      - timeline.js')
  )
  assert.ok(!r.ok)
  assert.match(r.ok ? '' : r.error, /互不相交/)
})

test('同一个名字不能既可写又被保护：自相冲突的表拒收', () => {
  const conflict = parseAgentRules(
    `version: 1
studio_source:
  max_bytes: 245760
  read_default_lines: 400
  domains:
    picture: [build.sh]
    audio: [score.mjs]
`
  )
  assert.ok(!conflict.ok)
  assert.match(conflict.ok ? '' : conflict.error, /既可写又被保护/)
})

test('可写名单里不许有名字落在保护目录里（out/final.mp4 不是源码）', () => {
  const r = parseAgentRules(
    `version: 1
studio_source:
  max_bytes: 245760
  read_default_lines: 400
  domains:
    picture: [out/final.mp4]
    audio: [score.mjs]
`
  )
  assert.ok(!r.ok)
  assert.match(r.ok ? '' : r.error, /落在保护名单内/)
})

test('只读名单：与写域撞名、落在保护名单里都拒收；旧表不写这一节 = 空名单', () => {
  const withReadOnly = (name: string) =>
    parseAgentRules(
      yaml().replace('  denied_names:', `    read_only:\n      - ${name}\n  denied_names:`)
    )
  const clash = withReadOnly('timeline.js')
  assert.ok(!clash.ok)
  assert.match(clash.ok ? '' : clash.error, /既在写域又在只读名单里.*timeline\.js/)
  const guarded = withReadOnly('package.json')
  assert.ok(!guarded.ok)
  assert.match(guarded.ok ? '' : guarded.error, /只读名单里有名字落在保护名单里.*package\.json/)

  const ok = withReadOnly('kit.js')
  assert.ok(ok.ok, ok.ok ? '' : ok.error)
  if (!ok.ok) return
  assert.deepEqual(ok.rules.studio.readOnlyNames, ['kit.js'])
  assert.deepEqual(ok.rules.studio.writableNames, ['index.html', 'timeline.js', 'score.mjs'])
  const legacy = parseAgentRules(yaml())
  assert.ok(legacy.ok)
  if (legacy.ok) assert.deepEqual(legacy.rules.studio.readOnlyNames, [])
})

test('穿越与绝对路径进不了名单', () => {
  const r = parseAgentRules(
    `version: 1
studio_source:
  max_bytes: 245760
  read_default_lines: 400
  domains:
    picture: ["../etc/passwd"]
    audio: [score.mjs]
`
  )
  assert.ok(!r.ok)
  assert.match(r.ok ? '' : r.error, /形状不合|穿越/)
})

test('断掉的 YAML 与坏形状都点名，不静默半份生效', () => {
  const broken = parseAgentRules('version: 1\n  studio_source: [(:\n')
  assert.ok(!broken.ok)
  assert.match(broken.ok ? '' : broken.error, /YAML 读不懂/)
  const wrongVersion = parseAgentRules(yaml().replace('version: 1', 'version: 2'))
  assert.ok(!wrongVersion.ok)
  assert.match(wrongVersion.ok ? '' : wrongVersion.error, /形状不合/)
  const tooSmall = parseAgentRules(yaml().replace('max_bytes: 245760', 'max_bytes: 10'))
  assert.ok(!tooSmall.ok)
  assert.match(tooSmall.ok ? '' : tooSmall.error, /max_bytes/)
})

test('回合预算钳在 5~60：这张表放宽不了总编的闸，也写不进天文数字', () => {
  const r = parseAgentRules(yaml('sub_role_turns:\n  per_role:\n    mixer: 999\n'))
  assert.ok(!r.ok)
  assert.match(r.ok ? '' : r.error, /per_role/)
})

test('上下文预算与价目表：没写走代码缺省，写了就生效，超界被钳', () => {
  const plain = parseAgentRules(yaml())
  assert.ok(plain.ok, plain.ok ? '' : plain.error)
  assert.deepEqual(plain.rules.context, {
    maxTokens: DEFAULT_CONTEXT_BUDGET.maxTokens,
    keepRecent: DEFAULT_CONTEXT_BUDGET.keepRecent
  })
  assert.deepEqual(plain.rules.pricing, [])

  const tuned = parseAgentRules(
    yaml(`context_budget:
  max_tokens: 90000
  keep_recent: 6
llm_pricing:
  - { match: "deepseek-reasoner", input: 0.55, output: 2.19 }
  - { match: "deepseek", input: 0.27, output: 1.10 }
`)
  )
  assert.ok(tuned.ok, tuned.ok ? '' : tuned.error)
  assert.deepEqual(tuned.rules.context, { maxTokens: 90_000, keepRecent: 6 })
  assert.equal(tuned.rules.pricing.length, 2)

  const tooSmall = parseAgentRules(yaml('context_budget:\n  max_tokens: 1000\n'))
  assert.ok(!tooSmall.ok)
  assert.match(tooSmall.ok ? '' : tooSmall.error, /max_tokens/)
})

test('按模型 id 取价：前缀匹配、不区分大小写、先命中先用（具体写法要排前面）', () => {
  const table = [
    { match: 'deepseek-reasoner', input: 0.55, output: 2.19 },
    { match: 'DeepSeek', input: 0.27, output: 1.1 }
  ]
  assert.deepEqual(priceForModel(table, 'deepseek-reasoner-v2'), { input: 0.55, output: 2.19 })
  assert.deepEqual(priceForModel(table, 'DEEPSEEK-chat'), { input: 0.27, output: 1.1 })
  assert.equal(priceForModel(table, 'gpt-4o'), null, '没配价 = 不估价，绝不编一个')
  assert.equal(priceForModel(table, '  '), null)
  // 顺序反过来 = 宽前缀先吃掉具体的模型（这也是为什么 YAML 里示例价把 reasoner 写在前面）
  const loose = [...table].reverse()
  assert.deepEqual(priceForModel(loose, 'deepseek-reasoner'), { input: 0.27, output: 1.1 })
})

test('缓存读单价：配了就带出来，没配就不编折扣（G 的账要能算出「省了多少」）', () => {
  const withCache = [{ match: 'x', input: 1, output: 4, cacheRead: 0.1 }]
  assert.deepEqual(priceForModel(withCache, 'x-mini'), { input: 1, output: 4, cacheRead: 0.1 })
  const noCache = [{ match: 'y', input: 2, output: 8 }]
  assert.equal(priceForModel(noCache, 'y')?.cacheRead, undefined, '缺省不编折扣')
})

// ===== 2. 取径与失败口径（文件层） =====

test('仓库那份规则表装载即过闸：域名、角色写域、混音师回合都在原位', () => {
  const { rules, error } = loadAgentRules(repoRoot, null)
  assert.equal(error, null)
  assert.deepEqual(rules.studio.domains.picture, [
    'index.html',
    'timeline.js',
    'motion.js',
    'cover.html',
    'cover.js'
  ])
  assert.deepEqual(rules.studio.domains.audio, [
    'score.mjs',
    'score.tone.js',
    'audio/narration.json'
  ])
  assert.deepEqual(rules.studio.domains.docs, ['treatment.md'])
  assert.deepEqual(rules.studio.readOnlyNames, ['kit.js'], '技法库只读：所有角色读得到')
  assert.ok(!rules.studio.writableNames.includes('kit.js'), '技法库不在任何写域里')
  assert.deepEqual(rules.roleStudioWrites.editor, [
    'index.html',
    'timeline.js',
    'motion.js',
    'cover.html',
    'cover.js'
  ])
  assert.deepEqual(rules.roleStudioWrites.mixer, [
    'score.mjs',
    'score.tone.js',
    'audio/narration.json'
  ])
  assert.equal(rules.turns.perRole.mixer, 45)
})

test('取径优先级：env 指哪读哪，其次 <userData>/agent-rules.yaml，最后包内 config/', () => {
  const userData = mkdtempSync(join(tmpdir(), 'takeone-rules-user-'))
  tmpDirs.push(userData)
  const userFile = join(userData, 'agent-rules.yaml')
  writeFileSync(userFile, yaml().replace('      - timeline.js', '      - motion.js'), 'utf8')
  assert.deepEqual(loadAgentRules(repoRoot, userData).rules.studio.domains.picture, [
    'index.html',
    'motion.js'
  ])
  resetAgentRulesForTest()
  const envFile = tmpFile('env.yaml', yaml().replace('      - timeline.js', '      - kick.js'))
  process.env[AGENT_RULES_ENV] = envFile
  assert.deepEqual(loadAgentRules(repoRoot, userData).rules.studio.domains.picture, [
    'index.html',
    'kick.js'
  ])
})

test('读不到文件 = 锁死表 + 点名原因：三域皆空，任何名字都不在名单里', () => {
  const { rules, error } = loadAgentRules(join(repoRoot, 'no-such-place'), null)
  assert.ok(error && error.includes('规则表文件不在'))
  assert.deepEqual(rules.studio.domains, { picture: [], audio: [], docs: [] })
  assert.deepEqual(rules.studio.readOnlyNames, [], '锁死表连只读名单也一起清空')
  assert.equal(rules.studio.maxBytes, 0)
  assert.deepEqual(studioFenceFor('editor').allow, [])
  assert.deepEqual(studioFenceFor('editor').readAllow, [])
  assert.match(agentRulesProblem() ?? '', /规则表文件不在/)
})

test('写坏的 YAML 换的是锁死表，不是「全都允许」：通道关掉要说得出为什么', () => {
  const bad = tmpFile('agent-rules.yaml', 'version: 1\nstudio_source:\n')
  process.env[AGENT_RULES_ENV] = bad
  const { rules, error } = loadAgentRules(repoRoot, null)
  assert.ok(error && error.includes('形状不合'))
  assert.deepEqual(studioFenceFor(undefined).allow, [])
  assert.equal(rules.turns.default, null)
})

test('规则表还没装载时也要有关闭口径（启动早期不能默认全允许）', () => {
  resetAgentRulesForTest()
  assert.match(agentRulesProblem() ?? '', /还没装载/)
  assert.deepEqual(studioFenceFor('mixer').allow, [])
})

// ===== 3. 围栏与回合预算（消费侧） =====

test('围栏按角色分域：写域互斥、读域给三域并集加只读名单', () => {
  loadAgentRules(repoRoot, null)
  const editor = studioFenceFor('editor')
  const mixer = studioFenceFor('mixer')
  assert.deepEqual(editor.allow, [
    'index.html',
    'timeline.js',
    'motion.js',
    'cover.html',
    'cover.js'
  ])
  assert.deepEqual(mixer.allow, ['score.mjs', 'score.tone.js', 'audio/narration.json'])
  const writable = [...editor.allow, ...mixer.allow, 'treatment.md']
  assert.deepEqual(
    mixer.readAllow,
    [...writable, 'kit.js'],
    '混音师读得到画面域（要知道 DUR）与导演案，外加只读的技法库'
  )
  assert.deepEqual(editor.readAllow, mixer.readAllow)
  assert.deepEqual(studioFenceFor(undefined).allow, writable, '总编不带角色卡 = 三域全；技法库不在其中，谁也写不了')
  assert.deepEqual(studioFenceFor('planner').allow, [], '只交意见的角色一个字都写不了')
})

test('回合预算三级取值：按角色 → 表缺省 → 代码常量', () => {
  loadAgentRules(repoRoot, null)
  assert.equal(
    subRoleMaxTurns('mixer'),
    45,
    '混音师一轮要跑「读轴 + 几条配音 + 配乐 + 音效 + 每条探针 + 写谱」'
  )
  assert.equal(subRoleMaxTurns('editor'), 25)
  resetAgentRulesForTest()
  assert.equal(subRoleMaxTurns('editor'), SUB_ROLE_MAX_TURNS, '没装载时回落到代码常量，不是 0')
})

test('输出预算：表里没写就有兜底、写了就生效、表坏了也不退回 8192', () => {
  loadAgentRules(repoRoot, null)
  assert.equal(maxOutputTokens(), 64_000, '推理型端点会先在推理里把整条片设计完再动笔：32768 真机两轮全花在推理上，缺省抬到 64000')
  assert.equal(maxTruncationResumes(), 3)

  const p = tmpFile(
    'agent-rules.yaml',
    yaml('llm_output:\n  max_tokens: 32768\n  max_resumes: 0\n')
  )
  const prev = process.env[AGENT_RULES_ENV]
  process.env[AGENT_RULES_ENV] = p
  try {
    loadAgentRules(repoRoot, null)
    assert.equal(maxOutputTokens(), 32_768)
    assert.equal(maxTruncationResumes(), 0, '0 = 撞上就如实 held_budget，不续写')
  } finally {
    if (prev === undefined) delete process.env[AGENT_RULES_ENV]
    else process.env[AGENT_RULES_ENV] = prev
    resetAgentRulesForTest()
  }

  // 坏表：读写通道锁死，但输出预算回代码兜底——它是调参不是安全闸
  const broken = tmpFile('broken.yaml', 'version: 1\nnope: true\n')
  process.env[AGENT_RULES_ENV] = broken
  try {
    loadAgentRules(repoRoot, null)
    assert.equal(agentRulesProblem() === null, false)
    assert.equal(maxOutputTokens(), 16_384)
    assert.equal(maxTruncationResumes(), 3)
  } finally {
    if (prev === undefined) delete process.env[AGENT_RULES_ENV]
    else process.env[AGENT_RULES_ENV] = prev
    resetAgentRulesForTest()
  }
})

test('上下文预算与价目从装载的表读：表坏了这两个调参口回代码兜底，不跟着通道关', () => {
  loadAgentRules(repoRoot, null)
  assert.deepEqual(contextBudget(), { maxTokens: 200_000, keepRecent: 10 })
  assert.deepEqual(pricingForModel('deepseek-reasoner'), {
    input: 0.55,
    output: 2.19,
    cacheRead: 0.14
  })
  assert.deepEqual(pricingForModel('deepseek-chat'), { input: 0.27, output: 1.1, cacheRead: 0.07 })
  assert.equal(pricingForModel('no-such-model'), null)

  const broken = tmpFile('broken.yaml', 'version: 1\nnope: true\n')
  const prev = process.env[AGENT_RULES_ENV]
  process.env[AGENT_RULES_ENV] = broken
  try {
    loadAgentRules(repoRoot, null)
    assert.equal(agentRulesProblem() === null, false)
    assert.deepEqual(contextBudget(), {
      maxTokens: DEFAULT_CONTEXT_BUDGET.maxTokens,
      keepRecent: DEFAULT_CONTEXT_BUDGET.keepRecent
    })
    assert.equal(pricingForModel('deepseek-chat'), null, '价目跟着锁死表清空，成本记 0 而不是编价')
  } finally {
    if (prev === undefined) delete process.env[AGENT_RULES_ENV]
    else process.env[AGENT_RULES_ENV] = prev
    resetAgentRulesForTest()
  }
})

test('写域键从卡片读：没点域的角色就是 null（docs 门禁之外再钉一遍）', () => {
  loadAgentRules(repoRoot, null)
  assert.equal(studioDomainOf('mixer'), 'audio')
  assert.equal(studioDomainOf('editor'), 'picture')
  assert.equal(studioDomainOf('planner'), null)
})

test('注入的表立刻生效：injectTable 之后围栏读的就是那一份', () => {
  resetAgentRulesForTest({
    version: 1,
    studio: {
      maxBytes: 1024,
      readDefaultLines: 10,
      domains: { picture: ['a.js'], audio: ['b.js'], docs: [] },
      deniedNames: [...MIN_DENIED_NAMES],
      deniedDirs: [...MIN_DENIED_DIRS],
      writableNames: ['a.js', 'b.js'],
      readOnlyNames: ['kit.js']
    },
    roleStudioWrites: { editor: ['a.js'] },
    turns: { default: 7, perRole: {} },
    output: { maxTokens: 4096, maxResumes: 1 },
    context: { maxTokens: 50_000, keepRecent: 8 },
    pricing: [{ match: 'test-model', input: 1, output: 2 }]
  })
  assert.equal(agentRules().studio.maxBytes, 1024)
  assert.equal(subRoleMaxTurns('editor'), 7)
  assert.deepEqual(studioFenceFor('editor').allow, ['a.js'])
  assert.deepEqual(studioFenceFor('editor').readAllow, ['a.js', 'b.js', 'kit.js'], '只读名单进读域、不进写域')
})
