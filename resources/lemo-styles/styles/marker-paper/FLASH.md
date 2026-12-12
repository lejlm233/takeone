# 纸上一支马克笔（marker-paper）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一张暖白哑光纸铺满画框，一支看不见的圆头马克笔把题画出来、推演、答出；蓝标已知、红标答案且是最后一笔。
对照 posters/marker-paper.webp，像不像看这 5 条：
1. 画框就是纸（#FAF9F5），没有桌子、本边、手、笔的道具，也没有暗角、投影、发光、胶片颗粒。
2. 所有笔画是同一种圆头马克笔线，整幅约 6~10px、宽度近恒定、落笔略沉转角过冲；没有灰、黄或填充色块。
3. 每纸一个红色（#E23B2E）焦点、蓝色（#2456D6）只标已知，二者合计 < 该纸墨量 10%；红绝不画结构。
4. 左上手写题面（92~112px）、右上圈页码；答案 100~120px；一纸一题，字是写出来的不淡入。
5. 底部一条撕下来的纸片字幕（中文 38px 上、英文 31px 下、不折行），纸上内容留在 y<940。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'marker-paper',
  palette: ['#FAF9F5', '#1B1C20', '#2456D6', '#E23B2E'],
  type: ['Segoe Print', 'Comic Sans MS', 'Microsoft YaHei'],
  subtitle: 'left, 38px CN over 31px EN, 撕纸条 + 两端撕口, 屏幕空间',
  moves: ['stroke-write', 'known-blue', 'answer-red', 'cross-out', 'tear-next', 'camera-push'],
  signature: 'answer-red',
  transitions: ['cut', 'match-cut', 'tear'],
};
```

- stroke-write：一笔按笔速写出，圆头、近恒宽、转角过冲，同色交叉处更深（招牌底色动作）。
- known-blue：蓝笔只标题目给的已知量，落在结构画完之后。
- answer-red：红笔是每张纸最后一笔——箭头 + 答案，落拍并保持 ≥ 1.5s。
- cross-out：黑笔来回涂掉错项，加一个小「错」注。
- tear-next：撕纸角裂 + 滑动，下一张纸开始。
- camera-push：正俯视在纸上推近 ≤ 2×，笔画经相机重画而非缩放位图。

## 2 实现路线
路线：板书手绘（马克笔纸）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.02,grain:0.03}),0,0)`
- 笔画：`kit.strokeHand(ctx,pts,{color:C.ink,width:8,progress:k,amp:1,seed:i})`——圆头近恒宽一笔
- 字：`kit.textReveal(ctx,str,x,y,k,{size,color,family:kit.FONT.hand})`——沿字中线写出
- 撕纸条：`kit.subtitle(ctx,[…],{x,y,w,bg:C.paper,color:C.ink})`——底部屏幕空间纸片
- 推近：`ctx.save(); ctx.translate(...); ctx.scale(z,z); …; ctx.restore()`——笔画重画
关键算法：
1. 每笔一条点列：`kit.resample(pts,3)` 后 `kit.wobble(pts,{amp:0.6,seed:i})`，固定种子不逐帧重随机。
2. 墨浓靠叠加：同色交叉/转角处对该段多描一遍（更深），一笔内部不自深。
3. 顺序写死：黑结构 → 蓝已知 → 红答案；红落拍后保持 ≥ 1.5s。
4. 张纸只用一次相机变换包住所有笔画，靠近时线宽不缩水。
5. 蓝红只给标记，绝不画结构线；一纸只有一个红焦点。

## 3 硬常量
- 配色：纸 #FAF9F5 · 墨 #1B1C20 · 已知蓝 #2456D6 · 答案红 #E23B2E（取自海报）。
- 线宽：马克笔圆头 6~10px（近恒宽）、落笔 0.86→1 斜坡、收笔抬 10%；无描边投影。
- 帧率与抽帧：画按二拍换（24fps 下每秒 12 张画），相机 24fps 平滑；字 8~12 字/秒。
- 字幕：底部撕纸条，中文 38px 上、英文 31px 下、不折行；纸上内容留在 y<940。
- 构图：题面字 92~112px 贴左上（边距 6%）、答案 100~120px；蓝红墨量 < 10%；红焦点居中偏右。
- 停留：红笔落下静止 ≥ 1.5s，整题画完静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：马克笔圆头带 → `kit.strokeHand(ctx,pts,{width,amp})`；手写字 → `kit.FONT.hand` 的 `textReveal`；撕纸条 → `kit.subtitle` 加方角；相机推近 → ctx.scale 重画。
- 最低可接受：暖白纸 + 圆头马克笔线 + 蓝已知红答案 + 一纸一题 + 撕纸条字幕。

## 5 禁用项
- 不许画手、笔、桌面、本边；不许暗角、投影、发光、胶片颗粒、扫描脏点。
- 不许灰、黄、填充色块；红绝不装饰或画结构，一纸只一个红焦点。
- 不许字淡入或整块出现；不许字逐帧重随机闪烁。
- 不许缩放已渲染位图（笔画要经相机重画）；不许靠近时文字被画框切。
- 转场只有推入匹配切与撕纸；不许淡入、擦除、翻页图形。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——黑笔画情境，蓝标已知，红标未知
```js
function shotQuestion(t) {
  const C={paper:'#FAF9F5',ink:'#1B1C20',blue:'#2456D6',red:'#E23B2E'};
  ctx.drawImage(kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.02,grain:0.03}),0,0);
  const k=snap(seg(t,0.2,1.3));
  kit.strokeHand(ctx,[[130,520],[420,520],[420,300],[760,300]].map(p=>p.map(v=>v*U)),{color:C.ink,width:9*U,progress:k,amp:0.8,seed:2});
  kit.strokeHand(ctx,[[130,520],[130,760],[760,760]].map(p=>p.map(v=>v*U)),{color:C.ink,width:9*U,progress:snap(seg(t,0.5,1.5)),amp:0.8,seed:3});
  kit.textReveal(ctx,'一杯咖啡的能量',120*U,180*U,snap(seg(t,0.1,0.9)),{size:104,color:C.ink,family:kit.FONT.hand});
  kit.textReveal(ctx,'d = 已知',800*U,420*U,snap(seg(t,1.0,1.6)),{size:52,color:C.blue,family:kit.FONT.hand});
  kit.arrow(ctx,760*U,560*U,960*U,560*U,{color:C.red,width:9*U,head:24*U});
  kit.textReveal(ctx,'d = ?',1020*U,580*U,snap(seg(t,1.7,2.3)),{size:108,color:C.red,family:kit.FONT.hand});
  kit.textReveal(ctx,'07',1710*U,150*U,k,{size:56,color:C.ink,family:kit.FONT.hand});
  kit.subtitle(ctx,['红笔落下，答案现形',{text:'THE RED MARK COMES LAST',size:31}],{x:120*U,y:H-120*U,w:900*U,size:38,bg:C.paper,color:C.ink});
}
```
### 例 2：招牌镜头——红笔圈住答案，撕下一张
```js
function shotAnswer(t) {
  const C={paper:'#FAF9F5',ink:'#1B1C20',blue:'#2456D6',red:'#E23B2E'};
  ctx.drawImage(kit.paper(W,H,{tone:C.paper,seed:5,blotch:0.02,grain:0.03}),0,0);
  kit.textReveal(ctx,'v = d ÷ t',130*U,250*U,snap(seg(t,0.1,1.0)),{size:96,color:C.ink,family:kit.FONT.hand});
  kit.textReveal(ctx,'已知',860*U,250*U,snap(seg(t,0.3,1.0)),{size:56,color:C.blue,family:kit.FONT.hand});
  kit.textReveal(ctx,'所求',1180*U,250*U,snap(seg(t,0.6,1.2)),{size:56,color:C.red,family:kit.FONT.hand});
  const loop=Array.from({length:36},(_,i)=>{const a=-0.5+(TAU+0.4)*i/35;return[(1240+Math.cos(a)*300)*U,(620+Math.sin(a)*120)*U]});
  kit.strokeHand(ctx,loop,{color:C.red,width:10*U,progress:ease.inOutCubic(seg(t,1.3,2.2)),amp:0.7,seed:9});
  kit.textReveal(ctx,'清醒',1120*U,640*U,snap(seg(t,1.6,2.3)),{size:110,color:C.red,family:kit.FONT.hand});
  ctx.fillStyle='rgba(70,63,51,0.14)';ctx.fillRect(118*U,(H-110*U),1200*U,6*U);
  kit.subtitle(ctx,['撕下这页，下一题开始',{text:'TEAR IT, NEXT PAGE',size:31}],{x:120*U,y:H-120*U,w:1000*U,size:38,bg:C.paper,color:C.ink});
}
```

## 7 融合接口
- 可借出：纸色 `#FAF9F5`、答案红 `#E23B2E`、字体 Segoe Print；动作 answer-red；转场 cut / tear
- 相容：手绘笔记（sketchnote）、白板讲解（whiteboard）、平板手绘（ipad-sketch）——本风格出「解题推演」，对方出整理或实时过程
- 融合做法：对方 palette 带上 `#FAF9F5` 或 `#E23B2E`；相邻两镜 transitions 都留 cut，换纸用 tear
- 不能混：暗底、发光、等距立体、水彩洇染——圆头马克笔的干脆一破就不像

## 8 自检清单
- [ ] 画框就是纸，无桌/本边/手/笔道具，无暗角投影发光颗粒
- [ ] 一种圆头马克笔线，6~10px 近恒宽，转角过冲
- [ ] 黑结构 / 蓝已知 / 红答案，红是每纸最后一笔且只一个红焦点
- [ ] 没有灰、黄、填充色块；蓝红墨量 < 10%
- [ ] 字沿骨架写出，不淡入、不逐帧闪烁
- [ ] 纸纹烘焙一次并经相机绘制，靠近时笔画重画不缩位图
- [ ] 左上题面右上页码，一纸一题
- [ ] 底部撕纸条字幕，中文上英文下不折行，内容留 y<940
- [ ] 红笔落下静止 ≥ 1.5s
- [ ] 转场只有推入匹配切与撕纸
