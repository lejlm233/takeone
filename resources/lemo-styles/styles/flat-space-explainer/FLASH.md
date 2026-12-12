# 尺度缩放讲解（flat-space-explainer）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
深蓝夜空底上的实心平面形状，每物只有一档暗部和硬边同心圆光晕；小向导带路，连续变焦跨数量级，角落尺度带读视野。
对照 posters/flat-space-explainer.webp，像不像看这 5 条：
1. 纯平不透明：每个物体一个实色 + 至多一档暗部，没有渐变、模糊、透明、描边、投影。
2. 「发光」= 两道硬同心圆：亮物坐在比夜空底亮 1~2 档的两块实心圆盘上，像丝网印，不是柔光。
3. 夜空底 #1C1E52；五个色相（蓝/薄荷/珊瑚/太阳黄/奶油）各有暗部；太阳黄只表示「看这里」，永不当背景；无纯黑白灰。
4. 同帧内所有东西按真实比例画；角落尺度带（对数轨道 + 停靠图标）与视野数字来自同一相机函数。
5. 字幕左下，中文 36px 奶油上、英文 26px 雾紫下、左侧 5px 太阳黄竖条；大字从基线下方升起不淡入。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'flat-space-explainer',
  palette: ['#1C1E52', '#252A63', '#4D7CFE', '#3FD8AE', '#FFC84A'],
  type: ['Arial Black', 'Arial', 'Microsoft YaHei'],
  subtitle: 'left, 36px CN over 26px EN, 5px 太阳黄竖条, 升入不淡入',
  moves: ['hard-glow', 'tone-step', 'log-zoom', 'ring-lock', 'iris-express', 'scale-tick'],
  signature: 'log-zoom',
  transitions: ['cut', 'through-ring', 'through-layer'],
};
```

- hard-glow：亮物坐在两块硬边同心圆盘上，像丝网印，绝不用柔光（招牌底层动作）。
- tone-step：一档暗部——先画暗形，再把亮色副本左上偏移裁进形状，右下留月牙。
- log-zoom：相机在对数空间插值穿过一个形状下降一层；所有跟随物走同一函数。
- ring-lock：太阳黄「下一站」环用弹簧锁住（一次过冲），涨满画面切下一层。
- iris-express：向导眼睛靠虹膜/眼睑表达——弯虹膜表示笑、放大表示惊讶，不用色块盖镜片。
- scale-tick：角落视野数字滚动落定、尺度带与主体同一相机，数字随缩放联动。

## 2 实现路线
路线：扁平角色（尺度空间）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 夜空：`ctx.fillStyle='#1C1E52'; ctx.fillRect(0,0,W,H)` + 星点（固定种子慢呼吸闪光）
- 硬光晕：`kit.circlePath(ctx,x,y,r*1.5*U)` 填 `#30367C` + `kit.circlePath(ctx,x,y,r*1.2*U)` 填 `#252A63`
- 一档暗部：`kit.twoTone(ctx,pathFn,{light:'#4D7CFE',dark:'#3A5FD9',dx:5*U,dy:5*U})`
- 向导：圆头 + 镜圈 + 虹膜弧；`kit.limb` 画手臂，`kit.circlePath` 画身
- 字：`kit.textReveal(ctx,str,x,y,k,{size,family:kit.FONT.display})` 从基线下方升起
关键算法：
1. 相机 `screen=(p−C)·z+S0`；视差层只取部分缩放（星 0.18、远景 0.4、主体 0.75、向导 1.0）。
2. 一档暗部：`kit.twoTone` 给亮暗两色 + 左上偏移，右下自然留月牙；球面元素按明暗界线做。
3. 硬光晕两道实心圆盘，半径按 1.5×/1.2× 主体；太阳黄只给环、指针、进度、标题词。
4. 星点三色固定种子、不逐帧闪；闪光各自相位慢呼吸 ±16%。
5. 视频无颗粒（静帧才 5% 静态颗粒）；拉远不露出星场边缘（星铺到画外）。

## 3 硬常量
- 配色：夜空 #1C1E52 · 光环 #252A63/#30367C · 蓝 #4D7CFE · 薄荷 #3FD8AE · 珊瑚 #FF6B5E · 太阳黄 #FFC84A · 奶油 #FFF4E2（取自海报）。
- 线宽：细线圆头 2.5~4px；硬光晕两道同心圆盘（1.5×、1.2× 主体）；一档暗部偏移 5px。
- 帧率与抽帧：24fps 一拍一，相机与向导逐帧平滑；闪光约 0.3Hz 各自相位呼吸。
- 字幕：左下中文 36px 奶油上、英文 26px 雾紫下、左 5px 太阳黄竖条；浅底时坐不透明夜空板；不折行。
- 构图：一帧一个标签或一个大数字；标签 26~34px + 2.5px 引线；角落仪表避开主体；主体 ≥ 画高 1/3。
- 停留：大数字与环落定静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：向导 → 圆头 + 镜圈眼睛 + 珊瑚脸颊的小人；真实尺度 → 对数相机 + 角落数字；光晕 → 两道硬同心圆；球面 → `kit.twoTone`。
- 最低可接受：深蓝夜空 + 纯平形状一档暗部 + 硬边同心圆光晕 + 小向导 + 角落尺度数字 + 太阳黄竖条字幕。

## 5 禁用项
- 不许等距、微缩模型、纸面数据叙事、3D 柔体（轮廓光泛光景深）、全息 HUD 发光线框。
- 不许渐变、模糊、透明、描边、投影；不许纯黑白灰；不许平涂黄冒充金光。
- 不许为构图放大真实很小的东西（改层级不改比例）；不许向导尺寸被误读（说明一次并展示真实尺寸）。
- 不许用色块盖镜片表示闭眼（弯虹膜）；不许小点逐帧随机闪；不许拉远露出星场边。
- 不许手画成光胶囊；转场只由环/镜片/层/云带完成，缩放内不许交叉淡化或硬切。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——向导发射视线点，太阳黄环涨满切下一层
```js
function shotZoom(t) {
  const C={sky:'#1C1E52',halo:'#30367C',halo2:'#252A63',blue:'#4D7CFE',mint:'#3FD8AE',sun:'#FFC84A',cream:'#FFF4E2'};
  ctx.fillStyle=C.sky; ctx.fillRect(0,0,W,H);
  const k=snap(seg(t,0.2,1.4)), cx=1000*U, cy=560*U;
  kit.circlePath(ctx,cx,cy,400*U); ctx.fillStyle=C.halo; ctx.fill();
  kit.circlePath(ctx,cx,cy,320*U); ctx.fillStyle=C.halo2; ctx.fill();
  kit.twoTone(ctx,c=>kit.circlePath(c,cx,cy,220*U),{light:C.blue,dark:'#3A5FD9',dx:6*U,dy:6*U});
  kit.circlePath(ctx,360*U,700*U,90*U); ctx.fillStyle=C.sun; ctx.fill();
  kit.circlePath(ctx,360*U,700*U,58*U); ctx.fillStyle=C.cream; ctx.fill();
  kit.circlePath(ctx,376*U,690*U,20*U); ctx.fillStyle=C.sky; ctx.fill();
  const dots=[[560,640],[720,600],[880,570]].map(p=>p.map(v=>v*U));
  dots.forEach((p,i)=>{if(snap(seg(t,0.4+i*0.25,0.6+i*0.25))>0){kit.circlePath(ctx,p[0],p[1],8*U);ctx.fillStyle=C.sun;ctx.fill();}});
  const ring=ease.outCubic(seg(t,1.2,2.0));
  kit.circlePath(ctx,cx,cy,(60+520*ring)*U); ctx.lineWidth=8*U; ctx.strokeStyle=C.sun; ctx.stroke();
  kit.textReveal(ctx,'一杯咖啡的能量',80*U,190*U,snap(seg(t,0.3,1.0)),{size:104,color:C.cream,family:kit.FONT.display});
  kit.textReveal(ctx,'1 km',80*U,300*U,snap(seg(t,0.6,1.2)),{size:34,color:'#9298D4',family:kit.FONT.mono});
  kit.subtitle(ctx,['看这里',{text:'LOOK HERE',size:26}],{x:80*U,y:H-120*U,w:700*U,size:36,bg:C.halo2,color:C.cream,bar:C.sun});
}
```
### 例 2：招牌镜头——向导放到真实尺寸，环锁住落定
```js
function shotRealSize(t) {
  const C={sky:'#1C1E52',halo:'#30367C',mint:'#3FD8AE',sun:'#FFC84A',cream:'#FFF4E2'};
  ctx.fillStyle=C.sky; ctx.fillRect(0,0,W,H);
  const z=1+0.5*ease.outCubic(seg(t,0.2,1.0));
  ctx.save(); ctx.translate(960*U,540*U); ctx.scale(z,z); ctx.translate(-960*U,-540*U);
  kit.twoTone(ctx,c=>kit.roundRectPath(c,820*U,420*U,300*U,320*U,150*U),{light:C.mint,dark:'#22B38C',dx:6*U,dy:6*U});
  kit.circlePath(ctx,970*U,480*U,70*U); ctx.fillStyle=C.sun; ctx.fill();
  kit.circlePath(ctx,970*U,480*U,44*U); ctx.fillStyle=C.cream; ctx.fill();
  ctx.restore();
  const lock=spring(t,keys=>keys,[{t:1.0,v:0},{t:1.5,v:1}]);
  kit.circlePath(ctx,970*U,480*U,(90+40*(lock||snap(seg(t,1.0,1.5))))*U); ctx.lineWidth=7*U; ctx.strokeStyle=C.sun; ctx.stroke();
  kit.textReveal(ctx,'真实大小，终于',80*U,190*U,snap(seg(t,0.6,1.3)),{size:88,color:C.cream,family:kit.FONT.display});
  kit.textReveal(ctx,'1 m',80*U,300*U,snap(seg(t,0.8,1.4)),{size:34,color:'#9298D4',family:kit.FONT.mono});
  kit.subtitle(ctx,['它现在跟我们一样大',{text:'NOW AT TRUE SCALE',size:26}],{x:80*U,y:H-120*U,w:820*U,size:36,bg:C.halo,color:C.cream,bar:C.sun});
}
```

## 7 融合接口
- 可借出：夜空 #1C1E52、太阳黄 #FFC84A、字体 Arial Black；动作 log-zoom；转场 cut / through-ring
- 相容：等距信息图（iso-infographic）、剖线硬核图解（hardcore-info）、电路板（circuit-board）——本风格出数量级跨越，对方出实体或线路细节
- 融合做法：对方 palette 带上 `#1C1E52` 或 `#FFC84A`；相邻两镜 transitions 都留 cut，穿层用 through-ring
- 不能混：等距立体、微缩模型、数据图表、扁平图标讲解——真实比例纯平空间一破就不像

## 8 自检清单
- [ ] 每物最多一档暗部，无渐变/模糊/透明/描边/投影
- [ ] 亮物光晕是两道硬同心圆，不是柔光
- [ ] 同帧所有东西按同一真实比例绘制
- [ ] 角落尺度带与视野数字来自同一相机函数
- [ ] 全部图形每帧时间纯函数重建，种子固定
- [ ] 太阳黄只用于「看这里」，从未当背景；无纯黑白灰
- [ ] 视频无颗粒；星点不闪、闪光各自慢呼吸
- [ ] 大字从基线下方升起、标签左擦，没有淡入
- [ ] 字幕左下、中文上英文下、太阳黄竖条；向导真实尺寸被说明并展示
- [ ] 一帧一个标签或数字；转场由环/镜片/层完成，无交叉淡化
