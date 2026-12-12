/**
 * 分段写与断口闸（P4，2026-11-15）。
 *
 * 背景：一份 30KB 的画面源码单条消息写不完，撞上输出上限时 pi 会把整批工具调用判死；
 * 而 `write_studio_file` 过去只有「整份覆盖」，模型没法「先写骨架再补」，续写只能原样重发又截断。
 * 这里钉三件事：
 *   1. first / next / last 只把内容攒在内存里，**盘上的文件在中途一个字都不动**（预览与出片不会看到半成品）；
 *   2. 只有最后一段过闸落盘、记一条账，半途而废不留在账本上；
 *   3. 落盘前的断口检查认得出「HTML 缺 </html>」「JS 括号没收口」，且不误伤正则、模板与注释里的括号。
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  sourceBreakage,
  truncationProblem,
  writeStudioFile,
  type StudioFence
} from '../src/main/skills/studio-files.ts'
import { SettingsStore } from '../src/main/settings.ts'
import { ProjectService } from '../src/main/project/store.ts'
import { StudioService } from '../src/main/skills/project.ts'
import { PROJECT_FILE_NAME } from '../src/shared/project-schema.ts'

const PICTURE = ['index.html', 'timeline.js', 'motion.js', 'cover.html', 'cover.js']
const AUDIO = ['score.mjs', 'score.tone.js', 'audio/narration.json']
const RULES = {
  maxBytes: 245760,
  readDefaultLines: 400,
  domains: { picture: PICTURE, audio: AUDIO, docs: [] },
  deniedNames: ['build.sh', 'package.json', 'preview.js'],
  deniedDirs: ['out', 'qa', '.showreel-cache', 'node_modules'],
  writableNames: [...PICTURE, ...AUDIO],
  readOnlyNames: []
}
const EDITOR: StudioFence = { allow: PICTURE, readAllow: [...PICTURE, ...AUDIO], rules: RULES }

const HTML_HEAD = '<html><head><meta charset="utf-8"><title>片</title></head><body>\n'
const HTML_MID = '  <div id="stage"></div>\n  <script type="module">window.READY = true;</script>\n'
const HTML_TAIL = '</body>\n</html>\n'
const HTML_FULL = `${HTML_HEAD}${HTML_MID}${HTML_TAIL}`

let base = ''
let studioDir = ''

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'takeone-chunk-'))
  studioDir = join(base, 'studio')
  mkdirSync(studioDir, { recursive: true })
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

/** 一个真工程 + 已 scaffold 的技能工程目录（编排层的分段状态挂在 StudioService 上） */
function serve(): { studio: StudioService; dir: string; projects: ProjectService } {
  const userData = join(base, 'userData')
  const projectsDir = join(base, 'projects')
  mkdirSync(userData, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  const settings = new SettingsStore(userData)
  settings.save({ projectsDir })
  const projects = new ProjectService(settings, userData)
  const dir = join(projectsDir, projects.create('分段写', 'explainer').name)
  const metaFile = join(dir, PROJECT_FILE_NAME)
  const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as { studio?: unknown }
  meta.studio = { engine: 'motion-showreel', dir: 'studio' }
  writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8')
  mkdirSync(join(dir, 'studio'), { recursive: true })
  const studio = new StudioService(projects, () => join(base, 'skill'))
  return { studio, dir, projects }
}

// ===== 1. 断口检查：认得断，也不误伤 =====

test('断口检查：HTML 有 <html 却没有 </html> 就是没写完', () => {
  assert.equal(sourceBreakage('index.html', HTML_FULL), null)
  const b = sourceBreakage('index.html', `${HTML_HEAD}${HTML_MID}`)
  assert.ok(b)
  assert.match(b.what, /<\/html>/)
  // 片段（没有 <html> 的局部 HTML）不算断：那是合法的改写目标，不是整页
  assert.equal(sourceBreakage('cover.html', '<div class="cover">标题</div>'), null)
  assert.match(truncationProblem('index.html', HTML_HEAD) ?? '', /part:'first'|分段/)
})

test('断口检查：JS 括号 / 字符串 / 块注释没收口都能认出来', () => {
  assert.ok(sourceBreakage('motion.js', 'export function draw(t) {\n  return t\n'))
  assert.ok(sourceBreakage('motion.js', "const a = ['x', 'y'\n"))
  assert.ok(sourceBreakage('motion.js', 'const s = "没写完\n'))
  assert.ok(sourceBreakage('motion.js', 'const s = `没写完\n'))
  assert.ok(sourceBreakage('motion.js', '/* 注释没收口\nconst a = 1\n'))
  assert.equal(sourceBreakage('motion.js', 'export const A = [1, 2, 3]\n'), null)
})

test('断口检查不误伤：正则、模板插值、注释与字符串里的括号都不算数', () => {
  const ok = [
    'const re = /[{([]/g\nconst a = 1\n',
    'const t = `a ${b({ x: 1 }).x} c`\n',
    'const s = "}({"\nconst a = 1\n',
    '// 剩下的一堆 ( [ {\nconst a = 1\n',
    '/* ( [ { */ const a = 1\n',
    'const half = total / 2\nconst third = half / 3\n',
    'const t = `多行 ${items.map((i) => `(${i})`).join("")} 尾巴`\n'
  ]
  for (const text of ok) assert.equal(sourceBreakage('motion.js', text), null, text)
})

test('断口在围栏落盘前就拦：盘上不留半份源码', () => {
  assert.throws(
    () => writeStudioFile(studioDir, 'index.html', `${HTML_HEAD}<div>`, EDITOR),
    (e: Error) => /只写了一半/.test(e.message) && /分段/.test(e.message)
  )
  assert.equal(existsSync(join(studioDir, 'index.html')), false)
  assert.throws(
    () => writeStudioFile(studioDir, 'motion.js', 'export function draw(t) {\n', EDITOR),
    (e: Error) => /没等到配对的/.test(e.message)
  )
  assert.equal(existsSync(join(studioDir, 'motion.js')), false)
})

// ===== 2. 分段写：内存里攒，最后一段才落盘 =====

test('first / next 不碰盘，last 才落盘且内容逐字拼对', () => {
  const { studio, dir } = serve()
  const abs = join(dir, 'studio', 'index.html')
  const first = studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_HEAD,
    fence: EDITOR,
    part: 'first'
  })
  assert.equal(first.committed, false)
  assert.equal(first.parts, 1)
  assert.equal(first.bytes, 0, '没落盘就不该报落盘字节')
  assert.equal(first.stagedBytes, Buffer.byteLength(HTML_HEAD, 'utf8'))
  assert.equal(first.tail, HTML_HEAD, '短内容 tail 就是全文')
  assert.equal(existsSync(abs), false, '第一段不许在盘上造半份文件')

  const next = studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_MID,
    fence: EDITOR,
    part: 'next'
  })
  assert.equal(next.committed, false)
  assert.equal(next.parts, 2)
  assert.equal(next.stagedBytes, Buffer.byteLength(`${HTML_HEAD}${HTML_MID}`, 'utf8'))
  assert.equal(existsSync(abs), false)

  const last = studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_TAIL,
    fence: EDITOR,
    part: 'last'
  })
  assert.equal(last.committed, true)
  assert.equal(last.parts, 3)
  assert.equal(last.previousBytes, null, '落盘这一刻才算新建')
  assert.equal(last.bytes, Buffer.byteLength(HTML_FULL, 'utf8'))
  assert.equal(readFileSync(abs, 'utf8'), HTML_FULL)
})

test('中途不记账：账本上只有真落盘的那一次', () => {
  const { studio, dir, projects } = serve()
  studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_HEAD,
    fence: EDITOR,
    part: 'first'
  })
  studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_MID,
    fence: EDITOR,
    part: 'next'
  })
  const stagedOnly = projects
    .readJournalAt(dir)
    .entries.filter((e) => e.target === 'studio index.html')
  assert.equal(stagedOnly.length, 0, '半成品不该进账本——账本是「盘上变了什么」的记录')

  studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_TAIL,
    fence: EDITOR,
    part: 'last'
  })
  const after = projects.readJournalAt(dir).entries.filter((e) => e.target === 'studio index.html')
  assert.equal(after.length, 1)
  assert.match(after[0].new, new RegExp(`${Buffer.byteLength(HTML_FULL, 'utf8')}B`))
})

test('last 收尾没过断口闸就不落盘，并丢掉这条暂存线（别让它一直挂着）', () => {
  const { studio, dir } = serve()
  const abs = join(dir, 'studio', 'motion.js')
  writeFileSync(abs, 'export const OLD = 1\n', 'utf8')
  studio.writeStudioSourceAt(dir, {
    file: 'motion.js',
    text: 'export function draw(t) {\n',
    fence: EDITOR,
    part: 'first'
  })
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'motion.js',
        text: '  return t\n',
        fence: EDITOR,
        part: 'last'
      }),
    (e: Error) => /只写了一半/.test(e.message)
  )
  assert.equal(readFileSync(abs, 'utf8'), 'export const OLD = 1\n', '拒写时盘上必须还是原来那份')
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'motion.js',
        text: '  return t\n',
        fence: EDITOR,
        part: 'next'
      }),
    (e: Error) => e.message.includes('还没有开始分段写'),
    '拒写要把这条暂存线一起丢掉，别让它挂在那儿等下一次误续'
  )
})

test('last 可以只落盘不追加（一次 first 就写全的情况），整份覆盖给空串则拒', () => {
  const { studio, dir } = serve()
  const w = studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_FULL,
    fence: EDITOR,
    part: 'first'
  })
  assert.equal(w.committed, false)
  const done = studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: '',
    fence: EDITOR,
    part: 'last'
  })
  assert.equal(done.committed, true)
  assert.equal(readFileSync(join(dir, 'studio', 'index.html'), 'utf8'), HTML_FULL)

  assert.throws(
    () => studio.writeStudioSourceAt(dir, { file: 'index.html', text: '', fence: EDITOR }),
    (e: Error) => e.message.includes('整份覆盖不能给空内容'),
    '空串 + 整份覆盖等于把文件抹成 0 字节，这条必须拒'
  )
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'index.html',
        text: '',
        fence: EDITOR,
        part: 'first'
      }),
    (e: Error) => e.message.includes('空串不算一段')
  )
})

test('没有 first 就 next / last：点名要先开一条暂存线', () => {
  const { studio, dir } = serve()
  for (const part of ['next', 'last'] as const) {
    assert.throws(
      () =>
        studio.writeStudioSourceAt(dir, {
          file: 'index.html',
          text: HTML_TAIL,
          fence: EDITOR,
          part
        }),
      (e: Error) => e.message.includes("part:'first'") && e.message.includes('还没有开始分段写')
    )
  }
})

test('整份覆盖会作废正在进行的暂存线：一次写完不该被半截旧稿污染', () => {
  const { studio, dir } = serve()
  studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_HEAD,
    fence: EDITOR,
    part: 'first'
  })
  const w = studio.writeStudioSourceAt(dir, { file: 'index.html', text: HTML_FULL, fence: EDITOR })
  assert.equal(w.committed, true)
  assert.equal(w.parts, 1)
  assert.equal(readFileSync(join(dir, 'studio', 'index.html'), 'utf8'), HTML_FULL)
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'index.html',
        text: HTML_TAIL,
        fence: EDITOR,
        part: 'next'
      }),
    (e: Error) => e.message.includes('还没有开始分段写')
  )
})

test('越域在**第一段**就拒：不用等最后一段才说白写了', () => {
  const { studio, dir } = serve()
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'score.mjs',
        text: 'export default 1\n',
        fence: EDITOR,
        part: 'first'
      }),
    (e: Error) => e.message.includes('不在你这个角色的写域里')
  )
})

test('暂存攒过上限就整条丢掉：留着它，后面每一段都只会撞同一面墙', () => {
  const { studio, dir } = serve()
  const tight: StudioFence = { ...EDITOR, rules: { ...RULES, maxBytes: 120 } }
  studio.writeStudioSourceAt(dir, {
    file: 'index.html',
    text: HTML_HEAD,
    fence: tight,
    part: 'first'
  })
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'index.html',
        text: HTML_MID,
        fence: tight,
        part: 'next'
      }),
    (e: Error) => /上限/.test(e.message)
  )
  assert.throws(
    () =>
      studio.writeStudioSourceAt(dir, {
        file: 'index.html',
        text: HTML_TAIL,
        fence: tight,
        part: 'last'
      }),
    (e: Error) => e.message.includes('还没有开始分段写')
  )
})

// ===== 3. 接线：三个入口都要真把 part 递下去（闸写在文档里不算数） =====

test('接线：内部工具 / HTTP 面 / MCP 都把 part 递给编排层，提示词也点名分段写', () => {
  const root = join(import.meta.dirname, '..')
  const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')
  const needles: [string, string][] = [
    ['src/main/agent/tools.ts', 'part: a.data.part'],
    ['src/main/skills/build-routes.ts', 'part: body.part'],
    ['mcp/index.ts', 'part ? { file, text, part }']
  ]
  for (const [rel, needle] of needles)
    assert.ok(read(rel).includes(needle), `${rel} 没有把 part 递下去：${needle}`)
  const service = read('src/main/agent/service.ts')
  assert.ok(service.includes('part:first'), '系统提示要给分段写的写法')
  assert.ok(
    service.includes("part:'first'") || service.includes("part:\\'first\\'"),
    '截断续写的提示要指向分段写，而不是「先写骨架、剩下的后面补」（整份覆盖没得补）'
  )
})
