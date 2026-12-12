/**
 * 风格手册门禁（FLASH.md：v2 实现手册，迁移期与 v1 旧清单并存）：
 * 1. 规范文件在，并且写清了 v2 的九节结构、阅读规则、融合规则与验证流程；
 * 2. 每份 FLASH.md 要么是结构完整的 v2，要么是结构完整的 v1——不许两头不靠。
 *    v2 的判据、STYLE_LOCK、范例代码、融合接口逐项校验：
 *    范例只许调用 kit.js / motion.js 里真有的函数（手册点名一个不存在的函数，弱模型只会照抄然后黑屏）；
 * 3. 提示词真的把「手册是实现权威」「自检清单 + 5 条判据是硬闸」「kit.js 只读」写进去了——
 *    机制只活在规范里等于没做；
 * 4. status.json 单向闸：登记的必已转 v2 且参照页齐全；未登记的 v2 允许在迁移中等待验证。
 *
 * 规范原文：resources/lemo-styles/FLASH-SPEC.md
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Script } from 'node:vm'
import { defaultSystemPrompt } from '../src/main/agent/service.ts'
import { buildAgentTools } from '../src/main/agent/tools.ts'
import { agentRoleCard } from '../src/shared/agent-contract.ts'
import { parseStyleLock } from '../src/shared/studio-outline.ts'

const ROOT = join(import.meta.dirname, '..')
const BUILTIN = join(ROOT, 'resources', 'lemo-styles')
const PROOFS = join(ROOT, 'test', 'fixtures', 'style-proofs')
const STARTER = join(ROOT, 'resources', 'motion-showreel', 'assets', 'starter')
const spec = readFileSync(join(BUILTIN, 'FLASH-SPEC.md'), 'utf8')
const slugs = readdirSync(join(BUILTIN, 'styles'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()
const flashSlugs = slugs.filter((s) => existsSync(join(BUILTIN, 'styles', s, 'FLASH.md')))
const read = (slug: string): string => readFileSync(join(BUILTIN, 'styles', slug, 'FLASH.md'), 'utf8')

// ===== 版本识别与两套骨架 =====

const V2_TITLE = /^# .+（([a-z0-9-]+)）— FLASH 执行手册$/
const V2_HEADER =
  '> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。'
const V2_SECTIONS = [
  '## 0 成片样子',
  '## 1 STYLE_LOCK',
  '## 2 实现路线',
  '## 3 硬常量',
  '## 4 素材与降级',
  '## 5 禁用项',
  '## 6 范例',
  '## 7 融合接口',
  '## 8 自检清单'
]
const V1_TITLE = /^# .+（([a-z0-9-]+)）— FLASH 执行清单$/
const V1_HEADER =
  '> 源：STYLE.md（原文是宪法；本清单是执行层摘要，冲突以原文为准）'
const V1_SECTIONS = [
  '## 0 一句话',
  '## 1 硬常量（直接抄进代码，不许改）',
  '## 2 画面清单（做什么）',
  '## 3 禁用项（逐条对，撞一条就是错）',
  '## 4 范例（few-shot）',
  '## 5 自检清单（交片前逐条打勾）'
]
// 10KB 时两段范例压不进全部判据（真机：半调手册精简到说明 5.6KB + 范例 5KB 仍要 11KB），2026-12-12 放到 12KB
const MAX_BYTES = 12 * 1024

const isV2 = (slug: string): boolean =>
  V2_TITLE.test(read(slug).split('\n')[0])

/** 按标题切出各节正文（不含标题行）；节序已由调用方验过 */
function sectionsOf(md: string, heads: string[]): string[] {
  const at = heads.map((h) => md.indexOf(`\n${h}\n`))
  return heads.map((_, i) => {
    const from = at[i] + heads[i].length + 2
    return md.slice(from, i + 1 < at.length ? at[i + 1] : md.length)
  })
}
const codeBlocks = (s: string): string[] =>
  [...s.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1])
const hexes = (s: string): string[] => (s.match(/#[0-9a-fA-F]{6}\b/g) ?? []).map((h) => h.toUpperCase())
const bullets = (s: string): string[] => s.match(/^- .+$/gm) ?? []
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ===== v2 范例代码：语法、函数存在性、确定性 =====

/** 技法库与动画函数的真实导出面：范例点名的东西必须真在这里 */
const kitExports = new Set(Object.keys(await import(pathToFileURL(join(STARTER, 'kit.js')).href)))
const motionExports = new Set(Object.keys(await import(pathToFileURL(join(STARTER, 'motion.js')).href)))

const JS_GLOBALS = new Set([
  'Number', 'String', 'Boolean', 'Array', 'Object', 'Math', 'JSON', 'Symbol', 'BigInt', 'Error',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'Set', 'Map', 'Path2D', 'ImageData', 'Intl'
])
const JS_KEYWORDS = new Set([
  'function', 'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'new', 'await', 'else', 'do'
])
/** 范例约定里已就位的名字（规范第二节：ctx / W / H / U / kit，t 是入参） */
const GIVEN = new Set(['ctx', 'W', 'H', 'U', 'kit', 't'])
const NONDETERMINISTIC = ['Math.random', 'Date.now', 'performance.now', 'setTimeout', 'requestAnimationFrame']

/** 去掉注释与字符串内容，只留代码骨架 */
function stripLiterals(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/`(?:\\.|[^\\`])*`/g, '``')
    .replace(/'(?:\\.|[^\\'\n])*'/g, "''")
    .replace(/"(?:\\.|[^\\"\n])*"/g, '""')
}

/** 一段范例代码里「被调用但哪儿都没定义」的名字；helpers = 另一段范例里声明的函数（两段贴进同一页，可以互用） */
function unknownCalls(code: string, helpers: ReadonlySet<string> = new Set()): string[] {
  const src = stripLiterals(code).replace(/\?\./g, '.')
  const declared = new Set<string>()
  for (const m of src.matchAll(/\bfunction\s+([\w$]+)/g)) declared.add(m[1])
  for (const m of src.matchAll(/\b(?:const|let|var)\s+([\w$]+)/g)) declared.add(m[1])
  // 形参：具名函数与箭头函数的参数表
  for (const m of src.matchAll(/\(([^()]*)\)\s*(?:=>|\{)/g))
    for (const p of m[1].split(/[^[\w$]+/)) if (p) declared.add(p)
  const bare = src.replace(/\b[\w$]+\s*\.\s*[\w$]+\s*\(/g, '')
  const called = new Set([...bare.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]))
  return [...called].filter(
    (n) =>
      !declared.has(n) &&
      !helpers.has(n) &&
      !GIVEN.has(n) &&
      !motionExports.has(n) &&
      !JS_GLOBALS.has(n) &&
      !JS_KEYWORDS.has(n)
  )
}

/** 校验一段能直接贴进 index.html 的范例代码；返回问题清单 */
function exampleProblems(code: string, label: string, helpers: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = []
  if (code.split('\n').length > 31) out.push(`${label} 超过 30 行`)
  if (/^\s*(import|export)\b/m.test(code)) out.push(`${label} 不许写 import / export（页面顶部已有，重复声明整页报错）`)
  for (const bad of NONDETERMINISTIC)
    if (code.includes(bad)) out.push(`${label} 用了 ${bad}：画面必须是 t 的纯函数`)
  try {
    new Script(code)
  } catch (e) {
    out.push(`${label} 语法不通：${(e as Error).message}`)
    return out
  }
  const kits = [...code.matchAll(/\bkit\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1])
  for (const k of new Set(kits))
    if (!kitExports.has(k)) out.push(`${label} 调了 kit.${k}：kit.js 里没有这个函数`)
  for (const n of unknownCalls(code, helpers)) out.push(`${label} 调了不存在的函数 ${n}()`)
  return out
}

/** 范例里声明的函数名：两段一起贴进同一页，一段里的辅助函数（纸底 + 装置）另一段可以直接调 */
const exampleHelpers = (blocks: string[]): Set<string> =>
  new Set(blocks.flatMap((b) => [...stripLiterals(b).matchAll(/\bfunction\s+([\w$]+)/g)].map((m) => m[1])))

// ===== 规范本身 =====

test('规范文件在：v2 九节骨架、阅读规则、融合规则、验证流程与起草提示词都写清了', () => {
  for (const s of V2_SECTIONS) assert.ok(spec.includes(`\n${s}\n`), `FLASH-SPEC.md 缺小节：${s}`)
  assert.ok(spec.includes(V2_HEADER), '规范里的手册头行要与门禁认的那一行一字不差')
  assert.match(spec, /实现以本手册为准/, '没有写「手册是实现权威」')
  assert.match(spec, /只作气质参考/, '没有写 STYLE.md 的定位')
  assert.match(spec, /冲突以原文为准/, '没有写迁移期并存规则（v1 旧清单按它头部声明的规则）')
  assert.match(spec, /≤ 12KB/, '没有写篇幅上限')
  assert.match(spec, /动笔顺序：先照例 1 的数字/, '规范里没有「动笔顺序」那一句（弱模型会先在推理里设计完整条片）')
  assert.match(spec, /范例自己要先过得了硬常量/, '没有写「范例的数字要满足自己的硬常量」')
  assert.match(spec, /必含 `cut`/, '没有写融合的衔接转场规则（transitions 必含 cut）')
  assert.match(spec, /恰好 5 条/, '没有写判据条数')
  assert.match(spec, /替身/, '没有写上游专有物的替身对照')
  assert.match(spec, /posters\/<slug>\.webp/, '判据要对着海报')
  assert.match(spec, /style-proof\.mjs/, '没有写验证工具的用法')
  assert.match(spec, /带偏差达标/, '没有写达标线（达标 / 带偏差达标 / 不达标）')
  assert.match(spec, /status\.json/, '没有写状态清单的位置')
  assert.match(spec, /只输出 FLASH\.md 的 Markdown 全文/, '缺起草提示词（复制给强模型用）')
})

// ===== 每份清单：v2 或 v1，结构完整 =====

test('每份 FLASH.md 要么是完整的 v2 手册，要么是完整的 v1 旧清单，不许两头不靠', () => {
  assert.ok(flashSlugs.length >= 90, `风格手册只剩 ${flashSlugs.length} 份`)
  const broken: string[] = []
  for (const slug of flashSlugs) {
    const md = read(slug)
    const lines = md.split('\n')
    const v2 = V2_TITLE.test(lines[0])
    const v1 = V1_TITLE.test(lines[0])
    if (!v2 && !v1) {
      broken.push(`${slug}：标题既不是「— FLASH 执行手册」也不是「— FLASH 执行清单」`)
      continue
    }
    const head = (v2 ? V2_TITLE : V1_TITLE).exec(lines[0])!
    if (head[1] !== slug) broken.push(`${slug}：标题里的 slug 是 ${head[1]}（抄错文件是最常见的错）`)
    const want = v2 ? V2_HEADER : V1_HEADER
    // 头行在第 3 行（标题、空行、头行）
    if (lines[2] !== want) broken.push(`${slug}：第 3 行的头行不对（v${v2 ? 2 : 1}）`)
    const secs = sectionsOf(md, v2 ? V2_SECTIONS : V1_SECTIONS)
    // sectionsOf 只认「换行 + 标题 + 换行」：缺节或顺序错时切出来的是空串或串位，这里逐节核对原文位置
    let last = -1
    for (const h of v2 ? V2_SECTIONS : V1_SECTIONS) {
      const at = md.indexOf(`\n${h}\n`)
      if (at <= last) broken.push(`${slug}：小节缺失或顺序错：${h}`)
      last = at
    }
    if (v2) broken.push(...v2Problems(slug, md, secs))
    else broken.push(...v1Problems(slug, md, secs))
  }
  assert.deepEqual(broken, [], `风格手册门禁没过：\n${broken.join('\n')}`)
})

/** v2 的逐节校验（规范第二节）；secs 与 V2_SECTIONS 一一对应 */
function v2Problems(slug: string, md: string, secs: string[]): string[] {
  const out: string[] = []
  const bad = (msg: string) => void out.push(`${slug}：${msg}`)
  if (Buffer.byteLength(md, 'utf8') > MAX_BYTES) bad(`篇幅 ${Buffer.byteLength(md, 'utf8')} 字节，超过 ${MAX_BYTES}`)
  const [s0, s1, s2, s3, s4, s5, s6, s7, s8] = secs

  // 上游专有物与不随包的字体：提一句就会把模型拉回做不到的路上
  if (/three\.?js|webgl|着色器|shader|\bDEMO\.md|demo\//i.test(md)) bad('出现了上游专有物（三维库 / WebGL / 着色器 / demo），要翻成替身')
  if (/@font-face|\.ttf\b|\.otf\b|\.woff2?\b|fonts\//i.test(md)) bad('引用了字体文件：本工程只靠系统字体栈')
  if (/\b(Jost|Noto|Inter|JetBrains|Montserrat|Poppins|Roboto|Lato|Bebas|Archivo|Playfair|Oswald|Raleway|Gilroy)\b/i.test(md))
    bad('写了不随包的字体名：改用 kit.FONT 的系统字体栈')

  // 0 成片样子：恰好 5 条判据，对着海报
  if (!s0.includes(`posters/${slug}.webp`)) bad('第 0 节要点名对照的海报 posters/' + slug + '.webp')
  const judged = s0.match(/^\d+\. /gm) ?? []
  if (judged.length !== 5) bad(`第 0 节判据要恰好 5 条（现在 ${judged.length} 条）`)

  // 1 STYLE_LOCK：用产品自己的静态解析器读，和 preflight 同源
  const [lockCode, ...extraLock] = codeBlocks(s1)
  if (!lockCode) bad('第 1 节缺 ```js 代码块')
  else {
    if (extraLock.length) bad('第 1 节只许一个代码块')
    if (!/^export const STYLE_LOCK = \{/m.test(lockCode)) bad('第 1 节代码块要以 `export const STYLE_LOCK = {` 开头')
    const lock = parseStyleLock(lockCode)
    if (!lock) bad('第 1 节的 STYLE_LOCK 读不出来（要字面量对象，逐字段写）')
    else {
      if (lock.slug !== slug) bad(`STYLE_LOCK.slug 是 ${lock.slug}，与目录名不一致`)
      if (hexes(lock.palette.join(' ')).length < 3) bad('palette 至少 3 个 #RRGGBB')
      if (!lock.type.length) bad('type 为空（写系统里真有的主字体名）')
      if (lock.type.some((f) => /^(sans-serif|serif|monospace|cursive)$/.test(f.trim())))
        bad('type 不要只写通用族')
      if (!lock.subtitle) bad('subtitle 为空')
      if (new Set(lock.moves).size < 4) bad('moves 至少 4 种')
      if (!lock.signature || !lock.moves.includes(lock.signature)) bad('signature 必须是 moves 之一')
      if (lock.transitions.length < 2 || !lock.transitions.includes('cut'))
        bad('transitions 至少 2 种且必含 cut（任何两套风格靠它衔接）')
      // 每个 move 一句释义：光有词，弱模型无从实现
      const prose = s1.replace(/```js[\s\S]*?```/, '')
      for (const m of lock.moves)
        if (!new RegExp(`^- ${escapeRe(m)}：`, 'm').test(prose)) bad(`move「${m}」缺释义（一行：- ${m}：它长什么样）`)
    }
  }

  // 2 实现路线
  if (!/^路线：\S+/m.test(s2)) bad('第 2 节要以「路线：<标签>」开头')
  const layers = bullets(s2).filter((l) => /\bkit\./.test(l) || [...motionExports].some((f) => new RegExp(`\\b${f}\\(`).test(l)))
  if (layers.length < 3) bad(`第 2 节分层至少 3 行给出调用示例（现在 ${layers.length} 行）`)
  const steps = s2.match(/^\d+\. /gm) ?? []
  if (steps.length < 3 || steps.length > 6) bad(`关键算法 3~6 步（现在 ${steps.length} 步）`)
  // 动笔顺序（真机踩坑：flash 读完手册先把整条片在推理里设计完，32768 的输出预算全花在推理上、一个字没写）
  if (!/^动笔顺序：.+照例 1/m.test(s2))
    bad('第 2 节缺「动笔顺序」一行：先照例 1 的数字写出 timeline.js 与第一镜，能播了再改')

  // 3 硬常量：五条都在，构图给数
  for (const label of ['配色', '线宽', '帧率与抽帧', '字幕', '构图'])
    if (!new RegExp(`^- ${label}：`, 'm').test(s3)) bad(`第 3 节缺「- ${label}：」`)
  if (new Set(hexes(s3)).size < 3) bad('第 3 节配色至少 3 个 #RRGGBB')
  const layout = (bullets(s3).find((l) => l.startsWith('- 构图：')) ?? '').slice('- 构图：'.length)
  if (!/\d/.test(layout)) bad('构图那条必须给数（主体占多少、边距多少、哪里出血）')

  // 4 素材与降级
  for (const label of ['需要', '替身', '最低可接受'])
    if (!new RegExp(`^- ${label}：`, 'm').test(s4)) bad(`第 4 节缺「- ${label}：」`)

  // 5 禁用项
  const bans = bullets(s5).length
  if (bans < 3 || bans > 8) bad(`禁用项 3~8 条（现在 ${bans} 条）`)

  // 6 范例：两段能贴进 index.html 的代码
  const ex1 = s6.indexOf('### 例 1：常规镜头')
  const ex2 = s6.indexOf('### 例 2：招牌镜头')
  if (ex1 < 0 || ex2 < ex1) bad('第 6 节要依次有「### 例 1：常规镜头」与「### 例 2：招牌镜头」')
  const blocks = codeBlocks(s6)
  if (blocks.length !== 2) bad(`第 6 节要恰好两段代码（现在 ${blocks.length} 段）`)
  blocks.forEach((code, i) => out.push(...exampleProblems(code, `${slug}：例 ${i + 1}`, exampleHelpers(blocks))))

  // 7 融合接口
  for (const label of ['可借出', '相容', '融合做法', '不能混'])
    if (!new RegExp(`^- ${label}：`, 'm').test(s7)) bad(`第 7 节缺「- ${label}：」`)
  const lend = bullets(s7).find((l) => l.startsWith('- 可借出：')) ?? ''
  const lock = lockCode ? parseStyleLock(lockCode) : null
  if (lock) {
    const shares = [...lock.palette, ...lock.type].some((v) => lend.toLowerCase().includes(v.toLowerCase()))
    if (!shares) bad('「可借出」要写出本风格的一个色值或字体名（融合的硬规则靠它成立）')
  }

  // 8 自检清单
  const checks = (s8.match(/^- \[ \] /gm) ?? []).length
  if (checks < 4 || checks > 10) bad(`自检清单 4~10 条（现在 ${checks} 条）`)
  return out
}

/** v1 旧清单的结构校验（迁移期照旧有效） */
function v1Problems(slug: string, md: string, secs: string[]): string[] {
  const out: string[] = []
  const bad = (msg: string) => void out.push(`${slug}：${msg}`)
  if ((md.match(/^### 例 \d+：/gm) ?? []).length < 2) bad('范例不足两组')
  if ((md.match(/^- \[ \] /gm) ?? []).length < 8) bad('自检清单不足 8 条')
  if ((md.match(/[\u4e00-\u9fa5]/g) ?? []).length < 300) bad('中文太少，像是原文照抄')
  if (!/(#|rgb|px|fps|≥|max\()/.test(secs[1])) bad('硬常量没给到具体值')
  return out
}

// ===== 验证状态：status.json 与实际对得上 =====

interface ProofStatus {
  version: number
  /** 只增不减：已经换成 v2 的份数（回退要连这里一起改） */
  ratchet: number
  /** true = 收尾门禁：全部 v2、精选 28 张全部达标 */
  final: boolean
  styles: Record<
    string,
    {
      reference: 'ok' | 'pending'
      flash: null | { hits: string[]; verdict: '待验' | '达标' | '带偏差达标' | '不达标'; rounds: number; note?: string }
    }
  >
}

test('status.json 与实际 v2 清单一致：写完必登记，登记必有参照页', async () => {
  const status = JSON.parse(readFileSync(join(PROOFS, 'status.json'), 'utf8')) as ProofStatus
  assert.equal(status.version, 1)
  const v2 = flashSlugs.filter(isV2)
  // 迁移期单向闸：手册可以先写成 v2，参照页做好再登记；但登记过的必须逐条过下面的校验，
  // 回退成 v1 的必须删掉登记。收尾时 final=true 再要求全部 v2 都登记（见下方 final 分支）。
  for (const slug of Object.keys(status.styles))
    assert.ok(v2.includes(slug), `status.json 登记的 ${slug} 已回退成 v1，要删条目`)
  assert.ok(v2.length >= status.ratchet, `v2 只增不减：已到 ${status.ratchet} 份，现在只有 ${v2.length} 份`)
  for (const [slug, entry] of Object.entries(status.styles)) {
    assert.equal(entry.reference, 'ok', `${slug} 的参照帧还没出`)
    const page = join(PROOFS, `${slug}.js`)
    assert.ok(existsSync(page), `${slug} 缺参照页 ${slug}.js`)
    const mod = (await import(pathToFileURL(page).href)) as { draw?: unknown }
    assert.equal(typeof mod.draw, 'function', `${slug}.js 要导出 draw(ctx, W, H, t, { kit, motion })`)
    if (entry.flash) {
      for (const h of entry.flash.hits) assert.ok(['1', '2', '3', '4', '5'].includes(h), `${slug}：判据编号只能是 1~5`)
      assert.ok(entry.flash.rounds >= 1 && entry.flash.rounds <= 3, `${slug}：验证轮次记的是 ${entry.flash.rounds}`)
    }
  }
  if (status.final) {
    assert.equal(v2.length, flashSlugs.length, '收尾门禁：全部风格都要是 v2')
    const core = (JSON.parse(readFileSync(join(BUILTIN, 'CORE.json'), 'utf8')) as { slugs: string[] }).slugs
    for (const slug of core)
      assert.equal(status.styles[slug]?.flash?.verdict, '达标', `精选 ${slug} 没有达标`)
    for (const [slug, entry] of Object.entries(status.styles))
      assert.notEqual(entry.flash?.verdict, '不达标', `${slug} 仍是不达标`)
  }
})

// ===== AI 通道与提示词接线 =====

test('AI 通道：read_ref 读得到每一份 FLASH.md（内置图鉴白名单根自动覆盖同目录）', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'takeone-flash-'))
  try {
    const tools = buildAgentTools({
      dir: null,
      projects: {} as never,
      getTts: () => ({ provider: 'silent' }) as never,
      userDataDir: tmp,
      appPath: ROOT
    })
    const readTool = tools.find((t) => t.name === 'read_ref')
    assert.ok(readTool, '讨论态没有 read_ref')
    const textOf = (r: unknown): string => {
      const c = (r as { content?: { text?: string }[] }).content?.[0]?.text
      return typeof c === 'string' ? c : ''
    }
    for (const slug of flashSlugs) {
      const r = await readTool.execute(`call-${slug}`, {
        extension: 'builtin-styles',
        path: `styles/${slug}/FLASH.md`
      })
      assert.match(textOf(r), /FLASH 执行(手册|清单)/, `${slug} 的 FLASH.md 读取通道不通`)
      assert.ok(textOf(r).includes(`（${slug}）`), `${slug} 读到的内容串了`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('提示词接线：手册是实现权威，自检清单与 5 条判据是硬闸，技法库只读', () => {
  const discuss = defaultSystemPrompt(null)
  assert.match(discuss, /FLASH\.md/, '讨论态没提实现手册')
  assert.match(discuss, /实现权威/, '讨论态没说清手册是实现权威')
  assert.match(discuss, /只作气质参考/, '讨论态没说清 STYLE.md 只作气质参考')
  assert.match(discuss, /冲突以原文为准/, '讨论态没写迁移期规则（旧版清单按头部声明的规则）')

  const build = defaultSystemPrompt('/tmp/takeone-probe')
  assert.match(build, /FLASH\.md/, '施工态没提实现手册')
  assert.match(build, /实现权威/, '施工态没说清手册是实现权威')
  assert.match(build, /只作气质参考/, '施工态没说清 STYLE.md 只作气质参考')
  assert.match(build, /自检清单逐条核对/, '施工态没把自检清单设成交审核前的硬闸')
  assert.match(build, /第 0 节 5 条判据/, '施工态没把 5 条判据设成硬闸')
  assert.match(build, /kit\.js/, '施工态没提技法库')
  assert.match(build, /只读不改/, '施工态没说 kit.js 只读不改')
  assert.match(build, /id="stage"/, '施工态没钉住预览骨架的 canvas id')

  const artist = agentRoleCard('artist')
  assert.ok(artist, '找不到美术卡')
  assert.ok(artist.doctrine.some((d) => d.includes('FLASH.md') && d.includes('照它实现')), '美术口径里没有「照手册实现」')
  assert.match(artist.instruction, /FLASH\.md/, '美术任务描述没教它读实现手册')
  assert.match(artist.instruction, /5 条判据/, '美术任务没要求把判据带进意见')
  assert.match(artist.instruction, /第 8 节的自检清单/, '美术任务没有清单核对这一关')

  const editor = agentRoleCard('editor')
  assert.ok(editor, '找不到剪辑卡')
  assert.match(editor.instruction, /FLASH\.md/, '剪辑任务没教它照手册写画面')
  assert.match(editor.instruction, /kit\.js/, '剪辑任务没提技法库')

  const reviewer = agentRoleCard('reviewer')
  assert.ok(reviewer, '找不到审核卡')
  // 审核要按清单核对，就得读得到清单：read_ref + list_extensions 是同一通道
  assert.ok(reviewer.tools.includes('read_ref'), '审核读不到 FLASH.md（缺 read_ref）')
  assert.ok(reviewer.tools.includes('list_extensions'), '审核不知道有内置图鉴（缺 list_extensions）')
  assert.match(reviewer.instruction, /自检清单/, '审核任务里没有清单核对这一关')
  assert.match(reviewer.instruction, /5 条视觉判据/, '审核任务里没有对着判据看导出帧这一关')
  assert.ok(
    reviewer.doctrine.some((d) => d.includes('风格自检清单逐条核对')),
    '审核口径里没有「指不出对应实现就算不合格」'
  )
})
