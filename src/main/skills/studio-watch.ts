/**
 * studio 目录 watcher：把「没走账本的写入」补记进账本，让监视器照常重载预览页。
 *
 * 为什么需要：预览 iframe 只在账本出现 `studio <文件>` 记录时才重载（StudioPage 的
 * pollJournal 每 4s 对账），而 AI 用本地工具、用户手改文件都不经过任何记账入口——
 * 结果就是「改完了，预览还是旧的」。watcher 在 journal 轮询路径上被惰性启动，
 * 只看源码类后缀，忽略产物目录；与 MCP 写入按「同 target 15s 内已记账」去重，避免双记账。
 *
 * Windows/macOS 的 fs.watch 支持 recursive；Linux 不支持时挂载失败就安静放弃，
 * 退回原有「AI 走 write_studio_file 才重载」的行为，比挂不上更糟的只有噪音。
 */
import { watch, type FSWatcher } from 'node:fs'
import { extname, resolve } from 'node:path'

const WATCH_EXTS = new Set(['.js', '.mjs', '.html', '.css'])
/** 产物与素材目录：改动不改变画面源码，记账只会制造噪音与无谓重载 */
const SKIP_TOP = new Set(['out', 'preview', 'qa', 'audio', 'assets', 'fonts', 'node_modules'])
/**
 * 封面源码：这两个文件一变就要重出一张 PNG。
 * 为什么挂在 watcher 而不是按钮上：封面是画面的延伸，改完就该看见结果、工程卡面也该跟着换，
 * 用户不该为了看自己的封面点两下（这个决定是 2026-11-12 用户拍的）。
 */
const COVER_SOURCES = new Set(['cover.js', 'cover.html'])
/**
 * 总谱源码：一落盘就自动混出 audio/music.wav，预览页探测到它才有声音。
 * 过去只有出片链会生成混音，预览必然静音到成片出来——本 watcher 把这一步提前。
 */
const SCORE_SOURCES = new Set(['score.mjs', 'score.tone.js'])
const DEBOUNCE_MS = 1200
const DEDUPE_MS = 15_000

/** 对 ProjectService 的最小结构切片：单测可以注入假账本 */
export interface StudioWatchLedger {
  readJournalAt: (
    dir: string,
    opts?: { limit?: number; afterId?: string | null }
  ) => { entries: { ts: string; target: string }[] }
  noteAt: (
    dir: string,
    target: string,
    oldValue: string,
    newValue: string,
    source: 'human' | 'agent' | 'system'
  ) => unknown
}

export class StudioWatcher {
  private watchers = new Map<string, FSWatcher>()
  private projectDirs = new Map<string, string>()
  private pending = new Map<string, Set<string>>()
  private timer: NodeJS.Timeout | null = null
  private readonly ledger: StudioWatchLedger
  private readonly onCoverSource: ((projectDir: string) => void) | undefined
  private readonly onScoreSource: ((projectDir: string) => void) | undefined

  constructor(
    ledger: StudioWatchLedger,
    onCoverSource?: (projectDir: string) => void,
    onScoreSource?: (projectDir: string) => void
  ) {
    // 不用参数属性：node --test 的 strip-only 模式不支持，测试要直接 import 本文件
    this.ledger = ledger
    this.onCoverSource = onCoverSource
    this.onScoreSource = onScoreSource
  }

  /** 惰性启动：journal 轮询路径上每次都调，同一 studioDir 只挂一次；挂失败不吵（下次 sync 再试） */
  sync(projectDir: string, studioDir: string): void {
    const key = resolve(studioDir).toLowerCase()
    if (this.watchers.has(key)) return
    let watcher: FSWatcher
    try {
      watcher = watch(studioDir, { recursive: true }, (_event, filename) => {
        if (filename) this.queue(studioDir, String(filename))
      })
    } catch {
      return
    }
    this.watchers.set(key, watcher)
    this.projectDirs.set(key, projectDir)
    watcher.on('error', () => {
      // 目录被删 / 盘被拔：关掉清键，下次 sync 会重新挂
      this.watchers.get(key)?.close()
      this.watchers.delete(key)
      this.projectDirs.delete(key)
    })
  }

  /** 测试用：手动投递一个相对路径变更，走同一套过滤与防抖（不经 fs.watch） */
  feed(projectDir: string, studioDir: string, relPath: string): void {
    const key = resolve(studioDir).toLowerCase()
    if (!this.projectDirs.has(key)) this.projectDirs.set(key, projectDir)
    this.queue(studioDir, relPath)
  }

  private queue(studioDir: string, filename: string): void {
    const rel = filename.split('\\').join('/')
    if (!WATCH_EXTS.has(extname(rel).toLowerCase())) return
    const top = rel.split('/')[0]
    if (!top || SKIP_TOP.has(top)) return
    const key = resolve(studioDir).toLowerCase()
    const set = this.pending.get(key) ?? new Set<string>()
    set.add(rel)
    this.pending.set(key, set)
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, DEBOUNCE_MS)
  }

  private flush(): void {
    for (const [key, files] of this.pending) {
      this.pending.delete(key)
      const projectDir = this.projectDirs.get(key)
      if (!projectDir) continue
      for (const rel of files) {
        const target = `studio ${rel}`
        // 与 MCP 写入去重：write_studio_file 落盘时会立刻记一条 agent 账，
        // watcher 的回调晚 ~1.2s 才到——同 target 近期已记账就不再补一条。
        const recent = this.ledger
          .readJournalAt(projectDir, { limit: 20 })
          .entries.some((e) => e.target === target && Date.now() - Date.parse(e.ts) < DEDUPE_MS)
        if (!recent) {
          try {
            this.ledger.noteAt(projectDir, target, '无', '外部修改，watcher 自动记账', 'system')
          } catch {
            // 工程刚被关/被删：丢弃这批，下次 sync 重挂
            continue
          }
        }
        // 封面源码一变就重出一张 PNG。**这一步不受上面去重影响**：MCP 写入会自己记账，
        // 但「记账了」不等于「出过图」，两条路都要走到这里。
        const name = rel.split('/').pop()?.toLowerCase() ?? ''
        if (COVER_SOURCES.has(name)) this.onCoverSource?.(projectDir)
        if (SCORE_SOURCES.has(name)) this.onScoreSource?.(projectDir)
      }
    }
  }

  closeAll(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    for (const w of this.watchers.values()) w.close()
    this.watchers.clear()
    this.projectDirs.clear()
    this.pending.clear()
  }
}
