# 地铁线路图（transit-map）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一张八方向地铁示意图当实物拍：发光笔尖在暖白纸上画线，站点随指尖亮起，换乘胶囊带重量砸落，相机在纸面低飞。
对照 posters/transit-map.webp，像不像看这 5 条：
1. 每段线只走 0/45/90°，一条线只有一个圆角半径、线永不抖；主线宽约 15px、圆头。
2. 普通站 = 白盘 + 线色环；换乘 = 白填充墨描边的体育场形胶囊（四边外扩 13%、短边一半圆角），绝不旋转 45°。
3. 暖白纸（#E9E3DA）躺暖黑桌面上、纸边可见；纸纹世界坐标采样不随镜头滑，明度波动 ≤ ±3%。
4. 全片只有一个大面积饱和色——强调红 #E3002B，只给「第一段 / 你在这里 / 判定章」；线路色只表身份。
5. 所有文字是印在纸上的油墨、带纸色描边光晕、首帧前排完不跳位；母语在上第二语言在下各一行。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'transit-map',
  palette: ['#E9E3DA', '#1B1C1E', '#BCD6EA', '#E3002B', '#24346E'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'on-paper, 24px CN over 14px EN, 强调色竖条 + 特粗数字, 向右擦出',
  moves: ['line-draw', 'station-pop', 'interchange-drop', 'pen-glide', 'river-cut', 'pull-back'],
  signature: 'line-draw',
  transitions: ['cut', 'match-cut', 'ride-the-line'],
};
```

- line-draw：笔尖走到哪里线才存在，八方向、单圆角半径、圆头（招牌动作）。
- station-pop：指尖经过站点白盘从 0.6× 弹出、过冲、0.28s 稳定。
- interchange-drop：第二条线抵达后换乘胶囊从 3.4× 尺寸落下、阴影由软变实、落地一声重击。
- pen-glide：笔尖白芯带线色柔光晕，沿线匀速滑，笔速 × 变焦 ≤ 500px/s。
- river-cut：河 = 宽蓝带 + 两侧深边，水下隧道 = 虚线（虚线只表示在下面）。
- pull-back：镜头从贴笔尖升到带景深的倾斜视角，露出纸边与桌面。

## 2 实现路线
路线：线稿图解（地图实物）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸桌：`ctx.drawImage(kit.memo('tmpaper'+W+H,()=>kit.paper(W,H,{tone:'#E9E3DA',seed:3,grain:0.03})),0,0)`
- 河与隧道：`ctx.strokeStyle=C.river; ctx.lineWidth=76*U; ctx.lineCap='round'; …` + 虚线隧道
- 线：`kit.polyline(c,c=>{},pts)` 不适用——用 `ctx.moveTo/lineTo` 八方向折线、`ctx.lineJoin='round'`
- 站点：`kit.circlePath(ctx,x,y,r*U); ctx.fillStyle='#FFF'; ctx.fill(); ctx.strokeStyle=lineColor; ctx.stroke()`
- 换乘：`kit.roundRectPath(ctx,x,y,w,h,h/2)` 白填充墨描边
- 笔尖：`kit.glowDot(ctx,x,y,12*U,lineColor,{blur:40*U,core:'#FFFFFF'})`
关键算法：
1. 网格步 G=100 世界单位，站点落 0.1G 点阵，同线相邻 ≥0.7G；一切按 G 换算。
2. 成长即绘制：线用 `kit.cutPath(pts,k)` 按笔尖进度截断，站点只在 `k` 越过它时出现。
3. 深度层级：远景仍读得出路网，按 zoom 决定小站/换乘名/站名何时淡入，枢纽任何尺度都显名。
4. 文字首帧前一次排完，位置钉在数据空间；显隐只由 zoom 或镜头选，不按时间闪。
5. 透明纸内白（巴士空芯、渡轮航道）用 `ctx.globalCompositeOperation='destination-out'` 擦出，不涂白。

## 3 硬常量
- 配色：纸 #E9E3DA · 墨 #1B1C1E · 河 #BCD6EA · 强调红 #E3002B · 对照深蓝 #24346E（取自海报）。
- 线宽：主线 15px（0.15G）· 细线 7px · 站点白盘 r 8.5px · 换乘描边 5.5px · 笔尖白芯 r 11px。
- 帧率与抽帧：30fps，笔尖轨迹与镜头同样 30fps，没有 12fps 分段。
- 字幕：印在纸上的标注条——强调红竖条 + 特粗数字 + 中文行 + 英文行，从竖条向右擦出约 0.5s；母语 ≥ 20px。
- 构图：暖白纸 + 暖黑桌面可见纸边（纸边距画框 60px）；主体居中、笔尖前方留 1.5G = 150px 行进空间；左上角固定计数器，母语字 ≥ 20px。
- 停留：标注停留 ≥ (中文字数÷4.5 + 其他÷15) + 1.5s；片尾收在完整路网全图。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：地图实物 → 纸纹 + 桌面 + 浅景深；发光笔尖 → `kit.glowDot`；换乘重量 → 投影由软变实 + 落地弹；景深 → 边缘轻虚化带。
- 最低可接受：八方向线 + 站点白盘色环 + 体育场换乘 + 发光笔尖 + 纸上标注 + 纸边桌面。

## 5 禁用项
- 不许线段偏离 0/45/90°，不许一条线两个圆角、不许线抖动。
- 不许用颜色表示模式（渡轮蓝、巴士色一律禁），模式只由线形承担。
- 不许旋转换乘胶囊 45°；对角换乘画圆角方块。
- 不许做蓝图白线、等轴测图、3D 城市地图、Keynote 幻灯片、数据图表堆叠。
- 不许标签压线或跳位；显隐只按 zoom 或镜头，不按时间闪。
- 不许全片俯视到底（每片至少一个带景深斜视角）；不许翻页、片中淡出到黑。
- 计数不许在数值间插值（造假数字）：只落有出处的值，其余模糊旋转。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——一条新线从总站逐站画到终点
```js
function shotLine(t) {
  const C={paper:'#E9E3DA',ink:'#1B1C1E',red:'#E3002B',blue:'#24346E',river:'#BCD6EA'};
  ctx.fillStyle='#1B1918'; ctx.fillRect(0,0,W,H);
  ctx.drawImage(kit.memo('tmapaper'+W+H,()=>kit.paper(W-120*U,H-120*U,{tone:C.paper,seed:3,grain:0.03})),60*U,60*U);
  ctx.strokeStyle=C.river; ctx.lineWidth=76*U; ctx.lineCap='round'; ctx.beginPath(); ctx.moveTo(60*U,880*U); ctx.lineTo(1860*U,880*U); ctx.stroke();
  const lineC=C.red;
  const pts=[[300,720],[300,420],[700,420],[700,220],[1180,220]].map(p=>p.map(v=>v*U));
  const k=snap(seg(t,0.2,1.8)), cut=kit.cutPath(pts,k);
  ctx.strokeStyle=lineC; ctx.lineWidth=15*U; ctx.lineJoin='round'; ctx.lineCap='round';
  ctx.beginPath(); if(cut.length){ctx.moveTo(...cut[0]);for(const p of cut.slice(1))ctx.lineTo(...p);} ctx.stroke();
  const stations=[[300,720],[300,420],[700,420],[700,220],[1180,220]];
  stations.forEach((s,i)=>{const kk=snap(seg(t,0.2+i*0.4,0.4+i*0.4));if(kk<=0)return;const x=s[0]*U,y=s[1]*U,r=(8.5*(0.6+0.4*kk))*U;kit.circlePath(ctx,x,y,r);ctx.fillStyle='#FFFFFF';ctx.fill();ctx.lineWidth=4*U;ctx.strokeStyle=lineC;ctx.stroke();});
  const head=kit.pathPoint(pts,kit.pathLength(pts)*k);
  if(k>0&&k<1)kit.glowDot(ctx,head.x,head.y,12*U,lineC,{blur:40*U,core:'#FFFFFF'});
  kit.textReveal(ctx,'一杯咖啡的能量',150*U,140*U,snap(seg(t,0.1,0.7)),{size:58,color:C.ink,family:kit.FONT.sans});
  kit.subtitle(ctx,['第一段 · 从这里出发',{text:'LINE 1 · START HERE',size:22}],{x:150*U,y:H-110*U,w:760*U,size:26,bg:'#FFFFFF',color:C.ink,bar:C.red});
}
```
### 例 2：招牌镜头——两条线交汇，换乘胶囊砸落
```js
function shotInterchange(t) {
  const C={paper:'#E9E3DA',ink:'#1B1C1E',red:'#E3002B',blue:'#24346E'};
  ctx.drawImage(kit.memo('tmapaper'+W+H,()=>kit.paper(W-120*U,H-120*U,{tone:C.paper,seed:3,grain:0.03})),60*U,60*U);
  const a=[[300,540],[960,540]].map(p=>p.map(v=>v*U)), b=[[960,300],[960,800]].map(p=>p.map(v=>v*U));
  ctx.lineWidth=15*U; ctx.lineJoin='round'; ctx.lineCap='round';
  for(const [pts,col] of [[a,C.red],[b,C.blue]]){ctx.strokeStyle=col;ctx.beginPath();ctx.moveTo(...pts[0]);for(const p of pts.slice(1))ctx.lineTo(...p);ctx.stroke();}
  const drop=ease.outCubic(seg(t,0.7,1.2)), over=1+2.4*(1-drop);
  const x=960*U,y=540*U,w=170*U*over,h=120*U*over;
  ctx.fillStyle='rgba(27,28,30,0.25)'; kit.roundRectPath(ctx,x-w/2+10*U,y-h/2+14*U,w,h,h/2); ctx.fill();
  kit.roundRectPath(ctx,x-w/2,y-h/2,w,h,h/2); ctx.fillStyle='#FFFFFF'; ctx.fill(); ctx.lineWidth=5.5*U; ctx.strokeStyle=C.ink; ctx.stroke();
  const ring=ease.outCubic(seg(t,1.2,1.9));
  if(ring>0&&ring<1){kit.circlePath(ctx,x,y,(64+130*ring)*U);ctx.globalAlpha=1-ring;ctx.lineWidth=4*U;ctx.strokeStyle=C.ink;ctx.stroke();ctx.globalAlpha=1;}
  kit.textReveal(ctx,'挡住困意分子',150*U,140*U,snap(seg(t,0.9,1.5)),{size:52,color:C.ink,family:kit.FONT.sans});
  kit.subtitle(ctx,['换乘 · 两条线在此相遇',{text:'INTERCHANGE',size:22}],{x:150*U,y:H-110*U,w:820*U,size:26,bg:'#FFFFFF',color:C.ink,bar:C.red});
}
```

## 7 融合接口
- 可借出：纸色 `#E9E3DA`、强调红 `#E3002B`、字体 Arial；动作 line-draw；转场 cut / ride-the-line
- 相容：电路板（circuit-board）、等距信息图（iso-infographic）、剖线硬核图解（hardcore-info）——本风格出线路拓扑，对方出实体或剖线
- 融合做法：对方 palette 带上 `#E9E3DA` 或 `#E3002B`；相邻两镜 transitions 都留 cut，跟线用 ride-the-line
- 不能混：蓝图白线、3D 城市地图、Keynote 幻灯片、数据图表——平地图纸一破就不像

## 8 自检清单
- [ ] 每段线在 0/45/90°，一个圆角半径，线不抖
- [ ] 换乘是外扩 13% 体育场形/圆角方块，没有转 45° 的胶囊
- [ ] 纸纹世界坐标采样不滑，明度波动 ≤ ±3%
- [ ] 巴士空芯与渡轮航道是擦出的纸，不是涂白
- [ ] 模式只靠线形区分，没有线用色表模式
- [ ] 大面积饱和色只有一个强调红，只给第一段/你在这里/判定
- [ ] 标签带纸色光晕、首帧前排完、不跳位不压线
- [ ] 名字显隐只由 zoom 或镜头选，不按时间闪
- [ ] 至少一个带景深斜视角；片尾收在完整路网全图
- [ ] 30fps 无降级；计数只落有出处的值
