# 暗色科技发布（dark-keynote）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
把界面当主角的发布片：近黑舞台、48px 发丝网格、一束柔光、一个品牌强调色，一切落在网格与拍点上。
对照 posters/dark-keynote.webp，像不像看这 5 条：
1. 舞台近黑 #07080D、四角压暗 50~55%、顶部中央径向提亮；中性色一律偏蓝不偏暖棕；网格 48px 白 ~3%、每第 4 条 ~6%，不加颗粒。
2. 强调色全片只准一个（示例电紫 #8B7CFF），只出现在主角/CTA/关键数字；两个东西同时是强调色就有一个错了。
3. 表面三档抬升暗面 + 1px 描边（~8% 白）+ 1px 内侧顶高光 + 柔投影；问题色只在问题存在期间出现。
4. 一屏一句话、超大数字独占一屏不压字幕；24fps 一拍一，动作提前一拍起落在拍上，`back` s≈1.3 一次小过冲即稳。
5. 字幕是底部居中 toast：深色半透胶囊 + 1px 亮边 + 柔投影 + 小强调色说话点，40px，0.16s 上浮淡入。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'dark-keynote',
  palette: ['#07080D', '#0F0F17', '#8B7CFF', '#B8BCC8', '#FFFFFF'],
  type: ['Arial', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'bottom-center toast, 40px, 深色胶囊 + 亮边 + 强调色说话点',
  moves: ['card-snap', 'cursor-blink', 'light-sweep', 'ui-expand', 'number-reveal', 'grid-return'],
  signature: 'card-snap',
  transitions: ['cut', 'expand', 'match-cut'],
};
```

- card-snap：卡片沿弯曲路径飞回 48px 网格，快出 + 一次小过冲即稳，同类同向不相交（招牌动作）。
- cursor-blink：光标当节拍器，眨眼落在拍上；它打出字就是主角。
- light-sweep：柔光带扫过，只有被照到的像素亮起，glint ≤ 20%、单次 ≤ 1.3s、不留死黑。
- ui-expand：界面元素展开入画/画面收进元素，展开提前一帧起使拍点那帧已 80% 打开。
- number-reveal：超大数字独占一屏，字距 −4.5%，出现靠放大回弹不靠淡入。
- grid-return：网格在落位前一直不可见，卡片落定才显一次，强调色闪一下。

## 2 实现路线
路线：屏幕界面（发布舞台）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 舞台：`kit.vignette(ctx,W,H,{strength:0.5,color:'#000000'})` + 顶部径向提亮渐变
- 网格：`kit.rectPath(ctx,x,y,48*U,48*U)` 画发丝线，白 ~3% 每第 4 条 ~6%
- 表面：`kit.roundRectPath(ctx,x,y,w,h,10*U)` 填暗面 + `kit.flatShadow` 柔投影 + 1px 描边
- 卡片飞回：`tween(t,keys)` 沿弯曲路径，同类同向不相交，落位 `back` 过冲一次
- 光扫：`kit.withClip` + 横向渐变条，只提亮经过的像素
关键算法：
1. 网格常量 48px；所有卡片中心吸附到 `round(x/48)*48`，落位前网格 alpha=0。
2. 缓动只用 `back`（过冲一次 s≈1.3）与线性；生成动作 0.2~0.3s、蓄势 ≥ 8 帧、接触 2 帧。
3. 舞台与网格不自己动，只有相机移动它们；2.5D 相机 `s=1/(1/zoom−z)`，近镜头随放大虚。
4. 光扫用 `kit.withClip` 裁一条横向软渐变，blend 提亮；绝不做硬白反光贴纸。
5. 问题色在转折帧 `alpha=seg(t,turn,turn+0.1)*(1-seg(t,after...))` 之后归零不再回来。

## 3 硬常量
- 配色：舞台 #07080D · 抬升面 #0F0F17 · 强调紫 #8B7CFF · 次字 #B8BCC8 · 主字 #FFFFFF（取自海报）。
- 线宽：网格发丝 1px（白 3%/第4条 6%）· 表面描边 1px · toast 亮边 1px。
- 帧率与抽帧：24fps 一拍一不跳帧不沸腾；动作提前一拍起落拍，过冲一次。
- 字幕：底部居中 toast 深色胶囊 + 1px 亮边 + 柔投影 + 强调说话点，40px，0.16s 上浮；≥ max(1.8s,台词+0.6s)。
- 构图：48px 网格；超大数字独占一屏（字距 −4.5%）；一屏一句话；主体 ≥ 视口高 1/3。
- 停留：超大数字/toast 停 ≥ max(1.8s, 台词+0.6s)，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：软件 UI → 代码画的圆角窗口/通知卡/文件图标/列表行；产品渲染 → 程序化 UI 不用实体产品；柔光 → 径向渐变 + 光扫条；柔投影 → `kit.softShadow`。
- 最低可接受：近黑舞台 + 48px 网格 + 抬升表面 + 单一强调色 + 超大数字 + toast 字幕。

## 5 禁用项
- 不是玻璃质感产品渲染、不是录屏（真实系统应用）、不是全息 HUD（扫描线）、不是图表片（要一个数字不要图表）。
- 窗口不许红黄绿三色按钮、菜单栏、Dock；不许两个元素同时强调色。
- 问题色转折后不许再出现；次级色相只当运动拖尾不上静态 UI。
- 不许漂浮正弦漂移；消失必须被设计（逐拍收回/CRT 关成点）不许只是淡出。
- 舞台网格不许自己动只有相机动；转场不许淡入淡出空帧；光扫 glint ≤ 20% 不硬白。
- 透视旋转不许半透明画布切条（出竖缝），先投不透明面再屏幕空间打光。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——光标眨眼当拍，卡片一拍飞回网格
```js
function shotSnap(t) {
  const C={stage:'#07080D',face:'#0F0F17',accent:'#8B7CFF',sub:'#B8BCC8',white:'#FFFFFF'};
  ctx.fillStyle=C.stage; ctx.fillRect(0,0,W,H);
  kit.vignette(ctx,W,H,{strength:0.5,color:'#000000'});
  const glow=ctx.createRadialGradient(960*U,0,0,960*U,0,900*U);
  glow.addColorStop(0,'rgba(139,124,255,0.12)'); glow.addColorStop(1,'rgba(139,124,255,0)');
  ctx.fillStyle=glow; ctx.fillRect(0,0,W,H);
  ctx.strokeStyle='rgba(255,255,255,0.03)'; ctx.lineWidth=1;
  for(let x=0;x<W;x+=48*U){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
  for(let y=0;y<H;y+=48*U){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke();}
  const k=snap(seg(t,0.6,1.0));
  for(let i=0;i<4;i++){
    const tx=(480+i*300)*U, ty=600*U, x=lerp(200*U+tx,tx,k), y=lerp(200*U+ty,ty,k);
    kit.softShadow(ctx,c=>kit.roundRectPath(c,x,y,240*U,150*U,10*U),{dy:8*U,blur:14*U,alpha:0.3});
    kit.roundRectPath(ctx,x,y,240*U,150*U,10*U); ctx.fillStyle=C.face; ctx.fill();
    ctx.lineWidth=1; ctx.strokeStyle='rgba(255,255,255,0.08)'; ctx.stroke();
  }
  const blink=Math.floor(t*2)%2===0;
  ctx.fillStyle=C.accent; ctx.fillRect(150*U,300*U,3*U,34*U*(blink?1:0.2));
  kit.textReveal(ctx,'一杯咖啡的能量',150*U,220*U,snap(seg(t,0.2,0.8)),{size:72,color:C.white,family:kit.FONT.display});
  kit.subtitle(ctx,['卡回网格',{text:'BACK ON GRID',size:26}],{x:660*U,y:H-120*U,w:600*U,size:40,bg:'rgba(7,8,13,0.85)',color:C.white});
}
```
### 例 2：招牌镜头——光带扫过，只有被照到的像素亮起
```js
function shotSweep(t) {
  const C={stage:'#07080D',face:'#0F0F17',accent:'#8B7CFF',white:'#FFFFFF'};
  ctx.fillStyle=C.stage; ctx.fillRect(0,0,W,H); kit.vignette(ctx,W,H,{strength:0.5,color:'#000000'});
  const sx=-400*U+snap(seg(t,0.2,1.3))*2600*U;
  for(let i=0;i<5;i++){
    const x=(280+i*300)*U, y=420*U;
    kit.roundRectPath(ctx,x,y,240*U,220*U,10*U); ctx.fillStyle=C.face; ctx.fill(); ctx.lineWidth=1; ctx.strokeStyle='rgba(255,255,255,0.08)'; ctx.stroke();
  }
  kit.withClip(ctx,c=>{for(let i=0;i<5;i++)kit.roundRectPath(c,(280+i*300)*U,420*U,240*U,220*U,10*U);},()=>{
    const g=ctx.createLinearGradient(sx-180*U,0,sx+180*U,0);
    g.addColorStop(0,'rgba(139,124,255,0)'); g.addColorStop(0.5,'rgba(139,124,255,0.5)'); g.addColorStop(1,'rgba(139,124,255,0)');
    ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
  });
  const num=snap(seg(t,0.1,0.6));
  kit.textReveal(ctx,'07',660*U,260*U,num,{size:220,color:C.white,family:kit.FONT.display});
  kit.textReveal(ctx,'一杯咖啡的能量',150*U,180*U,num,{size:56,color:C.white,family:kit.FONT.display});
  kit.subtitle(ctx,['被光照到的才亮',{text:'LIGHT REVEALS',size:26}],{x:660*U,y:H-120*U,w:600*U,size:40,bg:'rgba(7,8,13,0.85)',color:C.white});
}
```

## 7 融合接口
- 可借出：舞台 #07080D、强调紫 #8B7CFF、字体 Arial；动作 card-snap；转场 cut / expand
- 相容：示波器数学（oscilloscope-math）、电路板（circuit-board）、瑞士动态排版（swiss-motion）——本风格出界面舞台，对方出数据或版面
- 融合做法：对方 palette 带上 `#07080D` 或 `#8B7CFF`；相邻两镜 transitions 都留 cut，展开用 expand
- 不能混：玻璃产品渲染、真实录屏、全息 HUD、图表片——代码 UI 舞台一破就不像

## 8 自检清单
- [ ] 舞台近黑四角压暗 50~55%、顶部径向提亮；中性色偏蓝
- [ ] 网格 48px 白 3% 每第 4 条 6%，不加颗粒
- [ ] 全片只有一个强调色，只给主角/CTA/关键数字
- [ ] 问题色转折后不再出现；次级色只在运动拖尾
- [ ] 表面 1px 描边 + 内侧顶高光 + 柔投影
- [ ] 24fps 一拍一，动作提前一拍起落拍，过冲一次
- [ ] 转场是界面展开收拢，无淡入淡出空帧
- [ ] 光扫 glint ≤ 20% 单次 ≤ 1.3s 无死黑
- [ ] 超大数字独占一屏不压字幕；toast 底部居中 0.16s 上浮
- [ ] 一屏一句话，主体 ≥ 视口高 1/3
