# 50s 扁平卡通（midcentury-toon）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
每一块填色都是独立"赛璐珞"，比墨线偏移几像素并在一拍二上抖动；讲解人身体定住、只有手在动，用 50 年代教室片的口吻教会观众做一件事。
对照 posters/midcentury-toon.webp，像不像看这 5 条：
1. 暖纸底 + 暖近黑墨 + 柔和原子时代互补色；不许纯色或霓虹。一场戏一种底色，墙浅调、地深调。
2. 每块填色是独立赛璐珞：比墨线偏移几像素、一拍二抖 1~2px，色块与墨线对不齐是特征（不是失误）。
3. 讲解人身体定住、只有手在动；口吻是 50 年代教室片，一步步教做事。
4. 姿态/手型/赛璐珞抖动 12fps 一拍二；相机/虹膜擦除/箭头/平面路线/光线 24fps 一拍一。
5. 主体讲解图占画面 2/3 以上居中；重板衬线墨色标题压偏移色板、字重大；字幕简洁无衬线；底留 90px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'midcentury-toon',
  palette: ['#F2E4C4', '#2B241C', '#D9663F', '#7A9B86', '#C9A24A'],
  type: ['Arial Black', 'Georgia', 'Microsoft YaHei'],
  subtitle: 'simple sans caption, 36px, ink on warm paper, no neon',
  moves: ['cel-offset', 'cel-boil', 'hand-only', 'iris-wipe', 'flat-arrow', 'lecture-step'],
  signature: 'cel-offset',
  transitions: ['cut', 'iris-wipe', 'cel-offset'],
};
```

- cel-offset：填色块比墨线偏移几像素、故意对不齐（招牌动作之一）。
- cel-boil：赛璐珞一拍二抖 1~2px。
- hand-only：讲解人身体定住、只有手在动（招牌动作）。
- iris-wipe：虹膜圆形擦除做转场。
- flat-arrow：平面箭头指示步骤。
- lecture-step：一步步教做事、按教室片节奏。

## 2 实现路线
路线：扁平角色（50s 卡通）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.fillStyle='#F2E4C4';ctx.fillRect(0,0,W,H)` 暖纸一场一底色
- 墨线：`kit.pencilLine(ctx,pts,{color:'#2B241C',width:3})` 暖近黑
- 偏移色块：`ctx.translate(4*U,4*U);kit.polyPath(ctx,pts);ctx.fill()` 比墨线偏移
- 手：`kit.limb(ctx,ax,ay,bx,by,{color:'#2B241C',width:8})` 只有手动
- 标题：`kit.textReveal(ctx,'HOW TO',x,y,k,{size:90,color:'#2B241C',family:kit.FONT.display})`
关键算法：
1. 偏移色块：fill 前 translate(±4px)，墨线不偏移，露出错位边。
2. 一拍二抖：`stepped(t,12)%2` 决定偏移 ±2px，确定性。
3. 讲解人身体定点不动，手用 limb 摆动（只有手动）。
4. 虹膜擦除 `clip arc(r*seg)` 做转场，24fps。
5. 柔和互补色、无纯色霓虹；墙浅地深同场。

## 3 硬常量
- 配色：暖纸 #F2E4C4 · 暖墨 #2B241C · 珊瑚 #D9663F · 绿松石 #7A9B86 · 芥末 #C9A24A（三组互补色示例可换同族）。
- 线宽：墨线 3px · 赛璐珞偏移 4px · 手 limb 8px · 标题 90px。
- 帧率与抽帧：姿态/手/赛璐珞 12fps 一拍二；相机/虹膜/箭头/光线 24fps 一拍一。
- 字幕：简洁无衬线 36px，墨色压暖纸；Alfa Slab 式重标题压偏移色板。
- 构图：主体占画面 ≥ 2/3 居中；偏移错位可见；标题压上 1/3；底 90px 字幕。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：赛璐珞 → 偏移 fill 多边形；抖动 → stepped 偏移；讲解人 → 定点身体 + limb 手动；虹膜 → clip arc。
- 最低可接受：暖纸 + 暖墨线 + 偏移抖动的色块 + 定点身体只手动 + 简洁字幕。

## 5 禁用项
- 不许色块与墨线对齐（偏移是特征）。
- 不许纯色/霓虹（柔和互补色）。
- 不许讲解人全身动（身体定住只手动）。
- 不许赛璐珞 24fps（12fps 一拍二抖）。
- 不许相机/箭头抽帧（24fps）。
- 转场用虹膜/偏移，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——偏移赛璐珞与定点讲解人
```js
function shotCel(t){
  const C={paper:'#F2E4C4',ink:'#2B241C',coral:'#D9663F',teal:'#7A9B86'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const f=stepped(t,12)%2,off=(f?4:-4)*U;
  const body=[[620*U,880*U],[620*U,440*U],[980*U,440*U],[980*U,880*U]];
  ctx.save();ctx.translate(off,off);ctx.fillStyle=C.coral;kit.polyPath(ctx,body);ctx.fill();ctx.restore();
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;kit.polyPath(ctx,body);ctx.stroke();
  ctx.fillStyle=C.teal;kit.circlePath(ctx,800*U,380*U,90*U);ctx.fill();
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;kit.circlePath(ctx,800*U,380*U,90*U);ctx.stroke();
  kit.limb(ctx,980*U,540*U,lerp(1080,1320,seg(t,0.2,0.8))*U,480*U,{color:C.ink,width:8*U,bend:0.2});
  kit.textReveal(ctx,'HOW TO',120*U,160*U,seg(t,0.1,0.5),{size:90,color:C.ink,family:kit.FONT.display});
  kit.subtitle(ctx,['教你做',{text:'STEP BY STEP',size:24}],{x:120*U,y:H-90*U,w:800*U,size:36,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——虹膜擦除与平面箭头
```js
function shotIris(t){
  const C={paper:'#F2E4C4',ink:'#2B241C',mustard:'#C9A24A'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const ir=seg(t,0.2,0.8)*1000*U;
  ctx.save();ctx.beginPath();ctx.arc(960*U,540*U,ir,0,TAU);ctx.clip();
  ctx.fillStyle=C.mustard;kit.rectPath(ctx,0,0,W,H);ctx.fill();
  kit.arrow(ctx,400*U,540*U,1500*U,540*U,{color:C.ink,width:6*U,head:24*U});
  ctx.restore();
  ctx.strokeStyle=C.ink;ctx.lineWidth=4*U;ctx.beginPath();ctx.arc(960*U,540*U,ir,0,TAU);ctx.stroke();
  kit.subtitle(ctx,['下一步',{text:'NEXT',size:24}],{x:120*U,y:H-90*U,w:800*U,size:36,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：珊瑚 #D9663F、展示字体 Arial Black、招牌动作 cel-offset、转场 iris-wipe。
- 相容：80s 赛璐璐（扁平角色）、橡皮管卡通（定格）、说明书绘图（教做事）。
- 融合做法：对方 palette 带 #2B241C 暖墨；相邻镜 transitions 用 iris-wipe 或 cut；卡通镜与对方角色镜交替。
- 不能混：霓虹、水彩、油画厚涂——偏移赛璐珞一遇光效就破。

## 8 自检清单
- [ ] 填色块比墨线偏移几像素、一拍二抖 1~2px
- [ ] 柔和原子时代互补色，无纯色霓虹
- [ ] 讲解人身体定住、只有手在动
- [ ] 姿态/手/赛璐珞 12fps，相机/箭头/虹膜 24fps
- [ ] 暖墨线 + 重标题压偏移色板
- [ ] 主体占 2/3 以上，字幕简洁压暖纸
