# 复古半调案卷（halftone-dossier）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
复古印刷案卷：米色档案纸上，半调网点当明暗，超粗标题带套印错位，印章砸下来——一条片子就是一份逐页读出的档案。
对照 posters/halftone-dossier.webp，像不像看这 5 条：
1. 暖米色纸底带细颗粒，四角有暗角；每镜至少一大片半调网点（径向光晕或边缘聚集）占画面 40%~60%。
2. 网点是一颗颗看得清的圆点，点距 20~26px；明暗全靠点的大小，没有渐变、没有发光。
3. 超粗标题靠左上，字高 150~230px，右下错位 8px 印着另一色的影子；大数字可以冲出画框。
4. 档案装置齐全：左上案卷号与章节标签、右上状态标签、墨色胶囊字幕条（纸色字，关键词换高亮色）。
5. 主体是 7px 墨线勾勒的平涂色块或图形，线条在线沸；色块里可以叠一层网点。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'halftone-dossier',
  palette: ['#F3E9D2', '#1B2A6B', '#2E5BFF', '#FF4F9A', '#FFD23F', '#E03131'],
  type: ['SimSun', 'Microsoft YaHei'],
  subtitle: 'bottom-center, 38px, 墨色圆角条 + 纸色字, 关键词用高亮色',
  moves: ['stamp-slam', 'dot-bloom', 'exhibit-numeral', 'pop-in', 'dot-wipe', 'board-pan'],
  signature: 'stamp-slam',
  transitions: ['cut', 'dot-wipe'],
};
```

- stamp-slam：印章从 2.6 倍砸到 1 倍（0.09 秒），带回弹与画面轻震（招牌动作）。
- dot-bloom：网点密度场鼓起或散开，点变大就是情绪上来。
- exhibit-numeral：巨大的半调数字从主体背后升起，给展品编号。
- pop-in：元素带过冲弹入（升起或放大），没有淡入。
- dot-wipe：一网格子圆点长大盖满画面再缩回，盖住时换景。
- board-pan：镜头横移扫过钉成一排的展品。

## 2 实现路线
路线：印刷材质。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸、网点光晕与装置：范例末尾的 `dossier(C, hx, hy)` 每镜开头调一次（纸底 + 以 (hx, hy) 为心的光晕 + 档案标签）
- 网点：`kit.halftone(ctx, pathFn, { step: 22, color, density: (x, y) => … })`，density 传函数才有疏密
- 主体：平涂 `ctx.fill()` + `ctx.lineWidth = 7 * U; ctx.stroke()` 勾墨线；手绘线用 `kit.strokeHand(ctx, pts, { boil: kit.boil(t, 10) })`
- 半调填充的字或形状：先画进 `kit.toTexture`，贴图上 `globalCompositeOperation = 'source-atop'` 叠一层 kit.halftone
- 标题：同一行字画两遍，先印偏 8px 的套印色再印墨色；宋体细，同色 `strokeText` 描 6px 加粗
- 字幕条：`kit.roundRectPath` 画墨色胶囊，字一段一段 fillText，关键词换色
- 收尾：`kit.vignette(ctx, W, H, { strength: 0.25 })`
关键算法：
1. 套印错位：`for (const [dx, dy, col] of [[8, 8, C.pink], [0, 0, C.ink]])` 同一处字画两遍。
2. 印章：`scale = lerp(2.6, 1, ease.inCubic(seg(t, t0, t0 + 0.09)))`，落地后叠一个 `spring` 小回弹，整体转 ±0.14 弧度。
3. 线沸只给角色：`kit.boil(t, 10)` 换种子；字、网点、标签都不抖。
4. 弹入统一用 `ease.outBack(seg(t, t0, t0 + 0.4))`。

## 3 硬常量
- 配色：纸 #F3E9D2 · 墨 #1B2A6B · 套印蓝 #2E5BFF · 高亮粉 #FF4F9A · 点黄 #FFD23F · 印章红 #E03131（示例值）。
- 线宽：轮廓 7px 墨线；标题错位 8px；小标签圆角 10px、字幕条圆角 37px。
- 帧率与抽帧：变换 30fps；线沸 `kit.boil(t, 10)`。
- 字幕：底部居中墨色胶囊高 74px，纸色字 38px；停留 ≥ 1.8s。
- 构图：标题靠左上、主体偏右中、字幕条底部居中；网点光晕占 40%~60%；主体高 ≥ 短边 35%。
- 装置：左上「案卷 No.」与章节标签、右上状态标签，每帧都在。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：角色用几何拼——圆头 + 椭圆身 + 粗墨线 + 两个高光眼睛；一杯咖啡 = 圆角方杯身 + 圆弧把手 + 网点奶泡。
- 最低可接受：纸底 + 一大片可见网点 + 粗墨线平涂主体 + 错位粗标题。

## 5 禁用项
- 不许渐变、发光、透明度过渡；明暗只能靠网点。
- 不许网点细过 20px 一步（会编成摩尔纹）。
- 不许线沸加在字、网点、标签上。
- 不许淡入淡出与叠化；换景只有硬切或网点擦除。
- 不许超过五色加纸；不许没有档案装置的空画面。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；两段一起贴到 index.html 现有 import 之后（例 2 用了例 1 末尾的 `dossier()`）。
### 例 1：常规镜头——档案装置、网点光晕、错位粗标题、粗墨线的咖啡杯
```js
function shotHeadline(t) {
  const C = { paper: '#F3E9D2', ink: '#1B2A6B', cobalt: '#2E5BFF', pink: '#FF4F9A' };
  dossier(C, 1320, 560);
  // 超粗标题：先印偏 8px 的套印色，再印墨色；宋体细，同色描 6px 加粗
  const k = ease.outBack(seg(t, 0.2, 0.7));
  ctx.font = kit.font(200, kit.FONT.song, 900); ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
  for (const [dx, dy, col] of [[8, 8, C.pink], [0, 0, C.ink]])
    kit.withTransform(ctx, { x: (120 + dx) * U, y: (560 + dy) * U, scale: lerp(0.6, 1, k) }, () => {
      ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 6 * U; ctx.strokeText('一杯咖啡', 0, 0); ctx.fillText('一杯咖啡', 0, 0);
    });
  // 主体：平涂 + 7px 墨线，把手是线沸的手绘线，杯口叠网点
  kit.withTransform(ctx, { x: 1320 * U, y: 800 * U, scale: ease.outBack(seg(t, 0.8, 1.25)) }, () => {
    const body = c => kit.roundRectPath(c, -170 * U, -380 * U, 340 * U, 380 * U, 48 * U);
    ctx.fillStyle = '#F08A3C'; body(ctx); ctx.fill();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 7 * U; body(ctx); ctx.stroke();
    kit.strokeHand(ctx, [[168, -280], [262, -250], [262, -130], [168, -100]].map(p => p.map(v => v * U)), { color: C.ink, width: 7 * U, boil: kit.boil(t, 10) });
    kit.withClip(ctx, body, () => kit.halftone(ctx, c => kit.rectPath(c, -170 * U, -380 * U, 340 * U, 130 * U), { step: 14, color: C.paper, density: 0.9 }));
  });
  kit.vignette(ctx, W, H, { strength: 0.25 });
}
function dossier(C, hx, hy) {
  ctx.drawImage(kit.paper(W, H, { tone: C.paper, seed: 5, blotch: 0.08 }), 0, 0);
  kit.halftone(ctx, c => kit.rectPath(c, 0, 0, W, H), { step: 22, color: C.cobalt, density: (x, y) => clamp(1 - Math.hypot(x - hx * U, y - hy * U) / (640 * U), 0, 1) * 0.7 });
  ctx.font = kit.font(26, kit.FONT.hei, 700); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  for (const [x, s, bg, fg] of [[60, '案卷 No. 042', C.ink, C.paper], [340, '第二章 · 咖啡因', C.paper, C.ink], [1660, '● 已归档', C.pink, C.paper]]) {
    ctx.fillStyle = bg; kit.roundRectPath(ctx, x * U, 40 * U, ctx.measureText(s).width + 36 * U, 52 * U, 10 * U); ctx.fill();
    ctx.fillStyle = fg; ctx.fillText(s, (x + 18) * U, 66 * U);
  }
}
```
### 例 2：招牌镜头——半调大数字、印章砸下、带高亮关键词的字幕条
```js
function shotVerdict(t) {
  const C = { paper: '#F3E9D2', ink: '#1B2A6B', cobalt: '#2E5BFF', pink: '#FF4F9A', yellow: '#FFD23F', red: '#E03131' };
  dossier(C, 700, 600);
  // 半调大数字：贴图上用 source-atop 叠网点，只在字里出现；从底下升起
  ctx.drawImage(kit.memo('exhibit-3', () => kit.toTexture(W, H, x => {
    x.font = kit.font(620, kit.FONT.song, 900); x.textAlign = 'center'; x.fillStyle = C.yellow; x.strokeStyle = C.yellow; x.lineWidth = 18; x.lineJoin = 'round';
    x.strokeText('3', 800 * U, 880 * U); x.fillText('3', 800 * U, 880 * U);
    x.globalCompositeOperation = 'source-atop'; kit.halftone(x, c => kit.rectPath(c, 0, 0, W, H), { step: 22, color: C.pink, angle: Math.PI / 4, density: 0.4 });
  })), 0, -300 * U * (1 - ease.outBack(seg(t, 0, 0.5))));
  // 展品：平涂 + 7px 墨线；暗面靠网点变密，不靠渐变
  ctx.fillStyle = C.yellow; ctx.strokeStyle = C.ink; ctx.lineWidth = 7 * U;
  kit.circlePath(ctx, 560 * U, 600 * U, 200 * U); ctx.fill(); ctx.stroke();
  kit.withClip(ctx, c => kit.circlePath(c, 560 * U, 600 * U, 200 * U), () => kit.halftone(ctx, c => kit.rectPath(c, 360 * U, 400 * U, 400 * U, 400 * U), { step: 16, color: C.pink, density: (x, y) => (x - 500 * U) / (260 * U) }));
  ctx.fillStyle = C.ink; for (const dx of [-70, 70]) { ctx.beginPath(); ctx.arc((560 + dx) * U, 560 * U, 22 * U, 0, Math.PI * 2); ctx.fill(); }
  // 印章：0.09 秒从 2.6 倍砸到 1 倍，落地后小回弹
  const sc = lerp(2.6, 1, ease.inCubic(seg(t, 0.9, 0.99))) * (1 - 0.06 * (1 - spring(t - 0.99, { freq: 3, damp: 0.3 })));
  kit.withTransform(ctx, { x: 1300 * U, y: 420 * U, scale: sc, rot: -0.14 }, () => {
    ctx.strokeStyle = C.red; ctx.lineWidth = 10 * U; kit.roundRectPath(ctx, -260 * U, -90 * U, 520 * U, 180 * U, 22 * U); ctx.stroke();
    ctx.lineWidth = 4 * U; kit.roundRectPath(ctx, -238 * U, -70 * U, 476 * U, 140 * U, 14 * U); ctx.stroke();
    ctx.fillStyle = C.red; ctx.font = kit.font(120, kit.FONT.hei, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('清醒', 0, 8 * U);
  });
  // 字幕条：墨色胶囊 + 粉色错位，关键词换高亮色
  const a = '第三步：', b = '保持清醒'; ctx.font = kit.font(38, kit.FONT.sans, 700); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const wa = ctx.measureText(a).width, w = wa + ctx.measureText(b).width + 60 * U, x = W / 2 - w / 2, y = H - 170 * U, h = 74 * U;
  ctx.fillStyle = C.pink; kit.roundRectPath(ctx, x + 8 * U, y + 8 * U, w, h, 37 * U); ctx.fill();
  ctx.fillStyle = C.ink; kit.roundRectPath(ctx, x, y, w, h, 37 * U); ctx.fill();
  ctx.fillStyle = C.paper; ctx.fillText(a, x + 30 * U, y + h / 2); ctx.fillStyle = C.yellow; ctx.fillText(b, x + 30 * U + wa, y + h / 2);
  kit.vignette(ctx, W, H, { strength: 0.25 });
}
```

## 7 融合接口
- 可借出：纸色 `#F3E9D2`、墨色 `#1B2A6B`、字体 SimSun；动作 stamp-slam；转场 cut / dot-wipe。
- 相容：印刷与海报类（pop-art、silkscreen-poster）、信息卡类（hardcore-info）——用它出材质与印章，用对方出数据版式。
- 融合做法：对方 palette 带上 `#F3E9D2` 或 `#1B2A6B`；相邻两镜 transitions 都留 cut / dot-wipe。
- 不能混：带发光、真渐变、实拍照片的风格——印刷感一破就成了普通扁平动画。

## 8 自检清单
- [ ] 每帧都有单颗看得清的网点与档案装置；没有任何渐变与发光
- [ ] 标题与数字 ≥ 150px 并带 8px 套印错位
- [ ] 主体是 7px 墨线的平涂，线沸只加在角色与道具上
- [ ] 字幕条是墨色胶囊，关键词换了高亮色；印章至少砸一次
- [ ] 全片不超过五色加纸，四角有暗角
