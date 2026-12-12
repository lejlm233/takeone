# 微游戏快闪（microgame）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
每局只有一个吼出来的命令词、2.5~4 秒、一个动作、一个结果，每局换一种完全不同的美术媒介，而且越来越快。
对照 posters/microgame.webp，像不像看这 5 条：
1. 每局 = 一个命令词 + 一个动作 + 一个结果，2.5~4s；命令词只出现一次，画面与指令不重复烧字。
2. 每局换一种美术媒介（像素/线稿/剪影/色块等），相邻两局媒介差异拉到最大，一眼看出换了游戏。
3. 节奏越来越快：局时长逐局缩短，角色早期一拍二/8fps、高潮一拍一；相机/转场/计时火花永远一拍一。
4. 命令词就是字幕——巨大、吼出来、居中上 1/3、停留够读一次；结果用一个明确的对/错符号（勾/叉）。
5. 每局主体占画面 1/2 以上居中；命令词不与结果重叠；计时火花/进度条压角落。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'microgame',
  palette: ['#12141A', '#F4F1E8', '#E8301A', '#F2D23A', '#5B7CFA'],
  type: ['Arial Black', 'Impact', 'Microsoft YaHei'],
  subtitle: 'the command word itself, huge 120px centered upper, shown once',
  moves: ['command-slam', 'action-beat', 'result-stamp', 'medium-swap', 'speed-ramp', 'timer-spark'],
  signature: 'medium-swap',
  transitions: ['cut', 'medium-swap', 'command-slam'],
};
```

- command-slam：命令词巨大砸入、只出现一次（招牌动作之一）。
- action-beat：一个动作落一拍，干净到位。
- result-stamp：结果用对/错符号盖章式落定。
- medium-swap：每局换一种美术媒介，差异拉满（招牌动作）。
- speed-ramp：局时长逐局缩短、越来越快。
- timer-spark：计时火花/进度条压角落、一拍一。

## 2 实现路线
路线：纯 2D 平涂图形（快闪游戏）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 媒介底：每局换 `ctx.fillStyle` + 图元语言（像素格/线稿/剪影）
- 主体：`kit.rectPath` / `kit.polyPath` 一个动作一个结果
- 命令词：`kit.textReveal(ctx,'跳！',x,y,k,{size:120,color:'#F4F1E8',family:kit.FONT.display})`
- 结果章：`kit.textReveal(ctx,'✓',x,y,snap(seg(t,0.5,0.7)),{size:160})`
- 计时：`kit.rectPath(ctx,x,y,w*seg(t,0,1),8*U)` 进度条
关键算法：
1. 每局独立配色/媒介，用 `hash(round,seed)` 选，相邻差异最大。
2. 命令词砸入 `snap(seg(t,0,0.2))`，只出现一次不重复。
3. 动作落拍 `snap(seg(t,0.2,0.5))`，结果盖 `seg(t,0.5,0.7)`。
4. 局时长 `dur=4-round*0.3` 逐局缩短。
5. 角色早期 8~12fps、高潮 24fps；相机/转场一拍一。

## 3 硬常量
- 配色：底 #12141A · 字白 #F4F1E8 · 结果红 #E8301A · 命令黄 #F2D23A · 蓝 #5B7CFA（示例组，每局可换）。
- 线宽：命令词 120px · 结果章 160px · 进度条 8px · 主体描边按媒介。
- 帧率与抽帧：角色早期 8~12fps、高潮 24fps；相机/转场/计时 24fps 一拍一。
- 字幕：命令词就是字幕、巨大 120px 居中上 1/3、吼一次；结果对/错符号。
- 构图：主体占画面 ≥ 1/2 居中；命令词上 1/3 不与结果重叠；进度条压角落。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：各媒介 → 图元换语言（像素格/线稿/剪影/色块）；命令词 → textReveal；结果 → 勾叉符号；计时 → 进度条。
- 最低可接受：命令词砸入 + 一个动作 + 对错结果章 + 每局换媒介 + 角落计时。

## 5 禁用项
- 不许命令词出现两次或与画面重复烧字。
- 不许相邻局媒介相同（差异要拉满）。
- 不许结果不明确（必须有对/错符号）。
- 不许节奏不变（局时长逐局缩短）。
- 不许相机/转场抽帧（一拍一）。
- 转场用媒介切换/命令砸入，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——命令词砸入与一个动作
```js
function shotCommand(t){
  const C={bg:'#12141A',word:'#F2D23A',result:'#E8301A',white:'#F4F1E8'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  for(let i=0;i<8;i++){ctx.fillStyle=i%2?'#1C2028':'#12141A';kit.rectPath(ctx,i*240*U,0,120*U,H);ctx.fill();}
  const act=snap(seg(t,0.2,0.5));
  ctx.fillStyle='#5B7CFA';kit.rectPath(ctx,760*U,lerp(760,360,act)*U,400*U,300*U);ctx.fill();
  const slam=snap(seg(t,0,0.2));
  ctx.save();ctx.translate(960*U,180*U);ctx.scale(0.7+0.3*slam,0.7+0.3*slam);
  kit.textReveal(ctx,'跳！',-160*U,-60*U,slam,{size:120,color:C.word,family:kit.FONT.display});ctx.restore();
  if(seg(t,0.5,0.7)>0)kit.textReveal(ctx,'✓',820*U,420*U,snap(seg(t,0.5,0.7)),{size:160,color:C.result,family:kit.FONT.display});
  ctx.fillStyle=C.white;kit.rectPath(ctx,80*U,H-60*U,1760*U*seg(t,0,1),8*U);ctx.fill();
}
```
### 例 2：招牌镜头——换媒介快闪
```js
function shotSwap(t){
  const C={bg:'#F4F1E8',ink:'#12141A',red:'#E8301A'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const beat=Math.floor(seg(t,0.1,0.9)*3);
  if(beat===0){for(let i=0;i<6;i++){ctx.fillStyle=C.ink;kit.rectPath(ctx,300*U+i*220*U,400*U,180*U,180*U);ctx.fill();}}
  else if(beat===1){kit.pencilLine(ctx,[[300*U,700*U],[700*U,300*U],[1100*U,700*U],[1500*U,300*U]],{color:C.ink,width:8*U,progress:1});}
  else{ctx.fillStyle=C.red;kit.circlePath(ctx,960*U,520*U,280*U);ctx.fill();}
  const slam=snap(seg(t,0,0.15));
  kit.textReveal(ctx,'躲！',700*U,140*U,slam,{size:120,color:C.ink,family:kit.FONT.display});
  kit.subtitle(ctx,['微游戏',{text:'MICROGAME',size:24}],{x:80*U,y:H-90*U,w:600*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：命令黄 #F2D23A、展示字体 Arial Black、招牌动作 medium-swap、转场 command-slam。
- 相容：像素 RPG（像素媒介）、橡皮管卡通（线稿媒介）、一笔画（线媒介）。
- 融合做法：对方 palette 带 #12141A；相邻镜 transitions 用 command-slam 或 cut；快闪镜与对方媒介镜交替。
- 不能混：水彩、霓虹、油画厚涂——快闪硬切一遇软质感就破。

## 8 自检清单
- [ ] 每局命令词 + 一个动作 + 一个结果，2.5~4s
- [ ] 命令词只出现一次，巨大 120px 吼出
- [ ] 每局换媒介、相邻差异拉满，结果用对错符号
- [ ] 局时长逐局缩短、越来越快
- [ ] 角色早期 8~12fps、高潮 24fps，相机一拍一
- [ ] 主体占 1/2 以上，进度条压角落
