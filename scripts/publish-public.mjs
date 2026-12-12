// publish-public.mjs —— 把本仓按白名单组装成一份干净的开源快照
// 公开仓暴露的是整个仓库加全部历史，所以公开仓的树永远只由白名单决定。
// 首次用 --fresh 重开单根；之后默认增量追加，公开仓历史连续，普通 push 即可。
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const SELF = resolve(fileURLToPath(import.meta.url))
const ROOT = resolve(dirname(SELF), '..')
const DEFAULT_CONFIG = join(ROOT, 'scripts', 'public-repo.json')
const DEFAULT_OUT = '.publish-snapshot'
const MARKER = 'takeone-snapshot'

// 与启动页守卫同一组旧标识；拆开写，避免本文件自己被品牌门禁扫中
const LEGACY = new RegExp(`${'star'}${'say'}|${'\u661f'}${'\u8bed'}`, 'i')

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgho_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9]{32,}\b/
]

const TEXT_EXT = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'md',
  'html',
  'css',
  'scss',
  'yml',
  'yaml',
  'svg',
  'txt',
  'sh',
  'bat',
  'cmd',
  'hta',
  'toml'
])

function normalize(p) {
  return p.replace(/\\/g, '/')
}

function matchesRule(rel, raw) {
  const rule = normalize(raw)
  if (rule.endsWith('/')) return rel.startsWith(rule)
  return rel === rule
}

/** 命中即整体拒绝发布，不是静默跳过：漏掉的凭证必须被看见 */
export function isForbiddenPath(rel) {
  const p = normalize(rel)
  const base = p.slice(p.lastIndexOf('/') + 1).toLowerCase()
  if (/^\.env(\..+)?$/.test(base) && base !== '.env.example') return true
  if (/\.(p12|pfx|key|pem|mobileprovision|provisionprofile|keystore|jks|log)$/.test(base))
    return true
  if (/^(id_rsa|id_ed25519|credentials\.json|settings\.json|service-account\.json)$/.test(base))
    return true
  for (const dir of ['.workbuddy/', '.zcode/', '.playwright-cli/', 'dist-verify/', 'node_modules/'])
    if (p.includes(dir)) return true
  return false
}

/** 返回问题列表，空数组代表这份文本可以公开 */
export function textIssues(text) {
  const issues = []
  if (SECRET_PATTERNS.some((r) => r.test(text))) issues.push('疑似真实凭证')
  if (LEGACY.test(text)) issues.push('前项目标识残留')
  return issues
}

export function loadConfig(path = DEFAULT_CONFIG) {
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(raw.include) || raw.include.length === 0)
    throw new Error('白名单 include 不能为空')
  for (const key of ['exclude', 'required', 'review'])
    if (raw[key] !== undefined && !Array.isArray(raw[key]))
      throw new Error(`白名单 ${key} 必须是数组`)
  return {
    include: raw.include,
    exclude: raw.exclude ?? [],
    required: raw.required ?? [],
    review: raw.review ?? [],
    branch: raw.branch ?? 'main',
    sourceBranch: raw.sourceBranch ?? 'main',
    commitMessage: raw.commitMessage ?? 'release: open source snapshot'
  }
}

/** files 来自 git ls-files，天然排除本地未跟踪的敏感文件 */
export function selectFiles(files, cfg) {
  const selected = []
  const skipped = []
  const all = files.map(normalize).filter(Boolean)
  for (const rel of all) {
    if (!cfg.include.some((rule) => matchesRule(rel, rule))) {
      skipped.push(rel)
      continue
    }
    if (cfg.exclude.some((rule) => matchesRule(rel, rule))) {
      skipped.push(rel)
      continue
    }
    selected.push(rel)
  }
  const published = new Set(cfg.include.map((r) => normalize(r).replace(/\/$/, '')))
  const unpublished = [
    ...new Set(all.map((f) => (f.includes('/') ? f.slice(0, f.indexOf('/')) : f)))
  ]
    .filter((top) => !published.has(top))
    .sort()
  return { selected, skipped, unpublished }
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args[0]} 失败：${(r.stderr || '').trim()}`)
  return (r.stdout || '').trim()
}

function gitQuiet(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return r.status === 0 ? (r.stdout || '').trim() : ''
}

function gitTracked(cwd) {
  const r = spawnSync('git', ['ls-files', '-z'], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
  if (r.status !== 0) throw new Error(`读取已跟踪文件失败：${(r.stderr || '').trim()}`)
  return (r.stdout || '').split('\0').map(normalize).filter(Boolean)
}

function isTextFile(rel) {
  const p = normalize(rel)
  const base = p.slice(p.lastIndexOf('/') + 1)
  if (base.startsWith('.') || !base.includes('.')) return true
  return TEXT_EXT.has(base.slice(base.lastIndexOf('.') + 1).toLowerCase())
}

function withToken(raw, token) {
  if (!token || !/^https:\/\//.test(raw)) return raw
  try {
    const u = new URL(raw)
    u.username = 'x-access-token'
    u.password = token
    return u.toString()
  } catch {
    return raw
  }
}

function scrub(text, token) {
  let s = text || ''
  if (token) s = s.split(token).join('[REDACTED]')
  return s.replace(/https:\/\/[^/\s@]+@/g, 'https://[REDACTED]@')
}

function removeOut(out) {
  if (!existsSync(out)) return
  if (readdirSync(out).length > 0 && !existsSync(join(out, '.git', MARKER)))
    throw new Error(`目标目录非空且不是本脚本生成的快照：${out}`)
  rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}

/** 让工作树精确等于白名单：删掉多余文件，只复制变化的文件，并保留源 mtime 供下次快速判断 */
function syncWorktree(out, root, selected) {
  const wanted = new Set(selected)
  const prune = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (rel === '' && e.name === '.git') continue
      const r = rel ? `${rel}/${e.name}` : e.name
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        prune(p, r)
        if (readdirSync(p).length === 0) rmSync(p, { recursive: true, force: true })
      } else if (!wanted.has(r)) {
        rmSync(p, { force: true, maxRetries: 10, retryDelay: 150 })
      }
    }
  }
  prune(out, '')
  for (const rel of selected) {
    const src = join(root, rel)
    if (!existsSync(src) || !statSync(src).isFile()) continue
    const dest = join(out, rel)
    mkdirSync(dirname(dest), { recursive: true })
    const from = statSync(src)
    if (existsSync(dest)) {
      const to = statSync(dest)
      if (to.size === from.size && Math.abs(to.mtimeMs - from.mtimeMs) < 2) continue
    }
    copyFileSync(src, dest)
    utimesSync(dest, from.atime, from.mtime)
  }
}

/** 决定这次是重开单根，还是在公开仓已有历史后追加 */
function prepareRepo(opts, token) {
  const out = resolve(opts.out ?? join(opts.root, DEFAULT_OUT))
  const cloneUrl = opts.from || opts.repo || process.env.PUBLIC_REPO_URL || ''
  if (opts.fresh) {
    removeOut(out)
    mkdirSync(out, { recursive: true })
    git(['init', '-q'], out)
    return { out, mode: 'fresh' }
  }
  if (opts.push && cloneUrl) {
    removeOut(out)
    const r = spawnSync('git', ['clone', '--quiet', withToken(cloneUrl, token), out], {
      encoding: 'utf8'
    })
    if (r.status !== 0) throw new Error(`拉取公开仓失败：${scrub(r.stderr, token).trim()}`)
    writeFileSync(join(out, '.git', MARKER), 'generated by publish-public.mjs\n')
  }
  if (!existsSync(join(out, '.git'))) {
    mkdirSync(out, { recursive: true })
    git(['init', '-q'], out)
    return { out, mode: 'initial' }
  }
  const head = gitQuiet(['rev-parse', '--verify', 'HEAD'], out)
  return { out, mode: head ? 'incremental' : 'initial' }
}

function buildSnapshot(opts) {
  const cfg = loadConfig(opts.config)
  const root = opts.root
  const branch = opts.branch ?? cfg.branch
  const token = process.env.PUBLIC_REPO_TOKEN

  const current = gitQuiet(['rev-parse', '--abbrev-ref', 'HEAD'], root)
  if (opts.push && cfg.sourceBranch && current !== cfg.sourceBranch)
    throw new Error(`只能从 ${cfg.sourceBranch} 发布，当前分支是 ${current}`)

  const dirty = gitQuiet(['status', '--porcelain'], root)
  if (dirty) {
    if (opts.push) throw new Error('工作区有未提交改动，先把改动提交到发布分支再同步')
    console.warn('[publish-public] 注意：工作区有未提交改动，本次快照会包含这些内容')
  }

  const tracked = gitTracked(root)
  const { selected, unpublished } = selectFiles(tracked, cfg)

  for (const rule of cfg.include) {
    const p = normalize(rule).replace(/\/$/, '')
    if (!existsSync(join(root, p))) throw new Error(`白名单条目不存在：${rule}`)
  }
  for (const rule of cfg.required) {
    const key = normalize(rule).replace(/\/$/, '')
    if (!selected.some((f) => f === key || f.startsWith(key + '/')))
      throw new Error(`白名单漏了必需条目：${rule}`)
  }

  const issues = []
  for (const rel of selected) {
    if (rel.includes('..') || rel.startsWith('/')) throw new Error(`可疑路径：${rel}`)
    if (isForbiddenPath(rel)) {
      issues.push(`${rel}: 敏感文件名`)
      continue
    }
    if (!isTextFile(rel)) continue
    let text
    try {
      text = readFileSync(join(root, rel), 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue
    const found = textIssues(text)
    if (found.length) issues.push(`${rel}: ${found.join('、')}`)
  }
  if (issues.length) throw new Error(`快照不允许发布：\n  ${issues.join('\n  ')}`)

  const { out, mode } = prepareRepo(opts, token)
  syncWorktree(out, root, selected)
  writeFileSync(join(out, '.git', MARKER), 'generated by publish-public.mjs\n')
  git(['add', '-A'], out)

  const changed = gitQuiet(['status', '--porcelain'], out)
  const name = process.env.PUBLIC_COMMIT_NAME || 'LUXI'
  const email = process.env.PUBLIC_COMMIT_EMAIL || 'luxi@users.noreply.github.com'
  const source = process.env.PUBLIC_COMMIT_SOURCE || gitQuiet(['rev-parse', 'HEAD'], root)
  if (changed) {
    const args = [
      '-c',
      `user.name=${name}`,
      '-c',
      `user.email=${email}`,
      'commit',
      '-q',
      '-m',
      cfg.commitMessage
    ]
    if (source) args.push('-m', `TakeOne-Source: ${source}`)
    git(args, out)
  }
  git(['branch', '-M', branch], out)
  const sha = git(['rev-parse', 'HEAD'], out)

  const label = mode === 'incremental' ? '增量追加' : '首次单根'
  console.log(`[publish-public] 模式：${label}`)
  console.log(
    `[publish-public] 选中 ${selected.length} 个文件，未公开顶层条目：${unpublished.join(', ') || '无'}`
  )
  if (cfg.review.length)
    console.log(`[publish-public] 发布前请人工过一遍：${cfg.review.join(', ')}`)
  console.log('[publish-public] 敏感文件、凭证特征与品牌纯净检查通过')
  console.log(`[publish-public] 快照目录：${out}`)
  console.log(`[publish-public] 提交：${sha}（${branch}）${changed ? '' : '，内容无变化'}`)

  if (opts.push) {
    const repoUrl = opts.repo || process.env.PUBLIC_REPO_URL
    if (!repoUrl) throw new Error('缺公开仓地址：用 --repo 或 PUBLIC_REPO_URL 指定')
    const url = withToken(repoUrl, token)
    const args = ['-C', out, 'push']
    if (mode === 'fresh') args.push('--force')
    args.push(url, `HEAD:refs/heads/${branch}`)
    const r = spawnSync('git', args, { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`推送失败：${scrub(r.stderr, token).trim()}`)
    console.log(`[publish-public] 已同步到公开仓（${mode === 'fresh' ? '重写历史' : '增量推送'}）`)
  } else {
    console.log('[publish-public] 预检完成，未推送。发布需显式 --push --yes')
  }
  return { selected, unpublished, out, sha, mode }
}

function main() {
  const args = process.argv.slice(2)
  const opts = { root: ROOT, config: DEFAULT_CONFIG, push: false, yes: false, fresh: false }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--push') opts.push = true
    else if (a === '--yes') opts.yes = true
    else if (a === '--fresh') opts.fresh = true
    else if (a === '--dry-run') opts.push = false
    else if (a === '--out') opts.out = args[++i]
    else if (a === '--config') opts.config = resolve(args[++i])
    else if (a === '--repo') opts.repo = args[++i]
    else if (a === '--from') opts.from = args[++i]
    else if (a === '--branch') opts.branch = args[++i]
    else if (a === '--root') opts.root = resolve(args[++i])
    else throw new Error(`未知参数：${a}`)
  }
  if (opts.push && !opts.yes) throw new Error('推公开仓前必须显式加 --yes')
  if (opts.push && !(opts.repo || opts.from || process.env.PUBLIC_REPO_URL))
    throw new Error('缺公开仓地址：用 --repo 或 PUBLIC_REPO_URL 指定')
  buildSnapshot(opts)
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  try {
    main()
  } catch (e) {
    console.error(`[publish-public] FAIL: ${e.message}`)
    process.exit(1)
  }
}
