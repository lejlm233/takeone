# 铜版画（engraving）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一张会自己刻出来的铜版画：雕刀在铜上刻涨缩线，打样翻正，线一层层堆出形体，最后手绘水彩上色。
对照 posters/engraving.webp，像不像看这 5 条：
1. 暖米纸 #F1E4C8 上墨线 #2B2118，线是细密排线（hatch）随形体涨缩，明暗全靠线密度，不靠色块。
2. 线一层层堆出形体：先轮廓再排线，密度高处成暗面；雕刀走过处才有线，未刻处留白纸。
3. "打样翻正"：镜像翻转一下再翻回，像铜版压印；最后手绘水彩淡淡上色（半透明、溢出线外一点）。
4. 排线确定性不沸腾：线随 `seg` 一批批刻出，不随机抖；相机缓慢，24fps 一拍一。
5. 主体占画面 2/3 以上、居中；罗马大写标题 44~56px 宽字距、学名斜体、批注手写体；字固定两行内，压纸边。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'engraving',
  palette: ['#F1E4C8', '#2B2118', '#8A6A4A', '#A8B89A', '#C4A87A'],
  type: ['Times New Roman', 'Georgia', 'Microsoft YaHei'],
  subtitle: 'roman caps title 50px wide-tracked, italic subtitle, on paper margin',
  moves: ['burin-cut', 'hatch-build', 'proof-flip', 'watercolor-tint', 'line-swelling', 'plate-imprint'],
  signature: 'hatch-build',
  transitions: ['cut', 'proof-flip', 'plate-imprint'],
};
```

- burin-cut：雕刀刻出单根线，涨缩随形体（招牌动作之一）。
- hatch-build：排线一层层堆出形体，密度成明暗（招牌动作）。
- proof-flip：打样镜像翻转再翻回，像铜版压印。
- watercolor-tint：最后手绘水彩淡水彩上色，半透明溢出线外。
- line-swelling：线随形体涨缩（中间粗两端细）。
- plate-imprint：整版压印一下做转场。

## 2 实现路线
路线：绘画笔触（铜版排线）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('en'+W+H,()=>kit.paper(W,H,{tone:'#F1E4C8',seed:3,grain:0.06})),0,0)`
- 轮廓：`kit.pencilLine(ctx,pts,{color:'#2B2118',width:2,progress:seg(t,0.1,0.5)})`
- 排线：`kit.hatch(ctx,pathFn,{angle:Math.PI/4,gap:9*U,color:'#2B2118',alpha:0.9})` 密度成明暗
- 水彩：`ctx.globalAlpha=0.25;ctx.fillStyle='#A8B89A';kit.markerFill(...)` 淡彩
- 字：`kit.textReveal(ctx,'SPECIES',x,y,k,{family:kit.FONT.serif,size:50})`
关键算法：
1. 排线堆形体：暗处 gap 小（9px）、亮处 gap 大（20px），密度随 seg 一批批刻出。
2. 涨缩线：`line-swelling` 用多条短 strokeHand 中间粗两端细模拟。
3. 打样翻正 `scale(-1,1)` 镜像一下再翻回，24fps。
4. 水彩最后上、半透明溢出线外一点，`markerFill` alpha 0.25。
5. 排线确定性（seed 固定）不沸腾。

## 3 硬常量
- 配色：暖纸 #F1E4C8 · 墨 #2B2118 · 淡彩绿 #A8B89A · 赭 #8A6A4A · 金 #C4A87A（取自海报）。
- 线宽：排线 1px · 暗面间隙 9px/亮面 20px · 轮廓 2px · 标题 50px。
- 帧率与抽帧：24fps 一拍一；排线按 seg 逐批刻出、确定性不沸腾；打样翻正单次。
- 字幕：罗马大写 44~56px 宽字距、学名斜体 20~24px、批注手写体，固定两行内压纸边。
- 构图：主体占画面 ≥ 2/3、居中；排线填满主体；水彩溢出线外；标题压纸边上/下，字不缩。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：铜版排线 → kit.hatch 密度；雕刀涨缩线 → 多条 strokeHand；水彩 → markerFill alpha 0.25；打样 → scale 镜像。
- 最低可接受：暖纸 + 细密排线明暗 + 轮廓先行 + 淡彩上色 + 罗马大写标题。

## 5 禁用项
- 不许色块明暗，明暗只靠线密度。
- 不许排线随机沸腾（seed 固定确定性）。
- 不许水彩盖住线，水彩半透明在线之下看似之上。
- 不许字缩放，字号固定两行内。
- 不许相机抽帧，24fps 缓慢连续。
- 转场用打样翻正/压印，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——排线堆出形体
```js
function shotEngrave(t){
  const C={paper:'#F1E4C8',ink:'#2B2118',tint:'#A8B89A'};
  ctx.drawImage(kit.memo('en'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,grain:0.06})),0,0);
  const leaf=[[560*U,700*U],[820*U,320*U],[1180*U,300*U],[1420*U,620*U],[1120*U,820*U]];
  kit.pencilLine(ctx,leaf,{color:C.ink,width:2,progress:seg(t,0.1,0.5)});
  const k=seg(t,0.3,1.1);
  kit.hatch(ctx,c=>kit.polyPath(c,leaf),{angle:Math.PI/4,gap:lerp(22,9,k)*U,color:C.ink,alpha:0.85*k});
  ctx.globalAlpha=0.22*seg(t,0.8,1.3);ctx.fillStyle=C.tint;kit.markerFill(ctx,c=>kit.polyPath(c,leaf),C.tint,0.5);ctx.globalAlpha=1;
  kit.textReveal(ctx,'FOLIUM',120*U,140*U,seg(t,0.6,1.0),{size:50,color:C.ink,family:kit.FONT.serif});
  kit.textReveal(ctx,'--',120*U,200*U,seg(t,0.8,1.2),{size:26,color:C.ink,family:kit.FONT.serif});
  kit.subtitle(ctx,['铜版排线',{text:'THE ENGRAVING',size:22}],{x:120*U,y:H-100*U,w:900*U,size:34,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——打样翻正
```js
function shotProof(t){
  const C={paper:'#F1E4C8',ink:'#2B2118'};
  ctx.drawImage(kit.memo('en'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,grain:0.06})),0,0);
  const flip=Math.cos(seg(t,0.2,0.9)*Math.PI);
  ctx.save();ctx.translate(960*U,0);ctx.scale(Math.abs(flip),1);
  const pts=[[500*U,740*U],[700*U,360*U],[1220*U,360*U],[1420*U,740*U]];
  kit.pencilLine(ctx,pts,{color:C.ink,width:2,progress:1});
  kit.hatch(ctx,c=>kit.polyPath(c,pts),{angle:-Math.PI/4,gap:11*U,color:C.ink,alpha:0.8});
  ctx.restore();
  kit.textReveal(ctx,'PROOF',120*U,140*U,seg(t,0.9,1.3),{size:50,color:C.ink,family:kit.FONT.serif});
  kit.subtitle(ctx,['打样翻正',{text:'PROOF FLIP',size:22}],{x:120*U,y:H-100*U,w:900*U,size:34,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：暖纸 #F1E4C8、衬线字体 Times New Roman、招牌动作 hatch-build、转场 proof-flip。
- 相容：木刻（刻线黑白）、印刷长镜头（墨纸红）、彩铅剖面（排线填色）。
- 融合做法：对方 palette 带 #2B2118 墨色；相邻镜 transitions 用 proof-flip 或 cut；铜版镜与对方刻线镜交替。
- 不能混：霓虹、赛璐璐、数字发光——细密排线一遇光效就破。

## 8 自检清单
- [ ] 暖米纸 + 墨线，明暗全靠排线密度不靠色块
- [ ] 线逐层堆出形体，暗面密亮面疏
- [ ] 排线确定性不沸腾，24fps 缓慢连续
- [ ] 打样镜像翻转，最后淡彩半透明溢出线外
- [ ] 罗马大写标题宽字距、字号固定不缩
- [ ] 主体占 2/3 以上居中，字压纸边
