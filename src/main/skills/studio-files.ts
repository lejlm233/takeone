/**
 * 技能工程源码的读写围栏（P6-1）。
 *
 * 为什么要开这一层：2026-11-05 真机跑一条 20 秒片，内部 AI 把策划、逐段配音、配乐、音效、
 * 镜表全做完了，最后一步只能停在 starter 的 8 秒示例上——它没有任何通道把画面代码与混音乐谱
 * 落进 `studio/`，于是如实报「卡在一条我没有权限的通道上」。技能侧的正路本来就是
 * 「一条片子 = 一份新写的画面代码」（PLAN §2 裁定 2），通道不开等于让它永远只能出示例片。
 *
 * 名单与上限不在这里写死：那份策略数据住 `config/agent-rules.yaml`（形状与纪律闸在
 * `shared/agent-rules.ts`，装载在主进程 `agent-rules.ts`），这里只按传进来的围栏执行。
 * 纪律仍有底线，且都不在本文件之外：
 * 1. **名单制**——读走可读全集、写走角色写域，名单外的名字一律拒，所以「解析后是否越出工程目录」根本不靠路径字符串判断；
 * 2. **产物目录不是源码**——`out/`、`qa/`、`.showreel-cache/` 在保护名单里，写它们等于伪造验收结论；
 *    `build.sh` 单独点名拒：scaffold.sh 把技能绝对路径注进去，改了工程换机即废；
 * 3. **章工程必须先存在**——长片走同一条围栏，章 id 用现成的 `isSafeChapterId`，
 *    绝不静默造出一个幻影章目录。
 *
 * 红线（PLAN §250）的裁定：红线拦的是「画面代码进应用运行时 / 被打包 / 被执行」，不是「主进程看不见它」。
 * 这一层把内容当**不透明文本**搬进搬出，唯一的检视是 `mediaRefProblem` 那条 `@media/` 正则——
 * 所以本文件不许出现 import / eval / 任何执行原语。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { StudioSourceRules } from '../../shared/agent-rules.ts'
import { isSafeChapterId } from './locate.ts'
import { LONG_CHAPTERS_REL } from './longform.ts'

/**
 * 一次读写要照办的围栏。
 * `allow` = 这个角色的**写域**（规则表按 agent_roles 展开）；`readAllow` = 可读全集（三域并集 + 只读名单）。
 * 为什么读不收窄：混音师要知道 DUR 与切点、剪辑要知道轨表，跨域读是这条管线的日常；
 * 而「能改成什么」才是纪律，所以互斥只作用在写。两者都还是名单制——并集之外照样拒。
 * `rules` = 规则表里的上限与保护名单。
 */
export interface StudioFence {
  allow: readonly string[]
  readAllow: readonly string[]
  rules: StudioSourceRules
}

type FenceMode = 'read' | 'write'

export interface StudioFileWindow {
  fromLine?: number
  maxLines?: number
}

/**
 * `<项目>/<sub>` 相对技能工程里某个文件的引用前缀：主链 `../audio/`，长片章 `../../../../audio/`
 * （章在 `studio/long/chapters/<id>/`，比主链多套三层目录，一层都不能少给）。
 * `filePath` 绝对（相对 studio 根也行）——按**这个文件真实的深度**算，不猜。
 */
export function refPrefixFor(studioDir: string, filePath: string, sub: 'audio' | 'media'): string {
  const root = resolve(studioDir)
  const abs = isAbsolute(filePath) ? resolve(filePath) : resolve(root, filePath)
  const rel = abs.slice(root.length + sep.length).split(sep)
  return '../'.repeat(rel.length) + sub + '/'
}

/** 音频产物的前缀：TTS/配乐/音效都落 `<project>/audio/`（引用口径见 store 的 mediaRefOf） */
export function audioRefPrefixFor(studioDir: string, filePath: string): string {
  return refPrefixFor(studioDir, filePath, 'audio')
}

/**
 * 从技能工程**根目录**看项目根里某个子目录的前缀（产物工具回 studioRef 用）。
 * 章工程里的引用层数不同，那要在写盘时按目标文件算——见 refPrefixFor 与 mediaRefProblem。
 */
export function rootRefPrefixFor(sub: 'audio' | 'media'): string {
  return `../${sub}/`
}

/** 拆 `long/chapters/<id>/<名>`：非章路径的基准就是 studio 根 */
function splitChapterPath(studioDir: string, wanted: string): { base: string; name: string } {
  const root = resolve(studioDir)
  const prefix = LONG_CHAPTERS_REL + '/'
  if (!wanted.startsWith(prefix)) return { base: root, name: wanted }
  const rest = wanted.slice(prefix.length)
  const slash = rest.indexOf('/')
  if (slash < 0)
    throw new Error(`long/chapters/ 下面要接「<章节 id>/<文件名>」：你给的是 ${wanted}`)
  const chapterId = rest.slice(0, slash)
  if (!isSafeChapterId(chapterId))
    throw new Error(
      `章节 id 不合法：${chapterId}（只能是短名：小写字母数字开头，可带连字符，最长 64 字）`
    )
  return { base: join(root, LONG_CHAPTERS_REL, chapterId), name: rest.slice(slash + 1) }
}

function refusal(name: string, fence: StudioFence, mode: FenceMode): string {
  const listed = mode === 'read' ? fence.readAllow : fence.allow
  const inDeniedDir = fence.rules.deniedDirs.find((d) => name === d || name.startsWith(`${d}/`))
  const head = inDeniedDir
    ? `${name} 落在保护目录 ${inDeniedDir}/ 里：那是出片产物与验收结果，不是源码，写它等于自己改判卷`
    : fence.rules.deniedNames.includes(name)
      ? `${name} 在保护名单里，不给${mode === 'read' ? '读' : '写'}`
      : mode === 'read'
        ? `${name} 不在可读名单里`
        : `${name} 不在你这个角色的写域里`
  if (name === 'build.sh')
    return `${head}——scaffold.sh 把技能绝对路径注入了它，改了工程换机即废。FPS / SIZE / AUDIO 由出片时注入 env，换档用 run_build 的 audio 参数。`
  if (mode === 'write' && name === 'kit.js')
    // 技法库是公共依赖（2026-12-12）：只说「不在写域里」模型会以为工程缺文件、反复试探。
    // 纪律与出路一起讲清——它本来就只读，缺的函数在画面源码里自己写。
    return `${head}——kit.js 是随骨架下发的技法库，所有片子共用，只读不改：先 read_studio_file kit.js 看头部速查表；要用的函数它没有，就在 index.html / timeline.js 里自己写，别改它。`
  if (mode === 'write' && /^audio\/(final|narration|music)\.wav$/.test(name))
    // 2026-11-22 霓虹实战教训：AI 拿到干巴巴的「不在写域里」会反复试探，卡成八轮死锁。
    // 名单把 wav 挡在外面是设计纪律（二进制产物必须由合成工具产生，不许手写伪造），话术要
    // 把纪律与替代通道一起讲清：final.wav 由 build 成功后主进程自动落盘（与成片混音同源）。
    return `${head}——wav 是二进制产物，只能由工具合成（配乐 synth_bgm、旁白 tts_synthesize，都落工程根 audio/），手写不了也不该写。预览音源 audio/final.wav 由 build 成功后主进程自动落盘（与成片混音同源）；旁白时间表写 audio/narration.json，它在你的写域里。`
  return `${head}。可读名单：${fence.readAllow.join(' / ') || '（空：规则表没装载，通道关闭）'}；你能写的：${
    listed.join(' / ') || '（无：这个角色不在任何写域里）'
  }；长片写 long/chapters/<id>/ 下的同名文件。`
}

/** 相对名 → 绝对路径（只认名单，名单外一律拒并点名可用名） */
export function resolveStudioSource(
  studioDir: string,
  rel: string,
  fence: StudioFence,
  mode: FenceMode = 'write'
): string {
  const wanted = rel.replace(/^\.\//, '').replace(/\\/g, '/').trim()
  if (!wanted) throw new Error('file 不能是空字符串：给一个技能工程里的相对名，如 timeline.js')
  const { base, name } = splitChapterPath(studioDir, wanted)
  const listed = mode === 'read' ? fence.readAllow : fence.allow
  if (!listed.includes(name)) throw new Error(refusal(name, fence, mode))
  return resolve(base, name)
}

/** 基准目录必须已存在：章工程没 scaffold 就点名，不静默建目录 */
function requireBaseDir(studioDir: string, abs: string): void {
  const root = resolve(studioDir)
  const rel = abs.slice(root.length + sep.length)
  const chapterPrefix = LONG_CHAPTERS_REL.split('/').join(sep) + sep
  if (rel.startsWith(chapterPrefix)) {
    const chapterDir = join(root, ...rel.split(sep).slice(0, 3))
    if (!existsSync(chapterDir))
      throw new Error(`这一章还没有技能工程：${chapterDir}（先补章工程再写它的源码）`)
  } else if (!existsSync(root))
    throw new Error(`技能工程目录还不存在：${root}（先 scaffold_project）`)
}

export function overCap(bytes: number, fence: StudioFence, rel: string, reading: boolean): string {
  return `${rel} ${reading ? '有' : '要写'} ${(bytes / 1024).toFixed(0)}KB，上限 ${(fence.rules.maxBytes / 1024) | 0}KB：一次一份画面代码，别往里堆无关东西（上限在 config/agent-rules.yaml 的 studio_source.max_bytes）`
}

export interface StudioFileText {
  file: string
  text: string
  /** 整个文件的字节数（不是窗口里的） */
  bytes: number
  /** 整个文件的行数，让模型知道还有多少行没看见 */
  lines: number
  fromLine: number
  toLine: number
  truncated: boolean
}

/** 读：按行窗给（整份画面代码常比工具的回文上限长，不给窗就等于让它盲改） */
export function readStudioFile(
  studioDir: string,
  rel: string,
  fence: StudioFence,
  window: StudioFileWindow = {}
): StudioFileText {
  const abs = resolveStudioSource(studioDir, rel, fence, 'read')
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    // 三种「没有」要说清是哪一种：真机 run 572a7c45 的混音师在已 scaffold 的工程里读 score.mjs，
    // 被旧文案「没 scaffold 就先 scaffold_project」误导——那份文件只是这个 format 的 starter 没带。
    const root = resolve(studioDir)
    const inChapter = abs
      .slice(root.length + sep.length)
      .startsWith(LONG_CHAPTERS_REL.split('/').join(sep) + sep)
    const hint = !existsSync(root)
      ? `技能工程目录还不存在（${root}），先 scaffold_project`
      : inChapter
        ? '这一章还没有技能工程，先补章工程'
        : // 技法库只读、写不了：「新建」这条路对它是死路，别把模型往拒写上引
          /(?:^|\/)kit\.js$/.test(rel.replace(/\\/g, '/').trim())
          ? '技法库 kit.js 随骨架下发、工程里补不上，说明技能包的 assets/starter/ 缺了这份文件'
          : '这个 format 的 starter 没带它：直接按契约用 write_studio_file 新建'
    throw new Error(`${rel} 还不在这个技能工程里（${dirname(abs)}）：${hint}`)
  }
  const bytes = statSync(abs).size
  if (bytes > fence.rules.maxBytes) throw new Error(overCap(bytes, fence, rel, true))
  const all = readFileSync(abs, 'utf8').split('\n')
  const maxLines = window.maxLines ?? fence.rules.readDefaultLines
  const from = Math.min(Math.max((window.fromLine ?? 1) - 1, 0), Math.max(all.length - 1, 0))
  const to = Math.min(from + maxLines, all.length)
  return {
    file: rel,
    text: all.slice(from, to).join('\n'),
    bytes,
    lines: all.length,
    fromLine: from + 1,
    toLine: to,
    truncated: to < all.length
  }
}

export interface StudioFileWrite {
  file: string
  bytes: number
  lines: number
  /** 覆盖前的字节数；null = 这个文件是新建的 */
  previousBytes: number | null
}

/**
 * 分段写：长文件单条消息写不完（撞输出上限，pi 会把那一批工具调用整个判死），于是允许分几次喂同一份内容。
 * `only` = 一次写完（老行为，缺省）；`first` 开一份新暂存 → `next` 续（可多次）→ `last` 收尾落盘。
 * 中间几段只进内存，盘上的文件一个字都不动：中途断了，预览与出片都不会看到半份源码。
 */
export type StudioWritePart = 'only' | 'first' | 'next' | 'last'

/** 一次分段写的回执：暂存了多少、盘上落没落、末尾长什么样（续写前对一眼，别重复写） */
export interface StudioWriteResult extends StudioFileWrite {
  part: StudioWritePart
  /** 这一段真落盘了吗（只有 only / last 为 true） */
  committed: boolean
  /** 这条暂存线攒了几段 */
  parts: number
  stagedBytes: number
  stagedLines: number
  /** 暂存末尾一截（committed 时就是盘上文件的末尾） */
  tail: string
}

/**
 * score.mjs 的入口形状：技能侧 `audio.mjs build` 执行 `mod.default || mod.score`。
 * 写成 `export function buildScore(S)`（真机 run 572a7c45）之类的入口时，文件能落盘、build 却不调用它——
 * 音轨看起来「写完了」，实际是空的。这是和 build.sh 里 `grep tone.wav` 同级的入口检查：
 * 只认一个标志，不解析代码，也不执行它。
 */
export function scoreModuleProblem(rel: string, text: string): string | null {
  const base = rel.replace(/\\/g, '/').split('/').pop()
  if (base !== 'score.mjs') return null
  const hasEntry =
    /export\s+default\b/.test(text) || /export\s+(?:async\s+)?function\s+score\s*\(/.test(text)
  if (hasEntry) return null
  return (
    'score.mjs 的入口必须是 `export default function score(S)`（技能侧按 `mod.default || mod.score` 调）：' +
    '写成 buildScore 或别的名字不会被调用。S 的 API：S.tempo / S.bar / S.load(file) / ' +
    'S.bus(name, {gain, reverb}).add(clip, atSec, {gain, pan}) / S.duck / S.chord / S.midi；' +
    '转场声部 whoosh / swoosh / swipe / reverseCymbal / riser / downlifter；' +
    '落点声部 thud / impact / boom / stab / chime / pop；' +
    '细节声部 click / tick / blip / glitch / vhs / paper / water / metal；' +
    '氛围声部 shimmer / drone / heartbeat。先 read_studio_file 读 starter 的同名文件照着写。'
  )
}

// ===== 断口检查：这份到底是写完了，还是写到一半被截断了 =====

/** 开括号 → 它的配对 */
const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
/** `/` 前面是这些字符时，它开的是正则字面量而不是除号 */
const REGEX_AFTER_CHAR = '(,=:[!&|?{};+-*%~^<>'
/** `/` 前面是这些词时同上（`return /re/.test(x)`） */
const REGEX_AFTER_WORD = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await'
])

const JS_EXT = /\.(?:m?js|cjs|jsx)$/i
const HTML_EXT = /\.html?$/i

interface Breakage {
  /** 断口在第几行（1 基）；0 = 只能说到文件末尾 */
  line: number
  what: string
}

function regexStart(prev: string, word: string): boolean {
  if (!prev) return true
  if (REGEX_AFTER_CHAR.includes(prev)) return true
  return REGEX_AFTER_WORD.has(word)
}

/**
 * JS 在文件末尾有没有「开着没收」的东西：括号、字符串、模板、块注释。
 * 只判**收口**不判语法：字符扫过一遍，跳过字符串 / 模板 / 注释 / 正则字面量里的括号
 * （合法代码里，括号不成对只可能出自这几处）。多出来的右括号**不判死**——那更可能是
 * 正则没认对而不是真断了，宁可放过，也不能拿误判去拦一份写得对的画面。
 */
function jsBreakage(text: string): Breakage | null {
  type Mode = 'code' | 'squote' | 'dquote' | 'tmpl' | 'line' | 'block' | 'regex'
  const stack: { ch: string; line: number }[] = []
  /** 进入模板 `${` 时记下当时栈的深度：`}` 收回来就退回模板里 */
  const tmpl: number[] = []
  let mode: Mode = 'code'
  let line = 1
  let opened = 0
  let prev = ''
  let word = ''
  let inClass = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const d = text[i + 1]
    if (c === '\n') line++
    if (mode === 'line') {
      if (c === '\n') mode = 'code'
      continue
    }
    if (mode === 'block') {
      if (c === '*' && d === '/') {
        mode = 'code'
        i++
      }
      continue
    }
    if (mode === 'squote' || mode === 'dquote') {
      if (c === '\\') {
        i++
        continue
      }
      if ((mode === 'squote' && c === "'") || (mode === 'dquote' && c === '"')) mode = 'code'
      continue
    }
    if (mode === 'regex') {
      if (c === '\\') {
        i++
        continue
      }
      if (c === '[') inClass = true
      else if (c === ']') inClass = false
      else if (c === '/' && !inClass) mode = 'code'
      // 正则不跨行：这一行都没收口，就当刚才那个 `/` 是除号，别把后面全当成正则
      else if (c === '\n') mode = 'code'
      continue
    }
    if (mode === 'tmpl') {
      if (c === '\\') {
        i++
        continue
      }
      if (c === '`') {
        mode = 'code'
        continue
      }
      if (c === '$' && d === '{') {
        tmpl.push(stack.length)
        stack.push({ ch: '{', line })
        mode = 'code'
        prev = '{'
        word = ''
        i++
        continue
      }
      continue
    }
    // 代码态
    if (c === '/' && d === '/') {
      mode = 'line'
      i++
      continue
    }
    if (c === '/' && d === '*') {
      mode = 'block'
      opened = line
      i++
      continue
    }
    if (c === "'" || c === '"') {
      mode = c === "'" ? 'squote' : 'dquote'
      opened = line
      continue
    }
    if (c === '`') {
      mode = 'tmpl'
      opened = line
      continue
    }
    if (c === '/' && regexStart(prev, word)) {
      mode = 'regex'
      inClass = false
      opened = line
      prev = '/'
      word = ''
      continue
    }
    if (c in PAIRS) {
      stack.push({ ch: c, line })
      prev = c
      word = ''
      continue
    }
    if (c === ')' || c === ']' || c === '}') {
      const top = stack[stack.length - 1]
      if (top && PAIRS[top.ch] === c) {
        if (c === '}' && tmpl.length > 0 && stack.length === tmpl[tmpl.length - 1] + 1) {
          tmpl.pop()
          stack.pop()
          mode = 'tmpl'
        } else stack.pop()
      }
      prev = c
      word = ''
      continue
    }
    if (/\s/.test(c)) continue
    if (/[\w$]/.test(c)) {
      word += c
      prev = c
      continue
    }
    word = ''
    prev = c
  }
  if (mode === 'squote' || mode === 'dquote') return { line: opened, what: '这处字符串没收引号' }
  if (mode === 'tmpl') return { line: opened, what: '这处模板字符串没收反引号' }
  if (mode === 'block') return { line: opened, what: '这处块注释没收 `*/`' }
  const top = stack[stack.length - 1]
  if (top) return { line: top.line, what: `这个 ${top.ch} 没等到配对的 ${PAIRS[top.ch]}` }
  return null
}

/** HTML 只看一件事：有 `<html` 却没有 `</html>`——starter 的每一份都以它收尾 */
function htmlBreakage(text: string): Breakage | null {
  if (!/<html[\s>]/i.test(text)) return null
  if (/<\/html\s*>/i.test(text)) return null
  return { line: 0, what: '没有 `</html>` 收尾' }
}

/**
 * 结构上的断口（不看语法，只看有没有收口）。
 * 为什么需要它：单条消息写不完的长文件会在输出上限处被截断，pi 会把那一批工具调用整个判死；
 * 但「续写」这件事过去没有入口——write_studio_file 只有整份覆盖，模型只能原样重发同一段又截断。
 * 现在有了 part 分段写，这道闸就负责「最后一段到底写完没有」。
 */
export function sourceBreakage(rel: string, text: string): Breakage | null {
  const base = rel.replace(/\\/g, '/').split('/').pop() ?? rel
  if (HTML_EXT.test(base)) return htmlBreakage(text)
  if (JS_EXT.test(base)) return jsBreakage(text)
  return null
}

/** 断口的人话（落盘前拒写时用；给的三条出路就是 part 的三个值） */
export function truncationProblem(rel: string, text: string): string | null {
  const b = sourceBreakage(rel, text)
  if (!b) return null
  const where = b.line > 0 ? `第 ${b.line} 行` : '文件末尾'
  return (
    `${rel} 只写了一半（${where}：${b.what}）——单条消息撞到输出上限会被截断，半份源码落盘只会让预览与出片一起坏。` +
    `改用分段写：part:'first' 写开头，part:'next' 续中段（可多次），part:'last' 写结尾；` +
    '只有 last 那一段会真落盘并过契约闸，中途断了盘上的文件不动。'
  )
}

/**
 * 写：整份覆盖（不是补丁——补丁要 diff 语义，那是解析画面代码的开始，围栏不接这个活）。
 * 先验文本（大小、`@media/` 引用、score.mjs 入口、断口）再落盘；落盘用 tmp + rename 的原子形（照 longform 的写法）。
 */
export function writeStudioFile(
  studioDir: string,
  rel: string,
  text: string,
  fence: StudioFence
): StudioFileWrite {
  const abs = resolveStudioSource(studioDir, rel, fence)
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > fence.rules.maxBytes) throw new Error(overCap(bytes, fence, rel, false))
  const trunc = truncationProblem(rel, text)
  if (trunc) throw new Error(trunc)
  const refProblem = mediaRefProblem(text, studioDir, abs)
  if (refProblem) throw new Error(refProblem)
  const moduleProblem = scoreModuleProblem(rel, text)
  if (moduleProblem) throw new Error(moduleProblem)
  requireBaseDir(studioDir, abs)
  const parent = dirname(abs)
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true })
  const previousBytes = existsSync(abs) ? statSync(abs).size : null
  const tmp = `${abs}.takeone-tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, abs)
  return { file: rel, bytes, lines: text.split('\n').length, previousBytes }
}

/**
 * `@media/x.wav` 是应用侧的素材引用（TTS 产物也走这个口径，见 store 的 mediaRefOf），
 * 技能工程里没人认它——写进 score.mjs 只会在 build 时报「文件找不到」，模型还得回头猜。
 * 这里在落盘前点名，并按**这个文件所在的位置**给出该用的相对前缀：audio/ 里的产物与 media/ 里的素材
 * 在应用侧同名一个口径，在技能工程里是两个目录，所以两个候选都列出来，不替它猜哪一个。
 */
export function mediaRefProblem(text: string, studioDir: string, filePath: string): string | null {
  const hit = /@media\/[^\s'"`,)]+/.exec(text)
  if (!hit) return null
  const name = hit[0].slice('@media/'.length)
  return (
    `技能工程里不认 @media/ 引用（那是应用侧的素材名）：把 ${hit[0]} 换成相对本文件的真实路径 —— ` +
    `audio/ 里的产物是 ${refPrefixFor(studioDir, filePath, 'audio')}${name}，` +
    `media/ 里的素材是 ${refPrefixFor(studioDir, filePath, 'media')}${name}。` +
    '工具返回的 studioRef 就是前者，直接抄它；长片章在 studio/long/chapters/<id>/ 下，前缀要多两层。'
  )
}
