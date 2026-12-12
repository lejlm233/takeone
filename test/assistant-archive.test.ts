/**
 * 鹿溪助手会话归档：按闲置天数把旧会话搬到 archives/ 留痕，下次从空会话开始。
 * 不真连模型，只在临时 userData 里验落盘行为。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore, sessionKeyOf } from '../src/main/agent/session.ts'
import { AgentService } from '../src/main/agent/service.ts'
import { assistantArchiveDaysOf } from '../src/shared/settings-schema.ts'

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'takeone-assistant-archive-'))
}

function makeService(root: string, days: number | null = 7): AgentService {
  return new AgentService({
    projects: { status: () => ({}) } as never,
    getAgent: () => ({ provider: 'stub' }),
    getTts: () => ({ provider: 'silent' }),
    userDataDir: root,
    getAssistantArchiveDays: () =>
      days === null ? assistantArchiveDaysOf({ provider: 'stub' }) : days
  })
}

function touchOld(file: string, days: number): void {
  const t = Date.now() - days * 86_400_000
  utimesSync(file, new Date(t), new Date(t))
}

test('设置口径：默认 7 天，0 = 不归档，显式值钳在 0–365', () => {
  assert.equal(assistantArchiveDaysOf({ provider: 'stub' }), 7)
  assert.equal(assistantArchiveDaysOf({ provider: 'stub', assistantArchiveDays: 0 }), 0)
  assert.equal(assistantArchiveDaysOf({ provider: 'stub', assistantArchiveDays: 30 }), 30)
  assert.equal(assistantArchiveDaysOf({ provider: 'stub', assistantArchiveDays: 999 }), 365)
})

test('SessionStore：只搬超龄会话到 archives/，活跃的留在原地', () => {
  const root = tempRoot()
  try {
    const store = new SessionStore(join(root, 'agent', 'sessions'))
    const file = join(root, 'agent', 'sessions', 'assistant', 'main.jsonl')
    store.append('assistant', [{ role: 'user', content: 'hi', timestamp: Date.now() } as never])
    touchOld(file, 10)

    assert.equal(store.archiveIfStale('assistant', 0), null, '0 = 永不归档')
    const dest = store.archiveIfStale('assistant', 7 * 86_400_000)
    assert.ok(dest, '10 天未动应归档')
    assert.match(dest ?? '', /[\\/]archives[\\/]assistant-/)
    assert.equal(existsSync(file), false, '原 key 消失，下次从空会话开始')
    assert.ok(readFileSync(join(dest!, 'main.jsonl'), 'utf8').includes('hi'), '归档里仍留着原文')
    assert.equal(store.messages('assistant').length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('AgentService：超龄归档后助手历史回空，并带 archived 标记', () => {
  const root = tempRoot()
  try {
    const svc = makeService(root)
    const key = sessionKeyOf({ kind: 'assistant' })
    svc.appendSession(key, [{ role: 'user', content: '老会话', timestamp: Date.now() } as never])
    const file = join(root, 'agent', 'sessions', key, 'main.jsonl')
    touchOld(file, 10)

    assert.equal(svc.archiveAssistantIfStale(), true)
    const h = svc.assistantHistory()
    assert.equal(h.archived, false, '已经归档过，这次没有再搬')
    assert.deepEqual(h.history, [])

    svc.appendSession(key, [{ role: 'user', content: '新会话', timestamp: Date.now() } as never])
    const h2 = svc.assistantHistory()
    assert.equal(h2.history.length, 1)
    assert.equal(h2.history[0]?.text, '新会话')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('AgentService：0 天配置下超龄会话也不归档', () => {
  const root = tempRoot()
  try {
    const svc = makeService(root, 0)
    const key = sessionKeyOf({ kind: 'assistant' })
    svc.appendSession(key, [{ role: 'user', content: '一直留着', timestamp: Date.now() } as never])
    touchOld(join(root, 'agent', 'sessions', key, 'main.jsonl'), 400)
    assert.equal(svc.archiveAssistantIfStale(), false)
    assert.equal(svc.assistantHistory().history.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
