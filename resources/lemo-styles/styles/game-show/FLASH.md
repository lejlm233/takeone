# 综艺节奏扁平（game-show）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
扁平矢量的节奏综艺：玩偶式角色踩着固定节拍跳，画面和声音共用一张 (bar, beat) 表，每回合用巨型判定字收尾。
对照 posters/game-show.webp，像不像看这 5 条：
1. 正面对称舞台，背景一个色相加同色斜条铺满四边；左右角色站在深色地带上，舞台框出血到画边。
2. 角色和大道具是 8px 近黑描边加 10 到 14px 硬偏移投影；没有渐变、模糊、纹理和软阴影。
3. 巨型判定字在中上，字高至少 18% 画幅短边，白或黄填充加 14% 墨描边；一个回合只留一个判定字。
4. 所有事件落在 (bar, beat) 格点或半拍、四分之一拍细分；待机每拍跳 8 到 30px，邻位反拍。
5. 换场是小节线硬切加极短白闪；东西要么已在、要么 pop 出来，没有缓慢淡入和溶解。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'game-show',
  palette: ['#684FB7', '#FC5A5B', '#FFF4D6', '#281D55', '#FFD84D', '#7FE3C0'],
  type: ['Arial Black', 'Microsoft YaHei', 'Georgia'],
  subtitle: 'bottom-center, 40px CN + 26px EN, cream card, ink stroke, 不折行',
  moves: ['beat-hop', 'round-card', 'judge-stamp', 'call-response', 'stage-cut'],
  signature: 'judge-stamp',
  transitions: ['cut', 'white-flash', 'stage-cut'],
};
```

- beat-hop：每拍一次 8 到 30px 抛物线小跳，邻位错到反拍形成波纹。
- round-card：回合卡从画外缓入并正好落在自己那拍，back 过冲，14px 硬投影。
- judge-stamp：巨型判定字砸在中上，缩放过冲，落拍配一次短冲击。
- call-response：左半场丢出提示，右半场半拍后接住，加速靠细分不靠提速。
- stage-cut：小节线硬切加一帧白闪，淡出只留给片尾。

## 2 实现路线
路线：扁平角色。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 舞台：`ctx.fillStyle='#684FB7';ctx.fillRect(0,0,W,H)` 单色相加同色斜条
- 地带：`kit.rectPath(ctx,0,800*U,W,280*U)` 深墨压住角色脚下
- 道具：`kit.flatShadow(ctx,c=>kit.roundRectPath(c,x,y,w,h,r),{dx:14,dy:14})`
- 角色：`kit.circlePath(ctx,x,y,r)` 平色填充加 8px 墨描边
- 判定字：`kit.font(150,kit.FONT.display,900)` 配 `ctx.strokeText` 和 `ctx.fillText`
关键算法：
1. 把每个事件写成 (bar, beat, sub) 三元组，半拍用 0.5，四分之一拍用 0.25 表示。
2. 待机跳跃用 `Math.max(0,Math.sin(t*Math.PI*4))` 这类纯函数，邻位相位差半拍。
3. 出现用 `ease.outBack`，消失用 `ease.inCubic`，没有 alpha 渐变淡入。
4. 硬投影用 `kit.flatShadow` 同形状偏移，贴纸 10px、卡片 14px；不许 `shadowBlur`。
5. 换场在小节线 cut 加一帧白闪；同一帧多次冲击的缩放总和不超过 0.06。

## 3 硬常量
- 配色：场地紫 #684FB7 · 命中红 #FC5A5B · 奶油 #FFF4D6 · 近黑墨 #281D55 · 金黄 #FFD84D · 薄荷 #7FE3C0。
- 线宽：角色与大道具 8px · 小部件 6px · 圆角 20px · 贴纸投影 10px · 卡片投影 14px · 字幕描边为字号 14%。
- 帧率与抽帧：按 (bar, beat) 定位；待机每拍一跳、邻位反拍；拍间事件只能落在 0.5 或 0.25 拍上。
- 字幕：白或黄填充，墨色描边画在填充之下；中文 40px、英文 26px；横幅不超过 20 汉字，停留不低于 max(1.8s, 台词加 0.6s)。
- 构图：舞台铺满四边；角色站在下 26% 画高，单个角色高 15% 到 20% 画幅；判定字居中偏上、高 18% 短边。
- 冲击：单拍跳跃 8 到 30px；受击阻尼抖动 0.35s；一次镜头冲击缩放 0.8% 到 5%。

## 4 素材与降级
- 需要：无，纯代码；真人只做通用剪影替身，不写品牌和 logo。
- 替身：音画同步 -> 事件表加 `seg(t,a,b)`；玩偶角色 -> 圆头加圆角身体的扁平图元；白闪 -> 一帧白色矩形。
- 最低可接受：紫舞台加斜条 + 硬投影玩偶 + 回合卡 + 中上巨型判定字 + 硬切白闪。

## 5 禁用项
- 不许渐变、模糊、纹理、软阴影；深度只能靠硬偏移投影。
- 不做微游戏轰炸：不要计时器，不要每三秒一个动词，不要每回合换画风。
- 不许缓慢淡入、不许溶解；换场只许硬切加白闪，淡出只留片尾。
- 相邻回合不许共用色相；角色身体色不许与脚下背景同色相。
- 不许把真实产品或 logo 当角色；名牌写虚构名称。
- 状态不许跨帧累积，`render(t)` 必须是 t 的纯函数。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——回合卡飞入，两人踩拍待机
```js
function shotRoundCard(t) {
  const C={purple:'#684FB7',red:'#FC5A5B',cream:'#FFF4D6',dark:'#281D55',yellow:'#FFD84D',mint:'#7FE3C0'};
  ctx.fillStyle=C.purple;ctx.fillRect(0,0,W,H);
  ctx.save();ctx.strokeStyle='#6951B9';ctx.lineWidth=28*U;for(let i=-6;i<12;i++){ctx.beginPath();ctx.moveTo(i*220*U,H);ctx.lineTo(i*220*U+520*U,0);ctx.stroke();}ctx.restore();
  ctx.fillStyle=C.dark;kit.rectPath(ctx,0,800*U,W,280*U);ctx.fill();
  const card=snap(seg(t,0.1,0.7));
  ctx.save();ctx.translate(W/2,300*U);ctx.scale(0.7+0.3*card,0.7+0.3*card);ctx.translate(-W/2,-300*U);
  kit.flatShadow(ctx,c=>kit.roundRectPath(c,620*U,160*U,680*U,190*U,22*U),{dx:14*U,dy:14*U,color:C.dark,alpha:1});
  ctx.fillStyle=C.cream;kit.roundRectPath(ctx,620*U,160*U,680*U,190*U,22*U);ctx.fill();
  ctx.strokeStyle=C.dark;ctx.lineWidth=8*U;kit.roundRectPath(ctx,620*U,160*U,680*U,190*U,22*U);ctx.stroke();
  ctx.font=kit.font(72*U,kit.FONT.display,900);ctx.textAlign='center';ctx.fillStyle=C.dark;ctx.fillText('ROUND 01',960*U,285*U);ctx.restore();
  const hop=20*U*Math.max(0,Math.sin(t*Math.PI*4));
  for(let i=0;i<2;i++){const x=(620+i*680)*U,y=760*U-hop;kit.flatShadow(ctx,c=>kit.circlePath(c,x,y,80*U),{dx:12*U,dy:12*U,color:C.dark,alpha:1});ctx.fillStyle=i?C.mint:C.red;kit.circlePath(ctx,x,y,80*U);ctx.fill();ctx.strokeStyle=C.dark;ctx.lineWidth=8*U;kit.circlePath(ctx,x,y,80*U);ctx.stroke();}
  const s=ease.outBack(seg(t,1.8,2.3));
  ctx.save();ctx.translate(W/2,540*U);ctx.scale(s,s);ctx.font=kit.font(150*U,kit.FONT.display,900);ctx.textAlign='center';ctx.lineWidth=22*U;ctx.strokeStyle=C.dark;ctx.strokeText('过关',0,0);ctx.fillStyle=C.yellow;ctx.fillText('过关',0,0);ctx.restore();
  kit.subtitle(ctx,['第一回合',{text:'ROUND ONE',size:26}],{x:660*U,y:H-120*U,w:700*U,size:40,bg:C.cream,color:C.dark});
}
```
### 例 2：招牌镜头——对答命中，判定字砸中舞台
```js
function shotJudgeStamp(t) {
  const C={purple:'#684FB7',red:'#FC5A5B',cream:'#FFF4D6',dark:'#281D55',yellow:'#FFD84D'};
  ctx.fillStyle=C.purple;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.dark;ctx.fillRect(0,0,W/2,H);
  ctx.save();ctx.strokeStyle=C.red;ctx.lineWidth=16*U;for(let i=0;i<8;i++){ctx.beginPath();ctx.moveTo(i*130*U,0);ctx.lineTo(i*130*U+260*U,H);ctx.stroke();}ctx.restore();
  ctx.fillStyle=C.dark;kit.rectPath(ctx,0,820*U,W,260*U);ctx.fill();
  const call=snap(seg(t,0.3,0.9)),x=(520+call*120)*U;
  kit.flatShadow(ctx,c=>kit.circlePath(c,x,690*U,76*U),{dx:12*U,dy:12*U,color:C.dark,alpha:1});
  ctx.fillStyle=C.yellow;kit.circlePath(ctx,x,690*U,76*U);ctx.fill();ctx.strokeStyle=C.dark;ctx.lineWidth=8*U;kit.circlePath(ctx,x,690*U,76*U);ctx.stroke();
  const s=ease.outBack(seg(t,1.6,2.2));
  ctx.save();ctx.translate(W/2,520*U);ctx.scale(s,s);ctx.font=kit.font(190*U,kit.FONT.display,900);ctx.textAlign='center';ctx.lineWidth=28*U;ctx.strokeStyle=C.dark;ctx.strokeText('PERFECT',0,0);ctx.fillStyle=C.yellow;ctx.fillText('PERFECT',0,0);ctx.restore();
  for(let r=0;r<2;r++){ctx.strokeStyle=C.cream;ctx.lineWidth=6*U;ctx.beginPath();ctx.arc(W/2,520*U,(300+r*140)*U*seg(t,2.2,3.0),0,TAU);ctx.stroke();}
  kit.subtitle(ctx,['对答命中',{text:'CALL AND ANSWER',size:26}],{x:660*U,y:H-120*U,w:700*U,size:40,bg:C.cream,color:C.dark});
}
```

## 7 融合接口
- 可借出：命中红 #FC5A5B、金黄 #FFD84D、Arial Black、动作 judge-stamp、转场 white-flash。
- 相容：纸片立体书、瑞士网格排版、文字闪切；对方出纸质感或字卡，本风格出节拍和判定字。
- 融合做法：相邻镜用 cut 或 white-flash；共享一个色值或字体，换风格的那一拍同时落一个判定字。
- 不能混：慢揭示 keynote、手绘肌理背景、渐变光效、真实品牌 UI；扁平节拍一被软化就不像。

## 8 自检清单
- [ ] 全片没有渐变、模糊、纹理和软阴影，深度只靠硬偏移投影
- [ ] 角色与大道具 8px 描边，小部件 6px，投影 10 到 14px
- [ ] 场景背景、花纹、回合卡同色相，相邻回合不同色相
- [ ] 待机每拍跳 8 到 30px，邻位反拍；出现用 back，消失用 ease-in
- [ ] 判定字居中偏上、高 18% 短边，白或黄填充加粗墨描边
- [ ] 每个事件能读出 (bar, beat) 坐标，拍间事件落在 0.5 或 0.25 拍
- [ ] 换场全是硬切加白闪，没有溶解和缓慢淡入
- [ ] 字幕不超 20 汉字，停留不低于 1.8s，判定字一眼读完
