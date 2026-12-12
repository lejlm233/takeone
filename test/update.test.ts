/**
 * 检查更新的纯函数与主进程判定：
 * 1. 版本比较（v 前缀 / 缺段 / 预发布）；
 * 2. 下载链只认 http(s)；
 * 3. 云端 checkUpdate 的双域回落（网络失败才换域，业务报错不换）、
 *    有新版才给下载链、缓存与 force。
 *
 * fetch 全程打桩，不打真实云端。
 */
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  compareVersion,
  isNewerVersion,
  normalizeHttpUrl,
  updateDownloadUrl,
  UPDATE_CLOUD_ENDPOINTS
} from '../src/shared/update.ts'
import { UpdateService } from '../src/main/update.ts'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/** 一段云端回执：版本、链接、说明 */
const cloudReply = (versionName: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    errCode: 0,
    errMsg: '',
    latest: {
      versionCode: 2,
      versionName,
      downloadUrl: 'https://dl.example.com/takeone-v2.exe',
      downloadUrlBackup: 'https://backup.example.com/takeone-v2.exe',
      notes: '第一行\n第二行',
      force: false,
      ...extra
    }
  })

/** 把 fetch 换成按域名返回不同结果的桩；记录实际请求顺序 */
function stubFetch(handler: (url: string) => { status: number; body: string } | Error): string[] {
  const seen: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    seen.push(url)
    const out = handler(url)
    if (out instanceof Error) throw out
    return {
      ok: out.status >= 200 && out.status < 300,
      status: out.status,
      text: async () => out.body
    } as Response
  }) as typeof fetch
  return seen
}

// ===== 纯函数 =====

test('版本比较：数值段、缺段、v 前缀与预发布都按预期排序', () => {
  assert.equal(compareVersion('1.0', '0.1.0'), 1)
  assert.equal(compareVersion('0.1.0', '0.1.0'), 0)
  assert.equal(compareVersion('v1.2', '1.2.0'), 0)
  assert.equal(compareVersion('2.0.1', '2.0'), 1)
  assert.equal(compareVersion('1.0-beta', '1.0'), -1, '预发布排在正式版之前')
  assert.equal(isNewerVersion('1.0', '0.1.0'), true)
  assert.equal(isNewerVersion('0.1', '0.1.0'), false)
})

test('下载链：只认 http(s)，主链坏掉退回备用链', () => {
  assert.equal(normalizeHttpUrl('  https://a.example/x  '), 'https://a.example/x')
  assert.equal(normalizeHttpUrl('file:///C:/x.exe'), '')
  assert.equal(normalizeHttpUrl(''), '')
  assert.equal(
    updateDownloadUrl({
      versionName: '1.0',
      downloadUrl: 'javascript:alert(1)',
      downloadUrlBackup: 'https://backup.example/x'
    }),
    'https://backup.example/x'
  )
})

// ===== 服务判定 =====

test('有新版：回执带版本、说明与主下载链', async () => {
  const seen = stubFetch(() => ({ status: 200, body: cloudReply('1.0') }))
  const s = await new UpdateService('0.1.0').check()
  assert.equal(s.hasUpdate, true)
  assert.equal(s.latestVersion, '1.0')
  assert.equal(s.currentVersion, '0.1.0')
  assert.match(s.notes, /第一行\n第二行/)
  assert.equal(s.downloadUrl, 'https://dl.example.com/takeone-v2.exe')
  assert.ok(s.checkedAt)
  assert.deepEqual(seen, [UPDATE_CLOUD_ENDPOINTS[0]], '主域成功就不试备用域')
})

test('网络失败才回落备用域；业务报错不回落', async () => {
  const seen = stubFetch((url) =>
    url === UPDATE_CLOUD_ENDPOINTS[0]
      ? new Error('ECONNRESET')
      : { status: 200, body: cloudReply('1.0') }
  )
  const a = await new UpdateService('0.1.0').check()
  assert.equal(a.hasUpdate, true, '主域网络失败后备用域成功')
  assert.deepEqual(seen, [...UPDATE_CLOUD_ENDPOINTS])

  const seen2 = stubFetch(() => ({
    status: 200,
    body: JSON.stringify({ errCode: 7, errMsg: '云端拒绝' })
  }))
  const b = await new UpdateService('0.1.0').check()
  assert.equal(b.hasUpdate, false)
  assert.equal(b.error, '云端拒绝')
  assert.deepEqual(seen2, [UPDATE_CLOUD_ENDPOINTS[0]], '业务报错直接终止，不换域')
})

test('已是最新 / 双域都断：前者不缓存下载链，后者只静默报错', async () => {
  stubFetch(() => ({ status: 200, body: cloudReply('0.1.0') }))
  const same = await new UpdateService('0.1.0').check()
  assert.equal(same.hasUpdate, false)
  assert.equal(same.downloadUrl, '', '没新版就不留旧包下载链')

  stubFetch(() => new Error('offline'))
  const off = await new UpdateService('0.1.0').check()
  assert.equal(off.hasUpdate, false)
  assert.ok(off.error, '失败原因只回执给 UI，不抛')
})

test('缓存：一小时内重复查不打网络，force 绕过', async () => {
  const seen = stubFetch(() => ({ status: 200, body: cloudReply('1.0') }))
  const svc = new UpdateService('0.1.0')
  await svc.check()
  await svc.check()
  assert.equal(seen.length, 1, '第二次走缓存')
  await svc.check(true)
  assert.equal(seen.length, 2, '手动检查重新拉一次')
})
