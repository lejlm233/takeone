# 装饰艺术（art-deco）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
暖黑漆底上刻金线、硬边几何体绕中轴机械对称展开的 1930 年代海报动起来，扫光沿金属带走过。
对照 posters/art-deco.webp，像不像看这 5 条：
1. 底色是暖漆黑（向红棕偏，#14100C），绝不用中性灰黑；金属是金色带 #D4AF37，字与光象牙白 #F5EBD8。
2. 整幅绕中轴严格左右对称，几何台阶从中心向两侧展开，主体占画面 2/3 以上、上下顶到画框。
3. 金色带走暗—亮—热—亮—暗五段渐变，扫光 0.9s 单遍扫过，形状落定后不再乱动。
4. 硬边喷绘几何：阶梯、扇形、射线是纯平涂 + 细金描边，无渐变填充（渐变只给金属带）。
5. 只有三种强调色族（酒红/翡翠/象牙），一场戏选一组；人物 12fps 一拍二，镜头与扫光 24fps 一拍一。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'art-deco',
  palette: ['#14100C', '#D4AF37', '#F5EBD8', '#7A1E2E', '#1E6B5A'],
  type: ['Arial Black', 'Georgia', 'Microsoft YaHei'],
  subtitle: 'bottom-center ivory on lacquer plate, 38px CN over 26px EN',
  moves: ['axis-unfold', 'gold-sheen', 'fan-burst', 'step-rise', 'gear-turn', 'iris-wipe'],
  signature: 'axis-unfold',
  transitions: ['cut', 'iris-wipe', 'gold-sheen'],
};
```

- axis-unfold：几何体绕中轴向左右镜像展开，两边同速同形（招牌动作）。
- gold-sheen：一道亮带 0.9s 单遍扫过金色带，走暗亮热亮暗五段。
- fan-burst：扇形射线从轴心逐根绽开，每根错峰 0.09s。
- step-rise：阶梯由下往上一级级升起，硬切式落位、不弹性。
- gear-turn：齿轮/圆环按机械恒速转动，无缓动无加速。
- iris-wipe：圆形虹膜开合做转场，边缘是金线。

## 2 实现路线
路线：纯 2D 平涂图形（装饰海报）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 漆底：`ctx.fillStyle='#14100C';ctx.fillRect(0,0,W,H)` 暖黑非中性灰
- 几何：`kit.rectPath(ctx,x,y,w,h)` / `kit.polyPath(ctx,pts)` 纯平涂 + 金描边
- 金带：`ctx.fillStyle='#D4AF37';kit.rectPath(ctx,x,y,w,h);ctx.fill()` 分层填五段明度
- 扫光：`ctx.globalCompositeOperation='screen';ctx.fillRect(cx+sheen*W,0,80*U,H)` 单遍
- 字：`kit.textReveal(ctx,'ART DECO',x,y,k,{size:120,color:'#F5EBD8',family:kit.FONT.display})`
关键算法：
1. 中轴 `cx=W/2`，所有几何按 `±offset` 镜像画两遍，保证严格对称。
2. 展开 `k=snap(seg(t,0.15,1.1))`，宽度 `w=k*base`，两边同 k。
3. 扫光 `sheen=lerp(-1,1,seg(t,0.9,1.8))`，screen 模式只走一遍不循环。
4. 扇形 `a=-Math.PI/2+(i-(n-1)/2)*0.19`，相位错峰 `seg(t,0.2+i*0.09,0.7+i*0.09)`。
5. 人物与动作 12fps 抽帧（`stepped(t,12)`），镜头、扫光、金线绘制 24fps 连续。

## 3 硬常量
- 配色：暖漆黑 #14100C · 金 #D4AF37 · 象牙白 #F5EBD8 · 酒红 #7A1E2E · 翡翠 #1E6B5A（取自海报）。
- 线宽：金描边 4~8px · 扇形单根宽 32px · 中轴分割线 3px。
- 帧率与抽帧：人物 12fps 一拍二；镜头/金线/扫光/灯泡 24fps 一拍一；分级镜头会读成卡顿。
- 字幕：底部居中漆黑板 + 金细边，38px 中文上、26px 英文下，象牙白，停留 ≥ 台词 + 0.6s。
- 构图：主体几何占画面宽 ≥ 2/3、上下顶到画框；中轴严格居中；扇形半径 ≥ 500px；字压上 1/3，不让几何盖住。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：真实人物 → 平涂剪影 + 圆头 + 硬边衣褶；金属浮雕 → 五段金色矩形带 + screen 扫光；喷绘 → 纯色平涂 + 细描边。
- 最低可接受：暖黑底 + 金色对称几何 + 象牙白大字 + 单遍扫光 + 底部漆黑字幕板。

## 5 禁用项
- 不许中性灰黑底，必须是暖漆黑；不许渐变换掉平涂几何（渐变只给金属带）。
- 不许左右不对称、不许弹性回弹（机械恒速落位）。
- 不许超过三种强调色族，不许霓虹色与柔光晕。
- 不许羽毛/云朵等软形，装饰艺术的线是硬边、几何、可量的。
- 不许人物 24fps 连续（必须一拍二），不许镜头抽帧。
- 转场用虹膜/扫光/金线擦除，不用交叉淡化与黑场。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——中轴机械对称展开
```js
function shotAxis(t){
  const C={bg:'#14100C',gold:'#D4AF37',ivory:'#F5EBD8',wine:'#7A1E2E'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const cx=W/2,k=snap(seg(t,0.15,1.1));
  for(let i=0;i<6;i++){
    const h=90*U+i*46*U,w=k*(180*U+i*66*U);
    ctx.fillStyle=i%2?C.wine:C.gold;
    ctx.fillRect(cx-w,240*U+h/2,w*2,h*0.5);
    ctx.fillRect(cx-w,540*U-h/2,w*2,h*0.5);
  }
  const sheen=lerp(-1,1,seg(t,0.9,1.8));
  ctx.save();ctx.globalCompositeOperation='screen';
  ctx.fillStyle='rgba(212,175,55,0.28)';
  ctx.fillRect(cx+sheen*700*U-40*U,0,80*U,H);ctx.restore();
  kit.textReveal(ctx,'ART DECO',cx-300*U,120*U,k,{size:120,color:C.ivory,family:kit.FONT.display});
  kit.subtitle(ctx,['装饰艺术',{text:'SYMMETRY IN MOTION',size:26}],{x:610*U,y:H-110*U,w:700*U,size:38,bg:C.bg,color:C.ivory});
}
```
### 例 2：招牌镜头——扇形绽开与阶梯升起
```js
function shotFan(t){
  const C={bg:'#14100C',gold:'#D4AF37',ivory:'#F5EBD8',jade:'#1E6B5A'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const cx=960*U,cy=780*U,n=9;
  for(let i=0;i<n;i++){
    const a=-Math.PI/2+(i-(n-1)/2)*0.19;
    const k=snap(seg(t,0.2+i*0.09,0.7+i*0.09));
    const len=560*U*k;
    ctx.save();ctx.translate(cx,cy);ctx.rotate(a);
    ctx.fillStyle=i%2?C.gold:C.jade;
    ctx.fillRect(-16*U,-len,32*U,len);ctx.restore();
  }
  ctx.fillStyle=C.ivory;kit.circlePath(ctx,cx,cy,70*U);ctx.fill();
  kit.textReveal(ctx,'1930',cx-150*U,160*U,snap(seg(t,0.9,1.4)),{size:96,color:C.gold,family:kit.FONT.display});
  kit.subtitle(ctx,['扇形绽开',{text:'FAN BURST',size:26}],{x:610*U,y:H-110*U,w:700*U,size:38,bg:C.bg,color:C.ivory});
}
```

## 7 融合接口
- 可借出：金色 #D4AF37、展示字体 Arial Black、招牌动作 axis-unfold、转场 iris-wipe。
- 相容：间谍片头（四版油墨）、瑞士海报（网格排版）、波普艺术（印刷色版）。
- 融合做法：对方 palette 带 #14100C；相邻镜 transitions 用 iris-wipe 或 cut；对称几何与对方字卡交替。
- 不能混：水彩、霓虹、手写粉笔——硬边金色几何一遇软笔触就不像。

## 8 自检清单
- [ ] 底色是暖漆黑非中性灰，金属是金色带，字象牙白
- [ ] 全幅绕中轴严格左右对称，主体占 2/3 以上顶到画框
- [ ] 金色带走五段明度，扫光单遍不循环
- [ ] 几何是纯平涂 + 细描边，无渐变填充无弹性回弹
- [ ] 强调色族不过三组，无霓虹柔光
- [ ] 人物 12fps、镜头扫光 24fps，无分级镜头
- [ ] 字幕底部居中漆黑板 + 金边，字压上 1/3 不被盖
