# 蜡笔 3D 世界（crayon-world）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一个 3D 搭建的世界用孩子的蜡笔每秒重画 12 次；相机在第一人称里穿行，有真深度与视差，但每一帧仍是同一张纸上的蜡笔画。
对照 posters/crayon-world.webp，像不像看这 5 条：
1. 每一帧都是纸上的蜡笔画：粗钝颗粒线 + 蜡笔涂色，颗粒 0（不加胶片颗粒）；世界有真深度与视差，但画面语言是蜡笔。
2. 每秒 12 张画、成片 24fps（每张停两帧）；相机穿行有视差，近景移动快、远景慢。
3. 字印在纸上：手写体、轮廓色、一字一字写出、落空白纸，不许气泡/底框/字幕板；中文一行大字、英文小一号在下。
4. 蜡笔世界用等距盒/平面色块加深度假象搭出，远近靠尺度与遮挡，颜色是孩子蜡笔盒的明快色。
5. 主体场景占画面 2/3 以上、第一人称视线居中；字落画面上/下空白纸区，不压主体。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'crayon-world',
  palette: ['#FBF3E0', '#3D4467', '#C96B54', '#7FA88B', '#E0B25C'],
  type: ['Segoe Print', 'Comic Sans MS', 'Microsoft YaHei'],
  subtitle: 'handwritten on paper, 110px CN over 56px EN, no plate no bubble',
  moves: ['wax-redraw', 'first-person-walk', 'parallax-depth', 'word-write-on-paper', 'scene-pop', 'wax-smear'],
  signature: 'wax-redraw',
  transitions: ['cut', 'scene-pop', 'wax-smear'],
};
```

- wax-redraw：世界每秒被蜡笔重画 12 次，粗钝颗粒线每帧微变（招牌动作）。
- first-person-walk：相机第一人称穿行，有真深度与视差。
- parallax-depth：近景移动快、远景慢，靠尺度 + 遮挡造深度。
- word-write-on-paper：字印在纸上、逐字写出、落空白区，无气泡底板。
- scene-pop：新场景蜡笔一笔画出弹入，做转场。
- wax-smear：蜡笔涂抹擦过做转场，留蜡痕。

## 2 实现路线
路线：2.5D 盒子（蜡笔世界）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('cw'+W+H,()=>kit.paper(W,H,{tone:'#FBF3E0',seed:6,grain:0.04})),0,0)` 颗粒 0
- 远景：`kit.isoBox(ctx,x,y,z,w,d,h,{top,left,right})` 平面色块 + 蜡笔描边
- 蜡笔描：`kit.strokeHand(ctx,pts,{width:9,amp:3,boil:frame})` 粗钝颗粒线
- 蜡笔涂：`kit.markerFill(ctx,pathFn,color,0.5)` 明快蜡笔色
- 字：`kit.textReveal(ctx,'向前走',x,y,k,{family:kit.FONT.hand,size:110})` 印纸上
关键算法：
1. 12fps 重画：`frame=stepped(t,12)`，每张停两帧（24fps 输出）。
2. 视差：`x=base-(camZ*speed)`，近景 speed 大、远景小，靠 isoBox 层次 + 遮挡。
3. 蜡笔线 `strokeHand` 的 `boil=frame` 每帧微抖，颗粒感靠 paper grain（不加胶片颗粒）。
4. 字印纸上逐字写出、落空白区，无气泡底板。
5. 场景弹入 `scene-pop` 一笔画出。

## 3 硬常量
- 配色：纸 #FBF3E0 · 蜡笔墨 #3D4467 · 红 #C96B54 · 绿 #7FA88B · 黄 #E0B25C（示例明快蜡笔色）。
- 线宽：蜡笔线 9px · 涂色透明度 0.5 · 中文字 110px / 英文 56px。
- 帧率与抽帧：每秒 12 张画、24fps 输出（每张停两帧）；颗粒 0；相机走 12fps 感但连续视差。
- 字幕：手写体印纸上、中文 110~140px 一行、英文 50~64px 在下，无气泡无底板，落空白纸区。
- 构图：场景占画面 ≥ 2/3、第一人称视线居中；字落上/下空白区不压主体；视差层次 ≥ 3 层。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：3D 世界 → isoBox 等距盒 + 平面色块 + 遮挡；蜡笔 → strokeHand + markerFill；视差 → 分层不同速度移动。
- 最低可接受：纸底 + 蜡笔颗粒线 + 等距盒世界 + 视差深度 + 印纸上的手写大字。

## 5 禁用项
- 不许胶片颗粒（颗粒 0），蜡笔质感靠 strokeHand + paper。
- 不许 24fps 重画（必须 12 张画每秒）。
- 不许气泡/字幕板/底框，字必须印在纸上。
- 不许真实 3D 平滑渲染，必须是蜡笔画面语言。
- 不许视差层次少于 3 层（否则没深度）。
- 转场用画出/蜡笔擦，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——第一人称蜡笔世界视差
```js
function shotWalk(t){
  const C={paper:'#FBF3E0',ink:'#3D4467',red:'#C96B54',green:'#7FA88B'};
  ctx.drawImage(kit.memo('cw'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:6,grain:0.04})),0,0);
  const frame=stepped(t,12),cam=t*260*U;
  for(let l=2;l>=0;l--){
    const speed=[40,110,220][l],x0=-(cam*speed/220)%320*U;
    for(let i=-1;i<7;i++){
      const x=i*320*U+x0, h=(180+l*90)*U, y=H-160*U-h;
      ctx.fillStyle=[C.green,C.red,C.ink][l];kit.isoBox(ctx,x,y,0,240*U,60*U,h,{top:'#E8DEC4',left:[C.green,C.red,C.ink][l],right:'#9A8E74'});
      kit.strokeHand(ctx,[[x,y+h],[x,y],[x+240*U,y]],{color:C.ink,width:6*U,amp:2*U,boil:frame});
    }
  }
  kit.textReveal(ctx,'向前走',120*U,130*U,seg(t,0.2,0.9),{size:110,color:C.ink,family:kit.FONT.hand});
  kit.textReveal(ctx,'WALK ON',130*U,250*U,seg(t,0.5,1.1),{size:56,color:C.ink,family:kit.FONT.hand});
}
```
### 例 2：招牌镜头——场景蜡笔一笔弹入
```js
function shotPop(t){
  const C={paper:'#FBF3E0',ink:'#3D4467',yellow:'#E0B25C'};
  ctx.drawImage(kit.memo('cw'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:6,grain:0.04})),0,0);
  const k=snap(seg(t,0.2,0.8));
  ctx.save();ctx.translate(960*U,540*U);ctx.scale(k,k);ctx.translate(-960*U,-540*U);
  ctx.fillStyle=C.yellow;kit.polyPath(ctx,[[620*U,340*U],[1300*U,340*U],[1440*U,820*U],[480*U,820*U]]);ctx.fill();
  kit.strokeHand(ctx,[[620*U,340*U],[1300*U,340*U],[1440*U,820*U],[480*U,820*U],[620*U,340*U]],{color:C.ink,width:9*U,amp:3*U,seed:4});
  ctx.restore();
  kit.textReveal(ctx,'到了',120*U,130*U,seg(t,0.8,1.2),{size:120,color:C.ink,family:kit.FONT.hand});
}
```

## 7 融合接口
- 可借出：暖纸 #FBF3E0、手写字体 Segoe Print、招牌动作 wax-redraw、转场 scene-pop。
- 相容：蜡笔绘本（同城笔触）、低多边形等距（盒体）、等距绘本（纸片世界）。
- 融合做法：对方 palette 带 #3D4467；相邻镜 transitions 用 scene-pop 或 cut；蜡笔镜与对方等距镜交替。
- 不能混：赛璐璐、霓虹、写实摄影——蜡笔颗粒一遇平滑渲染就破。

## 8 自检清单
- [ ] 每帧纸上蜡笔画，颗粒 0，粗钝颗粒线
- [ ] 12 张画每秒、24fps 输出，每张停两帧
- [ ] 视差 ≥ 3 层，近快远慢有真深度
- [ ] 字印纸上逐字写出，无气泡无底板
- [ ] 场景占 2/3 以上，字落空白不压主体
- [ ] 明快蜡笔色，一物一主色
