# 平板手绘讲解（ipad-sketch）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一整块米色画布像有人正边画边讲：砂砾铅笔线先落，平色块后上且错位偏出线外，画布在想法之间被双指捏移转。
对照 posters/ipad-sketch.webp，像不像看这 5 条：
1. 画框是米色画布（#F3EADB）的一部分，页外没有设备边框、App 工具栏或人的手；整页至少完整看过一次。
2. 先线后色：物体先用石墨铅笔画（内部留白），色块是另一遍、multiply 垫在线下、相对线右下错位 5~12px、边缘毛糙填不满。
3. 铅笔线有颗粒阈值感：压感两端收分、边缘破碎砂砾；画完的笔迹静止不沸腾，颗粒锚在画布上不爬屏。
4. 画面里唯一的真实物是一支干净触控笔，骑在正画的笔迹上，笔画之间抬起停在空白处。
5. 系统色固定：淡石墨辅助线、珊瑚（#DC6A4C）讲解标记与唯一数字、芥黄（#F1C04F）标题词下的高亮块。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'ipad-sketch',
  palette: ['#F3EADB', '#43362E', '#A8998A', '#DC6A4C', '#F1C04F'],
  type: ['Segoe Print', 'KaiTi', 'Microsoft YaHei'],
  subtitle: 'bottom, 40px CN over 40px EN, 奶油圆角条压偏移深色块, 左对齐擦入',
  moves: ['pencil-sketch', 'color-under', 'two-finger', 'stylus-hop', 'flood-next', 'helper-line'],
  signature: 'color-under',
  transitions: ['cut', 'match-cut', 'flood'],
};
```

- pencil-sketch：铅笔线沿样条盖章，压感收分、边缘砂砾，内部留白（招牌底层动作）。
- color-under：平色块相对线右下错位、毛边、multiply 垫在铅笔下面，一半留白。
- two-finger：画布被捏合/平移/转几度，快起带惯性缓停，画完的线跟着画布走不动。
- stylus-hop：触控笔骑在正画的笔迹上，笔画之间沿弧抬起、停在空白处。
- flood-next：推近一个色块填满画面，扫一道新色过去再缩成下一个物体。
- helper-line：淡辅助线（约 55% 不透明）先画且快，留作「还在画」的证据。

## 2 实现路线
路线：绘画笔触（平板）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 画布：`ctx.drawImage(kit.memo('ipadbg'+W+H,()=>kit.paper(W,H,{tone:'#F3EADB',seed:3,grain:0.05})),0,0)`
- 色块：`ctx.globalCompositeOperation='multiply'; kit.markerFill(ctx,c=>kit.roundRectPath(c,x,y,w,h,12*U),color,0.7)`
- 铅笔：`kit.pencilLine(ctx,pts,{color:C.graphite,width:5,progress:k,seed:i})`
- 强调：`kit.strokeHand(ctx,pts,{color:C.coral,width:6,progress:k,amp:1.4,seed:7})`
- 字幕：`kit.subtitle(ctx,[…],{x,y,w,bg:'#F6EFE2',color:C.graphite})`
关键算法：
1. 图层顺序写死：纸 → 色块 → 淡辅助线 → 石墨 → 珊瑚强调。
2. 色块相对轮廓右下偏 5~12px、边缘加 `kit.cutEdge` 毛糙，multiply 叠在铅笔下。
3. 颗粒与纹理用 `kit.paper` 按固定种子烘焙一次，随 `ctx.scale` 一起缩放，绝不在屏幕空间生成。
4. 手写字用 `kit.FONT.hand` 的 `kit.textReveal` 逐字写出，不做淡入。
5. 每帧留一处「还在画」证据：半块色、淡辅助线或一个只有线的物体。

## 3 硬常量
- 配色：画布 #F3EADB · 石墨 #43362E · 淡 #A8998A · 珊瑚 #DC6A4C · 芥黄 #F1C04F（取自海报）。
- 线宽：铅笔 4~6px（压感收分）、色块偏移 5~12px、珊瑚标记 6px；色块 multiply 不透明度约 0.7。
- 帧率与抽帧：24fps 一拍一；长线 0.3~1.4s、小笔 0.03~0.1s、色块 0.05~0.4s；无沸腾无纸抖。
- 字幕：底部画布外小纸片，奶油圆角条压右下偏移深色块，中文 40px 上、英文 40px 下、左对齐擦入；底边留 160px。
- 构图：关键时主体 ≥ 画高 1/3；标题约 100px，其下一词垫芥黄块 + 珊瑚下划线；字幕区留空。
- 停留：主体画完静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：铅笔颗粒 → `kit.pencilLine` + `kit.paper` 阈值；错位色块 → `kit.markerFill` + `kit.cutEdge`；双指手势 → `ctx.translate/rotate/scale`；触控笔 → 一根短珊瑚线骑在笔迹头。
- 最低可接受：米色画布 + 先线后色错位 + 砂砾铅笔 + 一处珊瑚标记 + 画布外小纸片字幕。

## 5 禁用项
- 不许画设备边框、工具栏、人的手；不许线沸腾或纸抖。
- 不许颜色压在线上（像贴纸）；色必须 multiply 垫在铅笔下且错位毛边。
- 不许完美填充、不许屏幕空间颗粒（移动会爬）。
- 不许触控笔停在主体或笔记上；不许一页塞太多或整页看不清的画。
- 转场只能来自手势/色彩淹流/匹配切；不许淡入、擦除、非匹配硬切。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——先线后色，色块错位垫在下
```js
function shotSketch(t) {
  const C={paper:'#F3EADB',graphite:'#43362E',light:'#A8998A',coral:'#DC6A4C',mustard:'#F1C04F'};
  ctx.drawImage(kit.memo('ipadbg'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,grain:0.05})),0,0);
  const cup=c=>kit.roundRectPath(c,1020*U,420*U,460*U,380*U,40*U);
  ctx.globalCompositeOperation='multiply';
  kit.markerFill(ctx,c=>kit.roundRectPath(c,1032*U,432*U,460*U,380*U,40*U),'#8FB7C8',0.7);
  ctx.globalCompositeOperation='source-over';
  kit.pencilLine(ctx,[[1020,420],[1480,420],[1480,800],[1020,800],[1020,420]].map(p=>p.map(v=>v*U)),{color:C.graphite,width:5*U,progress:snap(seg(t,0.2,1.2)),seed:4});
  ctx.globalAlpha=0.55; kit.pencilLine(ctx,[[980,400],[960,820]].map(p=>p.map(v=>v*U)),{color:C.light,width:3*U,seed:8}); ctx.globalAlpha=1;
  kit.markerFill(ctx,c=>kit.roundRectPath(c,150*U,200*U,300*U,110*U,8*U),C.mustard,0.8);
  kit.textReveal(ctx,'一杯咖啡的能量',160*U,290*U,snap(seg(t,0.6,1.6)),{size:100,color:C.graphite,family:kit.FONT.hand});
  kit.strokeHand(ctx,[[160,340],[760,340]].map(p=>p.map(v=>v*U)),{color:C.coral,width:6*U,progress:snap(seg(t,1.2,1.9)),amp:1.4,seed:7});
  kit.subtitle(ctx,['先落线，再上色',{text:'LINE FIRST, COLOR NEXT',size:30}],{x:150*U,y:H-110*U,w:900*U,size:40,bg:'#F6EFE2',color:C.graphite});
}
```
### 例 2：招牌镜头——珊瑚标记弹出，色块淹流到下一物
```js
function shotFlood(t) {
  const C={paper:'#F3EADB',graphite:'#43362E',coral:'#DC6A4C',mustard:'#F1C04F'};
  ctx.drawImage(kit.memo('ipadbg'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,grain:0.05})),0,0);
  ctx.save(); ctx.translate(960*U,540*U); ctx.rotate(-0.03); ctx.scale(1.2,1.2); ctx.translate(-960*U,-540*U);
  for(let i=0;i<3;i++){
    const x=(240+i*520)*U, k=snap(seg(t,i*0.5,i*0.5+0.8));
    kit.pencilLine(ctx,[[x,520],[x+300,520],[x+300,780],[x,780],[x,520]].map(p=>p.map(v=>v*U)),{color:C.graphite,width:5*U,progress:k,seed:i+1});
    ctx.globalCompositeOperation='multiply';
    kit.markerFill(ctx,c=>kit.rectPath(c,x+10*U,530*U,300*U,250*U),i===1?C.coral:'#8FB7C8',0.7*k);
    ctx.globalCompositeOperation='source-over';
  }
  kit.textReveal(ctx,'挡住困意分子',220*U,250*U,snap(seg(t,1.2,2.0)),{size:88,color:C.graphite,family:kit.FONT.hand});
  kit.markerFill(ctx,c=>kit.roundRectPath(c,210*U,270*U,420*U,100*U,8*U),C.mustard,0.8*snap(seg(t,1.4,2.1)));
  ctx.restore();
  kit.subtitle(ctx,['色流过去，换个物体',{text:'FLOOD INTO THE NEXT',size:30}],{x:150*U,y:H-110*U,w:1000*U,size:40,bg:'#F6EFE2',color:C.graphite});
}
```

## 7 融合接口
- 可借出：画布色 `#F3EADB`、珊瑚 `#DC6A4C`、字体 Segoe Print；动作 color-under；转场 cut / match-cut
- 相容：手绘笔记（sketchnote）、马克笔纸（marker-paper）、白板讲解（whiteboard）——本风格出「错版上色」，对方出干净线稿或解说
- 融合做法：对方 palette 带上 `#F3EADB` 或 `#DC6A4C`；相邻两镜 transitions 都留 cut，换物体用 match-cut
- 不能混：矢量平涂、蓝图、暗底发光——铅笔颗粒与错版一破就不像

## 8 自检清单
- [ ] 每帧是同一页画布的一块，页外无设备/工具栏/手
- [ ] 整页至少完整看过一次
- [ ] 先线后色，色块右下错位 5~12px、毛边、multiply 垫在铅笔下
- [ ] 始终留「还在画」证据（辅助线/半块/只有线）
- [ ] 画完笔迹静止、颗粒锚在画布不爬屏
- [ ] 画面里只有一支触控笔，骑在正画的笔迹上
- [ ] 淡石墨/珊瑚/芥黄职责正确，状态变化靠换色块
- [ ] 字幕在画布外小纸片，中文上英文下，底边留 160px
- [ ] 主体 ≥ 画高 1/3，画完静止 ≥ 1.8s
- [ ] 转场只有手势/淹流/匹配切，无淡入擦除
