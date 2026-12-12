/**
 * 素材台账回归：工程里的每个素材都要说得出「从哪来」。
 *
 * 起因是一次真实事故（2026-11-11）：36 张图是手工复制进工程的，没有任何来源记录，
 * 事后要换掉其中几张，只能拿 24x24 灰度特征去 779 张原片里逐张比对——本该查一下就知道的事，
 * 花了半小时写匹配脚本。台账要保证三件事：
 *   1. 经 import_media 进来的，origin 与 sha1 当场落账；
 *   2. 手拖进来 / ffmpeg 切出来的，补登时至少留下指纹；
 *   3. 源文件被移走之后，还能靠指纹把它找回来。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectService } from '../src/main/project/store.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

/** 1x1 JPEG 的字节不够用（ffprobe 会挑刺），这里只关心台账，探测器报错也不影响断言 */
const FAKE_JPG = Buffer.from('fake-jpeg-bytes-for-ledger-test')

interface Ctx {
  root: string
  dir: string
  projects: ProjectService
  cleanup: () => void
}

function setup(): Ctx {
  const root = mkdtempSync(join(tmpdir(), 'takeone-ledger-'))
  const settings = new SettingsStore(root)
  const projectsDir = join(root, 'Projects')
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, root)
  const meta = projects.create('台账测试', 'explainer')
  return {
    root,
    dir: join(projectsDir, meta.name),
    projects,
    cleanup: () => rmSync(root, { recursive: true, force: true })
  }
}

function readMeta(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, PROJECT_FILE_NAME), 'utf8')) as Record<string, unknown>
}

test('导入即落账：origin 是源绝对路径，sha1 与源文件一致', () => {
  const c = setup()
  try {
    const srcDir = join(c.root, '原片')
    mkdirSync(srcDir, { recursive: true })
    const src = join(srcDir, 'PANA2770.jpg')
    writeFileSync(src, FAKE_JPG)

    const rec = c.projects.importMediaAt(c.dir, src)
    const meta = readMeta(c.dir) as {
      assets?: { file: string; origin: string; sha1: string; bytes: number }[]
    }
    assert.ok(Array.isArray(meta.assets), '目录里要有 assets 台账')
    const entry = meta.assets?.find((a) => a.file === rec.file)
    assert.ok(entry, '导入的文件必须在台账里')
    assert.equal(entry?.origin, src)
    assert.equal(entry?.bytes, FAKE_JPG.length)
    assert.equal(entry?.sha1, c.projects.listAssetsAt(c.dir)[0]?.sha1, '台账与查询口径必须一致')
  } finally {
    c.cleanup()
  }
})

test('重名导入生成新文件、各记一条；同名覆盖保留人写过的 note', () => {
  const c = setup()
  try {
    const srcDir = join(c.root, '原片')
    mkdirSync(srcDir, { recursive: true })
    const src = join(srcDir, 'cover.jpg')
    writeFileSync(src, FAKE_JPG)

    const first = c.projects.importMediaAt(c.dir, src)
    const second = c.projects.importMediaAt(c.dir, src)
    assert.notEqual(first.file, second.file, '不覆盖时要去重重命名')
    assert.equal(c.projects.listAssetsAt(c.dir).length, 2, '两个副本各一条')

    c.projects.annotateAssetAt(c.dir, first.file, { note: '钩子首帧' })
    writeFileSync(src, Buffer.from('new-bytes'))
    c.projects.importMediaAt(c.dir, src, { overwrite: true })

    const after = c.projects.listAssetsAt(c.dir).find((a) => a.file === first.file)
    assert.equal(after?.note, '钩子首帧', '覆盖同名素材不该把备注抹掉')
    assert.equal(after?.bytes, 'new-bytes'.length, '尺寸要跟着新内容走')
  } finally {
    c.cleanup()
  }
})

test('补登：手工放进 media/ 的文件没有 origin，但指纹照留', () => {
  const c = setup()
  try {
    mkdirSync(join(c.dir, 'media'), { recursive: true })
    writeFileSync(join(c.dir, 'media', '手工拖进来的.jpg'), FAKE_JPG)

    assert.equal(c.projects.listAssetsAt(c.dir).length, 0, '补登前台账是空的')
    const r = c.projects.reconcileAssetsAt(c.dir)
    assert.equal(r.added, 1)

    const entry = c.projects.listAssetsAt(c.dir)[0]
    assert.equal(entry?.origin, null, '手工文件没有来源，宁可为空也不假装知道')
    assert.ok(entry?.sha1 && entry.sha1.length >= 8, '指纹必须有，否则反查无从谈起')

    assert.equal(c.projects.reconcileAssetsAt(c.dir).added, 0, '补登要幂等')
  } finally {
    c.cleanup()
  }
})

test('源文件被移走后按指纹找回，且不认体积相同内容不同的文件', () => {
  const c = setup()
  try {
    const oldDir = join(c.root, '旧位置')
    mkdirSync(oldDir, { recursive: true })
    const src = join(oldDir, 'PANA2681.MP4')
    writeFileSync(src, FAKE_JPG)
    const rec = c.projects.importMediaAt(c.dir, src)

    // 真身被挪到新目录并改了名；同目录再放一个同名、同体积、内容不同的诱饵
    const newDir = join(c.root, '新位置', '2023', '漫展')
    mkdirSync(newDir, { recursive: true })
    const relocated = join(newDir, 'PANA2681-改名了.MP4')
    writeFileSync(relocated, FAKE_JPG)
    writeFileSync(
      join(newDir, 'PANA2681.MP4'),
      Buffer.from('different-bytes!!'.padEnd(FAKE_JPG.length))
    )
    rmSync(src)

    const miss = c.projects.locateOriginAt(c.dir, rec.file)
    assert.equal(miss.origin, null, '旧位置没了就该如实说找不到')

    const hit = c.projects.locateOriginAt(c.dir, rec.file, [join(c.root, '新位置')])
    assert.ok(hit.origin, '按指纹要在新位置附近找到')
    assert.equal(hit.origin, relocated, '体积相同不算数，必须内容一致（改名也认得出来）')
    assert.equal(readFileSync(hit.origin ?? '', 'utf8'), FAKE_JPG.toString())
  } finally {
    c.cleanup()
  }
})

test('旧工程没有 assets 字段也能读，不因缺少账就报错', () => {
  const c = setup()
  try {
    const file = join(c.dir, PROJECT_FILE_NAME)
    const meta = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    delete meta.assets
    writeFileSync(file, JSON.stringify(meta, null, 2))

    assert.deepEqual(c.projects.listAssetsAt(c.dir), [], '缺字段按空账处理')
    mkdirSync(join(c.dir, 'media'), { recursive: true })
    writeFileSync(join(c.dir, 'media', 'a.jpg'), FAKE_JPG)
    assert.equal(c.projects.reconcileAssetsAt(c.dir).added, 1, '老工程补登后就有账了')
    assert.ok(existsSync(join(c.dir, 'media', 'a.jpg')))
  } finally {
    c.cleanup()
  }
})
