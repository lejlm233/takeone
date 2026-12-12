# 油画厚涂（impasto）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
每一帧都是刮刀抹上去的厚油画：大块硬边色面被斜光照出颜料脊，静态的画绝不动，只有故事里会动的东西才动。
对照 posters/impasto.webp，像不像看这 5 条：
1. 大块硬边色面 + 颜料脊：每笔有厚度与斜光高光/暗边，色块边缘是刮刀的硬边与拖痕，不是柔边。
2. 先定明度（每景至少 3 个明度值）再上色；默认暖光对冷影；最亮最纯的彩度只给故事主体（一个道具/一群人/一个光源），不给背景。
3. 每笔可拖第二个颜色（c2）进第一色，形成双色拖痕；背景明度层次靠明度不靠彩度。
4. 平滑 24fps 不阶梯不掉帧——清晰度是硬要求；静态的画绝不动，只有故事里会动的东西才动。
5. 主体色面占画面 1/2 以上、大色块构图；字幕衬线展示字 ≤ 2 行压平静色面，标题衬线压安静区。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'impasto',
  palette: ['#2E4866', '#E8A86B', '#D98F42', '#7A4B8C', '#EDE0C0'],
  type: ['Georgia', 'Times New Roman', 'Microsoft YaHei'],
  subtitle: 'plain serif caption, 34px, max 2 lines on a calm color field',
  moves: ['knife-stroke', 'ridge-light', 'two-color-drag', 'value-block', 'subject-pop', 'camera-settle'],
  signature: 'knife-stroke',
  transitions: ['cut', 'knife-stroke', 'camera-settle'],
};
```

- knife-stroke：刮刀抹出大块硬边色面、带拖痕（招牌动作）。
- ridge-light：颜料脊被斜光照出高光 + 暗边，出厚度。
- two-color-drag：每笔拖第二色 c2 进第一色，双色拖痕。
- value-block：先摆 3 档明度色块再上色。
- subject-pop：主体用最亮最纯彩度，从背景跳出。
- camera-settle：相机平滑缓慢移动、不清不阶梯。

## 2 实现路线
路线：绘画笔触（油画厚涂）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底：`ctx.fillStyle='#2E4866';ctx.fillRect(0,0,W,H)` 冷影基调
- 明度块：`kit.polyPath(ctx,pts)` 三档明度大色块铺构图
- 刮刀笔：`kit.polyPath(ctx,strokePts)` 硬边色面 + 拖痕
- 颜料脊：`ctx.strokeStyle=高光;ctx.lineWidth=4*U` 笔一侧高光一侧暗边
- 双色拖：`kit.markerFill(ctx,pathFn,c2,0.4)` 第二色拖进第一色
关键算法：
1. 三档明度先铺：暗/中/亮各占画面一块，暖光对冷影。
2. 刮刀笔用不规则多边形硬边 + 拖痕尖角，不用柔边。
3. 颜料脊：笔一侧画亮线一侧画暗线，模拟斜光厚度。
4. 双色拖：主体笔拖 c2 进 c1，markerFill alpha 0.4。
5. 最纯彩度只给主体，背景降饱和；24fps 平滑，静画不动。

## 3 硬常量
- 配色：冷影 #2E4866 · 暖光 #E8A86B · 主体 #D98F42 · 紫 #7A4B8C · 米白 #EDE0C0（示例组，冷暖对可换）。
- 线宽：颜料脊高光 4px · 拖痕尖角 30px · 字幕 34px · 色块边硬边无描边。
- 帧率与抽帧：24fps 平滑不阶梯不掉帧；静画不动，只有会动的东西动。
- 字幕：朴素衬线 ≤ 2 行、34px、压平静色面，标题衬线压安静区。
- 构图：主体色面占画面 ≥ 1/2、大色块；三档明度分布；字幕区留一块平静色面；边缘可出血。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：刮刀厚涂 → 硬边多边形 + 脊高光暗边；颜料厚度 → 双色拖 + 高光；明度结构 → 三档色块。
- 最低可接受：三档明度硬边色块 + 颜料脊高光暗边 + 主体最纯彩度 + 双色拖痕 + 衬线字幕。

## 5 禁用项
- 不许柔边/渐变（厚涂是硬边 + 颜料脊）。
- 不许背景抢主体彩度（最纯只给主体）。
- 不许无明度结构（每景至少 3 档明度）。
- 不许静画乱动（只有故事里会动的东西动）。
- 不许 12fps 抽帧（24fps 平滑清晰度是硬要求）。
- 转场用刮刀笔扫过，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——刮刀抹出厚涂色面
```js
function shotImpasto(t){
  const C={shadow:'#2E4866',mid:'#5B6E84',light:'#E8A86B',subject:'#D98F42'};
  ctx.fillStyle=C.shadow;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.mid;kit.polyPath(ctx,[[0,0],[1100*U,0],[820*U,H],[0,H]]);ctx.fill();
  ctx.fillStyle=C.light;kit.polyPath(ctx,[[1100*U,0],[W,0],[W,520*U],[900*U,420*U]]);ctx.fill();
  const k=seg(t,0.2,0.9);
  const stroke=[[560*U,760*U],[720*U,380*U],[980*U,420*U],[1120*U,780*U],[880*U,700*U]];
  ctx.globalAlpha=k;ctx.fillStyle=C.subject;kit.polyPath(ctx,stroke);ctx.fill();
  ctx.strokeStyle='#F2C57E';ctx.lineWidth=4*U;kit.pencilLine(ctx,[[720*U,380*U],[980*U,420*U],[1120*U,780*U]],{color:'#F2C57E',width:4*U});
  ctx.globalAlpha=0.4*k;kit.markerFill(ctx,c=>kit.polyPath(c,stroke),'#7A4B8C',0.4);ctx.globalAlpha=1;
  kit.subtitle(ctx,['厚涂',{text:'IMPASTO',size:26}],{x:120*U,y:H-110*U,w:800*U,size:34,bg:null,color:C.light});
}
```
### 例 2：招牌镜头——主体跳出与相机缓移
```js
function shotSubject(t){
  const C={shadow:'#2E4866',mid:'#4A5A70',subject:'#D98F42',ridge:'#F2C57E'};
  ctx.fillStyle=C.shadow;ctx.fillRect(0,0,W,H);
  const cam=ease.inOutCubic(seg(t,0,1))*40*U;
  for(let i=0;i<5;i++){
    ctx.fillStyle=i%2?C.mid:'#3B4B5E';
    kit.polyPath(ctx,[[i*400*U-cam,200*U],[i*400*U+340*U-cam,200*U],[i*400*U+280*U-cam,H],[i*400*U-60*U-cam,H]]);ctx.fill();
  }
  const sub=[[720*U,340*U],[1240*U,340*U],[1340*U,820*U],[620*U,820*U]];
  ctx.fillStyle=C.subject;kit.polyPath(ctx,sub);ctx.fill();
  ctx.strokeStyle=C.ridge;ctx.lineWidth=4*U;kit.pencilLine(ctx,[[720*U,340*U],[1240*U,340*U]],{color:C.ridge,width:4*U});
  kit.markerFill(ctx,c=>kit.polyPath(c,sub),'#E07B39',0.35);
  kit.subtitle(ctx,['主体跳出',{text:'SUBJECT POPS',size:26}],{x:120*U,y:H-110*U,w:800*U,size:34,bg:null,color:'#EDE0C0'});
}
```

## 7 融合接口
- 可借出：暖光 #E8A86B、衬线字体 Georgia、招牌动作 knife-stroke、转场 camera-settle。
- 相容：彩铅剖面（笔触）、铜版画（上色）、流场风线（绘画质感）。
- 融合做法：对方 palette 带 #2E4866 冷影；相邻镜 transitions 用 knife-stroke 或 cut；厚涂镜与对方绘画镜交替。
- 不能混：霓虹、赛璐璐、印刷网点——厚涂颜料脊一遇光效就破。

## 8 自检清单
- [ ] 大块硬边色面 + 颜料脊高光暗边，无柔边渐变
- [ ] 每景至少 3 档明度，暖光对冷影
- [ ] 最亮最纯彩度只给主体，背景降饱和
- [ ] 每笔可拖第二色进第一色，双色拖痕
- [ ] 24fps 平滑不阶梯，静画不动
- [ ] 字幕衬线 ≤ 2 行压平静色面
