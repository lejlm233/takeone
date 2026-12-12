// kit.js —— 启镜技法库：风格执行手册（FLASH.md）里点名的画法都在这里。原生 JS + Canvas 2D，无依赖。
//
// 三条纪律，每条都是为了过出片检查：
//   · 全是「t 的纯函数 + 固定种子」：同一时刻画多少次都一样（确定性检查），不许 Math.random / Date.now。
//   · 贴图只许按「不随时间变的参数」缓存（memo / paper / pattern），否则内存会一路涨。
//   · 文字一律用 fillText 画（本文件的文字函数都是）：出片的文字检查只认得到它。
//
// 用法：import { halftone, strokeHand, paper } from './kit.js'。别改这个文件，缺函数就在 index.html 里自己写。
// 形状参数 pathFn = 一个「只描路径不填色」的函数，如 c => rectPath(c, 100, 100, 300, 200)。
//
// ── 速查表 ─────────────────────────────────────────────────────────────────────────────────────
// 路径   rectPath(c,x,y,w,h) · roundRectPath(c,x,y,w,h,r) · circlePath(c,x,y,r) · polyPath(c,pts)
//        tracePath(c,pts,{smooth,closed}) · tracePartial(c,pts,k) 只描前 k（0~1）段
//        resample(pts,step) · pathLength(pts) · pathPoint(pts,s)→{x,y,angle} · cutPath(pts,k)→前 k 段的点
// 手绘   strokeHand(c,pts,{color,width,progress,amp,seed,boil,smooth}) 抖线 · boil(t,fps=8) 线沸帧号
//        wobble(pts,{amp,seed,boil}) 抖动后的点（自己描路径时用） · cutEdge(pts,{amp,seed}) 剪刀直段抖动
//        pencilLine(c,pts,{color,width,progress,seed}) 铅笔 · markerFill(c,pathFn,color,alpha) 马克笔平涂（multiply）
//        arrow(c,x0,y0,x1,y1,{color,width,head})
// 材质   hatch(c,pathFn,{angle,gap,width,color,alpha,phase}) 排线 · halftone(c,pathFn,{angle,step,color,density,maxR}) 网点
//        paper(w,h,{tone,seed,blotch,grain,fiber})→画布 · grain(c,x,y,w,h,{amount,seed}) 颗粒叠加
//        vignette(c,w,h,{strength,color}) 暗角 · scanlines(c,w,h,{gap,alpha,color}) 扫描线
//        pattern(c,step,{color,r,bg})→点阵填充（配 fillStyle） · toTexture(w,h,drawFn)→画布 · memo(key,make)
//        clearCache() 清空贴图缓存（换画幅时调）
// 光     glowStroke(c,pathFn,{color,width,blur,core,coreWidth}) · glowDot(c,x,y,r,color,{blur,core}) · glowFill(c,pathFn,color,{blur})
// 纸片   flatShadow(c,pathFn,{dx,dy,color,alpha}) 硬投影 · softShadow(c,pathFn,{dx,dy,blur,color,alpha}) 软投影
//        sticker(c,pathFn,{fill,edge,edgeWidth,outline,outlineWidth,shadow}) 厚边贴纸 · twoTone(c,pathFn,{light,dark,dx,dy}) 一档暗部
// 立体   iso(x,y,z)→[sx,sy] 等距投影 · isoBox(c,x,y,z,w,d,h,{top,left,right}) 等距盒子
// 图解   leader(c,ax,ay,ex,ey,{len,color,width,dot}) 引线 · limb(c,ax,ay,bx,by,{bend,width,color}) 圆头肢体的曲线
// 文字   FONT（字体栈）· font(size,family,weight) · wrapText(c,text,maxW)→行 · fitSize(c,text,family,weight,maxW,maxSize)→字号
//        textReveal(c,text,x,y,k,{size,color,dir}) 擦出文字 · subtitle(c,lines,{x,y,w,size,color,bg,pad,family,bar})→高度
//        lines 的行可传 {text,size}（中文大、英文小的双语条）；bar 传颜色 = 左缘一道竖杠
//        asDecorative(fn) / asTransition(fn) 里面画的字算装饰或转场，不按「正文」查出框
// 其它   withClip(c,pathFn,fn) · withTransform(c,{x,y,scale,rot},fn) · userBounds(c) 当前可见区的用户坐标范围 · prewarm()
// ─────────────────────────────────────────────────────────────────────────────────────────────

import { TAU, clamp, lerp, rgba, noise1, fbm } from './motion.js';

// ── 缓存与画布 ───────────────────────────────────────────────────────────────────────────────

const CACHE = new Map();
let canvasFactory = () => document.createElement('canvas');

/** 换画布工厂（单测用无头假画布）：必须在第一次画之前调 */
export function setCanvasFactory(fn) { canvasFactory = fn; }

function newCanvas(w, h) {
  const c = canvasFactory();
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** 按键缓存：key 只许含不随时间变的参数（尺寸、种子、颜色） */
export function memo(key, make) {
  let v = CACHE.get(key);
  if (v === undefined) { v = make(); CACHE.set(key, v); }
  return v;
}

/** 清空缓存（单测或换画幅时用） */
export function clearCache() { CACHE.clear(); }

/** 画一次存成画布：静态的东西（纸、海报、一整幅网点图）渲染一次，之后每帧只 drawImage */
export function toTexture(w, h, drawFn) {
  const c = newCanvas(w, h);
  drawFn(c.getContext('2d'));
  return c;
}

/** 当前变换的缩放倍数（1 个用户单位等于多少设备像素）；元素还没出场（scale 0）时是 0 */
function userScale(ctx) {
  const m = ctx.getTransform();
  return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
}

/**
 * 当前可见区域在「用户坐标」里的包围盒：铺满整屏的排线 / 网点靠它算范围。
 * 退化变换（scale 0，元素还没出场）给空盒：这时什么都看不见，铺点 / 排线的函数直接跳过——
 * 早先这里退回一块两万像素的假画布，一杯还没出场的咖啡里就能铺出两百万个网点，首帧卡死。
 */
export function userBounds(ctx) {
  const c = ctx.canvas, m = ctx.getTransform();
  const det = m.a * m.d - m.b * m.c;
  if (!det) return { x: m.e, y: m.f, w: 0, h: 0 };
  const ia = m.d / det, ib = -m.b / det, ic = -m.c / det, id = m.a / det;
  const xs = [], ys = [];
  for (const [x, y] of [[0, 0], [c.width, 0], [0, c.height], [c.width, c.height]]) {
    const dx = x - m.e, dy = y - m.f;
    xs.push(ia * dx + ic * dy); ys.push(ib * dx + id * dy);
  }
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

// ── 路径 ─────────────────────────────────────────────────────────────────────────────────────

export function rectPath(ctx, x, y, w, h) { ctx.beginPath(); ctx.rect(x, y, w, h); }

export function roundRectPath(ctx, x, y, w, h, r = 8) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k); ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k); ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

export function circlePath(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, TAU); }

export function polyPath(ctx, pts) { ctx.beginPath(); tracePath(ctx, pts, { smooth: false, closed: true }); }

/** 把点连成路径：smooth = 过中点的二次曲线（手绘感），否则直线 */
export function tracePath(ctx, pts, { smooth = true, closed = false } = {}) {
  const n = pts.length;
  if (!n) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (!smooth || n < 3) {
    for (let i = 1; i < n; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  } else {
    for (let i = 1; i < n - 2; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    ctx.quadraticCurveTo(pts[n - 2][0], pts[n - 2][1], pts[n - 1][0], pts[n - 1][1]);
  }
  if (closed) ctx.closePath();
}

/** 只描前 k（0~1）段：线「被画出来」的效果 */
export function tracePartial(ctx, pts, k, opts) { tracePath(ctx, cutPath(pts, k), opts); }

export function pathLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/** 沿折线走 s 像素后的点（夹到两端）：物体沿路径动、光点沿导线跑都用它 */
export function pathPoint(pts, s) {
  let left = s;
  // 起点与终点的方向都指「前进方向」：物体沿路径跑，头不能朝后
  if (left <= 0) return { x: pts[0][0], y: pts[0][1], angle: Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]) };
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], d = Math.hypot(dx, dy);
    if (left <= d) {
      const k = d ? left / d : 0;
      return { x: lerp(pts[i - 1][0], pts[i][0], k), y: lerp(pts[i - 1][1], pts[i][1], k), angle: Math.atan2(dy, dx) };
    }
    left -= d;
  }
  const n = pts.length;
  return tip(pts[n - 1], pts[n - 2]);
}
function tip(p, q) { return { x: p[0], y: p[1], angle: Math.atan2(p[1] - q[1], p[0] - q[0]) }; }

/** 折线的前 k（0~1）段，末端落在正好那么长的地方 */
export function cutPath(pts, k) {
  const total = pathLength(pts);
  if (k >= 1 || total <= 0) return pts;
  if (k <= 0) return [];
  let left = total * k;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], d = Math.hypot(dx, dy);
    if (left < d) {
      const t = d ? left / d : 0;
      out.push([pts[i - 1][0] + dx * t, pts[i - 1][1] + dy * t]);
      break;
    }
    left -= d;
    out.push(pts[i]);
  }
  return out;
}

/** 等距重采样：抖动、逐笔画出之前先把点铺匀 */
export function resample(pts, step = 6) {
  const total = pathLength(pts);
  if (total <= 0 || pts.length < 2) return pts.slice();
  const n = Math.max(2, Math.ceil(total / step) + 1);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pathPoint(pts, (total * i) / (n - 1));
    out.push([p.x, p.y]);
  }
  return out;
}

// ── 手绘 ─────────────────────────────────────────────────────────────────────────────────────

/** 线沸帧号：每 1/fps 秒换一次抖动种子，画出来的线会「呼吸」 */
export const boil = (t, fps = 8) => Math.floor(t * fps + 1e-6);

/** 抖动后的点：amp = 抖多少像素，seed 固定则每帧一样，换 boil 帧号就换一组抖动 */
export function wobble(pts, { amp = 1.5, seed = 1, step = 6, boil: frame = 0 } = {}) {
  if (pts.length < 2 || amp <= 0) return pts.slice();
  const rs = resample(pts, step), s = seed * 131 + frame * 977;
  return rs.map((p, i) => (i === 0 || i === rs.length - 1) ? p : [
    p[0] + (noise1(i * 0.45, s) - 0.5) * 2 * amp,
    p[1] + (noise1(i * 0.45, s + 101) - 0.5) * 2 * amp,
  ]);
}

/** 剪刀剪出来的边：直段、不平滑，每个点抖一点 */
export function cutEdge(pts, { amp = 1.2, seed = 1, step = 16 } = {}) {
  if (pts.length < 2 || amp <= 0) return pts.slice();
  const rs = resample(pts, step), s = seed * 57;
  return rs.map((p, i) => (i === 0 || i === rs.length - 1) ? p : [
    p[0] + (noise1(i * 0.9, s) - 0.5) * 2 * amp,
    p[1] + (noise1(i * 0.9, s + 303) - 0.5) * 2 * amp,
  ]);
}

/** 手绘的一笔：抖线 + 圆头 + 画到 progress 为止（收在半路也是圆头） */
export function strokeHand(ctx, pts, { color = '#111', width = 3, progress = 1, amp = 1.5, seed = 1, boil: frame = 0, smooth = true } = {}) {
  if (progress <= 0 || pts.length < 2) return;
  const w = cutPath(wobble(pts, { amp, seed, boil: frame }), progress);
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); tracePath(ctx, w, { smooth }); ctx.stroke();
  ctx.restore();
}

/** 铅笔线：两遍细抖线叠出砂砾感 */
export function pencilLine(ctx, pts, { color = '#43362E', width = 2, progress = 1, seed = 1, alpha = 0.9 } = {}) {
  if (progress <= 0 || pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let p = 0; p < 2; p++) {
    const w = cutPath(wobble(pts, { amp: width * 0.6, seed: seed + p * 31, step: 4 }), progress);
    ctx.globalAlpha = alpha * (p ? 0.4 : 0.7);
    ctx.lineWidth = width * (p ? 0.6 : 1);
    ctx.beginPath(); tracePath(ctx, w); ctx.stroke();
  }
  ctx.restore();
}

/** 马克笔平涂：半透明 + multiply，重叠处自然加深 */
export function markerFill(ctx, pathFn, color, alpha = 0.35) {
  ctx.save();
  ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = alpha; ctx.fillStyle = color;
  pathFn(ctx); ctx.fill();
  ctx.restore();
}

/** 箭头：直线 + 实心三角箭头 */
export function arrow(ctx, x0, y0, x1, y1, { color = '#111', width = 3, head = 12 } = {}) {
  const a = Math.atan2(y1 - y0, x1 - x0), hx = x1 - Math.cos(a) * head, hy = y1 - Math.sin(a) * head;
  const px = Math.cos(a + Math.PI / 2) * head * 0.5, py = Math.sin(a + Math.PI / 2) * head * 0.5;
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(hx, hy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(hx + px, hy + py); ctx.lineTo(hx - px, hy - py);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ── 材质 ─────────────────────────────────────────────────────────────────────────────────────

/** 排线：在 pathFn 里铺平行线（工程图剖面、暗部）。phase 让排线沿法向滑动 */
/** 铺满可见区之前的护栏：可见区是空盒（元素还没出场），或点距 / 线距细过 1 个设备像素（看不见，而且是几百万个）就不铺 */
function nothingToTile(b, spacing, scale) {
  return !(b.w > 0 && b.h > 0) || spacing * scale < 1;
}

export function hatch(ctx, pathFn, { angle = Math.PI / 4, gap = 8, width = 1, color = '#111', alpha = 1, phase = 0 } = {}) {
  if (gap <= 0) return;
  const b = userBounds(ctx);
  if (nothingToTile(b, gap, userScale(ctx))) return;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const R = Math.hypot(b.w, b.h) / 2 + gap;
  const dx = Math.cos(angle), dy = Math.sin(angle), px = -dy, py = dx;
  ctx.save();
  pathFn(ctx); ctx.clip();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.globalAlpha *= alpha;
  ctx.beginPath();
  for (let s = -R + (((phase % gap) + gap) % gap); s < R; s += gap) {
    ctx.moveTo(cx + px * s - dx * R, cy + py * s - dy * R);
    ctx.lineTo(cx + px * s + dx * R, cy + py * s + dy * R);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * 半调网点：在 pathFn 里铺旋转点阵，点半径 = density × step × maxR。
 * density 可以是 0~1 的数，也可以是 (x, y) => 0~1 的函数（渐变、按距离衰减）。
 * 点画在用户坐标里：镜头推拉时点跟着纸面缩放，这是印刷网点的正确行为。
 */
export function halftone(ctx, pathFn, { angle = Math.PI / 4, step = 8, color = '#111', density = 0.5, maxR = 0.7 } = {}) {
  if (step <= 0) return;
  const b = userBounds(ctx);
  if (nothingToTile(b, step, userScale(ctx))) return;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const n = Math.ceil((Math.hypot(b.w, b.h) / 2 + step) / step);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const d = typeof density === 'function' ? density : () => density;
  ctx.save();
  pathFn(ctx); ctx.clip();
  ctx.fillStyle = color; ctx.beginPath();
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
    const u = i * step, v = j * step;
    const x = cx + u * ca - v * sa, y = cy + u * sa + v * ca;
    if (x < b.x - step || x > b.x + b.w + step || y < b.y - step || y > b.y + b.h + step) continue;
    const k = clamp(d(x, y));
    if (k <= 0.02) continue;
    const r = k * step * maxR;
    ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
  }
  ctx.fill();
  ctx.restore();
}

function grainTile(seed) {
  return memo(`grain:${seed}`, () => {
    const s = 128, c = newCanvas(s, s), x = c.getContext('2d'), img = x.createImageData(s, s);
    for (let i = 0; i < s * s; i++) {
      const v = 128 + (noise1(i * 0.737, seed) - 0.5) * 255;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return c;
  });
}

/**
 * 纸：底色 + 低频斑驳 + 细颗粒 + 几根纤维，画一次缓存成画布，每帧 drawImage。
 * 颗粒跟着纸走（画在世界坐标里）；要屏幕空间的颗粒就用 grain() 在相机 restore 之后叠。
 */
export function paper(w, h, { tone = '#F4EFE4', seed = 1, blotch = 0.05, grain = 0.06, fiber = 40 } = {}) {
  return memo(`paper:${Math.round(w)}x${Math.round(h)}:${tone}:${seed}:${blotch}:${grain}:${fiber}`, () => {
    const c = newCanvas(w, h), x = c.getContext('2d');
    x.fillStyle = tone; x.fillRect(0, 0, w, h);
    if (blotch > 0) {
      // 低频斑驳：1/10 分辨率的二维噪声，放大后自带柔边
      const sw = Math.max(2, Math.ceil(w / 10)), sh = Math.max(2, Math.ceil(h / 10));
      const low = newCanvas(sw, sh), lx = low.getContext('2d'), img = lx.createImageData(sw, sh);
      for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
        const v = 128 + (fbm(i * 0.06, j * 0.06, 4, seed) - 0.5) * 255 * blotch * 3;
        const q = (j * sw + i) * 4;
        img.data[q] = img.data[q + 1] = img.data[q + 2] = v;
        img.data[q + 3] = 255;
      }
      lx.putImageData(img, 0, 0);
      x.globalCompositeOperation = 'overlay';
      x.drawImage(low, 0, 0, w, h);
      x.globalCompositeOperation = 'source-over';
    }
    if (grain > 0) {
      x.globalCompositeOperation = 'overlay'; x.globalAlpha = grain * 2;
      x.fillStyle = x.createPattern(grainTile(seed), 'repeat');
      x.fillRect(0, 0, w, h);
      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
    }
    for (let i = 0; i < fiber; i++) {
      const fx = noise1(i * 3.17, seed + 11) * w, fy = noise1(i * 5.31, seed + 23) * h;
      const a = noise1(i * 7.73, seed + 37) * TAU, len = 12 + noise1(i * 2.19, seed + 41) * 60;
      x.strokeStyle = i % 2 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.5)';
      x.lineWidth = 0.6; x.beginPath(); x.moveTo(fx, fy);
      x.lineTo(fx + Math.cos(a) * len, fy + Math.sin(a) * len); x.stroke();
    }
    return c;
  });
}

/** 颗粒叠加：在 (x,y,w,h) 上盖一层颗粒（overlay）。画在相机里 = 颗粒跟纸走；restore 之后画 = 屏幕空间 */
export function grain(ctx, x, y, w, h, { amount = 0.08, seed = 1 } = {}) {
  if (amount <= 0 || w <= 0 || h <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = amount;
  ctx.fillStyle = ctx.createPattern(grainTile(seed), 'repeat');
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/** 暗角：屏幕空间的径向压暗（在相机 restore 之后、按画幅尺寸调） */
export function vignette(ctx, w, h, { strength = 0.35, color = '#000000' } = {}) {
  if (strength <= 0) return;
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) / 2);
  g.addColorStop(0, rgba(color, 0));
  g.addColorStop(1, rgba(color, strength));
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.restore();
}

function scanTile(gap, color) {
  return memo(`scan:${gap}:${color}`, () => {
    const c = newCanvas(1, gap), x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, 1, 1);
    return c;
  });
}

/** 扫描线：每 gap 像素一根细线（屏幕空间调） */
export function scanlines(ctx, w, h, { gap = 4, alpha = 0.08, color = '#000000' } = {}) {
  if (gap <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha; ctx.fillStyle = ctx.createPattern(scanTile(gap, color), 'repeat');
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** 点阵填充：每 step 像素一个点半径 r（点阵纸、网格底）。用法：ctx.fillStyle = pattern(ctx, 26); ctx.fillRect(…) */
export function pattern(ctx, step, { color = '#111111', r = 1.3, bg = null } = {}) {
  return memo(`dots:${step}:${color}:${r}:${bg}`, () => {
    const c = newCanvas(step, step), x = c.getContext('2d');
    if (bg) { x.fillStyle = bg; x.fillRect(0, 0, step, step); }
    x.fillStyle = color;
    x.beginPath(); x.arc(step / 2, step / 2, r, 0, TAU); x.fill();
    return ctx.createPattern(c, 'repeat');
  });
}

/** 提前把常用贴图画好：在 READY 之前调一次，第 0 帧就不会现做贴图 */
export function prewarm() { grainTile(1); scanTile(4, '#000000'); }

// ── 光 ───────────────────────────────────────────────────────────────────────────────────────

/** 发光的线：先用阴影铺一圈光晕，再叠一道细亮芯 */
export function glowStroke(ctx, pathFn, { color = '#4DFF88', width = 3, blur = 14, core = null, coreWidth = 1.2, passes = 1 } = {}) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.strokeStyle = color; ctx.lineWidth = width;
  for (let i = 0; i < passes; i++) { ctx.beginPath(); pathFn(ctx); ctx.stroke(); }
  if (core) { ctx.shadowBlur = 0; ctx.strokeStyle = core; ctx.lineWidth = coreWidth; ctx.stroke(); }
  ctx.restore();
}

/** 发光的点：中心亮芯向外化开（笔尖、灯珠、指示灯） */
export function glowDot(ctx, x, y, r, color, { blur = 24, core = '#FFFFFF' } = {}) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r + blur);
  g.addColorStop(0, core);
  g.addColorStop(Math.min(0.95, r / (r + blur)), color);
  g.addColorStop(1, rgba(color, 0));
  ctx.save(); ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r + blur, 0, TAU); ctx.fill();
  ctx.restore();
}

/** 发光的块：整块路径带光晕 */
export function glowFill(ctx, pathFn, color, { blur = 18 } = {}) {
  ctx.save();
  ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.fillStyle = color;
  pathFn(ctx); ctx.fill();
  ctx.restore();
}

// ── 纸片 ─────────────────────────────────────────────────────────────────────────────────────

/** 硬投影：同形状向右下平移的纯色影子（剪纸、贴纸）。先画它，再在原位画形状 */
export function flatShadow(ctx, pathFn, { dx = 6, dy = 8, color = '#000000', alpha = 0.18 } = {}) {
  ctx.save();
  ctx.translate(dx, dy); ctx.globalAlpha *= alpha; ctx.fillStyle = color;
  pathFn(ctx); ctx.fill();
  ctx.restore();
}

/** 软投影：带模糊的影子。影子层的形状本身也要画在原位，所以之后必须用不透明的形状盖住它 */
export function softShadow(ctx, pathFn, { dx = 0, dy = 6, blur = 10, color = '#000000', alpha = 0.3 } = {}) {
  ctx.save();
  ctx.shadowColor = rgba(color, alpha); ctx.shadowBlur = blur;
  ctx.shadowOffsetX = dx; ctx.shadowOffsetY = dy; ctx.fillStyle = color;
  pathFn(ctx); ctx.fill();
  ctx.restore();
}

/** 厚边贴纸：先描最宽的描边，再描窄一层的边，最后填色（剪纸小人的奶白边就是这样来的） */
export function sticker(ctx, pathFn, { fill = '#FFF', edge = '#FFF8E7', edgeWidth = 6, outline = null, outlineWidth = 0, shadow = null } = {}) {
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (shadow) softShadow(ctx, pathFn, shadow);
  const stroke = (col, w) => { ctx.strokeStyle = col; ctx.lineWidth = w; pathFn(ctx); ctx.stroke(); };
  if (outline && outlineWidth > 0) stroke(outline, (edgeWidth + outlineWidth) * 2);
  if (edgeWidth > 0) stroke(edge, edgeWidth * 2);
  ctx.fillStyle = fill; pathFn(ctx); ctx.fill();
  ctx.restore();
}

/** 一档暗部：先整块填暗色，再把亮色副本向左上偏移裁进形状，右下留一弯月牙 */
export function twoTone(ctx, pathFn, { light, dark, dx = 5, dy = 5 } = {}) {
  ctx.save();
  ctx.fillStyle = dark; pathFn(ctx); ctx.fill(); ctx.clip();
  ctx.translate(-dx, -dy); ctx.fillStyle = light; pathFn(ctx); ctx.fill();
  ctx.restore();
}

// ── 立体 ─────────────────────────────────────────────────────────────────────────────────────

const ISO_C = Math.cos(Math.PI / 6), ISO_S = 0.5;

/** 等距投影：x 向右下、y 向左下、z 向上。单位 = 像素 */
export const iso = (x, y, z = 0) => [(x - y) * ISO_C, (x + y) * ISO_S - z];

/** 等距盒子：左下角在 (x,y,z)，占地 w×d、高 h；三个面各一个颜色（顶 / 左 / 右） */
export function isoBox(ctx, x, y, z, w, d, h, { top, left, right } = {}) {
  const p = (a, b, c) => iso(x + a, y + b, z + c);
  const face = (pts, col) => {
    ctx.fillStyle = col; ctx.beginPath();
    pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)));
    ctx.closePath(); ctx.fill();
  };
  if (h > 0) {
    face([p(w, 0, 0), p(w, d, 0), p(w, d, h), p(w, 0, h)], right);
    face([p(0, d, 0), p(w, d, 0), p(w, d, h), p(0, d, h)], left);
  }
  face([p(0, 0, h), p(w, 0, h), p(w, d, h), p(0, d, h)], top);
}

// ── 图解 ─────────────────────────────────────────────────────────────────────────────────────

/** 引线：锚点圆点 → 斜线到 (ex,ey) → 一段水平线（len 的正负决定朝向）。字自己接着画 */
export function leader(ctx, ax, ay, ex, ey, { len = 40, color = '#111111', width = 1.5, dot = 3 } = {}) {
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); ctx.lineTo(ex + len, ey); ctx.stroke();
  if (dot > 0) { ctx.beginPath(); ctx.arc(ax, ay, dot, 0, TAU); ctx.fill(); }
  ctx.restore();
}

/** 圆头肢体：从 A 到 B 的一条光滑曲线，bend 控制弯向哪一侧与弯多少（火柴人、橡皮管四肢） */
export function limb(ctx, ax, ay, bx, by, { bend = 0.2, width = 6, color = '#111111' } = {}) {
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
  const cx = (ax + bx) / 2 - (dy / L) * bend * L, cy = (ay + by) / 2 + (dx / L) * bend * L;
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(cx, cy, bx, by); ctx.stroke();
  ctx.restore();
}

// ── 文字 ─────────────────────────────────────────────────────────────────────────────────────

/** 字体栈：渲染机不随包带字体，只能靠系统字体。中文回退顺序 = Windows → macOS → 通用族 */
export const FONT = {
  sans: '"Microsoft YaHei", "PingFang SC", "Helvetica Neue", Arial, sans-serif',
  hei: '"SimHei", "Microsoft YaHei", "PingFang SC", sans-serif',
  song: '"SimSun", "Songti SC", "Noto Serif SC", Georgia, serif',
  kai: '"KaiTi", "Kaiti SC", "STKaiti", serif',
  fangsong: '"FangSong", "STFangsong", "Songti SC", serif',
  display: '"Arial Black", "Impact", "Microsoft YaHei", "PingFang SC", sans-serif',
  serif: 'Georgia, "Times New Roman", "Songti SC", "SimSun", serif',
  mono: 'Consolas, "SF Mono", Menlo, monospace',
  hand: '"Segoe Print", "Comic Sans MS", "KaiTi", "Kaiti SC", cursive',
};

/** 拼一条 font 简写：font(48, FONT.song, 900) */
export const font = (size, family = FONT.sans, weight = 700) => `${weight} ${size}px ${family}`;

/** 折行：英文按词、中日韩按字，按当前 ctx.font 量宽 */
export function wrapText(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const toks = para.match(/[A-Za-z0-9'’\-]+|\s+|./gu) ?? [];
    let line = '';
    for (const tk of toks) {
      const next = line + tk;
      if (line && ctx.measureText(next).width > maxW) {
        out.push(line.trimEnd());
        line = tk.trimStart();
      } else line = next;
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** 能放进 maxW 的最大字号（从 maxSize 往下试，最小 minSize） */
export function fitSize(ctx, text, family, weight, maxW, maxSize, minSize = 10) {
  for (let s = maxSize; s >= minSize; s--) {
    ctx.font = font(s, family, weight);
    if (ctx.measureText(text).width <= maxW) return s;
  }
  return minSize;
}

/**
 * 擦出文字：k 从 0 到 1。dir = 'up'（从基线下升起）/ 'right'（从左擦出）/ 'left' / 'down'。
 * (x, y) 是左下角的基线点；颜色 color 用 hex。
 */
export function textReveal(ctx, text, x, y, k, { size = 32, color = '#111111', dir = 'up', family = FONT.sans, weight = 700 } = {}) {
  if (k <= 0 || !text) return;
  const q = clamp(k);
  ctx.save();
  ctx.font = font(size, family, weight); ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const w = ctx.measureText(text).width, bx = x - size * 0.15, bw = w + size * 0.3;
  const by = y - size * 0.95, bh = size * 1.25;
  ctx.beginPath();
  if (dir === 'right') ctx.rect(bx, by, bw * q, bh);
  else if (dir === 'left') ctx.rect(bx + bw * (1 - q), by, bw * q, bh);
  else if (dir === 'down') ctx.rect(bx, by, bw, bh * q);
  else {
    ctx.rect(bx, by, bw, bh);            // 固定的剪切框：字从框下面升上来
    ctx.clip();
    ctx.translate(0, (1 - q) * size * 1.3);
  }
  if (dir !== 'up') ctx.clip();
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * 字幕块：(x, y) 是左上角，w 是宽度；lines 是字符串或数组，自动折行。bg 传 null 就不画底。
 * 行可以传 { text, size }：中文 36 在上、英文 28 在下的双语条就靠它（只有字号不同的行才重设字体）。
 * bar 传颜色就在左缘画一道竖杠（纸色块 + 主角色竖杠的字幕）。返回高度，方便把块贴着底边摆。
 */
export function subtitle(ctx, lines, { x = 80, y = 0, w, size = 34, color = '#FFFFFF', bg = 'rgba(0,0,0,0.55)', pad = 10, family = FONT.sans, weight = 500, lineGap = 6, align = 'left', radius = 0, bar = null, barWidth = 6 } = {}) {
  ctx.save();
  ctx.font = font(size, family, weight); ctx.textBaseline = 'alphabetic'; ctx.textAlign = align;
  let cur = size;
  const setFont = (sz) => { if (sz !== cur) { ctx.font = font(sz, family, weight); cur = sz; } };
  const rows = (Array.isArray(lines) ? lines : [lines]).flatMap((s) => {
    const text = typeof s === 'string' ? s : s.text, sz = typeof s === 'string' || !s.size ? size : s.size;
    setFont(sz);
    return wrapText(ctx, text, w - pad * 2).map((r) => ({ text: r, size: sz }));
  });
  const h = rows.reduce((a, r) => a + r.size * 1.35, 0) + (rows.length - 1) * lineGap + pad * 2;
  if (bg) {
    ctx.fillStyle = bg;
    if (radius > 0) roundRectPath(ctx, x, y, w, h, radius); else rectPath(ctx, x, y, w, h);
    ctx.fill();
  }
  ctx.fillStyle = color;
  const tx = align === 'center' ? x + w / 2 : align === 'right' ? x + w - pad : x + pad;
  let top = y + pad;
  rows.forEach((r) => {
    setFont(r.size);
    ctx.fillText(r.text, tx, top + r.size * 1.05);
    top += r.size * 1.35 + lineGap;
  });
  if (bar) { ctx.fillStyle = bar; ctx.fillRect(x, y, barWidth, h); }
  ctx.restore();
  return h;
}

function withTextRole(role, fn) {
  if (typeof window === 'undefined') return fn();
  const prev = window.__msrTextRole;
  window.__msrTextRole = role;
  try { return fn(); } finally {
    if (prev === undefined) delete window.__msrTextRole;
    else window.__msrTextRole = prev;
  }
}
/** 里面画的字算装饰（出血的大字、背景字）：文字检查不按「正文」查它切边 */
export const asDecorative = (fn) => withTextRole('decorative', fn);
/** 里面画的字算转场（闪卡、甩过去的标题）：同上 */
export const asTransition = (fn) => withTextRole('transition', fn);

// ── 其它 ─────────────────────────────────────────────────────────────────────────────────────

/** 在 pathFn 的形状里画 fn：fn 里画的东西都被形状裁掉 */
export function withClip(ctx, pathFn, fn) {
  ctx.save();
  pathFn(ctx); ctx.clip();
  fn();
  ctx.restore();
}

/** 在一个局部坐标系里画 fn：先平移到 (x,y)、转 rot、再缩放 scale */
export function withTransform(ctx, { x = 0, y = 0, scale = 1, rot = 0 } = {}, fn) {
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  if (scale !== 1) ctx.scale(scale, scale);
  fn();
  ctx.restore();
}

