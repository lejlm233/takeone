# 玻璃质感产品（glass-product）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一个虚构主角物体在无限黑暗影棚里：条灯把它描成细白轮廓带彩虹边，光在玻璃内部走，所有剪辑与扫光都落在节拍上。
对照 posters/glass-product.webp，像不像看这 5 条：
1. 无限黑暗影棚 #0A0D12（不低于 #101010），条灯把物体描成细白轮廓 + 彩虹色散边；世界中性（黑灰白 + 金属自身色）。
2. 只有一个强调色族专供光（冰蓝→柔紫 / 琥珀→玫瑰 / 绿→青，选一组随时间漂移），别处绝不用。
3. 光在玻璃内部走：由多层半透明描边 + 高光条 + 内部折射色块表现，物体可见背面轮廓。
4. 全片 24fps 一拍一；轨道 ease-in-out、零件浮停 ease-out、回弹 ease-in；剪辑与扫光落节拍。
5. 物体占画面 1/2 以上、居中；标题 weight 200、100~140px 极宽字距居中上 1/3；字幕 Light 36~44px 近白；引导小标 18~20px 全大写宽字距。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'glass-product',
  palette: ['#0A0D12', '#F2F5F7', '#8FC7D9', '#B49BE0', '#6E747C'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'light-weight caption, 40px, near-white, centered lower third',
  moves: ['rim-light', 'inner-caustic', 'rainbow-edge', 'orbit-track', 'float-hold', 'beat-sweep'],
  signature: 'rim-light',
  transitions: ['cut', 'beat-sweep', 'rim-light'],
};
```

- rim-light：条灯把物体描成细白轮廓（招牌动作）。
- inner-caustic：光在玻璃内部走、折射色块漂移。
- rainbow-edge：轮廓带彩虹色散边（邻近两色相）。
- orbit-track：相机绕物体轨道运行，ease-in-out。
- float-hold：零件浮停 ease-out、轻微回弹 ease-in。
- beat-sweep：扫光落在节拍上做转场。

## 2 实现路线
路线：实拍替身（玻璃产品棚拍）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 影棚：`ctx.fillStyle='#0A0D12';ctx.fillRect(0,0,W,H)` 无限黑
- 玻璃体：`kit.polyPath(ctx,pts)` 半透明填充 + 可见背轮廓
- 轮廓：`kit.glowStroke(ctx,c=>kit.polyPath(c,pts),{color:'#F2F5F7',width:3,blur:12})`
- 彩虹边：`kit.glowStroke(...,{color:'#8FC7D9',width:6,blur:18})` 偏移一档色散
- 内部光：`kit.glowFill(ctx,pathFn,color,{blur:18})` 强调色族
关键算法：
1. 轮廓双层 glowStroke：细白 core + 偏一档色散边，模拟条灯描边。
2. 内部光强调色族随时间漂移 `lerp(colorA,colorB,seg(t,...))`，只给光。
3. 玻璃体半透明 `globalAlpha=0.25` + 可见背轮廓线。
4. 相机轨道 ease-in-out，零件浮停 ease-out、回弹 ease-in。
5. 剪辑/扫光落节拍，24fps 一拍一。

## 3 硬常量
- 配色：影棚 #0A0D12 · 轮廓白 #F2F5F7 · 冰蓝 #8FC7D9 · 柔紫 #B49BE0 · 金属灰 #6E747C（强调色族示例，整组可换）。
- 线宽：轮廓 core 3px + blur 12px · 色散边 6px + blur 18px · 标题 120px。
- 帧率与抽帧：24fps 一拍一；轨道 ease-in-out、浮停 ease-out、回弹 ease-in；扫光落拍。
- 字幕：标题 weight 200、100~140px 极宽字距居中上 1/3；字幕 Light 36~44px 近白；小标 18~20px 大写宽字距。
- 构图：物体占画面 ≥ 1/2、居中；标题上 1/3；字幕下 1/3；轮廓不出画框；底 90px 留小标。

## 4 素材与降级
- 需要：无，纯代码（真实产品模型可由用户 import_media 导入）。
- 替身：玻璃产品 → 半透明多边形 + 双层描边；内部走光 → glowFill 强调色；彩虹边 → 偏移 glowStroke；无限影棚 → 近黑背景。
- 最低可接受：近黑影棚 + 半透明玻璃体 + 细白轮廓 + 彩虹色散边 + 内部单色族光。

## 5 禁用项
- 不许强调色用于物体本身（只给光）。
- 不许背景亮于 #101010，保持无限黑。
- 不许轮廓无彩虹色散边（条灯特征）。
- 不许物体不透明（玻璃要半透可见背轮廓）。
- 不许缓动错（轨道 in-out、浮停 out、回弹 in）。
- 转场用节拍扫光/轮廓亮起，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——条灯描出玻璃瓶轮廓
```js
function shotRim(t){
  const C={bg:'#0A0D12',white:'#F2F5F7',ice:'#8FC7D9',violet:'#B49BE0'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const bottle=[[820*U,300*U],[1100*U,300*U],[1140*U,420*U],[1140*U,820*U],[780*U,820*U],[780*U,420*U]];
  ctx.globalAlpha=0.22;ctx.fillStyle=C.ice;kit.polyPath(ctx,bottle);ctx.fill();ctx.globalAlpha=1;
  kit.glowStroke(ctx,c=>kit.polyPath(c,bottle),{color:C.ice,width:6*U,blur:18*U,passes:2});
  kit.glowStroke(ctx,c=>kit.polyPath(c,bottle.map(p=>[p[0]+3*U,p[1]])),{color:C.white,width:3*U,blur:12*U,core:'#FFFFFF',coreWidth:2*U,passes:2});
  const hue=lerp(0,1,seg(t,0.2,0.9));
  ctx.globalAlpha=0.4;kit.glowFill(ctx,c=>kit.polyPath(c,[[860*U,500*U],[1060*U,500*U],[1060*U,780*U],[860*U,780*U]]),hue<0.5?C.ice:C.violet,{blur:18*U});ctx.globalAlpha=1;
  kit.textReveal(ctx,'GLASS',540*U,160*U,seg(t,0.4,0.9),{size:120,color:C.white,family:kit.FONT.sans});
  kit.subtitle(ctx,['光在内部走',{text:'LIGHT INSIDE',size:26}],{x:620*U,y:H-150*U,w:700*U,size:40,bg:null,color:C.white});
}
```
### 例 2：招牌镜头——轨道环绕与浮停回弹
```js
function shotOrbit(t){
  const C={bg:'#0A0D12',white:'#F2F5F7',ice:'#8FC7D9'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const orbit=ease.inOutCubic(seg(t,0,1))*0.4-0.2;
  const float=(1-ease.outCubic(seg(t,0.3,0.7)))*0+seg(t,0.3,0.7);
  ctx.save();ctx.translate(960*U,540*U);ctx.rotate(orbit);ctx.scale(0.9+0.1*float,0.9+0.1*float);
  const pts=[[-160*U,-260*U],[160*U,-260*U],[200*U,-120*U],[200*U,280*U],[-200*U,280*U],[-200*U,-120*U]];
  kit.glowStroke(ctx,c=>kit.polyPath(c,pts),{color:C.ice,width:6*U,blur:18*U,passes:2});
  kit.glowStroke(ctx,c=>kit.polyPath(c,pts),{color:C.white,width:3*U,blur:12*U,core:'#FFFFFF',coreWidth:2*U,passes:1});
  ctx.restore();
  kit.subtitle(ctx,['轨道环绕',{text:'ORBIT',size:26}],{x:620*U,y:H-150*U,w:700*U,size:40,bg:null,color:C.white});
}
```

## 7 融合接口
- 可借出：冰蓝 #8FC7D9、无衬线 Arial、招牌动作 rim-light、转场 beat-sweep。
- 相容：科幻全息（发光仪表）、萤火点彩（柔光点）、雷达扫描（锋面辉光）。
- 融合做法：对方 palette 带 #0A0D12；相邻镜 transitions 用 beat-sweep 或 cut；产品镜与对方光效镜交替。
- 不能混：水彩、彩铅、波普网点——玻璃棚拍一遇软质感就假。

## 8 自检清单
- [ ] 无限近黑影棚，世界中性，强调色族只给光
- [ ] 细白轮廓 + 彩虹色散边，玻璃半透可见背轮廓
- [ ] 光在内部走、强调色族随时间漂移
- [ ] 24fps 一拍一，轨道 in-out/浮停 out/回弹 in
- [ ] 物体占 1/2 以上居中，标题 weight 200 极宽字距
- [ ] 剪辑扫光落节拍，无交叉淡化
