/**
 * 工程目录统一口径（2026-11-12 用户实战踩坑）。
 *
 * Windows 下 `C:\abc\def` 与 `C:/abc/def` 是同一个目录，但登记表原先按原始字符串精确去重，
 * AI 调试时换种写法一打开，首页就冒出「两个工程」，勾删其中一个，另一个打不开。
 * 这套测试守住统一后的规矩：身份判定只准走 projectDirKey 这一个键——
 * 登记表去重（withProjectPath / withoutProjectPath）、存量归一（normalizeProjectRegistry）、
 * lastProjectDir 比较、焦点槽归属、会话哈希（sessionKeyOf）全部同源；存量会话目录
 * 按登记表搬到新键下（migrateSessionKeys），聊天记录不断链。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  normalizeProjectRegistry,
  projectDirKey,
  withProjectPath,
  withoutProjectPath,
  type AppSettings
} from '../src/shared/settings-schema.ts'
import { legacyDirKey, migrateSessionKeys, sessionKeyOf } from '../src/main/agent/session.ts'

test('目录键：反斜杠/正斜杠/尾斜杠/大小写（盘符路径）都折成同一个键', () => {
  assert.equal(projectDirKey('C:\\abc\\def'), projectDirKey('C:/abc/def'))
  assert.equal(projectDirKey('C:\\abc\\def\\'), projectDirKey('C:/abc/def'))
  assert.equal(projectDirKey('c:\\ABC\\DEF'), projectDirKey('C:/abc/def'))
  assert.equal(projectDirKey('\\\\srv\\share\\proj'), projectDirKey('//srv/share/proj'))
  // POSIX：严格大小写敏感；反斜杠是合法文件名字符，不许动内容
  assert.notEqual(projectDirKey('/home/A'), projectDirKey('/home/a'))
  assert.equal(projectDirKey('/home/a\\b'), '/home/a\\b')
  assert.equal(projectDirKey('   '), '')
})

test('登记表按键去重：换斜杠写法再打开，不产生第二个工程条目', () => {
  let s: AppSettings = {}
  s = withProjectPath(s, 'C:\\abc\\def')
  s = withProjectPath(s, 'C:/abc/def')
  assert.equal(s.projectPaths?.length, 1, '同一目录的两种写法只能占一个条目')
  assert.equal(s.projectPaths?.[0], 'C:/abc/def', '保留的是最新登记的那次写法')
})

test('摘条目与存量归一：变体也能摘干净，归一幂等', () => {
  const s: AppSettings = {
    projectPaths: ['C:/abc/def', 'C:\\abc\\def', 'D:/x'],
    lastProjectDir: 'C:\\abc\\def'
  }
  const n = normalizeProjectRegistry(s)
  assert.deepEqual(n.projectPaths, ['C:/abc/def', 'D:/x'], '变体挤掉、顺序与首条写法不变')
  assert.equal(normalizeProjectRegistry(n), n, '已干净的表原样返回，不白触发一次写盘')
  const w = withoutProjectPath({ ...n }, 'c:\\ABC\\def')
  assert.deepEqual(w.projectPaths, ['D:/x'], '摘条目也走键比较，大小写/斜杠变体一视同仁')
})

test('会话键：同一工程换写法不再断链；存量会话目录按登记表搬到新键', () => {
  const dir = 'C:\\abc\\def'
  const canonical = sessionKeyOf({ kind: 'project', dir })
  assert.equal(canonical, sessionKeyOf({ kind: 'project', dir: 'C:/abc/def' }), '会话哈希同键')

  const root = mkdtempSync(join(tmpdir(), 'takeone-sess-'))
  try {
    // 会话目录名是哈希（原始路径键含冒号，Windows 目录名非法）：旧口径哈希造一个存量目录
    const legacyHash = createHash('sha1').update(legacyDirKey(dir)).digest('hex').slice(0, 16)
    mkdirSync(join(root, legacyHash), { recursive: true })
    writeFileSync(join(root, legacyHash, 'main.jsonl'), '{"ts":1,"msg":{"role":"user"}}\n')
    const moved = migrateSessionKeys(root, [dir, 'D:/not/registered'])
    if (legacyHash !== canonical) {
      assert.equal(moved, 1, '旧口径目录存在且与新键不同时才搬一次')
      assert.ok(existsSync(join(root, canonical, 'main.jsonl')), '会话内容跟着到新键下')
      assert.ok(!existsSync(join(root, legacyHash)), '旧目录不留残骸')
    } else {
      assert.equal(moved, 0)
    }
    assert.equal(migrateSessionKeys(root, [dir]), 0, '幂等：搬完再跑不再动')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
