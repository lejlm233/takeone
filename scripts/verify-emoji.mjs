// verify-emoji.mjs —— 启镜门禁：全工程禁 emoji（含按钮文案/toast/预制卡文本）
// 用法：node scripts/verify-emoji.mjs（exit 0 = 干净，exit 1 = 命中即列出文件与行号）
// 规则：扫描源码/文档里的 Emoji（含符号类 ⚠、© 等 Extended_Pictographic），图标一律用 @tabler/icons-react。
// 排除：node_modules / out / dist / resources / clone-cindy 与开源快照预演目录（生成物与第三方产物不归本门禁管）。
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const SELF = 'scripts/verify-emoji.mjs' // 本门禁自己的注释里带示例字符，排除自身
const SKIP_DIRS = new Set([
  'node_modules',
  'out',
  'dist',
  'resources',
  'build',
  '.git',
  '.vscode',
  '.publish-snapshot',
  '.workbuddy',
  'clone-cindy'
])
const SCAN_EXT = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.md',
  '.yaml',
  '.yml'
])
const SCAN_FILES = new Set(['.gitignore', '.prettierrc.yaml'])

function isEmojiLine(line) {
  for (const ch of line) {
    const cp = ch.codePointAt(0)
    if (cp === 0xfe0f || cp === 0x200d) return true // 变体选择符 / ZWJ
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return true // 区域指示符（旗帜）
    if (isPictographic(cp)) return true
  }
  return false
}

// 轻量按码位区间判断 Extended_Pictographic（取自 Unicode 属性的主区间，避免依赖 ICU）
function isPictographic(cp) {
  return (
    (cp >= 0x00a9 && cp <= 0x00a9) || // ©
    (cp >= 0x00ae && cp <= 0x00ae) || // ®
    (cp >= 0x203c && cp <= 0x203c) ||
    (cp >= 0x2049 && cp <= 0x2049) ||
    (cp >= 0x2122 && cp <= 0x2122) || // ™
    (cp >= 0x2139 && cp <= 0x2139) ||
    (cp >= 0x2194 && cp <= 0x21aa) ||
    (cp >= 0x231a && cp <= 0x231b) ||
    (cp >= 0x2328 && cp <= 0x2328) ||
    (cp >= 0x23cf && cp <= 0x23cf) ||
    (cp >= 0x23e9 && cp <= 0x23fa) ||
    (cp >= 0x24c2 && cp <= 0x24c2) ||
    (cp >= 0x25aa && cp <= 0x25fe) ||
    (cp >= 0x2600 && cp <= 0x27bf) || // ⚠ ☀ ✂ … 常用符号区
    (cp >= 0x2934 && cp <= 0x2935) ||
    (cp >= 0x2b00 && cp <= 0x2bff) || // ⭐ ➡ ⬛
    (cp >= 0x3030 && cp <= 0x3030) ||
    (cp >= 0x303d && cp <= 0x303d) ||
    (cp >= 0x3297 && cp <= 0x3297) ||
    (cp >= 0x3299 && cp <= 0x3299) ||
    (cp >= 0x1f000 && cp <= 0x1faff) || // 主 emoji 区
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x1fa70 && cp <= 0x1faff)
  )
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) yield* walk(p)
    else yield p
  }
}

const hits = []
for (const p of walk(ROOT)) {
  const base = p.split(/[\\/]/).pop()
  const ext = p.slice(p.lastIndexOf('.'))
  if (!SCAN_EXT.has(ext) && !SCAN_FILES.has(base)) continue
  if (base === 'package-lock.json') continue
  if (relative(ROOT, p).replace(/\\/g, '/') === SELF) continue
  let text
  try {
    text = readFileSync(p, 'utf8')
  } catch {
    continue
  }
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (isEmojiLine(lines[i])) {
      hits.push(
        `${relative(ROOT, p).replace(/\\/g, '/')}:${i + 1}: ${lines[i].trim().slice(0, 80)}`
      )
    }
  }
}

if (hits.length > 0) {
  console.error(`[verify-emoji] FAIL: 命中 ${hits.length} 处 emoji（图标请用 @tabler/icons-react）`)
  for (const h of hits) console.error('  ' + h)
  process.exit(1)
}
console.log('[verify-emoji] OK: 全工程零 emoji')
