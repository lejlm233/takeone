# 科幻情景喜剧卡通（scifi-toon）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
成人向的科幻情景喜剧动画：会抖的粗黑线、平涂色块、一对反应永远对不上的搭档，加一台只用来干小事的跨世界装置。喜剧靠表演，不靠特效。
对照 posters/scifi-toon.webp，像不像看这 5 条：
1. 每个世界一套 3–5 色（海报取绿系），相邻世界色相与明度尽量拉开；线色与眼白跨世界不变。
2. 粗黑线带会抖的手绘感；平涂色块、无渐变；辉光色只属于穿越装置，任何世界不挪用。
3. 以演为主：保持姿势做小变化（眼皮抽、瞳孔滑、吞咽、汗珠）；待机呼吸 ±1% 压缩；点头由台词音量驱动。
4. 角色一拍二 12fps（姿势/口型/眨眼/走路/线抖全步进）；镜头、旋涡、道具、转场一拍一 24fps。
5. 动作前必有预备；落地按 22% 衰减余弦压扁、从传送门飞出拉长；字幕圆润重磅白字黑描边 + 说话人色胶囊。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'scifi-toon',
  palette: ['#9EC7A5', '#4D7258', '#33593A', '#0E1410', '#F5F0E2'],
  type: ['Arial', 'Arial', 'Microsoft YaHei'],
  subtitle: 'rounded heavy sans, 50px, white + 11px ink outline, speaker capsule',
  moves: ['line-boil', 'idle-perf', 'anticipate', 'squash-land', 'stretch-exit', 'portal-spin', 'capsule-toast'],
  signature: 'idle-perf',
  transitions: ['cut', 'portal-spin', 'capsule-toast'],
};
```

- line-boil：粗黑线每帧抖动，手绘喜剧感（招牌动作之一）。
- idle-perf：待机小表演——眼皮抽、瞳孔滑、吞咽、汗珠、呼吸压缩（招牌动作）。
- anticipate：每个手势前的预备。
- squash-land：落地按 22% 衰减余弦压扁。
- stretch-exit：从传送门飞出时拉长。
- portal-spin：装置旋涡一拍一旋转、辉光色专属。
- capsule-toast：说话人色小胶囊 + 字幕，作转场。

## 2 实现路线
路线：科幻情景喜剧表演动画。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 世界底：`ctx.fillStyle='#9EC7A5';ctx.fillRect(0,0,W,H)` 一套 3–5 色
- 粗线人：`kit.strokeHand(ctx,pts,{color:'#0E1410',width:10,boil:frame,seed:1})` 抖线
- 平涂：`kit.polyPath(ctx,pts);ctx.fill()` 纯色块无渐变
- 装置：`kit.glowStroke(ctx,c=>{kit.circlePath(c,x,y,r)},{color:'#9EC7A5',blur:20})` 辉光只给装置
- 字幕：`kit.subtitle(ctx,['台词',{text:'LINE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:50,bg:'#33593A',color:'#F5F0E2'})`
关键算法：
1. 线抖 `boil=floor(t*12)%4`，姿势帧同步 12fps。
2. 待机表演 `eyeTwitch=hash(floor(t*8),1)>0.8?2:0`，呼吸 `scale=1-0.01*(1+sin(t*2))`。
3. 落地 `squash=1-0.22*Math.cos(seg(t,a,b)*Math.PI)`，压缩 22%。
4. 飞出 `stretch=1+0.3*seg(t,a,b)`，拉长。
5. 旋涡 `a=t*0.8`，一拍一旋转；辉光色只给装置。

## 3 硬常量
- 配色：浅绿 #9EC7A5 · 中绿 #4D7258 · 深绿 #33593A · 线墨 #0E1410 · 纸白 #F5F0E2（一套 3–5 色；辉光专属装置）。
- 线宽：粗黑线 10px · 装置辉光 20px blur · 字幕描边 11px · 字 50px。
- 帧率与抽帧：角色一拍二 12fps；镜头/旋涡/道具/转场一拍一 24fps。
- 字幕：圆润重磅无衬线 50px、白字 + 11px 黑描边、说话人色胶囊；行宽 > 1300px 折两行。
- 构图：画面铺满世界色；主体占 ≥ 2/3；装置辉光在焦点；字幕压底离边 90px。

## 4 素材与降级
- 需要：无，纯代码；角色用抖线 + 平涂多边形拼。
- 替身：跨世界装置 → 旋涡 + 专属辉光；会抖粗线 → strokeHand boil；待机表演 → 眼/瞳/汗珠小动作；说话人胶囊 → 字幕背景色块。
- 最低可接受：一套 3–5 色 + 会抖粗线角色 + 平涂色块 + 待机小表演 + 字幕胶囊 + 装置辉光。

## 5 禁用项
- 不许渐变/高光（平涂色块）。
- 不许挪用装置辉光色到世界。
- 不许动作无预备。
- 不许待机完全静止（要有小表演）。
- 不许角色一拍一（必须 12fps 步进）。
- 转场用 portal-spin / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——搭档待机小表演
```js
function shotIdle(t){
  const C={light:'#9EC7A5',mid:'#4D7258',dark:'#33593A',ink:'#0E1410',paper:'#F5F0E2'};
  ctx.fillStyle=C.light;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(t*12)%4;
  const breath=1-0.01*(1+Math.sin(t*2));
  const bx=W/2,by=560*U;
  kit.strokeHand(ctx,[[bx-100*U,by],[bx-30*U,by-260*U*breath],[bx+30*U,by-260*U*breath],[bx+100*U,by]],{color:C.ink,width:10,boil:frame,seed:1});
  ctx.fillStyle=C.mid;kit.polyPath(ctx,[[bx-120*U,by-240*U],[bx+120*U,by-240*U],[bx+90*U,by],[bx-90*U,by]]);ctx.fill();
  const twitch=hash(Math.floor(t*8),1)>0.82?3*U:0;
  ctx.fillStyle=C.paper;kit.circlePath(ctx,bx-40*U,by-290*U+twitch,26*U);ctx.fill();
  ctx.fillStyle=C.ink;kit.circlePath(ctx,bx-40*U+8*U,by-290*U+twitch,7*U);ctx.fill();
  kit.circlePath(ctx,bx+40*U,by-290*U,26*U);ctx.fill();
  ctx.fillStyle=C.ink;kit.circlePath(ctx,bx+40*U-8*U,by-290*U,7*U);ctx.fill();
  kit.subtitle(ctx,['你说什么？',{text:'HUH?',size:24}],{x:120*U,y:H-90*U,w:1000*U,size:50,bg:C.dark,color:C.paper});
}
```
### 例 2：招牌镜头——落地压扁与飞出拉长
```js
function shotLand(t){
  const C={light:'#9EC7A5',mid:'#4D7258',ink:'#0E1410',paper:'#F5F0E2'};
  ctx.fillStyle=C.light;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(t*12)%4;
  const sq=1-0.22*Math.cos(seg(t,0.2,0.6)*Math.PI);
  const bx=W/2,by=620*U,bw=140*U*sq,bh=220*U/sq;
  ctx.fillStyle=C.mid;kit.polyPath(ctx,[[bx-bw/2,by],[bx-bw/2,by-bh],[bx+bw/2,by-bh],[bx+bw/2,by]]);ctx.fill();
  kit.strokeHand(ctx,[[bx-bw/2,by],[bx-bw/2,by-bh],[bx+bw/2,by-bh],[bx+bw/2,by]],{color:C.ink,width:10,boil:frame,seed:3});
  ctx.fillStyle=C.paper;kit.circlePath(ctx,bx,by-bh-40*U,50*U);ctx.fill();
  if(t>0.65){
    const st=1+0.3*seg(t,0.65,1);
    ctx.fillStyle=C.mid;kit.polyPath(ctx,[[bx-40*U,300*U],[bx-40*U,300*U-160*U*st],[bx+40*U,300*U-160*U*st],[bx+40*U,300*U]]);ctx.fill();
  }
  kit.subtitle(ctx,['着陆',{text:'LAND',size:24}],{x:120*U,y:H-90*U,w:700*U,size:50,bg:C.mid,color:C.paper});
}
```

## 7 融合接口
- 可借出：浅绿 #9EC7A5、线墨 #0E1410、招牌动作 idle-perf、转场 portal-spin。
- 相容：50s 卡通（抖线平涂）、橡皮管（肢体表演）、漫画分格（墨线）。
- 融合做法：对方 palette 带线墨 #0E1410 与眼白 #F5F0E2；相邻镜 transitions 用 portal-spin 或 cut；喜剧镜与对方平涂镜交替。
- 不能混：霓虹、水彩、赛璐璐光效——平涂抖线遇光效就破。

## 8 自检清单
- [ ] 每世界 3–5 色、相邻拉开、线色眼白不变、辉光专属装置
- [ ] 会抖粗线 + 平涂色块、无渐变
- [ ] 待机小表演（眼皮/瞳孔/汗珠/呼吸）、动作前有预备
- [ ] 落地压扁 22%、飞出拉长、角色 12fps 镜头 24fps
- [ ] 字幕圆润重磅白字黑描边 + 说话人色胶囊、主体占 2/3
- [ ] 转场用 portal-spin/cut，无交叉淡化
