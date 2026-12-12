/**
 * 首页工程卡缩略图的选择顺序：成片抽帧 -> 登记海报 -> qa 拼图 -> 最新预览小样抽帧。
 *
 * 最后一层是本轮补的：没出过片、但彩排过好几次的工程，以前在首页是一块空图，
 * 看着像工程没建成功。小样不是交付物，但它是真实画面，够当卡面。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newestPreviewClips, projectThumbFile } from '../src/main/project/routes.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { SettingsStore } from '../src/main/settings.ts'

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'takeone-thumb-'))
}

/** 假工程：只需要 studio/ 下的骨架，路由只看文件在不在 */
function makeProject(root: string): string {
  const dir = join(root, '工程')
  for (const sub of ['studio/out', 'studio/qa', 'studio/preview']) {
    mkdirSync(join(dir, sub), { recursive: true })
  }
  writeFileSync(
    join(dir, 'project.json'),
    JSON.stringify({ version: 2, name: '工程', format: 'vlog', size: '1920x1080' })
  )
  return dir
}

/** 一个永远不会被调用的 ffmpeg 路径：让抽帧那一层稳定失败，只验「文件在不在」的几层 */
const NO_FFMPEG = join(tmpdir(), 'takeone-no-such-ffmpeg-binary')

test('一步都没渲过的工程回 null：前端给占位，不编图', () => {
  const root = temp()
  try {
    assert.equal(projectThumbFile(makeProject(root), NO_FFMPEG), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('qa 拼图在时直接用它，不必等成片', () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    const sheet = join(dir, 'studio', 'qa', 'final-sheet.png')
    writeFileSync(sheet, 'png')
    assert.equal(projectThumbFile(dir, NO_FFMPEG), sheet)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('登记海报优先于 qa 拼图，但出不了工程目录的路径一律不认', () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    writeFileSync(join(dir, 'studio', 'qa', 'final-sheet.png'), 'png')
    writeFileSync(join(dir, 'poster.png'), 'png')

    writeFileSync(
      join(dir, 'project.json'),
      JSON.stringify({
        version: 2,
        name: '工程',
        format: 'vlog',
        size: '1920x1080',
        deliverable: { poster: 'poster.png' }
      })
    )
    assert.equal(projectThumbFile(dir, NO_FFMPEG), join(dir, 'poster.png'))

    writeFileSync(
      join(dir, 'project.json'),
      JSON.stringify({
        version: 2,
        name: '工程',
        format: 'vlog',
        size: '1920x1080',
        deliverable: { poster: '../../etc/passwd' }
      })
    )
    assert.equal(projectThumbFile(dir, NO_FFMPEG), join(dir, 'studio', 'qa', 'final-sheet.png'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('生成过封面就用封面当卡面：它比抽一帧更懂「怎么被点进去」', () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    writeFileSync(join(dir, 'studio', 'qa', 'final-sheet.png'), 'png')
    mkdirSync(join(dir, 'studio', 'cover'), { recursive: true })
    const cover = join(dir, 'studio', 'cover', 'cover.png')
    writeFileSync(cover, 'png')
    writeFileSync(
      join(dir, 'project.json'),
      JSON.stringify({
        version: 2,
        name: '工程',
        format: 'vlog',
        size: '1920x1080',
        cover: 'studio/cover/cover.png'
      })
    )
    assert.equal(projectThumbFile(dir, NO_FFMPEG), cover, '封面登记过就必须优先于海报与 qa 拼图')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('封面路径越界或文件不在时不认它：回落到原链路，等于「没有封面」', () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    const sheet = join(dir, 'studio', 'qa', 'final-sheet.png')
    writeFileSync(sheet, 'png')
    const writeCover = (cover: string): void =>
      writeFileSync(
        join(dir, 'project.json'),
        JSON.stringify({
          version: 2,
          name: '工程',
          format: 'vlog',
          size: '1920x1080',
          cover
        })
      )

    writeCover('../../etc/passwd')
    assert.equal(projectThumbFile(dir, NO_FFMPEG), sheet, '出了工程目录的封面路径一律不读')

    writeCover('studio/cover/missing.png')
    assert.equal(projectThumbFile(dir, NO_FFMPEG), sheet, '登记了但文件还没落地时不能给空图')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('小样只认 clip-*.mp4，新到旧，最多取 limit 个', () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    const preview = join(dir, 'studio', 'preview')
    const old = join(preview, 'clip-0.00-2.00.mp4')
    const mid = join(preview, 'clip-10.00-3.00.mp4')
    const fresh = join(preview, 'clip-20.00-1.00.mp4')
    for (const f of [old, mid, fresh]) writeFileSync(f, 'mp4')
    writeFileSync(join(preview, 'notes.txt'), 'not a clip')
    const t0 = new Date(2026, 0, 1).getTime()
    utimesSync(old, new Date(t0), new Date(t0))
    utimesSync(mid, new Date(t0 + 60_000), new Date(t0 + 60_000))
    utimesSync(fresh, new Date(t0 + 120_000), new Date(t0 + 120_000))

    assert.deepEqual(newestPreviewClips(dir), [fresh, mid, old])
    assert.deepEqual(newestPreviewClips(dir, 2), [fresh, mid])
    assert.deepEqual(newestPreviewClips(join(root, '不存在的工程')), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('有小样但抽不出帧时回 null：不拿半截文件糊卡片', () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    writeFileSync(join(dir, 'studio', 'preview', 'clip-0.00-1.00.mp4'), 'mp4')
    assert.equal(projectThumbFile(dir, NO_FFMPEG), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/** 有 ffmpeg 的机器上再验一次真抽帧；没有就跳过，不把环境差异算成失败 */
function hasFfmpeg(): boolean {
  const r = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', windowsHide: true })
  return r.status === 0
}

test('小样真能抽出卡面，且第二次走缓存', { skip: !hasFfmpeg() ? '本机没有 ffmpeg' : false }, () => {
  const root = temp()
  try {
    const dir = makeProject(root)
    const clip = join(dir, 'studio', 'preview', 'clip-0.00-1.00.mp4')
    // 0.6s 的小样：定点 seek 抽空的那种，正好验证 thumbnail 滤镜那条路
    const made = spawnSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x180:rate=24:duration=0.6',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        clip
      ],
      { encoding: 'utf8', windowsHide: true }
    )
    assert.equal(made.status, 0, `生成测试小样失败：${made.stderr}`)

    const jpg = projectThumbFile(dir, 'ffmpeg')
    assert.ok(jpg, '小样在的时候必须抽得出卡面')
    assert.ok(existsSync(jpg))
    assert.ok(statSync(jpg).size > 1024, '卡面不该是一张空图')

    const again = projectThumbFile(dir, 'ffmpeg')
    assert.equal(again, jpg, '同一份小样第二次必须命中缓存')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/**
 * 卡面指纹（/projects/status 的 thumb）：首页 `<img src>` 不变浏览器就不重新取图，
 * 所以「封面换了 / 出片了」必须体现在 URL 上，否则列表停在打开那一刻的画面。
 */
function stampFixture(): { root: string; dir: string; projects: ProjectService; done: () => void } {
  const root = temp()
  const settings = new SettingsStore(root)
  settings.save({ projectsDir: join(root, 'Projects') })
  const projects = new ProjectService(settings, root)
  const meta = projects.create('卡面测试', 'explainer')
  const dir = join(root, 'Projects', meta.name)
  return { root, dir, projects, done: () => rmSync(root, { recursive: true, force: true }) }
}

function thumbOf(projects: ProjectService, dir: string): string | null {
  return projects.status().projects.find((p) => p.dir === dir)?.thumb ?? null
}

test('卡面指纹跟着封面走：没图是 null，出图后有值，再出一次就变', () => {
  const f = stampFixture()
  try {
    assert.equal(thumbOf(f.projects, f.dir), null, '一条能当卡面的文件都没有时不给假版本号')

    mkdirSync(join(f.dir, 'studio', 'cover'), { recursive: true })
    const cover = join(f.dir, 'studio', 'cover', 'cover.png')
    writeFileSync(cover, 'png-1')
    f.projects.setCoverAt(f.dir, 'studio/cover/cover.png')
    const first = thumbOf(f.projects, f.dir)
    assert.ok(first && first !== '0-0-0-0-0', '登记了封面就必须有指纹')

    // 覆盖同一路径（出图就是这么干的）：URL 得换，不然首页永远看旧图
    utimesSync(cover, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
    assert.notEqual(thumbOf(f.projects, f.dir), first, '封面文件变了，指纹必须跟着变')
  } finally {
    f.done()
  }
})

test('不是工程 / 目录没了：指纹一律 null，不给前端塞个假 ?v=', () => {
  const f = stampFixture()
  try {
    f.projects.close()
    f.projects.forget(f.dir)
    rmSync(f.dir, { recursive: true, force: true })
    const entry = f.projects.status().projects.find((p) => p.dir === f.dir)
    assert.equal(entry?.thumb ?? null, null)
  } finally {
    f.done()
  }
})
