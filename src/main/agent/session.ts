/**
 * 会话落盘（宿主拥有，pi 不管持久化）：一条会话一个 jsonl，每行一个 pi Message。
 *
 * 口径：<userData>/agent/sessions/<key>/main.jsonl，key = 工程目录规范化后的哈希（首页讨论态 = home）。
 * 会话只是过程记录——工程目录里的 project.json 才是唯一事实，删了会话不丢片，重开能续上下文。
 * 过期整条摘（见 lifecycle.pickExpired）：打开别的工程时顺带清扫，刚打开这条不动。
 */
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { Message } from '@earendil-works/pi-ai'
import { projectDirKey } from '../../shared/settings-schema.ts'
import { AGENT_ARTIFACT_MAX_AGE_MS, pickExpired, type StaleCandidate } from './lifecycle.ts'

export type SessionScope =
  | { kind: 'home' }
  | { kind: 'project'; dir: string }
  | { kind: 'inspiration'; id: string }
  /** 全局鹿溪助手：一份常驻会话，跨页面/工程都在，不跟任何工程目录绑死 */
  | { kind: 'assistant' }

/**
 * 目录键（统一口径）：走 shared 的 projectDirKey——`\` 与 `/`、Windows 下盘符与整条大小写
 * 都折成同一个键。同一工程换种写法打开，会话不再「断链」（2026-11-12 用户实战踩到登记表
 * 双条目后才统一的）。文件系统里放原文会撞路径非法，所以落盘前仍要哈希。
 */
export function normalizeDirKey(dir: string): string {
  return projectDirKey(dir)
}

/** 旧版目录键（仅迁移用）：历史会话目录按这个名落盘——去尾斜杠、仅 win32 平台小写、分隔符原样 */
export function legacyDirKey(dir: string): string {
  const flat = dir.replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? flat.toLowerCase() : flat
}

/**
 * 存量会话目录搬家：目录键统一后，老 key（旧口径哈希）得搬到新 key 下，聊天记录才不断链。
 * 候选目录来自登记表 projectPaths + lastProjectDir——会话只可能从这些目录开出来；
 * 不在表里的历史会话本来就等着过期清扫，不值得为其扫全盘。只改名不合并：
 * 新旧目录同时存在（极少见）就保留两边，让清扫按时间自然收尾。
 */
export function migrateSessionKeys(root: string, candidates: string[]): number {
  if (!existsSync(root)) return 0
  // 会话目录名 = 键的 sha1 前 16 位（原始键含冒号/斜杠，不能直接当目录名）
  const hashKey = (key: string): string => createHash('sha1').update(key).digest('hex').slice(0, 16)
  let moved = 0
  for (const raw of candidates) {
    const dir = (raw ?? '').trim()
    if (!dir) continue
    const legacy = legacyDirKey(dir)
    const canonical = normalizeDirKey(dir)
    if (!legacy || legacy === canonical) continue
    const from = join(root, hashKey(legacy))
    const to = join(root, hashKey(canonical))
    if (!existsSync(from) || existsSync(to)) continue
    try {
      renameSync(from, to)
      moved += 1
    } catch (e) {
      console.warn(
        `[takeone] 会话目录搬不动（下次启动再试）：${from} -> ${to}：${e instanceof Error ? e.message : e}`
      )
    }
  }
  return moved
}

export function sessionKeyOf(scope: SessionScope): string {
  if (scope.kind === 'home') return 'home'
  if (scope.kind === 'assistant') return 'assistant'
  // 前缀把灵感 id 与工程目录彻底分开：同一条灵感一份 main.jsonl，和 home / 工程会话都不撞
  const raw = scope.kind === 'inspiration' ? `inspiration:${scope.id}` : normalizeDirKey(scope.dir)
  return createHash('sha1').update(raw).digest('hex').slice(0, 16)
}

export interface Line {
  ts: number
  msg: Message
}

export class SessionStore {
  constructor(private readonly root: string) {}

  private dirOf(key: string): string {
    return join(this.root, key)
  }

  private fileOf(key: string): string {
    return join(this.dirOf(key), 'main.jsonl')
  }

  append(key: string, msgs: Message[]): void {
    if (msgs.length === 0) return
    mkdirSync(this.dirOf(key), { recursive: true })
    const ts = Date.now()
    for (const m of msgs)
      appendFileSync(this.fileOf(key), JSON.stringify({ ts, msg: m }) + '\n', 'utf8')
  }

  read(key: string): Line[] {
    const file = this.fileOf(key)
    if (!existsSync(file)) return []
    const out: Line[] = []
    for (const raw of readFileSync(file, 'utf8').split('\n')) {
      const line = raw.trim()
      if (!line) continue
      try {
        const parsed = JSON.parse(line) as Line
        if (parsed?.msg?.role) out.push(parsed)
      } catch {
        // 坏行跳过不掀会话：过程记录少一条比整条链读不出来好
      }
    }
    return out
  }

  messages(key: string): Message[] {
    return this.read(key).map((l) => l.msg)
  }

  list(): string[] {
    if (!existsSync(this.root)) return []
    return readdirSync(this.root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  }

  /**
   * 按最后活动时间归档一条会话（移到 `<userData>/agent/archives/`，不删除）。
   * 只搬不复制：归档后原 key 不存在，下次 run 自然从空会话开始。
   * 读不准的时间戳（NaN/Inf）一律当作「没过期」，宁可不归档也不误伤活跃会话。
   */
  archiveIfStale(key: string, maxAgeMs: number, now = Date.now()): string | null {
    if (!(maxAgeMs > 0)) return null
    const file = this.fileOf(key)
    if (!existsSync(file)) return null
    const mtimeMs = statSync(file).mtimeMs
    if (!Number.isFinite(mtimeMs) || now - mtimeMs < maxAgeMs) return null
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
    const dest = join(dirname(this.root), 'archives', `${key}-${stamp}`)
    mkdirSync(dirname(dest), { recursive: true })
    renameSync(this.dirOf(key), dest)
    return dest
  }

  /**
   * 过期清扫（仿 journal 归档）：只按整条会话的最后活动时间摘目录，不挑单行；
   * keepKey（刚打开的工程那条）永不摘。打开工程时顺带跑一次，返回清掉的 key。
   */
  sweepExpired(now = Date.now(), maxAgeMs = AGENT_ARTIFACT_MAX_AGE_MS, keepKey = ''): string[] {
    const found: StaleCandidate[] = []
    for (const key of this.list()) {
      const file = this.fileOf(key)
      if (!existsSync(file)) continue
      found.push({ key, mtimeMs: statSync(file).mtimeMs })
    }
    const removed = pickExpired(found, now, maxAgeMs, keepKey)
    for (const key of removed) rmSync(this.dirOf(key), { recursive: true, force: true })
    return removed
  }
}
