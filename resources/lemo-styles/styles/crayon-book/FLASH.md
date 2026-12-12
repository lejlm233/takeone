# 蜡笔儿童绘本（crayon-book）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一页在观众眼前被蜡笔画完的儿童绘本：蜡只咬住纸纹凸点，水彩随后显出蜡笔藏起来的东西。
对照 posters/crayon-book.webp，像不像看这 5 条：
1. 暖纸打底，蜡笔线粗钝、有颗粒断点（只咬纸纹凸点），水彩半透明盖上去、边缘溢出蜡线。
2. 画是"被画完"的：线一笔一笔长出、涂色一块一块填满，最后水彩揭示蜡笔藏起来的东西（隐藏层）。
3. 蜡笔色明快（儿童绘本），一物一主色；水彩只在揭示时出现，之前画面是蜡笔稿。
4. 被画的东西（线/涂色/人物/种子）12fps 一拍二；镜头、水彩前沿、闪烁 24fps 一拍一。
5. 主体插画占画面 2/3 以上、居中；字幕用手写体 50~56px、轮廓色、每字倾斜错位，标题逐字写出。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'crayon-book',
  palette: ['#FBF3E0', '#3D4467', '#8FB8A0', '#E8A05C', '#D96B6B'],
  type: ['Comic Sans MS', 'Segoe Print', 'Microsoft YaHei'],
  subtitle: 'handwriting caption, 52px, outline color, per-char tilt',
  moves: ['wax-draw', 'wax-fill', 'watercolor-reveal', 'seed-boil', 'title-write', 'hidden-emerge'],
  signature: 'watercolor-reveal',
  transitions: ['cut', 'watercolor-reveal', 'wax-draw'],
};
```

- wax-draw：蜡笔线一笔一笔长出，粗钝带颗粒断点（招牌动作之一）。
- wax-fill：蜡笔涂色一块一块填，只咬纸纹凸点、留颗粒。
- watercolor-reveal：水彩前沿扫过，显出蜡笔藏起来的东西（招牌动作）。
- seed-boil：种子/小动物 12fps 一拍二微动。
- title-write：标题逐字写出、手写体倾斜错位。
- hidden-emerge：隐藏层从蜡笔稿下浮出，靠水彩揭示。

## 2 实现路线
路线：绘画笔触（蜡笔绘本）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 暖纸：`ctx.drawImage(kit.memo('cb'+W+H,()=>kit.paper(W,H,{tone:'#FBF3E0',seed:4,blotch:0.04,grain:0.1})),0,0)`
- 蜡笔线：`kit.strokeHand(ctx,pts,{color:'#3D4467',width:8,progress:seg(t,0.1,0.7),amp:3})`
- 蜡笔涂：`kit.markerFill(ctx,pathFn,'#8FB8A0',0.5)` 颗粒留纸纹
- 水彩：`ctx.globalAlpha=0.5*seg(t,0.6,1.2);kit.halftone(...);` 前沿扫过
- 字幕：`kit.subtitle(ctx,[…],{family:'Segoe Print',color:'#3D4467',size:52})`
关键算法：
1. 蜡笔颗粒：strokeHand 的 amp + paper 的 grain，蜡只咬凸点留断点。
2. 画线/涂色按 seg 逐笔逐块，人物 12fps `stepped(t,12)`。
3. 水彩揭示 `seg(t,0.6,1.2)` 前沿扫过，盖在蜡上、半透明、边缘溢出。
4. 隐藏层：水彩没到时画面只有蜡笔稿，到了才显出填色/图案。
5. 标题逐字写出，每字小角度倾斜错位。

## 3 硬常量
- 配色：暖纸 #FBF3E0 · 蜡笔墨 #3D4467 · 绿 #8FB8A0 · 橙 #E8A05C · 红 #D96B6B（示例值，明快儿童色）。
- 线宽：蜡笔线 8px · 涂色透明度 0.5 · 水彩 0.5 · 字幕 52px。
- 帧率与抽帧：被画的东西 12fps 一拍二；镜头/水彩前沿/闪烁 24fps 一拍一。
- 字幕：手写体 50~56px、轮廓色、每字倾斜错位、底部居中，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：插画占画面 ≥ 2/3、居中；字幕底部 100px；蜡笔主体不被水彩盖住全部；留纸白边。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：蜡笔颗粒 → strokeHand amp + paper grain；水彩 → 半透明 halftone/色块前沿；隐藏层 → 后画的填色块。
- 最低可接受：暖纸 + 颗粒蜡笔线 + 逐笔画出 + 水彩揭示 + 手写错位字幕。

## 5 禁用项
- 不许矢量平滑线，蜡笔必须粗钝带颗粒断点。
- 不许水彩一开始就出现，必须先蜡笔稿后揭示。
- 不许被画物 24fps 连续（12fps 一拍二）。
- 不许字幕平滑字体整块出现，手写体逐字倾斜。
- 不许画面填满无纸白，绘本留白边。
- 转场用水彩揭示/画出，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——蜡笔逐笔画出
```js
function shotWax(t){
  const C={paper:'#FBF3E0',ink:'#3D4467',green:'#8FB8A0',orange:'#E8A05C'};
  ctx.drawImage(kit.memo('cb'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:4,blotch:0.04,grain:0.1})),0,0);
  const f=stepped(t,12);
  kit.strokeHand(ctx,[[420*U,720*U],[520*U,420*U],[740*U,360*U],[960*U,420*U],[1060*U,720*U]],{color:C.ink,width:10*U,progress:seg(t,0.1,0.8),amp:3*U,seed:2,boil:f});
  ctx.globalAlpha=0.55*seg(t,0.4,0.9);
  ctx.fillStyle=C.green;kit.markerFill(ctx,c=>kit.circlePath(c,740*U,560*U,220*U),C.green,0.5);ctx.globalAlpha=1;
  ctx.fillStyle=C.orange;kit.circlePath(ctx,740*U,340*U,46*U*seg(t,0.7,1.0));ctx.fill();
  kit.subtitle(ctx,['蜡笔画完这一页',{text:'A PAGE DRAWN',size:26}],{x:520*U,y:H-100*U,w:900*U,size:52,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——水彩揭示隐藏层
```js
function shotWater(t){
  const C={paper:'#FBF3E0',ink:'#3D4467',green:'#8FB8A0',red:'#D96B6B'};
  ctx.drawImage(kit.memo('cb'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:4,blotch:0.04,grain:0.1})),0,0);
  kit.strokeHand(ctx,[[300*U,760*U],[300*U,360*U],[900*U,360*U],[900*U,760*U]],{color:C.ink,width:9*U,progress:1,amp:3*U,seed:2});
  const w=seg(t,0.5,1.2);
  ctx.save();ctx.beginPath();ctx.rect(0,0,W*w,H);ctx.clip();
  ctx.globalAlpha=0.5;ctx.fillStyle=C.green;kit.rectPath(ctx,300*U,360*U,600*U,400*U);ctx.fill();
  ctx.fillStyle=C.red;kit.circlePath(ctx,600*U,560*U,120*U);ctx.fill();ctx.globalAlpha=1;
  ctx.restore();
  kit.subtitle(ctx,['水彩显出藏起来的东西',{text:'WATERCOLOR REVEALS',size:26}],{x:420*U,y:H-100*U,w:1100*U,size:52,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：暖纸 #FBF3E0、手写字体 Comic Sans MS、招牌动作 watercolor-reveal、转场 wax-draw。
- 相容：水彩日记（水彩笔触）、城市速写（手绘线）、彩铅剖面（逐笔画）。
- 融合做法：对方 palette 带 #3D4467；相邻镜 transitions 用 watercolor-reveal 或 cut；蜡笔镜与水彩镜交替。
- 不能混：赛璐璐、霓虹、印刷网点——蜡笔颗粒一遇硬边就破。

## 8 自检清单
- [ ] 蜡笔粗钝带颗粒断点，只咬纸纹凸点
- [ ] 先蜡笔稿后水彩揭示隐藏层，水彩半透明溢出
- [ ] 被画物 12fps、镜头水彩 24fps 连续
- [ ] 字幕手写体逐字倾斜错位，非平滑整块
- [ ] 插画占 2/3 以上、留纸白边
- [ ] 一物一主色，明快儿童色
