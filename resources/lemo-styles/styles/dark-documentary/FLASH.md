# 雷达扫描纪录片（dark-documentary）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
世界全黑，直到一道扫描光扫过；被扫到的地形、机器与房间才亮起，随后沉成慢慢衰减的回波，事实以仪表读数写在它们旁边。
对照 posters/dark-documentary.webp，像不像看这 5 条：
1. 背景近黑 #05080A（不低于 #101010 太暗判黑帧用 #101820 一级），扫描锋面 #D4FFF0 扫过处才亮，亮后按距离衰减成回波。
2. 被扫到的东西以线框/等高线/距离环出现，色带 #1F3F35→#5C9A7A→#E2F3DC；未扫到处全黑，世界靠扫描揭示。
3. 每样被扫物旁边写仪表读数（角度/距离/时间），细无衬线大数字 50~150px + 等宽小标签 14~17px 全大写宽字距。
4. 扫描锋面单调推进、相机永不停、24fps 一拍一；回波亮度随时间指数衰减。
5. 主体线框占画面 1/2 以上、居中；读数贴主体不压边；标题左对齐不居中、无影无描边，中文一行 ≥ 34px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'dark-documentary',
  palette: ['#05080A', '#D4FFF0', '#5C9A7A', '#FFB347', '#BDB5A6'],
  type: ['Consolas', 'Arial', 'Microsoft YaHei'],
  subtitle: 'thin sans caption, 34px CN, left-aligned, no shadow no stroke',
  moves: ['scan-sweep', 'echo-decay', 'wire-frame', 'range-ring', 'readout-write', 'contour-reveal'],
  signature: 'scan-sweep',
  transitions: ['cut', 'scan-sweep', 'echo-decay'],
};
```

- scan-sweep：一道扫描锋面单调扫过，扫到处才亮（招牌动作）。
- echo-decay：亮起的线框按距离/时间指数衰减成回波，慢慢沉暗。
- wire-frame：被扫物以线框/等高线出现，不实体填充。
- range-ring：距离环从中心一圈圈扩，标出远近。
- readout-write：读数写在被扫物旁，数字/标签落位。
- contour-reveal：等高线随扫描逐层显现。

## 2 实现路线
路线：数据发光（雷达扫描）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 黑底：`ctx.fillStyle='#05080A';ctx.fillRect(0,0,W,H)` 近黑不纯黑死
- 扫描锋：`const front=seg(t,0,1);kit.glowStroke(ctx,c=>kit.rectPath(c,front*W,0,4*U,H),{color:'#D4FFF0',blur:20})`
- 线框：`kit.tracePath(ctx,pts,{smooth:true})` 绿通道，扫到才显
- 回波：`ctx.globalAlpha=Math.pow(1-front+d,3)` 指数衰减
- 读数：`kit.textReveal(ctx,'247m',x,y,k,{size:90,color:'#D4FFF0',family:kit.FONT.sans})`
关键算法：
1. 扫描 `front=seg(t,0,1)` 单调 0→1，扫到 x<front*W 的线框才显。
2. 回波亮度 `alpha=(1-(front-x/W))^3`，越早扫到越暗，慢慢沉。
3. 线框用 tracePath 绿通道 #5C9A7A，锋面用 glowStroke #D4FFF0。
4. 读数按扫到顺序 write，大数字细体 + 等宽标签。
5. 相机永不停、24fps 一拍一；距离环 range-ring 从中心扩。

## 3 硬常量
- 配色：黑 #05080A · 锋面 #D4FFF0 · 回波绿 #5C9A7A · 琥珀 #FFB347 · 表面 #BDB5A6（取自海报）。
- 线宽：锋面 4px + glow blur 20px · 线框 2px · 距离环 2px · 大数字 90px。
- 帧率与抽帧：24fps 一拍一；扫描单调推进无过冲；回波逐帧指数衰减。
- 字幕：细无衬线标题 50~70px 左对齐，读数大数字 50~150px + 等宽标签 14~17px 大写宽字距，中文一行 ≥ 34px。
- 构图：线框主体占画面 ≥ 1/2、居中；扫描锋面纵贯全高；读数贴主体、距边 ≥ 80px；标题左对齐上 1/4。

## 4 素材与降级
- 需要：无，纯代码线框（真实地形/机器影像可由用户导入当底，但默认线框）。
- 替身：真实地形 → 等高线路径；机器 → 线框多边形；扫描 → glowStroke 锋面 + 回波衰减。
- 最低可接受：近黑底 + 扫描锋面 + 绿线框 + 回波衰减 + 仪表读数。

## 5 禁用项
- 不许背景亮于 #101010（判黑帧），但不许全平黑无扫描。
- 不许线框实体填充，必须线框/等高线。
- 不许扫描来回摆（单调推进），不许回波不衰减。
- 不许读数堆一起，贴被扫物旁。
- 不许标题居中加影，必须左对齐细体无影。
- 转场用扫描/回波，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——扫描锋面揭示线框
```js
function shotScan(t){
  const C={bg:'#101820',front:'#D4FFF0',echo:'#5C9A7A'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const front=seg(t,0.05,0.9),fx=front*W;
  const pts=[[380*U,300*U],[820*U,220*U],[1320*U,340*U],[1480*U,700*U],[560*U,760*U],[380*U,300*U]];
  kit.tracePath(ctx,pts,{smooth:false});ctx.strokeStyle=C.echo;ctx.lineWidth=2*U;
  ctx.save();ctx.beginPath();ctx.rect(0,0,fx,H);ctx.clip();
  ctx.globalAlpha=0.55;ctx.stroke();
  for(let r=1;r<=4;r++){ctx.beginPath();ctx.arc(960*U,520*U,r*130*U,0,TAU);ctx.stroke();}
  ctx.restore();
  kit.glowStroke(ctx,c=>kit.rectPath(c,fx-2*U,0,4*U,H),{color:C.front,width:4*U,blur:20*U,passes:2});
  if(front>0.6)kit.textReveal(ctx,'247 m',1080*U,420*U,seg(t,0.6,0.9),{size:90,color:C.front,family:kit.FONT.sans});
  kit.subtitle(ctx,['扫描 revealing',{text:'SCANNING',size:22}],{x:80*U,y:150*U,w:800*U,size:40,bg:null,color:C.front});
}
```
### 例 2：招牌镜头——回波衰减与距离环
```js
function shotEcho(t){
  const C={bg:'#101820',echo:'#5C9A7A',amber:'#FFB347',front:'#D4FFF0'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const front=seg(t,0,1);
  for(let r=1;r<=6;r++){
    const passed=front>r/7;if(!passed)continue;
    const age=front-r/7,alpha=Math.pow(1-age,3);
    ctx.globalAlpha=alpha*0.7;ctx.strokeStyle=C.echo;ctx.lineWidth=2*U;
    ctx.beginPath();ctx.arc(960*U,540*U,r*120*U,0,TAU);ctx.stroke();
  }
  ctx.globalAlpha=1;
  kit.textReveal(ctx,'RANGE 600m',120*U,140*U,seg(t,0.3,0.7),{size:64,color:C.amber,family:kit.FONT.sans});
  kit.textReveal(ctx,'AZ 042',120*U,230*U,seg(t,0.5,0.8),{size:40,color:C.front,family:kit.FONT.mono});
  kit.subtitle(ctx,['回波衰减',{text:'ECHO DECAY',size:22}],{x:80*U,y:H-100*U,w:800*U,size:34,bg:null,color:C.front});
}
```

## 7 融合接口
- 可借出：锋面 #D4FFF0、等宽字体 Consolas、招牌动作 scan-sweep、转场 echo-decay。
- 相容：卫星简报（测量读数）、点云测绘（线框）、安检 X 光（机器嗓音）。
- 融合做法：对方 palette 带 #05080A；相邻镜 transitions 用 scan-sweep 或 cut；扫描镜与对方仪表镜交替。
- 不能混：水彩、赛璐璐、波普网点——雷达线框一遇软质感就破。

## 8 自检清单
- [ ] 近黑底 + 扫描锋面单调推进，扫到处才亮
- [ ] 被扫物是线框/等高线，不实体填充
- [ ] 回波按距离指数衰减，慢慢沉暗
- [ ] 读数贴被扫物旁，大数字细体 + 等宽标签
- [ ] 标题左对齐无影无描边，中文 ≥ 34px
- [ ] 相机永不停、24fps 一拍一，距离环从中心扩
