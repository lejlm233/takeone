# 80 年代赛璐璐动画（cel-anime-80s）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
四层相叠的日本 OVA 手工赛璐璐：喷绘背景板上贴平涂双色赛璐璐，透光霓虹从画面里穿出来，一拍二演出，最后像 80 年代末录像带在显像管上播。
对照 posters/cel-anime-80s.webp，像不像看这 5 条：
1. 四层相叠：喷绘背景 + 平涂双色角色 + 霓虹透光层 + VHS 颗粒/扫描线；角色只有 2 色 + 墨线，无渐变。
2. 霓虹从画面里穿出（粉 #FA4965 / 紫 #78276A / 浅粉 #E896D7），带柔光晕压在赛璐璐上，不铺满整屏。
3. 角色一拍二 12fps，表演细节（眨眼/口型）一拍三 8fps，镜头/扫光/雨一拍一 24fps；镜头抽帧会抖。
4. 字幕奶油黄 #F6E7C8 + 粗深色描边 + 柔阴影，压底上方约 96px；一人一色 + 小方框说话人标签。
5. 整片带 VHS 味：扫描线、轻微色边、光斑；角色占画面 1/3 以上、胸像构图，背景铺满无留白。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'cel-anime-80s',
  palette: ['#F6E7C8', '#241A2E', '#FA4965', '#78276A', '#E896D7'],
  type: ['Arial Narrow', 'Microsoft YaHei', 'Arial'],
  subtitle: 'cream on thick dark outline, 50px, soft shadow, 96px above bottom',
  moves: ['cel-slide', 'neon-bleed', 'blink-on-threes', 'rain-loop', 'vhs-jitter', 'lens-flare'],
  signature: 'cel-slide',
  transitions: ['cut', 'lens-flare', 'neon-bleed'],
};
```

- cel-slide：赛璐璐层在喷绘背景上平移，边缘硬、层间无柔化（招牌动作）。
- neon-bleed：霓虹光从画面里透出、柔晕压在色块上，随节拍呼吸。
- blink-on-threes：眨眼/口型一拍三 8fps 步进，其余动作 12fps。
- rain-loop：雨/光斑一拍一循环，不参与角色抽帧。
- vhs-jitter：扫描线 + 轻微横向色边抖动，模拟录像带。
- lens-flare：光斑镜面扫过做转场，带霓虹色。

## 2 实现路线
路线：扁平角色（赛璐璐）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 喷绘背景：`ctx.fillStyle='#78276A';ctx.fillRect(0,0,W,H)` 平涂色带 + 硬边射线
- 赛璐璐角色：`kit.polyPath(ctx,pts)` 双色平涂 + `ctx.stroke()` 墨线
- 霓虹：`kit.glowStroke(ctx,c=>kit.circlePath(c,x,y,r),{color:'#FF9CE0',blur:24})`
- VHS：`kit.scanlines(ctx,W,H,{gap:5*U,alpha:0.1,color:'#000000'})`
- 字幕：`kit.subtitle(ctx,[…],{color:'#F6E7C8',size:50,bg:'rgba(36,26,46,0.8)'})`
关键算法：
1. 四层顺序固定：背景 → 角色 → 霓虹 → VHS 颗粒，霓虹在角色之上、VHS 最上。
2. 角色抽帧 `stepped(t,12)`，眨眼 `stepped(t,8)`，镜头扫光走连续 t。
3. 双色：主体色 + 一档暗部色（硬边分界），墨线 `lineWidth=8*U` 压边。
4. 霓虹用 `kit.glowStroke` 多 pass 出柔晕，亮度随 `pulse(t,...)`。
5. 扫描线常挂最上层，色边用轻微 RGB 偏移画两遍。

## 3 硬常量
- 配色：奶油黄 #F6E7C8 · 深紫墨 #241A2E · 霓虹粉 #FA4965 · 背景紫 #78276A · 浅粉 #E896D7（取自海报）。
- 线宽：角色墨线 8px · 字幕描边 6px · 霓虹光晕 blur 24px。
- 帧率与抽帧：角色 12fps 一拍二；眨眼/口型 8fps 一拍三；镜头/扫光/雨/霓虹 24fps 一拍一。
- 字幕：奶油黄 + 粗深描边 + 柔阴影，50px，压底上方 96px，说话人小方框标签，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：角色胸像占画面 ≥ 1/3、居中；背景铺满无留白；霓虹在角色一侧不盖脸；字幕区底 96px 不被压。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：喷绘背景 → 平涂色带 + 硬边射线；角色 → 多边形双色平涂 + 墨线；VHS → 扫描线 + 色边 + 颗粒。
- 最低可接受：四层顺序 + 双色墨线角色 + 霓虹柔晕 + 一拍二 + VHS 扫描线 + 奶油黄描边字幕。

## 5 禁用项
- 不许角色用渐变或三色以上，赛璐璐是双色平涂 + 墨线。
- 不许镜头抽帧（会读成抖动），镜头/雨/霓虹 24fps 连续。
- 不许霓虹铺满整屏、盖住脸。
- 不许字幕无描边或贴底（要奶油黄粗描边 + 底上方 96px）。
- 不许柔化层间边界，赛璐璐层边缘是硬的。
- 转场用光斑/霓虹透出，不用交叉淡化与黑场。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——平涂赛璐璐与霓虹透出
```js
function shotCel(t){
  const C={cream:'#F6E7C8',ink:'#241A2E',pink:'#FA4965',violet:'#78276A'};
  ctx.fillStyle=C.violet;ctx.fillRect(0,0,W,H);
  for(let i=0;i<7;i++){ctx.fillStyle=i%2?'#8E3A78':'#5C2450';ctx.fillRect(i*280*U-100*U,0,140*U,H);}
  const dx=lerp(0,120*U,seg(t,0.2,1.2));
  ctx.save();ctx.translate(dx,0);
  const body=[[700*U,300*U],[980*U,300*U],[1040*U,820*U],[660*U,820*U]];
  ctx.fillStyle=C.pink;kit.polyPath(ctx,body);ctx.fill();
  ctx.lineWidth=8*U;ctx.strokeStyle=C.ink;kit.polyPath(ctx,body);ctx.stroke();
  ctx.fillStyle=C.cream;kit.circlePath(ctx,840*U,420*U,80*U);ctx.fill();
  ctx.restore();
  kit.glowStroke(ctx,c=>kit.circlePath(c,1500*U,300*U,60*U),{color:'#FF9CE0',width:6*U,blur:24*U,passes:2});
  kit.scanlines(ctx,W,H,{gap:5*U,alpha:0.1,color:'#000000'});
  kit.subtitle(ctx,['平涂赛璐璐',{text:'CEL LAYER',size:26}],{x:610*U,y:H-96*U,w:700*U,size:50,bg:'rgba(36,26,46,0.8)',color:C.cream});
}
```
### 例 2：招牌镜头——眨眼一拍三与雨循环
```js
function shotBlink(t){
  const C={cream:'#F6E7C8',ink:'#241A2E',pink:'#FA4965'};
  ctx.fillStyle='#3A2350';ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.pink;kit.roundRectPath(ctx,620*U,240*U,680*U,620*U,40*U);ctx.fill();
  const step=stepped(t,8);
  ctx.fillStyle=C.cream;
  if(step%3===0)ctx.fillRect(760*U,470*U,120*U,10*U);
  else{kit.circlePath(ctx,820*U,475*U,55*U);ctx.fill();}
  ctx.lineWidth=8*U;ctx.strokeStyle=C.ink;kit.roundRectPath(ctx,620*U,240*U,680*U,620*U,40*U);ctx.stroke();
  for(let i=0;i<30;i++){const x=(i*97+t*180)%W,y=(i*151)%H;ctx.fillStyle='rgba(255,255,255,0.35)';ctx.fillRect(x,y,2*U,26*U);}
  kit.scanlines(ctx,W,H,{gap:5*U,alpha:0.1,color:'#000000'});
  kit.subtitle(ctx,['眨眼一拍三',{text:'BLINK ON THREES',size:26}],{x:610*U,y:H-96*U,w:700*U,size:50,bg:'rgba(36,26,46,0.8)',color:C.cream});
}
```

## 7 融合接口
- 可借出：霓虹粉 #FA4965、窄体 Arial Narrow、招牌动作 cel-slide、转场 lens-flare。
- 相容：科幻情景喜剧卡通、50s 扁平卡通、橡皮管卡通（扁平角色同源）。
- 融合做法：对方 palette 带 #241A2E 墨色；相邻镜 transitions 用 lens-flare 或 cut；赛璐璐镜与对方角色镜交替。
- 不能混：水彩、油画厚涂、写实摄影——双色墨线一遇软质感就破。

## 8 自检清单
- [ ] 四层顺序：背景→角色→霓虹→VHS，层间边界硬
- [ ] 角色双色平涂 + 墨线，无渐变三色以上
- [ ] 角色 12fps、眨眼 8fps、镜头雨霓虹 24fps 连续
- [ ] 霓虹柔晕只一侧不盖脸，随节拍呼吸
- [ ] 扫描线 + 色边常挂，VHS 味足
- [ ] 字幕奶油黄粗描边 + 底上方 96px，说话人标签
