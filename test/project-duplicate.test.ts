/**
 * 画幅锁定 / 复制工程回归：换横竖屏只能复制出另一个方向的工程，
 * 旧工程一个字节都不能动，成片产物不带过去，交接包要能自包含地交给新会话。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectService } from '../src/main/project/store.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { PROJECT_FILE_NAME, SIZE_LANDSCAPE, SIZE_PORTRAIT } from '../src/shared/project-schema.ts'
import {
  buildHandoff,
  handoffInstruction,
  sizeLabel,
  type HandoffContext
} from '../src/shared/handoff.ts'

function setup(): { root: string; src: string; projects: ProjectService } {
  const root = mkdtempSync(join(tmpdir(), 'takeone-duplicate-'))
  const settings = new SettingsStore(root)
  const projectsDir = join(root, 'Projects')
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, root)
  const meta = projects.create('源片', 'explainer')
  const src = join(projectsDir, meta.name)
  mkdirSync(join(src, 'studio', 'out'), { recursive: true })
  mkdirSync(join(src, 'studio', 'qa'), { recursive: true })
  mkdirSync(join(src, 'export'), { recursive: true })
  writeFileSync(
    join(src, 'studio', 'timeline.js'),
    'export const BPM = 120\nexport const DUR = 40\nexport const SHOTS = [{ id: "a", t0: 0, t1: 4 }]\n'
  )
  writeFileSync(
    join(src, 'studio', 'index.html'),
    'const { W, H } = stageSize()\nconst U = Math.min(W, H) / 1080\nctx.moveTo(1470, 560)\n'
  )
  writeFileSync(join(src, 'studio', 'out', 'final.mp4'), 'old film')
  writeFileSync(join(src, 'studio', 'qa', 'sheet.png'), 'old qa')
  writeFileSync(join(src, 'export', 'CREDITS.md'), 'credits')
  projects.setStudioAt(src, { engine: 'motion-showreel', dir: 'studio' })
  projects.note('测试账本', 'old', 'new', 'agent')
  return { root, src, projects }
}

test('复制工程：写入目标画幅、带工程事实、不带成片产物，旧工程零写入', () => {
  const { root, src, projects } = setup()
  try {
    const before = readFileSync(join(src, PROJECT_FILE_NAME), 'utf8')
    const result = projects.duplicate({ size: SIZE_PORTRAIT })

    assert.equal(result.ok, true)
    assert.equal(result.size, SIZE_PORTRAIT)
    // 目录名按目标比例命名（冒号在 Windows 非法，写成 9-16），不再是写死的「竖屏」
    assert.match(result.name, /（9-16）$/)
    const meta = JSON.parse(readFileSync(join(result.dir, PROJECT_FILE_NAME), 'utf8')) as Record<
      string,
      unknown
    >
    assert.equal(meta.size, SIZE_PORTRAIT, '新工程必须写显式 size，否则会被片型缺省拉回横屏')
    assert.equal(meta.deliverable, undefined, '成片索引不能继承旧画幅的片子')
    assert.equal(meta.format, 'explainer')
    assert.equal((meta.studio as { dir: string }).dir, 'studio')
    assert.equal(meta.name, result.name)
    assert.equal(readFileSync(join(src, PROJECT_FILE_NAME), 'utf8'), before, '旧工程零写入')

    assert.equal(existsSync(join(result.dir, 'studio', 'timeline.js')), true)
    assert.equal(existsSync(join(result.dir, 'studio', 'index.html')), true)
    assert.equal(
      existsSync(join(result.dir, 'export')),
      false,
      '旧 Remotion 的 export/ 不是工程事实，不能带进新工程'
    )
    assert.equal(existsSync(join(result.dir, 'studio', 'out')), false)
    assert.equal(existsSync(join(result.dir, 'studio', 'qa')), false)

    assert.equal(existsSync(result.handoffPath), true)
    assert.equal(readFileSync(result.handoffPath, 'utf8'), result.handoff, '落盘与返回同一份交接包')
    assert.match(result.handoff, /画幅适配交接包/)
    assert.match(result.handoff, /1080x1920/)
    assert.match(result.handoff, /stageSize/, '交接包要带上写死坐标的源码摘录')
    assert.match(result.handoff, /启镜任务卡/, '复用任务卡原文压工程现状')

    const journal = projects.readJournalAt(result.dir).entries
    assert.equal(journal.length, 1, '旧账本不复制，新工程只有一条复制记录')
    assert.equal(journal[0].source, 'system')
    assert.equal(journal[0].target, '复制工程')
    assert.equal(projects.status().current?.dir, src, '复制不接管 current，切换由 open 负责')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('复制工程：同画幅与非标画幅拒绝，同方向换比例放行，重名加序号', () => {
  const { root, projects } = setup()
  try {
    const outside = join(root, 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, PROJECT_FILE_NAME), '{}')
    assert.throws(
      () => projects.duplicate({ size: SIZE_PORTRAIT, sourceDir: outside }),
      /只能复制工程目录/
    )
    assert.throws(() => projects.duplicate({ size: SIZE_LANDSCAPE }), /与源工程相同/)
    assert.throws(() => projects.duplicate({ size: '1280x720' }), /目标画幅非法/)
    const a = projects.duplicate({ size: SIZE_PORTRAIT })
    const b = projects.duplicate({ size: SIZE_PORTRAIT })
    assert.notEqual(a.dir, b.dir, '绝不覆盖已有工程')
    assert.match(b.name, /\(2\)$/)
    const c = projects.duplicate({ size: SIZE_PORTRAIT, name: '我的竖屏版' })
    assert.equal(c.name, '我的竖屏版')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('复制工程：同为竖屏方向但比例不同（9:16 → 4:5）也算换画幅，不再按二进制方向卡死', () => {
  const { root, projects } = setup()
  try {
    const first = projects.duplicate({ size: SIZE_PORTRAIT })
    projects.open(first.dir)
    const second = projects.duplicate({ size: '1080x1350' })
    assert.equal(second.size, '1080x1350')
    assert.match(second.name, /（4-5）$/)
    const meta = JSON.parse(readFileSync(join(second.dir, PROJECT_FILE_NAME), 'utf8')) as Record<
      string,
      unknown
    >
    assert.equal(meta.size, '1080x1350')
    assert.match(second.handoff, /竖版 4:5/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('交接包：方向标签与适配指令随目标画幅变，且明确要求计划先行', () => {
  assert.match(sizeLabel(SIZE_PORTRAIT), /竖屏/)
  assert.match(sizeLabel(SIZE_LANDSCAPE), /横屏/)
  const ctx: HandoffContext = {
    sourceDir: 'D:/p/src',
    sourceName: '源片',
    destDir: 'D:/p/dest',
    destName: '源片（竖屏）',
    fromSize: SIZE_LANDSCAPE,
    toSize: SIZE_PORTRAIT,
    format: 'explainer',
    style: null,
    studioDir: 'studio',
    media: [],
    audio: [],
    timelineExcerpt: 'export const DUR = 40',
    pictureExcerpt: '1: const U = Math.min(W, H) / 1080',
    journalDigest: ['- agent｜画面：a → b'],
    sessionConclusions: ['- 上一轮定稿是蓝图风'],
    qaNote: '没有已落盘的 qa 产物'
  }
  assert.match(handoffInstruction(ctx), /适配计划/)
  assert.match(handoffInstruction(ctx), /1080x1920/)
  const md = buildHandoff(ctx)
  assert.match(md, /竖屏 9:16（1080x1920）/)
  assert.match(md, /不是裁切/)
  assert.match(md, /旧工程的 AI 会话没有迁移/)
  assert.match(md, /export const DUR = 40/)
  assert.match(md, /上一轮定稿是蓝图风/)
  assert.match(md, /工程现状（任务卡原文）/)
})

test('删除工程：rmSync 半途被打断的残骸（只剩 studio）放行整删，含陌生文件仍拒绝', () => {
  const { root, projects } = setup()
  try {
    const dirOf = (n: string): string => join(root, 'Projects', n)
    const a = projects.create('残骸甲', 'explainer')
    const b = projects.create('残骸乙', 'explainer') // current=乙，甲不再是当前工程
    // 甲：模拟占用法删除到一半——project.json 与三个子目录全没了，只剩 studio
    const dirA = dirOf(a.name)
    rmSync(join(dirA, PROJECT_FILE_NAME))
    for (const sub of ['media', 'audio'])
      rmSync(join(dirA, sub), { recursive: true, force: true })
    mkdirSync(join(dirA, 'studio'), { recursive: true })
    writeFileSync(join(dirA, 'studio', 'timeline.js'), 'export const DUR = 1\n')
    projects.deleteProjectAt(dirA)
    assert.equal(existsSync(dirA), false, '残骸必须能整删，否则 UI 里永远删不掉')
    // 乙：没有 project.json 还带陌生文件 → 仍然拒绝（防手滑删错目录）
    projects.create('垫场', 'explainer') // 把 current 从乙挪开，乙才允许进删除流程
    const dirB = dirOf(b.name)
    rmSync(join(dirB, PROJECT_FILE_NAME))
    writeFileSync(join(dirB, '我的文档.txt'), '不属于工程')
    assert.throws(() => projects.deleteProjectAt(dirB), /工程外条目/)
    assert.equal(existsSync(dirB), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('复制工程：sourceDir 用正斜杠不再被分隔符不一致误拒', () => {
  const { root, src, projects } = setup()
  try {
    const r = projects.duplicate({ size: SIZE_PORTRAIT, sourceDir: src.replace(/\\/g, '/') })
    assert.equal(r.ok, true)
    assert.equal(existsSync(join(r.dir, PROJECT_FILE_NAME)), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('删除工程：目录壳被 CWD 钉住时报部分成功并摘登记，壳留给补删', () => {
  if (process.platform !== 'win32') return // CWD 钉住目录 → rmdir EPERM 只在 Windows 上可靠复现
  const { root, src, projects } = setup()
  const origCwd = process.cwd()
  try {
    // 模拟真机现场：上一轮删除已把 project.json 清掉，只剩目录壳；某进程（预览音频滞留等）
    // 把壳钉成 CWD → rmSync 推进到 rmdir 时 EPERM/EBUSY。此时必须报部分成功并摘登记，
    // 让 UI 列表刷新（工程消失）而不是回滚成失败——壳由 scheduleDelayedCleanup 接手清。
    const metaB = projects.create('被占用乙', 'explainer')
    const dirB = join(root, 'Projects', metaB.name)
    projects.open(src) // create 会切 current；删除目标不能是当前工程，切回源片
    process.chdir(dirB)
    try {
      rmSync(join(dirB, PROJECT_FILE_NAME))
      const r = projects.deleteProjectAt(dirB)
      assert.ok(r.warning, '部分成功必须带 warning')
      assert.match(r.warning, /暂被系统占用/)
      assert.equal(
        projects.status().projects.some((p) => p.dir === dirB),
        false,
        '登记已摘'
      )
      assert.equal(existsSync(dirB), true, '壳还在盘上（补删负责清）')
    } finally {
      process.chdir(origCwd)
    }
  } finally {
    process.chdir(origCwd)
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
