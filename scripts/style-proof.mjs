#!/usr/bin/env node
/**
 * 风格帧对照（FLASH.md v2 的验证工具）。规范：resources/lemo-styles/FLASH-SPEC.md 第六节。
 *
 * 题目固定（test/fixtures/style-proofs/brief.mjs）：7 秒两镜。我按手册写的参照页与 flash 的样张
 * 用同一份题目、同一个取帧点，同一秒的两张帧才可比——比的是「同一份手册，两个人照着做，像不像」。
 *
 *   node scripts/style-proof.mjs ref <slug>        参照帧：照 test/fixtures/style-proofs/<slug>.js 渲两帧
 *   node scripts/style-proof.mjs examples <slug>   范例自检：把手册第 6 节两段代码放进页面各渲一帧
 *   node scripts/style-proof.mjs flash <slug>      flash 样张：驱动应用里的内部 AI 按同一份手册与题目写两帧
 *                                                 （应用要在跑，模型配成 flash 档）
 *   node scripts/style-proof.mjs sheet <slug>      拼对照图（参照 | flash）
 *   node scripts/style-proof.mjs all <slug>        ref → flash → sheet
 *
 * 选项：--out <dir> 产物目录（缺省 <系统临时目录>/takeone-style-proofs/<slug>，不进仓库）
 *       --tag <名>  flash 样张的工程名后缀（回修后重验用，免得去删旧工程）
 *       --minutes N 等 flash 的上限（缺省 20）
 *
 * flash 样张会在工程目录里建一个 `_flashproof-<slug>[-<tag>]` 工程并打开它（监视器会切过去）；
 * 这些工程不自动删——要清就人来清。事件日志落在产物目录的 events.jsonl。
 */
import fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadChromium, launch, serve, openPage, args } from '../resources/motion-showreel/scripts/lib/browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STYLES = path.join(ROOT, 'resources', 'lemo-styles', 'styles');
const PROOFS = path.join(ROOT, 'test', 'fixtures', 'style-proofs');
const STARTER = path.join(ROOT, 'resources', 'motion-showreel', 'assets', 'starter');

const USAGE = `用法：
  node scripts/style-proof.mjs ref|examples|flash|sheet|all <slug> [--out <dir>] [--tag <名>] [--minutes N]`;

function fail(msg) {
  console.error(`[FAIL] ${msg}`);
  process.exit(1);
}

const { pos, opt } = args(process.argv.slice(2));
const MODE = pos[0];
const slug = pos[1];
if (!['ref', 'examples', 'flash', 'sheet', 'all'].includes(MODE) || !slug) {
  console.error(USAGE);
  process.exit(1);
}
if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) fail(`slug 不像风格目录名：${slug}`);
if (!fs.existsSync(path.join(STYLES, slug))) fail(`风格库里没有 ${slug}`);

const brief = await import(pathToFileURL(path.join(PROOFS, 'brief.mjs')).href);
const outDir = path.resolve(
  typeof opt.out === 'string' ? opt.out : path.join(tmpdir(), 'takeone-style-proofs'),
  slug
);
const file = (name) => path.join(outDir, name);
fs.mkdirSync(outDir, { recursive: true });

// ───────────────────────── 渲染：与出片机同一套浏览器与取帧方式 ─────────────────────────

let browser = null;
async function theBrowser(projectDir) {
  browser ??= await launch(await loadChromium(projectDir ?? ROOT));
  return browser;
}

/** 按 brief.AT 取帧：与 render.mjs 的 shoot() 同口径（先 render(t)，再截画幅区域） */
async function capture(studioDir) {
  const { w, h } = brief.SIZE;
  const b = await theBrowser(studioDir);
  const { server, port } = await serve(path.resolve(studioDir));
  try {
    const page = await openPage(b, { port, rel: 'index.html', w, h });
    const shots = [];
    for (const t of brief.AT) {
      try {
        await page.evaluate(async (t) => {
          await window.render(t);
        }, t);
      } catch (e) {
        fail(`${path.basename(path.resolve(studioDir))} 的 render(${t}) 报错：${String(e.message).split('\n')[0]}`);
      }
      shots.push({
        t,
        buf: await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: w, height: h } })
      });
    }
    await page.close();
    return shots;
  } finally {
    server.close();
  }
}

function save(shots, prefix) {
  const files = [];
  shots.forEach((s, i) => {
    const f = file(`${prefix}-${i + 1}.png`);
    fs.writeFileSync(f, s.buf);
    files.push(f);
  });
  return files;
}

/** 拼图：cells = [{ buf, label, side: 'ref' | 'flash' }] */
async function sheet(cells, to, { cols = 2, cellW = 960 } = {}) {
  const rows = Math.ceil(cells.length / cols);
  const cellH = Math.round((cellW * brief.SIZE.h) / brief.SIZE.w);
  const pad = 8;
  const page = await (await theBrowser()).newPage({ viewport: { width: cols * (cellW + pad) + pad, height: 200 } });
  await page.setContent(
    `<style>
      body{margin:0;background:#141414;font:600 15px/1.3 "Microsoft YaHei","PingFang SC",system-ui,sans-serif;color:#eee}
      main{display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:${pad}px;padding:${pad}px}
      figure{margin:0}img{width:${cellW}px;height:${cellH}px;display:block;background:#000}
      figcaption{height:24px;padding:5px 2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .ref figcaption{color:#8FD3FF}.flash figcaption{color:#FFB86B}
    </style><main>${cells
      .map(
        (c) =>
          `<figure class="${c.side ?? ''}"><img src="data:image/png;base64,${c.buf.toString('base64')}"><figcaption>${c.label}</figcaption></figure>`
      )
      .join('')}</main>`
  );
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: to, fullPage: true });
  await page.close();
  return { to, rows };
}

/** 包一页：把一个「导出 DUR 与 draw(ctx,W,H,t,{kit,motion})」的模块挂成 render(t) 契约 */
function wrapperPage(mod) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>style proof</title>
<style>html,body{margin:0;background:#000;overflow:hidden}canvas{display:block}</style></head>
<body><canvas id="stage"></canvas>
<script type="module">
import { stageSize, setupCanvas } from './motion.js';
import * as motion from './motion.js';
import * as kit from './kit.js';
import { DUR, draw } from './${mod}';
const { W, H } = stageSize();
const ctx = setupCanvas(document.getElementById('stage'), W, H);
kit.prewarm();
window.DUR = DUR;
window.render = async t => { ctx.save(); await draw(ctx, W, H, t, { kit, motion }); ctx.restore(); };
await window.render(0);
window.READY = true;
</script></body></html>`;
}

function copyLib(studio) {
  fs.mkdirSync(studio, { recursive: true });
  for (const n of ['motion.js', 'kit.js']) fs.copyFileSync(path.join(STARTER, n), path.join(studio, n));
}

// ───────────────────────── ref：参照帧 ─────────────────────────

async function refFrames() {
  const pageFile = path.join(PROOFS, `${slug}.js`);
  if (!fs.existsSync(pageFile)) fail(`缺参照页 ${pageFile}：先按手册写一版（导出 DUR 与 draw）`);
  const mod = await import(pathToFileURL(pageFile).href);
  if (typeof mod.draw !== 'function') fail(`${slug}.js 要导出 draw(ctx, W, H, t, { kit, motion })`);
  const studio = file('ref');
  copyLib(studio);
  fs.copyFileSync(pageFile, path.join(studio, 'proof.js'));
  fs.writeFileSync(path.join(studio, 'index.html'), wrapperPage('proof.js'));
  const files = save(await capture(studio), 'ref');
  await sheet(
    files.map((f, i) => ({ buf: fs.readFileSync(f), label: `参照 · 镜 ${i + 1} · ${brief.AT[i]}s` })),
    file('ref-sheet.png')
  );
  console.log(`[ok] 参照帧：${files.join('  ')}\n  拼图 ${file('ref-sheet.png')}`);
}

// ───────────────────────── examples：手册范例自检 ─────────────────────────

/** 范例代码里那个入参为 t 的函数叫什么（规范：每段一个函数） */
function fnName(code, label) {
  const m =
    /^(?:export\s+)?(?:async\s+)?function\s+([\w$]+)\s*\(/m.exec(code) ??
    /^(?:export\s+)?(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/m.exec(code);
  if (!m) fail(`${label} 里找不到函数声明（规范：每段范例是一个入参为 t 的函数）`);
  return m[1];
}

async function exampleFrames() {
  const md = fs.readFileSync(path.join(STYLES, slug, 'FLASH.md'), 'utf8');
  const at6 = md.indexOf('\n## 6 范例\n');
  const at7 = md.indexOf('\n## 7 融合接口\n');
  if (at6 < 0 || at7 < at6) fail(`${slug}/FLASH.md 不是 v2 结构（缺第 6 / 7 节）`);
  const blocks = [...md.slice(at6, at7).matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (blocks.length !== 2) fail(`${slug}/FLASH.md 第 6 节要恰好两段代码（现在 ${blocks.length} 段）`);
  const names = blocks.map((code, i) => fnName(code, `例 ${i + 1}`));
  const motionNames = Object.keys(await import(pathToFileURL(path.join(STARTER, 'motion.js')).href));
  const studio = file('examples');
  copyLib(studio);
  fs.writeFileSync(
    path.join(studio, 'index.html'),
    `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>examples</title>
<style>html,body{margin:0;background:#000;overflow:hidden}canvas{display:block}</style></head>
<body><canvas id="stage"></canvas>
<script type="module">
import { ${motionNames.join(', ')} } from './motion.js';
import * as motion from './motion.js';
import * as kit from './kit.js';
const { W, H } = stageSize();
const ctx = setupCanvas(document.getElementById('stage'), W, H);
const U = Math.min(W, H) / 1080;
kit.prewarm();
${blocks[0]}
${blocks[1]}
const t1 = ${brief.SHOTS[1].t0};
const pick = t => (t < t1 ? ${names[0]}(t) : ${names[1]}(t - t1));
window.DUR = ${brief.DUR};
window.render = t => { ctx.save(); pick(t); ctx.restore(); };
window.render(0);
window.READY = true;
</script></body></html>`
  );
  const files = save(await capture(studio), 'ex');
  await sheet(
    files.map((f, i) => ({ buf: fs.readFileSync(f), label: `手册范例 ${i + 1}（${names[i]}）· ${brief.AT[i]}s` })),
    file('examples-sheet.png')
  );
  console.log(`[ok] 范例自检：${files.join('  ')}\n  拼图 ${file('examples-sheet.png')}`);
}

// ───────────────────────── flash：驱动应用里的内部 AI ─────────────────────────

/** 回环端口：主进程每次启动写到 <userData>/loopback-port.txt；TK_BASE / TK_PORT 可直指 */
function discoverBase() {
  const base = process.env.TK_BASE?.trim();
  if (base) return base.replace(/\/+$/, '');
  const port = process.env.TK_PORT?.trim();
  if (port) return `http://127.0.0.1:${port}`;
  const userDirs = [];
  if (process.platform === 'win32' && process.env.APPDATA) userDirs.push(path.join(process.env.APPDATA, 'takeone'));
  else if (process.platform === 'darwin') userDirs.push(path.join(homedir(), 'Library', 'Application Support', 'takeone'));
  else userDirs.push(path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), '.config'), 'takeone'));
  for (const d of userDirs) {
    try {
      const n = fs.readFileSync(path.join(d, 'loopback-port.txt'), 'utf8').trim();
      if (/^\d+$/.test(n)) return `http://127.0.0.1:${n}`;
    } catch {
      // 下一处
    }
  }
  return null;
}

async function api(base, p, body) {
  const r = await fetch(base + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${p} → ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const ts = () => new Date().toISOString().slice(11, 19);
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 150);
/** 事件流的一行摘要：只留能看出「读了手册没有、写了哪份文件、卡在哪」的几类 */
function lineOf(f) {
  const who = f.role ? `[${f.role}] ` : '';
  switch (f.type) {
    case 'run_started':
      return `${f.provider}/${f.model} · 工具 ${f.tools.length} 条`;
    case 'tool_call':
      return `${who}${f.tool} ${one(JSON.stringify(f.args ?? {}))}`;
    case 'tool_result':
      return `${who}${f.tool} ${f.ok ? 'OK' : 'ERR'} ${one(f.text)}`;
    case 'assistant_text':
      return `${who}${one(f.text)}`;
    case 'delegate_start':
      return `→ ${f.role}：${one(f.task)}`;
    case 'delegate_end':
      return `← ${f.role} ${f.ok ? '交回' : '没交回'}：${one(f.text)}`;
    case 'approval_required':
      return `要点头：${f.tool} ${one(JSON.stringify(f.args ?? {}))}`;
    case 'approval_resolved':
      return `${f.tool} → ${f.decision}`;
    case 'error':
      return `错误：${one(f.message ?? f.text)}`;
    case 'run_finished':
      return `${f.status} · 回合 ${f.turns} · 工具 ${f.toolCalls} · tokens ${f.tokens} · $${f.costUsd}`;
    default:
      return '';
  }
}

/** 给 flash 的指令：与真实使用同一口径——点名风格，让它自己读手册；题目两边共用 */
function flashPrompt() {
  return [
    `风格帧验证：按内置风格库里的「${slug}」出两镜画面（只做画面：不做配音、配乐、音效，不出片，不交审核）。`,
    `用 read_ref（extension 填 builtin-styles）读 styles/${slug}/FLASH.md，它是实现权威，照它实现。`,
    '',
    brief.BRIEF,
    '',
    '画面写完、预览能播就结束，并用一两句话汇报：画面用了手册里的哪些分层与技法。'
  ].join('\n');
}

/** 应用里「还占着」的两个状态：事件流断了也靠它收口 */
const LIVE = new Set(['running', 'waiting_approval']);

async function flashFrames() {
  const base = discoverBase();
  if (!base) fail('找不到回环端口：先 npm start，或用 TK_BASE=http://127.0.0.1:<port> 指定');
  const agent = await api(base, '/agent/status');
  // 只有「在跑 / 等点头」算占着：done / failed / cancelled 是上一条 run 的收尾态，停在那儿不走
  if (LIVE.has(agent.state)) fail(`应用里有会话在跑（${agent.state}），等它结束再来`);
  // 跑的还是旧代码就别白烧一轮：提示词没换成「手册优先」= 应用没重启
  const ext = await api(base, '/extensions').catch(() => []);
  if (!JSON.stringify(ext).includes('实现手册'))
    fail('应用跑的还是旧代码（参考库说明里没有「实现手册」）：重启应用后再验');

  const name = `_flashproof-${slug}${typeof opt.tag === 'string' ? `-${opt.tag}` : ''}`;
  const created = await api(base, '/projects', {
    name,
    format: 'explainer',
    size: `${brief.SIZE.w}x${brief.SIZE.h}`,
    style: { slug }
  });
  const dir = created?.current?.dir;
  if (!dir) fail(`建完工程没拿到 current.dir：${JSON.stringify(created).slice(0, 300)}`);
  await api(base, '/projects/open', { dir });
  const log = file(`events${typeof opt.tag === 'string' ? `-${opt.tag}` : ''}.jsonl`);
  fs.writeFileSync(log, '');
  console.log(`${ts()} 工程 ${dir}\n${ts()} 后端 ${base} · ${agent.provider}/${agent.model} · 事件日志 ${log}`);

  const controller = new AbortController();
  let finished = null;
  const approvals = [];
  // 事件流：与 film-smoke 同一套——只看，不替 AI 做内容；出片一律不放行
  ;(async () => {
    try {
      const res = await fetch(`${base}/agent/events?after=${agent.lastSeq ?? 0}`, { signal: controller.signal });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          for (const l of chunk.split('\n')) {
            if (!l.startsWith('data:')) continue;
            let f;
            try {
              f = JSON.parse(l.slice(5).trim());
            } catch {
              continue;
            }
            fs.appendFileSync(log, JSON.stringify(f) + '\n');
            const text = lineOf(f);
            if (text && !['turn_end', 'text_delta', 'tool_result'].includes(f.type)) console.log(`${ts()} #${String(f.seq).padStart(4)} ${f.type.padEnd(17)} ${text}`);
            else if (f.type === 'tool_result' && f.ok === false) console.log(`${ts()} #${String(f.seq).padStart(4)} tool_result       ${text}`);
            if (f.type === 'approval_required') {
              approvals.push(f.tool);
              try {
                await api(base, '/agent/approve', f.tool === 'run_build' || f.tool === 'run_long_film'
                  ? { callId: f.callId, decision: 'deny', note: '风格帧验证不出片：画面写完就结束' }
                  : { callId: f.callId, decision: 'approve', note: '风格帧验证放行' });
              } catch (e) {
                console.log(`${ts()} !! 审批失败：${e.message}`);
              }
            }
            if (f.type === 'run_finished') finished = f;
          }
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') console.log(`${ts()} !! 事件流断了：${e.message}`);
    }
  })();

  const started = await api(base, '/agent/run', { prompt: flashPrompt(), dir, role: 'supervisor' });
  console.log(`${ts()} run ${started.runId} 起跑`);
  const minutes = Number(opt.minutes ?? 20);
  const deadline = Date.now() + minutes * 60_000;
  let lastBeat = 0;
  while (!finished && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    const st = await api(base, '/agent/status');
    // 事件流万一断了，状态机也能收口：状态离开 LIVE 就是这条 run 落地了
    if (!LIVE.has(st.state) && st.state !== 'idle') finished = { status: st.state, ...st };
    if (Date.now() - lastBeat > 60_000) {
      lastBeat = Date.now();
      console.log(`${ts()} … 还在跑：${st.state} · 回合 ${st.turns} · 工具 ${st.toolCalls}`);
    }
  }
  controller.abort();
  // 没正常收尾就不算样张：帧照截（看它写到哪一步），但明说这一轮作废、退出码留痕
  const ended = finished ? finished.status : `没等到 run_finished（${minutes} 分钟到期）`;
  const clean = ended === 'done';
  console.log(`${ts()} 收尾：${ended} · 放行 ${approvals.join(' / ') || '（无）'}`);

  const studio = await api(base, '/studio/status');
  if (!studio.scaffolded || !studio.studioDir || !fs.existsSync(path.join(studio.studioDir, 'index.html')))
    fail(`flash 没写出自媒体工程的 index.html（scaffolded=${studio.scaffolded}）——看事件日志 ${log}`);
  for (const n of ['index.html', 'timeline.js'])
    if (fs.existsSync(path.join(studio.studioDir, n)))
      fs.copyFileSync(path.join(studio.studioDir, n), file(`flash-${n}`));
  const cr = (f) => fs.readFileSync(f, 'utf8').replace(/\r/g, '');
  const untouched = cr(path.join(studio.studioDir, 'index.html')) === cr(path.join(STARTER, 'index.html'));
  const files = save(await capture(studio.studioDir), 'flash');
  console.log(`[FAIL] flash 这一轮作废（${ended}）：下面截的是工程现状${untouched ? '——还是原始骨架，一个字没写' : ''}`);
  console.log(`  帧 ${files.join('  ')}\n  源码快照 ${file('flash-index.html')} · ${file('flash-timeline.js')}`);
  if (!clean) process.exitCode = 2;
  else console.log(`[ok] flash 样张：${files.join('  ')}\n  源码快照 ${file('flash-index.html')} · ${file('flash-timeline.js')}`);
}

// ───────────────────────── sheet：参照 | flash ─────────────────────────

async function compareSheet() {
  const cells = [];
  for (const i of [1, 2]) {
    const ref = file(`ref-${i}.png`);
    const flash = file(`flash-${i}.png`);
    if (fs.existsSync(ref))
      cells.push({ buf: fs.readFileSync(ref), label: `镜 ${i} · ${brief.AT[i - 1]}s · 参照（我按手册写的）`, side: 'ref' });
    if (fs.existsSync(flash))
      cells.push({ buf: fs.readFileSync(flash), label: `镜 ${i} · ${brief.AT[i - 1]}s · flash 样张`, side: 'flash' });
  }
  if (cells.length < 2) fail(`参照帧或 flash 样张不全（现有 ${cells.length} 张）：先跑 ref / flash`);
  const { to } = await sheet(cells, file('compare.png'));
  console.log(`[ok] 对照图 ${to}（每行一镜：左参照、右 flash）`);
}

// ───────────────────────── 入口 ─────────────────────────

try {
  if (MODE === 'ref') await refFrames();
  else if (MODE === 'examples') await exampleFrames();
  else if (MODE === 'flash') await flashFrames();
  else if (MODE === 'sheet') await compareSheet();
  else {
    await refFrames();
    await flashFrames();
    await compareSheet();
  }
} catch (e) {
  fail(e?.stack ?? String(e));
} finally {
  if (browser) await browser.close().catch(() => {});
}
