/**
 * 时间轴形状契约的守卫（2026-11-15）。
 *
 * 背景：`timeline.js` 由 AI 写、界面静态解析，写法一偏轨道就空，一直到出片前才暴露。
 * 这里钉三件事：
 *   1. 契约样例真能解析（契约与解析器不许各说各话）；
 *   2. 每一条禁令都真被 write_studio_file 挡下（不是只写在提示词里）；
 *   3. 契约文字真进了三处（系统提示 / 落盘闸 / preflight），没有第四份自说自话的版本。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  TIMELINE_CONTRACT_SAMPLE,
  TIMELINE_CONTRACT_TEXT,
  timelineSourceProblem
} from '../src/shared/timeline-contract.ts'
import { parseTimelineSource } from '../src/shared/studio-outline.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8')
const SHOTS_ONLY = `export const DUR = 8;\nexport const SHOTS = [{ id: 'a', t0: 0, t1: 8 }];\n`

test('契约样例：三镜、六条音效、两句旁白、总长 8 秒，且自身过闸', () => {
  const o = parseTimelineSource(TIMELINE_CONTRACT_SAMPLE)
  assert.equal(o.shots.length, 3)
  assert.equal(o.cues.length, 6)
  assert.equal(o.narration.length, 2)
  assert.equal(o.totalSec, 8)
  assert.equal(o.totalSource, 'dur')
  assert.equal(o.styleLock?.slug, 'starter', '风格锁是契约的一部分，解析器必须读得出来')
  assert.equal(o.styleLock?.moves.length, 4)
  assert.ok(o.styleLock?.moves.includes(o.styleLock?.signature ?? ''), '签名动作必须在 moves 里')
  assert.equal(o.shots[1].move, 'wipe', '分镜的 move 要跟着镜头解析出来')
  assert.equal(o.shots[1].composition, 'center-band')
  assert.equal(timelineSourceProblem('timeline.js', TIMELINE_CONTRACT_SAMPLE), null)
})

test('旁白占位符门禁：TBD / TODO / 待补 在写盘前就拦下，真实台词放行', () => {
  const withVo = (text: string) =>
    `${SHOTS_ONLY}\nexport const VO = [{ id: 'v1', start: 0, end: 2, text: '${text}' }];\n`
  for (const placeholder of ['TBD', 'todo', '待补', 'XXX', '...', '——']) {
    const problem = timelineSourceProblem('timeline.js', withVo(placeholder))
    assert.ok(problem, `占位符 ${placeholder} 必须被拒`)
    assert.match(problem!, /占位符|真实台词/, '拒绝原因要点名是文案占位，不是别的问题')
  }
  // 真实台词必须放行：中文标点、破折号、英文缩写都属于正常文案
  const real = '连上了！照片顺着「手机—手持端—设备」这条链，用 LoRa / Wi-Fi 回到手机。'
  assert.equal(timelineSourceProblem('timeline.js', withVo(real)), null)
  // 契约样例本身（真实两句台词）也要继续过闸
  assert.equal(timelineSourceProblem('timeline.js', TIMELINE_CONTRACT_SAMPLE), null)
})

test('契约定下的形状都能写：字面量 / b(n) / bar(n) / DUR / 扁平额外字段 / JSON 双引号', () => {
  const shapes: [string, string][] = [
    [
      '拍号与 DUR',
      [
        'export const BPM = 120;',
        'export const BEAT = 60 / BPM;',
        'export const BAR = BEAT * 4;',
        'export const b = n => n * BEAT;',
        'export const bar = n => n * BAR;',
        'export const DUR = b(16);',
        'export const SHOTS = [',
        "  { id: 'a', t0: b(0), t1: b(4) },",
        "  { id: 'b', t0: bar(1), t1: DUR },",
        '];'
      ].join('\n')
    ],
    [
      '实拍混剪的扁平额外字段',
      [
        'export const DUR = 8;',
        'export const SHOTS = [',
        "  { id: 'a', t0: 0, t1: 3, kind: 'live', asset: 'a.jpg', focus: 'left' },",
        "  { id: 'b', t0: 3, t1: 8, kind: 'still', asset: 'b.jpg', focus: 'center' },",
        '];'
      ].join('\n')
    ],
    [
      '长片脚本的 JSON 形状',
      `export const DUR=8;\nexport const SHOTS=[{"id":"s1","t0":0,"t1":4},{"id":"s2","t0":4,"t1":8}];\n`
    ]
  ]
  for (const [name, src] of shapes) {
    assert.equal(timelineSourceProblem('timeline.js', src), null, `${name} 应该能写进去`)
    assert.ok(parseTimelineSource(src).shots.length > 0, `${name} 应该解析得出镜头`)
  }
})

test('每条禁令都真被挡：字段名 / 空分镜 / .map / 展开 / 嵌套 / 表达式 t1 / CUES 展开', () => {
  const cases: [string, string, RegExp][] = [
    ['没有 SHOTS', 'export const DUR = 8;\n', /没有 export const SHOTS/],
    [
      'at / dur 字段名',
      `export const DUR = 8;\nexport const SHOTS = [{ id: 'a', at: 0, dur: 2 }];\n`,
      /不是 t0 \/ t1/
    ],
    ['SHOTS 空数组', 'export const DUR = 8;\nexport const SHOTS = [];\n', /没有可解析的镜头/],
    [
      'CUTS.map 批量造',
      [
        'export const DUR = 8;',
        'const CUTS = [1, 2];',
        "export const SHOTS = CUTS.map((c, i) => ({ id: 's' + i, t0: i, t1: i + 1 }));"
      ].join('\n'),
      /\.map \/ 展开 \/ 变量引用/
    ],
    [
      '展开别的数组',
      [
        'export const DUR = 8;',
        "const A = [{ id: 'a', t0: 0, t1: 1 }];",
        'export const SHOTS = [...A];'
      ].join('\n'),
      /\.map \/ 展开 \/ 变量引用/
    ],
    [
      '嵌套对象',
      `export const DUR = 8;\nexport const SHOTS = [{ id: 'a', t0: 0, t1: 1, focus: { x: 0.5 } }];\n`,
      /嵌套对象/
    ],
    [
      't1 写成表达式',
      [
        'export const BPM = 120;',
        'export const BEAT = 60 / BPM;',
        'export const b = n => n * BEAT;',
        'export const DUR = 8;',
        'export const SHOTS = [{ id: "a", t0: b(0), t1: b(2) + BEAT / 2 }];'
      ].join('\n'),
      /零长度镜头/
    ],
    [
      'CUES 用展开造拍点',
      [
        SHOTS_ONLY,
        "export const CUES = [{ t: 0.5, sfx: 'pop' }, ...[0, 1, 2].map(i => ({ t: 1 + i, sfx: 'tick' }))];"
      ].join(''),
      /CUES 里声明了 2 处音效/
    ],
    [
      'NARRATION 用 map 造句子',
      [
        SHOTS_ONLY,
        'const WORDS = [{ s: 0, e: 2, t: "第一句" }];',
        'export const NARRATION = WORDS.map(w => ({ start: w.s, end: w.e, text: w.t }));'
      ].join('\n'),
      /NARRATION 里声明了 1 段旁白/
    ]
  ]
  for (const [name, src, re] of cases) {
    const problem = timelineSourceProblem('timeline.js', src)
    assert.ok(problem, `${name} 必须被挡`)
    assert.match(problem!, re, `${name} 的拒写理由要点名病因`)
    assert.ok(
      problem!.includes(TIMELINE_CONTRACT_TEXT),
      `${name} 的拒写理由要带契约全文（AI 当轮就能照着重写）`
    )
  }
})

test('旁白不写 id 也放行（真机六句 {start,end,text} 曾整轨丢光）', () => {
  const src = [
    SHOTS_ONLY,
    'export const NARRATION = [',
    "  { start: 0, end: 2.6, text: '第一句' },",
    "  { start: 3.2, end: 6.1, text: '第二句' }",
    '];'
  ].join('\n')
  assert.equal(timelineSourceProblem('timeline.js', src), null)
  assert.equal(parseTimelineSource(src).narration.length, 2)
})

test('只审 timeline.js：别的源码、别的前缀都不拦', () => {
  assert.equal(timelineSourceProblem('index.html', '<p>hi</p>'), null)
  assert.equal(timelineSourceProblem('motion.js', 'export const x = 1'), null)
  // 长片章节里的同名文件照样按契约审
  assert.ok(timelineSourceProblem('long/chapters/ch1/timeline.js', 'export const DUR = 8;'))
})

test('starter 的分镜与音效逐条字面量：抄它不会掉条目', () => {
  const starter = read('resources/motion-showreel/assets/starter/timeline.js')
  assert.equal(timelineSourceProblem('timeline.js', starter), null, 'starter 自己必须过闸')
  const o = parseTimelineSource(starter)
  assert.equal(o.shots.length, 3)
  assert.equal(o.cues.length, 10, 'starter 的十条音效都要能读出来')
  assert.equal(o.styleLock?.slug, 'starter', 'starter 要示范一份完整的 STYLE_LOCK')
  assert.ok((o.styleLock?.moves.length ?? 0) >= 4, 'starter 要示范至少 4 种 move')
  assert.ok(o.shots.every((s) => s.move), 'starter 的每个镜头都要带 move')
  assert.equal(
    /\.\.\.\s*\[0,\s*1/.test(starter),
    false,
    '音效别再写回展开 + map：解析器读不到，AI 又会照着抄'
  )
  assert.match(starter, /静态读取/, 'starter 头部要讲明这份文件是被界面静态解析的')

  // 2026-11-15：AI 只示范过 impact / shimmer，产出就只用这两个（而这两个最容易用错位置）。
  // starter 是它唯一的参照，所以这里必须钉住「示范多种音效」。
  const kinds = new Set(o.cues.map((c) => c.sfx))
  assert.ok(kinds.size >= 4, `starter 要示范至少 4 种音效，现在只有 ${[...kinds].join('/')}`)
  assert.ok(
    !(kinds.size === 2 && kinds.has('impact') && kinds.has('shimmer')),
    'starter 不能只示范 impact + shimmer：AI 照着抄，整片就只剩这两个'
  )
  assert.ok(
    !kinds.has('impact') || kinds.has('thud'),
    'starter 示范了 impact 就要同时示范 thud：普通落点不该用 impact'
  )
})

/** 混用样例：主风格 + 两套 STYLE_SET，共享 #FF5A00 与 cut 转场 */
const MIXED = `export const DUR = 8;
export const STYLE_LOCK = {
  slug: 'swiss-motion',
  palette: ['#EAE9E5', '#111111', '#FF5A00'],
  type: ['Inter', 'Noto Sans SC'],
  subtitle: 'bottom-center, 28px',
  moves: ['push', 'wipe', 'cut', 'rise'],
  signature: 'wipe',
  transitions: ['wipe', 'cut'],
};
export const STYLE_SET = {
  scene: {
    slug: 'tilt-shift',
    palette: ['#DCEBF5', '#7FC05A', '#FF5A00'],
    type: ['Overpass', 'Noto Sans SC'],
    subtitle: 'plate-bottom, 28px',
    moves: ['dive', 'track', 'rise', 'cut'],
    signature: 'dive',
    transitions: ['cut', 'dive'],
  },
  grid: {
    slug: 'swiss-motion',
    palette: ['#FFFFFF', '#111111', '#FF5A00'],
    type: ['Archivo', 'Noto Sans SC'],
    subtitle: 'grid-label, 28px',
    moves: ['wipe', 'pan', 'push', 'cut'],
    signature: 'pan',
    transitions: ['cut', 'wipe'],
  },
};
export const SHOTS = [
  { id: 'a', t0: 0, t1: 2, move: 'wipe', composition: 'left', style: 'grid' },
  { id: 'b', t0: 2, t1: 4, move: 'pan', composition: 'center', style: 'grid' },
  { id: 'c', t0: 4, t1: 6, move: 'dive', composition: 'right', style: 'scene' },
  { id: 'd', t0: 6, t1: 8, move: 'track', composition: 'center', style: 'scene' },
];
`

test('混用注册表：STYLE_SET 的键与分镜 style 都要静态读出来', () => {
  const o = parseTimelineSource(MIXED)
  assert.equal(o.styleSet.length, 2)
  assert.deepEqual(
    o.styleSet.map((v) => v.key),
    ['scene', 'grid']
  )
  assert.equal(o.styleSet[0].slug, 'tilt-shift')
  assert.equal(o.styleSet[0].moves.length, 4)
  assert.equal(o.shots[0].style, 'grid')
  assert.equal(o.shots[2].move, 'dive', '混用镜头的 move 照旧要读出来')
  assert.equal(timelineSourceProblem('timeline.js', MIXED), null)
})

test('混用读不出来：注册表是变量、style 不是字面量，都要在写盘前拦下', () => {
  const byVar = `export const DUR = 8;
const S = { scene: { slug: 'tilt-shift' } };
export const STYLE_SET = S;
export const SHOTS = [{ id: 'a', t0: 0, t1: 8, style: 'scene' }];
`
  const p1 = timelineSourceProblem('timeline.js', byVar)
  assert.ok(p1, 'STYLE_SET 是变量引用必须被拒')
  assert.match(p1!, /STYLE_SET 一条都读不出来/, '要点名是注册表读不出来')

  const badStyle = MIXED.replace("style: 'grid'", 'style: STYLE_KEY')
  const p2 = timelineSourceProblem('timeline.js', badStyle)
  assert.ok(p2, 'style 指向变量必须被拒')
  assert.match(p2!, /style 的值必须是引号字面量/)
})

test('注释里的 STYLE_SET 示例不算声明：不拦、不当混用', () => {
  const commented = `export const DUR = 8;
// export const STYLE_SET = { scene: { slug: 'tilt-shift' } };
export const SHOTS = [{ id: 'a', t0: 0, t1: 8 }];
`
  assert.equal(parseTimelineSource(commented).styleSet.length, 0, '注释里的示例不该被读成注册表')
  assert.equal(timelineSourceProblem('timeline.js', commented), null, '注释里的示例不该挡住写盘')
})

test('接线：落盘闸在 writeStudioSourceAt 里、契约进了系统提示与 preflight', () => {
  const project = read('src/main/skills/project.ts')
  const shapeAt = project.indexOf('timelineSourceProblem(opts.file, opts.text)')
  const writeAt = project.indexOf('writeStudioFile(this.requireStudioDir(dir)', shapeAt)
  assert.ok(shapeAt > 0, '编排层落盘前要按契约检查')
  assert.ok(writeAt > shapeAt, '检查必须在真正落盘之前')

  const service = read('src/main/agent/service.ts')
  assert.match(service, /TIMELINE_CONTRACT_TEXT\.split/, '系统提示要注入同一份契约，不许另写一段')

  const preflight = read('src/main/skills/preflight.ts')
  assert.match(preflight, /TIMELINE_SHAPE_HINT/, 'preflight 的空时间轴要用同一口径的一句话')
})

test('技能包不再分发第二套标准：SKILL.md / README / references 都不在包内', () => {
  for (const gone of ['SKILL.md', 'README.md', 'README.zh-CN.md', 'references']) {
    assert.equal(
      existsSync(join(ROOT, 'resources/motion-showreel', gone)),
      false,
      `${gone} 是上游的工作流文档，留着会让 AI 按另一套标准做片；本包只带出片链需要的东西`
    )
  }
  for (const kept of ['scripts/scaffold.sh', 'scripts/render.mjs', 'assets/starter/timeline.js']) {
    assert.ok(existsSync(join(ROOT, 'resources/motion-showreel', kept)), `${kept} 必须留着`)
  }
})
