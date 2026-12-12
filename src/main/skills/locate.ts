/**
 * motion-showreel 技能根目录的定位与围栏（P2-1；2026-11-06 起技能完全内置）。
 *
 * 与风格卡**刻意不共用**定位：
 * - 风格卡文本已内置在 `resources/lemo-styles/`，catalog / style 直接读包内根，不走环境变量；
 *   `library.ts` 的 resolvePosterRoot() 恒指向随包内置海报，不扫本机外部库；
 * - 这里解的是「可执行技能」：整体内置到包内 `resources/motion-showreel/`（electron-builder
 *   `asarUnpack: resources/**` 保证打包后是真文件），随安装包分发；设置页的技能根配置项已删除。
 *
 * 优先级：显式 override（服务/测试注入） → 环境变量 TAKEONE_SHOWREEL_DIR（开发调试逃生口） → 包内资源。
 * 缺库不静默：`showreelStatus()` 回 ready:false、点名缺哪几个 CLI、给一条可照抄的命令。
 */
import { existsSync, statSync } from 'node:fs'
import { join, resolve, sep, isAbsolute } from 'node:path'
import { SHOWREEL_AUDIO_MODES, type ShowreelAudioMode } from '../../shared/skill-protocol.ts'

export { SHOWREEL_AUDIO_MODES, type ShowreelAudioMode }

/** 判定技能根必须有的三个 CLI（§15.2 实测；少一个就不准跑出片链） */
export const SHOWREEL_CLI_FILES = [
  'scripts/scaffold.sh',
  'scripts/render.mjs',
  'scripts/inspect.mjs'
] as const
export type ShowreelCli = (typeof SHOWREEL_CLI_FILES)[number]

export const SHOWREEL_ENV_DIR = 'TAKEONE_SHOWREEL_DIR'

/**
 * 包内技能根：main/index.ts 启动时按打包形态注入（打包态指到 app.asar.unpacked，
 * 开发态指到仓库 resources/）。node:test 等没注入的场合回退到 cwd 相对路径。
 */
let bundledRoot = ''
export function setShowreelBundledRoot(dir: string): void {
  bundledRoot = dir
}

export function defaultShowreelRoot(): string {
  return bundledRoot || join(process.cwd(), 'resources', 'motion-showreel')
}

export type ShowreelRootSource = 'override' | 'env' | 'bundled'

export function resolveShowreelRoot(override?: string): string {
  const explicit = override?.trim()
  if (explicit) return explicit
  const env = process.env[SHOWREEL_ENV_DIR]?.trim()
  if (env) return env
  return defaultShowreelRoot()
}

export function showreelRootSource(override?: string): ShowreelRootSource {
  if (override?.trim()) return 'override'
  if (process.env[SHOWREEL_ENV_DIR]?.trim()) return 'env'
  return 'bundled'
}

/**
 * 长片链与采样档另需的两个 CLI（§17.1 实测：短片主链用不到它们）。
 * 与核心三个分开列，缺了只关长片，不让整条出片链报「技能根不可用」。
 */
export const SHOWREEL_LONG_CLI_FILES = ['scripts/build-long.mjs', 'scripts/audio.mjs'] as const
export type ShowreelLongCli = (typeof SHOWREEL_LONG_CLI_FILES)[number]
/**
 * 封面链另需的一个 CLI（2026-11-12）：缺了只关「生成封面」，
 * 不让整条出片链报「技能根不可用」——老技能目录照样能出片，只是封面按钮会点名缺件。
 */
export const SHOWREEL_COVER_CLI_FILES = ['scripts/cover.mjs'] as const
export type ShowreelCoverCli = (typeof SHOWREEL_COVER_CLI_FILES)[number]
export type AnyShowreelCli = ShowreelCli | ShowreelLongCli | ShowreelCoverCli

/** 单个 CLI 是否存在（白名单取路径，不接受任意文件名） */
export function cliPath(root: string, cli: AnyShowreelCli): string {
  return join(root, ...cli.split('/'))
}

export function missingClis(root: string): string[] {
  return SHOWREEL_CLI_FILES.filter((f) => {
    const p = cliPath(root, f)
    return !existsSync(p) || !statSync(p).isFile()
  })
}

/** 长片链缺件：缺哪些点名，别让用户从子进程 stderr 里猜 */
export function missingLongClis(root: string): string[] {
  return SHOWREEL_LONG_CLI_FILES.filter((f) => {
    const p = cliPath(root, f)
    return !existsSync(p) || !statSync(p).isFile()
  })
}

export function isShowreelRoot(root: string): boolean {
  return missingClis(root).length === 0
}

export interface ShowreelStatus {
  ready: boolean
  root: string
  source: ShowreelRootSource
  /** 缺的文件（相对技能根）；ready 时为空 */
  missing: string[]
  /** 可照抄的补齐命令：不编造上游仓库地址，只给两条能自己核对的动作 */
  setupCommand: string
}

export function showreelStatus(override?: string): ShowreelStatus {
  const root = resolveShowreelRoot(override)
  const missing = missingClis(root)
  return {
    ready: missing.length === 0,
    root,
    source: showreelRootSource(override),
    missing,
    setupCommand: setupCommandForShowreel(root)
  }
}

export function setupCommandForShowreel(root = defaultShowreelRoot()): string {
  return `技能已随应用内置（${root}）。若缺文件请重装应用；开发调试可用 TAKEONE_SHOWREEL_DIR 指到技能目录`
}

/**
 * 路径围栏：技能工程 dest 必须落在工程目录内（真实路径比对，挡 `..`、绝对路径越界、符号链接穿越）。
 * scaffold.sh 会 mkdir -p 并 cp 到 DEST，这一层是它唯一的安全边界。
 */
export function isWithinProject(projectDir: string, targetDir: string): boolean {
  if (!projectDir || !targetDir) return false
  const root = resolve(projectDir).replace(/[\\/]+$/, '')
  const target = resolve(targetDir).replace(/[\\/]+$/, '')
  const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
  const a = norm(root)
  const b = norm(target)
  // 等于工程根也不给：技能工程必须占自己的子目录，别把 starter 文件糊到 project.json 旁边
  return b.startsWith(a + sep) && b !== a
}

/** 技能工程目录：工程目录下的 studio/（相对路径写进 project.json） */
export const STUDIO_DIR_NAME = 'studio'

export function studioDirOf(projectDir: string): string {
  return join(projectDir, STUDIO_DIR_NAME)
}

export function studioDirRef(): string {
  return STUDIO_DIR_NAME
}

/** 尺寸与帧率围栏：build.sh 用环境变量收这两个值，值不合法会在 render.mjs 里变成一堆难懂的错误 */
export function isSafeSize(size: string): boolean {
  return /^\d{2,4}x\d{2,4}$/.test(size)
}
export function isSafeFps(fps: number): boolean {
  return Number.isInteger(fps) && fps >= 1 && fps <= 120
}
export function isSafeAudio(mode: string): mode is ShowreelAudioMode {
  return (SHOWREEL_AUDIO_MODES as readonly string[]).includes(mode)
}
/** 传给 scaffold.sh 的 dest 必须是绝对路径且无 NUL / 换行（防参数注入） */
export function isSafePathArg(p: string): boolean {
  return isAbsolute(p) && !/[\0\r\n]/.test(p) && !p.includes('..')
}

/**
 * 相对片段围栏：长片的清单 / 成片 / 缓存都以 `<studioDir>` 为基准传进来。
 * 允许 `/` 与 `\` 两种分隔符（join 在 Windows 上给反斜杠），但绝不接受绝对路径或 `..`。
 */
export function isSafeRelArg(p: string): boolean {
  return (
    p.length > 0 &&
    p.length <= 160 &&
    /^[A-Za-z0-9._\-/\\]+$/.test(p) &&
    !isAbsolute(p) &&
    !p.includes('..')
  )
}

/** 章节 id 直接当目录名用，所以比技能侧的 id 规则再收紧一档（拒反斜杠与点开头） */
export function isSafeChapterId(id: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(id)
}
