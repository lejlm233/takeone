/**
 * 进程编排（P2-3，P5-2 加长片与抽帧）：应用里**唯一**允许执行外部命令的通道（§6.1）。
 *
 * 六条硬约束：
 * 1. 命令由 `resolveCommand()` 从具名动作生成，调用方不能传任意 argv；spawn 前再过一次白名单。
 * 2. cwd 固定为技能工程目录（scaffold 固定为工程目录），环境变量只注入白名单里的规格键。
 * 3. **必注入 `SKILL`**：scaffold.sh 把技能绝对路径写死进每个工程的 build.sh，不覆盖则工程换机即废。
 * 4. 超时分级：scaffold 60s / build 20min / inspect 5min / frames 5min；
 *    **长片按空闲计时判死**（30–90 分钟量级的活儿用挂钟上限必然误杀，§17.3 裁定 2）。
 * 5. 单任务互斥；取消用 Windows `taskkill /PID /T /F` 杀整棵树（T3 实测 5s 内全灭，无半截 mp4），
 *    POSIX 用 detached 进程组 SIGKILL。detached 是取消能力的结构前提，不要事后补。
 * 6. 日志全量滚到 `<logDir>/qa/runner-<ts>.log`，进度只从 stdout 的「阶段 + 帧数（+ 章）」解析，不编全局百分比。
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  parseBuildLine,
  type BuildPhase,
  type ParsedBuildLine
} from '../../shared/skill-protocol.ts'
import { isOutputScale, type OutputScale } from '../../shared/project-schema.ts'
import { SHOWREEL_PACKS, SHOWREEL_SAMPLES_ENV, isShowreelPack } from './audio-tier.ts'
import {
  cliPath,
  isSafeAudio,
  isSafeFps,
  isSafePathArg,
  isSafeRelArg,
  isSafeSize,
  isShowreelRoot,
  isWithinProject,
  type ShowreelAudioMode
} from './locate.ts'

export interface ScaffoldAction {
  kind: 'scaffold'
  root: string
  projectDir: string
  dest: string
  audio: ShowreelAudioMode
  /** 工程锁定的逻辑画幅 / 帧率：写进 delivery.json，手跑 build.sh 不会掉回 16:9 */
  size: string
  fps: number
  logDir: string
}
export interface BuildAction {
  kind: 'build'
  root: string
  projectDir: string
  studioDir: string
  fps: number
  size: string
  /** 输出倍率：1 = 1080p，2 = 2160 短边。只改交付像素数，逻辑舞台仍取 size */
  scale?: OutputScale
  audio: ShowreelAudioMode
  determinism: boolean
  textcheck: boolean
  logDir: string
}
export interface InspectAction {
  kind: 'inspect'
  root: string
  projectDir: string
  studioDir: string
  mp4: string
  fps: number
  size: string
  audioRequired: boolean
  durationSec?: number
  logDir: string
}
/**
 * 长片（P5-2）：`node build-long.mjs <清单> --out <成片> --cache <缓存>`。
 * 三个路径都相对 `<studioDir>/long/`，由应用按 §17.2 的布局生成——调用方给不了任意绝对路径。
 */
export interface LongAction {
  kind: 'long'
  root: string
  projectDir: string
  studioDir: string
  /** 相对 studioDir：`long/chapters.json` */
  manifest: string
  /** 相对 studioDir：`long/out/final.mp4` */
  out: string
  /** 相对 studioDir：`long/.showreel-cache` */
  cache: string
  retries: number
  logDir: string
}
/**
 * 按需渲染一段（P1-F）：`node render.mjs . --start S --duration D --out preview/…`
 * 输出目录由应用定死在 `studio/preview/`，调用方给不了任意路径；不碰 out/final.mp4。
 */
export interface RenderAction {
  kind: 'render'
  root: string
  projectDir: string
  studioDir: string
  startSec: number
  durationSec: number
  fps: number
  size: string
  /** 相对 studioDir：`preview/clip-<start>-<dur>.mp4` */
  out: string
  logDir: string
}
/**
 * 风格方向帧（工作室模式 S2）：`render.mjs . --directions a,b,c --at t --out qa/styleframes/contact.png`。
 * 页面按 `?dir=<name>` 换方向；输出只许落在 `qa/styleframes/`，永远碰不到 out/final.mp4。
 */
export interface DirectionsAction {
  kind: 'directions'
  root: string
  projectDir: string
  studioDir: string
  names: string[]
  /** 一个时间对所有方向，或每个方向一个时间 */
  atSec: number[]
  fps: number
  size: string
  /** 相对 studioDir：`qa/styleframes/contact.png` */
  out: string
  logDir: string
}
/** 实拍素材进入 = 应用侧 ffmpeg 抽帧成序列（§17.3 裁定 1：技能侧无 Range，`<video>` seek 归零） */ export interface FramesAction {
  kind: 'frames'
  root: string
  projectDir: string
  studioDir: string
  /** 待抽帧的媒体绝对路径（已导入到工程 media/ 下） */
  source: string
  /** 相对 studioDir 的输出目录：`assets/<slug>` */
  dest: string
  fps: number
  maxFrames: number
  /** 抽帧后统一缩到的宽（高按比例）；不填保持源尺寸 */
  width?: number
  logDir: string
}
/**
 * 封面出图（2026-11-12）：`node cover.mjs . --size WxH --out cover/cover.png`。
 *
 * 和 render 的关键区别：**没有时间轴、不出视频、不碰 out/final.mp4**。输出只许落在
 * `studio/cover/` 下（和 preview/ 同一条闸），所以一次封面出图不可能覆盖成片。
 */
export interface CoverAction {
  kind: 'cover'
  root: string
  projectDir: string
  studioDir: string
  size: string
  /** 相对 studioDir：`cover/cover.png` */
  out: string
  logDir: string
}
/**
 * 预览自动混音：`node audio.mjs build score.mjs --out audio/music.wav`。
 * 只许读技能工程根下的 score.mjs / score.tone.js，产物只许落在 studio/audio/，
 * 所以这条受控动作不可能碰成片、也不可能拿工程外的文件当总谱。
 */
export interface AudioBuildAction {
  kind: 'audio'
  root: string
  projectDir: string
  studioDir: string
  /** 相对 studioDir：score.mjs 或 score.tone.js */
  score: string
  /** 相对 studioDir：audio/music.wav */
  out: string
  logDir: string
}
export type SkillAction =
  | ScaffoldAction
  | BuildAction
  | InspectAction
  | LongAction
  | FramesAction
  | RenderAction
  | DirectionsAction
  | CoverAction
  | AudioBuildAction
  | SamplesAction

/**
 * 采样包下载（P5-5）：`node audio.mjs samples <pack>`。
 * pack 只能是 `SHOWREEL_PACKS` 里的名字；存放目录由 `SHOWREEL_SAMPLES` 决定（主进程启动时注入到应用自有目录）。
 */
export interface SamplesAction {
  kind: 'samples'
  root: string
  projectDir: string
  pack: string
  /** 绝对路径：注入成 SHOWREEL_SAMPLES，技能侧 `SAMPLES_DIR` 就是它（不靠继承 process.env 猜） */
  samplesDir: string
  logDir: string
}

export interface ResolvedCommand {
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  timeoutMs: number
  /** >0 时启用「无输出即判卡死」：长片用挂钟上限必然误杀（§17.3 裁定 2） */
  idleMs: number
  logPath: string
  label: string
}

/** 长片实测口径（§17.1）：1080p30 静态场景 32–33 ms/帧，20 分钟片 30–90 分钟量级 → 不设挂钟上限 */
export const LONG_IDLE_MS = 5 * 60_000

/** 打包态 Electron 没有系统 node：把自身当 node 用（ELECTRON_RUN_AS_NODE=1），开发态与 node:test 用 PATH 的 node */
export function nodeBin(): string {
  return process.env.TAKEONE_NODE_BIN?.trim() || 'node'
}
export function shBin(): string {
  const fromEnv = process.env.TAKEONE_SH_BIN?.trim()
  if (fromEnv) return fromEnv
  if (process.platform === 'win32') {
    // Windows 没有系统 sh：Git for Windows 的标准安装位是唯一现实来源。start.bat 桌面链
    // 继承的 PATH 不含 usr\bin，spawn 'sh' 直接 ENOENT（2026-11-07 scaffold 实测）。
    const roots = [
      join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'sh.exe'),
      join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'bin', 'sh.exe')
    ]
    for (const p of roots) if (existsSync(p)) return p
  }
  return 'sh'
}
/** Electron 打包态把自身当 node 跑 .mjs（process.execPath 指向 app.exe，不是 node.exe） */
export function nodeEnv(): Record<string, string> {
  const useSelf = Boolean(process.versions.electron) && !process.env.TAKEONE_NODE_BIN
  return useSelf ? { ELECTRON_RUN_AS_NODE: '1' } : {}
}
export function selfNodeCommand(): string {
  return Boolean(process.versions.electron) && !process.env.TAKEONE_NODE_BIN
    ? process.execPath
    : nodeBin()
}

const TIMEOUTS: Record<SkillAction['kind'], number> = {
  scaffold: 60_000,
  build: 20 * 60_000,
  inspect: 5 * 60_000,
  /** 封面只是一张静态图：开页 + 等字体 + 截图，正常 10s 内；给 90s 是给慢机器留余量 */
  cover: 90_000,
  /** 自动混音：读入 VO 与合成器渲染 30s 音频，正常几秒；3 分钟足够慢机器 */
  audio: 3 * 60_000,
  /** 长片不设挂钟上限（30–90 分钟量级），改由 idleMs 判卡死 */
  long: 0,
  frames: 5 * 60_000,
  /** 一段 ≤15 秒的小样：1080p30 静态场景约 33ms/帧，加上浏览器冷启动，5 分钟够 */
  render: 5 * 60_000,
  /** 三张方向帧：只开三次页 + 截三张，正常 20s 内 */
  directions: 5 * 60_000,
  /** 一个包 30 个 mp3 / 约 2MB（§17.1 T2 实测），5 分钟够且不至于挂着不放 */
  samples: 5 * 60_000
}

/** 无输出判死：只有长片需要（其它动作本来就有远小于它的挂钟上限） */
const IDLE_TIMEOUTS: Partial<Record<SkillAction['kind'], number>> = { long: LONG_IDLE_MS }

/** 采样包下载与抽帧用的外部命令（除 ffmpeg 外全部走 node/sh 白名单） */
export function ffmpegBin(): string {
  return process.env.TAKEONE_FFMPEG_BIN?.trim() || 'ffmpeg'
}

/** 参数里出现 shell 元字符即拒：白名单命令也不该把用户输入拼成第二条命令 */
export function isSafeArg(arg: string): boolean {
  return !/[\0\r\n;&|`$<>(){}]/.test(arg) && !arg.includes('..')
}

/** 技能侧允许的这些 CLI 才能被 node 执行；旧规则放过「任意 .mjs」，那等于没有白名单 */
export const ALLOWED_SKILL_CLIS = [
  'render',
  'cover',
  'inspect',
  'check-env',
  'build-long',
  'audio',
  'narration'
] as const

/**
 * 白名单：只有这几种形态可以 spawn。返回 true 只说明形状合法，业务围栏（root / dest / cwd）在 resolveCommand 里。
 * 它是 spawn 前的二次校验——即使将来有人绕过 resolveCommand 也拦得住。
 */
export function isWhitelistedInvocation(command: string, args: string[]): boolean {
  if (!args.length || !args.every(isSafeArg)) return false
  const first = args[0]
  const isSh = command === shBin() || command.endsWith('sh.exe') || command.endsWith('/sh')
  const isNode =
    command === nodeBin() ||
    command === process.execPath ||
    command.endsWith('node.exe') ||
    command.endsWith('/node')
  if (isSh) return first === 'build.sh' || /[/\\]scaffold\.sh$/.test(first)
  if (isNode) return new RegExp(`[/\\\\](${ALLOWED_SKILL_CLIS.join('|')})\\.mjs$`).test(first)
  if (command === ffmpegBin()) return args[0] === '-v' && args[1] === 'error' && args[2] === '-y'
  return false
}

/** 具名动作 → 受控 argv/env/cwd。纯函数：围栏全部在这里，单测不真起进程就能验参数 */
export function resolveCommand(action: SkillAction, now = Date.now()): ResolvedCommand {
  if (!isShowreelRoot(action.root))
    throw new Error(`技能根目录不是可用的 motion-showreel：${action.root}`)
  if (!isSafePathArg(action.projectDir) || !isSafePathArg(action.logDir))
    throw new Error('工程目录或日志目录不是安全的绝对路径')
  const logPath = join(action.logDir, 'qa', `runner-${now}.log`)
  const baseEnv: Record<string, string> = {
    ...nodeEnv(),
    // 覆盖 scaffold.sh 写死进每个工程 build.sh 的技能路径（§15.2 的换机坑）
    SKILL: action.root
  }

  let command: string
  let args: string[]
  let cwd: string
  let env: Record<string, string>
  let label: string

  switch (action.kind) {
    case 'scaffold': {
      if (!isSafeAudio(action.audio)) throw new Error(`--audio 不合法：${action.audio}`)
      if (!isSafeFps(action.fps) || !isSafeSize(action.size))
        throw new Error(`FPS/SIZE 不合法：${action.fps} / ${action.size}`)
      if (!isWithinProject(action.projectDir, action.dest))
        throw new Error(`技能工程目录必须落在工程目录内：${action.dest}`)
      if (!isSafePathArg(action.dest)) throw new Error('技能工程目录不是安全的绝对路径')
      command = shBin()
      args = [
        cliPath(action.root, 'scripts/scaffold.sh'),
        action.dest,
        '--audio',
        action.audio,
        '--size',
        action.size,
        '--fps',
        String(action.fps)
      ]
      cwd = action.projectDir
      env = baseEnv
      label = `sh scaffold.sh ${action.dest} --audio ${action.audio} --size ${action.size} --fps ${action.fps}`
      break
    }
    case 'build': {
      const scale = action.scale ?? 1
      if (!isSafeFps(action.fps) || !isSafeSize(action.size))
        throw new Error(`FPS/SIZE 不合法：${action.fps} / ${action.size}`)
      if (!isOutputScale(scale)) throw new Error(`SCALE 不合法：${scale}（只能是 1 或 2）`)
      if (!isSafeAudio(action.audio)) throw new Error(`AUDIO 不合法：${action.audio}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      command = shBin()
      args = ['build.sh']
      cwd = action.studioDir
      env = {
        ...baseEnv,
        FPS: String(action.fps),
        SIZE: action.size,
        // 技能脚本是全局唯一的（每工程 build.sh 只是引用 $SKILL/scripts/），倍率走 env
        // 就能让已存在的旧工程也直接出 4K，不必重 scaffold 覆盖画面源码。
        TAKEONE_SCALE: String(scale),
        AUDIO: action.audio,
        DETERMINISM: action.determinism ? '1' : '0',
        TEXTCHECK: action.textcheck ? '1' : '0'
      }
      label = `sh build.sh (FPS=${action.fps} SIZE=${action.size} SCALE=${scale} AUDIO=${action.audio})`
      break
    }
    case 'inspect': {
      if (!isSafeFps(action.fps) || !isSafeSize(action.size))
        throw new Error(`FPS/SIZE 不合法：${action.fps} / ${action.size}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      command = selfNodeCommand()
      args = [
        cliPath(action.root, 'scripts/inspect.mjs'),
        'qa',
        action.mp4,
        '--out',
        'qa/final',
        '--expect-size',
        action.size,
        '--expect-fps',
        String(action.fps),
        '--audio',
        action.audioRequired ? 'required' : 'none'
      ]
      if (action.durationSec && Number.isFinite(action.durationSec) && action.durationSec > 0)
        args.push('--expect-duration', String(action.durationSec))
      cwd = action.studioDir
      env = baseEnv
      label = `node inspect.mjs qa ${action.mp4}`
      break
    }
    case 'long': {
      if (
        !isSafeRelArg(action.manifest) ||
        !isSafeRelArg(action.out) ||
        !isSafeRelArg(action.cache)
      )
        throw new Error(
          `长片路径必须是不含 .. 的相对路径：${action.manifest} / ${action.out} / ${action.cache}`
        )
      if (!Number.isInteger(action.retries) || action.retries < 0 || action.retries > 5)
        throw new Error(`--retries 只能是 0–5 的整数：${action.retries}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      const manifest = join(action.studioDir, action.manifest)
      const out = join(action.studioDir, action.out)
      const cache = join(action.studioDir, action.cache)
      // 缓存必须与清单目录、各章工程分开（技能侧同一条闸，提前拦下来错误更清楚）
      if (cache === dirname(manifest) || cache.startsWith(manifest + sep))
        throw new Error('缓存目录不能装在清单文件里')
      command = selfNodeCommand()
      args = [
        cliPath(action.root, 'scripts/build-long.mjs'),
        manifest,
        '--out',
        out,
        '--cache',
        cache,
        '--retries',
        String(action.retries)
      ]
      cwd = action.studioDir
      env = baseEnv
      label = `node build-long.mjs ${action.manifest}（缓存 ${action.cache}）`
      break
    }
    case 'render': {
      if (!isSafeFps(action.fps) || !isSafeSize(action.size))
        throw new Error(`FPS/SIZE 不合法：${action.fps} / ${action.size}`)
      if (!isSafeRelArg(action.out))
        throw new Error(`小样输出必须是不含 .. 的相对路径：${action.out}`)
      if (!Number.isFinite(action.startSec) || action.startSec < 0 || action.startSec > 3600)
        throw new Error(`--start 只能是 0–3600 秒：${action.startSec}`)
      if (
        !Number.isFinite(action.durationSec) ||
        action.durationSec < 0.5 ||
        action.durationSec > 15
      )
        throw new Error(`--duration 只能是 0.5–15 秒：${action.durationSec}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      const outAbs = join(action.studioDir, action.out)
      // 小样只能落在 preview/ 下：这条闸保证它永远碰不到 out/final.mp4
      if (!isWithinProject(join(action.studioDir, 'preview'), outAbs))
        throw new Error(`小样只能写 studio/preview/ 下：${action.out}`)
      command = selfNodeCommand()
      args = [
        cliPath(action.root, 'scripts/render.mjs'),
        '.',
        '--start',
        String(action.startSec),
        '--duration',
        String(action.durationSec),
        '--fps',
        String(action.fps),
        '--size',
        action.size,
        '--out',
        action.out
      ]
      cwd = action.studioDir
      env = baseEnv
      label = `node render.mjs --start ${action.startSec} --duration ${action.durationSec}`
      break
    }
    case 'directions': {
      if (!isSafeFps(action.fps) || !isSafeSize(action.size))
        throw new Error(`FPS/SIZE 不合法：${action.fps} / ${action.size}`)
      if (!isSafeRelArg(action.out))
        throw new Error(`方向帧输出必须是不含 .. 的相对路径：${action.out}`)
      if (action.names.length < 1 || action.names.length > 6)
        throw new Error(`--directions 一次给 1–6 个方向名：${action.names.join(',')}`)
      if (!action.names.every((n) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(n)))
        throw new Error(`方向名只能是字母数字与 - _（最长 24）：${action.names.join(',')}`)
      if (action.atSec.length !== 1 && action.atSec.length !== action.names.length)
        throw new Error(`--at 要么一个时间管所有方向，要么每个方向一个：${action.atSec.join(',')}`)
      if (
        action.atSec.some((t) => !Number.isFinite(t) || t < 0 || t > 3600)
      )
        throw new Error(`--at 只能是 0–3600 秒：${action.atSec.join(',')}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      const outAbs = join(action.studioDir, action.out)
      if (!isWithinProject(join(action.studioDir, 'qa', 'styleframes'), outAbs))
        throw new Error(`方向帧只能写 studio/qa/styleframes/ 下：${action.out}`)
      command = selfNodeCommand()
      args = [
        cliPath(action.root, 'scripts/render.mjs'),
        '.',
        '--directions',
        action.names.join(','),
        '--at',
        action.atSec.join(','),
        '--fps',
        String(action.fps),
        '--size',
        action.size,
        '--out',
        action.out
      ]
      cwd = action.studioDir
      env = baseEnv
      label = `node render.mjs --directions ${action.names.join(',')} --at ${action.atSec.join(',')}`
      break
    }
    case 'cover': {
      if (!isSafeSize(action.size)) throw new Error(`SIZE 不合法：${action.size}`)
      if (!isSafeRelArg(action.out))
        throw new Error(`封面输出必须是不含 .. 的相对路径：${action.out}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      const outAbs = join(action.studioDir, action.out)
      // 封面只能落在 cover/ 下：这条闸保证它永远碰不到 out/final.mp4 与小样目录
      if (!isWithinProject(join(action.studioDir, 'cover'), outAbs))
        throw new Error(`封面只能写 studio/cover/ 下：${action.out}`)
      command = selfNodeCommand()
      args = [
        cliPath(action.root, 'scripts/cover.mjs'),
        '.',
        '--size',
        action.size,
        '--out',
        action.out,
        '--page',
        'cover.html'
      ]
      cwd = action.studioDir
      env = baseEnv
      label = `node cover.mjs --size ${action.size} --out ${action.out}`
      break
    }
    case 'audio': {
      if (!isSafeRelArg(action.score) || !['score.mjs', 'score.tone.js'].includes(action.score))
        throw new Error(`总谱只能是 skill 工程根下的 score.mjs / score.tone.js：${action.score}`)
      if (!isSafeRelArg(action.out) || !/^audio\/[\w.-]+\.wav$/i.test(action.out))
        throw new Error(`混音产物只能落在 studio/audio/ 下的 .wav：${action.out}`)
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      const outAbs = join(action.studioDir, action.out)
      if (!isWithinProject(join(action.studioDir, 'audio'), outAbs))
        throw new Error(`混音只能写 studio/audio/ 下：${action.out}`)
      command = selfNodeCommand()
      args = [
        cliPath(action.root, 'scripts/audio.mjs'),
        'build',
        action.score,
        '--out',
        action.out
      ]
      cwd = action.studioDir
      env = baseEnv
      label = `node audio.mjs build ${action.score} --out ${action.out}`
      break
    }
    case 'frames': {
      if (!isSafeFps(action.fps)) throw new Error(`抽帧帧率不合法：${action.fps}`)
      if (!Number.isInteger(action.maxFrames) || action.maxFrames < 1 || action.maxFrames > 5000)
        throw new Error(`帧数上限只能是 1–5000：${action.maxFrames}`)
      if (!isSafeRelArg(action.dest)) throw new Error(`素材目录不是安全的相对路径：${action.dest}`)
      if (!isSafePathArg(action.source)) throw new Error('待抽帧的素材不是安全的绝对路径')
      if (!isWithinProject(action.projectDir, action.studioDir))
        throw new Error('技能工程目录不在当前工程内')
      const destDir = join(action.studioDir, action.dest)
      if (!isWithinProject(action.projectDir, destDir))
        throw new Error('素材目录必须落在工程目录内')
      const vf = [`fps=${action.fps}`]
      if (action.width) {
        if (!Number.isInteger(action.width) || action.width < 16 || action.width > 4096)
          throw new Error(`抽帧宽度只能是 16–4096：${action.width}`)
        // -2 让 ffmpeg 按源比例取偶数高，避免奇数尺寸在 yuv420p 下报错
        vf.push(`scale=${action.width}:-2`)
      }
      command = ffmpegBin()
      args = [
        '-v',
        'error',
        '-y',
        '-i',
        action.source,
        '-vf',
        vf.join(','),
        '-start_number',
        '0',
        '-frames:v',
        String(action.maxFrames),
        '-q:v',
        '3',
        join(destDir, 'f%04d.jpg')
      ]
      cwd = action.studioDir
      env = nodeEnv()
      label = `ffmpeg 抽帧 → ${action.dest}（${action.fps}fps，最多 ${action.maxFrames} 帧）`
      break
    }
    case 'samples': {
      if (!isShowreelPack(action.pack))
        throw new Error(`采样包只能是 ${SHOWREEL_PACKS.join('/')}：${action.pack}`)
      if (!isSafePathArg(action.samplesDir))
        throw new Error(`采样目录不是安全的绝对路径：${action.samplesDir}`)
      command = selfNodeCommand()
      args = [cliPath(action.root, 'scripts/audio.mjs'), 'samples', action.pack]
      cwd = action.projectDir
      env = { ...baseEnv, [SHOWREEL_SAMPLES_ENV]: action.samplesDir }
      label = `node audio.mjs samples ${action.pack} → ${action.samplesDir}`
      break
    }
  }

  if (!isWhitelistedInvocation(command, args))
    throw new Error(`命令不在进程白名单内：${command} ${args.join(' ')}`)
  return {
    command,
    args,
    cwd,
    env,
    timeoutMs: TIMEOUTS[action.kind],
    idleMs: IDLE_TIMEOUTS[action.kind] ?? 0,
    logPath,
    label
  }
}

export interface RunOutcome {
  exitCode: number | null
  cancelled: boolean
  timedOut: boolean
  reason: string | null
  logText: string
  logPath: string
  durationMs: number
  framesDone: number | null
  framesTotal: number | null
  phase: BuildPhase
  /** 长片：最后一条 `chapter <id>:` 行带来的章与它是第几章（按出现顺序数） */
  chapterId: string | null
  chapterIndex: number | null
}

export interface RunnerCallbacks {
  onStart?: (cmd: ResolvedCommand) => void
  onLine?: (line: string, parsed: ParsedBuildLine) => void
  onFinish: (outcome: RunOutcome) => void
}

export type SpawnFn = (
  command: string,
  args: string[],
  options: Record<string, unknown>
) => ChildProcess

const defaultSpawn: SpawnFn = (command, args, options) => spawn(command, args, options as never)

/** 取消 = 杀整棵树。T3 实测：sh → node → msedge/ffmpeg 全灭，不留半个 out/final.mp4 */
export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // 进程已退出：close 事件会照常收尾
    }
  }
}

export class SkillRunner {
  private child: ChildProcess | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private idleMs = 0
  private cancelFlag = false
  private timedOutFlag = false
  private reason: string | null = null
  private startedAt = 0
  private framesDone: number | null = null
  private framesTotal: number | null = null
  private chapterId: string | null = null
  private readonly chapterOrder: string[] = []
  private lines: string[] = []
  private logPath = ''
  private callbacks: RunnerCallbacks | null = null

  constructor(private readonly spawnImpl: SpawnFn = defaultSpawn) {}

  isRunning(): boolean {
    return this.child !== null
  }

  start(cmd: ResolvedCommand, callbacks: RunnerCallbacks): void {
    if (this.child) throw new Error('已有出片任务在进行中')
    this.cancelFlag = false
    this.timedOutFlag = false
    this.reason = null
    this.startedAt = Date.now()
    this.framesDone = null
    this.framesTotal = null
    this.chapterId = null
    this.chapterOrder.length = 0
    this.lines = []
    this.logPath = cmd.logPath
    this.callbacks = callbacks
    mkdirSync(dirname(cmd.logPath), { recursive: true })
    writeFileSync(cmd.logPath, `# ${cmd.label}\n# cwd ${cmd.cwd}\n`, 'utf8')

    const child = this.spawnImpl(cmd.command, cmd.args, {
      cwd: cmd.cwd,
      env: { ...process.env, ...cmd.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      // detached 是 process-group / taskkill /T 能收净孙进程的前提（T3 的实测口径）
      detached: true,
      windowsHide: true
    })
    this.child = child
    callbacks.onStart?.(cmd)

    let stdoutBuf = ''
    let stderrBuf = ''
    const consume = (chunk: Buffer, isErr: boolean): void => {
      const buf = (isErr ? stderrBuf : stdoutBuf) + chunk.toString('utf8')
      const parts = buf.split(/\r?\n/)
      if (isErr) stderrBuf = parts.pop() ?? ''
      else stdoutBuf = parts.pop() ?? ''
      for (const line of parts) this.pushLine(line)
    }
    child.stdout?.on('data', (c: Buffer) => consume(c, false))
    child.stderr?.on('data', (c: Buffer) => consume(c, true))
    child.on('error', (e: Error) => this.pushLine(`[spawn] ${e.message}`))
    child.on('close', (code: number | null) => {
      if (stdoutBuf.trim()) this.pushLine(stdoutBuf)
      if (stderrBuf.trim()) this.pushLine(stderrBuf)
      this.finish(code)
    })

    if (cmd.timeoutMs > 0) {
      this.timer = setTimeout(() => {
        this.timedOutFlag = true
        this.cancel(`超过 ${Math.round(cmd.timeoutMs / 1000)} 秒上限`)
      }, cmd.timeoutMs)
    }
    // 长片没有挂钟上限，但「渲染进程挂着不动」必须有人收尸：按行到点，有输出就续命
    this.idleMs = cmd.idleMs
    this.armIdle()
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (this.idleMs <= 0 || !this.child) return
    this.idleTimer = setTimeout(() => {
      this.timedOutFlag = true
      this.cancel(`${Math.round(this.idleMs / 1000)} 秒没有任何输出，判为卡死`)
    }, this.idleMs)
  }

  private pushLine(line: string): void {
    const text = line.replace(/\s+$/, '')
    if (!text) return
    this.lines.push(text)
    appendFileSync(this.logPath, text + '\n', 'utf8')
    const parsed = parseBuildLine(text)
    if (parsed.framesDone !== null) this.framesDone = parsed.framesDone
    if (parsed.framesTotal !== null) this.framesTotal = parsed.framesTotal
    if (parsed.chapterId && !this.chapterOrder.includes(parsed.chapterId)) {
      this.chapterOrder.push(parsed.chapterId)
      this.chapterId = parsed.chapterId
    }
    this.armIdle()
    this.callbacks?.onLine?.(text, parsed)
  }

  cancel(reason = '用户取消'): boolean {
    if (!this.child) return false
    this.cancelFlag = true
    this.reason = reason
    const pid = this.child.pid
    if (pid) killTree(pid)
    return true
  }

  private finish(exitCode: number | null): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.child = null
    const cb = this.callbacks
    this.callbacks = null
    const outcome: RunOutcome = {
      exitCode,
      cancelled: this.cancelFlag,
      timedOut: this.timedOutFlag,
      reason: this.reason,
      logText: this.lines.join('\n'),
      logPath: this.logPath,
      durationMs: Date.now() - this.startedAt,
      framesDone: this.framesDone,
      framesTotal: this.framesTotal,
      chapterId: this.chapterId,
      chapterIndex: this.chapterOrder.length ? this.chapterOrder.length : null,
      phase: this.cancelFlag ? 'cancelled' : this.timedOutFlag || exitCode !== 0 ? 'failed' : 'done'
    }
    cb?.onFinish(outcome)
  }

  /** 应用退出时兜底：还活着的进程树必须跟着关（工作区服务同口径） */
  dispose(): void {
    if (this.child) this.cancel('应用退出')
  }
}
