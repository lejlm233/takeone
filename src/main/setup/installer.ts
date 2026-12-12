/**
 * M1 自愈安装器：两条运行时各自补齐，单任务互斥、失败可重试，SSE 事件经 routes 转发给 renderer。
 *
 * - ffmpeg：下载 ffmpeg-static 单文件二进制（npmmirror 国内镜像优先，GitHub 官方兜底），
 *   落 <userData>/runtime/bin。单文件免解包，工作目录收口在 <userData>/runtime/tmp。
 * - chromium：优先下 Chrome for Testing（Google 官方二进制，带 H.264 / H.265 解码器），
 *   落 <userData>/runtime/chrome/<version>/，zip 自己解，不走系统解压工具；
 *   只有在 CfT 拿不到（平台没包 / 两个源全挂）时才退回 Playwright 自带的开源 Chromium。
 *   这一步是必须的：Playwright 那版编译时关了 proprietary_codecs，任何 H.264 素材
 *   在渲染期都只会得到黑帧，而这工具的开场素材大多是相机直出的 mp4。
 *
 * 不传 depId = 首启闸门口径，只补缺失的 required；传 depId = 设置页逐项下载。
 */
import { copyFileSync, chmodSync, mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { download } from '../../node/download.ts'
import { dropQuietly } from '../../node/fs-safe.ts'
import { unzip } from '../../node/unzip.ts'
import { pickInstallJobs } from '../../shared/setup-logic.ts'
import { resolveShowreelRoot } from '../skills/locate.ts'
import {
  chromeForTestingRoot,
  exeName,
  findChromeForTesting,
  playwrightCliPath,
  probeStatus,
  runtimeBinDir
} from './deps.ts'
import type { InstallEvent, SetupDep } from '../../shared/setup-protocol.ts'

export interface InstallCtx {
  userDataDir: string
  platform?: NodeJS.Platform
  arch?: NodeJS.Architecture
  pathEnv?: string
  /** 只装这一项（设置页逐项下载）；不传 = 装所有缺失的必装项（首启闸门） */
  depId?: string
}

/** 钉死版本：上游 latest 漂移会让「装完能不能用」变成不可复现的玄学 */
const FFMPEG_STATIC_TAG = 'b6.1.1'
/** 浏览器下载给足时间：跨境网络下 150MB 量级可能跑好几分钟 */
const BROWSER_INSTALL_TIMEOUT_MS = 10 * 60_000

/**
 * Chrome for Testing 的版本来源。先问官方索引拿当前 Stable，拿不到再落到钉死版本
 * （npmmirror 上一定留档，国内索引不通也能装）。两个都不通才算失败。
 */
const CFT_INDEX_URL =
  'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json'
const CFT_PINNED_VERSION = '157.0.8103.50'
/** 单文件下载的空闲超时：210MB 在窄带上要跑几分钟，但卡住 2 分钟不动就该换源 */
const CFT_FILE_TIMEOUT_MS = 120_000

interface BinarySource {
  binary: string
  /** 依次尝试：国内镜像在前，官方源兜底 */
  urls: string[]
}

function sourcesFor(platform: NodeJS.Platform, arch: NodeJS.Architecture): BinarySource[] {
  const slug =
    platform === 'win32'
      ? 'win32-x64'
      : platform === 'darwin'
        ? `darwin-${arch === 'arm64' ? 'arm64' : 'x64'}`
        : platform === 'linux'
          ? `linux-${arch === 'arm64' ? 'arm64' : 'x64'}`
          : null
  if (!slug)
    throw new Error(
      `平台 ${platform}/${arch} 没有内置的自愈下载源，请手动安装 ffmpeg 并确保其在 PATH 中`
    )
  return ['ffmpeg', 'ffprobe'].map((binary) => ({
    binary,
    urls: [
      `https://registry.npmmirror.com/-/binary/ffmpeg-static/${FFMPEG_STATIC_TAG}/${binary}-${slug}`,
      `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_STATIC_TAG}/${binary}-${slug}`
    ]
  }))
}

/** CfT 的平台包名：zip 叫 chrome-<key>.zip，解出来是 <key>/ 目录 */
function cftPlatformKey(platform: NodeJS.Platform, arch: NodeJS.Architecture): string | null {
  if (platform === 'win32') return arch === 'ia32' ? 'win32' : 'win64'
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
  if (platform === 'linux') return arch === 'arm64' ? 'linux-arm64' : 'linux64'
  return null
}

export class SetupInstaller {
  private running = false
  private lastProgress: InstallEvent | null = null
  private lastTerminal: InstallEvent | null = null
  private listeners = new Set<(e: InstallEvent) => void>()

  isRunning(): boolean {
    return this.running
  }

  /** 迟到的订阅者补看最近一次进度/终态（renderer 刷新后重挂不瞎） */
  snapshot(): InstallEvent[] {
    return [this.lastProgress, this.lastTerminal].filter((e): e is InstallEvent => e !== null)
  }

  subscribe(cb: (e: InstallEvent) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private emit(e: InstallEvent): void {
    if (e.kind === 'progress') this.lastProgress = e
    else this.lastTerminal = e
    for (const cb of this.listeners) {
      try {
        cb(e)
      } catch {
        // 某个 SSE 连接写失败绝不能带走安装任务（fs-safe 同条铁律）
      }
    }
  }

  /** 互斥：已有任务在跑就点名拒绝；失败后的重试走这里重开 */
  start(ctx: InstallCtx): void {
    if (this.running) throw new Error('安装任务已在进行中')
    this.running = true
    this.lastProgress = null
    this.lastTerminal = null
    void this.run(ctx)
  }

  /** 挑本次要装的项：指定 depId 就只装它，否则按首启闸门口径只补 required */
  private jobs(ctx: InstallCtx): SetupDep[] {
    const status = probeStatus({
      userDataDir: ctx.userDataDir,
      pathEnv: ctx.pathEnv ?? process.env.PATH ?? ''
    })
    if (ctx.depId) return status.deps.filter((d) => d.id === ctx.depId)
    return pickInstallJobs(status)
  }

  private async run(ctx: InstallCtx): Promise<void> {
    const platform = ctx.platform ?? process.platform
    const arch = ctx.arch ?? process.arch
    try {
      const jobs = this.jobs(ctx)
      if (jobs.length === 0) {
        this.emit({ kind: 'log', line: '运行时已齐，无需下载' })
        this.emit({ kind: 'done' })
        return
      }
      for (const job of jobs) {
        if (job.present) {
          this.emit({ kind: 'log', line: `${job.label} 已就绪，跳过` })
          continue
        }
        this.emit({ kind: 'log', line: `开始补齐：${job.label}` })
        if (job.id === 'chromium') await this.installChromium(ctx, platform, arch)
        else if (job.id === 'ffmpeg') await this.installFfmpeg(ctx, platform, arch)
        else throw new Error(`没有 ${job.id} 的下载实现`)
      }
      this.emit({ kind: 'done' })
    } catch (e) {
      this.emit({ kind: 'failed', reason: e instanceof Error ? e.message : String(e) })
    } finally {
      this.running = false
    }
  }

  private async installFfmpeg(
    ctx: InstallCtx,
    platform: NodeJS.Platform,
    arch: NodeJS.Architecture
  ): Promise<void> {
    const work = join(ctx.userDataDir, 'runtime', 'tmp')
    const binDir = runtimeBinDir(ctx.userDataDir)
    const sources = sourcesFor(platform, arch)
    mkdirSync(binDir, { recursive: true })
    dropQuietly(work)
    mkdirSync(work, { recursive: true })
    try {
      for (let i = 0; i < sources.length; i++) {
        const src = sources[i]
        const exe = exeName(src.binary, platform)
        const tmpPath = join(work, exe)
        let lastError: unknown = null
        for (const url of src.urls) {
          const host = new URL(url).hostname
          this.emit({
            kind: 'log',
            line: `下载 ${src.binary}（${host === 'registry.npmmirror.com' ? '国内镜像' : host}，${i + 1}/${sources.length}）`
          })
          let received = 0
          let lastEmitAt = 0
          try {
            const r = await download(
              url,
              (n) => {
                received += n
                const now = Date.now()
                if (now - lastEmitAt >= 250) {
                  lastEmitAt = now
                  this.emit({
                    kind: 'progress',
                    depId: 'ffmpeg',
                    phase: 'downloading',
                    receivedBytes: received,
                    totalBytes: null
                  })
                }
              },
              tmpPath,
              60000
            )
            if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`)
            lastError = null
            break
          } catch (e) {
            lastError = e
            this.emit({
              kind: 'log',
              line: `${host} 失败：${e instanceof Error ? e.message : String(e)}，换下一个源`
            })
          }
        }
        if (lastError)
          throw new Error(
            `${src.binary} 所有下载源都失败，最后错误：${lastError instanceof Error ? lastError.message : String(lastError)}`
          )

        copyFileSync(tmpPath, join(binDir, exe))
        dropQuietly(tmpPath)
        if (platform !== 'win32') chmodSync(join(binDir, exe), 0o755)
        this.emit({ kind: 'log', line: `已安装 ${exe} 到 runtime/bin` })
      }
    } finally {
      if (!dropQuietly(work))
        this.emit({ kind: 'log', line: '临时目录清理失败（已记账，不阻塞完成状态）' })
    }
  }

  /**
   * 渲染浏览器。先试 Chrome for Testing（带 H.264 / H.265），失败再退 Playwright 官方 Chromium。
   *
   * 退路不是等价替换：Playwright 那版没有 proprietary codecs，缺了它页面里的 H.264
   * 视频只会渲染成黑帧。所以退路只保证「能跑不带视频的工程」，日志里要如实说出来。
   */
  private async installChromium(
    ctx: InstallCtx,
    platform: NodeJS.Platform,
    arch: NodeJS.Architecture
  ): Promise<void> {
    const key = cftPlatformKey(platform, arch)
    if (!key) {
      this.emit({ kind: 'log', line: `${platform}/${arch} 没有 Chrome for Testing 的官方包` })
    } else {
      try {
        await this.installChromeForTesting(ctx, key)
        return
      } catch (e) {
        this.emit({
          kind: 'log',
          line: `Chrome for Testing 未装成：${e instanceof Error ? e.message : String(e)}`
        })
      }
    }
    this.emit({
      kind: 'log',
      line: '改用 Playwright 自带 Chromium（不含 H.264 / H.265：含视频素材的镜头会出黑帧）'
    })
    await this.installChromiumViaPlaywright()
  }

  /** 官方索引里的当前 Stable；索引不通就落钉死版本，不因为这步失败就放弃整个下载 */
  private async cftVersion(): Promise<string> {
    try {
      const r = await download(CFT_INDEX_URL, () => {}, undefined, 15000)
      if (r.status >= 200 && r.status < 300 && r.body) {
        const parsed = JSON.parse(r.body.toString('utf8')) as {
          channels?: { Stable?: { version?: string } }
        }
        const v = parsed.channels?.Stable?.version
        if (typeof v === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(v)) {
          this.emit({ kind: 'log', line: `Chrome for Testing 最新稳定版 ${v}` })
          return v
        }
      }
    } catch {
      this.emit({ kind: 'log', line: `版本索引取不到，改用内置版本 ${CFT_PINNED_VERSION}` })
    }
    return CFT_PINNED_VERSION
  }

  private async installChromeForTesting(ctx: InstallCtx, key: string): Promise<void> {
    // 已经装好就别再下 210MB：探针说「未下载」有可能只是 Playwright 库没随包带齐，
    // 这种情况下浏览器本身是好的，重下一遍纯属白等。
    const existing = findChromeForTesting(ctx.userDataDir, ctx.platform ?? process.platform)
    if (existing) {
      if (!process.env.CHROME_PATH) process.env.CHROME_PATH = existing
      this.emit({ kind: 'log', line: 'Chrome for Testing 已在本机运行时里，跳过下载' })
      return
    }
    const version = await this.cftVersion()
    const destRoot = join(chromeForTestingRoot(ctx.userDataDir), version)
    const zipName = `chrome-${key}.zip`
    const work = join(ctx.userDataDir, 'runtime', 'tmp')
    mkdirSync(work, { recursive: true })
    const zipPath = join(work, zipName)

    // 国内优先：storage.googleapis.com 在部分网络下不可达，npmmirror 有同一份包
    const urls = [
      `https://registry.npmmirror.com/-/binary/chrome-for-testing/${version}/${key}/${zipName}`,
      `https://storage.googleapis.com/chrome-for-testing-public/${version}/${key}/${zipName}`
    ]
    let lastError: unknown = null
    let done = false
    for (const url of urls) {
      const host = new URL(url).hostname
      this.emit({
        kind: 'log',
        line: `下载 ${zipName}（${host === 'registry.npmmirror.com' ? '国内镜像' : host}，约 200MB）`
      })
      let received = 0
      let lastEmitAt = 0
      try {
        const r = await download(
          url,
          (n) => {
            received += n
            const now = Date.now()
            if (now - lastEmitAt >= 250) {
              lastEmitAt = now
              this.emit({
                kind: 'progress',
                depId: 'chromium',
                phase: 'downloading',
                receivedBytes: received,
                totalBytes: null
              })
            }
          },
          zipPath,
          CFT_FILE_TIMEOUT_MS
        )
        if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`)
        lastError = null
        done = true
        break
      } catch (e) {
        lastError = e
        dropQuietly(zipPath)
        this.emit({
          kind: 'log',
          line: `${host} 失败：${e instanceof Error ? e.message : String(e)}，换下一个源`
        })
      }
    }
    if (!done || lastError)
      throw new Error(
        `所有下载源都失败，最后错误：${lastError instanceof Error ? lastError.message : String(lastError)}`
      )

    this.emit({ kind: 'log', line: '解压中（约 450MB，需要一会儿）' })
    try {
      const files = await unzip(zipPath, destRoot)
      this.emit({ kind: 'log', line: `解压完成，${files} 个文件` })
      const exe = findChromeForTesting(ctx.userDataDir, ctx.platform ?? process.platform)
      if (!exe) throw new Error('解压完成但找不到浏览器可执行文件，包结构与预期不符')
      // 装好就立刻生效：出片子进程继承 process.env，不要求用户为了这次下载重启应用。
      // 用户显式设过的 CHROME_PATH 仍然优先，这里不抢。
      if (!process.env.CHROME_PATH) process.env.CHROME_PATH = exe
    } catch (e) {
      // 半截目录不能留在缓存里：否则下次启动看似「已下载」，一启动就崩
      dropQuietly(destRoot)
      throw e
    } finally {
      dropQuietly(zipPath)
      dropQuietly(work)
    }
    this.emit({ kind: 'log', line: '渲染浏览器已装好（含 H.264 / H.265 解码），正在重新检测' })
  }

  /**
   * 退路：用随包 Playwright 的 CLI 装浏览器。CLI 自己按平台挑版本、下到默认缓存，
   * 输出逐行转 SSE log（Playwright 自带下载进度文本），不伪造字节数。
   */
  private async installChromiumViaPlaywright(): Promise<void> {
    const root = resolveShowreelRoot()
    const cli = playwrightCliPath(root)
    if (!cli)
      throw new Error(
        '安装包缺少 Playwright 库（技能根 scripts/node_modules），无法下载渲染浏览器；请重装应用'
      )
    this.emit({ kind: 'log', line: '调用随包 Playwright 安装 Chromium（首次约百 MB，请保持联网）' })
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [cli, 'install', 'chromium'], {
        cwd: join(root, 'scripts'),
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true
      })
      let stdoutTail = ''
      let stderrTail = ''
      const pump = (chunk: Buffer, isErr: boolean): void => {
        for (const line of chunk.toString('utf8').split(/\r?\n/)) {
          const text = line.trim()
          if (!text) continue
          this.emit({ kind: 'log', line: text.slice(0, 240) })
          const tail = (isErr ? stderrTail : stdoutTail) + text + '\n'
          if (isErr) stderrTail = tail.slice(-1200)
          else stdoutTail = tail.slice(-1200)
        }
      }
      child.stdout?.on('data', (c: Buffer) => pump(c, false))
      child.stderr?.on('data', (c: Buffer) => pump(c, true))
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error('下载渲染浏览器超时（10 分钟），请检查网络后重试'))
      }, BROWSER_INSTALL_TIMEOUT_MS)
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(new Error(`启动 Playwright 失败：${e.message}`))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) {
          this.emit({ kind: 'log', line: '渲染浏览器已装好，正在重新检测' })
          resolve()
        } else {
          const detail = (stderrTail || stdoutTail).trim().split('\n').slice(-4).join(' | ')
          reject(
            new Error(`Playwright 安装浏览器失败（退出码 ${code}）${detail ? `：${detail}` : ''}`)
          )
        }
      })
    })
  }
}
