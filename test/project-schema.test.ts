import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FILM_SIZE_PRESETS,
  OUTPUT_SCALES,
  PROJECT_FILM_SIZES,
  SIZE_LANDSCAPE,
  SIZE_PORTRAIT,
  deliverableSchema,
  duplicateProjectBodySchema,
  isOutputScale,
  outputScaleSchema,
  outputSizeOf,
  effectiveSize,
  filmSizeLabel,
  filmSizePresetOf,
  isFilmSize,
  insertAtCursor,
  isPortraitSize,
  isSupportedMedia,
  mediaRefOf,
  newProjectJson,
  parseMediaRef,
  parseProjectJson,
  previewStageSize,
  projectStatusSchema,
  sanitizeProjectName,
  uniqueMediaName,
  mediaRecordSchema
} from '../src/shared/project-schema.ts'

test('project.json：合法过、坏样片点名拒绝', () => {
  const ok = parseProjectJson(newProjectJson('东京之行', { format: 'vlog' }))
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.project.version, 2)
    assert.equal(ok.project.format, 'vlog')
  }

  // 缺 format = 建工程时没定片型，直接拒（没有「补选」这条路了）
  const noFormat = parseProjectJson({ version: 2, name: 'x', createdAt: 'now' })
  assert.equal(noFormat.ok, false)
  if (!noFormat.ok) assert.ok(noFormat.errors.some((e) => e.includes('format')))

  // v1 老工程不再被接受：单版本，不做向后兼容
  const v1 = parseProjectJson({ version: 1, name: 'x', createdAt: 'now' })
  assert.equal(v1.ok, false)

  // 未知片型点名
  const badType = parseProjectJson({ version: 2, name: 'x', createdAt: 'now', format: 'movie' })
  assert.equal(badType.ok, false)
})

test('project.json：style / studio / deliverable 是可选引用，形状错了点名', () => {
  const base = newProjectJson('片子', { format: 'promo' })
  const withRefs = parseProjectJson({
    ...base,
    style: { slug: 'neo-noir' },
    studio: { engine: 'motion-showreel', dir: 'studio' },
    deliverable: { mp4: 'studio/out/final.mp4', poster: 'studio/out/poster.webp' }
  })
  assert.equal(withRefs.ok, true)
  if (withRefs.ok) {
    assert.deepEqual(withRefs.project.style, { slug: 'neo-noir' })
    assert.equal(withRefs.project.studio?.dir, 'studio')
  }

  // engine 只认 motion-showreel：换底座要改契约，不许静默
  const badEngine = parseProjectJson({ ...base, studio: { engine: 'remotion', dir: 's' } })
  assert.equal(badEngine.ok, false)

  // style 是引用不是副本：空对象不算引用
  assert.equal(parseProjectJson({ ...base, style: {} }).ok, false)
})

test('projectStatusSchema：当前工程带片型、出片画幅与三个可选索引', () => {
  const st = projectStatusSchema.parse({
    current: {
      dir: 'D:/p/a',
      name: 'a',
      createdAt: 'now',
      format: 'explainer',
      size: null,
      style: null,
      studio: null,
      deliverable: null
    },
    projectsDir: 'D:/p',
    projects: [
      {
        dir: 'D:/p/a',
        name: 'a',
        exists: true,
        isProject: true,
        format: 'explainer',
        createdAt: '2026-11-06T00:00:00.000Z'
      }
    ]
  })
  assert.equal(st.current?.format, 'explainer')
  assert.equal(st.current?.size, null, '没显式选过画幅 = null（跟片型走）')
  // 非工程目录：format 为 null 但条目仍在
  const nonProject = projectStatusSchema.parse({
    current: null,
    projectsDir: 'D:/p',
    projects: [
      { dir: 'D:/x', name: 'x', exists: true, isProject: false, format: null, createdAt: null }
    ]
  })
  assert.equal(nonProject.projects[0].format, null)
})

test('sanitizeProjectName：禁字符换下划线、首尾点空格剥掉、空名兜底', () => {
  assert.equal(sanitizeProjectName('a/b:c*?'), 'a_b_c__')
  assert.equal(sanitizeProjectName('  ..名字..  '), '名字')
  assert.equal(sanitizeProjectName('   '), '未命名工程')
})

test('出片画幅：显式 size 优先于片型，预览逻辑舞台与成片同尺寸', () => {
  // 片型缺省：feed/vlog 竖屏，其余横屏
  assert.equal(effectiveSize({ format: 'feed' }), SIZE_PORTRAIT)
  assert.equal(effectiveSize({ format: 'explainer' }), SIZE_LANDSCAPE)
  // 用户显式选过：横做的片也能选竖屏出
  assert.equal(effectiveSize({ format: 'explainer', size: SIZE_PORTRAIT }), SIZE_PORTRAIT)
  assert.equal(effectiveSize({ format: 'feed', size: SIZE_LANDSCAPE }), SIZE_LANDSCAPE)
  // 坏值当没写：回片型缺省，不把垃圾放进规格
  assert.equal(effectiveSize({ format: 'feed', size: 'abc' }), SIZE_PORTRAIT)
  // 预览逻辑舞台 = 成片尺寸，绝不减半：画面代码混用 U 与 1080p 绝对坐标，
  // 减半会让机身出框、编号气球消失（构图与成片分家）。
  assert.deepEqual(previewStageSize(SIZE_PORTRAIT), { w: 1080, h: 1920 })
  assert.deepEqual(previewStageSize(SIZE_LANDSCAPE), { w: 1920, h: 1080 })
  // 自定义画幅原样透传，坏值回竖屏成片规格
  assert.deepEqual(previewStageSize('1280x720'), { w: 1280, h: 720 })
  assert.deepEqual(previewStageSize('bad'), { w: 1080, h: 1920 })
  assert.equal(isPortraitSize(SIZE_LANDSCAPE), false)
})

test('常用画幅预设：单一真源、短边统一 1080、标签不手写', () => {
  assert.ok(FILM_SIZE_PRESETS.length >= 6, '常用比例至少 6 档')
  assert.equal(new Set(FILM_SIZE_PRESETS.map((p) => p.size)).size, FILM_SIZE_PRESETS.length)
  assert.equal(new Set(FILM_SIZE_PRESETS.map((p) => p.ratio)).size, FILM_SIZE_PRESETS.length)
  for (const p of FILM_SIZE_PRESETS) {
    const [w, h] = p.size.split('x').map(Number)
    // 短边 1080 → U = min(W,H)/1080 恒为 1：换比例只重排版，不连字号线宽一起缩放
    assert.equal(Math.min(w, h), 1080, `${p.ratio} 短边必须是 1080`)
    assert.equal(w % 2, 0, `${p.ratio} 宽度要偶数（yuv420p）`)
    assert.equal(h % 2, 0, `${p.ratio} 高度要偶数（yuv420p）`)
    assert.equal(p.size, PROJECT_FILM_SIZES[FILM_SIZE_PRESETS.indexOf(p)])
    assert.match(filmSizeLabel(p.size), new RegExp(p.size))
  }
  assert.equal(filmSizePresetOf('1080x1350')?.label, '竖版 4:5')
  assert.equal(filmSizePresetOf('999x999'), null)
  assert.match(filmSizeLabel('999x999'), /自定义画幅/)
  assert.deepEqual(previewStageSize('1080x1350'), { w: 1080, h: 1350 })
})

test('建工程元数据：size 可选，缺席时不落字段（继续由片型推导）', () => {
  const plain = newProjectJson('无画幅', { format: 'explainer' })
  assert.equal(plain.size, undefined)
  const picked = newProjectJson('方形', { format: 'explainer', size: '1080x1080' })
  assert.equal(picked.size, '1080x1080')
  assert.equal(effectiveSize({ format: 'explainer', size: picked.size }), '1080x1080')
})

test('画幅锁定：复制工程只认常用预设画幅，name 与 sourceDir 可省', () => {
  assert.equal(isFilmSize(SIZE_LANDSCAPE), true)
  assert.equal(isFilmSize(SIZE_PORTRAIT), true)
  assert.equal(isFilmSize('1080x1080'), true)
  assert.equal(isFilmSize('1080x1350'), true)
  assert.equal(isFilmSize('2520x1080'), true)
  assert.equal(isFilmSize('1280x720'), false)
  assert.equal(duplicateProjectBodySchema.safeParse({ size: SIZE_PORTRAIT }).success, true)
  assert.equal(
    duplicateProjectBodySchema.safeParse({
      size: SIZE_LANDSCAPE,
      name: '横屏版',
      sourceDir: 'D:/projects/x'
    }).success,
    true
  )
  assert.equal(duplicateProjectBodySchema.safeParse({ size: '1280x720' }).success, false)
  assert.equal(duplicateProjectBodySchema.safeParse({}).success, false)
})

test('mediaRefOf / parseMediaRef：唯一语法 @media/<裸文件名>', () => {
  assert.equal(mediaRefOf('a.mp4'), '@media/a.mp4')
  assert.equal(parseMediaRef('@media/a.mp4'), 'a.mp4')
  assert.equal(parseMediaRef('@media/'), null)
  assert.equal(parseMediaRef('media/a.mp4'), null)
})

test('isSupportedMedia：白名单只认音视频图片', () => {
  for (const f of ['a.mp4', 'b.WAV', 'c.png', 'd.webp']) assert.equal(isSupportedMedia(f), true)
  for (const f of ['a.txt', 'b.json', 'c', 'd.exe']) assert.equal(isSupportedMedia(f), false)
})

test('uniqueMediaName：重名编号与资源管理器同款', () => {
  assert.equal(uniqueMediaName([], 'a.mp4'), 'a.mp4')
  assert.equal(uniqueMediaName(['a.mp4'], 'a.mp4'), 'a (1).mp4')
  assert.equal(uniqueMediaName(['a.mp4', 'a (1).mp4'], 'a.mp4'), 'a (2).mp4')
  assert.equal(uniqueMediaName(['a'], 'a'), 'a (1)')
})

test('insertAtCursor：替换选区、光标落到插入文本末尾', () => {
  assert.deepEqual(insertAtCursor('abcdef', 2, 4, 'XY'), { text: 'abXYef', caret: 4 })
  assert.deepEqual(insertAtCursor('abc', 99, 99, '!'), { text: 'abc!', caret: 4 })
  assert.deepEqual(insertAtCursor('abc', 2, 1, '!'), { text: 'ab!c', caret: 3 })
})

test('mediaRecordSchema：坏记录点名（UI 侧 safeParse 用同一份）', () => {
  assert.equal(mediaRecordSchema.safeParse({ file: 'a.mp4', ref: '@media/a.mp4' }).success, true)
  assert.equal(mediaRecordSchema.safeParse({ file: 'a.mp4' }).success, false)
})

test('输出倍率：与画幅正交，六档 1080 短边 × 2 都是 2160 短边', () => {
  assert.deepEqual(OUTPUT_SCALES, [1, 2])
  for (const p of FILM_SIZE_PRESETS) {
    const [w, h] = p.size.split('x').map(Number)
    assert.equal(outputSizeOf(p.size, 1), p.size)
    assert.equal(outputSizeOf(p.size, 2), `${w * 2}x${h * 2}`)
    assert.equal(Math.min(w * 2, h * 2), 2160, `${p.label} 放大后短边必须是 2160`)
    assert.equal(
      outputSizeOf(p.size, 2)
        .split('x')
        .every((n) => Number(n) % 2 === 0),
      true
    )
  }
  assert.equal(outputSizeOf(SIZE_LANDSCAPE, 2), '3840x2160')
  assert.equal(outputSizeOf(SIZE_PORTRAIT, 2), '2160x3840')
  assert.equal(outputSizeOf('broken'), 'broken', '坏值原样退回，交给上层围栏点名')
})

test('输出倍率：只认 1|2，成片像素记在 deliverable 而不是画幅', () => {
  for (const bad of [0, 1.5, 3, -1, NaN]) assert.equal(isOutputScale(bad), false)
  assert.equal(isOutputScale(1), true)
  assert.equal(isOutputScale(2), true)
  assert.equal(outputScaleSchema.safeParse(2).success, true)
  assert.equal(outputScaleSchema.safeParse(1.5).success, false)
  assert.equal(outputScaleSchema.safeParse('2').success, false)
  const d = { mp4: 'studio/out/final.mp4', resolution: '3840x2160' }
  assert.equal(deliverableSchema.safeParse(d).success, true)
  assert.equal(
    deliverableSchema.safeParse({ mp4: 'studio/out/final.mp4' }).success,
    true,
    '老成片没有这个字段'
  )
  assert.equal(deliverableSchema.safeParse({ ...d, resolution: '4K' }).success, false)
})
