# 卫星简报（satellite-briefing）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
真实卫星影像压成分析员的灰，细白测量线画在地面上：一次锁定、一圈轮廓、一条测距、一个读数。克制、冷静，标记靠「被做出来」出现，不是贴上就完。
对照 posters/satellite-briefing.webp，像不像看这 5 条：
1. 卫星影像压成灰（从近黑 #070B0E 到浅灰 #A1A7A9），细白测量线落在地面上。
2. 标记一件件做出来：锁定框带过冲咬合、轮廓在扫描后印出、测距线生长、计数器滚动带小弹。
3. 读数暖橙 #FFBE55；地图蓝只给主张图层；一切标记都是白线或暖橙。
4. 读数轻窄体 96~130px、仪表日期等宽 20~34px、标签无衬线 24~42px；任何字 ≥ 20px。
5. 画面铺满影像、主体占 2/3；锁定框落在目标上、字幕离底 90px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'satellite-briefing',
  palette: ['#070B0E', '#A1A7A9', '#F2F5F6', '#FFBE55', '#2E70CE'],
  type: ['Consolas', 'Arial', 'Microsoft YaHei'],
  subtitle: 'mono 30px, wide tracking; readout condensed light, amber for numbers',
  moves: ['scan-reveal', 'lock-overshoot', 'outline-print', 'measure-grow', 'count-roll', 'frame-scan'],
  signature: 'lock-overshoot',
  transitions: ['cut', 'frame-scan', 'outline-print'],
};
```

- scan-reveal：扫描线扫过后影像/标记显出。
- lock-overshoot：锁定框带过冲咬合、落在目标上（招牌动作）。
- outline-print：轮廓在扫描后一圈印出。
- measure-grow：测距线从起点生长到终点。
- count-roll：读数滚动带小弹、不瞬移。
- frame-scan：整帧扫描作为转场。

## 2 实现路线
路线：卫星判读图解。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 影像：`ctx.drawImage(kit.memo('sb'+W+H,()=>kit.paper(W,H,{tone:'#070B0E',seed:6,grain:0.08})),0,0)` 压灰
- 扫描：`kit.rectPath(ctx,0,sy,W,4*U);ctx.fillStyle='#A1A7A9';ctx.fill()` 扫过
- 锁定框：`kit.rectPath(ctx,x,y,w,h);ctx.strokeStyle='#F2F5F6';ctx.stroke()` 过冲
- 测距：`kit.pencilLine(ctx,[[x1,y1],[x2,y2]],{color:'#F2F5F6',width:2,progress:seg(t,a,b)})`
- 读数：`kit.textReveal(ctx,'12.4 km',x,y,seg(t,a,b),{size:96,color:'#FFBE55',family:'Arial'})`
关键算法：
1. 过冲 `s=snap(seg(t,a,b))`，锁定框 `w=targetW*s*(1+overshoot)`，末尾回弹到位。
2. 扫描 `sy=seg(t,0,1)*H`，扫过之后标记显出。
3. 测距 `progress=seg(t,a,b)`，端点固定。
4. 计数 `Math.round(lerp(from,to,seg(t,a,b))*10)/10`，带小弹。
5. 暖橙只给读数、白线只给标记、地图蓝只给主张层。

## 3 硬常量
- 配色：近黑 #070B0E · 浅灰 #A1A7A9 · 标记白 #F2F5F6 · 读数暖橙 #FFBE55 · 地图蓝 #2E70CE（取自海报）。
- 线宽：测量线 2px · 锁定框 3px · 扫描线 4px · 读数 96~130px。
- 帧率与抽帧：24fps；标记靠做出来的节奏出现，不瞬移。
- 字幕：读数轻窄体 96~130px、仪表日期等宽 20~34px、标签无衬线 24~42px；任何字 ≥ 20px。
- 构图：影像铺满画框；主体占 ≥ 2/3；锁定框落在目标；字幕离底 90px。

## 4 素材与降级
- 需要：无，纯代码；卫星影像用压灰纸纹近似。
- 替身：卫星影像 → 深灰纸纹；锁定框 → 过冲矩形；轮廓 → 多边形描边；测距 → 增长线；读数 → 滚动数字。
- 最低可接受：灰色影像 + 扫描显出 + 过冲锁定框 + 测距线 + 暖橙读数。

## 5 禁用项
- 不许标记直接贴出（必须扫描后做出来）。
- 不许锁定框瞬移（过冲咬合）。
- 不许读数瞬移（滚动带小弹）。
- 不许彩色影像（压成灰）。
- 不许暖橙/地图蓝滥用（各司其职）。
- 转场用 frame-scan / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——锁定框过冲咬合
```js
function shotLock(t){
  const C={dark:'#070B0E',grey:'#A1A7A9',white:'#F2F5F6',amber:'#FFBE55'};
  ctx.drawImage(kit.memo('sb'+W+H,()=>kit.paper(W,H,{tone:C.dark,seed:6,grain:0.08})),0,0);
  const sy=seg(t,0,0.6)*H;
  ctx.globalAlpha=0.35;ctx.fillStyle=C.grey;kit.rectPath(ctx,0,sy-2*U,W,4*U);ctx.fill();ctx.globalAlpha=1;
  if(t>0.3){
    const s=snap(seg(t,0.3,0.8)),over=1+0.12*Math.sin(s*Math.PI);
    const cx=W/2,cy=H/2,w=420*U*s*over,h=300*U*s*over;
    ctx.strokeStyle=C.white;ctx.lineWidth=3*U;kit.rectPath(ctx,cx-w/2,cy-h/2,w,h);ctx.stroke();
    for(const sx of [cx-w/2,cx+w/2])for(const sy2 of [cy-h/2,cy+h/2]){
      ctx.fillStyle=C.white;kit.circlePath(ctx,sx,sy2,6*U);ctx.fill();
    }
  }
  kit.textReveal(ctx,'12.4 km',120*U,160*U,seg(t,0.4,0.9),{size:96,color:C.amber,family:'Arial'});
  kit.subtitle(ctx,['锁定',{text:'LOCK',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.white});
}
```
### 例 2：招牌镜头——扫描后印出轮廓与测距
```js
function shotMeasure(t){
  const C={dark:'#070B0E',grey:'#A1A7A9',white:'#F2F5F6',amber:'#FFBE55',blue:'#2E70CE'};
  ctx.drawImage(kit.memo('sb'+W+H,()=>kit.paper(W,H,{tone:C.dark,seed:6,grain:0.08})),0,0);
  const out=[];
  for(let i=0;i<9;i++){
    const a=i*TAU/9,r=(180+hash(i,1)*120)*U;
    out.push([W/2+Math.cos(a)*r,H/2+Math.sin(a)*r]);
  }
  const p=ease.inOutCubic(seg(t,0.1,0.5));
  ctx.strokeStyle=C.white;ctx.lineWidth=2*U;
  kit.pencilLine(ctx,[...out,out[0]],{color:C.white,width:2,progress:p});
  const m=seg(t,0.5,0.9);
  kit.pencilLine(ctx,[[W/2,H/2],[W/2+300*U,H/2-180*U]],{color:C.amber,width:2,progress:m});
  ctx.fillStyle=C.blue;kit.polyPath(ctx,[[180*U,180*U],[420*U,180*U],[420*U,260*U],[180*U,260*U]]);ctx.globalAlpha=0.6;ctx.fill();ctx.globalAlpha=1;
  const n=(12.4*m).toFixed(1);
  kit.textReveal(ctx,n+' km',120*U,160*U,seg(t,0.5,0.9),{size:96,color:C.amber,family:'Arial'});
  kit.subtitle(ctx,['测距',{text:'MEASURE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.white});
}
```

## 7 融合接口
- 可借出：近黑 #070B0E、暖橙 #FFBE55、招牌动作 lock-overshoot、转场 frame-scan。
- 相容：热像（伪彩读数）、点云测量（细线标注）、信息图（数据标记）。
- 融合做法：对方 palette 带近黑 #070B0E；相邻镜 transitions 用 frame-scan 或 cut；判读镜与对方数据镜交替。
- 不能混：霓虹、水彩、赛璐璐——测量细线遇光效/厚涂就破。

## 8 自检清单
- [ ] 卫星影像压灰、细白测量线落在地面
- [ ] 锁定框过冲咬合、轮廓扫描后印出、测距线生长
- [ ] 读数滚动带小弹、不瞬移
- [ ] 读数暖橙、地图蓝只给主张层、字 ≥ 20px
- [ ] 24fps、主体占 2/3、锁定框落目标
- [ ] 转场用 frame-scan/cut，无交叉淡化
