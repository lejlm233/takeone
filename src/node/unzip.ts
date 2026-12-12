/**
 * 最小 zip 解压器（运行时自愈下载要用）。
 *
 * 为什么不用现成的：
 * - Windows 没有内置 unzip；`tar.exe` 虽然能解 zip，但 Linux 的 GNU tar 不能，
 *   三平台行为不齐，靠不住。
 * - 拉一个第三方解压库进「随包 playwright 目录」要改依赖清单，而那个目录的原则是
 *   只放渲染必需的东西；为了解一次 200MB 的浏览器包背一个库不划算。
 * - 调 PowerShell 的 Expand-Archive 在 200MB 量级上要几十秒，还多一个黑窗与
 *   一层执行策略不确定性。
 *
 * 所以这里只做网页分发场景真正会用到的那一小块：stored(0) 与 deflate(8)、
 * 无加密、无 zip64。条目按需流式解压，峰值内存只有一个 chunk，
 * 不会为了解一个包里 300MB 的 dll 先把整份读进内存。
 *
 * 安全：条目路径先归一化再拼，任何解析后仍逃出目标目录的条目直接抛错（zip slip）。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { pipeline } from 'node:stream/promises'

interface Entry {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

const EOCD_SIG = 0x06054b50
const CEN_SIG = 0x02014b50
const LOC_SIG = 0x04034b50

/** 末尾找中央目录结束记录：文件注释最长 65535，从尾部扫 66KB 足够 */
function findEocd(fd: number, size: number): { count: number; offset: number } {
  const tailLen = Math.min(size, 66 * 1024)
  const buf = Buffer.allocUnsafe(tailLen)
  fs.readSync(fd, buf, 0, tailLen, size - tailLen)
  for (let i = tailLen - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) !== EOCD_SIG) continue
    return {
      count: buf.readUInt16LE(i + 10),
      offset: buf.readUInt32LE(i + 16)
    }
  }
  throw new Error('不是有效的 zip：找不到中央目录结束记录')
}

function readEntries(fd: number, count: number, offset: number): Entry[] {
  const out: Entry[] = []
  let pos = offset
  // 每条中央目录记录 46 字节固定头 + 文件名 / extra / 注释三段变长
  for (let i = 0; i < count; i++) {
    const head = Buffer.allocUnsafe(46)
    fs.readSync(fd, head, 0, 46, pos)
    if (head.readUInt32LE(0) !== CEN_SIG) throw new Error('zip 中央目录损坏')
    const nameLen = head.readUInt16LE(28)
    const extraLen = head.readUInt16LE(30)
    const commentLen = head.readUInt16LE(32)
    const nameBuf = Buffer.allocUnsafe(nameLen)
    if (nameLen) fs.readSync(fd, nameBuf, 0, nameLen, pos + 46)
    out.push({
      name: nameBuf.toString('utf8'),
      method: head.readUInt16LE(10),
      compressedSize: head.readUInt32LE(20),
      uncompressedSize: head.readUInt32LE(24),
      localHeaderOffset: head.readUInt32LE(42)
    })
    pos += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** 条目名的安全落点：归一化后必须仍在 destRoot 之内 */
function entryPath(destRoot: string, name: string): string {
  const clean = name.replace(/\\/g, '/')
  if (clean.startsWith('/') || /^[a-zA-Z]:/.test(clean))
    throw new Error(`zip 条目是绝对路径：${name}`)
  const target = path.resolve(destRoot, clean)
  if (target !== destRoot && !target.startsWith(destRoot + path.sep))
    throw new Error(`zip 条目逃出目标目录：${name}`)
  return target
}

async function extractEntry(fd: number, entry: Entry, target: string): Promise<void> {
  // 本地头比中央目录多一段变长文件名/extra，长度以本地头为准（两者可能不一致）
  const loc = Buffer.allocUnsafe(30)
  fs.readSync(fd, loc, 0, 30, entry.localHeaderOffset)
  if (loc.readUInt32LE(0) !== LOC_SIG) throw new Error(`zip 条目损坏：${entry.name}`)
  const start = entry.localHeaderOffset + 30 + loc.readUInt16LE(26) + loc.readUInt16LE(28)
  const end = start + entry.compressedSize
  if (end > fs.fstatSync(fd).size) throw new Error(`zip 条目越界：${entry.name}`)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  const source = (): fs.ReadStream =>
    fs.createReadStream('', { fd, start, end: end - 1, autoClose: false })
  const sink = fs.createWriteStream(target)

  if (entry.method === 0) await pipeline(source(), sink)
  else if (entry.method === 8) await pipeline(source(), zlib.createInflateRaw(), sink)
  else throw new Error(`zip 用了不支持的压缩方式 ${entry.method}：${entry.name}`)
}

/**
 * 解压 zip 到 destRoot。返回解出的文件数。
 * 目录条目（名字以 / 结尾）只建目录；空目录也建，避免解出来的浏览器目录结构缺层。
 */
export async function unzip(zipPath: string, destRoot: string): Promise<number> {
  const root = path.resolve(destRoot)
  fs.mkdirSync(root, { recursive: true })
  const fd = fs.openSync(zipPath, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const { count, offset } = findEocd(fd, size)
    const entries = readEntries(fd, count, offset)
    let files = 0
    for (const entry of entries) {
      const target = entryPath(root, entry.name)
      if (entry.name.endsWith('/')) {
        fs.mkdirSync(target, { recursive: true })
        continue
      }
      await extractEntry(fd, entry, target)
      files++
    }
    return files
  } finally {
    fs.closeSync(fd)
  }
}

/** 包解完之后确认「至少有一个文件」与「指定文件在」：下载成功但包内容不对要当场失败 */
export function hasFile(root: string, rel: string): boolean {
  try {
    return fs.statSync(path.join(root, rel)).isFile()
  } catch {
    return false
  }
}
