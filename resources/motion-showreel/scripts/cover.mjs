#!/usr/bin/env node
// 封面出图：把 studio/cover.html 渲染成一张 PNG（不是视频，也不走 ffmpeg）。
//
//   node cover.mjs <project> [--out out/cover.png] [--size 1920x1080] [--dpr 1|2] [--page cover.html]
//
// 为什么单独一支脚本而不是给 render.mjs 加参数：render.mjs 的主线是「时间轴 + 帧序列 + 编码」，
// 封面没有时间轴也没有编码，混进去只会让两边都更难读。这里只做三件事：开页、等 READY、截一张。
//
// 与成片同源的三点，改动时别拆掉：
//   1. 用同一套 lib/browser.mjs（同一份 Chromium 解析、同一个静态托管、同一套 --size 语义）；
//   2. 画布用 cover.js 自己的 contain 布局，出图时 viewport 正好等于画幅，画面即成品；
//   3. TAKEONE_SCALE 与 render.mjs 同口径：2 = 2160 短边，平台压缩缩略图时锐度差很多。
import fs from 'node:fs';
import path from 'node:path';
import {
  args,
  die,
  launch,
  loadChromium,
  openPage,
  parseSize,
  resolveTarget,
  serve,
  warnSoftwareGL
} from './lib/browser.mjs';
import { coverSafeHook } from './lib/cover-safe.mjs';

const { pos, opt } = args(process.argv.slice(2));
const target = resolveTarget(pos[0]);
const { w: W, h: H } = parseSize(opt.size);
if (!(W > 0 && H > 0)) die(`bad --size ${opt.size}`);
const envScale = Number(process.env.TAKEONE_SCALE);
const DPR = +(opt.dpr || ([1, 2].includes(envScale) ? envScale : 1));
if (!(DPR >= 1 && DPR <= 4)) die(`bad --dpr ${opt.dpr} (1-4)`);
const OUT_W = 2 * Math.round((W * DPR) / 2);
const OUT_H = 2 * Math.round((H * DPR) / 2);

const pageRel = typeof opt.page === 'string' ? opt.page : 'cover.html';
const out = path.resolve(
  typeof opt.out === 'string' && opt.out
    ? opt.out.endsWith('.png')
      ? opt.out
      : path.join(opt.out, 'cover.png')
    : path.join(target.root, 'out', 'cover.png')
);

// 封面允许直接引用工程素材（cover.js 里的 drawImage('../media/xxx.jpg')）：
// 与 render.mjs 同一套挂载，不挂就只有字、没有图。
const mounts = {};
for (const [prefix, rel] of [
  ['/media/', '../media'],
  ['/audio/', '../audio']
]) {
  const dir = path.resolve(target.root, rel);
  if (fs.existsSync(dir)) mounts[prefix] = dir;
}

const chromium = await loadChromium(target.root);
const { server, port } = await serve(target.root, mounts);
const browser = await launch(chromium);

try {
  const page = await openPage(browser, {
    port,
    rel: pageRel,
    w: W,
    h: H,
    dpr: DPR,
    query: `w=${W}&h=${H}&film=${W},${H}`,
    init: coverSafeHook
  });
  await warnSoftwareGL(page);
  // 字体与素材就绪后封面会再画一次；READY 缺失（老工程自写的封面页）不致命，等一小会儿照截。
  await page
    .waitForFunction(() => window.READY === true, null, { timeout: 20_000 })
    .catch(() => console.error('[note] 封面页没有置 window.READY=true，按当前画面出图'));

  // 安全框门禁：核心内容（文字/贴图）必须落在 window.COVER_SAFE 声明的居中框内。
  // 横屏封面限 4:3、竖屏限 3:4——适应性裁切与平台 UI 遮挡不会吃掉标题/图标。
  // 老页面没声明 COVER_SAFE 就跳过（向后兼容）；声明了就越界 fail。
  const safe = await page.evaluate(() => window.COVER_SAFE || null);
  if (safe && [safe.x, safe.y, safe.w, safe.h].every(Number.isFinite)) {
    const boxes = await page.evaluate(() => window.__coverSafeBoxes());
    const T = 2; // 2px 容差：抗锯齿/描边不算越界
    const out = boxes.filter(b =>
      b.x0 < safe.x - T || b.y0 < safe.y - T ||
      b.x1 > safe.x + safe.w + T || b.y1 > safe.y + safe.h + T
    );
    if (out.length) {
      const desc = out.slice(0, 6).map(b => `${b.kind}${b.text ? ` "${b.text}"` : ''} @${b.x0.toFixed(0)},${b.y0.toFixed(0)}-${b.x1.toFixed(0)},${b.y1.toFixed(0)}`).join('; ');
      die(
        `封面核心内容越出安全框 (${safe.w}x${safe.h} @${safe.x},${safe.y}): ${desc}${out.length > 6 ? `; +${out.length - 6} more` : ''}\n` +
        '  把标题/图标/角标收进 window.COVER_SAFE 声明的框内（横屏 4:3 / 竖屏 3:4），再出图'
      );
    }
    console.log(`COVER SAFE ${safe.w}x${safe.h} @${safe.x},${safe.y} — ${boxes.length} content boxes inside`);
  }
  const buf = await page.screenshot({
    type: 'png',
    clip: { x: 0, y: 0, width: W, height: H }
  });
  if (!buf || !buf.length) die('封面截图是空的：页面可能没有画布');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  console.log(`${out}  ${OUT_W}x${OUT_H}`);
  console.log(`COVER ${W}x${H} dpr ${DPR}`);
} finally {
  await browser.close().catch(() => {});
  server.close();
}
