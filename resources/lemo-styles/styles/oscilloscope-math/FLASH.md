# 示波器数学（oscilloscope-math）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
近黑荧光屏上，数学由发光绿束画出：细点刻度网、实时等宽读数、逐字点亮的公式；屏是朝向更大数学世界的窗，相机在对数缩放里移动。
对照 posters/oscilloscope-math.webp，像不像看这 5 条：
1. 一切是发射光不是墨：锐利束芯 + 柔和泛光，光堆积处转白；没有平涂填充、没有扫描线（矢量显示）。
2. 束线以屏幕像素恒宽 1.2~3.2px，任何缩放下不变粗；陡段压到 55~60%，移动物前 8~10 个亚帧鬼影按幂淡出（绝不逐帧累积）。
3. 屏底近黑 #010402 + 淡绿环境 #0B2412 + 暗角；刻度网点状细线随缩放按 5 级细化，实中心轴带 0.2 格刻度。
4. 颜色就是角色：束绿 #4DFF88 画信号、淡绿 #8DFFB0 给刻度网文字、白热 #E6FFEC 给最新点、琥珀 #FFB547 只给第二通道游标测值，绝不装饰。
5. HUD（公式、读数、字幕）固定在玻璃上，世界（曲线、圆、轴、网）在后面动；字幕左下细竖光条、中文衬线 36px 上英文斜体 29px 下、有暗纱。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'oscilloscope-math',
  palette: ['#010402', '#0B2412', '#4DFF88', '#8DFFB0', '#FFB547'],
  type: ['Consolas', 'Georgia', 'SimSun'],
  subtitle: 'left, 36px CN over 29px EN, 细竖光条 + 软暗纱, 固定在玻璃',
  moves: ['beam-write', 'afterglow', 'log-knob', 'grid-refine', 'cursor-measure', 'crt-off'],
  signature: 'beam-write',
  transitions: ['cut', 'glyph-morph', 'crt-collapse'],
};
```

- beam-write：束以屏幕恒宽逐字/逐线写出，先描轮廓再填充再白热一闪，绝不淡入（招牌动作）。
- afterglow：移动物前 8~10 个亚帧鬼影按幂曲线淡出 + 动点短尾；不用逐帧衰减。
- log-knob：缩放是对数的、中心移动使目标留屏上（飞向一点），线宽与 HUD 不缩放。
- grid-refine：刻度网按缩放细化一级、TIME/DIV 与 V/DIV 读数随之变。
- cursor-measure：琥珀第二通道给游标、测值、发现标记，读数由所画值每帧算出。
- crt-off：关机时画面塌成线再成点，转场来自媒介，无交叉淡化。

## 2 实现路线
路线：数据发光（示波器）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 屏底：`ctx.fillStyle='#010402'; ctx.fillRect(0,0,W,H)` + `kit.vignette(ctx,W,H,{strength:0.3,color:'#000000'})`
- 刻度网：`ctx.strokeStyle='#0B2412'; ctx.lineWidth=1*U; …` 点状细线 + 实中心轴，按 zoom 细化
- 束曲线：`kit.glowStroke(ctx,pathFn,{color:'#4DFF88',width:2*U,blur:12*U,core:'#E6FFEC'})`
- 余辉：前 8~10 个亚帧位置按 `Math.pow(1-i/n,2)` 设 alpha 描短段
- HUD：`kit.textReveal(ctx,str,x,y,k,{size,family:kit.FONT.mono})` + 字幕暗纱
关键算法：
1. 数学是真的：曲线/读数/游标/公式来自同一组数；读数每帧由所画点的值算出，绝不手打。
2. 束线屏幕恒宽：不随相机 zoom 缩放线宽；陡段（|dy/dx| 大）把 alpha 压到 0.55~0.6。
3. 余辉是「画」出来的：`for(i=1;i<=10;i++)` 在 `t-i*0.002` 算位置、`alpha=(1-i/10)^2` 描鬼影，不累积缓存。
4. 网格 5 级细化：`level=floor(log(zoom)/log(5))`，细级 `alpha=seg(zoom, level, level+1)` 淡入。
5. HUD 固定在屏幕坐标，世界曲线过相机变换；字幕背后画软暗纱让迹线不穿字。

## 3 硬常量
- 配色：屏 #010402 · 环境 #0B2412 · 束 #4DFF88 · 文字 #8DFFB0 · 白热 #E6FFEC · 琥珀 #FFB547（取自海报）。
- 线宽：束 1.2~3.2px 屏幕恒宽 · 网格 1px 点状 · 白热核略粗 · 字幕竖光条 3px。
- 帧率与抽帧：24fps，不抽格；余辉用亚帧鬼影不是逐帧衰减（避免频闪）。
- 字幕：左下细竖光条，中文衬线 36px 上、英文斜体 29px 下、各一行，背后软暗纱；主体与标签避开该角。
- 构图：屏铺满画框；公式左上宽约 540px；角标签 19~30px 等宽；判词停 ≥ 2.5s。
- 停留：要读的东西 ≥ 拉丁字数÷15 + 中文字数÷4.5 + 1.5s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：矢量束 → `kit.glowStroke` 三层光；余辉 → 亚帧鬼影循环；刻度网 → 点状细线 + 5 级细化；TeX 公式 → `kit.FONT.serif` 逐字点亮（数学用真值算）；CRT 关机 → 塌成线再成点。
- 最低可接受：近黑屏 + 恒宽发光束曲线 + 点状刻度网 + 实时读数 + 琥珀游标 + 竖光条字幕。

## 5 禁用项
- 不许科幻全息 HUD（幻造铬件、青品红）、白纸柱饼数据叙事、蓝图、ASCII 终端（栅格扫描线字符格）。
- 不许数字与画面不符（每个读数由所画值算出）；不许逐帧累积余辉（会留双曲线）。
- 不许细特征采样丢失（边与尖峰加密）；不许链拥挤或出画（按总半径定尺寸）。
- 不许辉光落在字上（文字无描边投影）；不许读数抖动（稳定精度）。
- 琥珀只给第二通道不做装饰；转场不许交叉淡化或幻灯片翻页。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——束画出波形，余辉亚帧鬼影
```js
function shotWave(t) {
  const C={screen:'#010402',env:'#0B2412',beam:'#4DFF88',txt:'#8DFFB0',hot:'#E6FFEC',amber:'#FFB547'};
  ctx.fillStyle=C.screen; ctx.fillRect(0,0,W,H);
  ctx.strokeStyle=C.env; ctx.lineWidth=1*U;
  for(let x=0;x<W;x+=90*U){ctx.globalAlpha=0.5;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
  for(let y=0;y<H;y+=90*U){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke();}
  ctx.globalAlpha=1; ctx.beginPath(); ctx.moveTo(0,540*U); ctx.lineTo(W,540*U); ctx.stroke();
  const wave=x=>540*U-Math.sin(x/(120*U)+t*2)*260*U-Math.sin(x/(46*U)+t*3.3)*60*U;
  const pathFn=c=>{c.beginPath();for(let x=0;x<=W;x+=8){const y=wave(x);if(x===0)c.moveTo(x,y);else c.lineTo(x,y);}};
  kit.glowStroke(ctx,pathFn,{color:C.beam,width:2*U,blur:12*U,core:C.hot});
  for(let i=1;i<=8;i++){
    const tt=t-i*0.01; ctx.globalAlpha=Math.pow(1-i/9,2)*0.5;
    ctx.strokeStyle=C.beam; ctx.lineWidth=2*U; ctx.beginPath();
    for(let x=0;x<=W;x+=16){const y=540*U-Math.sin(x/(120*U)+tt*2)*260*U;if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);} ctx.stroke();
  }
  ctx.globalAlpha=1;
  kit.textReveal(ctx,'f(t) = sin(x) + ¼sin(3x)',80*U,120*U,snap(seg(t,0.2,1.0)),{size:38,color:C.txt,family:kit.FONT.mono});
  kit.textReveal(ctx,'V/DIV  0.5V',80*U,200*U,1,{size:26,color:C.txt,family:kit.FONT.mono});
  ctx.fillStyle=C.txt; ctx.fillRect(80*U,H-190*U,3*U,120*U);
  kit.subtitle(ctx,['一切都由数字算出',{text:'EVERY VALUE IS COMPUTED',size:29}],{x:100*U,y:H-180*U,w:820*U,size:36,bg:'rgba(1,4,2,0.7)',color:C.txt});
}
```
### 例 2：招牌镜头——旋钮对数缩放，刻度细化，琥珀游标
```js
function shotKnob(t) {
  const C={screen:'#010402',env:'#0B2412',beam:'#4DFF88',txt:'#8DFFB0',hot:'#E6FFEC',amber:'#FFB547'};
  ctx.fillStyle=C.screen; ctx.fillRect(0,0,W,H);
  const k=ease.inOutCubic(seg(t,0.3,1.6)), z=Math.pow(10,k*1.5);
  ctx.strokeStyle=C.env; ctx.lineWidth=1*U;
  const gap=90*U/z*5;
  for(let x=0;x<W;x+=gap){ctx.globalAlpha=seg(z,1,3);ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
  ctx.globalAlpha=1;
  ctx.save(); ctx.translate(960*U,540*U); ctx.scale(z,z); ctx.translate(-960*U,-540*U);
  const pathFn=c=>{c.beginPath();for(let x=-900;x<=900;x+=4){const y=-Math.sin(x/120)*260;if(x===-900)c.moveTo(x*U,y*U);else c.lineTo(x*U,y*U);}};
  ctx.lineWidth=(2/z)*U; ctx.strokeStyle=C.beam; pathFn(ctx); ctx.stroke();
  ctx.restore();
  kit.glowStroke(ctx,c=>{c.beginPath();c.moveTo(1180*U,140*U);c.lineTo(1180*U,940*U);},{color:C.amber,width:2*U,blur:10*U,core:C.hot});
  kit.textReveal(ctx,'TIME/DIV  '+(0.5/z).toFixed(3)+'ms',80*U,140*U,snap(seg(t,0.4,1.2)),{size:30,color:C.amber,family:kit.FONT.mono});
  kit.textReveal(ctx,'挡住困意分子',80*U,220*U,snap(seg(t,0.6,1.4)),{size:52,color:C.txt,family:kit.FONT.serif});
  ctx.fillStyle=C.txt; ctx.fillRect(80*U,H-190*U,3*U,120*U);
  kit.subtitle(ctx,['拧旋钮，钻进细节',{text:'TURN THE KNOB, ZOOM IN',size:29}],{x:100*U,y:H-180*U,w:880*U,size:36,bg:'rgba(1,4,2,0.7)',color:C.txt});
}
```

## 7 融合接口
- 可借出：束绿 `#4DFF88`、屏黑 `#010402`、字体 Consolas；动作 beam-write；转场 cut / crt-collapse
- 相容：电路板（circuit-board）、瑞士动态排版（swiss-motion）、暗色科技发布（dark-keynote）——本风格出数学波形，对方出线路或版面
- 融合做法：对方 palette 带上 `#4DFF88` 或 `#010402`；相邻两镜 transitions 都留 cut，形变成轴用 glyph-morph
- 不能混：白纸数据叙事、蓝图、ASCII 终端、全息 HUD——矢量荧光一破就不像

## 8 自检清单
- [ ] 屏上每个数值都由画图数值算出，任意冻结帧可核对
- [ ] 一切是发射光无平涂，束线屏幕恒宽不随缩放变粗
- [ ] 无扫描线；泛光多级叠加光堆积柔和转白
- [ ] 余辉是亚帧鬼影绘制，不是逐帧累积
- [ ] 快陡段变暗，旧迹随龄淡；刻度网随缩放按 5 级细化
- [ ] HUD 固定玻璃上、世界在后面动；线宽与 HUD 不缩放
- [ ] 琥珀只给第二通道游标测值，不做装饰
- [ ] 读数实时更新且精度稳定；公式逐字点亮变项闪
- [ ] 标题由束写出可形变成下一主体；字幕竖光条 + 暗纱
- [ ] 转场来自媒介（形变/成轴/STOP/关机），无淡入翻页
