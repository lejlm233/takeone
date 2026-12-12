# 包豪斯几何（bauhaus-shapes）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
只用圆、方、三角、弧和直线讲关系：形状就是数量（面积即数字），字只点名，大色场冲出画框。
对照 posters/bauhaus-shapes.webp，像不像看这 5 条：
1. 至少一块纯色大场（斜坡 / 色带 / 方块）占画面 20%~40%，一条边冲出画框；纸色占四到六成。
2. 主体是圆 / 方 / 三角的实心平涂，硬边、无描边无阴影；主角图形高 ≥ 短边 15%。
3. 字只当标签：一个大数字或大标题（字高 ≥ 短边 12%，粗几何无衬线）加一行宽字距小字；反白字只在色场上。
4. 纸 + 五个纯色，没有纯黑、没有暗底；纸上有一层很轻的颗粒。
5. 有一层细构造线（网格、弧、切线或中心十字），图形与字落在线上。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'bauhaus-shapes',
  palette: ['#F8F7F3', '#0E9F7A', '#2138C8', '#F4E04D', '#D5DCEE', '#161C3A'],
  type: ['Arial Black', 'Microsoft YaHei'],
  subtitle: 'bottom-right, 36px CN / 28px EN, 纸色块 + 竖杠',
  moves: ['roll', 'grow-rings', 'slide-lock', 'swing-flat', 'sweep-wedge', 'retract'],
  signature: 'grow-rings',
  transitions: ['cut', 'grid-match', 'whip', 'through-shape'],
};
```

- roll：圆纯滚（转角 = 路程 ÷ 半径），走过的路径留在屏上。
- grow-rings：每长一级，外面落一圈次色环，最新的在最外（招牌动作）。
- slide-lock：方块沿网格线滑到位，带过冲后锁住。
- swing-flat：斜坡绕一个角摆平成基线。
- sweep-wedge：杆绕支点转动，身后留下次色扇形。
- retract：构造线从一端缩回，不淡出。

## 2 实现路线
路线：纯 2D 平涂图形。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸：`ctx.drawImage(kit.paper(W, H, { tone: C.paper, seed: 3, grain: 0.03 }), 0, 0)`
- 场：`ctx.fillStyle = C.field; kit.polyPath(ctx, pts); ctx.fill()`——顶点写到画框外，边就冲出去
- 构造线：次色 `2 * U` 宽，moveTo / lineTo，长度乘进度画与收
- 主角：`ctx.fillStyle = col; kit.circlePath(ctx, x, y, r); ctx.fill()`；三角 polyPath + fill；路径墨色 5px 平头
- 字：`kit.textReveal(ctx, str, x, y, k, { size, color })`；宽字距用 `ctx.letterSpacing`；斜面上的字包在 `kit.withTransform(ctx, { x, y, rot }, …)` 里
- 字幕：相机 restore 之后 `kit.subtitle(ctx, [cn, { text: en, size: 28 }], { x, y, w, bg: C.paper, color: C.ink, size: 36, bar: C.hero })`
关键算法：
1. 面积守恒：半径 = 原半径 × √倍数（翻倍 ×1.414）；小到读不出就改构图，不改比例。
2. 纯滚：圆心走过 s，圆转过 s ÷ r；身上点一个纸色小点才看得出在滚。
3. 落环：第 i 级环半径 = 主角半径 + i × 13px，只描不填，`ease.outBack` 带过冲。
4. 字入场 `k = snap(seg(t, t0, t0 + 0.6))` 从基线槽升起；收线用 `1 - seg(...)` 乘线长。

## 3 硬常量
- 配色：纸 #F8F7F3 · 主角 #0E9F7A · 场 #2138C8 · 支点 #F4E04D · 次色 #D5DCEE · 墨 #161C3A（示例值）。
- 线宽：路径 5px 平头；构造线 2~3px；落环 9px。
- 帧率与抽帧：30fps 全动态；大东西慢、小东西快，落点用 outBack 过冲。
- 字幕：右下角纸色块宽 440px，左缘 6px 主角色竖杠；中文 36px 在上、英文 28px 在下，各一行；这个角留空。
- 构图：每帧至多一块场，占 20%~40% 且冲出画框；主角图形高 ≥ 短边 15%；大数字 ≥ 130px；中文 ≥ 34px，一景一行。
- 停留：比较画面静止 ≥ 2.5s 再读数，写进 timeline.js 的 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：具体物件只取几何关系——圆是会动的东西、方是重量、三角是坡度或支点；一杯咖啡 = 方（杯身）+ 圆环（把手）。
- 最低可接受：纸底 + 六色平涂几何 + 大字标签 + 细构造线。

## 5 禁用项
- 不许渐变、投影、发光、模糊、半透明叠色、圆角矩形。
- 不许暗底或大面积墨色；墨只用于线和字。
- 不许为好看弯曲比例，面积必须等于数字。
- 不许淡入淡出：字从基线槽升起，线只缩回。
- 不许字压在构造线上；不许页眉、居中堆叠、翻页；一帧只有一块场。
- 不许物件细节（零件、屏幕、人脸）。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——标题落在方块上，主角点沿基线滚入
```js
function shotTitle(t) {
  const C = { paper: '#F8F7F3', hero: '#0E9F7A', pivot: '#F4E04D', second: '#D5DCEE', ink: '#161C3A' };
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(kit.paper(W, H, { tone: C.paper, seed: 3, grain: 0.03 }), 0, 0);
  // 场：支点方块，左、上两边冲出画框，占画面两成
  const sq = snap(seg(t, 0.2, 0.9));
  ctx.fillStyle = C.pivot; ctx.fillRect(-240 * U, (-120 + 300 * (1 - sq)) * U, 1000 * U, 700 * U);
  // 构造线先画，2.2s 起缩回；线不穿字
  const back = snap(seg(t, 2.2, 2.9));
  ctx.strokeStyle = C.second; ctx.lineWidth = 2 * U; ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(120 * U, 640 * U); ctx.lineTo(1800 * U, 640 * U);
  ctx.moveTo(1180 * U, (640 - 520 * (1 - back)) * U); ctx.lineTo(1180 * U, 640 * U); ctx.stroke();
  // 字从基线槽升起；英文小字加宽字距
  kit.textReveal(ctx, '一杯咖啡的能量', 150 * U, 430 * U, snap(seg(t, 0.6, 1.3)), { size: 132, color: C.ink, family: kit.FONT.hei });
  ctx.save(); ctx.letterSpacing = `${10 * U}px`;
  kit.textReveal(ctx, 'ENERGY IN A CUP', 156 * U, 520 * U, snap(seg(t, 1.0, 1.7)), { size: 40, weight: 500, dir: 'right' });
  ctx.restore();
  // 主角沿基线纯滚
  const s = ease.inOutCubic(seg(t, 1.2, 2.6)) * 1410 * U, r = 86 * U;
  ctx.strokeStyle = C.ink; ctx.lineWidth = 5 * U;
  ctx.beginPath(); ctx.moveTo(150 * U, 830 * U); ctx.lineTo(150 * U + s, 830 * U); ctx.stroke();
  kit.withTransform(ctx, { x: 150 * U + s, y: 830 * U - r, rot: s / r }, () => {
    ctx.fillStyle = C.hero; kit.circlePath(ctx, 0, 0, r); ctx.fill();
    ctx.fillStyle = C.paper; kit.circlePath(ctx, r * 0.5, 0, r * 0.14); ctx.fill();
  });
  // 字幕：右下纸色块 + 竖杠，中文大、英文小
  kit.subtitle(ctx, ['形状就是数量', { text: 'SHAPES ARE NUMBERS', size: 28 }], { x: W - 500 * U, y: H - 170 * U, w: 440 * U, bg: C.paper, color: C.ink, size: 36, bar: C.hero });
}
```
### 例 2：招牌镜头——滚雪球，每长一级落一圈环
```js
function shotSnowball(t) {
  const C = { paper: '#F8F7F3', hero: '#0E9F7A', field: '#2138C8', second: '#D5DCEE', ink: '#161C3A' };
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(kit.paper(W, H, { tone: C.paper, seed: 3, grain: 0.03 }), 0, 0);
  // 场：一块斜坡，底边与左右冲出画框，占画面三成
  ctx.fillStyle = C.field; kit.polyPath(ctx, [[-100, 1120], [2100, 330], [2100, 1120]].map(p => p.map(v => v * U))); ctx.fill();
  const k = (330 - 1120) / 2200, a = Math.atan(k), ca = Math.cos(a), sa = Math.sin(a);
  // 半径每级 × √2，三级 ×2.83
  const s = ease.inOutCubic(seg(t, 0, 2.8)) * 1500 * U, r = (62 * 2 ** (1.5 * s / (1500 * U))) * U;
  const cx = -100 * U + ca * s + sa * r, cy = 1120 * U + sa * s - ca * r;
  // 构造线：过圆心的中心十字，跟着圆走
  ctx.strokeStyle = C.paper; ctx.lineWidth = 2 * U; ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(cx - r - 40 * U, cy); ctx.lineTo(cx + r + 40 * U, cy); ctx.moveTo(cx, cy - r - 40 * U); ctx.lineTo(cx, cy + r + 40 * U); ctx.stroke();
  // 坡面上的反白大字：随坡旋转，一步一个
  for (let i = 1; i <= 3; i++)
    kit.withTransform(ctx, { x: (480 + i * 280) * U, y: (1120 + (580 + i * 280) * k + 150) * U, rot: a }, () =>
      kit.textReveal(ctx, String(2 ** (i - 1)), 0, 0, snap(seg(t, i * 0.9, i * 0.9 + 0.5)), { size: 150, color: C.paper, family: kit.FONT.display }));
  // 每长一级：一圈次色环带过冲地落在外面
  for (let i = 1; i <= 3; i++) {
    const land = ease.outBack(seg(t, i * 0.9 - 0.15, i * 0.9 + 0.35));
    if (land > 0) { ctx.strokeStyle = C.second; ctx.lineWidth = 9 * U; kit.circlePath(ctx, cx, cy, (r + i * 13 * U) * land); ctx.stroke(); }
  }
  // 主角沿坡纯滚
  kit.withTransform(ctx, { x: cx, y: cy, rot: s / r }, () => {
    ctx.fillStyle = C.hero; kit.circlePath(ctx, 0, 0, r); ctx.fill();
    ctx.fillStyle = C.paper; kit.circlePath(ctx, r * 0.5, 0, r * 0.14); ctx.fill();
  });
  // 字幕：同例 1，换字
  kit.subtitle(ctx, ['面积翻倍，半径只多 1.41', { text: 'AREA ×2 = RADIUS ×1.41', size: 28 }], { x: W - 500 * U, y: H - 170 * U, w: 440 * U, bg: C.paper, color: C.ink, size: 36, bar: C.hero });
}
```

## 7 融合接口
- 可借出：纸色 `#F8F7F3`、主色 `#0E9F7A`、字体 Arial Black；动作 grow-rings；转场 cut / whip
- 相容：扁平图解（pictogram-motion、flat-space-explainer）与数据类（dataviz）——用它讲比例，用对方讲细节
- 融合做法：对方 palette 带上 `#F8F7F3` 或 type 带上 Arial Black；相邻两镜 transitions 都留 cut / whip
- 不能混：带渐变、阴影、发光、实拍的风格——平涂硬边一破就不像

## 8 自检清单
- [ ] 面积与数字成比例，没有为构图弯曲；圆 = 动、方 = 重、三角 = 坡，全片一致
- [ ] 每帧至多一块场（20%~40% 且出血）；全片 ≤ 6 色，没有渐变 / 投影 / 发光 / 圆角
- [ ] 构造线先画后收，收法是缩回不是淡出；字没压在线上
- [ ] 字从基线槽升起；中文 ≥ 34px 一景一行，大数字 ≥ 130px
- [ ] 字幕块固定右下并带主角色竖杠，主体没进这个角
- [ ] 比较画面静止 ≥ 2.5s（写进 HOLDS）；grow-rings 至少出现一次，每镜入口不重样
