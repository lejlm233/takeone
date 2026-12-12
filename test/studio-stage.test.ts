/**
 * 工作室模式阶段机的回归（PLAN-STUDIO-MODE §10）：
 * 推导表、滞后降级、闸门 hash 失效、`project.json` 不被写阶段字段。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  deriveStudioStage,
  gatePicks,
  nextGateOf,
  settleStage,
  stageTokenCap,
  type StudioBudgetTier,
  type StudioStageFacts
} from '../src/shared/studio-stage.ts'
import { PROJECT_FILE_NAME, PROJECT_VERSION_CURRENT } from '../src/shared/project-schema.ts'
import { StageService, GATES_FILE_NAME } from '../src/main/skills/stage.ts'
import type { ProjectService } from '../src/main/project/store.ts'
import type { StudioService } from '../src/main/skills/project.ts'
import type { ReviewService } from '../src/main/skills/verify.ts'
import type { PreflightCheck } from '../src/main/skills/preflight.ts'

function facts(p: Partial<StudioStageFacts> = {}): StudioStageFacts {
  return {
    hasProject: true,
    hasTimeline: true,
    scaffolded: true,
    totalSec: 20,
    shots: 3,
    styleLockComplete: true,
    hasTreatment: true,
    treatmentComplete: true,
    engaged: true,
    gates: { brief: true, style: true, preview: true, final: false },
    fast: false,
    pictureFail: false,
    soundFail: false,
    textBlocking: false,
    artBlocking: false,
    hasReview: true,
    reviewPassed: true,
    reviewUnconverged: false,
    hasDeliverable: false,
    ...p
  }
}

test('闸门选帧读取：新记录读 picks，老记录只有 pick 时退回单元素', () => {
  assert.deepEqual(
    gatePicks({ pick: 'b.png', picks: ['a.png', 'b.png'] }),
    ['a.png', 'b.png'],
    'picks 是完整事实'
  )
  assert.deepEqual(gatePicks({ pick: 'a.png', picks: [] }), ['a.png'], '老 gates.json 不丢已选')
  assert.deepEqual(gatePicks({ pick: null, picks: [] }), [])
  assert.deepEqual(gatePicks(undefined), [])
})

test('推导表：八种磁盘状态各落对阶段', () => {
  assert.equal(deriveStudioStage(facts({ hasProject: false })), 'S0')
  assert.equal(deriveStudioStage(facts({ hasTimeline: false })), 'S0')
  assert.equal(deriveStudioStage(facts({ scaffolded: false })), 'S0')
  assert.equal(deriveStudioStage(facts({ gates: { brief: false, style: false, preview: false, final: false } })), 'S1')
  assert.equal(deriveStudioStage(facts({ treatmentComplete: false })), 'S1')
  assert.equal(deriveStudioStage(facts({ styleLockComplete: false })), 'S2')
  assert.equal(
    deriveStudioStage(facts({ gates: { brief: true, style: false, preview: false, final: false } })),
    'S2'
  )
  assert.equal(deriveStudioStage(facts({ pictureFail: true })), 'S3')
  assert.equal(deriveStudioStage(facts({ soundFail: true })), 'S4')
  assert.equal(deriveStudioStage(facts({ textBlocking: true })), 'S5')
  assert.equal(deriveStudioStage(facts({ artBlocking: true })), 'S5')
  assert.equal(deriveStudioStage(facts({ reviewPassed: false })), 'S5')
  assert.equal(deriveStudioStage(facts({ reviewUnconverged: true })), 'S5')
  assert.equal(
    deriveStudioStage(facts({ gates: { brief: true, style: true, preview: false, final: false } })),
    'S5'
  )
  assert.equal(deriveStudioStage(facts()), 'S6')
})

test('成片存在时不回退：等 G4 是 S6，验过是 done', () => {
  assert.equal(deriveStudioStage(facts({ hasDeliverable: true })), 'S6')
  assert.equal(
    deriveStudioStage(facts({ hasDeliverable: true, gates: { brief: false, style: false, preview: false, final: true } })),
    'done'
  )
  // 未激活的老工程（没有 gates.json）见到成片就是 done，不被拉回流程
  assert.equal(deriveStudioStage(facts({ hasDeliverable: true, engaged: false })), 'done')
})

test('审核材料要等成片：出片前没有 review 不算阻塞，成片后被判 revise 才回 S5', () => {
  // 预检全绿、G3 未点：没有 review 也必须能停在 S5 等 G3，否则会卡成「先审片才能出片」死锁
  assert.equal(
    deriveStudioStage(facts({ hasReview: false, reviewPassed: false, gates: { brief: true, style: true, preview: false, final: false } })),
    'S5'
  )
  assert.equal(
    deriveStudioStage(facts({ hasReview: false, reviewPassed: false, gates: { brief: true, style: true, preview: true, final: false } })),
    'S6'
  )
  // 成片已有、审核明确没过：退回审片先修，不让人对着坏片点验收
  assert.equal(deriveStudioStage(facts({ hasDeliverable: true, hasReview: true, reviewPassed: false })), 'S5')
  // 成片已有但没有 review（刚构建完、报告还没落盘）：仍按等 G4 处理
  assert.equal(deriveStudioStage(facts({ hasDeliverable: true, hasReview: false, reviewPassed: false })), 'S6')
})

test('快速通道跳过 treatment / G2 / 审核，但仍要求 STYLE_LOCK 与检查全绿', () => {
  const fast = facts({
    fast: true,
    treatmentComplete: false,
    hasReview: false,
    reviewPassed: false,
    gates: { brief: true, style: false, preview: false, final: false }
  })
  assert.equal(deriveStudioStage(fast), 'S5')
  assert.equal(nextGateOf('S5', true), 'preview')
  assert.equal(nextGateOf('S2', true), null)
  assert.equal(deriveStudioStage({ ...fast, styleLockComplete: false }), 'S2')
})

test('滞后降级：连续两次更早才真降，升级立即生效', () => {
  const first = settleStage('S5', 'S2', null)
  assert.equal(first.stage, 'S5')
  assert.equal(first.demoting, true)
  assert.deepEqual(first.pending, { stage: 'S2', count: 1 })
  const second = settleStage('S5', 'S2', first.pending)
  assert.equal(second.stage, 'S2')
  assert.equal(second.demoting, false)
  // 一次抖动后又回到原阶段，观察清零
  assert.equal(settleStage('S5', 'S5', first.pending).stage, 'S5')
  assert.equal(settleStage('S5', 'S5', first.pending).pending, null)
  // 升级不等两次
  assert.equal(settleStage('S2', 'S5', null).stage, 'S5')
})

/* ── StageService：真目录 + 桩 preflight ─────────────────────────────────── */

const TIMELINE = `
export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black', 'Arial Black'],
  subtitle: 'bottom-center, 32px, 纸色压在墨色上',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert'],
};
export const DUR = 20;
export const SHOTS = [{ id: 's1', t0: 0, t1: DUR, move: 'wipe', composition: 'centered' }];
`

const TREATMENT = `# 导演案

## 受众
面向通勤路上刷短视频的年轻上班族，一分钟内记住一个反常识的数字。

## 时长
总长二十秒，四个段落：钩子、展开、证据、收尾，每段五秒。

## 节拍
0–3s 抛出问题，3–10s 展开对比，10–16s 给出证据，16–20s 落一句口号。

## 逐镜
s1 用 wipe 切出主标题；s2 推近数据；s3 用签名动作收束；s4 留白收尾。

## 签名镜头
整片只有一种签名动作：wipe 的斜切。所有转场都从它派生。

## 声音
配乐用低频脉冲铺底，音效家族是 impact / tick / swoosh，旁白中速偏快。

## 字幕
字号 32px，底部居中，每行不超过十六个字，关键词加粗，不上第二行。
`

function makeProject(opts: {
  now?: () => Date
  budgetTier?: () => StudioBudgetTier
} = {}): {
  dir: string
  service: StageService
  setChecks: (c: PreflightCheck[]) => void
  setReviewPassed: (ok: boolean) => void
} {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-stage-'))
  const studioDir = join(dir, 'studio')
  mkdirSync(studioDir, { recursive: true })
  writeFileSync(
    join(dir, PROJECT_FILE_NAME),
    JSON.stringify({
      version: PROJECT_VERSION_CURRENT,
      name: '阶段测试',
      createdAt: new Date().toISOString(),
      format: 'explainer'
    }),
    'utf8'
  )
  writeFileSync(join(studioDir, 'build.sh'), '#!/bin/sh\n', 'utf8')
  writeFileSync(join(studioDir, 'timeline.js'), TIMELINE, 'utf8')
  writeFileSync(join(studioDir, 'treatment.md'), TREATMENT, 'utf8')
  let checks: PreflightCheck[] = [
    { id: 'timeline', label: '时间轴', status: 'pass', detail: '' },
    { id: 'style-lock', label: '风格锁', status: 'pass', detail: '' },
    { id: 'sound-design', label: '声音设计', status: 'pass', detail: '' }
  ]
  const projects = {
    currentDir: () => dir,
    binPaths: () => ({ ffprobe: 'ffprobe' }),
    noteAt: () => undefined
  } as unknown as ProjectService
  const studio = {
    studioDirAt: (d: string) => (d === dir ? studioDir : null)
  } as unknown as StudioService
  let reviewPassed = true
  const review = {
    overview: () => ({
      report: {
        verdict: reviewPassed ? 'pass' : 'revise',
        ok: reviewPassed,
        consecutiveFailures: reviewPassed ? 0 : 1,
        requiresHuman: false
      },
      history: [{}],
      zeroIssueStreak: 0,
      whitewash: false
    })
  } as unknown as ReviewService
  const service = new StageService({
    projects,
    studio,
    review,
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.budgetTier ? { budgetTier: opts.budgetTier } : {}),
    preflight: () => ({
      ok: checks.every((c) => c.status !== 'fail'),
      totalSec: 20,
      fps: 30,
      width: 1920,
      height: 1080,
      checks,
      verdict: ''
    })
  })
  return {
    dir,
    service,
    setChecks: (c) => (checks = c),
    setReviewPassed: (ok) => (reviewPassed = ok)
  }
}

test('未激活工程只展示推导，不进闸门；engage 后从 G1 开始', () => {
  const { dir, service } = makeProject()
  const before = service.snapshot(dir)
  assert.equal(before.engaged, false)
  assert.equal(before.stage, 'S6', '未进流程的老工程直接按产物推导')
  assert.equal(service.buildGateProblem(dir), null, '未激活 = 不卡 run_build')

  const engaged = service.engage(dir)
  assert.equal(engaged.engaged, true)
  assert.equal(engaged.stage, 'S1')
  assert.equal(engaged.nextGate, 'brief')
  assert.ok(engaged.blockers.some((b) => b.id === 'gate:brief'))
  assert.ok(service.buildGateProblem(dir), '进了流程且没过 G1：run_build 要被挡')
  assert.ok(existsSync(join(dir, 'studio', GATES_FILE_NAME)))
})

test('G1 认可后推进到 S2；选帧通过 G2 后到 S5；改源码让 G2 失效并退回', () => {
  const { dir, service } = makeProject()
  service.engage(dir)

  const brief = service.setGate(dir, { gate: 'brief', ok: true })
  assert.equal(brief.stage, 'S2')
  assert.equal(brief.nextGate, 'style')
  assert.equal(brief.gates.find((g) => g.key === 'brief')?.passed, true)

  mkdirSync(join(dir, 'studio', 'qa', 'styleframes', 'contact'), { recursive: true })
  writeFileSync(join(dir, 'studio', 'qa', 'styleframes', 'contact', 'a_t10.png'), 'png', 'utf8')
  const styled = service.setGate(dir, {
    gate: 'style',
    ok: true,
    pick: 'qa/styleframes/contact/a_t10.png'
  })
  assert.equal(styled.stage, 'S5')
  assert.equal(styled.gates.find((g) => g.key === 'style')?.slug, 'a')

  // 改 STYLE_LOCK：G2 的 hash 失效；滞后要求连续两次才真降
  writeFileSync(
    join(dir, 'studio', 'timeline.js'),
    TIMELINE.replace("slug: 'starter'", "slug: 'thermal'"),
    'utf8'
  )
  service.resetForTest({ keepStage: true })
  const first = service.snapshot(dir)
  assert.equal(first.stage, 'S5')
  assert.equal(first.demoting, true)
  service.resetForTest({ keepStage: true })
  const second = service.snapshot(dir)
  assert.equal(second.stage, 'S2')
  assert.equal(second.gates.find((g) => g.key === 'style')?.stale, true)
})

test('G2 可选两张风格帧：第一张作主选，两张都记进 picks，提示词按两张定调', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  const contact = join(dir, 'studio', 'qa', 'styleframes', 'contact')
  mkdirSync(contact, { recursive: true })
  writeFileSync(join(contact, 'a_t10.png'), 'png', 'utf8')
  writeFileSync(join(contact, 'b_t10.png'), 'png', 'utf8')
  const a = 'qa/styleframes/contact/a_t10.png'
  const b = 'qa/styleframes/contact/b_t10.png'

  const snap = service.setGate(dir, { gate: 'style', ok: true, picks: [a, b] })
  const gate = snap.gates.find((g) => g.key === 'style')
  assert.equal(snap.stage, 'S5')
  assert.equal(gate?.pick, a, 'pick 仍是主选，老读法不破')
  assert.deepEqual(gate?.picks, [a, b], '两张都落盘，顺序即主次')
  assert.equal(gate?.slug, 'a', '方向名取第一张')

  const note = service.promptNote(dir) ?? ''
  assert.match(note, /两张风格帧/)
  assert.match(note, /方向 a/)
  assert.match(note, /方向 b/)
  assert.match(note, /STYLE_SET/, '两张不同方向要落到按镜头混用')
})

test('G2 同一方向的两帧：合成一套 STYLE_LOCK，不注册第二个风格', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  const contact = join(dir, 'studio', 'qa', 'styleframes', 'contact')
  mkdirSync(contact, { recursive: true })
  writeFileSync(join(contact, 'a_t3.png'), 'png', 'utf8')
  writeFileSync(join(contact, 'a_t10.png'), 'png', 'utf8')
  const a3 = 'qa/styleframes/contact/a_t3.png'
  const a10 = 'qa/styleframes/contact/a_t10.png'

  service.setGate(dir, { gate: 'style', ok: true, picks: [a3, a10] })
  const note = service.promptNote(dir) ?? ''
  assert.match(note, /同一方向的两张/)
  assert.match(note, /不要因为选了两张就注册第二个风格/)
})

test('G2 最多两张：三张直接拒绝，不落盘', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  assert.throws(
    () =>
      service.setGate(dir, {
        gate: 'style',
        ok: true,
        picks: ['qa/styleframes/contact/a_t3.png', 'b', 'c']
      }),
    /最多选两张/
  )
})

test('G2 两张里有一张被删：旧决定失效，需要重新确认', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  const contact = join(dir, 'studio', 'qa', 'styleframes', 'contact')
  mkdirSync(contact, { recursive: true })
  writeFileSync(join(contact, 'a_t10.png'), 'png', 'utf8')
  writeFileSync(join(contact, 'b_t10.png'), 'png', 'utf8')
  const a = 'qa/styleframes/contact/a_t10.png'
  const b = 'qa/styleframes/contact/b_t10.png'
  service.setGate(dir, { gate: 'style', ok: true, picks: [a, b] })

  rmSync(join(contact, 'b_t10.png'))
  service.resetForTest({ keepStage: true })
  const snap = service.snapshot(dir)
  assert.equal(snap.gates.find((g) => g.key === 'style')?.stale, true)
})

test('快速通道：没有 treatment 也能过 G1，随后直达 S5 等 G3', () => {
  const { dir, service } = makeProject()
  writeFileSync(join(dir, 'studio', 'treatment.md'), '', 'utf8')
  service.engage(dir)
  const snap = service.setGate(dir, { gate: 'brief', ok: true, fast: true })
  assert.equal(snap.fast, true)
  assert.equal(snap.stage, 'S5', '快速档跳过 G2 与审核，但 STYLE_LOCK 已过')
  assert.equal(snap.nextGate, 'preview')
})

test('G3 只能从 S5 点；final 只认已有成片', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  mkdirSync(join(dir, 'studio', 'qa', 'styleframes', 'contact'), { recursive: true })
  writeFileSync(join(dir, 'studio', 'qa', 'styleframes', 'contact', 'b_t10.png'), 'png', 'utf8')
  service.setGate(dir, { gate: 'style', ok: true, pick: 'qa/styleframes/contact/b_t10.png' })
  // 此时 S5（审核未跑），G3 可以点
  const preview = service.setGate(dir, { gate: 'preview', ok: true })
  assert.equal(preview.stage, 'S6')
  assert.equal(preview.nextGate, 'final')
  assert.throws(() => service.setGate(dir, { gate: 'final', ok: true }), /还没有成片/)
})

test('整个流程不往 project.json 写阶段字段', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  const raw = JSON.parse(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')) as Record<string, unknown>
  assert.equal('stage' in raw, false)
  assert.equal('gates' in raw, false)
})

/* ── 成本档与阶段超时（PLAN §8 / M3.3） ───────────────────────────────────── */

test('成本档只调 token 上限：省六成、精细一倍半，风格帧固定三张', () => {
  assert.equal(stageTokenCap('S3', 'standard'), 800_000)
  assert.equal(stageTokenCap('S3', 'lean'), 480_000)
  assert.equal(stageTokenCap('S3', 'fine'), 1_200_000)
  const { dir, service } = makeProject({ budgetTier: () => 'fine' })
  const snap = service.engage(dir)
  assert.equal(snap.budget.tier, 'fine')
  assert.equal(snap.budget.label, '精细')
  assert.equal(snap.budget.frames, 3)
  assert.equal(snap.budget.tokenCap, 375_000, 'S1 标准 250k × 1.5')
  assert.equal(snap.timeout.minutes, 15)
})

test('开工预算先于流程：未 engage 也能落盘，写源码与出片看到的档就是它', () => {
  const { dir, service } = makeProject({ budgetTier: () => 'fine' })
  assert.equal(service.budgetState(dir), null, '没定档的普通对话不该有预算闸')
  assert.equal(service.budgetTierAt(dir), null)
  assert.equal(service.promptNote(dir), null, '预算口径已从系统提示移除')

  service.setBudget(dir, 'lean', '先省着来')
  assert.equal(service.readBudget(dir)?.tier, 'lean')
  assert.equal(service.budgetTierAt(dir), 'lean')
  assert.equal(service.snapshot(dir).engaged, false, '定预算不等于进工作室流程')
  assert.equal(service.snapshot(dir).budget.tier, 'lean', '定过的档压过设置页兜底')
  assert.equal(service.budgetState(dir)?.tier, 'lean')
  assert.equal(service.promptNote(dir), null, '预算档位不再注入系统提示')

  // 定过档就按这个档记成本，哪怕还没进流程
  service.recordRun(dir, {
    runId: 'r-budget',
    tokens: 300,
    tokensIn: 250,
    tokensOut: 50,
    costUsd: 0.01,
    turns: 1
  })
  assert.equal(service.snapshot(dir).budget.tokensUsed, 300)
  assert.equal(existsSync(join(dir, 'studio', 'qa', 'stage-cost.jsonl')), true)
})

test('预算优先级：闸门里的降档 > 开工预算文件 > 设置页兜底', () => {
  const { dir, service } = makeProject({ budgetTier: () => 'fine' })
  service.setBudget(dir, 'standard')
  assert.equal(service.snapshot(dir).budget.tier, 'standard')

  service.engage(dir)
  assert.equal(service.snapshot(dir).budget.tier, 'standard', '进流程后沿用已定的开工预算')
  service.setBudget(dir, 'fine')
  assert.equal(service.readGates(dir)?.controls?.budget, 'fine', '进流程后改档同步写回 gates.json')
  assert.equal(service.snapshot(dir).budget.tier, 'fine')
})

test('run 用量记到当前阶段：下一轮 budget 立刻看到，未进流程则不落账', () => {
  const idle = makeProject()
  idle.service.recordRun(idle.dir, { runId: 'r0', tokens: 999, tokensIn: 900, tokensOut: 99, costUsd: 0.01, turns: 2 })
  assert.equal(existsSync(join(idle.dir, 'studio', 'qa', 'stage-cost.jsonl')), false)

  const { dir, service } = makeProject()
  service.engage(dir)
  service.recordRun(dir, {
    runId: 'r1',
    tokens: 1200,
    tokensIn: 1000,
    tokensOut: 200,
    costUsd: 0.02,
    turns: 3
  })
  service.resetForTest({ keepStage: true })
  const snap = service.snapshot(dir)
  assert.equal(snap.budget.tokensUsed, 1200)
  assert.equal(service.budgetState(dir)?.tokensUsed, 1200)
  const line = JSON.parse(
    readFileSync(join(dir, 'studio', 'qa', 'stage-cost.jsonl'), 'utf8').trim().split('\n').pop()!
  ) as Record<string, unknown>
  assert.equal(line.kind, 'run')
  assert.equal(line.stage, 'S1')
  assert.equal(line.tokensOut, 200)
})

test('超时三选一：继续重新计时、降档改省档、停后一直停着', () => {
  let clock = new Date('2026-01-01T00:00:00Z')
  const { dir, service } = makeProject({ now: () => clock })
  service.engage(dir)
  mkdirSync(join(dir, 'studio', 'qa'), { recursive: true })
  writeFileSync(
    join(dir, 'studio', 'qa', 'stage-cost.jsonl'),
    JSON.stringify({
      kind: 'stage',
      at: new Date(clock.getTime() - 31 * 60_000).toISOString(),
      from: 'S0',
      to: 'S1'
    }) + '\n',
    'utf8'
  )
  service.resetForTest({ keepStage: true })

  const timed = service.snapshot(dir)
  assert.equal(timed.timeout.timedOut, true)
  assert.match(service.haltReason(dir) ?? '', /超时|先停手/)
  assert.match(service.promptNote(dir) ?? '', /超时暂停/)

  const cont = service.setPause(dir, 'continue')
  assert.equal(cont.timeout.timedOut, false)
  assert.equal(cont.timeout.action, 'continue')
  assert.equal(service.haltReason(dir), null)

  clock = new Date(clock.getTime() + 16 * 60_000)
  service.resetForTest({ keepStage: true })
  assert.equal(service.snapshot(dir).timeout.timedOut, true)
  const lean = service.setPause(dir, 'lean')
  assert.equal(lean.timeout.timedOut, false)
  assert.equal(lean.budget.tier, 'lean')
  assert.equal(lean.budget.tokenCap, 150_000, 'S1 标准 250k × 0.6')

  clock = new Date(clock.getTime() + 16 * 60_000)
  service.resetForTest({ keepStage: true })
  const stop = service.setPause(dir, 'stop')
  assert.equal(stop.timeout.timedOut, true)
  assert.equal(stop.timeout.action, 'stop')
  assert.match(service.haltReason(dir) ?? '', /停下/)
  assert.match(service.promptNote(dir) ?? '', /已暂停/)
})

test('阶段迁移账带上审核轮次 / 构建次数（成本可按阶段汇总）', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  service.setGate(dir, { gate: 'brief', ok: true })
  const lines = readFileSync(join(dir, 'studio', 'qa', 'stage-cost.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>)
  const moved = lines.find((l) => l.kind === 'stage' && l.from === 'S1' && l.to === 'S2')
  assert.ok(moved, 'S1→S2 应该有一条迁移账')
  assert.equal(moved.reviewRounds, 1)
  assert.equal(moved.buildCount, 0)
})

test('阶段 token 记账清零：当前阶段 run 流水清走、其余行保留、.bak 留档可复核', () => {
  const { dir, service } = makeProject()
  service.engage(dir)
  const ledger = join(dir, 'studio', 'qa', 'stage-cost.jsonl')
  mkdirSync(join(dir, 'studio', 'qa'), { recursive: true })
  writeFileSync(
    ledger,
    [
      JSON.stringify({ kind: 'stage', at: '2026-11-22T00:00:00Z', from: 'S5', to: 'S1', wallMs: 1000 }),
      JSON.stringify({ kind: 'run', at: '2026-11-22T00:01:00Z', runId: 'r-current', stage: 'S1', tokens: 40000 }),
      JSON.stringify({ kind: 'run', at: '2026-11-22T00:02:00Z', runId: 'r-other', stage: 'S6', tokens: 9000 }),
      '{"kind":"run","stage":"S1"' // 半行（进程被杀）：不算账，原样保留
    ].join('\n') + '\n',
    'utf8'
  )
  const snap = service.resetBudgetLedger(dir)
  assert.equal(snap.engaged, true)

  const kept = readFileSync(ledger, 'utf8')
  assert.ok(!kept.includes('r-current'), '当前阶段的 run 流水清走（额度归零）')
  assert.ok(kept.includes('r-other'), '其他阶段的 run 流水保留')
  assert.ok(kept.includes('"kind":"stage"'), '阶段迁移行保留')
  assert.ok(kept.includes('半行') || kept.includes('{"kind":"run"'), '半行原样保留')
  assert.equal(kept.split('\n').filter((t) => t.trim()).length, 3)

  const bak = readFileSync(`${ledger}.bak`, 'utf8')
  assert.ok(bak.includes('r-current') && bak.includes('stage=S1'), '.bak 留档被清走的条目（带时间戳头）')
  assert.ok(!bak.includes('r-other'), '.bak 不含未清条目')
  assert.ok(bak.includes('# reset '), '留档带审计头')

  // 二次清零：没有可清条目时不重复写 .bak（幂等）
  const bakBefore = readFileSync(`${ledger}.bak`, 'utf8')
  service.resetBudgetLedger(dir)
  assert.equal(readFileSync(`${ledger}.bak`, 'utf8'), bakBefore, '无可清条目不动 .bak')
})
