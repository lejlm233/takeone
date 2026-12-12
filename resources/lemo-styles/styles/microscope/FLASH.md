# 显微叙事（microscope）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
真实显微影像原样呈现，一次连续的对数尺度下潜把手里的玻片推到单个细胞，每个数字都从文件的像素尺寸算出来。
对照 posters/microscope.webp，像不像看这 5 条：
1. 玻璃暖纸白 #F4F1EC、台面石墨 #0B0D0F→#2A3036、墨 #181B1F、强调薄荷 #78F0CD（压染色上）/#007A63（压玻璃上）。
2. 对数尺度下潜：画面连续放大，从玻片→组织→细胞，靠尺度突变与细节显现表达，不是硬切。
3. 每个数字从像素尺寸算出来：比例尺、像素计数、放大倍数贴在画面上；读数 40~72px、仪器/计数等宽 20px。
4. 24fps 连续；磨砂面板 rgba(12,14,17,0.74)；衬线只给标题；任何字 ≥ 20px。
5. 显微主体占画面 1/2 以上、居中；读数贴边不盖主体；比例尺常驻角落；底 90px 留来源。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'microscope',
  palette: ['#F4F1EC', '#181B1F', '#78F0CD', '#007A63', '#2A3036'],
  type: ['Arial Narrow', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'serif title + mono readout, 40px, mint accent, on frosted panel',
  moves: ['log-dive', 'scale-reveal', 'pixel-count', 'scale-bar', 'focus-rake', 'frost-panel'],
  signature: 'log-dive',
  transitions: ['cut', 'log-dive', 'focus-rake'],
};
```

- log-dive：连续对数尺度下潜，玻片→组织→细胞（招牌动作）。
- scale-reveal：每到一级细节显现，尺度突变。
- pixel-count：像素计数/放大倍数从尺寸算出、贴画面。
- scale-bar：比例尺常驻角落、随尺度更新。
- focus-rake：焦平面扫过不同深度层。
- frost-panel：读数压磨砂面板上。

## 2 实现路线
路线：实拍替身（显微影像）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 玻璃底：`ctx.fillStyle='#F4F1EC';ctx.fillRect(0,0,W,H)` 暖纸白玻片
- 组织层：`kit.circlePath` / `kit.polyPath` 细胞群 + 染色色块
- 下潜：`const z=Math.pow(10,seg(t,0,1)*3);ctx.scale(z,z)` 对数放大
- 焦扫：`ctx.globalAlpha` 按深度层，focus-rake
- 读数：`kit.subtitle(ctx,[…],{bg:'rgba(12,14,17,0.74)',color:'#78F0CD'})`
关键算法：
1. 对数下潜 `z=10^(seg(t,0,1)*3)`，尺度连续放大 1000×。
2. 每一级画不同细节层（组织→细胞→细胞器），按 z 显现。
3. 读数从"像素尺寸"算：`px=Math.round(base*z)` 显示，比例尺同步。
4. 焦平面 rake：深度层 alpha 随 t 变，模拟对焦。
5. 24fps 连续，磨砂面板压读数，衬线只给标题。

## 3 硬常量
- 配色：玻璃 #F4F1EC · 墨 #181B1F · 薄荷 #78F0CD · 深绿 #007A63 · 台面 #2A3036（取自海报）。
- 线宽：细胞轮廓 2px · 比例尺 4px · 读数 40~72px · 仪器等宽 20px。
- 帧率与抽帧：24fps 连续；对数下潜平滑无步进；焦平面扫过。
- 字幕：读数 40~72px、仪器/计数等宽 20px、标签 20~34px、中文 ≥ 20px；衬线只给标题。
- 构图：显微主体占画面 ≥ 1/2、居中；读数贴边磨砂板；比例尺常驻角落；底 90px 来源。

## 4 素材与降级
- 需要：真实授权显微影像（用户 import_media 导入），无素材用图元替身。
- 替身：显微影像 → 细胞圆/polygon + 染色色块；对数下潜 → scale 10^n；比例尺 → 线段 + 数字；磨砂 → rgba 面板。
- 最低可接受：玻片底 + 细胞群 + 对数下潜 + 比例尺 + 磨砂读数板。

## 5 禁用项
- 不许数字不来自像素尺寸（比例尺/计数要自洽）。
- 不许下潜用硬切（连续对数放大）。
- 不许读数小于 20px。
- 不许衬线用多处（只给标题）。
- 不许比例尺缺席（常驻角落）。
- 转场用下潜/焦扫，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——对数下潜看细胞
```js
function shotDive(t){
  const C={glass:'#F4F1EC',ink:'#181B1F',mint:'#007A63'};
  ctx.fillStyle=C.glass;ctx.fillRect(0,0,W,H);
  const z=Math.pow(10,seg(t,0,1)*2.4);
  ctx.save();ctx.translate(960*U,540*U);ctx.scale(z,z);ctx.translate(-960*U,-540*U);
  for(let i=0;i<14;i++){
    const a=hash(i,1)*TAU,r=hash(i,2)*260*U;
    ctx.fillStyle=i%3===0?'rgba(120,240,205,0.35)':'rgba(24,27,31,0.12)';
    kit.circlePath(ctx,960*U+Math.cos(a)*r,540*U+Math.sin(a)*r,(30+hash(i,3)*50)*U);ctx.fill();
    ctx.strokeStyle=C.mint;ctx.lineWidth=2*U/z;kit.circlePath(ctx,960*U+Math.cos(a)*r,540*U+Math.sin(a)*r,(30+hash(i,3)*50)*U);ctx.stroke();
  }
  ctx.restore();
  const px=Math.round(500*z);
  kit.subtitle(ctx,['放大 '+px+'×',{text:'PIXELS: '+px,size:22}],{x:120*U,y:H-140*U,w:900*U,size:40,bg:'rgba(12,14,17,0.74)',color:'#78F0CD'});
}
```
### 例 2：招牌镜头——焦平面扫过与比例尺
```js
function shotFocus(t){
  const C={glass:'#F4F1EC',ink:'#181B1F',mint:'#78F0CD'};
  ctx.fillStyle=C.glass;ctx.fillRect(0,0,W,H);
  for(let layer=0;layer<3;layer++){
    const focus=Math.abs(layer-seg(t,0.1,0.9)*2);
    ctx.globalAlpha=0.25+0.6*(1-Math.min(1,focus));
    for(let i=0;i<9;i++){
      ctx.fillStyle=layer===1?'rgba(0,122,99,0.3)':'rgba(24,27,31,0.15)';
      kit.circlePath(ctx,(280+i*170)*U,(360+layer*180)*U,(50+hash(i,layer)*40)*U);ctx.fill();
    }
  }
  ctx.globalAlpha=1;
  ctx.strokeStyle=C.mint;ctx.lineWidth=4*U;ctx.beginPath();ctx.moveTo(120*U,H-160*U);ctx.lineTo(420*U,H-160*U);ctx.stroke();
  kit.textReveal(ctx,'10 µm',130*U,H-190*U,seg(t,0.3,0.7),{size:30,color:C.mint,family:kit.FONT.mono});
  kit.subtitle(ctx,['焦平面',{text:'FOCUS PLANE',size:22}],{x:120*U,y:100*U,w:900*U,size:40,bg:'rgba(12,14,17,0.74)',color:C.mint});
}
```

## 7 融合接口
- 可借出：薄荷 #78F0CD、等宽字体 Consolas、招牌动作 log-dive、转场 focus-rake。
- 相容：安检 X 光（仪器读数）、点云测绘（测量）、雷达扫描（仪表）。
- 融合做法：对方 palette 带 #181B1F；相邻镜 transitions 用 focus-rake 或 cut；显微镜与对方仪表镜交替。
- 不能混：水彩、赛璐璐、波普——显微写实一遇特效就假。

## 8 自检清单
- [ ] 对数尺度连续下潜，玻片→组织→细胞
- [ ] 每个数字从像素尺寸算出，比例尺常驻角落
- [ ] 读数 40~72px、等宽 20px、字 ≥ 20px
- [ ] 24fps 连续、磨砂面板压读数、衬线只给标题
- [ ] 焦平面扫过不同深度层
- [ ] 显微主体占 1/2 以上居中，读数贴边
