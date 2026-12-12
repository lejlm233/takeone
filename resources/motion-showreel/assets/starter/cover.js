// cover.js — 视频封面：一张**静态**画面，为缩略图而生，不是时间轴上的一帧。
//
// 它和 index.html 是两份画面源码：同一支作品、同一套字体与素材，但构图逻辑完全不同。
// 封面要在信息流里 1 秒内被判断，所以规则和片子相反：字更大、元素更少、对比更强、
// 标题必须横向铺满而不是居中排小字。改封面就改这个文件，别去动 index.html。
//
// 契约（监视器 / 预览桥 / 出图脚本共用，改签名要三处一起改）：
//   window.COVER       封面文案与配色（**AI 与用户改封面时优先改这一段**）
//   window.renderCover() 纯绘制，确定性，可重复调用（同一份代码出同一张图）
//   window.render      = renderCover 的别名（预览桥与出图脚本按 render(t) 契约调用）
//   window.READY       true 表示字体与素材已就位，可以出图
//
// 地址参数：?w=&h= 画布尺寸（缺省为视口）；?film=W,H 成片逻辑画幅（缺省等于画布）。
// 画面按 contain 落在画布中央，黑边由画布自己填——父窗口的标记层用同一套 contain 换算坐标。
const query = new URLSearchParams(location.search)
const num = (value, fallback) => (Number.isFinite(+value) && +value > 0 ? +value : fallback)
const canvas = document.getElementById('c')
const ctx = canvas.getContext('2d')

/**
 * 画布尺寸、画面框与坐标基准。**视口一变就要重算**（文件末尾挂了 resize）：
 * 监视器滚轮放大看封面会把 iframe 改成更大的真实像素，画布不跟着重算，
 * 画面就会被拉伸或缩在一角——那正是「封面偏左偏小」的来源。
 *
 * 三套坐标分清楚，混了必出错：
 * - 画布像素：`canvas.width/height` = CSS 尺寸 × devicePixelRatio，物理像素；
 * - 绘制坐标：CSS 像素（ctx 预乘 dpr，draw() 里写 0..PANE_W 就是眼睛看到的像素）；
 * - 画面框 `__takeoneFilmRect`：CSS 像素，contain 居中后的那块，标记与抓帧按它换算。
 */
const filmParts = (query.get('film') || '').split(',').map(Number)
const hasFilm = filmParts.length === 2 && filmParts[0] > 0 && filmParts[1] > 0
// 画幅（逻辑尺寸）：封面永远按这个比例排版，预览区多大都不影响构图。
// 不引用 PANE_W / PANE_H——那两个要到 layout() 里才定，声明在后面，这里引用会撞 TDZ。
let FW = hasFilm ? filmParts[0] : Math.max(1, num(query.get('w'), 0) || innerWidth)
let FH = hasFilm ? filmParts[1] : Math.max(1, num(query.get('h'), 0) || innerHeight)

let PANE_W = 1
let PANE_H = 1
let SCALE = 1
let FX = 0
let FY = 0
let U = 1
let portrait = false
/** 像素比：layout 写、draw 读。canvas 尺寸一变 transform 会被重置，所以 draw 每次自己设一遍 */
let DPR = 1

function layout() {
  const qw = num(query.get('w'), 0)
  const qh = num(query.get('h'), 0)
  PANE_W = qw > 0 ? qw : Math.max(1, innerWidth)
  PANE_H = qh > 0 ? qh : Math.max(1, innerHeight)
  DPR = window.devicePixelRatio || 1
  canvas.width = Math.round(PANE_W * DPR)
  canvas.height = Math.round(PANE_H * DPR)
  canvas.style.width = PANE_W + 'px'
  canvas.style.height = PANE_H + 'px'
  // 关键一行：画布是 dpr 倍大，绘制却按 CSS 像素写。不预乘这个变换，
  // dpr=2 的屏幕上整张封面只画在左上角四分之一里，看着就是「偏左、偏小」。
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.clearRect(0, 0, PANE_W, PANE_H)

  // 画面框（CSS 像素）：预览桥按它抓「不含黑边的成片画面」，标记层也按它换算归一化坐标
  SCALE = Math.min(PANE_W / FW, PANE_H / FH)
  FX = (PANE_W - FW * SCALE) / 2
  FY = (PANE_H - FH * SCALE) / 2
  window.__takeoneFilmRect = { x: FX, y: FY, w: FW * SCALE, h: FH * SCALE }

  U = Math.min(FW, FH) / 1080
  portrait = FH > FW
  // 安全框：核心内容（文字/图标）只能画在这块居中区域。横屏画幅限 4:3、竖屏限 3:4，
  // 适应平台把封面裁成缩略图 / UI 遮挡边缘。cover.mjs 出图会校验内容不越框。
  const ar = portrait ? 3 / 4 : 4 / 3
  let sw = FW, sh = FW / ar
  if (sh > FH) { sh = FH; sw = FH * ar }
  const SAFE = { x: (FW - sw) / 2, y: (FH - sh) / 2, w: sw, h: sh }
  window.COVER_SAFE = SAFE
}

layout()
// 字体族顺序和片子对齐：工程在 index.html 里自托管了字体（习惯命名 Display），
// 这里排在最前面，封面才会和成片用同一张脸；没托管就落到 Archivo Black / 系统黑体。
const FONT = (size, weight = 800) =>
  `${weight} ${size}px "Display", "Archivo Black", "Arial Black", "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif`

/**
 * 封面文案与配色。**这是封面唯一的「内容入口」**：
 * 换标题、换副标、换角标、换主色都改这里；排版与绘制在下面，一般不用动。
 * 标题建议 4 到 10 个字：缩略图只有 200px 宽，超过 12 个字在小图里就糊成一片了。
 */
const COVER = {
  kicker: 'TAKE ONE',
  title: '一条过',
  subtitle: '把画面交给代码，把判断留给人',
  foot: '08:00 · 制作现场',
  accent: '#FF4A1C',
  bg: '#0B0B0D',
  ink: '#F2EFE8',
  dim: '#9A968C'
}
window.COVER = COVER

/** 按宽度断行：中文逐字断，英文按空格优先断（避免把单词劈开） */
function wrapText(text, size, maxW) {
  ctx.font = FONT(size)
  const lines = []
  let line = ''
  for (const ch of [...text]) {
    if (ch === '\n') {
      lines.push(line)
      line = ''
      continue
    }
    const next = line + ch
    if (line && ctx.measureText(next).width > maxW) {
      lines.push(line)
      line = ch === ' ' ? '' : ch
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

/** 自适应字号：从能塞进 maxH 的字号往下试，直到行数不超过 maxLines 且总高不超过 maxH */
function fitTitle(text, maxW, maxH, maxLines) {
  let size = Math.min(maxH, maxW * 0.92)
  for (let i = 0; i < 240 && size > 20 * U; i++) {
    const lines = wrapText(text, size, maxW)
    if (lines.length <= maxLines && lines.length * size * 1.06 <= maxH) return { size, lines }
    size *= 0.94
  }
  const size2 = 20 * U
  return { size: size2, lines: wrapText(text, size2, maxW) }
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  // 变换由 layout() 统一设（画布是 dpr 倍大，绘制走 CSS 像素坐标）。
  // 这里不要再 setTransform：dpr 是 layout 的局部量，在这儿引用会直接 ReferenceError；
  // 而且 canvas 尺寸一变就会被重置，重复设只会让两处状态打架。
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, PANE_W, PANE_H)

  ctx.save()
  ctx.translate(FX, FY)
  ctx.scale(SCALE, SCALE)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'

  // 底：纯色，不用渐变。缩略图会被平台再压一次，渐变在 200px 宽时只会变成脏灰。
  ctx.fillStyle = COVER.bg
  ctx.fillRect(0, 0, FW, FH)

  // 安全框变换：下面所有基于 0..FW/0..FH 的内容坐标等比缩进 COVER_SAFE，
  // 保证标题/角标/图标落在裁切安全区里（背景已在变换前铺满画幅）。
  // 安全框：背景已铺满画幅，之后把内容布局基准临时换成安全框尺寸（等比、不变形），
  // 内容按自身逻辑尺寸原样画进框内——圆形仍是圆、字不被压扁；draw 末尾恢复基准。
  const SF = window.COVER_SAFE
  const _FW = FW, _FH = FH, _U = U, _portrait = portrait
  FW = SF.w; FH = SF.h; U = Math.min(FW, FH) / 1080; portrait = FH > FW
  ctx.translate(SF.x, SF.y)

  const padX = FW * (portrait ? 0.085 : 0.075)
  const padY = FH * (portrait ? 0.075 : 0.085)
  const textW = portrait ? FW - padX * 2 : FW * 0.66

  // 视觉重心：一个出画的实心圆 + 一圈细描边。竖屏落在下三分之一，横屏落在右侧。
  const cx = portrait ? FW * 0.72 : FW * 0.85
  const cy = portrait ? FH * 0.76 : FH * 0.66
  const r = Math.min(FW, FH) * (portrait ? 0.30 : 0.34)
  ctx.save()
  ctx.globalAlpha = 0.18
  ctx.fillStyle = COVER.accent
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = COVER.accent
  ctx.lineWidth = Math.max(1.5, 2.5 * U)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 1.16, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  // 左侧书脊：一条从顶到底的 accent 竖条，缩略图里也认得出这个作品的调性
  ctx.fillStyle = COVER.accent
  ctx.fillRect(0, 0, Math.max(3, 5 * U), FH)

  // 角标：小方块 + 全大写小字，压在标题上方
  const kickSize = Math.max(11, 17 * U)
  ctx.font = FONT(kickSize, 700)
  ctx.fillStyle = COVER.accent
  ctx.fillRect(padX, padY, kickSize * 0.62, kickSize * 0.62)
  ctx.fillStyle = COVER.dim
  ctx.fillText(COVER.kicker, padX + kickSize * 0.95, padY - kickSize * 0.16)

  // 标题：整张封面唯一的主角。横屏最多两行、竖屏最多三行，字号由可用空间反推。
  const titleTop = portrait ? FH * 0.17 : FH * 0.30
  const titleMaxH = FH * (portrait ? 0.34 : 0.40)
  const title = fitTitle(COVER.title, textW, titleMaxH, portrait ? 3 : 2)
  ctx.font = FONT(title.size)
  ctx.fillStyle = COVER.ink
  let y = titleTop
  for (const line of title.lines) {
    ctx.fillText(line, padX, y)
    y += title.size * 1.06
  }

  // 一条 accent 短横：给标题和副标之间划出节奏，也是小图里最稳的视觉锚点
  const ruleY = y + 18 * U
  ctx.fillStyle = COVER.accent
  ctx.fillRect(padX, ruleY, Math.min(textW * 0.34, 220 * U), Math.max(2, 4 * U))

  // 副标：一行，超宽就截断（封面不承载完整信息，承载的是「要不要点进来」）
  const subSize = Math.max(13, 24 * U)
  ctx.font = FONT(subSize, 500)
  ctx.fillStyle = COVER.dim
  const subY = ruleY + 26 * U
  let sub = COVER.subtitle
  while (sub.length > 2 && ctx.measureText(sub).width > textW) sub = sub.slice(0, -1)
  ctx.fillText(sub, padX, subY)

  // 页脚：时长 / 期数这类元信息，左下角，小号，和副标同色但更淡
  const footSize = Math.max(11, 17 * U)
  ctx.font = FONT(footSize, 500)
  ctx.fillStyle = COVER.dim
  ctx.globalAlpha = 0.8
  ctx.fillText(COVER.foot, padX, FH - padY - footSize)
  ctx.globalAlpha = 1

  ctx.restore()
  // 恢复画幅基准：resize / 后续帧仍按整幅算。
  FW = _FW; FH = _FH; U = _U; portrait = _portrait
}

window.renderCover = draw

/**
 * 视口变了就重排 + 重画。监视器的滚轮缩放是把 iframe 改成**真实像素**尺寸
 *（不是 CSS transform 放大），所以这里必须跟着重算画布——既保证画面始终居中铺满，
 * 也保证放大之后是真的更清晰，而不是把一张小图拉糊。
 */
addEventListener('resize', () => {
  layout()
  draw()
})// 预览桥与出图脚本都按 render(t) 契约调用：封面没有时间，忽略 t 即可
window.render = () => {
  draw()
  return Promise.resolve()
}
window.DUR = 1

/**
 * 伪装成一个「已就绪、没有时长」的播放器：预览桥等到它就直接 attach，
 * 不必走 30 秒的 bare 兜底（那条路是给没有 preview.js 的老工程留的）。
 * seek 一律重画一帧——桥在 attach / 父窗口改 seek 时都会调它。
 */
window.__showreelPreview = {
  ready: true,
  duration: 0,
  host: null,
  currentTime: 0,
  playing: false,
  audio: null,
  seek: () => {
    draw()
    return Promise.resolve()
  },
  play: () => Promise.resolve(),
  pause: () => {},
  step: () => Promise.resolve()
}

// 先按兜底字体画一版（字体没加载完时也能看见构图），就绪后再画一次
draw()
if (document.fonts) {
  document.fonts.ready.then(() => {
    draw()
    window.READY = true
  })
} else {
  window.READY = true
}
