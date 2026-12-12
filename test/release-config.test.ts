/**
 * 发版配置守卫：三平台打包配置很容易被顺手改回去（snap 又加回来、占位 URL 填回去、
 * notarize 写成 true 让本地无凭据构建直接炸、dmg 两架构同名互相覆盖）。
 * 这里把可验证的口径钉住，改配置忘了同步就点名。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

const ROOT = join(import.meta.dirname, '..')
const ymlText = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')
const cfg = parse(ymlText) as {
  publish?: unknown
  npmRebuild?: boolean
  asarUnpack?: string[]
  mac: {
    target?: Array<{ target: string; arch: string[] }>
    hardenedRuntime?: boolean
    notarize?: boolean
    entitlementsInherit?: string
  }
  linux: { target?: string[]; maintainer?: string }
  dmg?: { artifactName?: string }
}
const workflow = readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

test('发版配置：能被 electron-builder 自身 schema 校验通过', () => {
  // YAML 语法合法不代表字段被认得（实测 mac.arch 就是这个坑）。让打包器自己验一遍。
  // 必须放子进程：app-builder-lib 加载时会往 stdout 打日志，直接在本进程 require 会把
  // node:test 的协议流冲乱，偶发报「Unable to deserialize cloned data」整文件失败。
  const script = `
    const { createRequire } = require('node:module')
    const req = createRequire(${JSON.stringify(join(ROOT, 'package.json'))})
    const helper = req('app-builder-lib/out/util/config/config.js')
    ;(async () => {
      const loaded = await helper.getConfig(${JSON.stringify(ROOT)}, null, null)
      await helper.validateConfiguration(loaded, { debug: () => {} })
    })().catch((err) => {
      console.error(err && err.message ? err.message : String(err))
      process.exit(1)
    })
  `
  const run = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8' })
  const tail = (run.stderr || run.stdout || '').split('\n').filter(Boolean).slice(-12).join('\n')
  assert.equal(run.status, 0, `electron-builder 不接受当前配置:\n${tail}`)
})

test('发版配置：无占位 publish、Linux 只出可交付格式', () => {
  assert.deepEqual(
    cfg.publish,
    [{ provider: 'github', owner: 'lejlm233', repo: 'takeone', releaseType: 'release' }],
    'publish 应指向真实 GitHub Releases，不是占位地址；应用本身仍无自动更新'
  )
  assert.equal(ymlText.includes('example.com'), false)
  assert.ok(cfg.linux.target?.includes('AppImage'))
  assert.ok(cfg.linux.target?.includes('deb'))
  assert.equal(
    cfg.linux.target?.includes('snap'),
    false,
    'snap 在容器里依赖 snapcraft，正式发版不带'
  )
  assert.notEqual(cfg.linux.maintainer, 'electronjs.org', '模板残留要换成项目署名')
  assert.equal(cfg.npmRebuild, false, '无原生依赖，跨平台构建才不被目标平台编译卡住')
  assert.ok(cfg.asarUnpack?.includes('resources/**'), '内置技能必须是真文件路径')
})

test('发版配置：mac 双架构、公证默认关闭、文件名不互相覆盖', () => {
  assert.equal('arch' in cfg.mac, false, 'electron-builder 26 不接受 mac.arch，要写在 target 里')
  for (const name of ['dmg', 'zip']) {
    const arch = cfg.mac.target?.find((t) => t.target === name)?.arch ?? []
    assert.ok(arch.includes('x64'), `${name} 缺 x64`)
    assert.ok(arch.includes('arm64'), `${name} 缺 arm64`)
  }
  assert.equal(cfg.mac.hardenedRuntime, true, 'Apple 公证要求 hardened runtime')
  assert.equal(cfg.mac.notarize, false, '本地与无凭据 CI 不能被公证打断')
  assert.ok(cfg.mac.entitlementsInherit)
  assert.ok(existsSync(join(ROOT, cfg.mac.entitlementsInherit)))
  assert.ok(cfg.dmg?.artifactName?.includes('${arch}'), 'x64 与 arm64 两份 dmg 同名会互相覆盖')
})

test('发版工作流：三个平台各在自己的系统上构建', () => {
  for (const runner of ['windows-latest', 'ubuntu-22.04', 'macos-latest'])
    assert.ok(workflow.includes(runner), `缺少 ${runner} job`)
  assert.ok(workflow.includes('npm ci'))
  assert.ok(workflow.includes('npm run build'))
  assert.ok(workflow.includes('electron-builder --win'))
  assert.ok(workflow.includes('electron-builder --linux'))
  assert.ok(workflow.includes('electron-builder --mac'))
  assert.ok(workflow.includes('--config.mac.notarize=true'), '正式 mac 包必须在 CI 里打开公证')
  assert.ok(workflow.includes('workflow_dispatch'))
  assert.ok(workflow.includes('tags:'))
})

test('发版工作流：签名凭据只从 secrets 注入，不落仓', () => {
  const envLines = workflow
    .split('\n')
    .filter((line) =>
      /^\s+(CSC_LINK|CSC_KEY_PASSWORD|WIN_CSC_LINK|WIN_CSC_KEY_PASSWORD|APPLE_ID|APPLE_APP_SPECIFIC_PASSWORD|APPLE_TEAM_ID):/.test(
        line
      )
    )
  assert.ok(envLines.length >= 5, '签名与公证凭据应当逐项显式注入')
  assert.ok(
    envLines.every((line) => line.includes('${{ secrets.')),
    '凭据值必须来自 secrets，不能写明文'
  )
  assert.equal(ymlText.includes('BEGIN CERTIFICATE'), false)
})

test('发版脚本与文档：三个平台统一先跑严格构建，口径同步', () => {
  for (const [name, suffix] of [
    ['build:win', '--win'],
    ['build:mac', '--mac'],
    ['build:linux', '--linux']
  ])
    assert.equal(
      pkg.scripts[name],
      `npm run build && electron-builder ${suffix}`,
      `${name} 必须与其它平台一样先跑严格构建`
    )
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const agentMd = readFileSync(join(ROOT, 'AGENT.md'), 'utf8')
  for (const doc of [readme, agentMd]) {
    assert.ok(doc.includes('.github/workflows/release.yml'))
    assert.ok(doc.includes('notarize'))
  }
  assert.ok(readme.includes('hdiutil'), '文档要写明 Windows 打不出 dmg 的原因')
})
