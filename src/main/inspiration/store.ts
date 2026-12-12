/**
 * 灵感库落盘：<userData>/inspirations.json。
 *
 * 不塞 settings.json：那是配置，灵感是用户创作资产，混在一起以后备份/导出会分不开。
 * 不走 renderer localStorage：MCP 与外部 AI 读不到，而灵感库最终就是要交给 AI 接着做。
 * 读坏了一律回退空库并点名，绝不擅自把坏文件改写成空清单（settings.ts 同条铁律）。
 *
 * 刻意不缓存：主进程路由、内部 AI 工具各持一个实例，谁都可能写盘。每次 load 都读真实文件，
 * 才不会让某一方拿着旧内存快照把另一方刚写的内容覆盖掉（文件很小，读一次可以忽略）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  emptyLibrary,
  parseInspirationLibrary,
  type InspirationLibrary
} from '../../shared/inspirations.ts'

export const INSPIRATIONS_FILE_NAME = 'inspirations.json'

export class InspirationStore {
  constructor(private readonly userDataDir: string) {}

  get file(): string {
    return join(this.userDataDir, INSPIRATIONS_FILE_NAME)
  }

  load(): InspirationLibrary {
    if (!existsSync(this.file)) return emptyLibrary()
    try {
      return parseInspirationLibrary(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch (e) {
      console.warn(
        `[inspirations] 灵感库读不了，已回退空库：${e instanceof Error ? e.message : String(e)}`
      )
      return emptyLibrary()
    }
  }

  /** 落盘：写什么由 applyInspirationWrite 按条算好，这里只负责写文件 */
  save(lib: InspirationLibrary): InspirationLibrary {
    mkdirSync(this.userDataDir, { recursive: true })
    writeFileSync(this.file, JSON.stringify(lib, null, 2), 'utf8')
    return lib
  }
}
