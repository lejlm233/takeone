/**
 * 启动品牌页门禁：启动层是 index.html 的内联 HTML/CSS（React bundle 之前就有画面），
 * 任何一块被删都会退化成白屏或常驻遮罩；停留时长、图标生长节奏、角落文案与品牌纯净度
 * 都是用户明确要过的，不许再压短或改回前项目口径。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const html = readFileSync(join(ROOT, 'src/renderer/index.html'), 'utf8')
const mainTsx = readFileSync(join(ROOT, 'src/renderer/src/main.tsx'), 'utf8')
const titleBar = readFileSync(join(ROOT, 'src/renderer/src/components/TitleBar.tsx'), 'utf8')
const brandMark = readFileSync(join(ROOT, 'src/renderer/src/components/BrandMark.tsx'), 'utf8')
const officialIcon = readFileSync(join(ROOT, 'build/icon.svg'), 'utf8')

/** 拆开写，避免这条守卫自己命中自己；同时认英文旧名与中文旧名 */
const LEGACY = new RegExp(`${'star'}${'say'}|${'\u661f'}${'\u8bed'}`, 'i')

/** 从某条 CSS 规则里取「时长 + 延迟」（秒），用来钉住「长出来」的节奏 */
function anim(rule: RegExp): [number, number] {
  const m = rule.exec(html)
  assert.ok(m, `启动动画缺这条规则：${rule}`)
  return [Number(m[1]), Number(m[2])]
}

const TEXT_EXT = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'md',
  'html',
  'css',
  'yml',
  'yaml',
  'svg',
  'toml'
])
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'vibe_images'])

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
      walk(p, out)
    } else if (e.isFile() && TEXT_EXT.has(e.name.split('.').pop() ?? '')) {
      out.push(p)
    }
  }
}

test('启动层内联在 index.html：全屏遮罩、零依赖关键帧、内联字体与 CSP 放行', () => {
  assert.match(html, /id="splash"/)
  assert.match(html, /@font-face/)
  assert.match(html, /font-src 'self' data:/)
  for (const kf of [
    'sp-draw',
    'sp-grow-x',
    'sp-grow-y',
    'sp-ink-draw',
    'sp-ink-fill',
    'sp-dot-flash',
    'sp-word-out',
    'sp-mark-out',
    'sp-zoom',
    'sp-bloom',
    'sp-film-scroll',
    'sp-film-in-l',
    'sp-film-in-r',
    'sp-film-out-r',
    'sp-film-out-l',
    'sp-exit'
  ]) {
    assert.ok(html.includes(`@keyframes ${kf}`), `启动动画缺关键帧 ${kf}`)
  }
  assert.match(html, /prefers-reduced-motion/)
  // 淡出时若 body 还是默认白，会闪一下白屏再出 UI
  assert.match(html, /html,\s*body\s*\{[^}]*background:\s*#08080f/s)
})

test('图标「长出来」放慢：四拍够长且按外框→镜头→横→竖依次长成', () => {
  const [frameDur, frameDelay] = anim(/\.sp-frame\s*\{[^}]*sp-draw ([\d.]+)s ([\d.]+)s/s)
  const [lensDur, lensDelay] = anim(/\.sp-lens\s*\{[^}]*sp-draw ([\d.]+)s ([\d.]+)s/s)
  const [barXDur, barXDelay] = anim(/\.sp-bar-x\s*\{[^}]*sp-grow-x ([\d.]+)s ([\d.]+)s/s)
  const [barYDur, barYDelay] = anim(/\.sp-bar-y\s*\{[^}]*sp-grow-y ([\d.]+)s ([\d.]+)s/s)
  assert.ok(
    frameDur >= 1.5 && lensDur >= 1 && barXDur >= 0.8 && barYDur >= 0.8,
    '图标生长被压回快进了（用户明确要求放慢）'
  )
  assert.ok(
    frameDelay < lensDelay && lensDelay < barXDelay && barXDelay < barYDelay,
    '四拍顺序不能乱'
  )
  assert.ok(barYDelay + barYDur >= 2.5, '整个图标成型要在 2.5s 之后')
})

test('完整画面留够时间看清：无底部进度条，退场与兜底摘节点同步顺延', () => {
  const exit = /animation: sp-exit [\d.]+s [^;]*? ([\d.]+)s forwards;/.exec(html)
  const remove = /setTimeout\(\(\) => splash\.remove\(\), (\d+)\)/.exec(mainTsx)
  assert.ok(exit && remove, '退场 / 兜底摘节点两处时序都得在')
  assert.ok(Number(exit[1]) >= 5, '完整画面还没看清就退场了（用户明确要求加长）')
  assert.ok(Number(remove[1]) > (Number(exit[1]) + 1) * 1000, '兜底移除必须晚于退场动画结束')
  assert.doesNotMatch(html, /sp-progress|@keyframes sp-line/, '底部进度条已去掉，别再回来')
  // 用户明确不要「圆圈放大」和「横线下移」这两个转场元素
  assert.doesNotMatch(html, /sp-ring|sp-sweep/, '退场不要光圈放大和横线扫动')
})

test('启动层自带退场，React 只负责摘节点；标题栏左上角是图标不是文字', () => {
  assert.match(mainTsx, /animationName === 'sp-exit'/)
  assert.match(mainTsx, /splash\.remove\(\)/)
  assert.match(titleBar, /<BrandMark/)
  assert.doesNotMatch(titleBar, />\s*启镜\s*</)
})

test('图标与官方 SVG 同源：O 上半圈半透明、下半圈实心白弧，几何逐坐标一致', () => {
  const arc = 'M107 72.2 A20 20 0 0 1 69 72.2'
  const ring = /cx="88"[\s\S]{0,120}cy="66"[\s\S]{0,120}r="20"/
  for (const [name, text] of [
    ['启动页', html],
    ['官方 SVG', officialIcon]
  ] as const) {
    assert.ok(text.includes('stroke-opacity="0.38"'), `${name} 的 O 上半圈必须是半透明`)
    assert.ok(text.includes(arc), `${name} 缺 O 下半圈实心白弧`)
    assert.match(text, ring, `${name} 的镜头环坐标漂了`)
  }
  assert.match(brandMark, /strokeOpacity="0\.38"/, '标题栏图标的 O 上半圈也要半透明')
  assert.match(brandMark, /viewBox="0 0 128 128"/)
  assert.ok(brandMark.includes(arc), '标题栏图标缺 O 下半圈实心白弧')
  assert.match(brandMark, ring)
})

test('角落文案只服务 TakeOne：左上品牌、右下开发者 LUXI', () => {
  assert.match(html, /sp-corner tl[^>]*>\s*TAKEONE — AI FILM STUDIO/s)
  assert.match(html, /sp-corner br[^>]*>\s*DEVELOPED BY LUXI/s)
  assert.doesNotMatch(html, LEGACY)
})

test('双胶片带：上正片下负片、开局滚入、进滚出整链同向', () => {
  assert.match(html, /class="sp-film sp-film-top"/, '上半部缺正片条')
  assert.match(html, /class="sp-film sp-film-bottom sp-film-ink"/, '下半部缺负片条')
  // 齿孔 mask 与官网 .ticker-track 同款：SVG 圆角矩形周期 22px，上下两排 + 中间实心
  assert.match(
    html,
    /mask-image: var\(--sp-perf\), var\(--sp-perf\), linear-gradient\(#fff, #fff\)/,
    '胶片带缺 35mm 齿孔 mask'
  )
  assert.match(
    html,
    /--sp-perf: url\("data:image\/svg\+xml[^"]*width='22' height='16'/,
    '齿孔周期漂了'
  )
  // 开局先空 0.35s（起点 115vw 完全出画）再温和减速滚入：ease-out 太陡会在首帧瞬移半屏（用户实测）。
  // 2026-11-09 用户要求入场加快：1s → 0.7s；空窗 0.35s 与 both 收尾不许动。
  assert.match(
    html,
    /\.sp-film-top\s*\{[^}]*sp-film-in-l 0\.7s 0\.35s[^;]*both/s,
    '上条开局没有从左滚入'
  )
  assert.match(
    html,
    /\.sp-film-bottom\s*\{[^}]*sp-film-in-r 0\.7s 0\.35s[^;]*both/s,
    '下条开局没有从右滚入'
  )
  // 整链同向（用户要求）：顶条左进→内容右滚→右出；底条右进→内容左滚→左出
  assert.match(
    html,
    /\.sp-film-top\s*\{[^}]*sp-film-out-r 0\.95s 5\.35s[^;]*forwards/s,
    '上条进向右、出也必须向右'
  )
  assert.match(
    html,
    /\.sp-film-bottom\s*\{[^}]*sp-film-out-l 0\.95s 5\.35s[^;]*forwards/s,
    '下条进向左、出也必须向左'
  )
  // 内容滚动方向与整链同向：顶条 reverse（基准 scroll 向左）、负片条不许再 reverse
  assert.match(
    html,
    /\.sp-film-top \.sp-film-track\s*\{[^}]*animation-direction: reverse/s,
    '顶条内容必须向右滚（与右进右出同向）'
  )
  const inkTrack = /\.sp-film-ink \.sp-film-track\s*\{([^}]*)\}/.exec(html)?.[1] ?? ''
  assert.ok(inkTrack, '找不到负片条轨道规则')
  assert.doesNotMatch(inkTrack, /animation-direction/, '负片条内容必须向左滚（基准方向）')
  // 滚出要先走一段再整帧淡出：sp-exit 的延迟必须晚于滚出启动
  const filmOut = /sp-film-out-[lr] 0\.95s ([\d.]+)s/.exec(html)
  const exitDelay = /animation: sp-exit 1s cubic-bezier\([^)]*\) ([\d.]+)s forwards;/.exec(html)
  assert.ok(
    filmOut && exitDelay && Number(exitDelay[1]) > Number(filmOut[1]) + 0.15,
    '整帧淡出抢在胶片滚出之前了'
  )
  // 无缝循环：轨道两份内容 + translateX(-50%)；画格宽 132px = 6 个齿孔周期，孔格对齐
  // 2026-11-09 用户要求滚动加快一点点：26s → 21s
  assert.match(html, /\.sp-film-track\s*\{[^}]*animation: sp-film-scroll 21s linear infinite/s)
  assert.match(html, /@keyframes sp-film-scroll\s*\{\s*to\s*\{\s*transform: translateX\(-50%\)/s)
  assert.match(html, /\.sp-film-item\s*\{[^}]*width: 132px;/s, '画格宽必须钉在齿孔周期整数倍')
  // 滚入/滚出必须完全出画：条宽 110vw + left -5vw，位移 115vw 起点才不露在画面里
  // （用户实测 58vw 时底条半截「突然出现」）
  assert.match(
    html,
    /@keyframes sp-film-in-l\s*\{[^}]*translateX\(-115vw\)/s,
    '上条滚入起点没有完全出画'
  )
  assert.match(
    html,
    /@keyframes sp-film-in-r\s*\{[^}]*translateX\(115vw\)/s,
    '下条滚入起点没有完全出画'
  )
  assert.match(
    html,
    /@keyframes sp-film-out-l\s*\{[^}]*translateX\(-115vw\)/s,
    '上条滚出终点没有完全出画'
  )
  assert.match(
    html,
    /@keyframes sp-film-out-r\s*\{[^}]*translateX\(115vw\)/s,
    '下条滚出终点没有完全出画'
  )
  // 初始就写满 4 组（周期 2112px）：1080p 内零运行时翻倍，dev 态不会再「闪一下才正常滚动」
  for (const no of ['01A', '08A', '01B', '08B']) {
    const n = html.split(`>${no}<`).length - 1
    assert.equal(n, 4, `${no} 画格组必须预写满 4 份（现在 ${n} 份）`)
  }
  // 轨道补宽在 main.tsx：翻倍复制保「前半==后半」，超宽屏循环点不露白
  assert.match(mainTsx, /\.sp-film-track/, 'main.tsx 缺胶片轨道补宽逻辑')
  // 减少动态效果时胶片带整体不进画面
  assert.match(html, /#splash \.sp-bloom,\s*#splash \.sp-film\s*\{\s*display: none;/s)
})

test('胶片带随机方向：sp-film-flip 整链镜像且与基准完全相反，两条永远相对', () => {
  // head 内联脚本：50% 概率在首次绘制前挂 sp-film-flip（晚了入场动画就按基准起跑了）
  const inlineScript = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
  assert.match(
    inlineScript,
    /if \(Math\.random\(\) < 0\.5\) document\.documentElement\.classList\.add\('sp-film-flip'\)/,
    '缺启动时随机翻转脚本'
  )
  // CSP 只放 'self'，这段内联脚本靠 sha256 白名单放行：现算比对，改脚本忘了更新 hash 就红
  const hash = 'sha256-' + createHash('sha256').update(inlineScript, 'utf8').digest('base64')
  assert.match(
    html,
    new RegExp("script-src 'self' '" + hash.replace(/[+/=]/g, '\\$&') + "'"),
    `内联脚本的 CSP hash 过期了（应为 ${hash}）`
  )
  // 翻转链路：上条「右进 → 内容向左滚 → 左出 → 右倾」，与基准的左进右滚右出逐项相反
  assert.match(
    html,
    /\.sp-film-flip \.sp-film-top\s*\{[^}]*--sp-rot: 1\.4deg;[^}]*sp-film-in-r 0\.7s 0\.35s[^;]*both[^}]*sp-film-out-l 0\.95s 5\.35s[^;]*forwards/s,
    '翻转后上条必须右进左出（与基准相反）'
  )
  assert.match(
    html,
    /\.sp-film-flip \.sp-film-bottom\s*\{[^}]*--sp-rot: -1\.4deg;[^}]*sp-film-in-l 0\.7s 0\.35s[^;]*both[^}]*sp-film-out-r 0\.95s 5\.35s[^;]*forwards/s,
    '翻转后下条必须左进右出（与基准相反）'
  )
  // 翻转时内容滚动跟着整链走：顶条回基准向左滚、负片条取反向——与基准时逐条对调
  assert.match(
    html,
    /\.sp-film-flip \.sp-film-top \.sp-film-track\s*\{[^}]*animation-direction: normal/s,
    '翻转后顶条内容必须向左滚'
  )
  assert.match(
    html,
    /\.sp-film-flip \.sp-film-ink \.sp-film-track\s*\{[^}]*animation-direction: reverse/s,
    '翻转后负片条内容必须向右滚'
  )
})

test('TAKEONE 字标是绘制生成：SVG 描边 dash 逐字画出、fill 跟进填实', () => {
  assert.match(html, /class="sp-word-svg" viewBox="0 0 560 108"/, '字标必须换成 SVG 绘制')
  assert.match(html, /textLength="548"/, 'textLength 钉总宽，免字体度量漂移')
  assert.match(html, /\.sp-word-svg tspan\s*\{[^}]*stroke-dasharray: 700;/s, '描边 dash 起点缺失')
  assert.match(html, /\.sp-word-svg tspan\s*\{[^}]*sp-ink-draw 1\.15s/s, '描边绘制动画缺失')
  assert.match(
    html,
    /\.sp-word-svg tspan\s*\{[^}]*sp-ink-fill 0\.7s ease forwards/s,
    '填实动画缺失'
  )
  // 逐字错拍起笔（--i 从 0 到 6），7 个字母都在
  const spans = [...html.matchAll(/<tspan style="--i: (\d)">/g)].map((m) => Number(m[1]))
  assert.deepEqual(spans, [0, 1, 2, 3, 4, 5, 6], '字标 tspan 必须逐字错拍')
  // 起笔要在图标四拍长成之后（bar-y 约 2.85s 成型）
  const draw = /animation-delay: calc\(([\d.]+)s \+ var\(--i\) \* 0\.09s\)/.exec(html)
  assert.ok(draw && Number(draw[1]) >= 2.4, '字标起笔抢在图标长成之前了')
})

test('品牌纯净：源码、脚本、文档、内置资源里不再残留前项目标识', () => {
  const files: string[] = []
  // 官网已独立到 takeone-website 仓库，本仓库不再有 website/ 目录
  for (const d of ['src', 'test', 'mcp', 'scripts', 'resources']) {
    walk(join(ROOT, d), files)
  }
  for (const f of [
    'package.json',
    'tailwind.config.js',
    'README.md',
    'AGENT.md',
    'PLAN-SKILL-BASE.md'
  ]) {
    files.push(join(ROOT, f))
  }
  const found = files
    .filter((f) => existsSync(f) && LEGACY.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(ROOT.length + 1))
  assert.deepEqual(found, [], `还有前项目标识：${found.join(', ')}`)
})
