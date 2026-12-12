# 象形运动图形（pictogram-motion）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一张卡 = 一个象形图做一个动作 + 一个巨大标题 + 一行第二语言 + 角标小字；背景是同色系五阶的大圆盘图案铺满。
对照 posters/pictogram-motion.webp，像不像看这 5 条：
1. 背景图案铺满整幅、没有留白：圆盘 / 半圆 / 套环按网格排，格子边长 ≈ 短边 1/6，同一色相五个明度阶。
2. 有一整行被切开横移，与上下行错开一格以上（招牌）：图案被行边界切开，切口上下对不齐。
3. 舞台是一个大圆盘，直径 ≈ 短边 46%，偏右；象形图站在圆盘里、高 ≥ 短边 30%，只用同一档圆头粗条、无描边。
4. 标题字号 ≥ 短边 13%、左对齐贴左缘 7%、整行宽不超过画面一半；它下面紧跟第二语言一行与一个小标签条；文字全在左半幅。
5. 四角有等宽小字（≥ 24px），底边一排竖刻度做进度条（当前那根更长）；整幅只有一次很轻的光扫过圆盘。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'pictogram-motion',
  palette: ['#047367', '#01685F', '#19897A', '#8ED6BE', '#F9F3EA', '#F4B81D'],
  type: ['Arial Black', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'bottom-left, 34px CN / 24px EN, 章节最暗阶色带 + 无圆角',
  moves: ['row-shift', 'mask-rise', 'disc-stage', 'bar-pose', 'tick-run', 'quarter-disc'],
  signature: 'row-shift',
  transitions: ['cut', 'row-slide', 'column-drop', 'push', 'quarter-disc', 'iris'],
};
```

- row-shift：背景图案整行横移一格或几格，上下行方向相反（招牌动作）。
- mask-rise：字从一条看不见的横线下沿滑上来，线以上才可见，不淡入。
- disc-stage：主角象形图落在一个大圆盘上，圆盘比主角大一圈。
- bar-pose：象形图由圆头粗条摆出姿势，摆动只动一两根条。
- tick-run：底部刻度逐根点亮，当前那根伸长。
- quarter-disc：四分之一圆从格子角上长出来盖住一格。

## 2 实现路线
路线：纯 2D 平涂图形。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 图案：`kit.memo('pat' + W + H, () => kit.toTexture(W * 2, H, c => drawPattern(c, W * 2, H, cell)))`——画成两倍宽，只画一次
- 行错位：`ctx.drawImage(tex, ((k % W) + W) % W, r * cell, W, cell, 0, r * cell, W, cell)`——按行换源区，不露底
- 圆盘：`ctx.fillStyle = C.deep; kit.circlePath(ctx, cx, cy, 250 * U); ctx.fill()`
- 象形图：`ctx.lineCap = 'round'; ctx.lineWidth = 56 * U; ctx.strokeStyle = C.cream; ctx.beginPath(); ctx.moveTo(…); ctx.lineTo(…); ctx.stroke()`
- 字：`kit.textReveal(ctx, str, 70 * U, y, k, { size: 140, color: C.cream, family: kit.FONT.display })`；标签条 `kit.subtitle(ctx, [str], { x, y, w, bg: C.mint, color: C.deep, size: 24 })`
- 角标与刻度：`ctx.font = kit.font(24, kit.FONT.mono, 500)`；刻度 `ctx.fillRect(x, H - 100 * U, 4 * U, 36 * U)`
关键算法：
1. 图案缓存键只含画幅（`'pat' + W + H`），绝不把时间放进去，否则每帧重画一遍。
2. 纹理画成两倍宽，行错位只换源区 x、不换目标区，横移几格都不露底。
3. 行错位：`k = Math.round(ease.inOutCubic(seg(t, t0, t1)) * n) * cell * (r % 2 ? 1 : -1)`，整格跳、不做半格。
4. 单元内容按 `hash(i * 7 + r * 131, 5)` 选圆盘、半圆或套环，旋转取 90° 的倍数。
5. 字入场 `k = snap(seg(t, t0, t0 + 0.5))`，第二语言晚 0.08s，标签再晚。

## 3 硬常量
- 配色：底 #047367 · 暗阶 #01685F · 中阶 #19897A · 亮阶 #2E9185 · 最亮 #8ED6BE · 米白 #F9F3EA · 点缀 #F4B81D（示例值，取自海报）。
- 线宽：象形图圆头条 56px；把手 38px；刻度 4px；无描边。
- 帧率与抽帧：24fps；动作落点对齐整拍，行错位与转场各占几帧。
- 字幕：左下角色带（最暗阶），中文 34px 在上、英文 24px 在下，宽 600px，无圆角；不压标题。
- 构图：图案铺满，格子 180px（短边 1/6）；圆盘直径 500px（46% 短边）、圆心 x ≈ 70%；象形图高 ≥ 324px（30% 短边）；标题 140px（13% 短边）、左缘 70px、宽 ≤ 画面 50%；第二语言 74px；标签条与角标 24px；刻度 4×36px（当前）、4×18px（其余）。
- 停留：要读的卡片静止 ≥ 1.6s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：物件只用圆头粗条、圆盘、半圆拼：杯子 = 斜条 + 半圆把手；伞 = 半圆 + 竖条；人 = 圆头 + 四根条（无脸）。
- 最低可接受：五阶图案铺满 + 大圆盘舞台 + 圆头条象形图 + 巨大标题 + 角标刻度。

## 5 禁用项
- 不许描边、投影、发光、渐变（只许圆盘上一道光扫）、圆角矩形卡片。
- 不许象形图画五官、表情、衣服细节；一个象形图最多两种色阶。
- 不许两种以上色相大面积并存：点缀色只给主角或一个强调件。
- 不许淡入淡出与叠化；字从线下滑出，图案整行横移。
- 不许文字压象形图；不许图案退到只剩一角留白。
- 不许立体、等距、透视；不许借用真实赛事的图形、徽标或色名。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后；`drawPattern` 是例 1 里的辅助函数，例 2 直接用。
### 例 1：常规镜头——标题卡，图案铺满，杯子站在圆盘上
```js
function shotCard(t) {
  const C = { disc: '#00675E', deep: '#01685F', mint: '#8ED6BE', cream: '#F9F3EA', accent: '#F4B81D' };
  const cell = 180 * U, tex = kit.memo('pat' + W + H, () => kit.toTexture(W * 2, H, c => drawPattern(c, W * 2, H, cell)));
  // 招牌 row-shift：奇偶行整格横移、方向相反
  const jump = Math.round(ease.inOutCubic(seg(t, 0.2, 0.9)) * 2) * cell;
  for (let r = 0; r * cell < H; r++) ctx.drawImage(tex, (((r % 2 ? jump : -jump) % W) + W) % W, r * cell, W, cell, 0, r * cell, W, cell);
  const cx = 1340 * U, cy = 480 * U; ctx.fillStyle = C.disc; kit.circlePath(ctx, cx, cy, 250 * U); ctx.fill();
  ctx.lineCap = 'round'; ctx.lineWidth = 56 * U; ctx.strokeStyle = C.cream;
  ctx.beginPath(); ctx.moveTo(cx - 120 * U, cy - 140 * U); ctx.lineTo(cx - 90 * U, cy + 190 * U); ctx.lineTo(cx + 90 * U, cy + 190 * U); ctx.lineTo(cx + 120 * U, cy - 140 * U); ctx.stroke();
  ctx.lineWidth = 38 * U; ctx.beginPath(); ctx.arc(cx + 150 * U, cy + 20 * U, 78 * U, -Math.PI / 2, Math.PI / 2); ctx.stroke();
  ctx.strokeStyle = C.accent; ctx.beginPath(); ctx.moveTo(cx - 35 * U, cy - 210 * U); ctx.lineTo(cx - 35 * U, cy - 330 * U); ctx.moveTo(cx + 35 * U, cy - 210 * U); ctx.lineTo(cx + 35 * U, cy - 330 * U); ctx.stroke();
  // 文字区压一层底色把图案降到低对比；mask-rise：标题先、第二语言晚 0.08s、标签条再晚
  ctx.fillStyle = 'rgba(1,104,95,0.55)'; ctx.fillRect(0, 250 * U, 1020 * U, 420 * U);
  kit.textReveal(ctx, '一杯咖啡的能量', 70 * U, 400 * U, snap(seg(t, 0.1, 0.6)), { size: 140, color: C.cream, family: kit.FONT.display });
  kit.textReveal(ctx, '咖啡因如何赶走困意', 74 * U, 520 * U, snap(seg(t, 0.18, 0.68)), { size: 74, color: C.cream, family: kit.FONT.hei });
  kit.subtitle(ctx, ['ENERGY IN A CUP · CAFFEINE'], { x: 74 * U, y: 580 * U, w: 480 * U, bg: C.mint, color: C.deep, size: 24, family: kit.FONT.mono });
  ctx.fillStyle = C.cream; ctx.font = kit.font(24, kit.FONT.mono, 500); ctx.fillText('LINE 1  00:03', 70 * U, 76 * U);
  for (let i = 0; i < 8; i++) ctx.fillRect((70 + i * 200) * U, H - (i === 0 ? 100 : 70) * U, 4 * U, (i === 0 ? 36 : 18) * U);
  kit.subtitle(ctx, ['形状只说一件事', { text: 'ONE SIGN, ONE IDEA', size: 24 }], { x: 70 * U, y: H - 230 * U, w: 600 * U, bg: C.deep, color: C.cream, size: 34 });
}
// 图案画成两倍宽的一整张纹理：五阶同色相，圆盘 / 半圆 / 套环按网格排
function drawPattern(c, PW, PH, cell) {
  const T = ['#01685F', '#047367', '#19897A', '#2E9185', '#8ED6BE'];
  c.fillStyle = T[1]; c.fillRect(0, 0, PW, PH);
  for (let r = 0; r * cell < PH; r++) for (let i = 0; i * cell < PW; i++) {
    const h = hash(i * 7 + r * 131, 5), x = (i + 0.5) * cell, y = (r + 0.5) * cell, R = cell * 0.62;
    c.fillStyle = T[(h * 5) | 0]; c.beginPath(); c.arc(x, y, R, 0, h < 0.4 ? TAU : h < 0.7 ? Math.PI : h < 0.85 ? Math.PI * 1.5 : TAU); c.fill();
    if (h >= 0.85) { c.fillStyle = T[1]; kit.circlePath(c, x, y, R * 0.45); c.fill(); }
  }
}
```
### 例 2：招牌镜头——三步卡片，行错位逐行起跳，点缀色只给当前步
```js
function shotRun(t) {
  const C = { disc: '#00675E', deep: '#01685F', mint: '#8ED6BE', cream: '#F9F3EA', accent: '#F4B81D' };
  const cell = 180 * U, tex = kit.memo('pat' + W + H, () => kit.toTexture(W * 2, H, c => drawPattern(c, W * 2, H, cell)));
  const STEP = ['喝下咖啡', '挡住困意分子', '大脑保持清醒'], cur = Math.min(2, Math.floor(seg(t, 0.5, 3.2) * 3)), t0 = 0.5 + cur * 0.9;
  for (let r = 0; r * cell < H; r++) {
    const k = Math.round(ease.inOutCubic(seg(t, 0.1 * r, 0.1 * r + 0.6)) * 3) * (r % 2 ? 1 : -1) * cell;
    ctx.drawImage(tex, ((k % W) + W) % W, r * cell, W, cell, 0, r * cell, W, cell);
  }
  const cx = 1340 * U, cy = 480 * U; ctx.fillStyle = C.disc; kit.circlePath(ctx, cx, cy, 250 * U); ctx.fill();
  // 三步：每步一根圆头条从基线长出来，高 ≥ 30% 短边；只有当前步用点缀色
  ctx.lineCap = 'round'; ctx.lineWidth = 56 * U;
  for (let i = 0; i < 3; i++) {
    const on = snap(seg(t, 0.5 + i * 0.9, 1.0 + i * 0.9)), x = cx + (i - 1) * 140 * U;
    ctx.strokeStyle = i === cur ? C.accent : C.cream; ctx.beginPath(); ctx.moveTo(x, cy + 190 * U); ctx.lineTo(x, cy + 190 * U - (330 + i * 40) * U * on); ctx.stroke();
  }
  // 文字区先压一层底色把图案降到低对比，再让标题从线下滑出
  ctx.fillStyle = 'rgba(1,104,95,0.55)'; ctx.fillRect(0, 250 * U, 1020 * U, 420 * U);
  kit.textReveal(ctx, STEP[cur], 70 * U, 400 * U, snap(seg(t, t0, t0 + 0.45)), { size: 140, color: C.cream, family: kit.FONT.display });
  kit.textReveal(ctx, `STEP 0${cur + 1} / 03`, 74 * U, 520 * U, snap(seg(t, t0 + 0.08, t0 + 0.5)), { size: 74, color: C.cream, family: kit.FONT.hei });
  kit.subtitle(ctx, [STEP[cur]], { x: 74 * U, y: 580 * U, w: 480 * U, bg: C.mint, color: C.deep, size: 24 });
  ctx.fillStyle = C.cream; ctx.font = kit.font(24, kit.FONT.mono, 500); ctx.fillText(`LINE 1  00:0${cur + 4}`, 70 * U, 76 * U);
  for (let n = 0; n < 8; n++) ctx.fillRect((70 + n * 200) * U, H - (n === cur ? 100 : 70) * U, 4 * U, (n === cur ? 36 : 18) * U);
  kit.subtitle(ctx, ['三个动作讲完一件事', { text: 'THREE MOVES, ONE STORY', size: 24 }], { x: 70 * U, y: H - 230 * U, w: 600 * U, bg: C.deep, color: C.cream, size: 34 });
}
```

## 7 融合接口
- 可借出：底色 `#047367`、米白 `#F9F3EA`、Arial Black；动作 row-shift；转场 cut / row-slide
- 相容：扁平图解（flat-space-explainer）、瑞士排版（swiss-motion）、数据类（dataviz）——本风格出总览卡片墙，对方出细节
- 融合做法：对方 palette 带上 `#047367` 或 `#F9F3EA`、type 带上 Arial Black；相邻两镜 transitions 都留 cut / row-slide
- 不能混：带渐变、阴影、等距立体、实拍或手绘笔触的风格——平涂圆头几何一破就不像

## 8 自检清单
- [ ] 图案铺满无留白，格子 180px，全片同一色相五阶
- [ ] 至少一次整行横移与上下行错开一格以上（row-shift），不是半格慢漂
- [ ] 圆盘直径 46% 短边、偏右；象形图高 ≥ 30% 短边，全是同一档圆头粗条
- [ ] 标题 140px、左对齐贴 70px 边；文字全在左半幅，不压象形图
- [ ] 角标等宽小字 24px；底边刻度 ≥ 8 根，当前那根更长
- [ ] 字从线下滑出，没有淡入；全片没有描边 / 投影 / 发光 / 圆角卡片
- [ ] 点缀色只给主角或一个强调件；象形图没有五官
