import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VOICE_TOOLS, voiceLabelOf, type VoiceEntry } from '../src/shared/voice-catalog.ts'
import { buildCreateCard, type CardContext } from '../src/shared/prompt-cards.ts'

const doubao = VOICE_TOOLS.find((t) => t.id === 'doubao')
const voices: VoiceEntry[] = doubao?.voices ?? []

test('豆包音色清单：够挑、无重复、全是 2.0 大模型音色', () => {
  assert.ok(voices.length >= 25, `常用清单至少 25 条，现在 ${voices.length} 条`)
  const ids = new Set(voices.map((v) => v.id))
  assert.equal(ids.size, voices.length, 'voice_type 不能重复')
  const labels = new Set(voices.map((v) => v.label))
  assert.equal(labels.size, voices.length, '中文名不能重复，否则 AI 解析俗称会有歧义')
  for (const v of voices) {
    assert.match(v.id, /^[a-z0-9_]+$/i, `${v.label} 的 id 形状不对：${v.id}`)
    assert.ok(v.id.endsWith('_bigtts'), `${v.label} 不是大模型音色：${v.id}`)
    assert.ok(
      !v.id.includes('_streaming'),
      `${v.label} 是小模型音色（_streaming），大模型合成接口对不上：${v.id}`
    )
    assert.ok(v.label.trim().length > 0, '音色必须有对人中文名')
    assert.ok(['zh', 'en'].includes(v.lang), `${v.label} 语种写法要统一成 zh / en：${v.lang}`)
    assert.ok(v.gender === 'male' || v.gender === 'female', `${v.label} 性别字段要填`)
  }
})

test('豆包音色清单：男女声都有、含多语种，常见场景点得到', () => {
  assert.ok(
    voices.some((v) => v.gender === 'female'),
    '要有女声'
  )
  assert.ok(
    voices.some((v) => v.gender === 'male'),
    '要有男声'
  )
  assert.ok(
    voices.some((v) => v.lang === 'en'),
    '要有英文音色'
  )
  // 出片最常点的几类：通用、甜美、解说、角色
  for (const id of [
    'zh_female_xiaohe_uranus_bigtts',
    'zh_female_vv_uranus_bigtts',
    'zh_female_tianmeitaozi_uranus_bigtts',
    'zh_male_jieshuoxiaoming_uranus_bigtts',
    'zh_male_silang_uranus_bigtts'
  ]) {
    assert.ok(
      voices.some((v) => v.id === id),
      `缺常用音色 ${id}`
    )
  }
})

test('voiceLabelOf：清单内给中文名，清单外原样返回，不瞎猜', () => {
  assert.equal(
    voiceLabelOf('doubao', 'zh_female_tianmeitaozi_uranus_bigtts'),
    '甜美桃子（zh_female_tianmeitaozi_uranus_bigtts）'
  )
  // 复刻音色（S_xxx）不在内置清单里：显示原值，让人一眼看出是自建音色
  assert.equal(voiceLabelOf('doubao', 'S_custom_clone'), 'S_custom_clone')
  assert.equal(voiceLabelOf('doubao', undefined), 'doubao')
})

test('任务卡的配音音色表把豆包常用清单全带上（AI 要能解析俗称）', () => {
  const ctx: CardContext = { projectName: '试片', format: 'promo', media: [] }
  const md = buildCreateCard(ctx).markdown
  assert.ok(md.includes('### 配音音色表'), '卡片要有音色表这一节')
  for (const v of voices) {
    assert.ok(md.includes(`${v.label}=${v.id}`), `卡片缺 ${v.label}=${v.id}`)
  }
})

test('设置页：音色是内置下拉 + 自定义兜底，不再让用户配 IAM 密钥或点拉取', async () => {
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const page = readFileSync(
    join(import.meta.dirname, '..', 'src', 'renderer', 'src', 'pages', 'SettingsPage.tsx'),
    'utf8'
  )
  assert.match(page, /<optgroup/, '有清单就该按女声 / 男声分组，别让人翻三十条平铺')
  assert.match(page, /自定义 voice_type/, '清单外（复刻音色）要能选自定义手填')
  assert.match(page, /doubaoSelfMode/, '自定义模式要能切回来')
  assert.match(page, /VOICE_TOOLS/, '下拉读共享音色目录，别在页面里另抄一份')
  // 拉取那套已经删干净：谁把 AK/SK 输入框或拉取按钮加回来，这条立刻红
  assert.doesNotMatch(page, /doubaoAccessKeyId|doubaoSecretAccessKey/)
  assert.doesNotMatch(page, /refreshDoubaoVoices|拉取音色列表/)
})
