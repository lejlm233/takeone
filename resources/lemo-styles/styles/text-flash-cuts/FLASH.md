# 文字闪切（text-flash-cuts）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
先锋 TV 动画的文字帧路数：满屏粗明朝标题卡只停几帧，建筑压成符号几何，红黑白三色，人物只以剪影或极端特写出现。
对照 posters/text-flash-cuts.webp，像不像看这 5 条：
1. 三层碰撞：字就是画面（满屏/出血/竖列，绝不居中压平卡）、符号建筑（平面多边形无道具天空纹理）、平面人物三态（黑剪影/平涂赛璐璐/局部碎片）。
2. 颜色只有红 #D3152A、黑 #09080B、纸白 #F1EDE5、灰 #8D8A84（只给英文行）；全片每个说话人固定一块域色（主角红轨黑字、第二角色黑轨白字）。
3. 闪卡 2~9 帧（@30fps），卡片砸入第 0 帧 1.08×→1.02×→1.0、前两帧抖 10~14px；切点锁拍网格（150BPM=12 帧一拍）。
4. 任何东西静止不超过一秒；加速靠缩短镜头（9→6→4→3 帧）不靠动得更快。
5. 反相是红黑互换不是 RGB 反相（会出青），只做 1~6 帧冲击强调；无模糊、无辉光、无颗粒、无纯黑帧。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'text-flash-cuts',
  palette: ['#D3152A', '#09080B', '#F1EDE5', '#8D8A84'],
  type: ['SimSun', 'Microsoft YaHei', 'Georgia'],
  subtitle: 'on-track, 120px CN over 30px EN, 说话人域色轨, 不居中',
  moves: ['card-smash', 'track-slam', 'geometry-push', 'red-black-invert', 'shoulder-turn', 'frame-shorten'],
  signature: 'card-smash',
  transitions: ['cut', 'invert', 'tunnel'],
};
```

- card-smash：满屏字卡砸入（1.08→1.02→1.0、前两帧整像素抖）停 2~9 帧，出血或竖列（招牌动作）。
- track-slam：说话人域色轨从画边 3 帧砸入，完整了才算出现在屏上。
- geometry-push：符号建筑一点透视急速推进/横移/踏步推，平面多边形无纹理。
- red-black-invert：红黑互换（白变黑黑变红）只做 1~6 帧冲击，绝不 RGB 反相出青。
- shoulder-turn：人物分头/身两层，背对→蓄力→甩到小角度带过冲→阻尼稳定，甩时用剪影 + 鬼影头。
- frame-shorten：加速靠缩短镜头帧数（9→6→4→3），不靠动得更快。

## 2 实现路线
路线：纯 2D 平涂图形（文字闪切）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 色场：`kit.rectPath(ctx,0,0,W,H)` 填红/黑/白一整屏
- 符号建筑：`kit.polyPath(ctx,pts)` 平面多边形，一点透视走廊/楼梯/窗格
- 字卡：`kit.textReveal(ctx,str,x,y,1,{size:900,family:'SimSun'})` 满屏出血，砸入缩放 + 抖
- 域色轨：`kit.rectPath(ctx,0,y,W,h)` 填说话人色，3 帧砸入
- 剪影：`kit.polyPath(ctx,bodyPts)` 单色填（同图变黑白红）
关键算法：
1. 切点锁拍网格：30fps 下 150BPM=12 帧/拍、8 分=6 帧、16 分=3 帧；所有切落网格。
2. 砸入：`scale=1+0.08*(1-frame/2)`（前 2 帧），抖动 `hash(frame,seed)*14-7` 整像素、无运动模糊。
3. 反相红黑互换：对灰度图 `对比度→反相→乘红`，只作用 1~6 帧；绝不逐通道 255−c。
4. 人物分层：头层绕脖子枢轴转，彩色里限制 ≤0.1rad，甩的瞬间切剪影 + 3 份 28% 鬼影头。
5. 加速序列镜头帧数 `[9,6,4,3]`，靠帧数缩短制造节奏。

## 3 硬常量
- 配色：红 #D3152A · 黑 #09080B · 纸白 #F1EDE5 · 灰 #8D8A84 · 几何层 #D8D4CC/#26262A/#1B1B1F（取自海报）。
- 线宽：卡片字 700~1100px · 台词列 120~170px（不出血）· 竖排小注 40~64px · 英文约中文 1/4；人物细黑线均匀。
- 帧率与抽帧：30fps；闪卡 2~9 帧、建筑镜 0.3~1.6s、切点锁 3/6/12 帧网格；静止 ≤ 1s。
- 字幕：字在角/边缘轨/物体上，绝不居中；小竖排注 40~64px；英文一行灰（黑/白底）或黑（红底）。
- 构图：字满屏/出血/竖列；符号建筑无纹理；人物三态；关键帧主体 ≥ 画高 1/3。
- 停留：闪卡刻意低于阅读时间（只重复完整展示过的词），保持行按完整阅读时间停留；写进 HOLDS。

## 4 素材与降级
- 需要：人物图像须生成（纯绿抠像、每角色一张设定表，红拉回 #D3152A，图中不得有文字）；本手册范例只用几何替身。
- 替身：人物 → 平面多边形剪影（黑/白/红单色填）；建筑 → `kit.polyPath` 一点透视；反相 → 红黑互换滤镜；鬼影 → 3 份 28% 头层拷贝。
- 最低可接受：红黑白三色 + 满屏出血字卡 + 符号几何 + 剪影人 + 拍点闪切 + 域色轨。

## 5 禁用项
- 不许 RGB 反相出青色（只红黑互换）；不许黑剪影站黑门洞（门洞白）；不许半身图上远景拦腰截断。
- 不许彩色里大幅转头露脖子缝（≤0.1rad；剪影可大）；不许闪卡当台词（过不了阅读检查）。
- 不许居中卡片压平底（读成幻灯片）；必须出血/偏置/上轨/落物体。
- 不许血浆、漫画气泡网点、歌词逐字动画；红拉回 #D3152A 不用纯红。
- 不许持续 drone/pad 填满静音（至少两处硬静音，最长在回头前）；不许命中瞬态冲过真峰（mux 前限幅）。
- 转场只有切/1~6 帧反相/隧道冲/红缝，绝不叠化擦除翻页、绝不纯黑帧。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——字卡砸入、符号走廊急推、再切卡（字-图-字锯齿）
```js
function shotCards(t) {
  const C={red:'#D3152A',black:'#09080B',paper:'#F1EDE5',gray:'#8D8A84'};
  const frame=Math.floor(t*30), beat=Math.floor(frame/12), inB=frame%12;
  const phase=beat%3;
  if(phase===0){
    const s=inB<2?1.08-inB*0.06:1, jx=inB<2?(hash(frame,3)-0.5)*28*U:0;
    ctx.fillStyle=C.red; ctx.fillRect(0,0,W,H);
    ctx.save();ctx.translate(960*U+jx,600*U);ctx.scale(s,s);ctx.translate(-960*U,-600*U);
    kit.textReveal(ctx,'能量',-100*U,540*U,1,{size:960,color:C.black,family:kit.FONT.song});
    ctx.restore();
  }else if(phase===1){
    ctx.fillStyle=C.paper; ctx.fillRect(0,0,W,H);
    const p=inB/12;
    for(let i=6;i>=1;i--){const sc=lerp(0.2,2.4,p)*(1/(i/3));const w=1600*U*sc,h=900*U*sc;
      kit.rectPath(ctx,960*U-w/2,540*U-h/2,w,h);ctx.lineWidth=4*U;ctx.strokeStyle=C.black;ctx.stroke();}
  }else{
    ctx.fillStyle=C.black; ctx.fillRect(0,0,W,H);
    kit.textReveal(ctx,'挡住困意',100*U,520*U,1,{size:200,color:C.paper,family:kit.FONT.song});
    kit.textReveal(ctx,'ONE CUP',110*U,600*U,1,{size:50,color:C.gray,family:kit.FONT.serif});
  }
}
```
### 例 2：招牌镜头——红黑反相冲击 + 回头剪影带鬼影
```js
function shotTurn(t) {
  const C={red:'#D3152A',black:'#09080B',paper:'#F1EDE5'};
  const frame=Math.floor(t*30), inB=frame%12;
  ctx.fillStyle=C.paper; ctx.fillRect(0,0,W,H);
  const body=[[820,1000],[860,560],[1060,560],[1100,1000]].map(p=>p.map(v=>v*U));
  kit.polyPath(ctx,body); ctx.fillStyle=C.black; ctx.fill();
  const wind=seg(t,0.5,0.6), turn=snap(seg(t,0.6,0.78));
  const ang=lerp(-0.61,0.1,wind*turn);
  const cx=960*U, cy=540*U;
  for(let g=2;g>=0;g--){
    ctx.save();ctx.globalAlpha=g===0?1:0.28;ctx.translate(cx,cy);ctx.rotate(ang-g*0.12);ctx.translate(-cx,-cy);
    kit.circlePath(ctx,cx,cy-260*U,90*U);ctx.fillStyle=C.black;ctx.fill();ctx.restore();
  }
  ctx.globalAlpha=1;
  if(inB>=8&&inB<=11){
    ctx.fillStyle=C.red; ctx.fillRect(0,0,W,H);
    ctx.fillStyle=C.black; kit.rectPath(ctx,0,0,W,H); ctx.fill();
    kit.textReveal(ctx,'回头',0,620*U,1,{size:640,color:C.red,family:kit.FONT.song});
  }
}
```

## 7 融合接口
- 可借出：红 `#D3152A`、黑 `#09080B`、字体 SimSun；动作 card-smash；转场 cut / invert
- 相容：波普艺术（pop-art）、瑞士动态排版（swiss-motion）、文字闪切同族字卡——本风格出冲击字卡，对方出印刷或网格版面
- 融合做法：对方 palette 带上 `#D3152A` 或 `#09080B`；相邻两镜 transitions 都留 cut，冲击用 invert
- 不能混：歌词动态字、漫画网点、血浆恐怖、柔和渐变——红黑白硬边闪切一破就不像

## 8 自检清单
- [ ] 字满屏/出血/竖列，绝不居中压平卡
- [ ] 建筑是符号几何无道具天空纹理；人物三态剪影/平涂/碎片
- [ ] 全片只有红黑白灰 + 几何内部色；每个说话人固定域色
- [ ] 反相是红黑互换只做 1~6 帧，不出青
- [ ] 闪卡 2~9 帧、砸入 1.08 缩放 + 整像素抖、切点锁拍网格
- [ ] 任何东西静止 ≤ 1s，加速靠缩短镜头帧数
- [ ] 保持行按完整阅读时间停留、字不居中
- [ ] 转场只有切/反相/隧道/红缝，无纯黑帧
- [ ] 回头只剪影甩大角度，彩色限制 0.1rad
- [ ] 至少两处硬静音，最长在回头前；mux 前限瞬态
