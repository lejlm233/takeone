# 笔式绘图仪（pen-plotter）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
桌上的笔式绘图仪一笔一笔画出主题：真笔、真墨、真机运动；地图、图表与字都是龙门架铺下的折线，笔架换笔、抬笔空走、落笔着墨。
对照 posters/pen-plotter.webp，像不像看这 5 条：
1. 白纸 + 单色墨线（黑/蓝/红几支笔）：地图、图表、字都是龙门架铺下的细折线，线宽均匀、端点干净。
2. 笔架运动真实：落笔画线、抬笔空走（不留下线）、换笔停顿；龙门架横竖移动，画出的都是正交/斜向折线。
3. 折线路径确定性：线按路径一笔一笔铺出，progress 擦入；抬笔段断开不留线。
4. 30fps 无步进；笔每段缓入缓出；镜头内滑车绝不瞬移。
5. 画面占满纸面、图形占画面 2/3；数字/拉丁标签单线无衬线（图上 2.5~10mm），标题排线衬线；字烘进笔迹、像画出来的。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'pen-plotter',
  palette: ['#FAF8F2', '#1A1A1A', '#2A4A8A', '#B4342A', '#8A8A8A'],
  type: ['Consolas', 'Georgia', 'Microsoft YaHei'],
  subtitle: 'plotted label, 30px, single-line sans, drawn like pen strokes',
  moves: ['pen-down', 'pen-up', 'gantry-move', 'path-plot', 'pen-swap', 'line-pace'],
  signature: 'path-plot',
  transitions: ['cut', 'pen-up', 'gantry-move'],
};
```

- pen-down：落笔着墨、开始画线（招牌动作之一）。
- pen-up：抬笔空走、不留线，移到下一笔起点。
- gantry-move：龙门架横竖移动，画正交/斜折线。
- path-plot：线按路径一笔一笔铺出、progress 擦入（招牌动作）。
- pen-swap：换笔停顿换颜色。
- line-pace：笔每段缓入缓出、不瞬移。

## 2 实现路线
路线：线稿图解（绘图仪）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('pp'+W+H,()=>kit.paper(W,H,{tone:'#FAF8F2',seed:2,grain:0.03})),0,0)`
- 折线：`kit.pencilLine(ctx,pts,{color:'#1A1A1A',width:2,progress:seg(t,a,b)})`
- 抬笔：`progress=0` 的段不画，笔架移动点虚线表示
- 笔架：`kit.rectPath(ctx,penX,penY,40*U,40*U)` 画笔头
- 标签：`kit.textReveal(ctx,'100',x,y,k,{family:kit.FONT.mono,size:30})`
关键算法：
1. 路径分段：落笔段 pencilLine 画出、抬笔段跳过，笔架位置按时间插值。
2. 折线只正交/斜向：pts 由网格点组成，不画自由曲线。
3. 笔每段 ease 缓入缓出 `ease.inOutCubic(seg(t,a,b))`，滑车不瞬移。
4. 换笔停顿 `pen-swap` 换 color，抬笔空走。
5. 30fps 无步进，字烘进笔迹像画出来的。

## 3 硬常量
- 配色：纸 #FAF8F2 · 墨 #1A1A1A · 蓝 #2A4A8A · 红 #B4342A · 灰 #8A8A8A（取自海报，几支笔）。
- 线宽：笔线 2px · 笔头 40px · 标签 30px · 网格折线正交。
- 帧率与抽帧：30fps 无步进；笔每段缓入缓出；滑车绝不瞬移。
- 字幕：单线无衬线标签 30px、图上 2.5~10mm，标题排线衬线；字像画出来的。
- 构图：图形占画面 ≥ 2/3；纸面铺满；笔头在画线上；标签贴图形不压线。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：绘图仪 → 折线路径 + 笔头方块；抬笔空走 → 跳过段 + 虚线；换笔 → 颜色切换；纸 → kit.paper。
- 最低可接受：白纸 + 单色折线一笔笔铺出 + 笔头 + 抬笔空走 +  plotted 标签。

## 5 禁用项
- 不许自由曲线（只正交/斜折线）。
- 不许抬笔留线（空走段不画）。
- 不许滑车瞬移（缓入缓出）。
- 不许线宽多变（均匀细线）。
- 不许字用平滑出现（像笔画出来）。
- 转场用抬笔/换笔，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——龙门架铺下折线地图
```js
function shotPlot(t){
  const C={paper:'#FAF8F2',ink:'#1A1A1A',blue:'#2A4A8A'};
  ctx.drawImage(kit.memo('pp'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.03})),0,0);
  const paths=[
    [[200*U,200*U],[900*U,200*U],[900*U,500*U],[1400*U,500*U],[1400*U,800*U]],
    [[200*U,700*U],[600*U,700*U],[600*U,400*U],[1100*U,400*U]]
  ];
  for(let i=0;i<paths.length;i++){
    kit.pencilLine(ctx,paths[i],{color:i?C.blue:C.ink,width:2,progress:ease.inOutCubic(seg(t,i*0.3,i*0.3+0.6))});
  }
  const all=paths[0],k=seg(t,0,0.6),idx=Math.min(all.length-1,Math.floor(k*all.length)),pen=all[idx];
  ctx.fillStyle=C.ink;kit.rectPath(ctx,pen[0]-20*U,pen[1]-20*U,40*U,40*U);ctx.fill();
  kit.textReveal(ctx,'100 km',200*U,900*U,seg(t,0.5,0.9),{size:30,color:C.ink,family:kit.FONT.mono});
  kit.subtitle(ctx,['绘图仪',{text:'PLOTTER',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——换笔与抬笔空走
```js
function shotSwap(t){
  const C={paper:'#FAF8F2',blue:'#2A4A8A',red:'#B4342A'};
  ctx.drawImage(kit.memo('pp'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.03})),0,0);
  const seg1=ease.inOutCubic(seg(t,0.1,0.5)),seg2=ease.inOutCubic(seg(t,0.6,1.0));
  kit.pencilLine(ctx,[[240*U,300*U],[900*U,300*U],[900*U,620*U]],{color:C.blue,width:2,progress:seg1});
  kit.pencilLine(ctx,[[1100*U,300*U],[1640*U,300*U],[1640*U,620*U]],{color:C.red,width:2,progress:seg2});
  ctx.setLineDash([8*U,8*U]);
  kit.pencilLine(ctx,[[900*U,620*U],[1100*U,300*U]],{color:'#8A8A8A',width:1,progress:seg(t,0.5,0.6)});
  ctx.setLineDash([]);
  const pen=t<0.55?[900*U,300*U+seg1*320*U]:[1100*U,300*U+seg2*320*U];
  ctx.fillStyle=t<0.55?C.blue:C.red;kit.rectPath(ctx,pen[0]-18*U,pen[1]-18*U,36*U,36*U);ctx.fill();
  kit.subtitle(ctx,['换笔',{text:'PEN SWAP',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#1A1A1A'});
}
```

## 7 融合接口
- 可借出：墨蓝 #2A4A8A、等宽 Consolas、招牌动作 path-plot、转场 pen-up。
- 相容：说明书绘图（线稿）、一笔画（连续线）、铜版画（刻线）。
- 融合做法：对方 palette 带 #FAF8F2 纸色；相邻镜 transitions 用 pen-up 或 cut；绘图仪镜与对方线稿镜交替。
- 不能混：霓虹、水彩、赛璐璐——细折线一遇光效就破。

## 8 自检清单
- [ ] 白纸 + 单色墨线，只正交/斜折线不自由曲线
- [ ] 落笔着墨、抬笔空走不留线、换笔停顿
- [ ] 笔每段缓入缓出，滑车不瞬移
- [ ] 30fps 无步进，线宽均匀
- [ ] 图形占 2/3，标签单线衬线像画出来
- [ ] 转场用抬笔/换笔，无交叉淡化
