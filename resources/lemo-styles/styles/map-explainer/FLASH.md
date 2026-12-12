# 3D 地形讲解（map-explainer）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
真实高程搭成等距地形，垂直夸张、被一盏低角度暖阳照着，海按深度上色；其上叠一层会发光会流动、沿真实地理点亮的数据层。
对照 posters/map-explainer.webp，像不像看这 5 条：
1. 等距地形：高程垂直夸张、低角度暖阳照出山体明暗，海按深度分层上色（浅→深）。
2. 数据层发光流动：航线、航道、量尺、柱状体沿地理点亮，与地形同透视贴合（贴地不飘）。
3. 一台相机从太空落进这个地方、飞过它、把它剖开、再爬回去；剖切露内部层。
4. 24fps + 轻胶片颗粒；拉丁全用窄体 grotesk 全大写宽字距，数据 70~96px 带小单位来源行，中文 ≥ 34px。
5. 地形占画面 2/3 以上、居中；数据层贴地发光线；标题/读数压在天空或海面安静区；底 90px 留来源。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'map-explainer',
  palette: ['#D9CDB4', '#6B7A5A', '#3A5A72', '#E8B860', '#F0ECE0'],
  type: ['Arial Narrow', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'narrow grotesk caption, 34px CN, wide-tracked, with source line',
  moves: ['terrain-build', 'sea-depth', 'data-flow', 'camera-dive', 'terrain-cut', 'measure-scale'],
  signature: 'camera-dive',
  transitions: ['cut', 'camera-dive', 'terrain-cut'],
};
```

- terrain-build：等距地形按高程垂直夸张搭起。
- sea-depth：海按深度分层上色，浅→深。
- data-flow：发光数据层（航线/量尺/柱体）沿地理流动点亮、贴地。
- camera-dive：相机从太空落进、飞过、剖开、爬回（招牌动作）。
- terrain-cut：地形剖切开露内部层。
- measure-scale：量尺 + 数据读数随点亮出。

## 2 实现路线
路线：2.5D 盒子（等距地形）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 海面：`ctx.fillStyle='#3A5A72';ctx.fillRect(0,0,W,H)` 深度分层
- 地形：`kit.isoBox(ctx,x,y,z,w,d,h,{top:'#8A9A72',left:'#6B7A5A',right:'#4A5A3A'})` 垂直夸张
- 低角度暖阳：`ctx.fillStyle='#E8B860'` 顶面亮 + 侧暗
- 数据层：`kit.glowStroke(ctx,c=>kit.tracePath(c,pts),{color:'#F0ECE0',blur:14})` 贴地发光
- 读数：`kit.textReveal(ctx,'120 km',x,y,k,{family:kit.FONT.mono,size:80})`
关键算法：
1. 地形高程用 fbm 生成，垂直夸张 2~3×，等距 isoBox 逐块。
2. 海按深度分层色：浅 #5A7A8A → 深 #2A4258。
3. 数据层贴地：航线点按地形表面高度走，glowStroke 发光流动。
4. 相机 dive：`seg(t)` 驱动 scale/位移，从远到近再剖开。
5. 24fps + 轻颗粒，读数窄体宽字距 + 小来源行。

## 3 硬常量
- 配色：陆 #D9CDB4 · 绿 #6B7A5A · 海 #3A5A72 · 暖阳 #E8B860 · 字白 #F0ECE0（取自海报）。
- 线宽：地形块描边无 · 数据线 3px + blur 14px · 量尺 2px · 数据读数 80px。
- 帧率与抽帧：24fps 一拍一；相机 dive 平滑无步进；数据流动连续。
- 字幕：窄体宽字距全大写，数据 70~96px + 小单位来源行，中文 ≥ 34px。
- 构图：地形占画面 ≥ 2/3、居中；数据层贴地；字落天空/海面安静区；底 90px 来源。

## 4 素材与降级
- 需要：无，纯代码（真实高程/影像数据可由用户提供）。
- 替身：真实高程 → fbm + isoBox；海深度 → 分层色；数据层 → glowStroke 贴地曲线；剖切 → clip 露内部。
- 最低可接受：等距地形 + 海深度分层 + 暖阳 + 贴地发光数据层 + 相机 dive。

## 5 禁用项
- 不许数据层飘在空中（贴地）。
- 不许地形无垂直夸张（要夸张才读出山）。
- 不许海不按深度分层。
- 不许相机 step（24fps 平滑）。
- 不许字压地形主体（落安静区）。
- 转场用 dive/剖切，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——等距地形与海深度
```js
function shotTerrain(t){
  const C={sea1:'#5A7A8A',sea2:'#2A4258',land:'#6B7A5A',sun:'#E8B860'};
  ctx.fillStyle=C.sea2;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.sea1;kit.rectPath(ctx,0,620*U,W,H-620*U);ctx.fill();
  for(let i=0;i<9;i++){
    const h=(120+fbm(i*0.4,0,3,2)*360)*U;
    const x=140*U+i*200*U,y=680*U;
    kit.isoBox(ctx,x,y,0,200*U,120*U,h,{top:C.sun,left:C.land,right:'#4A5A3A'});
  }
  const k=seg(t,0.2,0.9);
  const route=[[240*U,540*U],[640*U,460*U],[1040*U,500*U],[1520*U,380*U]];
  kit.glowStroke(ctx,c=>kit.tracePath(c,route,{smooth:true}),{color:'#F0ECE0',width:3*U,blur:14*U,passes:2});
  kit.textReveal(ctx,'120 km',120*U,140*U,k,{size:80,color:'#F0ECE0',family:kit.FONT.mono});
  kit.subtitle(ctx,['地形讲解',{text:'TERRAIN BRIEF',size:22}],{x:120*U,y:H-90*U,w:900*U,size:34,bg:'rgba(20,30,40,0.6)',color:'#F0ECE0'});
}
```
### 例 2：招牌镜头——相机 dive 剖开地形
```js
function shotDive(t){
  const C={sea:'#2A4258',land:'#6B7A5A',sun:'#E8B860',inner:'#B8A882'};
  ctx.fillStyle=C.sea;ctx.fillRect(0,0,W,H);
  const dive=ease.inOutCubic(seg(t,0.1,0.8)),cut=seg(t,0.6,0.95);
  ctx.save();ctx.translate(960*U,540*U);ctx.scale(1+dive*1.2,1+dive*1.2);ctx.translate(-960*U,-540*U);
  for(let i=0;i<5;i++){
    kit.isoBox(ctx,300*U+i*280*U,600*U,0,280*U,140*U,(200+hash(i,2)*220)*U,{top:C.sun,left:C.land,right:'#4A5A3A'});
  }
  ctx.globalAlpha=cut*0.85;ctx.fillStyle=C.inner;kit.rectPath(ctx,560*U,560*U,760*U,240*U);ctx.fill();ctx.globalAlpha=1;
  ctx.restore();
  kit.subtitle(ctx,['剖开地层',{text:'CUTAWAY',size:22}],{x:120*U,y:H-90*U,w:900*U,size:34,bg:'rgba(20,30,40,0.6)',color:'#F0ECE0'});
}
```

## 7 融合接口
- 可借出：暖阳 #E8B860、等宽字体 Consolas、招牌动作 camera-dive、转场 terrain-cut。
- 相容：卫星简报（测量层）、点云测绘（地形）、低多边形等距（盒体地形）。
- 融合做法：对方 palette 带 #3A5A72 海色；相邻镜 transitions 用 camera-dive 或 cut；地形镜与对方数据镜交替。
- 不能混：水彩、赛璐璐、粉笔——等距地形一遇软笔触就破。

## 8 自检清单
- [ ] 等距地形垂直夸张，低角度暖阳照出明暗
- [ ] 海按深度分层上色，浅到深
- [ ] 数据层贴地发光流动，沿地理点亮
- [ ] 相机从太空 dive 落进、飞过、剖开、爬回
- [ ] 24fps 平滑 + 轻颗粒，字落安静区
- [ ] 数据读数窄体宽字距带来源行，中文 ≥ 34px
