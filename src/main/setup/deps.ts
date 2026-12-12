/**
 * M1 依赖注册表与探针（主进程侧，纯文件系统查找，不起子进程）。
 * 探针口径与 node/ffmpeg-post.ts 的路径注入口径一致：
 * 先看 <userData>/runtime/bin（自愈产物），再看系统 PATH。
 *
 * 渲染浏览器是另一类：Playwright 库随包分发（技能根 scripts/node_modules），
 * 浏览器二进制却只落在用户目录缓存，绝不随安装包走。所以这一项要查两段：
 * 库是否随包带齐，以及缓存 / PLAYWRIGHT_BROWSERS_PATH / 系统 Chrome-Edge-Chromium 里
 * 是否至少有一个能用的浏览器。三平台各自的默认缓存路径与可执行文件位置都在这里。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveShowreelRoot } from '../skills/locate.ts'
import { foldSetupStatus } from '../../shared/setup-logic.ts'
import type { DepTier, SetupDep, SetupStatus } from '../../shared/setup-protocol.ts'

export interface DepDef {
  id: string
  label: string
  tier: DepTier
  /** 全部命中才算 present；一次下载装齐。browser 类不用这项，留空数组 */
  binaries: string[]
  /** 'browser' = 渲染浏览器（库 + 浏览器两段探测）；缺省走 binaries 文件查找 */
  kind?: 'browser'
  downgradeNote?: string
}

/**
 * 首启要自愈的依赖清单（纯数据）。ffmpeg 是必装；渲染浏览器是可选下载项，
 * 缺了只降级出片能力、不锁首启闸门。加运行时只补一条，UI 与闸门自动适配。
 */
export const DEP_REGISTRY: DepDef[] = [
  {
    id: 'ffmpeg',
    label: 'FFmpeg 媒体工具链（ffmpeg / ffprobe）',
    tier: 'required',
    binaries: ['ffmpeg', 'ffprobe']
  },
  {
    id: 'chromium',
    // 下的是 Chrome for Testing，不是 Playwright 那版开源 Chromium：只有前者带
    // H.264 / H.265 解码器。文案直说，免得用户以为「已经有 Chromium 了还下什么」。
    label: '渲染浏览器（Chrome for Testing，含 H.264 / H.265 解码）',
    tier: 'optional',
    kind: 'browser',
    binaries: [],
    downgradeNote: '缺它无法逐帧出片'
  }
]

export function exeName(bin: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${bin}.exe` : bin
}

export function runtimeBinDir(userDataDir: string): string {
  return join(userDataDir, 'runtime', 'bin')
}

export interface ProbeCtx {
  userDataDir: string
  pathEnv: string
  platform?: NodeJS.Platform
  /** 以下四项供测试注入，不传就按真实环境取 */
  showreelRoot?: string
  browsersDir?: string
  homeDir?: string
  env?: NodeJS.ProcessEnv
}

/**
 * Playwright 的浏览器缓存根。用户显式设过 PLAYWRIGHT_BROWSERS_PATH 就先认它，
 * 否则按平台默认；'0' 表示 Playwright 装进包内 node_modules，那种形态不在这里探测。
 */
export function browserCacheDir(ctx: ProbeCtx): string {
  const platform = ctx.platform ?? process.platform
  const env = ctx.env ?? process.env
  const override = env.PLAYWRIGHT_BROWSERS_PATH?.trim()
  if (override && override !== '0') return override
  const home = ctx.homeDir ?? homedir()
  if (platform === 'win32')
    return join(env.LOCALAPPDATA?.trim() || join(home, 'AppData', 'Local'), 'ms-playwright')
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright')
  return join(env.XDG_CACHE_HOME?.trim() || join(home, '.cache'), 'ms-playwright')
}

/** 随包 Playwright 的 CLI 入口：安装浏览器就是用它，不用 npx（打包态没有 npm） */
export function playwrightCliPath(root: string): string | null {
  for (const name of ['playwright', 'playwright-core']) {
    const p = join(root, 'scripts', 'node_modules', name, 'cli.js')
    try {
      if (existsSync(p) && statSync(p).isFile()) return p
    } catch {
      // 单个包读坏不影响试下一个
    }
  }
  return null
}

/**
 * 随包 Playwright 要求的 chromium 版本：browsers.json 是唯一真源。
 * 用户机器可能留着别的版本缓存，旧版本不算「已下载」（launch 会去找自己那版）。
 * 读不到时返回空数组，退回宽松的「任意 chromium 目录」判定。
 */
export function chromiumRevisions(root: string): string[] {
  for (const pkg of ['playwright-core', 'playwright']) {
    const p = join(root, 'scripts', 'node_modules', pkg, 'browsers.json')
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8')) as {
        browsers?: Array<{ name?: string; revision?: string }>
      }
      const revs = (raw.browsers ?? [])
        .filter((b) => b.name === 'chromium' || b.name === 'chromium-headless-shell')
        .map((b) => b.revision?.trim())
        .filter((r): r is string => Boolean(r))
      if (revs.length) return [...new Set(revs)]
    } catch {
      // 读不到就退回宽松匹配，不让一个坏文件把整条探测打空
    }
  }
  return []
}

/** 缓存里要有装完整的 chromium / headless shell；有期望版本时只认那一版 */
function cachedChromium(dir: string, revisions: string[]): boolean {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return false
  }
  const wanted = revisions.length
    ? entries.filter((n) =>
        revisions.some((r) => n === `chromium-${r}` || n === `chromium_headless_shell-${r}`)
      )
    : entries.filter((n) => n.startsWith('chromium'))
  return wanted.some((name) => {
    const sub = join(dir, name)
    if (existsSync(join(sub, 'INSTALLATION_COMPLETE'))) return true
    try {
      return readdirSync(sub).length > 0
    } catch {
      return false
    }
  })
}

const LINUX_BROWSER_BINS = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'microsoft-edge'
]

/**
 * Chrome for Testing 的落点：`<userData>/runtime/chrome/<version>/`。
 *
 * 为什么单独下这个而不是只用 Playwright 的 Chromium：Playwright 分发的 Chromium 是
 * 开源构建，编译时关掉了 proprietary_codecs，H.264 / H.265 一律解不了
 * （`<video>` 直接 DEMUXER_ERROR_NO_SUPPORTED_STREAMS，drawImage 永远拿到黑帧）。
 * 而这个工具的开场素材大量是相机直出的 H.264 mp4，渲染期必须能解。
 * 没有任何开源的 Chromium 构建带这两个解码器（专利池问题），所以只能取 Google 官方
 * 分发的 Chrome for Testing：它是 Chrome 的正式二进制，编解码器齐全，zip 解压即用，
 * 不写注册表、不要管理员权限、不污染系统安装。
 */
export function chromeForTestingRoot(userDataDir: string): string {
  return join(userDataDir, 'runtime', 'chrome')
}

/** 各平台 zip 解出来之后，可执行文件在版本目录里的相对位置 */
function cftExeCandidates(platform: NodeJS.Platform): string[] {
  if (platform === 'win32') return ['chrome-win64/chrome.exe', 'chrome-win32/chrome.exe']
  if (platform === 'darwin')
    return [
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    ]
  return ['chrome-linux64/chrome']
}

/**
 * 已装好的 Chrome for Testing 可执行文件。缓存里可能留着多个版本，
 * 取目录名排序最后的一个（版本号是点分十进制，字符串序对同位数字恰好有效），
 * 只认真正存在可执行文件的目录，解压中断留下的半截目录自然被跳过。
 */
export function findChromeForTesting(
  userDataDir: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  const root = chromeForTestingRoot(userDataDir)
  let versions: string[]
  try {
    versions = readdirSync(root).sort()
  } catch {
    return null
  }
  for (const version of versions.reverse()) {
    for (const rel of cftExeCandidates(platform)) {
      const exe = join(root, version, rel)
      try {
        if (statSync(exe).isFile()) return exe
      } catch {
        // 这一档没有就试下一档
      }
    }
  }
  return null
}

/** 系统已装浏览器：Playwright launch() 的 channel chrome / msedge 就靠这些路径兜底 */
export function systemBrowserPath(ctx: ProbeCtx): string | null {
  const platform = ctx.platform ?? process.platform
  const env = ctx.env ?? process.env
  const home = ctx.homeDir ?? homedir()
  const candidates: string[] = []
  if (platform === 'win32') {
    const pf = env.ProgramFiles?.trim() || 'C:\\Program Files'
    const pf86 = env['ProgramFiles(x86)']?.trim() || 'C:\\Program Files (x86)'
    const local = env.LOCALAPPDATA?.trim() || join(home, 'AppData', 'Local')
    for (const base of [pf, pf86, local]) {
      candidates.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      candidates.push(join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    }
    for (const dir of ctx.pathEnv.split(';').filter(Boolean)) {
      candidates.push(join(dir, 'chrome.exe'), join(dir, 'msedge.exe'))
    }
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
    )
  } else {
    // PATH 可能只有一项，也可能带盘符冒号之类的形态：切分之外再把整串当成一个目录试一次
    const dirs = [...ctx.pathEnv.split(':').filter(Boolean), ctx.pathEnv].filter(Boolean)
    for (const dir of dirs) for (const bin of LINUX_BROWSER_BINS) candidates.push(join(dir, bin))
    for (const bin of LINUX_BROWSER_BINS) candidates.push(join('/usr/bin', bin), join('/opt', bin))
  }
  const hit = candidates.find((p) => {
    try {
      return existsSync(p) && statSync(p).isFile()
    } catch {
      return false
    }
  })
  return hit ?? null
}

/**
 * 库 + 浏览器两段都齐才算 present；缓存命中记 runtime，系统浏览器记 path。
 *
 * 顺序即优先级，和技能侧 launch() 的尝试顺序对齐：先自愈下载的 Chrome for Testing
 * （带 H.264/H.265），再 Playwright 缓存里的开源 Chromium（无 proprietary codecs），
 * 最后系统 Chrome / Edge。前两者都算「本机运行时」，第三个算「系统已装」。
 *
 * codecs 单独报：开源 Chromium 与发行版的 chromium 包都能出片，但解不了 H.264，
 * 这时候 present 仍是 true（不能因此锁死用户），只是 UI 要给出补装完整版的入口。
 */
export function probeBrowserRuntime(ctx: ProbeCtx): {
  present: boolean
  origin: 'runtime' | 'path' | null
  codecs?: 'full' | 'open-only'
} {
  const root = ctx.showreelRoot ?? resolveShowreelRoot()
  if (!playwrightCliPath(root)) return { present: false, origin: null }
  if (findChromeForTesting(ctx.userDataDir, ctx.platform ?? process.platform))
    return { present: true, origin: 'runtime', codecs: 'full' }
  if (cachedChromium(ctx.browsersDir ?? browserCacheDir(ctx), chromiumRevisions(root)))
    return { present: true, origin: 'runtime', codecs: 'open-only' }
  const system = systemBrowserPath(ctx)
  if (system) return { present: true, origin: 'path', codecs: codecsOfSystemBrowser(system) }
  return { present: false, origin: null }
}

/**
 * 系统浏览器的编解码能力按可执行文件名判：
 * 只有 Google Chrome 与 Edge 带 proprietary codecs；发行版仓库里的 `chromium`
 * 包是同一份开源构建，厂商刻意剥掉了 H.264（Debian/Fedora/Arch 都是这口径）。
 */
export function codecsOfSystemBrowser(exe: string): 'full' | 'open-only' {
  const base = exe.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
  if (base.includes('chromium')) return 'open-only'
  return 'full'
}

export function probeDep(def: DepDef, ctx: ProbeCtx): SetupDep {
  if (def.kind === 'browser') {
    const hit = probeBrowserRuntime(ctx)
    return {
      id: def.id,
      label: def.label,
      tier: def.tier,
      present: hit.present,
      origin: hit.origin,
      ...(hit.codecs ? { codecs: hit.codecs } : {}),
      downgradeNote: def.downgradeNote
    }
  }
  const platform = ctx.platform ?? process.platform
  const binDir = runtimeBinDir(ctx.userDataDir)
  const allIn = (locate: (bin: string) => boolean): boolean => def.binaries.every(locate)
  const inRuntime = allIn((b) => existsSync(join(binDir, exeName(b, platform))))
  const inPath = inRuntime
    ? false
    : allIn((b) =>
        ctx.pathEnv
          .split(platform === 'win32' ? ';' : ':')
          .filter(Boolean)
          .some((dir) => existsSync(join(dir, exeName(b, platform))))
      )
  return {
    id: def.id,
    label: def.label,
    tier: def.tier,
    present: inRuntime || inPath,
    origin: inRuntime ? 'runtime' : inPath ? 'path' : null,
    downgradeNote: def.downgradeNote
  }
}

export function probeStatus(ctx: ProbeCtx): SetupStatus {
  return foldSetupStatus(DEP_REGISTRY.map((d) => probeDep(d, ctx)))
}
