# 黑板粉笔（chalkboard）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一块刚擦干净的真实教室黑板，粉笔按正确笔顺一笔一笔自己写字，画面里没有手、没有粉笔、也没有黑板擦——先写下大家以为的，再一把擦掉，原地写下真的。
对照 posters/chalkboard.webp，像不像看这 5 条：
1. 深墨绿黑板 #1E2A24 铺满全屏、带细微擦痕；白粉笔 #F2F0E6 承担全部结构（字、线、标签、箭头），一种强调色粉笔（橙 #E89445）只给本课追踪的那一个部件。
2. 字是逐笔写出来的：笔画有粉笔颗粒感、边缘毛糙，一笔一笔按笔顺擦入，不是字体整块淡入。
3. "先错后对"是招牌动作：写下的错误答案被横扫擦掉（留粉笔灰），原地重新写正确答案，强调色落在新答案上。
4. 画面里绝不出现手、粉笔、板擦；字和线自己出现，箭头用 `kit.arrow` 粉笔画，落笔有轻响。
5. 主体大字占画面 1/3 以上、居中偏上；底部留字幕区；30fps 连续、粉笔灰随时间飘落。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'chalkboard',
  palette: ['#1E2A24', '#F2F0E6', '#E89445', '#7C8A7E'],
  type: ['Comic Sans MS', 'Segoe Print', 'Microsoft YaHei'],
  subtitle: 'chalk-written caption, 36px, cream on board, no plate',
  moves: ['chalk-write', 'chalk-erase', 'wrong-then-right', 'arrow-draw', 'dust-fall', 'accent-lock'],
  signature: 'wrong-then-right',
  transitions: ['cut', 'chalk-erase', 'chalk-write'],
};
```

- chalk-write：粉笔按笔顺逐笔写出，颗粒毛边、擦入不淡入（基础动作）。
- chalk-erase：横扫擦掉一行、留一道粉笔灰带，擦过的区域回到黑板底。
- wrong-then-right：先写错误答案，擦掉，原地写正确答案（招牌动作）。
- arrow-draw：箭头一笔一笔 drew 出来，指向要追踪的部件。
- dust-fall：擦完粉笔灰缓慢飘落，30fps 连续。
- accent-lock：强调橙只落在追踪的那一个部件/新答案，一处一处。

## 2 实现路线
路线：板书手绘（粉笔）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 黑板：`ctx.fillStyle='#1E2A24';ctx.fillRect(0,0,W,H)` + `kit.grain` 细微擦痕
- 粉笔字：`kit.strokeHand(ctx,pts,{color:'#F2F0E6',width:6,progress:seg(t,0.1,0.9),amp:2})`
- 擦除：`ctx.fillStyle='#1E2A24';ctx.fillRect(x,y,w*seg(t,0.7,1),h)` 横扫 + 灰带
- 箭头：`kit.arrow(ctx,x0,y0,x1,y1,{color:'#F2F0E6',width:5,head:22})`
- 字幕：`kit.subtitle(ctx,[…],{color:'#F2F0E6',size:36,bg:'rgba(18,24,20,0.9)'})`
关键算法：
1. 逐笔：`progress=seg(t,笔i起,笔i止)` 控制每一笔，多笔错峰。
2. 粉笔毛边：`kit.strokeHand` 的 `amp=2`、`seed` 固定，笔画像手抖但确定性。
3. 先错后对：错误行 `alpha=1-seg(t,0.7,1)`，擦除矩形宽度 `w*seg(t,0.7,1)`，新行 `seg(t,1.0,1.5)` 写出。
4. 强调橙只给一处：新答案或追踪部件，别处一律白粉笔。
5. 30fps 连续（其余风格多 24fps，这里按原文 30fps），粉笔灰 `dust-fall` 逐帧飘。

## 3 硬常量
- 配色：黑板 #1E2A24 · 白粉笔 #F2F0E6 · 强调橙 #E89445 · 旧灰笔 #7C8A7E（取自海报）。
- 线宽：粉笔笔画 6px · 强调笔 8px · 箭头 5px · 擦除灰带 20px。
- 帧率与抽帧：30fps 连续，无抽帧；笔画按 progress 逐笔，粉笔灰逐帧飘。
- 字幕：粉笔画在板面上、36px、奶油白无底板或极淡深底，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：主体大字占画面 ≥ 1/3、居中偏上；字距底部 ≥ 100px；擦除带横贯错误行；强调色落点唯一。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：手写笔画数据 → `kit.strokeHand` / `kit.FONT.hand` 逐笔；粉笔颗粒 → `kit.strokeHand` 的 amp + `kit.grain`；板擦 → 横扫矩形 + 灰带。
- 最低可接受：深墨绿黑板 + 白粉笔逐笔字 + 先错后对擦除 + 强调橙一处 + 无手无粉笔。

## 5 禁用项
- 不许出现手、粉笔、黑板擦实体（字自己出现）。
- 不许字体整块淡入，必须逐笔擦入。
- 不许强调色超过一处，白粉笔承担全部结构。
- 不许擦除不留灰（要有粉笔灰带 + 飘落）。
- 不许 24fps 抽帧式粉笔（按原文 30fps 连续）。
- 转场用擦除/写出，不用交叉淡化与黑场。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——粉笔逐笔写大字
```js
function shotWrite(t){
  const C={board:'#1E2A24',chalk:'#F2F0E6',accent:'#E89445'};
  ctx.fillStyle=C.board;ctx.fillRect(0,0,W,H);
  kit.grain(ctx,0,0,W,H,{amount:0.06,seed:4});
  kit.textReveal(ctx,'为什么？',160*U,220*U,seg(t,0.1,0.9),{size:130,color:C.chalk,family:kit.FONT.hand});
  const pts=[[200*U,520*U],[560*U,560*U],[900*U,500*U],[1300*U,560*U]];
  kit.strokeHand(ctx,pts,{color:C.chalk,width:6*U,progress:seg(t,0.6,1.2),seed:3});
  kit.textReveal(ctx,'因为',160*U,700*U,seg(t,1.0,1.5),{size:110,color:C.accent,family:kit.FONT.hand});
  kit.subtitle(ctx,['粉笔逐笔写出',{text:'CHALK BY STROKE',size:26}],{x:610*U,y:H-100*U,w:700*U,size:36,bg:'rgba(18,24,20,0.9)',color:C.chalk});
}
```
### 例 2：招牌镜头——擦掉错的写对的
```js
function shotErase(t){
  const C={board:'#1E2A24',chalk:'#F2F0E6',accent:'#E89445',dust:'#7C8A7E'};
  ctx.fillStyle=C.board;ctx.fillRect(0,0,W,H);
  const wrong=1-seg(t,0.7,1.0), right=seg(t,1.0,1.5);
  ctx.globalAlpha=wrong;kit.textReveal(ctx,'错的答案',180*U,340*U,1,{size:120,color:C.chalk,family:kit.FONT.hand});ctx.globalAlpha=1;
  const ew=seg(t,0.7,1.0);
  ctx.fillStyle=C.dust;ctx.fillRect(180*U,340*U,640*U*ew,16*U);
  ctx.fillStyle=C.board;ctx.fillRect(180*U,356*U,640*U*ew,130*U);
  kit.textReveal(ctx,'对的答案',180*U,340*U,right,{size:120,color:C.accent,family:kit.FONT.hand});
  kit.arrow(ctx,180*U,640*U,900*U,640*U,{color:C.chalk,width:5*U,head:22*U});
  kit.subtitle(ctx,['擦掉重写',{text:'ERASE AND REDRAW',size:26}],{x:610*U,y:H-100*U,w:700*U,size:36,bg:'rgba(18,24,20,0.9)',color:C.chalk});
}
```

## 7 融合接口
- 可借出：强调橙 #E89445、手写字体 Comic Sans MS、招牌动作 wrong-then-right、转场 chalk-erase。
- 相容：工程简报板（马克笔手写）、彩铅剖面（逐笔画出）、蜡笔绘本（手绘感）。
- 融合做法：对方 palette 带 #F2F0E6 白笔色；相邻镜 transitions 用 chalk-erase 或 cut；黑板镜与对方手绘镜交替。
- 不能混：霓虹、赛璐璐、印刷网点——粉笔毛边一遇硬边色块就破。

## 8 自检清单
- [ ] 深墨绿黑板 + 白粉笔逐笔字，无手无粉笔无板擦
- [ ] 强调橙只一处，白粉笔承担全部结构
- [ ] 先写错的、横扫擦掉留灰、原地写对的
- [ ] 笔画有颗粒毛边、按笔顺擦入，不整块淡入
- [ ] 30fps 连续，粉笔灰飘落
- [ ] 主体大字占 1/3 以上，底部留字幕区
