/**
 * 主进程重启后恢复上次打开的工程。
 *
 * 2026-11-12 实战：开发模式下改主进程文件触发热重启，current 是纯内存态，
 * 重启后变 null → /studio/preview/* 全部 404 → 编辑器 iframe 全黑，用户直接
 * 「播放不了了」。settings 里早就有 lastProjectDir 和「启动时恢复上次工程」
 * 开关（adopt 的注释也写着「启动恢复读后者」），只是从来没人接上这条线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectService } from '../src/main/project/store.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

interface Fixture {
  root: string
  dir: string
  settings: SettingsStore
  cleanup: () => void
}

function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'takeone-restore-'))
  const projectsDir = join(root, 'Projects')
  const settings = new SettingsStore(root)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, root)
  const meta = projects.create('恢复测试', 'explainer')
  const dir = join(projectsDir, meta.name)
  projects.open(dir)
  return { root, dir, settings, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

/** 模拟进程重启：settings 重新读盘、ProjectService 重新构造，current 从零开始 */
const reboot = (root: string): ProjectService => new ProjectService(new SettingsStore(root), root)

test('重启后自动恢复上次打开的工程，预览静态服务不会因 current 为空全 404', (t) => {
  const f = fixture()
  t.after(f.cleanup)
  assert.equal(new ProjectService(f.settings, f.root).status().current?.dir, f.dir)
  const restored = reboot(f.root)
  assert.equal(restored.status().current?.dir, f.dir)
  assert.equal(restored.currentDir(), f.dir, '绑 current 的源码与出片工具也该落回这个工程')
})

test('设置里关掉「启动时恢复上次工程」就不接管 current', (t) => {
  const f = fixture()
  t.after(f.cleanup)
  f.settings.save({ resumeLastProject: false })
  assert.equal(reboot(f.root).status().current, null)
})

test('用户主动回首页（close）清掉痕迹，重启不会把退掉的工程拽回来', (t) => {
  const f = fixture()
  t.after(f.cleanup)
  new ProjectService(f.settings, f.root).close()
  assert.equal(reboot(f.root).status().current, null)
})

test('上次工程被删或 project.json 损坏时静默降级成首页，不挡启动', (t) => {
  const gone = fixture()
  t.after(gone.cleanup)
  rmSync(gone.dir, { recursive: true, force: true })
  assert.equal(reboot(gone.root).status().current, null)

  const broken = fixture()
  t.after(broken.cleanup)
  writeFileSync(join(broken.dir, PROJECT_FILE_NAME), '{ broken', 'utf8')
  assert.equal(reboot(broken.root).status().current, null)
})
