# 构成主义蒙太奇（kino-montage）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
档案影像、照片与文件全被印成同一张墨加纸的海报、只有一种红，按 120 BPM 机械节拍切开。
对照 posters/kino-montage.webp，像不像看这 5 条：
1. 只有三色：红 #D52B1E（带/楔/块/关键数字/圈引线/唯一赢家）、墨 #141210（字/梁/窗框/暗底）、纸 #EDE4D0（底/反白字/剪影白边）；没有第四色。
2. 所有素材被印成同一张墨加纸海报：斜带、楔形、方块、大字按构成主义对角构图，红只给关键。
3. 按 120 BPM 机械节拍切开：每一刀落拍、硬切，斜带楔形指方向，比较里只有一个赢家（红）。
4. 中文展示黑体 900 字重 110~210px、竖排每字 170px；数字英文展示 230~440px 全大写宽字距；字压在墨带上。
5. 主体是斜带与大字构成的对角结构、占满画面；红楔是视觉焦点；字幕压墨带反白，不飘在纸面。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'kino-montage',
  palette: ['#D52B1E', '#141210', '#EDE4D0'],
  type: ['Arial Black', 'Impact', 'Microsoft YaHei'],
  subtitle: 'constructivist caption, 40px CN white on ink band, one red word',
  moves: ['diagonal-band', 'wedge-cut', 'beat-slice', 'type-block', 'red-verdict', 'photo-print'],
  signature: 'beat-slice',
  transitions: ['cut', 'beat-slice', 'wedge-cut'],
};
```

- diagonal-band：斜带按构成主义对角穿过画面（招牌动作之一）。
- wedge-cut：红楔形切入、指方向或判赢家。
- beat-slice：按 120 BPM 机械硬切（招牌动作）。
- type-block：巨大字块压在墨带上、全大写宽字距。
- red-verdict：比较里的唯一赢家给红。
- photo-print：素材印成墨加纸海报质感。

## 2 实现路线
路线：纯 2D 平涂图形（构成海报）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.fillStyle='#EDE4D0';ctx.fillRect(0,0,W,H)` 纸
- 墨带：`kit.polyPath(ctx,pts)` 斜带 #141210 对角穿画
- 红楔：`kit.polyPath(ctx,wedge)` #D52B1E 焦点楔形
- 大字：`kit.textReveal(ctx,'КИНО',x,y,k,{size:200,color:'#141210',family:kit.FONT.display})`
- 字幕：`kit.subtitle(ctx,[…],{bg:'#141210',color:'#EDE4D0'})` 反白压墨带
关键算法：
1. 三色锁死：红/墨/纸，绝不加第四色。
2. 节拍切 `q=Math.round(t*8)/8`（120BPM 十六分），每次剪辑落 q。
3. 斜带按对角 `polyPath` 硬边，红楔压在焦点。
4. 大字块压墨带反白，中文可竖排每字 170px。
5. 比较只一个赢家给红，其余墨/纸。

## 3 硬常量
- 配色：红 #D52B1E · 墨 #141210 · 纸 #EDE4D0（取自海报，只有三色）。
- 线宽：斜带硬边无描边 · 红楔硬边 · 大字 200px · 字幕 40px。
- 帧率与抽帧：24fps；120BPM 硬切落拍；节奏机械无弹性缓动。
- 字幕：中文展示 110~210px（竖排每字 170px）、数字英文 230~440px 全大写宽字距、字幕 40px 反白压墨带。
- 构图：斜带对角构图铺满 100% 画面；红楔焦点占画面 1/4 居中；大字 200px 压墨带；字幕压墨带反白不飘纸面。

## 4 素材与降级
- 需要：无，纯代码（真实档案影像可 import_media 导入当底再印成墨纸）。
- 替身：档案影像 → 深色剪影多边形印在纸上；报纸 → 墨线纹理；楔形 → polyPath 红三角。
- 最低可接受：三色 + 墨斜带对角 + 红楔焦点 + 巨大字块 + 反白字幕压带。

## 5 禁用项
- 不许第四种颜色。
- 不许剪辑不落拍（120BPM 硬切）。
- 不许柔边/弹性（构成主义是硬边机械）。
- 不许两个赢家都给红（比较只一个红）。
- 不许字幕飘在纸面（压墨带反白）。
- 转场用楔切/硬切，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——斜带对角与巨大字块
```js
function shotBand(t){
  const C={red:'#D52B1E',ink:'#141210',paper:'#EDE4D0'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const slide=snap(seg(t,0.1,0.7))*400*U;
  ctx.fillStyle=C.ink;kit.polyPath(ctx,[[-200*U+slide,900*U],[700*U+slide,200*U],[1100*U+slide,200*U],[200*U+slide,900*U]]);ctx.fill();
  ctx.fillStyle=C.red;kit.polyPath(ctx,[[1180*U,140*U],[1560*U,140*U],[1180*U,520*U]]);ctx.fill();
  kit.textReveal(ctx,'KINO',760*U,620*U,seg(t,0.4,0.9),{size:220,color:C.ink,family:kit.FONT.display});
  kit.textReveal(ctx,'蒙太奇',120*U,160*U,seg(t,0.5,1.0),{size:90,color:C.red,family:kit.FONT.display});
  kit.subtitle(ctx,['构成主义',{text:'MONTAGE',size:26}],{x:120*U,y:H-110*U,w:900*U,size:40,bg:C.ink,color:C.paper});
}
```
### 例 2：招牌镜头——节拍硬切与唯一赢家红
```js
function shotBeat(t){
  const C={red:'#D52B1E',ink:'#141210',paper:'#EDE4D0'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const q=Math.round(t*8)/8;
  const block=(Math.floor(q)%2===0)?0:1;
  ctx.fillStyle=C.ink;kit.rectPath(ctx,block?100*U:900*U,180*U,720*U,640*U);ctx.fill();
  ctx.fillStyle=C.red;kit.rectPath(ctx,block?820*U:120*U,300*U,180*U,180*U);ctx.fill();
  kit.textReveal(ctx,block?'WIN':'',block?860*U:160*U,560*U,seg(t,0.3,0.6),{size:120,color:C.red,family:kit.FONT.display});
  kit.textReveal(ctx,'1928',120*U,H-160*U,seg(t,0.1,0.5),{size:62,color:C.ink,family:kit.FONT.mono});
  kit.subtitle(ctx,['唯一赢家',{text:'ONE WINNER',size:26}],{x:120*U,y:H-110*U,w:900*U,size:40,bg:C.ink,color:C.paper});
}
```

## 7 融合接口
- 可借出：红 #D52B1E、展示字体 Arial Black、招牌动作 beat-slice、转场 wedge-cut。
- 相容：间谍片头（四版油墨红）、波普艺术（印刷色版）、字幕新闻（红色裁决）。
- 融合做法：对方 palette 带 #141210 墨；相邻镜 transitions 用 wedge-cut 或 cut；构成镜与对方字卡镜按拍交替。
- 不能混：水彩、霓虹、赛璐璐——三色墨纸一遇特效就破。

## 8 自检清单
- [ ] 只有红墨纸三色，无第四色
- [ ] 斜带楔形对角构图，占满画面
- [ ] 剪辑全部落 120BPM 拍，机械硬切无弹性
- [ ] 巨大字块压墨带，中文竖排每字 170px
- [ ] 比较只有一个赢家给红
- [ ] 字幕反白压墨带，不飘纸面
