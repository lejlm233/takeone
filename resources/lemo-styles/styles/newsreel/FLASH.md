# 1920s 新闻影片（newsreel）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
用色块场景剪成的 1920 年代末有声新闻短片：探照灯与线框地球的片头配铜管号角，报纸旋转砸进镜头，地点日期卡交代事实，擦/翻/虹膜转场。
对照 posters/newsreel.webp，像不像看这 5 条：
1. 画面单色暖银，没有第二色；字奶油 #f3eee4/#d6cfc0 压 rgba(12,11,10,.8)，框 2px 奶油线；印刷页下划线暗软铅。
2. 包装银渐变 #fff→#d9d4ca→#9e978a→#efebe2（中间一道硬"金属"断），黑描边 0.12em。
3. 片头探照灯扫 + 线框地球 + 报纸旋转砸进镜头；地点日期卡交代事实；擦/翻/虹膜转场；乐队随时为一句话骤停。
4. 24fps；展示衬线 104~118px 片名（银渐变 + 黑描边）、中文 900 50~76px 宽字距、窄体 26~34px 全大写 PLACE · DATE。
5. 片头/报纸/卡片占画面 1/2 以上居中；字幕压暗板；全片单色暖银无彩。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'newsreel',
  palette: ['#141210', '#F3EEE4', '#D6CFC0', '#9E978A', '#EFEBE2'],
  type: ['Georgia', 'Arial Narrow', 'Microsoft YaHei'],
  subtitle: 'silver-gradient title + cream caption on dark plate, 50px',
  moves: ['spotlight-sweep', 'wire-globe', 'newspaper-slam', 'place-date-card', 'iris-wipe', 'orchestra-stop'],
  signature: 'newspaper-slam',
  transitions: ['cut', 'iris-wipe', 'newspaper-slam'],
};
```

- spotlight-sweep：探照灯扫过片头背景。
- wire-globe：线框地球旋转、经线纬线是墨线。
- newspaper-slam：报纸旋转着砸进镜头（招牌动作）。
- place-date-card：地点日期卡 PLACE · DATE 交代事实。
- iris-wipe：虹膜/擦/翻转场。
- orchestra-stop：乐队随时骤停，落一个静默点。

## 2 实现路线
路线：实拍替身（新闻影片包装）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 暖银底：`ctx.fillStyle='#141210';ctx.fillRect(0,0,W,H)` 暗底
- 探照灯：`kit.glowStroke(ctx,pathFn,{color:'#EFEBE2',width:40,blur:40})` 光柱扫
- 线框地球：`kit.glowStroke` 圆 + 经纬弧线
- 报纸：`ctx.rotate` 矩形纸 + 墨线标题 + 砸入
- 字幕：`kit.subtitle(ctx,[…],{bg:'rgba(12,11,10,0.8)',color:'#F3EEE4',size:50})`
关键算法：
1. 探照灯 `angle=lerp(-0.6,0.6,seg(t,0,0.6))` 扫过。
2. 线框地球 `arc` + 椭圆经纬线，旋转用 `rotate(t)`。
3. 报纸砸入 `k=snap(seg(t,0.2,0.6))`，`rotate((1-k)*2)` + scale 放大。
4. 地点日期卡 2px 奶油框 + 银渐变字；擦/翻/虹膜转场。
5. 24fps 连续，铜管重音落剪辑点。

## 3 硬常量
- 配色：暗底 #141210 · 奶油 #F3EEE4 · 次奶 #D6CFC0 · 包装银 #9E978A · 亮银 #EFEBE2（取自海报，单色暖银）。
- 线宽：框 2px · 报纸墨线 3px · 探照灯 40px+blur · 中文 50~76px。
- 帧率与抽帧：24fps 连续；报纸砸入落铜管重音；虹膜/擦转场。
- 字幕：片名 104~118px 银渐变黑描边、中文 900 50~76px 宽字距、PLACE · DATE 26~34px 全大写；压暗板。
- 构图：片头/报纸/卡片占画面 ≥ 1/2 居中；字幕压暗板；全幅出血；底 90px 留来源。

## 4 素材与降级
- 需要：真实档案素材（用户 import_media），无素材用色块替身。
- 替身：档案影像 → 深色剪影色块；报纸 → 矩形纸 + 墨线标题；线框地球 → arc + 经纬线；银渐变 → createLinearGradient 硬断。
- 最低可接受：单色暖银 + 探照灯 + 线框地球 + 报纸砸入 + 地点日期卡。

## 5 禁用项
- 不许第二色（全片单色暖银）。
- 不许字幕无暗板压底（ readability）。
- 不许报纸平滑淡入（旋转砸入）。
- 不许字用彩色（银渐变/奶油）。
- 不许转场花哨（擦/翻/虹膜）。
- 不许剪辑不落铜管重音。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——探照灯与线框地球片头
```js
function shotGlobe(t){
  const C={bg:'#141210',cream:'#F3EEE4',silver:'#EFEBE2'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const a=lerp(-0.6,0.6,seg(t,0,0.6));
  ctx.save();ctx.translate(300*U,0);ctx.rotate(a);
  ctx.globalAlpha=0.12;ctx.fillStyle=C.silver;kit.polyPath(ctx,[[0,0],[300*U,0],[900*U,H],[300*U,H]]);ctx.fill();ctx.restore();
  ctx.globalAlpha=1;
  ctx.save();ctx.translate(960*U,500*U);ctx.rotate(t*0.3);
  ctx.strokeStyle=C.silver;ctx.lineWidth=3*U;ctx.beginPath();ctx.arc(0,0,260*U,0,TAU);ctx.stroke();
  ctx.beginPath();ctx.ellipse(0,0,260*U,90*U,0,0,TAU);ctx.stroke();
  ctx.beginPath();ctx.ellipse(0,0,90*U,260*U,0,0,TAU);ctx.stroke();ctx.restore();
  kit.textReveal(ctx,'NEWS',620*U,140*U,seg(t,0.4,0.9),{size:110,color:C.cream,family:kit.FONT.display});
  kit.subtitle(ctx,['新闻影片',{text:'THE NEWSREEL',size:28}],{x:120*U,y:H-110*U,w:1000*U,size:50,bg:'rgba(12,11,10,0.8)',color:C.cream});
}
```
### 例 2：招牌镜头——报纸旋转砸入与地点日期卡
```js
function shotPaper(t){
  const C={bg:'#141210',cream:'#F3EEE4',ink:'#1A1815'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const k=snap(seg(t,0.2,0.6));
  ctx.save();ctx.translate(960*U,540*U);ctx.rotate((1-k)*1.8);ctx.scale(0.6+0.4*k,0.6+0.4*k);
  ctx.fillStyle=C.cream;kit.rectPath(ctx,-560*U,-360*U,1120*U,720*U);ctx.fill();
  ctx.fillStyle=C.ink;kit.textReveal(ctx,'EXTRA',-480*U,-240*U,k,{size:120,color:C.ink,family:kit.FONT.display});
  for(let i=0;i<6;i++){ctx.fillStyle='rgba(26,24,21,0.5)';ctx.fillRect(-480*U,(-120+i*70)*U,960*U,8*U);}
  ctx.restore();
  if(seg(t,0.7,0.9)>0){ctx.strokeStyle=C.cream;ctx.lineWidth=2*U;kit.rectPath(ctx,120*U,H-260*U,900*U,140*U);ctx.stroke();
    kit.textReveal(ctx,'LONDON · 1928',150*U,H-220*U,seg(t,0.7,0.9),{size:34,color:C.cream,family:kit.FONT.sans});}
  kit.subtitle(ctx,['突发新闻',{text:'BREAKING',size:28}],{x:120*U,y:120*U,w:800*U,size:50,bg:'rgba(12,11,10,0.8)',color:C.cream});
}
```

## 7 融合接口
- 可借出：奶油 #F3EEE4、衬线字体 Georgia、招牌动作 newspaper-slam、转场 iris-wipe。
- 相容：电视新闻包装、字幕新闻、间谍片头（油墨剪影）。
- 融合做法：对方 palette 带 #141210；相邻镜 transitions 用 iris-wipe 或 cut；新闻镜与对方字幕镜交替。
- 不能混：霓虹、赛璐璐、水彩——单色暖银一遇彩就破。

## 8 自检清单
- [ ] 全片单色暖银，无第二色，奶油字压暗板
- [ ] 包装银渐变中间硬断，黑描边
- [ ] 探照灯扫 + 线框地球 + 报纸旋转砸入
- [ ] 地点日期卡 PLACE · DATE，擦/翻/虹膜转场
- [ ] 片名银渐变黑描边 104~118px，中文 900 宽字距
- [ ] 24fps 连续，剪辑落铜管重音
