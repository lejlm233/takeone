# 数据叙事（dataviz）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
米色纸上的图表被一支红蓝铅笔逐笔画出来，每个落点配一个音高、每条批注手写钉在数据上；图表本身就是镜头。
对照 posters/dataviz.webp，像不像看这 5 条：
1. 底是暖米色纸（#F5F1E9）+ 固定种子纤维噪点 + 世界坐标淡点阵，随镜头一起缩放；没有暗底。
2. 色只编码值：发散数据用红蓝对称色带、以参考均值为中心，浅值保持浅；铅笔蓝写记忆/人、红写纪录/警告。
3. 数据点带一圈细墨环，浅值在米色上仍看得见；落点 = 一次短弹 + 一圈细涟漪（间隔 < 0.1s 不涟漪）。
4. 铅笔从右下入画只露笔尖，引线是弯曲抖线、末端一个**不闭合**的环；手写批注钉在数据空间。
5. 字幕是图表自己的注释：与图框左对齐、≤ 2 行、上方一条发丝线 + 小等宽 kicker；底部留字幕带。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'dataviz',
  palette: ['#F5F1E9', '#3A3327', '#2E5FA8', '#B4473B', '#9C978C'],
  type: ['Georgia', 'Consolas', 'Segoe Print'],
  subtitle: 'left-align, 34px, Newsreader 风格衬线 + 上方发丝线 + 等宽 kicker',
  moves: ['point-plot', 'axis-grow', 'pen-bounce', 'ripple', 'annotation-pin', 'rescale-break'],
  signature: 'point-plot',
  transitions: ['cut', 'axis-grow', 'rescale'],
};
```

- point-plot：铅笔逐点落下，细墨环 + 短弹 + 每点一个音高，蓝笔记忆、红笔纪录（招牌动作）。
- axis-grow：坐标轴只在旁白第一次说出单位时长出来，轴生长本身就是转场。
- pen-bounce：落笔前先抬起、影子与笔尖同时接触、一点回弹；峰值处像地震仪发抖。
- ripple：落点扩散一圈细涟漪，密集段落（间隔 <0.1s）不起涟漪。
- annotation-pin：手写批注钉在数据空间（值 + 像素偏移），重标度后不散、不和数据打架。
- rescale-break：曲线冲出纸边，相机 punch-in + 抖动 + 重标度顿挫，撕痕留纸上。

## 2 实现路线
路线：数据发光（手绘图表）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('dvpaper'+W+H,()=>kit.paper(W,H,{tone:'#F5F1E9',seed:6,grain:0.04})),0,0)`
- 点阵：`kit.pattern(ctx,36*U,{color:'#E4DCCB',r:1.2})`
- 数据点：`kit.circlePath(ctx,x,y,r*U); ctx.strokeStyle=C.ink; ctx.lineWidth=2*U; ctx.stroke()`
- 涟漪：`kit.circlePath(ctx,x,y,r*U*(1+k)); ctx.globalAlpha=1-k; ctx.stroke()`
- 引线：`kit.strokeHand(ctx,pts,{color:C.blue,width:3*U,progress:k,amp:2,seed:i})`
- 批注字：`kit.textReveal(ctx,str,x,y,k,{size:34,color:C.ink,family:kit.FONT.hand})`
关键算法：
1. 数据按表头名取，不按列序号；色带以参考期均值居中、跨度对称，浅值不拉伸。
2. 每点状态 = `seg(t, ti, ti+0.2)`：先细墨环弹出，再涟漪 `seg(t, ti, ti+0.4)`。
3. 铅笔角色是一支笔尖：右下入画、抬起—接触—回弹，峰值处加抖。
4. 一个 2D 相机 `{x,y,zoom,roll}` 管整张纸，一部片一个长镜头，硬切必须有意义。
5. 批注坐标 = 数据值 + 固定像素偏移，存数据空间不存屏幕空间，重标度自动跟随。

## 3 硬常量
- 配色：纸 #F5F1E9 · 墨 #3A3327 · 蓝 #2E5FA8 · 红 #B4473B · 次要 #9C978C（取自海报）。
- 线宽：数据点墨环 2px · 引线 3px · 发丝线 1px；铅笔只露笔尖。
- 帧率与抽帧：24fps；节拍最细细分落在整帧上（每分钟细分整除 1440）。
- 字幕：图表注释左对齐图框、≤ 2 行、上方 1px 发丝线 + 等宽 kicker；停留 ≥ max(1.8s, 台词+0.6s)。
- 构图：纸铺满画框 + 底部字幕带；点阵 36px；浅值环在米色上可见；重标度穿透态 ≥ 半拍。
- 停留：标志性图表操作与静默段不压字幕；一次完整的读图帧 ≥ 2.5s。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：铅笔 → 一小段圆头条 + 影子；可听化 → 每点一次 plonk 音高；手写批注 → `kit.FONT.hand` 的 `textReveal` + `kit.strokeHand` 抖引线。
- 最低可接受：米色纸点阵 + 逐点落笔带墨环 + 红蓝双色笔义 + 数据空间手写批注 + 左对齐图表字幕。

## 5 禁用项
- 不许做成仪表盘/发布会幻灯片；一次只允许一个想法，永不做装饰。
- 不许拉长色带夸大变化；不许按列序号取数据。
- 不许淡到空白或溶解；转场只能是图表操作（轴生长/拉远/重标度/格子扩成下一帧）。
- 不许在标志性操作或静默上压字幕；不许批注与后来数据重叠。
- 不许外推（量表切换只到真实记录尽头）；破框后不许过快重标度。
- 右对齐批注也必须从左往右写；密集段笔身不横在刚画的点上。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——逐点落笔，色带只在均值上下发散
```js
function shotPlot(t) {
  const C={paper:'#F5F1E9',ink:'#3A3327',blue:'#2E5FA8',red:'#B4473B'};
  ctx.drawImage(kit.memo('dvpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:6,grain:0.04})),0,0);
  kit.pattern(ctx,36*U,{color:'#E4DCCB',r:1.2});
  const vals=[0.3,0.5,0.42,0.7,0.6,0.85], base=780*U;
  ctx.strokeStyle=C.ink; ctx.lineWidth=2*U; ctx.beginPath(); ctx.moveTo(160*U,base); ctx.lineTo(1800*U,base); ctx.stroke();
  for(let i=0;i<vals.length;i++){
    const x=(250+i*290)*U, y=base-vals[i]*520*U, k=snap(seg(t,0.4+i*0.28,0.6+i*0.28)), rk=seg(t,0.6+i*0.28,1.0+i*0.28);
    if(k<=0)continue;
    const col=vals[i]>0.55?C.red:C.blue;
    kit.circlePath(ctx,x,y,9*U); ctx.strokeStyle=col; ctx.lineWidth=2*U; ctx.stroke();
    if(rk>0&&rk<1){kit.circlePath(ctx,x,y,(9+40*rk)*U); ctx.globalAlpha=1-rk; ctx.stroke(); ctx.globalAlpha=1;}
  }
  kit.textReveal(ctx,'一杯咖啡的能量',150*U,200*U,snap(seg(t,0.1,0.8)),{size:72,color:C.ink,family:kit.FONT.serif});
  kit.strokeHand(ctx,[[900,440],[1060,400],[1220,430]].map(p=>p.map(v=>v*U)),{color:C.blue,width:3*U,progress:snap(seg(t,1.6,2.2)),amp:2,seed:5});
  kit.textReveal(ctx,'记忆里的那杯',1220*U,430*U,snap(seg(t,1.9,2.4)),{size:34,color:C.blue,family:kit.FONT.hand});
  kit.subtitle(ctx,['数据像故事一样被写出来',{text:'ONE POINT AT A TIME',size:24}],{x:150*U,y:H-140*U,w:900*U,size:34,bg:C.paper,color:C.ink});
}
```
### 例 2：招牌镜头——曲线破框，红笔换纪录色
```js
function shotBreak(t) {
  const C={paper:'#F5F1E9',ink:'#3A3327',blue:'#2E5FA8',red:'#B4473B'};
  ctx.drawImage(kit.memo('dvpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:6,grain:0.04})),0,0);
  const punch=ease.outCubic(seg(t,0.2,0.45)), shake=Math.sin(t*38)*12*(1-seg(t,0.4,1.0));
  ctx.save(); ctx.translate(960*U+shake,540*U); ctx.scale(1+0.25*punch,1+0.25*punch); ctx.translate(-960*U,-540*U);
  const pts=[[200,760],[620,600],[1040,380],[1460,140],[1900,-120]].map(p=>p.map(v=>v*U));
  const cut=kit.cutPath(pts,snap(seg(t,0.4,1.4)));
  ctx.lineWidth=4*U; ctx.strokeStyle=C.red; ctx.beginPath(); if(cut.length){ctx.moveTo(...cut[0]);for(const p of cut.slice(1))ctx.lineTo(...p);} ctx.stroke();
  const head=kit.pathPoint(pts,kit.pathLength(pts)*snap(seg(t,0.4,1.4)));
  kit.circlePath(ctx,head.x,head.y,12*U); ctx.fillStyle=C.red; ctx.fill();
  ctx.restore();
  ctx.strokeStyle=C.red; ctx.lineWidth=2*U; ctx.beginPath(); ctx.moveTo(1660*U,0); ctx.lineTo(1700*U,120*U); ctx.lineTo(1640*U,220*U); ctx.stroke();
  kit.textReveal(ctx,'破框 · 新纪录',150*U,200*U,snap(seg(t,0.8,1.4)),{size:68,color:C.red,family:kit.FONT.serif});
  kit.subtitle(ctx,['冲出纸边的那一年',{text:'OFF THE CHART',size:24}],{x:150*U,y:H-140*U,w:900*U,size:34,bg:C.paper,color:C.ink});
}
```

## 7 融合接口
- 可借出：纸色 `#F5F1E9`、蓝 `#2E5FA8`、字体 Georgia；动作 point-plot；转场 cut / axis-grow
- 相容：手绘笔记（sketchnote）、马克笔纸（marker-paper）、白板讲解（whiteboard）——本风格出数据论证，对方出手写过程
- 融合做法：对方 palette 带上 `#F5F1E9` 或 `#2E5FA8`；相邻两镜 transitions 都留 cut，换图用 axis-grow
- 不能混：仪表盘、发布会幻灯片、科幻 HUD——图表即镜头，一破就成配图

## 8 自检清单
- [ ] 暖米色纸 + 固定种子纤维 + 世界坐标点阵，随镜头缩放
- [ ] 色只编码值：色带以均值居中对称，浅值没拉亮
- [ ] 蓝笔写记忆人、红笔写纪录警告，换笔即转折
- [ ] 每点有细墨环，浅值在米色上可见；落点短弹 + 涟漪
- [ ] 铅笔右下入画只露笔尖，引线抖线末端环不闭合
- [ ] 批注钉在数据空间，重标度后不散不打架
- [ ] 24fps 最细细分整除 1440
- [ ] 转场都是图表操作，无淡白无溶解；操作与静默不压字幕
- [ ] 字幕左对齐图框、≤2行、上方发丝线 + 等宽 kicker
- [ ] 全片一个长镜头，硬切最多一两次且都有理由
