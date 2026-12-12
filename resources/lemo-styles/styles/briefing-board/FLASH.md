# 工程简报板（briefing-board）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一整面搪瓷白板的真实墙面，被摄影机贴着线一路读过去：剪影照片砸在板上、磁铁印章钉上去、三色马克笔自己写出来，最后拉远才看见整墙。
对照 posters/briefing-board.webp，像不像看这 5 条：
1. 板面是搪瓷白 #EFEFE9 与它的光衰减，四周墙中性暖灰；全片一整面墙铺满画面，不是一页纸。
2. 墨水三色语义写死：石墨 #2B2B2B = 名字/规则/事实，蓝 #1F5FA8 = 水与测量，红 #C8332B = 裁决（唯一要你注意的那一笔）。
3. 剪影照片"砸"在板上：瞬间落位 + 轻微角度歪斜，带磁铁小圆；贴着线读出，最后才拉远见整墙。
4. 马克笔单字重手写体一字一字写出，正文 100~160 板画素、裁决 230~400；一笔一笔擦入不淡入。
5. 每个标注有锚点 + 引线；裁决红字是全板唯一裁决色，一次只下一个判断，24fps 一拍一不抽帧。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'briefing-board',
  palette: ['#EFEFE9', '#2B2B2B', '#1F5FA8', '#C8332B', '#9A9A93'],
  type: ['Comic Sans MS', 'Segoe Print', 'Microsoft YaHei'],
  subtitle: 'marker-written label on board, 38px, graphite or verdict red',
  moves: ['line-read', 'photo-slap', 'magnet-pin', 'marker-write', 'stamp-down', 'wall-pullback'],
  signature: 'marker-write',
  transitions: ['cut', 'stamp-down', 'wall-pullback'],
};
```

- line-read：摄影机贴着一条线横移读出，最后才拉远见整墙（招牌动作）。
- photo-slap：剪影照片瞬间砸在板上、微微歪斜，带磁铁。
- magnet-pin：磁铁小圆钉上照片/纸，压住一角。
- marker-write：马克笔一字一字按笔顺写出，擦入不淡入。
- stamp-down：印章盖章式落位，裁决一笔定音。
- wall-pullback：从贴线特写拉远到整墙，揭示全貌。

## 2 实现路线
路线：板书手绘（工程白板）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 搪瓷板：`ctx.fillStyle='#EFEFE9';ctx.fillRect(0,0,W,H)` 白板 + 边缘光衰减
- 照片：`kit.rectPath(ctx,x,y,w,h)` 剪影图 + 歪斜角度 + 磁铁圆
- 引线：`kit.leader(ctx,ax,ay,ex,ey,{color:'#1F5FA8',width:3})` 锚点到标数字
- 手写字：`kit.strokeHand(ctx,pts,{color:'#2B2B2B',width:6,progress:seg(t,0.1,0.5)})`
- 字幕：`kit.subtitle(ctx,[…],{family:'Comic Sans MS',color:'#2B2B2B',bg:'#EFEFE9'})`
关键算法：
1. 语义色锁死：石墨=事实、蓝=测量、红=裁决，绝不串用。
2. 照片砸板 `k=snap(seg(t,0.2,0.55))`，角度 `rot=(1-k)*0.18` 回正，磁铁压角。
3. 手写用 `kit.strokeHand` 的 `progress` 逐笔擦入，正文 100~160、裁决 230~400px。
4. 拉远 `wall-pullback` 用 `scale` 从 1.6 退回 1，揭示整墙多块板。
5. 全片 24fps 连续，任何元素不抽帧。

## 3 硬常量
- 配色：搪瓷白 #EFEFE9 · 石墨 #2B2B2B · 测量蓝 #1F5FA8 · 裁决红 #C8332B · 墙灰 #9A9A93（取自海报）。
- 线宽：马克笔正文 6px · 裁决笔 14px · 引线 3px · 照片磁铁半径 12px。
- 帧率与抽帧：24fps 一拍一，任何元素不许抽帧；手写按 progress 擦入。
- 字幕：马克笔手写体底部板面，38px，石墨/裁决红，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：整墙铺满画面；照片占画面 ≥ 1/3；裁决红字高 230~400px、居中；贴线特写时主体放大 1.6×；底部 110px 留字幕。

## 4 素材与降级
- 需要：无，纯代码（剪影照片用图元画）。
- 替身：真实剪影照片 → 深色矩形 + 人形色块 + 磁铁圆；搪瓷反光 → 白板边一道浅灰渐变；印章 → 红色方框 + 字。
- 最低可接受：搪瓷白板 + 三语义色马克笔 + 砸上的剪影照片 + 磁铁 + 一处裁决红字。

## 5 禁用项
- 不许三色语义串用（红只给裁决、蓝只给测量）。
- 不许淡入式写字，必须一笔一笔擦入。
- 不许出现第二块裁决红，一次只下一个判断。
- 不许把白板画成一页纸或卡片，是一整面墙、最后见全貌。
- 不许元素抽帧，24fps 连续。
- 转场用盖章/砸照片/拉远，不用交叉淡化与黑场。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——三色马克笔写测量
```js
function shotMarker(t){
  const C={board:'#EFEFE9',graphite:'#2B2B2B',blue:'#1F5FA8',red:'#C8332B'};
  ctx.fillStyle=C.board;ctx.fillRect(0,0,W,H);
  ctx.lineWidth=6*U;ctx.strokeStyle='#C9C9C2';ctx.strokeRect(60*U,60*U,W-120*U,H-120*U);
  ctx.fillStyle='rgba(30,32,36,0.7)';kit.roundRectPath(ctx,240*U,220*U,420*U,300*U,6*U);ctx.fill();
  kit.textReveal(ctx,'DATA',300*U,330*U,seg(t,0.1,0.5),{size:80,color:C.graphite,family:kit.FONT.sans});
  kit.arrow(ctx,700*U,380*U,1080*U,380*U,{color:C.blue,width:5*U,head:20*U});
  kit.textReveal(ctx,'12.4 m',1140*U,330*U,seg(t,0.5,0.9),{size:96,color:C.blue,family:kit.FONT.sans});
  kit.textReveal(ctx,'NO',520*U,660*U,seg(t,0.9,1.3),{size:200,color:C.red,family:kit.FONT.display});
  kit.subtitle(ctx,['裁决：否决',{text:'VERDICT: NO',size:26}],{x:610*U,y:H-110*U,w:700*U,size:36,bg:C.board,color:C.graphite});
}
```
### 例 2：招牌镜头——剪影照片砸板与磁铁
```js
function shotSlap(t){
  const C={board:'#EFEFE9',graphite:'#2B2B2B',red:'#C8332B'};
  ctx.fillStyle=C.board;ctx.fillRect(0,0,W,H);
  const k=snap(seg(t,0.2,0.55));
  ctx.save();ctx.translate(760*U,520*U);ctx.scale(0.9+0.1*k,0.9+0.1*k);ctx.rotate((1-k)*0.18);
  ctx.fillStyle='#3A4048';kit.rectPath(ctx,-300*U,-220*U,600*U,440*U);ctx.fill();
  ctx.fillStyle='#C9C4B8';kit.circlePath(ctx,-90*U,-40*U,90*U);ctx.fill();
  ctx.fillStyle='#C9C4B8';kit.polyPath(ctx,[[-260*U,220*U],[40*U,-30*U],[260*U,220*U]]);ctx.fill();
  ctx.restore();
  ctx.fillStyle=C.red;kit.circlePath(ctx,1040*U,290*U,14*U);ctx.fill();
  kit.leader(ctx,760*U,300*U,1240*U,260*U,{color:C.graphite,width:3*U});
  kit.textReveal(ctx,'SUBJECT',1270*U,230*U,seg(t,0.6,1.0),{size:46,color:C.graphite,family:kit.FONT.sans});
  kit.subtitle(ctx,['剪影照片砸上白板',{text:'PHOTO SLAP',size:26}],{x:610*U,y:H-110*U,w:700*U,size:36,bg:C.board,color:C.graphite});
}
```

## 7 融合接口
- 可借出：测量蓝 #1F5FA8、手写字体 Comic Sans MS、招牌动作 marker-write、转场 stamp-down。
- 相容：说明书绘图、工程简报、卫星简报（测量引线同源）。
- 融合做法：对方 palette 带 #2B2B2B；相邻镜 transitions 用 stamp-down 或 cut；白板镜与对方图表镜交替。
- 不能混：霓虹发光、水彩、赛璐璐——白板马克笔一遇特效就假。

## 8 自检清单
- [ ] 三色语义锁死：石墨事实、蓝测量、红裁决，不串用
- [ ] 马克笔一字一字擦入，正文/裁决字号分层（100~160/230~400）
- [ ] 剪影照片砸板歪斜 + 磁铁压角
- [ ] 贴线读出、最后拉远见整墙，白板铺满画面
- [ ] 裁决红字全板唯一、居中，一次一个判断
- [ ] 24fps 连续不抽帧，字幕底部 110px
