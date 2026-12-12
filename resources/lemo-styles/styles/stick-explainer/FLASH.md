# 火柴人讲解（stick-explainer）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
暖纸上的火柴人，圆头加单线曲线，握住的手是贯通两肩的一条软管；一道暖红脉冲从所有人身上跑过去。
对照 posters/stick-explainer.webp，像不像看这 5 条：
1. 人是圆头（纸色实心盘 + 墨环）+ 单线曲线身体，无五官、无手掌、无道具；全图一个线宽（≈ 8px @380px 高）。
2. 每条肢体是一条光滑曲线，关节作控制点（k≈0.8 朝关节弯但不穿过），绝不是带折角的多段线；头坐在脖子上不留缝。
3. 相握的两手画成一条连续软管：两臂控制点对齐、切线连续穿过握点；一群人能连成一条线、一个环。
4. 只有一个强调色暖红橙 #EB4A2A：标变化源头、连通路径、被波及的人、阈值数字；不做装饰、全片不换义。
5. 文字左对齐贴 124px 页边（≈ 画宽 6.5%）、无页眉条；主体占画面上 85%、不压字幕；字幕左下 4px 强调竖条。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'stick-explainer',
  palette: ['#F3F0EA', '#24242C', '#9C978C', '#E2DDD2', '#EB4A2A'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'left, 36px CN over 25px EN, 4px 强调竖条, 无底框',
  moves: ['spring-pop', 'hand-join', 'pulse-run', 'arm-raise', 'ring-close', 'fractal-zoom'],
  signature: 'pulse-run',
  transitions: ['cut', 'match-cut', 'through-shape'],
};
```

- spring-pop：人从地面以弹簧长出（约 20% 过冲），线宽随之长，前臂迟到略过冲（招牌入场）。
- hand-join：两只手走向一个握点，两臂控制点旋转到同一直线、切线连续，画成一条软管。
- pulse-run：强调色沿相连手臂路径描边，长度随时间增长、圆头前缘，经过的节点填满。
- arm-raise：相连的手沿链波状升起，每个握点比上一个小 0.06s，硬弹簧越过肩线。
- ring-close：人站圆上脚朝内头朝外、把环握合，环按恒定倍数嵌套。
- fractal-zoom：相机按对数倍数拉远（环 ×2.5），线宽按人的比例缩放让屏幕上读起来一样粗。

## 2 实现路线
路线：扁平角色（火柴人）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('stpaper'+W+H,()=>kit.paper(W,H,{tone:'#F3F0EA',seed:1,grain:0.02,blotch:0})),0,0)`
- 地面线：`ctx.strokeStyle='#E2DDD2'; ctx.lineWidth=3*U; ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke()`
- 身体：`kit.limb(ctx,ax,ay,bx,by,{bend:0.2,width:8*U,color:'#24242C'})`——圆头曲线肢体
- 头：`kit.circlePath(ctx,x,y,r*U)` 纸色实心 + 墨环；被强调的人填 #EB4A2A
- 脉冲：`kit.cutPath(joinPts,k)` 沿握手路径描强调色圆头条，前缘一个圆头
- 文字：`kit.textReveal(ctx,str,x,y,k,{size,family:kit.FONT.sans})` 左对齐贴页边
关键算法：
1. 肢体一条曲线：`kit.limb` 用 bend 作控制点，绝不两段直线带折角。
2. 弹簧：`on=springTo(t,keys)` 驱动臀→上臂→前臂→头依次迟到，前臂最慢略过冲。
3. 握手连续：两臂末端控制点都对齐到握点、切线相同，中间不留缝不读成折角。
4. 脉冲沿路径：`cut=kit.cutPath(joinPts,seg(t,a,b))` 描边，节点在 k 越过它时填色。
5. 跨数量级缩放：线宽按 `√(高/380)` 钳在 0.6~1.05，分形拉远改用比例线宽不消失。

## 3 硬常量
- 配色：纸 #F3F0EA · 墨 #24242C · 次要 #9C978C · 浅 #E2DDD2 · 强调 #EB4A2A（取自海报）。
- 线宽：身体 8px（380px 高的人）、按 √(高/380) 缩放钳 0.6~1.05；头 r 约 20px；地面线 3px。
- 帧率与抽帧：60fps（可用 24fps 近似），每个姿势变化过阻尼弹簧，从预滚固定步长积分可重复。
- 字幕：左下 36px 中文压 25px 英文、4px 强调竖条、无底框；主体留在 y ≈ 920 以上。
- 构图：文字左对齐贴 124px 页边、主体占画面上 85%；问题在左、答案在右同一基线；判读帧停 ≥ 2.5s。
- 停留：判读/对比帧完整停 ≥ 2.5s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：骨骼人 → `kit.limb` 曲线 + 圆头；握手软管 → 两臂控制点对齐同描；弹簧 → `springTo`；环形地球 → 圆上摆人 + 对数缩放。
- 最低可接受：暖纸 + 圆头单线火柴人 + 一条连续握手软管 + 唯一红脉冲 + 左对齐页边文字 + 竖条字幕。

## 5 禁用项
- 不许白板讲解（画框手、马克笔纹理）、图标实心人、数据叙事引擎、角色设计（五官道具头）。
- 不许折线肢体（直段圆角仍读成断棍）；头不许平移脱离脖子。
- 不许两手只是碰着（交点读成折角）；不许手臂僵持越肩太久；不许手穿身体（叉腰抱臂避开）。
- 不许人群线细到消失（跨数量级改比例线宽）；不许第二个强调色；不许页眉条/居中堆叠/翻页成幻灯片。
- 一屏只一个念头；人群是纹理不是个体清单。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——两人依次弹出并握手，红脉冲跑过
```js
function shotChain(t) {
  const C={paper:'#F3F0EA',ink:'#24242C',mute:'#9C978C',tint:'#E2DDD2',hot:'#EB4A2A'};
  ctx.drawImage(kit.memo('stpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:1,grain:0.02,blotch:0})),0,0);
  ctx.strokeStyle=C.tint; ctx.lineWidth=3*U; ctx.beginPath(); ctx.moveTo(0,820*U); ctx.lineTo(W,820*U); ctx.stroke();
  const pop=snap(seg(t,0.2,0.8)), h=380*U*pop, gy=820*U;
  const people=[[520,gy],[1120,gy]], hands=[];
  people.forEach((p,i)=>{
    const x=p[0]*U, kk=snap(seg(t,0.2+i*0.5,0.7+i*0.5));
    if(kk<=0)return;
    kit.limb(ctx,x,gy,x,gy-h*kk,{bend:0.1,width:8*U,color:C.ink});
    kit.limb(ctx,x,gy-h*0.5,x-70*U,gy-h*0.32,{bend:0.25,width:8*U,color:C.ink});
    kit.limb(ctx,x,gy-h*0.5,x+70*U,gy-h*0.32,{bend:0.25,width:8*U,color:C.ink});
    kit.circlePath(ctx,x,gy-h-20*U,20*U); ctx.fillStyle=C.paper; ctx.fill(); ctx.lineWidth=6*U; ctx.strokeStyle=C.ink; ctx.stroke();
    hands.push([x+70*U,gy-h*0.32]);
  });
  const join=snap(seg(t,1.2,1.9));
  if(hands.length===2){
    ctx.strokeStyle=join>0?C.hot:C.ink; ctx.lineWidth=9*U; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(hands[0][0],hands[0][1]); ctx.quadraticCurveTo((hands[0][0]+hands[1][0])/2,hands[0][1],hands[1][0],hands[1][1]); ctx.stroke();
  }
  kit.textReveal(ctx,'一杯咖啡的能量',124*U,220*U,snap(seg(t,0.3,1.0)),{size:88,color:C.ink,family:kit.FONT.sans});
  kit.textReveal(ctx,'手拉手，信号才能传过去',124*U,330*U,snap(seg(t,1.0,1.7)),{size:36,color:C.mute,family:kit.FONT.sans});
  kit.subtitle(ctx,['连起来才有反应',{text:'LINKED, SO IT REACTS',size:25}],{x:124*U,y:H-120*U,w:900*U,size:36,bg:'transparent',color:C.ink,bar:C.hot});
}
```
### 例 2：招牌镜头——一道红脉冲沿链跑，节点依次填色
```js
function shotPulse(t) {
  const C={paper:'#F3F0EA',ink:'#24242C',mute:'#9C978C',tint:'#E2DDD2',hot:'#EB4A2A'};
  ctx.drawImage(kit.memo('stpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:1,grain:0.02,blotch:0})),0,0);
  const xs=[280,620,960,1300,1640].map(v=>v*U), gy=700*U, top=gy-330*U;
  const chain=xs.map(x=>[x,top]);
  ctx.strokeStyle=C.ink; ctx.lineWidth=8*U; ctx.lineCap='round';
  ctx.beginPath(); ctx.moveTo(...chain[0]); for(const p of chain.slice(1))ctx.lineTo(...p); ctx.stroke();
  xs.forEach((x,i)=>{kit.circlePath(ctx,x,top,18*U);ctx.fillStyle=C.paper;ctx.fill();ctx.lineWidth=5*U;ctx.strokeStyle=C.ink;ctx.stroke();
    kit.limb(ctx,x,top,x,gy,{bend:0.08,width:8*U,color:C.ink});});
  const k=snap(seg(t,0.4,2.0)), cut=kit.cutPath(chain,k);
  if(cut.length>1){ctx.strokeStyle=C.hot;ctx.lineWidth=10*U;ctx.beginPath();ctx.moveTo(...cut[0]);for(const p of cut.slice(1))ctx.lineTo(...p);ctx.stroke();}
  const head=kit.pathPoint(chain,kit.pathLength(chain)*k);
  if(k>0&&k<1){kit.circlePath(ctx,head.x,head.y,13*U);ctx.fillStyle=C.hot;ctx.fill();}
  xs.forEach((x,i)=>{if(i/ (xs.length-1) < k){kit.circlePath(ctx,x,top,10*U);ctx.fillStyle=C.hot;ctx.fill();}});
  kit.textReveal(ctx,'挡住困意分子',124*U,200*U,snap(seg(t,0.5,1.2)),{size:84,color:C.ink,family:kit.FONT.sans});
  kit.subtitle(ctx,['一个变化，传遍所有人',{text:'ONE CHANGE, EVERYONE',size:25}],{x:124*U,y:H-120*U,w:900*U,size:36,bg:'transparent',color:C.ink,bar:C.hot});
}
```

## 7 融合接口
- 可借出：纸色 `#F3F0EA`、墨 `#24242C`、强调 `#EB4A2A`、字体 Arial；动作 pulse-run；转场 cut / match-cut
- 相容：白板讲解（whiteboard）、数据叙事（dataviz）、尺度缩放讲解（flat-space-explainer）——本风格出「人连成的逻辑」，对方出解说或量级
- 融合做法：对方 palette 带上 `#F3F0EA` 或 `#EB4A2A`；相邻两镜 transitions 都留 cut，穿形用 through-shape
- 不能混：实心图标动画、数据图表引擎、角色设计、手绘马克笔——单线均匀软管一破就不像

## 8 自检清单
- [ ] 人是圆头 + 单线曲线，无五官手掌道具头
- [ ] 每条肢体单条曲线、关节作控制点，头不脱离脖子
- [ ] 相握的手切线连续画成一条软管
- [ ] 强调色只有一个含义、全片不换义不装饰
- [ ] 墨不画大面积实心，辅助色都从纸里来
- [ ] 文字左对齐贴 124px 页边，主体占上 85% 不压字
- [ ] 每个姿势走阻尼弹簧，前臂迟到略过冲
- [ ] 人群跨数量级线宽按比例不消失
- [ ] 判读帧停 ≥ 2.5s，字幕竖条在左下不压人
- [ ] 转场落拍切/穿过形状，无翻页擦除
