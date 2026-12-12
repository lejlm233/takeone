# 1930s 橡皮管卡通（rubber-hose）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
黑白手绘的早期有声卡通：橡皮管四肢、白四指手套、派形眼，整个世界跟着热爵士乐一起呼吸。线条是活的、会抖，动作永远先预备再爆发。
对照 posters/rubber-hose.webp，像不像看这 5 条：
1. 黑白手绘：粗黑墨线带轻微抖动，白四指手套、派形眼（ pie-cut eye）、橡皮管一样能拉长弯曲的四肢。
2. 世界跟着爵士乐呼吸：待机时身体起伏、线条轻摆，每一个大动作前必经「预备—停顿—发力」三段。
3. 走 = 一拍一步 + 身体起伏（难过则步子变小、手臂发软）；跑 = 腿成风车、身体前倾、加速线。
4. 碎拍的 hold 链本身就是表演；节奏网格让一拍落在 24fps 下的偶数帧（8/10/12/16/20 帧），每拍都落在画稿上。
5. 字幕卡纸白、标题白面粗墨描边 + 右下墨影；画面占满、主体占 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'rubber-hose',
  palette: ['#F4F1E8', '#0A0A0A', '#FFFFFF', '#6E6A60', '#2A2A2A'],
  type: ['Georgia', 'Arial', 'Microsoft YaHei'],
  subtitle: 'title card serif, 36px, white + heavy ink outline + ink shadow',
  moves: ['line-boil', 'rubber-limb', 'anticipate', 'walk-cycle', 'run-windmill', 'hold-chain', 'jazz-breathe'],
  signature: 'rubber-limb',
  transitions: ['cut', 'hold-chain', 'anticipate'],
};
```

- line-boil：墨线每帧轻微抖动（手绘感），骨架不变形（招牌动作之一）。
- rubber-limb：四肢橡皮管般拉长弯曲，`kit.limb` 软管（招牌动作）。
- anticipate：每个大动作前的预备—停顿—发力三段。
- walk-cycle：一拍一步 + 身体起伏；难过则步子小、手臂软。
- run-windmill：跑时腿成风车、身体前倾、加速线。
- hold-chain：碎拍的停顿链本身就是表演。
- jazz-breathe：待机随爵士呼吸起伏。

## 2 实现路线
路线：手绘橡皮管动画。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.fillStyle='#F4F1E8';ctx.fillRect(0,0,W,H)` 暖白
- 身体：`kit.strokeHand(ctx,bodyPts,{color:'#0A0A0A',width:8,boil:frame,seed:1})` 抖线
- 四肢：`kit.limb(ctx,x1,y1,x2,y2,{bend:0.3,width:14,color:'#0A0A0A'})` 橡皮管
- 手套：`kit.circlePath(ctx,x,y,r);ctx.fill()` 白四指 glove
- 字幕：`kit.subtitle(ctx,['起舞',{text:'DANCE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#0A0A0A'})`
关键算法：
1. 线抖 `boil=Math.floor(t*12)%4`，`kit.strokeHand` 每帧微扰。
2. 四肢 `kit.limb` 沿控制点软管化，拉长时用 `stretch` 参数。
3. 预备三段：anticipate = 0.2s 下蹲，hold = 0.15s，发力 = 0.25s。
4. 走路帧 `frame=floor(t*12)%4`，偶数帧落画稿。
5. 呼吸 `breath=sin(t*2.5)*4*U` 身体缩放 1%。

## 3 硬常量
- 配色：暖白 #F4F1E8 · 墨 #0A0A0A · 白 #FFFFFF · 灰 #6E6A60 · 深墨 #2A2A2A（黑白手绘）。
- 线宽：身体墨线 8px · 四肢 14px · 手套描边 3px · 字幕 36px。
- 帧率与抽帧：角色一拍二 12fps；镜头一拍一 24fps；一拍 = 24fps 下偶数帧（8/10/12/16/20）。
- 字幕：年代字幕卡衬线 36px、纸白；标题白面 + 帽高 14% 粗墨描边 + 右下墨影。
- 构图：画面铺满暖白；主体占 ≥ 2/3；手套与派眼清晰；字幕压底离边 90px。

## 4 素材与降级
- 需要：无，纯代码；角色用抖线 + 软管四肢拼。
- 替身：橡皮管四肢 → kit.limb 软管；抖线 → strokeHand boil；白手套 → 白圆 + 四指；派眼 → 扇形切口。
- 最低可接受：暖白 + 抖线黑墨角色 + 软管四肢 + 白手套派眼 + 预备三段 + 字幕卡。

## 5 禁用项
- 不许平滑线（必须手绘抖线）。
- 不许刚性四肢（要橡皮管弯曲）。
- 不许动作省略预备（三段必备）。
- 不许奇数帧落拍（一拍必须偶数帧）。
- 不许彩色填充（黑白手绘）。
- 转场用 hold-chain / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——橡皮管角色爵士呼吸
```js
function shotBreathe(t){
  const C={paper:'#F4F1E8',ink:'#0A0A0A',white:'#FFFFFF'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(t*12)%4,breath=Math.sin(t*2.5)*10*U;
  const bx=W/2,by=520*U+breath;
  kit.strokeHand(ctx,[[bx-120*U,by],[bx-40*U,by-260*U],[bx+40*U,by-260*U],[bx+120*U,by]],{color:C.ink,width:8,boil:frame,seed:1});
  kit.limb(ctx,bx-70*U,by-180*U,bx-260*U,by+80*U,{bend:0.35,width:14,color:C.ink});
  kit.limb(ctx,bx+70*U,by-180*U,bx+260*U,by+80*U,{bend:-0.35,width:14,color:C.ink});
  ctx.fillStyle=C.white;ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;
  kit.circlePath(ctx,bx-260*U,by+80*U,34*U);ctx.fill();ctx.stroke();
  kit.circlePath(ctx,bx+260*U,by+80*U,34*U);ctx.fill();ctx.stroke();
  kit.circlePath(ctx,bx,by-300*U,70*U);ctx.fill();ctx.stroke();
  kit.subtitle(ctx,['起舞',{text:'DANCE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——预备—停顿—发力
```js
function shotAntic(t){
  const C={paper:'#F4F1E8',ink:'#0A0A0A',white:'#FFFFFF'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(t*12)%4;
  let dy=0;
  if(t<0.25)dy=seg(t,0,0.25)*90*U;
  else if(t<0.4)dy=90*U;
  else dy=90*U*(1-ease.outCubic(seg(t,0.4,0.7)))-ease.outCubic(seg(t,0.4,0.7))*160*U;
  const bx=W/2,by=560*U+dy;
  kit.strokeHand(ctx,[[bx-100*U,by],[bx-30*U,by-240*U],[bx+30*U,by-240*U],[bx+100*U,by]],{color:C.ink,width:8,boil:frame,seed:2});
  kit.limb(ctx,bx-60*U,by-160*U,bx-220*U,by-20*U-dy*0.5,{bend:0.4,width:14,color:C.ink});
  kit.limb(ctx,bx+60*U,by-160*U,bx+220*U,by-20*U-dy*0.5,{bend:-0.4,width:14,color:C.ink});
  ctx.fillStyle=C.white;ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;
  kit.circlePath(ctx,bx,by-280*U,64*U);ctx.fill();ctx.stroke();
  kit.subtitle(ctx,['预备',{text:'ANTIC',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：暖白 #F4F1E8、墨 #0A0A0A、招牌动作 rubber-limb、转场 hold-chain。
- 相容：50s 卡通（平涂）、漫画分格（墨线）、科幻卡通（粗黑线）。
- 融合做法：对方 palette 带暖白 #F4F1E8；相邻镜 transitions 用 hold-chain 或 cut；橡皮管镜与对方墨线镜交替。
- 不能混：霓虹、水彩、赛璐璐光效——手绘抖线遇光效就破。

## 8 自检清单
- [ ] 黑白手绘、粗墨抖线、白四指手套、派形眼、橡皮管四肢
- [ ] 每个大动作有预备—停顿—发力三段
- [ ] 走一拍一步、跑腿成风车身体前倾、待机爵士呼吸
- [ ] 一拍落在偶数帧、角色 12fps 镜头 24fps
- [ ] 字幕卡纸白衬线、标题白面粗描边墨影、主体占 2/3
- [ ] 转场用 hold-chain/cut，无交叉淡化
