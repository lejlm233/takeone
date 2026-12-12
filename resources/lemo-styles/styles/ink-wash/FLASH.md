# 中国水墨（ink-wash）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
宣纸上的写意水墨：大半画面是空白纸，一笔下去就是一座山、一道浪或一个人，全片只有印章一点朱红。
对照 posters/ink-wash.webp，像不像看这 5 条：
1. 暖宣纸铺满，留白占 60% 到 80%；空白处不偷偷加淡灰，世界里只有墨的五阶灰。
2. 主体是一两笔浓墨山或舟，占画面宽度 50% 以上，贴下缘或偏一侧；对面留出大块空纸。
3. 笔有毛：一侧更黑，飞白缝隙沿归一化弧长稳定不爬；块面是软边渲染，不是平涂。
4. 人物走 12fps 硬步，墨晕、水纹、相机走 24fps；决断笔前先静，后果只在落笔后出现。
5. 题跋竖排写在空白里，行首一枚朱红小印；红只给印章和至多一个小物件；转场只有墨晕、横摇或雾。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'ink-wash',
  palette: ['#F2ECDE', '#1F1D1A', '#38352F', '#6B675E', '#A8A399', '#B02E22'],
  type: ['SimSun', 'KaiTi', 'Georgia'],
  subtitle: 'vertical colophon in blank paper, 44px CN, 朱红小印, 不压主体',
  moves: ['dry-sweep', 'ink-bloom', 'mountain-rise', 'scroll-pan', 'seal-press'],
  signature: 'dry-sweep',
  transitions: ['cut', 'ink-bloom', 'scroll-pan'],
};
```

- dry-sweep：多根笔毛沿同一笔程前进，含墨量递减并在长尺度噪声上断开。
- ink-bloom：墨点在纸纤维里向外晕开，边缘有色素沉积，干后只留纸齿抖动。
- mountain-rise：山从一笔浓边开始，向下溶进雾带，近山才加皴和苔点。
- scroll-pan：镜头沿卷轴从右向左横摇，纸锚在世界坐标，远景慢视差。
- seal-press：朱红小印短促压下，方印里挖出白文线，带一点印泥斑。

## 2 实现路线
路线：水墨。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 宣纸：`kit.memo('inkpaper'+W+H,()=>kit.paper(W,H,{tone:'#F2ECDE',seed:2,blotch:0.08,grain:0.04}))`
- 淡墨：`kit.strokeHand(ctx,pts,{color:'#A8A399',width:70,progress:seg(t,0.2,1.6)})`
- 浓笔：`kit.strokeHand(ctx,pts,{color:'#1F1D1A',width:14,progress:seg(t,0.8,2.0)})`
- 飞白：`kit.strokeHand(ctx,pts,{color:'#6B675E',width:2,seed:i+3,amp:2})`
- 题跋：`kit.textReveal(ctx,'远',140*U,180*U,1,{family:kit.FONT.song,size:44})`
关键算法：
1. 墨是乘在纸上的不透明度：焦 0.96、浓 0.82、重 0.60、淡 0.34、清 0.16。
2. 笔画按书写顺序出现；笔毛断裂按归一化弧长算，缝隙不随帧爬动。
3. 块面先软多边形再抖动边，湿遍做模糊沉积，干遍只吃纤维抖动。
4. 决断笔前静 0.3s 到 0.6s，落笔几帧横过画面，墨环在笔到之后才扩散。
5. 留白不够就减墨，不加第二个色相；题跋只在空白处，不压主体。

## 3 硬常量
- 配色：宣纸 #F2ECDE · 焦墨 #1F1D1A · 浓墨 #38352F · 重墨 #6B675E · 淡墨 #A8A399 · 朱印 #B02E22。
- 线宽：焦笔 14px · 浓边 8px · 重线 4px · 飞白笔毛 2px · 印文线 4px。
- 帧率与抽帧：人物 12fps（`stepped(t,12)`）；相机、墨晕、水纹、飞溅 24fps；笔画按 `seg(t,a,b)` 连续写出。
- 字幕：竖排题跋写在空白，中文 44px，行首朱红方印；停留不低于 max(1.8s, 台词加 0.6s)。
- 构图：留白 60% 到 80%；主体横跨 50% 画宽、贴近下缘或一侧；题跋离画边 80px；主体与题跋不重叠。
- 墨阶：五阶分别取 0.96 / 0.82 / 0.60 / 0.34 / 0.16，世界里有色相的只有朱印。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：笔毛 -> 多遍 `kit.strokeHand` 固定种子抖动；湿墨沉积 -> 低透明度宽笔叠一层；宣纸 -> `kit.paper`。
- 最低可接受：暖宣纸 + 五阶墨 + 一笔带飞白的主体 + 60% 留白 + 竖排题跋和朱印。

## 5 禁用项
- 不做水彩，世界里不许有墨以外的色相；不许红渲染和红字。
- 不许平涂块面、闭合矢量描边；形体靠饱笔深边成轮廓。
- 不许像矢量补间：东西要么被画出、要么晕开、要么溶进雾里。
- 干笔不许读成虚线，飞白必须来自长尺度噪声和含墨量下降。
- 身体不许是一排平行半透明笔画，要一个基块加两笔饱笔。
- 转场只许墨晕、卷轴横摇、雾；不许通用溶解和划像。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——空白江面上一叶小舟
```js
function shotRiverBoat(t) {
  const C={paper:'#F2ECDE',dark:'#1F1D1A',deep:'#38352F',mid:'#6B675E',light:'#A8A399',seal:'#B02E22'};
  ctx.drawImage(kit.memo('inkpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.08,grain:0.04,fiber:60})),0,0);
  const rise=seg(t,0.2,1.6);
  ctx.globalAlpha=0.25;kit.strokeHand(ctx,[[0,520*U],[420*U,300*U],[860*U,520*U]],{color:C.light,width:70*U,progress:rise,amp:8*U,seed:2});
  ctx.globalAlpha=0.6;kit.strokeHand(ctx,[[0,720*U],[500*U,420*U],[980*U,700*U]],{color:C.mid,width:34*U,progress:seg(t,0.5,1.8),amp:5*U,seed:3});
  ctx.globalAlpha=1;kit.strokeHand(ctx,[[120*U,860*U],[540*U,520*U],[980*U,840*U]],{color:C.dark,width:14*U,progress:seg(t,0.8,2.0),amp:3*U,seed:4});
  ctx.globalAlpha=0.8;kit.strokeHand(ctx,[[980*U,700*U],[1240*U,650*U],[1600*U,700*U]],{color:C.deep,width:8*U,progress:seg(t,1.4,2.2),amp:2*U,seed:5});
  ctx.globalAlpha=1;ctx.strokeStyle=C.dark;ctx.lineWidth=8*U;ctx.beginPath();kit.tracePath(ctx,[[820*U,850*U],[980*U,820*U],[1120*U,850*U]],{smooth:false});ctx.stroke();
  '远山空江'.split('').forEach((ch,i)=>kit.textReveal(ctx,ch,140*U,(160+i*58)*U,seg(t,1.8+i*0.1,2.0+i*0.1),{size:44*U,color:C.dark,family:kit.FONT.song}));
  ctx.fillStyle=C.seal;kit.rectPath(ctx,190*U,430*U,44*U,44*U);ctx.fill();ctx.fillStyle=C.paper;kit.rectPath(ctx,198*U,438*U,28*U,5*U);ctx.fill();
  kit.subtitle(ctx,['空江小舟',{text:'INK RIVER',size:26}],{x:660*U,y:H-100*U,w:700*U,size:38,bg:null,color:C.dark});
}
```
### 例 2：招牌镜头——静默之后一笔断流
```js
function shotDryCut(t) {
  const C={paper:'#F2ECDE',dark:'#1F1D1A',deep:'#38352F',light:'#A8A399',seal:'#B02E22'};
  ctx.drawImage(kit.memo('inkpaper2'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,blotch:0.07,grain:0.03,fiber:50})),0,0);
  const p=seg(t,0.3,1.5);
  for(let b=0;b<9;b++){const off=(hash(b,7)-0.5)*34*U;kit.strokeHand(ctx,[[180*U,540*U+off],[900*U,510*U+off],[1720*U,560*U+off]],{color:b%3?C.deep:C.dark,width:(b%2?2:5)*U,progress:p,amp:2*U,seed:b+11});}
  const wave=seg(t,1.5,2.8);
  for(let r=0;r<3;r++){ctx.globalAlpha=0.35-r*0.08;ctx.strokeStyle=C.light;ctx.lineWidth=(3-r)*U;ctx.beginPath();ctx.ellipse(960*U,540*U,(260+r*180)*U*wave,(70+r*50)*U*wave,0,0,TAU);ctx.stroke();}
  ctx.globalAlpha=1;
  '一笔断流'.split('').forEach((ch,i)=>kit.textReveal(ctx,ch,140*U,(180+i*58)*U,seg(t,1.8+i*0.1,2.1+i*0.1),{size:44*U,color:C.dark,family:kit.FONT.song}));
  ctx.fillStyle=C.seal;kit.rectPath(ctx,190*U,450*U,44*U,44*U);ctx.fill();ctx.fillStyle=C.paper;kit.rectPath(ctx,198*U,458*U,28*U,5*U);ctx.fill();
  kit.subtitle(ctx,['静后一笔',{text:'ONE DRY STROKE',size:26}],{x:660*U,y:H-100*U,w:700*U,size:38,bg:null,color:C.dark});
}
```

## 7 融合接口
- 可借出：朱印 #B02E22、宣纸 #F2ECDE、SimSun、动作 dry-sweep、转场 ink-bloom。
- 相容：红色窗花剪纸、纸雕灯影、板书手绘；对方出纸的层或光，本风格出墨与留白。
- 融合做法：相邻镜用 cut 或 ink-bloom；对方 palette 带宣纸或朱印时，墨笔可以直接画在对方的纸上。
- 不能混：水彩彩色渲染、矢量平涂、霓虹发光、屏幕界面；一流晕就失去水墨判据。

## 8 自检清单
- [ ] 留白在 60% 到 80% 之间，空白处没有淡灰，世界里只有墨阶
- [ ] 主体横跨 50% 画宽、贴近下缘或一侧，对面留大空
- [ ] 墨只取五阶不透明度，没有第二个色相；红只给印章和一个小物件
- [ ] 笔有飞白与深边，块面软边，没有平涂和闭合描边
- [ ] 飞白缝隙逐帧不爬；人物 12fps、其余 24fps
- [ ] 题跋竖排在空白，行首朱印，停留不低于 1.8s
- [ ] 静段总线归零，决断笔的后果只在落笔后出现
- [ ] 转场只有墨晕、横摇、雾，没有溶解和划像
