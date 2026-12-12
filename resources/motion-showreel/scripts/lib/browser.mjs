// Shared browser plumbing: resolve Playwright, serve the project over HTTP, open a page that
// exposes the render(t) contract and wait until it is READY.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 视频帧原语：页面侧的 registerVideo / __msrSeek 钩子。由 render.mjs 经 openPage(init) 注入，
// cover.mjs（封面不出视频帧）不注入。这里统一 re-export，调用方只从 browser.mjs 导入。
export { mediaClockInit } from './media-clock.mjs';

// Playwright can live next to this skill (scripts/node_modules), in the project, or globally.
export async function loadChromium(projectDir) {
  const pick = m => m.chromium || m.default?.chromium;
  const bases = [SCRIPTS_DIR, projectDir, process.cwd()].filter(Boolean);
  for (const base of bases) {
    const req = createRequire(path.join(path.resolve(base), 'package.json'));
    for (const name of ['playwright', 'playwright-core']) {
      try { const c = pick(await import(pathToFileURL(req.resolve(name)).href)); if (c) return c; } catch {}
    }
  }
  for (const name of ['playwright', 'playwright-core']) {
    try { const c = pick(await import(name)); if (c) return c; } catch {}
  }
  die('Playwright is not installed. Run:  sh <skill>/scripts/setup.sh   (or: npm i -D playwright && npx playwright install chromium)');
}

// macOS: force Metal, otherwise new headless shells may fall back to SwiftShader (≈6× slower WebGL).
const angle = process.env.SHOWREEL_ANGLE || (process.platform === 'darwin' ? 'metal' : '');
export const ARGS = [
  ...(angle && angle !== 'default' ? [`--use-angle=${angle}`] : []),
  '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
  '--font-render-hinting=none', '--force-color-profile=srgb', '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required',
];

export async function launch(chromium) {
  // Playwright's bundled Chromium is an open-source build WITHOUT proprietary codecs: a <video>
  // pointing at an H.264 mp4 fails with "DEMUXER ERROR NO SUPPORTED STREAMS" and drawImage keeps
  // returning black, no matter how you seek. There is no open-source Chromium build that ships
  // these decoders (H.264/HEVC sit behind patent pools, so every free build compiles them out),
  // which is why the host downloads Google's own Chrome for Testing at runtime and passes its
  // path down as CHROME_PATH. Real Chrome / Edge ship the codecs too, so anyone who has either
  // installed is fine without that download. Bundled Chromium stays last as a fallback for pages
  // that never touch video.
  //
  // An explicit CHROME_PATH that fails now falls through instead of dying: a stale env var left
  // over from an older install used to kill the render before it ever reached a browser that works.
  // Combine with serve()'s Range support or seeking still stays at 0.
  const explicit = [process.env.CHROME_PATH, process.env.TAKEONE_CHROME_PATH]
    .map(p => String(p || '').trim())
    .filter(Boolean);
  const tries = [
    ...[...new Set(explicit)].map(p => ({ executablePath: p, label: p })),
    { channel: 'chrome', label: 'system Chrome' },
    { channel: 'msedge', label: 'system Edge' },
    { label: 'bundled chromium (no H.264/H.265)' },
  ];
  const errors = [];
  for (const { label, ...opt } of tries) {
    try {
      const browser = await chromium.launch({ headless: true, args: ARGS, ...opt });
      await warnCodecs(browser);
      return browser;
    } catch (e) {
      errors.push(`${label}: ${String(e.message).split('\n')[0]}`);
    }
  }
  die(
    'No usable headless browser.\n  ' +
      errors.join('\n  ') +
      '\nFix: 在 TakeOne 的「设置 - 运行时」里下载渲染浏览器（Chrome for Testing，带 H.264/H.265），' +
      '\n     或安装 Google Chrome / Edge，或用 CHROME_PATH 指定一个能解 H.264 的 Chromium。' +
      '\n     (Playwright 自带的 Chromium 没有 H.264/H.265，含视频素材的页面会渲染成黑帧)'
  );
}

// H.264 缺失是静默的失败：<video> 不报错，drawImage 老老实实给你一张黑图，成片出来才发现。
// 打开浏览器后问一次 canPlayType（约 100ms，每进程一次，结果缓存给 check-env 复用），
// 缺了就当场把原因和修法写进日志。
let codecsCache = null;

/** { h264, hevc }：这个浏览器能不能解两个专利编解码器。unknown = 探测本身失败，别当成能解 */
export async function probeCodecs(browser) {
  if (codecsCache) return codecsCache;
  try {
    const page = await browser.newPage();
    codecsCache = await page.evaluate(() => {
      const v = document.createElement('video');
      const t = c => v.canPlayType(c) || '';
      return {
        h264: !!t('video/mp4; codecs="avc1.42E01E"'),
        hevc: !!t('video/mp4; codecs="hvc1.1.6.L93.B0"'),
      };
    });
    await page.close();
  } catch {
    codecsCache = { h264: false, hevc: false, unknown: true };
  }
  return codecsCache;
}

// HEVC 不警告：它靠平台硬解，绝大多数机器本来就没有，每次刷一行只会变成噪音。
async function warnCodecs(browser) {
  const c = await probeCodecs(browser);
  if (c.unknown || c.h264) return;
  console.error(
    '[note] 这个渲染浏览器不含 H.264 解码器：页面里的 H.264 mp4 会被静默渲染成黑帧。\n' +
      '       Playwright 自带的 Chromium 是开源构建，编解码器被刻意剥掉了（专利原因），\n' +
      '       没有任何开源 Chromium 能解 H.264/H.265。装 Google Chrome，或在 TakeOne 的\n' +
      '       「设置 - 运行时」下载渲染浏览器，或用 CHROME_PATH 指向 chrome.exe。'
  );
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream', '.exr': 'application/octet-stream',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};

// mounts: { '/__msr/': '/abs/dir' } serve extra folders (tool assets, shared samples) next to the project root
export function serve(root, mounts = {}) {
  root = path.resolve(root);
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      let base = root, rel = p;
      for (const [prefix, dir] of Object.entries(mounts)) if (p.startsWith(prefix)) { base = path.resolve(dir); rel = '/' + p.slice(prefix.length); break; }
      const file = path.resolve(base, '.' + rel);
      if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const head = { 'Content-Type': type, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
      const size = fs.statSync(file).size;
      // Range support is what makes <video> seekable. Without Accept-Ranges/206 the browser
      // reports video.seekable as [0,0] and silently pins currentTime to 0, so drawImage keeps
      // returning the first frame no matter what t you set. Any page driving frames from a
      // <video> needs this, and long footage (minutes, hundreds of MB) is impractical to
      // pre-extract into an image sequence, so Range is the only workable path there.
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start >= size || end < start) { res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` }); res.end(); return; }
        res.writeHead(206, { ...head, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...head, 'Accept-Ranges': 'bytes', 'Content-Length': size });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

// target = project folder (with index.html) or an .html file inside it
export function resolveTarget(target) {
  if (!target) die('missing <project-dir | page.html>');
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) die(`not found: ${target}`);
  const isDir = fs.statSync(abs).isDirectory();
  const page = isDir ? path.join(abs, 'index.html') : abs;
  if (!fs.existsSync(page)) die(`no index.html in ${target}`);
  return { root: isDir ? abs : path.dirname(abs), page, rel: path.basename(page) };
}

// init: a self-contained function run in the page before any of its scripts (e.g. the text-framing hook)
export async function openPage(browser, { port, rel, w, h, dpr = 1, query = '', init = null }) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  if (init) await page.addInitScript(init);
  const recent = [];
  page.on('console', m => { if (m.type() === 'error') { const s = '[page] ' + m.text().slice(0, 300); recent.push(s); if (recent.length > 6) recent.shift(); console.error(s); } });
  page.on('pageerror', e => die(`[pageerror] ${e.message}\n(render(t) threw or a module failed; fix the page and retry)`));
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) {
      const type = r.request().resourceType();
      const msg = `[page] ${r.status()} ${new URL(r.url()).pathname} (${type})`;
      if (type === 'script' || type === 'document') die(msg + ' — a required script/page is missing; paths are relative to the project folder');
      console.error(msg);
    }
  });
  const qs = new URLSearchParams(query); qs.set('w', w); qs.set('h', h); qs.set('render', '1');
  await page.goto(`http://127.0.0.1:${port}/${rel}?${qs}`);
  const t0 = Date.now();
  const hint = setTimeout(() => console.error('… still waiting for window.READY = true (20 s). ' + (recent.length ? 'Recent errors:\n  ' + recent.join('\n  ') : 'No errors yet; does the page ever set READY?')), 20000);
  try {
    await page.waitForFunction(() => typeof window.render === 'function' && (window.READY === true || window.READY === undefined), null, { timeout: 180000 });
    await page.evaluate(() => document.fonts ? document.fonts.ready.then(() => true) : true);
  } catch (e) { die(`window.READY never became true after ${((Date.now() - t0) / 1000) | 0}s: ${e.message.split('\n')[0]}`); }
  finally { clearTimeout(hint); }
  return page;
}

let glChecked = false;
export async function warnSoftwareGL(page) {
  if (glChecked) return; glChecked = true;
  const r = await page.evaluate(() => {
    const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
    if (!g) return 'none';
    const e = g.getExtension('WEBGL_debug_renderer_info');
    return e ? String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  }).catch(() => 'unknown');
  if (r === 'none') console.error('[note] WebGL is unavailable in this browser: shader / three.js pages will fail.');
  else if (/swiftshader|llvmpipe|software/i.test(r)) console.error(`[note] WebGL runs in software (${r.slice(0, 60)}): shader/3D renders will be slow.`);
  return r;
}

export function parseSize(s = '1920x1080') {
  const m = /^(\d+)x(\d+)$/.exec(s);
  if (!m) die(`bad --size ${s} (use WxH, e.g. 1080x1920)`);
  const w = +m[1], h = +m[2];
  if (w % 2 || h % 2) die('--size needs even numbers (H.264 yuv420p)');
  return { w, h };
}

export function args(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('='), k = eq < 0 ? a.slice(2) : a.slice(2, eq), v = eq < 0 ? undefined : a.slice(eq + 1);   // split at the FIRST "=" only
      if (v !== undefined) opt[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opt[k] = argv[++i];
      else opt[k] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}

export function die(msg) { console.error(msg); process.exit(1); }
