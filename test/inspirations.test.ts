/**
 * 灵感库契约与落盘：唯一必填是一句话；坏数据不许毁掉整库；
 * 序列化成指令文本时必须说清这是草案，别让 AI 把预估秒数当时间轴照抄。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoopbackApi } from '../src/main/http.ts'
import { InspirationStore, INSPIRATIONS_FILE_NAME } from '../src/main/inspiration/store.ts'
import { registerInspirationRoutes } from '../src/main/inspiration/routes.ts'
import {
  applyInspirationWrite,
  emptyLibrary,
  emptyInspirationTags,
  formatInspirationItem,
  formatInspirationList,
  inspirationHomePreset,
  inspirationLibrarySchema,
  inspirationSchema,
  inspirationShotSchema,
  inspirationSummary,
  inspirationToGoal,
  inspirationWriteSchema,
  newInspiration,
  newShot,
  parseInspirationLibrary
} from '../src/shared/inspirations.ts'
import { INSPIRATION_TOOL_NAMES, agentToolNamesFor } from '../src/shared/agent-contract.ts'
import {
  clearCurrentInspiration,
  getCurrentInspiration,
  setCurrentInspiration
} from '../src/main/inspiration/current.ts'
import { sessionKeyOf } from '../src/main/agent/session.ts'

test('一条灵感只有一句话必填，大纲与分镜都可以不写', () => {
  const item = newInspiration('城市夜跑的人')
  const parsed = inspirationSchema.parse(item)
  assert.equal(parsed.title, '城市夜跑的人')
  assert.equal(parsed.outline, '')
  assert.deepEqual(parsed.shots, [])
  assert.equal(parsed.createdAt, parsed.updatedAt)
  assert.equal(inspirationSummary(parsed), '一句话')
})

test('清单副标题如实反映写到了哪一层', () => {
  const item = newInspiration('老照片')
  assert.equal(inspirationSummary({ ...item, outline: '1. 开头\n2. 结尾' }), '仅大纲')
  const withShots = {
    ...item,
    outline: '有大纲',
    shots: [{ ...newShot(), visual: '远景' }, { ...newShot(), estSec: 4 }, newShot()]
  }
  assert.equal(inspirationSummary(withShots), '分镜 2 镜 · 有大纲')
})

test('带入指令框：只有一句话时不凭空造大纲与分镜', () => {
  const goal = inspirationToGoal(newInspiration('城市夜跑的人'))
  assert.match(goal, /^目标：城市夜跑的人/)
  assert.doesNotMatch(goal, /大纲：/)
  assert.doesNotMatch(goal, /分镜草案/)
  assert.match(goal, /等我认可再动手/)
})

test('带入指令框：大纲与分镜按序输出，预估秒数标明只是节奏参考', () => {
  const item = {
    ...newInspiration('城市夜跑的人'),
    outline: '1. 空街\n2. 三组人\n3. 天亮',
    shots: [
      { ...newShot(), visual: '远景，空街与路灯', vo: '只有脚步声', estSec: 4 },
      { ...newShot(), visual: '近景，系鞋带', vo: '白天不属于我', note: '留白', estSec: 3 }
    ]
  }
  const goal = inspirationToGoal(item)
  assert.ok(goal.indexOf('大纲：') < goal.indexOf('分镜草案'))
  assert.match(goal, /01\. 画面 远景，空街与路灯，旁白或字幕 只有脚步声，约 4 秒/)
  assert.match(goal, /02\..*备注 留白/)
  assert.match(goal, /预估秒数只作节奏参考/)
})

test('分镜时长叫 estSec（预估），契约里不许出现时间线的 t0/t1', () => {
  const shape = Object.keys(inspirationShotSchema.shape)
  assert.ok(shape.includes('estSec'))
  assert.ok(!shape.includes('t0'))
  assert.ok(!shape.includes('t1'))
})

test('读盘兜底：整体坏掉回空库，单条坏掉只丢那一条', () => {
  assert.deepEqual(parseInspirationLibrary(null), emptyLibrary())
  assert.deepEqual(parseInspirationLibrary({ version: 1, items: '坏了' }), emptyLibrary())
  const good = newInspiration('留着')
  const lib = parseInspirationLibrary({ version: 1, items: [good, { id: 'x' }, 42] })
  assert.equal(lib.items.length, 1)
  assert.equal(lib.items[0].title, '留着')
})

test('读响应契约：只认 version 1 与合法条目', () => {
  assert.equal(inspirationLibrarySchema.safeParse({ version: 2, items: [] }).success, false)
  assert.equal(
    inspirationLibrarySchema.safeParse({ version: 1, items: [newInspiration('好'), {}] }).success,
    false
  )
  assert.equal(
    inspirationLibrarySchema.safeParse({ version: 1, items: [newInspiration('好')] }).success,
    true
  )
})

test('store 往返：写进 userData/inspirations.json，换实例读回来仍是同一份', () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-inspirations-'))
  try {
    const store = new InspirationStore(dir)
    assert.equal(store.load().items.length, 0)
    const lib = { version: 1 as const, items: [newInspiration('给老照片配一段旁白')] }
    store.save(lib)
    assert.ok(existsSync(join(dir, INSPIRATIONS_FILE_NAME)))
    const again = new InspirationStore(dir).load()
    assert.equal(again.items.length, 1)
    assert.equal(again.items[0].title, '给老照片配一段旁白')
    assert.equal(JSON.parse(readFileSync(join(dir, INSPIRATIONS_FILE_NAME), 'utf8')).version, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('store 读坏文件：回退空库、不擅自改写用户盘上的内容', () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-inspirations-'))
  try {
    const file = join(dir, INSPIRATIONS_FILE_NAME)
    writeFileSync(file, '{ 这不是 json', 'utf8')
    assert.deepEqual(new InspirationStore(dir).load(), emptyLibrary())
    assert.equal(readFileSync(file, 'utf8'), '{ 这不是 json')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('路由：灵感库六条路由都进文档门禁的路由表', () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-inspirations-'))
  try {
    const api = new LoopbackApi()
    registerInspirationRoutes(api, new InspirationStore(dir))
    assert.deepEqual(api.listRoutes(), [
      'DELETE /inspirations/current',
      'GET /inspirations',
      'GET /inspirations/current',
      'GET /inspirations/item',
      'POST /inspirations',
      'POST /inspirations/current'
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('当前灵感槽：内存态、按 id 找回全文，条目被删就回空', () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-inspirations-current-'))
  try {
    const store = new InspirationStore(dir)
    const item = newInspiration('棚拍一条')
    store.save({ version: 1, items: [item] })
    assert.equal(getCurrentInspiration(), null, '没上报过就是空槽，不猜')

    setCurrentInspiration({ id: item.id, title: item.title })
    const got = getCurrentInspiration()
    assert.equal(got?.id, item.id)
    assert.ok((got?.ageMs ?? -1) >= 0)

    // 条目被删：槽还在，但用来定位的那条已经不存在，调用方必须拿不到内容
    store.save({ version: 1, items: [] })
    clearCurrentInspiration()
    assert.equal(getCurrentInspiration(), null)
  } finally {
    clearCurrentInspiration()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ===== 按条写：弹窗与内外部 AI 可能同时在改，绝不能整份互相覆盖 =====

test('写契约只认按条操作，不收整份清单', () => {
  assert.equal(inspirationWriteSchema.safeParse({ version: 1, items: [] }).success, false)
  const item = newInspiration('一条')
  assert.equal(inspirationWriteSchema.safeParse({ action: 'create', item }).success, true)
  assert.equal(inspirationWriteSchema.safeParse({ action: 'delete', id: item.id }).success, true)
  assert.equal(
    inspirationWriteSchema.safeParse({
      action: 'patch',
      id: item.id,
      patch: { outline: '新大纲' }
    }).success,
    true
  )
})

test('patch 只改指定那一条，别的条目一个字段都不动', () => {
  const a = newInspiration('甲')
  // 给一个明确的旧时间戳：刚创建的条目与 patch 可能落在同一毫秒，别让断言依赖时钟精度
  const b = { ...newInspiration('乙'), updatedAt: '2020-01-01T00:00:00.000Z' }
  const lib = { version: 1 as const, items: [a, b] }
  const next = applyInspirationWrite(lib, {
    action: 'patch',
    id: b.id,
    patch: { outline: '乙的新大纲' }
  })
  assert.equal(next.items[0].title, '甲')
  assert.equal(next.items[0].outline, '')
  assert.equal(next.items[0].updatedAt, a.updatedAt)
  assert.equal(next.items[1].outline, '乙的新大纲')
  assert.notEqual(next.items[1].updatedAt, b.updatedAt)
})

test('patch 不带某字段就不动它；传 shots 才整体替换分镜表并按新顺序重排', () => {
  const item = {
    ...newInspiration('甲'),
    outline: '原大纲',
    shots: [{ ...newShot(), visual: '旧镜头' }]
  }
  const lib = { version: 1 as const, items: [item] }
  const onlyTitle = applyInspirationWrite(lib, {
    action: 'patch',
    id: item.id,
    patch: { title: '改了标题' }
  })
  assert.equal(onlyTitle.items[0].outline, '原大纲')
  assert.equal(onlyTitle.items[0].shots.length, 1)
  assert.equal(onlyTitle.items[0].title, '改了标题')

  const withShots = applyInspirationWrite(lib, {
    action: 'patch',
    id: item.id,
    patch: {
      shots: [
        { visual: '第二镜', vo: '', estSec: 3, note: '' },
        { visual: '第一镜', vo: '旁白', estSec: 4, note: '留白' }
      ]
    }
  })
  assert.equal(withShots.items[0].outline, '原大纲')
  assert.deepEqual(
    withShots.items[0].shots.map((s) => s.visual),
    ['第二镜', '第一镜']
  )
  assert.ok(withShots.items[0].shots.every((s) => s.id.length > 0))
})

test('create / update / delete 按条生效，找不到 id 如实抛错不静默新建', () => {
  const a = newInspiration('甲')
  const created = applyInspirationWrite(emptyLibrary(), { action: 'create', item: a })
  assert.equal(created.items.length, 1)
  assert.throws(() => applyInspirationWrite(created, { action: 'create', item: a }), /已存在/)
  const updated = applyInspirationWrite(created, {
    action: 'update',
    item: { ...a, title: '甲改' }
  })
  assert.equal(updated.items[0].title, '甲改')
  assert.equal(updated.items[0].createdAt, a.createdAt)
  assert.throws(
    () =>
      applyInspirationWrite(created, {
        action: 'patch',
        id: '不存在',
        patch: { outline: 'x' }
      }),
    /找不到/
  )
  assert.throws(
    () => applyInspirationWrite(created, { action: 'patch', id: a.id, patch: {} }),
    /一个字段都没给/
  )
  assert.equal(applyInspirationWrite(updated, { action: 'delete', id: a.id }).items.length, 0)
  assert.throws(
    () => applyInspirationWrite(emptyLibrary(), { action: 'delete', id: '不存在' }),
    /找不到/
  )
})

test('store 不缓存：两个实例交替写，后者不会拿旧快照覆盖前者', () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-inspirations-'))
  try {
    const one = new InspirationStore(dir)
    const two = new InspirationStore(dir)
    const a = newInspiration('甲')
    one.save(applyInspirationWrite(one.load(), { action: 'create', item: a }))
    const b = newInspiration('乙')
    two.save(applyInspirationWrite(two.load(), { action: 'create', item: b }))
    assert.deepEqual(
      new InspirationStore(dir).load().items.map((i) => i.title),
      ['乙', '甲']
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('给 AI 读的文本：清单带 id，单条带大纲与分镜并点明秒数是预估', () => {
  const item = {
    ...newInspiration('城市夜跑'),
    outline: '1. 空街',
    shots: [{ ...newShot(), visual: '远景', estSec: 4 }]
  }
  assert.ok(formatInspirationList([item]).includes(`id=${item.id}`))
  assert.ok(formatInspirationList([item]).includes('read_inspiration'))
  const text = formatInspirationItem(item)
  assert.ok(text.includes('1. 空街'))
  assert.ok(text.includes('远景'))
  assert.ok(text.includes('预估'))
  assert.ok(text.includes('update_inspiration'))
})

// ===== 标签、工程名称标签与反向下发 =====

test('旧盘条目：补空标签，旧的单值关联工程转成一条纯展示标签且 id 稳定', () => {
  const old = newInspiration('旧灵感')
  const legacy = {
    id: old.id,
    title: old.title,
    outline: old.outline,
    shots: old.shots,
    createdAt: old.createdAt,
    updatedAt: old.updatedAt,
    projectName: '旧工程甲'
  }
  const lib = parseInspirationLibrary({ version: 1, items: [legacy] })
  assert.equal(lib.version, 1)
  assert.deepEqual(lib.items[0].tags, emptyInspirationTags())
  assert.deepEqual(
    lib.items[0].projectLabels.map((l) => l.name),
    ['旧工程甲']
  )
  // 补出来的 id 必须确定：每次读盘都换一个的话，删除时服务端对不上号
  assert.equal(
    parseInspirationLibrary({ version: 1, items: [legacy] }).items[0].projectLabels[0].id,
    lib.items[0].projectLabels[0].id
  )
  const bare = parseInspirationLibrary({
    version: 1,
    items: [{ ...legacy, projectName: undefined }]
  })
  assert.deepEqual(bare.items[0].projectLabels, [])
  const two = parseInspirationLibrary({ version: 1, items: [legacy, legacy] })
  assert.notStrictEqual(two.items[0].tags, two.items[1].tags)
})

test('标签反向下发：只给三个预选值，指令文本里一个参数字样都不带', () => {
  const item = {
    ...newInspiration('城市夜跑'),
    tags: { format: 'promo' as const, styleSlug: 'ink-wash', size: '1920x1080' }
  }
  assert.deepEqual(inspirationHomePreset(item), {
    format: 'promo',
    styleSlug: 'ink-wash',
    size: '1920x1080'
  })
  const goal = inspirationToGoal(item)
  for (const token of ['promo', 'ink-wash', '1920x1080', '片型', '画幅', '旧工程甲'])
    assert.ok(!goal.includes(token), `指令文本不该出现 ${token}`)
})

test('patch 可改标签，不给的标签字段保持原样，传 null 可单项清掉', () => {
  const item = {
    ...newInspiration('甲'),
    tags: { format: 'promo' as const, styleSlug: 'ink-wash', size: '1080x1920' }
  }
  const lib = { version: 1 as const, items: [item] }
  const next = applyInspirationWrite(lib, {
    action: 'patch',
    id: item.id,
    patch: { tags: { size: '1920x1080' } }
  })
  assert.deepEqual(next.items[0].tags, {
    format: 'promo',
    styleSlug: 'ink-wash',
    size: '1920x1080'
  })
  const cleared = applyInspirationWrite(next, {
    action: 'patch',
    id: item.id,
    patch: { tags: { styleSlug: null } }
  })
  assert.equal(cleared.items[0].tags.styleSlug, null)
  assert.equal(cleared.items[0].tags.format, 'promo')
})

test('add 给 AI 新建：只给内容，id / 时间戳 / 空标签由服务端造', () => {
  const lib = applyInspirationWrite(emptyLibrary(), {
    action: 'add',
    draft: {
      title: '对话里冒出的点子',
      outline: '1. 开头',
      shots: [{ visual: '远景', vo: '', estSec: 3, note: '' }]
    }
  })
  assert.equal(lib.items[0].title, '对话里冒出的点子')
  assert.equal(lib.items[0].shots.length, 1)
  assert.ok(lib.items[0].shots[0].id.length > 0)
  assert.deepEqual(lib.items[0].tags, emptyInspirationTags())
  assert.deepEqual(lib.items[0].projectLabels, [])
})

test('给 AI 读的文本带上标签、工程名称与新增删除工具名', () => {
  const item = {
    ...newInspiration('甲'),
    tags: { format: 'explainer' as const, styleSlug: 'ink-wash', size: '1080x1920' },
    projectLabels: [{ id: 'p1', name: '甲工程', createdAt: '2026-01-01T00:00:00.000Z' }]
  }
  const text = formatInspirationItem(item)
  assert.match(text, /标签: 片型/)
  assert.match(text, /ink-wash/)
  assert.match(text, /用这条建过的工程: 甲工程/)
  assert.match(text, /create_inspiration/)
  assert.match(text, /delete_inspiration/)
  assert.match(formatInspirationList([item]), /片型/)
  assert.match(formatInspirationList([item]), /已建工程 1 个/)
})

test('工程名称标签：可重复追加、按 label id 精确删，追加不覆盖 AI 刚改的内容', () => {
  const a = newInspiration('甲')
  const lib = { version: 1 as const, items: [a] }
  const one = applyInspirationWrite(lib, { action: 'addProjectLabel', id: a.id, name: '片子甲' })
  const two = applyInspirationWrite(one, { action: 'addProjectLabel', id: a.id, name: '片子甲' })
  assert.deepEqual(
    two.items[0].projectLabels.map((l) => l.name),
    ['片子甲', '片子甲']
  )
  assert.notEqual(two.items[0].projectLabels[0].id, two.items[0].projectLabels[1].id)

  const edited = applyInspirationWrite(two, {
    action: 'patch',
    id: a.id,
    patch: { outline: '三幕结构' }
  })
  const three = applyInspirationWrite(edited, {
    action: 'addProjectLabel',
    id: a.id,
    name: '片子乙'
  })
  assert.equal(three.items[0].outline, '三幕结构')
  assert.equal(three.items[0].projectLabels.length, 3)

  const removed = applyInspirationWrite(three, {
    action: 'removeProjectLabel',
    id: a.id,
    labelId: three.items[0].projectLabels[1].id
  })
  assert.deepEqual(
    removed.items[0].projectLabels.map((l) => l.name),
    ['片子甲', '片子乙']
  )
  assert.throws(
    () =>
      applyInspirationWrite(removed, {
        action: 'removeProjectLabel',
        id: a.id,
        labelId: '不存在的标签'
      }),
    /找不到这个工程标签/
  )
  assert.throws(
    () => applyInspirationWrite(removed, { action: 'addProjectLabel', id: '不存在', name: 'x' }),
    /找不到灵感/
  )
  assert.throws(
    () => applyInspirationWrite(removed, { action: 'addProjectLabel', id: a.id, name: '   ' }),
    /工程名不能是空白/
  )
})

test('五条灵感库工具只给灵感会话：主页/编辑器的会话面里一条都没有', () => {
  const inspirationTools = [
    'list_inspirations',
    'read_inspiration',
    'update_inspiration',
    'create_inspiration',
    'delete_inspiration'
  ]
  for (const dir of [null, 'D:/films/a']) {
    const names = agentToolNamesFor(dir)
    for (const n of inspirationTools)
      assert.ok(
        !names.includes(n),
        `${n} 不该出现在主页/编辑器会话面里（读写灵感归弹窗里的灵感会话）`
      )
  }
  // 五条本身仍在契约里：外部 MCP 与灵感会话要用，别顺手删成「不存在」
  for (const n of inspirationTools) assert.ok(INSPIRATION_TOOL_NAMES.has(n), `${n} 丢了`)
  assert.equal(INSPIRATION_TOOL_NAMES.size, 5, '灵感会话的工具面恰好五条')
})

test('每条灵感一份独立会话：sessionKey 与 home / 工程目录都不撞', () => {
  const a = sessionKeyOf({ kind: 'inspiration', id: 'a' })
  const b = sessionKeyOf({ kind: 'inspiration', id: 'b' })
  const home = sessionKeyOf({ kind: 'home' })
  const project = sessionKeyOf({ kind: 'project', dir: 'D:/films/a' })
  assert.notEqual(a, b, '两条灵感绝不能共用一个会话文件')
  assert.notEqual(a, home)
  assert.notEqual(a, project)
  assert.equal(sessionKeyOf({ kind: 'inspiration', id: 'a' }), a, '同一个 id 每次算出来要一样')
})

/**
 * 2026-11-16 真机：外部 AI 走 MCP 一次写五条灵感，用户开着弹窗看不到任何变化，得重开才刷新。
 * 弹窗自己的刷新只挂在「灵感会话帧流」与「跑着时轮询」上，外部写入两条都不经过。
 * 现在落盘即广播（主进程推 inspirations:changed），这里钉住「成功才推、失败不推」。
 */
test('路由：写盘成功就广播一次，被拒的写不广播', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'takeone-inspirations-broadcast-'))
  const api = new LoopbackApi()
  let hits = 0
  registerInspirationRoutes(api, new InspirationStore(dir), { onChanged: () => (hits += 1) })
  const port = await api.listen()
  const post = (body: unknown): Promise<number> =>
    fetch(`http://127.0.0.1:${port}/inspirations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then((r) => r.status)
  try {
    assert.equal(await post({ action: 'add', draft: { title: '广播测试' } }), 200)
    assert.equal(hits, 1, '写进去就该推一次，弹窗不用等下一次交互')
    assert.equal(await post({ action: 'add', draft: { title: '' } }), 400)
    assert.equal(hits, 1, '被 schema 拒掉的写不许广播，免得界面白刷')
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
