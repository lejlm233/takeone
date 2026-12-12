/**
 * 推荐入口契约（M23）：激活链接返回内容 → 卡片激活；任何不合契约都折叠成「不激活」。
 * 重点防两件事：把垃圾返回当激活内容渲染、把 enabled=false 或空条目当激活。
 * 内置云端源（listPromoLinks）走独立的 parseCloudPromoLinks：errCode 非 0 / list 空
 * 同样折叠成 null——判定口径与自配源一致：返回契约内容才激活。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  inactivePromoState,
  isSameDay,
  parseCloudPromoLinks,
  parsePromoPayload,
  promoStateSchema,
  PROMO_CLOUD_APP_ID,
  PROMO_CLOUD_ENDPOINTS,
  PROMO_TTL_MS
} from '../src/shared/promo.ts'
import { appSettingsSchema } from '../src/shared/settings-schema.ts'

const ENTRY = { title: '阿里云 AI 大使', url: 'https://example.com/invite' }

test('parsePromoPayload：对象形 {enabled,title,entries} 合契约就解出', () => {
  const out = parsePromoPayload({ enabled: true, title: '推荐位', entries: [ENTRY] })
  assert.deepEqual(out, { title: '推荐位', entries: [ENTRY] })
})

test('parsePromoPayload：enabled 缺席 = 默认开启（比默认隐藏对发卡方友好）', () => {
  const out = parsePromoPayload({ entries: [ENTRY] })
  assert.ok(out)
  assert.equal(out.entries.length, 1)
})

test('parsePromoPayload：裸数组也收（发卡方少包一层）', () => {
  const out = parsePromoPayload([ENTRY])
  assert.ok(out)
  assert.equal(out.title, undefined)
})

test('parsePromoPayload：enabled=false 明确下架，一律不激活', () => {
  assert.equal(parsePromoPayload({ enabled: false, entries: [ENTRY] }), null)
})

test('parsePromoPayload：空数组 / 非 JSON 结构 / 非法 url 都不合契约', () => {
  assert.equal(parsePromoPayload([]), null)
  assert.equal(parsePromoPayload('一段文案'), null)
  assert.equal(parsePromoPayload({ entries: [{ title: 'x', url: 'javascript:alert(1)' }] }), null)
  assert.equal(parsePromoPayload(null), null)
})

test('inactivePromoState：失败原因可选，fetchedAt 恒为 null', () => {
  const bare = inactivePromoState()
  assert.equal(bare.active, false)
  assert.equal(bare.fetchedAt, null)
  assert.equal(bare.entries.length, 0)
  const withErr = inactivePromoState('https://x', 'HTTP 502')
  assert.equal(withErr.error, 'HTTP 502')
  assert.ok(promoStateSchema.safeParse(withErr).success)
  assert.ok(promoStateSchema.safeParse(bare).success)
})

test('设置契约：promoSourceUrl 可选、清空即摘字段；过期语义由 PROMO_TTL_MS 表达', () => {
  assert.equal(
    appSettingsSchema.safeParse({ promoSourceUrl: 'https://promo.example/x' }).success,
    true
  )
  assert.equal(appSettingsSchema.safeParse({}).success, true, '没配链接是合法状态（卡片隐藏）')
  assert.equal(PROMO_TTL_MS, 5 * 60_000, '缓存 5 分钟：进首页/设置页不至于每次都打远端')
})

// ── 内置云端源 listPromoLinks（免登录 POST，按 X-App-Id 分组返回）──

const CLOUD_ITEM = {
  _id: 'x1',
  title: '懒胶片 · 把胶片装进手机',
  url: 'https://takeoneai.cn/lazyfilm/',
  icon: '',
  sort: 1,
  remark: '阿里云AI大使拉新 · TakeOne 内展示'
}

test('parseCloudPromoLinks：errCode 0 + list → 映射条目（remark→description，空 icon 不透传）', () => {
  const out = parseCloudPromoLinks({ errCode: 0, errMsg: '', app_id: 'takeone', list: [CLOUD_ITEM] })
  assert.ok(out)
  assert.deepEqual(out.entries, [
    {
      title: '懒胶片 · 把胶片装进手机',
      url: 'https://takeoneai.cn/lazyfilm/',
      description: '阿里云AI大使拉新 · TakeOne 内展示'
    }
  ])
})

test('parseCloudPromoLinks：icon 有值就透传给展示层', () => {
  const out = parseCloudPromoLinks({
    errCode: 0,
    list: [{ title: 'x', url: 'https://a.example/i', icon: 'https://a.example/i.png' }]
  })
  assert.ok(out)
  assert.equal(out.entries[0].icon, 'https://a.example/i.png')
})

test('parseCloudPromoLinks：errCode 非 0 / list 缺失或空 / 条目不合契约 → 一律 null（不激活）', () => {
  assert.equal(parseCloudPromoLinks({ errCode: 1, errMsg: 'device-id missing' }), null)
  assert.equal(parseCloudPromoLinks({ errCode: 0 }), null)
  assert.equal(parseCloudPromoLinks({ errCode: 0, list: [] }), null)
  assert.equal(parseCloudPromoLinks({ errCode: 0, list: [{ title: 'x', url: '' }] }), null)
  assert.equal(parseCloudPromoLinks(null), null)
})

test('云端源常量：双域主备 + X-App-Id 钉在 takeone 名下', () => {
  assert.equal(PROMO_CLOUD_ENDPOINTS.length, 2)
  assert.equal(PROMO_CLOUD_ENDPOINTS[0], 'https://api.takeoneai.cn/api/biz/listPromoLinks')
  assert.equal(PROMO_CLOUD_APP_ID, 'takeone', '不带 X-App-Id 云端会回落 lazyfilm 组，不能漏带头')
})

test('isSameDay：「当天不再显示」按本地时区自然日算，null/0/隔天都算未关闭', () => {
  const noon = new Date(2026, 10, 21, 12, 0, 0).getTime() // 本地 2026-11-21 12:00
  assert.equal(isSameDay(noon, new Date(2026, 10, 21, 23, 59, 59).getTime()), true, '同一天晚 23:59 仍算关闭')
  assert.equal(isSameDay(noon, new Date(2026, 10, 22, 0, 0, 1).getTime()), false, '隔天 00:00:01 就该回来')
  assert.equal(isSameDay(null, Date.now()), false)
  assert.equal(isSameDay(0, Date.now()), false)
  assert.equal(isSameDay(noon, new Date(2027, 10, 21, 12, 0, 0).getTime()), false, '次年同月日不算同一天')
})

test('设置契约：promoDismissedAt 可选（点掉推荐卡的落点），旧 settings 照常解析', () => {
  assert.equal(appSettingsSchema.safeParse({ promoDismissedAt: 1893456000000 }).success, true)
  assert.equal(appSettingsSchema.safeParse({}).success, true)
})

test('promoState 契约：dismissedToday 可选字段（UI 见到即不渲染）', () => {
  assert.equal(promoStateSchema.safeParse({ ...inactivePromoState(), dismissedToday: true }).success, true)
  assert.equal(promoStateSchema.safeParse(inactivePromoState()).success, true)
})
