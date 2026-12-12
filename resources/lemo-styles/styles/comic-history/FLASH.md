# 纸偶历史漫画（comic-history）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
国家是铜铆钉连接的纸偶，站在印刷地图上；每块土地的易手都是一次剪纸动作——剪、贴、撕、压、揭角——整部片是一张桌上的漫画页。
对照 posters/comic-history.webp，像不像看这 5 条：
1. 纸 #F1E8D2、墨 #2B2219、A 方 #6E93D6、B 方 #5D6672、海 #A6CCD3、强调红 #C8463A、黄铜 #D9B158、桌面 #7B6A57。
2. 国家是纸偶：平涂纸片 + 铜铆钉圆点连接四肢，站在印刷地图上；每块土地是独立纸片。
3. 易手必须是剪纸动作：剪（切边）、贴（落位）、撕（锯齿边）、压、揭角，一步一动作，不平滑移动。
4. 纸偶 12fps 一拍二，相机与影子 24fps 逐帧；地名小型大写衬线拉开字距、纯墨无描边，年份数字用等高数字。
5. 主体纸偶/地图占画面 2/3 以上、桌面俯视铺满；喊叫用一行大字 + 强调红，屏上中文 ≥ 34px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'comic-history',
  palette: ['#F1E8D2', '#2B2219', '#6E93D6', '#C8463A', '#D9B158'],
  type: ['Georgia', 'Times New Roman', 'Microsoft YaHei'],
  subtitle: 'comic shout caption, 44px, ink + verdict red, one line',
  moves: ['paper-cut', 'paper-paste', 'paper-tear', 'rivet-joint', 'corner-lift', 'map-reveal'],
  signature: 'paper-cut',
  transitions: ['cut', 'corner-lift', 'paper-tear'],
};
```

- paper-cut：剪纸落位，切边干脆、瞬间到位（招牌动作）。
- paper-paste：纸片贴上地图，压平、带真实纸影。
- paper-tear：撕出锯齿边，露出下层纸。
- rivet-joint：铜铆钉圆点连接纸偶四肢，关节绕铆钉转。
- corner-lift：揭起纸角露出下面，做转场。
- map-reveal：印刷地图逐块显现，国界是印上去的线。

## 2 实现路线
路线：纸片剪纸（漫画页）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 桌面：`ctx.fillStyle='#7B6A57';ctx.fillRect(0,0,W,H)` 木桌俯视
- 地图：`kit.rectPath(ctx,x,y,w,h)` 印刷地图纸 + 国界线
- 纸偶：`kit.polyPath(ctx,pts)` 平涂纸片人形 + 铜铆钉 `kit.circlePath`
- 撕边：`kit.cutEdge(pts,{amp:10,seed:5})` 锯齿边
- 纸影：`kit.flatShadow(ctx,pathFn,{dx:6,dy:8,alpha:0.22})` 真实纸厚投影
关键算法：
1. 剪纸落位 `k=snap(seg(t,a,b))`，纸片从画外瞬间到位 + 轻微压平。
2. 撕边用 cutEdge 生成锯齿多边形，露下层纸色。
3. 铆钉用 `kit.circlePath` 小铜圆 + 高光，四肢绕铆钉 `rotate`。
4. 纸偶 12fps stepped，相机/影子 24fps 连续。
5. 地名衬线小型大写、拉开字距、纯墨；喊叫大字段落红。

## 3 硬常量
- 配色：纸 #F1E8D2 · 墨 #2B2219 · A 方蓝 #6E93D6 · 强调红 #C8463A · 黄铜 #D9B158（取自海报）。
- 线宽：纸偶墨边 3px · 铆钉半径 10px · 撕齿振幅 10px · 纸影偏移 6px。
- 帧率与抽帧：纸偶/动作 12fps 一拍二；相机与影子 24fps 逐帧连续。
- 字幕：喊叫一行大字段落红、44px，地名小型大写衬线纯墨，屏上中文 ≥ 34px。
- 构图：纸偶/地图占画面 ≥ 2/3；桌面俯视铺满；地图居中，纸偶压在地图上；喊叫字压上 1/3。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：真实纸偶 → 平涂多边形 + 铜铆钉圆 + 纸影；印刷地图 → 色块 + 国界墨线；撕纸 → cutEdge 锯齿。
- 最低可接受：木桌 + 印刷地图 + 铜铆钉纸偶 + 剪纸易手动作 + 衬线地名。

## 5 禁用项
- 不许纸偶平滑滑动，必须剪/贴/撕/揭的瞬间动作。
- 不许无铜铆钉，关节连接是识别特征。
- 不许地名用无衬线或加发光描边，必须小型大写衬线纯墨。
- 不许年份用旧式数字（1975 读成 I975），必须等高数字。
- 不许相机也抽帧，24fps 连续。
- 转场用揭角/撕纸，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——剪纸纸偶贴上地图
```js
function shotPaste(t){
  const C={desk:'#7B6A57',paper:'#F1E8D2',ink:'#2B2219',blue:'#6E93D6',brass:'#D9B158'};
  ctx.fillStyle=C.desk;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.paper;kit.rectPath(ctx,120*U,120*U,1680*U,840*U);ctx.fill();
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;kit.rectPath(ctx,120*U,120*U,1680*U,840*U);ctx.stroke();
  const k=snap(seg(t,0.2,0.7));
  const body=[[700*U,340*U],[900*U,340*U],[940*U,720*U],[660*U,720*U]];
  kit.flatShadow(ctx,c=>kit.polyPath(c,body),{dx:6*U,dy:8*U,alpha:0.22});
  ctx.fillStyle=C.blue;kit.polyPath(ctx,body);ctx.fill();
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;kit.polyPath(ctx,body);ctx.stroke();
  ctx.fillStyle=C.brass;kit.circlePath(ctx,760*U,420*U,10*U*k);ctx.fill();
  kit.circlePath(ctx,840*U,420*U,10*U*k);ctx.fill();
  kit.textReveal(ctx,'1914',200*U,180*U,seg(t,0.6,1.0),{size:52,color:C.ink,family:kit.FONT.serif});
  kit.subtitle(ctx,['纸偶登场',{text:'THE PAPER ARMY',size:24}],{x:610*U,y:H-100*U,w:700*U,size:44,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——撕纸易手露下层
```js
function shotTear(t){
  const C={paper:'#F1E8D2',ink:'#2B2219',blue:'#6E93D6',gray:'#5D6672'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const torn=kit.cutEdge([[240*U,240*U],[1680*U,240*U],[1680*U,860*U],[240*U,860*U]],{amp:12,seed:5});
  ctx.fillStyle=C.gray;kit.polyPath(ctx,torn);ctx.fill();
  const k=seg(t,0.3,0.9);
  ctx.save();ctx.beginPath();ctx.rect(240*U,240*U,1440*U*k,620*U);ctx.clip();
  ctx.fillStyle=C.blue;kit.polyPath(ctx,torn);ctx.fill();ctx.restore();
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;kit.polyPath(ctx,torn);ctx.stroke();
  kit.subtitle(ctx,['土地易手',{text:'TERRITORY CHANGES HANDS',size:24}],{x:400*U,y:150*U,w:1120*U,size:44,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：强调红 #C8463A、衬线字体 Georgia、招牌动作 paper-cut、转场 corner-lift。
- 相容：说明书绘图（线稿符号）、剪影 rhythm（剪纸剪影）、印刷长镜头（纸墨红）。
- 融合做法：对方 palette 带 #2B2219 墨色；相邻镜 transitions 用 corner-lift 或 cut；纸偶镜与对方线稿镜交替。
- 不能混：赛璐璐、霓虹、写实摄影——铜铆钉纸偶一遇特效就破。

## 8 自检清单
- [ ] 纸偶是平涂纸片 + 铜铆钉关节，站在印刷地图上
- [ ] 易手是剪/贴/撕/压/揭角动作，不平滑滑动
- [ ] 纸偶 12fps、相机影子 24fps 连续
- [ ] 地名小型大写衬线纯墨，年份等高数字
- [ ] 撕纸锯齿边露下层，纸偶有真实纸影
- [ ] 主体占 2/3 以上，喊叫字段落红 ≥ 34px
