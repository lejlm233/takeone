/** 技能根定位与路径围栏：三级优先级、CLI 存在性、缺库提示、scaffold dest 越界 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SHOWREEL_CLI_FILES,
  SHOWREEL_ENV_DIR,
  cliPath,
  defaultShowreelRoot,
  isSafeAudio,
  isSafeFps,
  isSafePathArg,
  isSafeSize,
  isShowreelRoot,
  isWithinProject,
  missingClis,
  resolveShowreelRoot,
  setShowreelBundledRoot,
  showreelRootSource,
  showreelStatus,
  studioDirOf
} from '../src/main/skills/locate.ts'

function fakeSkillRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'takeone-skill-'))
  for (const cli of SHOWREEL_CLI_FILES) {
    const file = cliPath(root, cli)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '#!/bin/sh\n', 'utf8')
  }
  return root
}

test('技能根必须三个核心 CLI 齐全，缺一个就 ready:false 并点名', () => {
  const root = fakeSkillRoot()
  try {
    assert.equal(isShowreelRoot(root), true)
    assert.deepEqual(missingClis(root), [])
    const st = showreelStatus(root)
    assert.equal(st.ready, true)
    assert.equal(st.source, 'override')
    assert.equal(st.root, root)
    rmSync(cliPath(root, 'scripts/inspect.mjs'))
    const broken = showreelStatus(root)
    assert.equal(broken.ready, false)
    assert.deepEqual(broken.missing, ['scripts/inspect.mjs'])
    assert.ok(broken.setupCommand.length > 0, '缺库要给一条可照抄的命令')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('定位优先级：显式 override → 环境变量 → 包内资源（TAKEONE_SKILL_DIR 不参与）', () => {
  const envBefore = process.env[SHOWREEL_ENV_DIR]
  try {
    process.env[SHOWREEL_ENV_DIR] = '/tmp/from-env'
    process.env.TAKEONE_SKILL_DIR = '/tmp/lemo-only'
    assert.equal(resolveShowreelRoot(), '/tmp/from-env')
    assert.equal(showreelRootSource(), 'env')
    assert.equal(resolveShowreelRoot('  /tmp/override  '), '/tmp/override')
    assert.equal(showreelRootSource('/tmp/override'), 'override')
    delete process.env[SHOWREEL_ENV_DIR]
    assert.equal(resolveShowreelRoot(), defaultShowreelRoot())
    assert.equal(showreelRootSource(), 'bundled')
    // 完全内置：默认根指向包内 resources/motion-showreel，不再看 ~/.workbuddy
    assert.ok(defaultShowreelRoot().endsWith(join('resources', 'motion-showreel')))
    // 注入包内根（main/index.ts 启动时做的事）后 default 跟着走
    setShowreelBundledRoot('/tmp/bundled-skill')
    assert.equal(defaultShowreelRoot(), '/tmp/bundled-skill')
    assert.equal(resolveShowreelRoot(), '/tmp/bundled-skill')
    setShowreelBundledRoot('')
    assert.equal(resolveShowreelRoot(), join(process.cwd(), 'resources', 'motion-showreel'))
  } finally {
    if (envBefore === undefined) delete process.env[SHOWREEL_ENV_DIR]
    else process.env[SHOWREEL_ENV_DIR] = envBefore
  }
})

test('路径围栏：技能工程只能在工程目录内，挡 .. 逃逸与同目录糊文件', () => {
  const project = join(tmpdir(), 'takeone-project')
  assert.equal(isWithinProject(project, studioDirOf(project)), true)
  assert.equal(isWithinProject(project, join(project, 'studio', 'out')), true)
  assert.equal(isWithinProject(project, project), false, '技能工程不能就是工程根')
  assert.equal(isWithinProject(project, join(project, '..', 'elsewhere')), false)
  assert.equal(isWithinProject(project, join(tmpdir(), 'other')), false)
  assert.equal(isWithinProject('', studioDirOf(project)), false)
})

test('参数围栏：尺寸/帧率/音频档/路径逐条校验', () => {
  assert.equal(isSafeSize('1080x1920'), true)
  assert.equal(isSafeSize('1920x1080; rm -rf /'), false)
  assert.equal(isSafeFps(30), true)
  assert.equal(isSafeFps(0), false)
  assert.equal(isSafeFps(30.5), false)
  assert.equal(isSafeAudio('synth'), true)
  assert.equal(isSafeAudio('file'), true)
  assert.equal(isSafeAudio('rm -rf'), false)
  assert.equal(isSafePathArg(join(tmpdir(), 'p')), true)
  assert.equal(isSafePathArg('relative/path'), false)
  assert.equal(isSafePathArg(join(tmpdir(), 'p') + '/../escape'), false)
  assert.equal(isSafePathArg(join(tmpdir(), 'p') + '\nsh -c evil'), false)
})
