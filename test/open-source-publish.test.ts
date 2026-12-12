/**
 * 开源快照守卫：公开仓可见性 = 整个仓库 + 全部历史，所以公开范围必须由白名单决定，
 * 每次同步只能有一段单根历史。这里把忽略规则、白名单、CI 凭据与实际预演都钉住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'

const ROOT = join(import.meta.dirname, '..')
const scriptPath = join(ROOT, 'scripts/publish-public.mjs')
const configPath = join(ROOT, 'scripts/public-repo.json')
const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
  include: string[]
  exclude: string[]
  required: string[]
  review: string[]
  branch: string
}
const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8')
const workflow = readFileSync(join(ROOT, '.github/workflows/publish-public.yml'), 'utf8')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

type PubCfg = {
  include: string[]
  exclude: string[]
  required: string[]
  review: string[]
  branch: string
  commitMessage: string
}
type Pub = {
  isForbiddenPath: (p: string) => boolean
  textIssues: (t: string) => string[]
  loadConfig: (p?: string) => PubCfg
  selectFiles: (
    files: string[],
    cfg: Pick<PubCfg, 'include' | 'exclude'>
  ) => { selected: string[]; skipped: string[]; unpublished: string[] }
}

const href = pathToFileURL(scriptPath).href
async function mod(): Promise<Pub> {
  return (await import(href)) as unknown as Pub
}

function miniConfig(dir: string, include: string[], required: string[] = []): string {
  const p = join(dir, 'cfg.json')
  writeFileSync(
    p,
    JSON.stringify({
      include,
      exclude: [],
      required,
      review: [],
      branch: 'main',
      commitMessage: 'test snapshot'
    })
  )
  return p
}

test('凭证忽略规则：真值不入库，示例放行，快照目录不进仓', () => {
  const lines = ignore.split(/\r?\n/)
  for (const rule of [
    '.env',
    '.env.*',
    '!.env.example',
    '*.p12',
    '*.pfx',
    '*.key',
    '*.pem',
    '*.mobileprovision',
    '.publish-snapshot/'
  ])
    assert.ok(lines.includes(rule), `.gitignore 缺 ${rule}`)
  assert.ok(lines.indexOf('.env.*') < lines.indexOf('!.env.example'), '放行规则必须在忽略规则之后')
  assert.ok(lines.includes('.workbuddy/'), '既有内部目录忽略不能丢')
})

test('白名单：保守默认只公开产品代码与配置，内部文档和 CI 留私有', () => {
  const include = new Set(config.include)
  for (const p of [
    'src/',
    'test/',
    'mcp/',
    'resources/',
    'build/',
    'config/',
    'package.json',
    'README.md'
  ])
    assert.ok(include.has(p), `公开范围缺 ${p}`)
  for (const p of [
    'AGENT.md',
    'PLAN-SKILL-BASE.md',
    'docs/',
    '.github/',
    '.vscode/',
    'dev.cmd',
    'start.bat'
  ])
    assert.equal(include.has(p), false, `${p} 不该默认公开`)
  assert.ok(config.review.includes('README.md'))
  for (const rule of config.include)
    assert.ok(existsSync(join(ROOT, rule.replace(/\/$/, ''))), `白名单条目不存在：${rule}`)
})

test('白名单过滤：真实已跟踪文件里不带内部文档，未公开清单可见', async () => {
  const r = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0)
  const tracked = String(r.stdout).trim().split(/\r?\n/).filter(Boolean)
  const m = await mod()
  const { selected, unpublished } = m.selectFiles(tracked, m.loadConfig())
  assert.ok(selected.length > 300, `选中文件太少：${selected.length}`)
  for (const f of selected) {
    for (const bad of [
      'AGENT.md',
      'PLAN-SKILL-BASE.md',
      'docs/',
      '.github/',
      '.vscode/',
      '.workbuddy/'
    ])
      assert.equal(f.startsWith(bad), false, `${f} 不该公开`)
  }
  assert.ok(selected.includes('src/renderer/index.html'))
  assert.ok(unpublished.includes('AGENT.md'))
  assert.ok(unpublished.includes('docs'))
})

test('安全扫描：敏感文件名、凭证特征与旧标识都不能混进快照', async () => {
  const m = await mod()
  for (const p of [
    '.env.local',
    'config/prod.p12',
    'certs/id_rsa',
    'sign/foo.mobileprovision',
    'settings.json'
  ])
    assert.equal(m.isForbiddenPath(p), true, `${p} 应被拦下`)
  for (const p of ['.env.example', 'package.json', 'src/shared/project-schema.ts'])
    assert.equal(m.isForbiddenPath(p), false, `${p} 不该被误伤`)
  const pem = '-----BEGIN ' + 'PRIVATE KEY-----'
  const pat = 'ghp_' + 'a'.repeat(30)
  const longKey = 'sk-' + 'b'.repeat(40)
  assert.ok(m.textIssues(pem).some((s) => s.includes('凭证')))
  assert.ok(m.textIssues(pat).some((s) => s.includes('凭证')))
  assert.ok(m.textIssues(longKey).some((s) => s.includes('凭证')))
  assert.deepEqual(m.textIssues('const answer = 42'), [])
})

test('预演：只复制白名单文件、生成单根提交，且默认不推送', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'takeone-publish-'))
  try {
    const cfg = miniConfig(tmp, ['package.json', 'src/shared/project-schema.ts'], ['package.json'])
    const out = join(tmp, 'snapshot')
    const run = (): SpawnSyncReturns<string> =>
      spawnSync(process.execPath, [scriptPath, '--dry-run', '--config', cfg, '--out', out], {
        cwd: ROOT,
        encoding: 'utf8'
      })
    const r = run()
    assert.equal(r.status, 0, String(r.stderr))
    assert.ok(existsSync(join(out, 'package.json')))
    assert.ok(existsSync(join(out, 'src/shared/project-schema.ts')))
    assert.equal(existsSync(join(out, 'AGENT.md')), false)
    assert.equal(existsSync(join(out, '.git', 'takeone-snapshot')), true)
    const count = spawnSync('git', ['-C', out, 'rev-list', '--count', 'HEAD'], {
      encoding: 'utf8'
    })
    assert.equal(String(count.stdout).trim(), '1', '公开仓历史必须只有一个提交')
    const branch = spawnSync('git', ['-C', out, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8'
    })
    assert.equal(String(branch.stdout).trim(), 'main')
    assert.match(String(r.stdout), /预检完成，未推送/)
    assert.equal(run().status, 0, '同一快照目录应当被安全重建')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('增量同步：首次单根，之后追加提交，删除的文件也从公开树里消失', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'takeone-incremental-'))
  try {
    const src = join(tmp, 'src')
    mkdirSync(join(src, 'src'), { recursive: true })
    writeFileSync(join(src, 'package.json'), '{\n  "name": "fixture"\n}\n')
    writeFileSync(join(src, 'src', 'a.ts'), 'export const a = 1\n')
    const g = (args: string[]): void => {
      const r = spawnSync('git', args, { cwd: src, encoding: 'utf8' })
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
    }
    g(['init', '-q'])
    g(['add', '-A'])
    g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'])
    const cfg = join(tmp, 'cfg.json')
    writeFileSync(
      cfg,
      JSON.stringify({
        include: ['package.json', 'src/'],
        exclude: [],
        required: ['package.json'],
        review: [],
        branch: 'main',
        sourceBranch: 'main',
        commitMessage: 'sync snapshot'
      })
    )
    const out = join(tmp, 'snap')
    const run = (): SpawnSyncReturns<string> =>
      spawnSync(process.execPath, [scriptPath, '--config', cfg, '--root', src, '--out', out], {
        encoding: 'utf8'
      })
    const count = (): string =>
      String(
        spawnSync('git', ['-C', out, 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).stdout
      ).trim()
    const rev = (ref: string): string =>
      String(spawnSync('git', ['-C', out, 'rev-parse', ref], { encoding: 'utf8' }).stdout).trim()

    const first = run()
    assert.equal(first.status, 0, String(first.stderr))
    assert.match(String(first.stdout), /首次单根/)
    assert.equal(count(), '1')
    const firstSha = rev('HEAD')

    writeFileSync(join(src, 'src', 'a.ts'), 'export const a = 2\n')
    writeFileSync(join(src, 'src', 'b.ts'), 'export const b = 1\n')
    g(['add', '-A'])
    g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'update'])
    const second = run()
    assert.equal(second.status, 0, String(second.stderr))
    assert.match(String(second.stdout), /增量追加/)
    assert.equal(count(), '2')
    assert.equal(rev('HEAD~1'), firstSha, '第二次必须接在上一次公开提交之后')
    const content = spawnSync('git', ['-C', out, 'show', 'HEAD:src/a.ts'], { encoding: 'utf8' })
    assert.equal(String(content.stdout).trim(), 'export const a = 2')

    rmSync(join(src, 'src', 'b.ts'))
    g(['add', '-A'])
    g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'drop b'])
    const third = run()
    assert.equal(third.status, 0, String(third.stderr))
    assert.notEqual(
      spawnSync('git', ['-C', out, 'cat-file', '-e', 'HEAD:src/b.ts']).status,
      0,
      '源仓删掉的文件也要从公开树里消失'
    )

    const fresh = spawnSync(
      process.execPath,
      [scriptPath, '--fresh', '--config', cfg, '--root', src, '--out', out],
      { encoding: 'utf8' }
    )
    assert.equal(fresh.status, 0, String(fresh.stderr))
    assert.equal(count(), '1', '--fresh 要重新开单根')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('强推必须二次确认，且缺公开仓地址时直接失败', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'takeone-push-guard-'))
  try {
    const cfg = miniConfig(tmp, ['package.json'])
    const out = join(tmp, 'snap')
    const bad = spawnSync(process.execPath, [scriptPath, '--push', '--config', cfg, '--out', out], {
      cwd: ROOT,
      encoding: 'utf8'
    })
    assert.notEqual(bad.status, 0)
    assert.match(String(bad.stderr) + String(bad.stdout), /--yes/)
    const noRepo = spawnSync(
      process.execPath,
      [scriptPath, '--push', '--yes', '--config', cfg, '--out', out],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, PUBLIC_REPO_URL: '', PUBLIC_REPO_TOKEN: '' }
      }
    )
    assert.notEqual(noRepo.status, 0)
    assert.match(String(noRepo.stderr) + String(noRepo.stdout), /公开仓地址/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('CI 与文档：默认只预检，凭据不落仓，口径同步', () => {
  assert.match(workflow, /workflow_dispatch/)
  assert.match(workflow, /default: false/)
  assert.match(workflow, /fetch-depth: 1/)
  assert.match(workflow, /inputs\.publish == true/)
  assert.match(workflow, /secrets\.PUBLIC_REPO_TOKEN/)
  assert.match(workflow, /vars\.PUBLIC_REPO_URL/)
  assert.match(workflow, /--push --yes/)
  assert.match(workflow, /reset/)
  assert.match(workflow, /--fresh/)
  assert.equal(/ghp_[A-Za-z0-9]{20,}/.test(workflow), false)
  assert.equal(pkg.scripts['publish:public'], 'node scripts/publish-public.mjs --dry-run')
  const emojiGuard = readFileSync(join(ROOT, 'scripts/verify-emoji.mjs'), 'utf8')
  const eslintCfg = readFileSync(join(ROOT, 'eslint.config.mjs'), 'utf8')
  assert.ok(emojiGuard.includes("'.publish-snapshot'"), '预演快照是生成物，不该参与 emoji 门禁')
  assert.ok(eslintCfg.includes('.publish-snapshot'), 'eslint 也要忽略预演快照')
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const agent = readFileSync(join(ROOT, 'AGENT.md'), 'utf8')
  for (const doc of [readme, agent]) {
    assert.ok(doc.includes('scripts/public-repo.json'))
    assert.ok(doc.includes('publish-public.yml'))
  }
})
