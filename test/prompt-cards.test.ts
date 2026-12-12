import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCommandCard,
  buildCreateCard,
  cardContext,
  newCardId,
  promptCardSchema,
  type CardContext
} from '../src/shared/prompt-cards.ts'
import type { MediaRecord } from '../src/shared/project-schema.ts'

const media: MediaRecord[] = [
  { file: 'tokyo.mp4', ref: '@media/tokyo.mp4', durationSec: 12.5, width: 1920, height: 1080 },
  { file: 'logo.png', ref: '@media/logo.png', width: 512, height: 512 }
]

const base: CardContext = {
  projectName: '东京之行',
  projectDir: 'D:/Projects/东京之行',
  format: 'vlog',
  style: { slug: 'neo-noir' },
  studioDir: 'studio',
  deliverable: null,
  media,
  audio: [{ file: 'tts-edge-1.mp3', ref: '@media/tts-edge-1.mp3', durationSec: 3.2 }]
}

test('建片卡：片型/风格/技能工程/素材都在卡里，且不再夹带 doc 口径', () => {
  const card = buildCreateCard(base, '做一条东京旅拍')
  assert.equal(promptCardSchema.safeParse(card).success, true)
  const md = card.markdown
  assert.ok(md.includes('vlog'), '片型要进卡')
  assert.ok(md.includes('neo-noir'), '风格引用要进卡')
  assert.ok(md.includes('studio'), '技能工程目录要进卡')
  assert.ok(md.includes('@media/tokyo.mp4'), '素材引用要进卡')
  assert.ok(md.includes('12.5s'), '素材时长要进卡')
  assert.ok(
    md.includes('scaffold_project') && md.includes('run_build') && md.includes('write_studio_file'),
    '执行通道要指向 MCP 工具，而不是直接调技能 CLI'
  )
  // 2026-11-06：有工程时卡必须带目录与开工口径——外部 AI 拿卡就能直接开工
  assert.ok(md.includes('D:/Projects/东京之行'), '工程目录要进卡')
  assert.ok(md.includes('open_project'), '有工程要指向 open_project')
  assert.ok(!md.includes('create_project（format 必填'), '有工程就别再教 AI 建工程')
  // 旧管线的词一个都不许回来：回来就是「第二份真相」又活了
  for (const banned of ['patch_doc', 'get_doc', 'add_narration', 'render_video', 'solve_timeline'])
    assert.ok(!md.includes(banned), `卡里不该再出现 ${banned}`)
})

test('建片卡：没工程时提示先建工程并教起名；有工程时矛盾行一个不许有', () => {
  const noProject = buildCreateCard({ ...base, projectName: '', projectDir: undefined }, '')
  assert.ok(noProject.markdown.includes('create_project'), '没工程要指向 create_project')
  assert.ok(noProject.markdown.includes('工程文件名称用户没填'), '没工程也没意向名才教 AI 起名')
  // 2026-11-08 实战教训：有工程时「没填名字」与「工程已建好」并排出现，自相矛盾
  const withProject = buildCreateCard(base, '做一条东京旅拍')
  assert.ok(!withProject.markdown.includes('工程文件名称用户没填'), '有工程就别再说名字没填')
  // 配音缺省行动态：设置里是什么渠道就写什么，不许硬编码过时口径
  const doubao = buildCreateCard(
    { ...base, ttsDefault: '豆包云（缺省音色 zh_female_vv_uranus_bigtts 女声）' },
    ''
  )
  assert.ok(doubao.markdown.includes('豆包云'), '配音缺省行按设置生成')
  assert.ok(!doubao.markdown.includes('配音缺省：Edge 晓晓'), '注入后不许回退硬编码 Edge')
  const fallback = buildCreateCard(base, '')
  assert.ok(fallback.markdown.includes('配音缺省：Edge 晓晓'), '没注入时回退 Edge 文案')
  // 通道要求：目标对话需接入 takeone MCP
  assert.ok(
    withProject.markdown.includes('通道要求') && withProject.markdown.includes('MCP'),
    '卡头要有通道要求'
  )
})

test('指令卡：原话原样嵌进卡，引用便签可按 token 对账', () => {
  const card = buildCommandCard(base, '把 logo 换成白色底')
  assert.ok(card.markdown.includes('把 logo 换成白色底'))
  const tokens = card.refs.map((r) => r.token)
  assert.ok(tokens.includes('media:tokyo.mp4'))
  assert.ok(tokens.includes('media:tts-edge-1.mp3'), 'audio/ 产物也要有便签')
  assert.equal(new Set(tokens).size, tokens.length, '便签不重号')
})

test('卡片 id 可对账：带日期与随机尾，且不重复', () => {
  const a = newCardId(new Date('2026-11-04T10:01:12'))
  const b = newCardId(new Date('2026-11-04T10:01:12'))
  assert.match(a, /^card-20261104-100112-[0-9a-z]{4}$/)
  assert.notEqual(a, b)
})

test('cardContext：从 status 投影出片型/风格/技能目录，不碰 doc', () => {
  const ctx = cardContext(
    {
      current: {
        name: '东京之行',
        dir: 'D:/Projects/东京之行',
        format: 'vlog',
        size: '1080x1350',
        style: { slug: 'neo-noir' },
        studio: { dir: 'studio' },
        deliverable: { mp4: 'studio/out/final.mp4' }
      }
    },
    media,
    base.audio ?? []
  )
  assert.equal(ctx.projectName, '东京之行')
  assert.equal(ctx.format, 'vlog')
  assert.equal(ctx.size, '1080x1350')
  assert.deepEqual(ctx.style, { slug: 'neo-noir' })
  assert.equal(ctx.studioDir, 'studio')
  assert.equal(ctx.deliverable?.mp4, 'studio/out/final.mp4')
  // 没有工程时是空上下文，不能抛
  assert.equal(cardContext(null, []).projectName, '')
})

test('任务卡带出片画幅：已建工程读 size，没建工程读首页选的比例', () => {
  const built = buildCreateCard({ ...base, size: '1080x1350' }, '')
  assert.match(built.markdown, /竖版 4:5（1080x1350）/)
  assert.match(built.markdown, /\?film=W,H/)

  const unbuilt = buildCreateCard(
    { ...base, projectName: '', projectDir: undefined, size: undefined, intendedSize: '1080x1080' },
    ''
  )
  assert.match(unbuilt.markdown, /方形 1:1（1080x1080）/)
  assert.match(unbuilt.markdown, /用户在首页选定，尚未建工程/)
  assert.match(unbuilt.markdown, /1080x1080 原样传 size/)
})
