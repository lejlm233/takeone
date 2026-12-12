# Risograph 孔版印刷（risograph）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
每一帧都像一版一版印出来的孔版印刷品：2–3 个半透明专色叠在暖纸上，网点、墨粒、版与版之间永远差几个像素。错位是特征，不是错误。
对照 posters/risograph.webp，像不像看这 5 条：
1. 暖白纸（约 #F4EEE2，不用纯白）+ 2–3 个半透明专色（海报取黄、粉、黄绿）叠印，叠处颜色变深。
2. 网点纹理：每个色版一层规则网点，版与版错位几像素，露出纸白缝。
3. 角色一拍二 12fps；镜头一拍一 24fps；二级动作（围巾、旗）用行波正弦。
4. 颗粒只 boil 约三分之一，纸纹与墨斑只在切点变；不做满屏随机噪点。
5. 标题重量级粗体、字幕几何无衬线；画面占满、主体占 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'risograph',
  palette: ['#F4EEE2', '#F2E79B', '#F358A6', '#CAC81A', '#2A2A2A'],
  type: ['Arial', 'Arial', 'Microsoft YaHei'],
  subtitle: 'geometric sans, 30px, bold; two-three spot inks misregistered on warm paper',
  moves: ['ink-stack', 'misregister', 'halftone-fill', 'ink-boil', 'wave-sec', 'cut-snap'],
  signature: 'misregister',
  transitions: ['cut', 'cut-snap', 'ink-stack'],
};
```

- ink-stack：2–3 个半透明色版叠印，叠处变深（招牌动作之一）。
- misregister：版与版错位几像素、露纸白缝（招牌动作）。
- halftone-fill：形体用规则网点填充，不平滑。
- ink-boil：颗粒只约三分之一 boil，不满屏随机。
- wave-sec：二级动作用行波正弦（围巾、旗、尾巴）。
- cut-snap：切点纸纹/墨斑才变，镜头一拍一。

## 2 实现路线
路线：孔版叠印图解。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('ri'+W+H,()=>kit.paper(W,H,{tone:'#F4EEE2',seed:5,grain:0.05})),0,0)`
- 黄版：`kit.halftone(ctx,rect,{color:'#F2E79B',angle:0.2,gap:12,alpha:0.8})`
- 粉版：`kit.halftone(ctx,rect,{color:'#F358A6',angle:0.5,gap:12,alpha:0.8})` 错位 6px
- 绿版：`kit.halftone(ctx,rect2,{color:'#CAC81A',angle:0.8,gap:12,alpha:0.8})`
- 字幕：`kit.subtitle(ctx,['印刷',{text:'RISO',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#2A2A2A'})`
关键算法：
1. 三层色版逐层叠：`globalAlpha≈0.8`，叠处自然变深。
2. 错位 `dx=6*U` 固定，每版不同方向与角度。
3. 网点 `kit.halftone` 规则点，二级动作 `y=sin(t*3+x*0.01)*amp`。
4. boil 只作用约 1/3 区域：`hash(i,1)<0.33` 才改变点位。
5. 角色帧 `frame=floor(t*12)%4`，一拍二。

## 3 硬常量
- 配色：纸 #F4EEE2 · 黄 #F2E79B · 粉 #F358A6 · 黄绿 #CAC81A · 墨 #2A2A2A（取自海报；专色只 2–3 个）。
- 线宽：网点间距 12px · 错位 6px · 描边 2px · 字 30px。
- 帧率与抽帧：角色一拍二 12fps；镜头一拍一 24fps；分级相机会被读成抖动。
- 字幕：几何无衬线 30px、标题重量级粗体；字带网点、不平滑。
- 构图：画面铺满纸；主体占 ≥ 2/3；三版错位可见；字幕离底 90px。

## 4 素材与降级
- 需要：无，纯代码；网点和墨粒程序化生成。
- 替身：孔版叠印 → 三层半透明 halftone；错位 → 固定位移；二级动作 → 行波正弦；颗粒 → 局部 boil。
- 最低可接受：暖纸 + 2–3 色半透明网点叠印 + 版错位露白 + 一拍二角色 + 几何字幕。

## 5 禁用项
- 不许超过 3 个专色。
- 不许纯白纸。
- 不许版完全对齐（必须错位几像素）。
- 不许满屏随机噪点（boil 只约 1/3）。
- 不许镜头分级（一拍一，否则读成抖动）。
- 转场用 cut / ink-stack，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——三版叠印的圆号角色
```js
function shotStack(t){
  const C={paper:'#F4EEE2',yellow:'#F2E79B',pink:'#F358A6',green:'#CAC81A',ink:'#2A2A2A'};
  ctx.drawImage(kit.memo('ri'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:5,grain:0.05})),0,0);
  const bx=W/2-220*U,by=240*U,bw=440*U,bh=520*U;
  ctx.globalAlpha=0.8;kit.halftone(ctx,c=>{kit.rectPath(c,bx,by,bw,bh)},{color:C.yellow,angle:0.2,step:12,density:0.6});
  kit.halftone(ctx,c=>{kit.rectPath(c,bx+6*U,by+6*U,bw,bh)},{color:C.pink,angle:0.5,step:12,density:0.6});
  kit.halftone(ctx,c=>{kit.rectPath(c,bx-4*U,by+8*U,bw*0.6,bh)},{color:C.green,angle:0.8,step:12,density:0.6});
  ctx.globalAlpha=1;
  const wave=Math.sin(t*3)*20*U;
  ctx.fillStyle=C.ink;kit.polyPath(ctx,[[bx+bw-60*U,by+bh-120*U+wave],[bx+bw+40*U,by+bh-140*U+wave],[bx+bw+40*U,by+bh-90*U+wave],[bx+bw-60*U,by+bh-70*U+wave]]);ctx.fill();
  kit.subtitle(ctx,['叠印',{text:'STACK',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——版错位与局部墨粒 boil
```js
function shotMisreg(t){
  const C={paper:'#F4EEE2',yellow:'#F2E79B',pink:'#F358A6',ink:'#2A2A2A'};
  ctx.drawImage(kit.memo('ri'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:5,grain:0.05})),0,0);
  const k=seg(t,0,0.7),dx=6*U*k;
  ctx.globalAlpha=0.8;
  kit.halftone(ctx,c=>{kit.rectPath(c,260*U,240*U,640*U,520*U)},{color:C.yellow,angle:0.2,step:12,density:0.6});
  kit.halftone(ctx,c=>{kit.rectPath(c,260*U+dx,240*U+dx,640*U,520*U)},{color:C.pink,angle:0.5,step:12,density:0.6});
  ctx.globalAlpha=1;
  const frame=Math.floor(t*12)%4;
  ctx.fillStyle=C.ink;kit.circlePath(ctx,580*U+frame*8*U,500*U,60*U);ctx.fill();
  kit.subtitle(ctx,['错位',{text:'MISREGISTER',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：黄 #F2E79B、粉 #F358A6、招牌动作 misregister、转场 ink-stack。
- 相容：波普（网点）、丝网海报（专色叠印）、斑点平涂（半透明色块）。
- 融合做法：对方 palette 带暖纸 #F4EEE2；相邻镜 transitions 用 ink-stack 或 cut；孔版镜与对方网点镜交替。
- 不能混：霓虹、赛璐璐、水彩——网点遇光效/厚涂就破。

## 8 自检清单
- [ ] 暖白纸 + 2–3 半透明专色叠印、叠处变深
- [ ] 规则网点填充、版错位几像素露纸白缝
- [ ] 角色一拍二 12fps、镜头一拍一 24fps
- [ ] 颗粒只约 1/3 boil、纸纹墨斑只在切点变
- [ ] 标题粗体、字幕几何无衬线、主体占 2/3
- [ ] 转场用 cut/ink-stack，无交叉淡化
