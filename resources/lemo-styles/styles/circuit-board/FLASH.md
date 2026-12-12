# 电路板（circuit-board）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
正俯视一块印制电路板：世界是绿油铜箔，路线是走线，地点是焊盘，文字是白色丝印，流动的东西是沿铜箔跑的光。
对照 posters/circuit-board.webp，像不像看这 5 条：
1. 每帧都是正俯视、无透视无楼宇升起；片子永远是同一套三档绿，不按场景换阻焊色。
2. 板面填满：净空沟道、过孔围栏、未点亮的真实走线、微丝印铺满，没有「平汤」空绿板。
3. 铜边有一道倒角亮边；焊盘是金环 + 暗钻孔 + 上三分之一高光带；丝印是米白单线走线字。
4. 光是唯一饱和色：琥珀 #FEBE54 = 能量电流（近白芯 + 行进光头）、银青 #AAD6E2 = 第二流动、红只给故障且全片至多一次。
5. 丝印与汉字全用 0/45/90° 走线笔画、线宽一致（汉字写 12×12 盒里、只简体）；字幕 34px/24px 双行压深色片。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'circuit-board',
  palette: ['#05190F', '#1C6A44', '#4AA977', '#D9B25B', '#F2EEE1'],
  type: ['Consolas', 'Microsoft YaHei', 'Arial'],
  subtitle: 'bottom, 34px CN over 24px EN, 深色半透片, 板上只印关键词与数字',
  moves: ['trace-flow', 'pad-flash', 'ac-shimmer', 'via-dive', 'match-symbol', 'plot-text'],
  signature: 'trace-flow',
  transitions: ['cut', 'match-cut', 'via-dive'],
};
```

- trace-flow：琥珀直流沿走线持续流 + 行进光头，头带亮芯、身后余辉缓暗（招牌动作）。
- pad-flash：焊盘到货先亮爆再转常亮，器件内部边缘同步导通发光。
- ac-shimmer：交流 = 沿走线来回摇的短划压在微亮通电线上，与直流一眼可分。
- via-dive：镜头先停住再穿过过孔、从另一个孔反向出来（< 0.6s 会读成一片黑）。
- match-symbol：居中符号在同屏尺寸匹配切，周围世界换尺度。
- plot-text：丝印按笔画逐条 plot，0/45/90° 走线、倒角圆头，绝不整块淡入。

## 2 实现路线
路线：屏幕界面（电路板俯视）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 基材：`ctx.fillStyle='#05190F'; ctx.fillRect(0,0,W,H)` + `kit.pattern(ctx,18*U,{color:'#0E2A1C',r:1})`
- 铜箔走线：`ctx.strokeStyle='#1C6A44'; ctx.lineWidth=26*U; ctx.lineCap='round'; …` + 倒角亮边再描一遍细的 `#4AA977`
- 净空围栏：`kit.cutEdge(pts,{amp:1.2,seed:i})` 沿沟道排过孔小圆
- 焊盘：`kit.circlePath(ctx,x,y,22*U)` 金填充 + 暗钻孔 + 高光弧
- 光流：`kit.glowStroke(ctx,()=>trace(cutPts),{color:'#FEBE54',width:8*U,blur:24*U,core:'#FFF6E0'})`
- 丝印：`kit.strokeHand(ctx,glyphPts,{color:'#F2EEE1',width:3*U,amp:0})`——笔画走线
关键算法：
1. 30fps 一拍一；一切正俯视，只允许绕视轴极小旋转。
2. 光沿走线：`cut=kit.cutPath(pts,seg(t,a,b))` 得到已点亮段，头部 `kit.pathPoint` 画亮芯 + 余辉（按点距设 alpha）。
3. 辉光两次模糊（约 24px + 5px）叠清晰副本，宽度按像素设上限，窄走线不许烧成白条。
4. 净空 = 从铜箔「挖」出：先浅边 pass 走未扩张净空，再填充 pass 走扩张约 1.6px 的净空，得倒角亮边。
5. 取景留在板轮廓内（画框半对角线 + 板宽 4%），否则会露出黑桌面；只有整板是主体时才露边。

## 3 硬常量
- 配色：基材 #05190F · 铜箔 #1C6A44 · 边缘 #4AA977 · 金 #D9B25B · 丝印 #F2EEE1 · 电流 #FEBE54 · 银青 #AAD6E2（取自海报）。
- 线宽：走线 26px · 倒角亮边 3px · 丝印 3px · 焊盘 r 22px · 光芯 8px（辉光 ≤ 24px）。
- 帧率与抽帧：30fps 一拍一，全部确定性；运动模糊按实测屏幕位移，绝不跨切点。
- 字幕：底部深色半透片，中文 34px 上、英文 24px 下；板上只印关键词与数字，不印整句。
- 构图：正俯视板填满画框；标题大写字高 ≥ 60px；汉字在 12×12 盒里走 0/45/90°；关键标签阅读 ≥ 1.5s + 字数/4.5。
- 停留：焊盘点亮、符号导通各静止 ≥ 1.5s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：真实电路板 → 绿底 + 铜箔走线 + 金焊盘 + 米白丝印；电流 → `kit.glowStroke` 光流；玻璃编织 → `kit.pattern` 网格；过孔 → 金环 + 暗孔。
- 最低可接受：三档绿板 + 铜箔走线倒角边 + 金焊盘 + 一处琥珀光流 + 米白丝印字 + 双行字幕。

## 5 禁用项
- 不许按场景重染阻焊色；不许蓝底白线、纸、玻璃 HUD、3D 电路城、透视楼宇。
- 不许「平汤」空绿板：必须用过孔、净空围栏、斑驳、微丝印、未点亮走线填满。
- 不许装饰性布线；同一层不许交叉走线（要打过孔下底层或绕行）。
- 不许过曝烧白条；辉光宽度与闪半径按像素设上限，保留琥珀本体与亮芯。
- 不许文字落景深带或被切边；不许 < 0.6s 快速穿洞；不许用单一坐标跨多个数量级 zoom。
- 不许用字体自动骨架生成汉字（丢点并笔）：手工布线、只简体、校对简繁；不许复制真实板图或标志。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——电流沿主走线跑，逐个点亮焊盘
```js
function shotTrace(t) {
  const C={base:'#05190F',cu:'#1C6A44',edge:'#4AA977',gold:'#D9B25B',silk:'#F2EEE1',hot:'#FEBE54'};
  ctx.fillStyle=C.base; ctx.fillRect(0,0,W,H);
  kit.pattern(ctx,18*U,{color:'#0E2A1C',r:1});
  const trace=c=>{c.beginPath();c.moveTo(180*U,760*U);c.lineTo(180*U,420*U);c.lineTo(720*U,420*U);c.lineTo(720*U,240*U);c.lineTo(1500*U,240*U);};
  ctx.lineCap='round'; ctx.lineJoin='round'; ctx.strokeStyle=C.cu; ctx.lineWidth=26*U; trace(ctx); ctx.stroke();
  ctx.strokeStyle=C.edge; ctx.lineWidth=3*U; trace(ctx); ctx.stroke();
  const pts=[[180,760],[180,420],[720,420],[720,240],[1500,240]].map(p=>p.map(v=>v*U));
  const k=snap(seg(t,0.2,2.0)), cut=kit.cutPath(pts,k);
  if(cut.length>1)kit.glowStroke(ctx,c=>{c.beginPath();c.moveTo(...cut[0]);for(const p of cut.slice(1))c.lineTo(...p);},{color:C.hot,width:8*U,blur:24*U,core:'#FFF6E0'});
  [[180,760],[720,420],[1500,240]].forEach((p,i)=>{const on=seg(t,0.3+i*0.8,0.5+i*0.8);kit.circlePath(ctx,p[0]*U,p[1]*U,22*U);ctx.fillStyle=on>0.5?C.gold:'#123D28';ctx.fill();kit.circlePath(ctx,p[0]*U,p[1]*U,8*U);ctx.fillStyle=C.base;ctx.fill();});
  kit.strokeHand(ctx,[[160,900],[160,960],[260,960]].map(p=>p.map(v=>v*U)),{color:C.silk,width:3*U,amp:0,seed:2});
  kit.textReveal(ctx,'ENERGY',300*U,970*U,snap(seg(t,0.5,1.1)),{size:44,color:C.silk,family:kit.FONT.mono});
  kit.subtitle(ctx,['电流沿铜箔前进',{text:'FOLLOW THE TRACE',size:24}],{x:160*U,y:H-90*U,w:820*U,size:34,bg:'rgba(5,25,15,0.85)',color:C.silk});
}
```
### 例 2：招牌镜头——银青水路与琥珀电流在同一板交汇
```js
function shotConverge(t) {
  const C={base:'#05190F',cu:'#1C6A44',edge:'#4AA977',gold:'#D9B25B',silk:'#F2EEE1',hot:'#FEBE54',water:'#AAD6E2'};
  ctx.fillStyle=C.base; ctx.fillRect(0,0,W,H); kit.pattern(ctx,18*U,{color:'#0E2A1C',r:1});
  const rail=c=>{c.beginPath();c.moveTo(120*U,360*U);c.lineTo(900*U,360*U);c.lineTo(900*U,700*U);c.lineTo(1800*U,700*U);};
  ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle=C.cu;ctx.lineWidth=26*U;rail(ctx);ctx.stroke();
  ctx.strokeStyle=C.edge;ctx.lineWidth=3*U;rail(ctx);ctx.stroke();
  for(let s=0;s<3;s++){
    const off=s*7*U, k=snap(seg(t,0.1+s*0.1,0.9+s*0.15));
    const wp=[[130,360+off/U],[890,360+off/U],[890,700+off/U],[1790,700+off/U]].map(p=>p.map(v=>v*U));
    const cut=kit.cutPath(wp,k);
    if(cut.length>1)kit.glowStroke(ctx,c=>{c.beginPath();c.moveTo(...cut[0]);for(const p of cut.slice(1))c.lineTo(...p);},{color:C.water,width:4*U,blur:14*U,core:'#EEF9FF'});
  }
  const on=seg(t,0.9,1.3); kit.circlePath(ctx,900*U,700*U,30*U); ctx.fillStyle=on>0.5?C.gold:'#123D28'; ctx.fill();
  kit.circlePath(ctx,900*U,700*U,11*U); ctx.fillStyle=C.base; ctx.fill();
  const hk=snap(seg(t,1.0,2.0));
  if(hk>0)kit.glowStroke(ctx,c=>{c.beginPath();c.moveTo(900*U,700*U);c.lineTo((900+900*hk)*U,700*U);},{color:C.hot,width:8*U,blur:24*U,core:'#FFF6E0'});
  kit.textReveal(ctx,'V = d ÷ t',160*U,180*U,snap(seg(t,0.2,1.0)),{size:60,color:C.silk,family:kit.FONT.mono});
  kit.subtitle(ctx,['水电在同一块板上交汇',{text:'WATER MEETS CURRENT',size:24}],{x:160*U,y:H-90*U,w:900*U,size:34,bg:'rgba(5,25,15,0.85)',color:C.silk});
}
```

## 7 融合接口
- 可借出：铜绿 `#1C6A44`、琥珀 `#FEBE54`、字体 Consolas；动作 trace-flow；转场 cut / match-cut
- 相容：地铁线路图（transit-map）、示波器数学（oscilloscope-math）、暗色科技发布（dark-keynote）——本风格出线路与光流，对方出拓扑或波形
- 融合做法：对方 palette 带上 `#1C6A44` 或 `#FEBE54`；相邻两镜 transitions 都留 cut，同符号换尺度用 match-cut
- 不能混：蓝图白线、科幻 HUD、3D 电路城、实拍产品——正俯视绿板一破就不像

## 8 自检清单
- [ ] 30fps 一拍一，无抽帧
- [ ] 每帧正俯视，无透视无楼宇升起
- [ ] 同一套三档绿，不按场景变色；板面填满不「平汤」
- [ ] 铜边有倒角亮边；焊盘金环 + 暗孔 + 高光带
- [ ] 丝印与汉字全是 0/45/90° 走线笔画、线宽一致、只简体，没有现成字体轮廓
- [ ] 辉光两次模糊叠清晰副本，没烧成白条
- [ ] 没有装饰性走线，同层无交叉
- [ ] 光色语义没串：琥珀能量、银青第二流动、红故障至多一次
- [ ] 交流来回短划、直流持续光流 + 光头，一眼可分
- [ ] 标签整段在画内不切边；字幕 34/24 双行压深色片，板上只印关键词；取景留在板轮廓内不露黑桌
