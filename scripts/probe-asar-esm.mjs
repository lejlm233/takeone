/**
 * M18 核实：打包态（app.asar）里，主进程的 new Function 原生 import() 能否按裸模块名装载 pi（ESM-only）。
 * 一次性探针：产物落 <tmp>/takeone-asar-probe/，用完即删，不入仓。
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'

const repo = resolve(import.meta.dirname, '..')
const nm = join(repo, 'node_modules')
const work = join(tmpdir(), 'takeone-asar-probe')
const appDir = join(work, 'appsrc')
const asarPath = join(work, 'app.asar')
// 路径以 / 写死进探针源码，反斜杠会让 String.raw 源码里的 \\ 转义多出一层
const resultPath = join(work, 'result.json').replaceAll('\\', '/')
const logPath = join(work, 'electron.log')

rmSync(work, { recursive: true, force: true })
mkdirSync(appDir, { recursive: true })
writeFileSync(join(work, 'keep.log'), '')

// 1) 真实依赖闭包（pi 两个包 + 全部传递依赖）
const seen = new Set()
const queue = ['@earendil-works/pi-agent-core', '@earendil-works/pi-ai']
while (queue.length) {
  const n = queue.shift()
  if (seen.has(n)) continue
  seen.add(n)
  const dir = join(nm, n)
  if (!existsSync(dir)) throw new Error(`闭包里缺包：${n}`)
  cpSync(dir, join(appDir, 'node_modules', n), { recursive: true })
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  for (const d of Object.keys(pkg.dependencies || {})) queue.push(d)
}
// scoped 目录里只留闭包内的包，去掉 package-lock 无关噪音
for (const scope of readdirSync(join(appDir, 'node_modules'))) {
  if (!scope.startsWith('@')) continue
  const kept = readdirSync(join(appDir, 'node_modules', scope)).filter((c) =>
    seen.has(`${scope}/${c}`)
  )
  for (const c of readdirSync(join(appDir, 'node_modules', scope)))
    if (!kept.includes(c))
      rmSync(join(appDir, 'node_modules', scope, c), { recursive: true, force: true })
}

// 2) 探针入口：复刻 pi.ts 的装载通道（CJS + new Function import + 裸名）
writeFileSync(
  join(appDir, 'package.json'),
  JSON.stringify({ name: 'takeone-asar-probe', version: '0.0.0', main: 'main.cjs' }, null, 2)
)
writeFileSync(
  join(appDir, 'main.cjs'),
  String.raw`'use strict'
const { app, writeFileSync } = (() => {
  const a = require('electron').app
  return { app: a, writeFileSync: require('fs').writeFileSync }
})()
const RESULT = '__RESULT__'
const out = { node: process.versions.node, electron: process.versions.electron, asar: {}, importOk: false }
const nativeImport = new Function('s', 'return import(s)')
async function probe(name) {
  const t = Date.now()
  try {
    const m = await nativeImport(name)
    const keys = Object.keys(m).slice(0, 8)
    return { ok: true, ms: Date.now() - t, keys, count: Object.keys(m).length }
  } catch (e) {
    return { ok: false, ms: Date.now() - t, code: e && e.code, message: String((e && e.message) || e).split('\n')[0] }
  }
}
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  out.asar.isAsar = __dirname.includes('.asar')
  out.asar.resolvePkgJson = (() => {
    try { return require.resolve('@earendil-works/pi-agent-core/package.json') } catch (e) { return 'ERR:' + (e.code || e.message) }
  })()
  out.piAgentCore = await probe('@earendil-works/pi-agent-core')
  out.piAi = await probe('@earendil-works/pi-ai')
  out.piAiApi = await probe('@earendil-works/pi-ai/api/openai-completions')
  out.importOk = out.piAgentCore.ok && out.piAi.ok && out.piAiApi.ok
  console.log('PROBE_RESULT ' + JSON.stringify(out))
  try { writeFileSync(RESULT, JSON.stringify(out, null, 2)) } catch (e) { console.log('write fail', e) }
  app.exit(out.importOk ? 0 : 1)
})
`.replace('__RESULT__', resultPath.replace(/'/g, ''))
)

// 3) 打包 asar（用仓库里的 @electron/asar，不联网）
const require2 = createRequire(join(repo, 'noop.js'))
const asar = require2('@electron/asar')
await asar.createPackage(appDir, asarPath)
console.log('asar packed:', (statSync(asarPath).size / 1048576).toFixed(1), 'MB at', asarPath)

// 4) 用仓库里的 electron 跑 app.asar
const electronExe = join(nm, 'electron', 'dist', 'electron.exe')
const env = {
  ...process.env,
  ELECTRON_ENABLE_LOGGING: '1',
  ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
}
delete env.ELECTRON_RUN_AS_NODE
const logFh = await import('node:fs').then((f) => f.openSync(logPath, 'w'))
const child = spawn(electronExe, [asarPath, '--no-sandbox', '--disable-gpu'], {
  cwd: work,
  env,
  stdio: ['ignore', logFh, logFh]
})
const code = await new Promise((res) => {
  const killer = setTimeout(() => {
    child.kill('SIGKILL')
    res('TIMEOUT')
  }, 120_000)
  child.on('exit', (c) => {
    clearTimeout(killer)
    res(c)
  })
  child.on('error', (e) => {
    clearTimeout(killer)
    res('SPAWN_ERR:' + e.message)
  })
})
console.log('electron exit:', code)
console.log('--- result ---')
console.log(existsSync(resultPath) ? readFileSync(resultPath, 'utf8') : 'NO result.json')
console.log('--- electron.log (tail) ---')
console.log(readFileSync(logPath, 'utf8').split('\n').slice(-25).join('\n'))

// 5) 收摊：68MB 的临时闭包与 asar 不留盘（result.json / electron.log 留着对账）
rmSync(appDir, { recursive: true, force: true })
rmSync(asarPath, { force: true })
console.log('cleaned:', appDir, asarPath)
