# 瑞士动态排版（swiss-motion）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
国际主义排版动起来：模块网格、一个字体家族、一个信号色；每个动作精确落在拍点上，绝不回弹。
对照 posters/swiss-motion.webp，像不像看这 5 条：
1. 1920×1080、12 栏、左右边距约 96px、栏距与基线 24px；所有元素落在网格线上，大片留白是版面的一部分。
2. 纸 #E9E7E3 / 墨 #101010 / 一个信号色 #E20412；全片只有一样东西带信号色，它是主角，也是唯一允许离开网格的。
3. 全片一个字体家族多字重，≥ 90px 字距约 −2%；极端尺度对比——巨型数字旁放极小的技术注释。
4. 只有两条曲线：`snap`（先快后慢，落在拍点）与 linear（画线、播放头、例外）；绝无过冲、弹簧、弹跳。
5. 进场只用擦除或 clip-reveal（字从基线下的剪切框升起），绝不淡入；字幕是版面的一部分落在栏起点，逐词 clip-reveal。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'swiss-motion',
  palette: ['#E9E7E3', '#FFFFFF', '#101010', '#E20412'],
  type: ['Arial', 'Arial Black', 'Microsoft YaHei'],
  subtitle: 'on-grid, 栏起点, 小灰引子 + 大粗陈述, 逐词 clip-reveal',
  moves: ['clip-reveal', 'grid-snap', 'knife-cut', 'bar-grow', 'linear-exception', 'page-whip'],
  signature: 'grid-snap',
  transitions: ['cut', 'whip', 'reflow'],
};
```

- clip-reveal：词从基线下的剪切框升起、向上离开，绝不淡入飞旋（招牌入场）。
- grid-snap：元素提前一个音符值起步、用 snap 精确落在拍点上，不弹不过冲。
- knife-cut：删除是一条细线划过元素，元素随即塌到中线消失。
- bar-grow：扁平矩形条沿长度 linear 生长，相邻格合并成一根、接缝多画 1px。
- linear-exception：唯一「例外」元素用 linear 不 snap、可半途停住，旁有坐标读数 on grid→off grid。
- page-whip：按页或按栏硬摇、转 90° 后停住、竖向滚过一栏；只在屏上时绘制共享矩阵元素。

## 2 实现路线
路线：纯 2D 平涂图形（动态排版）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`kit.rectPath(ctx,0,0,W,H)` 后填 `#E9E7E3`
- 网格：`kit.rectPath(ctx,x,y,w,h); ctx.stroke()` 画 12 栏辅助线（可淡）
- 灰第二声部：`kit.rectPath` 填 `#B8B6B0` 灰块压在黑元素下做纵深
- 信号主角：`kit.rectPath` 填 `#E20412`，只给一样东西允许离网格
- 字：`kit.textReveal(ctx,str,x,y,k,{size,family:kit.FONT.display})` 配 clip 剪切框从基线升起
关键算法：
1. 网格常量写死：M=96 边距、G=24 间距、12 栏，栏宽 = (1920−2·96−11·24)/12 = 134px；所有 x 落在 `M+c*(134+24)`。
2. snap 用 `snap(seg(t,a,b))`（cubic-bezier(.7,0,.2,1)），提前一个音符值起步落在拍点；linear 直接 `seg(t,a,b)`。
3. clip-reveal：`kit.withClip(ctx,c=>kit.rectPath(c,x,y−size,w,size*1.3),()=>kit.textReveal(…))`，字从基线下升起。
4. 巨型数字视觉左对齐：x 减去字形左边距；相邻合并条接缝多画 1px。
5. 每帧断言停留 ≥ max(1.8s, 台词+0.6s)；起音对整帧不落帧间。

## 3 硬常量
- 配色：纸 #E9E7E3 · 白 #FFFFFF · 墨 #101010 · 灰 #B8B6B0 · 信号 #E20412（取自海报）。
- 线宽：网格线 1px · 注释上方压线 1px · 刀切线 1px · 合并条接缝 +1px；无渐变阴影粒子颗粒。
- 帧率与抽帧：24fps 平滑不抽格；snap 提前一个音符值起步落拍；时长按音符值算。
- 字幕：是版面的一部分落在栏起点（小号灰引子 + 大号粗陈述），逐词 clip-reveal；停 ≥ max(1.8s,台词+0.6s)。
- 构图：12 栏 96px 边距 24px 栏距基线；注释行约 19px 中等字重上方压 1px 线；技术注释放角落；主体 ≥ 视口高 1/3。
- 停留：要读的版面停 ≥ max(1.8s, 台词+0.6s)，写进 HOLDS 并断言。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：国际主义海报 → 12 栏模块网格 + 单字体 + 单信号色；clip-reveal → `kit.withClip` + `kit.textReveal`；刀切 → 细线划过 + 塌到中线；例外 → linear 元素 + on/off grid 读数。
- 最低可接受：12 栏网格 + 单字体单信号色 + 巨型数字与微注释 + clip-reveal + 拍点 snap + 无弹跳。

## 5 禁用项
- 不许 keynote（渐变、发光、设备渲染图）、歌词动态字（飞旋弹跳）、数据可视化（除非网格给了含义）、包豪斯基础形拼贴。
- 不许照搬历史海报构图、不许 Helvetica/Akzidenz 字体文件、不许写真实机构名。
- 不许第二个信号色、不许第二样东西带信号色；不许淡入淡出、弹跳过冲弹簧。
- 不许太多细栏（读成图表）；不许边转边标字（先转停住再标）；不许「稍微倾斜」当版面改进。
- 视觉起音对整帧不落帧间；转场不许叠化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——海报按网格逐条落位，主角带信号色
```js
function shotPoster(t) {
  const C={paper:'#E9E7E3',white:'#FFFFFF',ink:'#101010',gray:'#B8B6B0',signal:'#E20412'};
  ctx.fillStyle=C.paper; ctx.fillRect(0,0,W,H);
  const M=96*U; const step=(134+24)*U; const col=c=>M+c*step;
  ctx.strokeStyle='#D5D3CE'; ctx.lineWidth=1;
  for(let c=0;c<=12;c++){ctx.beginPath();ctx.moveTo(col(c),0);ctx.lineTo(col(c),H);ctx.stroke();}
  ctx.fillStyle=C.gray; kit.rectPath(ctx,col(0),240*U,step*4-24*U,20*U); ctx.fill();
  const k=snap(seg(t,0.2,0.9));
  kit.withClip(ctx,c=>kit.rectPath(c,col(0),300*U,step*8,180*U),()=>{
    kit.textReveal(ctx,'一杯咖啡的能量',col(0)-6*U,440*U,k,{size:132,color:C.ink,family:kit.FONT.display});
  });
  kit.withClip(ctx,c=>kit.rectPath(c,col(7),440*U,step*5,90*U),()=>{
    kit.textReveal(ctx,'ENERGY',col(7),510*U,snap(seg(t,0.5,1.2)),{size:64,color:C.ink,family:kit.FONT.display});
  });
  const sig=snap(seg(t,0.8,1.5));
  kit.withClip(ctx,c=>kit.rectPath(c,col(8),620*U,step*4,200*U),()=>{
    kit.textReveal(ctx,'07',col(8)-10*U,780*U,sig,{size:190,color:C.signal,family:kit.FONT.display});
  });
  ctx.fillStyle=C.ink; ctx.font=kit.font(19,kit.FONT.sans,500); ctx.fillText('MODULE 07 / 12 COL',col(0),H-60*U);
  kit.subtitle(ctx,['信号色只给主角',{text:'ONE SIGNAL, ONE SUBJECT',size:24}],{x:col(7),y:H-140*U,w:step*5,size:34,bg:'transparent',color:C.ink});
}
```
### 例 2：招牌镜头——例外元素 linear 飘出网格，坐标翻 off grid
```js
function shotException(t) {
  const C={paper:'#E9E7E3',ink:'#101010',gray:'#B8B6B0',signal:'#E20412'};
  ctx.fillStyle=C.paper; ctx.fillRect(0,0,W,H);
  const M=96*U, step=(134+24)*U;
  ctx.strokeStyle='#D5D3CE'; ctx.lineWidth=1;
  for(let c=0;c<=12;c++){ctx.beginPath();ctx.moveTo(M+c*step,0);ctx.lineTo(M+c*step,H);ctx.stroke();}
  const k=snap(seg(t,0.2,0.8));
  kit.withClip(ctx,c=>kit.rectPath(c,M,220*U,step*6,120*U),()=>{
    kit.textReveal(ctx,'规则之内',M,310*U,k,{size:96,color:C.ink,family:kit.FONT.display});
  });
  const ex=seg(t,0.9,2.2), x=M+6*step+380*U*ex, y=560*U;
  kit.rectPath(ctx,x,y,120*U,120*U); ctx.fillStyle=C.signal; ctx.fill();
  const off=ex>0.5?'off grid':'on grid';
  kit.textReveal(ctx,'X '+Math.round(768+173*ex)+' / '+off,M,700*U,snap(seg(t,1.0,1.6)),{size:26,color:C.gray,family:kit.FONT.mono});
  kit.withClip(ctx,c=>kit.rectPath(c,M,120*U,step*5,80*U),()=>{
    kit.textReveal(ctx,'例外',M,190*U,snap(seg(t,0.4,1.0)),{size:72,color:C.ink,family:kit.FONT.display});
  });
  ctx.fillStyle=C.ink; ctx.font=kit.font(19,kit.FONT.sans,500); ctx.fillText('EXCEPTION / LINEAR',M,H-60*U);
  kit.subtitle(ctx,['只有一个东西不守规矩',{text:'THE EXCEPTION',size:24}],{x:M+step*7,y:H-140*U,w:step*5,size:34,bg:'transparent',color:C.ink});
}
```

## 7 融合接口
- 可借出：纸 #E9E7E3、信号红 #E20412、字体 Arial；动作 grid-snap；转场 cut / whip
- 相容：示波器数学（oscilloscope-math）、表格电影（spreadsheet）、包豪斯几何（bauhaus-shapes）——本风格出版面秩序，对方出数据或几何
- 融合做法：对方 palette 带上 `#E9E7E3` 或 `#E20412`；相邻两镜 transitions 都留 cut，换页用 whip
- 不能混：渐变发光 HUD、歌词飞字、数据图表、包豪斯拼贴——网格纪律一破就不像

## 8 自检清单
- [ ] 12 栏 96px 边距 24px 栏距基线，所有元素在网格线上
- [ ] 全片只有一个信号色且只有一样东西带它
- [ ] 全片一个字体家族多字重，没有第二套字
- [ ] 无渐变阴影粒子颗粒
- [ ] 只有 snap 与 linear 两条曲线，无弹跳过冲
- [ ] 每次 snap 落拍点（提前一个音符值起步）
- [ ] 进场全是擦除或 clip-reveal，数不出一次淡入
- [ ] 删除是刀切；合并条接缝多画 1px
- [ ] 例外元素 linear 不 snap，其余没跟着乱
- [ ] 转场只有擦除刀切相机 reflow 无叠化；字幕在栏起点逐词 clip-reveal，停 ≥ max(1.8s,台词+0.6s)
