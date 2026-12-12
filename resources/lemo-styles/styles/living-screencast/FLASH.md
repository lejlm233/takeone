# 活体实机录屏（living-screencast）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
用 2D 重画的真实界面在高分辨率里演产品，一只大方像素吉祥物站在元素顶边上，把软件正在做的事表演出来。
对照 posters/living-screencast.webp，像不像看这 5 条：
1. 界面完全跟随产品自己的浅/深主题（重画成 2D 界面元素：面板、按钮、光标、列表），吉祥物保留产品/品牌色或一个界面绝不出现的饱和色。
2. 吉祥物是大方像素角色、站在界面元素的顶边上（不是浮在空中），把软件正在做的事用身体表演出来。
3. 浮层（章节胶囊、按键 HUD、字幕胶囊）中性磨砂玻璃，最多一个取自产品的强调色。
4. 30fps；UI 一拍一；吉祥物位置吸附到半像素/像素网格，动作自带阶梯感。
5. 界面占画面 2/3 以上、铺满当背景；吉祥物站元素顶边居中；字幕胶囊底部停留 ≥ max(1.8s,台词+0.6s)。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'living-screencast',
  palette: ['#F5F6F8', '#2B3440', '#5B7CFA', '#8A93A0', '#1E2430'],
  type: ['Arial', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'frosted caption pill, 32px, neutral, one product accent max',
  moves: ['ui-redraw', 'mascot-stand', 'grid-snap', 'act-out', 'hud-capsule', 'cursor-guide'],
  signature: 'act-out',
  transitions: ['cut', 'hud-capsule', 'ui-redraw'],
};
```

- ui-redraw：真实界面重画成 2D 高分辨率元素（招牌动作之一）。
- mascot-stand：大方像素吉祥物站在界面元素顶边上。
- grid-snap：吉祥物位置吸附像素网格，自带阶梯感。
- act-out：吉祥物用身体表演软件在做什么（招牌动作）。
- hud-capsule：章节胶囊/按键 HUD/字幕胶囊磨砂玻璃浮层。
- cursor-guide：光标引导视线到被操作元素。

## 2 实现路线
路线：屏幕界面（实机录屏重画）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 界面底：`ctx.fillStyle='#F5F6F8';ctx.fillRect(0,0,W,H)` 产品浅/深主题
- 界面元素：`kit.roundRectPath(ctx,x,y,w,h,10)` 面板/按钮/列表
- 吉祥物：`kit.rectPath` 大方像素块 + 眼睛 + 四肢
- 吸附：`const x=Math.round(v/8)*8` 半像素网格
- 胶囊：`kit.subtitle(ctx,[…],{radius:40,bg:'rgba(139,147,160,0.4)'})` 磨砂
关键算法：
1. 界面 2D 重画：面板/按钮/光标按产品主题色，不用真实截图。
2. 吉祥物站位：脚底 y = 元素顶边 y，吸附 `Math.round(v/8)*8`。
3. act-out：吉祥物随软件动作倾斜/跳/推，表演正在发生的事。
4. 浮层磨砂胶囊，最多一个产品强调色。
5. 30fps，UI 一拍一，吉祥物阶梯感。

## 3 硬常量
- 配色：界面 #F5F6F8 · 深面板 #2B3440 · 产品蓝 #5B7CFA · 灰 #8A93A0 · 深底 #1E2430（示例主题）。
- 线宽：圆角 10px · 像素块吸附 8px 网格 · 胶囊圆角 40px · 字幕 32px。
- 帧率与抽帧：30fps；UI 一拍一；吉祥物位置吸附网格自带阶梯感。
- 字幕：磨砂胶囊 32px，停留 ≥ max(1.8s,台词+0.6s)；按键 HUD 用产品强调色一处。
- 构图：界面铺满占 ≥ 2/3；吉祥物站元素顶边居中；胶囊底部不盖主体。

## 4 素材与降级
- 需要：无，纯代码（真实产品界面参考可由用户提供）。
- 替身：真实界面 → 2D 重画面板按钮；吉祥物 → 大方像素块 + 眼 + 四肢；磨砂 → 半透明圆角胶囊。
- 最低可接受：2D 界面 + 大方像素吉祥物站顶边 + 表演动作 + 磨砂字幕胶囊 + 网格吸附。

## 5 禁用项
- 不许吉祥物浮空（站元素顶边）。
- 不许吉祥物平滑插值（吸附像素网格阶梯感）。
- 不许浮层用多个强调色（最多一个产品色）。
- 不许用真实截图当默认（2D 重画）。
- 不许界面抽帧乱（UI 一拍一 30fps）。
- 转场用胶囊/界面重画，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——吉祥物站在界面元素顶边
```js
function shotStand(t){
  const C={ui:'#F5F6F8',panel:'#2B3440',brand:'#5B7CFA',gray:'#8A93A0'};
  ctx.fillStyle=C.ui;ctx.fillRect(0,0,W,H);
  kit.roundRectPath(ctx,180*U,420*U,1560*U,520*U,16*U);ctx.fillStyle=C.panel;ctx.fill();
  for(let i=0;i<4;i++){kit.roundRectPath(ctx,240*U,(480+i*100)*U,900*U,64*U,10*U);ctx.fillStyle='#3A4452';ctx.fill();}
  const topY=420*U, snapX=Math.round((720*U+t*180*U)/8)*8;
  kit.rectPath(ctx,snapX,topY-128*U,96*U,128*U);ctx.fillStyle=C.brand;ctx.fill();
  ctx.fillStyle='#FFFFFF';ctx.fillRect(snapX+24*U,topY-100*U,16*U,16*U);ctx.fillRect(snapX+60*U,topY-100*U,16*U,16*U);
  kit.roundRectPath(ctx,600*U,80*U,720*U,80*U,40*U);ctx.fillStyle='rgba(138,147,160,0.45)';ctx.fill();
  kit.subtitle(ctx,['正在整理列表',{text:'SORTING',size:24}],{x:640*U,y:96*U,w:640*U,size:32,bg:null,color:'#FFFFFF'});
}
```
### 例 2：招牌镜头——表演软件在做的事
```js
function shotAct(t){
  const C={ui:'#1E2430',panel:'#2B3440',brand:'#5B7CFA'};
  ctx.fillStyle=C.ui;ctx.fillRect(0,0,W,H);
  kit.roundRectPath(ctx,160*U,460*U,1600*U,480*U,16*U);ctx.fillStyle=C.panel;ctx.fill();
  const k=snap(seg(t,0.2,0.8)),jump=Math.round((1-k)*120*U/8)*8;
  ctx.save();ctx.translate(900*U,460*U-jump);ctx.rotate((1-k)*0.15);
  kit.rectPath(ctx,-56*U,-150*U,112*U,150*U);ctx.fillStyle=C.brand;ctx.fill();
  ctx.fillStyle='#FFFFFF';ctx.fillRect(-34*U,-124*U,16*U,16*U);ctx.fillRect(18*U,-124*U,16*U,16*U);
  kit.limb(ctx,-40*U,-40*U,-110*U,-90*U,{color:C.brand,width:16*U,bend:0.2});
  ctx.restore();
  kit.subtitle(ctx,['一键归位',{text:'SNAP INTO PLACE',size:24}],{x:560*U,y:H-120*U,w:800*U,size:32,bg:'rgba(138,147,160,0.45)',color:'#FFFFFF',radius:40});
}
```

## 7 融合接口
- 可借出：产品蓝 #5B7CFA、字体 Arial、招牌动作 act-out、转场 hud-capsule。
- 相容：科幻全息（HUD界面）、实时倒计时（界面读数）、微游戏快闪（像素角色）。
- 融合做法：对方 palette 带 #1E2430；相邻镜 transitions 用 hud-capsule 或 cut；录屏镜与对方界面镜交替。
- 不能混：水彩、油画厚涂、赛璐璐——2D 界面一遇手绘笔触就破。

## 8 自检清单
- [ ] 界面 2D 重画跟随产品主题，不用真实截图
- [ ] 大方像素吉祥物站界面元素顶边，不浮空
- [ ] 吉祥物吸附像素网格，动作自带阶梯感
- [ ] 吉祥物用身体表演软件正在做的事
- [ ] 浮层磨砂胶囊最多一个产品强调色
- [ ] 30fps UI 一拍一，字幕胶囊停留够读
