/**
 * 技能工程源码读写围栏（P6-1）。
 *
 * 这一层是「内部 AI 能不能自己出片」的咽喉，也是 PLAN §250 那条红线最容易被误读的地方，
 * 所以断言分两组：一组钉纪律（名单制、产物目录不是源码、章工程必须先存在、写域互斥），
 * 一组钉**纯度**——围栏只搬文本，不许长出解析画面代码的能力。
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  audioRefPrefixFor,
  mediaRefProblem,
  readStudioFile,
  refPrefixFor,
  resolveStudioSource,
  rootRefPrefixFor,
  writeStudioFile,
  type StudioFence
} from '../src/main/skills/studio-files.ts'
import { parseAgentRules } from '../src/shared/agent-rules.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

/** 画面域 / 音频域 / 只读的技法库：与 config/agent-rules.yaml 同形，但这里喂的是围栏本身（不依赖装载） */
const PICTURE = ['index.html', 'timeline.js', 'motion.js', 'cover.html', 'cover.js']
const AUDIO = ['score.mjs', 'score.tone.js', 'audio/narration.json']
const RULES = {
  maxBytes: 245760,
  readDefaultLines: 400,
  domains: { picture: PICTURE, audio: AUDIO, docs: [] },
  deniedNames: ['build.sh', 'package.json', 'preview.js'],
  deniedDirs: ['out', 'qa', '.showreel-cache', 'node_modules'],
  writableNames: [...PICTURE, ...AUDIO],
  readOnlyNames: ['kit.js']
}
/** 读域 = 三域并集 + 只读名单；写域互斥只作用在写 */
const READABLE = [...PICTURE, ...AUDIO, 'kit.js']
const EDITOR: StudioFence = { allow: PICTURE, readAllow: READABLE, rules: RULES }
const MIXER: StudioFence = { allow: AUDIO, readAllow: READABLE, rules: RULES }

let base = ''
let studioDir = ''

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'takeone-studiofence-'))
  studioDir = join(base, 'studio')
  mkdirSync(studioDir, { recursive: true })
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

// ===== 1. 引用前缀：两套口径别混 =====

test('产物在技能工程里的相对前缀按文件位置算：主链两层，长片章多两层', () => {
  assert.equal(refPrefixFor(studioDir, 'score.mjs', 'audio'), '../audio/')
  assert.equal(refPrefixFor(studioDir, 'index.html', 'media'), '../media/')
  assert.equal(audioRefPrefixFor(studioDir, 'score.mjs'), '../audio/')
  const chapter = join(studioDir, 'long', 'chapters', 'ch1', 'score.mjs')
  assert.equal(
    refPrefixFor(studioDir, chapter.slice(studioDir.length + 1), 'audio'),
    '../../../../audio/',
    '章在 studio/long/chapters/<id>/ 下：到工程根的层数是四，不是三'
  )
  assert.equal(rootRefPrefixFor('audio'), '../audio/')
})

test('@media/ 出现在要落盘的文本里就点名，并把两个候选前缀都给出（不替它猜）', () => {
  const p = mediaRefProblem('S.load("@media/bgm.wav")', studioDir, join(studioDir, 'score.mjs'))
  assert.ok(p && p.includes('@media/bgm.wav'))
  assert.match(p ?? '', /那是应用侧的素材名/)
  assert.match(p ?? '', /(\.\.\/)+audio\/bgm\.wav/)
  assert.match(p ?? '', /(\.\.\/)+media\/bgm\.wav/)
  assert.equal(
    mediaRefProblem('S.load("../audio/bgm.wav")', studioDir, join(studioDir, 'score.mjs')),
    null
  )
})

// ===== 2. 名单制：越界不靠路径字符串判断 =====

test('名单外的名字一律拒，拒的时候把两份可用名单说回去', () => {
  for (const bad of ['kick.js', '../index.html', 'Z:/x/index.html', 'C:/Windows/x.js']) {
    assert.throws(
      () => resolveStudioSource(studioDir, bad, EDITOR, 'read'),
      (e: Error) => e.message.includes('可读名单'),
      `${bad} 本该被拒`
    )
  }
  assert.throws(
    () => resolveStudioSource(studioDir, '   ', EDITOR, 'write'),
    (e: Error) => e.message.includes('不能是空字符串')
  )
  assert.equal(
    resolveStudioSource(studioDir, './timeline.js', EDITOR, 'write'),
    join(studioDir, 'timeline.js')
  )
})

test('写域互斥（P6 的域切分不是话术）：剪辑写不了 score.mjs、混音写不了 timeline.js，但都读得到', () => {
  assert.throws(
    () => resolveStudioSource(studioDir, 'score.mjs', EDITOR, 'write'),
    (e: Error) =>
      /不在你这个角色的写域里/.test(e.message) &&
      e.message.includes('你能写的：' + PICTURE.join(' / ')),
    '剪辑越到音频域要当场点名'
  )
  assert.throws(
    () => resolveStudioSource(studioDir, 'timeline.js', MIXER, 'write'),
    (e: Error) => /不在你这个角色的写域里/.test(e.message)
  )
  assert.equal(
    resolveStudioSource(studioDir, 'timeline.js', MIXER, 'read'),
    join(studioDir, 'timeline.js')
  )
  assert.equal(
    resolveStudioSource(studioDir, 'score.mjs', EDITOR, 'read'),
    join(studioDir, 'score.mjs')
  )
})

test('保护名单：build.sh 单独讲理由，产物目录说「那不是源码」', () => {
  assert.throws(
    () => resolveStudioSource(studioDir, 'build.sh', EDITOR, 'write'),
    (e: Error) => e.message.includes('保护名单') && e.message.includes('scaffold.sh')
  )
  assert.throws(
    () => resolveStudioSource(studioDir, 'out/final.mp4', EDITOR, 'write'),
    (e: Error) => e.message.includes('保护目录 out/') && e.message.includes('改判卷')
  )
  assert.throws(
    () => resolveStudioSource(studioDir, 'qa/report.json', MIXER, 'read'),
    (e: Error) => e.message.includes('保护目录 qa/')
  )
})

test('技法库 kit.js 只读：谁都读得到、谁也写不了，拒写时把出路一起讲清（不给死锁留口子）', () => {
  writeFileSync(join(studioDir, 'kit.js'), 'export const TAU = 1', 'utf8')
  for (const [role, fence] of [['剪辑', EDITOR], ['混音', MIXER]] as const) {
    assert.equal(
      resolveStudioSource(studioDir, './kit.js', fence, 'read'),
      join(studioDir, 'kit.js'),
      `${role}读得到技法库`
    )
    assert.throws(
      () => resolveStudioSource(studioDir, 'kit.js', fence, 'write'),
      (e: Error) =>
        /不在你这个角色的写域里/.test(e.message) &&
        e.message.includes('技法库') &&
        e.message.includes('在 index.html / timeline.js 里自己写') &&
        e.message.includes('kit.js'),
      `${role}改 kit.js 要当场点名，并说清「它本来就只读、缺的函数自己写」`
    )
  }
})

// ===== 3. 读：行窗、上限、缺件 =====

test('读按行窗给，头部信息带全文行数与续读起点', () => {
  const lines = Array.from({ length: 900 }, (_, i) => `l${i + 1}`)
  writeFileSync(join(studioDir, 'index.html'), lines.join('\n'), 'utf8')
  const first = readStudioFile(studioDir, 'index.html', EDITOR)
  assert.equal(first.fromLine, 1)
  assert.equal(first.toLine, 400)
  assert.equal(first.lines, 900)
  assert.equal(first.truncated, true)
  assert.ok(first.text.startsWith('l1\n'))
  const tail = readStudioFile(studioDir, 'index.html', EDITOR, { fromLine: 850, maxLines: 100 })
  assert.deepEqual([tail.fromLine, tail.toLine, tail.truncated], [850, 900, false])
  assert.equal(tail.text.split('\n').length, 51)
  const past = readStudioFile(studioDir, 'index.html', EDITOR, { fromLine: 9999 })
  assert.deepEqual(
    [past.fromLine, past.toLine, past.text, past.truncated],
    [900, 900, 'l900', false]
  )
})

test('文件还不存在 / 超上限都点名：不静默给空文本，也不给半截', () => {
  assert.throws(
    () => readStudioFile(studioDir, 'timeline.js', EDITOR),
    (e: Error) =>
      e.message.includes('还不在这个技能工程里') && e.message.includes('write_studio_file')
  )
  // 没 scaffold 与「scaffold 了但 starter 没带这份文件」是两回事：混音师被旧文案误导过
  const missingStudio = join(base, 'not-scaffolded')
  assert.throws(
    () => readStudioFile(missingStudio, 'timeline.js', EDITOR),
    (e: Error) =>
      e.message.includes('技能工程目录还不存在') && e.message.includes('scaffold_project')
  )
  writeFileSync(join(studioDir, 'timeline.js'), 'x'.repeat(5000), 'utf8')
  const tight: StudioFence = { ...EDITOR, rules: { ...RULES, maxBytes: 4096 } }
  assert.throws(
    () => readStudioFile(studioDir, 'timeline.js', tight),
    (e: Error) => e.message.includes('上限') && e.message.includes('agent-rules.yaml')
  )
  assert.throws(
    () => writeStudioFile(studioDir, 'timeline.js', 'y'.repeat(5000), tight),
    (e: Error) => /要写 5KB/.test(e.message)
  )
})

// ===== 4. 写：整份覆盖、原子形、章工程必须先存在 =====

test('写是整份覆盖：新建报 previousBytes=null，覆盖报改前字节数，落盘内容逐字相等', () => {
  const text = 'export const DUR = 20\n'
  const w1 = writeStudioFile(studioDir, 'timeline.js', text, EDITOR)
  assert.deepEqual(
    { file: w1.file, bytes: w1.bytes, lines: w1.lines, previousBytes: w1.previousBytes },
    { file: 'timeline.js', bytes: text.length, lines: 2, previousBytes: null }
  )
  assert.equal(readFileSync(join(studioDir, 'timeline.js'), 'utf8'), text)
  const w2 = writeStudioFile(studioDir, 'timeline.js', `${text}export const FPS = 30\n`, EDITOR)
  assert.equal(w2.previousBytes, text.length)
  assert.ok(!existsSync(join(studioDir, 'timeline.js.takeone-tmp')), '临时文件要 rename 走')
})

test('@media/ 引用拦在落盘前：盘上不会留下技能侧认不出的路径', () => {
  assert.throws(
    () => writeStudioFile(studioDir, 'score.mjs', 'S.load("@media/a.wav")', MIXER),
    (e: Error) => e.message.includes('应用侧的素材名')
  )
  assert.equal(existsSync(join(studioDir, 'score.mjs')), false)
})

test('score.mjs 入口形状：默认导出照收，buildScore 这种具名入口落盘前就被点名', () => {
  assert.throws(
    () =>
      writeStudioFile(studioDir, 'score.mjs', 'export function buildScore(S) { return S }', MIXER),
    (e: Error) =>
      e.message.includes('export default function score(S)') && e.message.includes('buildScore')
  )
  assert.equal(existsSync(join(studioDir, 'score.mjs')), false, '入口不对就不该留半成品')
  const w = writeStudioFile(
    studioDir,
    'score.mjs',
    'export default function score(S) { S.bus("mix", { gain: 1 }).add(S.load("../audio/bgm.wav"), 0) }',
    MIXER
  )
  assert.equal(w.file, 'score.mjs')
})

test('章源码同一条围栏：id 要合法、章工程必须先存在、写进去的才是章目录', () => {
  assert.throws(
    () => writeStudioFile(studioDir, 'long/chapters/../index.html', 'x', EDITOR),
    (e: Error) => e.message.includes('章节 id 不合法')
  )
  assert.throws(
    () => writeStudioFile(studioDir, 'long/chapters/ch1', 'x', EDITOR),
    (e: Error) => /<章节 id>\/<文件名>/.test(e.message)
  )
  assert.throws(
    () => writeStudioFile(studioDir, 'long/chapters/ch2/timeline.js', 'x', EDITOR),
    (e: Error) => e.message.includes('这一章还没有技能工程') && !existsSync(join(studioDir, 'long'))
  )
  mkdirSync(join(studioDir, 'long', 'chapters', 'ch3'), { recursive: true })
  const w = writeStudioFile(
    studioDir,
    'long/chapters/ch3/timeline.js',
    'export const DUR = 8',
    EDITOR
  )
  assert.equal(w.file, 'long/chapters/ch3/timeline.js')
  assert.ok(existsSync(join(studioDir, 'long', 'chapters', 'ch3', 'timeline.js')))
  assert.ok(
    readStudioFile(studioDir, 'long/chapters/ch3/timeline.js', EDITOR).text.includes('DUR = 8')
  )
})

test('技能工程根不在 = 点名先 scaffold，不在别处造文件', () => {
  rmSync(studioDir, { recursive: true, force: true })
  assert.throws(
    () => writeStudioFile(studioDir, 'timeline.js', 'x', EDITOR),
    (e: Error) => e.message.includes('技能工程目录还不存在')
  )
})

// ===== 5. 服务层：账本留痕、project.json 不动 =====

test('writeStudioSourceAt 记一条 studio 账（署名按来源），读写都不碰 project.json', () => {
  const userData = join(base, 'userData')
  const projectsDir = join(base, 'projects')
  mkdirSync(userData, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('围栏账本', 'explainer').name)
  const studio = new StudioService(projects, () => join(base, 'skill'))
  const metaFile = join(dir, PROJECT_FILE_NAME)
  const before = readFileSync(metaFile, 'utf8')
  assert.throws(
    () => studio.readStudioSourceAt(dir, 'timeline.js', EDITOR),
    (e: Error) => e.message.includes('先 scaffold_project'),
    '没有 studio 字段就要点名，不猜目录'
  )
  const meta = JSON.parse(before) as { studio?: unknown }
  meta.studio = { engine: 'motion-showreel', dir: 'studio' }
  const seeded = JSON.stringify(meta, null, 2)
  mkdirSync(join(dir, 'studio'), { recursive: true })
  writeFileSync(metaFile, seeded, 'utf8')
  // 走编排层的写现在还要过时间轴形状闸（2026-11-15），所以这里给一份能解析的最小 timeline
  const tlText = [
    'export const DUR = 20;',
    'export const SHOTS = [{ id: "a", t0: 0, t1: 20 }];'
  ].join('\n')
  const w = studio.writeStudioSourceAt(dir, {
    file: 'timeline.js',
    text: tlText,
    fence: EDITOR,
    source: 'agent'
  })
  assert.equal(w.bytes, tlText.length)
  const entries = projects.readJournalAt(dir).entries
  const hit = entries.find((e) => e.target === 'studio timeline.js')
  assert.ok(hit, `账本里没有这条：${entries.map((e) => e.target).join(' / ')}`)
  assert.equal(hit.source, 'agent')
  assert.equal(hit.old, '无（新建）')
  assert.match(hit.new, new RegExp(`${tlText.length}B / 2 行`))
  assert.equal(
    projects.readJournalAt(dir).entries.find((e) => e.target === 'studio index.html'),
    undefined
  )
  studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: '<p>hi</p>',
    fence: EDITOR,
    source: 'ui'
  })
  const ui = projects.readJournalAt(dir).entries.find((e) => e.target === 'studio index.html')
  assert.equal(ui?.source, 'human', '界面动作要署人，agent 动作署 agent')
  assert.equal(
    readFileSync(metaFile, 'utf8'),
    seeded,
    '读写通道不许动 project.json：唯一事实仍是那份元数据'
  )
})

test('老工程补技法库：读 kit.js、落盘引用它的源码都会补；幂等不覆盖、别的目录不补', () => {
  const userData = join(base, 'userData')
  const projectsDir = join(base, 'projects')
  mkdirSync(userData, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, userData)
  // 假技能根：补库只用到 starter 里那一份真文件，别把测试绑到整个技能目录上
  const skillRoot = join(base, 'skill')
  mkdirSync(join(skillRoot, 'assets', 'starter'), { recursive: true })
  const KIT = '// 技法库\nexport const TAU = 6.283\n'
  writeFileSync(join(skillRoot, 'assets', 'starter', 'kit.js'), KIT, 'utf8')
  const studio = new StudioService(projects, () => skillRoot)
  /** 建一个「scaffold 过的老工程」：有 studio 字段与目录，但没有 kit.js */
  const open = (name: string): { dir: string; studioDir: string } => {
    const dir = join(projectsDir, projects.create(name, 'explainer').name)
    const metaFile = join(dir, PROJECT_FILE_NAME)
    const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as { studio?: unknown }
    meta.studio = { engine: 'motion-showreel', dir: 'studio' }
    const studioDir = join(dir, 'studio')
    mkdirSync(studioDir, { recursive: true })
    writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8')
    return { dir, studioDir }
  }
  const kitNotes = (dir: string) =>
    projects.readJournalAt(dir).entries.filter((e) => e.target === 'studio kit scaffold')

  // 1) 读 kit.js：当场补上，读到的就是 starter 那一份；账本留痕（署人：这不是 AI 的落盘）
  const old = open('老工程')
  assert.equal(existsSync(join(old.studioDir, 'kit.js')), false)
  assert.equal(studio.readStudioSourceAt(old.dir, 'kit.js', EDITOR).text, KIT)
  assert.equal(readFileSync(join(old.studioDir, 'kit.js'), 'utf8'), KIT, '原样照搬，不许长出第二份')
  assert.equal(kitNotes(old.dir).length, 1)
  assert.equal(kitNotes(old.dir)[0].source, 'human')

  // 2) 幂等且不覆盖：工程里的 kit.js 比 starter 新（哪怕是被谁动过）
  writeFileSync(join(old.studioDir, 'kit.js'), 'export const TOUCHED = 1', 'utf8')
  assert.equal(studio.readStudioSourceAt(old.dir, './kit.js', EDITOR).text, 'export const TOUCHED = 1')
  assert.equal(kitNotes(old.dir).length, 1, '已存在就不再记账')
  assert.equal(studio.seedKit(old.dir, old.studioDir), false)

  // 3) 落盘一份引用了 kit.js 的画面：新写的源码按风格手册取用技法库，老工程要当场补上
  const fresh = open('新引用')
  studio.writeStudioSourceAt(fresh.dir, {
    file: 'index.html',
    text: '<script type="module">import { halftone } from "./kit.js"</script>',
    fence: EDITOR,
    source: 'agent'
  })
  assert.equal(readFileSync(join(fresh.studioDir, 'kit.js'), 'utf8'), KIT)

  // 4) 没引用它的源码不补：不是每写一份文件都往工程里塞东西
  const plain = open('不引用')
  studio.writeStudioSourceAt(plain.dir, { file: 'index.html', text: '<p>hi</p>', fence: EDITOR })
  assert.equal(existsSync(join(plain.studioDir, 'kit.js')), false)

  // 5) 章工程：目录已存在才补；没 scaffold 的章不因为一次读就长出来
  const chapter = join(fresh.studioDir, 'long', 'chapters', 'ch1')
  mkdirSync(chapter, { recursive: true })
  assert.equal(studio.readStudioSourceAt(fresh.dir, 'long/chapters/ch1/kit.js', EDITOR).text, KIT)
  assert.ok(existsSync(join(chapter, 'kit.js')))
  assert.throws(
    () => studio.readStudioSourceAt(fresh.dir, 'long/chapters/ch9/kit.js', EDITOR),
    (e: Error) => e.message.includes('这一章还没有技能工程')
  )
  assert.equal(existsSync(join(fresh.studioDir, 'long', 'chapters', 'ch9')), false)

  // 6) 别的目录一律不补：技能工程根与章工程之外，starter 不是万能兜底
  const elsewhere = join(base, 'elsewhere')
  mkdirSync(elsewhere)
  assert.equal(studio.seedKit(fresh.dir, elsewhere), false)
  assert.equal(existsSync(join(elsewhere, 'kit.js')), false)
  const audioDir = join(fresh.studioDir, 'audio')
  mkdirSync(audioDir)
  assert.equal(studio.seedKit(fresh.dir, audioDir), false)
  assert.equal(studio.seedKit(projectsDir, fresh.studioDir), false, '目录不是工程：不猜是谁的')
  const bare = join(projectsDir, projects.create('没骨架', 'explainer').name)
  assert.equal(studio.seedKit(bare, join(bare, 'studio')), false, '没 scaffold 的工程不补')

  // 7) 技能包缺了 starter/kit.js：读照旧失败并说清是哪一种「没有」，不把模型往「新建」上引
  const broken = new StudioService(projects, () => join(base, 'no-such-skill'))
  const orphan = open('补不上')
  assert.throws(
    () => broken.readStudioSourceAt(orphan.dir, 'kit.js', EDITOR),
    (e: Error) =>
      e.message.includes('还不在这个技能工程里') &&
      e.message.includes('assets/starter/ 缺了这份文件') &&
      !e.message.includes('write_studio_file 新建')
  )
})

// ===== 6. 纯度闸：围栏只搬文本，不许长出执行能力 =====

test('studio-files.ts 里没有任何执行原语（PLAN §250 的裁定靠这一条钉住）', () => {
  const src = readFileSync(
    join(import.meta.dirname, '..', 'src', 'main', 'skills', 'studio-files.ts'),
    'utf8'
  )
  // 下面这些字符串是探测器（要被禁的写法），不是本测试要执行的代码
  const banned = [
    'import' + '(',
    'eval' + '(',
    'new ' + 'Function',
    'child_process',
    'spawn',
    'require' + '('
  ]
  for (const b of banned)
    assert.ok(!src.includes(b), `围栏里出现了 ${b}：读源码不等于解析或执行画面代码`)
  assert.ok(statSync(join(import.meta.dirname, '..', 'config', 'agent-rules.yaml')).isFile())
})

test('仓库那份规则表展开成的名单与围栏测试用的形状一致（策略外置后仍要能对上）', () => {
  const parsed = parseAgentRules(
    readFileSync(join(import.meta.dirname, '..', 'config', 'agent-rules.yaml'), 'utf8')
  )
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.error)
  assert.deepEqual(parsed.rules.studio.domains.picture, PICTURE)
  assert.deepEqual(parsed.rules.studio.domains.audio, AUDIO)
  assert.deepEqual(parsed.rules.studio.readOnlyNames, ['kit.js'], '技法库只读：读得到、写不了')
  for (const n of ['build.sh', 'package.json', 'preview.js'])
    assert.ok(parsed.rules.studio.deniedNames.includes(n))
})
