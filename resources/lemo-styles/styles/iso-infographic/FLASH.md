# 等距信息图（iso-infographic）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
淡底上的等距微缩系统活起来：每面三色调的平涂块搭成机器，细墨引线和计数图标挂在上面，剖切线一画外皮就滑开露出内部。
对照 posters/iso-infographic.webp，像不像看这 5 条：
1. 一切都是 30° 等距投影（`kit.iso` / `kit.isoBox`），画里没有一处透视收缩，投影永不旋转倾斜。
2. 每个实体块由三色调分开：顶面最亮、右面最暗、左面居中；没有打光、渐变、柔光，实体块不描边。
3. 淡中性底（#F1E4CD）+ 5~7 个平涂色相，每个色相只对应一个含义（水永远同一个蓝）。
4. 2px 墨线只给信息图家具：引线、钉标、剖切线、路径、环、标签；主体不会被标签盖住。
5. 底部约 170px 留空，字幕是底部淡卡片（边框先画、文字擦入，约 42px）；主体关键帧 ≥ 画高 1/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'iso-infographic',
  palette: ['#F1E4CD', '#5899CA', '#7AA55E', '#231A2C', '#FFFFFF'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'bottom-center, 42px, 淡卡片 + 墨边 + 等距方块图例, 边框先画字后擦入',
  moves: ['path-lead', 'pin-label', 'cut-open', 'icon-pop', 'count-up', 'log-zoom'],
  signature: 'cut-open',
  transitions: ['cut', 'match-cut', 'dive'],
};
```

- path-lead：路径线先画在前一点，移动体才沿折线 ease-in-out 跟进（招牌前置动作）。
- pin-label：钉标 = 墨环圆点 → 竖直引线 → 横线 → 文字，方向按站点选避免遮主体。
- cut-open：剖切线先画约 0.3s → 近侧外皮沿法线滑出淡掉 → 剖面斜线最后淡入。
- icon-pop：图标用 back-ease 带过冲弹出，每拍一个细分落一个。
- count-up：数字与图标同一时间跨度累加，从四分到八分再到成波。
- log-zoom：相机只做世界中心平移 + 对数插值缩放，投影参数永不改。

## 2 实现路线
路线：2.5D 盒子（等距）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底：`ctx.fillStyle='#F1E4CD'; ctx.fillRect(0,0,W,H)` + `kit.pattern(ctx,40*U,{color:'#E4D4B4',r:1.2})`
- 台座：`kit.isoBox(ctx,x,y,z,w,d,h,{top,left,right})`——三色调一次到位
- 墨线家具：`kit.leader(ctx,ax,ay,ex,ey,{color:'#231A2C',width:2*U})`——引线先画
- 阴影：`kit.flatShadow(ctx,pathFn,{dx:8*U,dy:10*U,alpha:0.18})`——板下柔和投影
- 字幕：`kit.subtitle(ctx,[…],{x,y,w,size:42,bg:'rgba(255,255,255,0.85)'})`
关键算法：
1. 深度排序：所有块先进队列，`depth=x+y+z`，按 depth 从小到大刷出，组合体整体一个偏置。
2. 三色调从一个基准色推：`kit.isoBox` 的 top 往白混 20%、right 往冷暗混 22%、left 取中值。
3. 先画路径/引线/剖切线，其后才让实体沿它运动；没有线领着，什么都不动。
4. 相机 = 世界中心 + 对数插值 `k`；特写超过阈值跳过细节、铺平底，避免巨大圆盘。
5. 实体到场靠运动（平移/落定挤压），不许 alpha 渐显（会像鬼）。

## 3 硬常量
- 配色：底 #F1E4CD · 蓝 #5899CA · 绿 #7AA55E · 墨 #231A2C · 奶油 #F9F2E2（取自海报）。
- 线宽：信息图墨线 2px；实体块不描边；字幕卡片小圆角 + 墨边。
- 帧率与抽帧：人物 12fps 步进、其余 24fps 平滑；剖切 0.3s → 滑出 0.35s → 剖面淡入。
- 字幕：底部居中淡卡片、墨边、等距方块图例芯片、约 42px；边框先画文字擦入；底部留 170px。
- 构图：主体关键帧 ≥ 画高 1/3；板边露剖面；标签钉不遮主体；色相 5~7 个各一义。
- 停留：数字落定静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：等距模型 → `kit.isoBox` 堆盒；三色调 → 顶/右/左三色；剖切 → `kit.withClip` + 外皮滑出；图例芯片 → 小 isoBox。
- 最低可接受：淡中性底 + 等距盒 + 三色调分面 + 墨引线图例 + 底部地图标签字幕。

## 5 禁用项
- 不许低多边形 3D、透视收缩、旋转投影；不许打光只靠三色调。
- 不许实体块描边；不许一个色相两个含义；不许半透明移动实体到场。
- 不许标签盖主体；不许字幕区被占；不许特写背后出现巨大圆盘。
- 拉远穿过高物体不许留丑帧（按缩放淡入）；辨识件错的物体不许出现（白盒红顶读成房子）。
- 转场不许淡入擦除；换区域靠路径跟随、宽景插页或对数拉远。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——悬浮台座上沿路径的站点与钉标
```js
function shotIso(t) {
  const C={base:'#F1E4CD',blue:'#5899CA',green:'#7AA55E',ink:'#231A2C',cream:'#F9F2E2'};
  ctx.fillStyle=C.base; ctx.fillRect(0,0,W,H);
  kit.pattern(ctx,40*U,{color:'#E4D4B4',r:1.2});
  kit.isoBox(ctx,0,0,0,9,7,0.6,{top:'#F9F2E2',left:'#E7D8B8',right:'#D8C7A4'});
  const k=snap(seg(t,0.2,1.4));
  for(let i=0;i<3;i++){
    const bx=i*3, color=[C.blue,C.green,C.blue][i], h=(1.2+0.5*i)*k;
    kit.isoBox(ctx,bx,1,0.6,2,2,h,{top:color,left:color,right:color});
  }
  const pts=[[260,700],[720,560],[1180,700],[1640,560]].map(p=>p.map(v=>v*U));
  const cut=kit.cutPath(pts,k);
  if(cut.length>1){ctx.lineWidth=2*U;ctx.strokeStyle=C.ink;ctx.beginPath();ctx.moveTo(...cut[0]);for(const p of cut.slice(1))ctx.lineTo(...p);ctx.stroke();}
  kit.leader(ctx,720*U,560*U,720*U,380*U,{color:C.ink,width:2*U,dot:6*U});
  kit.textReveal(ctx,'一杯咖啡的能量',200*U,240*U,k,{size:76,color:C.ink,family:kit.FONT.sans});
  kit.subtitle(ctx,['沿着路径，一站一站',{text:'FOLLOW THE PATH',size:26}],{x:660*U,y:H-150*U,w:600*U,size:42,bg:'rgba(255,255,255,0.85)',color:C.ink});
}
```
### 例 2：招牌镜头——剖切线先画，外皮滑开露出内部
```js
function shotCut(t) {
  const C={base:'#F1E4CD',blue:'#5899CA',ink:'#231A2C',cream:'#F9F2E2'};
  ctx.fillStyle=C.base; ctx.fillRect(0,0,W,H);
  kit.isoBox(ctx,0,0,0,10,8,0.6,{top:C.cream,left:'#E7D8B8',right:'#D8C7A4'});
  const cutK=snap(seg(t,0.1,0.5)), slide=ease.inOutCubic(seg(t,0.45,0.9)), inner=snap(seg(t,0.8,1.2));
  const bx=960*U, by=520*U, w=420*U, h=300*U;
  ctx.lineWidth=2*U; ctx.strokeStyle=C.ink; ctx.setLineDash([10*U,6*U]);
  kit.rectPath(ctx,bx,by,w,h); ctx.globalAlpha=cutK; ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha=1;
  kit.isoBox(ctx,0,0,0.6,4,3,2.4,{top:C.blue,left:'#3F7CA8',right:'#2C6289'});
  ctx.globalAlpha=1-slide; kit.isoBox(ctx,0,0,0.6,4,3,2.4,{top:C.cream,left:'#E7D8B8',right:'#D8C7A4'}); ctx.globalAlpha=1;
  ctx.globalAlpha=inner; kit.hatch(ctx,c=>kit.rectPath(c,bx,by,w,h),{angle:Math.PI/4,gap:12*U,color:C.ink,width:1.4*U}); ctx.globalAlpha=1;
  kit.textReveal(ctx,'挡住困意分子',180*U,220*U,snap(seg(t,0.6,1.3)),{size:72,color:C.ink,family:kit.FONT.sans});
  kit.subtitle(ctx,['剖开看里面',{text:'CUT IT OPEN',size:26}],{x:660*U,y:H-150*U,w:600*U,size:42,bg:'rgba(255,255,255,0.85)',color:C.ink});
}
```

## 7 融合接口
- 可借出：底 `#F1E4CD`、蓝 `#5899CA`、字体 Arial；动作 cut-open；转场 cut / match-cut
- 相容：尺度讲解（flat-space-explainer）、剖线硬核图解（hardcore-info）、剖面流水线（assembly-line-diagram）——本风格出等距总览，对方出剖线细节或真实比例
- 融合做法：对方 palette 带上 `#F1E4CD` 或 `#5899CA`；相邻两镜 transitions 都留 cut，切换视图用 match-cut
- 不能混：蓝图（蓝底白线）、矢量平涂讲解、实景 3D——三色调等距一破就不像

## 8 自检清单
- [ ] 每帧是 30° 等距，没有透视收缩，投影没旋转倾斜
- [ ] 每面三色调（顶亮右暗左中），由同一基准色推出
- [ ] 实体块不描边，2px 墨线只给信息图元素
- [ ] 色相 5~7 个，每色只对应一个含义
- [ ] 淡中性底 + 板下柔和投影 + 板边露剖面
- [ ] 引线/插页/剖切都在其运动之前先被画出来
- [ ] 图标 back-ease 逐个弹出，与节拍细分对齐
- [ ] 没有实体靠 alpha 渐显到场；场景按深度排序刷出无穿插
- [ ] 标签不遮主体，底部 170px 留空，主体 ≥ 画高 1/3
- [ ] 字幕卡片边框先画字后擦入，静止 ≥ 1.8s
