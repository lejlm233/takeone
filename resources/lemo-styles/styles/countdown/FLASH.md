# 实时倒计时分屏（countdown）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一段真实事件按实时播放、屏幕时间等于事件时间、格子数随归零递增并在零点合一的剪辑片。
对照 posters/countdown.webp，像不像看这 5 条：
1. 底 #06080A、面板 #0B0E11、主字 #F2F5F7、次级 #7C878D；强调橙 #FF5B1F 只给 T− 号/同步点/已完成勾/事件旗/当前控制段。
2. 分屏格：屏幕按事件切成 N 格，每格一个倒计时；格子数随归零递增，零点所有格合一。
3. 屏幕时间 = 事件时间，全片零变速零重排；说话灯 #FF3B30、零后时钟块反色（橙底黑字）。
4. 全屏镜头把时钟与逐字稿压底部压板 + 0→75% 黑渐变；强调橙控制段一眼看出当前是哪格。
5. 主体时钟读数占画面 1/2 以上、等宽大数字；格子铺满画面，字幕压在底部渐变区不切边。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'countdown',
  palette: ['#06080A', '#F2F5F7', '#FF5B1F', '#FF3B30', '#7C878D'],
  type: ['Consolas', 'Courier New', 'Microsoft YaHei'],
  subtitle: 'transcript press plate over 0-75% black gradient, 34px',
  moves: ['cell-split', 'count-down', 'cell-merge', 'sync-flash', 'active-segment', 'zero-invert'],
  signature: 'cell-split',
  transitions: ['cut', 'sync-flash', 'cell-merge'],
};
```

- cell-split：屏幕切成 N 个倒计时格，格数随归零递增（招牌动作）。
- count-down：每格等宽数字实时递减，屏幕时间 = 事件时间。
- cell-merge：零点所有格合一成一块，强调橙收束。
- sync-flash：同步点闪一下橙标，标出格与事件对齐。
- active-segment：当前控制段用强调橙底/边，其余次级灰。
- zero-invert：零后时钟块反色（橙底黑字）+ 说话灯红。

## 2 实现路线
路线：屏幕界面（分屏倒计时）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底：`ctx.fillStyle='#06080A';ctx.fillRect(0,0,W,H)` 近黑
- 分格：`kit.rectPath(ctx,x,y,w,h)` N 格面板 + 橙当前段边
- 读数：`kit.textReveal(ctx,'T-42',x,y,k,{size:120,color:'#F2F5F7',family:kit.FONT.mono})`
- 同步标：`ctx.fillStyle='#FF5B1F';ctx.fillRect(x,y,8*U,8*U)` 同步点
- 压板：`kit.subtitle(ctx,[…],{bg:'rgba(6,8,10,0.8)',color:'#F2F5F7'})` + 底渐变
关键算法：
1. 格数 `n=1+floor((1-remain)*4)`，随归零从 1 递增到 5。
2. 读数 `t=Math.max(0,ceil(DUR-time))` 实时递减，等宽不跳字宽。
3. 当前段用 `active=橙`，其余次级灰；同步点 `sync-flash` 出现。
4. 零点 `zero-invert`：时钟块橙底黑字 + 说话灯红闪。
5. 30fps 全片零变速，压板底部 0→75% 黑渐变。

## 3 硬常量
- 配色：底 #06080A · 主字 #F2F5F7 · 强调橙 #FF5B1F · 说话灯 #FF3B30 · 次级 #7C878D（取自海报）。
- 线宽：格边 2px · 当前段橙边 6px · 同步点 8px · 读数等宽 120px。
- 帧率与抽帧：30fps；全片零变速零重排；读数逐秒递减、同步点瞬时闪。
- 字幕：底部压板 rgba(6,8,10,0.8) + 0→75% 黑渐变，34px，白字，逐字稿压渐变区。
- 构图：时钟读数占画面高 ≥ 1/2、居中；分格铺满画面；压板底部 200px，不切边不重叠。

## 4 素材与降级
- 需要：真实事件素材（用户 import_media 导入），无素材时用色块替身。
- 替身：全屏素材 → 深色块 + 底部渐变压板；说话人 → 说话灯红点；事件旗 → 橙小旗三角。
- 最低可接受：近黑底 + 分屏倒计时格 + 等宽大读数 + 强调橙控制段 + 底部压板渐变。

## 5 禁用项
- 不许变速/重排，屏幕时间必须等于事件时间。
- 不许强调橙用在别处（只给 T− 号/同步/勾/旗/当前段）。
- 不许格数不随归零递增，零点不合屏。
- 不许读数变字宽（必须等宽字）。
- 不许字幕切边，压在底部渐变区。
- 转场用同步闪/合屏，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——分屏倒计时格递增
```js
function shotCells(t){
  const C={bg:'#06080A',white:'#F2F5F7',orange:'#FF5B1F',gray:'#7C878D'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const n=1+Math.floor(seg(t,0,1)*4), cw=W/n;
  for(let i=0;i<n;i++){
    const active=i===n-1;
    ctx.fillStyle=active?'rgba(255,91,31,0.16)':'#0B0E11';kit.rectPath(ctx,i*cw+8*U,100*U,cw-16*U,680*U);ctx.fill();
    ctx.strokeStyle=active?C.orange:C.gray;ctx.lineWidth=active?6*U:2*U;kit.rectPath(ctx,i*cw+8*U,100*U,cw-16*U,680*U);ctx.stroke();
    kit.textReveal(ctx,'T-'+(42-i*8),i*cw+40*U,300*U,1,{size:Math.min(120,cw*0.28),color:active?C.orange:C.white,family:kit.FONT.mono});
  }
  const g=ctx.createLinearGradient(0,H*0.7,0,H);g.addColorStop(0,'rgba(6,8,10,0)');g.addColorStop(1,'rgba(6,8,10,0.9)');
  ctx.fillStyle=g;ctx.fillRect(0,H*0.7,W,H*0.3);
  kit.subtitle(ctx,['实时倒计时',{text:'LIVE COUNTDOWN',size:24}],{x:80*U,y:H-110*U,w:1000*U,size:34,bg:'rgba(6,8,10,0.8)',color:C.white});
}
```
### 例 2：招牌镜头——零点反色合一
```js
function shotZero(t){
  const C={bg:'#06080A',black:'#0A0B0C',orange:'#FF5B1F',red:'#FF3B30'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const z=snap(seg(t,0.5,0.9));
  if(z>0){
    ctx.fillStyle=C.orange;kit.rectPath(ctx,240*U,240*U,1440*U,520*U);ctx.fill();
    kit.textReveal(ctx,'00',480*U,340*U,z,{size:240,color:C.black,family:kit.FONT.mono});
    ctx.fillStyle=C.red;kit.circlePath(ctx,1500*U,300*U,20*U*z);ctx.fill();
  } else {
    kit.textReveal(ctx,'T-03',480*U,340*U,1,{size:200,color:'#F2F5F7',family:kit.FONT.mono});
  }
  kit.subtitle(ctx,['零点合一',{text:'ZERO HOUR',size:24}],{x:80*U,y:H-110*U,w:1000*U,size:34,bg:'rgba(6,8,10,0.8)',color:'#F2F5F7'});
}
```

## 7 融合接口
- 可借出：强调橙 #FF5B1F、等宽字体 Consolas、招牌动作 cell-split、转场 sync-flash。
- 相容：字幕新闻（数字来源）、电视新闻包装（网格切）、科幻全息（读数滚动）。
- 融合做法：对方 palette 带 #06080A；相邻镜 transitions 用 sync-flash 或 cut；倒计时镜与对方字幕镜交替。
- 不能混：水彩、彩铅、赛璐璐——仪表分屏一遇手绘就破。

## 8 自检清单
- [ ] 屏幕时间 = 事件时间，零变速零重排
- [ ] 强调橙只给 T− 号/同步/勾/旗/当前段
- [ ] 格数随归零递增，零点合一反色
- [ ] 读数等宽不跳字宽，30fps
- [ ] 底部压板渐变不切边，字幕压渐变区
- [ ] 读数占画面高 1/2 以上，分格铺满
