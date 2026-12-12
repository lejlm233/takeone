# 波普艺术（pop-art）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
六十年代丝网版与波普海报语言讲故事：Ben-Day 网点钉在纸面上，粗黑主版线，平红黄蓝，色版永远对不齐；每帧是一整张印刷海报。
对照 posters/pop-art.webp，像不像看这 5 条：
1. 是印刷物不是插画：纸上是红黄蓝黑四块版，每个中间调都是网点；没有渐变、软阴影、透明。
2. 网点在页空间固定 45°，相机越近点越大（一粒点有硬币大）；屏上每格 < 2~4px 淡成平网，广角不出摩尔纹。
3. 色版相对主版偏移几像素露白缝（错版），每次印刷偏移不同；主版线变宽带、背光侧更重、开口端收分。
4. 三原色平用且大（红 #E4232B、黄 #FFD21F、蓝 #1E62B0），暗部靠红蓝点长满不是黑填，黑只给主版线字。
5. 每帧是一整张印/一版印张/一面墙；标签是纸片 + 黑框 + 版色偏移块固定角，字幕底部正中纸片中文 40px 上英文 28px 下。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'pop-art',
  palette: ['#F8F2E2', '#E4232B', '#FFD21F', '#1E62B0', '#141414'],
  type: ['Arial Black', 'Microsoft YaHei', 'Arial'],
  subtitle: 'bottom-center, 40px CN over 28px EN, 纸片 + 黑框, 不折行',
  moves: ['stamp-down', 'plate-print', 'dot-zoom', 'color-wave', 'flip-card', 'wall-repeat'],
  signature: 'plate-print',
  transitions: ['cut', 'flip', 'through-hole'],
};
```

- plate-print：黄→红→蓝→黑逐版印上，每块落下一声闷响、相对主版偏移露白缝（招牌动作）。
- stamp-down：盖章从 1.1 缩到 1 的短缩、色版滑入配准、落拍。
- dot-zoom：网点页空间 45°，对数拉远从硬币大到整张印，每格 < 2~4px 淡成平网。
- color-wave：一格翻成新配色（波前推进整面墙），份数增加间隔缩短，每翻一次一个爬升音阶。
- flip-card：翻卡 scale X 过零，新印从中点出现。
- wall-repeat：满边满沿的重复印张，各份错版略不同，换一格配色是最强动作。

## 2 实现路线
路线：印刷材质（丝网波普）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`kit.memo('popaper'+W+H,()=>kit.paper(W,H,{tone:'#F8F2E2',seed:2,blotch:0.01,grain:0.02}))`
- 网点：`kit.halftone(ctx,pathFn,{angle:Math.PI/4,step:24*U,color:C.red,density:0.6,maxR:0.7})`
- 色版：`kit.rectPath(ctx,x+offset,y+offset,w,h)` 每版偏移几像素，multiply 叠
- 主版线：`ctx.lineWidth=w; kit.tracePath(ctx,pts,{smooth:false})` 变宽带背光侧重
- 标签字幕：`kit.subtitle(ctx,[…],{x,y,w,bg:'#F8F2E2',color:C.black})` + 偏移色块
关键算法：
1. 网点页空间固定 45°：用 `kit.halftone` 的 `angle=Math.PI/4`，step 按相机换算，屏上格 < 2~4px 时降 density 淡成平网。
2. 错版：每块色版 fill 前 `ctx.translate(±3*U,±3*U)`，黑主版线不动，轮廓旁露白缝；每份印偏移不同（hash 定种子）。
3. 暗部靠红蓝点长满（density→1），不是黑填；黑只给 `kit.tracePath` 主版线字。
4. 逐版印：`seg(t,i*0.2,i*0.2+0.1)` 控制每版出现；盖章 `scale=1.1→1`。
5. 翻卡：`ctx.scale(Math.cos(t*Math.PI),1)` 过零换色，新印从中点出现。

## 3 硬常量
- 配色：纸 #F8F2E2 · 红 #E4232B · 黄 #FFD21F · 蓝 #1E62B0 · 主版 #141414（取自海报）。
- 线宽：主版线变宽 6~14px（背光侧重）· 网点 step 24px（页空间 45°）· 错版偏移 3px · 标签黑框 3px。
- 帧率与抽帧：24fps；盖章 1.1→1 短缩、逐版每 0.2s 一版、翻卡 scale X 过零。
- 字幕：底部正中纸片 + 黑框，中文 40px 上、英文 28px 下、不折行；标签固定角纸片 + 版色偏移块。
- 构图：每帧一整张印/一版/一面墙；一张印 ≥ 画高 1/3；标签左上、字幕底部正中，主体避开。
- 停留：每行 ≥ 拉丁÷15 + 中文÷4.5 + 1.5s；一次一个标题一个标签，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：四色版 → 红黄蓝填充 + 黑主版线；Ben-Day 网点 → `kit.halftone` 45°；错版 → 色版偏移露白缝；重复墙 → 网格循环印张。
- 最低可接受：暖米纸 + 红黄蓝平涂 + 45° 网点 + 黑主版线 + 错版白缝 + 底部纸片字幕。

## 5 禁用项
- 不是半调档案（米色档案柔色）、Risograph（粉蓝黄互印）、丝网旅行海报（风景平色无网点）、瑞士网格排版。
- 不是漫画（面板、气泡、拟声字会把印刷变连环画）；标签做印刷纸片，故事交给旁白。
- 不许屏幕空间网点（像滤镜会游），必须页空间算；不许广角摩尔纹（< 几像素淡平网）。
- 不许脏纸（做旧读成坏扫描）；不许同色压同色（用主版线或纸盘隔开）。
- 不许空白印刷帧（开始就让第一块版已落）；不许主版线不跟填充；一帧不许太多字。
- 转场来自印刷（盖章/穿孔/翻转/逐版印/滑出），无交叉淡化、黑场淡出、翻页。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——逐版印出一张海报，网点钉在纸上
```js
function shotPrint(t) {
  const C={paper:'#F8F2E2',red:'#E4232B',yellow:'#FFD21F',blue:'#1E62B0',ink:'#141414'};
  ctx.drawImage(kit.memo('popaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.01,grain:0.02})),0,0);
  const cx=1120*U, cy=540*U, r=320*U, off=3*U;
  if(seg(t,0.0,0.2)>0){ctx.fillStyle=C.yellow; kit.circlePath(ctx,cx-off,cy-off,r); ctx.fill();}
  if(seg(t,0.2,0.4)>0){ctx.fillStyle=C.red; kit.circlePath(ctx,cx+off,cy,r*0.8); ctx.fill();}
  ctx.globalCompositeOperation='multiply';
  const hd=seg(t,0.4,0.6);
  if(hd>0)kit.halftone(ctx,c=>kit.circlePath(c,cx,cy,r),{angle:Math.PI/4,step:24*U,color:C.blue,density:0.55*hd,maxR:0.7});
  ctx.globalCompositeOperation='source-over';
  const ink=snap(seg(t,0.6,0.9));
  ctx.lineWidth=12*U; ctx.strokeStyle=C.ink; ctx.beginPath(); ctx.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+TAU*ink); ctx.stroke();
  const stamp=1.1-0.1*snap(seg(t,0.9,1.2));
  ctx.save();ctx.translate(560*U,540*U);ctx.scale(stamp,stamp);ctx.translate(-560*U,-540*U);
  kit.textReveal(ctx,'ENERGY',0,580*U,1,{size:150,color:C.red,family:kit.FONT.display});
  kit.textReveal(ctx,'能量',10*U,700*U,1,{size:90,color:C.ink,family:kit.FONT.hei});
  ctx.restore();
  kit.subtitle(ctx,['一杯咖啡的能量',{text:'THE ENERGY',size:28}],{x:660*U,y:H-120*U,w:700*U,size:40,bg:C.paper,color:C.ink});
}
```
### 例 2：招牌镜头——配色波翻过整面墙，一格换色
```js
function shotWave(t) {
  const C={paper:'#F8F2E2',red:'#E4232B',yellow:'#FFD21F',blue:'#1E62B0',ink:'#141414'};
  ctx.drawImage(kit.memo('popaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.01,grain:0.02})),0,0);
  const cols=5, rows=3, cw=340*U, ch=300*U, x0=100*U, y0=120*U;
  const wave=snap(seg(t,0.2,1.8));
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const d=(c+r*0.3)/cols, flipped=wave>d, off=(hash(c*7+r*13,5)*6-3)*U;
    const base=flipped?C.blue:C.yellow, x=x0+c*cw, y=y0+r*ch;
    ctx.fillStyle=base; kit.rectPath(ctx,x+off,y+off,cw-8*U,ch-8*U); ctx.fill();
    ctx.globalCompositeOperation='multiply';
    kit.halftone(ctx,cc=>kit.rectPath(cc,x,y,cw-8*U,ch-8*U),{angle:Math.PI/4,step:20*U,color:C.red,density:0.4,maxR:0.7});
    ctx.globalCompositeOperation='source-over';
    ctx.lineWidth=6*U; ctx.strokeStyle=C.ink; kit.rectPath(ctx,x,y,cw-8*U,ch-8*U); ctx.stroke();
  }
  const flip=Math.cos(seg(t,1.0,1.4)*Math.PI);
  ctx.save();ctx.translate(x0+2*cw, y0+ch);ctx.scale(Math.abs(flip),1);ctx.translate(-(x0+2*cw),-(y0+ch));
  kit.textReveal(ctx,'挡住困意',0,y0+ch+180*U,1,{size:72,color:C.ink,family:kit.FONT.display});ctx.restore();
  kit.subtitle(ctx,['一格翻成新配色',{text:'ONE TILE FLIPS',size:28}],{x:660*U,y:H-120*U,w:700*U,size:40,bg:C.paper,color:C.ink});
}
```

## 7 融合接口
- 可借出：纸 #F8F2E2、红 #E4232B、字体 Arial Black；动作 plate-print；转场 cut / flip
- 相容：文字闪切（text-flash-cuts）、丝印旅行海报（silkscreen-poster）、半调案卷（halftone-dossier）——本风格出重复印张，对方出字卡或网点档案
- 融合做法：对方 palette 带上 `#F8F2E2` 或 `#E4232B`；相邻两镜 transitions 都留 cut，翻色用 flip
- 不能混：Risograph 互印、水彩笔触、暗底发光、矢量平涂讲解——四色版网点一破就不像

## 8 自检清单
- [ ] 只有四色版 + 纸，每个中间调是网点；无渐变软阴影透明
- [ ] 网点页空间 45°，相机越近点越大
- [ ] 每格 < 2~4 屏幕像素淡成平网，广角无摩尔纹
- [ ] 色版错版露白缝，各份不同；主版线变宽背光侧重
- [ ] 暗靠红蓝点长满不是黑填，黑只给主版；无同色压同色
- [ ] 每帧一整张印/版/墙；没有面板气泡拟声字
- [ ] 标签纸片 + 黑框 + 版色偏移块、固定角、一次印入
- [ ] 字幕底部正中纸片中文上英文下不折行
- [ ] 印刷无空白帧、无淡入；转场来自盖章/翻转/逐版印
- [ ] 一次一个标题一个标签，主体避开标签与字幕
