import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dropQuietly } from '../src/node/fs-safe.ts'

test('dropQuietly：空路径返回 true，真删除返回 true', () => {
  assert.equal(dropQuietly(undefined), true)
  const dir = mkdtempSync(join(tmpdir(), 'takeone-fs-'))
  const f = join(dir, 'a.txt')
  writeFileSync(f, 'x')
  assert.equal(existsSync(f), true)
  assert.equal(dropQuietly(f), true)
  assert.equal(existsSync(f), false)
  // 不存在的文件：force 模式下也算删干净
  assert.equal(dropQuietly(f), true)
  rmSync(dir, { recursive: true, force: true })
})
