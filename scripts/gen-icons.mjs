#!/usr/bin/env node
/**
 * 从 build/icon.svg 重建全部图标产物（npm run icons）。
 *
 * 转换器复用 electron-builder 自带的 icons bundle（resvg + vips wasm），
 * 不新增任何依赖：打包流程首次运行时会把它下载进 electron-builder 缓存。
 * 若缓存不存在，先跑一次 npm run build:win 再重试本命令。
 *
 * 官网仓库 takeone-website/favicon.svg 是手工绘制的 24px 简版（去掉环的明暗、笔画加粗），
 * 由设计规则单独维护，不从主标硬缩，因此本脚本不覆盖它。
 */
import { existsSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir, platform } from 'node:os'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'build', 'icon.svg')

if (!existsSync(source)) {
  console.error('缺少 build/icon.svg，无法生成图标产物')
  process.exit(1)
}

function findIconTool() {
  const cacheRoot =
    platform() === 'win32'
      ? join(
          process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
          'electron-builder',
          'Cache'
        )
      : platform() === 'darwin'
        ? join(homedir(), 'Library', 'Caches', 'electron-builder')
        : join(homedir(), '.cache', 'electron-builder')

  if (!existsSync(cacheRoot)) return null
  const found = []
  for (const pkg of readdirSync(cacheRoot)) {
    if (!pkg.startsWith('icons@')) continue
    const pkgDir = join(cacheRoot, pkg)
    for (const bundle of readdirSync(pkgDir)) {
      const tool = join(pkgDir, bundle, 'icon-tool.js')
      if (existsSync(tool)) found.push(tool)
    }
  }
  return found.sort().at(-1) || null
}

const tool = findIconTool()
if (!tool) {
  console.error(
    '未找到 electron-builder 的 icons bundle；先跑一次 npm run build:win 下载它，再重试'
  )
  process.exit(1)
}

function convert(format, outDir) {
  mkdirSync(outDir, { recursive: true })
  const result = spawnSync(
    process.execPath,
    [tool, '--input', source, '--format', format, '--out', outDir],
    { cwd: dirname(tool), stdio: 'inherit' }
  )
  if (result.status !== 0) {
    console.error(`icon-tool 生成 ${format} 失败`)
    process.exit(result.status ?? 1)
  }
}

const buildDir = join(root, 'build')
const setDir = join(root, '.workbuddy', 'tmp', 'icon-set')

convert('ico', buildDir)
convert('icns', buildDir)
convert('set', setDir)

const master = join(setDir, '512x512.png')
copyFileSync(master, join(buildDir, 'icon.png'))
copyFileSync(master, join(root, 'resources', 'icon.png'))

console.log('已生成 build/icon.png / icon.ico / icon.icns 与 resources/icon.png')
console.log('官网仓库 takeone-website/favicon.svg 为手工 24px 简版，未改动')
