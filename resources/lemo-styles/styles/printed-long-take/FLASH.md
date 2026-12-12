# 印刷长镜头（printed-long-take）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一个 3D 世界被画成刮版画——只有墨、纸和一点红——由一条不断的镜头穿过去，深度和天气全部靠刻线的疏密做出来。没有切镜，只有推镜；黑是刻痕、白是留纸、亮处靠刮开。
对照 posters/printed-long-take.webp，像不像看这 5 条：
1. 暖白纸 + 暖黑墨（不用纯黑纯白）+ 一点红；所有形体由刻线疏密构成，不靠灰填充。
2. 一条不断的长镜头穿过世界：进林、过桥、穿街、登高，镜头带惯性、每段停留处减速。
3. 深度靠线密度：近处线疏粗、远处线密细；天气（雨、雾）靠斜向细线与留白做出。
4. 纸面闪动与斑点在 12Hz 步进，与 30fps 输出无关；红只给关键物件（伞、灯、标记）。
5. 中文与英文各占一行、衬线 bold；画面铺满、主体占 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'printed-long-take',
  palette: ['#EDE5CD', '#16171B', '#C4332B', '#DFA443', '#494845'],
  type: ['Georgia', 'Arial', 'Microsoft YaHei'],
  subtitle: 'serif bold, 30px, one line CN + one line EN, red accent only',
  moves: ['camera-glide', 'hatch-depth', 'weather-rule', 'ink-boil', 'red-key', 'detail-reveal'],
  signature: 'hatch-depth',
  transitions: ['cut', 'camera-glide', 'detail-reveal'],
};
```

- camera-glide：相机带惯性穿行、停留处减速、不许弹跳（招牌动作之一）。
- hatch-depth：靠刻线疏密做深度，近疏远密（招牌动作）。
- weather-rule：雨/雾用斜向细线与留白规则生成。
- ink-boil：纸面斑点 12Hz 步进、非输出帧率。
- red-key：唯一红给关键物件，不泛滥。
- detail-reveal：推近时细节从刻线里逐渐显出。

## 2 实现路线
路线：刮版画长镜头。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('pl'+W+H,()=>kit.paper(W,H,{tone:'#EDE5CD',seed:4,grain:0.05})),0,0)`
- 远景：`kit.hatch(ctx,pts,{angle:-0.5,gap:6,color:'#494845'})` 密线
- 近景：`kit.hatch(ctx,pts,{angle:-0.5,gap:16,color:'#16171B'})` 疏线
- 红物：`kit.polyPath(ctx,pts);ctx.fill()` 只一件用 #C4332B
- 字幕：`kit.subtitle(ctx,['长镜',{text:'LONG TAKE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#16171B'})`
关键算法：
1. 相机 `camX=lerp(a,b,ease.inOutCubic(seg(t,0,1)))`，带惯性、停留处减速。
2. 深度分层：三层 hatch，gap 由远到近 6/11/16px。
3. 纸面闪动 `floor(t*12)/12`，与 30fps 无关。
4. 红只给一件：`redOnly=true` 的物件才用 #C4332B。
5. 中英各一行，衬线 bold。

## 3 硬常量
- 配色：纸 #EDE5CD · 墨 #16171B · 红 #C4332B · 暖黄 #DFA443 · 灰墨 #494845（取自海报；不用纯黑白，不加第三种灰填充）。
- 线宽：远景刻线 6px 间距 · 近景 16px · 红件描边 3px · 字 30px。
- 帧率与抽帧：输出 30fps；纸面闪动/斑点 12Hz 步进，与输出帧率无关。
- 字幕：衬线 bold 30px、中文一行英文一行；红只给关键物件。
- 构图：画面铺满纸面；主体占 ≥ 2/3；红件落在视觉焦点；字幕离底 90px。

## 4 素材与降级
- 需要：无，纯代码；3D 世界用分层刻线剪影近似。
- 替身：3D 场景 → 多层 hatch 平面；天气 → 斜线规则；纸面闪动 → 12Hz 斑点；红件 → 单色多边形。
- 最低可接受：暖纸 + 三层疏密刻线 + 一条惯性推镜 + 一件红物 + 双语衬线字幕。

## 5 禁用项
- 不许切镜（一条长镜贯穿）。
- 不许纯黑纯白、不许灰填充。
- 不许弹跳（相机只惯性缓动）。
- 不许红泛滥（只一件）。
- 不许镜头匀速（停留处必须减速）。
- 转场用 camera-glide / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——惯性推镜穿过刻线林
```js
function shotGlide(t){
  const C={paper:'#EDE5CD',ink:'#16171B',red:'#C4332B',grey:'#494845'};
  ctx.drawImage(kit.memo('pl'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:4,grain:0.05})),0,0);
  const cam=ease.inOutCubic(seg(t,0,1))*300*U;
  for(let layer=0;layer<3;layer++){
    const gap=(6+layer*5)*U,spd=0.2+layer*0.35,off=(cam*spd)%(gap*4);
    for(let x=-gap;x<W+gap;x+=gap*4){
      const px=x-off;
      kit.hatch(ctx,c=>{kit.rectPath(c,px,120*U,120*U,H-240*U)},{angle:-0.4,gap,width:1,color:layer===2?C.ink:C.grey});
    }
  }
  const rx=W/2-cam*0.5;
  ctx.fillStyle=C.red;kit.polyPath(ctx,[[rx,340*U],[rx+60*U,340*U],[rx+60*U,540*U],[rx,540*U]]);ctx.fill();
  kit.subtitle(ctx,['林间',{text:'FOREST',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——纸面 12Hz 闪动与红件显出
```js
function shotBoil(t){
  const C={paper:'#EDE5CD',ink:'#16171B',red:'#C4332B'};
  ctx.drawImage(kit.memo('pl'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:4,grain:0.05})),0,0);
  const phase=Math.floor(t*12)/12;
  for(let i=0;i<26;i++){
    const x=hash(i,1)*W,y=hash(i,2)*H;
    ctx.globalAlpha=0.15+0.25*hash(i+Math.floor(phase*12),3);
    ctx.fillStyle=C.ink;kit.circlePath(ctx,x,y,(2+hash(i,4)*3)*U);ctx.fill();
  }
  ctx.globalAlpha=1;
  const reveal=seg(t,0.2,0.8);
  ctx.fillStyle=C.red;kit.polyPath(ctx,[[W/2-90*U,300*U],[W/2+90*U,300*U],[W/2+90*U,660*U],[W/2-90*U,660*U]]);ctx.globalAlpha=reveal;ctx.fill();ctx.globalAlpha=1;
  kit.subtitle(ctx,['红灯',{text:'RED LAMP',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：暖纸 #EDE5CD、暖墨 #16171B、招牌动作 hatch-depth、转场 camera-glide。
- 相容：木刻（刻线）、铜版画（线密度）、移轴（微缩景深靠线密）。
- 融合做法：对方 palette 带暖纸 #EDE5CD；相邻镜 transitions 用 camera-glide 或 cut；长镜与对方刻线镜交替。
- 不能混：霓虹、水彩、赛璐璐——刻线遇光效/厚涂就破。

## 8 自检清单
- [ ] 暖纸 + 暖黑墨 + 一点红，不用纯黑白、不加灰填充
- [ ] 一条不断长镜、惯性推镜、停留处减速、不弹跳
- [ ] 深度靠刻线疏密、天气靠斜线规则
- [ ] 纸面闪动 12Hz 步进、与 30fps 无关
- [ ] 红只给一件、双语衬线字幕、主体占 2/3
- [ ] 转场用 camera-glide/cut，无交叉淡化
