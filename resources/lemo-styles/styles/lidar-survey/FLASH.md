# 点云测绘（lidar-survey）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
真实机载激光点云浮在近黑背景里，一道扫描锋面或切面穿过，点凝成打了斜光的实体表面，再被发丝般的仪器逐项量出。
对照 posters/lidar-survey.webp，像不像看这 5 条：
1. 背景近黑 #05080A；树冠色带 #1F3F35→#5C9A7A→#E2F3DC；地面回波 #C8B38C；实体表面 #BDB5A6；锋面缝 #D4FFF0；琥珀 #FFB347。
2. 点云：画面由离散点组成，密度高低成形；扫描锋面穿过处点从散点凝成实体表面、带斜光。
3. 切面/锋面单调推进，凝成处才显实体；仪器发丝线逐项量出（引线 + 读数）。
4. 24fps 一拍一；相机永不停、机位按样条插值（target/distance/heading/pitch），不许从正上方俯视。
5. 点云主体占画面 1/2 以上、居中；读数 110~130px 细窄体 + 等宽仪器标注 19~22px；任何字 ≥ 19px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'lidar-survey',
  palette: ['#05080A', '#5C9A7A', '#E2F3DC', '#D4FFF0', '#FFB347'],
  type: ['Arial Narrow', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'thin mono instrument label, 20px, uppercase, on dark',
  moves: ['point-cloud', 'scan-front', 'surface-coagulate', 'measure-line', 'camera-spline', 'slope-light'],
  signature: 'scan-front',
  transitions: ['cut', 'scan-front', 'surface-coagulate'],
};
```

- point-cloud：画面由离散点云组成，密度成形（招牌动作之一）。
- scan-front：扫描锋面/切面单调穿过（招牌动作）。
- surface-coagulate：锋面过处点凝成打斜光的实体表面。
- measure-line：发丝般仪器引线逐项量出、落读数。
- camera-spline：机位按 target/distance/heading/pitch 样条插值，不停不俯视。
- slope-light：实体表面打斜光显体积。

## 2 实现路线
路线：数据发光（点云）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 黑底：`ctx.fillStyle='#05080A';ctx.fillRect(0,0,W,H)` 近黑
- 点云：`for(i)` `hash(i)` 定点位，`kit.glowDot(ctx,x,y,2,color,{blur:4})` 绿通道
- 锋面：`const front=seg(t,0,1)`，`kit.glowStroke(ctx,...{color:'#D4FFF0'})`
- 实体：`ctx.globalAlpha=front>x?1:0.2` 凝成表面 + 斜光
- 仪器：`kit.leader(ctx,ax,ay,ex,ey,{color:'#FFB347',width:1.5})` + 读数
关键算法：
1. 点位确定性 `hash(i,seed)` 固定，密度按地形函数（fbm）分布。
2. 锋面 `front=seg(t,0,1)` 单调推进，x<front*W 的点凝成实体、打斜光。
3. 斜光：`glowDot` 密度 + 亮度按点法线（近似用 y 位置）。
4. 仪器引线 leader + 大读数细窄体，逐项量出。
5. 24fps、相机样条插值不俯视、永不停。

## 3 硬常量
- 配色：黑 #05080A · 树冠绿 #5C9A7A · 高光 #E2F3DC · 锋面 #D4FFF0 · 琥珀 #FFB347（取自海报）。
- 线宽：点径 2px + blur 4px · 仪器引线 1.5px · 锋面 3px · 大读数 120px。
- 帧率与抽帧：24fps 一拍一；锋面单调推进；相机永不停按样条插值。
- 字幕：读数细窄体 110~130px、仪器/坐标/来源等宽 19~22px、标签 24~36px；任何字 ≥ 19px。
- 构图：点云占画面 ≥ 1/2、居中；锋面纵贯；读数贴仪器引线；底 90px 留来源。

## 4 素材与降级
- 需要：无，纯代码（真实点云数据可由用户提供）。
- 替身：点云 → hash 定位 + glowDot；实体表面 → 点密度凝成 + 斜光；扫描锋 → glowStroke 锋面；仪器 → leader + 读数。
- 最低可接受：近黑底 + 离散点云 + 扫描锋面 + 凝成实体斜光 + 仪器引线读数。

## 5 禁用项
- 不许点随机（hash 确定性固定）。
- 不许相机俯视（按样条 target/distance/heading/pitch）。
- 不许相机停（永不停）。
- 不许锋面来回摆（单调推进）。
- 不许读数小于 19px。
- 转场用锋面/凝固，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——点云锋面凝成实体
```js
function shotCloud(t){
  const C={bg:'#05080A',low:'#1F3F35',mid:'#5C9A7A',hi:'#E2F3DC',front:'#D4FFF0'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const front=seg(t,0.05,0.9),fx=front*W;
  for(let i=0;i<1400;i++){
    const px=hash(i,1)*W,py=380*U+hash(i,2)*520*U;
    const x=px,y=py-hash(i,3)*fbm(px*0.003,py*0.003,3,5)*300*U;
    const solid=x<fx;
    const c=solid?(hash(i,4)>0.8?C.hi:C.mid):C.low;
    ctx.globalAlpha=solid?0.9:0.35;kit.glowDot(ctx,x,y,2*U,c,{blur:4*U,core:c});
  }
  ctx.globalAlpha=1;
  kit.glowStroke(ctx,c=>kit.rectPath(c,fx-2*U,0,4*U,H),{color:C.front,width:4*U,blur:14*U,passes:2});
  kit.subtitle(ctx,['点云扫描',{text:'LIDAR SCAN',size:20}],{x:100*U,y:120*U,w:900*U,size:30,bg:null,color:C.hi});
}
```
### 例 2：招牌镜头——仪器引线逐项量出
```js
function shotMeasure(t){
  const C={bg:'#05080A',surface:'#BDB5A6', amber:'#FFB347',hi:'#E2F3DC'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  for(let i=0;i<700;i++){
    const x=300*U+hash(i,1)*1300*U,y=560*U+hash(i,2)*260*U-hash(i,3)*160*U;
    ctx.globalAlpha=0.7;kit.glowDot(ctx,x,y,2*U,C.surface,{blur:3*U,core:C.surface});
  }
  ctx.globalAlpha=1;
  const k=seg(t,0.3,0.8);
  kit.leader(ctx,700*U,520*U,420*U,300*U,{color:C.amber,width:1.5*U});
  kit.textReveal(ctx,'247.5 m',120*U,220*U,k,{size:120,color:C.amber,family:kit.FONT.sans});
  kit.leader(ctx,1200*U,600*U,1440*U,760*U,{color:C.amber,width:1.5*U});
  kit.textReveal(ctx,'AZ 042',1240*U,800*U,k,{size:40,color:C.hi,family:kit.FONT.mono});
  kit.subtitle(ctx,['仪器测绘',{text:'SURVEY',size:20}],{x:100*U,y:H-90*U,w:900*U,size:28,bg:null,color:C.hi});
}
```

## 7 融合接口
- 可借出：锋面 #D4FFF0、等宽字体 Consolas、招牌动作 scan-front、转场 surface-coagulate。
- 相容：雷达扫描（线框锋面）、科幻全息（读数HUD）、卫星简报（测量线）。
- 融合做法：对方 palette 带 #05080A；相邻镜 transitions 用 scan-front 或 cut；点云镜与对方仪表镜交替。
- 不能混：水彩、赛璐璐、粉笔——点云一遇软质感就破。

## 8 自检清单
- [ ] 近黑底 + 离散点云，hash 确定性密度成形
- [ ] 扫描锋面单调推进，过处点凝成实体打斜光
- [ ] 相机永不停、样条插值、不从正上方俯视
- [ ] 仪器发丝引线逐项量出读数
- [ ] 读数 110~130px 细窄体，字 ≥ 19px
- [ ] 点云占 1/2 以上居中，24fps 一拍一
