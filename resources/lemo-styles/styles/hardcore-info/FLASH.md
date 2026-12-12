# 剖线硬核图解（hardcore-info）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
暖白纸上的黑线工程图：一个零件被剖开、抬起、沿着一条走线被单色能量灌满；引线尺寸咬在零件上，全程只有那一抹橙红。
对照 posters/hardcore-info.webp，像不像看这 5 条：
1. 底是暖白纸（#F5F4ED）加极淡网格，没有暗棚灯光、投影、反射、景深。
2. 线分三档：轮廓 ≈ 3px 最黑、遮挡 ≈ 2px、折痕小件 ≈ 1px 更灰；绝不全片一个线宽。
3. 主体零件高 ≥ 画高 1/3，落在字幕带之上（y < 900）；剖切面填 45° 排线。
4. 全片只有一个强调色 #FF4D1A，只沿被讲的那条路径与其引线/节点出现；别处一丝不许有。
5. 引线、尺寸线、数字从零件锚点长出，左起写、左起擦，没有淡入弹跳描边。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'hardcore-info',
  palette: ['#F5F4ED', '#141414', '#5A5955', '#EDEDEA', '#FF4D1A'],
  type: ['Arial', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'left, 36px CN over 24px EN, 纸色板 + 强调色左竖杠',
  moves: ['section-sweep', 'explode-lift', 'path-pulse', 'leader-write', 'dimension-grow', 'camera-follow'],
  signature: 'path-pulse',
  transitions: ['cut', 'through-shape', 'match-cut'],
};
```

- section-sweep：裁剪面沿物体行进，切面填 45° 排线，相机同步转着把它送进来。
- explode-lift：零件按拍一层层抬起，快起长落带微过冲，虚线导引随抬升生长。
- path-pulse：强调色沿真实走线匀速前进，圆头前缘，抵达后从馈点向外灌满（招牌动作）。
- leader-write：零件锚点 → 直线引线 → 名称，0.3~0.6s 左起画出，相机离开前擦掉。
- dimension-grow：尺寸线从中点生长 → 箭头落下 → 数字浮现，数据带单位。
- camera-follow：相机跟强调色的头部走，跟的是过程，不是终点。

## 2 实现路线
路线：线稿图解。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.paper(W,H,{tone:C.paper,grain:0,blotch:0}),0,0)`
- 网格：`kit.memo('hcgrid'+W+H,()=>kit.toTexture(W,H,c=>{c.strokeStyle='#ECECE7';c.lineWidth=1;for(let x=0;x<W;x+=60){c.beginPath();c.moveTo(x,0);c.lineTo(x,H);c.stroke()}}))`
- 三档线：`ctx.lineWidth=3*U; ctx.strokeStyle=C.ink; kit.roundRectPath(ctx,…); ctx.stroke()`
- 剖面排线：`kit.withClip(ctx,shell,()=>kit.hatch(ctx,shell,{angle:Math.PI/4,gap:18*U,color:C.gray,width:1.4*U}))`
- 走线与脉冲：`kit.cutPath(pts,k)` 取前 k 段、`kit.pathPoint(pts,s)` 找头部、`kit.leader(ctx,…)` 画引线
- 字与字幕：`kit.textReveal(ctx,str,x,y,k,{size,family:kit.FONT.sans})`、`kit.subtitle(ctx,[…],{bar:C.hot})`
关键算法：
1. 每帧都是 t 的纯函数：零件形状固定，只让裁剪面、相机、脉冲 `seg(t,a,b)` 变化。
2. 道具线宽按屏幕像素写死（不乘相机缩放），远处自然更密。
3. 强调色沿走线：`cut=kit.cutPath(pts,k)` 逐点连线，`head=kit.pathPoint(pts,len*k)` 画圆头。
4. 剖面排线用 `kit.withClip` 裁在零件内，45° 固定，异材质换更浅的灰。
5. 标签锚点只放可见面；相机离开前先把标签 alpha 收回，再切镜。

## 3 硬常量
- 配色：纸 #F5F4ED · 墨 #141414 · 石墨 #5A5955 · 零件灰 #EDEDEA · 唯一强调 #FF4D1A（取自海报）。
- 线宽：轮廓 3px · 遮挡 2px · 折痕小件 1px · 手工具 1px 更淡；无描边投影。
- 帧率与抽帧：24fps 一拍一，全程确定性；脉冲落点对齐整拍。
- 字幕：左下 36px 中文在上、24px 等宽英文在下，纸色板 + 左侧 3px 强调色竖杠；主体留在 y<900。
- 构图：主体高 ≥ 画高 1/3（≈ 360px）、网格间距 60px；标题 96px 贴左缘 4%；强调色只占画面 < 5% 面积。
- 停留：要读的标签/尺寸静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：三维模型 → 圆角矩形/圆/多边形拼的剖面零件 + 三档线；真实走线 → 折线点列 + cutPath 脉冲；阴影排线 → kit.hatch。
- 最低可接受：暖白纸 + 三档黑线 + 一处 45° 剖面 + 唯一强调色路径 + 锚定引线。

## 5 禁用项
- 不许暗棚产品大片：物理光照、投影、反射、景深一律不要。
- 不许做成蓝图（蓝底白线）或等距信息图（平涂无相机）。
- 不许统一线宽；不许小件爬行闪烁（用固定种子，不用逐帧随机）。
- 不许第二个强调色或强调装饰/背景；逐帧检查路径外无强调色。
- 不许引线钉在看不见的零件上；不许标签堆积越过零件时刻。
- 转场不许淡出擦除或无关角度硬切，只能穿过一个形状。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——剖面扫掠，三档线咬住零件
```js
function shotSection(t) {
  const C={paper:'#F5F4ED',ink:'#141414',gray:'#5A5955',fill:'#EDEDEA',hot:'#FF4D1A'};
  ctx.drawImage(kit.paper(W,H,{tone:C.paper,grain:0,blotch:0}),0,0);
  const k=snap(seg(t,0.2,1.2)),cx=1280*U,cy=500*U;
  const shell=c=>kit.roundRectPath(c,cx-320*U,cy-250*U,640*U,500*U,20*U);
  ctx.globalAlpha=k; shell(ctx); ctx.fillStyle=C.fill; ctx.fill(); ctx.lineWidth=3*U; ctx.strokeStyle=C.ink; ctx.stroke();
  kit.withClip(ctx,shell,()=>kit.hatch(ctx,shell,{angle:Math.PI/4,gap:18*U,color:C.gray,width:1.4*U}));
  kit.circlePath(ctx,cx-90*U,cy,110*U); ctx.fillStyle=C.paper; ctx.fill(); ctx.lineWidth=2*U; ctx.stroke();
  ctx.globalAlpha=1;
  kit.leader(ctx,(cx-90*U),cy,(cx+520*U),cy-120*U,{color:C.hot,width:4*U,dot:7*U});
  kit.textReveal(ctx,'一杯咖啡的能量',80*U,230*U,k,{size:96,color:C.ink,family:kit.FONT.sans});
  kit.textReveal(ctx,'SECTION A-A',84*U,330*U,k,{size:34,color:C.gray,family:kit.FONT.mono});
  kit.subtitle(ctx,['拆开看，线才说得清',{text:'SEE THE LINES',size:24}],{x:80*U,y:H-150*U,w:760*U,size:36,bg:C.paper,color:C.ink,bar:C.hot});
}
```
### 例 2：招牌镜头——单色路径沿走线奔跑并灌满
```js
function shotPath(t) {
  const C={paper:'#F5F4ED',ink:'#141414',gray:'#5A5955',hot:'#FF4D1A'};
  ctx.drawImage(kit.paper(W,H,{tone:C.paper,grain:0,blotch:0}),0,0);
  const pts=[[180,620],[520,620],[520,360],[980,360],[980,560],[1500,560],[1740,300]].map(p=>p.map(v=>v*U));
  ctx.lineWidth=3*U; ctx.strokeStyle=C.gray; ctx.beginPath(); ctx.moveTo(...pts[0]); for(const p of pts.slice(1))ctx.lineTo(...p); ctx.stroke();
  const k=snap(seg(t,0.1,1.6)),cut=kit.cutPath(pts,k);
  if(cut.length>1){ctx.lineCap='round';ctx.lineWidth=10*U;ctx.strokeStyle=C.hot;ctx.beginPath();ctx.moveTo(...cut[0]);for(const p of cut.slice(1))ctx.lineTo(...p);ctx.stroke();}
  const head=kit.pathPoint(pts,kit.pathLength(pts)*k);
  if(k>0&&k<1){kit.circlePath(ctx,head.x,head.y,14*U);ctx.fillStyle=C.hot;ctx.fill();}
  ['喝下咖啡','挡住困意分子','大脑保持清醒'].forEach((s,i)=>kit.textReveal(ctx,s,80*U,(170+i*92)*U,snap(seg(t,i*0.3,i*0.3+0.5)),{size:44,color:i===1?C.hot:C.ink,family:kit.FONT.hei}));
  kit.subtitle(ctx,['一条路径，只走一遍',{text:'ONE PATH, ONE COLOR',size:24}],{x:80*U,y:H-150*U,w:820*U,size:36,bg:C.paper,color:C.ink,bar:C.hot});
}
```

## 7 融合接口
- 可借出：纸色 `#F5F4ED`、强调橙 `#FF4D1A`、字体 Consolas；动作 path-pulse；转场 cut / through-shape
- 相容：蓝图（blueprint）、剖面流水线（assembly-line-diagram）、尺度讲解（flat-space-explainer）——本风格出剖线细节，对方出版面或总览
- 融合做法：对方 palette 带上 `#F5F4ED` 或 `#FF4D1A`；相邻两镜 transitions 都留 cut，穿形切共用 through-shape
- 不能混：暗棚实拍、发光 HUD、等距平涂——黑线纸感一破就不像

## 8 自检清单
- [ ] 每帧是暖白纸上的黑线，无灯光/投影/反射/景深
- [ ] 线分三档（+手工具第四档），不是统一线宽
- [ ] 线宽按屏幕像素，近远景密度自然
- [ ] 剖切面填 45° 排线，异材质用更浅灰
- [ ] 全片只有一个强调色且只沿路径与相关标记
- [ ] 引线锚点在可见面，标签在相机离开前擦掉
- [ ] 文字左起写左起擦，无淡入弹跳描边
- [ ] 主体关键帧 ≥ 画高 1/3 且在 y<900
- [ ] 字幕左下、中文上英文下、纸色板 + 强调竖杠
- [ ] 转场只穿过形状，不淡出不擦除
