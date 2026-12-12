# 16-bit 像素 RPG（pixel-rpg）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
320×180 的原生像素帧缓冲里跑一部 90 年代主机 RPG：对白框打字、菜单、存档、状态条就是它的叙事语法。一切按整数像素对齐，颜色是有限调色板，动作靠精灵帧切换。
对照 posters/pixel-rpg.webp，像不像看这 5 条：
1. 低分辨率像素画面：大块像素、有限调色板（深蓝灰夜色 + 暖光），所有边缘都是整数像素台阶。
2. 对白框打字机逐字出现、菜单光标上下跳、状态条分段填充，全是 UI 语法。
3. 精灵一拍二（走路 8fps、火焰/眨眼 12fps），镜头与视差按整数像素一拍一、不插值。
4. 表演游戏式：前跳出手、施法姿势、受击后仰、KO 明灭后消失；呼吸 = 肩抬 1px。
5. 输出 24fps；标题用像素字 2× 墨描边逐行渐变；画面铺满、主体占 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'pixel-rpg',
  palette: ['#FDFDFC', '#23273D', '#3B4766', '#5A6A87', '#D9C27A'],
  type: ['Consolas', 'Arial', 'Microsoft YaHei'],
  subtitle: 'pixel font, 30px, integer-aligned, typewriter reveal, 1px shadow',
  moves: ['sprite-step', 'dialog-type', 'menu-cursor', 'status-fill', 'hit-knock', 'ko-blink'],
  signature: 'dialog-type',
  transitions: ['cut', 'ko-blink', 'menu-cursor'],
};
```

- sprite-step：精灵按帧切换、一拍二，整数像素位移（招牌动作之一）。
- dialog-type：对白框逐字打出，光标闪烁。
- menu-cursor：菜单光标上下跳、整数像素。
- status-fill：状态条分段填充、按整数格推进。
- hit-knock：受击后仰、KO 明灭后消失。
- ko-blink：KO 12fps 明暗交替，最后消失（招牌动作）。

## 2 实现路线
路线：像素游戏 UI 图解。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 像素底：`ctx.fillStyle='#23273D';ctx.fillRect(0,0,W,H)` 深蓝灰
- 精灵：`kit.rectPath(ctx,px,py,16*U,24*U);ctx.fill()` 整数像素块拼人
- 对白框：`kit.roundRectPath(ctx,x,y,w,h,4*U);ctx.fill()` 黑底白字
- 状态条：`kit.rectPath(ctx,x,y,seg(t,a,b)*200*U,16*U);ctx.fill()`
- 字幕：`kit.subtitle(ctx,['对话框',{text:'DIALOG',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#FDFDFC'})`
关键算法：
1. 像素对齐：`px=Math.round(x/ (4*U))*(4*U)`，一切坐标吸附到像素格。
2. 精灵帧 `frame=Math.floor(t*8)%4`，一拍二切换，不插值。
3. 打字 `n=Math.floor(seg(t,a,b)*text.length)`，`kit.textReveal` 或逐字画。
4. 状态条按整数格 `Math.floor(seg(t,a,b)*10)` 推进。
5. KO 明灭 `Math.floor(t*12)%2`，偶数显示奇数隐藏。

## 3 硬常量
- 配色：白 #FDFDFC · 夜蓝 #23273D · 深蓝 #3B4766 · 亮蓝 #5A6A87 · 暖金 #D9C27A（取自海报）。
- 线宽：像素格 4px · 精灵 16×24 格 · 对白框描边 2px · 字 30px。
- 帧率与抽帧：输出 24fps；精灵一拍二 8~12fps；镜头/视差按整数像素一拍一、不插值。
- 字幕：像素字 30px、1px 阴影；标题 2× 墨描边逐行渐变；字必须整数对齐。
- 构图：画面铺满像素场；主体占 2/3；对白框压底、离底边 90px；UI 不遮角色。

## 4 素材与降级
- 需要：无，纯代码；精灵用色块拼。
- 替身：角色精灵 → 16×24 色块；对白 → 打字方框；状态条 → 分段矩形；KO → 12fps 明灭。
- 最低可接受：深蓝灰像素场 + 色块精灵 + 打字对白框 + 状态条 + KO 明灭。

## 5 禁用项
- 不许亚像素插值（坐标必须整数对齐）。
- 不许自由曲线/抗锯齿平滑精灵。
- 不许渐变背景（有限调色板）。
- 不许对白整段出现（逐字打出）。
- 不许 KO 淡出（12fps 明灭后消失）。
- 转场用 menu-cursor / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——像素精灵与对白打字
```js
function shotDialog(t){
  const C={bg:'#23273D',deep:'#3B4766',light:'#5A6A87',gold:'#D9C27A',white:'#FDFDFC'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const px=Math.round((200+seg(t,0,0.6)*300)*U/(4*U))*(4*U);
  const frame=Math.floor(t*8)%4;
  ctx.fillStyle=C.gold;kit.rectPath(ctx,px,460*U+frame*4*U,64*U,96*U);ctx.fill();
  ctx.fillStyle=C.deep;kit.rectPath(ctx,px+20*U,470*U,24*U,24*U);ctx.fill();
  const x=100*U,y=H-260*U,w=W-200*U;
  ctx.fillStyle='#0A0C14';kit.roundRectPath(ctx,x,y,w,180*U,6*U);ctx.fill();
  ctx.strokeStyle=C.white;ctx.lineWidth=2*U;kit.roundRectPath(ctx,x,y,w,180*U,6*U);ctx.stroke();
  const s='你好，旅人。';
  const n=Math.floor(ease.outCubic(seg(t,0.2,1))*s.length);
  kit.textReveal(ctx,s.slice(0,n),x+30*U,y+70*U,seg(t,0.2,1),{size:30,color:C.white,family:'Consolas'});
  kit.subtitle(ctx,['对白',{text:'DIALOG',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.white});
}
```
### 例 2：招牌镜头——受击 KO 明灭
```js
function shotKO(t){
  const C={bg:'#23273D',deep:'#3B4766',gold:'#D9C27A',white:'#FDFDFC'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const kx=Math.round((W/2+seg(t,0,0.4)*80*U)/(4*U))*(4*U);
  const on=Math.floor(t*12)%2===0;
  if(on){
    ctx.fillStyle=C.gold;kit.rectPath(ctx,kx-32*U,420*U+40*U,64*U,96*U);ctx.fill();
    ctx.fillStyle=C.deep;kit.rectPath(ctx,kx-12*U,430*U+40*U,24*U,24*U);ctx.fill();
  }
  const fill=Math.floor(seg(t,0,0.8)*10);
  for(let i=0;i<10;i++){
    ctx.fillStyle=i<fill?C.gold:C.deep;
    kit.rectPath(ctx,120*U+i*70*U,180*U,60*U,24*U);ctx.fill();
  }
  kit.subtitle(ctx,['击倒',{text:'K.O.',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.white});
}
```

## 7 融合接口
- 可借出：夜蓝 #23273D、暖金 #D9C27A、招牌动作 dialog-type、转场 menu-cursor。
- 相容：微游戏（像素帧缓冲）、一位抖动（有限色）、低多边形（色块造型）。
- 融合做法：对方 palette 带夜蓝 #23273D；相邻镜 transitions 用 menu-cursor 或 cut；像素镜与对方色块镜交替。
- 不能混：水彩、赛璐璐、霓虹——像素台阶遇平滑/光效就破。

## 8 自检清单
- [ ] 320×180 像素场、有限调色板、坐标整数对齐
- [ ] 精灵一拍二、镜头按整数像素一拍一不插值
- [ ] 对白逐字打出、菜单光标跳、状态条分段
- [ ] 受击后仰、KO 12fps 明灭后消失
- [ ] 输出 24fps、标题像素字渐变、主体占 2/3
- [ ] 转场用 menu-cursor/cut，无交叉淡化
