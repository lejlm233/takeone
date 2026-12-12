# 白板讲解（whiteboard）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一块有反光的暖白板，所有东西都是干擦笔一笔一笔写上去的：抖线、单线手写字、偶尔一道强调色横线。
对照 posters/whiteboard.webp，像不像看这 5 条：
1. 板面是暖白（不是纯白），带一道斜向柔光带和几处很淡的旧擦痕；全幅没有暗底、没有色块。
2. 所有线条都是抖线：粗细 14~20px、边缘不齐、起笔收笔不闭合；一个圆从某个角度起笔并越过闭合点。
3. 大字是单线手写（`kit.strokeHand` 逐笔写出），第一行字高 ≥ 短边 19%，占画面宽度 ≥ 七成。
4. 强调色只出现一次：一条横贯画面的下划线或一个圈，线宽 ≥ 14px，占画面宽度 ≥ 六成。
5. 画面上没有任何手、手臂、光标、色块卡片或渐变填充；笔迹之外只有板面。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'whiteboard',
  palette: ['#F8F8F5', '#424444', '#2A5CB3', '#D88166', '#E4E4DF'],
  type: ['Segoe Print', 'KaiTi', 'Comic Sans MS'],
  subtitle: 'bottom-center, 40px CN / 26px EN, 米白圆角标签 + 强调色短划',
  moves: ['write-on', 'underline-sweep', 'loop-close', 'box-four-strokes', 'arrow-hop', 'erase-back'],
  signature: 'write-on',
  transitions: ['cut', 'whip', 'ride-the-line', 'pull-back'],
};
```

- write-on：笔画按书写顺序逐段画出，笔尖走在最前面（招牌动作）。
- underline-sweep：强调色横线从左到右一笔划过去，略带上扬。
- loop-close：圆从起笔角度画起，越过闭合点收在圈里。
- box-four-strokes：方框分四笔写，四角各自出格一点。
- arrow-hop：箭头从一处跳到另一处，中间抬笔留一段空。
- erase-back：板擦沿原路擦回去，留一道很淡的残影。

## 2 实现路线
路线：板书手绘。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 板面：`ctx.drawImage(kit.paper(W, H, { tone: C.board, seed: 4, blotch: 0.03, grain: 0.02 }), 0, 0)`
- 旧痕：`ctx.globalAlpha = 0.07; kit.strokeHand(ctx, pts, { color: C.ghost, width: 6, seed: 9 })`
- 反光：`kit.withClip(ctx, c => kit.rectPath(c, 0, 0, W, H), () => { ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fillRect(x, 0, 260 * U, H); })`
- 图形：`kit.strokeHand(ctx, pts, { color: C.ink, width: 16, progress: k, amp: 2.2, seed: 3 })`
- 字：`kit.strokeHand(ctx, glyphPts, { color: C.ink, width: 15, progress: k, amp: 1.6, seed: i })`——字是笔画点列，不是 fillText
- 强调线：`kit.strokeHand(ctx, line, { color: C.accent, width: 16, progress: sweep, amp: 2.5, seed: 7 })`
关键算法：
1. 笔画点列用 `kit.wobble(pts, { amp, seed })` 抖好再交给 `strokeHand`，`progress` 由 `seg(t, t0, t1)` 给。
2. 每个字一笔到位：字内笔画按顺序排时间，整行给一个窗口 `seg(t, a, b)`。
3. 圆从 `-0.4` 弧度起笔、画到 `TAU + 0.35` 收笔，越过闭合点。
4. 墨用 `ctx.globalCompositeOperation = 'multiply'`，重叠处自然加深。
5. 板擦倒放 = 同一条点列 `progress` 从 1 回到 0，再叠一层 `alpha 0.08` 的残影。

## 3 硬常量
- 配色：板 #F8F8F5 · 墨 #424444 · 信号蓝 #2A5CB3 · 强调橙 #D88166 · 旧痕 #E4E4DF（示例值，取自海报）。
- 线宽：画图 16px；写字 15px；强调线 16px；旧痕 6px；线头平、线身不匀。
- 帧率与抽帧：30fps；一笔约 0.4~0.9s，标题整行 ≤ 3s，笔尖走在最前面。
- 字幕：底部居中的米白圆角标签（`kit.subtitle` 传 `radius`），中文 40px、英文 26px，深色字；画面底边 12% 不放笔迹。
- 构图：大字第一行字高 ≥ 205px（19% 短边）、宽 ≥ 画面 70%；第二行 ≥ 130px；小字 ≥ 90px；强调线宽 ≥ 画面 60%、线宽 ≥ 14px；四周留白 ≥ 5% 短边；笔迹不切边。
- 停留：一句话写完静止 ≥ 1.8s 再擦或移动，写进 timeline.js 的 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：手写字用 `kit.FONT.hand` 的 `fillText` 顶上（笔画感弱，但比黑体像）；磁贴用 `kit.circlePath` + 高光小圆点 + `kit.flatShadow`；马克笔用圆角矩形 + 笔帽色条 + `kit.softShadow`。
- 最低可接受：暖白板 + 抖线图形 + 单线手写大字 + 一道强调色横线 + 反光带。

## 5 禁用项
- 不许画手、手臂、光标；笔自己飘，磁贴自己动。
- 不许色块卡片、渐变填充、暗底；板面永远是暖白。
- 不许直线笔直、曲线光滑：一切线条都要抖，粗细要有起伏。
- 不许文字用 `fillText` 出黑体/宋体（除降级）；字是写出来的。
- 不许淡入淡出：出现靠写出来，消失靠擦掉。
- 不许强调色超过一处；不许把笔迹画出画框（板擦与磁贴除外）。
- 不许切镜；换区域靠 `whip` 或沿笔迹移动。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后；`hand()` 是例 1 里的辅助函数，例 2 直接用。
### 例 1：常规镜头——标题写上去，一道橙线扫过
```js
function shotTitle(t) {
  const C = { board: '#F8F8F5', ink: '#424444', accent: '#D88166', ghost: '#E4E4DF' };
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(kit.paper(W, H, { tone: C.board, seed: 4, blotch: 0.03, grain: 0.02 }), 0, 0);
  // 旧擦痕：很淡的一笔圆和一道横
  ctx.globalAlpha = 0.5; kit.strokeHand(ctx, [[1400, 180], [1560, 150], [1700, 210], [1500, 260]].map(p => p.map(v => v * U)), { color: C.ghost, width: 14, seed: 9, amp: 3 });
  ctx.globalAlpha = 1;
  // 斜向反光带：全片唯一的大面积亮区
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.moveTo(900 * U, 0); ctx.lineTo(1240 * U, 0); ctx.lineTo(940 * U, H); ctx.lineTo(600 * U, H); ctx.fill();
  // 标题两行逐字写出：字高 205px，占宽七成
  ctx.globalCompositeOperation = 'multiply';
  hand(ctx, '一杯咖啡的能量', 130 * U, 420 * U, 205 * U, snap(seg(t, 0.1, 2.0)), C.ink);
  hand(ctx, '咖啡因如何赶走困意', 134 * U, 640 * U, 130 * U, snap(seg(t, 0.5, 2.4)), C.ink);
  // 强调色下划线：一笔扫过，略带上扬
  kit.strokeHand(ctx, [[110, 760], [600, 748], [1100, 752], [1700, 728]].map(p => p.map(v => v * U)), { color: C.accent, width: 16, progress: ease.inOutCubic(seg(t, 1.6, 2.6)), amp: 2.5, seed: 7 });
  ctx.globalCompositeOperation = 'source-over';
  kit.subtitle(ctx, ['写出来才看得见', { text: 'WRITE IT, THEN SEE IT', size: 26 }], { x: 560 * U, y: H - 150 * U, w: 800 * U, size: 40, bg: 'rgba(248,248,245,0.92)', color: C.ink, radius: 18 * U, align: 'center' });
}
// 手写一行字：逐字按 k 写出，字体用 kit.FONT.hand（降级写法，字形仍带手写感）
function hand(ctx, txt, x, y, size, k, color) {
  for (let i = 0; i < txt.length; i++) {
    const kk = clamp(k * txt.length - i);
    if (kk <= 0) continue;
    ctx.save(); ctx.font = kit.font(size, kit.FONT.hand, 400); ctx.fillStyle = color; ctx.textAlign = 'left';
    ctx.beginPath(); ctx.rect(x + i * size * 1.02 - size * 0.1, y - size * 1.1, size * 1.3, size * 1.5);
    ctx.clip(); ctx.translate(0, (1 - kk) * size * 0.5); ctx.rotate((hash(i, 7) - 0.5) * 0.06);
    ctx.fillText(txt[i], x + i * size * 1.02, y + (hash(i, 3) - 0.5) * size * 0.08); ctx.restore();
  }
}```
### 例 2：招牌镜头——三步边写边圈，箭头跳着连
```js
function shotChain(t) {
  const C = { board: '#F8F8F5', ink: '#424444', blue: '#2A5CB3', accent: '#D88166', ghost: '#E4E4DF' };
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(kit.paper(W, H, { tone: C.board, seed: 4, blotch: 0.03, grain: 0.02 }), 0, 0);
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.moveTo(1100 * U, 0); ctx.lineTo(1440 * U, 0); ctx.lineTo(1140 * U, H); ctx.lineTo(800 * U, H); ctx.fill();
  const STEP = ['喝下咖啡', '挡住困意分子', '大脑保持清醒'], X = [330, 960, 1590], Y = 470;
  ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 3; i++) {
    const t0 = 0.2 + i * 0.9, k = snap(seg(t, t0, t0 + 0.8));
    // 每步一个小图标：方框四笔、四角出格
    const bx = X[i] * U, by = (Y - 150) * U, s = 150 * U;
    kit.strokeHand(ctx, [[bx, by], [bx + s, by - 6 * U]], { color: C.ink, width: 16, progress: clamp(k * 4), amp: 2, seed: i });
    kit.strokeHand(ctx, [[bx + s + 5 * U, by], [bx + s, by + s]], { color: C.ink, width: 16, progress: clamp(k * 4 - 1), amp: 2, seed: i + 3 });
    kit.strokeHand(ctx, [[bx + s, by + s + 6 * U], [bx - 4 * U, by + s]], { color: C.ink, width: 16, progress: clamp(k * 4 - 2), amp: 2, seed: i + 5 });
    kit.strokeHand(ctx, [[bx - 6 * U, by + s], [bx, by - 5 * U]], { color: C.ink, width: 16, progress: clamp(k * 4 - 3), amp: 2, seed: i + 7 });
    // 标签写在方框下面：按字数居中，不出框
    hand(ctx, STEP[i], (X[i] - STEP[i].length * 36) * U, (Y + 150) * U, 72 * U, k, C.ink);
    // 箭头跳到下一步：一道弧线加两笔箭头头部
    if (i < 2) {
      const ax = X[i] + 190, ay = Y - 80, ex = X[i + 1] - 190, ey = Y - 78, ka = snap(seg(t, t0 + 0.6, t0 + 1.0));
      kit.strokeHand(ctx, [[ax, ay], [(ax + ex) / 2, ay - 40], [ex, ey]].map(p => p.map(v => v * U)), { color: C.blue, width: 14, progress: ka, amp: 2, seed: 20 + i });
      kit.arrow(ctx, ex * U, ey * U, (ex - 46) * U, (ey - 26) * U, { color: C.blue, width: 14, head: 34 * U });
    }
  }
  // 招牌 loop-close：橙圈套住最后一步，越过闭合点
  kit.strokeHand(ctx, Array.from({ length: 40 }, (_, j) => { const a = -0.4 + (TAU + 0.35) * j / 39; return [(X[2] + Math.cos(a) * 230) * U, (Y - 80 + Math.sin(a) * 190) * U]; }), { color: C.accent, width: 16, progress: ease.inOutCubic(seg(t, 2.1, 3.0)), amp: 2.4, seed: 13 });
  ctx.globalCompositeOperation = 'source-over';
  kit.subtitle(ctx, ['三步写完，圈住答案', { text: 'THREE STEPS, ONE ANSWER', size: 26 }], { x: 560 * U, y: H - 150 * U, w: 800 * U, size: 40, bg: 'rgba(248,248,245,0.92)', color: C.ink, radius: 18 * U, align: 'center' });
}
```

## 7 融合接口
- 可借出：板色 `#F8F8F5`、墨色 `#424444`、强调橙 `#D88166`、字体 Segoe Print；动作 write-on；转场 cut / whip
- 相容：手绘笔记（sketchnote）、马克笔纸（marker-paper）、线稿图解（hardcore-info）——本风格出「实时写画」的过程感，对方出整理好的版面
- 融合做法：对方 palette 带上 `#F8F8F5` 或 `#424444`、type 带上 Segoe Print；相邻两镜 transitions 都留 cut / whip
- 不能混：带暗底、发光、实拍或立体等距的风格——暖白板面与 multiply 墨色一破就不像

## 8 自检清单
- [ ] 板面是暖白且带一道斜向反光带与几处淡旧痕；全片没有暗底、色块卡片、渐变填充
- [ ] 所有线条都是抖线，粗细 14~20px；圆越过闭合点，方框四角出格
- [ ] 大字是逐笔写出来的单线手写（strokeHand），第一行字高 ≥ 205px、宽 ≥ 画面 70%
- [ ] 强调色全片只出现一处（横线或圈），线宽 ≥ 14px
- [ ] 画面上没有手、手臂、光标；消失靠擦不靠淡出
- [ ] 墨用 multiply 合成，重叠处更深；字幕是米白圆角标签，底边 12% 没有笔迹
- [ ] 每句话写完静止 ≥ 1.8s（写进 HOLDS）；换区域用 whip 或沿笔迹移动，不切镜
