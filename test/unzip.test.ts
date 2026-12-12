/**
 * 运行时下载用的最小 zip 解压器：不靠系统 unzip（Windows 没有），
 * 所以条目解析、路径穿越防护都得自己扛住。这里只测这两个面。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { unzip } from '../src/node/unzip.ts'

const dirs: string[] = []
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'takeone-unzip-'))
  dirs.push(d)
  return d
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

interface RawEntry {
  name: string
  data: Buffer
  /** true = deflate，false = stored */
  deflate?: boolean
}

/** 手搓一个最小 zip（stored / deflate、无加密、无 zip64）：够覆盖解压器的全部分支 */
function makeZip(entries: RawEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const body = e.deflate ? deflateRawSync(e.data) : e.data
    const method = e.deflate ? 8 : 0
    const loc = Buffer.alloc(30)
    loc.writeUInt32LE(0x04034b50, 0)
    loc.writeUInt16LE(20, 4)
    loc.writeUInt16LE(0, 6)
    loc.writeUInt16LE(method, 8)
    loc.writeUInt32LE(0, 14)
    loc.writeUInt32LE(body.length, 18)
    loc.writeUInt32LE(e.data.length, 22)
    loc.writeUInt16LE(name.length, 26)
    loc.writeUInt16LE(0, 28)
    locals.push(loc, name, body)

    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(20, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(0, 8)
    cen.writeUInt16LE(method, 10)
    cen.writeUInt32LE(0, 16)
    cen.writeUInt32LE(body.length, 20)
    cen.writeUInt32LE(e.data.length, 24)
    cen.writeUInt16LE(name.length, 28)
    cen.writeUInt16LE(0, 30)
    cen.writeUInt16LE(0, 32)
    cen.writeUInt16LE(0, 34)
    cen.writeUInt16LE(0, 36)
    cen.writeUInt32LE(0, 38)
    cen.writeUInt32LE(offset, 42)
    centrals.push(cen, name)

    offset += loc.length + name.length + body.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, cd, eocd])
}

function zipOf(entries: RawEntry[]): string {
  const p = join(temp(), 'pack.zip')
  writeFileSync(p, makeZip(entries))
  return p
}

test('stored 与 deflate 两种条目都解得出字节', async () => {
  const zip = zipOf([
    { name: 'chrome-win64/chrome.exe', data: Buffer.from('MZ fake exe') },
    {
      name: 'chrome-win64/locales/zh-CN.pak',
      data: Buffer.from('pak payload '.repeat(80)),
      deflate: true
    },
    { name: 'chrome-win64/empty/', data: Buffer.alloc(0) }
  ])
  const dest = temp()
  const files = await unzip(zip, dest)
  assert.equal(files, 2)
  assert.equal(readFileSync(join(dest, 'chrome-win64', 'chrome.exe'), 'utf8'), 'MZ fake exe')
  assert.equal(
    readFileSync(join(dest, 'chrome-win64', 'locales', 'zh-CN.pak'), 'utf8'),
    'pak payload '.repeat(80)
  )
})

test('路径穿越的条目直接拒，不留半截文件', async () => {
  for (const bad of ['../escaped.txt', 'chrome-win64/../../escaped.txt', '/abs.txt']) {
    const zip = zipOf([{ name: bad, data: Buffer.from('nope') }])
    const dest = temp()
    await assert.rejects(() => unzip(zip, dest), /逃出目标目录|绝对路径/, `${bad} 应被拒`)
  }
})

test('不是 zip 的文件报明确错误，而不是静默解出零个文件', async () => {
  const p = join(temp(), 'not.zip')
  writeFileSync(p, Buffer.from('this is definitely not a zip archive, not even close'))
  await assert.rejects(() => unzip(p, temp()), /不是有效的 zip/)
})
