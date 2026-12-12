# 纸雕灯影（paper-lantern）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一个从背后打光的纸雕灯箱：多层卡纸平行叠在浅盒里，暖光透过纸和镂空窗，每层都在后层投柔影。
对照 posters/paper-lantern.webp，像不像看这 5 条：
1. 画面只由平行屏幕的纸层组成，6 到 9 层；层梯从后亮到前暗，前层绝不发白。
2. 满幅取景时纸景铺满四边；盒框取景时盒边整条在画内或整条在画外，不许只露一半。
3. 每层是纯色平涂加纤维颗粒，顶边暖亮、底边暗；每层在后层投柔影，影子永不关闭。
4. 发光窗是镂空加 0 到 1 的点亮和泛光；一摞纸只有一个色温，强调色最多一个。
5. 纸只做平移、绕枢轴旋转、单向长出、点亮；30fps 一拍一，相机有 0.6mm 微漂，没有 squash 和 morph。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'paper-lantern',
  palette: ['#011237', '#284588', '#3B59A5', '#0A1330', '#FFB862', '#F2E6C8'],
  type: ['SimSun', 'Georgia', 'Microsoft YaHei'],
  subtitle: 'bottom dark band, 38px CN + 26px EN, 距底 64px, 不压亮窗',
  moves: ['layer-push', 'window-glow', 'pivot-swing', 'depth-focus', 'lamp-out'],
  signature: 'window-glow',
  transitions: ['cut', 'dissolve', 'lamp-out'],
};
```

- layer-push：纸层沿一个轴平移，近层快、远层慢，层间始终留缝。
- window-glow：光源到各层透光错峰 0.4s，窗由 0 到 1 点亮并泛暖光。
- pivot-swing：关节纸片绕枢轴只做旋转，不弯折、不拉伸。
- depth-focus：层间变焦把注意力从一层移到另一层，远近读成注意力的移动。
- lamp-out：灯灭时除房间底噪外声音和画面一起消失，随灯回来。

## 2 实现路线
路线：2.5D 盒子。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 背光：`kit.glowDot(ctx,960*U,260*U,40*U,'#FFB862',{blur:60})` 高斯衰减加纸浆斑驳
- 远层：`kit.softShadow(ctx,c=>kit.polyPath(c,pts),{dy:8,blur:18})` 后填一档纸色
- 中层：`kit.polyPath(ctx,pts)` 纯色平涂，顶边暖亮底边暗
- 前层：`kit.grain(ctx,0,0,W,H,{amount:0.08,seed:6})` 纤维颗粒压在纸上
- 字幕：`kit.subtitle(ctx,['夜车过雪谷',{text:'LAMP BOX',size:26}],{...})`
关键算法：
1. 层梯从远到近逐级变暗，透射率从 0.9 递减到 0.05；前层发白就立刻压回去。
2. 每层只在自己的 alpha 内加纤维、`source-atop` 顶亮边和底暗边，两道边偏几个像素。
3. 背光公式用 `albedo × lightCol × trans × lit × falloff`，闪烁乘 `1 + 0.06·sin(7.3t)·sin(3.1t)`。
4. 窗是第二层遮罩：白等于透光，逐窗 `seg(t,a,b)` 点亮；投影始终跟随层一起画。
5. 相机只慢推、慢拉、层间变焦和横移，加 0.6mm 微漂；不甩镜、不做数字变焦。

## 3 硬常量
- 配色：夜天 #011237 · 远层 #284588 · 中层 #3B59A5 · 前层 #0A1330 · 暖窗 #FFB862 · 纸白 #F2E6C8。
- 线宽：盒腔 0.56 乘 0.33 米、深 0.16 米；层 z 从 -0.14 到 0；纸边 6px；影子模糊 18px。
- 帧率与抽帧：30fps 一拍一，永不步进；相机微漂 0.6mm；点亮错峰 0.4s；层运动是 t 的纯函数。
- 字幕：盒框取景距底 74px；满幅取景距底 64px；中文 38px、拉丁 42px；不换行，不压人物、亮窗和灯。
- 构图：满幅取景时纸层铺满四边；盒框取景时盒边全进或全出；纸层数 6 到 9，前层占画面下 25% 到 35%。
- 停留：每条字幕不低于 max(1.8s, 台词加 0.6s)；超过 21 个中文字拆成两条。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：灯箱深度 -> 多层平移加 `kit.softShadow`；背光透纸 -> `kit.glowFill` 加低透明度暖色；镂空窗 -> 亮色矩形加泛光。
- 最低可接受：深蓝层梯 + 后亮前暗 + 柔影 + 一盏暖窗 + 底部暗带字幕。

## 5 禁用项
- 不是扁平剪纸动画：没有背光、层深和投影就是错。
- 不许前层发白、不许一摞里两个色温、不许第二个强调色。
- 纸面字不许在字幕里重复一次；字幕不许压人物、亮窗或灯。
- 不许甩镜和数字变焦；不许 squash、morph、弯折纸和步进帧。
- 盒框外拍时纸不许大于腔体；幕布两片前缘必须精确对上。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——夜车穿过雪谷，车窗逐扇亮起
```js
function shotNightTrain(t) {
  const C={sky:'#011237',far:'#284588',mid:'#3B59A5',front:'#0A1330',lamp:'#FFB862',paper:'#F2E6C8'};
  ctx.fillStyle=C.sky;ctx.fillRect(0,0,W,H);
  ctx.save();ctx.translate(Math.sin(t*7.3)*Math.sin(t*3.1)*0.6*U,0);
  const hill=(pts,col)=>{kit.softShadow(ctx,c=>kit.polyPath(c,pts),{dy:8*U,blur:18*U,color:'#000000',alpha:0.35});ctx.fillStyle=col;kit.polyPath(ctx,pts);ctx.fill();};
  hill([[0,660*U],[420*U,380*U],[860*U,640*U],[W,420*U],[W,H],[0,H]],C.far);
  hill([[0,780*U],[520*U,520*U],[1040*U,760*U],[W,540*U],[W,H],[0,H]],C.mid);
  hill([[0,900*U],[600*U,740*U],[1180*U,880*U],[W,720*U],[W,H],[0,H]],C.front);
  for(let i=0;i<6;i++){const on=seg(t,0.8+i*0.18,1.1+i*0.18);if(on>0){const x=(260+i*190)*U;kit.glowFill(ctx,c=>kit.rectPath(c,x,600*U,86*U,64*U),C.lamp,{blur:22*U});ctx.globalAlpha=on;ctx.fillStyle=C.lamp;kit.rectPath(ctx,x,600*U,86*U,64*U);ctx.fill();ctx.globalAlpha=1;}}
  ctx.restore();
  ctx.save();ctx.globalAlpha=0.08;ctx.drawImage(kit.memo('lanpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:6,blotch:0.05,grain:0.02})),0,0);ctx.restore();
  kit.subtitle(ctx,['夜车过雪谷',{text:'LAMP BOX',size:26}],{x:660*U,y:H-95*U,w:700*U,size:38,bg:'rgba(1,18,55,0.75)',color:C.paper});
}
```
### 例 2：招牌镜头——两扇窗，一个光源
```js
function shotWindowGlow(t) {
  const C={sky:'#011237',far:'#284588',front:'#0A1330',lamp:'#FFB862',paper:'#F2E6C8'};
  ctx.fillStyle=C.sky;ctx.fillRect(0,0,W,H);
  const layer=(pts,col)=>{kit.softShadow(ctx,c=>kit.polyPath(c,pts),{dy:10*U,blur:22*U,color:'#000000',alpha:0.4});ctx.fillStyle=col;kit.polyPath(ctx,pts);ctx.fill();};
  ctx.save();ctx.translate(Math.sin(t*7.3)*Math.sin(t*3.1)*0.6*U,0);
  layer([[0,520*U],[380*U,300*U],[820*U,520*U],[W,340*U],[W,H],[0,H]],C.far);
  layer([[0,820*U],[540*U,640*U],[1100*U,800*U],[W,620*U],[W,H],[0,H]],C.front);
  const on=seg(t,0.4,1.6);
  kit.glowDot(ctx,960*U,240*U,40*U,C.lamp,{blur:60*U,core:C.paper});
  for(let i=0;i<2;i++){const x=(480+i*620)*U,y=420*U;kit.glowFill(ctx,c=>kit.rectPath(c,x,y,130*U,150*U),C.lamp,{blur:26*U});ctx.globalAlpha=on;ctx.fillStyle=C.lamp;kit.rectPath(ctx,x,y,130*U,150*U);ctx.fill();ctx.globalAlpha=1;}
  ctx.restore();
  kit.subtitle(ctx,['两扇窗',{text:'ONE LIGHT',size:26}],{x:660*U,y:H-95*U,w:700*U,size:38,bg:'rgba(1,18,55,0.75)',color:C.paper});
}
```

## 7 融合接口
- 可借出：暖窗 #FFB862、纸白 #F2E6C8、SimSun、动作 window-glow、转场 lamp-out。
- 相容：红色窗花剪纸、纸片立体书、中国水墨；对方出剪口或实体书，本风格出背光层深。
- 融合做法：相邻镜用 cut 或 lamp-out；共享一个纸色，对方的纸层按本风格层梯重新排明度。
- 不能混：皮影背屏与杆、3D 微缩球、霓虹色、甩镜；平面纸一旦变形就失去灯箱感。

## 8 自检清单
- [ ] 纸层 6 到 9，层梯从后亮到前暗，前层没有发白
- [ ] 一摞纸只有一个色温，强调色最多一个，暖窗有真实泛光
- [ ] 每层都有纤维颗粒、顶亮边、底暗边和永不关闭的柔影
- [ ] 纸只平移、枢轴旋转、单向长出或点亮，没有弯折和 squash
- [ ] 30fps 一拍一、相机 0.6mm 微漂，没有甩镜和数字变焦
- [ ] 盒边全进或全出；字幕距底 64 或 74px，不压亮窗
- [ ] 每个调色键逐帧回落到默认值，不跨镜残留
- [ ] 灯灭时声音和画面一起收掉，转场没有溶解
