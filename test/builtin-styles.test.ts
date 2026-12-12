/**
 * 内置风格卡门禁（2026-11-05 文本内置；2026-11-07 海报随包内置）：
 * 文本与海报开箱即用、许可署名齐全、两条根严格分离。
 *
 * 这条门禁盯的是三件最容易悄悄漂掉的事：
 * 1. 海报根缺图 —— 99 张（除模板 my-style）必须都在 posters/ 里，打包后才不会白走文字降级；
 * 2. 文本根与海报根重新混成一个 —— 风格目录里除两份文本外什么都不许有；
 * 3. INDEX.md 与实际 slug 脱节 —— AI 会照着索引读不存在的文件。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  builtinStylesRoot,
  categories,
  isBuiltinStylesRoot,
  listStyles,
  readStyleDoc,
  resolvePosterRoot,
  status
} from '../src/main/skills/library.ts'
import { buildAgentTools } from '../src/main/agent/tools.ts'

const ROOT = join(import.meta.dirname, '..')
const BUILTIN = join(ROOT, 'resources', 'lemo-styles')

/** 递归列文件（相对内置根），用来查有没有混进不该分发的素材 */
function filesOf(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const rel = prefix ? `${prefix}/${d.name}` : d.name
    const abs = join(dir, d.name)
    return d.isDirectory() ? filesOf(abs, rel) : [rel]
  })
}

test('内置根由 appPath 拼出，清单 / 许可 / 署名 / 索引齐全', () => {
  assert.equal(builtinStylesRoot(ROOT), BUILTIN)
  assert.ok(isBuiltinStylesRoot(BUILTIN))
  const meta = JSON.parse(readFileSync(join(BUILTIN, 'BUILTIN.json'), 'utf8')) as {
    styleCount: number
    license: string
    licenseFile: string
    indexFile: string
  }
  assert.equal(meta.styleCount, 100)
  assert.equal(meta.license, 'MIT')
  assert.equal(meta.indexFile, 'INDEX.md')
  assert.ok(existsSync(join(BUILTIN, meta.indexFile)))
  assert.match(readFileSync(join(BUILTIN, meta.licenseFile), 'utf8'), /MIT License/)
  assert.match(readFileSync(join(BUILTIN, 'ATTRIBUTION.md'), 'utf8'), /CC BY 4.0/)
})

test('只带 MIT 文本：100 份 style.json + 100 份 STYLE.md（+ 可选 FLASH.md），风格目录里零图片 / 音视频 / 字幕', () => {
  const files = filesOf(BUILTIN)
  const styles = files.filter((f) => f.startsWith('styles/'))
  const json = styles.filter((f) => f.endsWith('/style.json'))
  const docs = styles.filter((f) => f.endsWith('/STYLE.md'))
  // FLASH.md 是本项目基于 STYLE.md 蒸馏的中文执行清单（弱模型层），允许存在但只许这三类文本
  const flash = styles.filter((f) => f.endsWith('/FLASH.md'))
  assert.equal(json.length, 100)
  assert.equal(docs.length, 100)
  const extras = styles.filter((f) => !/\/(style\.json|STYLE\.md|FLASH\.md)$/.test(f))
  assert.deepEqual(extras, [], `风格目录混进了别的文件：${extras.join(', ')}`)
  assert.equal(styles.length, 200 + flash.length, '风格目录文件数与三类文本对不上')
  // 蒸馏层必须是 STYLE.md 的伴生文件：有 FLASH.md 就必须有 STYLE.md
  for (const f of flash)
    assert.ok(docs.includes(f.replace(/FLASH\.md$/, 'STYLE.md')), `${f} 没有对应的 STYLE.md`)
  const banned = files.filter(
    (f) =>
      !f.startsWith('posters/') && /\.(jpg|jpeg|png|webp|gif|mp4|mov|wav|mp3|srt|vtt)$/i.test(f)
  )
  assert.deepEqual(banned, [], `这些素材不该进 styles/：${banned.join(', ')}`)
  assert.ok(statSync(join(BUILTIN, 'LICENSE')).isFile())
})

test('海报随包内置：posters/ 99 张 WebP，除模板 my-style 外人人有图，署名写明 CC BY 4.0', () => {
  const posters = readdirSync(join(BUILTIN, 'posters')).filter((f) => f.endsWith('.webp'))
  assert.equal(posters.length, 99)
  const slugs = readdirSync(join(BUILTIN, 'styles'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
  for (const slug of slugs) {
    const has = posters.includes(`${slug}.webp`)
    if (slug === 'my-style') assert.equal(has, false, '模板不该有海报')
    else assert.equal(has, true, `${slug} 缺海报，打包后会白走文字降级`)
  }
  // CC BY 4.0 的署名条件：LemoLab + 仓库链接必须在 ATTRIBUTION 里兑现
  const attr = readFileSync(join(BUILTIN, 'ATTRIBUTION.md'), 'utf8')
  assert.match(attr, /CC BY 4\.0/)
  assert.match(attr, /LemoLab/)
  assert.match(attr, /github\.com\/lemomo-ai\/lemo-opuscar/)
})

test('CORE.json 是默认精选的单一事实：28 个真实 slug，模板不入选，且都打了 core 标', () => {
  const core = JSON.parse(readFileSync(join(BUILTIN, 'CORE.json'), 'utf8')) as { slugs: string[] }
  assert.equal(core.slugs.length, 28)
  assert.equal(new Set(core.slugs).size, 28, '精选不能重复')
  assert.ok(!core.slugs.includes('my-style'), '模板不是可选风格，不能进精选')
  const all = listStyles(BUILTIN)
  const bySlug = new Map(all.map((s) => [s.slug, s]))
  for (const slug of core.slugs) {
    assert.ok(bySlug.get(slug), `精选里的 ${slug} 不在风格库里`)
    assert.equal(bySlug.get(slug)?.core, true, `${slug} 没被标成精选`)
  }
  assert.equal(all.filter((s) => s.core).length, 28, '库里 core 标必须与 CORE.json 一致')
  // coreCount 是手写进 BUILTIN.json 的，没人读它做逻辑，但关于页 / 文档会照抄——和名单对不上就是文档事故
  const meta = JSON.parse(readFileSync(join(BUILTIN, 'BUILTIN.json'), 'utf8')) as {
    coreCount?: number
  }
  assert.equal(meta.coreCount, core.slugs.length, 'BUILTIN.json 的 coreCount 必须与 CORE.json 对上')
})

test('status：内置根永远 ready，可选 99 张（模板 my-style 不进清单），且不再给装库命令', () => {
  const s = status(BUILTIN)
  assert.equal(s.ready, true)
  assert.equal(s.root, BUILTIN)
  assert.equal(s.styleCount, 99)
  assert.equal(s.setupCommand, '')
  assert.ok(
    !listStyles(BUILTIN).some((s) => s.slug === 'my-style'),
    '模板不该出现在可选风格清单里'
  )
})

test('两条根分离：没海报根时全部纯文字卡，有海报根时只按那边的图判', () => {
  const all = categories(BUILTIN, null).flatMap((c) => c.items)
  assert.equal(all.length, 99)
  assert.ok(
    all.every((s) => s.slug !== 'my-style'),
    '模板不该进 catalog'
  )
  assert.ok(
    all.every((s) => !s.hasPoster),
    '内置文本根自己不该被当成有图'
  )

  const tmp = mkdtempSync(join(tmpdir(), 'takeone-poster-'))
  try {
    const slug = all[0].slug
    mkdirSync(join(tmp, 'styles', slug), { recursive: true })
    writeFileSync(join(tmp, 'styles', slug, 'poster.jpg'), 'fake')
    const withPoster = categories(BUILTIN, tmp).flatMap((c) => c.items)
    assert.equal(withPoster.length, 99)
    assert.equal(withPoster.find((s) => s.slug === slug)?.hasPoster, true)
    assert.equal(withPoster.filter((s) => s.hasPoster).length, 1, '只有假库里那一张该带图')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('readStyleDoc 给原文，slug 围栏拒绝路径穿越', () => {
  const doc = readStyleDoc(BUILTIN, 'archive-lighttable')
  assert.ok(doc && doc.includes('Archive Light Table'))
  assert.equal(readStyleDoc(BUILTIN, '../../etc/passwd'), null)
  assert.equal(readStyleDoc(BUILTIN, ''), null)
})

test('INDEX.md 覆盖全部 slug，并点名模板不是可选风格', () => {
  const idx = readFileSync(join(BUILTIN, 'INDEX.md'), 'utf8')
  assert.match(idx, /可选风格共 99 张/)
  assert.match(idx, /_template.*模板/)
  for (const s of listStyles(BUILTIN)) {
    assert.ok(idx.includes(`- ${s.slug} |`), `索引漏了 ${s.slug}`)
  }
})

/**
 * 2026-11-21 真机回归：用户机器上别的 AI 工具装了 66 张海报的老 lemo 库，
 * 旧逻辑让它盖过随包 99 张，33 张风格卡退化成纯文字（其中 6 张在默认精选里）。
 * 现在海报根只认随包目录：本机有没有库、env 指向哪，都与卡面无关。
 */
test('海报根恒为随包目录：本机装了旧 lemo 库也不扫，99 张卡全有图', () => {
  const before = process.env.LEMO_OPUSCAR_HOME
  const tmp = mkdtempSync(join(tmpdir(), 'takeone-poster-root-'))
  try {
    const fake = join(tmp, 'extensions', 'lemo-opuscar')
    mkdirSync(join(fake, 'core', 'render'), { recursive: true })
    mkdirSync(join(fake, 'styles'), { recursive: true })
    writeFileSync(join(fake, 'AGENTS.md'), '# fake\n', 'utf8')
    process.env.LEMO_OPUSCAR_HOME = fake

    const posterRoot = resolvePosterRoot(ROOT)
    assert.equal(posterRoot, join(BUILTIN, 'posters'), '库装在本机也不能改变海报根')
    const blank = listStyles(BUILTIN, posterRoot).filter((s) => !s.hasPoster)
    assert.equal(
      blank.length,
      0,
      `随包 99 张海报应全覆盖，缺图的却是：${blank.map((s) => s.slug).join(', ')}`
    )
  } finally {
    if (before === undefined) delete process.env.LEMO_OPUSCAR_HOME
    else process.env.LEMO_OPUSCAR_HOME = before
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('AI 通道：list_extensions 列得到内置图鉴，read_ref 读得到 STYLE.md 且越界仍被拒', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'takeone-agent-'))
  try {
    const tools = buildAgentTools({
      dir: null,
      projects: {} as never,
      getTts: () => ({ provider: 'silent' }) as never,
      userDataDir: tmp,
      appPath: ROOT
    })
    const textOf = (r: unknown): string => {
      const c = (r as { content?: { text?: string }[] }).content?.[0]?.text
      return typeof c === 'string' ? c : ''
    }
    const list = tools.find((t) => t.name === 'list_extensions')
    assert.ok(list, '讨论态也该有 list_extensions')
    const listed = await list.execute('call-1', {})
    assert.match(textOf(listed), /builtin-styles/, '内置图鉴要出现在 AI 能列的清单里')
    assert.match(textOf(listed), /INDEX\.md/, '提示里要点名索引文件')

    const read = tools.find((t) => t.name === 'read_ref')
    assert.ok(read, '讨论态也该有 read_ref')
    const doc = await read.execute('call-2', {
      extension: 'builtin-styles',
      path: 'styles/archive-lighttable/STYLE.md'
    })
    assert.match(textOf(doc), /Archive Light Table/, '内置 STYLE.md 必须原文读得到')

    const bad = await read.execute('call-3', {
      extension: 'builtin-styles',
      path: '../../etc/passwd'
    })
    assert.equal((bad as { isError?: boolean }).isError, true, '白名单开了也不能放行路径穿越')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
