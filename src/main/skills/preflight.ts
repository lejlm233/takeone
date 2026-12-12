/**
 * 出片前体检：把「靠肉眼在成片里才发现」的几类错误，提前到按一次按钮就能看全。
 *
 * 每一条检查都对应一次真实踩坑（2026-11-11 实拍混剪）：
 * - 帧数不够：timeline 说 2 秒、clips 目录只有 30 帧，成片后段画面是停住的；
 * - 素材比例：竖屏源（rotation=90）被强制 scale 到 16:9，人被压扁，且 ffmpeg 写的
 *   81:256 SAR 让播放器看着正常、浏览器看着是扁的；
 * - 引用落空：时间轴指向一个 media/ 里没有的文件，渲染到那里才发现是黑帧；
 * - 时间轴空洞：两个镜头之间空 0.4 秒，那几帧就是上一帧冻在那里。
 *
 * 只读、不写盘、不动源码。检查不出来就老实说跳过，不假装通过。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseTimelineSource } from '../../shared/studio-outline.ts'
import { TIMELINE_SHAPE_HINT } from '../../shared/timeline-contract.ts'

export type PreflightStatus = 'pass' | 'warn' | 'fail'
export interface PreflightCheck {
  id: string
  label: string
  status: PreflightStatus
  detail: string
}
export interface PreflightReport {
  ok: boolean
  totalSec: number
  fps: number
  width: number | null
  height: number | null
  checks: PreflightCheck[]
  /** 一句话结论，直接给人和 AI 看 */
  verdict: string
}

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv'])
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])

/** 音效按「画面里发生了什么」分家族：整片只有一种家族，听起来就是一串同质打击 */
function sfxFamily(sfx: string): string {
  const s = sfx.toLowerCase()
  if (/^(impact|thud|boom|stab|sub|bass|drop)$/.test(s)) return 'low'
  if (/^(whoosh|swoosh|swipe|riser|sweep|transition|whip)$/.test(s)) return 'move'
  if (/^(chime|pop|tick|click|blip|bell|ping|type)$/.test(s)) return 'info'
  if (/^(vhs|glitch|paper|water|metal|grain|noise|scratch|static)$/.test(s)) return 'texture'
  if (/^(shimmer|drone|heartbeat|air|room|pad|hum)$/.test(s)) return 'bed'
  return 'other'
}

/** 合并区间后的覆盖时长：配乐轨之间可能重叠，简单相加会虚报铺底 */
function unionSeconds(spans: [number, number][]): number {
  const sorted = spans
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  let total = 0
  let from = Number.NaN
  let to = Number.NaN
  for (const [a, b] of sorted) {
    if (!Number.isFinite(from)) {
      from = a
      to = b
    } else if (a <= to) {
      to = Math.max(to, b)
    } else {
      total += to - from
      from = a
      to = b
    }
  }
  if (Number.isFinite(from)) total += to - from
  return total
}

/** JPEG 里的宽高在 SOF 段，跳过 EXIF 直接找：不引入图像库只为读两个数字 */
function jpegSize(abs: string): { w: number; h: number } | null {
  let buf: Buffer
  try {
    buf = readFileSync(abs)
  } catch {
    return null
  }
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++
      continue
    }
    const marker = buf[i + 1]
    // SOF0..SOF15，排除 DHT(C4) / JPG(C8) / DAC(CC) 这三个同段位的非 SOF
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    const len = buf.readUInt16BE(i + 2)
    if (len < 2) return null
    // 段长字段本身就含那两个字节，所以下一段起点是 i + len（不是 i + 2 + len）
    i += len
  }
  return null
}

/** 从 SHOTS 块里抠出 id -> asset：与界面解析同一口径（按顶层对象切分，不管字段顺序） */
function shotAssets(text: string): Map<string, string> {
  const out = new Map<string, string>()
  const start = text.indexOf('SHOTS')
  if (start < 0) return out
  const block = text.slice(start)
  for (const m of block.matchAll(/\{[^{}]*\}/g)) {
    const seg = m[0]
    const id = seg.match(/\bid:\s*(['"`])([\w.-]+)\1/)?.[2]
    const asset = seg.match(/\basset:\s*(['"`])([^'"`]+)\1/)?.[2]
    if (id && asset) out.set(id, asset)
  }
  return out
}

function countFrames(dir: string): number {
  try {
    return readdirSync(dir).filter((n) => IMAGE_EXT.has(extname(n).toLowerCase())).length
  } catch {
    return 0
  }
}

/** 视频的比例标记：rotation 说明是竖屏源，SAR 不是 1 说明像素被拉伸过 */
/**
 * 第一个「顶层」await 的位置：注释、字符串、函数体里的 await 都不算。
 * AI 常在契约上方写一句「必须在顶层 await 之前挂好」——把它当真 await 会误伤正确写法。
 */
function topLevelAwaitIndex(src: string): number {
  let depth = 0
  let i = 0
  let quote: '"' | "'" | '`' | null = null
  let line = false
  let block = false
  while (i < src.length) {
    const c = src[i]
    const n = src[i + 1]
    if (line) {
      if (c === '\n') line = false
      i++
      continue
    }
    if (block) {
      if (c === '*' && n === '/') {
        block = false
        i += 2
      } else i++
      continue
    }
    if (quote) {
      if (c === '\\') {
        i += 2
        continue
      }
      if (c === quote) quote = null
      i++
      continue
    }
    if (c === '/' && n === '/') {
      line = true
      i += 2
      continue
    }
    if (c === '/' && n === '*') {
      block = true
      i += 2
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c
      i++
      continue
    }
    if (c === '{') {
      depth++
      i++
      continue
    }
    if (c === '}') {
      depth = Math.max(0, depth - 1)
      i++
      continue
    }
    if (depth === 0 && c === 'a' && /^await\b/.test(src.slice(i))) return i
    i++
  }
  return -1
}

function videoAspect(
  ffprobe: string,
  abs: string
): { sar: number | null; rotation: number } | null {
  const r = spawnSync(
    ffprobe,
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=sample_aspect_ratio',
      '-show_entries',
      'stream_side_data=rotation',
      '-of',
      'default=nw=1',
      abs
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  if (r.status !== 0) return null
  let sar: number | null = null
  let rotation = 0
  for (const line of (r.stdout ?? '').split('\n')) {
    const [k, v] = line.split('=').map((s) => s.trim())
    if (k === 'sample_aspect_ratio' && v && v.includes(':')) {
      const [n, d] = v.split(':').map(Number)
      if (Number.isFinite(n) && Number.isFinite(d) && d > 0) sar = n / d
    }
    if (k === 'rotation' && v) {
      const n = Number(v)
      if (Number.isFinite(n)) rotation = n
    }
  }
  return { sar, rotation }
}

export function runPreflight(opts: {
  projectDir: string
  /** 技能工程绝对目录（studio.dir 展开后的路径） */
  studioAbs: string
  /** 成片画幅 '1920x1080'；用来判断素材方向是否与画幅打架 */
  size: string
  ffprobe: string
  fps?: number
}): PreflightReport {
  const checks: PreflightCheck[] = []
  const push = (id: string, label: string, status: PreflightStatus, detail: string): void => {
    checks.push({ id, label, status, detail })
  }
  const [rawW, rawH] = opts.size.split('x').map(Number)
  const width = Number.isFinite(rawW) ? rawW : null
  const height = Number.isFinite(rawH) ? rawH : null
  const studio = opts.studioAbs

  const timelineFile = join(studio, 'timeline.js')
  if (!existsSync(timelineFile)) {
    push('timeline', '时间轴源码', 'fail', `找不到 timeline.js：工程还没 scaffold`)
    return {
      ok: false,
      totalSec: 0,
      fps: opts.fps ?? 0,
      width,
      height,
      checks,
      verdict: '工程里还没有时间轴，先 scaffold 再谈出片'
    }
  }

  const text = readFileSync(timelineFile, 'utf8')
  const scoreFile = join(studio, 'score.mjs')
  const outline = parseTimelineSource(
    text,
    existsSync(scoreFile) ? readFileSync(scoreFile, 'utf8') : ''
  )
  const fps = opts.fps && opts.fps > 0 ? opts.fps : outline.fps

  /**
   * 预览契约（真实踩坑）：宿主在模块求值期就读 window.render / window.DUR。
   * AI 常把它俩挂到顶层 `await document.fonts.ready` 之后——第一帧能画出来，
   * 但宿主拿到 undefined，点击播放推不动；用户不说"不能播放"它永远不自知。
   */
  const indexFile = join(studio, 'index.html')
  if (!existsSync(indexFile)) {
    push('preview-contract', '预览契约', 'fail', '找不到 index.html：宿主拿不到 window.render(t)')
  } else {
    const html = readFileSync(indexFile, 'utf8')
    const renderAt = html.search(/\bwindow\.render\s*=/)
    const durAt = html.search(/\bwindow\.DUR\s*=/)
    const awaitAt = topLevelAwaitIndex(html)
    const readyAt = html.search(/\bwindow\.READY\s*=\s*true\b/)
    const hasPlayer = /preview\.js/.test(html)
    if (!hasPlayer)
      push(
        'preview-player',
        '预览播放器',
        'fail',
        'index.html 没有挂 ./preview.js：宿主拿不到音频主时钟与播放控制，' +
          '只能静音兜底。重写画面时保留 starter 的 <script type="module" src="./preview.js">。'
      )
    else push('preview-player', '预览播放器', 'pass', '已挂 ./preview.js：播放控制与音频主时钟可用')
    if (renderAt < 0 || durAt < 0)
      push(
        'preview-contract',
        '预览契约',
        'fail',
        'index.html 必须在顶层先挂 window.render(t) 与 window.DUR（不是 window.FILM）；' +
          '缺了宿主推不动播放条，画面有第一帧也播不起来。'
      )
    else if (awaitAt >= 0 && (renderAt > awaitAt || durAt > awaitAt))
      push(
        'preview-contract',
        '预览契约',
        'fail',
        `window.render 在 ${renderAt} 字符处、window.DUR 在 ${durAt}，但顶层 await 在 ${awaitAt}：` +
          '契约被 await 推到模块求值之后，宿主读不到。把两行提到 await 之前，先画一帧再等字体。'
      )
    else if (readyAt < 0)
      push('preview-contract', '预览契约', 'warn', '没有 window.READY=true：宿主可能一直等不到预览就绪')
    else push('preview-contract', '预览契约', 'pass', '顶层挂载 window.render / window.DUR，宿主可驱动播放')
  }

  /** 预览音频：score 落盘后会自动混出 audio/music.wav；没有它预览必然静音 */
  const audioDir = join(studio, 'audio')
  const previewAudio = ['final.wav', 'narration.wav', 'music.wav'].filter((n) =>
    existsSync(join(audioDir, n))
  )
  if (previewAudio.length === 0)
    push(
      'preview-audio',
      '预览音频',
      'warn',
      'studio/audio/ 里没有 final/narration/music.wav：预览将无声。' +
        '写 score.mjs 后宿主会自动混出 audio/music.wav，稍等几秒再刷新预览。'
    )
  else push('preview-audio', '预览音频', 'pass', `预览可出声：${previewAudio.join(' / ')}`)

  if (outline.shots.length === 0) {
    push(
      'timeline',
      '时间轴源码',
      'fail',
      `timeline.js 读不出任何镜头（SHOTS 为空或形状不认识）。${TIMELINE_SHAPE_HINT}`
    )
  } else {
    push(
      'timeline',
      '时间轴源码',
      'pass',
      `读出 ${outline.shots.length} 个镜头，总长 ${outline.totalSec.toFixed(2)}s @ ${fps}fps`
    )
  }

  // 1. 时间轴是否首尾相接：空洞会让那几帧冻在上一格，重叠会让后一个镜头永远看不到开头
  if (outline.shots.length > 0) {
    const shots = [...outline.shots].sort((a, b) => a.t0 - b.t0)
    const gaps: string[] = []
    const overlaps: string[] = []
    let cursor = 0
    for (const s of shots) {
      if (s.t0 > cursor + 0.05) gaps.push(`${cursor.toFixed(2)}s 到 ${s.t0.toFixed(2)}s`)
      else if (s.t0 < cursor - 0.05)
        overlaps.push(`${s.id} 起点 ${s.t0.toFixed(2)}s 早于上一镜末尾 ${cursor.toFixed(2)}s`)
      cursor = Math.max(cursor, s.t1)
    }
    if (gaps.length)
      push('coverage-gap', '时间轴空洞', 'fail', `这些区间没有镜头：${gaps.join(' / ')}`)
    if (overlaps.length) push('coverage-overlap', '时间轴重叠', 'warn', overlaps.join(' / '))
    const tail = Math.abs(cursor - outline.totalSec)
    if (tail > 0.1)
      push(
        'coverage-tail',
        '时间轴结尾',
        'warn',
        `最后一镜到 ${cursor.toFixed(2)}s，但 DUR 是 ${outline.totalSec.toFixed(2)}s（差 ${tail.toFixed(2)}s）`
      )
    if (!gaps.length && !overlaps.length && tail <= 0.1)
      push('coverage', '时间轴连续性', 'pass', `0s 到 ${cursor.toFixed(2)}s 首尾相接，无空洞无重叠`)
  }

  // 1.2 风格锁（P1 去模板化）：没有 STYLE_LOCK，AI 的默认值就是「卡片 + 弹入 + fade」。
  //     这不是审美偏好，是这条片子有没有自己的运动语言：色板 / 字族 / 运镜 / 转场都得落到能引用的值。
  //
  //     混用（STYLE_SET，2026-11-18）：一支片子可以按镜头换画面语法，但必须有注册表、有归属、
  //     有段落长度。上一版真机踩到的坑是 `move: 'undefined'` 五镜全绿——没有归属校验，
  //     混用就等于把风格锁的约束整体作废。这里把「每个风格自己的词表」变成可检查的事实。
  const lock = outline.styleLock
  const styles = outline.styleSet

  /** 一份风格块（STYLE_LOCK 或 STYLE_SET 的一项）的完整性；prefix 让问题能指到具体是哪一套 */
  const styleIssues = (v: NonNullable<typeof lock>, prefix: string): string[] => {
    const issues: string[] = []
    const hex = v.palette.filter((x) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(x))
    if (!v.slug) issues.push('slug 为空（填 builtin-styles 的风格目录名）')
    if (v.palette.length < 3 || hex.length < 3)
      issues.push(`palette 至少 3 个 #RRGGBB 色值（现在 ${v.palette.length} 个，可识别 ${hex.length} 个）`)
    if (v.type.length === 0) issues.push('type 为空（写风格自己的字族，不要只写 sans-serif）')
    if (!v.subtitle) issues.push('subtitle 为空（字幕字号 / 位置 / 断行口径）')
    if (v.moves.length < 4)
      issues.push(`moves 至少 4 种运镜 / 图形动作（现在 ${v.moves.length} 种）`)
    if (v.signature && !v.moves.includes(v.signature))
      issues.push(`signature「${v.signature}」不在 moves 里`)
    if (!v.signature) issues.push('signature 为空（这个风格的签名动作，必须真的出现在某一镜）')
    if (v.transitions.length < 2)
      issues.push(`transitions 至少 2 种（现在 ${v.transitions.length} 种）`)
    return issues.map((i) => `${prefix}${i}`)
  }

  if (!lock) {
    push(
      'style-lock',
      '风格锁',
      'fail',
      'timeline.js 没有 STYLE_LOCK：先选定一个风格，把 slug / palette / type / subtitle / moves / signature / transitions 写进时间轴，再谈出片'
    )
  } else {
    const issues: string[] = styleIssues(lock, '')

    // 每种混用风格用了几镜：既查「声明了却没用」，也查「只用了一镜」
    const usedBy = new Map<string, number>()
    for (const v of styles) usedBy.set(v.key, 0)
    const unknown: string[] = []
    for (const s of outline.shots) {
      if (!s.style) continue
      if (usedBy.has(s.style)) usedBy.set(s.style, (usedBy.get(s.style) ?? 0) + 1)
      else if (!unknown.includes(s.style)) unknown.push(s.style)
    }

    if (styles.length > 3)
      issues.push(`STYLE_SET 最多 3 种风格（现在 ${styles.length} 种）：再多就不是混用，是拼盘`)
    for (const v of styles) {
      issues.push(...styleIssues(v, `${v.key}：`))
      const n = usedBy.get(v.key) ?? 0
      if (n < 2)
        issues.push(
          `${v.key} 只用在 ${n} 个镜头上：混用风格每种至少 2 镜（1 镜是装饰，不值得为它开一套调色与字体）`
        )
      // move 归属：这一镜的动作必须属于它自己那套风格。单风格老工程不追溯（见下）。
      const badMove = outline.shots.filter(
        (s) => s.style === v.key && s.move && !v.moves.includes(s.move)
      )
      if (badMove.length)
        issues.push(
          `${v.key} 的镜头用了不属于它的 move：${badMove
            .map((s) => `${s.id}(${s.move})`)
            .join(' / ')}——可用 ${v.moves.join('/')}`
        )
      if (v.signature && !outline.shots.some((s) => s.style === v.key && s.move === v.signature))
        issues.push(`${v.key} 的签名动作「${v.signature}」没有出现在任何 ${v.key} 镜头里`)
    }
    if (!styles.length && unknown.length)
      issues.push(
        `这些镜头写了 style（${unknown.join(' / ')}），但 timeline.js 没有 STYLE_SET：混用要先把每套风格的 slug / palette / type / subtitle / moves / signature / transitions 写成注册表`
      )
    if (unknown.length && styles.length)
      issues.push(`这些镜头的 style 不在 STYLE_SET 里：${unknown.join(' / ')}`)

    // 主风格的归属只在混用片子里查：老工程（无 STYLE_SET、无 style 字段）保持原口径，不追溯。
    if (styles.length) {
      const badMain = outline.shots.filter(
        (s) => !s.style && s.move && !lock.moves.includes(s.move)
      )
      if (badMain.length)
        issues.push(
          `主风格镜头用了不属于它的 move：${badMain
            .map((s) => `${s.id}(${s.move})`)
            .join(' / ')}——可用 ${lock.moves.join('/')}`
        )
      if (lock.signature && !outline.shots.some((s) => !s.style && s.move === lock.signature))
        issues.push(`主风格签名动作「${lock.signature}」没有出现在任何主风格镜头里`)
    }

    const mixed = styles.length
      ? `，混用 ${styles.map((v) => `${v.key}(${usedBy.get(v.key) ?? 0} 镜)`).join(' + ')}`
      : ''
    push(
      'style-lock',
      '风格锁',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? styles.length
          ? `风格配置不成立：${issues.join('；')}`
          : `STYLE_LOCK 还不完整：${issues.join('；')}`
        : `${lock.slug}：${lock.palette.length} 色 / ${lock.type.length} 字族 / ${lock.moves.length} 种动作，签名 ${lock.signature}${mixed}`
    )
  }

  // 1.2b 混用衔接（只在真有 STYLE_SET 时出现）：两套风格要有一根共同的脊梁，
  //      否则切换读起来不是「同一支片子换了语法」，而是两条片子接在一起。
  if (lock && styles.length) {
    const notes: string[] = []
    const norm = (v: string): string => v.trim().toLowerCase()
    const sharedColor = styles.some((v) =>
      v.palette.some((c) => lock.palette.some((p) => norm(p) === norm(c)))
    )
    const sharedType = styles.some((v) => v.type.some((f) => lock.type.some((g) => norm(g) === norm(f))))
    if (!sharedColor && !sharedType)
      notes.push('主风格与混用风格没有共享色值或字族：至少要共享一个色或一种字体，否则切换像两条片子拼接')
    const byKey = new Map(styles.map((v) => [v.key, v]))
    const order = [...outline.shots].sort((a, b) => a.t0 - b.t0)
    for (let i = 1; i < order.length; i++) {
      const a = order[i - 1]
      const b = order[i]
      if ((a.style || '') === (b.style || '')) continue
      const ta = a.style ? (byKey.get(a.style)?.transitions ?? []) : lock.transitions
      const tb = b.style ? (byKey.get(b.style)?.transitions ?? []) : lock.transitions
      if (ta.length && tb.length && !ta.some((x) => tb.includes(x)))
        notes.push(`${a.id}→${b.id} 换风格，两边没有共同转场（${ta.join('/')} vs ${tb.join('/')}）`)
    }
    push(
      'style-bridge',
      '混用衔接',
      notes.length ? 'warn' : 'pass',
      notes.length ? [...new Set(notes)].join('；') : '共享元素与切换转场都对齐'
    )
  }

  // 1.3 分镜运动语法：每个镜头要有自己的 move / composition。全部写成同一种 push（或干脆不写），
  //     画面就会回到「一张卡接一张卡」的模板感——这是上一轮五条片子显得粗糙的直接原因之一。
  if (outline.shots.length > 0) {
    const moves = outline.shots.map((s) => s.move).filter(Boolean)
    const distinct = new Set(moves)
    const missing = outline.shots.filter((s) => !s.move).map((s) => s.id)
    const sig = lock?.signature ?? ''
    const notes: string[] = []
    let status: PreflightStatus = 'pass'
    if (outline.shots.length >= 4 && distinct.size < 4) {
      status = 'fail'
      notes.push(
        `${outline.shots.length} 个镜头只用了 ${distinct.size} 种 move（${[...distinct].join('/') || '无'}）：至少 4 种，别让整片只有一个动作`
      )
    }
    if (missing.length) {
      if (status === 'pass') status = 'warn'
      notes.push(`这些镜头没写 move：${missing.join(' / ')}`)
    }
    if (sig && moves.length > 0 && !moves.includes(sig)) {
      if (status === 'pass') status = 'warn'
      notes.push(`签名动作「${sig}」没有出现在任何镜头里`)
    }
    const comps = outline.shots.map((s) => s.composition).filter(Boolean)
    if (comps.length > 1 && new Set(comps).size === 1) {
      if (status === 'pass') status = 'warn'
      notes.push(`所有镜头构图都是 ${comps[0]}：换一换景别，别每镜都是同一张版式`)
    }
    if (status === 'pass')
      push(
        'shot-grammar',
        '分镜运动语法',
        'pass',
        `${distinct.size} 种 move、${new Set(comps).size} 种构图，签名动作已使用`
      )
    else push('shot-grammar', '分镜运动语法', status, notes.join(' / '))
  }

  // 1.5 配音在盘上、旁白轨却空（2026-11-16 真机）：混音按 score.mjs 的声音表出声，
  // 时间轴只画能静态读出来的那几句。音频有了、轨道没有，用户看到的就是「旁白没挂上去」。
  // 只警告不拦：音乐主导的片子本来就可以没有旁白，但这件事必须有人看见。
  const audioDirs = [join(opts.projectDir, 'audio'), join(studio, 'audio')]
  const voFiles = audioDirs.flatMap((d) =>
    existsSync(d) ? readdirSync(d).filter((f) => /^vo[-_]/i.test(f)) : []
  )
  if (voFiles.length > 0 && outline.narration.length === 0)
    push(
      'narration-track',
      '旁白轨',
      'warn',
      `盘上有 ${voFiles.length} 个旁白文件（${voFiles.join('、')}），但时间轴里一句旁白都读不出：` +
        '混音照旧有声音，界面上旁白轨是空的。把每一句写进 NARRATION（start / end / text，id 可省）'
    )

  // 1.7 声音设计（P2）：音效不是「有就行」，要按画面事件分家族、有配乐底、有留白，
  //     旁白还要敢于跨切点（J/L cut）——否则听起来就是一条铺满的 demo。
  let soundStatus: PreflightStatus = 'pass'
  const soundNotes: string[] = []
  const families = new Set(outline.cues.map((c) => sfxFamily(c.sfx)))
  if (outline.totalSec >= 12 && outline.cues.length < 3) {
    soundStatus = 'fail'
    soundNotes.push(
      `全片 ${outline.totalSec.toFixed(1)}s 只有 ${outline.cues.length} 条音效：画面事件基本没有声音，至少按落点 / 转场 / 信息出现补到 3 条以上`
    )
  }
  if (outline.cues.length >= 3 && families.size < 3) {
    if (soundStatus === 'pass') soundStatus = 'warn'
    soundNotes.push(
      `音效只用了 ${families.size} 个家族（${[...families].join('/')}）：低频落点、移动、信息提示至少各来一种`
    )
  }
  const bgmSpan = unionSeconds(outline.bgmTracks.map((t) => [t.start, t.end] as [number, number]))
  const bedRatio = outline.totalSec > 0 ? bgmSpan / outline.totalSec : 0
  const hasBedCue = outline.cues.some((c) => sfxFamily(c.sfx) === 'bed')
  if (outline.totalSec >= 8 && bedRatio < 0.7 && !hasBedCue) {
    if (soundStatus === 'pass') soundStatus = 'warn'
    soundNotes.push(
      `配乐 / 氛围铺底只覆盖 ${(bedRatio * 100).toFixed(0)}% 的片长：要么让 score.mjs 的 bed 铺到 70% 以上，要么加一条 drone / room 音效做底`
    )
  }
  if (outline.totalSec >= 15 && outline.holds.length === 0) {
    if (soundStatus === 'pass') soundStatus = 'warn'
    soundNotes.push(
      '全片没有一处 HOLDS（有意留白）：从头响到尾会让人疲劳，至少留一次呼吸'
    )
  }
  if (outline.narration.length > 0 && outline.shots.length > 1) {
    const cuts = outline.shots.slice(1).map((s) => s.t0)
    const crossing = outline.narration.filter((n) =>
      cuts.some(
        (c) =>
          (n.start < c - 0.15 && n.end > c + 0.15) ||
          Math.abs(n.start - c) <= 0.35 ||
          Math.abs(n.end - c) <= 0.35
      )
    )
    if (crossing.length === 0) {
      if (soundStatus === 'pass') soundStatus = 'warn'
      soundNotes.push(
        '旁白每句都落在镜头内部、没有一次跨切点：声音和画面各走各的。试着让一句先于画面进（J cut）或拖过切点（L cut）'
      )
    }
  }
  if (outline.cues.length > 0 || outline.bgmTracks.length > 0)
    push(
      'sound-design',
      '声音设计',
      soundStatus,
      soundStatus === 'pass'
        ? `${outline.cues.length} 条音效 / ${families.size} 个家族，配乐铺底 ${(bedRatio * 100).toFixed(0)}%`
        : soundNotes.join(' / ')
    )

  // 2. 帧数：clip 镜头的帧序列必须够铺满自己的时长
  const shotById = new Map(outline.shots.map((s) => [s.id, s]))
  const clipsDir = join(studio, 'assets', 'clips')
  if (existsSync(clipsDir)) {
    const short: string[] = []
    const orphans: string[] = []
    let clipCount = 0
    for (const name of readdirSync(clipsDir)) {
      const abs = join(clipsDir, name)
      try {
        if (!statSync(abs).isDirectory()) continue
      } catch {
        continue
      }
      const shot = shotById.get(name)
      const have = countFrames(abs)
      if (!shot) {
        orphans.push(`${name}(${have} 帧)`)
        continue
      }
      clipCount++
      const need = Math.max(1, Math.ceil((shot.t1 - shot.t0) * fps))
      if (have < need) short.push(`${name} 需要 ${need} 帧、只有 ${have} 帧`)
    }
    if (short.length) push('clip-frames', '帧序列长度', 'fail', short.join(' / '))
    else if (clipCount > 0)
      push('clip-frames', '帧序列长度', 'pass', `${clipCount} 个 clip 镜头的帧数都够铺满自己的时长`)
    if (orphans.length)
      push('clip-orphans', '孤立帧目录', 'warn', `时间轴里没有这些镜头：${orphans.join(' / ')}`)
  }

  // 3. 引用是否落得到文件：asset 写了但文件不在，渲染到那里就是黑帧
  const assets = shotAssets(text)
  const mediaDir = join(opts.projectDir, 'media')
  const missing: string[] = []
  const mentionedVideos = new Set<string>()
  for (const [id, asset] of assets) {
    const candidates = [
      join(mediaDir, asset),
      join(studio, asset),
      join(studio, 'assets', 'photos', asset),
      join(studio, 'assets', asset)
    ]
    if (!candidates.some((p) => existsSync(p))) missing.push(`${id} -> ${asset}`)
    if (VIDEO_EXT.has(extname(asset).toLowerCase())) mentionedVideos.add(asset)
  }
  if (missing.length)
    push('asset-missing', '素材引用', 'fail', `时间轴指向的文件不存在：${missing.join(' / ')}`)
  else if (assets.size) push('asset-missing', '素材引用', 'pass', `${assets.size} 个镜头的素材都在`)

  // 4. 视频的比例标记：竖屏源与拉伸标记是「人变扁」的两个来源，逐个查被引用的那几支
  const badAspect: string[] = []
  const portrait: string[] = []
  let probed = 0
  for (const asset of mentionedVideos) {
    const abs = join(mediaDir, asset)
    if (!existsSync(abs)) continue
    const r = videoAspect(opts.ffprobe, abs)
    if (!r) continue
    probed++
    if (r.sar !== null && Math.abs(r.sar - 1) > 0.01)
      badAspect.push(`${asset}（SAR ${r.sar.toFixed(3)}，像素被拉伸过）`)
    if (Math.abs(r.rotation) > 1) portrait.push(`${asset}（rotation=${r.rotation}）`)
  }
  if (badAspect.length)
    push(
      'video-sar',
      '素材像素比例',
      'fail',
      `${badAspect.join(' / ')}：铺满画幅会变形，先 crop 再 setsar=1`
    )
  else if (probed > 0)
    push('video-sar', '素材像素比例', 'pass', `${probed} 支被引用的视频比例标记正常`)
  if (portrait.length)
    push(
      'video-portrait',
      '竖屏素材',
      'warn',
      `${portrait.join(' / ')} 是竖屏拍摄：进横画幅只能裁、不能拉伸；裁完要 setsar=1`
    )

  // 5. 画幅与帧序列方向：横画幅里塞竖屏帧，cover 会裁掉大半个画面，值得先提醒
  if (width && height) {
    const firstClip = existsSync(clipsDir)
      ? readdirSync(clipsDir).find((n) => {
          try {
            return statSync(join(clipsDir, n)).isDirectory()
          } catch {
            return false
          }
        })
      : undefined
    if (firstClip) {
      const dir = join(clipsDir, firstClip)
      const frame = readdirSync(dir).find((n) => IMAGE_EXT.has(extname(n).toLowerCase()))
      const g = frame ? jpegSize(join(dir, frame)) : null
      if (g) {
        const frameRatio = g.w / g.h
        const filmRatio = width / height
        if (Math.abs(frameRatio - filmRatio) > 0.02 && frameRatio < filmRatio * 0.9)
          push(
            'frame-direction',
            '帧序列方向',
            'warn',
            `帧序列是 ${g.w}x${g.h}（竖），成片画幅 ${width}x${height}（横）：会被满幅裁切，确认构图还成立`
          )
        else
          push(
            'frame-direction',
            '帧序列方向',
            'pass',
            `帧序列 ${g.w}x${g.h}，与画幅 ${width}x${height} 同向`
          )
      }
    }
  }

  // 6. 小样是否过期：源码改过之后小样还是旧的，拿它判断画面会得出完全错误的结论——
  //    改素材不会自动重渲小样，用户看到的是上一版（2026-11-11 实拍混剪就是这样误判了一次）。
  const previewDir = join(studio, 'preview')
  if (existsSync(previewDir)) {
    try {
      const srcFiles = ['timeline.js', 'index.html', 'motion.js', 'score.mjs']
        .map((n) => join(studio, n))
        .filter((p) => existsSync(p))
      const srcMtime = Math.max(...srcFiles.map((p) => statSync(p).mtimeMs))
      const clips = readdirSync(previewDir).filter((n) => n.toLowerCase().endsWith('.mp4'))
      if (clips.length > 0) {
        const newest = Math.max(...clips.map((n) => statSync(join(previewDir, n)).mtimeMs))
        if (newest < srcMtime)
          push(
            'preview-stale',
            '小样时效',
            'warn',
            `studio/preview 下 ${clips.length} 支小样都早于源码最后一次改动：它们演的是旧画面，` +
              '别拿小样判断现在对不对；要看当前效果用监视器的实时预览，或重渲小样'
          )
        else push('preview-stale', '小样时效', 'pass', `小样比源码新，可以拿来核对画面`)
      }
    } catch {
      // 时间戳读不到就不下结论
    }
  }

  const failed = checks.filter((c) => c.status === 'fail')
  const warned = checks.filter((c) => c.status === 'warn')
  const verdict =
    failed.length > 0
      ? `${failed.length} 项不通过：${failed.map((c) => c.label).join('、')}`
      : warned.length > 0
        ? `可以出片，但有 ${warned.length} 项要留意：${warned.map((c) => c.label).join('、')}`
        : '全部通过，可以出片'
  return {
    ok: failed.length === 0,
    totalSec: outline.totalSec,
    fps,
    width,
    height,
    checks,
    verdict
  }
}
