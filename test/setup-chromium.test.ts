/**
 * 三平台分发下的渲染浏览器运行时：库随包、浏览器按需下载。
 * 全是纯文件系统探测，用临时目录注入，不碰真实用户目录与真实浏览器缓存。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  DEP_REGISTRY,
  browserCacheDir,
  chromeForTestingRoot,
  chromiumRevisions,
  codecsOfSystemBrowser,
  exeName,
  findChromeForTesting,
  playwrightCliPath,
  probeBrowserRuntime,
  probeDep,
  probeStatus,
  runtimeBinDir,
  systemBrowserPath,
  type DepDef,
  type ProbeCtx
} from '../src/main/setup/deps.ts'
import { foldSetupStatus, pickDownloadJobs, pickInstallJobs } from '../src/shared/setup-logic.ts'
import type { SetupDep } from '../src/shared/setup-protocol.ts'

const dirs: string[] = []
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'takeone-chromium-'))
  dirs.push(d)
  return d
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

function ctx(over: Partial<ProbeCtx> = {}): ProbeCtx {
  return {
    userDataDir: temp(),
    pathEnv: '',
    platform: 'linux',
    env: {},
    homeDir: join(temp(), 'home'),
    ...over
  }
}

function makeSkill(root: string, pkg = 'playwright'): void {
  const dir = join(root, 'scripts', 'node_modules', pkg)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'cli.js'), '')
}

function makeCache(dir: string, name = 'chromium-1247'): void {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'INSTALLATION_COMPLETE'), '')
}

function makeFile(dir: string, name: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), '')
}

const chromiumDef = (): DepDef => {
  const def = DEP_REGISTRY.find((d) => d.id === 'chromium')
  assert.ok(def)
  return def
}

test('注册表：FFmpeg 必装，渲染浏览器可选且走两段探测', () => {
  assert.deepEqual(
    DEP_REGISTRY.map((d) => [d.id, d.tier]),
    [
      ['ffmpeg', 'required'],
      ['chromium', 'optional']
    ]
  )
  assert.equal(chromiumDef().kind, 'browser')
  assert.deepEqual(chromiumDef().binaries, [])
})

test('浏览器缓存根：三平台默认路径与环境变量覆盖', () => {
  const winLocal = 'C:\\Users\\someone\\AppData\\Local'
  assert.equal(
    browserCacheDir(ctx({ platform: 'win32', env: { LOCALAPPDATA: winLocal } })),
    join(winLocal, 'ms-playwright')
  )
  const home = '/Users/someone'
  assert.equal(
    browserCacheDir(ctx({ platform: 'darwin', homeDir: home, env: {} })),
    join(home, 'Library', 'Caches', 'ms-playwright')
  )
  assert.equal(
    browserCacheDir(ctx({ platform: 'linux', homeDir: home, env: {} })),
    join(home, '.cache', 'ms-playwright')
  )
  assert.equal(
    browserCacheDir(ctx({ platform: 'linux', env: { XDG_CACHE_HOME: '/cache/x' } })),
    join('/cache/x', 'ms-playwright')
  )
  assert.equal(
    browserCacheDir(
      ctx({ platform: 'win32', env: { PLAYWRIGHT_BROWSERS_PATH: '/shared/browsers' } })
    ),
    '/shared/browsers'
  )
})

test('随包 Playwright CLI：playwright 与 playwright-core 两种落位都认', () => {
  const root = temp()
  assert.equal(playwrightCliPath(root), null)
  makeSkill(root, 'playwright-core')
  assert.ok(playwrightCliPath(root)?.includes('playwright-core'))
  makeSkill(root, 'playwright')
  assert.ok(playwrightCliPath(root)?.endsWith(join('playwright', 'cli.js')))
})

test('缓存命中 = 本机运行时；系统浏览器 = 系统已装；库缺失一律未下载', () => {
  const root = temp()
  makeSkill(root)
  const cache = temp()
  makeCache(cache)

  // Playwright 自带的是开源构建：能出片，但解不了 H.264，所以要单独报 open-only
  const fromCache = probeBrowserRuntime(
    ctx({ showreelRoot: root, browsersDir: cache, platform: 'win32', env: {} })
  )
  assert.deepEqual(fromCache, { present: true, origin: 'runtime', codecs: 'open-only' })

  const browserDir = temp()
  makeFile(browserDir, 'google-chrome')
  const fromSystem = probeBrowserRuntime(
    ctx({
      showreelRoot: root,
      browsersDir: temp(),
      pathEnv: browserDir,
      platform: 'linux',
      env: {}
    })
  )
  assert.deepEqual(fromSystem, { present: true, origin: 'path', codecs: 'full' })

  assert.deepEqual(
    probeBrowserRuntime(
      ctx({
        showreelRoot: temp(),
        browsersDir: cache,
        pathEnv: browserDir,
        platform: 'linux',
        env: {}
      })
    ),
    { present: false, origin: null }
  )
})

test('系统浏览器路径：Windows 安装目录与 Linux PATH 都能找到', () => {
  const pf = temp()
  const chromeDir = join(pf, 'Google', 'Chrome', 'Application')
  makeFile(chromeDir, 'chrome.exe')
  assert.equal(
    systemBrowserPath(
      ctx({
        platform: 'win32',
        pathEnv: '',
        env: {
          ProgramFiles: pf,
          'ProgramFiles(x86)': temp(),
          LOCALAPPDATA: temp()
        }
      })
    ),
    join(chromeDir, 'chrome.exe')
  )

  const linuxBin = temp()
  makeFile(linuxBin, 'chromium')
  assert.equal(
    systemBrowserPath(ctx({ platform: 'linux', pathEnv: linuxBin, env: {} })),
    join(linuxBin, 'chromium')
  )
})

test('端到端探测：两项齐时 ready；只缺浏览器时 ready 仍为 true（不锁首启）', () => {
  const userData = temp()
  const bin = runtimeBinDir(userData)
  makeFile(bin, exeName('ffmpeg', 'linux'))
  makeFile(bin, exeName('ffprobe', 'linux'))
  const root = temp()
  makeSkill(root)
  const cache = temp()
  makeCache(cache)

  const c = ctx({
    userDataDir: userData,
    showreelRoot: root,
    browsersDir: cache,
    platform: 'linux',
    env: {}
  })
  const status = probeStatus(c)
  assert.equal(status.ready, true)
  assert.deepEqual(
    status.deps.map((d) => d.present),
    [true, true]
  )
  assert.equal(status.deps[1].origin, 'runtime')

  // 浏览器缺失（缓存空、系统浏览器也找不到）只降级能力，闸门照样放行
  const noBrowser = probeDep(chromiumDef(), {
    ...c,
    browsersDir: temp(),
    platform: 'win32',
    pathEnv: '',
    env: { ProgramFiles: temp(), 'ProgramFiles(x86)': temp(), LOCALAPPDATA: temp() }
  })
  assert.equal(noBrowser.present, false)
  const ffmpegPresent: SetupDep = {
    id: 'ffmpeg',
    label: 'FFmpeg',
    tier: 'required',
    present: true,
    origin: 'runtime'
  }
  assert.equal(foldSetupStatus([ffmpegPresent, noBrowser]).ready, true)
})

test('下载清单含可选运行时，首启安装清单只含必装项', () => {
  const deps: SetupDep[] = [
    { id: 'ffmpeg', label: 'FFmpeg', tier: 'required', present: true, origin: 'runtime' },
    { id: 'chromium', label: 'Chromium', tier: 'optional', present: false, origin: null }
  ]
  const status = foldSetupStatus(deps)
  assert.equal(status.ready, true)
  assert.deepEqual(
    pickInstallJobs(status).map((d) => d.id),
    []
  )
  assert.deepEqual(
    pickDownloadJobs(status).map((d) => d.id),
    ['chromium']
  )
})

test('浏览器版本按随包 browsers.json 对齐，旧版本缓存不算已下载', () => {
  const root = temp()
  makeSkill(root)
  const core = join(root, 'scripts', 'node_modules', 'playwright-core')
  mkdirSync(core, { recursive: true })
  writeFileSync(
    join(core, 'browsers.json'),
    JSON.stringify({
      browsers: [
        { name: 'chromium', revision: '9999' },
        { name: 'chromium-headless-shell', revision: '9999' }
      ]
    })
  )
  assert.deepEqual(chromiumRevisions(root), ['9999'])

  const noSystem = {
    platform: 'win32' as const,
    pathEnv: '',
    env: { ProgramFiles: temp(), 'ProgramFiles(x86)': temp(), LOCALAPPDATA: temp() }
  }
  const stale = temp()
  makeCache(stale, 'chromium-1247')
  const staleCtx = ctx({ ...noSystem, showreelRoot: root, browsersDir: stale })
  assert.equal(probeBrowserRuntime(staleCtx).present, false)

  const fresh = temp()
  makeCache(fresh, 'chromium-9999')
  assert.deepEqual(probeBrowserRuntime({ ...staleCtx, browsersDir: fresh }), {
    present: true,
    origin: 'runtime',
    codecs: 'open-only'
  })
})

test('Chrome for Testing：三平台的包内可执行文件位置都认，且排在 Playwright 缓存之前', () => {
  const cases: { platform: NodeJS.Platform; rel: string }[] = [
    { platform: 'win32', rel: 'chrome-win64/chrome.exe' },
    { platform: 'linux', rel: 'chrome-linux64/chrome' },
    {
      platform: 'darwin',
      rel: 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    }
  ]
  for (const c of cases) {
    const userData = temp()
    const versionRoot = join(chromeForTestingRoot(userData), '157.0.8103.50')
    makeFile(dirname(join(versionRoot, c.rel)), basename(c.rel))
    assert.equal(
      findChromeForTesting(userData, c.platform),
      join(versionRoot, c.rel),
      `${c.platform} 应能找到包内可执行文件`
    )
  }

  // 解压中断留下的半截目录（目录在、exe 不在）不算装好，否则启动时才炸
  const broken = temp()
  mkdirSync(join(chromeForTestingRoot(broken), '157.0.8103.50', 'chrome-win64'), {
    recursive: true
  })
  assert.equal(findChromeForTesting(broken, 'win32'), null)

  // 多版本共存时取目录名排序最后的那个（点分十进制按位比大小恰好成立）
  const multi = temp()
  makeFile(
    dirname(join(chromeForTestingRoot(multi), '150.0.1.1', 'chrome-linux64', 'chrome')),
    'chrome'
  )
  makeFile(
    dirname(join(chromeForTestingRoot(multi), '157.0.8103.50', 'chrome-linux64', 'chrome')),
    'chrome'
  )
  assert.ok(findChromeForTesting(multi, 'linux')?.includes('157.0.8103.50'))

  // 有 CfT 时优先报它，并且是 full codecs（这是下载它的全部理由）
  const root = temp()
  makeSkill(root)
  const withCft = temp()
  makeFile(
    dirname(join(chromeForTestingRoot(withCft), '157.0.8103.50', 'chrome-linux64', 'chrome')),
    'chrome'
  )
  const cache = temp()
  makeCache(cache)
  assert.deepEqual(
    probeBrowserRuntime(
      ctx({ userDataDir: withCft, showreelRoot: root, browsersDir: cache, platform: 'linux' })
    ),
    { present: true, origin: 'runtime', codecs: 'full' }
  )
})

test('系统浏览器的 codecs 口径：只有 Chrome / Edge 带 proprietary codecs', () => {
  assert.equal(
    codecsOfSystemBrowser('C:/Program Files/Google/Chrome/Application/chrome.exe'),
    'full'
  )
  assert.equal(codecsOfSystemBrowser('C:/Program Files (x86)/Microsoft/Edge/msedge.exe'), 'full')
  // 发行版仓库的 chromium 包与 Playwright 那版同源，厂商刻意剥掉了 H.264
  assert.equal(codecsOfSystemBrowser('/usr/bin/chromium'), 'open-only')
  assert.equal(codecsOfSystemBrowser('/usr/bin/chromium-browser'), 'open-only')
  assert.equal(
    codecsOfSystemBrowser('/Applications/Chromium.app/Contents/MacOS/Chromium'),
    'open-only'
  )
})
