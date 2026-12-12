/**
 * 技法库 kit.js 的单元测试（2026-12-12）。
 *
 * kit.js 是给弱模型抄的「画法字典」：网点、抖线、纸纹、发光这些过去每条片子都要现写一遍的东西，
 * 现在随骨架下发。这里钉三件事：
 * 1. **纪律**——全是 t 的纯函数 + 固定种子（不许随机 / 时钟），只依赖 ./motion.js，
 *    头部速查表写全每个导出（模型第一次读只看得到速查表）；
 * 2. **形状**——纯函数的几何结果（截断、采样、等距投影）与绘制函数落笔的顺序、状态、缓存；
 * 3. **不留脏状态**——每个绘制函数 save / restore 配平，画完画布状态与来时一样（否则一处画完满屏遭殃）。
 *
 * 画布是无头假件：录下每一次落笔与状态赋值，不真的画像素——
 * 「画得像不像」由风格帧对照验（scripts/style-proof.mjs），这里只验「画了什么」。
 */
import { test, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = join(import.meta.dirname, '..')
const KIT_FILE = join(ROOT, 'resources', 'motion-showreel', 'assets', 'starter', 'kit.js')

type Pt = [number, number]
/** 一次落笔：调用名 + 参数。状态赋值也记在这里（名就是属性名），方便验「落笔那一刻的状态」 */
type Call = [name: string, args: unknown[]]
type Transform = { a: number; b: number; c: number; d: number; e: number; f: number }
interface Gradient {
  stops: Array<[number, string]>
}
interface FakeCanvas {
  width: number
  height: number
  getContext: () => FakeCtx
  calls: Call[]
  gradients: Gradient[]
  /** 还没 restore 的 save 有几层：画完必须是 0 */
  depth(): number
}
interface FakeCtx extends Transform {
  canvas: FakeCanvas
  calls: Call[]
  // 其余成员一律是「录一笔」的假方法，类型上放开
  [key: string]: any
}

/** kit.js 是无类型的纯 JS：测试按「用到什么就声明什么」给它一层最小类型 */
interface Kit {
  setCanvasFactory(fn: () => FakeCanvas): void
  clearCache(): void
  memo<T>(key: string, make: () => T): T
  toTexture(w: number, h: number, draw: (ctx: FakeCtx) => void): FakeCanvas
  userBounds(ctx: FakeCtx): { x: number; y: number; w: number; h: number }
  prewarm(): void
  boil(t: number, fps?: number): number
  wobble(pts: Pt[], o?: { amp?: number; seed?: number; boil?: number }): Pt[]
  cutEdge(pts: Pt[], o?: { amp?: number; seed?: number }): Pt[]
  cutPath(pts: Pt[], k: number): Pt[]
  resample(pts: Pt[], step?: number): Pt[]
  pathLength(pts: Pt[]): number
  pathPoint(pts: Pt[], s: number): { x: number; y: number; angle: number }
  tracePartial(ctx: FakeCtx, pts: Pt[], k: number): void
  rectPath(ctx: FakeCtx, x: number, y: number, w: number, h: number): void
  roundRectPath(ctx: FakeCtx, x: number, y: number, w: number, h: number, r?: number): void
  circlePath(ctx: FakeCtx, x: number, y: number, r: number): void
  iso(x: number, y: number, z?: number): Pt
  isoBox(
    ctx: FakeCtx,
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number,
    colors: { top: string; left: string; right: string }
  ): void
  // 下面这些的选项对象五花八门，测试里按名传，类型上放开
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any
}

let kit: Kit
before(async () => {
  // 走文件 URL 动态导入：kit.js 没有 .d.ts，静态导入会被 typecheck 拦
  kit = await import(pathToFileURL(KIT_FILE).href)
})

/** 假量宽：中日韩字符 = 字号，其余字符 = 0.55 字号，空格 0.3——够验折行与自适应 */
function textWidth(cssFont: string, s: string): number {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(cssFont)?.[1] ?? 10)
  let w = 0
  for (const ch of s)
    w += ch === ' ' ? size * 0.3 : (ch.codePointAt(0) ?? 0) > 0x2e80 ? size : size * 0.55
  return w
}

/** 状态属性：赋值也记进 calls，restore 时把复原了的值带上 */
const STYLE_PROPS = new Set([
  'fillStyle',
  'strokeStyle',
  'lineWidth',
  'lineCap',
  'lineJoin',
  'globalAlpha',
  'globalCompositeOperation',
  'shadowColor',
  'shadowBlur',
  'shadowOffsetX',
  'shadowOffsetY',
  'font',
  'textBaseline',
  'textAlign'
])

function fakeCanvas(w = 1920, h = 1080): FakeCanvas {
  const calls: Call[] = []
  const gradients: Gradient[] = []
  const stack: Record<string, unknown>[] = []
  const t: Record<string, unknown> = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: '10px sans-serif',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    // 变换矩阵的六个分量：userBounds 与「影子平移后填」靠它验
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
    save() {
      stack.push(
        Object.fromEntries(Object.entries(t).filter(([, v]) => typeof v !== 'function'))
      )
    },
    restore() {
      const s = stack.pop()
      if (!s) return
      // 真画布的 restore 会把 save 之后新加的状态也收走，这里照做
      for (const k of Object.keys(t)) if (!(k in s) && typeof t[k] !== 'function') delete t[k]
      Object.assign(t, s)
      calls.push([
        'restore',
        [Object.fromEntries(Object.entries(s).filter(([k]) => STYLE_PROPS.has(k)))]
      ])
    },
    getTransform: (): Transform => ({
      a: t.a as number,
      b: t.b as number,
      c: t.c as number,
      d: t.d as number,
      e: t.e as number,
      f: t.f as number
    }),
    translate(x: number, y: number) {
      calls.push(['translate', [x, y]])
      t.e = (t.a as number) * x + (t.c as number) * y + (t.e as number)
      t.f = (t.b as number) * x + (t.d as number) * y + (t.f as number)
    },
    scale(x: number, y: number) {
      calls.push(['scale', [x, y]])
      t.a = (t.a as number) * x
      t.b = (t.b as number) * x
      t.c = (t.c as number) * y
      t.d = (t.d as number) * y
    },
    rotate(r: number) {
      calls.push(['rotate', [r]])
      const cs = Math.cos(r)
      const sn = Math.sin(r)
      const { a, b, c, d } = t as unknown as Transform
      Object.assign(t, { a: a * cs + c * sn, b: b * cs + d * sn, c: c * cs - a * sn, d: d * cs - b * sn })
    },
    measureText: (s: string) => ({ width: textWidth(String(t.font), s) }),
    createPattern: (...a: unknown[]) => {
      calls.push(['createPattern', a])
      return { kind: 'pattern' }
    },
    createRadialGradient: (...a: unknown[]) => {
      calls.push(['createRadialGradient', a])
      const g: Gradient & { addColorStop(o: number, c: string): void } = {
        stops: [],
        addColorStop(o, c) {
          this.stops.push([o, c])
        }
      }
      gradients.push(g)
      return g
    },
    createImageData: (iw: number, ih: number) => ({
      width: iw,
      height: ih,
      data: new Uint8ClampedArray(iw * ih * 4)
    }),
    putImageData: (...a: unknown[]) => void calls.push(['putImageData', a]),
    drawImage: (...a: unknown[]) => void calls.push(['drawImage', a])
  }
  const ctx = new Proxy(t, {
    get(target, p: string) {
      if (p in target) return target[p]
      return (...a: unknown[]) => void calls.push([p, a])
    },
    set(target, p: string, v) {
      if (STYLE_PROPS.has(p)) calls.push([p, [v]])
      target[p] = v
      return true
    }
  }) as FakeCtx
  const canvas: FakeCanvas = { width: w, height: h, getContext: () => ctx, calls, gradients, depth: () => stack.length }
  t.canvas = canvas
  t.calls = calls
  t.gradients = gradients
  return canvas
}

/** kit.newCanvas 造出来的每一块画布（瓦片、纸、贴图） */
const made: FakeCanvas[] = []

beforeEach(() => {
  made.length = 0
  kit.clearCache()
  kit.setCanvasFactory(() => {
    const c = fakeCanvas(1, 1)
    made.push(c)
    return c
  })
})

/** 画一遍：返回落笔序列；离开时 save / restore 必须配平 */
function draw(fn: (ctx: FakeCtx) => void, w = 1920, h = 1080) {
  const c = fakeCanvas(w, h)
  fn(c.getContext())
  assert.equal(c.depth(), 0, '画完还有没 restore 的 save：状态会漏到后面的画面上')
  return { c, calls: c.calls, names: ops(c.calls), ctx: c.getContext() }
}

/** 只看落笔（滤掉状态赋值与 save / restore） */
const ops = (calls: Call[]): string[] =>
  calls
    .map(([n]) => n)
    .filter((n) => !STYLE_PROPS.has(n) && n !== 'save' && n !== 'restore')

/** 第 nth 次 op 落笔时，状态属性 prop 的取值（中途的 restore 也算数） */
function stateAt(calls: Call[], op: string, prop: string, nth = 0): unknown {
  let seen = 0
  let v: unknown
  for (const [n, a] of calls) {
    if (n === prop) v = a[0]
    if (n === 'restore' && prop in (a[0] as object))
      v = (a[0] as Record<string, unknown>)[prop]
    seen += n === op ? 1 : 0
    if (n === op && seen === nth + 1) return v
  }
  return undefined
}

/** 一段路径的终点：最后一次 lineTo / 曲线 / moveTo 的末两个参数 */
function pathEnd(calls: Call[]): Pt {
  let end: Pt = [NaN, NaN]
  for (const [n, a] of calls)
    if (n === 'lineTo' || n === 'quadraticCurveTo' || n === 'moveTo' || n === 'arcTo')
      end = [a[a.length - 2] as number, a[a.length - 1] as number]
  return end
}

/** 一次 moveTo + lineTo = 一根线段 */
function segments(calls: Call[]): Array<[Pt, Pt]> {
  const out: Array<[Pt, Pt]> = []
  let s: Pt = [NaN, NaN]
  for (const [n, a] of calls) {
    if (n === 'moveTo') s = [a[0] as number, a[1] as number]
    if (n === 'lineTo') out.push([s, [a[0] as number, a[1] as number]])
  }
  return out
}

const near = (a: number, b: number, eps = 1e-6): void =>
  assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`)
const round = (v: unknown): number => Math.round((v as number) * 1e6) / 1e6

/** 折线：两段各 100，总长 200 */
const L: Pt[] = [
  [0, 0],
  [100, 0],
  [100, 100]
]
const cx = 960
const cy = 540
const rect = (c: FakeCtx): void => kit.rectPath(c, 100, 100, 400, 200)
const circle = (c: FakeCtx): void => kit.circlePath(c, 100, 100, 40)
const arcsOf = (calls: Call[]): number[][] =>
  calls.filter(([n]) => n === 'arc').map(([, a]) => a as number[])

// ===== 1. 纯函数：几何结果 =====

test('线沸帧号：每 1/fps 秒换一次、一秒恰好 fps 帧（抖线「呼吸」的节拍是确定的）', () => {
  assert.equal(kit.boil(0), 0)
  assert.equal(kit.boil(0.124, 8), 0)
  assert.equal(kit.boil(0.125, 8), 1, '边界值不因为浮点误差漏帧')
  assert.deepEqual(
    [...new Set(Array.from({ length: 800 }, (_, i) => kit.boil(i / 800, 8)))].sort(),
    [0, 1, 2, 3, 4, 5, 6, 7]
  )
  assert.equal(kit.boil(1, 12), 12)
})

test('抖线：两端钉死、中间点偏移不超 amp、同参数逐点一样、换线沸帧就换一组', () => {
  const a = kit.wobble(L, { amp: 2, seed: 3 })
  assert.deepEqual(a, kit.wobble(L, { amp: 2, seed: 3 }), '确定性：同参数必须逐点相同')
  assert.deepEqual([a[0], a[a.length - 1]], [L[0], L[2]], '线再抖也不能从锚点上飘走')
  const base = kit.resample(L, 6)
  assert.equal(a.length, base.length, '抖动不改变点数')
  let maxMove = 0
  for (let i = 1; i < a.length - 1; i++) {
    assert.ok(Math.abs(a[i][0] - base[i][0]) <= 2 && Math.abs(a[i][1] - base[i][1]) <= 2)
    maxMove = Math.max(maxMove, Math.hypot(a[i][0] - base[i][0], a[i][1] - base[i][1]))
  }
  assert.ok(maxMove > 0.05, '真的在抖，不是原样返回')
  assert.notDeepEqual(a, kit.wobble(L, { amp: 2, seed: 3, boil: 1 }), '换一帧线沸 = 换一组抖动')
  assert.notDeepEqual(a, kit.wobble(L, { amp: 2, seed: 4 }), '换种子 = 换一组抖动')
  assert.deepEqual(kit.wobble(L, { amp: 0 }), L, 'amp 0 原样返回')

  const cut = kit.cutEdge(L, { amp: 1.5, seed: 7 })
  assert.deepEqual(cut, kit.cutEdge(L, { amp: 1.5, seed: 7 }))
  assert.deepEqual([cut[0], cut[cut.length - 1]], [L[0], L[2]])
  assert.equal(cut.length, kit.resample(L, 16).length, '剪刀边用更疏的采样：直段感')
})

test('截断与采样：cutPath 按长度截、resample 等距、pathPoint 夹到两端并带方向', () => {
  assert.deepEqual(kit.cutPath(L, 0), [])
  assert.deepEqual(kit.cutPath(L, -1), [])
  assert.equal(kit.cutPath(L, 1), L, '整段原样返回，不复制')
  near(kit.pathLength(L), 200)
  near(kit.pathLength(kit.cutPath(L, 0.5)), 100)
  near(kit.pathLength(kit.cutPath(L, 0.37)), 74)
  let end = kit.cutPath(L, 0.5).at(-1)!
  assert.ok(Math.hypot(end[0] - 100, end[1]) < 1e-9, '一半正好停在拐点上')
  end = kit.cutPath(L, 0.25).at(-1)!
  assert.ok(Math.hypot(end[0] - 50, end[1]) < 1e-9, '四分之一停在第一段中点')

  const rs = kit.resample([[0, 0], [100, 0]], 10)
  assert.equal(rs.length, 11)
  assert.deepEqual([rs[0], rs.at(-1)], [
    [0, 0],
    [100, 0]
  ])
  for (let i = 1; i < rs.length; i++)
    near(Math.hypot(rs[i][0] - rs[i - 1][0], rs[i][1] - rs[i - 1][1]), 10)
  // 折线拐角处会抄近路（弦比弧短一点点）：点仍落在原折线上，抖线因此不会在尖角外飘出去
  const corner = kit.resample(L, 7)
  for (const [x, y] of corner)
    assert.ok(
      (Math.abs(y) < 1e-9 && x >= 0 && x <= 100) || (Math.abs(x - 100) < 1e-9 && y >= 0 && y <= 100),
      `(${x},${y}) 离开了原折线`
    )
  assert.ok(kit.pathLength(corner) > 190 && kit.pathLength(corner) < 200)

  assert.deepEqual(kit.pathPoint(L, 0), { x: 0, y: 0, angle: 0 })
  const mid = kit.pathPoint(L, 150)
  assert.ok(Math.hypot(mid.x - 100, mid.y - 50) < 1e-9)
  near(mid.angle, Math.PI / 2)
  const past = kit.pathPoint(L, 9999)
  assert.deepEqual([past.x, past.y], [100, 100], '走过头就停在终点')
  near(past.angle, Math.PI / 2)

  const partial = draw((x) => {
    x.beginPath()
    kit.tracePartial(x, L, 0.5)
  }, 400, 400).calls
  assert.deepEqual(pathEnd(partial), [100, 0], '只描前一半')
})

test('路径函数：圆角半径夹到短边一半，圆的负半径夹到 0', () => {
  const rr = draw((x) => kit.roundRectPath(x, 0, 0, 100, 50, 60), 400, 400).calls
  const arcs = rr.filter(([n]) => n === 'arcTo').map(([, a]) => a as number[])
  assert.equal(arcs.length, 4)
  assert.equal(rr.find(([n]) => n === 'closePath')?.length, 2, '圆角矩形要收口')
  for (const a of arcs) assert.equal(a[4], 25, '半径 60 超过短边一半，夹到 25')
  const neg = draw((x) => kit.circlePath(x, 10, 10, -3), 400, 400).calls
  assert.equal(neg.find(([n]) => n === 'arc')![1][2], 0)
})

test('等距投影：x 向右下、y 向左下、z 向上，并且是线性的（盒子才画得散不了）', () => {
  const at = (p: Pt, x: number, y: number) => {
    near(p[0], x)
    near(p[1], y)
  }
  at(kit.iso(0, 0, 0), 0, 0)
  at(kit.iso(1, 0, 0), Math.cos(Math.PI / 6), 0.5)
  at(kit.iso(0, 1, 0), -Math.cos(Math.PI / 6), 0.5)
  at(kit.iso(0, 0, 1), 0, -1)
  const [ax, ay] = kit.iso(30, 40, 5)
  const [bx, by] = kit.iso(30, 0, 0)
  const [qx, qy] = kit.iso(0, 40, 5)
  near(ax, bx + qx)
  near(ay, by + qy)
})

test('userBounds：把画布四角换回用户坐标——平移、缩放、退化矩阵都有口径', () => {
  const c = fakeCanvas(1920, 1080)
  const ctx = c.getContext()
  assert.deepEqual(kit.userBounds(ctx), { x: 0, y: 0, w: 1920, h: 1080 })
  ctx.save()
  ctx.translate(100, 50)
  assert.deepEqual(kit.userBounds(ctx), { x: -100, y: -50, w: 1920, h: 1080 })
  ctx.restore()
  ctx.save()
  ctx.scale(2, 2)
  assert.deepEqual(kit.userBounds(ctx), { x: 0, y: 0, w: 960, h: 540 }, '放大两倍：看得见的用户区域缩成四分之一')
  ctx.restore()
  ctx.save()
  ctx.scale(0, 1)
  assert.deepEqual(kit.userBounds(ctx), { x: 0, y: 0, w: 0, h: 0 }, '退化矩阵（scale 0，元素还没出场）给空盒：什么都看不见')
  ctx.restore()
  assert.equal(c.depth(), 0)
})

test('网点 / 排线的护栏：元素还没出场（scale 0）或点距细过 1 个设备像素时一个点都不铺', () => {
  // 真机踩坑（halftone-dossier 范例）：杯子 scale: pop 入场，首帧 pop = 0，旧口径退回两万像素的假画布，
  // 一层网点铺出两百万个点，页面首帧卡死、window.READY 永远不来
  const rect = (x: FakeCtx) => kit.rectPath(x, 0, 0, 340, 380)
  for (const [name, o] of [
    ['halftone', { step: 100, density: 1 }],
    ['hatch', { gap: 100 }]
  ] as const) {
    const tile = (x: FakeCtx) => kit[name](x, rect, o)
    for (const s of [0, 0.001]) {
      const r = draw((x) => {
        x.translate(300, 200)
        x.scale(s, s)
        tile(x)
      })
      assert.deepEqual(r.names, ['translate', 'scale'], `${name} × scale ${s}：只留变换那两笔，不裁不铺`)
    }
    // 缩回去但点距还看得清（100 用户单位 × 0.2 = 20 设备像素）：照铺
    const far = draw((x) => {
      x.scale(0.2, 0.2)
      tile(x)
    }).calls
    assert.ok(ops(far).includes('clip'), `${name}：点距 ≥ 1 设备像素就照常裁进形状`)
  }
})

test('字体栈：每条都以通用族收尾，并且至少带一个 Windows 与一个苹果字体（渲染机不随包带字体）', () => {
  const win = ['Microsoft YaHei', 'SimHei', 'SimSun', 'KaiTi', 'FangSong', 'Arial Black', 'Impact', 'Consolas', 'Segoe Print', 'Comic Sans MS']
  const mac = ['PingFang SC', 'Songti SC', 'Kaiti SC', 'STKaiti', 'STFangsong', 'Helvetica Neue', 'SF Mono', 'Menlo']
  const generic = ['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy']
  assert.ok(Object.keys(kit.FONT).length >= 8)
  for (const [key, stack] of Object.entries(kit.FONT as Record<string, string>)) {
    const fams = stack.split(',').map((s) => s.trim().replace(/^"|"$/g, ''))
    assert.ok(generic.includes(fams.at(-1)!), `${key} 要以通用族收尾：${stack}`)
    assert.ok(fams.some((f) => win.includes(f)), `${key} 缺 Windows 字体：${stack}`)
    assert.ok(fams.some((f) => mac.includes(f)), `${key} 缺 macOS 字体：${stack}`)
    for (const f of fams)
      assert.ok(!/\.(ttf|otf|woff2?)$|fonts\//.test(f), `${key} 不许引用字体文件：本工程不带字体文件`)
  }
  assert.equal(kit.font(48, kit.FONT.song, 900), `900 48px ${kit.FONT.song}`)
  assert.equal(kit.font(20), `700 20px ${kit.FONT.sans}`)
})

// ===== 2. 绘制：落笔顺序、落笔那一刻的状态、画完复原 =====

test('strokeHand：圆头圆角、只落一笔、画到 progress 为止，画完状态复原', () => {
  const { calls, names, ctx } = draw((x) => kit.strokeHand(x, L, { color: '#123456', width: 4, amp: 0 }), 400, 400)
  assert.equal(names.filter((n) => n === 'stroke').length, 1, '一笔就是一笔')
  assert.equal(stateAt(calls, 'stroke', 'lineCap'), 'round')
  assert.equal(stateAt(calls, 'stroke', 'lineJoin'), 'round')
  assert.equal(stateAt(calls, 'stroke', 'lineWidth'), 4)
  assert.equal(stateAt(calls, 'stroke', 'strokeStyle'), '#123456')
  assert.deepEqual(pathEnd(calls), [100, 100])
  assert.equal(ctx.lineWidth, 1)
  assert.equal(ctx.lineCap, 'butt')
  assert.equal(ctx.strokeStyle, '#000000')

  const half = draw((x) => kit.strokeHand(x, L, { amp: 0, progress: 0.5 }), 400, 400).calls
  assert.deepEqual(pathEnd(half), [100, 0], '画到一半停在拐点上')
  assert.equal(draw((x) => kit.strokeHand(x, L, { progress: 0 }), 400, 400).names.length, 0, 'progress 0 一笔都不落')
  assert.equal(draw((x) => kit.strokeHand(x, [[5, 5]], {}), 400, 400).names.length, 0, '只有一个点画不成线')
})

test('pencilLine：两遍细抖线叠出砂砾，第二遍更细更淡', () => {
  const { calls, ctx } = draw((x) => kit.pencilLine(x, L, { width: 2 }), 400, 400)
  assert.equal(calls.filter(([n]) => n === 'stroke').length, 2)
  assert.equal(stateAt(calls, 'stroke', 'lineWidth', 0), 2)
  assert.equal(stateAt(calls, 'stroke', 'lineWidth', 1), 1.2)
  assert.ok(
    (stateAt(calls, 'stroke', 'globalAlpha', 1) as number) < (stateAt(calls, 'stroke', 'globalAlpha', 0) as number)
  )
  assert.equal(ctx.globalAlpha, 1)
  assert.equal(draw((x) => kit.pencilLine(x, L, { progress: 0 }), 400, 400).names.length, 0)
})

test('markerFill：multiply + 半透明，重叠处才自然加深；画完复合模式复原', () => {
  const { calls, names, ctx } = draw((x) => kit.markerFill(x, rect, '#FFD24D', 0.4))
  assert.deepEqual(names, ['beginPath', 'rect', 'fill'])
  assert.equal(stateAt(calls, 'fill', 'globalCompositeOperation'), 'multiply')
  assert.equal(stateAt(calls, 'fill', 'globalAlpha'), 0.4)
  assert.equal(stateAt(calls, 'fill', 'fillStyle'), '#FFD24D')
  assert.equal(ctx.globalCompositeOperation, 'source-over')
  assert.equal(ctx.globalAlpha, 1)
})

test('arrow：杆停在箭头根，箭头是实心三角', () => {
  const { calls, names } = draw((x) => kit.arrow(x, 0, 0, 100, 0, { head: 10 }))
  assert.equal(names.filter((n) => n === 'stroke').length, 1)
  assert.equal(names.filter((n) => n === 'fill').length, 1)
  assert.deepEqual(
    calls.filter(([n]) => n === 'lineTo').map(([, a]) => (a as number[]).map(round)),
    [
      [90, 0],
      [90, 5],
      [90, -5]
    ]
  )
})

/** 一根线段在垂直于 angle 方向上的偏移（相对画布中心） */
function perpOf([s]: [Pt, Pt], angle: number): number {
  return -Math.sin(angle) * (s[0] - cx) + Math.cos(angle) * (s[1] - cy)
}
function alongOf([s, e]: [Pt, Pt], angle: number): number {
  return Math.cos(angle) * (e[0] - s[0]) + Math.sin(angle) * (e[1] - s[1])
}

test('hatch：裁进形状、平行线间距恒等于 gap、phase 让排线沿法向滑动', () => {
  const run = (o: Record<string, unknown>) =>
    draw((x) => kit.hatch(x, rect, { gap: 100, width: 2, color: '#333333', ...o })).calls
  for (const angle of [0, Math.PI / 2, Math.PI / 3]) {
    const calls = run({ angle })
    assert.ok(ops(calls).includes('clip'), '排线要裁进形状里')
    assert.equal(stateAt(calls, 'stroke', 'lineWidth'), 2)
    assert.equal(stateAt(calls, 'stroke', 'strokeStyle'), '#333333')
    const segs = segments(calls)
    assert.ok(segs.length > 10, `角度 ${angle}：排线要铺满可见区（${segs.length} 根）`)
    // 每根线都沿 angle 方向、一样长；相邻两根沿法向正好隔 gap
    const span = alongOf(segs[0], angle)
    const offsets = segs.map((s) => perpOf(s, angle)).sort((p, q) => p - q)
    for (const s of segs) near(alongOf(s, angle), span)
    for (let i = 1; i < offsets.length; i++) near(offsets[i] - offsets[i - 1], 100)
    assert.deepEqual(calls, run({ angle }), '确定性：同参数落笔逐笔相同')
  }
  // phase 只挪位置不挪间距：相对 phase 0 整体平移，模 gap 仍是同一个偏移
  const base = segments(run({ angle: 0 })).map((s) => perpOf(s, 0)).sort((p, q) => p - q)
  const phased = segments(run({ angle: 0, phase: 50 })).map((s) => perpOf(s, 0)).sort((p, q) => p - q)
  near(phased[0] - base[0], 50)
  for (const p of phased) near(((p - base[0] - 50) % 100) + 50, 50)
  assert.equal(draw((x) => kit.hatch(x, rect, { gap: 0 })).names.length, 0, 'gap 0 不画：不会无限循环')
})

test('halftone：裁进形状、点落在 step 格点上、半径 = density × step × maxR；镜头缩放时点跟纸走', () => {
  const plain = draw((x) => kit.halftone(x, rect, { step: 100, density: 1, maxR: 0.5, angle: 0 }))
  assert.ok(plain.names.includes('clip'))
  assert.equal(stateAt(plain.calls, 'fill', 'fillStyle'), '#111')
  const arcs = arcsOf(plain.calls)
  assert.ok(arcs.length > 200, `点阵要铺满可见区（${arcs.length} 个点）`)
  for (const [x, y, r] of arcs) {
    assert.ok(Math.abs((x - cx) % 100) < 1e-6 && Math.abs((y - cy) % 100) < 1e-6, `点 (${x},${y}) 不在格点上`)
    assert.equal(r, 50)
  }
  assert.deepEqual(plain.calls, draw((x) => kit.halftone(x, rect, { step: 100, density: 1, maxR: 0.5, angle: 0 })).calls, '确定性：同参数逐点相同')

  // 密度可以是函数：渐变网点（点随 x 变大），太小的点直接跳过
  const grad = arcsOf(draw((x) => kit.halftone(x, rect, { step: 100, maxR: 0.5, angle: 0, density: (px: number) => px / 1920 })).calls)
  const byX = [...grad].sort((p, q) => p[0] - q[0])
  assert.ok(byX[0][2] < byX.at(-1)![2], '密度随 x 增大 → 点变大')
  assert.ok(byX[0][2] > 0.02 * 50, '密度不足 0.02 的点不画：那是一粒看不见的灰')
  // 密度被夹到 0~1：可见区边缘外一圈的点 x 会超过画幅，密度不能再涨
  for (const [x, , r] of grad) near(r, Math.min(1, Math.max(0, x / 1920)) * 50, 1e-9)
  assert.equal(arcsOf(draw((x) => kit.halftone(x, rect, { density: 0 })).calls).length, 0)
  assert.equal(draw((x) => kit.halftone(x, rect, { step: 0 })).names.length, 0, 'step 0 不画：不会无限循环')

  // 点画在用户坐标里：镜头拉远（画布缩小两倍）时格距不变、覆盖的用户区域变大——印刷网点的正确行为
  const zoomed = draw((x) => {
    x.scale(0.5, 0.5)
    kit.halftone(x, rect, { step: 100, density: 1, maxR: 0.5, angle: 0 })
  }).calls
  const far = arcsOf(zoomed)
  assert.ok(far.length > arcs.length * 3, `拉远后点数约翻四倍（${arcs.length} → ${far.length}）`)
  for (const [x, y, r] of far)
    assert.ok(Math.abs((x - 1920) % 100) < 1e-6 && Math.abs((y - 1080) % 100) < 1e-6 && r === 50, '格距与点半径不随镜头变')
})

test('paper：按参数缓存成一张画布，斑驳 / 颗粒 / 纤维各画一遍；关掉就只剩底色', () => {
  const p = kit.paper(800.3, 600, { tone: '#F4EFE4', seed: 2 })
  assert.equal(made[0], p)
  assert.equal(p.width, 801)
  assert.equal(p.height, 600, '画布尺寸向上取整')
  assert.equal(made.length, 3, '颗粒瓦片 + 低分辨率斑驳 + 纸本身，一共三块画布')
  assert.equal(kit.paper(800.3, 600, { tone: '#F4EFE4', seed: 2 }), p, '同参数同一张：贴图只画一次')
  assert.equal(made.length, 3, '命中缓存不再造画布')
  assert.notEqual(kit.paper(800.3, 600, { tone: '#F4EFE4', seed: 3 }), p, '换种子是另一张纸')
  const x = p.getContext()
  assert.deepEqual(x.calls[0], ['fillStyle', ['#F4EFE4']], '第一笔是铺底色')
  assert.ok(x.calls.some(([n]) => n === 'drawImage'), '斑驳是低分辨率噪声放大贴上去的')
  assert.equal(stateAt(x.calls, 'drawImage', 'globalCompositeOperation'), 'overlay')
  assert.equal(x.calls.filter(([n]) => n === 'stroke').length, 40, '纤维根数 = fiber')
  assert.equal(x.globalAlpha, 1)
  assert.equal(x.globalCompositeOperation, 'source-over')

  kit.clearCache()
  assert.notEqual(kit.paper(800.3, 600, { tone: '#F4EFE4', seed: 2 }), p, '清缓存后重画')
  const flat = kit.paper(200, 100, { blotch: 0, grain: 0, fiber: 0 })
  assert.deepEqual(ops(flat.getContext().calls), ['fillRect'], '全关 = 一块纯色')
})

test('grain / scanlines / vignette / pattern：屏幕空间材质各画一遍，画完状态复原', () => {
  const g = draw((x) => kit.grain(x, 0, 0, 1920, 1080, { amount: 0.2, seed: 5 }))
  assert.deepEqual(g.names, ['createPattern', 'fillRect'])
  assert.deepEqual(g.calls.find(([n]) => n === 'fillRect')![1], [0, 0, 1920, 1080])
  assert.equal(stateAt(g.calls, 'fillRect', 'globalCompositeOperation'), 'overlay')
  assert.equal(stateAt(g.calls, 'fillRect', 'globalAlpha'), 0.2)
  assert.equal(g.ctx.globalAlpha, 1)
  assert.equal(g.ctx.globalCompositeOperation, 'source-over')
  assert.equal(draw((x) => kit.grain(x, 0, 0, 10, 10, { amount: 0 })).names.length, 0)

  const s = draw((x) => kit.scanlines(x, 1920, 1080, { gap: 4, alpha: 0.08 }))
  assert.deepEqual(s.names, ['createPattern', 'fillRect'])
  assert.equal(stateAt(s.calls, 'fillRect', 'globalAlpha'), 0.08)
  assert.equal(s.ctx.globalAlpha, 1)
  assert.equal(draw((x) => kit.scanlines(x, 1920, 1080, { alpha: 0 })).names.length, 0)

  const v = draw((x) => kit.vignette(x, 1920, 1080, { strength: 0.4 }))
  assert.deepEqual(v.names, ['createRadialGradient', 'fillRect'])
  assert.deepEqual(v.c.gradients[0].stops, [
    [0, 'rgba(0,0,0,0)'],
    [1, 'rgba(0,0,0,0.4)']
  ], '中心透明、边缘压到 strength')
  assert.equal(v.ctx.fillStyle, '#000000')
  assert.equal(draw((x) => kit.vignette(x, 1920, 1080, { strength: 0 })).names.length, 0)

  const dot = kit.pattern(g.ctx, 26, { color: '#111111', r: 1.5 })
  assert.deepEqual(dot, { kind: 'pattern' })
  assert.equal(kit.pattern(g.ctx, 26, { color: '#111111', r: 1.5 }), dot, '点阵瓦片按参数缓存')
  assert.notEqual(kit.pattern(g.ctx, 26, { color: '#111111', r: 1.5, bg: '#FFFFFF' }), dot)
  assert.deepEqual(
    ops(made.at(-1)!.getContext().calls),
    ['fillRect', 'beginPath', 'arc', 'fill'],
    '带底色的瓦片：先铺底，再画一个点'
  )
})

test('发光：线靠阴影铺光晕再叠亮芯，点是三段径向渐变（芯 → 色 → 透明）', () => {
  const line = (c: FakeCtx): void => {
    c.moveTo(0, 0)
    c.lineTo(100, 0)
  }
  const a = draw((x) => kit.glowStroke(x, line, { color: '#4DFF88', width: 3, blur: 14 }))
  assert.equal(a.names.filter((n) => n === 'stroke').length, 1, '没给 core 就只有光晕那一遍')
  assert.equal(stateAt(a.calls, 'stroke', 'shadowColor'), '#4DFF88')
  assert.equal(stateAt(a.calls, 'stroke', 'shadowBlur'), 14)
  assert.equal(a.ctx.shadowBlur, 0)
  assert.equal(a.ctx.shadowColor, 'rgba(0,0,0,0)')

  const b = draw((x) =>
    kit.glowStroke(x, line, { color: '#4DFF88', width: 3, blur: 14, core: '#FFFFFF', coreWidth: 1.2, passes: 2 })
  )
  assert.equal(b.names.filter((n) => n === 'stroke').length, 3, '两遍光晕 + 一遍亮芯')
  assert.equal(stateAt(b.calls, 'stroke', 'shadowBlur', 0), 14)
  assert.equal(stateAt(b.calls, 'stroke', 'shadowBlur', 2), 0, '亮芯不带光晕')
  assert.equal(stateAt(b.calls, 'stroke', 'lineWidth', 2), 1.2)
  assert.equal(stateAt(b.calls, 'stroke', 'strokeStyle', 2), '#FFFFFF')

  const d = draw((x) => kit.glowDot(x, 300, 200, 10, '#4DFF88', { blur: 24 }))
  assert.deepEqual(d.names, ['createRadialGradient', 'beginPath', 'arc', 'fill'])
  assert.deepEqual(d.calls[0][1], [300, 200, 0, 300, 200, 34], '渐变从圆心铺到 r + blur')
  assert.deepEqual(
    d.c.gradients[0].stops.map(([at]) => at),
    [0, 10 / 34, 1]
  )
  assert.deepEqual(
    d.c.gradients[0].stops.map(([, c]) => c),
    ['#FFFFFF', '#4DFF88', 'rgba(77,255,136,0)']
  )

  const f = draw((x) => kit.glowFill(x, circle, '#4DFF88'))
  assert.equal(stateAt(f.calls, 'fill', 'shadowBlur'), 18)
  assert.equal(stateAt(f.calls, 'fill', 'shadowColor'), '#4DFF88')
  assert.equal(f.ctx.shadowBlur, 0)
})

test('纸片：硬投影平移后填同形状、贴纸按「外描边 → 奶白边 → 填色」落笔、一档暗部留月牙', () => {
  const sh = draw((x) => kit.flatShadow(x, circle, { dx: 6, dy: 8, color: '#000000', alpha: 0.2 }))
  assert.deepEqual(sh.names, ['translate', 'beginPath', 'arc', 'fill'])
  assert.deepEqual(sh.calls[0][1], [6, 8])
  assert.equal(stateAt(sh.calls, 'fill', 'fillStyle'), '#000000')
  assert.equal(stateAt(sh.calls, 'fill', 'globalAlpha'), 0.2)
  assert.deepEqual([sh.ctx.e, sh.ctx.f], [0, 0], '画完影子回到原位')

  const st = draw((x) =>
    kit.sticker(x, circle, { fill: '#E8452C', edge: '#FFF8E7', edgeWidth: 6, outline: '#2B1D14', outlineWidth: 2 })
  )
  assert.deepEqual(
    st.names.filter((n) => n === 'fill' || n === 'stroke'),
    ['stroke', 'stroke', 'fill']
  )
  assert.deepEqual(
    st.calls
      .filter(([n]) => n === 'stroke')
      .map((_, i) => [stateAt(st.calls, 'stroke', 'strokeStyle', i), stateAt(st.calls, 'stroke', 'lineWidth', i)]),
    [
      ['#2B1D14', 16],
      ['#FFF8E7', 12]
    ],
    '先描最宽的外描边，再描窄一层的奶白边'
  )
  assert.equal(stateAt(st.calls, 'fill', 'fillStyle'), '#E8452C')

  const soft = draw((x) => kit.sticker(x, circle, { shadow: { dx: 0, dy: 6, blur: 10, alpha: 0.3 } }))
  assert.equal(soft.names.filter((n) => n === 'fill').length, 2, '带软投影：先在原位画一层当影子，再画贴纸本体')
  assert.equal(stateAt(soft.calls, 'fill', 'shadowBlur', 0), 10)
  assert.equal(stateAt(soft.calls, 'fill', 'shadowBlur', 1), 0, '本体不带光晕')
  assert.equal(stateAt(soft.calls, 'fill', 'shadowOffsetY', 0), 6)

  const tt = draw((x) => kit.twoTone(x, circle, { light: '#FFD24D', dark: '#D9822B', dx: 5, dy: 5 }))
  assert.deepEqual(tt.names, ['beginPath', 'arc', 'fill', 'clip', 'translate', 'beginPath', 'arc', 'fill'])
  assert.equal(stateAt(tt.calls, 'fill', 'fillStyle', 0), '#D9822B', '先整块填暗色')
  assert.equal(stateAt(tt.calls, 'fill', 'fillStyle', 1), '#FFD24D', '再把亮色副本裁进形状')
  assert.deepEqual(tt.calls.find(([n]) => n === 'translate')![1], [-5, -5], '亮色向左上偏移，右下留一弯月牙')
  assert.deepEqual([tt.ctx.e, tt.ctx.f], [0, 0])
})

test('isoBox：三个面各一色（右 → 左 → 顶），顶面四角就是四个角点的等距投影', () => {
  const colors = { top: '#F5F0E6', left: '#B8A98C', right: '#8C7A5A' }
  const box = draw((x) => kit.isoBox(x, 10, 20, 0, 100, 80, 50, colors))
  const fills = box.calls.filter(([n]) => n === 'fill')
  assert.equal(fills.length, 3)
  assert.deepEqual(
    [0, 1, 2].map((i) => stateAt(box.calls, 'fill', 'fillStyle', i)),
    ['#8C7A5A', '#B8A98C', '#F5F0E6']
  )
  const topCalls = box.calls.slice(box.calls.indexOf(fills[1]) + 1, box.calls.indexOf(fills[2]))
  const pts = topCalls.filter(([n]) => n === 'moveTo' || n === 'lineTo').map(([, a]) => a as number[])
  const want = [
    [0, 0, 50],
    [100, 0, 50],
    [100, 80, 50],
    [0, 80, 50]
  ].map(([a, b, z]) => kit.iso(10 + a, 20 + b, z))
  assert.deepEqual(
    pts.map((p) => p.map(round)),
    want.map((p) => p.map(round))
  )
  const flat = draw((x) => kit.isoBox(x, 0, 0, 0, 100, 80, 0, colors))
  assert.equal(flat.calls.filter(([n]) => n === 'fill').length, 1, '高度 0 = 只剩一块顶板')
})

test('图解：引线是「点 → 斜线 → 水平段」，肢体是圆头二次曲线、bend 决定弯向', () => {
  const l = draw((x) => kit.leader(x, 10, 20, 110, 60, { len: 40, dot: 3 }))
  assert.deepEqual(
    l.calls.filter(([n]) => n === 'moveTo' || n === 'lineTo').map(([, a]) => a),
    [
      [10, 20],
      [110, 60],
      [150, 60]
    ]
  )
  assert.deepEqual(l.calls.find(([n]) => n === 'arc')![1].slice(0, 3), [10, 20, 3], '锚点是一个实心圆点')
  assert.equal(stateAt(l.calls, 'stroke', 'lineCap'), 'round')
  assert.equal(l.names.includes('fill'), true)
  assert.equal(
    draw((x) => kit.leader(x, 10, 20, 110, 60, { dot: 0 })).names.includes('fill'),
    false,
    'dot:0 不画锚点'
  )

  const bend = draw((x) => kit.limb(x, 0, 0, 100, 0, { bend: 0.5, width: 6, color: '#123456' }))
  assert.deepEqual(bend.names, ['beginPath', 'moveTo', 'quadraticCurveTo', 'stroke'])
  assert.deepEqual(bend.calls.find(([n]) => n === 'quadraticCurveTo')![1].map(round), [50, 50, 100, 0])
  assert.equal(stateAt(bend.calls, 'stroke', 'lineWidth'), 6)
  assert.equal(stateAt(bend.calls, 'stroke', 'lineCap'), 'round')
  const straight = draw((x) => kit.limb(x, 0, 0, 100, 0, { bend: 0 })).calls
  assert.deepEqual(straight.find(([n]) => n === 'quadraticCurveTo')![1].map(round), [50, 0, 100, 0])
})

// ===== 3. 文字与其它 =====

test('折行与自适应：中日韩按字、英文按词不断开，字号放到装得下为止', () => {
  const { ctx } = draw(() => {})
  ctx.font = kit.font(40)
  assert.deepEqual(kit.wrapText(ctx, '一二三四五六七', 160), ['一二三四', '五六七'])
  assert.deepEqual(kit.wrapText(ctx, 'hello world foo', 250), ['hello world', 'foo'])
  assert.deepEqual(kit.wrapText(ctx, 'ab\n\ncd', 1000), ['ab', '', 'cd'], '手动换行原样保留，空行也留')
  assert.equal(kit.fitSize(ctx, '一二三四五', kit.FONT.song, 900, 200, 60), 40)
  assert.equal(kit.fitSize(ctx, '一二三四五', kit.FONT.song, 900, 90, 60), 18)
  assert.equal(kit.fitSize(ctx, '一二三四五', kit.FONT.song, 900, 10, 60), 10, '装不下也停在 minSize，不无限缩成蚂蚁字')
})

test('textReveal：k=0 不落笔；升起 = 固定剪切框 + 上移；擦出 = 剪切框随 k 长大', () => {
  assert.equal(draw((x) => kit.textReveal(x, '标题', 100, 200, 0)).names.length, 0)
  assert.equal(draw((x) => kit.textReveal(x, '', 100, 200, 1)).names.length, 0, '空串不落笔')

  const up = draw((x) => kit.textReveal(x, '标题', 100, 200, 1))
  assert.deepEqual(up.names, ['beginPath', 'rect', 'clip', 'translate', 'fillText'])
  assert.deepEqual(up.calls.find(([n]) => n === 'fillText')![1], ['标题', 100, 200], 'k=1 字正好落在基线点上')
  assert.deepEqual(up.calls.find(([n]) => n === 'translate')![1], [0, 0])
  assert.equal(stateAt(up.calls, 'fillText', 'font'), kit.font(32))
  assert.equal(stateAt(up.calls, 'fillText', 'textBaseline'), 'alphabetic')
  assert.equal(stateAt(up.calls, 'fillText', 'textAlign'), 'left')

  const half = draw((x) => kit.textReveal(x, '标题', 100, 200, 0.5, { size: 40 }))
  assert.deepEqual(half.calls.find(([n]) => n === 'translate')![1], [0, 26], '升到一半：还差 0.5 × 1.3 × 字号')
  assert.equal(half.ctx.font, '10px sans-serif', '画完字号复原')

  const right = draw((x) => kit.textReveal(x, 'AB', 100, 200, 0.5, { size: 40, dir: 'right' }))
  assert.deepEqual(right.calls.find(([n]) => n === 'rect')![1].map(round), [94, 162, 28, 50], '剪切框宽度 = 字宽 × k')
  assert.ok(right.names.includes('clip') && !right.names.includes('translate'))
  const left = draw((x) => kit.textReveal(x, 'AB', 100, 200, 0.5, { size: 40, dir: 'left' }))
  assert.deepEqual(left.calls.find(([n]) => n === 'rect')![1].map(round), [94 + 28, 162, 28, 50], '从左擦出：剪切框贴右半边')
})

test('subtitle：自动折行、返回块高、字画在底里；bg:null 不画底，align 决定字的落点', () => {
  let h = 0
  const a = draw((x) => {
    h = kit.subtitle(x, '一二三四五六七', { x: 80, y: 100, w: 200, size: 40 })
  })
  assert.equal(h, 134, '两行：2 × (40×1.35 + 6) − 6 + 2×10')
  assert.deepEqual(a.calls.find(([n]) => n === 'rect')![1], [80, 100, 200, 134], '底 = 块的矩形')
  assert.deepEqual(
    a.calls.filter(([n]) => n === 'fillText').map(([, args]) => args),
    [
      ['一二三四', 90, 152],
      ['五六七', 90, 212]
    ]
  )
  assert.equal(stateAt(a.calls, 'fill', 'fillStyle'), 'rgba(0,0,0,0.55)')
  assert.equal(stateAt(a.calls, 'fillText', 'fillStyle'), '#FFFFFF')
  assert.equal(stateAt(a.calls, 'fillText', 'font'), kit.font(40, kit.FONT.sans, 500), '字幕字重 500：比正文细')

  const b = draw((x) => {
    h = kit.subtitle(x, ['短句'], { x: 80, y: 600, w: 400, size: 34, bg: null, align: 'center' })
  })
  assert.equal(b.names.includes('fill'), false, 'bg:null 不画底，只落字')
  near(h, 34 * 1.35 + 20)
  assert.deepEqual(b.calls.find(([n]) => n === 'fillText')![1], ['短句', 280, 600 + 10 + 34 * 1.05])
  assert.equal(stateAt(b.calls, 'fillText', 'textAlign'), 'center')
  assert.equal(b.ctx.textAlign, 'left')
})

test('subtitle 的双语条与竖杠：行各带字号（只在不同字号的行之间换字体）、高度按各行累加、bar 在左缘画一道', () => {
  let h = 0
  const a = draw((x) => {
    h = kit.subtitle(x, ['咖啡因如何赶走困意', { text: 'HOW CAFFEINE WORKS', size: 28 }], {
      x: 80,
      y: 100,
      w: 440,
      size: 36,
      bg: '#F8F7F3',
      color: '#161C3A',
      bar: '#0E9F7A'
    })
  })
  // 真机踩坑：包豪斯手册要「中文 36 在上、英文 28 在下」，旧版一个块只有一种字号，弱模型只能自己另写一个
  near(h, 36 * 1.35 + 28 * 1.35 + 6 + 20)
  assert.deepEqual(
    a.calls.filter(([n]) => n === 'fillText').map(([, args]) => args),
    [
      ['咖啡因如何赶走困意', 90, 100 + 10 + 36 * 1.05],
      ['HOW CAFFEINE WORKS', 90, 100 + 10 + 36 * 1.35 + 6 + 28 * 1.05]
    ]
  )
  assert.equal(stateAt(a.calls, 'fillText', 'font', 0), kit.font(36, kit.FONT.sans, 500))
  assert.equal(stateAt(a.calls, 'fillText', 'font', 1), kit.font(28, kit.FONT.sans, 500), '第二行换成自己的字号')
  // 字体只跟着字号走：开局一次、量第二行字宽换一次、落笔时两行各换回自己的字号
  assert.deepEqual(
    a.calls.filter(([n]) => n === 'font').map(([, args]) => args[0]),
    [kit.font(36, kit.FONT.sans, 500), kit.font(28, kit.FONT.sans, 500), kit.font(36, kit.FONT.sans, 500), kit.font(28, kit.FONT.sans, 500)]
  )
  assert.deepEqual(
    a.calls.filter(([n]) => n === 'fillRect').map(([, args]) => args),
    [[80, 100, 6, h]],
    '竖杠贴左缘，高就是块高（调用方不用再算一遍）'
  )
  assert.equal(stateAt(a.calls, 'fillRect', 'fillStyle'), '#0E9F7A')
  // 同字号的行不重复设字体：单语调用与旧版落笔一模一样；没传 bar 就不画竖杠
  const same = draw((x) => kit.subtitle(x, ['上', '下'], { x: 0, y: 0, w: 400, size: 34 }))
  assert.equal(same.calls.filter(([n]) => n === 'font').length, 1)
  assert.equal(same.calls.filter(([n]) => n === 'fillRect').length, 0)
})

test('asDecorative / asTransition：标记只在 fn 里生效、嵌套后复原、没有 window 也不抛', () => {
  const g = globalThis as unknown as { window?: Record<string, unknown> }
  const prev = g.window
  g.window = {}
  try {
    const seen: unknown[] = []
    kit.asDecorative(() => {
      seen.push(g.window!.__msrTextRole)
      kit.asTransition(() => seen.push(g.window!.__msrTextRole))
      seen.push(g.window!.__msrTextRole)
    })
    // 比对用拷贝：assert.deepEqual 带断言签名，直接传 seen 会把它收窄成字符串数组
    assert.deepEqual([...seen], ['decorative', 'transition', 'decorative'])
    assert.equal('__msrTextRole' in g.window!, false, '出作用域就摘掉，不给后面的字留标记')
    kit.asTransition(() => seen.push(g.window!.__msrTextRole))
    assert.deepEqual([...seen].at(-1), 'transition')
  } finally {
    if (prev === undefined) delete g.window
    else g.window = prev
  }
  let ran = false
  kit.asDecorative(() => {
    ran = true
  })
  assert.equal(ran, true, '没有 window（出片渲染机之外）照常执行')
})

test('withClip / withTransform：fn 在裁剪或局部坐标系里跑，出来一切复原', () => {
  let ran = false
  const a = draw((x) => kit.withClip(x, circle, () => void (ran = true)))
  assert.deepEqual(a.names, ['beginPath', 'arc', 'clip'])
  assert.equal(ran, true)

  let matrix: unknown
  const b = draw((x) =>
    kit.withTransform(x, { x: 200, y: 100, scale: 2 }, () => void (matrix = x.getTransform()))
  )
  assert.deepEqual(
    matrix,
    { a: 2, b: 0, c: 0, d: 2, e: 200, f: 100 },
    'fn 里看到的是平移并放大后的坐标系'
  )
  assert.deepEqual(b.names, ['translate', 'scale'], '局部坐标系本身不落笔')
  assert.deepEqual([b.ctx.e, b.ctx.f, b.ctx.a, b.ctx.d], [0, 0, 1, 1])
})

test('toTexture / memo / prewarm：贴图画一次存成画布，缓存按键命中，预热后首帧不现做瓦片', () => {
  const tex = kit.toTexture(100.5, 50.2, (x) => x.fillRect(0, 0, 1, 1))
  assert.equal(made.at(-1), tex)
  assert.equal(tex.width, 101)
  assert.equal(tex.height, 51)
  assert.deepEqual(ops(tex.getContext().calls), ['fillRect'])

  const tag = { id: 1 }
  assert.equal(kit.memo('k', () => tag), tag)
  assert.equal(kit.memo('k', () => ({ id: 2 })), tag, '命中缓存不再调 make')
  kit.clearCache()
  assert.notEqual(kit.memo('k', () => ({ id: 3 })), tag)

  made.length = 0
  kit.prewarm()
  assert.ok(made.length > 0)
  const warmed = made.length
  draw((x) => kit.grain(x, 0, 0, 100, 100, { amount: 0.1, seed: 1 }))
  draw((x) => kit.scanlines(x, 100, 100))
  assert.equal(made.length, warmed, '预热过的颗粒瓦片与扫描线瓦片不再现做')
})

// ===== 4. 纪律：给弱模型抄的库，自己先不能跑偏 =====

test('纪律：kit.js 不许随机 / 时钟 / 动态执行，只依赖 ./motion.js，速查表写全每个导出且落在默认读窗内', () => {
  const src = readFileSync(KIT_FILE, 'utf8')
  // 整行注释不扫：头部纪律里本来就写着「不许 Math.random」
  const code = src.replace(/^\s*\/\/.*$/gm, '')
  for (const bad of ['Math.random', 'Date.now', 'performance.now', 'new Function', 'setTimeout', 'requestAnimationFrame'])
    assert.ok(!code.includes(bad), `kit.js 里出现了 ${bad}：技法必须是 t 的纯函数 + 固定种子`)
  assert.ok(
    !/\beval\s*\(/.test(code) && !/addEventListener|fetch\s*\(/.test(code),
    '不挂监听、不发请求：这个库只在 render(t) 里被同步调用'
  )

  const imports = [...code.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1])
  assert.deepEqual(imports, ['./motion.js'], '只依赖同目录的 motion.js，不引第三方')

  // 速查表 = 真正的 import 语句之前的整段（第 8 行的「用法」注释里也有 import 字样，要按行首认）
  const header = src.slice(0, src.search(/^import\s/m))
  const names = [...src.matchAll(/^export\s+(?:function|const)\s+(\w+)/gm)].map((m) => m[1])
  assert.ok(names.length >= 50, `导出面变小时要回来改这条：现在 ${names.length} 个`)
  // setCanvasFactory 只给这份测试换假画布用：画面代码永远不该调它，所以不进速查表
  const internal = new Set(['setCanvasFactory'])
  for (const n of names)
    assert.ok(internal.has(n) || new RegExp(`\\b${n}\\b`).test(header), `导出 ${n} 不在头部速查表里：模型第一次读 kit.js 只看得到速查表`)

  const yaml = readFileSync(join(ROOT, 'config', 'agent-rules.yaml'), 'utf8')
  const window = Number(/read_default_lines:\s*(\d+)/.exec(yaml)![1])
  const lines = header.split('\n').length
  assert.ok(lines <= window, `速查表 ${lines} 行要落在默认读窗 ${window} 行内：否则模型读一次看不到全`)
})
