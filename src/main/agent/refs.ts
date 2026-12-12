/**
 * `read_ref` 的读白名单与截断（内部 AI 与 MCP 桥共用一份）。
 *
 * 为什么不各自抄一遍：这一层的全部价值是**围栏**——白名单根、realpath 归一、目录不是文件。
 * 两份拷贝最可能的漂移就是一边忘了 realpath，于是符号链接把整块盘带出去。
 *
 * 白名单根（缺一不可）：
 * - `<userData>/extensions`：旧版拓展目录，保留为只读白名单兼容位（不再克隆新内容）
 * - `<userData>/agent`：过程记录（任务书 / 会话）——AI 自己查上一轮聊了什么
 * - 包内内置风格图鉴根：海量风格卡（FLASH.md 实现手册 + STYLE.md 原文），随应用分发
 * - 工程根：只有绑了工程的内部 run 才有（MCP 面不放：那一路的文件读写走 /studio/source）
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { CardExtension } from '../../shared/extensions-registry.ts'
import { builtinStylesRoot } from '../skills/library.ts'

/** 单文件上限：64KB，超了截断并点名 */
export const MAX_REF_BYTES = 64 * 1024

export interface RefReadRequest {
  /** 参考库清单（`installedCardExtensions` 的结果）：调用方给，避免 refs 与 extensions 互相 import */
  installed: CardExtension[]
  userDataDir: string
  /** 包内路径（app.getAppPath()）：内置风格图鉴的白名单根；测试桩可不传 */
  appPath?: string | undefined
  /** 读工程内文件时把工程根也算进白名单；MCP 面传 null */
  projectDir?: string | null
  extension: string
  path: string
}

export type RefReadResult =
  { ok: true; text: string; bytes: number; truncated: boolean } | { ok: false; error: string }

function realOrSelf(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

function rootsOf(req: RefReadRequest): string[] {
  const roots = [join(req.userDataDir, 'extensions'), join(req.userDataDir, 'agent')]
  if (req.appPath) roots.push(builtinStylesRoot(req.appPath))
  if (req.projectDir) roots.push(req.projectDir)
  return roots.map((r) => realOrSelf(r))
}

function withinRoots(absPath: string, roots: string[]): boolean {
  const real = realOrSelf(absPath)
  return roots.some((root) => real === root || real.startsWith(root + sep))
}

export function readRefFile(req: RefReadRequest): RefReadResult {
  const hit = req.installed.find((e) => e.id === req.extension || e.name === req.extension)
  if (!hit)
    return { ok: false, error: `参考库 ${req.extension} 不在本机：先 list_extensions 看有哪些` }
  const target = resolve(hit.dir, req.path)
  if (target === resolve(hit.dir) || !withinRoots(target, rootsOf(req)))
    return {
      ok: false,
      error: `越界读被拒：只能读参考库目录内的文件（${req.extension} / ${req.path}）`
    }
  if (!existsSync(target)) return { ok: false, error: `文件不存在：${req.extension}/${req.path}` }
  if (statSync(target).isDirectory())
    return { ok: false, error: `这是个目录，不是文件：${req.path}` }
  const raw = readFileSync(target)
  const truncated = raw.length > MAX_REF_BYTES
  const text =
    raw.subarray(0, MAX_REF_BYTES).toString('utf8') +
    (truncated ? `\n…（截断：本文件 ${raw.length} 字节，只给了前 ${MAX_REF_BYTES}）` : '')
  return { ok: true, text, bytes: raw.length, truncated }
}
