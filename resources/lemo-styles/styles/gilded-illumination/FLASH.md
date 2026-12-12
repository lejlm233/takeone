# 鎏金照明（gilded-illumination）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
整个画框是一幅贴满金箔的哥特式中世纪细密画：平涂矿物颜料夹在硬墨线里、白铅高光与白点，金箔按方块铺、有接缝、被扫过的光逐块闪亮。
对照 posters/gilded-illumination.webp，像不像看这 5 条：
1. 画框铺满屏幕、无书页无书桌：群青 #1B2968 底 + 金 #D4A94A + 矿物红 #8E2B32 + 白铅 #F3EBD2，硬墨线夹色块。
2. 金箔按方块铺、块间有接缝；只有被一束光扫到的方块才逐块闪亮，其余金色是哑的。
3. 平涂矿物色 + 硬墨线轮廓 + 白铅高光点与细白线；形体无渐变无明暗（除金箔反光）。
4. 形状小弹簧弹出、笔画沿路径铺、写字用笔擦、金先铺后闪、人物分层画出（金→色→墨→白铅）；缓动安静，弹簧只给小东西。
5. 画好的画与铺好的金永不动，只有光/主角/相机在动；标题 ≥ 40px、英文字幕 ≥ 32px、中文 ≥ 34px，写在卷轴/牌匾上。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'gilded-illumination',
  palette: ['#1B2968', '#D4A94A', '#8E2B32', '#F3EBD2', '#2A2140'],
  type: ['Georgia', 'Times New Roman', 'Microsoft YaHei'],
  subtitle: 'uncial title on scroll, 44px, brown ink, one language per line',
  moves: ['gold-tile', 'light-sweep', 'flat-mineral', 'ink-outline', 'white-lead', 'figure-layer'],
  signature: 'light-sweep',
  transitions: ['cut', 'light-sweep', 'gold-tile'],
};
```

- gold-tile：金箔按方块铺、块间留接缝，先铺后闪（招牌动作之一）。
- light-sweep：一束光扫过，被扫到的金块逐块闪亮（招牌动作）。
- flat-mineral：矿物颜料平涂，无渐变无明暗。
- ink-outline：硬墨线夹住每个色块。
- white-lead：白铅高光点与细白线点睛。
- figure-layer：人物按金→色→墨→白铅分层画出。

## 2 实现路线
路线：纯 2D 平涂图形（细密画）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底：`ctx.fillStyle='#1B2968';ctx.fillRect(0,0,W,H)` 群青铺满
- 金箔：`for` 方块 `kit.rectPath(ctx,x,y,s-4,s-4)` #D4A94A + 接缝
- 扫光：`const lit=Math.abs(gx-lightX)<80*U;ctx.globalAlpha=lit?1:0.4` 逐块闪
- 矿物色/墨线：`kit.polyPath(ctx,pts)` 平涂 + `ctx.stroke()` 硬墨线
- 白铅：`kit.glowDot(ctx,x,y,3,'#F3EBD2')` 高光点
关键算法：
1. 金箔网格 `s=90*U`，每块 `rectPath(x+2,y+2,s-4,s-4)` 留 2px 接缝。
2. 扫光 `lightX=lerp(-200,W+200,seg(t,0.2,0.9))`，块中心距光 < 80px 才亮，逐块。
3. 矿物色平涂 + 硬墨线，形体无渐变。
4. 小弹簧 `spring` 只给小物件，画好的画/金不动。
5. 人物四层顺序：金→色→墨→白铅。

## 3 硬常量
- 配色：群青 #1B2968 · 金 #D4A94A · 矿物红 #8E2B32 · 白铅 #F3EBD2 · 深紫 #2A2140（取自海报）。
- 线宽：墨线 4px · 金箔接缝 2px · 白铅高光 3px · 标题 44px。
- 帧率与抽帧：30fps 一拍一；缓动安静（ease-in-out/out），弹簧只给小东西；画与金静止。
- 字幕：uncial/哥特标题 ≥ 40px、英文 ≥ 32px、中文 ≥ 34px，棕墨写卷轴/牌匾，一行一语言。
- 构图：画框铺满屏幕无留白；金箔区占画面 ≥ 1/2；主体人物居中；字压卷轴/牌匾不压主体。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：真金箔 → 方块 #D4A94A + 接缝 + 扫光；矿物颜料 → 平涂色块；白铅 → glowDot；细密画人物 → 分层多边形。
- 最低可接受：群青底 + 金箔方块网格 + 扫光逐块闪 + 平涂墨线人物 + 白铅高光。

## 5 禁用项
- 不许渐变/明暗塑形（矿物色平涂）。
- 不许金箔无接缝或整片一起亮（逐块铺、逐块闪）。
- 不许画好的画/金乱动（只有光/主角/相机动）。
- 不许弹簧给大形状（只给小东西）。
- 不许书页/书桌/画架出画框（画面铺满屏）。
- 转场用扫光/铺金，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——金箔方块与扫光
```js
function shotGold(t){
  const C={blue:'#1B2968',gold:'#D4A94A',lit:'#F5DA7B',ink:'#2A2140'};
  ctx.fillStyle=C.blue;ctx.fillRect(0,0,W,H);
  const s=90*U,lightX=lerp(-200*U,W+200*U,seg(t,0.2,0.9));
  for(let row=0;row<8;row++)for(let col=0;col<16;col++){
    const x=120*U+col*s,y=120*U+row*s;
    const lit=Math.abs(x+s/2-lightX)<80*U;
    ctx.fillStyle=lit?C.lit:C.gold;ctx.globalAlpha=lit?1:0.62;
    kit.rectPath(ctx,x+2*U,y+2*U,s-4*U,s-4*U);ctx.fill();
  }
  ctx.globalAlpha=1;
  ctx.fillStyle=C.gold;kit.polyPath(ctx,[[700*U,360*U],[1220*U,360*U],[1220*U,760*U],[700*U,760*U]]);ctx.fill();
  ctx.strokeStyle=C.ink;ctx.lineWidth=4*U;kit.polyPath(ctx,[[700*U,360*U],[1220*U,360*U],[1220*U,760*U],[700*U,760*U]]);ctx.stroke();
  ctx.fillStyle='#8E2B32';kit.circlePath(ctx,960*U,540*U,110*U);ctx.fill();
  kit.glowDot(ctx,960*U,540*U,4*U,'#F3EBD2',{blur:4*U,core:'#F3EBD2'});
  kit.subtitle(ctx,['鎏金照明',{text:'GILDED LIGHT',size:30}],{x:120*U,y:H-100*U,w:900*U,size:42,bg:'rgba(26,20,50,0.7)',color:'#F3EBD2'});
}
```
### 例 2：招牌镜头——人物四层分层画出
```js
function shotFigure(t){
  const C={gold:'#D4A94A',red:'#8E2B32',ink:'#2A2140',lead:'#F3EBD2'};
  ctx.fillStyle='#1B2968';ctx.fillRect(0,0,W,H);
  const robe=[[720*U,400*U],[1200*U,400*U],[1340*U,900*U],[580*U,900*U]];
  const layers=[
    {k:seg(t,0.1,0.35),c:C.gold,p:robe},
    {k:seg(t,0.35,0.6),c:C.red,p:[[820*U,460*U],[1100*U,460*U],[1140*U,760*U],[780*U,760*U]]}
  ];
  for(const l of layers){if(l.k<=0)continue;ctx.globalAlpha=l.k;ctx.fillStyle=l.c;kit.polyPath(ctx,l.p);ctx.fill();}
  ctx.globalAlpha=1;ctx.strokeStyle=C.ink;ctx.lineWidth=4*U;kit.polyPath(ctx,robe);ctx.stroke();
  const face=seg(t,0.6,0.85);ctx.globalAlpha=face;ctx.fillStyle=C.lead;kit.circlePath(ctx,960*U,350*U,90*U);ctx.fill();ctx.globalAlpha=1;
  kit.glowDot(ctx,930*U,340*U,4*U,C.lead,{blur:4*U,core:C.lead});
  kit.subtitle(ctx,['分层画出',{text:'LAYERED FIGURE',size:30}],{x:120*U,y:H-100*U,w:900*U,size:42,bg:'rgba(26,20,50,0.7)',color:C.lead});
}
```

## 7 融合接口
- 可借出：金 #D4A94A、衬线字体 Georgia、招牌动作 light-sweep、转场 gold-tile。
- 相容：花窗（透光金/彩）、装饰艺术（金色带扫光）、木刻（刻线分层）。
- 融合做法：对方 palette 带 #1B2968；相邻镜 transitions 用 light-sweep 或 cut；金箔镜与对方彩窗镜交替。
- 不能混：赛璐璐、霓虹、水彩——平涂矿物金一遇软笔触就破。

## 8 自检清单
- [ ] 画框铺满屏，群青底 + 金箔 + 矿物色 + 白铅
- [ ] 金箔方块铺、留接缝，扫光逐块闪不是整片
- [ ] 矿物色平涂 + 硬墨线，无渐变明暗
- [ ] 画与金静止，只有光/主角/相机动
- [ ] 人物四层金→色→墨→白铅，弹簧只给小东西
- [ ] 标题写在卷轴牌匾、一行一语言，≥ 40px
