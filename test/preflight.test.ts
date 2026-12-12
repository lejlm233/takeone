/**
 * 出片前体检回归：每一条检查都对应一次真实事故，不能让它们悄悄失效。
 *
 * 这些错误在成片里表现为「黑帧 / 后段画面冻住 / 人被压扁」，肉眼很容易当成
 * 「素材就是这样」而放过，所以必须在渲染前挡下来。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runPreflight } from '../src/main/skills/preflight.ts'

/** 只要 SOF 段能读出宽高就够体检用，不追求可解码 */
function tinyJpeg(w: number, h: number): Buffer {
  const b = Buffer.alloc(20)
  b[0] = 0xff
  b[1] = 0xd8
  b[2] = 0xff
  b[3] = 0xe0
  b.writeUInt16BE(4, 4)
  b[6] = 0xff
  b[7] = 0xc0
  b.writeUInt16BE(11, 8)
  b[10] = 8
  b.writeUInt16BE(h, 11)
  b.writeUInt16BE(w, 13)
  return b
}

interface Ctx {
  dir: string
  studio: string
  cleanup: () => void
}

function setup(timeline: string): Ctx {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-pre-'))
  const studio = join(dir, 'studio')
  mkdirSync(join(studio, 'assets', 'clips'), { recursive: true })
  mkdirSync(join(dir, 'media'), { recursive: true })
  if (timeline) writeFileSync(join(studio, 'timeline.js'), timeline)
  // 预览契约：顶层就挂 window.render / window.DUR，别让这批体检被新加的预览闸挡住
  writeFileSync(
    join(studio, 'index.html'),
    '<script type="module" src="./preview.js"></script><script type="module">window.DUR = 4; window.render = function () {}; window.READY = true;</script>'
  )
  // 预览音频：给一份空产物，避免 preview-audio 的 warn 影响「warn 不拦出片」类断言
  mkdirSync(join(studio, 'audio'), { recursive: true })
  writeFileSync(join(studio, 'audio', 'music.wav'), Buffer.alloc(44))
  return { dir, studio, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function frames(studio: string, id: string, n: number, w = 1280, h = 720): void {
  const d = join(studio, 'assets', 'clips', id)
  mkdirSync(d, { recursive: true })
  for (let i = 1; i <= n; i++)
    writeFileSync(join(d, `${String(i).padStart(3, '0')}.jpg`), tinyJpeg(w, h))
}

const GOOD = `export const FPS = 24
export const DUR = 4
export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black'],
  subtitle: 'bottom-center, 32px',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert']
}
export const SHOTS = [
  { id: 'a', t0: 0, t1: 2, kind: 'clip', asset: 'x.jpg', at: 0, move: 'push', composition: 'left' },
  { id: 'b', t0: 2, t1: 4, kind: 'clip', asset: 'x.jpg', at: 0, move: 'wipe', composition: 'center' }
]
`

function run(c: Ctx): ReturnType<typeof runPreflight> {
  return runPreflight({
    projectDir: c.dir,
    studioAbs: c.studio,
    size: '1920x1080',
    ffprobe: 'ffprobe'
  })
}

test('干净的工程：全部通过', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(join(c.dir, 'media', 'x.jpg'), tinyJpeg(1280, 720))
    frames(c.studio, 'a', 48)
    frames(c.studio, 'b', 48)
    const r = run(c)
    assert.equal(r.ok, true, r.verdict)
    assert.equal(r.checks.filter((x) => x.status === 'fail').length, 0)
  } finally {
    c.cleanup()
  }
})

test('时间轴空洞：两个镜头之间空出 0.5 秒必须报出来', () => {
  const c = setup(`export const DUR = 4
export const SHOTS = [
  { id: 'a', t0: 0, t1: 1.5, kind: 'clip', asset: 'x.jpg' },
  { id: 'b', t0: 2, t1: 4, kind: 'clip', asset: 'x.jpg' }
]
`)
  try {
    writeFileSync(join(c.dir, 'media', 'x.jpg'), tinyJpeg(1280, 720))
    frames(c.studio, 'a', 36)
    frames(c.studio, 'b', 48)
    const r = run(c)
    assert.equal(r.ok, false)
    const gap = r.checks.find((x) => x.id === 'coverage-gap')
    assert.ok(gap && gap.status === 'fail', '空洞必须判 fail')
    assert.match(gap?.detail ?? '', /1\.50s 到 2\.00s/)
  } finally {
    c.cleanup()
  }
})

test('帧数不够：2 秒镜头只有 10 帧要拦下来', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(join(c.dir, 'media', 'x.jpg'), tinyJpeg(1280, 720))
    frames(c.studio, 'a', 10)
    frames(c.studio, 'b', 48)
    const r = run(c)
    assert.equal(r.ok, false)
    const f = r.checks.find((x) => x.id === 'clip-frames')
    assert.ok(f && f.status === 'fail')
    assert.match(f?.detail ?? '', /需要 48 帧、只有 10 帧/)
  } finally {
    c.cleanup()
  }
})

test('引用落空：时间轴指向不存在的素材要拦下来', () => {
  const c = setup(GOOD)
  try {
    frames(c.studio, 'a', 48)
    frames(c.studio, 'b', 48)
    const r = run(c)
    assert.equal(r.ok, false)
    const m = r.checks.find((x) => x.id === 'asset-missing')
    assert.ok(m && m.status === 'fail')
    assert.match(m?.detail ?? '', /x\.jpg/)
  } finally {
    c.cleanup()
  }
})

test('竖屏帧序列进横画幅：警告但不算不通过', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(join(c.dir, 'media', 'x.jpg'), tinyJpeg(1080, 1920))
    frames(c.studio, 'a', 48, 1080, 1920)
    frames(c.studio, 'b', 48, 1080, 1920)
    const r = run(c)
    assert.equal(r.ok, true, '方向不一致是构图问题，不该拦住出片')
    const d = r.checks.find((x) => x.id === 'frame-direction')
    assert.equal(d?.status, 'warn')
  } finally {
    c.cleanup()
  }
})

test('没有 timeline.js：如实说工程还没 scaffold', () => {
  const c = setup('')
  try {
    const r = run(c)
    assert.equal(r.ok, false)
    assert.match(r.verdict, /scaffold/)
  } finally {
    c.cleanup()
  }
})

/**
 * 2026-11-16 真机：五条片子里有一条的旁白六句全在 timeline.js 里、却一句都上不了轨
 * （写成 `{ start, end, text }`，旧解析只认 id 打头）。混音照旧出声，界面上旁白轨是空的。
 * 体检要能在出片前把这件事说出来——只警告不拦，音乐主导的片子本来就可以没旁白。
 */
test('配音在盘上、旁白轨却空：给 warn，不拦出片', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(join(c.dir, 'media', 'x.jpg'), tinyJpeg(1280, 720))
    frames(c.studio, 'a', 48)
    frames(c.studio, 'b', 48)
    mkdirSync(join(c.dir, 'audio'), { recursive: true })
    writeFileSync(join(c.dir, 'audio', 'vo-demo.wav'), 'RIFF')
    const r = run(c)
    const n = r.checks.find((x) => x.id === 'narration-track')
    assert.ok(n && n.status === 'warn', '盘上有配音、轨上没有，必须说出来')
    assert.match(n?.detail ?? '', /vo-demo\.wav/)
    assert.equal(r.ok, true, 'warn 不该把出片拦下来')
  } finally {
    c.cleanup()
  }
})

/**
 * P1 去模板化：没有 STYLE_LOCK 的片子，出片前体检必须判 fail。
 * 「默认卡片 + 弹入 + fade」不是风格，只是没做选择。
 */
test('没有风格锁：style-lock 判 fail', () => {
  const c = setup(GOOD.replace(/export const STYLE_LOCK = \{[\s\S]*?\}\n/, ''))
  try {
    writeFileSync(join(c.dir, 'media', 'x.jpg'), tinyJpeg(1280, 720))
    frames(c.studio, 'a', 48)
    frames(c.studio, 'b', 48)
    const r = run(c)
    assert.equal(r.ok, false)
    const s = r.checks.find((x) => x.id === 'style-lock')
    assert.ok(s && s.status === 'fail')
    assert.match(s?.detail ?? '', /STYLE_LOCK/)
  } finally {
    c.cleanup()
  }
})

test('四个镜头只有一个 move：shot-grammar 判 fail', () => {
  const c = setup(`export const DUR = 4
export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black'],
  subtitle: 'bottom-center',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert']
}
export const SHOTS = [
  { id: 'a', t0: 0, t1: 1, move: 'push', composition: 'left' },
  { id: 'b', t0: 1, t1: 2, move: 'push', composition: 'center' },
  { id: 'c', t0: 2, t1: 3, move: 'push', composition: 'right' },
  { id: 'd', t0: 3, t1: 4, move: 'push', composition: 'center' }
]
`)
  try {
    const r = run(c)
    assert.equal(r.ok, false)
    const g = r.checks.find((x) => x.id === 'shot-grammar')
    assert.ok(g && g.status === 'fail', '整片一个动作就是模板感')
    assert.match(g?.detail ?? '', /只用了 1 种 move/)
    assert.match(g?.detail ?? '', /签名动作「wipe」/)
  } finally {
    c.cleanup()
  }
})

test('20 秒只有一条音效：sound-design 判 fail', () => {
  const c = setup(`export const DUR = 20
export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black'],
  subtitle: 'bottom-center',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert']
}
export const SHOTS = [
  { id: 'a', t0: 0, t1: 10, move: 'push', composition: 'left' },
  { id: 'b', t0: 10, t1: 20, move: 'wipe', composition: 'center' }
]
export const CUES = [{ t: 1, sfx: 'thud' }]
`)
  try {
    const r = run(c)
    assert.equal(r.ok, false)
    const s = r.checks.find((x) => x.id === 'sound-design')
    assert.ok(s && s.status === 'fail')
    assert.match(s?.detail ?? '', /只有 1 条音效/)
  } finally {
    c.cleanup()
  }
})

test('旁白不出镜、配乐铺满：sound-design 给 J/L cut 的 warn，不拦出片', () => {
  const c = setup(`export const DUR = 12
export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black'],
  subtitle: 'bottom-center',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert']
}
export const SHOTS = [
  { id: 'a', t0: 0, t1: 6, move: 'push', composition: 'left' },
  { id: 'b', t0: 6, t1: 12, move: 'wipe', composition: 'center' }
]
export const CUES = [
  { t: 1, sfx: 'thud' },
  { t: 2, sfx: 'whoosh' },
  { t: 3, sfx: 'chime' },
  { t: 4, sfx: 'tick' },
  { t: 8, sfx: 'swoosh' },
  { t: 9, sfx: 'pop' }
]
export const NARRATION = [
  { id: 'v1', start: 1, end: 5, text: '第一句' },
  { id: 'v2', start: 7, end: 11, text: '第二句' }
]
`)
  try {
    writeFileSync(
      join(c.studio, 'score.mjs'),
      "const BED = { file: '../audio/bgm-bed.wav', at: 0, dur: 12 }\n"
    )
    const r = run(c)
    const s = r.checks.find((x) => x.id === 'sound-design')
    assert.ok(s && s.status === 'warn', '旁白每句都在镜头内部，要提醒 J/L cut')
    assert.match(s?.detail ?? '', /J cut|L cut/)
    assert.equal(r.ok, true, 'warn 不该把出片拦下来')
  } finally {
    c.cleanup()
  }
})

// ── 混用（STYLE_SET）：每种风格自己的词表与归属 ───────────────────────────────
const MIXED_SET = `export const STYLE_SET = {
  scene: {
    slug: 'tilt-shift',
    palette: ['#DCEBF5', '#7FC05A', '#FF5A00'],
    type: ['Overpass', 'Noto Sans SC'],
    subtitle: 'plate-bottom, 28px',
    moves: ['dive', 'track', 'rise', 'cut'],
    signature: 'dive',
    transitions: ['cut', 'dive']
  }
}`

const MIXED_SHOTS = [
  "  { id: 'a', t0: 0, t1: 2, move: 'wipe', composition: 'left' },",
  "  { id: 'b', t0: 2, t1: 4, move: 'push', composition: 'center' },",
  "  { id: 'c', t0: 4, t1: 6, move: 'dive', composition: 'right', style: 'scene' },",
  "  { id: 'd', t0: 6, t1: 8, move: 'track', composition: 'center', style: 'scene' }"
].join('\n')

function mixed(set: string, shots: string): string {
  return `export const FPS = 24
export const DUR = 8
export const STYLE_LOCK = {
  slug: 'swiss-motion',
  palette: ['#EAE9E5', '#111111', '#FF5A00'],
  type: ['Inter', 'Noto Sans SC'],
  subtitle: 'bottom-center, 28px',
  moves: ['push', 'wipe', 'cut', 'rise'],
  signature: 'wipe',
  transitions: ['wipe', 'cut']
}
${set}
export const SHOTS = [
${shots}
]
`
}

test('合规混用：style-lock 通过，detail 写明每套风格用了几镜', () => {
  const c = setup(mixed(MIXED_SET, MIXED_SHOTS))
  try {
    const r = run(c)
    const s = r.checks.find((x) => x.id === 'style-lock')
    assert.ok(s && s.status === 'pass', s?.detail)
    assert.match(s?.detail ?? '', /混用 scene\(2 镜\)/)
    const b = r.checks.find((x) => x.id === 'style-bridge')
    assert.ok(b && b.status === 'pass', '共享 #FF5A00 与 cut，衔接应当通过')
  } finally {
    c.cleanup()
  }
})

test('混用归属：style 不在 STYLE_SET 里、每种不足 2 镜，都判 fail', () => {
  const c = setup(
    mixed(MIXED_SET, MIXED_SHOTS.replace(/style: 'scene'/g, "style: 'film'"))
  )
  try {
    const s = run(c).checks.find((x) => x.id === 'style-lock')
    assert.ok(s && s.status === 'fail')
    assert.match(s?.detail ?? '', /不在 STYLE_SET 里：film/)
    assert.match(s?.detail ?? '', /scene 只用在 0 个镜头/)
  } finally {
    c.cleanup()
  }
})

test('混用词表：镜头 move 不属于它自己那套风格就判 fail', () => {
  const c = setup(
    mixed(MIXED_SET, MIXED_SHOTS.replace("move: 'dive'", "move: 'wipe'"))
  )
  try {
    const s = run(c).checks.find((x) => x.id === 'style-lock')
    assert.ok(s && s.status === 'fail')
    assert.match(s?.detail ?? '', /不属于它的 move：c\(wipe\)/)
  } finally {
    c.cleanup()
  }
})

test('混用衔接：没有共享色与字族时只给 warn，不拦出片', () => {
  const alien = MIXED_SET.replace(
    "palette: ['#DCEBF5', '#7FC05A', '#FF5A00']",
    "palette: ['#DCEBF5', '#7FC05A', '#E8574A']"
  ).replace("type: ['Overpass', 'Noto Sans SC']", "type: ['Overpass']")
  const c = setup(mixed(alien, MIXED_SHOTS))
  try {
    const r = run(c)
    const s = r.checks.find((x) => x.id === 'style-lock')
    assert.ok(s && s.status === 'pass', s?.detail)
    const b = r.checks.find((x) => x.id === 'style-bridge')
    assert.ok(b && b.status === 'warn')
    assert.match(b?.detail ?? '', /共享一个色或一种字体/)
    assert.equal(r.ok, true, 'warn 不该把出片拦下来')
  } finally {
    c.cleanup()
  }
})

test('预览契约：window.render / window.DUR 挂在 await 之后就拦下来', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(
      join(c.studio, 'index.html'),
      '<script type="module">await document.fonts.ready; window.DUR = 4; window.render = function () {};</script>'
    )
    const r = run(c)
    const p = r.checks.find((x) => x.id === 'preview-contract')
    assert.ok(p && p.status === 'fail', p?.detail)
    assert.match(p?.detail ?? '', /await/)
    assert.equal(r.ok, false, '预览推不动就是没做完，不该放行')
  } finally {
    c.cleanup()
  }
})

test('预览播放器：重写 index.html 时弄丢 preview.js 就拦下来', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(
      join(c.studio, 'index.html'),
      '<script type="module">window.DUR = 4; window.render = function () {}; window.READY = true;</script>'
    )
    const r = run(c)
    const p = r.checks.find((x) => x.id === 'preview-player')
    assert.ok(p && p.status === 'fail', p?.detail)
    assert.match(p?.detail ?? '', /preview\.js/)
  } finally {
    c.cleanup()
  }
})

test('预览契约：注释里提到 await 不算顶层 await，正确写法不该被误伤', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(
      join(c.studio, 'index.html'),
      '<script type="module">// 必须在顶层 await 之前挂好\nwindow.DUR = 4; window.render = function () {}; window.READY = true;\nawait loadFonts();</script>'
    )
    const r = run(c)
    const p = r.checks.find((x) => x.id === 'preview-contract')
    assert.ok(p && p.status === 'pass', p?.detail)
  } finally {
    c.cleanup()
  }
})

test('预览契约：只挂 window.FILM 不算数；没混音产物只给 warn', () => {
  const c = setup(GOOD)
  try {
    writeFileSync(
      join(c.studio, 'index.html'),
      '<script type="module">window.FILM = { dur: 4 };</script>'
    )
    rmSync(join(c.studio, 'audio', 'music.wav'))
    const r = run(c)
    const p = r.checks.find((x) => x.id === 'preview-contract')
    assert.ok(p && p.status === 'fail', p?.detail)
    assert.match(p?.detail ?? '', /window\.FILM/)
    const a = r.checks.find((x) => x.id === 'preview-audio')
    assert.ok(a && a.status === 'warn', a?.detail)
  } finally {
    c.cleanup()
  }
})
