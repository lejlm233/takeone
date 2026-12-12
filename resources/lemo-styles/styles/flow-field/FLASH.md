# 流场风线（flow-field）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
把看不见的场——风、洋流、车流——画成几千根刻在暖色纸上的细墨流线，线上有随局地速度跑动的深色笔触；镜头在纸下印着的世界之上飞。
对照 posters/flow-field.webp，像不像看这 5 条：
1. 暖纸底 #EFE6D2 上细墨流线 #2A2621，几千根线顺场方向流动；线遇海岸/山地/物体会弯，量级跨阈值时换色。
2. 线从场算出来：用 motion.noise2/fbm 生成方向场，线沿场积分，不是随意曲线；线上深色笔触随局地速度跑。
3. 线的疏密表强度：场强处线密、弱处线疏；跨阈值换一种线色（暖褐→深墨）。
4. 镜头在纸下印着的世界之上飞、30fps 一拍一；轻胶片颗粒；线确定性不沸腾。
5. 流线铺满整幅、四边出血；字用衬线中文标题 + 书籍衬线英文 + 等宽读数，落线稀疏处，不压主线段。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'flow-field',
  palette: ['#EFE6D2', '#2A2621', '#8A6A4A', '#5B6B62', '#C4A87A'],
  type: ['Georgia', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'serif title + mono readout, 34px, placed in sparse-line area',
  moves: ['field-flow', 'line-integrate', 'speed-stroke', 'threshold-tint', 'camera-fly', 'density-shade'],
  signature: 'field-flow',
  transitions: ['cut', 'camera-fly', 'field-flow'],
};
```

- field-flow：几千根线顺噪声场方向流动（招牌动作）。
- line-integrate：线沿 fbm 方向场积分生成，遇障碍弯曲。
- speed-stroke：线上深色笔触随局地速度跑动。
- threshold-tint：场强跨阈值换线色。
- camera-fly：镜头在纸下世界之上飞，30fps 平滑。
- density-shade：线疏密表场强，强密弱疏。

## 2 实现路线
路线：线稿图解（流场）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('ff'+W+H,()=>kit.paper(W,H,{tone:'#EFE6D2',seed:2,grain:0.05})),0,0)`
- 场：`const a=fbm(x*0.003,y*0.003,4,3)*TAU*2` 方向场
- 流线：`kit.tracePath(ctx,pts,{smooth:true})` 沿场积分的线
- 笔触：`kit.glowDot(ctx,x,y,3,'#2A2621')` 随速度跑的深点
- 读数：`kit.textReveal(ctx,'12 m/s',x,y,k,{family:kit.FONT.mono,size:34})`
关键算法：
1. 方向场 `a=fbm(x*0.003,y*0.003,4,seed)*TAU*2`，线沿 a 积分步长推进。
2. 遇障碍（海岸/山）在场里加排斥，线弯曲。
3. 线密度随场强：强处多线密排、弱处少线。
4. 笔触沿线的速度 `speed=|field|`，跑动位置随 t 前进。
5. 确定性 seed 固定不沸腾，30fps + 轻颗粒。

## 3 硬常量
- 配色：暖纸 #EFE6D2 · 墨线 #2A2621 · 暖褐 #8A6A4A · 灰绿 #5B6B62 · 金 #C4A87A（取自海报）。
- 线宽：流线 1px · 笔触点 3px · 标题 34px · 读数 34px。
- 帧率与抽帧：30fps 一拍一；线确定性不沸腾；镜头飞行平滑无步进。
- 字幕：衬线中文标题 + 书籍衬线英文 + 等宽读数 34px，落线稀疏处。
- 构图：流线铺满整幅四边出血；字落稀疏区不压主线；读数贴场强处；底部留 90px。

## 4 素材与降级
- 需要：无，纯代码（真实场数据可由用户提供）。
- 替身：风/洋流场 → fbm 噪声方向场；海岸/山 → 场中排斥区；笔触 → glowDot 沿场跑。
- 最低可接受：暖纸 + 几千根积分流线 + 疏密表强度 + 跑动笔触 + 衬线读数。

## 5 禁用项
- 不许随意曲线，线必须沿场积分。
- 不许线沸腾（seed 固定确定性）。
- 不许线密度均匀（强密弱疏）。
- 不许笔触静止（随局地速度跑）。
- 不许字压主线段（落稀疏处）。
- 转场用镜头飞行/流动，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——噪声场积分流线
```js
function shotField(t){
  const C={paper:'#EFE6D2',ink:'#2A2621',warm:'#8A6A4A'};
  ctx.drawImage(kit.memo('ff'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.05})),0,0);
  ctx.lineWidth=1;
  for(let i=0;i<220;i++){
    let x=hash(i,1)*W,y=hash(i,2)*H;
    const pts=[];
    for(let s=0;s<26;s++){
      const a=fbm(x*0.0025,y*0.0025,3,3)*TAU*2;
      pts.push([x,y]);x+=Math.cos(a)*14*U;y+=Math.sin(a)*14*U;
    }
    const strength=fbm(pts[0][0]*0.002,pts[0][1]*0.002,3,3);
    ctx.strokeStyle=strength>0.55?C.ink:C.warm;ctx.globalAlpha=0.35+0.4*strength;
    kit.tracePath(ctx,pts,{smooth:true});ctx.stroke();
  }
  ctx.globalAlpha=1;
  kit.textReveal(ctx,'FLOW',120*U,120*U,seg(t,0.2,0.8),{size:44,color:C.ink,family:kit.FONT.serif});
  kit.subtitle(ctx,['流场',{text:'FLOW FIELD',size:22}],{x:120*U,y:H-90*U,w:900*U,size:34,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——线上跑动笔触与阈值换色
```js
function shotStrokes(t){
  const C={paper:'#EFE6D2',ink:'#2A2621',green:'#5B6B62'};
  ctx.drawImage(kit.memo('ff'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.05})),0,0);
  for(let i=0;i<60;i++){
    const y=80*U+i*16*U,pts=[];
    for(let x=0;x<W;x+=20*U){pts.push([x,y+40*U*Math.sin(x*0.003+i*0.4)]);}
    ctx.lineWidth=1;ctx.strokeStyle=i%5===0?C.green:C.ink;ctx.globalAlpha=0.3;
    kit.tracePath(ctx,pts,{smooth:true});ctx.stroke();
  }
  for(let i=0;i<60;i++){
    const y=80*U+i*16*U,pos=(t*90*U+i*37*U)%W;
    const speed=0.5+0.5*hash(i,3);
    ctx.globalAlpha=0.7;kit.glowDot(ctx,pos,y+40*U*Math.sin(pos*0.003+i*0.4),3*U*speed,C.ink,{blur:4*U,core:C.ink});
  }
  ctx.globalAlpha=1;
  kit.subtitle(ctx,['笔触随速度跑',{text:'SPEED STROKES',size:22}],{x:120*U,y:H-90*U,w:900*U,size:34,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：暖纸 #EFE6D2、衬线字体 Georgia、招牌动作 field-flow、转场 camera-fly。
- 相容：点云测绘（场数据）、雷达扫描（线框）、彩铅剖面（线稿）。
- 融合做法：对方 palette 带 #2A2621 墨色；相邻镜 transitions 用 camera-fly 或 cut；流线镜与对方数据镜交替。
- 不能混：赛璐璐、霓虹、波普网点——细墨流线一遇色块就破。

## 8 自检清单
- [ ] 线沿噪声场积分生成，遇障碍弯曲
- [ ] 线疏密表场强，跨阈值换线色
- [ ] 笔触随局地速度沿线跑动
- [ ] seed 固定确定性，线不沸腾
- [ ] 30fps 镜头飞行平滑，轻颗粒
- [ ] 流线铺满出血，字落稀疏处不压主线
