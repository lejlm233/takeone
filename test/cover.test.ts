/**
 * 封面功能的静态守卫（2026-11-12）。
 *
 * 封面是**第二份画面源码**，不是片子的某一帧：这条定位只要被谁悄悄改回「截帧叠字」，
 * 整套设计就塌了。所以这里钉住三件事：
 * 1. starter 里真的有两份文件，且 cover.js 暴露 renderCover / READY 契约（预览桥与出图脚本都靠它）；
 * 2. scaffold 会把它们复制进新工程，并建出 cover/ 目录（没有它，出图脚本写不进去）；
 * 3. project.json 的 cover 是**顶层字段**，与 deliverable 并列——封面可以先于成片存在。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

const STARTER_HTML = 'resources/motion-showreel/assets/starter/cover.html'
const STARTER_JS = 'resources/motion-showreel/assets/starter/cover.js'
const SCAFFOLD = 'resources/motion-showreel/scripts/scaffold.sh'
const COVER_CLI = 'resources/motion-showreel/scripts/cover.mjs'

test('封面页模板在 starter 里：一张 canvas、引用 cover.js、没有第二套排版', () => {
  const html = read(STARTER_HTML)
  assert.match(html, /<canvas[^>]*id="c"/, '封面只认一块画布：预览桥的抓帧只读 canvas')
  assert.match(html, /src="\.\/cover\.js"/, '封面页必须引用同目录的 cover.js')
  assert.ok(!/<img|<svg|<h1/i.test(html), '不要用 DOM 排版：抓帧、出图、焦点全都只认 canvas')
})

test('cover.js 的契约：COVER 文案、renderCover、render 别名、READY 就绪标记', () => {
  const js = read(STARTER_JS)
  assert.match(js, /window\.COVER\s*=/, '文案与配色要有一个唯一入口，AI 改封面先改它')
  assert.match(js, /window\.renderCover\s*=/, '出图与预览共用同一个绘制函数')
  assert.match(js, /window\.render\s*=/, '预览桥按 render(t) 契约调用，别只留 renderCover')
  assert.match(js, /window\.READY\s*=\s*true/, '出图脚本等 READY：字体没就绪就截图会截到兜底字体')
  assert.match(js, /__takeoneFilmRect/, '要告诉预览桥画面框在哪：抓帧不能把黑边算进去')
  assert.match(js, /__showreelPreview/, '要伪装成已就绪的播放器，否则桥会等 30 秒的 bare 兜底')
})

test('scaffold 会把封面页复制进新工程，并建出 cover/ 输出目录', () => {
  const sh = read(SCAFFOLD)
  assert.match(sh, /cp "\$ST\/cover\.html" "\$ST\/cover\.js" "\$DEST\/"/)
  assert.match(sh, /mkdir -p .*"\$DEST\/cover"/, 'cover/ 不在的话出图脚本没有落点')
})

test('出图脚本存在，参数与 runner 的白名单对得上', () => {
  assert.ok(existsSync(new URL(`../${COVER_CLI}`, import.meta.url)))
  const mjs = read(COVER_CLI)
  assert.match(mjs, /--size/, '画幅跟片子走，必须能收 --size')
  assert.match(mjs, /--out/, '落点由应用定（studio/cover/cover.png）')
  assert.match(mjs, /--page/, '默认 cover.html，但允许换页（长片章工程各自有自己的封面）')
  assert.match(mjs, /film=\$\{W\},\$\{H\}/, 'viewport 等于画幅：出图时画面就是成品，不能有黑边')
})

test('project.json：cover 是顶层字段，与 deliverable 并列（封面可以先于成片存在）', async () => {
  const { projectJsonSchema, deliverableSchema } = await import('../src/shared/project-schema.ts')
  const base = {
    version: 2 as const,
    name: '工程',
    createdAt: '2026-11-12T00:00:00.000Z',
    format: 'vlog' as const
  }
  assert.equal(projectJsonSchema.safeParse(base).success, true)
  assert.equal(
    projectJsonSchema.safeParse({ ...base, cover: 'studio/cover/cover.png' }).success,
    true,
    '登记封面不该要求先有 deliverable'
  )
  assert.equal(
    projectJsonSchema.safeParse({ ...base, deliverable: { mp4: 'studio/out/final.mp4' } }).success,
    true,
    '出片后没有封面也是合法工程'
  )
  // deliverable.mp4 仍必填：封面不能把「交付物」这个概念稀释成可选
  assert.equal(deliverableSchema.safeParse({ cover: 'x.png' }).success, false)
})

/**
 * 老工程补页（2026-11-12 二次补齐）：封面能力上线前建的工程没有 cover.html / cover.js，
 * 不补的话「生成封面」直接抛错、封面 iframe 永远 404。三条断言就是那三条纪律：
 * 补得上、不覆盖已有的、还没 scaffold 的不乱造文件。
 */
test('老工程补封面页：从 starter 落地，标题换成本工程名，已存在的一律不覆盖', async () => {
  const { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { SettingsStore } = await import('../src/main/settings.ts')
  const { ProjectService } = await import('../src/main/project/store.ts')
  const { StudioService } = await import('../src/main/skills/project.ts')
  const { PROJECT_FILE_NAME } = await import('../src/shared/project-schema.ts')

  const base = mkdtempSync(join(tmpdir(), 'takeone-cover-'))
  try {
    const userData = join(base, 'userData')
    const projectsDir = join(base, 'projects')
    mkdirSync(userData, { recursive: true })
    mkdirSync(projectsDir, { recursive: true })
    const settings = new SettingsStore(userData)
    settings.save({ projectsDir })
    const projects = new ProjectService(settings, userData)
    const dir = join(projectsDir, projects.create('幼儿园的一天', 'explainer').name)
    // 假技能根：只要 starter 里那两份真文件（补页不查 CLI，别把测试绑到整个技能目录上）
    const skillRoot = join(base, 'skill')
    mkdirSync(join(skillRoot, 'assets', 'starter'), { recursive: true })
    writeFileSync(join(skillRoot, 'assets', 'starter', 'cover.html'), read(STARTER_HTML))
    writeFileSync(join(skillRoot, 'assets', 'starter', 'cover.js'), read(STARTER_JS))
    const studio = new StudioService(projects, () => skillRoot)

    // 还没 scaffold：不补（连 index.html 都没有，补了也没预览可看）
    assert.equal(studio.ensureCoverPage(dir), false, '没 studio 字段就不该动文件')
    const metaFile = join(dir, PROJECT_FILE_NAME)
    const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as { studio?: unknown }
    meta.studio = { engine: 'motion-showreel', dir: 'studio' }
    mkdirSync(join(dir, 'studio'), { recursive: true })
    writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8')

    assert.equal(studio.ensureCoverPage(dir), true, 'scaffold 过的老工程要补上')
    const html = readFileSync(join(dir, 'studio', 'cover.html'), 'utf8')
    const js = readFileSync(join(dir, 'studio', 'cover.js'), 'utf8')
    assert.equal(html, read(STARTER_HTML), 'html 原样照搬，不许在这边长出第二套排版')
    assert.match(js, /title: "幼儿园的一天"/, '标题要换成本工程的名字，别让用户看到别人的片名')

    // 幂等 + 不覆盖：AI/用户改过的封面比 starter 新
    writeFileSync(join(dir, 'studio', 'cover.js'), 'window.COVER = { title: "改过的" }', 'utf8')
    const before = statSync(join(dir, 'studio', 'cover.js')).mtimeMs
    assert.equal(studio.ensureCoverPage(dir), false, '两份都在就不该再写')
    assert.equal(
      readFileSync(join(dir, 'studio', 'cover.js'), 'utf8'),
      'window.COVER = { title: "改过的" }',
      '已有封面绝不能被 starter 覆盖'
    )
    assert.equal(statSync(join(dir, 'studio', 'cover.js')).mtimeMs, before)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

// ===== 焦点与给 AI 的说明（2026-11-12 封面接通 AI）=====

test('封面文案能被静态读出来（只读文本，不 eval 画面源码）', async () => {
  const { parseCoverSource } = await import('../src/shared/studio-outline.ts')
  const copy = parseCoverSource(read(STARTER_JS))
  assert.ok(copy, 'starter 的 COVER 必须读得出来，否则 AI 改文案前只能靠 OCR')
  assert.equal(copy.kicker, 'TAKE ONE')
  assert.equal(copy.title, '一条过')
  assert.equal(copy.accent, '#FF4A1C')
  // 改成双引号 / 反引号写在 starter 之外也照样读：工程里的封面可能被 AI 改过写法
  const quoted = parseCoverSource(
    "const COVER = {\n  title: `标题`,\n  subtitle: '副标',\n  accent: '#fff'\n}\n"
  )
  assert.equal(quoted?.title, '标题')
  assert.equal(quoted?.subtitle, '副标')
  // 读不出来就如实 null，别编一段默认文案
  assert.equal(parseCoverSource('const COVER = makeCover()\n'), null)
})

test('封面态的系统提示：认标记、说清改的是 cover.js、不带时间轴那套词', async () => {
  const { formatFocusNote } = await import('../src/shared/focus.ts')
  const note = formatFocusNote({
    dir: 'D:/p',
    revision: 3,
    capturedAt: Date.now(),
    sec: 0,
    playing: false,
    pinned: true,
    source: 'cover',
    surface: 'cover',
    marks: [
      { x: 0.72, y: 0.18 },
      { x: 0.1, y: 0.55, w: 0.4, h: 0.2 }
    ],
    shot: null,
    selected: null,
    narration: null,
    cues: [],
    beat: null,
    bgm: [],
    hasFrame: true
  })
  assert.match(note, /本轮焦点：封面/, '第一句就要点明这是封面，不是片子里的某一帧')
  assert.match(note, /studio\/cover\.js/, '要指名改哪个文件，否则模型会去改 index.html')
  assert.match(note, /标记 1：一个点，在 右上角/, '标记要有位置词，模型认位置词比认坐标稳')
  assert.match(note, /标记 2：框选/, '框选要单独说出来')
  assert.match(note, /render_cover/, '改完要交代怎么验证')
  assert.ok(!/命中镜头|距下一拍/.test(note), '封面没有时间轴，绝不能套片子那套语义')
})

test('片子态上报不会把封面标记带进来（切回去就该干干净净）', async () => {
  const { mkdirSync, mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { setFocus, getFocus, clearFocus } = await import('../src/main/studio/focus.ts')
  const base = mkdtempSync(join(tmpdir(), 'takeone-focus-'))
  try {
    const studioDir = join(base, 'studio')
    mkdirSync(studioDir, { recursive: true })
    // 封面态：sec 归零、标记留在槽里、时间轴语义一律空
    const onCover = setFocus(
      { sec: 12.5, playing: false, source: 'cover', surface: 'cover', marks: [{ x: 0.5, y: 0.5 }] },
      base,
      studioDir
    )
    assert.equal(onCover.surface, 'cover')
    assert.equal(onCover.sec, 0, '封面没有时间轴，秒数必须归零')
    assert.equal(onCover.marks.length, 1)
    assert.equal(onCover.shot, null)
    // 片子态：同一条标记不该跟过来
    const onVideo = setFocus(
      { sec: 3, playing: false, source: 'pause', surface: 'video', marks: [{ x: 0.5, y: 0.5 }] },
      base,
      studioDir
    )
    assert.equal(onVideo.surface, 'video')
    assert.deepEqual(onVideo.marks, [], '片子态不该带着封面的标记')
    assert.equal(getFocus(base)?.surface, 'video')
  } finally {
    clearFocus()
    rmSync(base, { recursive: true, force: true })
  }
})
