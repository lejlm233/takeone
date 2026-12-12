/**
 * 焦点槽（主进程内存，2026-11-12）。
 *
 * 一份进程内状态，服务两个消费者：内部 AI 起 run 时读它拼系统提示，外部 AI 经 MCP
 * get_focus / see_current_frame 读它。不落盘、不进 project.json、不写 journal：播放头是
 * 高频 UI 状态，写盘必脏；应用一关它自然消失，这恰好是我们要的过期语义。
 *
 * 语义解析（秒 -> 镜头 / 旁白 / 音效 / 节拍 / BGM）在这里一次性做完：渲染进程只上报
 * 「停在第几秒」，避免 UI 和 AI 各算一套时间轴口径。解析复用 shared/studio-outline.ts
 * 的静态文本解析，绝不 import / eval 画面源码（P0 红线）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { focusInputSchema, focusSchema, type FocusSnapshot } from '../../shared/focus.ts'
import { projectDirKey } from '../../shared/settings-schema.ts'
import { parseTimelineSource } from '../../shared/studio-outline.ts'

/** 工程目录同口径比较：`\` 与 `/`、Windows 大小写都指同一个工程（与登记表、删除共用一键） */
function sameDir(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return projectDirKey(a) === projectDirKey(b)
}

/** 超过半小时没动过就当失效：用户可能已经离开工作室页，或换了个话题 */
export const FOCUS_MAX_AGE_MS = 30 * 60_000
/** 一张 512 宽 JPEG 通常 40-120KB；给足余量又挡住异常大的 dataURL 把内存撑爆 */
const MAX_FRAME_BYTES = 2 * 1024 * 1024

interface Slot {
  focus: FocusSnapshot
  frame: Buffer | null
}

let slot: Slot | null = null
let seq = 0
let lastDir: string | null = null

interface Semantics {
  shot: FocusSnapshot['shot']
  narration: FocusSnapshot['narration']
  cues: string[]
  beat: FocusSnapshot['beat']
  bgm: string[]
}

const EMPTY_SEMANTICS: Semantics = {
  shot: null,
  narration: null,
  cues: [],
  beat: null,
  bgm: []
}

/** 从 timeline.js / score.mjs 的文本静态解析出这一秒落在什么上面；读不到就如实给空 */
function semanticsAt(sec: number, studioDir: string | null): Semantics {
  if (!studioDir) return EMPTY_SEMANTICS
  const file = join(studioDir, 'timeline.js')
  if (!existsSync(file)) return EMPTY_SEMANTICS
  try {
    const scoreFile = join(studioDir, 'score.mjs')
    const scoreText = existsSync(scoreFile) ? readFileSync(scoreFile, 'utf8') : ''
    const o = parseTimelineSource(readFileSync(file, 'utf8'), scoreText)
    const shot = o.shots.find((s) => sec >= s.t0 && sec < s.t1)
    const narration = o.narration.find((n) => sec >= n.start && sec < n.end)
    const beat = o.beat && o.beat.beatSec > 0 ? o.beat : null
    return {
      shot: shot ? { id: shot.id, t0: shot.t0, t1: shot.t1, label: shot.label } : null,
      narration: narration
        ? {
            text: narration.text,
            audio: narration.audio ?? null,
            start: narration.start,
            end: narration.end
          }
        : null,
      // 音效提示点是瞬间值，容差 0.35s 内都算「附近」，卡点判断才有用
      cues: o.cues.filter((c) => Math.abs(c.t - sec) <= 0.35).map((c) => c.sfx),
      beat: beat
        ? {
            bpm: beat.bpm,
            beatSec: beat.beatSec,
            barSec: beat.barSec,
            index: Math.floor(sec / beat.beatSec),
            offsetSec: sec % beat.beatSec
          }
        : null,
      bgm: o.bgmTracks
        .filter((b) => sec >= b.start && sec < b.end)
        .map((b) => (b.label || b.id) as string)
    }
  } catch {
    // 画面源码正在被 AI 改写、读到半截是常态：这一轮只给位置，别让焦点上报把预览拖崩
    return EMPTY_SEMANTICS
  }
}

function decodeFrame(dataUrl: string | null): Buffer | null {
  if (!dataUrl) return null
  // 只收 JPEG：GET /studio/focus/frame 固定按 image/jpeg 回，别让 PNG 字节挂着错的 MIME 出去
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  if (!m) return null
  const buf = Buffer.from(m[1], 'base64')
  return buf.length > 0 && buf.length <= MAX_FRAME_BYTES ? buf : null
}

/**
 * 渲染进程每停下一次就上报一条。dir 由服务端按当前工程判定，不收客户端自报，
 * 避免外部调用伪造别的工程路径把焦点塞进当前会话。
 */
export function setFocus(
  raw: unknown,
  dir: string | null,
  studioDir: string | null
): FocusSnapshot {
  const input = focusInputSchema.parse(raw)
  if (!dir) throw new Error('还没有打开工程，焦点没有归属')
  /**
   * 封面态**不做时间轴解析**：封面没有时间轴，硬解出一堆「命中镜头 / 距下一拍」只会误导模型。
   * 标记只在封面态有意义，片子态一律清空（用户切回片子后旧标记不该跟着走）。
   */
  const onCover = input.surface === 'cover'
  const sem = onCover ? EMPTY_SEMANTICS : semanticsAt(input.sec, studioDir)
  const prevFrame = slot && sameDir(slot.focus.dir, dir) ? slot.frame : null
  const frame = decodeFrame(input.frame) ?? prevFrame
  if (!sameDir(lastDir, dir)) seq = 0
  lastDir = dir
  seq += 1
  const focus = focusSchema.parse({
    dir,
    revision: seq,
    capturedAt: Date.now(),
    sec: onCover ? 0 : input.sec,
    playing: input.playing,
    // 上报的都是「停下来」的时刻：暂停、拖进度条落点、改选中、刚进工程
    pinned: true,
    source: input.source,
    surface: input.surface,
    marks: onCover ? input.marks : [],
    ...sem,
    selected: onCover ? null : input.selected,
    hasFrame: Boolean(frame)
  })
  slot = { focus, frame }
  return focus
}

/** dir 不符、超时、用户关掉自动跟随、或还没停过任何一帧，一律返回 null（不许模型猜） */
export function getFocus(dir: string | null): FocusSnapshot | null {
  if (!dir || !slot) return null
  if (!sameDir(slot.focus.dir, dir)) return null
  if (Date.now() - slot.focus.capturedAt > FOCUS_MAX_AGE_MS) return null
  return slot.focus
}

export function getFocusFrame(dir: string | null): Buffer | null {
  if (!getFocus(dir)) return null
  return slot?.frame ?? null
}

export function clearFocus(): void {
  slot = null
}

/** 测试与路由用：只看当前槽属于哪个工程，不触发任何解析 */
export function focusDir(): string | null {
  return slot?.focus.dir ?? null
}
