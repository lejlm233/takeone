/**
 * 只读时间轴契约（界面回归，2026-11-05）。
 *
 * 定位：把技能工程 `studio/timeline.js` 里的**事实**（SHOTS / 旁白 / CUES / 总时长）
 * 静态解析成给 renderer 画时间轴的结构。这是 P0 红线的直接延续——画面代码不进应用运行时、
 * 不被打包、不被执行：这里只有正则与字符串切分，**没有 import / eval / new Function / vm**。
 *
 * 为什么不执行源码：技能工程是 AI 写出来的、每次建片都不同的 ES module，主进程去 import 它
 * 等于把不可信代码放进应用进程；而且它依赖浏览器侧的东西，本来也跑不起来。只读它的字面量即可。
 *
 * 兼容真机形态（2026-11-05 真机实测补的）：starter 与 AI 常把时间写成 `b(n)` 拍号、
 * 把旁白数组叫 `VO`、把段长写成 `dur` 而不是 `end`。这些都能静态求值，照认；
 * 算不出来的表达式（如 `b(4.5) + i * BEAT / 2`）**跳过并如实说明**，绝不编一个数。
 *
 * node-free：主进程、renderer、node:test 直吃，不碰 fs。
 */
import { z } from 'zod'

export const outlineShotSchema = z.object({
  id: z.string().min(1),
  t0: z.number().min(0),
  t1: z.number().min(0),
  label: z.string(),
  /** 这一镜的运镜 / 图形动作（取自本镜风格的 moves）；空串 = 没声明 */
  move: z.string().default(''),
  /** 这一镜的构图（如 "left-third" / "centered"）；空串 = 没声明 */
  composition: z.string().default(''),
  /** 混用时这一镜采用的 STYLE_SET 键；空串 = 归主风格（STYLE_LOCK） */
  style: z.string().default('')
})
export const outlineNarrationSchema = z.object({
  id: z.string().min(1),
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string(),
  /** 这句的配音文件名（audio/ 里的产物，如 vo-01.wav）。来源：score.mjs 的口播条目静态解析；null = 没对上 */
  audio: z.string().nullable().default(null)
})
export const outlineCueSchema = z.object({
  t: z.number().min(0),
  sfx: z.string().min(1)
})

/** 节拍器：BPM 必须显式写在 timeline.js 里，没写就是 null（不猜） */
export const outlineBeatSchema = z.object({
  bpm: z.number().min(1).max(400),
  beatSec: z.number().min(0),
  barSec: z.number().min(0),
  beatsPerBar: z.number().int().min(1).max(16)
})

/** BGM 轨：从 score.mjs 的 S.load(...) / { file, at, dur } 字面量静态读出，算不出的不画 */
export const outlineBgmTrackSchema = z.object({
  id: z.string().min(1),
  start: z.number().min(0),
  end: z.number().min(0),
  label: z.string()
})
export const outlineHoldSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
  label: z.string()
})
export const outlineDropSchema = z.object({
  t: z.number().min(0),
  label: z.string()
})

/**
 * 风格锁（P1 去模板化）：一份片子只认一个风格，且这个风格要落到具体值上。
 * 没有它，AI 最容易回到「默认卡片 + 弹入 + 通用转场」那套模板。
 */
export const outlineStyleLockSchema = z.object({
  /** 风格目录名（builtin-styles 的 slug），必须是选定的那一个 */
  slug: z.string().min(1),
  /** 色板：至少 3 个可直接引用的色值 */
  palette: z.array(z.string().min(1)).default([]),
  /** 字体：风格自己的字族，而不是 "sans-serif" 这类泛称 */
  type: z.array(z.string().min(1)).default([]),
  /** 字幕 / 旁白的排版口径（字号、位置、底色、断行） */
  subtitle: z.string().default(''),
  /** 这条片子允许的运动语法；分镜的 move 只能从这里取 */
  moves: z.array(z.string().min(1)).default([]),
  /** 这个风格的签名动作，必须在至少一个分镜里真的用到 */
  signature: z.string().default(''),
  /** 风格原生的转场（不是通用 fade / slide） */
  transitions: z.array(z.string().min(1)).default([])
})

/**
 * 混用风格（可选）：`STYLE_SET` 里的一项。
 * key 是分镜里 `style` 字段的值；其余字段与 STYLE_LOCK 同构，校验也走同一套。
 */
export const outlineStyleVariantSchema = outlineStyleLockSchema.extend({
  key: z.string().min(1)
})

/** 总时长的来路：写清楚是「读到的」还是「推的」，界面不假装精确 */
export const outlineTotalSourceSchema = z.enum(['annotation', 'dur', 'shots', 'fallback'])

export const studioOutlineSchema = z.object({
  /** 技能工程 / timeline.js 是否可读且有可画的区间 */
  available: z.boolean(),
  /** 不可用或降级时的一句人话，null = 一切正常 */
  reason: z.string().nullable(),
  source: z.enum(['timeline.js', 'none']),
  totalSec: z.number().min(0),
  totalSource: outlineTotalSourceSchema,
  fps: z.number().int().min(1).max(240),
  shots: z.array(outlineShotSchema),
  narration: z.array(outlineNarrationSchema),
  cues: z.array(outlineCueSchema),
  /** P0-D：节拍器 / BGM 轨 / 留白 / 落点。缺省值让老形状也能过契约，不算编数据 */
  beat: outlineBeatSchema.nullable().default(null),
  bgmTracks: z.array(outlineBgmTrackSchema).default([]),
  /** BGM 轨解析的提示（如「score.mjs 有 S.load 但解析不出轨表」）；null = 无话可说 */
  bgmNote: z.string().nullable().default(null),
  /** 音效轨解析的提示（CUES 里有展开/表达式被跳过时，显示数少于事实数）；null = 无话可说 */
  cueNote: z.string().nullable().default(null),
  /** 旁白轨解析的提示（NARRATION 里有条目却读不出 start/end 时，轨上空着但配音其实在）；null = 无话可说 */
  narrationNote: z.string().nullable().default(null),
  holds: z.array(outlineHoldSchema).default([]),
  drops: z.array(outlineDropSchema).default([]),
  /** 风格锁：null = timeline.js 没写 STYLE_LOCK（老工程 / 还没定风格） */
  styleLock: outlineStyleLockSchema.nullable().default(null),
  /** 混用风格：空数组 = 整片只有主风格（老工程路径，校验与展示都不变） */
  styleSet: z.array(outlineStyleVariantSchema).default([]),
  /** 是否已有成片可播（给监视器决定显示占位还是 <video>） */
  hasDeliverable: z.boolean()
})

export type StudioOutline = z.infer<typeof studioOutlineSchema>
export type OutlineShot = z.infer<typeof outlineShotSchema>
export type OutlineNarration = z.infer<typeof outlineNarrationSchema>
export type OutlineBeat = z.infer<typeof outlineBeatSchema>
export type OutlineBgmTrack = z.infer<typeof outlineBgmTrackSchema>
export type OutlineHold = z.infer<typeof outlineHoldSchema>
export type OutlineDrop = z.infer<typeof outlineDropSchema>
export type OutlineStyleLock = z.infer<typeof outlineStyleLockSchema>

/** 空的、可安全渲染的骨架：没 scaffold / 没 timeline.js / 解析失败都落这个形状 */
export function emptyOutline(reason: string | null): StudioOutline {
  return studioOutlineSchema.parse({
    available: false,
    reason,
    source: 'none',
    totalSec: 0,
    totalSource: 'fallback',
    fps: 30,
    shots: [],
    narration: [],
    cues: [],
    beat: null,
    bgmTracks: [],
    bgmNote: null,
    cueNote: null,
    narrationNote: null,
    holds: [],
    drops: [],
    styleLock: null,
    hasDeliverable: false
  })
}

/** 取 `export const NAME = ...` 之后、下一个 `export const` 之前的片段（技能模板每个常量独占一段） */
function exportBlock(text: string, name: string): string {
  const re = new RegExp(`export\\s+const\\s+${name}\\b`)
  const m = re.exec(text)
  if (!m) return ''
  const rest = text.slice(m.index + m[0].length)
  const next = rest.search(/export\s+const\s+/)
  return next >= 0 ? rest.slice(0, next) : rest
}

/**
 * 旁白数组块。除字面量 `export const NARRATION/VO = [...]` 外，还要认「RAW 数组 + map 导出」
 * 两段式：`const RAW_VO = [...]`（未导出）+ `export const VO = RAW_VO.map(v => ...)`——
 * 这是 tts_synthesize 词钟落盘后的惯用写法，2026-11-09 真机工程实测：只认字面量时旁白轨全空。
 * map 源数组可能是未导出的 const，所以回退匹配普通 `const SRC = ...` 声明。
 */
function narrationSourceBlock(text: string): string {
  for (const name of ['NARRATION', 'VO']) {
    const block = exportBlock(text, name)
    if (!block) continue
    const mapped = block.match(/=\s*([A-Za-z_$][\w$]*)\s*\.\s*map\s*\(/)
    if (!mapped) return block
    const src = mapped[1]
    const raw = new RegExp(`(?:export\\s+)?const\\s+${src}\\s*=`).exec(text)
    if (!raw) continue
    const rest = text.slice(raw.index + raw[0].length)
    const next = rest.search(/(?:export\s+)?const\s+/)
    const rawBlock = next >= 0 ? rest.slice(0, next) : rest
    if (rawBlock) return rawBlock
  }
  return ''
}

/** 数字字面量；`b(4)` / `DUR` 这类表达式交给 timeValue */
function numberLiteral(raw: string): number | null {
  const t = raw.trim()
  if (!/^\d+(?:\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** 引号里的字符串（单/双/反引号，不解析转义——技能源码里的标签不带引号嵌套） */
function quoted(raw: string): string | null {
  const m = raw.match(/^\s*(['"`])([\s\S]*?)\1/)
  return m ? m[2] : null
}

/** 一拍多少秒：BPM 必须显式写在源码里，不写就不猜（starter 固定 BPM=120） */
export function beatSecondsOf(text: string): number {
  const bpm = Number(text.match(/export\s+const\s+BPM\s*=\s*(\d+(?:\.\d+)?)/)?.[1] ?? 0)
  return bpm > 0 ? 60 / bpm : 0
}

/**
 * 只认四种能静态求值的写法：数字字面量、`b(n)` 拍号、`bar(n)` 小节号（barSec>0 才认）、
 * `DUR`（由调用方后补成总时长）。其余（变量、算术、函数调用）一律 null——
 * 宁可少画一条，也不编一个时间。2026-11-08 起 bar(n) 可求值（`BAR = BEAT * N` 是纯乘法，
 * parseBeat 早就读出了 barSec，只是此前认不出 bar(n) 这个写法——轨表被迫全写字面量）。
 */
export function timeValue(raw: string, beatSec: number, barSec = 0): number | null {
  const t = raw.trim()
  const literal = numberLiteral(t)
  if (literal !== null) return literal
  const b = t.match(/^b\(\s*(\d+(?:\.\d+)?)\s*\)$/)
  if (b && beatSec > 0) return Number(b[1]) * beatSec
  const bar = t.match(/^bar\(\s*(\d+(?:\.\d+)?)\s*\)$/)
  if (bar && barSec > 0) return Number(bar[1]) * barSec
  return null
}

/** 只取 `export const NAME = ...;` 的值部分：到第一个分号为止，不把后面的说明注释当数据 */
function exportValue(text: string, name: string): string {
  const m = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*([\\s\\S]*?);`).exec(text)
  return m ? m[1] : ''
}

/**
 * 节拍器：BPM 只在源码里显式写了才算；`BAR = BEAT * 4` 读倍数，没写就按 4 拍一小节
 * （技能模板固定这个口径，不凭空猜 BPM）。
 */
export function parseBeat(text: string): OutlineBeat | null {
  const bpm = Number(text.match(/export\s+const\s+BPM\s*=\s*(\d+(?:\.\d+)?)/)?.[1] ?? 0)
  if (!(bpm > 0)) return null
  const beatSec = 60 / bpm
  const per = Number(text.match(/export\s+const\s+BAR\s*=\s*BEAT\s*\*\s*(\d+)/)?.[1] ?? 4)
  const beatsPerBar = Number.isFinite(per) && per >= 1 && per <= 16 ? per : 4
  return { bpm, beatSec, barSec: beatSec * beatsPerBar, beatsPerBar }
}

/** HOLDS 是 [[起,止], ...]，DROPS 是 [b(n), ...]；只认数字与 b(n)/bar(n) 拍号，算不出的整条跳过 */
export function parseHoldsAndDrops(
  text: string,
  beatSec: number,
  barSec = 0
): { holds: OutlineHold[]; drops: OutlineDrop[] } {
  const holds: OutlineHold[] = []
  const holdRaw = exportValue(text, 'HOLDS')
  for (const m of holdRaw.matchAll(/\[\s*([^,[\]]+?)\s*,\s*([^,[\]]+?)\s*\]/g)) {
    const a = timeValue(m[1], beatSec, barSec)
    const b = timeValue(m[2], beatSec, barSec)
    if (a === null || b === null || b <= a) continue
    holds.push({ start: a, end: b, label: '留白' })
  }
  const drops: OutlineDrop[] = []
  const dropRaw = exportValue(text, 'DROPS')
  for (const m of dropRaw.matchAll(
    /b\(\s*(\d+(?:\.\d+)?)\s*\)|bar\(\s*(\d+(?:\.\d+)?)\s*\)|(?<![\w.])(\d+(?:\.\d+)?)(?![\w.])/g
  )) {
    const t =
      m[1] !== undefined
        ? Number(m[1]) * beatSec
        : m[2] !== undefined
          ? barSec > 0
            ? Number(m[2]) * barSec
            : null
          : timeValue(m[3], beatSec, barSec)
    if (t === null || !Number.isFinite(t) || t < 0 || (m[1] !== undefined && beatSec <= 0)) continue
    drops.push({ t, label: '落点' })
  }
  return { holds, drops }
}

/** 文件名像 BGM 才算一条轨：口播 / 音效 / 拟音不进 BGM 轨 */
function isBgmFile(file: string): boolean {
  return /(?:bgm|bed|soundtrack|music-bed)/i.test(file)
}

/**
 * score.mjs 的 BGM 轨：认三种真实写法——
 *   ① `const LOW_LAYER = { file: '../audio/bgm-low.wav', at: 0.0, dur: 18, gain: 1.0 }`（真机 P6-8 实测）
 *   ② `music.add(S.load('../audio/bgm-bed.wav'), 0, { gain: 1.0 })`：没写 dur 时借同文件里
 *      读到的最长显式 bed 长度；再没有就画到片尾（如实，不编短）。
 *   ③ 程序化合成 / 记谱式配乐（AI 造片的常见形态）：没有任何音频文件可认，但有明确的
 *      配乐总线 / 合成乐器调用——生成一条覆盖全片的「合成配乐」虚拟轨，如实告诉界面
 *      "这里有配乐，只是不是文件"。两类签名（2026-11-21 实战：《马桶》用 S.bus('mallet'/'bass')
 *      + S.mallet()/S.keys() 记谱，旧签名一条都不认，BGM 轨整条空、用户误以为没配乐）：
 *        · 配乐总线：music/bgm/bed/pad/score/synth 之外的乐器总线也算——
 *          drums/mallet/bass/bell/arp/lead/melody/perc/groove/rhythm/pluck。
 *          音效与旁白不算：sfx/voice/foley/dialog 总线不进签名。
 *        · 乐器调用：S.pad/chord/pluck/drone 与记谱乐器 S.mallet/keys。
 *          纯音效函数（S.tick/click/whoosh/pop/chime/swoosh）不进签名——
 *          只有音效总线的片子仍然不出轨（test/studio-beat-bgm.test.ts 钉住）。
 */
export function parseBgmTracks(
  text: string,
  beatSec: number,
  totalSec: number,
  barSec = 0
): OutlineBgmTrack[] {
  if (!text.trim()) return []
  const seen = new Set<string>()
  const tracks: OutlineBgmTrack[] = []
  let explicitDur: number | null = null
  const push = (file: string, at: number | null, dur: number | null): void => {
    const name = file.split('/').pop() ?? file
    if (!isBgmFile(name) || !name || seen.has(name)) return
    seen.add(name)
    const start = at ?? 0
    const len = dur ?? Math.max(0, totalSec - start)
    tracks.push({ id: name, start, end: start + len, label: name })
  }
  // ① 常量对象：显式写了 at / dur 的先收，顺手记下 bed 长度
  for (const m of text.matchAll(/const\s+\w+\s*=\s*\{([^}]*)\}/g)) {
    const body = m[1]
    const fm = body.match(/file:\s*(['"`][^'"`]+['"`])/)
    if (!fm) continue
    const file = quoted(fm[1]) ?? ''
    if (!isBgmFile(file)) continue
    const at = timeValue(body.match(/\bat:\s*([^,\n}]+)/)?.[1] ?? '0', beatSec, barSec)
    const dur = timeValue(body.match(/\bdur:\s*([^,\n}]+)/)?.[1] ?? '', beatSec, barSec)
    if (dur !== null && dur > 0) explicitDur = Math.max(explicitDur ?? 0, dur)
    push(file, at, dur)
  }
  // ①′ 数组字面量：`const X = [ {file…}, {…} ]`——分段配乐把多条 BGM 写成数组（2026-11-08 实战：
  // 幼儿园把六条写成 const BGM_LAYERS = [...]，只有单对象形状被认，BGM 轨整条消失且无提示）
  for (const arr of text.matchAll(/const\s+\w+\s*=\s*\[([^\]]*)\]/g)) {
    for (const obj of arr[1].matchAll(/\{([^}]*)\}/g)) {
      const body = obj[1]
      const fm = body.match(/file:\s*(['"`][^'"`]+['"`])/)
      if (!fm) continue
      const file = quoted(fm[1]) ?? ''
      if (!isBgmFile(file)) continue
      const at = timeValue(body.match(/\bat:\s*([^,\n}]+)/)?.[1] ?? '0', beatSec, barSec)
      const dur = timeValue(body.match(/\bdur:\s*([^,\n}]+)/)?.[1] ?? '', beatSec, barSec)
      if (dur !== null && dur > 0) explicitDur = Math.max(explicitDur ?? 0, dur)
      push(file, at, dur)
    }
  }
  // ② 直接 add(S.load('…bgm…'), at)：时长缺省时借 ① 读到的长度
  const before = tracks.length
  for (const m of text.matchAll(/\.add\(\s*S\.load\(\s*(['"`][^'"`]+['"`])\s*\)\s*,\s*([^,)]+)/g)) {
    const file = quoted(m[1]) ?? ''
    if (!isBgmFile(file)) continue
    push(file, timeValue(m[2], beatSec, barSec), explicitDur)
  }
  // ① 里的轨是在知道 explicitDur 之前建的，这里把「画到片尾」的那几条按读到的 bed 长度收一次
  if (explicitDur !== null) {
    for (const t of tracks.slice(0, before)) {
      if (t.end >= totalSec - 0.001 && t.start + explicitDur < t.end) t.end = t.start + explicitDur
    }
  }
  // ③ 程序化合成 / 记谱式配乐：配乐总线（乐器总线也算，见上方注释）或合成乐器调用，且没有文件型轨。
  //    覆盖全片；totalSec 还没读到（0）时画不出来，等成片时长到位后重解析自然补上。
  if (tracks.length === 0 && totalSec > 0) {
    const hasMusicBus = /S\.bus\(\s*(['"`])(?:music|bgm|bed|pad|score|synth|drums|mallet|bass|bell|arp|lead|melody|perc|groove|rhythm|pluck)\1/.test(text)
    const hasSynthVoices = /\bS\.(?:pad|chord|pluck|drone|mallet|keys)\s*\(/.test(text)
    if (hasMusicBus || hasSynthVoices)
      tracks.push({ id: 'procedural-bgm', start: 0, end: totalSec, label: '合成配乐' })
  }
  return tracks
}

/** 从一段文本里取某个数值字段的原文（到逗号 / 换行 / 右花括号为止）；键名可带引号 */
function field(block: string, name: string): string | null {
  const m = block.match(new RegExp(`\\b${name}["']?\\s*:\\s*([^,\\n}]+)`))
  return m ? m[1].trim() : null
}

/**
 * 切出数组块里的**顶层**对象字面量（跳过字符串、模板、注释与嵌套花括号）。
 *
 * 为什么不能靠「以 `id:` 打头」定位条目：字段顺序在真机工程里千变万化，手机卡顿三真相
 * 写成 `{ start, end, text }` 时旧解析一条都认不出来，旁白「有内容、轨道全空」。
 */
function topLevelObjects(block: string): string[] {
  const out: string[] = []
  let depth = 0
  let from = -1
  let quote: string | null = null
  for (let i = 0; i < block.length; i++) {
    const ch = block[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '/' && block[i + 1] === '/') {
      const nl = block.indexOf('\n', i)
      i = nl < 0 ? block.length : nl
      continue
    }
    if (ch === '/' && block[i + 1] === '*') {
      const close = block.indexOf('*/', i + 2)
      i = close < 0 ? block.length : close + 1
      continue
    }
    if (ch === '{') {
      if (depth === 0) from = i
      depth++
      continue
    }
    if (ch === '}') {
      depth--
      if (depth === 0 && from >= 0) {
        out.push(block.slice(from, i + 1))
        from = -1
      }
      if (depth < 0) depth = 0
    }
  }
  return out
}

/** 取字段里的字符串数组：`moves: ['push', 'wipe']`；只认引号字面量，表达式读不出（不编） */
function stringList(block: string, name: string): string[] {
  const m = new RegExp(`\\b${name}["']?\\s*:\\s*\\[([\\s\\S]*?)\\]`).exec(block)
  if (!m) return []
  return [...m[1].matchAll(/(['"`])([^'"`]*)\1/g)].map((x) => x[2].trim()).filter(Boolean)
}

/** 取字段里的字符串字面量：整段引号内容（含逗号，如 subtitle: "bottom, 32px"） */
function stringField(block: string, name: string): string {
  const m = new RegExp("\\b" + name + "[\"']?\\s*:\\s*(['\"`])([\\s\\S]*?)\\1").exec(block)
  return m ? m[2] : ''
}

/**
 * STYLE_LOCK：一份片子只认一个风格（P1 去模板化）。
 * 只读 `export const STYLE_LOCK = { ... }` 里的字面量；缺字段给空值，让 preflight 如实报缺什么。
 */
export function parseStyleLock(text: string): OutlineStyleLock | null {
  const block = exportBlock(text, 'STYLE_LOCK')
  if (!block) return null
  const lock = {
    slug: stringField(block, 'slug'),
    palette: stringList(block, 'palette'),
    type: stringList(block, 'type'),
    subtitle: stringField(block, 'subtitle'),
    moves: stringList(block, 'moves'),
    signature: stringField(block, 'signature'),
    transitions: stringList(block, 'transitions')
  }
  return lock
}

/**
 * STYLE_SET（可选）：按镜头混用的风格注册表。
 *
 * 形状必须是字面量对象：`export const STYLE_SET = { scene: { slug, palette, ... }, grid: { ... } };`
 * key 就是分镜 `style` 字段的值。这里只读文本、不执行——读不出来就当没有，
 * 让 preflight 如实报「声明了 STYLE_SET 却一条都读不出来」，绝不给一个空壳假装通过。
 */
export function parseStyleSet(text: string): Array<OutlineStyleLock & { key: string }> {
  const at = liveDeclarationIndex(text, 'STYLE_SET')
  if (at < 0) return []
  const rest = text.slice(at + (/(?:export\s+const\s+STYLE_SET\b)/.exec(text.slice(at))?.[0].length ?? 0))
  const next = rest.search(/export\s+const\s+/)
  const block = next >= 0 ? rest.slice(0, next) : rest
  const entries = styleSetEntries(block)
  return entries.map(({ key, block: body }) => ({
    key,
    slug: stringField(body, 'slug'),
    palette: stringList(body, 'palette'),
    type: stringList(body, 'type'),
    subtitle: stringField(body, 'subtitle'),
    moves: stringList(body, 'moves'),
    signature: stringField(body, 'signature'),
    transitions: stringList(body, 'transitions')
  }))
}

/** STYLE_SET 是否真的被声明了（注释里的示例不算：AI 很爱留一段注掉的样例） */
export function hasStyleSetDeclaration(text: string): boolean {
  return liveDeclarationIndex(text, 'STYLE_SET') >= 0
}

/** 找到第一条不在注释里的 `export const NAME`；-1 = 没有 */
function liveDeclarationIndex(text: string, name: string): number {
  const re = new RegExp(`export\\s+const\\s+${name}\\b`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const lineStart = text.lastIndexOf('\n', m.index) + 1
    if (text.slice(lineStart, m.index).includes('//')) continue
    const open = text.lastIndexOf('/*', m.index)
    const close = text.lastIndexOf('*/', m.index)
    if (open > close) continue
    return m.index
  }
  return -1
}

/** `STYLE_SET` 顶层条目：{ key: { ... } } 的 key 与对象原文（跳过字符串 / 注释 / 嵌套） */
function styleSetEntries(block: string): Array<{ key: string; block: string }> {
  const start = block.indexOf('{')
  if (start < 0) return []
  const out: Array<{ key: string; block: string }> = []
  let depth = 0
  let quote: string | null = null
  let open = -1
  let key = ''
  for (let i = start; i < block.length; i++) {
    const ch = block[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '/' && block[i + 1] === '/') {
      const nl = block.indexOf('\n', i)
      i = nl < 0 ? block.length : nl
      continue
    }
    if (ch === '{') {
      depth++
      if (depth === 2) {
        open = i
        key = keyBefore(block, i)
      }
    } else if (ch === '}') {
      if (depth === 2 && open >= 0) out.push({ key, block: block.slice(open, i + 1) })
      depth = Math.max(0, depth - 1)
      if (depth === 0) break
    }
  }
  return out.filter((e) => e.key)
}

/** 从 `{` 往前取键名：支持 `scene:` 与 `'scene':` 两种写法 */
function keyBefore(s: string, at: number): string {
  let i = at - 1
  while (i >= 0 && /\s/.test(s[i])) i--
  if (s[i] === ':') i--
  while (i >= 0 && /\s/.test(s[i])) i--
  if (i < 0) return ''
  if (s[i] === "'" || s[i] === '"' || s[i] === '`') {
    const q = s[i]
    let j = i - 1
    while (j >= 0 && s[j] !== q) j--
    return j >= 0 ? s.slice(j + 1, i) : ''
  }
  let j = i
  while (j >= 0 && /[A-Za-z0-9_$]/.test(s[j])) j--
  return s.slice(j + 1, i + 1)
}

/** 每个镜头的 move / composition / style（字段顺序无关，值必须是引号字面量） */
function shotExtras(
  shotsBlock: string
): Map<string, { move: string; composition: string; style: string }> {
  const out = new Map<string, { move: string; composition: string; style: string }>()
  for (const seg of topLevelObjects(shotsBlock)) {
    const idRaw = seg.match(/\bid["']?\s*:\s*(['"`][^'"`]+['"`])/)?.[1]
    const id = idRaw ? quoted(idRaw) : null
    if (!id) continue
    out.set(id, {
      move: stringField(seg, 'move'),
      composition: stringField(seg, 'composition'),
      style: stringField(seg, 'style')
    })
  }
  return out
}

/**
 * 总时长按「可信度从高到低」取： * 1. 头部注释 `全片 20.000s`（技能自己写的口径）；
 * 2. `export const DUR = 20` 纯数字，或 `DUR = b(40)` 且能读到 BPM；
 * 3. SHOTS 里最大的可算 t1；
 * 4. 都没有就给 0，界面改用成片 <video> 的 duration。
 */
export function parseTimelineTotal(
  text: string,
  shotEnds: number[]
): { totalSec: number; totalSource: z.infer<typeof outlineTotalSourceSchema> } {
  const annotation = text.match(/全片\s*(\d+(?:\.\d+)?)\s*s/i)
  if (annotation) {
    const n = Number(annotation[1])
    if (n > 0) return { totalSec: n, totalSource: 'annotation' }
  }
  const beatSec = beatSecondsOf(text)
  const barSec =
    beatSec * Number(text.match(/export\s+const\s+BAR\s*=\s*BEAT\s*\*\s*(\d+)/)?.[1] ?? 4)
  const durRaw = text.match(/export\s+const\s+DUR\s*=\s*([^;\n]+)/)?.[1]?.trim()
  if (durRaw) {
    const n = timeValue(durRaw, beatSec, barSec)
    if (n !== null && n > 0) return { totalSec: n, totalSource: 'dur' }
  }
  const max = shotEnds.length > 0 ? Math.max(...shotEnds) : 0
  if (max > 0) return { totalSec: max, totalSource: 'shots' }
  return { totalSec: 0, totalSource: 'fallback' }
}

/** 文件名像口播才进旁白轨：BGM / 音效 / 拟音不冒充旁白 */
/** 口播判定共享给 vo-draft（VO 草稿自动收集时用同一个口径，不许两处漂移） */
export function isVoFile(file: string): boolean {
  return !isBgmFile(file) && /(?:vo[-_ ]?\d|voice|narration|vocal|dub|tts|口播)/i.test(file)
}

/**
 * 旁白兜底：timeline.js 没写 NARRATION/VO 数组时，从 score.mjs 的口播条目静态读——
 * AI 造片的常态是词钟挂在 score.mjs 的 `{ file: '../audio/vo-01.wav', at, dur }` 上
 * （真机 E2E 工程实测）：只要配音在，旁白轨就不该是空的。只认能算出 at 与 dur 的段。
 */
export function parseVoNarration(
  scoreText: string,
  beatSec: number,
  barSec = 0
): OutlineNarration[] {
  if (!scoreText.trim()) return []
  const segs = new Map<string, OutlineNarration>()
  for (const m of scoreText.matchAll(/\{([^{}]*)\}/g)) {
    const body = m[1]
    const fm = body.match(/file:\s*(['"`][^'"`]+['"`])/)
    if (!fm) continue
    const file = quoted(fm[1]) ?? ''
    const name = file.split('/').pop() ?? file
    if (!name || !isVoFile(name)) continue
    const at = timeValue(body.match(/\bat:\s*([^,\n}]+)/)?.[1] ?? '', beatSec, barSec)
    const dur = timeValue(body.match(/\bdur:\s*([^,\n}]+)/)?.[1] ?? '', beatSec, barSec)
    if (at === null || dur === null || dur <= 0 || at < 0) continue
    if (segs.has(name)) continue
    segs.set(name, { id: name, start: at, end: at + dur, text: '', audio: name })
  }
  return [...segs.values()].sort((a, b) => a.start - b.start)
}

/**
 * 旁白句与配音文件的关联（2026-11-08：旁白卡拖进指令框要带着配音文件与文案，先得知道句对应哪个文件）。
 * 事实源是 score.mjs 的口播条目 `{ file: '../audio/vo-01.wav', at: 8.5 }`——静态正则抽出来，
 * 按命名（vo-01 对 v01 / 01）与落位（at 约等于 start，±0.15s）两种口径配对，都对不上的不硬凑（audio=null）。
 * node-free：只读 score.mjs 原文，不碰 fs。
 */
export function attachVoAudio(
  scoreText: string,
  /** 调用方手里的旁白草稿：zod parse 之前还没有 audio 字段，这里就地补 */
  narration: { id: string; start: number; end: number; text: string; audio?: string | null }[],
  beatSec: number,
  barSec = 0
): void {
  if (!scoreText.trim() || narration.length === 0) return
  const entries: { name: string; at: number | null }[] = []
  for (const m of scoreText.matchAll(/\{([^{}]*)\}/g)) {
    const fm = m[1].match(/file:\s*(['"`][^'"`]+['"`])/)
    if (!fm) continue
    const file = quoted(fm[1]) ?? ''
    const name = file.split('/').pop() ?? file
    if (!name || !isVoFile(name)) continue
    const at = timeValue(m[1].match(/\bat:\s*([^,\n}]+)/)?.[1] ?? '', beatSec, barSec)
    entries.push({ name, at })
  }
  if (entries.length === 0) return
  const normName = (n: string): string =>
    n
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/^(?:vo|tts|narration)[-_. ]?/i, '')
      .toLowerCase()
  const normId = (id: string): string => id.replace(/^v/i, '').toLowerCase()
  const used = new Set<string>()
  for (const n of narration) {
    const hit = entries.find(
      (e) =>
        !used.has(e.name) &&
        (normName(e.name) === normId(n.id) || normName(e.name) === n.id.toLowerCase())
    )
    if (hit) {
      used.add(hit.name)
      n.audio = hit.name
    }
  }
  for (const n of narration) {
    if (n.audio) continue
    const hit = entries.find(
      (e) => e.at !== null && !used.has(e.name) && Math.abs(e.at - n.start) <= 0.15
    )
    if (hit) {
      used.add(hit.name)
      n.audio = hit.name
    }
  }
}

/** 从 timeline.js 的纯文本里解析出时间轴事实；scoreText 是可选的 score.mjs 原文（同样只读不执行） */
export function parseTimelineSource(
  text: string,
  scoreText = ''
): Omit<StudioOutline, 'hasDeliverable'> {
  const beatSec = beatSecondsOf(text)
  // 节拍器提前解析：barSec 让 bar(n) 也能静态求值（BAR = BEAT * N 是纯乘法）
  const beat = parseBeat(text)
  const barSec = beat?.barSec ?? 0
  const shotsBlock = exportBlock(text, 'SHOTS')
  // t0 / t1 允许 `b(4)`、`bar(2)`、`DUR` 这类表达式；正则只取到逗号或右花括号之前，不吞后面的对象
  // 键名允许带引号（`{"id":…,"t0":…}`）：长片脚本 build-long.mjs 用 JSON.stringify 写章时间轴，
  // AI 也会照那个形状抄。语义一样，读不出来就去怪写法，只会逼它再猜一次。
  const strictShots = [
    ...shotsBlock.matchAll(
      /\{\s*["']?id["']?\s*:\s*(['"`][^'"`]+['"`])\s*,\s*["']?t0["']?\s*:\s*([^,}]+?)\s*,\s*["']?t1["']?\s*:\s*([^,}]+?)\s*\}/g
    )
  ].map((m) => ({
    id: quoted(m[1]) ?? m[1],
    t0: timeValue(m[2], beatSec, barSec),
    t1: timeValue(m[3], beatSec, barSec),
    isDur: m[3].trim() === 'DUR'
  }))
  /**
   * 宽松形状：镜头对象还带 kind / asset / focus / at 这类字段时（实拍混剪的常态——每镜要声明
   * 用哪段素材、从第几秒入、往哪构图），t1 后面还有逗号，上面的严格正则一条都匹配不到，
   * 60 条镜头全部落空，available 判成 false，整条时间轴显示为空（2026-11-11 实拍混剪工程实测）。
   * 这里按顶层对象切分后单独取 id / t0 / t1 三个字段，字段顺序与多余字段都不再影响。
   * 只有切分出的镜头比严格解更多时才采用，避免改变既有形状的行为。
   */
  const looseShots = [...shotsBlock.matchAll(/\{[^{}]*\}/g)].flatMap((m) => {
    const seg = m[0]
    const idRaw = seg.match(/\bid["']?\s*:\s*(['"`][^'"`]+['"`])/)?.[1]
    const t0Raw = seg.match(/\bt0["']?\s*:\s*([^,}]+)/)?.[1]
    const t1Raw = seg.match(/\bt1["']?\s*:\s*([^,}]+)/)?.[1]
    if (!idRaw || t0Raw === undefined || t1Raw === undefined) return []
    const t0 = t0Raw.trim()
    const t1 = t1Raw.trim()
    return [
      {
        id: quoted(idRaw) ?? idRaw,
        t0: timeValue(t0, beatSec, barSec),
        t1: timeValue(t1, beatSec, barSec),
        isDur: t1 === 'DUR'
      }
    ]
  })
  const rawShots = looseShots.length > strictShots.length ? looseShots : strictShots

  const knownEnds = rawShots.map((s) => s.t1).filter((n): n is number => n !== null)
  const { totalSec, totalSource } = parseTimelineTotal(text, knownEnds)
  const extras = shotExtras(shotsBlock)
  const shots: OutlineShot[] = rawShots
    .filter((s) => s.id && s.t0 !== null)
    .map((s) => ({
      id: s.id,
      t0: s.t0 as number,
      // `t1: DUR` 用总时长补；其它算不出来的与 t0 同点（界面画成最小宽度），不假装知道
      t1: s.t1 ?? (s.isDur && totalSec > (s.t0 as number) ? totalSec : (s.t0 as number)),
      label: s.id,
      move: extras.get(s.id)?.move ?? '',
      composition: extras.get(s.id)?.composition ?? '',
      style: extras.get(s.id)?.style ?? ''
    }))

  // 旁白数组：技能模板叫 NARRATION，AI 常写成 VO；段可能是 start/end，也可能是 start/dur。
  // 也认 `const RAW_VO = [...] + export const VO = RAW_VO.map(...)` 两段式（词钟落盘的惯用写法）。
  // 都没有时从 score.mjs 的口播文件条目兜底（有配音就该有旁白轨，哪怕没写字幕文案）。
  const narBlock = narrationSourceBlock(text)
  // 2026-11-16 真机：手机卡顿三真相把六句旁白写成 `{ start, end, text }`（没有 id），
  // 旧口径只认 `{ id: ...` 打头的条目，于是旁白「有内容、轨道全空」——与前三版契约漏掉的
  // 是同一个病：**解析器比事实窄，缺口又不报错**。现在按顶层对象切分，id 缺省按 n1..nN 编号。
  let narration: OutlineNarration[] = topLevelObjects(narBlock).flatMap((seg, i) => {
    const start = timeValue(field(seg, 'start') ?? '', beatSec, barSec)
    const endRaw = field(seg, 'end')
    const durRaw = field(seg, 'dur')
    let end = endRaw === null ? null : timeValue(endRaw, beatSec, barSec)
    if (end === null && durRaw !== null && start !== null) {
      const d = timeValue(durRaw, beatSec, barSec)
      if (d !== null) end = start + d
    }
    if (start === null || end === null) return []
    const textMatch = seg.match(/\btext:\s*(['"`][^'"`]*['"`])/)
    const idRaw = field(seg, 'id')
    const id = (idRaw === null ? null : quoted(idRaw)) ?? `n${String(i + 1)}`
    return [{ id, start, end, text: textMatch ? (quoted(textMatch[1]) ?? '') : '', audio: null }]
  })
  if (narration.length === 0) narration = parseVoNarration(scoreText, beatSec, barSec)
  attachVoAudio(scoreText, narration, beatSec, barSec)
  // 静默失败的显式化（与 cueNote / bgmNote 同思路）：NARRATION 里有对象、轨上一句没有，
  // 说明字段或时间写法静态算不了——配音文件可能已经合成好了，人却看到空轨。别再让它沉默。
  const narDeclared = topLevelObjects(narBlock).length
  const narrationNote =
    narDeclared > narration.length
      ? `NARRATION 里写了 ${narDeclared} 段，只解析出 ${narration.length} 段上轨：每段要能静态读出 start 与 end（或 start + dur），值是数字秒或 b(n) / bar(n)；text 用字面量字符串。id 可以省略（省略就按 n1、n2 编号）。混音用的是 timeline.js / score.mjs 的全部旁白，轨上看到的不是全部`
      : null

  const cueBlock = exportBlock(text, 'CUES')
  const cues = [
    ...cueBlock.matchAll(
      /\{\s*["']?t["']?\s*:\s*([^,}]+?)\s*,\s*["']?sfx["']?\s*:\s*(['"`][^'"`]+['"`])/g
    )
  ]
    .map((m) => ({ t: timeValue(m[1], beatSec, barSec), sfx: quoted(m[2]) ?? m[2] }))
    .filter((c): c is { t: number; sfx: string } => c.t !== null && c.sfx.length > 0)
  // 静默失败的显式化（与 bgmNote 同思路）：CUES 里有 `...展开` 或被跳过的条目时，
  // 音效轨显示的只是事实的子集——而混音侧执行的是全量 CUES，显示不全比没有更危险。
  const cueEntryCount = [...cueBlock.matchAll(/\bsfx["']?\s*:/g)].length
  const cueSpread = /\.\.\.\s*[A-Za-z_$]/.test(cueBlock)
  const cueNote =
    cueBlock && (cueSpread || cueEntryCount > cues.length)
      ? `CUES 里可见 ${cueEntryCount} 处音效条目，只解析出 ${cues.length} 条上轨：三个点的展开（...CUTS）、变量与表达式时间不进静态解析（只认 { t: 数字, sfx: '字面量' }）。混音执行的是全量 CUES，轨上看到的不是全部；把每条字面量直接写进 CUES 数组即可`
      : null

  const fps = Number(text.match(/export\s+const\s+FPS\s*=\s*(\d+)/)?.[1] ?? 30)
  // P0-D：节拍 / 留白 / 落点来自 timeline.js，BGM 轨来自 score.mjs；算不出的字段留空，不编
  const { holds, drops } = parseHoldsAndDrops(text, beatSec, barSec)
  const bgmTracks = parseBgmTracks(scoreText, beatSec, totalSec, barSec)
  // 静默失败的显式化：score.mjs 明明在 load 音频、却一条 BGM 轨都没解析出来——
  // 十有八九是轨表写法不被静态读取支持（变量引用 / 展开），给一句能直接照改的提示
  const bgmNote =
    bgmTracks.length === 0 && /\bS\.load\(/.test(scoreText)
      ? 'score.mjs 里有 S.load(...) 但解析不出 BGM 轨：轨表只认 `const X = { file, at, dur }` 单对象或 `const X = [ {…}, {…} ]` 数组字面量；通过变量引用（S.load(L.file)）或展开（[...A]）写的轨读不出来，把字面量补回 LAYERS 里即可'
      : null
  const available = shots.length > 0 || narration.length > 0
  let reason: string | null = null
  if (!available) {
    if (shotsBlock && rawShots.length > 0) {
      reason = '时间轴里的时间写法读不出来（只认数字与 b(n)/bar(n) 拍号），可以让 AI 改成字面量秒数'
    } else if (shotsBlock && /\{/.test(shotsBlock)) {
      // 有镜头对象却零条上轨：不是没写，是字段读不出来。别让人以为是空工程。
      reason =
        'SHOTS 里有镜头对象，但读不到 id / t0 / t1 三个字段（字段名要完全一致，时间要能静态求值），让 AI 按 `{ id, t0, t1 }` 补齐'
    } else {
      reason = '技能工程里还没有可读的镜头与旁白，让 AI 先写 timeline.js'
    }
  } else if (totalSource === 'fallback') {
    reason = '没读到总时长，时间轴按成片实际时长显示'
  }
  return studioOutlineSchema.omit({ hasDeliverable: true }).parse({
    available,
    reason,
    source: available ? 'timeline.js' : 'none',
    totalSec,
    totalSource,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
    shots,
    narration,
    cues,
    beat,
    bgmTracks,
    bgmNote,
    cueNote,
    narrationNote,
    holds,
    drops,
    styleLock: parseStyleLock(text),
    styleSet: parseStyleSet(text)
  })
}

// ===== 封面文案（cover.js 的静态读法，2026-11-12）=====

/**
 * 封面文案的结构化读法。**只读文本、绝不 import / eval 画面源码**（P0 红线，与时间轴解析同一纪律）。
 *
 * 为什么需要它：封面是第二份画面源码，`window.COVER` 里那几个字段才是「封面上写了什么」的唯一事实。
 * 用户问「封面现在写的什么」、AI 想改文案前先看一眼现状，都不能靠截图认字——OCR 会漏、会给错。
 * 解析不到就返回 null（比如封面被写成了别处的变量拼装），调用方如实说「读不出来，让 AI 打开看」。
 */
export const coverCopySchema = z.object({
  kicker: z.string().default(''),
  title: z.string().default(''),
  subtitle: z.string().default(''),
  foot: z.string().default(''),
  accent: z.string().default(''),
  bg: z.string().default(''),
  ink: z.string().default(''),
  dim: z.string().default('')
})
export type CoverCopy = z.infer<typeof coverCopySchema>

/** 从 cover.js 原文里捞出 COVER 对象；键缺失给空串（不猜、不编默认文案） */
export function parseCoverSource(text: string): CoverCopy | null {
  // 只认 `const COVER = { ... }` 的字面量块：边界取到第一个行首 `}`，够用且不会吞掉后面的绘制代码
  const block = /(?:const|let|var)\s+COVER\s*=\s*\{([\s\S]*?)\n\}/.exec(text)
  if (!block) return null
  const body = block[1]
  const pick = (key: string): string => {
    const m = new RegExp(`(?:^|[,{\\s])${key}\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`).exec(body)
    return m ? m[2] : ''
  }
  return coverCopySchema.parse({
    kicker: pick('kicker'),
    title: pick('title'),
    subtitle: pick('subtitle'),
    foot: pick('foot'),
    accent: pick('accent'),
    bg: pick('bg'),
    ink: pick('ink'),
    dim: pick('dim')
  })
}
