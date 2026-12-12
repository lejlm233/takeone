# 一笔画（one-line）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
整片是同一根笔尖不离纸的连续墨线在暖白纸上被画出来：人、物、地点甚至时间都由这一根线构成，镜头跟着笔尖微微滞后地走，场景不切只形变。
对照 posters/one-line.webp，像不像看这 5 条：
1. 暖白纸 #F4EFE4 + 暖黑墨 #1D1A17，除此之外最多一个强调色、全片只用一次。
2. 全片是同一根连续线：笔尖不离纸，人/物/地点都由一根线构成，线与线之间不断开。
3. 镜头跟着笔尖微微滞后移动；场景不硬切、只由线形变过渡（一张形变到下一张）。
4. 24fps 一拍一、不许步进；连续作画抽帧就毁了。
5. 主体线形占画面 1/2 以上居中；字幕手写体墨色 84%、无框底部居中，标题一笔连接手写体；留白纸面。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'one-line',
  palette: ['#F4EFE4', '#1D1A17', '#C04A2E'],
  type: ['Segoe Print', 'Comic Sans MS', 'Microsoft YaHei'],
  subtitle: 'handwriting caption, 40px, 84% ink, no frame, bottom-center, once',
  moves: ['continuous-draw', 'pen-follow', 'shape-morph', 'single-accent', 'line-pace', 'paper-breathe'],
  signature: 'continuous-draw',
  transitions: ['cut', 'shape-morph', 'continuous-draw'],
};
```

- continuous-draw：一根笔尖不离纸的连续线画出一切（招牌动作）。
- pen-follow：镜头跟着笔尖微微滞后移动。
- shape-morph：场景不切、由线形变过渡。
- single-accent：最多一个强调色、全片一次。
- line-pace：画线速度有节奏、连续不停顿。
- paper-breathe：暖白纸面极淡呼吸感。

## 2 实现路线
路线：板书手绘（一笔画）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('ol'+W+H,()=>kit.paper(W,H,{tone:'#F4EFE4',seed:2,grain:0.04})),0,0)`
- 连续线：`kit.strokeHand(ctx,pts,{color:'#1D1A17',width:4,progress:seg(t,0,1),smooth:true})`
- 笔尖：`kit.circlePath(ctx,tipX,tipY,6*U)` 当前笔尖点
- 镜头：`ctx.translate(-tipX*0.1,-tipY*0.1)` 滞后跟随
- 字幕：`kit.subtitle(ctx,[…],{family:kit.FONT.hand,color:'#1D1A17',size:40,bg:null})`
关键算法：
1. 线是一条连续 pts 数组，strokeHand progress 从头画到尾，不断开。
2. 笔尖位置 `pts[floor(progress*len)]`，镜头 `translate(-tip*0.1)` 滞后跟。
3. 形变：下一场景的 pts 与当前点数相同，插值 morph 过渡不硬切。
4. 强调色全片只一次（一个点/一段线）。
5. 24fps 连续无步进。

## 3 硬常量
- 配色：纸 #F4EFE4 · 墨 #1D1A17 · 强调红 #C04A2E（全片一次，取自海报）。
- 线宽：主线 4px · 笔尖 6px · 字幕 40px。
- 帧率与抽帧：24fps 一拍一；不许步进；连续作画。
- 字幕：手写体墨色 84%、无框底部居中 40px；标题一笔连接手写体。
- 构图：主体线形占画面 ≥ 1/2 居中；笔尖不过边；留白纸面；字幕底部居中不压线。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：一笔线 → strokeHand 连续 pts + progress；笔尖跟随 → circlePath + translate；形变 → 等长 pts 插值。
- 最低可接受：暖白纸 + 一根连续墨线 + 笔尖跟随镜头 + 形变过渡 + 手写无框字幕。

## 5 禁用项
- 不许线断开（必须一笔画）。
- 不许 24fps 步进（连续作画）。
- 不许强调色出现两次。
- 不许场景硬切（形变过渡）。
- 不许字幕加框（无框底部居中）。
- 转场用形变/连续画，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——一根线画出人脸
```js
function shotFace(t){
  const C={paper:'#F4EFE4',ink:'#1D1A17',accent:'#C04A2E'};
  ctx.drawImage(kit.memo('ol'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.04})),0,0);
  const pts=[[500*U,760*U],[420*U,520*U],[400*U,320*U],[620*U,200*U],[900*U,200*U],[1120*U,320*U],[1100*U,520*U],[1020*U,760*U],[900*U,820*U],[760*U,820*U],[620*U,760*U],[500*U,760*U],[700*U,420*U],[820*U,420*U],[760*U,560*U],[700*U,420*U]];
  const k=seg(t,0,1);
  kit.strokeHand(ctx,pts,{color:C.ink,width:4*U,progress:k,smooth:true,seed:2});
  const idx=Math.min(pts.length-1,Math.floor(k*pts.length)),tip=pts[idx];
  ctx.fillStyle=C.ink;kit.circlePath(ctx,tip[0],tip[1],6*U);ctx.fill();
  ctx.fillStyle=C.accent;kit.circlePath(ctx,760*U,560*U,5*U*seg(t,0.8,1));ctx.fill();
  kit.subtitle(ctx,['一张脸',{text:'ONE LINE',size:24}],{x:660*U,y:H-90*U,w:600*U,size:40,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——形变到下一场景
```js
function shotMorph(t){
  const C={paper:'#F4EFE4',ink:'#1D1A17'};
  ctx.drawImage(kit.memo('ol'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.04})),0,0);
  const face=[[400*U,600*U],[500*U,300*U],[760*U,220*U],[1020*U,300*U],[1120*U,600*U],[760*U,780*U],[400*U,600*U]];
  const tree=[[760*U,780*U],[760*U,400*U],[520*U,260*U],[760*U,340*U],[1000*U,260*U],[760*U,400*U],[760*U,780*U]];
  const k=ease.inOutCubic(seg(t,0.3,0.9));
  const pts=face.map((p,i)=>[lerp(p[0],tree[i][0],k),lerp(p[1],tree[i][1],k)]);
  kit.strokeHand(ctx,pts,{color:C.ink,width:4*U,progress:1,smooth:true,seed:3});
  kit.subtitle(ctx,['形变',{text:'MORPH',size:24}],{x:660*U,y:H-90*U,w:600*U,size:40,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：强调红 #C04A2E、手写字体 Segoe Print、招牌动作 continuous-draw、转场 shape-morph。
- 相容：铜版画（墨线）、笔式绘图仪（连续笔迹）、粉笔画（逐笔）。
- 融合做法：对方 palette 带 #1D1A17 墨色；相邻镜 transitions 用 shape-morph 或 cut；一笔镜与对方线稿镜交替。
- 不能混：赛璐璐、霓虹、波普——一根墨线一遇色块就破。

## 8 自检清单
- [ ] 全片一根连续墨线，笔尖不离纸
- [ ] 镜头跟笔尖微微滞后移动
- [ ] 场景不硬切、由线形变过渡
- [ ] 24fps 连续无步进，强调色全片一次
- [ ] 暖白纸 + 暖黑墨，留白纸面
- [ ] 字幕手写体无框底部居中 84% 墨色
