#!/usr/bin/env node
/**
 * 打包前保证「随包 Playwright 库」在位。
 *
 * 浏览器二进制不随安装包分发（三平台安装包只带库），用户首次出片前由设置页
 * 「运行时」的下载按钮用 playwright/cli.js 装到本机缓存。所以库必须在打包机上就位，
 * 否则用户点下载只会得到「安装包缺少 Playwright 库」，且没有任何自救办法。
 *
 * 用法：
 *   node scripts/ensure-render-deps.mjs           非严格（postinstall）：缺则装，失败只警告
 *   node scripts/ensure-render-deps.mjs --strict  严格（打包前）：缺则装，失败直接中断构建
 */
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const scriptsDir = join(repoRoot, 'resources', 'motion-showreel', 'scripts')
const cli = join(scriptsDir, 'node_modules', 'playwright', 'cli.js')
const strict = process.argv.includes('--strict')

function fail(message) {
  console.error(`[render-deps] ${message}`)
  if (strict) process.exit(1)
  console.warn(
    '[render-deps] 非严格模式不阻断安装；出片链会缺渲染浏览器库，请稍后运行 npm run skill:deps'
  )
  process.exit(0)
}

if (existsSync(cli)) {
  console.log('[render-deps] playwright/cli.js 已在位')
  process.exit(0)
}

if (process.env.TAKEONE_SKIP_RENDER_DEPS === '1') {
  console.warn('[render-deps] 已按 TAKEONE_SKIP_RENDER_DEPS=1 跳过；安装包将不含 Playwright 库')
  process.exit(0)
}

const npmCli = process.env.npm_execpath
if (!npmCli) fail('读不到 npm_execpath，请手动运行 npm run skill:deps')

const npmArgs = ['install', '--prefix', scriptsDir, '--no-audit', '--no-fund', '--loglevel=error']
try {
  if (/\.(c|m)?js$/.test(npmCli)) {
    execFileSync(process.execPath, [npmCli, ...npmArgs], { stdio: 'inherit' })
  } else {
    execFileSync(npmCli, npmArgs, { stdio: 'inherit', shell: true })
  }
} catch (e) {
  fail(`自动安装失败：${e instanceof Error ? e.message : String(e)}；可手动运行 npm run skill:deps`)
}

if (!existsSync(cli)) fail('安装结束仍找不到 playwright/cli.js')
console.log('[render-deps] Playwright 库已就位，可以打包')
