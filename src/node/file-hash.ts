/**
 * 文件内容指纹（sha1 前 16 位十六进制）。
 *
 * 用途是**认文件**，不是校验完整性：素材台账拿它把「工程里的副本」和「用户原始素材」
 * 对上号，哪怕源文件被改名、被挪到别的目录，只要字节没变就能找回来。
 *
 * 同步分块读而不是 readFileSync：素材动辄几百 MB，整块读会把主进程内存顶起来；
 * 1MB 一块的吞吐与整读差不多，峰值只有一块。也刻意不用异步流——调用点
 * （importMediaAt）本身是同步的，为了算个 hash 把它整条链改 async 不划算。
 */
import { closeSync, openSync, readSync } from 'node:fs'
import { createHash } from 'node:crypto'

const CHUNK = 1 << 20

export function sha1OfFileSync(abs: string): string {
  const fd = openSync(abs, 'r')
  try {
    const hash = createHash('sha1')
    const buf = Buffer.allocUnsafe(CHUNK)
    let read = readSync(fd, buf, 0, CHUNK, null)
    while (read > 0) {
      hash.update(buf.subarray(0, read))
      read = readSync(fd, buf, 0, CHUNK, null)
    }
    return hash.digest('hex').slice(0, 16)
  } finally {
    closeSync(fd)
  }
}
