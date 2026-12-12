# 延时交响（city-symphony）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一部只用色块场景、把城市的时间折弯、每一刀都落在小节线上的无解说音乐片。
对照 posters/city-symphony.webp，像不像看这 5 条：
1. 只用四色：标题字 #EDE8DF、次级 #B0AAA0、钠橙 #D9772F（唯一强调：数字下划线/来源行/人流轨迹/日环指针）、黑场 #000000；其余颜色来自场景色块。
2. 城市时间被折弯：延时人流、日夜、车流靠色块位置/明度随时间变化表达，切换点严格落在节拍上。
3. 120 BPM 网格：1 拍 = 15 帧（30fps），三连音 5 帧、十六分 3.75 帧；每一刀、每一次强调都对拍。
4. 钠橙是唯一强调色，全片只给轨迹/数字/指针三类，不做背景不做装饰；字全大写宽字距。
5. 主体是城市节奏本身：色块建筑占满画面、人流成线穿过；字幕/片尾字小、压在quiet区，不抢画面。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'city-symphony',
  palette: ['#EDE8DF', '#B0AAA0', '#D9772F', '#000000'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'minimal wide-tracked caption, 30px, sodium orange accent only',
  moves: ['time-fold', 'beat-cut', 'crowd-trace', 'day-night', 'sun-dial', 'trace-glow'],
  signature: 'beat-cut',
  transitions: ['cut', 'beat-cut', 'sun-dial'],
};
```

- time-fold：色块场景随时间加速变化（日→夜→日），把长时间压进几秒（招牌动作）。
- beat-cut：每一次剪辑落在 120 BPM 网格的拍/半拍/十六分上。
- crowd-trace：人流画成钠橙细线成股穿过画面，随节拍汇聚/散开。
- day-night：场景明度按时间曲线起伏，夜用深蓝灰不用纯黑。
- sun-dial：日环/指针扫过做时间推进，钠橙指针沿弧线走。
- trace-glow：轨迹线末端带轻微钠橙辉光。

## 2 实现路线
路线：数据发光（城市色块）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 场景色块：`kit.rectPath(ctx,x,y,w,h)` 建筑剪影铺满，明度随时间变
- 日夜：`ctx.fillStyle=lerpColor(day,night,seg(t,a,b))` 深蓝灰夜、不纯黑
- 人流：`kit.tracePath(ctx,pts,{smooth:true})` 钠橙细线成股穿过
- 日环：`ctx.beginPath();ctx.arc(cx,cy,r,0,TAU*k);ctx.stroke()` 钠橙指针
- 字幕：`kit.subtitle(ctx,[…],{color:'#EDE8DF',size:30,family:'Arial'})` 宽字距
关键算法：
1. 节拍量化：`q=Math.round(t*8)/8`（120BPM 十六分），所有剪辑点/强调取 q。
2. 时间折弯：`night=seg(t,0.3,0.5)` 驱动明度 lerp，日→夜→日循环。
3. 人流轨迹用 `kit.tracePath` 曲线，末端 `kit.glowStroke` 钠橙微光。
4. 日环指针 `arc(...,TAU*seg(t,0,1))` 沿弧走，钠橙。
5. 30fps 输出，一切落在 15 帧/拍网格，片尾字幕 17px。

## 3 硬常量
- 配色：标题白 #EDE8DF · 次级灰 #B0AAA0 · 钠橙 #D9772F · 黑 #000000（取自海报）。
- 线宽：轨迹线 3px · 日环描边 4px · 下划线 4px。
- 帧率与抽帧：30fps；120BPM 下 1 拍 15 帧、三连音 5 帧、十六分 3.75 帧；一切切点量化到网格。
- 字幕：极简宽字距，30px 全大写（拉丁）/17px 片尾，白或钠橙，压在安静区。
- 构图：建筑色块铺满画面、占 100%；人流轨迹横贯画面 1/2 以上；日环占画面 ≥ 1/3；字幕压上/下安静角、不盖主体。

## 4 素材与降级
- 需要：无，纯代码色块场景（真实延时素材可由用户 import_media 导入当底）。
- 替身：延时人流 → 钠橙轨迹线随时间推进；日夜 → 场景色块明度 lerp；车流 → 成股细线。
- 最低可接受：四色克制 + 建筑色块铺满 + 钠橙轨迹 + 节拍切点 + 极简字幕。

## 5 禁用项
- 不许第五种颜色做强调，钠橙是唯一强调。
- 不许切点不落拍，剪辑必须量化到 120BPM 网格。
- 不许人流画成一堆点，要成股的轨迹线。
- 不许夜用纯黑大片（深蓝灰），不许字幕抢主体。
- 不许交叉淡化，切就是硬切落拍。
- 不许字幕花哨，宽字距极简。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——日夜折弯与建筑色块
```js
function shotCity(t){
  const C={white:'#EDE8DF',gray:'#B0AAA0',orange:'#D9772F',night:'#0E1622'};
  const k=seg(t,0.2,0.8);
  ctx.fillStyle=k<0.5?'#2A2E36':C.night;ctx.fillRect(0,0,W,H);
  for(let i=0;i<9;i++){
    const bw=200*U,bh=(180+hash(i,3)*360)*U,x=i*bw,y=H-bh;
    ctx.fillStyle=k<0.5?'#3E444E':'#18202E';kit.rectPath(ctx,x,y,bw-8*U,bh);ctx.fill();
  }
  const sun=seg(t,0.1,0.9);
  ctx.strokeStyle=C.orange;ctx.lineWidth=4*U;ctx.beginPath();ctx.arc(960*U,540*U,300*U,-Math.PI/2,-Math.PI/2+TAU*sun);ctx.stroke();
  ctx.fillStyle=C.orange;kit.textReveal(ctx,'24H',80*U,90*U,seg(t,0.5,0.9),{size:90,color:C.orange,family:kit.FONT.sans});
  kit.subtitle(ctx,['城市脉动',{text:'CITY IN MOTION',size:22}],{x:600*U,y:H-90*U,w:760*U,size:30,bg:'rgba(0,0,0,0.5)',color:C.white});
}
```
### 例 2：招牌镜头——钠橙人流轨迹落拍
```js
function shotCrowd(t){
  const C={white:'#EDE8DF',orange:'#D9772F'};
  ctx.fillStyle='#20242B';ctx.fillRect(0,0,W,H);
  const q=Math.round(t*8)/8;
  for(let l=0;l<5;l++){
    const y=240*U+l*150*U;
    const pts=[[80*U,y],[520*U,y-30*U],[1000*U,y+20*U],[1500*U,y]];
    const k=seg(t,l*0.12,0.5+l*0.12);
    ctx.globalAlpha=0.4+0.6*k;
    kit.tracePath(ctx,pts.map((p,i)=>[p[0],p[1]+8*U*Math.sin(q*4+i)]),{smooth:true});
    ctx.strokeStyle=C.orange;ctx.lineWidth=3*U;ctx.stroke();ctx.globalAlpha=1;
  }
  kit.subtitle(ctx,['人流成股',{text:'ON THE BEAT',size:22}],{x:600*U,y:H-90*U,w:760*U,size:30,bg:'rgba(0,0,0,0.5)',color:C.white});
}
```

## 7 融合接口
- 可借出：钠橙 #D9772F、等宽字体 Consolas、招牌动作 beat-cut、转场 sun-dial。
- 相容：实时倒计时（同步网格）、电视新闻包装（节拍切）、科幻全息（仪表轨迹）。
- 融合做法：对方 palette 带 #000000；相邻镜 transitions 用 beat-cut 或 cut；色块镜与对方字幕镜按拍交替。
- 不能混：水彩、赛璐璐、粉笔——极简色块一遇软笔触就破。

## 8 自检清单
- [ ] 只用四色，钠橙唯一强调给轨迹/数字/指针
- [ ] 切点全部量化到 120BPM 网格（1 拍 15 帧）
- [ ] 人流成股轨迹线，末端轻微辉光
- [ ] 日夜靠明度 lerp，夜用深蓝灰不纯黑
- [ ] 建筑色块铺满画面，字幕极简压安静区
- [ ] 30fps 输出，无交叉淡化
