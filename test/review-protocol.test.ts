/** 审核契约的纯函数单测：判据不靠服务端状态机，坏 qa / 连续不过 / 走过场都要能被点名 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseQaText } from '../src/shared/skill-protocol.ts'
import {
  REVIEW_MAX_ROUNDS,
  REVIEW_WHITEWASH_WINDOW,
  decideReviewVerdict,
  hasBlockingIssue,
  isWhitewash,
  issuesFromMaterials,
  issuesFromOpinion,
  issuesFromQa,
  nextFailureCount,
  nextZeroIssueStreak,
  reviewOpinionSchema,
  reviewReportSchema,
  type ReviewMaterials
} from '../src/shared/review-protocol.ts'

const fullPass = parseQaText(
  'PASS  size — 1080x1920\nPASS  fps — 30.00 fps\nAll technical checks passed.'
)
const withFail = parseQaText(
  'PASS  size — 1080x1920\nFAIL  audio — no track\nNOT CHECKED  loop — not measured\n1 technical check(s) FAILED'
)

test('issuesFromQa：FAIL 是 blocker，NOT CHECKED 是 major，全 PASS 没有 issue', () => {
  const issues = issuesFromQa(withFail)
  assert.deepEqual(
    issues.map((i) => [i.severity, i.label]),
    [
      ['blocker', 'audio'],
      ['major', 'loop']
    ]
  )
  assert.equal(
    issues.every((i) => i.source === 'qa'),
    true
  )
  assert.deepEqual(issuesFromQa(fullPass), [])
  assert.equal(issuesFromQa(null)[0].severity, 'blocker', '没有 qa 报告不能当成通过')
  assert.equal(issuesFromQa(parseQaText('什么也没有'))[0].label, 'qa 没有检查行')
})

test('缺材料只点名不阻断：minor 不该把一次全过的片判成 revise', () => {
  const materials: ReviewMaterials = {
    qaLog: null,
    mp4: 'studio/out/final.mp4',
    sheet: 'studio/qa/final-sheet.png',
    phone: null,
    textJson: null,
    textFrames: [],
    audioWave: null,
    readcheck: null,
    extra: [],
    missing: ['textJson', 'phone']
  }
  const issues = issuesFromMaterials(materials)
  assert.equal(issues.length, 2)
  assert.equal(
    issues.every((i) => i.severity === 'minor'),
    true
  )
  assert.equal(hasBlockingIssue(issues), false, '证据不全要点名，但不替 qa 判失败')
})

test('decideReviewVerdict：pass / revise / 连续 3 轮升级人工 / 人工优先', () => {
  assert.equal(
    decideReviewVerdict({ qa: fullPass, issues: [], consecutiveFailures: 0, requiresHuman: false })
      .verdict,
    'pass'
  )
  const revise = decideReviewVerdict({
    qa: withFail,
    issues: issuesFromQa(withFail),
    consecutiveFailures: 1,
    requiresHuman: false
  })
  assert.equal(revise.verdict, 'revise')
  assert.match(revise.reason, /第 1 轮/)
  const escalated = decideReviewVerdict({
    qa: withFail,
    issues: issuesFromQa(withFail),
    consecutiveFailures: REVIEW_MAX_ROUNDS,
    requiresHuman: false
  })
  assert.equal(escalated.verdict, 'escalate')
  assert.match(escalated.reason, /升级人工/)
  assert.equal(
    decideReviewVerdict({ qa: fullPass, issues: [], consecutiveFailures: 0, requiresHuman: true })
      .verdict,
    'escalate'
  )
  assert.equal(
    decideReviewVerdict({ qa: null, issues: [], consecutiveFailures: 0, requiresHuman: false })
      .verdict,
    'revise',
    'qa=null 也要点名没过'
  )
})

test('连续失败清零与走过场窗口：同一片复审不重复计数', () => {
  assert.equal(nextFailureCount(2, true), 0)
  assert.equal(nextFailureCount(2, false), 3)
  assert.equal(isWhitewash(REVIEW_WHITEWASH_WINDOW - 1), false)
  assert.equal(isWhitewash(REVIEW_WHITEWASH_WINDOW), true)
  assert.equal(nextZeroIssueStreak({ zeroIssueStreak: 3, lastProject: 'B' }, 'A', true), 4)
  assert.equal(nextZeroIssueStreak({ zeroIssueStreak: 4, lastProject: 'A' }, 'A', true), 4)
  assert.equal(nextZeroIssueStreak({ zeroIssueStreak: 4, lastProject: 'A' }, 'B', false), 0)
})

test('审核意见契约：issues 缺省为空、署名 agent、坏形状被拒', () => {
  const p = reviewOpinionSchema.parse({
    verdict: 'revise',
    summary: '音画不同步',
    issues: [{ severity: 'blocker', label: '音画', detail: '第 3 秒' }]
  })
  assert.equal(p.issues.length, 1)
  assert.equal(issuesFromOpinion(p)[0].source, 'agent')
  assert.equal(reviewOpinionSchema.safeParse({ verdict: 'pass', summary: 'ok' }).success, true)
  assert.equal(
    reviewOpinionSchema.safeParse({ verdict: 'escalate', summary: 'ok' }).success,
    false,
    '审核角色不能自己升级人工'
  )
})

test('审核报告 zod 契约能挡住坏形状', () => {
  assert.equal(reviewReportSchema.safeParse({}).success, false)
})
